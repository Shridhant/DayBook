// Builds a salon's logo files from its logo (a transparent PNG), in the salon's own folder:
//   salons/<salon>/wordmark.png   the wordmark, trimmed to its letters (site header)
//   salons/<salon>/mark.png       square mark: the leftmost letter in white on a tile of the logo's colour
//   salons/<salon>/icon.png, apple-icon.png  browser tab and phone home-screen icon
//   salons/<salon>/logo.ts        points the site at them
// Usage: npm run brand:icons -- <salon> [path/to/logo.png]   (default salons/<salon>/logo.png)
// Next names the served files after their content, so a new logo never shows an old cached one.
import { existsSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const [salon, given] = process.argv.slice(2);
const dir = `salons/${salon}`;
if (!salon || !/^[a-z][a-z0-9-]*$/.test(salon) || !existsSync(`${dir}/site.ts`)) {
  console.error("Usage: npm run brand:icons -- <salon> [path/to/logo.png]   (the salon needs a folder in salons/)");
  process.exit(1);
}
const source = given ?? `${dir}/logo.png`;
if (!existsSync(source)) {
  console.error(`No logo at ${source}.`);
  process.exit(1);
}

/* Wordmark: trim the transparent margin. */
const wordmark = await sharp(source).trim({ threshold: 10 }).png().toBuffer({ resolveWithObject: true });
// Shown about 36px tall in the header: 640px wide is plenty for 3x screens and keeps it light.
const header = await sharp(wordmark.data).resize({ width: 640, withoutEnlargement: true }).png({ compressionLevel: 9, palette: true }).toBuffer({ resolveWithObject: true });
writeFileSync(`${dir}/wordmark.png`, header.data);
console.log(`${dir}/wordmark.png  ${header.info.width}×${header.info.height}`);

/* Mark: the leftmost letter, found from the alpha channel. */
const { data, info } = await sharp(wordmark.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
// The tile takes the logo's own colour (average of its solid pixels), so the icon matches the logo.
const sum = [0, 0, 0];
let count = 0;
for (let i = 0; i < data.length; i += 4) {
  if (data[i + 3] < 250) continue;
  sum[0] += data[i];
  sum[1] += data[i + 1];
  sum[2] += data[i + 2];
  count++;
}
const brand = `#${sum.map((v) => Math.round(v / count).toString(16).padStart(2, "0")).join("")}`;
// The leftmost letter is the shape (4-connected solid pixels) touching the leftmost solid column.
// Shapes, not row/column gaps: in stacked or tight logos the lines overlap and letters touch.
const W = info.width;
const H = info.height;
const alphaAt = (x, y) => data[(y * W + x) * 4 + 3];
let seed = null;
for (let x = 0; x < W && !seed; x++) for (let y = 0; y < H; y++) if (alphaAt(x, y) > 128) { seed = [x, y]; break; }
if (!seed) throw new Error("No solid pixels in the logo: is it a transparent PNG?");
const inShape = new Uint8Array(W * H);
const stack = [seed];
inShape[seed[1] * W + seed[0]] = 1;
while (stack.length) {
  const [x, y] = stack.pop();
  for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
    if (nx < 0 || ny < 0 || nx >= W || ny >= H || inShape[ny * W + nx] || alphaAt(nx, ny) <= 128) continue;
    inShape[ny * W + nx] = 1;
    stack.push([nx, ny]);
  }
}
// Keep the soft anti-aliased edge: pixels next to the shape count too.
let [left, top, right, bottom] = [W, H, 0, 0];
const glyphPixels = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    const near = inShape[y * W + x] || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => inShape[(y + dy) * W + (x + dx)] && x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H);
    if (!near) continue;
    glyphPixels.set(data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), (y * W + x) * 4);
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
  }

const glyph = await sharp(glyphPixels, { raw: { width: W, height: H, channels: 4 } })
  .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
  .png()
  .toBuffer();
const SIZE = 512;
const inner = Math.round(SIZE * 0.62);
// White letter: keep the glyph's alpha, paint it white.
const letter = await sharp(glyph)
  .resize(inner, inner, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .ensureAlpha()
  .extractChannel("alpha")
  .toBuffer()
  .then((alpha) => sharp({ create: { width: inner, height: inner, channels: 3, background: "#ffffff" } }).joinChannel(alpha).png().toBuffer());
const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><rect width="${SIZE}" height="${SIZE}" rx="${SIZE * 0.22}" fill="${brand}"/></svg>`);
const mark = await sharp(tile)
  .composite([{ input: letter, left: Math.round((SIZE - inner) / 2), top: Math.round((SIZE - inner) / 2) }])
  .png({ compressionLevel: 9 })
  .toBuffer();

await sharp(mark).resize(256, 256).png().toFile(`${dir}/mark.png`);
await sharp(mark).toFile(`${dir}/icon.png`);
// iOS masks its own rounded corners, so the home-screen icon is a full square.
const square = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}"><rect width="${SIZE}" height="${SIZE}" fill="${brand}"/></svg>`);
const apple = await sharp(square)
  .composite([{ input: letter, left: Math.round((SIZE - inner) / 2), top: Math.round((SIZE - inner) / 2) }])
  .png()
  .toBuffer();
// sharp resizes before compositing in one pipeline, so shrink in a second step.
await sharp(apple).resize(180, 180).toFile(`${dir}/apple-icon.png`);
writeFileSync(
  `${dir}/logo.ts`,
  `// Written by \`npm run brand:icons -- ${salon}\`. Don't edit by hand.
import type { SalonLogo } from "@/lib/salon-config";
import appleIcon from "./apple-icon.png";
import icon from "./icon.png";
import mark from "./mark.png";
import wordmark from "./wordmark.png";

export const logo: SalonLogo | null = { wordmark, mark, icon, appleIcon };
`,
);
console.log(`${dir}: mark.png, icon.png, apple-icon.png, logo.ts  (tile ${brand}, the logo's colour)`);

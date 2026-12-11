// PM2 process for Daybook on the VPS (started by deploy/deploy.sh, or `pm2 start ecosystem.config.cjs`).
// Listens on 127.0.0.1 only, so it's reachable just through Nginx (the rate limits trust the
// client IP Nginx passes on; AGENTS.md §9). Settings come from .env.production.local in the release.
// Run from the ~/daybook link, not this file's folder: Node resolves __dirname through the link,
// which would pin PM2 to one release. From the link, every restart picks up the live release.
const cwd = process.env.DAYBOOK_CURRENT || `${process.env.HOME}/daybook`;

module.exports = {
  apps: [
    {
      name: "daybook",
      cwd,
      script: "node_modules/next/dist/bin/next",
      args: "start -H 127.0.0.1 -p 3100",
      env: { NODE_ENV: "production" },
      max_memory_restart: "700M",
      time: true,
    },
  ],
};

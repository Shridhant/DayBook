// PM2 process for one salon on the VPS. Started by deploy/deploy.sh, which says which salon, port
// and folder; without those it's the demo.
// Listens on 127.0.0.1 only, so it's reachable just through Nginx (the rate limits trust the
// client IP Nginx passes on; AGENTS.md §9). Settings come from .env.production.local in the release.
// Run from the "current" link, not this file's folder: Node resolves __dirname through the link,
// which would pin PM2 to one release. From the link, every restart picks up the live release.
const { HOME, DAYBOOK_CURRENT, DAYBOOK_APP = "daybook", DAYBOOK_PORT = "3100", SALON = "demo" } = process.env;

module.exports = {
  apps: [
    {
      name: DAYBOOK_APP,
      cwd: DAYBOOK_CURRENT || `${HOME}/daybook`,
      script: "node_modules/next/dist/bin/next",
      args: `start -H 127.0.0.1 -p ${DAYBOOK_PORT}`,
      env: { NODE_ENV: "production", SALON },
      max_memory_restart: "700M",
      time: true,
    },
  ],
};

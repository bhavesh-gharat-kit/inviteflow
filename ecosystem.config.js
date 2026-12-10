// PM2 process file for the VPS deployment (see docs/RUNBOOK.md).
//
//   pm2 start ecosystem.config.js && pm2 save
//   pm2 reload inviteflow-web        # after a rebuild
//   pm2 restart inviteflow-worker    # after a .env change
//
// Both processes read .env themselves (Next.js and `dotenv/config`).
module.exports = {
  apps: [
    {
      name: 'inviteflow-web',
      cwd: __dirname,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3100 -H 127.0.0.1',
      env: { NODE_ENV: 'production', TZ: 'Asia/Kolkata' },
      max_memory_restart: '1G',
    },
    {
      // The sender + follow-up evaluator + bounce poller. Exactly one instance:
      // a second shares the same hourly cap, so it would not send faster.
      name: 'inviteflow-worker',
      cwd: __dirname,
      script: 'node_modules/tsx/dist/cli.mjs',
      args: 'scripts/worker.ts',
      env: { NODE_ENV: 'production', TZ: 'Asia/Kolkata' },
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      // SIGTERM makes the worker finish the message in flight and release its
      // claims; give it the same 40s the compose file does.
      kill_timeout: 40000,
      max_memory_restart: '512M',
    },
  ],
}

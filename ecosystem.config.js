// pm2: `pm2 start ecosystem.config.js && pm2 save`
// Single API instance runs the workers (RUN_WORKERS default). To scale: set RUN_WORKERS=false on the API and run the "worker" app once.
module.exports = {
  apps: [
    { name: "bulkautopilot-api", script: "server.js", cwd: __dirname, instances: 1, exec_mode: "fork", max_memory_restart: "600M", kill_timeout: 15000, env: { NODE_ENV: "production" } },
    // { name: "bulkautopilot-worker", script: "worker.js", cwd: __dirname, instances: 1, max_memory_restart: "400M", env: { NODE_ENV: "production" } },
  ],
};

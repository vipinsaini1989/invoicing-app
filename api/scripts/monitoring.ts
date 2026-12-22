// Starts Prometheus and Grafana with the settings in monitoring/. Needs: brew install prometheus grafana
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const grafanaHome = process.env.GRAFANA_HOME ?? `${execFileSync("brew", ["--prefix", "grafana"]).toString().trim()}/share/grafana`;
for (const dir of ["prometheus", "grafana"]) mkdirSync(path(`.data/${dir}`), { recursive: true });

// "detached" keeps Ctrl+C from reaching them directly: Grafana hangs if its plugin helpers get it too.
// Both listen on this machine only. Grafana needs no login, but visitors can only look.
const children = [
  spawn("prometheus", [
    `--config.file=${path("monitoring/prometheus.yml")}`,
    `--storage.tsdb.path=${path(".data/prometheus")}`,
    "--storage.tsdb.retention.time=7d",
    "--web.listen-address=127.0.0.1:9090",
    "--log.level=error",
  ], { stdio: "inherit", detached: true }),
  spawn("grafana", ["server", "--homepath", grafanaHome], {
    stdio: "inherit", detached: true,
    env: {
      ...process.env,
      GF_PATHS_DATA: path(".data/grafana"),
      GF_PATHS_LOGS: path(".data/grafana/log"),
      GF_PATHS_PLUGINS: path(".data/grafana/plugins"),
      GF_PATHS_PROVISIONING: path("monitoring/grafana"),
      GF_SERVER_HTTP_ADDR: "127.0.0.1",
      GF_SERVER_HTTP_PORT: "3000",
      GF_AUTH_ANONYMOUS_ENABLED: "true",
      GF_AUTH_ANONYMOUS_ORG_ROLE: "Viewer",
      GF_DASHBOARDS_DEFAULT_HOME_DASHBOARD_PATH: path("monitoring/grafana/dashboards/invoicing.json"),
      GF_ANALYTICS_REPORTING_ENABLED: "false",
      GF_ANALYTICS_CHECK_FOR_UPDATES: "false",
      GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES: "false",
      // Homebrew's Grafana leaves this out. Downloaded from grafana.com on the first start only.
      GF_PLUGINS_PREINSTALL_SYNC: "prometheus",
      GF_LOG_LEVEL: "error",
      DASHBOARDS_DIR: path("monitoring/grafana/dashboards"),
    },
  }),
];
console.log("Dashboard http://localhost:3000   Alerts http://localhost:9090/alerts   (Ctrl+C to stop)");

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  children.forEach((c) => c.kill("SIGTERM"));
  // If that takes too long, close each one together with the helpers it started.
  setTimeout(() => {
    for (const c of children) if (c.pid && c.exitCode === null && c.signalCode === null) process.kill(-c.pid, "SIGKILL");
  }, 3000).unref();
};
for (const child of children) {
  child.on("error", (err) => { console.error(err.message); stop(); });
  child.on("exit", () => { process.exitCode = 1; stop(); });
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

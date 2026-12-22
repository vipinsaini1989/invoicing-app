// Two API servers behind Caddy on one machine, so one can crash or be updated while billing goes on.
// In production a cloud load balancer and separate machines do this.
import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { config } from "./config.ts";

const ports = [config.apiPort + 1, config.apiPort + 2];
const servers: (ChildProcess | undefined)[] = [];
let stopping = false;
let releasing = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function start(i: number): void {
  const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    env: {
      ...process.env,
      API_PORT: String(ports[i]),
      // Webhooks from the fake gateway go through the load balancer too.
      API_URL: config.apiUrl,
      API_METRICS_PORT: String(config.apiMetricsPort + i * 10),
      // 14 connections each with the queue's 2: two servers and four workers stay under Postgres's 100.
      DB_POOL_SIZE: "12",
      DRAIN_MS: "1500",
    },
  });
  servers[i] = child;
  console.log(`API ${i + 1} starting on port ${ports[i]}, pid ${child.pid}`);
  child.once("exit", (code, signal) => {
    if (servers[i] !== child || stopping || child.killed) return;
    console.error(`API ${i + 1} stopped unexpectedly (${signal ?? code}); starting it again`);
    setTimeout(() => !stopping && start(i), 500);
  });
}

async function healthy(i: number): Promise<void> {
  while (!stopping) {
    const res = await fetch(`http://127.0.0.1:${ports[i]}/health`).catch(() => null);
    if (res?.ok) return;
    await sleep(100);
  }
}

const exited = (child: ChildProcess) =>
  new Promise<void>((done) => (child.exitCode !== null || child.signalCode ? done() : child.once("exit", () => done())));

/** Replaces one server at a time, so one is always answering. */
async function release(): Promise<void> {
  if (releasing || stopping) return;
  releasing = true;
  for (const i of ports.keys()) {
    await healthy(1 - i);
    const old = servers[i]!;
    old.kill("SIGTERM");
    await exited(old);
    if (stopping) return;
    start(i);
    await healthy(i);
    await sleep(1000); // Lets the load balancer see it before the other one goes.
  }
  releasing = false;
  console.log("Release done");
}

// Caddy can share a port with another program on macOS, and requests would then reach either one.
for (const port of [config.apiPort, ...ports]) {
  if (await fetch(`http://127.0.0.1:${port}/health`).then(() => true, () => false)) {
    console.error(`Port ${port} is already in use. Stop npm run dev first.`);
    process.exit(1);
  }
}

ports.forEach((_, i) => start(i));
const caddy = spawn("caddy", ["run", "--config", fileURLToPath(new URL("../Caddyfile", import.meta.url)), "--adapter", "caddyfile"], {
  stdio: ["ignore", "ignore", "ignore"],
  env: { ...process.env, LB_PORT: String(config.apiPort), API_1_PORT: String(ports[0]), API_2_PORT: String(ports[1]) },
});
caddy.once("error", () => {
  console.error("Caddy not found. Install it with: brew install caddy");
  void stop();
});
caddy.once("exit", (code) => {
  if (stopping) return;
  console.error(`The load balancer stopped (${code}).`);
  void stop();
});

async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  const running = servers.filter((s) => s !== undefined);
  running.forEach((s) => s.kill("SIGTERM"));
  await Promise.all(running.map(exited));
  caddy.kill("SIGTERM");
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("SIGHUP", release);

await Promise.all(ports.map((_, i) => healthy(i)));
if (!stopping) console.log(`Two API servers ready on ${config.apiUrl}. To replace them one by one: kill -HUP ${process.pid}`);

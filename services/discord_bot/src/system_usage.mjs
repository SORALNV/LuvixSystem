import { readFileSync } from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import net from "node:net";

function bytesToGiB(bytes) {
  return bytes / (1024 ** 3);
}

function ratio(used, total) {
  if (!total || total <= 0) return 0;
  return (used / total) * 100;
}

function formatNum(value, digits = 1) {
  return Number.isFinite(value) ? value.toFixed(digits) : "N/A";
}

function parseMeminfo() {
  const text = readFileSync("/proc/meminfo", "utf-8");
  const map = new Map();
  for (const line of text.split("\n")) {
    const [keyRaw, valueRaw] = line.split(":");
    if (!keyRaw || !valueRaw) continue;
    const key = keyRaw.trim();
    const value = Number.parseInt(valueRaw.trim().split(/\s+/)[0], 10);
    if (!Number.isNaN(value)) {
      map.set(key, value * 1024);
    }
  }
  return map;
}

function readCpuTempC() {
  const candidates = [
    "/sys/class/thermal/thermal_zone0/temp",
    "/sys/devices/virtual/thermal/thermal_zone0/temp",
  ];
  for (const path of candidates) {
    try {
      const raw = readFileSync(path, "utf-8").trim();
      const milli = Number.parseInt(raw, 10);
      if (!Number.isNaN(milli) && milli > 0) {
        return milli / 1000;
      }
    } catch {
      // ignore missing thermal path
    }
  }
  return null;
}

function snapshotCpuTimes() {
  return os.cpus().map((cpu) => ({ ...cpu.times }));
}

function diffCpuUsage(start, end) {
  let idle = 0;
  let total = 0;
  for (let i = 0; i < start.length && i < end.length; i += 1) {
    const s = start[i];
    const e = end[i];
    const idleDelta = e.idle - s.idle;
    const totalDelta =
      (e.user - s.user) +
      (e.nice - s.nice) +
      (e.sys - s.sys) +
      (e.idle - s.idle) +
      (e.irq - s.irq);
    idle += idleDelta;
    total += totalDelta;
  }
  if (total <= 0) return 0;
  return (1 - idle / total) * 100;
}

async function sampleCpuUsage(sampleMs = 350) {
  const start = snapshotCpuTimes();
  await new Promise((resolve) => setTimeout(resolve, sampleMs));
  const end = snapshotCpuTimes();
  return diffCpuUsage(start, end);
}

function runDf(targetPath) {
  return new Promise((resolve) => {
    const child = spawn("df", ["-kP", targetPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    child.stdout.setEncoding("utf-8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });

    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      const lines = stdout.trim().split("\n");
      if (lines.length < 2) {
        resolve(null);
        return;
      }
      const cols = lines[1].trim().split(/\s+/);
      if (cols.length < 6) {
        resolve(null);
        return;
      }
      const total = Number.parseInt(cols[1], 10) * 1024;
      const used = Number.parseInt(cols[2], 10) * 1024;
      const avail = Number.parseInt(cols[3], 10) * 1024;
      const mount = cols[5];
      resolve({
        mount,
        total,
        used,
        avail,
        usedPct: ratio(used, total),
      });
    });
  });
}

function runCommandText(command, args, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let done = false;

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      child.kill("SIGTERM");
      resolve({ ok: false, stdout, stderr, timedOut: true });
    }, timeoutMs);

    child.stdout.setEncoding("utf-8");
    child.stderr.setEncoding("utf-8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        stdout,
        stderr: `${stderr}\n${String(error?.message || error)}`,
      });
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        stdout,
        stderr,
      });
    });
  });
}

async function querySystemdUnitState(unitName) {
  const result = await runCommandText("systemctl", ["is-active", unitName], 1200);
  const state = result.stdout.trim();
  if (result.ok && state) return state;
  if (/inactive|failed|activating|deactivating/.test(state)) return state;
  if (/Failed to connect to bus|Operation not permitted|not been booted with systemd/i.test(result.stderr)) {
    return "unknown";
  }
  return state || "unknown";
}

function checkTcpPort(host, port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (isOpen) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(isOpen);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

async function httpEndpointState(url, timeoutMs = 1200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, code: response.status };
    return { ok: true, code: response.status };
  } catch {
    return { ok: false, code: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function getSystemUsageSnapshot() {
  const meminfo = parseMeminfo();
  const totalRam = os.totalmem();
  const freeRam = os.freemem();
  const usedRam = totalRam - freeRam;

  const swapTotal = meminfo.get("SwapTotal") || 0;
  const swapFree = meminfo.get("SwapFree") || 0;
  const swapUsed = Math.max(0, swapTotal - swapFree);

  const cpuUsage = await sampleCpuUsage();
  const tempC = readCpuTempC();
  const loadavg = os.loadavg();
  const uptimeSec = os.uptime();
  const cpuCount = os.cpus().length;

  const [rootDisk, homeDisk] = await Promise.all([runDf("/"), runDf("/home")]);
  const [gatewayPortOpen, routerPortOpen] = await Promise.all([
    checkTcpPort("127.0.0.1", 18790),
    checkTcpPort("127.0.0.1", 8081),
  ]);

  const [gatewayReady, gatewayLive, routerHealth, routerModels, discordUnitState] = await Promise.all([
    httpEndpointState("http://127.0.0.1:18790/readyz"),
    httpEndpointState("http://127.0.0.1:18790/healthz"),
    httpEndpointState("http://127.0.0.1:8081/health"),
    httpEndpointState("http://127.0.0.1:8081/v1/models"),
    querySystemdUnitState(process.env.DISCORD_SERVICE_NAME || "openclaw-luvix-discord.service"),
  ]);

  return {
    cpu: {
      usagePct: cpuUsage,
      cores: cpuCount,
      load1: loadavg[0],
      load5: loadavg[1],
      load15: loadavg[2],
      tempC,
    },
    ram: {
      total: totalRam,
      used: usedRam,
      free: freeRam,
      usedPct: ratio(usedRam, totalRam),
    },
    swap: {
      total: swapTotal,
      used: swapUsed,
      free: swapFree,
      usedPct: ratio(swapUsed, swapTotal),
    },
    disk: {
      root: rootDisk,
      home: homeDisk,
    },
    services: {
      openclawGateway: {
        tcpOpen: gatewayPortOpen,
        ready: gatewayReady.ok,
        live: gatewayLive.ok,
      },
      discordBot: {
        unit: process.env.DISCORD_SERVICE_NAME || "openclaw-luvix-discord.service",
        state: discordUnitState,
        pid: process.pid,
        uptimeSec: process.uptime(),
      },
      localRouter: {
        tcpOpen: routerPortOpen,
        health: routerHealth.ok,
        models: routerModels.ok,
      },
    },
    uptimeSec,
  };
}

export function formatSystemUsageJa(snapshot) {
  const lines = [];
  lines.push("**Luvix ハード使用状況**");
  lines.push(
    `CPU: ${formatNum(snapshot.cpu.usagePct)}% / ${snapshot.cpu.cores} cores / load ${formatNum(snapshot.cpu.load1, 2)} ${formatNum(snapshot.cpu.load5, 2)} ${formatNum(snapshot.cpu.load15, 2)}`
  );
  if (snapshot.cpu.tempC != null) {
    lines.push(`CPU温度: ${formatNum(snapshot.cpu.tempC)} C`);
  }
  lines.push(
    `RAM: ${formatNum(bytesToGiB(snapshot.ram.used), 2)} / ${formatNum(bytesToGiB(snapshot.ram.total), 2)} GiB (${formatNum(snapshot.ram.usedPct)}%)`
  );
  lines.push(
    `SWAP: ${formatNum(bytesToGiB(snapshot.swap.used), 2)} / ${formatNum(bytesToGiB(snapshot.swap.total), 2)} GiB (${formatNum(snapshot.swap.usedPct)}%)`
  );
  if (snapshot.disk.root) {
    lines.push(
      `SSD(/): ${formatNum(bytesToGiB(snapshot.disk.root.used), 2)} / ${formatNum(bytesToGiB(snapshot.disk.root.total), 2)} GiB (${formatNum(snapshot.disk.root.usedPct)}%)`
    );
  }
  if (snapshot.disk.home && snapshot.disk.home.mount !== snapshot.disk.root?.mount) {
    lines.push(
      `SSD(/home): ${formatNum(bytesToGiB(snapshot.disk.home.used), 2)} / ${formatNum(bytesToGiB(snapshot.disk.home.total), 2)} GiB (${formatNum(snapshot.disk.home.usedPct)}%)`
    );
  }
  lines.push(
    `OpenClaw Gateway: tcp=${snapshot.services.openclawGateway.tcpOpen ? "open" : "closed"} readyz=${snapshot.services.openclawGateway.ready ? "ok" : "ng"} healthz=${snapshot.services.openclawGateway.live ? "ok" : "ng"}`
  );
  lines.push(
    `Discord Bot Service: ${snapshot.services.discordBot.state} (pid=${snapshot.services.discordBot.pid}, uptime=${formatNum(snapshot.services.discordBot.uptimeSec / 3600, 1)}h)`
  );
  lines.push(
    `Local Router(llama.cpp): tcp=${snapshot.services.localRouter.tcpOpen ? "open" : "closed"} health=${snapshot.services.localRouter.health ? "ok" : "ng"} models=${snapshot.services.localRouter.models ? "ok" : "ng"}`
  );
  lines.push(`Uptime: ${formatNum(snapshot.uptimeSec / 3600, 1)}h`);
  return lines.join("\n");
}

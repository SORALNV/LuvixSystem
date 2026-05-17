import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

function normalizeState(raw) {
  const alerts = raw && typeof raw === "object" && raw.alerts && typeof raw.alerts === "object"
    ? raw.alerts
    : {};
  return { alerts };
}

export function loadSchedulerState(stateFilePath) {
  try {
    const raw = readFileSync(stateFilePath, "utf-8");
    return normalizeState(JSON.parse(raw));
  } catch {
    return { alerts: {} };
  }
}

export function saveSchedulerState(stateFilePath, state) {
  mkdirSync(dirname(stateFilePath), { recursive: true });
  writeFileSync(stateFilePath, JSON.stringify(normalizeState(state), null, 2));
}

export function shouldSendAlertNow({ state, alertKey, nowMs, cooldownMs }) {
  const lastSentMs = Number.parseInt(String(state?.alerts?.[alertKey]?.lastSentMs ?? ""), 10);
  if (!Number.isFinite(lastSentMs) || lastSentMs <= 0) {
    return true;
  }
  return (nowMs - lastSentMs) >= cooldownMs;
}

export function markAlertSent({ state, alertKey, nowMs, detail }) {
  if (!state.alerts || typeof state.alerts !== "object") {
    state.alerts = {};
  }
  state.alerts[alertKey] = {
    lastSentMs: nowMs,
    detail: String(detail || "").slice(0, 240),
  };
}

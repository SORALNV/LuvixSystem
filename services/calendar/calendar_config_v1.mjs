import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(new URL(".", import.meta.url).pathname, "..", "..");
const DEFAULT_ENV_PATH = resolve(REPO_ROOT, ".env");

function parseInteger(value, fallback) {
  if (value == null || String(value).trim() === "") return fallback;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function loadEnvFile(path) {
  if (!existsSync(path)) return;
  const text = readFileSync(path, "utf-8");
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const [keyRaw, ...rest] = trimmed.split("=");
    const key = keyRaw.trim();
    const value = rest.join("=").trim().replace(/^['"]|['"]$/g, "");
    if (key && process.env[key] == null) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(process.env.LUVIX_ENV_FILE || DEFAULT_ENV_PATH);

export const calendarConfig = {
  repoRoot: REPO_ROOT,
  clientId: process.env.GOOGLE_CALENDAR_CLIENT_ID || "",
  clientSecret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET || "",
  refreshToken: process.env.GOOGLE_CALENDAR_REFRESH_TOKEN || "",
  calendarId: process.env.GOOGLE_CALENDAR_ID || "primary",
  timezone: process.env.GOOGLE_CALENDAR_TIMEZONE || "Asia/Tokyo",
  maxEvents: parseInteger(process.env.GOOGLE_CALENDAR_MAX_EVENTS, 20),
};

export function requireCalendarConfig() {
  const missing = [];
  if (!calendarConfig.clientId) missing.push("GOOGLE_CALENDAR_CLIENT_ID");
  if (!calendarConfig.clientSecret) missing.push("GOOGLE_CALENDAR_CLIENT_SECRET");
  if (!calendarConfig.refreshToken) missing.push("GOOGLE_CALENDAR_REFRESH_TOKEN");
  if (missing.length > 0) {
    throw new Error(`Google Calendar credentials are not configured: ${missing.join(", ")}`);
  }
}

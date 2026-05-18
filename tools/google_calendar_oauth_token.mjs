#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(new URL("..", import.meta.url).pathname);
const DEFAULT_ENV_PATH = resolve(REPO_ROOT, ".env");
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const REDIRECT_URI = "urn:ietf:wg:oauth:2.0:oob";
const READONLY_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const WRITE_SCOPE = "https://www.googleapis.com/auth/calendar.events";

function usage() {
  console.log([
    "Usage:",
    "  node tools/google_calendar_oauth_token.mjs auth-url [--write]",
    "  node tools/google_calendar_oauth_token.mjs exchange --code CODE [--write] [--update-env]",
    "",
    "Notes:",
    "  auth-url prints a Google consent URL.",
    "  exchange prints token lengths only unless --update-env is set.",
    "  --write requests calendar event write scope; default is read-only.",
  ].join("\n"));
}

function loadEnvFile(path) {
  if (!existsSync(path)) return "";
  const text = readFileSync(path, "utf-8");
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const [keyRaw, ...rest] = trimmed.split("=");
    const key = keyRaw.trim();
    const value = rest.join("=").trim().replace(/^['"]|['"]$/g, "");
    if (key && process.env[key] == null) process.env[key] = value;
  }
  return text;
}

function requireClientConfig() {
  const missing = [];
  if (!process.env.GOOGLE_CALENDAR_CLIENT_ID) missing.push("GOOGLE_CALENDAR_CLIENT_ID");
  if (!process.env.GOOGLE_CALENDAR_CLIENT_SECRET) missing.push("GOOGLE_CALENDAR_CLIENT_SECRET");
  if (missing.length) {
    throw new Error(`Missing ${missing.join(", ")} in ${process.env.LUVIX_ENV_FILE || DEFAULT_ENV_PATH}`);
  }
}

function parseArgs(argv) {
  const args = {
    command: argv[2] || "",
    code: "",
    write: argv.includes("--write"),
    updateEnv: argv.includes("--update-env"),
  };
  const codeIndex = argv.indexOf("--code");
  if (codeIndex >= 0) args.code = argv[codeIndex + 1] || "";
  return args;
}

function scopeForArgs(args) {
  return args.write ? WRITE_SCOPE : READONLY_SCOPE;
}

function buildAuthUrl(scope) {
  const url = new URL(AUTH_URL);
  url.searchParams.set("client_id", process.env.GOOGLE_CALENDAR_CLIENT_ID);
  url.searchParams.set("redirect_uri", REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scope);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  return url.href;
}

async function exchangeCode(code, scope) {
  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CALENDAR_CLIENT_ID,
    client_secret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
    code,
    grant_type: "authorization_code",
    redirect_uri: REDIRECT_URI,
  });
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Google OAuth code exchange failed (${response.status}): ${text.slice(0, 500)}`);
  }
  const data = JSON.parse(text);
  const refreshToken = String(data.refresh_token || "");
  if (!refreshToken) {
    throw new Error("Google did not return a refresh_token. Re-run auth-url and make sure prompt=consent is used.");
  }
  return {
    refreshToken,
    accessToken: String(data.access_token || ""),
    scope,
  };
}

function updateEnvRefreshToken(envPath, envText, refreshToken) {
  const line = `GOOGLE_CALENDAR_REFRESH_TOKEN=${refreshToken}`;
  const next = /^GOOGLE_CALENDAR_REFRESH_TOKEN=.*$/m.test(envText)
    ? envText.replace(/^GOOGLE_CALENDAR_REFRESH_TOKEN=.*$/m, line)
    : `${envText.trimEnd()}\n${line}\n`;
  writeFileSync(envPath, next, "utf-8");
}

const envPath = process.env.LUVIX_ENV_FILE || DEFAULT_ENV_PATH;
const envText = loadEnvFile(envPath);
const args = parseArgs(process.argv);

try {
  requireClientConfig();
  const scope = scopeForArgs(args);
  if (args.command === "auth-url") {
    console.log(buildAuthUrl(scope));
  } else if (args.command === "exchange") {
    if (!args.code) throw new Error("exchange requires --code CODE");
    const token = await exchangeCode(args.code, scope);
    if (args.updateEnv) {
      updateEnvRefreshToken(envPath, envText, token.refreshToken);
      console.log(JSON.stringify({
        ok: true,
        updatedEnv: envPath,
        accessTokenLength: token.accessToken.length,
        refreshTokenLength: token.refreshToken.length,
        scope: token.scope,
      }, null, 2));
    } else {
      console.log(JSON.stringify({
        ok: true,
        accessTokenLength: token.accessToken.length,
        refreshTokenLength: token.refreshToken.length,
        scope: token.scope,
        next: "Re-run with --update-env to write GOOGLE_CALENDAR_REFRESH_TOKEN to .env.",
      }, null, 2));
    }
  } else {
    usage();
    process.exitCode = 2;
  }
} catch (error) {
  console.error(String(error?.message || error));
  process.exitCode = 1;
}

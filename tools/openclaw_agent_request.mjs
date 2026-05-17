#!/usr/bin/env node
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(THIS_DIR, "..");
const SHELL_SCRIPT = resolve(THIS_DIR, "openclaw_agent_request.sh");
const ENV_FILE = resolve(REPO_ROOT, ".env");

const prompt = process.argv.slice(2).join(" ").trim();
if (!prompt) {
  console.error("usage: node tools/openclaw_agent_request.mjs \"<prompt>\"");
  process.exit(2);
}

const sessionId =
  process.env.LUVIX_OPENCLAW_SESSION_ID ||
  `manual_debug_${Date.now()}`;

const child = spawn(SHELL_SCRIPT, [prompt], {
  cwd: REPO_ROOT,
  env: {
    ...process.env,
    LUVIX_ENV_FILE: process.env.LUVIX_ENV_FILE || ENV_FILE,
    LUVIX_OPENCLAW_SESSION_ID: sessionId,
  },
  stdio: "inherit",
});

child.on("error", (error) => {
  console.error("[openclaw_agent_request.mjs] failed to start:", error.message);
  process.exit(1);
});

child.on("close", (code, signal) => {
  if (signal) {
    console.error(`[openclaw_agent_request.mjs] terminated by signal ${signal}`);
    process.exit(1);
    return;
  }
  process.exit(code ?? 0);
});

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const DEFAULT_POLICY_PATH = resolve(REPO_ROOT, "configs", "hermes", "hermes_bridge_policy_v1.json");

function parseBoolean(value, fallback) {
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function parseInteger(value, fallback) {
  if (value == null || value === "") return fallback;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isNaN(parsed) ? fallback : parsed;
}

export function loadHermesBridgePolicy(path = DEFAULT_POLICY_PATH) {
  const policy = JSON.parse(readFileSync(path, "utf-8"));
  return {
    ...policy,
    enabled: parseBoolean(process.env.HERMES_BRIDGE_ENABLED, policy.enabled),
    hermesBin: process.env[policy.hermesBinEnv || "HERMES_BIN"] || policy.defaultHermesBin || "hermes",
    timeoutMs: parseInteger(process.env.HERMES_BRIDGE_TIMEOUT_MS, policy.timeoutMs || 30000),
    draftOutputDir: process.env.HERMES_DRAFT_OUTPUT_DIR || policy.draftOutputDir,
    sandboxCwd: process.env.HERMES_SANDBOX_CWD || policy.sandboxCwd || REPO_ROOT,
  };
}

function findAllowedCommand(policy, name) {
  const command = policy.allowedCommands?.find((entry) => entry.name === name);
  if (!command) throw new Error(`Hermes command is not allowed by policy: ${name}`);
  return command.args;
}

function runHermes(policy, commandName) {
  const args = findAllowedCommand(policy, commandName);
  return new Promise((resolve) => {
    if (!policy.enabled) {
      resolve({
        ok: false,
        status: "disabled",
        commandName,
        stdout: "",
        stderr: "",
      });
      return;
    }

    if (!existsSync(policy.sandboxCwd)) {
      resolve({
        ok: false,
        status: "sandbox_missing",
        commandName,
        stdout: "",
        stderr: `Sandbox cwd does not exist: ${policy.sandboxCwd}`,
      });
      return;
    }

    const child = spawn(policy.hermesBin, args, {
      cwd: policy.sandboxCwd,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        HERMES_BRIDGE_SANDBOX: "1",
      },
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, policy.timeoutMs);

    child.stdout.setEncoding("utf-8");
    child.stderr.setEncoding("utf-8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        status: error.code === "ENOENT" ? "not_available" : "error",
        commandName,
        stdout,
        stderr: error.message,
      });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (timedOut) {
        resolve({
          ok: false,
          status: "timeout",
          commandName,
          stdout,
          stderr: `Hermes command timed out after ${policy.timeoutMs}ms.`,
        });
        return;
      }
      resolve({
        ok: code === 0,
        status: code === 0 ? "ok" : "failed",
        commandName,
        code,
        signal,
        stdout,
        stderr,
      });
    });
  });
}

export async function checkHermesAvailability(policy = loadHermesBridgePolicy()) {
  return runHermes(policy, "version");
}

export async function runHermesClawMigrateDryRun(policy = loadHermesBridgePolicy()) {
  return runHermes(policy, "claw_migrate_dry_run");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const action = process.argv[2] || "status";
  const policy = loadHermesBridgePolicy();
  const result = action === "dry-run"
    ? await runHermesClawMigrateDryRun(policy)
    : await checkHermesAvailability(policy);
  console.log(JSON.stringify(result, null, 2));
}

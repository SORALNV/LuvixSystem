import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { appConfig } from "./config.mjs";

function truncateForDiscord(text, maxChars = 1900) {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1)}…`;
}

function sanitizePrompt(prompt) {
  const trimmed = prompt.trim();
  if (!trimmed) return "";
  if (!appConfig.luvixOpenclawMessagePrefix) return trimmed;
  if (trimmed.startsWith(appConfig.luvixOpenclawMessagePrefix)) return trimmed;
  return `${appConfig.luvixOpenclawMessagePrefix}\n${trimmed}`;
}

function extractJsonBlob(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`JSON output not found. Raw output: ${text}`);
  }
  return text.slice(start, end + 1);
}

const AGENT_SCRIPT = resolve(appConfig.repoRoot, "tools", "openclaw_agent_request.sh");
const HEALTH_SCRIPT = resolve(appConfig.repoRoot, "tools", "openclaw_health_check.sh");

function runCommand(command, args, timeoutMs, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: appConfig.repoRoot,
      env: {
        ...process.env,
        LUVIX_ENV_FILE: appConfig.envPath,
        LUVIX_OPENCLAW_PROFILE: appConfig.luvixOpenclawProfile,
        LUVIX_OPENCLAW_AGENT_TIMEOUT_SECONDS: String(
          appConfig.luvixOpenclawAgentTimeoutSeconds,
        ),
        LUVIX_OPENCLAW_HEALTH_TIMEOUT_MS: String(
          appConfig.luvixOpenclawHealthTimeoutMs,
        ),
        LUVIX_OPENCLAW_BIN: appConfig.luvixOpenclawBin,
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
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
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`OpenClaw command timed out after ${timeoutMs}ms.`));
        return;
      }
      if (code !== 0) {
        const combined = [stderr, stdout].filter(Boolean).join("\n").trim();
        reject(
          new Error(
            `OpenClaw command failed (code=${code}, signal=${signal ?? "none"}): ${combined || "no output"}`,
          ),
        );
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function formatAgentPayload(payloads) {
  const lines = [];
  for (const payload of payloads ?? []) {
    if (typeof payload?.text === "string" && payload.text.trim()) {
      lines.push(payload.text.trim());
    }
  }
  return lines.join("\n\n").trim();
}

function extractAgentPayloads(parsed) {
  if (Array.isArray(parsed?.payloads)) return parsed.payloads;
  if (Array.isArray(parsed?.result?.payloads)) return parsed.result.payloads;
  return [];
}

function buildTextOnlyFallbackPrompt(originalPrompt) {
  const normalized = originalPrompt.trim();
  return [
    appConfig.luvixOpenclawMessagePrefix || "/no_think",
    "次の入力に対して、必ず日本語の平文1行で返答してください。JSONやコードブロックは使わないでください。",
    `入力: ${normalized}`,
  ].join("\n");
}

function parseAgentResponse(stdout) {
  const parsed = JSON.parse(extractJsonBlob(stdout));
  const message = formatAgentPayload(extractAgentPayloads(parsed));
  return { parsed, message };
}

export async function runLuvixPrompt({ prompt, sessionId }) {
  const preparedPrompt = sanitizePrompt(prompt);
  if (!preparedPrompt) {
    throw new Error("Prompt is empty.");
  }

  const firstResult = await runCommand(
    AGENT_SCRIPT,
    [preparedPrompt],
    appConfig.luvixOpenclawAgentTimeoutSeconds * 1000 + 5000,
    { LUVIX_OPENCLAW_SESSION_ID: sessionId },
  );

  const first = parseAgentResponse(firstResult.stdout);
  if (first.message) {
    return {
      raw: first.parsed,
      text: truncateForDiscord(first.message),
    };
  }

  const fallbackPrompt = buildTextOnlyFallbackPrompt(prompt);
  const fallbackResult = await runCommand(
    AGENT_SCRIPT,
    [fallbackPrompt],
    appConfig.luvixOpenclawAgentTimeoutSeconds * 1000 + 5000,
    { LUVIX_OPENCLAW_SESSION_ID: sessionId },
  );
  const fallback = parseAgentResponse(fallbackResult.stdout);
  if (fallback.message) {
    return {
      raw: fallback.parsed,
      text: truncateForDiscord(fallback.message),
    };
  }

  const firstRunId = first.parsed?.runId || "unknown";
  const fallbackRunId = fallback.parsed?.runId || "unknown";
  throw new Error(`OpenClaw returned no reply text. runId=${firstRunId}, fallbackRunId=${fallbackRunId}`);
}

export async function getLuvixStatus() {
  const result = await runCommand(
    HEALTH_SCRIPT,
    [],
    appConfig.luvixOpenclawHealthTimeoutMs + 5000,
  );
  const parsed = JSON.parse(extractJsonBlob(result.stdout));
  return parsed;
}

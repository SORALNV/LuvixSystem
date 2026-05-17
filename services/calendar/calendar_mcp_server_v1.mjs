#!/usr/bin/env node
import readline from "node:readline";
import {
  calendarToolDefinitions,
  callCalendarTool,
} from "./calendar_tools_v1.mjs";

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function result(id, value) {
  send({
    jsonrpc: "2.0",
    id,
    result: value,
  });
}

function error(id, code, message) {
  send({
    jsonrpc: "2.0",
    id,
    error: {
      code,
      message,
    },
  });
}

function textContent(value) {
  return {
    content: [
      {
        type: "text",
        text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
      },
    ],
  };
}

async function handleRequest(request) {
  const { id, method, params } = request;

  if (method === "initialize") {
    result(id, {
      protocolVersion: "2024-11-05",
      capabilities: {
        tools: {},
      },
      serverInfo: {
        name: "luvix-google-calendar",
        version: "0.1.0",
      },
    });
    return;
  }

  if (method === "tools/list") {
    result(id, { tools: calendarToolDefinitions });
    return;
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments || {};
    try {
      const value = await callCalendarTool(toolName, args);
      result(id, textContent(value));
    } catch (err) {
      result(id, {
        isError: true,
        ...textContent(String(err?.message || err)),
      });
    }
    return;
  }

  if (method === "ping") {
    result(id, {});
    return;
  }

  if (id != null) {
    error(id, -32601, `Method not found: ${method}`);
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const request = JSON.parse(trimmed);
    void handleRequest(request);
  } catch (err) {
    error(null, -32700, String(err?.message || err));
  }
});

#!/usr/bin/env node
/**
 * NeatForm Local stdio MCP Bridge (Zero-Dependency, Node 18+)
 *
 * Bridges newline-delimited JSON-RPC 2.0 MCP traffic over stdin/stdout to the
 * NeatForm Remote Streamable HTTP MCP server (default: https://neatform.app/api/mcp).
 */

import process from "node:process";

const BRIDGE_VERSION = "3.0.0";
const DEFAULT_MCP_URL = "https://neatform.app/api/mcp";
const DEFAULT_TIMEOUT_MS = 30_000;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 300_000;
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const DEVELOPERS_URL = "https://neatform.app/developers";

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  process.stderr.write(
    [
      `neatform-mcp v${BRIDGE_VERSION} — Local stdio MCP bridge for NeatForm`,
      "",
      "Environment variables:",
      `  NEATFORM_API_KEY      Required. Bearer API key (create at ${DEVELOPERS_URL})`,
      `  NEATFORM_MCP_URL      Optional. Remote MCP endpoint (default: ${DEFAULT_MCP_URL})`,
      `  NEATFORM_TIMEOUT_MS   Optional. Per-request timeout in ms (default: ${DEFAULT_TIMEOUT_MS})`,
      "  NEATFORM_DEBUG        Optional. Set to 1 for diagnostic logs on stderr",
      "",
      "Usage:",
      "  NEATFORM_API_KEY=nf_live_... node packages/mcp-server/index.mjs",
      "",
    ].join("\n"),
  );
  process.exit(0);
}

if (args.includes("--version") || args.includes("-v")) {
  process.stdout.write(`${BRIDGE_VERSION}\n`);
  process.exit(0);
}

const rawApiKey = (process.env.NEATFORM_API_KEY ?? "").trim();
if (!rawApiKey) {
  process.stderr.write(
    `[neatform-mcp] Missing NEATFORM_API_KEY environment variable.\n` +
      `Create an API key at ${DEVELOPERS_URL} and set NEATFORM_API_KEY=nf_live_...\n`,
  );
  process.exit(1);
}

const rawUrl = (process.env.NEATFORM_MCP_URL ?? DEFAULT_MCP_URL).trim();
let mcpEndpoint;
try {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported protocol "${parsed.protocol}". Expected http: or https:.`);
  }
  mcpEndpoint = parsed.toString();
} catch (err) {
  const detail = err instanceof Error ? err.message : String(err);
  process.stderr.write(
    `[neatform-mcp] Invalid NEATFORM_MCP_URL "${rawUrl}": ${detail}\n`,
  );
  process.exit(1);
}

const timeoutMs = parseTimeoutMs(process.env.NEATFORM_TIMEOUT_MS);
const debugEnabled = process.env.NEATFORM_DEBUG === "1" || process.env.NEATFORM_DEBUG === "true";

let mcpSessionId = null;
let shuttingDown = false;
let activeController = null;
let stdoutBroken = false;

process.stdout.on("error", (err) => {
  if (err && (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED")) {
    stdoutBroken = true;
    process.exit(0);
  }
  logDebug(`stdout error: ${err?.message ?? String(err)}`);
});

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

function parseTimeoutMs(raw) {
  if (raw === undefined || raw === "") return DEFAULT_TIMEOUT_MS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(n)));
}

function logDebug(message) {
  if (!debugEnabled) return;
  process.stderr.write(`[neatform-mcp] ${redactSecret(message)}\n`);
}

function redactSecret(text) {
  const str = String(text ?? "");
  if (!rawApiKey) return str;
  return str.split(rawApiKey).join("[REDACTED]");
}

function truncateText(text, maxLen = 300) {
  const clean = redactTextWhitespace(redactSecret(text));
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen)}...`;
}

function redactTextWhitespace(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

function writeJsonLine(payload) {
  if (stdoutBroken) return;
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function makeRpcError(id, code, message, data) {
  const errObj = { code, message: redactSecret(message) };
  if (data !== undefined) errObj.data = data;
  return {
    jsonrpc: "2.0",
    id: id === undefined ? null : id,
    error: errObj,
  };
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotification(message) {
  return (
    !Object.prototype.hasOwnProperty.call(message, "id") ||
    message.id === undefined
  );
}

function parseSseMessages(rawText) {
  const messages = [];
  const normalized = rawText.replace(/\r\n/g, "\n");
  const events = normalized.split("\n\n");
  for (const eventBlock of events) {
    const dataLines = [];
    for (const line of eventBlock.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const joined = dataLines.join("\n").trim();
    if (!joined || joined === "[DONE]") continue;
    try {
      messages.push(JSON.parse(joined));
    } catch {
      logDebug(`skipped non-JSON SSE event data: ${truncateText(joined, 120)}`);
    }
  }
  return messages;
}

function isValidRpcErrorObject(err) {
  return isPlainObject(err) && typeof err.code === "number" && typeof err.message === "string";
}

function pickRpcResponseForRequest(parsed, requestId) {
  if (!isPlainObject(parsed)) return null;
  const hasResult = Object.prototype.hasOwnProperty.call(parsed, "result");
  const hasError = Object.prototype.hasOwnProperty.call(parsed, "error");
  if ((hasResult && !hasError) || (!hasResult && hasError && isValidRpcErrorObject(parsed.error))) {
    return {
      ...parsed,
      jsonrpc: "2.0",
      id: parsed.id === undefined || parsed.id === null ? requestId : parsed.id,
    };
  }
  return null;
}

function mapHttpErrorToRpc(status, statusText, rawBody, requestId) {
  const trimmed = rawBody.trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed);
      const rpcErr = pickRpcResponseForRequest(parsed, requestId);
      if (rpcErr && rpcErr.error) {
        return {
          ...rpcErr,
          error: {
            ...rpcErr.error,
            message: redactSecret(rpcErr.error.message),
          },
        };
      }
      if (isPlainObject(parsed) && typeof parsed.error === "string") {
        const code = status === 401 || status === 403 ? -32001 : status === 429 ? -32029 : -32000;
        const hint =
          status === 401 || status === 403 || status === 429
            ? ` Manage API keys and quotas at ${DEVELOPERS_URL}.`
            : "";
        return makeRpcError(
          requestId,
          code,
          `${parsed.error}${hint}`,
          { status, statusText },
        );
      }
      if (isPlainObject(parsed) && isPlainObject(parsed.error) && typeof parsed.error.message === "string") {
        const code = status === 401 || status === 403 ? -32001 : status === 429 ? -32029 : -32000;
        const hint =
          status === 401 || status === 403 || status === 429
            ? ` Manage API keys and quotas at ${DEVELOPERS_URL}.`
            : "";
        return makeRpcError(
          requestId,
          code,
          `${parsed.error.message}${hint}`,
          { status, statusText },
        );
      }
    } catch {
      // Non-JSON body (e.g., HTML error page from edge proxy).
    }
  }

  const snippet = trimmed ? truncateText(trimmed, 240) : statusText || "Request failed";
  if (status === 401 || status === 403) {
    return makeRpcError(
      requestId,
      -32001,
      `NeatForm authentication failed (HTTP ${status}). Verify NEATFORM_API_KEY at ${DEVELOPERS_URL}.`,
      { status, statusText },
    );
  }
  if (status === 429) {
    return makeRpcError(
      requestId,
      -32029,
      `NeatForm quota or rate limit exceeded (HTTP 429). Check usage at ${DEVELOPERS_URL}.`,
      { status, statusText },
    );
  }
  if (status === 408 || status === 504) {
    return makeRpcError(
      requestId,
      -32000,
      `NeatForm upstream timeout (HTTP ${status}).`,
      { status, statusText },
    );
  }
  return makeRpcError(
    requestId,
    -32000,
    `NeatForm MCP HTTP ${status}: ${snippet}`,
    { status, statusText },
  );
}

async function forwardMessage(message) {
  const notification = isNotification(message);
  const requestId = notification ? undefined : message.id;

  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${rawApiKey}`,
    "User-Agent": `neatform-mcp-stdio/${BRIDGE_VERSION}`,
  };
  if (mcpSessionId) {
    headers["Mcp-Session-Id"] = mcpSessionId;
  }

  const controller = new AbortController();
  activeController = controller;
  const timer = setTimeout(() => {
    controller.abort(new Error("timeout"));
  }, timeoutMs);

  let response;
  let rawBody = "";
  try {
    response = await fetch(mcpEndpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(message),
      signal: controller.signal,
    });

    const returnedSession = response.headers.get("mcp-session-id");
    if (returnedSession) {
      mcpSessionId = returnedSession;
    }

    if (response.status === 202 || response.status === 204) {
      return notification
        ? null
        : makeRpcError(
            requestId,
            -32603,
            `Upstream NeatForm MCP returned empty HTTP ${response.status} response for request.`,
            { status: response.status },
          );
    }

    rawBody = await response.text();
  } catch (err) {
    if (notification) {
      logDebug(`notification forward failed (${message.method ?? "unknown"}): ${err?.message ?? String(err)}`);
      return null;
    }
    if (controller.signal.aborted) {
      if (shuttingDown) return null;
      return makeRpcError(
        requestId,
        -32000,
        `Upstream NeatForm MCP request timed out after ${timeoutMs}ms.`,
      );
    }
    const detail = err instanceof Error ? err.message : String(err);
    return makeRpcError(
      requestId,
      -32000,
      `Failed to reach NeatForm MCP at ${mcpEndpoint}: ${detail}`,
    );
  } finally {
    clearTimeout(timer);
    if (activeController === controller) {
      activeController = null;
    }
  }

  if (notification) {
    if (!response.ok) {
      logDebug(`upstream returned HTTP ${response.status} for notification ${message.method ?? ""}`);
    }
    return null;
  }

  if (!response.ok) {
    return mapHttpErrorToRpc(response.status, response.statusText, rawBody, requestId);
  }

  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/event-stream")) {
    const events = parseSseMessages(rawBody);
    for (const evt of events) {
      const rpc = pickRpcResponseForRequest(evt, requestId);
      if (rpc) return rpc;
    }
    return makeRpcError(
      requestId,
      -32603,
      "Upstream NeatForm MCP SSE stream ended without a JSON-RPC response.",
    );
  }

  const trimmed = rawBody.trim();
  if (!trimmed) {
    return makeRpcError(
      requestId,
      -32603,
      "Upstream NeatForm MCP returned an empty response body.",
    );
  }

  try {
    const parsed = JSON.parse(trimmed);
    const rpc = pickRpcResponseForRequest(parsed, requestId);
    if (rpc) return rpc;
    return makeRpcError(
      requestId,
      -32603,
      "Upstream NeatForm MCP returned JSON that is not a valid JSON-RPC 2.0 response.",
    );
  } catch {
    return makeRpcError(
      requestId,
      -32603,
      `Upstream NeatForm MCP returned invalid JSON: ${truncateText(trimmed, 240)}`,
    );
  }
}

async function handleSingleMessage(payload) {
  if (!isPlainObject(payload)) {
    return makeRpcError(null, -32600, "Invalid Request: expected a JSON-RPC 2.0 object.");
  }
  if (typeof payload.method !== "string" || payload.method.length === 0) {
    if (isNotification(payload)) return null;
    return makeRpcError(payload.id, -32600, "Invalid Request: missing method string.");
  }
  return forwardMessage(payload);
}

async function processLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    writeJsonLine(makeRpcError(null, -32700, "Parse error: invalid JSON received on stdin."));
    return;
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      writeJsonLine(makeRpcError(null, -32600, "Invalid Request: empty JSON-RPC batch."));
      return;
    }
    const responses = [];
    for (const item of parsed) {
      const res = await handleSingleMessage(item);
      if (res !== null) responses.push(res);
    }
    if (responses.length > 0) {
      writeJsonLine(responses);
    }
    return;
  }

  const response = await handleSingleMessage(parsed);
  if (response !== null) {
    writeJsonLine(response);
  }
}

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (activeController) {
    try {
      activeController.abort(new Error("shutdown"));
    } catch {
      // Ignore abort errors during shutdown.
    }
  }
  process.exit(code);
}

// Strict FIFO queue preserves ordering across initialize -> notifications/initialized -> tools/list -> tools/call.
let queue = Promise.resolve();
let buffer = "";
let discardingOversizedLine = false;

function enqueueLine(line) {
  queue = queue
    .then(() => processLine(line))
    .catch((err) => {
      const detail = err instanceof Error ? err.message : String(err);
      writeJsonLine(makeRpcError(null, -32603, `Internal bridge error: ${detail}`));
    });
}

process.stdin.setEncoding("utf8");

process.stdin.on("data", (chunk) => {
  if (shuttingDown) return;
  let remaining = chunk;

  while (remaining.length > 0) {
    const newlineIdx = remaining.indexOf("\n");
    if (newlineIdx === -1) {
      if (discardingOversizedLine) {
        return;
      }
      if (Buffer.byteLength(buffer, "utf8") + Buffer.byteLength(remaining, "utf8") > MAX_LINE_BYTES) {
        buffer = "";
        discardingOversizedLine = true;
        writeJsonLine(
          makeRpcError(null, -32600, `Invalid Request: message exceeds ${MAX_LINE_BYTES} bytes limit.`),
        );
        return;
      }
      buffer += remaining;
      return;
    }

    const segment = remaining.slice(0, newlineIdx);
    remaining = remaining.slice(newlineIdx + 1);

    if (discardingOversizedLine) {
      discardingOversizedLine = false;
      buffer = "";
      continue;
    }

    if (Buffer.byteLength(buffer, "utf8") + Buffer.byteLength(segment, "utf8") > MAX_LINE_BYTES) {
      buffer = "";
      writeJsonLine(
        makeRpcError(null, -32600, `Invalid Request: message exceeds ${MAX_LINE_BYTES} bytes limit.`),
      );
      continue;
    }

    const fullLine = buffer + segment;
    buffer = "";
    enqueueLine(fullLine);
  }
});

process.stdin.on("end", () => {
  if (!discardingOversizedLine && buffer.trim().length > 0) {
    enqueueLine(buffer);
  }
  buffer = "";
  queue.finally(() => {
    if (!shuttingDown) {
      process.exitCode = 0;
    }
  });
});

process.stdin.resume();

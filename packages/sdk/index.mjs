/**
 * @neatform/sdk — Official Zero-Dependency ESM Client for NeatForm
 *
 * Compatible with Node.js >= 18, modern Browsers, Cloudflare Workers, Deno, and Bun.
 * Uses strictly standard Web Platform APIs (fetch, AbortController, URL, Uint8Array, btoa/atob).
 */

export const SDK_VERSION = "3.5.0";
export const DEFAULT_BASE_URL = "https://neatform.app";
export const DEFAULT_TIMEOUT_MS = 30_000;
const MIN_TIMEOUT_MS = 50;
const MAX_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 200;

const TRACK_EXTENSION_MAP = Object.freeze({
  ".dst": "B04",
  ".svg": "N10",
  ".dxf": "B03",
  ".psd": "B11",
});

/**
 * Typed error thrown by NeatForm SDK calls on HTTP, validation, timeout, network, or MCP errors.
 */
export class NeatFormError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number; code?: string; details?: unknown; cause?: unknown }} [options]
   */
  constructor(message, options = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "NeatFormError";
    this.status = typeof options.status === "number" ? options.status : 0;
    this.code = typeof options.code === "string" && options.code ? options.code : "neatform_error";
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }
}

/**
 * Encode binary bytes into standard Base64 without Node Buffer dependencies or call-stack overflow.
 * @param {Uint8Array | ArrayBuffer} input
 * @returns {string}
 */
export function encodeBytesToBase64(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(bytes.byteLength, offset + chunkSize));
    let chunk = "";
    for (let i = 0; i < slice.byteLength; i++) {
      chunk += String.fromCharCode(slice[i]);
    }
    binary += chunk;
  }
  return btoa(binary);
}

/**
 * Decode a standard Base64 payload into a Uint8Array across Browser, Workers, and Node 18+.
 * @param {string} base64
 * @returns {Uint8Array}
 */
export function decodeBase64ToBytes(base64) {
  const compact = String(base64 ?? "").replace(/\s+/g, "");
  const binary = atob(compact);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Infer NeatForm track ID (`B04` | `N10` | `B03` | `B11`) from a file name extension.
 * @param {string} fileName
 * @returns {"B04" | "N10" | "B03" | "B11" | null}
 */
export function inferTrackFromFileName(fileName) {
  const lower = String(fileName ?? "").trim().toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  if (dotIdx === -1) return null;
  const ext = lower.slice(dotIdx);
  return Object.prototype.hasOwnProperty.call(TRACK_EXTENSION_MAP, ext)
    ? TRACK_EXTENSION_MAP[ext]
    : null;
}

function readEnvVar(name) {
  try {
    const proc = globalThis && globalThis.process;
    if (proc && proc.env && typeof proc.env[name] === "string") {
      return proc.env[name].trim();
    }
  } catch {
    // Ignore restricted env access in sandboxed edge/browser runtimes.
  }
  return "";
}

function normalizeBaseUrl(rawBaseUrl) {
  const candidate = String(rawBaseUrl || DEFAULT_BASE_URL).trim();
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch (err) {
    throw new NeatFormError(`Invalid NeatForm baseUrl "${candidate}". Expected an http(s) URL.`, {
      status: 400,
      code: "invalid_base_url",
      cause: err,
    });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new NeatFormError(
      `Unsupported NeatForm baseUrl protocol "${parsed.protocol}". Expected http: or https:.`,
      { status: 400, code: "invalid_base_url" },
    );
  }
  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/api/v1")) {
    pathname = pathname.slice(0, -7);
  } else if (pathname.endsWith("/api")) {
    pathname = pathname.slice(0, -4);
  }
  return `${parsed.origin}${pathname}`;
}

function clampTimeout(raw) {
  if (raw === undefined || raw === null || raw === "") return DEFAULT_TIMEOUT_MS;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(num)));
}

function clampRetries(raw) {
  if (raw === undefined || raw === null) return DEFAULT_MAX_RETRIES;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(5, Math.floor(num));
}

function redactKey(text, apiKey) {
  const str = String(text ?? "");
  if (!apiKey) return str;
  return str.split(apiKey).join("[REDACTED]");
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSsePayloads(rawText) {
  const events = [];
  const blocks = String(rawText ?? "").replace(/\r\n/g, "\n").split("\n\n");
  for (const block of blocks) {
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const joined = dataLines.join("\n").trim();
    if (!joined || joined === "[DONE]") continue;
    try {
      events.push(JSON.parse(joined));
    } catch {
      // Skip non-JSON SSE keepalive/comment blocks.
    }
  }
  return events;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeFileInput(input, methodLabel) {
  if (!isPlainObject(input)) {
    throw new NeatFormError(`${methodLabel}() requires an input object.`, {
      status: 400,
      code: "invalid_input",
    });
  }
  const rawFileName = String(input.fileName ?? input.file_name ?? "").trim();
  if (!rawFileName) {
    throw new NeatFormError(`${methodLabel}() requires fileName (e.g. "badge.dst").`, {
      status: 400,
      code: "file_name_required",
    });
  }
  const rawTrack = String(
    input.trackId ?? input.track_id ?? inferTrackFromFileName(rawFileName) ?? "",
  )
    .trim()
    .toUpperCase();
  if (!rawTrack) {
    throw new NeatFormError(
      `${methodLabel}() requires trackId ("B04" | "N10" | "B03" | "B11").`,
      { status: 400, code: "track_id_required" },
    );
  }

  let contentBase64 =
    typeof (input.contentBase64 ?? input.content_base64) === "string"
      ? String(input.contentBase64 ?? input.content_base64).trim()
      : "";
  const contentText =
    typeof (input.contentText ?? input.content_text) === "string"
      ? String(input.contentText ?? input.content_text)
      : undefined;

  if (!contentBase64 && (input.bytes instanceof Uint8Array || input.bytes instanceof ArrayBuffer)) {
    contentBase64 = encodeBytesToBase64(input.bytes);
  }

  if (!contentBase64 && (contentText === undefined || contentText.length === 0)) {
    throw new NeatFormError(
      `${methodLabel}() requires contentBase64, contentText, or bytes.`,
      { status: 400, code: "content_required" },
    );
  }

  const body = {
    track_id: rawTrack,
    file_name: rawFileName,
  };
  if (contentBase64) {
    body.content_base64 = contentBase64;
  } else if (contentText !== undefined) {
    body.content_text = contentText;
  }
  return body;
}

/**
 * Official Firecrawl-style client for NeatForm REST v1 & Streamable HTTP MCP.
 */
export class NeatForm {
  /**
   * @param {{
   *   apiKey?: string;
   *   baseUrl?: string;
   *   timeoutMs?: number;
   *   maxRetries?: number;
   *   retryBaseDelayMs?: number;
   *   fetch?: typeof fetch;
   *   headers?: Record<string, string>;
   * }} [options]
   */
  constructor(options = {}) {
    const resolvedKey =
      typeof options.apiKey === "string" ? options.apiKey.trim() : readEnvVar("NEATFORM_API_KEY");
    const resolvedBase =
      typeof options.baseUrl === "string" && options.baseUrl.trim()
        ? options.baseUrl.trim()
        : readEnvVar("NEATFORM_BASE_URL") || DEFAULT_BASE_URL;

    this.apiKey = resolvedKey;
    this.baseUrl = normalizeBaseUrl(resolvedBase);
    this.timeoutMs = clampTimeout(options.timeoutMs ?? readEnvVar("NEATFORM_TIMEOUT_MS"));
    this.maxRetries = clampRetries(options.maxRetries);
    this.retryBaseDelayMs =
      typeof options.retryBaseDelayMs === "number" && options.retryBaseDelayMs >= 0
        ? Math.min(5_000, Math.floor(options.retryBaseDelayMs))
        : DEFAULT_RETRY_BASE_DELAY_MS;
    this.extraHeaders = isPlainObject(options.headers) ? { ...options.headers } : {};

    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== "function") {
      throw new NeatFormError(
        "Global fetch is unavailable in this runtime; pass options.fetch explicitly.",
        { status: 500, code: "fetch_unavailable" },
      );
    }
    this._fetch = (...args) => fetchImpl(...args);
    this._mcpSessionId = null;
    this._mcpRpcSeq = 0;
  }

  /**
   * List NeatForm's NF-* RLVR model series, upcoming upgrades, and release feed.
   */
  async models() {
    return this._requestJson("GET", "/api/v1/models");
  }

  /**
   * Fetch current plan tier, monthly API quota, usage count, remaining calls, and reset timestamp.
   */
  async quota() {
    return this._requestJson("GET", "/api/v1/quota");
  }

  /**
   * Run deterministic preflight inspection on a `.dst`, `.svg`, `.dxf`, or `.psd` file.
   * @param {{
   *   trackId: string;
   *   fileName: string;
   *   contentBase64?: string;
   *   contentText?: string;
   *   bytes?: Uint8Array | ArrayBuffer;
   * }} input
   */
  async inspect(input) {
    const payload = normalizeFileInput(input, "inspect");
    return this._requestJson("POST", "/api/v1/inspect", payload);
  }

  /**
   * Deterministically auto-repair a defective `.dst`, `.svg`, or `.dxf` file, or synthesize a
   * non-destructive Live2D Cubism rigging blueprint (`.psd` -> `.json`).
   * @param {{
   *   trackId: string;
   *   fileName: string;
   *   contentBase64?: string;
   *   contentText?: string;
   *   bytes?: Uint8Array | ArrayBuffer;
   * }} input
   */
  async repair(input) {
    const payload = normalizeFileInput(input, "repair");
    return this._requestJson("POST", "/api/v1/repair", payload);
  }

  /**
   * Generate a verified production artifact from a natural-language specification.
   * @param {{
   *   trackId: string;
   *   prompt: string;
   *   modelId?: string;
   *   useAi?: boolean;
   *   params?: Record<string, unknown>;
   * }} input
   */
  async generate(input) {
    if (!isPlainObject(input)) {
      throw new NeatFormError("generate() requires an input object.", {
        status: 400,
        code: "invalid_input",
      });
    }
    const trackId = String(input.trackId ?? input.track_id ?? "")
      .trim()
      .toUpperCase();
    if (!trackId) {
      throw new NeatFormError('generate() requires trackId ("B04" | "N10" | "B03" | "B11").', {
        status: 400,
        code: "track_id_required",
      });
    }
    const prompt = String(input.prompt ?? "").trim();
    if (!prompt) {
      throw new NeatFormError("generate() requires a non-empty prompt string.", {
        status: 400,
        code: "prompt_required",
      });
    }
    const modelId = input.modelId ?? input.model_id;
    const useAi = input.useAi ?? input.use_ai;

    const payload = {
      track_id: trackId,
      prompt,
    };
    if (typeof modelId === "string" && modelId.trim()) {
      payload.model_id = modelId.trim();
    }
    if (typeof useAi === "boolean") {
      payload.use_ai = useAi;
    }
    if (isPlainObject(input.params)) {
      payload.params = input.params;
    }
    return this._requestJson("POST", "/api/v1/generate", payload);
  }

  /**
   * Fetch cloud sandbox job status, OPEV telemetry, and short-TTL download URL.
   * @param {string} jobId
   */
  async getJob(jobId) {
    const cleanId = String(jobId ?? "").trim();
    if (!cleanId) {
      throw new NeatFormError("getJob() requires a non-empty jobId.", {
        status: 400,
        code: "invalid_job_id",
      });
    }
    return this._requestJson("GET", `/api/v1/jobs/${encodeURIComponent(cleanId)}`);
  }

  /**
   * Invoke a NeatForm Streamable HTTP MCP tool (`neatform_list_models`, `neatform_inspect`,
   * `neatform_repair`, `neatform_generate`, `neatform_get_job`, `neatform_get_quota`) over JSON-RPC 2.0.
   *
   * @param {string} toolName
   * @param {Record<string, unknown>} [args]
   */
  async mcpCall(toolName, args = {}) {
    const cleanTool = String(toolName ?? "").trim();
    if (!cleanTool) {
      throw new NeatFormError("mcpCall() requires a non-empty MCP toolName.", {
        status: 400,
        code: "invalid_tool_name",
      });
    }
    if (args !== undefined && !isPlainObject(args)) {
      throw new NeatFormError("mcpCall() args must be a plain object when provided.", {
        status: 400,
        code: "invalid_tool_arguments",
      });
    }

    const requestId = ++this._mcpRpcSeq;
    const rpcBody = {
      jsonrpc: "2.0",
      id: requestId,
      method: "tools/call",
      params: {
        name: cleanTool,
        arguments: args ?? {},
      },
    };

    const extraHeaders = {
      Accept: "application/json, text/event-stream",
    };
    if (this._mcpSessionId) {
      extraHeaders["Mcp-Session-Id"] = this._mcpSessionId;
    }

    const { status, headers, rawText } = await this._rawFetch("POST", "/api/mcp", rpcBody, extraHeaders);
    const returnedSession = headers.get("mcp-session-id");
    if (returnedSession) {
      this._mcpSessionId = returnedSession;
    }

    const contentType = (headers.get("content-type") ?? "").toLowerCase();
    let rpcEnvelope = null;

    if (contentType.includes("text/event-stream")) {
      const events = parseSsePayloads(rawText);
      rpcEnvelope =
        events.find(
          (evt) => isPlainObject(evt) && (Object.prototype.hasOwnProperty.call(evt, "result") || Object.prototype.hasOwnProperty.call(evt, "error")),
        ) ?? null;
    } else if (rawText.trim()) {
      try {
        rpcEnvelope = JSON.parse(rawText);
      } catch (err) {
        throw new NeatFormError(
          `NeatForm MCP returned invalid JSON (HTTP ${status}).`,
          { status, code: "invalid_mcp_json", details: redactKey(rawText.slice(0, 240), this.apiKey), cause: err },
        );
      }
    }

    if (!isPlainObject(rpcEnvelope)) {
      throw new NeatFormError(`NeatForm MCP returned an empty or malformed response (HTTP ${status}).`, {
        status: status || 502,
        code: "invalid_mcp_response",
      });
    }

    if (isPlainObject(rpcEnvelope.error)) {
      const rpcErr = rpcEnvelope.error;
      const rpcCode = typeof rpcErr.code === "number" ? rpcErr.code : -32000;
      const mappedStatus =
        status >= 400
          ? status
          : rpcCode === -32001
            ? 401
            : rpcCode === -32029
              ? 429
              : rpcCode === -32602 || rpcCode === -32600
                ? 400
                : 502;
      const errCode =
        isPlainObject(rpcErr.data) && typeof rpcErr.data.error === "string"
          ? rpcErr.data.error
          : rpcCode === -32001
            ? "authentication_required"
            : rpcCode === -32029
              ? "monthly_quota_exceeded"
              : "mcp_rpc_error";
      throw new NeatFormError(
        redactKey(rpcErr.message || `MCP JSON-RPC error (${rpcCode})`, this.apiKey),
        {
          status: mappedStatus,
          code: errCode,
          details: rpcErr,
        },
      );
    }

    if (status < 200 || status >= 300) {
      throw this._buildHttpError(status, rawText);
    }

    const result = isPlainObject(rpcEnvelope.result) ? rpcEnvelope.result : {};
    const content = Array.isArray(result.content) ? result.content : [];
    let structured = isPlainObject(result.structuredContent) ? result.structuredContent : null;
    if (!structured && content.length > 0 && isPlainObject(content[0]) && typeof content[0].text === "string") {
      try {
        const parsedText = JSON.parse(content[0].text);
        if (isPlainObject(parsedText)) {
          structured = parsedText;
        }
      } catch {
        // Leave structured null if tool emitted plain unstructured text.
      }
    }

    if (result.isError === true) {
      const toolErrCode =
        structured && typeof structured.error === "string" ? structured.error : "mcp_tool_error";
      throw new NeatFormError(
        redactKey(`MCP tool "${cleanTool}" failed: ${toolErrCode}`, this.apiKey),
        {
          status: 422,
          code: toolErrCode,
          details: structured ?? result,
        },
      );
    }

    return {
      ok: true,
      tool: cleanTool,
      content,
      structuredContent: structured,
      isError: false,
    };
  }

  async _requestJson(method, path, body) {
    const { status, rawText } = await this._rawFetch(method, path, body);
    let parsed = null;
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText);
      } catch (err) {
        if (status < 200 || status >= 300) {
          throw this._buildHttpError(status, rawText);
        }
        throw new NeatFormError(`Invalid JSON response from ${method} ${path} (HTTP ${status}).`, {
          status,
          code: "invalid_json_response",
          details: redactKey(rawText.slice(0, 240), this.apiKey),
          cause: err,
        });
      }
    }

    if (status < 200 || status >= 300) {
      throw this._buildHttpError(status, rawText, parsed);
    }

    return parsed ?? {};
  }

  _buildHttpError(status, rawText, preParsed) {
    let parsed = preParsed;
    if (parsed === undefined && rawText && rawText.trim()) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    let code = `http_${status}`;
    let message = `NeatForm API request failed with HTTP ${status}`;
    if (isPlainObject(parsed)) {
      if (typeof parsed.error === "string" && parsed.error) {
        code = parsed.error;
        message = `NeatForm API error (${status}): ${parsed.error}`;
      } else if (isPlainObject(parsed.error) && typeof parsed.error.message === "string") {
        code = typeof parsed.error.code === "string" ? parsed.error.code : code;
        message = parsed.error.message;
      }
    } else if (rawText && rawText.trim()) {
      message = `NeatForm API HTTP ${status}: ${rawText.trim().slice(0, 200)}`;
    }

    return new NeatFormError(redactKey(message, this.apiKey), {
      status,
      code,
      details: parsed ?? (rawText ? redactKey(rawText.slice(0, 240), this.apiKey) : undefined),
    });
  }

  async _rawFetch(method, path, body, perRequestHeaders = {}) {
    const url = `${this.baseUrl}${path}`;
    const headers = {
      Accept: "application/json",
      ...this.extraHeaders,
      ...perRequestHeaders,
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    let serializedBody;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(body);
    }

    let attempt = 0;
    while (true) {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort(new Error("timeout"));
      }, this.timeoutMs);

      let response;
      let rawText = "";
      try {
        response = await this._fetch(url, {
          method,
          headers,
          ...(serializedBody !== undefined ? { body: serializedBody } : {}),
          signal: controller.signal,
        });
        rawText = await response.text();
      } catch (err) {
        clearTimeout(timer);
        const isTimeout = controller.signal.aborted;
        if (attempt < this.maxRetries) {
          attempt++;
          await sleep(this.retryBaseDelayMs * Math.pow(2, attempt - 1));
          continue;
        }
        if (isTimeout) {
          throw new NeatFormError(
            `NeatForm request to ${method} ${path} timed out after ${this.timeoutMs}ms.`,
            { status: 408, code: "request_timeout", cause: err },
          );
        }
        const detail = err instanceof Error ? err.message : String(err);
        throw new NeatFormError(
          redactKey(`Network failure calling NeatForm ${method} ${path}: ${detail}`, this.apiKey),
          { status: 0, code: "network_error", cause: err },
        );
      } finally {
        clearTimeout(timer);
      }

      const status = response.status;
      if (this._shouldRetryResponse(status, rawText) && attempt < this.maxRetries) {
        attempt++;
        const retryDelay = this._computeRetryDelayMs(response, rawText, attempt);
        await sleep(retryDelay);
        continue;
      }

      return {
        status,
        headers: response.headers,
        rawText,
      };
    }
  }

  _shouldRetryResponse(status, rawText) {
    if (status === 502 || status === 503 || status === 504) {
      return true;
    }
    if (status === 429) {
      try {
        const parsed = rawText ? JSON.parse(rawText) : null;
        if (isPlainObject(parsed)) {
          if (parsed.error === "monthly_quota_exceeded") return false;
          if (isPlainObject(parsed.error) && parsed.error.code === -32029) return false;
        }
      } catch {
        // Non-JSON edge rate-limit response is retryable.
      }
      return true;
    }
    return false;
  }

  _computeRetryDelayMs(response, rawText, attempt) {
    const retryAfterHeader = response.headers.get("retry-after");
    if (retryAfterHeader) {
      const sec = Number(retryAfterHeader);
      if (Number.isFinite(sec) && sec > 0) {
        return Math.min(5_000, Math.round(sec * 1000));
      }
    }
    try {
      const parsed = rawText ? JSON.parse(rawText) : null;
      if (isPlainObject(parsed) && typeof parsed.retry_after_seconds === "number" && parsed.retry_after_seconds > 0) {
        return Math.min(5_000, Math.round(parsed.retry_after_seconds * 1000));
      }
    } catch {
      // Fall back to exponential backoff.
    }
    return this.retryBaseDelayMs * Math.pow(2, attempt - 1);
  }
}

export { NeatForm as NeatFormApp };
export default NeatForm;

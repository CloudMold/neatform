import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN_PATH = path.join(__dirname, "index.mjs");
const TEST_KEY = "nf_live_smoke_secret_key_do_not_leak";

function runBridge({ env = {}, args = [], stdinWrites = [] } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN_PATH, ...args], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      resolve({ code, signal, stdout, stderr });
    });

    const writeAll = async () => {
      for (const write of stdinWrites) {
        if (typeof write === "string") {
          child.stdin.write(write);
        } else {
          await new Promise((r) => setTimeout(r, write.delayMs));
          child.stdin.write(write.data);
        }
      }
      child.stdin.end();
    };
    writeAll().catch(reject);
  });
}

function parseJsonLines(stdout) {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function startMockMcpServer() {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      const parsed = body ? JSON.parse(body) : null;
      received.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: parsed,
      });

      if (req.url === "/mcp/sse") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: { transport: "sse", ok: true },
          })}\n\n`,
        );
        return;
      }

      if (req.url === "/mcp/auth-fail") {
        res.writeHead(401, { "Content-Type": "text/plain" });
        res.end(`Unauthorized key ${TEST_KEY}`);
        return;
      }

      if (req.url === "/mcp/quota-fail") {
        res.writeHead(429, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Monthly quota exceeded (100/100)." }));
        return;
      }

      if (req.url === "/mcp/bad-gateway") {
        res.writeHead(502, { "Content-Type": "text/html" });
        res.end("<html><body>502 Bad Gateway</body></html>");
        return;
      }

      if (req.url === "/mcp/slow") {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: { late: true } }));
          }
        }, 600);
        return;
      }

      if (!parsed || typeof parsed !== "object") {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Bad JSON" }));
        return;
      }

      if (parsed.method === "initialize") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Mcp-Session-Id": "sess_mock_123",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: {
              protocolVersion: "2025-03-26",
              serverInfo: { name: "neatform-mcp", version: "3.0.0" },
              capabilities: { tools: {} },
            },
          }),
        );
        return;
      }

      if (parsed.method === "notifications/initialized") {
        res.writeHead(204);
        res.end();
        return;
      }

      if (parsed.method === "ping") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: {} }));
        return;
      }

      if (parsed.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: {
              tools: [
                { name: "neatform_list_models" },
                { name: "neatform_inspect" },
                { name: "neatform_generate" },
                { name: "neatform_repair" },
                { name: "neatform_get_job" },
                { name: "neatform_get_quota" },
              ],
            },
          }),
        );
        return;
      }

      if (parsed.method === "tools/call") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: {
              content: [{ type: "text", text: `called:${parsed.params?.name}` }],
            },
          }),
        );
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          error: { code: -32601, message: `Method not found: ${parsed.method}` },
        }),
      );
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        received,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function main() {
  // 1. --version and --help work without NEATFORM_API_KEY
  {
    const env = { NEATFORM_API_KEY: "" };
    const ver = await runBridge({ env, args: ["--version"] });
    assert.equal(ver.code, 0);
    assert.equal(ver.stdout.trim(), "3.0.0");

    const help = await runBridge({ env, args: ["--help"] });
    assert.equal(help.code, 0);
    assert.match(help.stderr, /NEATFORM_API_KEY/);
    assert.match(help.stderr, /https:\/\/neatform\.app\/developers/);
  }

  // 2. Missing NEATFORM_API_KEY exits cleanly with helpful stderr
  {
    const res = await runBridge({
      env: { NEATFORM_API_KEY: "   " },
      stdinWrites: [JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) + "\n"],
    });
    assert.equal(res.code, 1);
    assert.equal(res.stdout, "");
    assert.match(res.stderr, /NEATFORM_API_KEY/);
    assert.match(res.stderr, /https:\/\/neatform\.app\/developers/);
  }

  // 3. Invalid NEATFORM_MCP_URL exits cleanly with stderr
  {
    const res = await runBridge({
      env: { NEATFORM_API_KEY: TEST_KEY, NEATFORM_MCP_URL: "ftp://invalid.local/mcp" },
    });
    assert.equal(res.code, 1);
    assert.match(res.stderr, /Invalid NEATFORM_MCP_URL/);
    assert.ok(!res.stderr.includes(TEST_KEY), "must not leak API key");
  }

  const mock = await startMockMcpServer();
  try {
    // 4. Chunked stdio framing, initialize, notification (no stdout!), ping, tools/list, tools/call, session header
    {
      const initMsg = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", clientInfo: { name: "smoke", version: "1.0" }, capabilities: {} },
      });
      const half = Math.floor(initMsg.length / 2);

      const res = await runBridge({
        env: { NEATFORM_API_KEY: TEST_KEY, NEATFORM_MCP_URL: `${mock.baseUrl}/mcp` },
        stdinWrites: [
          "\n  \r\n",
          initMsg.slice(0, half),
          { delayMs: 15, data: initMsg.slice(half) + "\r\n" },
          JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n",
          "{not-valid-json\n",
          JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }) + "\n",
          JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }) + "\n",
          JSON.stringify({
            jsonrpc: "2.0",
            id: 4,
            method: "tools/call",
            params: { name: "neatform_list_models", arguments: {} },
          }), // intentionally omit trailing newline to verify EOF flush
        ],
      });

      assert.equal(res.code, 0, `unexpected exit ${res.code}, stderr=${res.stderr}`);
      const out = parseJsonLines(res.stdout);
      assert.equal(out.length, 5, `expected 4 responses + 1 parse error, got ${out.length}: ${res.stdout}`);

      assert.equal(out[0].id, 1);
      assert.equal(out[0].result.protocolVersion, "2025-03-26");
      assert.equal(out[0].result.serverInfo.name, "neatform-mcp");

      assert.equal(out[1].id, null);
      assert.equal(out[1].error.code, -32700);

      assert.equal(out[2].id, 2);
      assert.deepEqual(out[2].result, {});

      assert.equal(out[3].id, 3);
      assert.equal(out[3].result.tools.length, 6);

      assert.equal(out[4].id, 4);
      assert.equal(out[4].result.content[0].text, "called:neatform_list_models");

      // Confirm exact ordering and headers forwarded to upstream
      const methods = mock.received.map((r) => r.body.method);
      assert.deepEqual(methods, ["initialize", "notifications/initialized", "ping", "tools/list", "tools/call"]);
      for (const req of mock.received) {
        assert.equal(req.headers.authorization, `Bearer ${TEST_KEY}`);
        assert.equal(req.headers["content-type"], "application/json");
        assert.equal(req.headers.accept, "application/json, text/event-stream");
        assert.equal(req.headers["user-agent"], "neatform-mcp-stdio/3.0.0");
      }
      assert.equal(mock.received[1].headers["mcp-session-id"], "sess_mock_123");
      assert.equal(mock.received[3].headers["mcp-session-id"], "sess_mock_123");
    }

    // 5. SSE response decoding
    {
      const res = await runBridge({
        env: { NEATFORM_API_KEY: TEST_KEY, NEATFORM_MCP_URL: `${mock.baseUrl}/mcp/sse` },
        stdinWrites: [JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping" }) + "\n"],
      });
      assert.equal(res.code, 0);
      const out = parseJsonLines(res.stdout);
      assert.equal(out.length, 1);
      assert.equal(out[0].id, 9);
      assert.equal(out[0].result.transport, "sse");
    }

    // 6. HTTP 401 redacts API key and points to /developers
    {
      const res = await runBridge({
        env: { NEATFORM_API_KEY: TEST_KEY, NEATFORM_MCP_URL: `${mock.baseUrl}/mcp/auth-fail` },
        stdinWrites: [JSON.stringify({ jsonrpc: "2.0", id: 10, method: "tools/list" }) + "\n"],
      });
      assert.equal(res.code, 0);
      const out = parseJsonLines(res.stdout);
      assert.equal(out[0].id, 10);
      assert.equal(out[0].error.code, -32001);
      assert.match(out[0].error.message, /https:\/\/neatform\.app\/developers/);
      assert.ok(!res.stdout.includes(TEST_KEY), "must redact API key from stdout errors");
    }

    // 7. HTTP 429 maps to -32029 quota error
    {
      const res = await runBridge({
        env: { NEATFORM_API_KEY: TEST_KEY, NEATFORM_MCP_URL: `${mock.baseUrl}/mcp/quota-fail` },
        stdinWrites: [JSON.stringify({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "neatform_generate" } }) + "\n"],
      });
      assert.equal(res.code, 0);
      const out = parseJsonLines(res.stdout);
      assert.equal(out[0].id, 11);
      assert.equal(out[0].error.code, -32029);
      assert.match(out[0].error.message, /quota/i);
    }

    // 8. HTTP 502 HTML maps to clean JSON-RPC error
    {
      const res = await runBridge({
        env: { NEATFORM_API_KEY: TEST_KEY, NEATFORM_MCP_URL: `${mock.baseUrl}/mcp/bad-gateway` },
        stdinWrites: [JSON.stringify({ jsonrpc: "2.0", id: 12, method: "ping" }) + "\n"],
      });
      assert.equal(res.code, 0);
      const out = parseJsonLines(res.stdout);
      assert.equal(out[0].id, 12);
      assert.equal(out[0].error.code, -32000);
      assert.match(out[0].error.message, /HTTP 502/);
    }

    // 9. Timeout returns valid -32000 error object
    {
      const res = await runBridge({
        env: {
          NEATFORM_API_KEY: TEST_KEY,
          NEATFORM_MCP_URL: `${mock.baseUrl}/mcp/slow`,
          NEATFORM_TIMEOUT_MS: "150",
        },
        stdinWrites: [JSON.stringify({ jsonrpc: "2.0", id: 13, method: "ping" }) + "\n"],
      });
      assert.equal(res.code, 0);
      const out = parseJsonLines(res.stdout);
      assert.equal(out[0].id, 13);
      assert.equal(out[0].error.code, -32000);
      assert.match(out[0].error.message, /timed out after 150ms/);
    }
  } finally {
    await mock.close();
  }

  console.log("PASS: @neatform/mcp-server smoke tests (9/9 groups)");
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});

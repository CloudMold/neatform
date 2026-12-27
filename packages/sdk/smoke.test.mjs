import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import NeatFormDefault, {
  DEFAULT_BASE_URL,
  NeatForm,
  NeatFormApp,
  NeatFormError,
  SDK_VERSION,
  decodeBase64ToBytes,
  encodeBytesToBase64,
  inferTrackFromFileName,
} from "./index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.join(__dirname, "cli.mjs");
const TEST_KEY = "nf_live_test_placeholder_key_for_sdk_smoke";

function buildMinimalDstBytes() {
  const bytes = new Uint8Array(518);
  bytes.fill(0x20, 0, 511);
  const header = "LA:STAR_SMOKE      \rST:      1\rCO:  0\r+X:   10\r-X:   10\r+Y:   10\r-Y:   10\r";
  for (let i = 0; i < header.length; i++) {
    bytes[i] = header.charCodeAt(i);
  }
  bytes[511] = 0x1a;
  bytes[512] = 0x01;
  bytes[513] = 0x00;
  bytes[514] = 0x03;
  bytes[515] = 0x00;
  bytes[516] = 0x00;
  bytes[517] = 0xf3;
  return bytes;
}

function runCli(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c) => {
      stdout += c;
    });
    child.stderr.on("data", (c) => {
      stderr += c;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function startMockServer() {
  let transient503Count = 0;
  const requests = [];

  const repairedDstBytes = buildMinimalDstBytes();
  const generatedSvgText =
    '<svg xmlns="http://www.w3.org/2000/svg" width="215.9mm" height="279.4mm" viewBox="0 0 215.9 279.4"><text x="105" y="255" font-size="5">FIG. 1</text></svg>';

  const server = http.createServer((req, res) => {
    let rawBody = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      rawBody += chunk;
    });
    req.on("end", () => {
      let jsonBody = null;
      if (rawBody.trim()) {
        try {
          jsonBody = JSON.parse(rawBody);
        } catch {
          jsonBody = null;
        }
      }
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: jsonBody,
      });

      const auth = req.headers.authorization ?? "";

      // Public models endpoint
      if (req.method === "GET" && req.url === "/api/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            models: [
              {
                id: "nf-stitch-1.0",
                name: "NF-Stitch 1.0",
                version: "1.0",
                badge: "CHAMPION",
                family: "F6_ProcessAudio",
                tracks: ["B04"],
                status: "live",
                summary: "Tajima .DST stitch planner & repair model",
                benchmarks: "18 -> 85 PASS",
                supports_prompt_gen: true,
                supports_repair: true,
              },
              {
                id: "nf-vector-1.0",
                name: "NF-Vector 1.0",
                version: "1.0",
                badge: "CHAMPION",
                family: "F2_VectorDoc",
                tracks: ["N10"],
                status: "live",
                summary: "USPTO 37 CFR 1.84 SVG patent plate model",
                benchmarks: "0 -> 100 PASS",
                supports_prompt_gen: true,
                supports_repair: true,
              },
            ],
            upcoming: [],
          }),
        );
        return;
      }

      // Transient 503 test route
      if (req.url === "/flaky/api/v1/models") {
        transient503Count++;
        if (transient503Count === 1) {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "service_temporarily_unavailable" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, models: [{ id: "nf-core-router", tracks: ["B04"] }] }));
        return;
      }

      // Slow timeout test route
      if (req.url === "/slow/api/v1/models") {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, models: [] }));
          }
        }, 450);
        return;
      }

      // Quota-exhausted 429 route (must NOT retry)
      if (req.url === "/quota-exhausted/api/v1/generate") {
        res.writeHead(429, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: "monthly_quota_exceeded",
            quota: { monthly_quota: 100, used_this_month: 100, remaining: 0 },
          }),
        );
        return;
      }

      // Auth check for protected v1 & MCP routes
      if (auth !== `Bearer ${TEST_KEY}`) {
        if (req.url === "/api/mcp") {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: jsonBody?.id ?? null,
              error: {
                code: -32001,
                message: `Invalid key in header: ${auth}`,
                data: { error: "invalid_api_key" },
              },
            }),
          );
          return;
        }
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_api_key", detail: `Rejected ${auth}` }));
        return;
      }

      if (req.method === "GET" && req.url === "/api/v1/quota") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            plan_tier: "pro",
            monthly_quota: 5000,
            used_this_month: 42,
            remaining: 4958,
            period_month: "2026-12",
            reset_at: "2027-01-01T00:00:00.000Z",
            quota: {
              plan_tier: "pro",
              monthly_quota: 5000,
              used_this_month: 42,
              remaining: 4958,
              period_month: "2026-12",
              reset_at: "2027-01-01T00:00:00.000Z",
            },
          }),
        );
        return;
      }

      if (req.method === "POST" && req.url === "/api/v1/inspect") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            track_id: jsonBody.track_id,
            file_name: jsonBody.file_name,
            result: {
              track_id: jsonBody.track_id,
              verifier_version: "1.0.0",
              file_name: jsonBody.file_name,
              file_size_bytes: 518,
              readiness_score: 18,
              passed: false,
              summary: "Bird-nest cluster and untrimmed jump detected.",
              metrics: {
                compile_ok: true,
                geom_or_vis_score: 0.9,
                rule_or_physics_score: 0.25,
                editability_score: 0.8,
                degen_penalty: 0.0,
                reward: 0.18,
              },
              diagnostics: [
                {
                  code: "DST_BIRDNEST_DENSITY",
                  severity: "error",
                  message: "High stitch accumulation in 0.3mm cell.",
                  suggestion: "Coalesce stacked micro-stitches.",
                },
              ],
              metadata: { stitch_count: 2550 },
            },
          }),
        );
        return;
      }

      if (req.method === "POST" && req.url === "/api/v1/repair") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            track_id: jsonBody.track_id,
            supported: true,
            file_name: jsonBody.file_name,
            output_file_name: jsonBody.file_name.replace(/\.dst$/i, "-fixed.dst"),
            mime_type: "application/octet-stream",
            actions: [
              "Coalesced 38 stacked micro-stitch records.",
              "Rebuilt 512-byte Tajima header and appended END (0xF3).",
            ],
            before: { readiness_score: 18, passed: false, diagnostics: [] },
            after: { readiness_score: 85, passed: true, diagnostics: [] },
            content_base64: encodeBytesToBase64(repairedDstBytes),
          }),
        );
        return;
      }

      if (req.method === "POST" && req.url === "/api/v1/generate") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            track_id: jsonBody.track_id,
            model_id: jsonBody.model_id ?? "nf-vector-1.0",
            engine_used: "rlvr_opev",
            ai_calls_made: jsonBody.use_ai ? 1 : 0,
            file_name: "patent-fig1.svg",
            mime_type: "image/svg+xml",
            content_base64: encodeBytesToBase64(new TextEncoder().encode(generatedSvgText)),
            content_text: generatedSvgText,
            verifier_score: 100,
            verdict: "PASS",
            diagnostics_count: 0,
            repair_actions: [],
            agent_trace: [{ round: 1, phase: "verify", note: "100/100 § 1.84 compliant", score: 100, status: "pass" }],
            rationale: "Framed inside US Letter sight box with pure #000000 strokes.",
            duration_ms: 42,
          }),
        );
        return;
      }

      if (req.method === "GET" && req.url?.startsWith("/api/v1/jobs/")) {
        const jobId = decodeURIComponent(req.url.slice("/api/v1/jobs/".length));
        if (jobId === "missing-job") {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "job_not_found" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: jobId,
            track_id: "B03",
            verifier_version: "1.0.0",
            file_name: "flange.dxf",
            file_size_bytes: 32624,
            status: "completed",
            credits_charged: 1,
            summary: { readiness_score: 95, passed: true },
            error_code: null,
            error_message: null,
            expires_at: 1800000000000,
            created_at: 1799900000000,
            download_url: `/api/jobs/${jobId}/download?sig=ok`,
            download_ttl_seconds: 900,
          }),
        );
        return;
      }

      if (req.method === "POST" && req.url === "/api/mcp") {
        const toolName = jsonBody?.params?.name;
        if (toolName === "neatform_sse_demo") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Mcp-Session-Id": "sess_neatform_v35",
          });
          res.end(
            `event: message\ndata: ${JSON.stringify({
              jsonrpc: "2.0",
              id: jsonBody.id,
              result: {
                content: [{ type: "text", text: JSON.stringify({ ok: true, transport: "sse" }) }],
                structuredContent: { ok: true, transport: "sse" },
                isError: false,
              },
            })}\n\n`,
          );
          return;
        }
        if (toolName === "neatform_fail_tool") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: jsonBody.id,
              result: {
                content: [{ type: "text", text: JSON.stringify({ ok: false, error: "empty_file_payload" }) }],
                structuredContent: { ok: false, error: "empty_file_payload" },
                isError: true,
              },
            }),
          );
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Mcp-Session-Id": "sess_neatform_v35",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: jsonBody.id,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    ok: true,
                    tool_called: toolName,
                    received_session: req.headers["mcp-session-id"] ?? null,
                    args: jsonBody?.params?.arguments ?? {},
                  }),
                },
              ],
              structuredContent: {
                ok: true,
                tool_called: toolName,
                received_session: req.headers["mcp-session-id"] ?? null,
                args: jsonBody?.params?.arguments ?? {},
              },
              isError: false,
            },
          }),
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        requests,
        repairedDstBytes,
        generatedSvgText,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function runTests() {
  const mock = await startMockServer();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "neatform-sdk-smoke-"));
  let passed = 0;

  try {
    // 1. Exports, constants, URL normalization & binary helpers
    assert.equal(SDK_VERSION, "3.5.0");
    assert.equal(DEFAULT_BASE_URL, "https://neatform.app");
    assert.equal(NeatFormDefault, NeatForm);
    assert.equal(NeatFormApp, NeatForm);
    assert.equal(inferTrackFromFileName("Star.DST"), "B04");
    assert.equal(inferTrackFromFileName("plate.svg"), "N10");
    assert.equal(inferTrackFromFileName("flange.dxf"), "B03");
    assert.equal(inferTrackFromFileName("stella.psd"), "B11");
    assert.equal(inferTrackFromFileName("unknown.bin"), null);

    const sampleBytes = buildMinimalDstBytes();
    const b64 = encodeBytesToBase64(sampleBytes);
    assert.deepEqual(decodeBase64ToBytes(b64), sampleBytes);

    const normalizedClient = new NeatForm({ baseUrl: `${mock.baseUrl}/api/v1/` });
    assert.equal(normalizedClient.baseUrl, mock.baseUrl);
    passed++;

    // 2. Client: models() & quota()
    const client = new NeatForm({
      apiKey: TEST_KEY,
      baseUrl: mock.baseUrl,
      timeoutMs: 5_000,
      retryBaseDelayMs: 20,
    });

    const modelsRes = await client.models();
    assert.equal(modelsRes.ok, true);
    assert.equal(modelsRes.models.length, 2);
    assert.equal(modelsRes.models[0].id, "nf-stitch-1.0");

    const quotaRes = await client.quota();
    assert.equal(quotaRes.ok, true);
    assert.equal(quotaRes.monthly_quota, 5000);
    assert.equal(quotaRes.remaining, 4958);
    passed++;

    // 3. Client: inspect(), repair(), generate(), getJob()
    const inspectRes = await client.inspect({
      trackId: "B04",
      fileName: "star-birdnest.dst",
      bytes: sampleBytes,
    });
    assert.equal(inspectRes.ok, true);
    assert.equal(inspectRes.result.readiness_score, 18);
    assert.equal(inspectRes.result.passed, false);

    await assert.rejects(
      () => client.inspect({ trackId: "B04", fileName: "empty.dst" }),
      (err) => err instanceof NeatFormError && err.status === 400 && err.code === "content_required",
    );

    const repairRes = await client.repair({
      trackId: "B04",
      fileName: "star-birdnest.dst",
      contentBase64: b64,
    });
    assert.equal(repairRes.ok, true);
    assert.equal(repairRes.before.readiness_score, 18);
    assert.equal(repairRes.after.readiness_score, 85);
    assert.deepEqual(decodeBase64ToBytes(repairRes.content_base64), mock.repairedDstBytes);

    const genRes = await client.generate({
      trackId: "N10",
      prompt: "Tesla wireless coil cross-section, FIG. 1",
      modelId: "nf-vector-1.0",
      useAi: true,
      params: { sheet: "letter" },
    });
    assert.equal(genRes.ok, true);
    assert.equal(genRes.verifier_score, 100);
    assert.equal(genRes.ai_calls_made, 1);

    const jobRes = await client.getJob("job_12345");
    assert.equal(jobRes.id, "job_12345");
    assert.equal(jobRes.status, "completed");

    await assert.rejects(
      () => client.getJob("missing-job"),
      (err) => err instanceof NeatFormError && err.status === 404 && err.code === "job_not_found",
    );
    passed++;

    // 4. Client: mcpCall() JSON-RPC 2.0 + SSE + Session ID propagation + tool errors
    const sseMcp = await client.mcpCall("neatform_sse_demo", {});
    assert.equal(sseMcp.ok, true);
    assert.equal(sseMcp.structuredContent.transport, "sse");

    const jsonMcp = await client.mcpCall("neatform_list_models", { track_id: "B04" });
    assert.equal(jsonMcp.ok, true);
    assert.equal(jsonMcp.structuredContent.tool_called, "neatform_list_models");
    assert.equal(jsonMcp.structuredContent.received_session, "sess_neatform_v35");

    await assert.rejects(
      () => client.mcpCall("neatform_fail_tool", {}),
      (err) => err instanceof NeatFormError && err.status === 422 && err.code === "empty_file_payload",
    );
    passed++;

    // 5. Retries, timeouts, non-retryable quota 429, and key redaction on 401
    const flakyClient = new NeatForm({
      apiKey: TEST_KEY,
      baseUrl: `${mock.baseUrl}/flaky`,
      maxRetries: 2,
      retryBaseDelayMs: 15,
    });
    const recovered = await flakyClient.models();
    assert.equal(recovered.ok, true);
    assert.equal(recovered.models[0].id, "nf-core-router");

    const slowClient = new NeatForm({
      apiKey: TEST_KEY,
      baseUrl: `${mock.baseUrl}/slow`,
      timeoutMs: 90,
      maxRetries: 0,
    });
    await assert.rejects(
      () => slowClient.models(),
      (err) => err instanceof NeatFormError && err.status === 408 && err.code === "request_timeout",
    );

    const beforeQuotaReqs = mock.requests.length;
    const quotaClient = new NeatForm({
      apiKey: TEST_KEY,
      baseUrl: `${mock.baseUrl}/quota-exhausted`,
      maxRetries: 3,
      retryBaseDelayMs: 10,
    });
    await assert.rejects(
      () => quotaClient.generate({ trackId: "N10", prompt: "Gear plate" }),
      (err) => err instanceof NeatFormError && err.status === 429 && err.code === "monthly_quota_exceeded",
    );
    // Must NOT retry monthly_quota_exceeded!
    assert.equal(mock.requests.length - beforeQuotaReqs, 1);

    const badKey = "nf_live_test_invalid_placeholder_redacted";
    const badClient = new NeatForm({ apiKey: badKey, baseUrl: mock.baseUrl, maxRetries: 0 });
    await assert.rejects(
      () => badClient.quota(),
      (err) =>
        err instanceof NeatFormError &&
        err.status === 401 &&
        err.code === "invalid_api_key" &&
        !err.message.includes(badKey),
    );
    await assert.rejects(
      () => badClient.mcpCall("neatform_get_quota"),
      (err) =>
        err instanceof NeatFormError &&
        err.status === 401 &&
        err.code === "invalid_api_key" &&
        !err.message.includes(badKey),
    );
    passed++;

    // 6. CLI end-to-end: --version, models, inspect, repair -o, generate -o, quota
    const verCli = await runCli(["--version"]);
    assert.equal(verCli.code, 0);
    assert.equal(verCli.stdout.trim(), "3.5.0");

    const cliEnv = {
      NEATFORM_API_KEY: TEST_KEY,
      NEATFORM_BASE_URL: mock.baseUrl,
    };

    const modelsCli = await runCli(["models", "--track", "B04", "--json"], cliEnv);
    assert.equal(modelsCli.code, 0);
    const parsedModelsCli = JSON.parse(modelsCli.stdout);
    assert.equal(parsedModelsCli.models.length, 1);
    assert.equal(parsedModelsCli.models[0].id, "nf-stitch-1.0");

    const inputDstPath = path.join(tmpDir, "star-input.dst");
    const fixedDstPath = path.join(tmpDir, "fixed.dst");
    const genSvgPath = path.join(tmpDir, "generated-plate.svg");
    await fs.writeFile(inputDstPath, sampleBytes);

    const inspectCli = await runCli(["inspect", inputDstPath, "--track", "B04", "--strict"], cliEnv);
    assert.equal(inspectCli.code, 2);
    assert.match(inspectCli.stdout, /\[FAIL\].*readiness=18\/100/);

    const repairCli = await runCli(["repair", inputDstPath, "-o", fixedDstPath], cliEnv);
    assert.equal(repairCli.code, 0);
    assert.match(repairCli.stdout, /\[REPAIRED\].*18 -> 85/);
    const fixedOnDisk = new Uint8Array(await fs.readFile(fixedDstPath));
    assert.deepEqual(fixedOnDisk, mock.repairedDstBytes);

    const genCli = await runCli(
      ["generate", "--track", "N10", "--prompt", "Planetary gear assembly, FIG. 1", "-o", genSvgPath],
      cliEnv,
    );
    assert.equal(genCli.code, 0);
    assert.match(genCli.stdout, /\[PASS\] Generated patent-fig1\.svg/);
    const svgOnDisk = await fs.readFile(genSvgPath, "utf8");
    assert.equal(svgOnDisk, mock.generatedSvgText);

    const quotaCli = await runCli(["quota", "--json"], cliEnv);
    assert.equal(quotaCli.code, 0);
    assert.equal(JSON.parse(quotaCli.stdout).remaining, 4958);
    passed++;

    process.stdout.write(`[@neatform/sdk smoke] PASS (${passed}/${passed} test groups)\n`);
  } finally {
    await mock.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  process.stderr.write(`[@neatform/sdk smoke] FAIL: ${err?.stack ?? err}\n`);
  process.exit(1);
});

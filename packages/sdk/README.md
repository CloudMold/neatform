# `@neatform/sdk`

Official **zero-dependency** TypeScript / ESM SDK and CLI for **[NeatForm](https://neatform.app)** — turn rough drafts and AI outputs into deterministic, machine-executable production files across **Tajima `.DST` embroidery (`B04`)**, **USPTO `37 CFR § 1.84` patent `.SVG` (`N10`)**, **Laser/CNC `.DXF` (`B03`)**, and **Live2D Cubism `.PSD` rigs (`B11`)**.

- **Zero Runtime Dependencies** — pure Web Platform `fetch`, `AbortController`, `Uint8Array`, and `URL`.
- **Universal Runtime Support** — works out of the box in **Node.js `>= 18`**, **Browsers**, **Cloudflare Workers**, **Deno**, and **Bun**.
- **Complete TypeScript Declarations** — ships full `.d.ts` types for REST v1 responses, verifier diagnostics, MCP JSON-RPC 2.0 tool calls, and typed `NeatFormError` exceptions.
- **Built-in `neatform` CLI** — preflight-gate CI pipelines, batch-repair defective production assets, or synthesize verified artifacts from your terminal.

---

## Installation

```bash
npm install @neatform/sdk
```

Create an API key (`nf_live_...`) at **[https://neatform.app/developers](https://neatform.app/developers)** (`100` free API/MCP calls per month included).

---

## 30-Second Quickstart

```ts
import { NeatForm, NeatFormError, decodeBase64ToBytes } from "@neatform/sdk";

const app = new NeatForm({
  apiKey: process.env.NEATFORM_API_KEY, // or pass "nf_live_..." directly
});

// 1. Deterministic Preflight Inspection
const audit = await app.inspect({
  trackId: "N10",
  fileName: "fig1-draft.svg",
  contentText: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000">...</svg>',
});
console.log(audit.result.readiness_score, audit.result.passed, audit.result.diagnostics);

// 2. Deterministic Auto-Repair (returns before/after scores + fixed binary/vector bytes)
const fixed = await app.repair({
  trackId: "B04",
  fileName: "star-birdnest.dst",
  bytes: rawDstUint8Array,
});
console.log(`${fixed.before.readiness_score} -> ${fixed.after?.readiness_score}`, fixed.actions);
const fixedDstBytes = decodeBase64ToBytes(fixed.content_base64);

// 3. Prompt -> Verified Production Artifact via NF-* RLVR Model Series
const generated = await app.generate({
  trackId: "N10",
  modelId: "nf-vector-1.0",
  prompt: "Exploded helical planetary gear assembly, US Letter, 6 reference callouts, FIG. 1",
  useAi: true,
});
console.log(generated.verdict, generated.verifier_score, generated.file_name);
```

---

## SDK API Reference

### `new NeatForm(options?)`

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `apiKey` | `string` | `process.env.NEATFORM_API_KEY` | Bearer API key (`nf_live_...`) |
| `baseUrl` | `string` | `"https://neatform.app"` | API origin (`NEATFORM_BASE_URL` supported) |
| `timeoutMs` | `number` | `30000` | Per-request timeout in ms (`50`–`300000`) |
| `maxRetries` | `number` | `2` | Automatic exponential-backoff retries on `502`/`503`/`504`, transient `429`, and timeouts |
| `fetch` | `typeof fetch` | `globalThis.fetch` | Custom `fetch` implementation for Workers bindings or tests |

### Core Methods

- **`app.models()`** — `GET /api/v1/models` — List `NF-*` RLVR model series, supported tracks, and benchmarks (`0` quota units).
- **`app.quota()`** — `GET /api/v1/quota` — Inspect current plan tier, monthly usage, remaining calls, and reset date (`0` quota units).
- **`app.inspect({ trackId, fileName, contentBase64?, contentText?, bytes? })`** — `POST /api/v1/inspect` — Run deterministic format & physics/statutory verification (`1` quota unit).
- **`app.repair({ trackId, fileName, contentBase64?, contentText?, bytes? })`** — `POST /api/v1/repair` — Deterministically repair `.DST`, `.SVG`, `.DXF` or emit a non-destructive `.PSD` Live2D rigging blueprint (`1` quota unit).
- **`app.generate({ trackId, prompt, modelId?, useAi?, params? })`** — `POST /api/v1/generate` — Generate a verified production artifact with rollback-guarded OPEV trace (`1` quota unit).
- **`app.getJob(jobId)`** — `GET /api/v1/jobs/:id` — Retrieve cloud sandbox job status and signed download URL (`0` quota units).
- **`app.mcpCall(toolName, args?)`** — `POST /api/mcp` — Call any Streamable HTTP MCP tool (`neatform_list_models`, `neatform_inspect`, `neatform_repair`, `neatform_generate`, `neatform_get_job`, `neatform_get_quota`) directly via JSON-RPC 2.0.

### Typed Error Handling (`NeatFormError`)

```ts
try {
  await app.quota();
} catch (err) {
  if (err instanceof NeatFormError) {
    console.error(err.status, err.code, err.details);
    // e.g. 401 "invalid_api_key" or 429 "monthly_quota_exceeded"
  }
}
```

---

## `neatform` CLI Quickstart

```bash
export NEATFORM_API_KEY="nf_live_your_key"

# 1. List available NF-* RLVR models
npx @neatform/sdk models

# 2. Preflight-check an embroidery .DST file (use --strict in CI to exit 2 on FAIL)
neatform inspect ./samples/badge.dst --track B04 --strict

# 3. Auto-repair a defective .DST / .SVG / .DXF file to disk
neatform repair ./samples/b04-birdnest-demo.dst -o ./fixed.dst

# 4. Generate a USPTO 37 CFR § 1.84 compliant SVG plate from prompt
neatform generate --track N10 --prompt "Cross-section check valve assembly, FIG. 2" -o ./fig2.svg

# 5. Check remaining monthly quota
neatform quota --json
```

---

## NeatForm MIT Open-Core Suite

| Package | Role | License |
| :--- | :--- | :---: |
| **`@neatform/verifiers`** | 100% offline deterministic binary/vector parsers & L1 repairers (`.DST`, `.SVG`, `.DXF`, `.PSD`) | `MIT` |
| **`@neatform/sdk`** | Zero-dependency TypeScript/ESM client & `neatform` CLI for REST v1 & Streamable HTTP MCP | `MIT` |
| **`@neatform/mcp-server`** | Local `stdio` JSON-RPC 2.0 MCP bridge for Claude Code, Codex CLI, Cursor, and Antigravity | `MIT` |

## License

MIT © 2026 NeatForm / CloudMold

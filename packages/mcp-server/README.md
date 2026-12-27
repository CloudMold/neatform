# `@neatform/mcp-server`

Zero-dependency local **`stdio` MCP bridge** (Node 18+) for [NeatForm](https://neatform.app/developers). It forwards newline-delimited JSON-RPC 2.0 MCP traffic from local coding agents to the NeatForm Remote Streamable HTTP MCP endpoint (`https://neatform.app/api/mcp`) with Bearer authentication.

> **Prefer Remote HTTP?** Most modern MCP clients can connect directly to `https://neatform.app/api/mcp` without installing a local process. Use this bridge when a client only supports `stdio`.

## Quick Start

1. Create an API key (`nf_live_...`) at [https://neatform.app/developers](https://neatform.app/developers).
2. Run the bridge with `NEATFORM_API_KEY`:

```bash
NEATFORM_API_KEY=nf_live_your_key node packages/mcp-server/index.mjs
```

Or via `npx` once published:

```bash
NEATFORM_API_KEY=nf_live_your_key npx -y @neatform/mcp-server
```

## Environment Variables

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `NEATFORM_API_KEY` | Yes | — | NeatForm API key sent as `Authorization: Bearer ...` |
| `NEATFORM_MCP_URL` | No | `https://neatform.app/api/mcp` | Remote Streamable HTTP MCP server URL |
| `NEATFORM_TIMEOUT_MS` | No | `30000` | Per-request timeout in milliseconds (`100`–`300000`) |
| `NEATFORM_DEBUG` | No | — | Set to `1` for redacted diagnostic logs on `stderr` |

## Client Configuration (`stdio`)

```json
{
  "mcpServers": {
    "neatform": {
      "command": "node",
      "args": ["/absolute/path/to/specforge-platform/packages/mcp-server/index.mjs"],
      "env": {
        "NEATFORM_API_KEY": "nf_live_your_key"
      }
    }
  }
}
```

## Available MCP Tools (6)

- `neatform_list_models` — List NeatForm Model Series (`NF-Core Router`, `NF-Vector 1.0`, `NF-Stitch 1.0`, `NF-Rig 1.0`, `NF-CAD 0.9`)
- `neatform_inspect` — Run deterministic preflight inspection on `.dst`, `.svg`, `.dxf`, or `.psd` files
- `neatform_generate` — Generate verified production artifacts from natural-language prompts
- `neatform_repair` — Deterministically auto-repair defective production files and return before/after scores
- `neatform_get_job` — Fetch a cloud job record scoped to the API key owner
- `neatform_get_quota` — Check current monthly quota usage and reset date

## Behavior & Security

- Zero runtime dependencies; requires Node.js `>=18`.
- Preserves strict FIFO message ordering (`initialize` → `notifications/initialized` → `tools/list` → `tools/call`).
- Never emits bogus `stdout` responses for `notifications/*`.
- Tracks and forwards `Mcp-Session-Id` across requests and decodes both `application/json` and `text/event-stream` SSE responses.
- Maps HTTP errors (`401`/`403` → `-32001`, `429` → `-32029`, timeouts/5xx → `-32000`) into valid JSON-RPC 2.0 error objects and redacts `NEATFORM_API_KEY` from logs and errors.
- Missing `NEATFORM_API_KEY` exits cleanly with code `1` and setup instructions on `stderr` pointing to [https://neatform.app/developers](https://neatform.app/developers).

## Smoke Test

```bash
node packages/mcp-server/smoke.test.mjs
```

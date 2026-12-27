# NeatForm Open-Core (`@neatform/*`)

**Open-Source Preflight Core. Cloud Scale.**

NeatForm audits format rules and assists draft repair for Tajima `.DST`, USPTO `37 CFR § 1.84` `.SVG`, Laser/CNC `.DXF`, and Live2D Cubism `.PSD` workflows. This repository contains NeatForm's **MIT-licensed, zero-dependency Open-Core developer suite**:

| Package | Path | Description | License |
| :--- | :--- | :--- | :---: |
| **`@neatform/verifiers`** | [`packages/verifiers`](./packages/verifiers) | 100% offline deterministic binary & vector verifiers + L1 auto-repairers for Tajima `.DST`, USPTO `37 CFR § 1.84` `.SVG`, Laser/CNC `.DXF`, and Live2D Cubism `.PSD` (`25/25` golden fixture tests). | `MIT` |
| **`@neatform/sdk`** | [`packages/sdk`](./packages/sdk) | Official zero-dependency TypeScript/ESM SDK and `neatform` CLI for Node `>= 18`, Browsers, and Cloudflare Workers. | `MIT` |
| **`@neatform/mcp-server`** | [`packages/mcp-server`](./packages/mcp-server) | Lightweight local `stdio` JSON-RPC 2.0 Model Context Protocol bridge for Claude Code, Codex CLI, Cursor, and Antigravity. | `MIT` |

---

## Quickstart

```bash
npm install @neatform/sdk @neatform/verifiers
```

### 1. Offline Local Verification & L1 Auto-Repair (`@neatform/verifiers`)

```ts
import { verifyFile, autoRepairFile } from "@neatform/verifiers";

const check = verifyFile("B04", "star.dst", rawDstBytes);
const fixed = autoRepairFile("B04", "star.dst", rawDstBytes);
console.log(`${check.readiness_score} -> ${fixed.after?.readiness_score}`);
```

### 2. Cloud RLVR Synthesis, Inspection & MCP (`@neatform/sdk`)

```ts
import { NeatForm } from "@neatform/sdk";

const neatform = new NeatForm({ apiKey: process.env.NEATFORM_API_KEY });
const plate = await neatform.generate({
  trackId: "N10",
  modelId: "nf-vector-1.0",
  prompt: "Exploded planetary gear train, US Letter, 6 callouts, FIG. 1",
  useAi: true,
});
```

### 3. CLI (`neatform`) & Coding Agent Bridge (`@neatform/mcp-server`)

```bash
NEATFORM_API_KEY=nf_live_your_key npx @neatform/sdk repair ./badge.dst -o ./badge-fixed.dst
NEATFORM_API_KEY=nf_live_your_key npx @neatform/mcp-server
```

---

## Transparent Open-Core Architecture

| Capability | MIT Open-Core (This Repo) | NeatForm Cloud (`neatform.app`) |
| :--- | :---: | :---: |
| Binary & geometry parsers (`.DST`, `.SVG`, `.DXF`, `.PSD`) | **MIT Open-Source** | Hosted REST v1 & MCP |
| Deterministic physics & statutory rule verifiers | **MIT Open-Source** | Hosted REST v1 & MCP |
| Single-pass L1 deterministic auto-repair & golden fixtures | **MIT Open-Source** | Hosted REST v1 & MCP |
| Zero-dependency TypeScript/ESM SDK, CLI & `stdio` MCP bridge | **MIT Open-Source** | Streamable HTTP `/api/mcp` |
| `NF-Vector` / `NF-Stitch` / `NF-CAD` / `NF-Rig` 13K-trajectory RLVR models | — | **Managed GPU Cloud** |
| Multi-round `OPEV` Agent Loop with Rollback Guard & 5-toolchain sandbox | — | **Managed Cloud Sandbox** |
| Smart Canvas cloud persistence, team API keys & enterprise quotas | — | **NeatForm Cloud** |

## License

MIT © 2026 NeatForm / CloudMold

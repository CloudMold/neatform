# `@neatform/verifiers`

Zero-dependency, **100% offline deterministic binary & geometry verifiers + L1 auto-repair engines** for industrial production formats:

- **`B04` — Tajima Embroidery (`.DST`)**: 512-byte ASCII header parser (`LA`, `ST`, `CO`, `+X/-X/+Y/-Y`, `0x1A` sentinel), balanced-ternary 3-byte stitch matrix decoder/encoder (`stitch`, `jump`, `color_change`, `0x00 0x00 0xF3` EOF), bird-nest density grid (`0.3 mm` cell accumulation), untrimmed jump (`> 12.1 mm`) and micro-stitch (`< 0.3 mm`) linting, and deterministic stitch coalescing / jump splitting.
- **`N10` — USPTO `37 CFR § 1.84` Patent Drawings (`.SVG`)**: statutory US Letter (`215.9 × 279.4 mm`) & A4 (`210 × 297 mm`) sight-box solver (`top >= 25 mm`, `left >= 25 mm`, `right >= 15 mm`, `bottom >= 10 mm`), pure `#000000` India-ink enforcement, gradient/filter stripping, minimum `0.18 mm` stroke-width check, `FIG.` & callout numeral verification, XXE/XSS XML sanitization, and automatic legal sight-frame reframing.
- **`B03` — Laser & CNC Sheet-Metal CAD (`.DXF` / `.SVG`)**: ASCII DXF section & entity parser (`LINE`, `LWPOLYLINE`, `POLYLINE`, `CIRCLE`, `ARC`, `SPLINE`), planar endpoint topology graph for open-contour kerf gaps, duplicate cut-entity overlap removal (preventing laser double-burn), zero-length & sub-kerf (`< 0.5 mm`) feature detection, and deterministic contour closure.
- **`B11` — Live2D Cubism Character Rigging (`.PSD`)**: raw `8BPS` binary header & layer-record parser (color mode, bit depth, `lsct` section folder dividers, UTF-16 `luni` Unicode layer names across EN / ZH / JA), 12-category Cubism rigging taxonomy audit, and non-destructive JSON remediation blueprint synthesis (artist pixel channels are never mutated).

Runs identically in **Browsers**, **Node.js `>= 18`**, and **Cloudflare Workers** with **zero network calls** and **zero runtime dependencies**.

---

## Installation

```bash
npm install @neatform/verifiers
```

---

## Quickstart: Offline Verification & L1 Auto-Repair

```ts
import { verifyFile, autoRepairFile } from "@neatform/verifiers";

// 1. Verify raw binary or vector bytes locally (0 network calls)
const report = verifyFile("B04", "star-demo.dst", dstUint8Array);
console.log({
  score: report.readiness_score, // 0..100
  passed: report.passed,         // boolean (score >= 70 && zero error-severity diagnostics)
  reward: report.metrics.reward, // multiplicative RLVR gate reward in [0, 1]
  diagnostics: report.diagnostics,
});

// 2. Run deterministic L1 auto-repair locally
const repaired = autoRepairFile("B04", "star-demo.dst", dstUint8Array);
console.log({
  outputFile: repaired.output_file_name,
  before: repaired.before.readiness_score, // e.g. 18
  after: repaired.after?.readiness_score,  // e.g. 85 (PASS)
  actions: repaired.actions,
});
```

---

## Multiplicative RLVR Reward Gate

These exact deterministic verifiers serve both as local preflight linters and as the **ground-truth reward function** for NeatForm's 13,000-trajectory **RLVR-GRPO** model training (`NF-Stitch 1.0`, `NF-Vector 1.0`, `NF-CAD 0.9`, `NF-Rig 1.0`):

$$R = \mathbb{I}(\text{compile\_ok}) \cdot s_{\text{geom}} \cdot s_{\text{rule}} \cdot s_{\text{edit}} \cdot (1 - p_{\text{degen}}) \in [0, 1]$$

Any binary corruption, unclosed XML/DXF structure, or magic-byte mismatch sets `compile_ok = false`, immediately gating `reward = 0` so RL policies cannot reward-hack broken files.

---

## Exported API Surface

| Function | Track | Description |
| :--- | :---: | :--- |
| `verifyFile(trackId, fileName, bytes, options?)` | All | Unified entry point returning `VerifyResult` + sanitized `preview_svg` |
| `autoRepairFile(trackId, fileName, bytes)` | All | Unified L1 repairer returning `RepairResult` (`output_bytes`, `before`, `after`, `actions`) |
| `verifyEmbroideryDst` / `repairEmbroideryDst` | `B04` | Tajima `.DST` binary verifier, `parseDstHeader`, `decodeDstRecord`, `encodeDstRecord` |
| `verifyPatentSvg` / `repairPatentSvg` | `N10` | USPTO `37 CFR § 1.84` `.SVG` verifier & sight-frame auto-reframer |
| `verifyCadDxfSvg` / `repairCadDxf` | `B03` | Laser/CNC `.DXF` topology verifier, gap closer & duplicate-line deduplicator |
| `verifyLive2dPsd` / `buildLive2dRemediationPlan` | `B11` | `8BPS` `.PSD` binary layer parser (`parsePsd`) & Cubism JSON blueprint builder |
| `validateMagicBytes` / `sanitizeSvg` | Security | Magic-byte validator, zip-bomb detector, XXE/XSS XML guard & SVG preview sanitizer |
| `SAMPLE_FILES` | Fixtures | Manifest of 8 permissive-license (`MIT` / `Zlib` / `Public Domain`) golden test fixtures |

---

## Golden Fixture Test Suite (`25/25`)

All fixtures under `samples/` carry clean open-source provenance (`Embroidermodder` Zlib, U.S. Patent `649,621` Public Domain, `3wheels-AI` MIT, `zeikar/iki` MIT — see [`samples/ATTRIBUTION.md`](./samples/ATTRIBUTION.md)).

```bash
npm test
npm run typecheck
```

## License

MIT © 2026 NeatForm / CloudMold

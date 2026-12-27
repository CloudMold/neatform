export type TrackId = 'B04' | 'N10' | 'B03' | 'B11';

export type Severity = 'error' | 'warning' | 'info';

export interface DiagnosticLocation {
  x?: number;
  y?: number;
  layer?: string;
  page?: number;
  line?: number;
}

export interface Diagnostic {
  code: string;
  severity: Severity;
  message: string;
  suggestion: string;
  location?: DiagnosticLocation;
}

export interface VerifyMetrics {
  compile_ok: boolean;
  geom_or_vis_score: number;      // [0, 1]
  rule_or_physics_score: number;  // [0, 1]
  editability_score: number;      // [0, 1]
  degen_penalty: number;          // [0, 1]
  reward: number;                 // multiplicative gate score
  [key: string]: number | boolean | string | undefined;
}

export interface VerifyResult {
  track_id: TrackId;
  verifier_version: string;       // e.g. '1.0.0'
  file_name: string;
  file_size_bytes: number;
  readiness_score: number;        // 0-100 integer
  passed: boolean;
  summary: string;
  metrics: VerifyMetrics;
  diagnostics: Diagnostic[];
  preview_svg?: string;           // STRICTLY sanitized safe SVG (no <script>, on*, javascript:, external href)
  metadata: Record<string, string | number | boolean | string[]>;
}

export interface VerifyOptions {
  /** Maximum accepted file size in bytes (default: 20 MB). */
  maxFileSizeBytes?: number;
  /** Optional kerf width threshold in mm for CAD/laser checks (default: 0.5 mm). */
  kerfMm?: number;
  /** Optional explicit unit override for CAD DXF/SVG files. */
  cadUnit?: 'mm' | 'in' | 'cm' | 'm' | 'auto';
}

export interface SampleFileDescriptor {
  id: string;
  track_id: TrackId;
  file_name: string;
  relative_path: string;
  kind: 'defective' | 'clean';
  label: string;
  description: string;
  expected_codes: string[];
}

export const VERIFIER_VERSION = '1.0.0';

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Multiplicative gate reward used across all verifiers:
 * Any fatal compile/parse failure zeroes out reward; degeneracy penalizes multiplicatively.
 */
export function buildMetrics(
  compileOk: boolean,
  geomOrVis: number,
  ruleOrPhysics: number,
  editability: number,
  degenPenalty: number,
  extra: Record<string, number | boolean | string | undefined> = {},
): VerifyMetrics {
  const g = compileOk ? clamp01(geomOrVis) : 0;
  const r = compileOk ? clamp01(ruleOrPhysics) : 0;
  const e = compileOk ? clamp01(editability) : 0;
  const d = compileOk ? clamp01(degenPenalty) : 1;
  const reward = compileOk ? clamp01(round4(g * r * e * (1 - d))) : 0;
  return {
    compile_ok: compileOk,
    geom_or_vis_score: round4(g),
    rule_or_physics_score: round4(r),
    editability_score: round4(e),
    degen_penalty: round4(d),
    reward,
    ...extra,
  };
}

export function computeReadiness(metrics: VerifyMetrics, diagnostics: Diagnostic[]): {
  readiness_score: number;
  passed: boolean;
} {
  if (!metrics.compile_ok) {
    return { readiness_score: 0, passed: false };
  }
  const hasError = diagnostics.some((d) => d.severity === 'error');
  const score = Math.max(0, Math.min(100, Math.round(metrics.reward * 100)));
  return {
    readiness_score: score,
    passed: !hasError && score >= 70,
  };
}

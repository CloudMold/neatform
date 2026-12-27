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
    geom_or_vis_score: number;
    rule_or_physics_score: number;
    editability_score: number;
    degen_penalty: number;
    reward: number;
    [key: string]: number | boolean | string | undefined;
}
export interface VerifyResult {
    track_id: TrackId;
    verifier_version: string;
    file_name: string;
    file_size_bytes: number;
    readiness_score: number;
    passed: boolean;
    summary: string;
    metrics: VerifyMetrics;
    diagnostics: Diagnostic[];
    preview_svg?: string;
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
export declare const VERIFIER_VERSION = "1.0.0";
export declare function clamp01(value: number): number;
export declare function round4(value: number): number;
export declare function round2(value: number): number;
/**
 * Multiplicative gate reward used across all verifiers:
 * Any fatal compile/parse failure zeroes out reward; degeneracy penalizes multiplicatively.
 */
export declare function buildMetrics(compileOk: boolean, geomOrVis: number, ruleOrPhysics: number, editability: number, degenPenalty: number, extra?: Record<string, number | boolean | string | undefined>): VerifyMetrics;
export declare function computeReadiness(metrics: VerifyMetrics, diagnostics: Diagnostic[]): {
    readiness_score: number;
    passed: boolean;
};
//# sourceMappingURL=types.d.ts.map
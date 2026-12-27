export const VERIFIER_VERSION = '1.0.0';
export function clamp01(value) {
    if (!Number.isFinite(value))
        return 0;
    if (value <= 0)
        return 0;
    if (value >= 1)
        return 1;
    return value;
}
export function round4(value) {
    return Math.round(value * 10000) / 10000;
}
export function round2(value) {
    return Math.round(value * 100) / 100;
}
/**
 * Multiplicative gate reward used across all verifiers:
 * Any fatal compile/parse failure zeroes out reward; degeneracy penalizes multiplicatively.
 */
export function buildMetrics(compileOk, geomOrVis, ruleOrPhysics, editability, degenPenalty, extra = {}) {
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
export function computeReadiness(metrics, diagnostics) {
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
//# sourceMappingURL=types.js.map
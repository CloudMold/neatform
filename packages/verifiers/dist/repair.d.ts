import type { TrackId, VerifyResult } from './types.js';
export interface RepairResult {
    track_id: TrackId;
    supported: boolean;
    output_file_name: string;
    mime_type: string;
    output_bytes: Uint8Array;
    actions: string[];
    before: VerifyResult;
    after: VerifyResult | null;
    note?: string;
}
/**
 * Deterministic B04 Tajima .dst auto-repair:
 * - Splits jumps > 10.0mm into safe hops (<= 100 units)
 * - Coalesces stacked micro-stitches & bird-nest drops (< 0.45mm spacing)
 * - Rebuilds exact 512-byte metadata header & appends standard 0xF3 END marker
 */
export declare function repairEmbroideryDst(fileName: string, bytes: Uint8Array): RepairResult;
/**
 * Deterministic N10 USPTO 37 CFR § 1.84 SVG auto-repair:
 * - Sanitizes active content/XSS
 * - Strips gradients & patterns inside <defs>
 * - Converts non-monochrome colors to crisp #000000 / #FFFFFF India-ink line art
 * - Normalizes ultra-thin stroke widths to >= 0.40 mm
 * - Safely insets drawing inside US Letter / A4 legal sight frame (1"/1"/5⁄8"/3⁄8")
 */
export declare function repairPatentSvg(fileName: string, bytes: Uint8Array): RepairResult;
/**
 * Deterministic B03 ASCII .dxf auto-repair:
 * - Inserts missing $INSUNITS=4 (mm) header variable
 * - Removes zero-length LINE segments (<0.001mm)
 * - Deduplicates overlapping double-burn LINE segments
 * - Auto-bridges unpaired open endpoint gaps (<= 15mm) with closing LINE entities
 */
export declare function repairCadDxf(fileName: string, bytes: Uint8Array): RepairResult;
/**
 * B11 Live2D .psd remediation checklist JSON blueprint (does not mutate raw PSD pixels).
 */
export declare function buildLive2dRemediationPlan(fileName: string, bytes: Uint8Array): RepairResult;
export declare function autoRepairFile(trackId: TrackId, fileName: string, bytes: Uint8Array): RepairResult;
//# sourceMappingURL=repair.d.ts.map
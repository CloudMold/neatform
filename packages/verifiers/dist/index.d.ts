import { VERIFIER_VERSION, type Diagnostic, type SampleFileDescriptor, type Severity, type TrackId, type VerifyMetrics, type VerifyOptions, type VerifyResult } from './types.js';
export type { Diagnostic, SampleFileDescriptor, Severity, TrackId, VerifyMetrics, VerifyOptions, VerifyResult, };
export { VERIFIER_VERSION };
export { DEFAULT_MAX_FILE_BYTES, checkCompressedArchiveOrBomb, checkDangerousXmlConstructs, checkXmlWellFormed, sanitizePreviewSvg, sanitizeSvg, validateFileSize, validateMagicBytes, } from './security.js';
export { decodeDstRecord, encodeDstRecord, parseDstHeader, verifyEmbroideryDst } from './embroidery-dst.js';
export { verifyPatentSvg } from './patent-svg.js';
export { verifyCadDxfSvg } from './cad-dxf-svg.js';
export { parsePsd, verifyLive2dPsd } from './live2d-psd.js';
export { autoRepairFile, buildLive2dRemediationPlan, repairCadDxf, repairEmbroideryDst, repairPatentSvg, type RepairResult, } from './repair.js';
/**
 * Unified browser-, Cloudflare Worker-, and Node-safe entry point for all 4 L1 verifiers.
 */
export declare function verifyFile(trackId: TrackId, fileName: string, bytes: Uint8Array | ArrayBuffer, options?: VerifyOptions): VerifyResult;
/**
 * Manifest of license-clean public demo & benchmark sample files under `samples/`
 * (Embroidermodder Zlib, Wikimedia PD U.S. Patent 649,621, 3wheels-AI MIT, zeikar/iki MIT)
 * for zero-friction 1-click onboarding (M07). See `samples/ATTRIBUTION.md`.
 */
export declare const SAMPLE_FILES: SampleFileDescriptor[];
//# sourceMappingURL=index.d.ts.map
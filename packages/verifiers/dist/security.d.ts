import type { TrackId } from './types.js';
export declare const DEFAULT_MAX_FILE_BYTES: number;
export declare const MAX_ZIP_EXPANSION_RATIO = 50;
export declare const MAX_ZIP_UNCOMPRESSED_BYTES: number;
export interface SecurityCheckResult {
    ok: boolean;
    code?: string;
    message?: string;
    suggestion?: string;
}
export interface SanitizeSvgResult {
    svg: string;
    strippedItems: string[];
    hadDangerousConstructs: boolean;
}
export declare function decodeUtf8(bytes: Uint8Array): string;
export declare function decodeLatin1(bytes: Uint8Array): string;
export declare function escapeXml(input: string): string;
export declare function validateFileSize(bytes: Uint8Array, maxBytes?: number): SecurityCheckResult;
/**
 * Inspects compressed archive headers (ZIP/GZIP) to reject disguised archives
 * or potential zip-bomb payloads without decompressing anything.
 */
export declare function checkCompressedArchiveOrBomb(bytes: Uint8Array): SecurityCheckResult;
export declare function validateMagicBytes(trackId: TrackId, fileName: string, bytes: Uint8Array): SecurityCheckResult;
/**
 * Rejects XXE / DTD / entity-expansion attacks and XML stylesheet injection before parsing.
 */
export declare function checkDangerousXmlConstructs(xml: string): SecurityCheckResult;
/**
 * Strict defense-in-depth SVG XSS sanitizer.
 * Works identically in browser, Cloudflare Workers, and Node without DOMParser.
 */
export declare function sanitizeSvg(rawSvg: string): SanitizeSvgResult;
/**
 * Extra safety barrier applied to every preview_svg before returning VerifyResult.
 */
export declare function sanitizePreviewSvg(svg: string): string;
export declare function decodeXmlEntities(input: string): string;
export interface XmlWellFormedResult {
    ok: boolean;
    error?: string;
}
/**
 * Pure-TS XML well-formedness checker for SVG inputs.
 * Rejects unclosed tags, mismatched nesting, malformed attributes, or stray markup.
 */
export declare function checkXmlWellFormed(rawXml: string): XmlWellFormedResult;
//# sourceMappingURL=security.d.ts.map
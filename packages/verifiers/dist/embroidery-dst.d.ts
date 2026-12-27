import { type VerifyOptions, type VerifyResult } from './types.js';
export type DstCommandType = 'stitch' | 'jump' | 'color_change' | 'sequin' | 'end';
export interface DstHeader {
    label: string;
    stitchCount?: number;
    colorChanges?: number;
    plusX?: number;
    minusX?: number;
    plusY?: number;
    minusY?: number;
    ax?: number;
    ay?: number;
    mx?: number;
    my?: number;
    pd?: string;
    rawTags: Record<string, string>;
}
export interface DstDecodedRecord {
    dxUnits: number;
    dyUnits: number;
    command: DstCommandType;
    xUnits: number;
    yUnits: number;
    byteOffset: number;
}
/**
 * Decodes a single 3-byte Tajima .dst record into delta X/Y (in 0.1mm units) and command type.
 */
export declare function decodeDstRecord(b0: number, b1: number, b2: number): {
    dx: number;
    dy: number;
    command: DstCommandType;
};
/**
 * Encodes delta X/Y (in 0.1mm units, clamped to [-121, 121]) and command into a 3-byte Tajima .dst record.
 */
export declare function encodeDstRecord(dxUnits: number, dyUnits: number, command?: DstCommandType): [number, number, number];
export declare function parseDstHeader(headerBytes: Uint8Array): DstHeader;
export declare function verifyEmbroideryDst(fileName: string, bytes: Uint8Array, options?: VerifyOptions): VerifyResult;
//# sourceMappingURL=embroidery-dst.d.ts.map
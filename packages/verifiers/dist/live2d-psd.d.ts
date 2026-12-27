import { type VerifyOptions, type VerifyResult } from './types.js';
export type PsdColorMode = 'Bitmap' | 'Grayscale' | 'Indexed' | 'RGB' | 'CMYK' | 'Multichannel' | 'Duotone' | 'Lab' | 'Unknown';
export interface PsdLayerRecord {
    index: number;
    name: string;
    pascalName: string;
    unicodeName?: string;
    top: number;
    left: number;
    bottom: number;
    right: number;
    width: number;
    height: number;
    opacity: number;
    visible: boolean;
    clipping: boolean;
    blendMode: string;
    dividerType: number;
    depth: number;
    matchedParts: string[];
}
export interface PsdParseInfo {
    version: number;
    channels: number;
    width: number;
    height: number;
    depth: number;
    colorModeCode: number;
    colorModeName: PsdColorMode;
    layerCountDeclared: number;
    layers: PsdLayerRecord[];
    truncated: boolean;
    truncationReason?: string;
}
/**
 * Pure-TS big-endian Adobe PSD/PSB binary header + Layer and Mask Info parser.
 */
export declare function parsePsd(bytes: Uint8Array): PsdParseInfo;
export declare function verifyLive2dPsd(fileName: string, bytes: Uint8Array, options?: VerifyOptions): VerifyResult;
//# sourceMappingURL=live2d-psd.d.ts.map
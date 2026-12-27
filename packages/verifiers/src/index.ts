import { verifyCadDxfSvg } from './cad-dxf-svg.js';
import { verifyEmbroideryDst } from './embroidery-dst.js';
import { verifyLive2dPsd } from './live2d-psd.js';
import { verifyPatentSvg } from './patent-svg.js';
import {
  VERIFIER_VERSION,
  type Diagnostic,
  type SampleFileDescriptor,
  type Severity,
  type TrackId,
  type VerifyMetrics,
  type VerifyOptions,
  type VerifyResult,
} from './types.js';

export type {
  Diagnostic,
  SampleFileDescriptor,
  Severity,
  TrackId,
  VerifyMetrics,
  VerifyOptions,
  VerifyResult,
};
export { VERIFIER_VERSION };
export {
  DEFAULT_MAX_FILE_BYTES,
  checkCompressedArchiveOrBomb,
  checkDangerousXmlConstructs,
  checkXmlWellFormed,
  sanitizePreviewSvg,
  sanitizeSvg,
  validateFileSize,
  validateMagicBytes,
} from './security.js';
export { decodeDstRecord, encodeDstRecord, parseDstHeader, verifyEmbroideryDst } from './embroidery-dst.js';
export { verifyPatentSvg } from './patent-svg.js';
export { verifyCadDxfSvg } from './cad-dxf-svg.js';
export { parsePsd, verifyLive2dPsd } from './live2d-psd.js';
export {
  autoRepairFile,
  buildLive2dRemediationPlan,
  repairCadDxf,
  repairEmbroideryDst,
  repairPatentSvg,
  type RepairResult,
} from './repair.js';

/**
 * Unified browser-, Cloudflare Worker-, and Node-safe entry point for all 4 L1 verifiers.
 */
export function verifyFile(
  trackId: TrackId,
  fileName: string,
  bytes: Uint8Array | ArrayBuffer,
  options: VerifyOptions = {},
): VerifyResult {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  switch (trackId) {
    case 'B04':
      return verifyEmbroideryDst(fileName, buf, options);
    case 'N10':
      return verifyPatentSvg(fileName, buf, options);
    case 'B03':
      return verifyCadDxfSvg(fileName, buf, options);
    case 'B11':
      return verifyLive2dPsd(fileName, buf, options);
    default: {
      const unreachable: never = trackId;
      throw new Error(`Unsupported track_id: ${String(unreachable)}`);
    }
  }
}

/**
 * Manifest of license-clean public demo & benchmark sample files under `samples/`
 * (Embroidermodder Zlib, Wikimedia PD U.S. Patent 649,621, 3wheels-AI MIT, zeikar/iki MIT)
 * for zero-friction 1-click onboarding (M07). See `samples/ATTRIBUTION.md`.
 */
export const SAMPLE_FILES: SampleFileDescriptor[] = [
  {
    id: 'b04-birdnest',
    track_id: 'B04',
    file_name: 'b04-birdnest-demo.dst',
    relative_path: 'samples/b04-birdnest-demo.dst',
    kind: 'defective',
    label: 'Real Star Embroidery (Embroidermodder · Zlib)',
    description: 'Real 2,550-stitch 5-point satin star (59×62 mm) from Embroidermodder exhibiting real bird-nest density, long jumps, and micro-stitches.',
    expected_codes: ['DST_BIRDNEST_DENSITY', 'DST_LONG_JUMP', 'DST_MICRO_STITCH'],
  },
  {
    id: 'b04-clean',
    track_id: 'B04',
    file_name: 'b04-clean-badge.dst',
    relative_path: 'samples/b04-clean-badge.dst',
    kind: 'clean',
    label: 'Real Shamrock Satin Patch (Embroidermodder · Zlib)',
    description: 'Real 1,473-stitch shamrock outline cleaned deterministically with balanced satin spacing and END marker.',
    expected_codes: [],
  },
  {
    id: 'n10-margin-fail',
    track_id: 'N10',
    file_name: 'n10-margin-fail-demo.svg',
    relative_path: 'samples/n10-margin-fail-demo.svg',
    kind: 'defective',
    label: 'Real U.S. Patent 649,621 — Tesla (Public Domain)',
    description: 'Nikola Tesla 1900 wireless power patent figure (Wikimedia PD SVG) with non-compliant sheet size, margins, blue highlight, gradient, and thin guide stroke.',
    expected_codes: ['PATENT_MARGIN_TOP', 'PATENT_MARGIN_LEFT', 'PATENT_COLOR_FORBIDDEN', 'PATENT_GRADIENT_FORBIDDEN', 'PATENT_STROKE_TOO_THIN'],
  },
  {
    id: 'n10-compliant',
    track_id: 'N10',
    file_name: 'n10-compliant-bracket.svg',
    relative_path: 'samples/n10-compliant-bracket.svg',
    kind: 'clean',
    label: 'Compliant U.S. Patent 649,621 (US Letter · PD)',
    description: 'Same Nikola Tesla 1900 patent figure reframed into US Letter legal margins with pure #000000 ink, FIG. 1 label, and live reference numerals.',
    expected_codes: [],
  },
  {
    id: 'b03-open-overlap',
    track_id: 'B03',
    file_name: 'b03-open-overlap-demo.dxf',
    relative_path: 'samples/b03-open-overlap-demo.dxf',
    kind: 'defective',
    label: 'Real Flange Plate OD120 (3wheels-AI · MIT)',
    description: 'Real 6-bolt PCD90 flange plate DXF with realistic cut-layer defects (2.5 mm open keyway gap, duplicate double-burn edge, zero-length segment, 0.3 mm pinhole).',
    expected_codes: ['CAD_OPEN_CONTOUR', 'CAD_DUPLICATE_OVERLAP', 'CAD_ZERO_LENGTH_SEGMENT', 'CAD_TINY_FEATURE'],
  },
  {
    id: 'b03-clean',
    track_id: 'B03',
    file_name: 'b03-clean-enclosure.dxf',
    relative_path: 'samples/b03-clean-enclosure.dxf',
    kind: 'clean',
    label: 'Real Interlocking Puzzle DXF (Embroidermodder · Zlib)',
    description: 'Closed 60.3×60.3 mm metric interlocking puzzle contour verified 100/100 PASS for laser/CNC cutting.',
    expected_codes: [],
  },
  {
    id: 'b11-missing-layers',
    track_id: 'B11',
    file_name: 'b11-missing-layers-demo.psd',
    relative_path: 'samples/b11-missing-layers-demo.psd',
    kind: 'defective',
    label: 'Defective Stella Pre-Rig Export (zeikar/iki · MIT)',
    description: 'CMYK 16-bit pre-rig export using real Stella VTuber character bboxes with missing core layers, duplicate "Layer 1" entries, and an empty FX layer.',
    expected_codes: ['PSD_COLOR_MODE_CMYK', 'PSD_BIT_DEPTH_WARNING', 'PSD_MISSING_REQUIRED_PARTS', 'PSD_DUPLICATE_LAYER_NAMES', 'PSD_EMPTY_LAYER'],
  },
  {
    id: 'b11-ready',
    track_id: 'B11',
    file_name: 'b11-ready-avatar.psd',
    relative_path: 'samples/b11-ready-avatar.psd',
    kind: 'clean',
    label: 'Real 24-Layer Stella VTuber Rig (zeikar/iki · MIT)',
    description: '8-bit RGB PSD built from real alpha-cropped Stella character layer bboxes with lsct folders and EN/ZH/JA luni names across all 12 Live2D categories.',
    expected_codes: [],
  },
];

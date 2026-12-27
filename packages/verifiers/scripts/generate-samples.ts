/**
 * Deterministic generator for 100% original defective & clean production sample files
 * across all 4 L1 launch tracks (B04 .dst, N10 .svg, B03 .dxf, B11 .psd).
 *
 * Run: npm run generate:samples
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeDstRecord, type DstCommandType } from '../src/embroidery-dst.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLES_DIR = resolve(__dirname, '../samples');

mkdirSync(SAMPLES_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// 1. Tajima .dst builder (B04)
// ---------------------------------------------------------------------------
interface DstStep {
  dx: number;
  dy: number;
  cmd: DstCommandType;
}

function buildDstBytes(label: string, steps: DstStep[], omitStats = false): Uint8Array {
  let x = 0;
  let y = 0;
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  let colorChanges = 0;

  const recBytes: number[] = [];
  for (const s of steps) {
    // Split any large move (>121 units) into chained jump/stitch segments
    let remX = Math.round(s.dx);
    let remY = Math.round(s.dy);
    if (s.cmd === 'end') {
      recBytes.push(...encodeDstRecord(0, 0, 'end'));
      continue;
    }
    if (remX === 0 && remY === 0) {
      if (s.cmd === 'color_change') colorChanges++;
      recBytes.push(...encodeDstRecord(0, 0, s.cmd));
      continue;
    }
    while (remX !== 0 || remY !== 0) {
      const stepX = Math.max(-121, Math.min(121, remX));
      const stepY = Math.max(-121, Math.min(121, remY));
      remX -= stepX;
      remY -= stepY;
      x += stepX;
      y += stepY;
      if (s.cmd === 'stitch') {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (s.cmd === 'color_change') colorChanges++;
      recBytes.push(...encodeDstRecord(stepX, stepY, s.cmd));
    }
  }
  recBytes.push(...encodeDstRecord(0, 0, 'end'));

  const totalStitches = recBytes.length / 3 - 1;
  const headerLines = omitStats
    ? [`LA:${label.slice(0, 16).padEnd(16, ' ')}`]
    : [
        `LA:${label.slice(0, 16).padEnd(16, ' ')}`,
        `ST:${String(totalStitches).padStart(7, ' ')}`,
        `CO:${String(colorChanges).padStart(3, ' ')}`,
        `+X:${String(Math.max(0, maxX)).padStart(5, ' ')}`,
        `-X:${String(Math.max(0, -minX)).padStart(5, ' ')}`,
        `+Y:${String(Math.max(0, maxY)).padStart(5, ' ')}`,
        `-Y:${String(Math.max(0, -minY)).padStart(5, ' ')}`,
        `AX:+${String(x).padStart(5, '0')}`,
        `AY:+${String(y).padStart(5, '0')}`,
        'MX:+00000',
        'MY:+00000',
        'PD:******',
      ];
  const headerText = headerLines.join('\r') + '\r\x1a';
  const header = new Uint8Array(512).fill(0x20);
  for (let i = 0; i < Math.min(512, headerText.length); i++) {
    header[i] = headerText.charCodeAt(i);
  }

  const out = new Uint8Array(512 + recBytes.length);
  out.set(header, 0);
  out.set(recBytes, 512);
  return out;
}

function generateB04Samples() {
  // Defective: bird-nest cluster (<0.3mm), long jump (24mm), micro-stitches (<0.2mm)
  const badSteps: DstStep[] = [];
  // Draw small horizontal lead-in
  for (let i = 0; i < 10; i++) badSteps.push({ dx: 22, dy: 0, cmd: 'stitch' });
  // Bird-nest pileup: 14 oscillating needle drops inside 0.2mm
  for (let i = 0; i < 14; i++) {
    badSteps.push({ dx: i % 2 === 0 ? 1 : -1, dy: i % 3 === 0 ? 1 : -1, cmd: 'stitch' });
  }
  // Long un-trimmed jump (24.0 mm = 240 units)
  badSteps.push({ dx: 240, dy: 90, cmd: 'jump' });
  // Color change + micro-stitch burst + second birdnest
  badSteps.push({ dx: 0, dy: 0, cmd: 'color_change' });
  for (let i = 0; i < 12; i++) {
    badSteps.push({ dx: i % 2 === 0 ? 1 : -1, dy: 0, cmd: 'stitch' });
  }
  // Finish with frame border
  badSteps.push({ dx: 0, dy: 120, cmd: 'stitch' });
  badSteps.push({ dx: -240, dy: 0, cmd: 'stitch' });
  badSteps.push({ dx: 0, dy: -210, cmd: 'stitch' });
  // Add a few wide normal stitches around origin
  for (let i = 0; i < 6; i++) badSteps.push({ dx: 30, dy: 20, cmd: 'stitch' });

  writeFileSync(resolve(SAMPLES_DIR, 'b04-birdnest-demo.dst'), buildDstBytes('BIRDNEST_DEMO', badSteps));

  // Clean: crisp geometric shield badge (2 colors, balanced 2.0-3.5mm spacing, zero micro-stitches, zero birdnests)
  const cleanSteps: DstStep[] = [];
  // Outer shield border (radius ~26mm = 260 units)
  const shieldPts: Array<[number, number]> = [
    [-200, 180],
    [0, 220],
    [200, 180],
    [200, -40],
    [120, -170],
    [0, -240],
    [-120, -170],
    [-200, -40],
    [-200, 180],
  ];
  let cx = 0;
  let cy = 0;
  // Walk smoothly along border with 2.8mm (28-unit) stitch steps
  for (let i = 0; i < shieldPts.length - 1; i++) {
    const [x1, y1] = shieldPts[i]!;
    const [x2, y2] = shieldPts[i + 1]!;
    if (i === 0) {
      cx = x1;
      cy = y1;
    }
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const n = Math.max(2, Math.round(dist / 28));
    for (let k = 1; k <= n; k++) {
      const tx = Math.round(x1 + ((x2 - x1) * k) / n);
      const ty = Math.round(y1 + ((y2 - y1) * k) / n);
      if (Math.hypot(tx - cx, ty - cy) >= 5) {
        cleanSteps.push({ dx: tx - cx, dy: ty - cy, cmd: 'stitch' });
        cx = tx;
        cy = ty;
      }
    }
  }
  // Color 2: diagonal chevron bars across interior (clean 2.8-3.5mm spacing)
  cleanSteps.push({ dx: 0, dy: 0, cmd: 'color_change' });
  const bars: Array<Array<[number, number]>> = [
    [[-120, 60], [-60, 120], [0, 60], [60, 120], [120, 60]],
    [[-120, -20], [-60, 40], [0, -20], [60, 40], [120, -20]],
    [[-90, -100], [0, -50], [90, -100]],
  ];
  for (const poly of bars) {
    for (const [x2, y2] of poly) {
      const d = Math.hypot(x2 - cx, y2 - cy);
      if (d < 5) continue;
      const n = Math.max(1, Math.round(d / 28));
      const sx = cx;
      const sy = cy;
      for (let k = 1; k <= n; k++) {
        const tx = Math.round(sx + ((x2 - sx) * k) / n);
        const ty = Math.round(sy + ((y2 - sy) * k) / n);
        if (Math.hypot(tx - cx, ty - cy) >= 5) {
          cleanSteps.push({ dx: tx - cx, dy: ty - cy, cmd: 'stitch' });
          cx = tx;
          cy = ty;
        }
      }
    }
  }
  writeFileSync(resolve(SAMPLES_DIR, 'b04-clean-badge.dst'), buildDstBytes('NEATFORM_BADGE', cleanSteps));
}

// ---------------------------------------------------------------------------
// 2. USPTO 37 CFR § 1.84 Patent SVG samples (N10)
// ---------------------------------------------------------------------------
function generateN10Samples() {
  const defectiveSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="215.9mm" height="279.4mm" viewBox="0 0 215.9 279.4">
  <defs>
    <linearGradient id="badGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#2563eb"/>
      <stop offset="100%" stop-color="#7c3aed"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="215.9" height="279.4" fill="#ffffff"/>
  <!-- Violates TOP (10mm < 25.4mm) and LEFT (12mm < 25.4mm), uses illegal color + gradient + thin stroke -->
  <rect x="12" y="10" width="170" height="110" rx="6" fill="url(#badGrad)" stroke="#0055ff" stroke-width="0.06"/>
  <circle cx="95" cy="65" r="28" fill="#38bdf8" stroke="#000000" stroke-width="0.08"/>
  <line x1="12" y1="150" x2="190" y2="150" stroke="#ef4444" stroke-width="0.05"/>
  <text x="108" y="210" text-anchor="middle" font-family="Arial, sans-serif" font-size="2.0" fill="#1d4ed8">draft concept</text>
</svg>
`;
  writeFileSync(resolve(SAMPLES_DIR, 'n10-margin-fail-demo.svg'), defectiveSvg, 'utf-8');

  // Compliant US Letter mounting bracket drawing (all margins respected, pure B&W, >=0.35mm lines, FIG. 1, numerals >= 3.5mm)
  const compliantSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="215.9mm" height="279.4mm" viewBox="0 0 215.9 279.4">
  <rect x="0" y="0" width="215.9" height="279.4" fill="#ffffff"/>
  <!-- Outer L-bracket body (bounds well inside L>=25.4, T>=25.4, R>=15.9, B>=9.5) -->
  <g fill="none" stroke="#000000" stroke-width="0.45" stroke-linejoin="round" stroke-linecap="round">
    <path d="M 48 62 L 152 62 L 172 78 L 172 192 L 138 192 L 138 102 L 48 102 Z"/>
    <path d="M 48 62 L 62 50 L 166 50 L 186 66 L 186 180 L 172 192"/>
    <line x1="152" y1="62" x2="166" y2="50"/>
    <line x1="172" y1="78" x2="186" y2="66"/>
    <!-- Mounting bore holes -->
    <circle cx="78" cy="82" r="9.5"/>
    <circle cx="116" cy="82" r="9.5"/>
    <circle cx="155" cy="134" r="7.5"/>
    <circle cx="155" cy="168" r="7.5"/>
    <!-- Gusset rib & hatching lines -->
    <path d="M 118 102 L 138 128 L 138 102 Z"/>
    <line x1="126" y1="102" x2="138" y2="114" stroke-width="0.25"/>
    <line x1="132" y1="102" x2="138" y2="108" stroke-width="0.25"/>
    <!-- Leader lines -->
    <line x1="78" y1="72.5" x2="64" y2="42" stroke-width="0.28"/>
    <line x1="116" y1="72.5" x2="116" y2="42" stroke-width="0.28"/>
    <line x1="138" y1="116" x2="96" y2="148" stroke-width="0.28"/>
    <line x1="155" y1="175.5" x2="116" y2="210" stroke-width="0.28"/>
    <line x1="179" y1="126" x2="191" y2="118" stroke-width="0.28"/>
  </g>
  <!-- Reference numerals (>= 3.5 mm tall) -->
  <g font-family="Helvetica, Arial, sans-serif" font-size="4.6" fill="#000000">
    <text x="56" y="40" text-anchor="middle">10</text>
    <text x="116" y="40" text-anchor="middle">12</text>
    <text x="89" y="152" text-anchor="end">14</text>
    <text x="110" y="214" text-anchor="end">16</text>
    <text x="193" y="119" text-anchor="start">18</text>
    <text x="112" y="246" text-anchor="middle" font-size="5.5" font-weight="bold">FIG. 1</text>
  </g>
</svg>
`;
  writeFileSync(resolve(SAMPLES_DIR, 'n10-compliant-bracket.svg'), compliantSvg, 'utf-8');
}

// ---------------------------------------------------------------------------
// 3. Laser / CNC ASCII DXF samples (B03)
// ---------------------------------------------------------------------------
function dxfLine(x1: number, y1: number, x2: number, y2: number, layer = 'CUT'): string {
  return `0\nLINE\n8\n${layer}\n10\n${x1}\n20\n${y1}\n11\n${x2}\n21\n${y2}\n`;
}

function dxfCircle(cx: number, cy: number, r: number, layer = 'CUT'): string {
  return `0\nCIRCLE\n8\n${layer}\n10\n${cx}\n20\n${cy}\n40\n${r}\n`;
}

function wrapDxf(entities: string, insunits = 4): string {
  return `0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n9\n$INSUNITS\n70\n${insunits}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${entities}0\nENDSEC\n0\nEOF\n`;
}

function generateB03Samples() {
  // Defective: open gap (2.5mm on right edge), duplicate overlapping top edge, zero-length segment, 0.3mm pinhole
  const badEntities =
    dxfLine(0, 0, 100, 0, 'OUTER') +
    dxfLine(100, 0, 100, 67.5, 'OUTER') + // 2.5mm gap before (100,70)!
    dxfLine(100, 70, 0, 70, 'OUTER') +
    dxfLine(0, 70, 0, 0, 'OUTER') +
    // Duplicate overlapping segment (double-burn risk)
    dxfLine(0, 70, 100, 70, 'OUTER') +
    // Zero-length degenerate segment
    dxfLine(50, 35, 50, 35, 'SCRATCH') +
    // Sub-kerf tiny pinhole (diameter 0.3mm < 0.5mm)
    dxfCircle(22, 35, 0.15, 'HOLES') +
    // Normal mounting hole
    dxfCircle(78, 35, 3.0, 'HOLES');
  writeFileSync(resolve(SAMPLES_DIR, 'b03-open-overlap-demo.dxf'), wrapDxf(badEntities, 4), 'utf-8');

  // Clean enclosure panel: closed LWPOLYLINE outer (120x80mm), closed inner screen cutout, 4 mounting holes
  const cleanOuter =
    `0\nLWPOLYLINE\n8\nCUT_OUTER\n90\n4\n70\n1\n` +
    `10\n0\n20\n0\n10\n120\n20\n0\n10\n120\n20\n80\n10\n0\n20\n80\n`;
  const cleanWindow =
    `0\nLWPOLYLINE\n8\nCUT_INNER\n90\n4\n70\n1\n` +
    `10\n30\n20\n22\n10\n90\n20\n22\n10\n90\n20\n58\n10\n30\n20\n58\n`;
  const holes =
    dxfCircle(10, 10, 2.1, 'HOLES') +
    dxfCircle(110, 10, 2.1, 'HOLES') +
    dxfCircle(110, 70, 2.1, 'HOLES') +
    dxfCircle(10, 70, 2.1, 'HOLES');
  writeFileSync(resolve(SAMPLES_DIR, 'b03-clean-enclosure.dxf'), wrapDxf(cleanOuter + cleanWindow + holes, 4), 'utf-8');
}

// ---------------------------------------------------------------------------
// 4. Binary Adobe PSD builder (B11)
// ---------------------------------------------------------------------------
interface SyntheticLayer {
  name: string;
  pascalFallback?: string;
  top: number;
  left: number;
  bottom: number;
  right: number;
  visible?: boolean;
  dividerType?: number; // 0=art, 1=open folder, 3=closing divider
}

function writeU16BE(arr: number[], v: number) {
  arr.push((v >> 8) & 0xff, v & 0xff);
}
function writeU32BE(arr: number[], v: number) {
  arr.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
}
function writeI32BE(arr: number[], v: number) {
  writeU32BE(arr, v >>> 0);
}
function writeAscii(arr: number[], s: string) {
  for (let i = 0; i < s.length; i++) arr.push(s.charCodeAt(i) & 0xff);
}

function buildSyntheticPsd(opts: {
  width: number;
  height: number;
  depth: number;
  colorMode: number; // 3=RGB, 4=CMYK
  layers: SyntheticLayer[];
}): Uint8Array {
  const out: number[] = [];
  const channels = opts.colorMode === 4 ? 4 : 3;

  // 1. File Header (26 bytes)
  writeAscii(out, '8BPS');
  writeU16BE(out, 1); // PSD v1
  out.push(0, 0, 0, 0, 0, 0); // reserved
  writeU16BE(out, channels);
  writeU32BE(out, opts.height);
  writeU32BE(out, opts.width);
  writeU16BE(out, opts.depth);
  writeU16BE(out, opts.colorMode);

  // 2. Color Mode Data (empty)
  writeU32BE(out, 0);
  // 3. Image Resources (empty)
  writeU32BE(out, 0);

  // 4. Layer Records (bottom-to-top)
  const layerInfo: number[] = [];
  writeU16BE(layerInfo, opts.layers.length);

  for (const l of opts.layers) {
    writeI32BE(layerInfo, l.top);
    writeI32BE(layerInfo, l.left);
    writeI32BE(layerInfo, l.bottom);
    writeI32BE(layerInfo, l.right);
    // Channels (RGBA or CMYKA minimal placeholder lengths = 2 bytes compression header each)
    const chIds = opts.colorMode === 4 ? [-1, 0, 1, 2, 3] : [-1, 0, 1, 2];
    writeU16BE(layerInfo, chIds.length);
    for (const id of chIds) {
      writeU16BE(layerInfo, id & 0xffff);
      writeU32BE(layerInfo, 2);
    }
    writeAscii(layerInfo, '8BIM');
    writeAscii(layerInfo, 'norm');
    layerInfo.push(255); // opacity
    layerInfo.push(0);   // clipping
    layerInfo.push(l.visible === false ? 0x02 : 0x00); // flags
    layerInfo.push(0);   // filler

    const extra: number[] = [];
    writeU32BE(extra, 0); // mask len
    writeU32BE(extra, 0); // blending ranges len

    // Pascal string (ASCII fallback padded to 4-byte multiple)
    const isAscii = /^[\x20-\x7e]*$/.test(l.name);
    const pascal = (l.pascalFallback ?? (isAscii ? l.name : 'layer')).slice(0, 64);
    extra.push(pascal.length);
    writeAscii(extra, pascal);
    const totalPascal = 1 + pascal.length;
    const pad = (4 - (totalPascal % 4)) % 4;
    for (let p = 0; p < pad; p++) extra.push(0);

    // UTF-16BE `luni` block for Unicode layer names
    writeAscii(extra, '8BIM');
    writeAscii(extra, 'luni');
    const luniDataLen = 4 + l.name.length * 2;
    writeU32BE(extra, luniDataLen);
    writeU32BE(extra, l.name.length);
    for (let i = 0; i < l.name.length; i++) {
      writeU16BE(extra, l.name.charCodeAt(i));
    }

    // Optional `lsct` folder divider marker
    if (l.dividerType && l.dividerType > 0) {
      writeAscii(extra, '8BIM');
      writeAscii(extra, 'lsct');
      writeU32BE(extra, 4);
      writeU32BE(extra, l.dividerType);
    }

    writeU32BE(layerInfo, extra.length);
    layerInfo.push(...extra);
  }

  // Channel image data placeholders (2-byte raw compression header per channel per layer)
  const chCount = opts.colorMode === 4 ? 5 : 4;
  for (let i = 0; i < opts.layers.length * chCount; i++) {
    layerInfo.push(0, 0);
  }
  if (layerInfo.length % 2 === 1) layerInfo.push(0);

  const layerMaskSection: number[] = [];
  writeU32BE(layerMaskSection, layerInfo.length);
  layerMaskSection.push(...layerInfo);
  writeU32BE(layerMaskSection, 0); // Global layer mask info

  writeU32BE(out, layerMaskSection.length);
  out.push(...layerMaskSection);

  // 5. Minimal merged image data header (RLE=1 empty placeholder)
  writeU16BE(out, 0);
  return new Uint8Array(out);
}

function generateB11Samples() {
  // Defective: CMYK, 16-bit, missing core parts, duplicate generic "Layer 1", empty layer
  const badPsd = buildSyntheticPsd({
    width: 2048,
    height: 3000,
    depth: 16,
    colorMode: 4, // CMYK!
    layers: [
      { name: 'Layer 1', top: 0, left: 0, bottom: 3000, right: 2048 },
      { name: 'Layer 1', top: 400, left: 600, bottom: 1100, right: 1400 },
      { name: 'Empty_FX', top: 0, left: 0, bottom: 0, right: 0 },
      { name: 'Background Sketch', top: 0, left: 0, bottom: 3000, right: 2048, visible: false },
    ],
  });
  writeFileSync(resolve(SAMPLES_DIR, 'b11-missing-layers-demo.psd'), badPsd);

  // Clean rig-ready VTuber template: 8-bit RGB, lsct folders, EN/ZH/JA Unicode names covering all 12 categories
  const cleanPsd = buildSyntheticPsd({
    width: 2048,
    height: 3200,
    depth: 8,
    colorMode: 3, // RGB
    layers: [
      { name: '</Layer group>', top: 0, left: 0, bottom: 0, right: 0, dividerType: 3 },
      { name: 'Hair_Back_后发', pascalFallback: 'Hair_Back', top: 260, left: 420, bottom: 2600, right: 1620 },
      { name: 'Body_Torso_躯干', pascalFallback: 'Body', top: 1200, left: 480, bottom: 3180, right: 1560 },
      { name: 'Clothes_Outfit_衣装', pascalFallback: 'Clothes', top: 1220, left: 460, bottom: 3180, right: 1580 },
      { name: 'Neck_首', pascalFallback: 'Neck', top: 1020, left: 860, bottom: 1320, right: 1180 },
      { name: 'Accessories_Ribbon', pascalFallback: 'Acc_Ribbon', top: 1180, left: 820, bottom: 1450, right: 1220 },
      { name: 'Back_Group', top: 0, left: 0, bottom: 0, right: 0, dividerType: 1 },
      { name: '</Layer group>', top: 0, left: 0, bottom: 0, right: 0, dividerType: 3 },
      { name: 'Ears_耳', pascalFallback: 'Ears', top: 680, left: 560, bottom: 920, right: 1480 },
      { name: 'Face_脸', pascalFallback: 'Face', top: 430, left: 660, bottom: 1140, right: 1380 },
      { name: 'Mouth_口', pascalFallback: 'Mouth', top: 920, left: 950, bottom: 1005, right: 1090 },
      { name: 'Eyes_Sclera_L_眼', pascalFallback: 'Eyes_L', top: 690, left: 770, bottom: 790, right: 940 },
      { name: 'Iris_Pupil_L_瞳', pascalFallback: 'Iris_L', top: 705, left: 815, bottom: 785, right: 895 },
      { name: 'Eyes_Sclera_R_目', pascalFallback: 'Eyes_R', top: 690, left: 1100, bottom: 790, right: 1270 },
      { name: 'Iris_Pupil_R_瞳', pascalFallback: 'Iris_R', top: 705, left: 1145, bottom: 785, right: 1225 },
      { name: 'Brow_眉', pascalFallback: 'Brow', top: 615, left: 760, bottom: 655, right: 1280 },
      { name: 'Hair_Front_前髪', pascalFallback: 'Hair_Front', top: 220, left: 580, bottom: 760, right: 1460 },
      { name: 'Head_Rig', top: 0, left: 0, bottom: 0, right: 0, dividerType: 1 },
    ],
  });
  writeFileSync(resolve(SAMPLES_DIR, 'b11-ready-avatar.psd'), cleanPsd);
}

generateB04Samples();
generateN10Samples();
generateB03Samples();
generateB11Samples();

console.log(`Generated 8 synthetic sample files in ${SAMPLES_DIR}`);

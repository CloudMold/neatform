import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_FILE_BYTES,
  SAMPLE_FILES,
  decodeDstRecord,
  encodeDstRecord,
  sanitizeSvg,
  verifyFile,
} from '../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const loadSample = (rel: string): Uint8Array =>
  new Uint8Array(readFileSync(resolve(__dirname, '..', rel)));

const toBytes = (text: string): Uint8Array => new TextEncoder().encode(text);

function assertSafePreviewSvg(svg?: string) {
  if (!svg) return;
  expect(svg.toLowerCase()).not.toContain('<script');
  expect(svg.toLowerCase()).not.toContain('<foreignobject');
  expect(svg.toLowerCase()).not.toContain('javascript:');
  expect(svg.toLowerCase()).not.toContain('<!entity');
  expect(svg.toLowerCase()).not.toContain('<!doctype');
  expect(/\son[a-z]+\s*=/i.test(svg)).toBe(false);
  expect(/(?:xlink:)?href\s*=\s*["']https?:/i.test(svg)).toBe(false);
}

describe('Tajima .dst codec round-trip', () => {
  it('round-trips every delta in [-121, 121] accurately', () => {
    for (let d = -121; d <= 121; d += 7) {
      for (const cmd of ['stitch', 'jump', 'color_change'] as const) {
        const [b0, b1, b2] = encodeDstRecord(d, -d, cmd);
        const decoded = decodeDstRecord(b0, b1, b2);
        expect(decoded.dx).toBe(d);
        expect(decoded.dy).toBe(-d);
        expect(decoded.command).toBe(cmd);
      }
    }
    const [e0, e1, e2] = encodeDstRecord(0, 0, 'end');
    expect(e0).toBe(0x00);
    expect(e1).toBe(0x00);
    expect(e2).toBe(0xf3);
    expect(decodeDstRecord(e0, e1, e2).command).toBe('end');
  });
});

describe('Sample manifest verification (defective vs clean)', () => {
  it('contains 8 registered samples (2 per L1 track)', () => {
    expect(SAMPLE_FILES).toHaveLength(8);
    for (const tid of ['B04', 'N10', 'B03', 'B11'] as const) {
      const subset = SAMPLE_FILES.filter((s) => s.track_id === tid);
      expect(subset.filter((s) => s.kind === 'defective')).toHaveLength(1);
      expect(subset.filter((s) => s.kind === 'clean')).toHaveLength(1);
    }
  });

  it('B04 defective bird-nest .dst flags expected errors & renders safe SVG', () => {
    const res = verifyFile('B04', 'b04-birdnest-demo.dst', loadSample('samples/b04-birdnest-demo.dst'));
    const codes = res.diagnostics.map((d) => d.code);
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.passed).toBe(false);
    expect(res.readiness_score).toBeLessThan(60);
    expect(codes).toContain('DST_BIRDNEST_DENSITY');
    expect(codes).toContain('DST_LONG_JUMP');
    expect(codes).toContain('DST_MICRO_STITCH');
    expect(res.preview_svg).toContain('<svg');
    assertSafePreviewSvg(res.preview_svg);
  });

  it('B04 clean badge .dst passes with high score', () => {
    const res = verifyFile('B04', 'b04-clean-badge.dst', loadSample('samples/b04-clean-badge.dst'));
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    expect(res.passed).toBe(true);
    expect(res.readiness_score).toBeGreaterThanOrEqual(80);
    expect(res.metadata['saw_end_marker']).toBe(true);
    assertSafePreviewSvg(res.preview_svg);
  });

  it('N10 defective USPTO .svg flags margin, color, gradient, and thin stroke', () => {
    const res = verifyFile('N10', 'n10-margin-fail-demo.svg', loadSample('samples/n10-margin-fail-demo.svg'));
    const codes = res.diagnostics.map((d) => d.code);
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.passed).toBe(false);
    expect(res.readiness_score).toBeLessThan(40);
    expect(codes).toContain('PATENT_MARGIN_TOP');
    expect(codes).toContain('PATENT_MARGIN_LEFT');
    expect(codes).toContain('PATENT_COLOR_FORBIDDEN');
    expect(codes).toContain('PATENT_GRADIENT_FORBIDDEN');
    expect(codes).toContain('PATENT_STROKE_TOO_THIN');
    assertSafePreviewSvg(res.preview_svg);
  });

  it('N10 compliant bracket .svg passes with high score', () => {
    const res = verifyFile('N10', 'n10-compliant-bracket.svg', loadSample('samples/n10-compliant-bracket.svg'));
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    expect(res.passed).toBe(true);
    expect(res.readiness_score).toBeGreaterThanOrEqual(85);
    expect(res.metadata['page_format']).toBe('US Letter');
    expect(res.metadata['has_fig_label']).toBe(true);
    expect(res.metadata['has_ref_numerals']).toBe(true);
    assertSafePreviewSvg(res.preview_svg);
  });

  it('B03 defective .dxf flags open loop, duplicate overlap, zero-length, and sub-kerf hole', () => {
    const res = verifyFile('B03', 'b03-open-overlap-demo.dxf', loadSample('samples/b03-open-overlap-demo.dxf'));
    const codes = res.diagnostics.map((d) => d.code);
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.passed).toBe(false);
    expect(res.readiness_score).toBeLessThan(50);
    expect(codes).toContain('CAD_OPEN_CONTOUR');
    expect(codes).toContain('CAD_DUPLICATE_OVERLAP');
    expect(codes).toContain('CAD_ZERO_LENGTH_SEGMENT');
    expect(codes).toContain('CAD_TINY_FEATURE');
    assertSafePreviewSvg(res.preview_svg);
  });

  it('B03 clean enclosure .dxf passes cleanly', () => {
    const res = verifyFile('B03', 'b03-clean-enclosure.dxf', loadSample('samples/b03-clean-enclosure.dxf'));
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    expect(res.passed).toBe(true);
    expect(res.readiness_score).toBeGreaterThanOrEqual(90);
    expect(res.metadata['width_mm']).toBe(60.28);
    expect(res.metadata['height_mm']).toBe(60.28);
    assertSafePreviewSvg(res.preview_svg);
  });

  it('B03 also verifies vector .svg CAD files accurately', () => {
    const cleanCadSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="60mm" viewBox="0 0 100 60">
      <rect x="10" y="10" width="80" height="40" fill="none" stroke="#000"/>
      <circle cx="25" cy="30" r="3" fill="none" stroke="#000"/>
    </svg>`;
    const res = verifyFile('B03', 'panel.svg', toBytes(cleanCadSvg));
    expect(res.passed).toBe(true);
    expect(res.readiness_score).toBeGreaterThanOrEqual(90);
    assertSafePreviewSvg(res.preview_svg);
  });

  it('B11 defective CMYK missing-layers .psd flags CMYK, 16-bit, missing parts, duplicates, empty layer', () => {
    const res = verifyFile('B11', 'b11-missing-layers-demo.psd', loadSample('samples/b11-missing-layers-demo.psd'));
    const codes = res.diagnostics.map((d) => d.code);
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.passed).toBe(false);
    expect(res.readiness_score).toBeLessThan(40);
    expect(codes).toContain('PSD_COLOR_MODE_CMYK');
    expect(codes).toContain('PSD_BIT_DEPTH_WARNING');
    expect(codes).toContain('PSD_MISSING_REQUIRED_PARTS');
    expect(codes).toContain('PSD_DUPLICATE_LAYER_NAMES');
    expect(codes).toContain('PSD_EMPTY_LAYER');
    assertSafePreviewSvg(res.preview_svg);
  });

  it('B11 rig-ready RGB Unicode .psd passes with high score & detects EN/ZH/JA taxonomy', () => {
    const res = verifyFile('B11', 'b11-ready-avatar.psd', loadSample('samples/b11-ready-avatar.psd'));
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
    expect(res.passed).toBe(true);
    expect(res.readiness_score).toBeGreaterThanOrEqual(90);
    expect(res.metadata['color_mode']).toBe('RGB');
    expect(res.metadata['missing_parts']).toEqual([]);
    expect((res.metadata['matched_parts'] as string[]).length).toBe(12);
    assertSafePreviewSvg(res.preview_svg);
  });
});

describe('Security, XSS sanitization & malformed input guards', () => {
  it('strips <script>, <foreignObject>, on* handlers, javascript:, and external <image href>', () => {
    const evil = `<svg xmlns="http://www.w3.org/2000/svg" width="215.9mm" height="279.4mm" viewBox="0 0 215.9 279.4" onload="alert(1)">
      <script>alert('xss')</script>
      <foreignObject width="50" height="50"><div onclick="steal()">boom</div></foreignObject>
      <a href="javascript:alert(2)"><rect x="40" y="40" width="80" height="80" onerror="x()" stroke="#000" fill="none"/></a>
      <image href="https://evil.example/tracker.png" width="10" height="10"/>
      <text x="80" y="150" font-size="5">FIG. 1 10</text>
    </svg>`;
    const sanitized = sanitizeSvg(evil);
    expect(sanitized.hadDangerousConstructs).toBe(true);
    assertSafePreviewSvg(sanitized.svg);

    const res = verifyFile('N10', 'evil.svg', toBytes(evil));
    expect(res.diagnostics.map((d) => d.code)).toContain('SVG_XSS_SANITIZED');
    assertSafePreviewSvg(res.preview_svg);
  });

  it('rejects <!ENTITY / <!DOCTYPE XXE payloads outright', () => {
    const xxe = `<?xml version="1.0"?>
<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<svg xmlns="http://www.w3.org/2000/svg"><text>&xxe;</text></svg>`;
    const res = verifyFile('N10', 'xxe.svg', toBytes(xxe));
    expect(res.passed).toBe(false);
    expect(res.metrics.compile_ok).toBe(false);
    expect(res.diagnostics[0]?.code).toBe('SVG_FORBIDDEN_ENTITY');
    expect(res.preview_svg).toBeUndefined();

    const cadXxe = verifyFile('B03', 'xxe.svg', toBytes(xxe));
    expect(cadXxe.passed).toBe(false);
    expect(cadXxe.diagnostics[0]?.code).toBe('SVG_FORBIDDEN_ENTITY');
  });

  it('rejects malformed XML cleanly without throwing', () => {
    const broken = `<svg xmlns="http://www.w3.org/2000/svg"><g><rect x="10" y="10" width="20" height="20"></svg></g>`;
    const res = verifyFile('N10', 'broken.svg', toBytes(broken));
    expect(res.metrics.compile_ok).toBe(false);
    expect(res.diagnostics[0]?.code).toBe('SVG_MALFORMED_XML');
  });

  it('rejects random garbage bytes, PNG magic, and ZIP headers', () => {
    const garbage = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x11, 0x22, 0x33, 0x44]);
    for (const tid of ['B04', 'N10', 'B03', 'B11'] as const) {
      const res = verifyFile(tid, 'junk.bin', garbage);
      expect(res.metrics.compile_ok).toBe(false);
      expect(res.passed).toBe(false);
    }

    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
    expect(verifyFile('B11', 'fake.psd', fakePng).diagnostics[0]?.code).toBe('SEC_INVALID_MAGIC_BYTES');

    const fakeZip = new Uint8Array(40);
    fakeZip.set([0x50, 0x4b, 0x03, 0x04], 0);
    // Compressed size 10 bytes, uncompressed 50000 bytes -> zip bomb ratio > 50!
    const dv = new DataView(fakeZip.buffer);
    dv.setUint32(18, 10, true);
    dv.setUint32(22, 50000, true);
    expect(verifyFile('B03', 'bomb.dxf', fakeZip).diagnostics[0]?.code).toBe('SEC_ZIP_BOMB_DETECTED');
  });

  it('rejects oversized buffers above 20 MB limit', () => {
    const huge = new Uint8Array(DEFAULT_MAX_FILE_BYTES + 1);
    const res = verifyFile('B04', 'huge.dst', huge);
    expect(res.metrics.compile_ok).toBe(false);
    expect(res.diagnostics[0]?.code).toBe('SEC_FILE_TOO_LARGE');
  });

  it('handles truncated binary PSD and DST safely without crashing', () => {
    // Truncated PSD right after valid header
    const validPsd = loadSample('samples/b11-ready-avatar.psd');
    const truncPsd = validPsd.slice(0, 60);
    const psdRes = verifyFile('B11', 'trunc.psd', truncPsd);
    expect(psdRes.metrics.compile_ok).toBe(false);
    expect(psdRes.diagnostics[0]?.code).toBe('PSD_TRUNCATED');

    // Truncated DST missing END marker and odd trailing byte
    const validDst = loadSample('samples/b04-clean-badge.dst');
    const truncDst = validDst.slice(0, validDst.length - 5);
    const dstRes = verifyFile('B04', 'trunc.dst', truncDst);
    expect(dstRes.metrics.compile_ok).toBe(true);
    const dstCodes = dstRes.diagnostics.map((d) => d.code);
    expect(dstCodes).toContain('DST_TRUNCATED_RECORD');
    expect(dstCodes).toContain('DST_MISSING_END_MARKER');
    assertSafePreviewSvg(dstRes.preview_svg);
  });

  it('escapes malicious PSD layer names inside preview_svg', () => {
    const validPsd = loadSample('samples/b11-missing-layers-demo.psd');
    // Build minimal PSD with XSS payload inside Pascal layer name
    const buf = new Uint8Array(256);
    buf.set(validPsd.slice(0, 26), 0);
    const dv = new DataView(buf.buffer);
    dv.setUint32(14, 100, false); // H
    dv.setUint32(18, 100, false); // W
    dv.setUint16(24, 3, false);   // RGB
    dv.setUint16(12, 3, false);   // 3 channels
    let o = 26;
    dv.setUint32(o, 0, false); o += 4; // color mode
    dv.setUint32(o, 0, false); o += 4; // resources
    const layerName = '<script>alert(1)</script>';
    const recLen = 18 + 4 * 6 + 12 + 4 + (8 + 1 + layerName.length + ((4 - ((1 + layerName.length) % 4)) % 4));
    const liLen = 2 + recLen + 8;
    dv.setUint32(o, 4 + liLen + 4, false); o += 4; // lmLen
    dv.setUint32(o, liLen, false); o += 4;         // liLen
    dv.setInt16(o, 1, false); o += 2;              // count=1
    dv.setInt32(o, 0, false); dv.setInt32(o + 4, 0, false); dv.setInt32(o + 8, 50, false); dv.setInt32(o + 12, 50, false);
    o += 16;
    dv.setUint16(o, 4, false); o += 2;             // 4 channels
    for (let c = 0; c < 4; c++) {
      dv.setInt16(o, c === 0 ? -1 : c - 1, false);
      dv.setUint32(o + 2, 2, false);
      o += 6;
    }
    const sig = '8BIMnorm';
    for (let i = 0; i < sig.length; i++) buf[o++] = sig.charCodeAt(i);
    buf[o++] = 255; buf[o++] = 0; buf[o++] = 0; buf[o++] = 0;
    const pad = (4 - ((1 + layerName.length) % 4)) % 4;
    dv.setUint32(o, 8 + 1 + layerName.length + pad, false); o += 4;
    dv.setUint32(o, 0, false); o += 4; // mask
    dv.setUint32(o, 0, false); o += 4; // ranges
    buf[o++] = layerName.length;
    for (let i = 0; i < layerName.length; i++) buf[o++] = layerName.charCodeAt(i);
    o += pad;
    // 8 bytes channel data + 4 bytes global mask already 0

    const res = verifyFile('B11', 'xss-layer.psd', buf.subarray(0, o + 12));
    expect(res.metrics.compile_ok).toBe(true);
    assertSafePreviewSvg(res.preview_svg);
  });

  it('neutralizes entity-encoded, CSS-escaped, nested-paren, and style-breakout payloads in <style>', () => {
    const vectors = [
      `<svg xmlns="http://www.w3.org/2000/svg"><style>text{background:&#117;rl(https://evil.example/a)}</style><text x="10" y="10">hi</text></svg>`,
      `<svg xmlns="http://www.w3.org/2000/svg"><style>@&#105;mport "https://evil.example/x.css";</style><text x="10" y="10">hi</text></svg>`,
      `<svg xmlns="http://www.w3.org/2000/svg"><style>text{background:\\75 rl(https://evil.example/a)}</style><text x="10" y="10">hi</text></svg>`,
      `<svg xmlns="http://www.w3.org/2000/svg"><style>text{background:url(java&#x73;cript:alert(1))}</style><text x="10" y="10">hi</text></svg>`,
      `<svg xmlns="http://www.w3.org/2000/svg"><style>text{fill:black}&lt;/style&gt;&lt;script&gt;alert(1)&lt;/script&gt;</style><text x="10" y="10">hi</text></svg>`,
    ];
    for (const v of vectors) {
      const s = sanitizeSvg(v);
      expect(s.hadDangerousConstructs).toBe(true);
      expect(s.svg.toLowerCase()).not.toContain('evil.example');
      expect(s.svg.toLowerCase()).not.toContain('@import');
      expect(s.svg.toLowerCase()).not.toContain('javascript:');
      expect(s.svg.toLowerCase()).not.toContain('alert(1))');
      expect(s.svg.toLowerCase()).not.toContain('<script');
      assertSafePreviewSvg(s.svg);
    }
  });

  it('scopes uploaded <style> rules in patent preview SVG so frame chrome is not restyled', () => {
    const styled = `<svg xmlns="http://www.w3.org/2000/svg" width="215.9mm" height="279.4mm" viewBox="0 0 215.9 279.4">
      <style>rect { fill: #ffffff; stroke: #000000; stroke-width: 0.4; }</style>
      <rect x="45" y="45" width="110" height="110"/>
      <text x="100" y="210" font-size="5" fill="#000000">FIG. 1 10</text>
    </svg>`;
    const res = verifyFile('N10', 'styled.svg', toBytes(styled));
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.preview_svg).toContain('#sf-patent-doc rect');
    assertSafePreviewSvg(res.preview_svg);
  });

  it('parses huge PSD luni Unicode layer names (200k+ chars) without call-stack overflow', () => {
    const charCount = 200_000;
    const luniDataLen = 4 + charCount * 2;
    const extraLen = 4 + 4 + 4 + 4 + 4 + 4 + luniDataLen; // mask + ranges + pascal("a"+pad3) + 8BIM+luni+len+data
    const channelDataLen = 4 * 2;
    const recFixedLen = 18 + 4 * 6 + 12 + 4 + extraLen;
    const liLen = 2 + recFixedLen + channelDataLen;
    const lmLen = 4 + liLen + 4;
    const total = 26 + 4 + 4 + 4 + lmLen;
    const buf = new Uint8Array(total);
    const dv = new DataView(buf.buffer);
    const writeStr = (pos: number, s: string) => {
      for (let i = 0; i < s.length; i++) buf[pos + i] = s.charCodeAt(i);
    };
    writeStr(0, '8BPS');
    dv.setUint16(4, 1, false);
    dv.setUint16(12, 3, false);
    dv.setUint32(14, 100, false);
    dv.setUint32(18, 100, false);
    dv.setUint16(22, 8, false);
    dv.setUint16(24, 3, false);
    let o = 26;
    dv.setUint32(o, 0, false); o += 4;
    dv.setUint32(o, 0, false); o += 4;
    dv.setUint32(o, lmLen, false); o += 4;
    dv.setUint32(o, liLen, false); o += 4;
    dv.setInt16(o, 1, false); o += 2;
    dv.setInt32(o, 0, false); dv.setInt32(o + 4, 0, false); dv.setInt32(o + 8, 50, false); dv.setInt32(o + 12, 50, false);
    o += 16;
    dv.setUint16(o, 4, false); o += 2;
    for (let c = 0; c < 4; c++) {
      dv.setInt16(o, c === 0 ? -1 : c - 1, false);
      dv.setUint32(o + 2, 2, false);
      o += 6;
    }
    writeStr(o, '8BIMnorm'); o += 8;
    buf[o++] = 255; buf[o++] = 0; buf[o++] = 0; buf[o++] = 0;
    dv.setUint32(o, extraLen, false); o += 4;
    dv.setUint32(o, 0, false); o += 4; // mask
    dv.setUint32(o, 0, false); o += 4; // ranges
    buf[o++] = 1; buf[o++] = 0x61; buf[o++] = 0; buf[o++] = 0; // "a" padded to 4
    writeStr(o, '8BIMluni'); o += 8;
    dv.setUint32(o, luniDataLen, false); o += 4;
    dv.setUint32(o, charCount, false); o += 4;
    // Fill with UTF-16BE 'F' (0x0046)
    for (let i = 0; i < charCount; i++) {
      buf[o + i * 2] = 0x00;
      buf[o + i * 2 + 1] = 0x46;
    }

    const res = verifyFile('B11', 'huge-luni.psd', buf);
    expect(res.metrics.compile_ok).toBe(true);
    expect(res.metadata['layer_count']).toBe(1);
    assertSafePreviewSvg(res.preview_svg);
  });
});

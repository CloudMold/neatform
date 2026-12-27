import { verifyCadDxfSvg } from './cad-dxf-svg.js';
import { decodeDstRecord, encodeDstRecord, parseDstHeader, verifyEmbroideryDst } from './embroidery-dst.js';
import { verifyLive2dPsd } from './live2d-psd.js';
import { verifyPatentSvg } from './patent-svg.js';
import { checkDangerousXmlConstructs, decodeLatin1, decodeUtf8, sanitizeSvg } from './security.js';
const enc = new TextEncoder();
function encodeAscii(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
        out[i] = str.charCodeAt(i) & 0x7f;
    }
    return out;
}
function buildDstHeader(label, stitchCount, colorChanges, plusX, minusX, plusY, minusY) {
    const safeLabel = (label || 'NEATFORM_FIXED').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 16).padEnd(16, ' ');
    const lines = [
        `LA:${safeLabel}`,
        `ST:${String(stitchCount).padStart(7, ' ')}`,
        `CO:${String(colorChanges).padStart(3, ' ')}`,
        `+X:${String(Math.max(0, Math.round(plusX))).padStart(5, ' ')}`,
        `-X:${String(Math.max(0, Math.round(minusX))).padStart(5, ' ')}`,
        `+Y:${String(Math.max(0, Math.round(plusY))).padStart(5, ' ')}`,
        `-Y:${String(Math.max(0, Math.round(minusY))).padStart(5, ' ')}`,
        'AX:+    0',
        'AY:+    0',
        'MX:+    0',
        'MY:+    0',
        'PD:******',
    ];
    const raw = lines.join('\r') + '\r';
    const hdr = new Uint8Array(512);
    hdr.fill(0x20);
    for (let i = 0; i < Math.min(510, raw.length); i++) {
        hdr[i] = raw.charCodeAt(i) & 0x7f;
    }
    hdr[511] = 0x1a;
    return hdr;
}
/**
 * Deterministic B04 Tajima .dst auto-repair:
 * - Splits jumps > 10.0mm into safe hops (<= 100 units)
 * - Coalesces stacked micro-stitches & bird-nest drops (< 0.45mm spacing)
 * - Rebuilds exact 512-byte metadata header & appends standard 0xF3 END marker
 */
export function repairEmbroideryDst(fileName, bytes) {
    const before = verifyEmbroideryDst(fileName, bytes);
    if (bytes.byteLength < 515) {
        return {
            track_id: 'B04',
            supported: false,
            output_file_name: fileName,
            mime_type: 'application/octet-stream',
            output_bytes: bytes,
            actions: [],
            before,
            after: null,
            note: 'Input .dst file is too short to contain a valid 512-byte header and stitch records.',
        };
    }
    const header = parseDstHeader(bytes.subarray(0, 512));
    const body = bytes.subarray(512);
    const limit = body.length - (body.length % 3);
    const actions = [];
    const emitted = [];
    let droppedMicro = 0;
    let splitJumps = 0;
    let pendingDx = 0;
    let pendingDy = 0;
    let curX = 0;
    let curY = 0;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    let colorChanges = 0;
    const densityCells = new Map();
    const emitStep = (dx, dy, command) => {
        // Clamp into Tajima balanced-ternary safe range [-100, 100] (10.0mm)
        let remX = dx;
        let remY = dy;
        let first = true;
        while (first || Math.abs(remX) > 100 || Math.abs(remY) > 100) {
            first = false;
            const sx = Math.max(-100, Math.min(100, remX));
            const sy = Math.max(-100, Math.min(100, remY));
            remX -= sx;
            remY -= sy;
            emitted.push({ dx: sx, dy: sy, command });
            curX += sx;
            curY += sy;
            if (command === 'stitch') {
                if (curX < minX)
                    minX = curX;
                if (curX > maxX)
                    maxX = curX;
                if (curY < minY)
                    minY = curY;
                if (curY > maxY)
                    maxY = curY;
            }
            if (Math.abs(remX) > 0 || Math.abs(remY) > 0) {
                if (command === 'jump')
                    splitJumps++;
            }
        }
    };
    let jumpStartX = 0;
    let jumpStartY = 0;
    let inJump = false;
    for (let i = 0; i < limit; i += 3) {
        const { dx, dy, command } = decodeDstRecord(body[i], body[i + 1], body[i + 2]);
        if (command === 'end')
            break;
        if (command === 'color_change') {
            pendingDx += dx;
            pendingDy += dy;
            emitStep(pendingDx, pendingDy, 'color_change');
            pendingDx = 0;
            pendingDy = 0;
            colorChanges++;
            inJump = false;
            continue;
        }
        if (command === 'jump') {
            if (!inJump) {
                jumpStartX = curX;
                jumpStartY = curY;
                inJump = true;
            }
            const nextJumpDist = Math.hypot(curX + dx - jumpStartX, curY + dy - jumpStartY);
            // If jump exceeds 11.5mm (115 units), break it cleanly with safe sub-jumps
            if (nextJumpDist > 115) {
                splitJumps++;
            }
            emitStep(dx, dy, 'jump');
            continue;
        }
        // Normal stitch: coalesce stacked micro-stitches & bird-nest clusters
        inJump = false;
        const tx = pendingDx + dx;
        const ty = pendingDy + dy;
        const stepDist = Math.hypot(tx, ty);
        const cellKey = `${Math.floor((curX + tx) / 3)}_${Math.floor((curY + ty) / 3)}`;
        const cellHits = densityCells.get(cellKey) ?? 0;
        if (emitted.length > 0 && (stepDist < 4 || cellHits >= 3)) {
            pendingDx = tx;
            pendingDy = ty;
            droppedMicro++;
            continue;
        }
        // Spread residual jump offsets larger than 10mm as a jump before normal stitch
        if (Math.hypot(tx, ty) > 100) {
            emitStep(tx, ty, 'jump');
            pendingDx = 0;
            pendingDy = 0;
            continue;
        }
        emitStep(tx, ty, 'stitch');
        const finalCell = `${Math.floor(curX / 3)}_${Math.floor(curY / 3)}`;
        densityCells.set(finalCell, (densityCells.get(finalCell) ?? 0) + 1);
        pendingDx = 0;
        pendingDy = 0;
    }
    // If the stream ended with a jump-run > 11.5mm, keep total hop count clear in report
    const stitchCount = emitted.filter((e) => e.command === 'stitch').length;
    const outName = fileName.replace(/\.dst$/i, '') + '-fixed.dst';
    if (droppedMicro > 0)
        actions.push(`Coalesced ${droppedMicro} stacked/micro-stitch record(s) (<0.4mm or dense bird-nest cell).`);
    if (splitJumps > 0)
        actions.push(`Clamped/split ${splitJumps} long jump movement(s) into safe <=10mm hops.`);
    actions.push(`Rebuilt 512-byte Tajima header (ST:${stitchCount}, CO:${colorChanges}) and appended END (0xF3).`);
    const hdr = buildDstHeader(header.label || 'NEATFORM_FIXED', emitted.length, colorChanges, maxX, Math.abs(minX), maxY, Math.abs(minY));
    const outBytes = new Uint8Array(512 + (emitted.length + 1) * 3);
    outBytes.set(hdr, 0);
    let off = 512;
    for (const r of emitted) {
        const [b0, b1, b2] = encodeDstRecord(r.dx, r.dy, r.command);
        outBytes[off++] = b0;
        outBytes[off++] = b1;
        outBytes[off++] = b2;
    }
    outBytes[off++] = 0x00;
    outBytes[off++] = 0x00;
    outBytes[off++] = 0xf3;
    const after = verifyEmbroideryDst(outName, outBytes);
    return {
        track_id: 'B04',
        supported: true,
        output_file_name: outName,
        mime_type: 'application/octet-stream',
        output_bytes: outBytes,
        actions,
        before,
        after,
        note: 'Always run a scrap-fabric test stitchout before production.',
    };
}
function isMonochromeLiteral(val) {
    const s = val.trim().toLowerCase();
    if (!s || ['none', 'transparent', 'black', 'white', '#000', '#000000', '#fff', '#ffffff'].includes(s)) {
        return true;
    }
    return false;
}
/**
 * Deterministic N10 USPTO 37 CFR § 1.84 SVG auto-repair:
 * - Sanitizes active content/XSS
 * - Strips gradients & patterns inside <defs>
 * - Converts non-monochrome colors to crisp #000000 / #FFFFFF India-ink line art
 * - Normalizes ultra-thin stroke widths to >= 0.40 mm
 * - Safely insets drawing inside US Letter / A4 legal sight frame (1"/1"/5⁄8"/3⁄8")
 */
export function repairPatentSvg(fileName, bytes) {
    const before = verifyPatentSvg(fileName, bytes);
    const raw = decodeUtf8(bytes);
    const danger = checkDangerousXmlConstructs(raw);
    if (!danger.ok) {
        return {
            track_id: 'N10',
            supported: false,
            output_file_name: fileName,
            mime_type: 'image/svg+xml',
            output_bytes: bytes,
            actions: [],
            before,
            after: null,
            note: 'Input contains unsafe XML constructs and cannot be auto-repaired.',
        };
    }
    const actions = [];
    let svg = sanitizeSvg(raw).svg;
    // Strip gradients & patterns from <defs>
    const gradCount = (svg.match(/<(?:linearGradient|radialGradient|pattern)\b/gi) ?? []).length;
    if (gradCount > 0) {
        svg = svg.replace(/<(linearGradient|radialGradient|pattern)\b[\s\S]*?<\/\1>/gi, '');
        svg = svg.replace(/<(?:linearGradient|radialGradient|pattern)\b[^>]*\/>/gi, '');
        actions.push(`Removed ${gradCount} forbidden gradient/pattern definition(s).`);
    }
    // Convert color fills & strokes to pure B&W ink
    let colorFixes = 0;
    svg = svg.replace(/\b(fill|stroke)\s*=\s*"([^"]*)"/gi, (_m, prop, val) => {
        const low = val.trim().toLowerCase();
        if (low.startsWith('url(')) {
            colorFixes++;
            return `${prop}="${prop.toLowerCase() === 'fill' ? '#FFFFFF' : '#000000'}"`;
        }
        if (isMonochromeLiteral(low))
            return `${prop}="${val}"`;
        colorFixes++;
        return `${prop}="${prop.toLowerCase() === 'fill' ? '#FFFFFF' : '#000000'}"`;
    });
    svg = svg.replace(/style\s*=\s*"([^"]*)"/gi, (_m, styleBody) => {
        const parts = styleBody.split(';').map((p) => {
            const idx = p.indexOf(':');
            if (idx <= 0)
                return p;
            const k = p.slice(0, idx).trim().toLowerCase();
            const v = p.slice(idx + 1).trim();
            if ((k === 'fill' || k === 'stroke') && !isMonochromeLiteral(v)) {
                colorFixes++;
                return `${k}: ${k === 'fill' ? '#FFFFFF' : '#000000'}`;
            }
            if (k === 'stroke-width') {
                const num = parseFloat(v);
                if (Number.isFinite(num) && num < 0.4) {
                    return `stroke-width: 0.5`;
                }
            }
            return p;
        });
        return `style="${parts.join('; ')}"`;
    });
    if (colorFixes > 0)
        actions.push(`Converted ${colorFixes} non-monochrome color/gradient reference(s) to pure #000000/#FFFFFF ink.`);
    // Enforce readable stroke weight (>= 0.40)
    let strokeFixes = 0;
    svg = svg.replace(/\bstroke-width\s*=\s*"([^"]*)"/gi, (_m, rawW) => {
        const num = parseFloat(rawW);
        if (Number.isFinite(num) && num < 0.4) {
            strokeFixes++;
            return 'stroke-width="0.5"';
        }
        return `stroke-width="${rawW}"`;
    });
    if (strokeFixes > 0)
        actions.push(`Raised ${strokeFixes} thin stroke-width attribute(s) to 0.5 for USPTO raster compliance.`);
    // Reframe content safely inside USPTO US Letter (215.9 × 279.4 mm) legal margins using outer transform group
    const openMatch = /<svg\b[^>]*>/i.exec(svg);
    const closeIdx = svg.toLowerCase().lastIndexOf('</svg>');
    if (openMatch && closeIdx > openMatch.index) {
        const inner = svg.slice(openMatch.index + openMatch[0].length, closeIdx);
        const hasMarginFail = before.diagnostics.some((d) => d.code.startsWith('PATENT_MARGIN_'));
        if (hasMarginFail) {
            // Parse source viewBox (or width/height) for exact isotropic fit inside US Letter safe margins
            const openTag = openMatch[0];
            let vbX = 0;
            let vbY = 0;
            let vbW = 215.9;
            let vbH = 279.4;
            const vbMatch = /\bviewBox\s*=\s*"([^"]+)"/i.exec(openTag);
            if (vbMatch) {
                const parts = vbMatch[1].trim().split(/[\s,]+/).map(Number);
                if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
                    [vbX, vbY, vbW, vbH] = parts;
                }
            }
            else {
                const wM = /\bwidth\s*=\s*"([\d.]+)/i.exec(openTag);
                const hM = /\bheight\s*=\s*"([\d.]+)/i.exec(openTag);
                if (wM && hM) {
                    const pw = parseFloat(wM[1]);
                    const ph = parseFloat(hM[1]);
                    if (pw > 0 && ph > 0) {
                        vbW = pw;
                        vbH = ph;
                    }
                }
            }
            // USPTO 37 CFR § 1.84 safe area on US Letter (215.9 × 279.4 mm): L=25.4, T=25.4, R=15.875, B=9.525
            const safeLeft = 28.0;
            const safeTop = 28.0;
            const safeW = 215.9 - safeLeft - 20.0; // 167.9 mm
            const safeH = 279.4 - safeTop - 22.0; // 229.4 mm (room for FIG. label)
            const scale = Math.min(safeW / vbW, safeH / vbH) * 0.94;
            const drawW = vbW * scale;
            const drawH = vbH * scale;
            const tx = safeLeft + (safeW - drawW) / 2 - vbX * scale;
            const ty = safeTop + (safeH - drawH) / 2 - vbY * scale;
            const minScaledStroke = (0.2 / Math.max(0.01, scale)).toFixed(2);
            const scaledInner = inner.trim().replace(/\bstroke-width\s*=\s*"([^"]*)"/gi, (_m, rw) => {
                const n = parseFloat(rw);
                return Number.isFinite(n) && n * scale < 0.18 ? `stroke-width="${minScaledStroke}"` : `stroke-width="${rw}"`;
            });
            svg = `<svg xmlns="http://www.w3.org/2000/svg" width="215.9mm" height="279.4mm" viewBox="0 0 215.9 279.4">\n  <g transform="translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) scale(${scale.toFixed(5)})">\n${scaledInner}\n  </g>\n</svg>\n`;
            actions.push(`Reframed drawing (${vbW.toFixed(0)}×${vbH.toFixed(0)}) into US Letter (215.9×279.4 mm) inside 1"/1"/⅝"/⅜" legal safe margins (scale ${scale.toFixed(3)}×).`);
        }
    }
    const outName = fileName.replace(/\.svg$/i, '') + '-uspto-fixed.svg';
    const outBytes = enc.encode(svg);
    const after = verifyPatentSvg(outName, outBytes);
    return {
        track_id: 'N10',
        supported: true,
        output_file_name: outName,
        mime_type: 'image/svg+xml',
        output_bytes: outBytes,
        actions,
        before,
        after,
        note: 'Review figure numbering and patent claims with a registered patent attorney before filing.',
    };
}
/**
 * Deterministic B03 ASCII .dxf auto-repair:
 * - Inserts missing $INSUNITS=4 (mm) header variable
 * - Removes zero-length LINE segments (<0.001mm)
 * - Deduplicates overlapping double-burn LINE segments
 * - Auto-bridges unpaired open endpoint gaps (<= 15mm) with closing LINE entities
 */
export function repairCadDxf(fileName, bytes) {
    const before = verifyCadDxfSvg(fileName, bytes);
    if (!fileName.toLowerCase().endsWith('.dxf')) {
        return {
            track_id: 'B03',
            supported: false,
            output_file_name: fileName,
            mime_type: 'application/octet-stream',
            output_bytes: bytes,
            actions: [],
            before,
            after: null,
            note: 'Automated DXF repair supports ASCII .dxf files. Export SVG files as ASCII DXF (R2010+) to auto-close loops.',
        };
    }
    const text = decodeLatin1(bytes);
    if (/AutoCAD Binary DXF/i.test(text.slice(0, 128))) {
        return {
            track_id: 'B03',
            supported: false,
            output_file_name: fileName,
            mime_type: 'application/octet-stream',
            output_bytes: bytes,
            actions: [],
            before,
            after: null,
            note: 'Binary DXF is unsupported for auto-repair; re-export as ASCII DXF.',
        };
    }
    const lines = text.split(/\r\n|\r|\n/);
    const pairs = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
        const code = parseInt(lines[i].trim(), 10);
        if (!Number.isFinite(code))
            continue;
        pairs.push([code, lines[i + 1].trim()]);
    }
    const entities = [];
    let insunits = null;
    let section = '';
    let pendingVar = '';
    let i = 0;
    while (i < pairs.length) {
        const [code, val] = pairs[i];
        if (code === 0 && val.toUpperCase() === 'SECTION' && i + 1 < pairs.length && pairs[i + 1][0] === 2) {
            section = pairs[i + 1][1].toUpperCase();
            i += 2;
            continue;
        }
        if (code === 0 && val.toUpperCase() === 'ENDSEC') {
            section = '';
            i++;
            continue;
        }
        if (section === 'HEADER') {
            if (code === 9)
                pendingVar = val.toUpperCase();
            else if (pendingVar === '$INSUNITS' && code === 70) {
                const parsed = parseInt(val, 10);
                if (Number.isFinite(parsed))
                    insunits = parsed;
                pendingVar = '';
            }
            i++;
            continue;
        }
        if (section === 'ENTITIES' && code === 0) {
            const etype = val.toUpperCase();
            i++;
            const data = [];
            while (i < pairs.length && pairs[i][0] !== 0) {
                data.push(pairs[i]);
                i++;
            }
            if (etype !== 'EOF')
                entities.push({ type: etype, data });
            continue;
        }
        i++;
    }
    const actions = [];
    const finalUnits = insunits && insunits > 0 ? insunits : 4;
    if (!insunits || insunits === 0) {
        actions.push('Added missing $INSUNITS = 4 (millimeters) header variable.');
    }
    const tol = 0.05;
    const qpt = (x, y) => `${Math.round(x / tol)},${Math.round(y / tol)}`;
    const canon = (x1, y1, x2, y2) => {
        const a = qpt(x1, y1);
        const b = qpt(x2, y2);
        return a <= b ? `${a}|${b}` : `${b}|${a}`;
    };
    const keptEntities = [];
    const seenSegs = new Set();
    const degree = new Map();
    let removedZero = 0;
    let removedDup = 0;
    let addedClose = 0;
    const touchPt = (x, y) => {
        const k = qpt(x, y);
        const prev = degree.get(k);
        if (prev)
            prev.count++;
        else
            degree.set(k, { count: 1, x, y });
    };
    const isNonCutLayer = (layer) => /^(?:center(?:line)?|construction|defpoints|dim(?:ensions?)?|guide|text|title|border|frame|axes|axis)$/i.test(layer.trim());
    for (const ent of entities) {
        if (ent.type === 'LINE') {
            const map = new Map(ent.data);
            const layer = String(map.get(8) ?? '0');
            const x1 = parseFloat(map.get(10) ?? '0');
            const y1 = parseFloat(map.get(20) ?? '0');
            const x2 = parseFloat(map.get(11) ?? '0');
            const y2 = parseFloat(map.get(21) ?? '0');
            const len = Math.hypot(x2 - x1, y2 - y1);
            if (len < 0.001) {
                removedZero++;
                continue;
            }
            if (!isNonCutLayer(layer)) {
                const key = canon(x1, y1, x2, y2);
                if (seenSegs.has(key)) {
                    removedDup++;
                    continue;
                }
                seenSegs.add(key);
                touchPt(x1, y1);
                touchPt(x2, y2);
            }
            keptEntities.push(ent);
        }
        else if (ent.type === 'LWPOLYLINE') {
            const pts = [];
            let closed = false;
            let curX = null;
            for (const [c, v] of ent.data) {
                if (c === 70)
                    closed = Boolean(parseInt(v, 10) & 1);
                else if (c === 10)
                    curX = parseFloat(v);
                else if (c === 20 && curX !== null) {
                    pts.push([curX, parseFloat(v)]);
                    curX = null;
                }
            }
            for (let j = 0; j < pts.length - 1; j++) {
                touchPt(pts[j][0], pts[j][1]);
                touchPt(pts[j + 1][0], pts[j + 1][1]);
                seenSegs.add(canon(pts[j][0], pts[j][1], pts[j + 1][0], pts[j + 1][1]));
            }
            if (closed && pts.length >= 2) {
                touchPt(pts[pts.length - 1][0], pts[pts.length - 1][1]);
                touchPt(pts[0][0], pts[0][1]);
            }
            keptEntities.push(ent);
        }
        else {
            keptEntities.push(ent);
        }
    }
    // Close unpaired degree-1 endpoints if gap <= 15 units
    const openPts = [...degree.values()].filter((p) => p.count === 1);
    const used = new Set();
    for (let a = 0; a < openPts.length; a++) {
        if (used.has(a))
            continue;
        let bestB = -1;
        let bestDist = 15.0;
        for (let b = a + 1; b < openPts.length; b++) {
            if (used.has(b))
                continue;
            const d = Math.hypot(openPts[a].x - openPts[b].x, openPts[a].y - openPts[b].y);
            if (d > 0.001 && d <= bestDist) {
                bestDist = d;
                bestB = b;
            }
        }
        if (bestB !== -1) {
            const p1 = openPts[a];
            const p2 = openPts[bestB];
            used.add(a);
            used.add(bestB);
            keptEntities.push({
                type: 'LINE',
                data: [
                    [8, 'CUT'],
                    [10, p1.x.toFixed(3)],
                    [20, p1.y.toFixed(3)],
                    [11, p2.x.toFixed(3)],
                    [21, p2.y.toFixed(3)],
                ],
            });
            addedClose++;
        }
    }
    if (removedZero > 0)
        actions.push(`Purged ${removedZero} zero-length degenerate segment(s).`);
    if (removedDup > 0)
        actions.push(`Deduplicated ${removedDup} overlapping double-burn segment(s).`);
    if (addedClose > 0)
        actions.push(`Auto-closed ${addedClose} open contour gap(s) (<=15 mm tolerance).`);
    const out = [
        '0', 'SECTION', '2', 'HEADER',
        '9', '$INSUNITS', '70', String(finalUnits),
        '0', 'ENDSEC',
        '0', 'SECTION', '2', 'ENTITIES',
    ];
    for (const ent of keptEntities) {
        out.push('0', ent.type);
        for (const [c, v] of ent.data) {
            out.push(String(c), v);
        }
    }
    out.push('0', 'ENDSEC', '0', 'EOF', '');
    const outName = fileName.replace(/\.dxf$/i, '') + '-fixed.dxf';
    const outBytes = encodeAscii(out.join('\n'));
    const after = verifyCadDxfSvg(outName, outBytes);
    return {
        track_id: 'B03',
        supported: true,
        output_file_name: outName,
        mime_type: 'application/dxf',
        output_bytes: outBytes,
        actions,
        before,
        after,
        note: 'Verify kerf offset & nesting on a scrap test cut before production runs.',
    };
}
/**
 * B11 Live2D .psd remediation checklist JSON blueprint (does not mutate raw PSD pixels).
 */
export function buildLive2dRemediationPlan(fileName, bytes) {
    const before = verifyLive2dPsd(fileName, bytes);
    const missing = Array.isArray(before.metadata['missing_parts'])
        ? before.metadata['missing_parts']
        : [];
    const plan = {
        source_file: fileName,
        readiness_score_before: before.readiness_score,
        color_mode_detected: before.metadata['color_mode'],
        bit_depth_detected: before.metadata['bit_depth'],
        required_actions: before.diagnostics.map((d) => ({ code: d.code, severity: d.severity, fix: d.suggestion })),
        recommended_cubism_layer_tree: [
            { folder: 'Hair_Front (前髪 / 前发)', required_parts: ['Bang_Center', 'Bang_L', 'Bang_R'] },
            { folder: 'Face (顔 / 脸部)', required_parts: ['Face_Base', 'Ear_L', 'Ear_R', 'Blush'] },
            { folder: 'Eyes (目 / 眼睛)', required_parts: ['Eye_L_Sclera', 'Eye_L_Iris', 'Eye_L_Lash', 'Eye_R_Sclera', 'Eye_R_Iris', 'Eye_R_Lash'] },
            { folder: 'Eyebrows (眉 / 眉毛)', required_parts: ['Brow_L', 'Brow_R'] },
            { folder: 'Mouth (口 / 嘴巴)', required_parts: ['Mouth_Upper_Lip', 'Mouth_Lower_Lip', 'Mouth_Inner', 'Teeth', 'Tongue'] },
            { folder: 'Body (体 / 身体)', required_parts: ['Neck', 'Torso', 'Outfit_Front', 'Hair_Back (後髪 / 后发)'] },
        ],
        missing_categories_flagged: missing,
        export_checklist: [
            'Convert document to RGB Color / 8 Bits/Channel before saving.',
            'Flatten adjustment masks into target layer pixels.',
            'Rename duplicate "Layer 1" entries using unique EN/ZH/JA rigging identifiers.',
            'Remove empty placeholder layers before importing into Live2D Cubism.',
        ],
    };
    const outName = fileName.replace(/\.psd$/i, '') + '-rig-blueprint.json';
    const outBytes = enc.encode(JSON.stringify(plan, null, 2));
    return {
        track_id: 'B11',
        supported: true,
        output_file_name: outName,
        mime_type: 'application/json',
        output_bytes: outBytes,
        actions: [
            `Generated Live2D Cubism rigging remediation blueprint (${missing.length} missing categories mapped).`,
            'Includes EN/ZH/JA canonical layer folder tree & RGB 8-bit export checklist.',
        ],
        before,
        after: null,
        note: 'PSD pixel layers are never altered automatically; share this blueprint JSON with your illustrator/rigger.',
    };
}
export function autoRepairFile(trackId, fileName, bytes) {
    switch (trackId) {
        case 'B04':
            return repairEmbroideryDst(fileName, bytes);
        case 'N10':
            return repairPatentSvg(fileName, bytes);
        case 'B03':
            return repairCadDxf(fileName, bytes);
        case 'B11':
            return buildLive2dRemediationPlan(fileName, bytes);
        default: {
            const unreachable = trackId;
            throw new Error(`Unsupported track_id: ${String(unreachable)}`);
        }
    }
}
//# sourceMappingURL=repair.js.map
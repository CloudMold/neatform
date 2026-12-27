import { DEFAULT_MAX_FILE_BYTES, checkDangerousXmlConstructs, checkXmlWellFormed, decodeUtf8, escapeXml, sanitizePreviewSvg, sanitizeSvg, validateFileSize, validateMagicBytes, } from './security.js';
import { IDENTITY_MATRIX, applyMatrix, getEffectiveProperty, extractSimpleCssRules, multiplyMatrix, parsePointsList, parseSvgPathData, parseSvgTree, parseTransform, resolveSvgPageMetrics, } from './svg-utils.js';
import { VERIFIER_VERSION, buildMetrics, computeReadiness, round2, } from './types.js';
const DXF_INSUNITS_TO_MM = {
    0: { name: 'unitless', factor: 1 },
    1: { name: 'inches', factor: 25.4 },
    2: { name: 'feet', factor: 304.8 },
    4: { name: 'mm', factor: 1 },
    5: { name: 'cm', factor: 10 },
    6: { name: 'm', factor: 1000 },
    7: { name: 'km', factor: 1000000 },
    8: { name: 'microinches', factor: 0.0000254 },
    9: { name: 'mils', factor: 0.0254 },
};
function addBulgeArcSegments(out, x1, y1, x2, y2, bulge, layer, entity, scale) {
    if (Math.abs(bulge) < 1e-6) {
        out.push({ x1: x1 * scale, y1: y1 * scale, x2: x2 * scale, y2: y2 * scale, layer, entity });
        return;
    }
    const dx = x2 - x1;
    const dy = y2 - y1;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-9)
        return;
    const theta = 4 * Math.atan(bulge);
    const sinHalf = Math.sin(theta / 2);
    if (Math.abs(sinHalf) < 1e-9) {
        out.push({ x1: x1 * scale, y1: y1 * scale, x2: x2 * scale, y2: y2 * scale, layer, entity });
        return;
    }
    const radius = chord / (2 * Math.abs(sinHalf));
    const halfChord = chord / 2;
    const distToCenter = Math.sqrt(Math.max(0, radius * radius - halfChord * halfChord));
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const nx = -dy / chord;
    const ny = dx / chord;
    const sign = bulge > 0 ? 1 : -1;
    const centerSign = Math.abs(theta) > Math.PI ? -sign : sign;
    const cx = mx + centerSign * nx * distToCenter;
    const cy = my + centerSign * ny * distToCenter;
    const startAngle = Math.atan2(y1 - cy, x1 - cx);
    const steps = Math.max(4, Math.min(24, Math.ceil(Math.abs(theta) / (Math.PI / 12))));
    let px = x1;
    let py = y1;
    for (let i = 1; i <= steps; i++) {
        const ang = startAngle + (theta * i) / steps;
        const nxPt = i === steps ? x2 : cx + radius * Math.cos(ang);
        const nyPt = i === steps ? y2 : cy + radius * Math.sin(ang);
        out.push({
            x1: px * scale,
            y1: py * scale,
            x2: nxPt * scale,
            y2: nyPt * scale,
            layer,
            entity,
        });
        px = nxPt;
        py = nyPt;
    }
}
function parseAsciiDxf(text, unitOverride) {
    const rawLines = text.split(/\r\n|\r|\n/);
    const pairs = [];
    for (let i = 0; i + 1 < rawLines.length; i += 2) {
        const code = parseInt((rawLines[i] ?? '').trim(), 10);
        if (!Number.isFinite(code))
            continue;
        pairs.push({ code, val: (rawLines[i + 1] ?? '').trim() });
    }
    // First pass: check $INSUNITS in HEADER
    let insunits = -1;
    let section = '';
    for (let i = 0; i < pairs.length; i++) {
        const p = pairs[i];
        if (p.code === 0 && p.val.toUpperCase() === 'SECTION') {
            const next = pairs[i + 1];
            if (next && next.code === 2) {
                section = next.val.toUpperCase();
                i++;
            }
            continue;
        }
        if (p.code === 0 && p.val.toUpperCase() === 'ENDSEC') {
            section = '';
            continue;
        }
        if (section === 'HEADER' && p.code === 9 && p.val.toUpperCase() === '$INSUNITS') {
            const next = pairs[i + 1];
            if (next && next.code === 70) {
                const parsed = parseInt(next.val, 10);
                if (Number.isFinite(parsed))
                    insunits = parsed;
            }
        }
    }
    let unitName = 'unitless';
    let unitFactor = 1;
    let unitMissing = true;
    if (unitOverride && unitOverride !== 'auto') {
        unitName = unitOverride;
        unitFactor = unitOverride === 'in' ? 25.4 : unitOverride === 'cm' ? 10 : unitOverride === 'm' ? 1000 : 1;
        unitMissing = false;
    }
    else if (insunits > 0 && DXF_INSUNITS_TO_MM[insunits]) {
        unitName = DXF_INSUNITS_TO_MM[insunits].name;
        unitFactor = DXF_INSUNITS_TO_MM[insunits].factor;
        unitMissing = false;
    }
    // Second pass: parse ENTITIES section (or top-level entities if minimal snippet)
    const hasEntitiesSection = pairs.some((p) => p.code === 2 && p.val.toUpperCase() === 'ENTITIES');
    const segments = [];
    const circles = [];
    let unsupportedCount = 0;
    let inEntities = !hasEntitiesSection;
    let i = 0;
    let activePoly = null;
    const flushPoly = () => {
        if (!activePoly)
            return;
        const { verts, closed, layer } = activePoly;
        if (verts.length >= 2) {
            for (let k = 0; k < verts.length - 1; k++) {
                const a = verts[k];
                const b = verts[k + 1];
                addBulgeArcSegments(segments, a.x, a.y, b.x, b.y, a.bulge, layer, 'POLYLINE', unitFactor);
            }
            if (closed) {
                const last = verts[verts.length - 1];
                const first = verts[0];
                addBulgeArcSegments(segments, last.x, last.y, first.x, first.y, last.bulge, layer, 'POLYLINE', unitFactor);
            }
        }
        activePoly = null;
    };
    while (i < pairs.length) {
        const p = pairs[i];
        if (p.code === 0 && p.val.toUpperCase() === 'SECTION') {
            const next = pairs[i + 1];
            if (next && next.code === 2) {
                inEntities = next.val.toUpperCase() === 'ENTITIES';
                i += 2;
                continue;
            }
        }
        if (p.code === 0 && p.val.toUpperCase() === 'ENDSEC') {
            flushPoly();
            inEntities = false;
            i++;
            continue;
        }
        if (!inEntities || p.code !== 0) {
            i++;
            continue;
        }
        const type = p.val.toUpperCase();
        i++;
        const entityPairs = [];
        while (i < pairs.length && pairs[i].code !== 0) {
            entityPairs.push(pairs[i]);
            i++;
        }
        const getStr = (code, fallback = '') => entityPairs.find((e) => e.code === code)?.val ?? fallback;
        const getNum = (code, fallback = 0) => {
            const s = getStr(code, '');
            if (s === '')
                return fallback;
            const n = Number(s);
            return Number.isFinite(n) ? n : fallback;
        };
        const layer = getStr(8, '0') || '0';
        if (type === 'LINE') {
            segments.push({
                x1: getNum(10) * unitFactor,
                y1: getNum(20) * unitFactor,
                x2: getNum(11) * unitFactor,
                y2: getNum(21) * unitFactor,
                layer,
                entity: 'LINE',
            });
        }
        else if (type === 'LWPOLYLINE') {
            const flags = parseInt(getStr(70, '0'), 10);
            const closed = (flags & 1) === 1;
            const verts = [];
            for (const ep of entityPairs) {
                if (ep.code === 10) {
                    verts.push({ x: Number(ep.val) || 0, y: 0, bulge: 0 });
                }
                else if (ep.code === 20 && verts.length > 0) {
                    verts[verts.length - 1].y = Number(ep.val) || 0;
                }
                else if (ep.code === 42 && verts.length > 0) {
                    verts[verts.length - 1].bulge = Number(ep.val) || 0;
                }
            }
            for (let k = 0; k < verts.length - 1; k++) {
                const a = verts[k];
                const b = verts[k + 1];
                addBulgeArcSegments(segments, a.x, a.y, b.x, b.y, a.bulge, layer, 'LWPOLYLINE', unitFactor);
            }
            if (closed && verts.length >= 2) {
                const last = verts[verts.length - 1];
                const first = verts[0];
                addBulgeArcSegments(segments, last.x, last.y, first.x, first.y, last.bulge, layer, 'LWPOLYLINE', unitFactor);
            }
        }
        else if (type === 'POLYLINE') {
            flushPoly();
            const flags = parseInt(getStr(70, '0'), 10);
            activePoly = { layer, closed: (flags & 1) === 1, verts: [] };
        }
        else if (type === 'VERTEX' && activePoly) {
            activePoly.verts.push({
                x: getNum(10),
                y: getNum(20),
                bulge: getNum(42, 0),
            });
        }
        else if (type === 'SEQEND') {
            flushPoly();
        }
        else if (type === 'CIRCLE') {
            const r = Math.abs(getNum(40)) * unitFactor;
            if (r > 0) {
                circles.push({ cx: getNum(10) * unitFactor, cy: getNum(20) * unitFactor, r, layer });
            }
        }
        else if (type === 'ARC') {
            const cx = getNum(10);
            const cy = getNum(20);
            const r = Math.abs(getNum(40));
            const startDeg = getNum(50);
            let endDeg = getNum(51);
            if (endDeg <= startDeg)
                endDeg += 360;
            const sweepRad = ((endDeg - startDeg) * Math.PI) / 180;
            const startRad = (startDeg * Math.PI) / 180;
            const steps = Math.max(6, Math.min(36, Math.ceil(sweepRad / (Math.PI / 18))));
            let px = cx + r * Math.cos(startRad);
            let py = cy + r * Math.sin(startRad);
            for (let k = 1; k <= steps; k++) {
                const ang = startRad + (sweepRad * k) / steps;
                const nx = cx + r * Math.cos(ang);
                const ny = cy + r * Math.sin(ang);
                segments.push({
                    x1: px * unitFactor,
                    y1: py * unitFactor,
                    x2: nx * unitFactor,
                    y2: ny * unitFactor,
                    layer,
                    entity: 'ARC',
                });
                px = nx;
                py = ny;
            }
        }
        else if (type !== 'EOF' && type !== 'ENDSEC') {
            unsupportedCount++;
        }
    }
    flushPoly();
    return { format: 'dxf', unitName, unitFactorToMm: unitFactor, unitMissing, segments, circles, unsupportedCount };
}
function parseCadSvg(rawText, unitOverride) {
    const danger = checkDangerousXmlConstructs(rawText);
    if (!danger.ok) {
        return { error: { code: danger.code, message: danger.message, suggestion: danger.suggestion } };
    }
    const wf = checkXmlWellFormed(rawText);
    if (!wf.ok) {
        return {
            error: {
                code: 'SVG_MALFORMED_XML',
                message: `Malformed SVG XML: ${wf.error}`,
                suggestion: 'Repair XML syntax or re-export as ASCII DXF.',
            },
        };
    }
    const sanitized = sanitizeSvg(rawText);
    const root = parseSvgTree(sanitized.svg);
    if (!root) {
        return { error: { code: 'SVG_MISSING_ROOT', message: 'Missing <svg> root element.', suggestion: 'Export a valid SVG.' } };
    }
    const page = resolveSvgPageMetrics(root);
    const cssRules = extractSimpleCssRules(root);
    const overrideFactor = unitOverride === 'in'
        ? 25.4
        : unitOverride === 'cm'
            ? 10
            : unitOverride === 'm'
                ? 1000
                : unitOverride === 'mm'
                    ? 1
                    : null;
    const sx = overrideFactor !== null ? overrideFactor : page.scaleX;
    const sy = overrideFactor !== null ? overrideFactor : page.scaleY;
    const unitName = unitOverride && unitOverride !== 'auto' ? unitOverride : page.hasExplicitUnits ? page.unit : 'px-assumed-96dpi';
    const segments = [];
    const circles = [];
    const toMm = (m, lx, ly) => {
        const [ux, uy] = applyMatrix(m, lx, ly);
        return [(ux - page.vbX) * sx, (uy - page.vbY) * sy];
    };
    const pushPolyline = (pts, closed, m, layer, entity) => {
        if (pts.length < 2)
            return;
        for (let k = 0; k < pts.length - 1; k++) {
            const a = toMm(m, pts[k][0], pts[k][1]);
            const b = toMm(m, pts[k + 1][0], pts[k + 1][1]);
            segments.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], layer, entity, fromClosedLoop: closed });
        }
        if (closed) {
            const last = pts[pts.length - 1];
            const first = pts[0];
            const dist = Math.hypot(last[0] - first[0], last[1] - first[1]);
            if (dist > 1e-6) {
                const a = toMm(m, last[0], last[1]);
                const b = toMm(m, first[0], first[1]);
                segments.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], layer, entity, fromClosedLoop: true });
            }
        }
    };
    const visit = (el, m, layer) => {
        if (el.tag === 'defs' || el.tag === 'clippath' || el.tag === 'mask')
            return;
        const display = (getEffectiveProperty(el, 'display', cssRules, false) ?? '').toLowerCase();
        if (display === 'none')
            return;
        const curLayer = el.attrs['id'] || layer;
        const nextM = multiplyMatrix(m, parseTransform(el.attrs['transform']));
        if (el.tag === 'line') {
            const p1 = toMm(nextM, Number(el.attrs['x1'] ?? 0), Number(el.attrs['y1'] ?? 0));
            const p2 = toMm(nextM, Number(el.attrs['x2'] ?? 0), Number(el.attrs['y2'] ?? 0));
            segments.push({ x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], layer: curLayer, entity: 'LINE' });
        }
        else if (el.tag === 'rect') {
            const x = Number(el.attrs['x'] ?? 0);
            const y = Number(el.attrs['y'] ?? 0);
            const w = Number(el.attrs['width'] ?? 0);
            const h = Number(el.attrs['height'] ?? 0);
            if (w > 0 && h > 0) {
                pushPolyline([
                    [x, y],
                    [x + w, y],
                    [x + w, y + h],
                    [x, y + h],
                ], true, nextM, curLayer, 'RECT');
            }
        }
        else if (el.tag === 'circle') {
            const c = toMm(nextM, Number(el.attrs['cx'] ?? 0), Number(el.attrs['cy'] ?? 0));
            const r = Math.abs(Number(el.attrs['r'] ?? 0)) * ((sx + sy) / 2);
            if (r > 0)
                circles.push({ cx: c[0], cy: c[1], r, layer: curLayer });
        }
        else if (el.tag === 'polyline') {
            pushPolyline(parsePointsList(el.attrs['points']), false, nextM, curLayer, 'POLYLINE');
        }
        else if (el.tag === 'polygon') {
            pushPolyline(parsePointsList(el.attrs['points']), true, nextM, curLayer, 'POLYGON');
        }
        else if (el.tag === 'path' && el.attrs['d']) {
            for (const sp of parseSvgPathData(el.attrs['d'])) {
                pushPolyline(sp.points, sp.closed, nextM, curLayer, 'PATH');
            }
        }
        else if (el.tag === 'ellipse') {
            const cx = Number(el.attrs['cx'] ?? 0);
            const cy = Number(el.attrs['cy'] ?? 0);
            const rx = Number(el.attrs['rx'] ?? 0);
            const ry = Number(el.attrs['ry'] ?? 0);
            if (rx > 0 && ry > 0) {
                const pts = [];
                for (let a = 0; a < 24; a++) {
                    const th = (a * 2 * Math.PI) / 24;
                    pts.push([cx + rx * Math.cos(th), cy + ry * Math.sin(th)]);
                }
                pushPolyline(pts, true, nextM, curLayer, 'ELLIPSE');
            }
        }
        for (const c of el.children)
            visit(c, nextM, curLayer);
    };
    visit(root, IDENTITY_MATRIX, '0');
    return {
        parsed: {
            format: 'svg',
            unitName,
            unitFactorToMm: (sx + sy) / 2,
            unitMissing: !page.hasExplicitUnits && (!unitOverride || unitOverride === 'auto'),
            segments,
            circles,
            unsupportedCount: 0,
            xssSanitized: sanitized.hadDangerousConstructs,
        },
    };
}
function segmentsCollinearOverlap(a, b) {
    const ax = a.x2 - a.x1;
    const ay = a.y2 - a.y1;
    const la = Math.hypot(ax, ay);
    const bx = b.x2 - b.x1;
    const by = b.y2 - b.y1;
    const lb = Math.hypot(bx, by);
    if (la < 1e-4 || lb < 1e-4)
        return 0;
    const ux = ax / la;
    const uy = ay / la;
    const vbx = bx / lb;
    const vby = by / lb;
    // Must be parallel within ~1.1 deg
    const crossDir = Math.abs(ux * vby - uy * vbx);
    if (crossDir > 0.02)
        return 0;
    // Perpendicular distance from b endpoints to line a
    const d1 = Math.abs((b.x1 - a.x1) * uy - (b.y1 - a.y1) * ux);
    const d2 = Math.abs((b.x2 - a.x1) * uy - (b.y2 - a.y1) * ux);
    if (d1 > 0.03 || d2 > 0.03)
        return 0;
    // 1D projection overlap along u
    const t1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy;
    const t2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
    const bMin = Math.min(t1, t2);
    const bMax = Math.max(t1, t2);
    const overlap = Math.min(la, bMax) - Math.max(0, bMin);
    return overlap > 0 ? overlap : 0;
}
function rejectResult(fileName, size, code, message, suggestion) {
    const diagnostics = [{ code, severity: 'error', message, suggestion }];
    return {
        track_id: 'B03',
        verifier_version: VERIFIER_VERSION,
        file_name: fileName,
        file_size_bytes: size,
        readiness_score: 0,
        passed: false,
        summary: message,
        metrics: buildMetrics(false, 0, 0, 0, 1),
        diagnostics,
        metadata: { format: 'cad-dxf-svg' },
    };
}
export function verifyCadDxfSvg(fileName, bytes, options = {}) {
    const sizeCheck = validateFileSize(bytes, options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_BYTES);
    if (!sizeCheck.ok) {
        return rejectResult(fileName, bytes.byteLength, sizeCheck.code, sizeCheck.message, sizeCheck.suggestion);
    }
    const magicCheck = validateMagicBytes('B03', fileName, bytes);
    if (!magicCheck.ok) {
        return rejectResult(fileName, bytes.byteLength, magicCheck.code, magicCheck.message, magicCheck.suggestion);
    }
    const text = decodeUtf8(bytes);
    const isSvg = fileName.toLowerCase().endsWith('.svg') || /<svg[\s>/]/i.test(text);
    let parsed;
    if (isSvg) {
        const res = parseCadSvg(text, options.cadUnit);
        if (!res.parsed) {
            return rejectResult(fileName, bytes.byteLength, res.error.code, res.error.message, res.error.suggestion);
        }
        parsed = res.parsed;
    }
    else {
        parsed = parseAsciiDxf(text, options.cadUnit);
    }
    const diagnostics = [];
    if (parsed.xssSanitized) {
        diagnostics.push({
            code: 'SVG_XSS_SANITIZED',
            severity: 'warning',
            message: 'Stripped unsafe scripts, event handlers, or external references from SVG input.',
            suggestion: 'Export clean geometry-only SVG vectors without embedded scripts.',
        });
    }
    const kerfMm = options.kerfMm ?? 0.5;
    if (parsed.segments.length === 0 && parsed.circles.length === 0) {
        return rejectResult(fileName, bytes.byteLength, 'CAD_EMPTY_GEOMETRY', 'No supported cut entities (LINE, LWPOLYLINE, POLYLINE, CIRCLE, ARC) found.', 'Explode splines/blocks into polylines/lines/arcs and export to ASCII DXF or SVG.');
    }
    if (parsed.unitMissing) {
        diagnostics.push({
            code: 'CAD_UNIT_MISSING',
            severity: 'warning',
            message: parsed.format === 'dxf'
                ? 'DXF header omits $INSUNITS (unitless); assuming 1 drawing unit = 1 mm.'
                : 'SVG lacks explicit mm/in/pt dimensions; assuming 96 DPI CSS px.',
            suggestion: 'Set explicit units ($INSUNITS=4 for mm or $INSUNITS=1 for inches) before export.',
        });
    }
    // Zero-length segments + valid segments + bounding box
    let zeroLengthCount = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const activeSegments = [];
    const tinyMarkers = [];
    for (const s of parsed.segments) {
        const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
        if (len < 1e-4) {
            zeroLengthCount++;
            continue;
        }
        activeSegments.push(s);
        minX = Math.min(minX, s.x1, s.x2);
        maxX = Math.max(maxX, s.x1, s.x2);
        minY = Math.min(minY, s.y1, s.y2);
        maxY = Math.max(maxY, s.y1, s.y2);
    }
    for (const c of parsed.circles) {
        minX = Math.min(minX, c.cx - c.r);
        maxX = Math.max(maxX, c.cx + c.r);
        minY = Math.min(minY, c.cy - c.r);
        maxY = Math.max(maxY, c.cy + c.r);
    }
    if (zeroLengthCount > 0) {
        diagnostics.push({
            code: 'CAD_ZERO_LENGTH_SEGMENT',
            severity: zeroLengthCount >= 3 ? 'error' : 'warning',
            message: `Found ${zeroLengthCount} zero-length/degenerate segment(s) (<0.0001 mm).`,
            suggestion: 'Run OVERKILL / purge degenerate geometry before laser or CNC toolpathing.',
        });
    }
    // Duplicate/overlapping segment detection (bucketed by quantized angle + perpendicular offset)
    const overlapSegments = [];
    const overlapPairSet = new Set();
    const lineBuckets = new Map();
    for (let i = 0; i < activeSegments.length; i++) {
        const s = activeSegments[i];
        const dx = s.x2 - s.x1;
        const dy = s.y2 - s.y1;
        let ang = Math.atan2(dy, dx);
        if (ang < 0)
            ang += Math.PI;
        if (ang >= Math.PI - 0.01)
            ang = 0;
        const nx = -Math.sin(ang);
        const ny = Math.cos(ang);
        const rho = s.x1 * nx + s.y1 * ny;
        const angBin = Math.round((ang * 180) / Math.PI / 2);
        const rhoBin = Math.round(rho / 0.1);
        for (let db = -1; db <= 1; db++) {
            const key = `${angBin}:${rhoBin + db}`;
            const list = lineBuckets.get(key);
            if (!list)
                continue;
            for (const j of list) {
                const pairKey = `${j}:${i}`;
                if (overlapPairSet.has(pairKey))
                    continue;
                const ov = segmentsCollinearOverlap(activeSegments[j], s);
                if (ov > 0.1) {
                    overlapPairSet.add(pairKey);
                    overlapSegments.push(s);
                    break;
                }
            }
            if (overlapSegments[overlapSegments.length - 1] === s)
                break;
        }
        const ownKey = `${angBin}:${rhoBin}`;
        const arr = lineBuckets.get(ownKey);
        if (arr)
            arr.push(i);
        else
            lineBuckets.set(ownKey, [i]);
    }
    // Duplicate circle detection
    let duplicateCircleCount = 0;
    for (let i = 0; i < parsed.circles.length; i++) {
        const a = parsed.circles[i];
        for (let j = i + 1; j < parsed.circles.length; j++) {
            const b = parsed.circles[j];
            if (Math.hypot(a.cx - b.cx, a.cy - b.cy) < 0.05 && Math.abs(a.r - b.r) < 0.05) {
                duplicateCircleCount++;
                tinyMarkers.push({ x: b.cx, y: b.cy, r: b.r });
                break;
            }
        }
    }
    const totalDuplicateOverlaps = overlapSegments.length + duplicateCircleCount;
    if (totalDuplicateOverlaps > 0) {
        const first = overlapSegments[0];
        diagnostics.push({
            code: 'CAD_DUPLICATE_OVERLAP',
            severity: 'error',
            message: `Found ${totalDuplicateOverlaps} duplicate/overlapping cut path(s) (${overlapSegments.length} collinear segment overlap(s), ${duplicateCircleCount} duplicate circle(s)) — double-burn risk!`,
            suggestion: 'Run duplicate/overlap removal (OVERKILL) so the laser/spindle cuts each contour exactly once.',
            location: first ? { x: round2(first.x1), y: round2(first.y1), layer: first.layer } : undefined,
        });
    }
    // Open contour detection (endpoint snapping tol = 0.05 mm)
    const snapTol = 0.05;
    const endpointNodes = new Map();
    const touchNode = (x, y, layer) => {
        const gx = Math.round(x / snapTol);
        const gy = Math.round(y / snapTol);
        // Check 3x3 neighborhood so vertices straddling a bucket boundary snap cleanly
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const key = `${gx + dx},${gy + dy}`;
                const existing = endpointNodes.get(key);
                if (existing && Math.hypot(existing.x - x, existing.y - y) <= snapTol) {
                    existing.degree += 1;
                    return;
                }
            }
        }
        endpointNodes.set(`${gx},${gy}`, { x, y, degree: 1, layer });
    };
    const isNonCutLayer = (layer) => /^(?:center(?:line)?|construction|defpoints|dim(?:ensions?)?|guide|text|title|border|frame|axes|axis)$/i.test(layer.trim());
    for (const s of activeSegments) {
        if (isNonCutLayer(s.layer))
            continue;
        touchNode(s.x1, s.y1, s.layer);
        touchNode(s.x2, s.y2, s.layer);
    }
    const openEndpoints = [];
    for (const node of endpointNodes.values()) {
        if (node.degree === 1) {
            openEndpoints.push({ x: node.x, y: node.y, layer: node.layer });
        }
    }
    // Pair closest open endpoints for clear gap measurement
    const gapPairs = [];
    const usedIdx = new Set();
    for (let i = 0; i < openEndpoints.length; i++) {
        if (usedIdx.has(i))
            continue;
        let bestJ = -1;
        let bestDist = Infinity;
        for (let j = i + 1; j < openEndpoints.length; j++) {
            if (usedIdx.has(j))
                continue;
            const d = Math.hypot(openEndpoints[i].x - openEndpoints[j].x, openEndpoints[i].y - openEndpoints[j].y);
            if (d < bestDist) {
                bestDist = d;
                bestJ = j;
            }
        }
        if (bestJ >= 0 && bestDist <= 25) {
            usedIdx.add(i);
            usedIdx.add(bestJ);
            gapPairs.push({ a: openEndpoints[i], b: openEndpoints[bestJ], gapMm: bestDist });
        }
    }
    if (openEndpoints.length > 0) {
        const first = openEndpoints[0];
        const sampleGap = gapPairs[0] ? ` (nearest gap ${round2(gapPairs[0].gapMm)} mm)` : '';
        diagnostics.push({
            code: 'CAD_OPEN_CONTOUR',
            severity: 'error',
            message: `Detected ${openEndpoints.length} open/unclosed endpoint(s)${sampleGap} on layer "${first.layer}".`,
            suggestion: 'Join/close cut loops (endpoint gap <= 0.05 mm) so parts drop cleanly without hanging tabs.',
            location: { x: round2(first.x), y: round2(first.y), layer: first.layer },
        });
    }
    // Tiny features below kerf threshold (< 0.5 mm)
    let tinyFeatureCount = 0;
    for (const c of parsed.circles) {
        if (c.r * 2 < kerfMm) {
            tinyFeatureCount++;
            tinyMarkers.push({ x: c.cx, y: c.cy, r: Math.max(0.25, c.r) });
        }
    }
    for (const s of activeSegments) {
        const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
        if (len < kerfMm && s.entity !== 'ARC' && s.entity !== 'PATH' && s.entity !== 'ELLIPSE') {
            tinyFeatureCount++;
            tinyMarkers.push({ x: (s.x1 + s.x2) / 2, y: (s.y1 + s.y2) / 2, r: 0.35 });
        }
    }
    if (tinyFeatureCount > 0) {
        diagnostics.push({
            code: 'CAD_TINY_FEATURE',
            severity: 'warning',
            message: `Found ${tinyFeatureCount} feature(s) smaller than the ${kerfMm} mm kerf/bit threshold.`,
            suggestion: `Enlarge micro-holes or short slots above ${kerfMm} mm to prevent melt/bit-break.`,
        });
    }
    const widthMm = Number.isFinite(minX) ? round2(maxX - minX) : 0;
    const heightMm = Number.isFinite(minY) ? round2(maxY - minY) : 0;
    if (widthMm < 2 && heightMm < 2) {
        diagnostics.push({
            code: 'CAD_EXTREME_DIMENSIONS',
            severity: 'warning',
            message: `Bounding box is tiny (${widthMm} × ${heightMm} mm) — possible unit mismatch (meters exported as mm?).`,
            suggestion: 'Check export scaling in CAD (expected mm).',
        });
    }
    else if (widthMm > 4000 || heightMm > 4000) {
        diagnostics.push({
            code: 'CAD_EXTREME_DIMENSIONS',
            severity: 'warning',
            message: `Bounding box is huge (${widthMm} × ${heightMm} mm) — possible mm/inch mismatch.`,
            suggestion: 'Verify document scale fits your cutting bed.',
        });
    }
    const geomPenalty = Math.min(0.6, openEndpoints.length * 0.14) +
        Math.min(0.25, tinyFeatureCount * 0.08);
    const rulePenalty = Math.min(0.55, totalDuplicateOverlaps * 0.2) +
        (diagnostics.some((d) => d.code === 'CAD_EXTREME_DIMENSIONS') ? 0.15 : 0);
    const editPenalty = (parsed.unitMissing ? 0.12 : 0) +
        (zeroLengthCount > 0 ? 0.12 : 0) +
        (parsed.unsupportedCount > 0 ? 0.08 : 0);
    const degenPenalty = Math.min(0.7, Math.min(0.3, totalDuplicateOverlaps * 0.1) +
        Math.min(0.25, zeroLengthCount * 0.06) +
        Math.min(0.2, openEndpoints.length * 0.05));
    const metrics = buildMetrics(true, 1 - geomPenalty, 1 - rulePenalty, 1 - editPenalty, degenPenalty, {
        segment_count: activeSegments.length,
        circle_count: parsed.circles.length,
        open_endpoints: openEndpoints.length,
        duplicate_overlaps: totalDuplicateOverlaps,
        zero_length_segments: zeroLengthCount,
        tiny_features: tinyFeatureCount,
        width_mm: widthMm,
        height_mm: heightMm,
    });
    const { readiness_score, passed } = computeReadiness(metrics, diagnostics);
    const previewSvg = renderCadPreviewSvg(activeSegments, parsed.circles, overlapSegments, openEndpoints, gapPairs, tinyMarkers, minX, maxX, minY, maxY, {
        widthMm,
        heightMm,
        unitName: parsed.unitName,
        format: parsed.format.toUpperCase(),
        readiness: readiness_score,
    });
    const errCount = diagnostics.filter((d) => d.severity === 'error').length;
    const warnCount = diagnostics.filter((d) => d.severity === 'warning').length;
    const summary = passed
        ? `Passed laser/CNC preflight (${readiness_score}/100): ${activeSegments.length} segments, ${parsed.circles.length} circles, ${widthMm}×${heightMm} mm.`
        : `Found ${errCount} error(s) and ${warnCount} warning(s) (${readiness_score}/100): check open loops (${openEndpoints.length}) and overlaps (${totalDuplicateOverlaps}).`;
    return {
        track_id: 'B03',
        verifier_version: VERIFIER_VERSION,
        file_name: fileName,
        file_size_bytes: bytes.byteLength,
        readiness_score,
        passed,
        summary,
        metrics,
        diagnostics,
        preview_svg: previewSvg,
        metadata: {
            format: parsed.format,
            units: parsed.unitName,
            width_mm: widthMm,
            height_mm: heightMm,
            segment_count: activeSegments.length,
            circle_count: parsed.circles.length,
            open_endpoints: openEndpoints.length,
            duplicate_overlaps: totalDuplicateOverlaps,
            zero_length_segments: zeroLengthCount,
            tiny_features: tinyFeatureCount,
            layers: Array.from(new Set([...activeSegments.map((s) => s.layer), ...parsed.circles.map((c) => c.layer)])).slice(0, 32),
        },
    };
}
function renderCadPreviewSvg(segments, circles, overlaps, openEnds, gapPairs, tinyMarkers, minX, maxX, minY, maxY, info) {
    const vw = 760;
    const vh = 500;
    const pad = 48;
    const footerH = 40;
    const drawW = vw - pad * 2;
    const drawH = vh - pad * 2 - footerH;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const scale = Math.min(drawW / spanX, drawH / spanY);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const mapX = (x) => vw / 2 + (x - cx) * scale;
    // DXF Y is up; flip for visual screen rendering
    const mapY = (y) => pad + drawH / 2 - (y - cy) * scale;
    const basePaths = segments
        .slice(0, 5000)
        .map((s) => `<line x1="${mapX(s.x1).toFixed(1)}" y1="${mapY(s.y1).toFixed(1)}" x2="${mapX(s.x2).toFixed(1)}" y2="${mapY(s.y2).toFixed(1)}" stroke="#38bdf8" stroke-width="1.5" stroke-linecap="round"/>`)
        .join('');
    const circlePaths = circles
        .slice(0, 2000)
        .map((c) => `<circle cx="${mapX(c.cx).toFixed(1)}" cy="${mapY(c.cy).toFixed(1)}" r="${Math.max(1.5, c.r * scale).toFixed(1)}" fill="none" stroke="#38bdf8" stroke-width="1.5"/>`)
        .join('');
    const overlapPaths = overlaps
        .slice(0, 500)
        .map((s) => `<line x1="${mapX(s.x1).toFixed(1)}" y1="${mapY(s.y1).toFixed(1)}" x2="${mapX(s.x2).toFixed(1)}" y2="${mapY(s.y2).toFixed(1)}" stroke="#f97316" stroke-width="4" stroke-linecap="round" stroke-opacity="0.88"/>`)
        .join('');
    const gapLines = gapPairs
        .slice(0, 50)
        .map((g) => `<line x1="${mapX(g.a.x).toFixed(1)}" y1="${mapY(g.a.y).toFixed(1)}" x2="${mapX(g.b.x).toFixed(1)}" y2="${mapY(g.b.y).toFixed(1)}" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="4 3"/>`)
        .join('');
    const openCircles = openEnds
        .slice(0, 60)
        .map((p) => `<circle cx="${mapX(p.x).toFixed(1)}" cy="${mapY(p.y).toFixed(1)}" r="7" fill="#ef4444" fill-opacity="0.22" stroke="#ef4444" stroke-width="2"/>`)
        .join('');
    const tinyRings = tinyMarkers
        .slice(0, 40)
        .map((t) => `<circle cx="${mapX(t.x).toFixed(1)}" cy="${mapY(t.y).toFixed(1)}" r="6" fill="none" stroke="#eab308" stroke-width="1.5" stroke-dasharray="2 2"/>`)
        .join('');
    // Blueprint grid
    const grid = [];
    for (let gx = 48; gx < vw - 32; gx += 40) {
        grid.push(`<line x1="${gx}" y1="20" x2="${gx}" y2="${vh - footerH - 12}" stroke="#1e293b" stroke-width="0.6"/>`);
    }
    for (let gy = 20; gy < vh - footerH - 12; gy += 40) {
        grid.push(`<line x1="20" y1="${gy}" x2="${vw - 20}" y2="${gy}" stroke="#1e293b" stroke-width="0.6"/>`);
    }
    const badgeColor = info.readiness >= 70 ? '#10b981' : '#ef4444';
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${vw}" height="${vh}" role="img" aria-label="CAD DXF/SVG Cut Preflight Preview">
  <rect width="${vw}" height="${vh}" rx="12" fill="#0b1120"/>
  <g>${grid.join('')}</g>
  <g>${basePaths}${circlePaths}</g>
  <g>${overlapPaths}</g>
  <g>${gapLines}${openCircles}${tinyRings}</g>
  <g font-family="ui-sans-serif, system-ui, sans-serif" font-size="10" fill="#94a3b8">
    <circle cx="34" cy="34" r="4.5" fill="#ef4444" fill-opacity="0.25" stroke="#ef4444" stroke-width="1.5"/><text x="44" y="38">Open endpoint</text>
    <line x1="138" y1="34" x2="156" y2="34" stroke="#f97316" stroke-width="3.5"/><text x="163" y="38">Duplicate / overlap</text>
    <circle cx="286" cy="34" r="4" fill="none" stroke="#eab308" stroke-width="1.5" stroke-dasharray="2 2"/><text x="295" y="38">Sub-kerf / dup circle</text>
  </g>
  <rect x="16" y="${vh - footerH - 2}" width="${vw - 32}" height="30" rx="6" fill="#111827"/>
  <text x="28" y="${vh - 21}" fill="#e2e8f0" font-family="ui-monospace, monospace" font-size="11">${escapeXml(`${info.format} | ${info.widthMm} × ${info.heightMm} mm | units: ${info.unitName}`)}</text>
  <text x="${vw - 28}" y="${vh - 21}" text-anchor="end" fill="${badgeColor}" font-family="ui-monospace, monospace" font-size="11" font-weight="bold">SCORE ${info.readiness}/100</text>
</svg>`;
    return sanitizePreviewSvg(rawSvg);
}
//# sourceMappingURL=cad-dxf-svg.js.map
import { DEFAULT_MAX_FILE_BYTES, checkDangerousXmlConstructs, checkXmlWellFormed, decodeUtf8, escapeXml, sanitizePreviewSvg, sanitizeSvg, validateFileSize, validateMagicBytes, } from './security.js';
import { IDENTITY_MATRIX, applyMatrix, extractSimpleCssRules, getEffectiveProperty, getElementText, matrixScaleFactor, multiplyMatrix, parseLengthToMm, parsePointsList, parseSvgPathData, parseSvgTree, parseTransform, resolveSvgPageMetrics, } from './svg-utils.js';
import { VERIFIER_VERSION, buildMetrics, computeReadiness, round2, } from './types.js';
// USPTO 37 CFR § 1.84(g) margins in mm
const MARGIN_TOP_MIN_MM = 25.4; // 1.0 in (2.5 cm)
const MARGIN_LEFT_MIN_MM = 25.4; // 1.0 in (2.5 cm)
const MARGIN_RIGHT_MIN_MM = 15.9; // 5/8 in (1.5 cm min ~ 15.9 mm US rule)
const MARGIN_BOTTOM_MIN_MM = 9.5; // 3/8 in (1.0 cm min ~ 9.5 mm US rule)
const US_LETTER_MM = { w: 215.9, h: 279.4 };
const A4_MM = { w: 210.0, h: 297.0 };
const NAMED_COLORS = {
    black: { r: 0, g: 0, b: 0 },
    white: { r: 255, g: 255, b: 255 },
    none: { r: 0, g: 0, b: 0, transparent: true },
    transparent: { r: 0, g: 0, b: 0, transparent: true },
    gray: { r: 128, g: 128, b: 128 },
    grey: { r: 128, g: 128, b: 128 },
    red: { r: 255, g: 0, b: 0 },
    green: { r: 0, g: 128, b: 0 },
    blue: { r: 0, g: 0, b: 255 },
    yellow: { r: 255, g: 255, b: 0 },
    cyan: { r: 0, g: 255, b: 255 },
    magenta: { r: 255, g: 0, b: 255 },
    orange: { r: 255, g: 165, b: 0 },
    purple: { r: 128, g: 0, b: 128 },
    pink: { r: 255, g: 192, b: 203 },
    navy: { r: 0, g: 0, b: 128 },
    teal: { r: 0, g: 128, b: 128 },
    silver: { r: 192, g: 192, b: 192 },
    darkgray: { r: 169, g: 169, b: 169 },
    darkgrey: { r: 169, g: 169, b: 169 },
    lightgray: { r: 211, g: 211, b: 211 },
    lightgrey: { r: 211, g: 211, b: 211 },
};
function parseColor(raw) {
    if (!raw)
        return null;
    const v = raw.trim().toLowerCase();
    if (v.startsWith('url('))
        return 'gradient_ref';
    if (NAMED_COLORS[v])
        return NAMED_COLORS[v];
    if (v.startsWith('#')) {
        const hex = v.slice(1);
        if (hex.length === 3) {
            return {
                r: parseInt(hex[0] + hex[0], 16),
                g: parseInt(hex[1] + hex[1], 16),
                b: parseInt(hex[2] + hex[2], 16),
            };
        }
        if (hex.length === 6 || hex.length === 8) {
            const r = parseInt(hex.slice(0, 2), 16);
            const g = parseInt(hex.slice(2, 4), 16);
            const b = parseInt(hex.slice(4, 6), 16);
            const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255;
            if (a === 0)
                return { r: 0, g: 0, b: 0, transparent: true };
            return { r, g, b };
        }
    }
    const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(v);
    if (rgbMatch) {
        const a = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
        if (a <= 0.01)
            return { r: 0, g: 0, b: 0, transparent: true };
        return {
            r: Number(rgbMatch[1]),
            g: Number(rgbMatch[2]),
            b: Number(rgbMatch[3]),
        };
    }
    // Any unknown hsl/color literal treated as non-bw color
    if (v.startsWith('hsl') || v.startsWith('lab(') || v.startsWith('oklch(')) {
        return { r: 120, g: 80, b: 200 };
    }
    return null;
}
function isPureBlack(c) {
    return c.r <= 25 && c.g <= 25 && c.b <= 25;
}
function isPureWhite(c) {
    return c.r >= 245 && c.g >= 245 && c.b >= 245;
}
function isGrayscale(c) {
    return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) <= 10;
}
function rejectResult(fileName, size, code, message, suggestion) {
    const diagnostics = [{ code, severity: 'error', message, suggestion }];
    return {
        track_id: 'N10',
        verifier_version: VERIFIER_VERSION,
        file_name: fileName,
        file_size_bytes: size,
        readiness_score: 0,
        passed: false,
        summary: message,
        metrics: buildMetrics(false, 0, 0, 0, 1),
        diagnostics,
        metadata: { format: 'uspto-patent-svg' },
    };
}
function expandBBox(box, x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    }
    if (!box)
        return { minX: x, minY: y, maxX: x, maxY: y };
    return {
        minX: Math.min(box.minX, x),
        minY: Math.min(box.minY, y),
        maxX: Math.max(box.maxX, x),
        maxY: Math.max(box.maxY, y),
    };
}
function mergeBBox(a, b) {
    if (!a)
        return b;
    if (!b)
        return a;
    return {
        minX: Math.min(a.minX, b.minX),
        minY: Math.min(a.minY, b.minY),
        maxX: Math.max(a.maxX, b.maxX),
        maxY: Math.max(a.maxY, b.maxY),
    };
}
function scopeEmbeddedStyles(innerSvg, scopeId) {
    return innerSvg.replace(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi, (_m, attrs, cssBody) => {
        const scopedCss = cssBody.replace(/([^{}]+)\{([^{}]*)\}/g, (_r, rawSel, body) => {
            const selectors = rawSel
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .map((sel) => {
                if (sel === 'svg' || sel === ':root')
                    return `#${scopeId}`;
                return `#${scopeId} ${sel}`;
            });
            return `${selectors.join(', ')} {${body}}`;
        });
        return `<style${attrs}>${scopedCss}</style>`;
    });
}
function stripOuterSvgTag(sanitizedSvg) {
    const cleaned = sanitizedSvg
        .replace(/^\uFEFF/, '')
        .replace(/<\?xml[\s\S]*?\?>/gi, '')
        .trim();
    const openEnd = cleaned.indexOf('>');
    const closeStart = cleaned.toLowerCase().lastIndexOf('</svg>');
    if (openEnd === -1 || closeStart === -1 || closeStart <= openEnd) {
        return '';
    }
    return scopeEmbeddedStyles(cleaned.slice(openEnd + 1, closeStart), 'sf-patent-doc');
}
export function verifyPatentSvg(fileName, bytes, options = {}) {
    const sizeCheck = validateFileSize(bytes, options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_BYTES);
    if (!sizeCheck.ok) {
        return rejectResult(fileName, bytes.byteLength, sizeCheck.code, sizeCheck.message, sizeCheck.suggestion);
    }
    const magicCheck = validateMagicBytes('N10', fileName, bytes);
    if (!magicCheck.ok) {
        return rejectResult(fileName, bytes.byteLength, magicCheck.code, magicCheck.message, magicCheck.suggestion);
    }
    const rawText = decodeUtf8(bytes);
    const dangerCheck = checkDangerousXmlConstructs(rawText);
    if (!dangerCheck.ok) {
        return rejectResult(fileName, bytes.byteLength, dangerCheck.code, dangerCheck.message, dangerCheck.suggestion);
    }
    const wellFormed = checkXmlWellFormed(rawText);
    if (!wellFormed.ok) {
        return rejectResult(fileName, bytes.byteLength, 'SVG_MALFORMED_XML', `Malformed SVG XML: ${wellFormed.error}`, 'Fix unclosed or mismatched XML tags and re-export from your vector editor.');
    }
    const sanitized = sanitizeSvg(rawText);
    const diagnostics = [];
    if (sanitized.hadDangerousConstructs) {
        diagnostics.push({
            code: 'SVG_XSS_SANITIZED',
            severity: 'warning',
            message: `Stripped active/unsafe SVG constructs: ${sanitized.strippedItems.join(', ')}.`,
            suggestion: 'Remove scripts, inline event handlers, foreignObjects, and external links from patent drawings.',
        });
    }
    const root = parseSvgTree(sanitized.svg);
    if (!root || root.tag !== 'svg') {
        return rejectResult(fileName, bytes.byteLength, 'SVG_MISSING_ROOT', 'Unable to parse a valid <svg> root element.', 'Re-export a standard SVG 1.1/2 document.');
    }
    const page = resolveSvgPageMetrics(root);
    const cssRules = extractSimpleCssRules(root);
    // Page size check (§ 1.84(f)): US Letter or A4 (allow portrait or landscape)
    const matchesSheet = (sheet, tol = 2.5) => (Math.abs(page.widthMm - sheet.w) <= tol && Math.abs(page.heightMm - sheet.h) <= tol) ||
        (Math.abs(page.widthMm - sheet.h) <= tol && Math.abs(page.heightMm - sheet.w) <= tol);
    const isLetter = matchesSheet(US_LETTER_MM);
    const isA4 = matchesSheet(A4_MM);
    const pageFormat = isLetter ? 'US Letter' : isA4 ? 'A4' : 'Non-standard';
    if (!page.hasExplicitUnits) {
        diagnostics.push({
            code: 'PATENT_MISSING_UNITS',
            severity: 'warning',
            message: `SVG lacks explicit physical units (width/height in mm, in, or pt); assumed 96 DPI (${round2(page.widthMm)}×${round2(page.heightMm)} mm).`,
            suggestion: 'Set explicit width="215.9mm" height="279.4mm" (or 8.5in × 11in / 612pt × 792pt) for exact USPTO margin verification.',
        });
    }
    if (!isLetter && !isA4) {
        diagnostics.push({
            code: 'PATENT_PAGE_SIZE',
            severity: 'error',
            message: `Non-standard sheet size ${round2(page.widthMm)} × ${round2(page.heightMm)} mm (expected US Letter 215.9×279.4 mm or A4 210×297 mm).`,
            suggestion: 'Resize the canvas to US Letter (8.5×11 in) or A4 (210×297 mm) per 37 CFR § 1.84(f).',
        });
    }
    // Traverse geometry tree
    let hasGradientOrPattern = false;
    let colorViolationCount = 0;
    let firstColorSample = '';
    let grayscaleFillCount = 0;
    let thinStrokeCount = 0;
    let veryThinStrokeCount = 0;
    let minStrokeMm = Infinity;
    let drawableCount = 0;
    let contentBoxMm = null;
    let allText = '';
    let smallTextCount = 0;
    let minTextMm = Infinity;
    const issueMarkers = [];
    const toMm = (m, lx, ly) => {
        const [ux, uy] = applyMatrix(m, lx, ly);
        return [(ux - page.vbX) * page.scaleX, (uy - page.vbY) * page.scaleY];
    };
    const inspectPaint = (el, prop, defaultVal) => {
        const raw = getEffectiveProperty(el, prop, cssRules, true) ?? defaultVal;
        const parsed = parseColor(raw);
        if (parsed === 'gradient_ref') {
            hasGradientOrPattern = true;
            return;
        }
        if (!parsed || parsed.transparent)
            return;
        if (isPureBlack(parsed) || isPureWhite(parsed))
            return;
        if (isGrayscale(parsed)) {
            grayscaleFillCount++;
            return;
        }
        colorViolationCount++;
        if (!firstColorSample)
            firstColorSample = raw;
    };
    const isBackgroundWhiteRect = (el, box) => {
        if (el.tag !== 'rect')
            return false;
        const fill = parseColor(getEffectiveProperty(el, 'fill', cssRules, true) ?? '#000');
        const stroke = parseColor(getEffectiveProperty(el, 'stroke', cssRules, true) ?? 'none');
        const whiteFill = fill !== null && fill !== 'gradient_ref' && !fill.transparent && isPureWhite(fill);
        const noStroke = !stroke || (stroke !== 'gradient_ref' && Boolean(stroke.transparent));
        const areaFrac = ((box.maxX - box.minX) * (box.maxY - box.minY)) / Math.max(1, page.widthMm * page.heightMm);
        return whiteFill && noStroke && areaFrac >= 0.85;
    };
    const visit = (el, parentMatrix, inDefs) => {
        if (el.tag === 'defs' || el.tag === 'clippath' || el.tag === 'mask' || el.tag === 'symbol') {
            for (const c of el.children)
                visit(c, parentMatrix, true);
            return;
        }
        if (el.tag === 'lineargradient' || el.tag === 'radialgradient' || el.tag === 'pattern') {
            hasGradientOrPattern = true;
            return;
        }
        const display = (getEffectiveProperty(el, 'display', cssRules, false) ?? '').toLowerCase();
        const visibility = (getEffectiveProperty(el, 'visibility', cssRules, true) ?? '').toLowerCase();
        if (display === 'none' || visibility === 'hidden')
            return;
        const localM = multiplyMatrix(parentMatrix, parseTransform(el.attrs['transform']));
        const avgScaleMm = matrixScaleFactor(localM) * ((page.scaleX + page.scaleY) / 2);
        if (!inDefs) {
            let elBox = null;
            if (el.tag === 'line') {
                const x1 = Number(el.attrs['x1'] ?? 0);
                const y1 = Number(el.attrs['y1'] ?? 0);
                const x2 = Number(el.attrs['x2'] ?? 0);
                const y2 = Number(el.attrs['y2'] ?? 0);
                const p1 = toMm(localM, x1, y1);
                const p2 = toMm(localM, x2, y2);
                elBox = expandBBox(elBox, p1[0], p1[1]);
                elBox = expandBBox(elBox, p2[0], p2[1]);
            }
            else if (el.tag === 'rect') {
                const x = Number(el.attrs['x'] ?? 0);
                const y = Number(el.attrs['y'] ?? 0);
                const w = Number(el.attrs['width'] ?? 0);
                const h = Number(el.attrs['height'] ?? 0);
                if (w > 0 && h > 0) {
                    for (const [cx, cy] of [
                        [x, y],
                        [x + w, y],
                        [x + w, y + h],
                        [x, y + h],
                    ]) {
                        const p = toMm(localM, cx, cy);
                        elBox = expandBBox(elBox, p[0], p[1]);
                    }
                }
            }
            else if (el.tag === 'circle') {
                const cx = Number(el.attrs['cx'] ?? 0);
                const cy = Number(el.attrs['cy'] ?? 0);
                const r = Number(el.attrs['r'] ?? 0);
                if (r > 0) {
                    for (let a = 0; a < 8; a++) {
                        const th = (a * Math.PI) / 4;
                        const p = toMm(localM, cx + r * Math.cos(th), cy + r * Math.sin(th));
                        elBox = expandBBox(elBox, p[0], p[1]);
                    }
                }
            }
            else if (el.tag === 'ellipse') {
                const cx = Number(el.attrs['cx'] ?? 0);
                const cy = Number(el.attrs['cy'] ?? 0);
                const rx = Number(el.attrs['rx'] ?? 0);
                const ry = Number(el.attrs['ry'] ?? 0);
                if (rx > 0 && ry > 0) {
                    for (let a = 0; a < 8; a++) {
                        const th = (a * Math.PI) / 4;
                        const p = toMm(localM, cx + rx * Math.cos(th), cy + ry * Math.sin(th));
                        elBox = expandBBox(elBox, p[0], p[1]);
                    }
                }
            }
            else if (el.tag === 'polyline' || el.tag === 'polygon') {
                const pts = parsePointsList(el.attrs['points']);
                for (const [px, py] of pts) {
                    const p = toMm(localM, px, py);
                    elBox = expandBBox(elBox, p[0], p[1]);
                }
            }
            else if (el.tag === 'path' && el.attrs['d']) {
                const subpaths = parseSvgPathData(el.attrs['d']);
                for (const sp of subpaths) {
                    for (const [px, py] of sp.points) {
                        const p = toMm(localM, px, py);
                        elBox = expandBBox(elBox, p[0], p[1]);
                    }
                }
            }
            else if (el.tag === 'text') {
                const txt = getElementText(el).trim();
                if (txt.length > 0) {
                    allText += ' ' + txt;
                    const x = Number(el.attrs['x'] ?? 0);
                    const y = Number(el.attrs['y'] ?? 0);
                    const fontRaw = getEffectiveProperty(el, 'font-size', cssRules, true);
                    const fontParsed = parseLengthToMm(fontRaw);
                    const fontHeightMm = fontParsed
                        ? fontParsed.unit === 'unitless'
                            ? fontParsed.valueMm * (96 / 25.4) * avgScaleMm
                            : fontParsed.valueMm * matrixScaleFactor(localM)
                        : 12 * avgScaleMm;
                    if (fontHeightMm < minTextMm)
                        minTextMm = fontHeightMm;
                    if (fontHeightMm < 3.0) {
                        smallTextCount++;
                    }
                    // Approximate text bounding box from anchor + height + char count
                    const estW = txt.length * fontHeightMm * 0.55;
                    const [tx, ty] = toMm(localM, x, y);
                    const anchor = (getEffectiveProperty(el, 'text-anchor', cssRules, true) ?? 'start').toLowerCase();
                    const leftX = anchor === 'middle' ? tx - estW / 2 : anchor === 'end' ? tx - estW : tx;
                    elBox = expandBBox(elBox, leftX, ty - fontHeightMm * 0.85);
                    elBox = expandBBox(elBox, leftX + estW, ty + fontHeightMm * 0.15);
                    drawableCount++;
                    inspectPaint(el, 'fill', '#000');
                    contentBoxMm = mergeBBox(contentBoxMm, elBox);
                }
                return;
            }
            if (elBox) {
                if (isBackgroundWhiteRect(el, elBox)) {
                    return;
                }
                drawableCount++;
                contentBoxMm = mergeBBox(contentBoxMm, elBox);
                inspectPaint(el, 'fill', '#000');
                inspectPaint(el, 'stroke', 'none');
                const strokeRaw = getEffectiveProperty(el, 'stroke', cssRules, true) ?? 'none';
                const strokeCol = parseColor(strokeRaw);
                if (strokeCol && strokeCol !== 'gradient_ref' && !strokeCol.transparent) {
                    const swRaw = getEffectiveProperty(el, 'stroke-width', cssRules, true);
                    const swParsed = parseLengthToMm(swRaw);
                    const swMm = swParsed
                        ? swParsed.unit === 'unitless'
                            ? swParsed.valueMm * (96 / 25.4) * avgScaleMm
                            : swParsed.valueMm * matrixScaleFactor(localM)
                        : avgScaleMm; // SVG default stroke-width = 1 user unit
                    if (swMm > 0 && swMm < minStrokeMm)
                        minStrokeMm = swMm;
                    if (swMm > 0 && swMm < 0.1) {
                        veryThinStrokeCount++;
                        if (issueMarkers.length < 20) {
                            issueMarkers.push({
                                xMm: (elBox.minX + elBox.maxX) / 2,
                                yMm: (elBox.minY + elBox.maxY) / 2,
                                label: 'thin',
                            });
                        }
                    }
                    else if (swMm > 0 && swMm < 0.15) {
                        thinStrokeCount++;
                    }
                }
            }
        }
        for (const c of el.children)
            visit(c, localM, inDefs);
    };
    visit(root, IDENTITY_MATRIX, false);
    if (drawableCount === 0 || !contentBoxMm) {
        diagnostics.push({
            code: 'PATENT_EMPTY_DRAWING',
            severity: 'error',
            message: 'Drawing contains zero visible geometric entities or text labels.',
            suggestion: 'Export the visible line-art layer with figures and reference numerals.',
        });
    }
    // Margin checks (37 CFR § 1.84(g))
    const tol = 0.2;
    const violatedSides = [];
    let topMargin = 0;
    let leftMargin = 0;
    let rightMargin = 0;
    let bottomMargin = 0;
    const bbox = contentBoxMm;
    if (bbox) {
        topMargin = bbox.minY;
        leftMargin = bbox.minX;
        rightMargin = page.widthMm - bbox.maxX;
        bottomMargin = page.heightMm - bbox.maxY;
        if (topMargin < MARGIN_TOP_MIN_MM - tol) {
            violatedSides.push('top');
            diagnostics.push({
                code: 'PATENT_MARGIN_TOP',
                severity: 'error',
                message: `Top margin is ${round2(topMargin)} mm (minimum 25.4 mm / 1.0 in required by 37 CFR § 1.84(g)).`,
                suggestion: 'Shift drawing content downward inside the safe frame.',
                location: { y: round2(topMargin) },
            });
        }
        if (leftMargin < MARGIN_LEFT_MIN_MM - tol) {
            violatedSides.push('left');
            diagnostics.push({
                code: 'PATENT_MARGIN_LEFT',
                severity: 'error',
                message: `Left margin is ${round2(leftMargin)} mm (minimum 25.4 mm / 1.0 in required by 37 CFR § 1.84(g)).`,
                suggestion: 'Shift drawing content rightward inside the safe frame.',
                location: { x: round2(leftMargin) },
            });
        }
        if (rightMargin < MARGIN_RIGHT_MIN_MM - tol) {
            violatedSides.push('right');
            diagnostics.push({
                code: 'PATENT_MARGIN_RIGHT',
                severity: 'error',
                message: `Right margin is ${round2(rightMargin)} mm (minimum 15.9 mm / 5/8 in required by 37 CFR § 1.84(g)).`,
                suggestion: 'Scale down or shift drawing leftward to clear the right margin.',
                location: { x: round2(bbox.maxX) },
            });
        }
        if (bottomMargin < MARGIN_BOTTOM_MIN_MM - tol) {
            violatedSides.push('bottom');
            diagnostics.push({
                code: 'PATENT_MARGIN_BOTTOM',
                severity: 'error',
                message: `Bottom margin is ${round2(bottomMargin)} mm (minimum 9.5 mm / 3/8 in required by 37 CFR § 1.84(g)).`,
                suggestion: 'Move bottom labels/geometry upward above the bottom margin limit.',
                location: { y: round2(bbox.maxY) },
            });
        }
        const safeW = Math.max(1, page.widthMm - MARGIN_LEFT_MIN_MM - MARGIN_RIGHT_MIN_MM);
        const safeH = Math.max(1, page.heightMm - MARGIN_TOP_MIN_MM - MARGIN_BOTTOM_MIN_MM);
        const contentArea = (bbox.maxX - bbox.minX) * (bbox.maxY - bbox.minY);
        if (contentArea / (safeW * safeH) < 0.05) {
            diagnostics.push({
                code: 'PATENT_TINY_CONTENT',
                severity: 'warning',
                message: `Drawing content occupies less than 5% of the usable sheet area.`,
                suggestion: 'Enlarge the figure scale to fill the legal sight frame clearly for examiner review.',
            });
        }
    }
    // Color & gradient checks
    if (hasGradientOrPattern) {
        diagnostics.push({
            code: 'PATENT_GRADIENT_FORBIDDEN',
            severity: 'error',
            message: 'Gradients or pattern fills detected; 37 CFR § 1.84(a)(1) requires crisp black-on-white India-ink line art.',
            suggestion: 'Replace gradients/patterns with solid black hatching/shading lines or pure white fill.',
        });
    }
    if (colorViolationCount > 0) {
        diagnostics.push({
            code: 'PATENT_COLOR_FORBIDDEN',
            severity: 'error',
            message: `Found ${colorViolationCount} non-monochrome color fill/stroke element(s) (e.g., "${firstColorSample}").`,
            suggestion: 'Convert all paths and strokes to pure black (#000000) or white (#FFFFFF) unless filing a formal color petition.',
        });
    }
    if (grayscaleFillCount > 0) {
        diagnostics.push({
            code: 'PATENT_GRAYSCALE_FILL',
            severity: 'warning',
            message: `Found ${grayscaleFillCount} gray fill/stroke element(s); solid gray tones often fail USPTO rasterization.`,
            suggestion: 'Convert gray fills to line-based hatching or stippling in pure black ink.',
        });
    }
    // Stroke readability check
    if (veryThinStrokeCount > 0) {
        diagnostics.push({
            code: 'PATENT_STROKE_TOO_THIN',
            severity: 'error',
            message: `Found ${veryThinStrokeCount} ultra-thin stroke(s) below 0.10 mm (min ${round2(minStrokeMm)} mm).`,
            suggestion: 'Increase minimum line weight to >= 0.25 mm (~0.7 pt) so strokes survive scanning/microfilm.',
        });
    }
    else if (thinStrokeCount > 0) {
        diagnostics.push({
            code: 'PATENT_STROKE_TOO_THIN',
            severity: 'warning',
            message: `Found ${thinStrokeCount} thin stroke(s) below 0.15 mm (min ${round2(minStrokeMm)} mm).`,
            suggestion: 'Use >= 0.20–0.35 mm strokes for primary object lines and >= 0.15 mm for hatching/leaders.',
        });
    }
    // Figure label & reference numerals (§ 1.84(p), (u))
    const hasFigLabel = /\bFIG\.?\s*\d+[A-Z]?\b/i.test(allText);
    const refMatches = allText.match(/\b\d{1,4}[a-zA-Z]?\b/g) ?? [];
    const hasRefNumerals = refMatches.some((tok) => {
        const n = parseInt(tok, 10);
        return n >= 10 && n <= 9999;
    });
    if (drawableCount > 0 && !hasFigLabel) {
        diagnostics.push({
            code: 'PATENT_MISSING_FIG_LABEL',
            severity: 'warning',
            message: 'No figure label (e.g., "FIG. 1") detected in SVG <text> nodes.',
            suggestion: 'Add a centered figure caption like "FIG. 1" below the drawing per 37 CFR § 1.84(u).',
        });
    }
    if (drawableCount > 0 && !hasRefNumerals) {
        diagnostics.push({
            code: 'PATENT_MISSING_REF_NUMERALS',
            severity: 'warning',
            message: 'No reference numerals (e.g., 10, 12, 14a) detected in SVG text.',
            suggestion: 'Keep reference numerals as live selectable text (height >= 3.2 mm / 0.125 in).',
        });
    }
    if (smallTextCount > 0) {
        diagnostics.push({
            code: 'PATENT_TEXT_TOO_SMALL',
            severity: 'warning',
            message: `Found ${smallTextCount} text element(s) shorter than 3.0 mm (min ${round2(minTextMm)} mm); § 1.84(p)(3) requires >= 3.2 mm.`,
            suggestion: 'Increase numeral and caption font height to at least 3.2 mm (~9.1 pt).',
        });
    }
    // Scoring
    const geomPenalty = (drawableCount === 0 ? 1 : 0) +
        (diagnostics.some((d) => d.code === 'PATENT_TINY_CONTENT') ? 0.2 : 0) +
        (veryThinStrokeCount > 0 ? 0.35 : thinStrokeCount > 0 ? 0.1 : 0);
    const rulePenalty = (!isLetter && !isA4 ? 0.35 : 0) +
        violatedSides.length * 0.2 +
        (colorViolationCount > 0 ? 0.35 : 0) +
        (hasGradientOrPattern ? 0.25 : 0) +
        (grayscaleFillCount > 0 ? 0.08 : 0);
    const editPenalty = (!page.hasExplicitUnits ? 0.1 : 0) +
        (!hasFigLabel ? 0.08 : 0) +
        (!hasRefNumerals ? 0.1 : 0) +
        (smallTextCount > 0 ? 0.08 : 0) +
        (sanitized.hadDangerousConstructs ? 0.25 : 0);
    const degenPenalty = (drawableCount === 0 ? 1 : 0) +
        Math.min(0.4, violatedSides.length * 0.08 + (colorViolationCount > 0 ? 0.15 : 0));
    const metrics = buildMetrics(true, 1 - geomPenalty, 1 - rulePenalty, 1 - editPenalty, degenPenalty, {
        page_width_mm: round2(page.widthMm),
        page_height_mm: round2(page.heightMm),
        margin_violations: violatedSides.length,
        color_violations: colorViolationCount,
        gradient_present: hasGradientOrPattern,
        thin_stroke_count: thinStrokeCount + veryThinStrokeCount,
        drawable_count: drawableCount,
        has_fig_label: hasFigLabel,
        has_ref_numerals: hasRefNumerals,
    });
    const { readiness_score, passed } = computeReadiness(metrics, diagnostics);
    const previewSvg = renderPatentPreviewSvg(sanitized.svg, page.widthMm, page.heightMm, page.vbX, page.vbY, page.vbW, page.vbH, contentBoxMm, violatedSides, { topMargin, leftMargin, rightMargin, bottomMargin }, issueMarkers, readiness_score);
    const errCount = diagnostics.filter((d) => d.severity === 'error').length;
    const warnCount = diagnostics.filter((d) => d.severity === 'warning').length;
    const summary = passed
        ? `37 CFR § 1.84 preflight passed (${readiness_score}/100): ${pageFormat} (${round2(page.widthMm)}×${round2(page.heightMm)} mm), all margins compliant.`
        : `Failed USPTO preflight (${readiness_score}/100): ${errCount} error(s), ${warnCount} warning(s)${violatedSides.length ? ` — margin breach on ${violatedSides.join(', ')}` : ''}.`;
    return {
        track_id: 'N10',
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
            format: 'uspto-patent-svg',
            page_format: pageFormat,
            width_mm: round2(page.widthMm),
            height_mm: round2(page.heightMm),
            margin_top_mm: round2(topMargin),
            margin_left_mm: round2(leftMargin),
            margin_right_mm: round2(rightMargin),
            margin_bottom_mm: round2(bottomMargin),
            violated_sides: violatedSides,
            color_violations: colorViolationCount,
            drawable_count: drawableCount,
            has_fig_label: hasFigLabel,
            has_ref_numerals: hasRefNumerals,
            xss_sanitized: sanitized.hadDangerousConstructs,
        },
    };
}
function renderPatentPreviewSvg(sanitizedSvg, pageW, pageH, vbX, vbY, vbW, vbH, contentBox, violatedSides, margins, issueMarkers, readiness) {
    const frameW = 520;
    const frameH = 600;
    const pad = 28;
    const footerH = 38;
    const scale = Math.min((frameW - pad * 2) / Math.max(1, pageW), (frameH - pad * 2 - footerH) / Math.max(1, pageH));
    const sheetW = pageW * scale;
    const sheetH = pageH * scale;
    const ox = (frameW - sheetW) / 2;
    const oy = pad + (frameH - pad * 2 - footerH - sheetH) / 2;
    const safeX = ox + MARGIN_LEFT_MIN_MM * scale;
    const safeY = oy + MARGIN_TOP_MIN_MM * scale;
    const safeW = Math.max(1, (pageW - MARGIN_LEFT_MIN_MM - MARGIN_RIGHT_MIN_MM) * scale);
    const safeH = Math.max(1, (pageH - MARGIN_TOP_MIN_MM - MARGIN_BOTTOM_MIN_MM) * scale);
    const innerContent = stripOuterSvgTag(sanitizedSvg);
    const sx = sheetW / Math.max(0.001, vbW);
    const sy = sheetH / Math.max(0.001, vbH);
    const tx = ox - vbX * sx;
    const ty = oy - vbY * sy;
    const badTop = violatedSides.includes('top');
    const badLeft = violatedSides.includes('left');
    const badRight = violatedSides.includes('right');
    const badBottom = violatedSides.includes('bottom');
    const strips = [];
    if (badTop) {
        strips.push(`<rect x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${sheetW.toFixed(1)}" height="${(MARGIN_TOP_MIN_MM * scale).toFixed(1)}" fill="#ef4444" fill-opacity="0.18"/>`);
    }
    if (badLeft) {
        strips.push(`<rect x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${(MARGIN_LEFT_MIN_MM * scale).toFixed(1)}" height="${sheetH.toFixed(1)}" fill="#ef4444" fill-opacity="0.18"/>`);
    }
    if (badRight) {
        strips.push(`<rect x="${(ox + sheetW - MARGIN_RIGHT_MIN_MM * scale).toFixed(1)}" y="${oy.toFixed(1)}" width="${(MARGIN_RIGHT_MIN_MM * scale).toFixed(1)}" height="${sheetH.toFixed(1)}" fill="#ef4444" fill-opacity="0.18"/>`);
    }
    if (badBottom) {
        strips.push(`<rect x="${ox.toFixed(1)}" y="${(oy + sheetH - MARGIN_BOTTOM_MIN_MM * scale).toFixed(1)}" width="${sheetW.toFixed(1)}" height="${(MARGIN_BOTTOM_MIN_MM * scale).toFixed(1)}" fill="#ef4444" fill-opacity="0.18"/>`);
    }
    let bboxOverlay = '';
    if (contentBox) {
        const bx = ox + contentBox.minX * scale;
        const by = oy + contentBox.minY * scale;
        const bw = Math.max(2, (contentBox.maxX - contentBox.minX) * scale);
        const bh = Math.max(2, (contentBox.maxY - contentBox.minY) * scale);
        const strokeCol = violatedSides.length > 0 ? '#ef4444' : '#10b981';
        bboxOverlay = `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="none" stroke="${strokeCol}" stroke-width="1.2" stroke-dasharray="3 2"/>`;
    }
    const thinOverlay = issueMarkers
        .slice(0, 12)
        .map((m) => `<circle cx="${(ox + m.xMm * scale).toFixed(1)}" cy="${(oy + m.yMm * scale).toFixed(1)}" r="6" fill="#f97316" fill-opacity="0.22" stroke="#f97316" stroke-width="1.5"/>`)
        .join('');
    const safeColor = violatedSides.length > 0 ? '#ef4444' : '#10b981';
    const badgeColor = readiness >= 70 ? '#10b981' : '#ef4444';
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${frameW} ${frameH}" width="${frameW}" height="${frameH}" role="img" aria-label="USPTO Patent Drawing Preflight Preview">
  <rect width="${frameW}" height="${frameH}" rx="12" fill="#0b1120"/>
  <rect x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${sheetW.toFixed(1)}" height="${sheetH.toFixed(1)}" fill="#ffffff" stroke="#475569" stroke-width="1"/>
  <g id="sf-patent-doc" transform="translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})">${innerContent}</g>
  <g>${strips.join('')}</g>
  <rect x="${safeX.toFixed(1)}" y="${safeY.toFixed(1)}" width="${safeW.toFixed(1)}" height="${safeH.toFixed(1)}" fill="none" stroke="${safeColor}" stroke-width="1.8" stroke-dasharray="6 4"/>
  ${bboxOverlay}
  <g>${thinOverlay}</g>
  <text x="${(safeX + safeW / 2).toFixed(1)}" y="${(oy + 14).toFixed(1)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" fill="${badTop ? '#dc2626' : '#059669'}">T: ${round2(margins.topMargin)}mm (min 25.4)</text>
  <text x="${(safeX + safeW / 2).toFixed(1)}" y="${(oy + sheetH - 4).toFixed(1)}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" fill="${badBottom ? '#dc2626' : '#059669'}">B: ${round2(margins.bottomMargin)}mm (min 9.5)</text>
  <rect x="16" y="${frameH - footerH - 2}" width="${frameW - 32}" height="28" rx="6" fill="#111827"/>
  <text x="26" y="${frameH - 19}" fill="#e2e8f0" font-family="ui-monospace, monospace" font-size="10.5">${escapeXml(`37 CFR 1.84 | ${round2(pageW)}×${round2(pageH)} mm | L:${round2(margins.leftMargin)} R:${round2(margins.rightMargin)}`)}</text>
  <text x="${frameW - 26}" y="${frameH - 19}" text-anchor="end" fill="${badgeColor}" font-family="ui-monospace, monospace" font-size="10.5" font-weight="bold">SCORE ${readiness}/100</text>
</svg>`;
    return sanitizePreviewSvg(rawSvg);
}
//# sourceMappingURL=patent-svg.js.map
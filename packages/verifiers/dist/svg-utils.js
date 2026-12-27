import { decodeXmlEntities } from './security.js';
export const IDENTITY_MATRIX = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
export function multiplyMatrix(m1, m2) {
    return {
        a: m1.a * m2.a + m1.c * m2.b,
        b: m1.b * m2.a + m1.d * m2.b,
        c: m1.a * m2.c + m1.c * m2.d,
        d: m1.b * m2.c + m1.d * m2.d,
        e: m1.a * m2.e + m1.c * m2.f + m1.e,
        f: m1.b * m2.e + m1.d * m2.f + m1.f,
    };
}
export function applyMatrix(m, x, y) {
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
}
export function matrixScaleFactor(m) {
    const sx = Math.hypot(m.a, m.b);
    const sy = Math.hypot(m.c, m.d);
    return (sx + sy) / 2;
}
export function parseTransform(attr) {
    if (!attr)
        return IDENTITY_MATRIX;
    let result = IDENTITY_MATRIX;
    const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi;
    let match;
    while ((match = re.exec(attr)) !== null) {
        const fn = (match[1] ?? '').toLowerCase();
        const nums = (match[2] ?? '')
            .split(/[\s,]+/)
            .filter(Boolean)
            .map(Number)
            .filter((n) => Number.isFinite(n));
        let m = IDENTITY_MATRIX;
        if (fn === 'matrix' && nums.length >= 6) {
            m = {
                a: nums[0],
                b: nums[1],
                c: nums[2],
                d: nums[3],
                e: nums[4],
                f: nums[5],
            };
        }
        else if (fn === 'translate') {
            m = { a: 1, b: 0, c: 0, d: 1, e: nums[0] ?? 0, f: nums[1] ?? 0 };
        }
        else if (fn === 'scale') {
            const sx = nums[0] ?? 1;
            const sy = nums[1] ?? sx;
            m = { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
        }
        else if (fn === 'rotate') {
            const rad = ((nums[0] ?? 0) * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const rot = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
            if (nums.length >= 3) {
                const cx = nums[1] ?? 0;
                const cy = nums[2] ?? 0;
                m = multiplyMatrix(multiplyMatrix({ a: 1, b: 0, c: 0, d: 1, e: cx, f: cy }, rot), { a: 1, b: 0, c: 0, d: 1, e: -cx, f: -cy });
            }
            else {
                m = rot;
            }
        }
        else if (fn === 'skewx') {
            m = { a: 1, b: 0, c: Math.tan(((nums[0] ?? 0) * Math.PI) / 180), d: 1, e: 0, f: 0 };
        }
        else if (fn === 'skewy') {
            m = { a: 1, b: Math.tan(((nums[0] ?? 0) * Math.PI) / 180), c: 0, d: 1, e: 0, f: 0 };
        }
        result = multiplyMatrix(result, m);
    }
    return result;
}
export function parseAttributes(rawAttrs) {
    const attrs = {};
    const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let match;
    while ((match = re.exec(rawAttrs)) !== null) {
        const key = (match[1] ?? '').toLowerCase();
        const val = match[2] ?? match[3] ?? match[4] ?? '';
        attrs[key] = decodeXmlEntities(val);
    }
    return attrs;
}
export function parseInlineStyle(styleAttr) {
    const out = {};
    if (!styleAttr)
        return out;
    for (const part of styleAttr.split(';')) {
        const idx = part.indexOf(':');
        if (idx <= 0)
            continue;
        const key = part.slice(0, idx).trim().toLowerCase();
        const val = part.slice(idx + 1).trim();
        if (key && val)
            out[key] = val;
    }
    return out;
}
/**
 * Parses a sanitized SVG XML string into a lightweight element tree.
 */
export function parseSvgTree(xml) {
    const cleaned = xml
        .replace(/^\uFEFF/, '')
        .replace(/<\?xml[\s\S]*?\?>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .trim();
    let root = null;
    const stack = [];
    let i = 0;
    const len = cleaned.length;
    while (i < len) {
        const lt = cleaned.indexOf('<', i);
        if (lt === -1)
            break;
        if (lt > i && stack.length > 0) {
            const txt = decodeXmlEntities(cleaned.slice(i, lt));
            stack[stack.length - 1].text += txt;
        }
        if (cleaned[lt + 1] === '/') {
            const gt = cleaned.indexOf('>', lt + 2);
            if (gt === -1)
                break;
            stack.pop();
            i = gt + 1;
            continue;
        }
        if (cleaned[lt + 1] === '!' || cleaned[lt + 1] === '?') {
            const gt = cleaned.indexOf('>', lt + 2);
            if (gt === -1)
                break;
            i = gt + 1;
            continue;
        }
        // Read opening tag respecting quotes
        let j = lt + 1;
        while (j < len && /[a-zA-Z0-9_.:-]/.test(cleaned[j] ?? ''))
            j++;
        const rawTag = cleaned.slice(lt + 1, j);
        const colonIdx = rawTag.indexOf(':');
        const tag = (colonIdx >= 0 ? rawTag.slice(colonIdx + 1) : rawTag).toLowerCase();
        const attrStart = j;
        let inQuote = null;
        let selfClosing = false;
        while (j < len) {
            const c = cleaned[j];
            if (inQuote) {
                if (c === inQuote)
                    inQuote = null;
            }
            else if (c === '"' || c === "'") {
                inQuote = c;
            }
            else if (c === '/' && cleaned[j + 1] === '>') {
                selfClosing = true;
                j += 2;
                break;
            }
            else if (c === '>') {
                j += 1;
                break;
            }
            j++;
        }
        const attrEnd = selfClosing ? j - 2 : j - 1;
        const rawAttrs = cleaned.slice(attrStart, Math.max(attrStart, attrEnd));
        const el = {
            tag,
            attrs: parseAttributes(rawAttrs),
            text: '',
            children: [],
        };
        const parent = stack[stack.length - 1];
        if (parent) {
            el.parent = parent;
            parent.children.push(el);
        }
        else if (!root && tag === 'svg') {
            root = el;
        }
        if (!selfClosing) {
            stack.push(el);
        }
        i = j;
    }
    return root;
}
export function getElementText(el) {
    let out = el.text;
    for (const child of el.children) {
        out += getElementText(child);
    }
    return out;
}
export function parseLengthToMm(raw) {
    if (!raw)
        return null;
    const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(mm|cm|in|pt|pc|px|m)?\s*$/i.exec(raw);
    if (!m)
        return null;
    const v = Number(m[1]);
    if (!Number.isFinite(v))
        return null;
    const unit = (m[2] ?? 'px').toLowerCase();
    switch (unit) {
        case 'mm':
            return { valueMm: v, unit: 'mm' };
        case 'cm':
            return { valueMm: v * 10, unit: 'cm' };
        case 'm':
            return { valueMm: v * 1000, unit: 'm' };
        case 'in':
            return { valueMm: v * 25.4, unit: 'in' };
        case 'pt':
            return { valueMm: (v * 25.4) / 72, unit: 'pt' };
        case 'pc':
            return { valueMm: (v * 25.4) / 6, unit: 'pc' };
        case 'px':
        default:
            return { valueMm: (v * 25.4) / 96, unit: m[2] ? 'px' : 'unitless' };
    }
}
export function resolveSvgPageMetrics(svgRoot) {
    const wParsed = parseLengthToMm(svgRoot.attrs['width']);
    const hParsed = parseLengthToMm(svgRoot.attrs['height']);
    const vbRaw = svgRoot.attrs['viewbox'];
    const vbParts = vbRaw
        ? vbRaw
            .split(/[\s,]+/)
            .filter(Boolean)
            .map(Number)
            .filter((n) => Number.isFinite(n))
        : [];
    const hasVb = vbParts.length === 4 && (vbParts[2] ?? 0) > 0 && (vbParts[3] ?? 0) > 0;
    let widthMm;
    let heightMm;
    let hasExplicitUnits = false;
    let unit = 'unitless';
    if (wParsed && hParsed && wParsed.valueMm > 0 && hParsed.valueMm > 0) {
        widthMm = wParsed.valueMm;
        heightMm = hParsed.valueMm;
        hasExplicitUnits = wParsed.unit !== 'unitless' && hParsed.unit !== 'unitless';
        unit = wParsed.unit;
    }
    else if (hasVb) {
        // Fallback assumption: 96 DPI CSS px
        widthMm = (vbParts[2] * 25.4) / 96;
        heightMm = (vbParts[3] * 25.4) / 96;
        unit = 'px';
    }
    else {
        widthMm = 215.9;
        heightMm = 279.4;
        unit = 'missing';
    }
    const vbX = hasVb ? vbParts[0] : 0;
    const vbY = hasVb ? vbParts[1] : 0;
    const vbW = hasVb ? vbParts[2] : (widthMm * 96) / 25.4;
    const vbH = hasVb ? vbParts[3] : (heightMm * 96) / 25.4;
    return {
        widthMm,
        heightMm,
        vbX,
        vbY,
        vbW,
        vbH,
        scaleX: vbW > 0 ? widthMm / vbW : 1,
        scaleY: vbH > 0 ? heightMm / vbH : 1,
        hasExplicitUnits,
        unit,
    };
}
const PATH_TOKEN_RE = /([a-zA-Z])|([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/g;
/**
 * Parses an SVG path `d` attribute into polyline subpaths (in local element coordinates).
 * Curves are sampled cleanly so bounding boxes, margins, and contour loops are accurate.
 */
export function parseSvgPathData(d) {
    const tokens = [];
    let match;
    PATH_TOKEN_RE.lastIndex = 0;
    while ((match = PATH_TOKEN_RE.exec(d)) !== null) {
        tokens.push(match[0]);
    }
    const paths = [];
    let current = null;
    let cmd = '';
    let idx = 0;
    let cx = 0;
    let cy = 0;
    let sx = 0;
    let sy = 0;
    let lastCtrlX = 0;
    let lastCtrlY = 0;
    let prevCmd = '';
    const isCmd = (t) => !!t && /^[a-zA-Z]$/.test(t);
    const nextNum = () => {
        const t = tokens[idx];
        if (!t || isCmd(t))
            return null;
        idx++;
        const n = Number(t);
        return Number.isFinite(n) ? n : null;
    };
    const nextFlag = () => nextNum();
    while (idx < tokens.length) {
        if (isCmd(tokens[idx])) {
            cmd = tokens[idx];
            idx++;
        }
        else if (!cmd) {
            break;
        }
        const abs = cmd === cmd.toUpperCase();
        const upper = cmd.toUpperCase();
        if (upper === 'M') {
            const x = nextNum();
            const y = nextNum();
            if (x === null || y === null)
                break;
            cx = abs ? x : cx + x;
            cy = abs ? y : cy + y;
            sx = cx;
            sy = cy;
            current = { points: [[cx, cy]], closed: false };
            paths.push(current);
            // Subsequent coordinate pairs after M/m are treated as implicit L/l
            cmd = abs ? 'L' : 'l';
            prevCmd = 'M';
            continue;
        }
        if (!current) {
            current = { points: [[cx, cy]], closed: false };
            paths.push(current);
        }
        if (upper === 'L') {
            const x = nextNum();
            const y = nextNum();
            if (x === null || y === null)
                break;
            cx = abs ? x : cx + x;
            cy = abs ? y : cy + y;
            current.points.push([cx, cy]);
            prevCmd = 'L';
        }
        else if (upper === 'H') {
            const x = nextNum();
            if (x === null)
                break;
            cx = abs ? x : cx + x;
            current.points.push([cx, cy]);
            prevCmd = 'H';
        }
        else if (upper === 'V') {
            const y = nextNum();
            if (y === null)
                break;
            cy = abs ? y : cy + y;
            current.points.push([cx, cy]);
            prevCmd = 'V';
        }
        else if (upper === 'C') {
            const x1 = nextNum();
            const y1 = nextNum();
            const x2 = nextNum();
            const y2 = nextNum();
            const x = nextNum();
            const y = nextNum();
            if (x1 === null || y1 === null || x2 === null || y2 === null || x === null || y === null)
                break;
            const ax1 = abs ? x1 : cx + x1;
            const ay1 = abs ? y1 : cy + y1;
            const ax2 = abs ? x2 : cx + x2;
            const ay2 = abs ? y2 : cy + y2;
            const ax = abs ? x : cx + x;
            const ay = abs ? y : cy + y;
            for (let step = 1; step <= 8; step++) {
                const t = step / 8;
                const mt = 1 - t;
                const px = mt * mt * mt * cx + 3 * mt * mt * t * ax1 + 3 * mt * t * t * ax2 + t * t * t * ax;
                const py = mt * mt * mt * cy + 3 * mt * mt * t * ay1 + 3 * mt * t * t * ay2 + t * t * t * ay;
                current.points.push([px, py]);
            }
            lastCtrlX = ax2;
            lastCtrlY = ay2;
            cx = ax;
            cy = ay;
            prevCmd = 'C';
        }
        else if (upper === 'S') {
            const x2 = nextNum();
            const y2 = nextNum();
            const x = nextNum();
            const y = nextNum();
            if (x2 === null || y2 === null || x === null || y === null)
                break;
            const ax1 = prevCmd === 'C' || prevCmd === 'S' ? 2 * cx - lastCtrlX : cx;
            const ay1 = prevCmd === 'C' || prevCmd === 'S' ? 2 * cy - lastCtrlY : cy;
            const ax2 = abs ? x2 : cx + x2;
            const ay2 = abs ? y2 : cy + y2;
            const ax = abs ? x : cx + x;
            const ay = abs ? y : cy + y;
            for (let step = 1; step <= 8; step++) {
                const t = step / 8;
                const mt = 1 - t;
                const px = mt * mt * mt * cx + 3 * mt * mt * t * ax1 + 3 * mt * t * t * ax2 + t * t * t * ax;
                const py = mt * mt * mt * cy + 3 * mt * mt * t * ay1 + 3 * mt * t * t * ay2 + t * t * t * ay;
                current.points.push([px, py]);
            }
            lastCtrlX = ax2;
            lastCtrlY = ay2;
            cx = ax;
            cy = ay;
            prevCmd = 'S';
        }
        else if (upper === 'Q') {
            const x1 = nextNum();
            const y1 = nextNum();
            const x = nextNum();
            const y = nextNum();
            if (x1 === null || y1 === null || x === null || y === null)
                break;
            const ax1 = abs ? x1 : cx + x1;
            const ay1 = abs ? y1 : cy + y1;
            const ax = abs ? x : cx + x;
            const ay = abs ? y : cy + y;
            for (let step = 1; step <= 6; step++) {
                const t = step / 6;
                const mt = 1 - t;
                current.points.push([
                    mt * mt * cx + 2 * mt * t * ax1 + t * t * ax,
                    mt * mt * cy + 2 * mt * t * ay1 + t * t * ay,
                ]);
            }
            lastCtrlX = ax1;
            lastCtrlY = ay1;
            cx = ax;
            cy = ay;
            prevCmd = 'Q';
        }
        else if (upper === 'T') {
            const x = nextNum();
            const y = nextNum();
            if (x === null || y === null)
                break;
            const ax1 = prevCmd === 'Q' || prevCmd === 'T' ? 2 * cx - lastCtrlX : cx;
            const ay1 = prevCmd === 'Q' || prevCmd === 'T' ? 2 * cy - lastCtrlY : cy;
            const ax = abs ? x : cx + x;
            const ay = abs ? y : cy + y;
            for (let step = 1; step <= 6; step++) {
                const t = step / 6;
                const mt = 1 - t;
                current.points.push([
                    mt * mt * cx + 2 * mt * t * ax1 + t * t * ax,
                    mt * mt * cy + 2 * mt * t * ay1 + t * t * ay,
                ]);
            }
            lastCtrlX = ax1;
            lastCtrlY = ay1;
            cx = ax;
            cy = ay;
            prevCmd = 'T';
        }
        else if (upper === 'A') {
            const rx = nextNum();
            const ry = nextNum();
            const rot = nextNum();
            const largeArc = nextFlag();
            const sweep = nextFlag();
            const x = nextNum();
            const y = nextNum();
            if (rx === null || ry === null || rot === null || largeArc === null || sweep === null || x === null || y === null) {
                break;
            }
            const ax = abs ? x : cx + x;
            const ay = abs ? y : cy + y;
            const pts = sampleSvgArc(cx, cy, rx, ry, rot, largeArc !== 0, sweep !== 0, ax, ay, 12);
            for (const pt of pts)
                current.points.push(pt);
            cx = ax;
            cy = ay;
            prevCmd = 'A';
        }
        else if (upper === 'Z') {
            current.closed = true;
            current.points.push([sx, sy]);
            cx = sx;
            cy = sy;
            current = null;
            prevCmd = 'Z';
        }
        else {
            break;
        }
    }
    return paths;
}
function sampleSvgArc(x1, y1, rxIn, ryIn, phiDeg, largeArc, sweep, x2, y2, segments) {
    let rx = Math.abs(rxIn);
    let ry = Math.abs(ryIn);
    if (rx < 1e-6 || ry < 1e-6)
        return [[x2, y2]];
    const phi = (phiDeg * Math.PI) / 180;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);
    const dx = (x1 - x2) / 2;
    const dy = (y1 - y2) / 2;
    const x1p = cosP * dx + sinP * dy;
    const y1p = -sinP * dx + cosP * dy;
    const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) {
        const s = Math.sqrt(lam);
        rx *= s;
        ry *= s;
    }
    const rx2 = rx * rx;
    const ry2 = ry * ry;
    const x1p2 = x1p * x1p;
    const y1p2 = y1p * y1p;
    const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
    const den = rx2 * y1p2 + ry2 * x1p2;
    const sign = largeArc === sweep ? -1 : 1;
    const coef = den > 1e-12 ? sign * Math.sqrt(num / den) : 0;
    const cxp = (coef * (rx * y1p)) / ry;
    const cyp = (coef * (-ry * x1p)) / rx;
    const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
    const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
    const angleBetween = (ux, uy, vx, vy) => {
        const dot = ux * vx + uy * vy;
        const mag = Math.hypot(ux, uy) * Math.hypot(vx, vy);
        const a = mag > 1e-12 ? Math.acos(Math.max(-1, Math.min(1, dot / mag))) : 0;
        return ux * vy - uy * vx < 0 ? -a : a;
    };
    const theta1 = angleBetween(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dTheta = angleBetween((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweep && dTheta > 0)
        dTheta -= 2 * Math.PI;
    if (sweep && dTheta < 0)
        dTheta += 2 * Math.PI;
    const out = [];
    for (let i = 1; i <= segments; i++) {
        const th = theta1 + (dTheta * i) / segments;
        const xr = rx * Math.cos(th);
        const yr = ry * Math.sin(th);
        out.push([cosP * xr - sinP * yr + cx, sinP * xr + cosP * yr + cy]);
    }
    return out;
}
export function parsePointsList(raw) {
    if (!raw)
        return [];
    const nums = raw
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(Number)
        .filter((n) => Number.isFinite(n));
    const out = [];
    for (let i = 0; i + 1 < nums.length; i += 2) {
        out.push([nums[i], nums[i + 1]]);
    }
    return out;
}
/**
 * Simple CSS rule extractor for `<style>` blocks (class/tag selectors only, no external fetching).
 */
export function extractSimpleCssRules(svgRoot) {
    const rules = new Map();
    const visit = (el) => {
        if (el.tag === 'style') {
            const css = getElementText(el);
            const re = /([^{}]+)\{([^{}]+)\}/g;
            let m;
            while ((m = re.exec(css)) !== null) {
                const selectors = (m[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
                const decls = parseInlineStyle(m[2] ?? '');
                for (const sel of selectors) {
                    const prev = rules.get(sel) ?? {};
                    rules.set(sel, { ...prev, ...decls });
                }
            }
        }
        for (const c of el.children)
            visit(c);
    };
    visit(svgRoot);
    return rules;
}
export function getEffectiveProperty(el, prop, cssRules, inherited = true) {
    let cur = el;
    while (cur) {
        const inline = parseInlineStyle(cur.attrs['style']);
        if (inline[prop] !== undefined)
            return inline[prop];
        const cls = cur.attrs['class'];
        if (cls) {
            for (const token of cls.split(/\s+/).filter(Boolean)) {
                const rule = cssRules.get(`.${token}`);
                if (rule && rule[prop] !== undefined)
                    return rule[prop];
            }
        }
        const tagRule = cssRules.get(cur.tag);
        if (tagRule && tagRule[prop] !== undefined)
            return tagRule[prop];
        if (cur.attrs[prop] !== undefined)
            return cur.attrs[prop];
        if (!inherited)
            break;
        cur = cur.parent;
    }
    return undefined;
}
//# sourceMappingURL=svg-utils.js.map
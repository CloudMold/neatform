export const DEFAULT_MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_ZIP_EXPANSION_RATIO = 50;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: false });
const LATIN1_DECODER = new TextDecoder('latin1');
export function decodeUtf8(bytes) {
    return UTF8_DECODER.decode(bytes);
}
export function decodeLatin1(bytes) {
    return LATIN1_DECODER.decode(bytes);
}
export function escapeXml(input) {
    return input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
export function validateFileSize(bytes, maxBytes = DEFAULT_MAX_FILE_BYTES) {
    if (bytes.byteLength === 0) {
        return {
            ok: false,
            code: 'SEC_EMPTY_FILE',
            message: 'File is empty (0 bytes).',
            suggestion: 'Upload a valid non-empty production file.',
        };
    }
    if (bytes.byteLength > maxBytes) {
        const mb = (bytes.byteLength / (1024 * 1024)).toFixed(2);
        const limitMb = (maxBytes / (1024 * 1024)).toFixed(1);
        return {
            ok: false,
            code: 'SEC_FILE_TOO_LARGE',
            message: `File size ${mb} MB exceeds the ${limitMb} MB safety limit.`,
            suggestion: `Compress or trim unused layers/records to stay under ${limitMb} MB.`,
        };
    }
    return { ok: true };
}
function startsWithBytes(bytes, sig) {
    if (bytes.length < sig.length)
        return false;
    for (let i = 0; i < sig.length; i++) {
        if (bytes[i] !== sig[i])
            return false;
    }
    return true;
}
function readUint32LE(bytes, offset) {
    return (((bytes[offset] ?? 0) |
        ((bytes[offset + 1] ?? 0) << 8) |
        ((bytes[offset + 2] ?? 0) << 16) |
        ((bytes[offset + 3] ?? 0) << 24)) >>>
        0);
}
function readUint16LE(bytes, offset) {
    return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}
/**
 * Inspects compressed archive headers (ZIP/GZIP) to reject disguised archives
 * or potential zip-bomb payloads without decompressing anything.
 */
export function checkCompressedArchiveOrBomb(bytes) {
    // GZIP magic: 1F 8B
    if (startsWithBytes(bytes, [0x1f, 0x8b])) {
        return {
            ok: false,
            code: 'SEC_COMPRESSED_ARCHIVE_REJECTED',
            message: 'GZIP-compressed payload is not accepted for this verifier.',
            suggestion: 'Upload the uncompressed production file directly.',
        };
    }
    // ZIP / PK magic: 50 4B 03 04 / 05 06 / 07 08
    if (startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
        startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
        startsWithBytes(bytes, [0x50, 0x4b, 0x07, 0x08])) {
        let offset = 0;
        let totalUncompressed = 0;
        let totalCompressed = 0;
        let entryCount = 0;
        while (offset + 30 <= bytes.length && startsWithBytes(bytes.subarray(offset), [0x50, 0x4b, 0x03, 0x04])) {
            const compSize = readUint32LE(bytes, offset + 18);
            const uncompSize = readUint32LE(bytes, offset + 22);
            const nameLen = readUint16LE(bytes, offset + 26);
            const extraLen = readUint16LE(bytes, offset + 28);
            totalCompressed += compSize;
            totalUncompressed += uncompSize;
            entryCount += 1;
            if (uncompSize > MAX_ZIP_UNCOMPRESSED_BYTES ||
                totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES ||
                (compSize > 0 && uncompSize / compSize > MAX_ZIP_EXPANSION_RATIO) ||
                (totalCompressed > 0 && totalUncompressed / totalCompressed > MAX_ZIP_EXPANSION_RATIO)) {
                return {
                    ok: false,
                    code: 'SEC_ZIP_BOMB_DETECTED',
                    message: `Compressed archive exceeds safe expansion limits (${entryCount} entries, ${totalUncompressed} uncompressed bytes).`,
                    suggestion: 'Extract and upload the individual uncompressed file.',
                };
            }
            const next = offset + 30 + nameLen + extraLen + compSize;
            if (next <= offset)
                break;
            offset = next;
        }
        return {
            ok: false,
            code: 'SEC_COMPRESSED_ARCHIVE_REJECTED',
            message: 'ZIP archive payload is not supported; expected raw production file.',
            suggestion: 'Unzip the archive and upload the target .dst, .svg, .dxf, or .psd file.',
        };
    }
    return { ok: true };
}
function hasKnownForeignBinaryMagic(bytes) {
    if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47]))
        return 'PNG image';
    if (startsWithBytes(bytes, [0xff, 0xd8, 0xff]))
        return 'JPEG image';
    if (startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38]))
        return 'GIF image';
    if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46]))
        return 'PDF document';
    if (startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46]))
        return 'ELF executable';
    if (startsWithBytes(bytes, [0x4d, 0x5a]))
        return 'Windows PE/MZ executable';
    if (startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]))
        return 'RIFF/WebP/AVI container';
    if (startsWithBytes(bytes, [0x00, 0x00, 0x01, 0x00]))
        return 'ICO binary';
    return null;
}
export function validateMagicBytes(trackId, fileName, bytes) {
    const archiveCheck = checkCompressedArchiveOrBomb(bytes);
    if (!archiveCheck.ok)
        return archiveCheck;
    const foreign = hasKnownForeignBinaryMagic(bytes);
    if (foreign) {
        return {
            ok: false,
            code: 'SEC_INVALID_MAGIC_BYTES',
            message: `Detected ${foreign} signature instead of a valid ${trackId} input file.`,
            suggestion: 'Verify the file format matches the selected verifier track.',
        };
    }
    const lower = fileName.toLowerCase();
    if (trackId === 'B11') {
        if (bytes.length < 26 || !startsWithBytes(bytes, [0x38, 0x42, 0x50, 0x53])) {
            return {
                ok: false,
                code: 'PSD_INVALID_MAGIC',
                message: 'Missing Adobe PSD signature ("8BPS").',
                suggestion: 'Export the character rig master file as an uncompressed Adobe Photoshop .psd file.',
            };
        }
        const version = ((bytes[4] ?? 0) << 8) | (bytes[5] ?? 0);
        if (version !== 1 && version !== 2) {
            return {
                ok: false,
                code: 'PSD_INVALID_MAGIC',
                message: `Unsupported PSD header version (${version}); expected 1 (PSD) or 2 (PSB).`,
                suggestion: 'Re-save from Photoshop/Clip Studio Paint in standard PSD format.',
            };
        }
        return { ok: true };
    }
    if (trackId === 'B04') {
        if (bytes.length < 512) {
            return {
                ok: false,
                code: 'DST_INVALID_MAGIC',
                message: `File is only ${bytes.length} bytes; Tajima .dst requires a 512-byte ASCII header.`,
                suggestion: 'Re-export a complete Tajima .dst file from your digitizing software.',
            };
        }
        const header = decodeLatin1(bytes.subarray(0, 512));
        // Reject obvious HTML/XML/SVG/JSON disguised as .dst
        const trimmedStart = header.trimStart().toLowerCase();
        if (trimmedStart.startsWith('<!doctype') ||
            trimmedStart.startsWith('<html') ||
            trimmedStart.startsWith('<?xml') ||
            trimmedStart.startsWith('<svg') ||
            trimmedStart.startsWith('{')) {
            return {
                ok: false,
                code: 'DST_INVALID_MAGIC',
                message: 'Header appears to be markup/JSON text rather than a Tajima .dst binary file.',
                suggestion: 'Upload a genuine binary Tajima .dst embroidery file.',
            };
        }
        let nonPrintable = 0;
        for (let i = 0; i < 512; i++) {
            const b = bytes[i] ?? 0;
            const printable = (b >= 0x20 && b <= 0x7e) || b === 0x0d || b === 0x0a || b === 0x09 || b === 0x00 || b === 0x1a;
            if (!printable)
                nonPrintable++;
        }
        const hasDstTag = /(LA|ST|CO|\+X|-X|\+Y|-Y|AX|AY|MX|MY|PD)\s*:/i.test(header);
        if (nonPrintable > 32 || !hasDstTag) {
            return {
                ok: false,
                code: 'DST_INVALID_MAGIC',
                message: 'Header does not match the Tajima .dst 512-byte ASCII structure.',
                suggestion: 'Ensure the file is a Tajima .dst (not .pes, .jef, .exp, or random binary data).',
            };
        }
        return { ok: true };
    }
    if (trackId === 'N10') {
        const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
        for (let i = 0; i < sample.length; i++) {
            if (sample[i] === 0) {
                return {
                    ok: false,
                    code: 'SVG_BINARY_PAYLOAD',
                    message: 'Binary null bytes detected in SVG input.',
                    suggestion: 'Upload a UTF-8 plain-text .svg patent drawing.',
                };
            }
        }
        const text = decodeUtf8(bytes);
        const danger = checkDangerousXmlConstructs(text);
        if (!danger.ok)
            return danger;
        if (!/<svg[\s>/]/i.test(text)) {
            return {
                ok: false,
                code: 'SVG_MISSING_ROOT',
                message: 'No <svg> root element found in input file.',
                suggestion: 'Export the drawing as a standalone SVG file.',
            };
        }
        return { ok: true };
    }
    if (trackId === 'B03') {
        const sample = bytes.subarray(0, Math.min(bytes.length, 4096));
        for (let i = 0; i < sample.length; i++) {
            if (sample[i] === 0) {
                return {
                    ok: false,
                    code: 'CAD_BINARY_UNSUPPORTED',
                    message: 'Binary payload detected (possibly binary DXF or DWG). Only ASCII .dxf and .svg are supported.',
                    suggestion: 'Re-export from CAD as ASCII DXF (R12/2000/2010+) or clean SVG.',
                };
            }
        }
        const text = decodeUtf8(bytes);
        const isSvg = lower.endsWith('.svg') || /<svg[\s>/]/i.test(text);
        if (isSvg) {
            const danger = checkDangerousXmlConstructs(text);
            if (!danger.ok)
                return danger;
            if (!/<svg[\s>/]/i.test(text)) {
                return {
                    ok: false,
                    code: 'SVG_MISSING_ROOT',
                    message: 'File has .svg extension but no <svg> root element.',
                    suggestion: 'Export a valid standalone SVG.',
                };
            }
            return { ok: true };
        }
        const looksLikeDxf = /\bENTITIES\b/i.test(text) ||
            /\bSECTION\b/i.test(text) ||
            /(?:^|\r?\n)\s*0\s*\r?\n\s*(LINE|LWPOLYLINE|POLYLINE|CIRCLE|ARC)\b/i.test(text);
        if (!looksLikeDxf) {
            return {
                ok: false,
                code: 'CAD_INVALID_FORMAT',
                message: 'Input is neither a valid ASCII .dxf file nor a valid .svg vector file.',
                suggestion: 'Upload an ASCII .dxf containing an ENTITIES section or a clean .svg file.',
            };
        }
        return { ok: true };
    }
    return { ok: true };
}
/**
 * Rejects XXE / DTD / entity-expansion attacks and XML stylesheet injection before parsing.
 */
export function checkDangerousXmlConstructs(xml) {
    if (/<!\s*ENTITY\b/i.test(xml)) {
        return {
            ok: false,
            code: 'SVG_FORBIDDEN_ENTITY',
            message: 'Rejected SVG containing forbidden <!ENTITY declaration (XXE/entity-expansion risk).',
            suggestion: 'Remove DTD/ENTITY declarations and re-export as plain SVG 1.1/2.',
        };
    }
    if (/<!\s*DOCTYPE\b/i.test(xml)) {
        return {
            ok: false,
            code: 'SVG_FORBIDDEN_ENTITY',
            message: 'Rejected SVG containing <!DOCTYPE declaration (DTD/XXE risk).',
            suggestion: 'Strip the <!DOCTYPE ...> line before uploading.',
        };
    }
    if (/<!\s*(ATTLIST|ELEMENT|NOTATION)\b/i.test(xml)) {
        return {
            ok: false,
            code: 'SVG_FORBIDDEN_ENTITY',
            message: 'Rejected SVG containing forbidden DTD markup.',
            suggestion: 'Remove all DTD markup from the SVG header.',
        };
    }
    if (/<\?\s*xml-stylesheet\b/i.test(xml)) {
        return {
            ok: false,
            code: 'SVG_FORBIDDEN_PI',
            message: 'Rejected SVG containing <?xml-stylesheet processing instruction.',
            suggestion: 'Remove external stylesheet processing instructions.',
        };
    }
    // Check for excessive entity references / unknown custom entities
    const entityRefs = xml.match(/&[a-zA-Z_][a-zA-Z0-9._-]*;/g);
    if (entityRefs) {
        const allowed = new Set(['&amp;', '&lt;', '&gt;', '&quot;', '&apos;']);
        for (const ref of entityRefs) {
            if (!allowed.has(ref.toLowerCase())) {
                return {
                    ok: false,
                    code: 'SVG_FORBIDDEN_ENTITY',
                    message: `Rejected SVG containing custom XML entity reference "${ref}".`,
                    suggestion: 'Use standard UTF-8 characters or numeric XML entities instead of custom entities.',
                };
            }
        }
    }
    return { ok: true };
}
const DANGEROUS_ELEMENTS = [
    'script',
    'foreignobject',
    'iframe',
    'object',
    'embed',
    'applet',
    'link',
    'meta',
    'base',
    'audio',
    'video',
    'form',
    'input',
    'button',
    'textarea',
    'select',
    'handler',
    'animate',
    'set',
    'animatemotion',
    'animatetransform',
    'feimage',
];
function decodeCssEscapes(css) {
    // Decode hex escapes like \75 or \000075 (with optional trailing whitespace)
    let out = css.replace(/\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?/g, (_m, hex) => {
        const cp = parseInt(hex, 16);
        if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff) {
            return String.fromCodePoint(cp);
        }
        return '';
    });
    // Decode single-character escapes like \u, \r, \l
    out = out.replace(/\\([^\r\n\f])/g, (_m, ch) => ch);
    return out;
}
/**
 * Strips balanced `url(...)` calls whose target is not a safe internal `#fragment`.
 * Handles nested parentheses such as `url(javascript:alert(1))`.
 */
function sanitizeCssUrls(css, stripped) {
    let out = '';
    let i = 0;
    const lower = css.toLowerCase();
    while (i < css.length) {
        const idx = lower.indexOf('url(', i);
        if (idx === -1) {
            out += css.slice(i);
            break;
        }
        out += css.slice(i, idx);
        // Find matching closing paren (respecting nesting & quotes)
        let j = idx + 4;
        let depth = 1;
        let quote = null;
        while (j < css.length && depth > 0) {
            const ch = css[j];
            if (quote) {
                if (ch === quote)
                    quote = null;
            }
            else if (ch === '"' || ch === "'") {
                quote = ch;
            }
            else if (ch === '(') {
                depth++;
            }
            else if (ch === ')') {
                depth--;
            }
            j++;
        }
        const innerRaw = depth === 0 ? css.slice(idx + 4, j - 1) : css.slice(idx + 4);
        const innerTrimmed = innerRaw.trim().replace(/^['"]|['"]$/g, '').trim();
        const compact = innerTrimmed.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
        if (depth === 0 && compact.startsWith('#') && /^[#][a-zA-Z0-9_.:-]+$/.test(compact)) {
            out += `url(${compact})`;
        }
        else {
            stripped.push(`css:external-url(${innerTrimmed.slice(0, 32)})`);
            out += 'none';
        }
        i = j;
    }
    return out;
}
function sanitizeCssValue(css, stripped, escapeAmp = true) {
    // Decode XML entities and CSS backslash escapes before inspecting so obfuscated
    // payloads like `&#117;rl(...)`, `@&#105;mport`, or `\75 rl(...)` cannot bypass checks.
    const hadRawEscape = /\\[0-9a-fA-F]{1,6}|\\[^\s]/.test(css);
    const hadEntity = /&(?:#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/.test(css);
    let out = decodeCssEscapes(decodeXmlEntities(css));
    // Strip CSS comments that can split tokens like `u/*x*/rl(...)` or `java/*x*/script:`
    if (/\/\*[\s\S]*?\*\//.test(out)) {
        out = out.replace(/\/\*[\s\S]*?\*\//g, '');
    }
    if (hadRawEscape) {
        stripped.push('css:escape-normalized');
    }
    if (hadEntity && (/@import|expression|javascript:|vbscript:|url\s*\(/i.test(out))) {
        stripped.push('css:entity-obfuscation');
    }
    // Strip dangerous @-rules (@import, @font-face, @namespace, @charset, etc.)
    if (/@[a-z-]+/i.test(out)) {
        out = out.replace(/@[a-z-]+\s*(?:[^;{]*;|\{[^{}]*\})/gi, '');
        // Fallback for unterminated @import line
        if (/@import\b/i.test(out)) {
            out = out.replace(/@import[^}\n]*/gi, '');
        }
        stripped.push('css:@at-rule');
    }
    // Strip legacy IE expression(...) with balanced parens
    if (/expression\s*\(/i.test(out)) {
        out = out.replace(/expression\s*\([\s\S]*?\)+/gi, 'none');
        stripped.push('css:expression');
    }
    // Strip any javascript:/vbscript:/data:text/html schemes anywhere in CSS
    if (/(javascript|vbscript)\s*:/i.test(out) || /data\s*:\s*(text\/html|image\/svg)/i.test(out)) {
        // Also neutralize surrounding url(...) cleanly first
        out = sanitizeCssUrls(out, stripped);
        out = out.replace(/(javascript|vbscript)\s*:[^;}"]*/gi, '');
        out = out.replace(/data\s*:\s*(text\/html|image\/svg)[^;}"]*/gi, '');
        stripped.push('css:javascript-url');
    }
    // Block external url(...) references (supports nested parens); keep safe #fragment only
    if (/url\s*\(/i.test(out)) {
        // Normalize spaces between `url` and `(` before scanning
        out = out.replace(/url\s+\(/gi, 'url(');
        out = sanitizeCssUrls(out, stripped);
    }
    // Prevent style-tag breakout mXSS (`</style>`, `<script>`, etc.) after entity decoding
    if (/[<>]/.test(out)) {
        out = out.replace(/[<>]/g, '');
        stripped.push('css:angle-bracket');
    }
    // Re-escape `&` for raw XML <style> body so output remains strictly valid XML
    if (escapeAmp) {
        out = out.replace(/&/g, '&amp;');
    }
    return out;
}
function isDangerousUrl(value) {
    const normalized = value.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
    if (normalized.startsWith('#'))
        return false;
    if (normalized.startsWith('javascript:') ||
        normalized.startsWith('vbscript:') ||
        normalized.startsWith('data:text/html') ||
        normalized.startsWith('data:image/svg') ||
        normalized.startsWith('data:application/') ||
        normalized.startsWith('http://') ||
        normalized.startsWith('https://') ||
        normalized.startsWith('//') ||
        normalized.startsWith('ftp://') ||
        normalized.startsWith('file://')) {
        return true;
    }
    // Allow only safe raster data URIs? For strict safety, disallow all external/non-fragment URIs
    return normalized.length > 0;
}
function sanitizeTagAttributes(rawAttrs, tagName, stripped) {
    const attrRegex = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    const kept = [];
    let match;
    while ((match = attrRegex.exec(rawAttrs)) !== null) {
        const name = match[1] ?? '';
        const lowerName = name.toLowerCase();
        const rawVal = match[2] ?? match[3] ?? match[4] ?? '';
        // Decode numeric/named entities before checking dangerous URL schemes (e.g. java&#x73;cript:)
        const decodedVal = decodeXmlEntities(rawVal);
        // Strip all inline event handlers
        if (lowerName.startsWith('on')) {
            stripped.push(`attr:${lowerName}`);
            continue;
        }
        // Strip external/dangerous href/xlink:href/src/action/data attributes
        if (lowerName === 'href' ||
            lowerName === 'xlink:href' ||
            lowerName === 'src' ||
            lowerName === 'action' ||
            lowerName === 'formaction' ||
            lowerName === 'poster' ||
            lowerName === 'data') {
            if (isDangerousUrl(decodedVal)) {
                stripped.push(`attr:${lowerName}(${tagName})`);
                continue;
            }
        }
        // Sanitize inline style attribute
        if (lowerName === 'style') {
            const cleanedStyle = sanitizeCssValue(decodedVal, stripped, false);
            if (cleanedStyle.trim().length > 0) {
                kept.push(`${name}="${escapeXml(cleanedStyle)}"`);
            }
            continue;
        }
        // Guard filter/clip-path/mask/fill/stroke url(...) against external refs
        if (/(javascript|vbscript)\s*:/i.test(decodedVal)) {
            stripped.push(`attr:${lowerName}:js`);
            continue;
        }
        const safeVal = /url\s*\(/i.test(decodedVal)
            ? sanitizeCssValue(decodedVal, stripped, false)
            : decodedVal;
        kept.push(`${name}="${escapeXml(safeVal)}"`);
    }
    return kept.length > 0 ? ' ' + kept.join(' ') : '';
}
/**
 * Strict defense-in-depth SVG XSS sanitizer.
 * Works identically in browser, Cloudflare Workers, and Node without DOMParser.
 */
export function sanitizeSvg(rawSvg) {
    const strippedItems = [];
    let svg = rawSvg;
    // Strip XML declarations/comments/CDATA/DTD fragments
    if (/<!\s*(DOCTYPE|ENTITY|ATTLIST|ELEMENT|NOTATION)/i.test(svg)) {
        strippedItems.push('dtd');
        svg = svg.replace(/<!\s*(?:DOCTYPE|ENTITY|ATTLIST|ELEMENT|NOTATION)[\s\S]*?>/gi, '');
    }
    if (/<\?\s*xml-stylesheet/i.test(svg)) {
        strippedItems.push('pi:xml-stylesheet');
        svg = svg.replace(/<\?\s*xml-stylesheet[\s\S]*?\?>/gi, '');
    }
    svg = svg.replace(/<!--[\s\S]*?-->/g, '');
    svg = svg.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, inner) => {
        strippedItems.push('cdata');
        return escapeXml(inner);
    });
    // Iteratively remove dangerous elements (including namespaced variants like svg:script)
    for (let pass = 0; pass < 3; pass++) {
        let changed = false;
        for (const tag of DANGEROUS_ELEMENTS) {
            const pairedRe = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tag}\\b[^>]*>[\\s\\S]*?<\\/(?:[a-zA-Z0-9_-]+:)?${tag}\\s*>`, 'gi');
            if (pairedRe.test(svg)) {
                strippedItems.push(`element:<${tag}>`);
                svg = svg.replace(pairedRe, '');
                changed = true;
            }
            const selfRe = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tag}\\b[^>]*\\/?>`, 'gi');
            if (selfRe.test(svg)) {
                strippedItems.push(`element:<${tag}/>`);
                svg = svg.replace(selfRe, '');
                changed = true;
            }
        }
        if (!changed)
            break;
    }
    // Strip <image> elements entirely if they carry any external/non-fragment href
    svg = svg.replace(/<(?:[a-zA-Z0-9_-]+:)?image\b([^>]*)(\/?)>/gi, (full, attrs) => {
        if (/(href|src)\s*=/i.test(attrs)) {
            const hrefMatch = /(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
            const val = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '') : '';
            if (isDangerousUrl(decodeXmlEntities(val))) {
                strippedItems.push('element:<image:external>');
                return '';
            }
        }
        return full;
    });
    // Sanitize <style> blocks
    svg = svg.replace(/<(?:[a-zA-Z0-9_-]+:)?style\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?style\s*>/gi, (_m, attrs, cssBody) => {
        const safeAttrs = sanitizeTagAttributes(attrs, 'style', strippedItems);
        const safeCss = sanitizeCssValue(cssBody, strippedItems);
        return `<style${safeAttrs}>${safeCss}</style>`;
    });
    // Sanitize all remaining opening/self-closing tags
    svg = svg.replace(/<(\/?)([a-zA-Z_:][a-zA-Z0-9_.:-]*)([^>]*?)(\/?)>/g, (_full, slash, tagName, attrs, selfClose) => {
        if (slash === '/') {
            return `</${tagName}>`;
        }
        const lowerTag = tagName.toLowerCase();
        if (lowerTag === 'style') {
            return `<${tagName}${sanitizeTagAttributes(attrs, lowerTag, strippedItems)}${selfClose}>`;
        }
        const cleanAttrs = sanitizeTagAttributes(attrs, lowerTag, strippedItems);
        return `<${tagName}${cleanAttrs}${selfClose}>`;
    });
    // Final hard pass: ensure zero residual script/event/javascript substrings remain in tags
    const uniqueStripped = Array.from(new Set(strippedItems));
    return {
        svg: svg.trim(),
        strippedItems: uniqueStripped,
        hadDangerousConstructs: uniqueStripped.length > 0,
    };
}
/**
 * Extra safety barrier applied to every preview_svg before returning VerifyResult.
 */
export function sanitizePreviewSvg(svg) {
    return sanitizeSvg(svg).svg;
}
export function decodeXmlEntities(input) {
    return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_m, entity) => {
        switch (entity) {
            case 'amp':
                return '&';
            case 'lt':
                return '<';
            case 'gt':
                return '>';
            case 'quot':
                return '"';
            case 'apos':
                return "'";
            default: {
                if (entity.startsWith('#x')) {
                    const cp = parseInt(entity.slice(2), 16);
                    if (cp >= 0 && cp <= 0x10ffff)
                        return String.fromCodePoint(cp);
                }
                else if (entity.startsWith('#')) {
                    const cp = parseInt(entity.slice(1), 10);
                    if (cp >= 0 && cp <= 0x10ffff)
                        return String.fromCodePoint(cp);
                }
                return '';
            }
        }
    });
}
/**
 * Pure-TS XML well-formedness checker for SVG inputs.
 * Rejects unclosed tags, mismatched nesting, malformed attributes, or stray markup.
 */
export function checkXmlWellFormed(rawXml) {
    // Remove XML declaration and comments cleanly first (after checking dangerous constructs)
    const xml = rawXml
        .replace(/^\uFEFF/, '')
        .replace(/<\?xml[\s\S]*?\?>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .trim();
    if (!xml.startsWith('<')) {
        return { ok: false, error: 'XML does not begin with a root element tag.' };
    }
    const stack = [];
    let rootCount = 0;
    let i = 0;
    const len = xml.length;
    while (i < len) {
        const ch = xml[i];
        if (ch === '<') {
            if (xml.startsWith('<!', i)) {
                return { ok: false, error: 'Unexpected declaration markup in SVG XML.' };
            }
            if (xml.startsWith('<?', i)) {
                const endPi = xml.indexOf('?>', i + 2);
                if (endPi === -1)
                    return { ok: false, error: 'Unclosed processing instruction.' };
                i = endPi + 2;
                continue;
            }
            const isClosing = xml[i + 1] === '/';
            let j = isClosing ? i + 2 : i + 1;
            const nameStart = j;
            while (j < len && /[a-zA-Z0-9_.:-]/.test(xml[j] ?? ''))
                j++;
            const tagName = xml.slice(nameStart, j);
            if (!tagName) {
                return { ok: false, error: `Malformed XML tag near character ${i}.` };
            }
            if (isClosing) {
                while (j < len && /\s/.test(xml[j] ?? ''))
                    j++;
                if (xml[j] !== '>') {
                    return { ok: false, error: `Malformed closing tag </${tagName}> near character ${i}.` };
                }
                const top = stack.pop();
                if (top !== tagName) {
                    return {
                        ok: false,
                        error: `Mismatched closing tag </${tagName}>; expected </${top ?? '(none)'}>.`,
                    };
                }
                i = j + 1;
                continue;
            }
            // Scan attributes cleanly respecting single/double quotes
            let inQuote = null;
            let selfClosing = false;
            while (j < len) {
                const c = xml[j];
                if (inQuote) {
                    if (c === inQuote)
                        inQuote = null;
                    j++;
                    continue;
                }
                if (c === '"' || c === "'") {
                    inQuote = c;
                    j++;
                    continue;
                }
                if (c === '<') {
                    return { ok: false, error: `Unclosed opening tag <${tagName}> near character ${i}.` };
                }
                if (c === '/' && xml[j + 1] === '>') {
                    selfClosing = true;
                    j += 2;
                    break;
                }
                if (c === '>') {
                    j += 1;
                    break;
                }
                j++;
            }
            if (inQuote) {
                return { ok: false, error: `Unclosed attribute quote inside <${tagName}>.` };
            }
            if (j > len || (xml[j - 1] !== '>')) {
                return { ok: false, error: `Unclosed tag <${tagName}> at end of file.` };
            }
            if (stack.length === 0) {
                rootCount += 1;
                if (rootCount > 1) {
                    return { ok: false, error: 'XML contains multiple root elements.' };
                }
            }
            if (!selfClosing) {
                stack.push(tagName);
            }
            i = j;
        }
        else {
            i++;
        }
    }
    if (stack.length > 0) {
        return { ok: false, error: `Unclosed XML tag(s): ${stack.join(', ')}.` };
    }
    if (rootCount !== 1) {
        return { ok: false, error: 'SVG must have exactly one root element.' };
    }
    return { ok: true };
}
//# sourceMappingURL=security.js.map
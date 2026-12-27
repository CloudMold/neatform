import { DEFAULT_MAX_FILE_BYTES, escapeXml, sanitizePreviewSvg, validateFileSize, validateMagicBytes, } from './security.js';
import { VERIFIER_VERSION, buildMetrics, computeReadiness, } from './types.js';
const COLOR_MODE_MAP = {
    0: 'Bitmap',
    1: 'Grayscale',
    2: 'Indexed',
    3: 'RGB',
    4: 'CMYK',
    7: 'Multichannel',
    8: 'Duotone',
    9: 'Lab',
};
const PSB_LARGE_KEYS = new Set([
    'LMsk',
    'Lr16',
    'Lr32',
    'Layr',
    'Mt16',
    'Mt32',
    'Mtrn',
    'Alph',
    'FMsk',
    'lnk2',
    'FEid',
    'FXid',
    'PxSD',
]);
const LIVE2D_TAXONOMY = [
    {
        id: 'brow',
        label: 'Brow',
        tier: 'required',
        asciiPatterns: [/\beyebrows?\b/i, /\bbrows?\b/i],
        cjkKeywords: ['眉', 'まゆ'],
        color: '#a78bfa',
    },
    {
        id: 'iris',
        label: 'Iris / Pupil',
        tier: 'required',
        asciiPatterns: [/\biris(?:es)?\b/i, /\bpupils?\b/i, /\bhighlights?\b/i],
        cjkKeywords: ['瞳', '虹彩', '黑眼珠', '瞳孔', 'ハイライト'],
        color: '#22d3ee',
    },
    {
        id: 'eyes',
        label: 'Eyes',
        tier: 'required',
        asciiPatterns: [/\beyes?\b/i, /\beyelids?\b/i, /\blash(?:es)?\b/i, /\bsclera\b/i],
        cjkKeywords: ['眼', '睫毛', '眼白', '目', 'まつ毛', '白目'],
        color: '#38bdf8',
    },
    {
        id: 'mouth',
        label: 'Mouth',
        tier: 'required',
        asciiPatterns: [/\bmouth\b/i, /\blips?\b/i, /\bteeth\b/i, /\btooth\b/i, /\btongue\b/i],
        cjkKeywords: ['口', '嘴', '唇', '牙', '舌', '歯'],
        color: '#fb7185',
    },
    {
        id: 'face',
        label: 'Face / Head',
        tier: 'required',
        asciiPatterns: [/\bface\b/i, /\bhead\b/i, /\bface_skin\b/i, /\bcheek\b/i, /\bnose\b/i],
        cjkKeywords: ['脸', '面部', '顔', '輪郭', '头', '鼻', '頬'],
        color: '#fbbf24',
    },
    {
        id: 'hair_front',
        label: 'Hair Front',
        tier: 'required',
        asciiPatterns: [/\bfront[\s_-]*hair\b/i, /\bhair[\s_-]*front\b/i, /\bbangs?\b/i, /\bfringe\b/i, /\bahoge\b/i],
        cjkKeywords: ['前发', '刘海', '前髪', 'アホ毛'],
        color: '#34d399',
    },
    {
        id: 'hair_back',
        label: 'Hair Back',
        tier: 'required',
        asciiPatterns: [/\bback[\s_-]*hair\b/i, /\bhair[\s_-]*back\b/i, /\brear[\s_-]*hair\b/i, /\bhair[\s_-]*rear\b/i],
        cjkKeywords: ['后发', '後髪', '後ろ髪'],
        color: '#10b981',
    },
    {
        id: 'body',
        label: 'Body / Torso',
        tier: 'required',
        asciiPatterns: [/\bbody\b/i, /\btorso\b/i, /\bchest\b/i, /\barms?\b/i, /\bhands?\b/i, /\blegs?\b/i],
        cjkKeywords: ['躯干', '身体', '体', '胴体', '腕', '手', '足'],
        color: '#60a5fa',
    },
    {
        id: 'clothes',
        label: 'Clothes / Outfit',
        tier: 'recommended',
        asciiPatterns: [/\bcloth(?:es|ing)?\b/i, /\boutfit\b/i, /\bdress\b/i, /\bshirt\b/i, /\bjacket\b/i, /\bskirt\b/i, /\bsleeve\b/i, /\bcollar\b/i, /\bribbon\b/i],
        cjkKeywords: ['衣', '服', '裙', '领', '袖', '衣装'],
        color: '#f472b6',
    },
    {
        id: 'neck',
        label: 'Neck',
        tier: 'recommended',
        asciiPatterns: [/\bneck\b/i, /\bcollarbone\b/i],
        cjkKeywords: ['首', '颈', '脖子', '鎖骨'],
        color: '#fb923c',
    },
    {
        id: 'ears',
        label: 'Ears',
        tier: 'recommended',
        asciiPatterns: [/\bears?\b/i],
        cjkKeywords: ['耳'],
        color: '#c084fc',
    },
    {
        id: 'accessories',
        label: 'Accessories',
        tier: 'optional',
        asciiPatterns: [/\bacc(?:essory|essories)?\b/i, /\bhat\b/i, /\bglasses?\b/i, /\bbow\b/i, /\bpin\b/i, /\bhalo\b/i, /\bwings?\b/i, /\btail\b/i],
        cjkKeywords: ['饰', '帽', '眼镜', '发卡', 'アクセ', '装飾', '帽子', '眼鏡'],
        color: '#94a3b8',
    },
];
function classifyLayerName(name) {
    // Replace underscores with spaces so \b matches e.g. hair_front_L
    const normalized = name.replace(/[_-]+/g, ' ');
    const matches = [];
    for (const rule of LIVE2D_TAXONOMY) {
        const asciiHit = rule.asciiPatterns.some((re) => re.test(normalized));
        const cjkHit = rule.cjkKeywords.some((kw) => name.includes(kw));
        if (asciiHit || cjkHit) {
            // Avoid classifying "eyebrow" into generic "eyes" unless explicitly containing "eye " or lash
            if (rule.id === 'eyes' && /\beyebrows?\b/i.test(normalized) && !/\b(eye\s|lash|sclera|lid)\b/i.test(normalized)) {
                continue;
            }
            matches.push(rule.id);
        }
    }
    return matches;
}
function readAscii(bytes, offset, len) {
    let out = '';
    for (let i = 0; i < len && offset + i < bytes.length; i++) {
        out += String.fromCharCode(bytes[offset + i]);
    }
    return out;
}
function readUint64BE(view, offset) {
    const hi = view.getUint32(offset, false);
    const lo = view.getUint32(offset + 4, false);
    return hi * 4294967296 + lo;
}
const MAX_PSD_LAYER_NAME_CHARS = 2048;
function readUtf16BE(bytes, offset, charCount) {
    const safeCount = Math.min(charCount, MAX_PSD_LAYER_NAME_CHARS);
    let out = '';
    for (let i = 0; i < safeCount; i++) {
        const pos = offset + i * 2;
        if (pos + 1 >= bytes.length)
            break;
        const code = (bytes[pos] << 8) | bytes[pos + 1];
        if (code === 0)
            break;
        out += String.fromCharCode(code);
    }
    return out;
}
/**
 * Pure-TS big-endian Adobe PSD/PSB binary header + Layer and Mask Info parser.
 */
export function parsePsd(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = view.getUint16(4, false);
    const isPsb = version === 2;
    const channels = view.getUint16(12, false);
    const height = view.getUint32(14, false);
    const width = view.getUint32(18, false);
    const depth = view.getUint16(22, false);
    const colorModeCode = view.getUint16(24, false);
    const colorModeName = COLOR_MODE_MAP[colorModeCode] ?? 'Unknown';
    const info = {
        version,
        channels,
        width,
        height,
        depth,
        colorModeCode,
        colorModeName,
        layerCountDeclared: 0,
        layers: [],
        truncated: false,
    };
    let offset = 26;
    // Color Mode Data Section
    if (offset + 4 > bytes.length) {
        info.truncated = true;
        info.truncationReason = 'Missing Color Mode Data length field.';
        return info;
    }
    const colorModeLen = view.getUint32(offset, false);
    offset += 4;
    if (offset + colorModeLen > bytes.length) {
        info.truncated = true;
        info.truncationReason = 'Truncated Color Mode Data section.';
        return info;
    }
    offset += colorModeLen;
    // Image Resources Section
    if (offset + 4 > bytes.length) {
        info.truncated = true;
        info.truncationReason = 'Missing Image Resources length field.';
        return info;
    }
    const resourcesLen = view.getUint32(offset, false);
    offset += 4;
    if (offset + resourcesLen > bytes.length) {
        info.truncated = true;
        info.truncationReason = 'Truncated Image Resources section.';
        return info;
    }
    offset += resourcesLen;
    // Layer and Mask Information Section
    if (offset + 4 > bytes.length) {
        info.truncated = true;
        info.truncationReason = 'Missing Layer and Mask Information length field.';
        return info;
    }
    const lmLen = view.getUint32(offset, false);
    offset += 4;
    if (lmLen === 0) {
        return info;
    }
    const lmEnd = offset + lmLen;
    if (lmEnd > bytes.length) {
        info.truncated = true;
        info.truncationReason = `Declared Layer & Mask section (${lmLen} bytes) exceeds buffer length.`;
        return info;
    }
    // Layer Info subsection
    const lenSize = isPsb ? 8 : 4;
    if (offset + lenSize > lmEnd) {
        info.truncated = true;
        info.truncationReason = 'Missing Layer Info length field.';
        return info;
    }
    const layerInfoLen = isPsb ? readUint64BE(view, offset) : view.getUint32(offset, false);
    offset += lenSize;
    if (layerInfoLen === 0) {
        return info;
    }
    const layerInfoEnd = offset + layerInfoLen;
    if (layerInfoEnd > lmEnd || offset + 2 > lmEnd) {
        info.truncated = true;
        info.truncationReason = `Declared Layer Info section (${layerInfoLen} bytes) is truncated.`;
        return info;
    }
    const rawCount = view.getInt16(offset, false);
    offset += 2;
    const layerCount = Math.abs(rawCount);
    info.layerCountDeclared = layerCount;
    // Guard against insane corrupt layer counts
    const maxSafeLayers = 5000;
    if (layerCount > maxSafeLayers) {
        info.truncated = true;
        info.truncationReason = `Suspicious layer count (${layerCount}) exceeds safety cap (${maxSafeLayers}).`;
        return info;
    }
    const parsedLayers = [];
    for (let i = 0; i < layerCount; i++) {
        if (offset + 18 > layerInfoEnd) {
            info.truncated = true;
            info.truncationReason = `Truncated layer record #${i} header.`;
            break;
        }
        const top = view.getInt32(offset, false);
        const left = view.getInt32(offset + 4, false);
        const bottom = view.getInt32(offset + 8, false);
        const right = view.getInt32(offset + 12, false);
        const numChannels = view.getUint16(offset + 16, false);
        offset += 18;
        const chanEntrySize = isPsb ? 10 : 6;
        if (offset + numChannels * chanEntrySize + 12 > layerInfoEnd) {
            info.truncated = true;
            info.truncationReason = `Truncated channel info in layer #${i}.`;
            break;
        }
        offset += numChannels * chanEntrySize;
        const blendSig = readAscii(bytes, offset, 4);
        const blendMode = readAscii(bytes, offset + 4, 4);
        const opacity = bytes[offset + 8];
        const clipping = bytes[offset + 9] !== 0;
        const flags = bytes[offset + 10];
        // bytes[offset + 11] is filler
        offset += 12;
        if (blendSig !== '8BIM' && blendSig !== '8B64') {
            info.truncated = true;
            info.truncationReason = `Invalid blend mode signature "${blendSig}" at layer #${i}.`;
            break;
        }
        const extraLen = view.getUint32(offset, false);
        offset += 4;
        const extraEnd = offset + extraLen;
        if (extraEnd > layerInfoEnd) {
            info.truncated = true;
            info.truncationReason = `Truncated Extra Data block in layer #${i}.`;
            break;
        }
        let p = offset;
        // Mask data
        if (p + 4 > extraEnd) {
            info.truncated = true;
            info.truncationReason = `Truncated mask data length in layer #${i}.`;
            break;
        }
        const maskLen = view.getUint32(p, false);
        p += 4 + maskLen;
        // Blending ranges
        if (p + 4 > extraEnd) {
            info.truncated = true;
            info.truncationReason = `Truncated blending ranges length in layer #${i}.`;
            break;
        }
        const rangesLen = view.getUint32(p, false);
        p += 4 + rangesLen;
        // Pascal string padded to multiple of 4 bytes
        let pascalName = '';
        if (p + 1 <= extraEnd) {
            const nameLen = bytes[p];
            const nameBytesEnd = Math.min(extraEnd, p + 1 + nameLen);
            pascalName = readAscii(bytes, p + 1, nameBytesEnd - (p + 1));
            const paddedLen = (1 + nameLen + 3) & ~3;
            p += paddedLen;
        }
        let unicodeName;
        let dividerType = 0;
        // Additional Layer Information blocks
        while (p + 12 <= extraEnd) {
            // Skip any stray 1-2 byte alignment padding if needed
            let sig = readAscii(bytes, p, 4);
            if (sig !== '8BIM' && sig !== '8B64') {
                if (p + 14 <= extraEnd && readAscii(bytes, p + 2, 4) === '8BIM') {
                    p += 2;
                    sig = '8BIM';
                }
                else {
                    break;
                }
            }
            const key = readAscii(bytes, p + 4, 4);
            p += 8;
            const isLargeBlock = isPsb && PSB_LARGE_KEYS.has(key);
            if (p + (isLargeBlock ? 8 : 4) > extraEnd)
                break;
            const dataLen = isLargeBlock ? readUint64BE(view, p) : view.getUint32(p, false);
            p += isLargeBlock ? 8 : 4;
            const dataStart = p;
            const dataEnd = dataStart + dataLen;
            if (dataEnd > extraEnd)
                break;
            if (key === 'luni' && dataLen >= 4) {
                const charCount = view.getUint32(dataStart, false);
                if (dataStart + 4 + charCount * 2 <= dataEnd) {
                    unicodeName = readUtf16BE(bytes, dataStart + 4, charCount).trim();
                }
            }
            else if ((key === 'lsct' || key === 'lsdk') && dataLen >= 4) {
                dividerType = view.getUint32(dataStart, false);
            }
            // Advance aligned to even byte (spec says 2-byte; check 4-byte if next isn't 8BIM)
            const evenEnd = dataEnd + (dataLen % 2 === 1 ? 1 : 0);
            p = evenEnd;
        }
        offset = extraEnd;
        const effectiveName = (unicodeName && unicodeName.length > 0 ? unicodeName : pascalName).trim();
        const w = Math.max(0, right - left);
        const h = Math.max(0, bottom - top);
        const visible = (flags & 0x02) === 0;
        parsedLayers.push({
            index: i,
            name: effectiveName || `Layer ${i + 1}`,
            pascalName,
            unicodeName,
            top,
            left,
            bottom,
            right,
            width: w,
            height: h,
            opacity,
            visible,
            clipping,
            blendMode,
            dividerType,
            depth: 0,
            matchedParts: dividerType === 0 ? classifyLayerName(effectiveName) : [],
        });
    }
    // Reconstruct folder nesting from top-to-bottom (PSD stores layers bottom-to-top)
    let folderDepth = 0;
    for (let i = parsedLayers.length - 1; i >= 0; i--) {
        const layer = parsedLayers[i];
        if (layer.dividerType === 1 || layer.dividerType === 2) {
            layer.depth = folderDepth;
            folderDepth += 1;
        }
        else if (layer.dividerType === 3) {
            folderDepth = Math.max(0, folderDepth - 1);
            layer.depth = folderDepth;
        }
        else {
            layer.depth = folderDepth;
        }
    }
    info.layers = parsedLayers;
    return info;
}
function rejectResult(fileName, size, code, message, suggestion) {
    const diagnostics = [{ code, severity: 'error', message, suggestion }];
    return {
        track_id: 'B11',
        verifier_version: VERIFIER_VERSION,
        file_name: fileName,
        file_size_bytes: size,
        readiness_score: 0,
        passed: false,
        summary: message,
        metrics: buildMetrics(false, 0, 0, 0, 1),
        diagnostics,
        metadata: { format: 'adobe-psd' },
    };
}
export function verifyLive2dPsd(fileName, bytes, options = {}) {
    const sizeCheck = validateFileSize(bytes, options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_BYTES);
    if (!sizeCheck.ok) {
        return rejectResult(fileName, bytes.byteLength, sizeCheck.code, sizeCheck.message, sizeCheck.suggestion);
    }
    const magicCheck = validateMagicBytes('B11', fileName, bytes);
    if (!magicCheck.ok) {
        return rejectResult(fileName, bytes.byteLength, magicCheck.code, magicCheck.message, magicCheck.suggestion);
    }
    const psd = parsePsd(bytes);
    if (psd.truncated && psd.layers.length === 0) {
        return rejectResult(fileName, bytes.byteLength, 'PSD_TRUNCATED', `Corrupt or truncated PSD file: ${psd.truncationReason ?? 'unexpected EOF'}.`, 'Re-save the file cleanly in Photoshop or Clip Studio Paint (disable maximum compression if corrupted).');
    }
    const diagnostics = [];
    if (psd.truncated) {
        diagnostics.push({
            code: 'PSD_TRUNCATED',
            severity: 'error',
            message: `PSD layer table ended early: ${psd.truncationReason ?? 'unexpected EOF'}.`,
            suggestion: 'Re-export a complete .psd file to avoid dropped Live2D parts.',
        });
    }
    // Color mode check (RGB=3 required by Live2D Cubism)
    if (psd.colorModeCode === 4) {
        diagnostics.push({
            code: 'PSD_COLOR_MODE_CMYK',
            severity: 'error',
            message: 'Color mode is CMYK; Live2D Cubism requires RGB color mode.',
            suggestion: 'Convert Image → Mode → RGB Color before exporting for Live2D rigging.',
        });
    }
    else if (psd.colorModeCode !== 3) {
        diagnostics.push({
            code: 'PSD_COLOR_MODE_NON_RGB',
            severity: 'error',
            message: `Color mode is ${psd.colorModeName} (${psd.colorModeCode}); expected RGB (3).`,
            suggestion: 'Convert the document to 8-bit RGB Color before rigging.',
        });
    }
    // Bit depth check
    if (psd.depth === 16 || psd.depth === 32) {
        diagnostics.push({
            code: 'PSD_BIT_DEPTH_WARNING',
            severity: 'warning',
            message: `Bit depth is ${psd.depth}-bit per channel; Live2D Cubism requires 8-bit/channel PSDs.`,
            suggestion: 'Convert Image → Mode → 8 Bits/Channel.',
        });
    }
    // Canvas dimensions check
    if (psd.width > 8192 || psd.height > 8192) {
        diagnostics.push({
            code: 'PSD_CANVAS_HUGE',
            severity: 'warning',
            message: `Canvas size ${psd.width}×${psd.height} px exceeds 8192 px (heavy VRAM/texture atlas load).`,
            suggestion: 'Downscale artwork to 2048–4096 px height for optimal VTuber tracking performance.',
        });
    }
    else if (psd.width > 4096 || psd.height > 4096) {
        diagnostics.push({
            code: 'PSD_CANVAS_LARGE',
            severity: 'info',
            message: `Large canvas (${psd.width}×${psd.height} px); confirm texture atlas sizing matches target runtime.`,
            suggestion: 'Standard VTuber rigs target 2048×4096 or 4096×4096 px.',
        });
    }
    const drawableLayers = psd.layers.filter((l) => l.dividerType === 0);
    if (drawableLayers.length === 0) {
        diagnostics.push({
            code: 'PSD_NO_LAYERS',
            severity: 'error',
            message: 'PSD contains zero drawable art layers (flattened or empty).',
            suggestion: 'Save unflattened layered PSD with separated character parts for Live2D rigging.',
        });
    }
    // Duplicate names, empty layers, hidden layers, generic names
    const nameCounts = new Map();
    let emptyLayerCount = 0;
    let hiddenLayerCount = 0;
    let defaultNameCount = 0;
    const genericRe = /^(layer|图层|レイヤー|copy|bg|background)\s*\d*$/i;
    for (const l of drawableLayers) {
        const key = l.name.toLowerCase();
        nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
        if (l.width <= 0 || l.height <= 0)
            emptyLayerCount++;
        if (!l.visible)
            hiddenLayerCount++;
        if (genericRe.test(l.name.trim()))
            defaultNameCount++;
    }
    const duplicateNames = Array.from(nameCounts.entries())
        .filter(([, count]) => count > 1)
        .map(([name]) => name);
    if (duplicateNames.length > 0) {
        diagnostics.push({
            code: 'PSD_DUPLICATE_LAYER_NAMES',
            severity: 'warning',
            message: `Found ${duplicateNames.length} duplicate layer name(s): ${duplicateNames.slice(0, 5).join(', ')}.`,
            suggestion: 'Rename duplicate layers uniquely (e.g., Eye_L, Eye_R) to prevent Cubism ID collisions.',
            location: { layer: duplicateNames[0] },
        });
    }
    if (emptyLayerCount > 0) {
        diagnostics.push({
            code: 'PSD_EMPTY_LAYER',
            severity: 'warning',
            message: `Found ${emptyLayerCount} empty layer(s) with zero pixel bounds.`,
            suggestion: 'Delete unused blank layers before importing into Live2D Cubism.',
        });
    }
    if (hiddenLayerCount > 0) {
        diagnostics.push({
            code: 'PSD_HIDDEN_LAYER',
            severity: 'info',
            message: `Found ${hiddenLayerCount} hidden layer(s) (invisible flag set).`,
            suggestion: 'Keep hidden sketch/reference layers removed or move them into a separate ref file.',
        });
    }
    if (defaultNameCount > 0) {
        diagnostics.push({
            code: 'PSD_DEFAULT_LAYER_NAMES',
            severity: 'warning',
            message: `Found ${defaultNameCount} generic layer name(s) (e.g., "Layer 1" / "图层 1").`,
            suggestion: 'Use clear EN/ZH/JA part names so riggers can map deformers immediately.',
        });
    }
    // Live2D rigging taxonomy coverage
    const matchedSet = new Set();
    for (const l of psd.layers) {
        if (l.dividerType === 0) {
            for (const p of l.matchedParts)
                matchedSet.add(p);
        }
        else if (l.dividerType === 1 || l.dividerType === 2) {
            // Also allow folder group name to hint parts if drawable inside isn't prefixed
            for (const p of classifyLayerName(l.name))
                matchedSet.add(p);
        }
    }
    const requiredRules = LIVE2D_TAXONOMY.filter((r) => r.tier === 'required');
    const recommendedRules = LIVE2D_TAXONOMY.filter((r) => r.tier === 'recommended');
    const missingRequired = requiredRules.filter((r) => !matchedSet.has(r.id)).map((r) => r.label);
    const missingRecommended = recommendedRules.filter((r) => !matchedSet.has(r.id)).map((r) => r.label);
    const matchedLabels = LIVE2D_TAXONOMY.filter((r) => matchedSet.has(r.id)).map((r) => r.label);
    if (missingRequired.length > 0) {
        diagnostics.push({
            code: 'PSD_MISSING_REQUIRED_PARTS',
            severity: missingRequired.length >= 2 || drawableLayers.length === 0 ? 'error' : 'warning',
            message: `Missing ${missingRequired.length}/${requiredRules.length} core Live2D rigging part(s): ${missingRequired.join(', ')}.`,
            suggestion: 'Separate and clearly name required parts (Face, Eyes, Iris, Brow, Mouth, Hair Front, Hair Back, Body).',
        });
    }
    if (missingRecommended.length > 0) {
        diagnostics.push({
            code: 'PSD_MISSING_RECOMMENDED_PARTS',
            severity: 'info',
            message: `Optional/recommended part(s) not detected: ${missingRecommended.join(', ')}.`,
            suggestion: 'Add separate Clothes, Neck, and Ears layers if those elements need independent physics/parallax.',
        });
    }
    // Score calculation
    const reqCoverage = (requiredRules.length - missingRequired.length) / Math.max(1, requiredRules.length);
    const recCoverage = (recommendedRules.length - missingRecommended.length) / Math.max(1, recommendedRules.length);
    const geomScore = drawableLayers.length === 0 ? 0 : Math.min(1, 0.2 + 0.65 * reqCoverage + 0.15 * recCoverage);
    let ruleScore = 1;
    if (psd.colorModeCode !== 3)
        ruleScore -= 0.45;
    if (psd.depth !== 8)
        ruleScore -= 0.2;
    if (psd.width > 8192 || psd.height > 8192)
        ruleScore -= 0.15;
    if (psd.truncated)
        ruleScore -= 0.35;
    let editScore = 1;
    editScore -= Math.min(0.25, duplicateNames.length * 0.08);
    editScore -= Math.min(0.2, defaultNameCount * 0.05);
    editScore -= Math.min(0.15, emptyLayerCount * 0.05);
    const degenPenalty = (drawableLayers.length === 0 ? 1 : 0) +
        Math.min(0.4, (emptyLayerCount / Math.max(1, drawableLayers.length)) * 0.6) +
        (missingRequired.length >= 4 ? 0.25 : 0);
    const metrics = buildMetrics(true, geomScore, ruleScore, editScore, degenPenalty, {
        width_px: psd.width,
        height_px: psd.height,
        bit_depth: psd.depth,
        color_mode: psd.colorModeName,
        layer_count: drawableLayers.length,
        folder_count: psd.layers.filter((l) => l.dividerType === 1 || l.dividerType === 2).length,
        missing_required_count: missingRequired.length,
        duplicate_name_count: duplicateNames.length,
        empty_layer_count: emptyLayerCount,
        hidden_layer_count: hiddenLayerCount,
    });
    const { readiness_score, passed } = computeReadiness(metrics, diagnostics);
    const previewSvg = renderPsdPreviewSvg(psd, missingRequired, readiness_score);
    const errCount = diagnostics.filter((d) => d.severity === 'error').length;
    const warnCount = diagnostics.filter((d) => d.severity === 'warning').length;
    const summary = passed
        ? `Live2D rig-ready (${readiness_score}/100): ${psd.width}×${psd.height} px ${psd.depth}-bit ${psd.colorModeName}, ${drawableLayers.length} layers, ${matchedLabels.length} taxonomy parts matched.`
        : `Not rig-ready (${readiness_score}/100): ${errCount} error(s), ${warnCount} warning(s)${missingRequired.length ? ` — missing ${missingRequired.join(', ')}` : ''}.`;
    return {
        track_id: 'B11',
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
            format: psd.version === 2 ? 'adobe-psb' : 'adobe-psd',
            width_px: psd.width,
            height_px: psd.height,
            bit_depth: psd.depth,
            color_mode: psd.colorModeName,
            channels: psd.channels,
            layer_count: drawableLayers.length,
            folder_count: psd.layers.filter((l) => l.dividerType === 1 || l.dividerType === 2).length,
            matched_parts: matchedLabels,
            missing_parts: missingRequired,
            duplicate_names: duplicateNames,
        },
    };
}
function getPartColor(parts) {
    if (parts.length === 0)
        return '#64748b';
    const rule = LIVE2D_TAXONOMY.find((r) => r.id === parts[0]);
    return rule ? rule.color : '#64748b';
}
function renderPsdPreviewSvg(psd, missingRequired, readiness) {
    const vw = 760;
    const vh = 500;
    const footerH = 38;
    const panelTop = 44;
    const panelH = vh - panelTop - footerH - 16;
    // Left panel: wireframe canvas bboxes
    const leftX = 20;
    const leftW = 300;
    const cw = Math.max(1, psd.width);
    const ch = Math.max(1, psd.height);
    const scale = Math.min((leftW - 24) / cw, (panelH - 24) / ch);
    const boxW = cw * scale;
    const boxH = ch * scale;
    const ox = leftX + (leftW - boxW) / 2;
    const oy = panelTop + (panelH - boxH) / 2;
    const wireRects = [];
    for (const l of psd.layers) {
        if (l.dividerType !== 0 || l.width <= 0 || l.height <= 0)
            continue;
        const rx = ox + l.left * scale;
        const ry = oy + l.top * scale;
        const rw = Math.max(2, l.width * scale);
        const rh = Math.max(2, l.height * scale);
        const col = getPartColor(l.matchedParts);
        const dash = l.visible ? '' : ' stroke-dasharray="3 2"';
        wireRects.push(`<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${col}" fill-opacity="${l.visible ? '0.14' : '0.04'}" stroke="${col}" stroke-width="1.2"${dash}/>`);
    }
    // Right panel: hierarchical layer tree (top-to-bottom display order)
    const treeX = 340;
    const treeW = vw - treeX - 20;
    const displayLayers = [...psd.layers].reverse().filter((l) => l.dividerType !== 3);
    const maxRows = 16;
    const rowH = 22;
    const treeRows = [];
    let rowY = panelTop + 18;
    for (const l of displayLayers.slice(0, maxRows)) {
        const indent = Math.min(4, l.depth) * 14;
        const isFolder = l.dividerType === 1 || l.dividerType === 2;
        const col = isFolder ? '#cbd5e1' : getPartColor(l.matchedParts);
        const prefix = isFolder ? '▾ ' : l.visible ? '● ' : '○ ';
        const label = l.name.length > 26 ? l.name.slice(0, 25) + '…' : l.name;
        const tag = l.matchedParts[0] ? `[${l.matchedParts[0]}]` : l.width === 0 && !isFolder ? '[EMPTY]' : '';
        const tagColor = l.width === 0 && !isFolder ? '#f59e0b' : col;
        treeRows.push(`<text x="${treeX + 12 + indent}" y="${rowY}" fill="${l.visible ? '#e2e8f0' : '#64748b'}" font-family="ui-monospace, monospace" font-size="10.5">${escapeXml(prefix + label)}</text>`, tag
            ? `<text x="${treeX + treeW - 12}" y="${rowY}" text-anchor="end" fill="${tagColor}" font-family="ui-monospace, monospace" font-size="9.5">${escapeXml(tag)}</text>`
            : '');
        rowY += rowH;
    }
    if (displayLayers.length > maxRows) {
        treeRows.push(`<text x="${treeX + 12}" y="${rowY}" fill="#64748b" font-family="ui-monospace, monospace" font-size="9.5">+ ${displayLayers.length - maxRows} more layer(s)</text>`);
    }
    const missingBar = missingRequired.length > 0
        ? `<text x="${treeX + 12}" y="${panelTop + panelH - 12}" fill="#f87171" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10">Missing: ${escapeXml(missingRequired.join(', '))}</text>`
        : `<text x="${treeX + 12}" y="${panelTop + panelH - 12}" fill="#34d399" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10">All 8 core Live2D rigging categories detected</text>`;
    const badgeColor = readiness >= 70 ? '#10b981' : '#ef4444';
    const modeColor = psd.colorModeCode === 3 ? '#94a3b8' : '#ef4444';
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${vw}" height="${vh}" role="img" aria-label="Live2D PSD Layer Taxonomy Preview">
  <rect width="${vw}" height="${vh}" rx="12" fill="#0b1120"/>
  <text x="22" y="28" fill="#e2e8f0" font-family="ui-sans-serif, system-ui, sans-serif" font-size="12" font-weight="600">Canvas BBox Wireframe</text>
  <text x="${treeX}" y="28" fill="#e2e8f0" font-family="ui-sans-serif, system-ui, sans-serif" font-size="12" font-weight="600">Layer Tree &amp; Rigging Taxonomy</text>
  <rect x="${leftX}" y="${panelTop}" width="${leftW}" height="${panelH}" rx="8" fill="#0f172a" stroke="#1e293b"/>
  <rect x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" fill="#111827" stroke="#334155" stroke-dasharray="4 3"/>
  <g>${wireRects.join('')}</g>
  <rect x="${treeX}" y="${panelTop}" width="${treeW}" height="${panelH}" rx="8" fill="#0f172a" stroke="#1e293b"/>
  <g>${treeRows.join('')}</g>
  ${missingBar}
  <rect x="16" y="${vh - footerH - 2}" width="${vw - 32}" height="28" rx="6" fill="#111827"/>
  <text x="28" y="${vh - 20}" fill="${modeColor}" font-family="ui-monospace, monospace" font-size="10.5">${escapeXml(`${psd.width}×${psd.height}px | ${psd.depth}-bit | ${psd.colorModeName} | ${psd.layers.filter((l) => l.dividerType === 0).length} art layers`)}</text>
  <text x="${vw - 28}" y="${vh - 20}" text-anchor="end" fill="${badgeColor}" font-family="ui-monospace, monospace" font-size="10.5" font-weight="bold">SCORE ${readiness}/100</text>
</svg>`;
    return sanitizePreviewSvg(rawSvg);
}
//# sourceMappingURL=live2d-psd.js.map
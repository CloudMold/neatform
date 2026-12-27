import { DEFAULT_MAX_FILE_BYTES, decodeLatin1, escapeXml, sanitizePreviewSvg, validateFileSize, validateMagicBytes, } from './security.js';
import { VERIFIER_VERSION, buildMetrics, computeReadiness, round2, } from './types.js';
/**
 * Decodes a single 3-byte Tajima .dst record into delta X/Y (in 0.1mm units) and command type.
 */
export function decodeDstRecord(b0, b1, b2) {
    if (b2 === 0xf3 && b0 === 0x00 && b1 === 0x00) {
        return { dx: 0, dy: 0, command: 'end' };
    }
    if ((b2 & 0xf3) === 0xf3 && b0 === 0x00 && b1 === 0x00) {
        return { dx: 0, dy: 0, command: 'end' };
    }
    let dx = 0;
    let dy = 0;
    // Byte 0 bit weights
    if (b0 & 0x01)
        dx += 1;
    if (b0 & 0x02)
        dx -= 1;
    if (b0 & 0x04)
        dx += 9;
    if (b0 & 0x08)
        dx -= 9;
    if (b0 & 0x10)
        dy -= 9;
    if (b0 & 0x20)
        dy += 9;
    if (b0 & 0x40)
        dy -= 1;
    if (b0 & 0x80)
        dy += 1;
    // Byte 1 bit weights
    if (b1 & 0x01)
        dx += 3;
    if (b1 & 0x02)
        dx -= 3;
    if (b1 & 0x04)
        dx += 27;
    if (b1 & 0x08)
        dx -= 27;
    if (b1 & 0x10)
        dy -= 27;
    if (b1 & 0x20)
        dy += 27;
    if (b1 & 0x40)
        dy -= 3;
    if (b1 & 0x80)
        dy += 3;
    // Byte 2 bit weights
    if (b2 & 0x04)
        dx += 81;
    if (b2 & 0x08)
        dx -= 81;
    if (b2 & 0x10)
        dy -= 81;
    if (b2 & 0x20)
        dy += 81;
    let command = 'stitch';
    if ((b2 & 0xc3) === 0xc3) {
        command = 'color_change';
    }
    else if ((b2 & 0x80) !== 0 && (b2 & 0x40) === 0) {
        command = 'jump';
    }
    else if ((b2 & 0x40) !== 0 && (b2 & 0x80) === 0) {
        command = 'sequin';
    }
    return { dx, dy, command };
}
function toBalancedTernary(n) {
    let v = Math.max(-121, Math.min(121, Math.round(n)));
    const digits = [0, 0, 0, 0, 0];
    for (let i = 0; i < 5; i++) {
        let rem = ((v % 3) + 3) % 3;
        if (rem === 2)
            rem = -1;
        digits[i] = rem;
        v = (v - rem) / 3;
    }
    return digits;
}
/**
 * Encodes delta X/Y (in 0.1mm units, clamped to [-121, 121]) and command into a 3-byte Tajima .dst record.
 */
export function encodeDstRecord(dxUnits, dyUnits, command = 'stitch') {
    if (command === 'end') {
        return [0x00, 0x00, 0xf3];
    }
    const [x1, x3, x9, x27, x81] = toBalancedTernary(dxUnits);
    const [y1, y3, y9, y27, y81] = toBalancedTernary(dyUnits);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0x03;
    if (x1 === 1)
        b0 |= 0x01;
    if (x1 === -1)
        b0 |= 0x02;
    if (x9 === 1)
        b0 |= 0x04;
    if (x9 === -1)
        b0 |= 0x08;
    if (y9 === -1)
        b0 |= 0x10;
    if (y9 === 1)
        b0 |= 0x20;
    if (y1 === -1)
        b0 |= 0x40;
    if (y1 === 1)
        b0 |= 0x80;
    if (x3 === 1)
        b1 |= 0x01;
    if (x3 === -1)
        b1 |= 0x02;
    if (x27 === 1)
        b1 |= 0x04;
    if (x27 === -1)
        b1 |= 0x08;
    if (y27 === -1)
        b1 |= 0x10;
    if (y27 === 1)
        b1 |= 0x20;
    if (y3 === -1)
        b1 |= 0x40;
    if (y3 === 1)
        b1 |= 0x80;
    if (x81 === 1)
        b2 |= 0x04;
    if (x81 === -1)
        b2 |= 0x08;
    if (y81 === -1)
        b2 |= 0x10;
    if (y81 === 1)
        b2 |= 0x20;
    if (command === 'jump')
        b2 |= 0x80;
    else if (command === 'color_change')
        b2 |= 0xc0;
    else if (command === 'sequin')
        b2 |= 0x40;
    return [b0, b1, b2];
}
export function parseDstHeader(headerBytes) {
    const ascii = decodeLatin1(headerBytes.subarray(0, 512));
    const rawTags = {};
    const lines = ascii.split(/\r\n|\r|\n/);
    for (const line of lines) {
        const colon = line.indexOf(':');
        if (colon <= 0)
            continue;
        const key = line.slice(0, colon).trim().toUpperCase();
        const val = line.slice(colon + 1).trim();
        if (key)
            rawTags[key] = val;
    }
    const parseIntTag = (k) => {
        const v = rawTags[k];
        if (v === undefined || v === '')
            return undefined;
        const parsed = parseInt(v.replace(/^[+]/, ''), 10);
        return Number.isFinite(parsed) ? parsed : undefined;
    };
    return {
        label: rawTags['LA'] ?? '',
        stitchCount: parseIntTag('ST'),
        colorChanges: parseIntTag('CO'),
        plusX: parseIntTag('+X'),
        minusX: parseIntTag('-X'),
        plusY: parseIntTag('+Y'),
        minusY: parseIntTag('-Y'),
        ax: parseIntTag('AX'),
        ay: parseIntTag('AY'),
        mx: parseIntTag('MX'),
        my: parseIntTag('MY'),
        pd: rawTags['PD'],
        rawTags,
    };
}
const THREAD_PALETTE = [
    '#38bdf8',
    '#a78bfa',
    '#34d399',
    '#fbbf24',
    '#f472b6',
    '#fb923c',
    '#e2e8f0',
    '#2dd4bf',
];
function rejectResult(fileName, size, code, message, suggestion) {
    const diagnostics = [{ code, severity: 'error', message, suggestion }];
    const metrics = buildMetrics(false, 0, 0, 0, 1);
    return {
        track_id: 'B04',
        verifier_version: VERIFIER_VERSION,
        file_name: fileName,
        file_size_bytes: size,
        readiness_score: 0,
        passed: false,
        summary: message,
        metrics,
        diagnostics,
        metadata: { format: 'tajima-dst' },
    };
}
export function verifyEmbroideryDst(fileName, bytes, options = {}) {
    const sizeCheck = validateFileSize(bytes, options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_BYTES);
    if (!sizeCheck.ok) {
        return rejectResult(fileName, bytes.byteLength, sizeCheck.code, sizeCheck.message, sizeCheck.suggestion);
    }
    const magicCheck = validateMagicBytes('B04', fileName, bytes);
    if (!magicCheck.ok) {
        return rejectResult(fileName, bytes.byteLength, magicCheck.code, magicCheck.message, magicCheck.suggestion);
    }
    const header = parseDstHeader(bytes);
    const body = bytes.subarray(512);
    const diagnostics = [];
    if (body.length < 3) {
        return rejectResult(fileName, bytes.byteLength, 'DST_EMPTY_FILE', 'File contains a header but no stitch records.', 'Re-export the design with digitized stitch blocks enabled.');
    }
    const trailingBytes = body.length % 3;
    if (trailingBytes !== 0) {
        diagnostics.push({
            code: 'DST_TRUNCATED_RECORD',
            severity: 'warning',
            message: `Stitch stream ends with ${trailingBytes} trailing byte(s) (not a multiple of 3).`,
            suggestion: 'File transfer may have been truncated; re-export from your digitizer.',
        });
    }
    // Decode stitch records
    const records = [];
    let xUnits = 0;
    let yUnits = 0;
    let sawEnd = false;
    let normalStitches = 0;
    let jumpRecords = 0;
    let colorChanges = 0;
    let minX = 0;
    let maxX = 0;
    let minY = 0;
    let maxY = 0;
    let hasDrawnPoint = false;
    const limit = body.length - trailingBytes;
    for (let i = 0; i < limit; i += 3) {
        const b0 = body[i];
        const b1 = body[i + 1];
        const b2 = body[i + 2];
        const { dx, dy, command } = decodeDstRecord(b0, b1, b2);
        if (command === 'end') {
            sawEnd = true;
            break;
        }
        xUnits += dx;
        yUnits += dy;
        records.push({ dxUnits: dx, dyUnits: dy, command, xUnits, yUnits, byteOffset: 512 + i });
        if (command === 'stitch') {
            normalStitches++;
            if (!hasDrawnPoint) {
                minX = xUnits;
                maxX = xUnits;
                minY = yUnits;
                maxY = yUnits;
                hasDrawnPoint = true;
            }
            else {
                if (xUnits < minX)
                    minX = xUnits;
                if (xUnits > maxX)
                    maxX = xUnits;
                if (yUnits < minY)
                    minY = yUnits;
                if (yUnits > maxY)
                    maxY = yUnits;
            }
        }
        else if (command === 'jump') {
            jumpRecords++;
        }
        else if (command === 'color_change') {
            colorChanges++;
        }
    }
    if (normalStitches === 0) {
        return rejectResult(fileName, bytes.byteLength, 'DST_EMPTY_FILE', 'No normal needle-drop stitch records found in .dst file.', 'Check that stitch layers are visible and not hidden/jump-only before exporting.');
    }
    if (!sawEnd) {
        diagnostics.push({
            code: 'DST_MISSING_END_MARKER',
            severity: 'warning',
            message: 'Missing standard Tajima END record (0x00 0x00 0xF3).',
            suggestion: 'Ensure the file was not cut off mid-stream; re-save in Tajima .dst format.',
        });
    }
    // Missing header statistics check
    const missingTags = [];
    if (header.stitchCount === undefined)
        missingTags.push('ST');
    if (header.colorChanges === undefined)
        missingTags.push('CO');
    if (header.plusX === undefined || header.minusX === undefined || header.plusY === undefined || header.minusY === undefined) {
        missingTags.push('extents(+X/-X/+Y/-Y)');
    }
    if (missingTags.length > 0) {
        diagnostics.push({
            code: 'DST_HEADER_MISSING_STATS',
            severity: 'warning',
            message: `512-byte header is missing metadata tag(s): ${missingTags.join(', ')}.`,
            suggestion: 'Re-export from a standard digitizer to populate stitch counts and hoop extents.',
        });
    }
    else if (header.stitchCount !== undefined) {
        const decodedTotal = records.length;
        const diff = Math.abs(header.stitchCount - decodedTotal);
        const diffStitch = Math.abs(header.stitchCount - normalStitches);
        if (Math.min(diff, diffStitch) > Math.max(5, decodedTotal * 0.05)) {
            diagnostics.push({
                code: 'DST_HEADER_MISMATCH',
                severity: 'warning',
                message: `Header declares ST:${header.stitchCount}, but stream contains ${normalStitches} stitches (${decodedTotal} records).`,
                suggestion: 'Re-save the .dst file so machine stitch estimators match the actual needle path.',
            });
        }
    }
    // Analyze stitch geometry defects
    // Cell size 0.3 mm = 3 Tajima units
    const densityCells = new Map();
    const birdnestMarkers = [];
    const longJumpMarkers = [];
    const microStitchMarkers = [];
    let microStitchCount = 0;
    let zeroLengthCount = 0;
    let longStitchCount = 0;
    let longJumpCount = 0;
    let maxJumpMm = 0;
    let maxStitchMm = 0;
    let prevX = 0;
    let prevY = 0;
    let jumpAccumActive = false;
    let jumpStartX = 0;
    let jumpStartY = 0;
    for (const rec of records) {
        const stepMm = Math.hypot(rec.dxUnits, rec.dyUnits) * 0.1;
        if (rec.command === 'jump') {
            if (!jumpAccumActive) {
                jumpAccumActive = true;
                jumpStartX = prevX;
                jumpStartY = prevY;
            }
            if (stepMm > maxJumpMm)
                maxJumpMm = stepMm;
            prevX = rec.xUnits;
            prevY = rec.yUnits;
            continue;
        }
        if (jumpAccumActive) {
            const totalJumpMm = Math.hypot(prevX - jumpStartX, prevY - jumpStartY) * 0.1;
            if (totalJumpMm > maxJumpMm)
                maxJumpMm = totalJumpMm;
            if (totalJumpMm > 12.1) {
                longJumpCount++;
                if (longJumpMarkers.length < 40) {
                    longJumpMarkers.push({
                        x1Mm: jumpStartX * 0.1,
                        y1Mm: jumpStartY * 0.1,
                        x2Mm: prevX * 0.1,
                        y2Mm: prevY * 0.1,
                        distMm: totalJumpMm,
                    });
                }
            }
            jumpAccumActive = false;
        }
        if (rec.command === 'stitch') {
            if (stepMm > maxStitchMm)
                maxStitchMm = stepMm;
            if (rec.dxUnits === 0 && rec.dyUnits === 0) {
                zeroLengthCount++;
            }
            else if (stepMm < 0.2) {
                microStitchCount++;
                if (microStitchMarkers.length < 40) {
                    microStitchMarkers.push({ xMm: rec.xUnits * 0.1, yMm: rec.yUnits * 0.1 });
                }
            }
            else if (stepMm > 12.1) {
                longStitchCount++;
            }
            const cx = Math.floor(rec.xUnits / 3);
            const cy = Math.floor(rec.yUnits / 3);
            const key = `${cx},${cy}`;
            const existing = densityCells.get(key);
            if (existing) {
                existing.count += 1;
            }
            else {
                densityCells.set(key, { count: 1, xUnits: (cx + 0.5) * 3, yUnits: (cy + 0.5) * 3 });
            }
        }
        prevX = rec.xUnits;
        prevY = rec.yUnits;
    }
    // Trailing jump chain
    if (jumpAccumActive) {
        const totalJumpMm = Math.hypot(prevX - jumpStartX, prevY - jumpStartY) * 0.1;
        if (totalJumpMm > maxJumpMm)
            maxJumpMm = totalJumpMm;
        if (totalJumpMm > 12.1) {
            longJumpCount++;
            if (longJumpMarkers.length < 40) {
                longJumpMarkers.push({
                    x1Mm: jumpStartX * 0.1,
                    y1Mm: jumpStartY * 0.1,
                    x2Mm: prevX * 0.1,
                    y2Mm: prevY * 0.1,
                    distMm: totalJumpMm,
                });
            }
        }
    }
    // Bird-nest clustering analysis (<0.3mm cell)
    let birdnestCells = 0;
    let denseWarningCells = 0;
    let peakCellCount = 0;
    for (const cell of densityCells.values()) {
        if (cell.count > peakCellCount)
            peakCellCount = cell.count;
        if (cell.count >= 6) {
            birdnestCells++;
            if (birdnestMarkers.length < 40) {
                birdnestMarkers.push({ xMm: cell.xUnits * 0.1, yMm: cell.yUnits * 0.1, count: cell.count });
            }
        }
        else if (cell.count >= 4) {
            denseWarningCells++;
        }
    }
    if (birdnestCells > 0) {
        const top = birdnestMarkers[0];
        diagnostics.push({
            code: 'DST_BIRDNEST_DENSITY',
            severity: 'error',
            message: `Detected ${birdnestCells} bird-nest cell(s) (<0.3 mm) with up to ${peakCellCount} stacked needle penetrations.`,
            suggestion: 'Increase satin/fill spacing, remove overlapping underlay passes, or filter duplicate stitches.',
            location: { x: round2(top.xMm), y: round2(top.yMm) },
        });
    }
    else if (denseWarningCells > 0) {
        diagnostics.push({
            code: 'DST_DENSE_CLUSTER',
            severity: 'warning',
            message: `Detected ${denseWarningCells} tight stitch cluster(s) with 4–5 penetrations inside 0.3 mm.`,
            suggestion: 'Check small lettering corners and lock-stitch density to avoid puckering.',
        });
    }
    if (longJumpCount > 0) {
        const first = longJumpMarkers[0];
        diagnostics.push({
            code: 'DST_LONG_JUMP',
            severity: longJumpCount >= 3 || maxJumpMm > 25 ? 'error' : 'warning',
            message: `Found ${longJumpCount} jump travel(s) exceeding 12.1 mm (max ${round2(maxJumpMm)} mm).`,
            suggestion: 'Insert explicit trim commands or re-sequence color blocks to minimize un-trimmed thread jumps.',
            location: { x: round2(first.x2Mm), y: round2(first.y2Mm) },
        });
    }
    if (longStitchCount > 0) {
        diagnostics.push({
            code: 'DST_LONG_STITCH',
            severity: 'warning',
            message: `Found ${longStitchCount} single normal stitch(es) longer than 12.1 mm (max ${round2(maxStitchMm)} mm).`,
            suggestion: 'Split long floats into auto-split satin stitches or jumps to prevent snagging.',
        });
    }
    if (microStitchCount > 0) {
        const ratio = microStitchCount / Math.max(1, normalStitches);
        diagnostics.push({
            code: 'DST_MICRO_STITCH',
            severity: microStitchCount >= 5 || ratio > 0.03 ? 'error' : 'warning',
            message: `Found ${microStitchCount} micro-stitch(es) shorter than 0.2 mm (${(ratio * 100).toFixed(1)}% of stitches).`,
            suggestion: 'Apply a minimum stitch filter (>= 0.3 mm) to reduce thread breaks and needle deflection.',
            location: microStitchMarkers[0]
                ? { x: round2(microStitchMarkers[0].xMm), y: round2(microStitchMarkers[0].yMm) }
                : undefined,
        });
    }
    if (zeroLengthCount > 0) {
        diagnostics.push({
            code: 'DST_ZERO_LENGTH_STITCH',
            severity: zeroLengthCount >= 3 ? 'warning' : 'info',
            message: `Found ${zeroLengthCount} zero-length needle drop(s) (dx=0, dy=0).`,
            suggestion: 'Strip redundant stationary drops except intentional tie-in/tie-off lock stitches.',
        });
    }
    if (normalStitches > 150000) {
        diagnostics.push({
            code: 'DST_EXCESSIVE_STITCHES',
            severity: 'error',
            message: `Stitch count ${normalStitches.toLocaleString()} exceeds commercial run guard (150,000).`,
            suggestion: 'Split into multi-hoop segments or reduce fill density.',
        });
    }
    else if (normalStitches > 50000) {
        diagnostics.push({
            code: 'DST_EXCESSIVE_STITCHES',
            severity: 'warning',
            message: `High stitch count (${normalStitches.toLocaleString()}) may exceed standard production cycle time.`,
            suggestion: 'Review fill density and underlay layers for optimization.',
        });
    }
    const widthMm = round2((maxX - minX) * 0.1);
    const heightMm = round2((maxY - minY) * 0.1);
    if (widthMm > 400 || heightMm > 400) {
        diagnostics.push({
            code: 'DST_OVERSIZE_DESIGN',
            severity: 'warning',
            message: `Design dimensions (${widthMm} × ${heightMm} mm) exceed a standard 400 × 400 mm embroidery hoop.`,
            suggestion: 'Scale down or split for multi-hoop registration.',
        });
    }
    // Score calculation
    const geomPenalty = Math.min(0.65, birdnestCells * 0.18 + denseWarningCells * 0.04) +
        Math.min(0.35, longJumpCount * 0.08) +
        Math.min(0.2, longStitchCount * 0.05);
    const rulePenalty = (microStitchCount >= 5 ? 0.35 : microStitchCount * 0.05) +
        (longJumpCount >= 3 || maxJumpMm > 25 ? 0.3 : longJumpCount * 0.08) +
        (normalStitches > 150000 ? 0.35 : normalStitches > 50000 ? 0.12 : 0) +
        (widthMm > 400 || heightMm > 400 ? 0.15 : 0);
    const editPenalty = (missingTags.length > 0 ? 0.15 : 0) +
        (!sawEnd ? 0.12 : 0) +
        (trailingBytes > 0 ? 0.1 : 0) +
        (diagnostics.some((d) => d.code === 'DST_HEADER_MISMATCH') ? 0.12 : 0);
    const degenPenalty = Math.min(0.7, birdnestCells * 0.12 +
        Math.min(0.25, (microStitchCount / Math.max(1, normalStitches)) * 2.5) +
        Math.min(0.15, zeroLengthCount * 0.02));
    const metrics = buildMetrics(true, 1 - geomPenalty, 1 - rulePenalty, 1 - editPenalty, degenPenalty, {
        stitch_count: normalStitches,
        jump_count: jumpRecords,
        color_change_count: colorChanges,
        birdnest_cells: birdnestCells,
        long_jump_count: longJumpCount,
        micro_stitch_count: microStitchCount,
        width_mm: widthMm,
        height_mm: heightMm,
        peak_cell_hits: peakCellCount,
        max_jump_mm: round2(maxJumpMm),
    });
    const { readiness_score, passed } = computeReadiness(metrics, diagnostics);
    const previewSvg = renderDstPreviewSvg(records, minX * 0.1, maxX * 0.1, minY * 0.1, maxY * 0.1, birdnestMarkers, longJumpMarkers, microStitchMarkers, {
        label: header.label || fileName,
        stitches: normalStitches,
        colors: colorChanges + 1,
        widthMm,
        heightMm,
        readiness: readiness_score,
    });
    const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
    const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
    const summary = passed
        ? `Passed preflight (${readiness_score}/100): ${normalStitches.toLocaleString()} stitches, ${colorChanges + 1} color stop(s), ${widthMm}×${heightMm} mm.`
        : `Found ${errorCount} error(s) and ${warningCount} warning(s) (${readiness_score}/100): inspect bird-nest density, jumps, or micro-stitches.`;
    return {
        track_id: 'B04',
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
            format: 'tajima-dst',
            design_label: header.label || '(unnamed)',
            stitch_count: normalStitches,
            jump_count: jumpRecords,
            color_stops: colorChanges + 1,
            width_mm: widthMm,
            height_mm: heightMm,
            header_st: header.stitchCount ?? -1,
            saw_end_marker: sawEnd,
            birdnest_cells: birdnestCells,
            long_jump_count: longJumpCount,
            micro_stitch_count: microStitchCount,
        },
    };
}
function renderDstPreviewSvg(records, minXMm, maxXMm, minYMm, maxYMm, birdnests, longJumps, microStitches, info) {
    const vw = 760;
    const vh = 520;
    const pad = 48;
    const footerH = 40;
    const drawW = vw - pad * 2;
    const drawH = vh - pad * 2 - footerH;
    const spanX = Math.max(10, maxXMm - minXMm);
    const spanY = Math.max(10, maxYMm - minYMm);
    const scale = Math.min(drawW / spanX, drawH / spanY);
    const cx = (minXMm + maxXMm) / 2;
    const cy = (minYMm + maxYMm) / 2;
    const mapX = (x) => vw / 2 + (x - cx) * scale;
    // Tajima Y points UP; SVG Y points DOWN
    const mapY = (y) => pad + drawH / 2 - (y - cy) * scale;
    const pathChunks = [];
    const jumpChunks = [];
    let currentColor = 0;
    let currentPath = [];
    let lastX = 0;
    let lastY = 0;
    let penDown = false;
    const stride = Math.max(1, Math.ceil(records.length / 12000));
    const flushPath = () => {
        if (currentPath.length > 1) {
            const color = THREAD_PALETTE[currentColor % THREAD_PALETTE.length];
            pathChunks.push(`<path d="${currentPath.join(' ')}" fill="none" stroke="${color}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.92"/>`);
        }
        currentPath = [];
    };
    for (let i = 0; i < records.length; i += stride) {
        const rec = records[i];
        const xMm = rec.xUnits * 0.1;
        const yMm = rec.yUnits * 0.1;
        const sx = mapX(xMm).toFixed(1);
        const sy = mapY(yMm).toFixed(1);
        if (rec.command === 'color_change') {
            flushPath();
            currentColor++;
            penDown = false;
        }
        else if (rec.command === 'jump') {
            flushPath();
            if (jumpChunks.length < 300) {
                jumpChunks.push(`<line x1="${mapX(lastX).toFixed(1)}" y1="${mapY(lastY).toFixed(1)}" x2="${sx}" y2="${sy}" stroke="#64748b" stroke-width="0.9" stroke-dasharray="3 3" stroke-opacity="0.65"/>`);
            }
            penDown = false;
        }
        else if (rec.command === 'stitch') {
            if (!penDown) {
                currentPath.push(`M${sx} ${sy}`);
                penDown = true;
            }
            else {
                currentPath.push(`L${sx} ${sy}`);
            }
        }
        lastX = xMm;
        lastY = yMm;
    }
    flushPath();
    const markerParts = [];
    for (const lj of longJumps.slice(0, 20)) {
        markerParts.push(`<line x1="${mapX(lj.x1Mm).toFixed(1)}" y1="${mapY(lj.y1Mm).toFixed(1)}" x2="${mapX(lj.x2Mm).toFixed(1)}" y2="${mapY(lj.y2Mm).toFixed(1)}" stroke="#f97316" stroke-width="2" stroke-dasharray="5 3" stroke-opacity="0.95"/>`);
    }
    for (const ms of microStitches.slice(0, 20)) {
        markerParts.push(`<circle cx="${mapX(ms.xMm).toFixed(1)}" cy="${mapY(ms.yMm).toFixed(1)}" r="4" fill="none" stroke="#eab308" stroke-width="1.3"/>`);
    }
    for (const bn of birdnests.slice(0, 20)) {
        const bx = mapX(bn.xMm).toFixed(1);
        const by = mapY(bn.yMm).toFixed(1);
        markerParts.push(`<circle cx="${bx}" cy="${by}" r="14" fill="#ef4444" fill-opacity="0.16" stroke="#ef4444" stroke-width="2"/>`, `<circle cx="${bx}" cy="${by}" r="4" fill="#ef4444"/>`);
    }
    const badgeColor = info.readiness >= 70 ? '#10b981' : '#ef4444';
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${vw}" height="${vh}" role="img" aria-label="DST Stitch Preview">
  <rect width="${vw}" height="${vh}" rx="12" fill="#0b1120"/>
  <rect x="16" y="16" width="${vw - 32}" height="${vh - 32 - footerH}" rx="8" fill="#0f172a" stroke="#1e293b" stroke-width="1"/>
  <g>${jumpChunks.join('')}</g>
  <g>${pathChunks.join('')}</g>
  <g>${markerParts.join('')}</g>
  <rect x="16" y="${vh - footerH - 4}" width="${vw - 32}" height="32" rx="6" fill="#111827"/>
  <text x="28" y="${vh - 23}" fill="#e2e8f0" font-family="ui-monospace, SFMono-Regular, monospace" font-size="11">${escapeXml(info.label.slice(0, 28))} | ${info.stitches.toLocaleString()} st | ${info.colors} clr | ${info.widthMm}x${info.heightMm} mm</text>
  <text x="${vw - 28}" y="${vh - 23}" text-anchor="end" fill="${badgeColor}" font-family="ui-monospace, SFMono-Regular, monospace" font-size="11" font-weight="bold">SCORE ${info.readiness}/100</text>
  <g font-family="ui-sans-serif, system-ui, sans-serif" font-size="10" fill="#94a3b8">
    <circle cx="34" cy="34" r="4" fill="#ef4444"/><text x="44" y="38">Bird-nest (&lt;0.3mm)</text>
    <line x1="158" y1="34" x2="176" y2="34" stroke="#f97316" stroke-width="2" stroke-dasharray="4 2"/><text x="182" y="38">Long jump (&gt;12.1mm)</text>
    <circle cx="310" cy="34" r="3.5" fill="none" stroke="#eab308" stroke-width="1.3"/><text x="319" y="38">Micro-stitch (&lt;0.2mm)</text>
  </g>
</svg>`;
    return sanitizePreviewSvg(rawSvg);
}
//# sourceMappingURL=embroidery-dst.js.map
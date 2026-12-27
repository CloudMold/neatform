import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { autoRepairFile } from '../src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLES = path.resolve(__dirname, '../samples');

describe('Deterministic 1-click Auto-Repair Engine', () => {
  it('B04 repairs defective bird-nest/long-jump .dst and measurably raises readiness score', () => {
    const raw = new Uint8Array(fs.readFileSync(path.join(SAMPLES, 'b04-birdnest-demo.dst')));
    const res = autoRepairFile('B04', 'b04-birdnest-demo.dst', raw);
    expect(res.supported).toBe(true);
    expect(res.output_bytes.byteLength).toBeGreaterThanOrEqual(515);
    expect(res.after).not.toBeNull();
    expect(res.after!.readiness_score).toBeGreaterThan(res.before.readiness_score);
    expect(res.actions.length).toBeGreaterThan(0);
  });

  it('N10 repairs margin/color/gradient violations in USPTO patent SVG', () => {
    const raw = new Uint8Array(fs.readFileSync(path.join(SAMPLES, 'n10-margin-fail-demo.svg')));
    const res = autoRepairFile('N10', 'n10-margin-fail-demo.svg', raw);
    expect(res.supported).toBe(true);
    expect(res.after).not.toBeNull();
    expect(res.after!.readiness_score).toBeGreaterThan(res.before.readiness_score);
    const outStr = new TextDecoder().decode(res.output_bytes);
    expect(outStr).not.toMatch(/linearGradient/i);
  });

  it('B03 repairs open loop & duplicate double-burn segments in ASCII DXF', () => {
    const raw = new Uint8Array(fs.readFileSync(path.join(SAMPLES, 'b03-open-overlap-demo.dxf')));
    const res = autoRepairFile('B03', 'b03-open-overlap-demo.dxf', raw);
    expect(res.supported).toBe(true);
    expect(res.after).not.toBeNull();
    expect(res.after!.readiness_score).toBeGreaterThan(res.before.readiness_score);
    expect(res.after!.diagnostics.filter((d) => d.code === 'CAD_DUPLICATE_OVERLAP')).toHaveLength(0);
  });

  it('B11 generates a valid Live2D Cubism rig remediation JSON blueprint', () => {
    const raw = new Uint8Array(fs.readFileSync(path.join(SAMPLES, 'b11-missing-layers-demo.psd')));
    const res = autoRepairFile('B11', 'b11-missing-layers-demo.psd', raw);
    expect(res.supported).toBe(true);
    expect(res.mime_type).toBe('application/json');
    const parsed = JSON.parse(new TextDecoder().decode(res.output_bytes));
    expect(Array.isArray(parsed.recommended_cubism_layer_tree)).toBe(true);
    expect(parsed.required_actions.length).toBeGreaterThan(0);
  });
});

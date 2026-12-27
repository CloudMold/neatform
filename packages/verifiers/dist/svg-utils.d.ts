export interface SvgElement {
    tag: string;
    attrs: Record<string, string>;
    text: string;
    children: SvgElement[];
    parent?: SvgElement;
}
export interface AffineMatrix {
    a: number;
    b: number;
    c: number;
    d: number;
    e: number;
    f: number;
}
export declare const IDENTITY_MATRIX: AffineMatrix;
export declare function multiplyMatrix(m1: AffineMatrix, m2: AffineMatrix): AffineMatrix;
export declare function applyMatrix(m: AffineMatrix, x: number, y: number): [number, number];
export declare function matrixScaleFactor(m: AffineMatrix): number;
export declare function parseTransform(attr?: string): AffineMatrix;
export declare function parseAttributes(rawAttrs: string): Record<string, string>;
export declare function parseInlineStyle(styleAttr?: string): Record<string, string>;
/**
 * Parses a sanitized SVG XML string into a lightweight element tree.
 */
export declare function parseSvgTree(xml: string): SvgElement | null;
export declare function getElementText(el: SvgElement): string;
export declare function parseLengthToMm(raw?: string): {
    valueMm: number;
    unit: string;
} | null;
export interface SvgPageMetrics {
    widthMm: number;
    heightMm: number;
    vbX: number;
    vbY: number;
    vbW: number;
    vbH: number;
    scaleX: number;
    scaleY: number;
    hasExplicitUnits: boolean;
    unit: string;
}
export declare function resolveSvgPageMetrics(svgRoot: SvgElement): SvgPageMetrics;
export interface PolylinePath {
    points: Array<[number, number]>;
    closed: boolean;
}
/**
 * Parses an SVG path `d` attribute into polyline subpaths (in local element coordinates).
 * Curves are sampled cleanly so bounding boxes, margins, and contour loops are accurate.
 */
export declare function parseSvgPathData(d: string): PolylinePath[];
export declare function parsePointsList(raw?: string): Array<[number, number]>;
/**
 * Simple CSS rule extractor for `<style>` blocks (class/tag selectors only, no external fetching).
 */
export declare function extractSimpleCssRules(svgRoot: SvgElement): Map<string, Record<string, string>>;
export declare function getEffectiveProperty(el: SvgElement, prop: string, cssRules: Map<string, Record<string, string>>, inherited?: boolean): string | undefined;
//# sourceMappingURL=svg-utils.d.ts.map
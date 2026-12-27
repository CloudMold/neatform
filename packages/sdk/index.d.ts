export declare const SDK_VERSION = "3.5.0";
export declare const DEFAULT_BASE_URL = "https://neatform.app";
export declare const DEFAULT_TIMEOUT_MS = 30000;

export type TrackId = "B04" | "N10" | "B03" | "B11";

export type ModelSeriesId =
  | "nf-core-router"
  | "nf-vector-1.0"
  | "nf-stitch-1.0"
  | "nf-rig-1.0"
  | "nf-cad-0.9"
  | (string & {});

export type DiagnosticSeverity = "error" | "warning" | "info";

export interface DiagnosticLocation {
  x?: number;
  y?: number;
  layer?: string;
  page?: number;
  line?: number;
}

export interface VerifyDiagnostic {
  code: string;
  severity: DiagnosticSeverity;
  message: string;
  suggestion: string;
  location?: DiagnosticLocation;
}

export interface VerifyMetrics {
  compile_ok: boolean;
  geom_or_vis_score: number;
  rule_or_physics_score: number;
  editability_score: number;
  degen_penalty: number;
  reward: number;
  [key: string]: number | boolean | string | undefined;
}

export interface VerifyResult {
  track_id: TrackId;
  verifier_version: string;
  file_name: string;
  file_size_bytes: number;
  readiness_score: number;
  passed: boolean;
  summary: string;
  metrics: VerifyMetrics;
  diagnostics: VerifyDiagnostic[];
  preview_svg?: string;
  metadata: Record<string, string | number | boolean | string[]>;
}

export interface QuotaSummary {
  plan_tier?: string;
  monthly_quota: number;
  used_this_month: number;
  remaining: number;
  period_month?: string;
  reset_at?: string;
  recent_calls?: Array<Record<string, unknown>>;
}

export interface NeatFormModelCard {
  id: ModelSeriesId;
  name: string;
  version: string;
  badge: string;
  family: string;
  tracks: string[];
  status: string;
  summary: string;
  strengths?: string[];
  benchmarks: string;
  upgrade_next?: string;
  credits_cost?: number;
  supports_prompt_gen: boolean;
  supports_repair: boolean;
  training_transparency?: string;
  [key: string]: unknown;
}

export interface ModelsResponse {
  ok: boolean;
  models: NeatFormModelCard[];
  upcoming?: Array<Record<string, unknown>>;
  releases?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface QuotaResponse extends QuotaSummary {
  ok: boolean;
  quota: QuotaSummary;
}

export interface InspectInput {
  trackId: string;
  fileName: string;
  contentBase64?: string;
  contentText?: string;
  bytes?: Uint8Array | ArrayBuffer;
}

export interface InspectResponse {
  ok: boolean;
  track_id: TrackId;
  file_name: string;
  result: VerifyResult;
  quota?: QuotaSummary;
}

export interface RepairInput {
  trackId: string;
  fileName: string;
  contentBase64?: string;
  contentText?: string;
  bytes?: Uint8Array | ArrayBuffer;
}

export interface RepairResponse {
  ok: boolean;
  track_id: TrackId;
  supported: boolean;
  file_name: string;
  output_file_name: string;
  mime_type: string;
  actions: string[];
  note?: string;
  before: VerifyResult;
  after: VerifyResult | null;
  content_base64: string;
  content_text?: string;
  quota?: QuotaSummary;
}

export interface GenerateInput {
  trackId: string;
  prompt: string;
  modelId?: string;
  useAi?: boolean;
  params?: Record<string, unknown>;
}

export interface AgentTraceStep {
  round: number;
  phase: string;
  note: string;
  score: number | null;
  status: string;
}

export interface GenerateResponse {
  ok: boolean;
  track_id: TrackId;
  model_id: string;
  engine_used: string;
  ai_calls_made: number;
  file_name: string;
  mime_type: string;
  content_base64: string;
  content_text?: string;
  verifier_score: number;
  verdict: string;
  diagnostics_count: number;
  before_score?: number;
  repair_actions: string[];
  agent_trace: AgentTraceStep[];
  rationale: string;
  duration_ms: number;
  quota?: QuotaSummary;
}

export interface JobDetailResponse {
  id: string;
  track_id: string;
  verifier_version: string;
  file_name: string;
  file_size_bytes: number;
  status: "queued" | "running" | "completed" | "failed" | "expired" | "deleted" | (string & {});
  credits_charged: number;
  summary: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  expires_at: number;
  created_at: number;
  download_url: string | null;
  download_ttl_seconds: number;
}

export interface McpContentBlock {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface McpCallResponse<T = Record<string, unknown>> {
  ok: true;
  tool: string;
  content: McpContentBlock[];
  structuredContent: T | null;
  isError: false;
}

export interface NeatFormClientOptions {
  /** Bearer API key (`nf_live_...`). Defaults to `process.env.NEATFORM_API_KEY` in Node.js. */
  apiKey?: string;
  /** NeatForm origin URL. Defaults to `https://neatform.app`. */
  baseUrl?: string;
  /** Per-request timeout in milliseconds (50–300000). Defaults to `30000`. */
  timeoutMs?: number;
  /** Maximum automatic retries on transient 502/503/504, rate-limit 429, or network timeouts. Defaults to `2`. */
  maxRetries?: number;
  /** Initial exponential backoff delay in milliseconds. Defaults to `200`. */
  retryBaseDelayMs?: number;
  /** Custom WHATWG `fetch` implementation for testing, Workers service bindings, or proxies. */
  fetch?: typeof fetch;
  /** Optional custom HTTP headers sent with every request. */
  headers?: Record<string, string>;
}

export interface NeatFormErrorOptions {
  status?: number;
  code?: string;
  details?: unknown;
  cause?: unknown;
}

export declare class NeatFormError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(message: string, options?: NeatFormErrorOptions);
}

export declare function encodeBytesToBase64(input: Uint8Array | ArrayBuffer): string;
export declare function decodeBase64ToBytes(base64: string): Uint8Array;
export declare function inferTrackFromFileName(fileName: string): TrackId | null;

export declare class NeatForm {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly retryBaseDelayMs: number;

  constructor(options?: NeatFormClientOptions);

  models(): Promise<ModelsResponse>;
  quota(): Promise<QuotaResponse>;
  inspect(input: InspectInput): Promise<InspectResponse>;
  repair(input: RepairInput): Promise<RepairResponse>;
  generate(input: GenerateInput): Promise<GenerateResponse>;
  getJob(jobId: string): Promise<JobDetailResponse>;
  mcpCall<T = Record<string, unknown>>(
    toolName: string,
    args?: Record<string, unknown>,
  ): Promise<McpCallResponse<T>>;
}

export { NeatForm as NeatFormApp };
export default NeatForm;

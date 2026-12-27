#!/usr/bin/env node
/**
 * neatform — Official Zero-Dependency CLI for @neatform/sdk
 *
 * Commands:
 *   neatform models [--track B04|N10|B03|B11] [--json]
 *   neatform inspect <file> [--track B04|N10|B03|B11] [--strict] [--json]
 *   neatform repair <file> [-o <outPath>] [--track B04|N10|B03|B11] [--json]
 *   neatform generate --track <B04|N10|B03|B11> --prompt "<spec>" [--model <id>] [--ai] [-o <outPath>] [--json]
 *   neatform quota [--json]
 *   neatform job <jobId> [--json]
 *   neatform mcp <toolName> [--args '<json>'] [--json]
 */

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import {
  DEFAULT_BASE_URL,
  NeatForm,
  NeatFormError,
  SDK_VERSION,
  decodeBase64ToBytes,
  encodeBytesToBase64,
  inferTrackFromFileName,
} from "./index.mjs";

const VALUE_FLAGS = new Set([
  "--track",
  "-t",
  "--output",
  "-o",
  "--prompt",
  "-p",
  "--model",
  "-m",
  "--api-key",
  "--base-url",
  "--timeout",
  "--args",
]);

function printHelp(stream = process.stdout) {
  stream.write(
    [
      `neatform v${SDK_VERSION} — Official NeatForm CLI (@neatform/sdk)`,
      "",
      "Usage:",
      "  neatform models [--track B04|N10|B03|B11] [--json]",
      "  neatform inspect <file> [--track B04|N10|B03|B11] [--strict] [--json]",
      "  neatform repair <file> [-o fixed.dst] [--track B04|N10|B03|B11] [--json]",
      '  neatform generate --track N10 --prompt "..." [--model nf-vector-1.0] [--ai] [-o out.svg] [--json]',
      "  neatform quota [--json]",
      "  neatform job <jobId> [--json]",
      "  neatform mcp <toolName> [--args '{...}'] [--json]",
      "",
      "Global Options:",
      "  --api-key <key>     Bearer API key (defaults to NEATFORM_API_KEY)",
      `  --base-url <url>    API origin (defaults to NEATFORM_BASE_URL or ${DEFAULT_BASE_URL})`,
      "  --timeout <ms>      Request timeout in ms (default: 30000)",
      "  --json              Emit machine-readable JSON output",
      "  -h, --help          Show this help message",
      "  -v, --version       Print CLI version",
      "",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  const flags = {};
  const positionals = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--") && token.includes("=")) {
      const eqIdx = token.indexOf("=");
      const key = token.slice(0, eqIdx);
      const val = token.slice(eqIdx + 1);
      flags[key] = val;
      continue;
    }
    if (VALUE_FLAGS.has(token)) {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new NeatFormError(`Missing value for CLI option ${token}.`, {
          status: 400,
          code: "cli_argument_error",
        });
      }
      flags[token] = next;
      i++;
      continue;
    }
    if (token.startsWith("-")) {
      flags[token] = true;
      continue;
    }
    positionals.push(token);
  }

  return { flags, positionals };
}

function pickFlag(flags, ...names) {
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(flags, name)) {
      return flags[name];
    }
  }
  return undefined;
}

async function main() {
  const { flags, positionals } = parseArgs(process.argv.slice(2));

  if (pickFlag(flags, "--version", "-v")) {
    process.stdout.write(`${SDK_VERSION}\n`);
    return;
  }

  const command = positionals[0];
  if (!command || pickFlag(flags, "--help", "-h")) {
    printHelp(process.stdout);
    return;
  }

  const jsonMode = Boolean(pickFlag(flags, "--json"));
  const apiKey = pickFlag(flags, "--api-key");
  const baseUrl = pickFlag(flags, "--base-url");
  const timeoutRaw = pickFlag(flags, "--timeout");

  const client = new NeatForm({
    ...(typeof apiKey === "string" ? { apiKey } : {}),
    ...(typeof baseUrl === "string" ? { baseUrl } : {}),
    ...(timeoutRaw !== undefined ? { timeoutMs: Number(timeoutRaw) } : {}),
  });

  if (command === "models") {
    const trackFilter = String(pickFlag(flags, "--track", "-t") ?? "")
      .trim()
      .toUpperCase();
    const res = await client.models();
    const allModels = Array.isArray(res.models) ? res.models : [];
    const models = trackFilter
      ? allModels.filter(
          (m) => Array.isArray(m.tracks) && m.tracks.some((t) => String(t).toUpperCase() === trackFilter),
        )
      : allModels;

    if (jsonMode) {
      process.stdout.write(`${JSON.stringify({ ...res, models }, null, 2)}\n`);
      return;
    }

    process.stdout.write(`NeatForm Model Series (${models.length}):\n`);
    for (const m of models) {
      const tracks = Array.isArray(m.tracks) ? m.tracks.join(",") : "-";
      process.stdout.write(
        `  - ${String(m.id).padEnd(18)} [${String(m.badge ?? m.status ?? "LIVE")}] tracks=${tracks.padEnd(11)} ${m.name ?? ""} (${m.benchmarks ?? ""})\n`,
      );
    }
    return;
  }

  if (command === "quota") {
    const res = await client.quota();
    const q = res.quota ?? res;
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return;
    }
    process.stdout.write(
      [
        `NeatForm API Quota (${q.plan_tier ?? "standard"}):`,
        `  Used:      ${q.used_this_month} / ${q.monthly_quota}`,
        `  Remaining: ${q.remaining}`,
        `  Resets At: ${q.reset_at ?? "-"}`,
        "",
      ].join("\n"),
    );
    return;
  }

  if (command === "inspect") {
    const inputPath = positionals[1];
    if (!inputPath) {
      throw new NeatFormError("Usage: neatform inspect <file> [--track B04|N10|B03|B11]", {
        status: 400,
        code: "file_path_required",
      });
    }
    const fileName = path.basename(inputPath);
    const trackId = String(
      pickFlag(flags, "--track", "-t") ?? inferTrackFromFileName(fileName) ?? "",
    )
      .trim()
      .toUpperCase();
    if (!trackId) {
      throw new NeatFormError(
        `Could not infer track from "${fileName}". Pass --track B04|N10|B03|B11.`,
        { status: 400, code: "track_id_required" },
      );
    }
    const rawBytes = new Uint8Array(await fs.readFile(inputPath));
    const res = await client.inspect({
      trackId,
      fileName,
      contentBase64: encodeBytesToBase64(rawBytes),
    });

    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    } else {
      const r = res.result ?? {};
      const verdict = r.passed ? "PASS" : "FAIL";
      process.stdout.write(
        `[${verdict}] ${res.file_name} (track=${res.track_id}) readiness=${r.readiness_score}/100\n`,
      );
      if (r.summary) {
        process.stdout.write(`  Summary: ${r.summary}\n`);
      }
      const diags = Array.isArray(r.diagnostics) ? r.diagnostics : [];
      for (const d of diags) {
        process.stdout.write(`  - [${String(d.severity).toUpperCase()}] ${d.code}: ${d.message}\n`);
      }
    }

    if (pickFlag(flags, "--strict") && !(res.result && res.result.passed)) {
      process.exitCode = 2;
    }
    return;
  }

  if (command === "repair") {
    const inputPath = positionals[1];
    if (!inputPath) {
      throw new NeatFormError("Usage: neatform repair <file> [-o fixed.dst] [--track B04]", {
        status: 400,
        code: "file_path_required",
      });
    }
    const fileName = path.basename(inputPath);
    const trackId = String(
      pickFlag(flags, "--track", "-t") ?? inferTrackFromFileName(fileName) ?? "",
    )
      .trim()
      .toUpperCase();
    if (!trackId) {
      throw new NeatFormError(
        `Could not infer track from "${fileName}". Pass --track B04|N10|B03|B11.`,
        { status: 400, code: "track_id_required" },
      );
    }

    const rawBytes = new Uint8Array(await fs.readFile(inputPath));
    const res = await client.repair({
      trackId,
      fileName,
      contentBase64: encodeBytesToBase64(rawBytes),
    });

    const explicitOut = pickFlag(flags, "--output", "-o");
    const targetPath =
      typeof explicitOut === "string" && explicitOut.trim()
        ? explicitOut.trim()
        : path.join(path.dirname(inputPath), res.output_file_name || `fixed-${fileName}`);

    if (typeof res.content_base64 === "string" && res.content_base64.length > 0) {
      await fs.mkdir(path.dirname(path.resolve(targetPath)), { recursive: true });
      await fs.writeFile(targetPath, decodeBase64ToBytes(res.content_base64));
    }

    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify({ ...res, written_to: targetPath }, null, 2)}\n`,
      );
      return;
    }

    const beforeScore = res.before ? res.before.readiness_score : "?";
    const afterScore = res.after ? res.after.readiness_score : "Blueprint";
    process.stdout.write(
      `[REPAIRED] ${fileName} -> ${targetPath} (track=${res.track_id}, score: ${beforeScore} -> ${afterScore})\n`,
    );
    for (const action of Array.isArray(res.actions) ? res.actions : []) {
      process.stdout.write(`  * ${action}\n`);
    }
    return;
  }

  if (command === "generate") {
    const trackId = String(pickFlag(flags, "--track", "-t") ?? "")
      .trim()
      .toUpperCase();
    const prompt = String(pickFlag(flags, "--prompt", "-p") ?? positionals.slice(1).join(" ")).trim();
    const modelId = pickFlag(flags, "--model", "-m");
    const useAi = Boolean(pickFlag(flags, "--ai"));
    const explicitOut = pickFlag(flags, "--output", "-o");

    if (!trackId || !prompt) {
      throw new NeatFormError(
        'Usage: neatform generate --track <B04|N10|B03|B11> --prompt "<spec>" [-o out.svg]',
        { status: 400, code: "cli_argument_error" },
      );
    }

    const res = await client.generate({
      trackId,
      prompt,
      ...(typeof modelId === "string" ? { modelId } : {}),
      ...(useAi ? { useAi: true } : {}),
    });

    let writtenTo = null;
    if (typeof explicitOut === "string" && explicitOut.trim() && res.content_base64) {
      writtenTo = explicitOut.trim();
      await fs.mkdir(path.dirname(path.resolve(writtenTo)), { recursive: true });
      await fs.writeFile(writtenTo, decodeBase64ToBytes(res.content_base64));
    }

    if (jsonMode) {
      process.stdout.write(
        `${JSON.stringify({ ...res, ...(writtenTo ? { written_to: writtenTo } : {}) }, null, 2)}\n`,
      );
      return;
    }

    process.stdout.write(
      `[${res.verdict}] Generated ${res.file_name} via ${res.model_id} (score=${res.verifier_score}/100, ${res.duration_ms}ms)\n`,
    );
    if (writtenTo) {
      process.stdout.write(`  Saved artifact to: ${writtenTo}\n`);
    }
    return;
  }

  if (command === "job") {
    const jobId = positionals[1];
    if (!jobId) {
      throw new NeatFormError("Usage: neatform job <jobId> [--json]", {
        status: 400,
        code: "invalid_job_id",
      });
    }
    const res = await client.getJob(jobId);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  if (command === "mcp") {
    const toolName = positionals[1];
    if (!toolName) {
      throw new NeatFormError("Usage: neatform mcp <toolName> [--args '{...}'] [--json]", {
        status: 400,
        code: "invalid_tool_name",
      });
    }
    const rawArgs = pickFlag(flags, "--args");
    const parsedArgs = typeof rawArgs === "string" && rawArgs.trim() ? JSON.parse(rawArgs) : {};
    const res = await client.mcpCall(toolName, parsedArgs);
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return;
  }

  throw new NeatFormError(`Unknown subcommand "${command}". Run "neatform --help" for usage.`, {
    status: 400,
    code: "unknown_command",
  });
}

main().catch((err) => {
  const jsonMode = process.argv.includes("--json");
  if (err instanceof NeatFormError) {
    if (jsonMode) {
      process.stderr.write(
        `${JSON.stringify({ ok: false, error: err.code, status: err.status, message: err.message })}\n`,
      );
    } else {
      process.stderr.write(`[neatform] Error (${err.code}, HTTP ${err.status}): ${err.message}\n`);
    }
    process.exit(1);
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (jsonMode) {
    process.stderr.write(`${JSON.stringify({ ok: false, error: "cli_error", message: msg })}\n`);
  } else {
    process.stderr.write(`[neatform] Unexpected error: ${msg}\n`);
  }
  process.exit(1);
});

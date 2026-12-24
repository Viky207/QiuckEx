#!/usr/bin/env node
/**
 * Dependency-free OpenAPI 3.x breaking-change detector for QuickEx PR CI (#809).
 *
 * Compares a base OpenAPI JSON document against a head OpenAPI JSON document.
 * Detects breaking removals/type/enum/requiredness changes and emits a concise
 * Markdown summary suitable for $GITHUB_STEP_SUMMARY.
 *
 * Usage:
 *   node scripts/check-openapi-breaking.mjs --base base.json --head docs/openapi.json \
 *     [--allow-breaking] [--changelog-updated] [--summary-file $GITHUB_STEP_SUMMARY]
 */
import { appendFileSync, readFileSync } from "node:fs";

const HTTP_METHODS = ["get", "post", "put", "patch", "delete", "options", "head"];

function resolveRef(doc, node, seen = new Set()) {
  if (!node || typeof node !== "object") return node;
  if (typeof node.$ref !== "string" || !node.$ref.startsWith("#/")) return node;
  if (seen.has(node.$ref)) return {};
  seen.add(node.$ref);
  const parts = node.$ref.slice(2).split("/");
  let cur = doc;
  for (const part of parts) {
    if (cur && typeof cur === "object" && part in cur) {
      cur = cur[part];
    } else {
      return {};
    }
  }
  return resolveRef(doc, cur, seen);
}

function getSchemaType(schema) {
  if (!schema || typeof schema !== "object") return "any";
  if (schema.type) return Array.isArray(schema.type) ? schema.type.join("|") : schema.type;
  if (schema.properties) return "object";
  if (schema.items) return "array";
  if (schema.oneOf) return "oneOf";
  if (schema.anyOf) return "anyOf";
  if (schema.allOf) return "allOf";
  return "any";
}

function compareSchemas({
  baseDoc,
  headDoc,
  baseSchema,
  headSchema,
  context,
  direction, // "request" | "response"
  breaking,
  added,
  depth = 0,
}) {
  if (depth > 12) return;
  const b = resolveRef(baseDoc, baseSchema);
  const h = resolveRef(headDoc, headSchema);
  if (!b || !h) return;

  const bType = getSchemaType(b);
  const hType = getSchemaType(h);
  if (bType !== "any" && hType !== "any" && bType !== hType) {
    breaking.push(`${context}: type changed from "${bType}" to "${hType}"`);
    return;
  }

  if (Array.isArray(b.enum) && Array.isArray(h.enum)) {
    const hSet = new Set(h.enum.map(String));
    for (const val of b.enum) {
      if (!hSet.has(String(val))) {
        breaking.push(`${context}: enum value "${val}" was removed`);
      }
    }
  }

  if (b.items && h.items) {
    compareSchemas({
      baseDoc,
      headDoc,
      baseSchema: b.items,
      headSchema: h.items,
      context: `${context}[]`,
      direction,
      breaking,
      added,
      depth: depth + 1,
    });
  }

  const bProps = b.properties ?? {};
  const hProps = h.properties ?? {};
  const bReq = new Set(b.required ?? []);
  const hReq = new Set(h.required ?? []);

  for (const [prop, bPropSchema] of Object.entries(bProps)) {
    if (!(prop in hProps)) {
      if (direction === "response") {
        breaking.push(`${context}.${prop}: response field removed`);
      } else if (bReq.has(prop)) {
        breaking.push(`${context}.${prop}: required request field removed`);
      }
      continue;
    }
    if (direction === "request" && !bReq.has(prop) && hReq.has(prop)) {
      breaking.push(`${context}.${prop}: request field became required`);
    }
    compareSchemas({
      baseDoc,
      headDoc,
      baseSchema: bPropSchema,
      headSchema: hProps[prop],
      context: `${context}.${prop}`,
      direction,
      breaking,
      added,
      depth: depth + 1,
    });
  }

  for (const prop of Object.keys(hProps)) {
    if (!(prop in bProps)) {
      if (direction === "request" && hReq.has(prop)) {
        breaking.push(`${context}.${prop}: new required request field added`);
      } else {
        added.push(`${context}.${prop}`);
      }
    }
  }
}

export function diffOpenApi(baseDoc, headDoc) {
  const breaking = [];
  const added = [];
  const deprecated = [];

  const basePaths = baseDoc?.paths ?? {};
  const headPaths = headDoc?.paths ?? {};

  for (const [pathKey, baseItem] of Object.entries(basePaths)) {
    const headItem = headPaths[pathKey];
    if (!headItem) {
      breaking.push(`Removed path: ${pathKey}`);
      continue;
    }

    for (const method of HTTP_METHODS) {
      const bOp = baseItem?.[method];
      const hOp = headItem?.[method];
      const label = `${method.toUpperCase()} ${pathKey}`;

      if (bOp && !hOp) {
        breaking.push(`Removed operation: ${label}`);
        continue;
      }
      if (!bOp && hOp) {
        added.push(`Added operation: ${label}`);
        continue;
      }
      if (!bOp || !hOp) continue;

      if (!bOp.deprecated && hOp.deprecated) {
        deprecated.push(`Deprecated operation: ${label}`);
      }

      // Compare parameters
      const bParams = new Map(
        (bOp.parameters ?? [])
          .map((p) => resolveRef(baseDoc, p))
          .filter((p) => p?.name)
          .map((p) => [`${p.in}:${p.name}`, p]),
      );
      const hParams = new Map(
        (hOp.parameters ?? [])
          .map((p) => resolveRef(headDoc, p))
          .filter((p) => p?.name)
          .map((p) => [`${p.in}:${p.name}`, p]),
      );

      for (const [key, bp] of bParams.entries()) {
        const hp = hParams.get(key);
        if (!hp) {
          breaking.push(`${label}: parameter "${bp.name}" (${bp.in}) removed`);
          continue;
        }
        if (!bp.required && hp.required) {
          breaking.push(`${label}: parameter "${bp.name}" (${bp.in}) became required`);
        }
        compareSchemas({
          baseDoc,
          headDoc,
          baseSchema: bp.schema,
          headSchema: hp.schema,
          context: `${label} param ${bp.name}`,
          direction: "request",
          breaking,
          added,
        });
      }
      for (const [key, hp] of hParams.entries()) {
        if (!bParams.has(key)) {
          if (hp.required) {
            breaking.push(`${label}: new required parameter "${hp.name}" (${hp.in}) added`);
          } else {
            added.push(`${label}: optional parameter "${hp.name}" (${hp.in}) added`);
          }
        }
      }

      // Compare requestBody (application/json)
      const bReqBody = resolveRef(baseDoc, bOp.requestBody);
      const hReqBody = resolveRef(headDoc, hOp.requestBody);
      if (hReqBody?.required && !bReqBody?.required) {
        breaking.push(`${label}: requestBody became required`);
      }
      const bReqSchema = bReqBody?.content?.["application/json"]?.schema;
      const hReqSchema = hReqBody?.content?.["application/json"]?.schema;
      if (bReqSchema && hReqSchema) {
        compareSchemas({
          baseDoc,
          headDoc,
          baseSchema: bReqSchema,
          headSchema: hReqSchema,
          context: `${label} requestBody`,
          direction: "request",
          breaking,
          added,
        });
      }

      // Compare 2xx responses (application/json)
      const bResponses = bOp.responses ?? {};
      const hResponses = hOp.responses ?? {};
      for (const [status, bRespRaw] of Object.entries(bResponses)) {
        if (!/^2\d\d$/.test(status)) continue;
        const hRespRaw = hResponses[status];
        if (!hRespRaw) {
          breaking.push(`${label}: removed ${status} response`);
          continue;
        }
        const bResp = resolveRef(baseDoc, bRespRaw);
        const hResp = resolveRef(headDoc, hRespRaw);
        const bRespSchema = bResp?.content?.["application/json"]?.schema;
        const hRespSchema = hResp?.content?.["application/json"]?.schema;
        if (bRespSchema && hRespSchema) {
          compareSchemas({
            baseDoc,
            headDoc,
            baseSchema: bRespSchema,
            headSchema: hRespSchema,
            context: `${label} response ${status}`,
            direction: "response",
            breaking,
            added,
          });
        }
      }
    }
  }

  for (const [pathKey, headItem] of Object.entries(headPaths)) {
    if (!(pathKey in basePaths)) {
      for (const method of HTTP_METHODS) {
        if (headItem?.[method]) {
          added.push(`Added operation: ${method.toUpperCase()} ${pathKey}`);
        }
      }
    }
  }

  return { breaking, added, deprecated };
}

export function formatMarkdownSummary(diff, { allowBreaking = false, changelogUpdated = false } = {}) {
  const lines = ["## OpenAPI Compatibility Check", ""];
  if (diff.breaking.length === 0) {
    lines.push("Status: **PASS** (no breaking changes detected)");
  } else if (allowBreaking && changelogUpdated) {
    lines.push("Status: **ALLOWED** (`needs:breaking-change` label + `docs/API-CHANGELOG.md` updated)");
  } else {
    lines.push("Status: **FAIL** (breaking changes detected without `needs:breaking-change` label and `docs/API-CHANGELOG.md` update)");
  }
  lines.push("");

  if (diff.breaking.length > 0) {
    lines.push(`### Breaking Changes (${diff.breaking.length})`);
    for (const item of diff.breaking) lines.push(`- ${item}`);
    lines.push("");
  }
  if (diff.deprecated.length > 0) {
    lines.push(`### Deprecated (${diff.deprecated.length})`);
    for (const item of diff.deprecated) lines.push(`- ${item}`);
    lines.push("");
  }
  if (diff.added.length > 0) {
    lines.push(`### Additive Changes (${diff.added.length})`);
    for (const item of diff.added.slice(0, 50)) lines.push(`- ${item}`);
    if (diff.added.length > 50) {
      lines.push(`- ...and ${diff.added.length - 50} more additive change(s)`);
    }
    lines.push("");
  }
  if (diff.breaking.length === 0 && diff.deprecated.length === 0 && diff.added.length === 0) {
    lines.push("No OpenAPI surface changes detected.");
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

function parseArgs(argv) {
  const opts = {
    base: "",
    head: "",
    allowBreaking: false,
    changelogUpdated: false,
    summaryFile: process.env.GITHUB_STEP_SUMMARY ?? "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--base") opts.base = argv[++i];
    else if (arg === "--head") opts.head = argv[++i];
    else if (arg === "--allow-breaking") opts.allowBreaking = true;
    else if (arg === "--changelog-updated") opts.changelogUpdated = true;
    else if (arg === "--summary-file") opts.summaryFile = argv[++i];
  }
  return opts;
}

const isEntryPoint =
  process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "");

if (isEntryPoint) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.base || !opts.head) {
    console.error("Usage: node scripts/check-openapi-breaking.mjs --base <file> --head <file>");
    process.exit(2);
  }
  const baseDoc = JSON.parse(readFileSync(opts.base, "utf8"));
  const headDoc = JSON.parse(readFileSync(opts.head, "utf8"));
  const diff = diffOpenApi(baseDoc, headDoc);
  const summary = formatMarkdownSummary(diff, opts);

  process.stdout.write(summary);
  if (opts.summaryFile) {
    appendFileSync(opts.summaryFile, summary, "utf8");
  }

  if (diff.breaking.length > 0 && !(opts.allowBreaking && opts.changelogUpdated)) {
    process.exitCode = 1;
  }
}

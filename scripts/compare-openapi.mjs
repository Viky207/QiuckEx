#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const METHODS = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
]);
const DEFAULT_LABEL = "needs:breaking-change";
const DEFAULT_CHANGELOG = "docs/API-CHANGELOG.md";
const MAX_DEPTH = 24;
const TIGHTER_LOWER = new Set([
  "minimum",
  "exclusiveMinimum",
  "minLength",
  "minItems",
  "minProperties",
]);
const TIGHTER_UPPER = new Set([
  "maximum",
  "exclusiveMaximum",
  "maxLength",
  "maxItems",
  "maxProperties",
]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseArgs(argv) {
  const args = { label: DEFAULT_LABEL, changelog: DEFAULT_CHANGELOG };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!flag.startsWith("--")) continue;
    const key = flag.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      args[key] = true;
      continue;
    }
    args[key] = next;
    index += 1;
  }
  return args;
}

function parseLabels(value) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== "string" || value.trim() === "") return [];
  const trimmed = value.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return [];
    }
  }
  return trimmed
    .split(",")
    .map((label) => label.trim())
    .filter(Boolean);
}

function parseBool(value) {
  return value === true || String(value).toLowerCase() === "true";
}

function readSpec(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!isObject(parsed)) throw new Error("document root must be an object");
    return parsed;
  } catch (error) {
    throw new Error(`Cannot read OpenAPI spec at ${path}: ${error.message}`);
  }
}

function createCollector() {
  const items = [];
  return {
    items,
    add(kind, target, detail) {
      items.push({ kind, target, detail });
    },
  };
}

function resolveRef(ref, spec) {
  return ref
    .replace(/^#\//, "")
    .split("/")
    .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce(
      (node, key) =>
        isObject(node) || Array.isArray(node) ? node[key] : undefined,
      spec,
    );
}

function deref(schema, spec, seen = new Set()) {
  if (!isObject(schema)) return {};
  if (typeof schema.$ref !== "string" || !schema.$ref.startsWith("#/")) {
    return schema;
  }

  const ref = schema.$ref;
  if (seen.has(ref)) return {};
  const target = resolveRef(ref, spec);
  if (!isObject(target)) return {};

  const overrides = { ...schema };
  delete overrides.$ref;
  return {
    ...deref(target, spec, new Set([...seen, ref])),
    ...overrides,
  };
}

function flatten(schema, spec, seen = new Set()) {
  const resolved = deref(schema, spec, seen);
  const result = { ...resolved };

  if (Array.isArray(resolved.allOf)) {
    const properties = isObject(result.properties)
      ? { ...result.properties }
      : {};
    const required = new Set(
      Array.isArray(result.required) ? result.required : [],
    );

    for (const member of resolved.allOf) {
      const part = flatten(member, spec, seen);
      if (isObject(part.properties)) Object.assign(properties, part.properties);
      if (Array.isArray(part.required)) {
        part.required.forEach((field) => required.add(field));
      }
      for (const key of [
        "type",
        "format",
        "nullable",
        "additionalProperties",
      ]) {
        if (result[key] === undefined && part[key] !== undefined) {
          result[key] = part[key];
        }
      }
    }

    if (Object.keys(properties).length > 0) result.properties = properties;
    if (required.size > 0) result.required = [...required];
    delete result.allOf;
  }

  return result;
}

function typeOf(schema) {
  if (schema.type === undefined) return undefined;
  return Array.isArray(schema.type)
    ? schema.type.join("|")
    : String(schema.type);
}

function enumValues(schema) {
  if (!Array.isArray(schema.enum)) return null;
  return schema.enum.map((value) => JSON.stringify(value));
}

function displayEnum(values) {
  return values
    .map((value) => value.replace(/^"(.*)"$/, "$1"))
    .map((value) => `\`${value}\``)
    .join(", ");
}

function displayList(values) {
  return values.map((value) => `\`${value}\``).join(", ");
}

function additionalPropertiesLabel(value) {
  if (value === undefined) return "unspecified";
  if (value === true) return "allowed";
  if (value === false) return "forbidden";
  if (isObject(value)) return "schema-constrained";
  return String(value);
}

function compareConstraints(base, head, target, collector) {
  for (const key of TIGHTER_LOWER) {
    const before = base[key];
    const after = head[key];
    if (typeof before === "number" && typeof after === "number") {
      if (after > before) {
        collector.add("breaking", target, `${key} raised from ${before} to ${after}`);
      } else if (after < before) {
        collector.add("changed", target, `${key} lowered from ${before} to ${after}`);
      }
    } else if (before === undefined && typeof after === "number") {
      collector.add("breaking", target, `${key} constraint added (${after})`);
    } else if (typeof before === "number" && after === undefined) {
      collector.add("changed", target, `${key} constraint removed`);
    }
  }

  for (const key of TIGHTER_UPPER) {
    const before = base[key];
    const after = head[key];
    if (typeof before === "number" && typeof after === "number") {
      if (after < before) {
        collector.add("breaking", target, `${key} lowered from ${before} to ${after}`);
      } else if (after > before) {
        collector.add("changed", target, `${key} raised from ${before} to ${after}`);
      }
    } else if (before === undefined && typeof after === "number") {
      collector.add("breaking", target, `${key} constraint added (${after})`);
    } else if (typeof before === "number" && after === undefined) {
      collector.add("changed", target, `${key} constraint removed`);
    }
  }
}

function compareSchemas(
  baseSchema,
  headSchema,
  baseSpec,
  headSpec,
  direction,
  target,
  collector,
  depth = 0,
) {
  if (depth > MAX_DEPTH) return;

  const base = flatten(baseSchema, baseSpec);
  const head = flatten(headSchema, headSpec);

  if (base.deprecated !== true && head.deprecated === true) {
    collector.add("deprecated", target, "marked deprecated");
  } else if (base.deprecated === true && head.deprecated !== true) {
    collector.add("changed", target, "no longer marked deprecated");
  }

  const baseType = typeOf(base);
  const headType = typeOf(head);
  if (baseType !== undefined && headType !== undefined && baseType !== headType) {
    collector.add("breaking", target, `type changed from ${baseType} to ${headType}`);
  } else if (baseType === undefined && headType !== undefined) {
    collector.add("breaking", target, `type narrowed to ${headType}`);
  } else if (baseType !== undefined && headType === undefined) {
    collector.add("changed", target, `type constraint removed (${baseType})`);
  }

  const baseEnum = enumValues(base);
  const headEnum = enumValues(head);
  if (baseEnum && headEnum) {
    const removed = baseEnum.filter((value) => !headEnum.includes(value));
    const added = headEnum.filter((value) => !baseEnum.includes(value));
    if (removed.length > 0) {
      collector.add("breaking", target, `enum values removed: ${displayEnum(removed)}`);
    }
    if (added.length > 0) {
      collector.add("added", target, `enum values added: ${displayEnum(added)}`);
    }
  } else if (baseEnum && !headEnum) {
    collector.add("changed", target, "enum constraint removed");
  } else if (!baseEnum && headEnum) {
    collector.add("breaking", target, `enum constraint added: ${displayEnum(headEnum)}`);
  }

  if (base.format && head.format && base.format !== head.format) {
    collector.add("breaking", target, `format changed from ${base.format} to ${head.format}`);
  } else if (!base.format && head.format) {
    collector.add("changed", target, `format constraint added (${head.format})`);
  } else if (base.format && !head.format) {
    collector.add("changed", target, `format constraint removed (${base.format})`);
  }

  const baseProperties = isObject(base.properties) ? base.properties : {};
  const headProperties = isObject(head.properties) ? head.properties : {};

  for (const name of Object.keys(baseProperties)) {
    const propertyTarget = `${target}.${name}`;
    if (!(name in headProperties)) {
      collector.add("breaking", target, `property \`${name}\` removed`);
      continue;
    }
    compareSchemas(
      baseProperties[name],
      headProperties[name],
      baseSpec,
      headSpec,
      direction,
      propertyTarget,
      collector,
      depth + 1,
    );
  }

  for (const name of Object.keys(headProperties)) {
    if (!(name in baseProperties)) {
      collector.add("added", `${target}.${name}`, "property added");
    }
  }

  const baseRequired = new Set(Array.isArray(base.required) ? base.required : []);
  const headRequired = new Set(Array.isArray(head.required) ? head.required : []);
  const newlyRequired = [...headRequired].filter((field) => !baseRequired.has(field));
  const noLongerRequired = [...baseRequired].filter((field) => !headRequired.has(field));

  if (newlyRequired.length > 0) {
    collector.add(
      direction === "request" ? "breaking" : "changed",
      target,
      `${direction === "request" ? "required fields added" : "fields are now required"}: ${displayList(newlyRequired)}`,
    );
  }
  if (noLongerRequired.length > 0) {
    collector.add(
      direction === "response" ? "breaking" : "changed",
      target,
      `${direction === "response" ? "fields no longer guaranteed" : "fields no longer required"}: ${displayList(noLongerRequired)}`,
    );
  }

  const baseAdditional = base.additionalProperties;
  const headAdditional = head.additionalProperties;
  if (isObject(baseAdditional) && isObject(headAdditional)) {
    compareSchemas(
      baseAdditional,
      headAdditional,
      baseSpec,
      headSpec,
      direction,
      `${target}[additionalProperties]`,
      collector,
      depth + 1,
    );
  } else if (
    (baseAdditional === undefined || baseAdditional === true) &&
    (headAdditional === false || isObject(headAdditional))
  ) {
    collector.add(
      "breaking",
      target,
      `additionalProperties narrowed from ${additionalPropertiesLabel(baseAdditional)} to ${additionalPropertiesLabel(headAdditional)}`,
    );
  } else if (isObject(baseAdditional) && headAdditional === false) {
    collector.add("breaking", target, "additionalProperties are now forbidden");
  } else if (
    baseAdditional === false &&
    headAdditional !== undefined &&
    headAdditional !== false
  ) {
    collector.add("changed", target, "additionalProperties are now allowed");
  } else if (
    isObject(baseAdditional) &&
    (headAdditional === undefined || headAdditional === true)
  ) {
    collector.add("changed", target, "additionalProperties constraint relaxed");
  } else if (baseAdditional === true && headAdditional === false) {
    collector.add("breaking", target, "additionalProperties are now forbidden");
  }

  if (base.nullable === true && head.nullable !== true) {
    collector.add("breaking", target, "nullable values are no longer accepted");
  } else if (base.nullable !== true && head.nullable === true) {
    collector.add("changed", target, "nullable values are now accepted");
  }

  compareConstraints(base, head, target, collector);

  if (baseType === "array" || headType === "array") {
    if (isObject(base.items) && isObject(head.items)) {
      compareSchemas(
        base.items,
        head.items,
        baseSpec,
        headSpec,
        direction,
        `${target}[]`,
        collector,
        depth + 1,
      );
    } else if (isObject(base.items) && head.items === undefined) {
      collector.add("breaking", target, "array item schema removed");
    } else if (base.items === undefined && isObject(head.items)) {
      collector.add("breaking", target, "array item schema added");
    }
  }

  for (const key of ["oneOf", "anyOf"]) {
    const before = Array.isArray(base[key])
      ? [...base[key]].sort((left, right) =>
          JSON.stringify(left).localeCompare(JSON.stringify(right)),
        )
      : null;
    const after = Array.isArray(head[key])
      ? [...head[key]].sort((left, right) =>
          JSON.stringify(left).localeCompare(JSON.stringify(right)),
        )
      : null;
    if (before && after) {
      if (after.length < before.length) {
        collector.add(
          "breaking",
          target,
          `${key} variants removed (${before.length} -> ${after.length})`,
        );
      } else if (after.length > before.length) {
        collector.add(
          "added",
          target,
          `${key} variants added (${before.length} -> ${after.length})`,
        );
      }
      for (let index = 0; index < Math.min(before.length, after.length); index += 1) {
        compareSchemas(
          before[index],
          after[index],
          baseSpec,
          headSpec,
          direction,
          `${target}.${key}[${index}]`,
          collector,
          depth + 1,
        );
      }
    } else if (before && !after) {
      collector.add("changed", target, `${key} constraint removed`);
    } else if (!before && after) {
      collector.add(
        key === "oneOf" ? "breaking" : "changed",
        target,
        `${key} constraint added`,
      );
    }
  }
}

function effectiveParameters(pathItem, operation, spec) {
  const parameters = new Map();
  const raw = [
    ...(Array.isArray(pathItem?.parameters) ? pathItem.parameters : []),
    ...(Array.isArray(operation?.parameters) ? operation.parameters : []),
  ];

  for (const entry of raw) {
    const parameter = deref(entry, spec);
    if (isObject(parameter) && typeof parameter.name === "string") {
      const location = typeof parameter.in === "string" ? parameter.in : "query";
      parameters.set(`${location}:${parameter.name}`, parameter);
    }
  }

  return parameters;
}

function compareParameters(
  baseParameters,
  headParameters,
  baseSpec,
  headSpec,
  target,
  collector,
) {
  for (const [key, before] of baseParameters) {
    const after = headParameters.get(key);
    if (!after) {
      collector.add("breaking", target, `parameter \`${key}\` removed`);
      continue;
    }

    const parameterTarget = `${target} ${key}`;
    if (before.deprecated !== true && after.deprecated === true) {
      collector.add("deprecated", parameterTarget, "parameter marked deprecated");
    }
    if (before.required !== true && after.required === true) {
      collector.add("breaking", parameterTarget, "parameter is now required");
    } else if (before.required === true && after.required !== true) {
      collector.add("changed", parameterTarget, "parameter is no longer required");
    }
    compareSchemas(
      before.schema ?? {},
      after.schema ?? {},
      baseSpec,
      headSpec,
      "request",
      parameterTarget,
      collector,
    );
  }

  for (const [key, after] of headParameters) {
    if (!baseParameters.has(key)) {
      collector.add(
        after.required === true ? "breaking" : "added",
        target,
        `parameter \`${key}\` ${after.required === true ? "added as required" : "added"}`,
      );
    }
  }
}

function compareContent(
  baseContent,
  headContent,
  baseSpec,
  headSpec,
  direction,
  target,
  collector,
) {
  const before = isObject(baseContent) ? baseContent : {};
  const after = isObject(headContent) ? headContent : {};
  const mediaTypes = new Set([...Object.keys(before), ...Object.keys(after)]);

  for (const mediaType of mediaTypes) {
    const mediaTarget = `${target} (${mediaType})`;
    if (!before[mediaType]) {
      collector.add("added", mediaTarget, "media type added");
    } else if (!after[mediaType]) {
      collector.add("breaking", mediaTarget, "media type removed");
    } else {
      compareSchemas(
        before[mediaType]?.schema ?? {},
        after[mediaType]?.schema ?? {},
        baseSpec,
        headSpec,
        direction,
        mediaTarget,
        collector,
      );
    }
  }
}

function compareRequestBodies(baseOperation, headOperation, context, target, collector) {
  const before = isObject(baseOperation.requestBody) ? baseOperation.requestBody : {};
  const after = isObject(headOperation.requestBody) ? headOperation.requestBody : {};

  if (before.required === true && after.required !== true) {
    collector.add("changed", target, "request body is no longer required");
  } else if (before.required !== true && after.required === true) {
    collector.add("breaking", target, "request body is now required");
  }

  compareContent(
    before.content,
    after.content,
    context.baseSpec,
    context.headSpec,
    "request",
    `${target} request`,
    collector,
  );
}

function compareResponses(baseOperation, headOperation, context, target, collector) {
  const before = isObject(baseOperation.responses) ? baseOperation.responses : {};
  const after = isObject(headOperation.responses) ? headOperation.responses : {};
  const statuses = new Set([...Object.keys(before), ...Object.keys(after)]);

  for (const status of statuses) {
    const responseTarget = `${target} response ${status}`;
    if (!before[status]) {
      collector.add("added", responseTarget, "response added");
    } else if (!after[status]) {
      collector.add("breaking", responseTarget, "response removed");
    } else {
      compareContent(
        before[status]?.content,
        after[status]?.content,
        context.baseSpec,
        context.headSpec,
        "response",
        responseTarget,
        collector,
      );
    }
  }
}

function compareSpecs(baseSpec, headSpec, collector) {
  const basePaths = isObject(baseSpec.paths) ? baseSpec.paths : {};
  const headPaths = isObject(headSpec.paths) ? headSpec.paths : {};
  const context = { baseSpec, headSpec };

  for (const path of new Set([...Object.keys(basePaths), ...Object.keys(headPaths)])) {
    const baseItem = isObject(basePaths[path]) ? basePaths[path] : {};
    const headItem = isObject(headPaths[path]) ? headPaths[path] : {};
    const methods = new Set(
      [
        ...Object.keys(baseItem).filter((method) => METHODS.has(method)),
        ...Object.keys(headItem).filter((method) => METHODS.has(method)),
      ],
    );

    for (const method of methods) {
      const target = `${method.toUpperCase()} ${path}`;
      const baseOperation = isObject(baseItem[method]) ? baseItem[method] : null;
      const headOperation = isObject(headItem[method]) ? headItem[method] : null;

      if (!baseOperation) {
        collector.add("added", target, "endpoint added");
        continue;
      }
      if (!headOperation) {
        collector.add("breaking", target, "endpoint removed");
        continue;
      }

      if (baseOperation.deprecated !== true && headOperation.deprecated === true) {
        collector.add("deprecated", target, "endpoint marked deprecated");
      } else if (
        baseOperation.deprecated === true &&
        headOperation.deprecated !== true
      ) {
        collector.add("changed", target, "endpoint no longer deprecated");
      }

      compareParameters(
        effectiveParameters(baseItem, baseOperation, baseSpec),
        effectiveParameters(headItem, headOperation, headSpec),
        baseSpec,
        headSpec,
        target,
        collector,
      );
      compareRequestBodies(baseOperation, headOperation, context, target, collector);
      compareResponses(baseOperation, headOperation, context, target, collector);
    }
  }
}

function deduplicate(changes) {
  const seen = new Set();
  return changes.filter((change) => {
    const key = `${change.kind}|${change.target}|${change.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renderSummary(changes, options) {
  const groups = [
    ["breaking", "Breaking changes"],
    ["added", "Added"],
    ["changed", "Changed (non-breaking)"],
    ["deprecated", "Deprecated"],
  ];
  const lines = ["## OpenAPI contract check", ""];

  if (options.baselineMissing) {
    lines.push(
      "> No OpenAPI baseline was present on the base branch; endpoints are reported as added.",
      "",
    );
  }

  for (const [kind, title] of groups) {
    const entries = changes
      .filter((change) => change.kind === kind)
      .sort(
        (left, right) =>
          left.target.localeCompare(right.target) ||
          left.detail.localeCompare(right.detail),
      );
    lines.push(`### ${title} (${entries.length})`);
    if (entries.length === 0) {
      lines.push("_None_");
    } else {
      for (const entry of entries) {
        lines.push(`- \`${entry.target}\` — ${entry.detail}`);
      }
    }
    lines.push("");
  }

  if (options.breakingCount > 0) {
    if (options.approved) {
      lines.push(
        `Breaking changes approved via the \`${options.label}\` label and \`${options.changelog}\`.`,
      );
    } else {
      lines.push(
        `Breaking changes require the \`${options.label}\` label and an update to \`${options.changelog}\`.`,
      );
    }
    lines.push("");
  }

  if (options.notice) {
    lines.push(`> ${options.notice}`, "");
  }

  return lines.join("\n").trimEnd();
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.base === undefined || args.base === true) {
    const positional = process.argv
      .slice(2)
      .filter((argument) => !argument.startsWith("--"));
    if (positional.length >= 2) {
      args.base = positional[0];
      args.head = positional[1];
    }
  }

  if (args.base === true || args.head === true || !args.base || !args.head) {
    process.stderr.write(
      "Usage: compare-openapi.mjs --base <spec.json> --head <spec.json> " +
        "[--summary <file>] [--json <file>] [--pr-labels <json|csv>] " +
        "[--changelog-updated <true|false>] [--baseline <present|missing>] " +
        "[--label <label>] [--changelog <path>] [--notice <text>]\n",
    );
    process.exitCode = 2;
    return;
  }

  const baseSpec = readSpec(args.base);
  const headSpec = readSpec(args.head);
  const collector = createCollector();
  compareSpecs(baseSpec, headSpec, collector);

  const changes = deduplicate(collector.items);
  const breakingCount = changes.filter((change) => change.kind === "breaking").length;
  const labels = parseLabels(args["pr-labels"]);
  const hasLabel = labels.some(
    (label) => label.toLowerCase() === String(args.label).toLowerCase(),
  );
  const changelogUpdated = parseBool(args["changelog-updated"]);
  const approved = hasLabel && changelogUpdated;

  const summary = renderSummary(changes, {
    baselineMissing: args.baseline === "missing",
    breakingCount,
    approved,
    label: args.label,
    changelog: args.changelog,
    notice:
      args.notice && typeof args.notice === "string" ? args.notice : undefined,
  });

  process.stdout.write(`${summary}\n`);
  if (typeof args.summary === "string") {
    appendFileSync(args.summary, `${summary}\n\n`, "utf8");
  }
  if (typeof args.json === "string") {
    writeFileSync(
      args.json,
      JSON.stringify({ changes, breakingCount, approved }, null, 2),
      "utf8",
    );
  }

  if (breakingCount > 0 && !approved) {
    process.stderr.write(
      `OpenAPI gate failed: ${breakingCount} breaking change(s) require ` +
        `the '${args.label}' label and an update to '${args.changelog}'.\n`,
    );
    process.exitCode = 1;
  }
}

main();

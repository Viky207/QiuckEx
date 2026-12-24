import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diffOpenApi, formatMarkdownSummary } from "./check-openapi-breaking.mjs";

const baseSpec = {
  openapi: "3.0.0",
  paths: {
    "/v1/payments/{id}": {
      get: {
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "expand", in: "query", required: false, schema: { type: "boolean" } },
        ],
        responses: {
          "200": {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["id", "status"],
                  properties: {
                    id: { type: "string" },
                    status: { type: "string", enum: ["pending", "confirmed"] },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

describe("diffOpenApi", () => {
  it("passes cleanly for purely additive endpoint and response fields", () => {
    const headSpec = structuredClone(baseSpec);
    headSpec.paths["/v1/payments/{id}"].get.responses["200"].content["application/json"].schema.properties.memo = {
      type: "string",
    };
    headSpec.paths["/v1/health"] = { get: { responses: { "200": {} } } };

    const diff = diffOpenApi(baseSpec, headSpec);
    assert.equal(diff.breaking.length, 0);
    assert.ok(diff.added.length >= 2);
  });

  it("detects removed response field as breaking", () => {
    const headSpec = structuredClone(baseSpec);
    delete headSpec.paths["/v1/payments/{id}"].get.responses["200"].content["application/json"].schema.properties.status;

    const diff = diffOpenApi(baseSpec, headSpec);
    assert.ok(diff.breaking.some((m) => m.includes("response field removed")));
  });

  it("detects parameter type change as breaking", () => {
    const headSpec = structuredClone(baseSpec);
    headSpec.paths["/v1/payments/{id}"].get.parameters[1].schema.type = "string";

    const diff = diffOpenApi(baseSpec, headSpec);
    assert.ok(diff.breaking.some((m) => m.includes('type changed from "boolean" to "string"')));
  });

  it("formats markdown summary with allow-breaking override", () => {
    const summary = formatMarkdownSummary(
      { breaking: ["Removed path: /v1/old"], added: [], deprecated: [] },
      { allowBreaking: true, changelogUpdated: true },
    );
    assert.match(summary, /ALLOWED/);
  });
});

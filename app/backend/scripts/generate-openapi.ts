import "./openapi-env";
import "reflect-metadata";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

import { AppModule } from "../src/app.module";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => canonicalize(entry));
  }

  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      result[key] = canonicalize(source[key]);
    }
    return result;
  }

  return value;
}

async function generate(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    logger: ["error"] as Array<"error">,
  });

  const config = new DocumentBuilder()
    .setTitle("QuickEx Backend")
    .setDescription(
      "QuickEx API documentation - generated for automated API contract checks",
    )
    .setVersion("v1")
    .build();

  const document = SwaggerModule.createDocument(app, config);
  await app.close();

  const output = resolve(
    process.cwd(),
    process.env.OPENAPI_OUTPUT ?? "../../docs/openapi.json",
  );
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(canonicalize(document))}\n`, "utf8");

  process.stdout.write(
    `Generated ${output} (${Object.keys(document.paths ?? {}).length} paths)\n`,
  );
}

void generate().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});

/**
 * The public contract for site configuration, version 1 of `schema/config.schema.json`.
 *
 * One file is the source of truth. The schema closes every named block, so an unknown key is an error, and its
 * `default` values are the defaults the loader applies. The loader validates against the same schema, resolves the
 * config once, and reports each problem at its own source position with one of the stable codes below. `schema` is
 * also what `mizzen doctor` reads through `loadConfig`, so a site and its report can never disagree.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Ajv2020 as Ajv2020Class } from "ajv/dist/2020.js";
import { CONFIG_CONTRACT_VERSION } from "../contracts/version.ts";

/** The `$id` the config schema publishes. */
export const CONFIG_SCHEMA_ID = "https://velella.sh/mizzen/schema/config.schema.json";

/** The schema this build reads, beside `src/` in a checkout and beside `dist/` in the installed package. */
export const CONFIG_SCHEMA_FILE = new URL("../../schema/config.schema.json", import.meta.url);

/**
 * The stable diagnostic ids a config resolution may report. A code names one meaning and is never reused, so a report
 * or a test can match it without matching the message. An unknown key is always an error, never a warning.
 */
export const CONFIG_DIAGNOSTIC_CODES = [
  "config.api-collection",
  "config.api-cursor",
  "config.api-next",
  "config.api-page-size",
  "config.api-records",
  "config.api-source",
  "config.api-stop",
  "config.as-of",
  "config.calendars-collection",
  "config.calendars-date-field",
  "config.derived-bands",
  "config.derived-date-field",
  "config.feeds-collection",
  "config.invalid",
  "config.invalid-yaml",
  "config.join-cycle",
  "config.join-key",
  "config.join-source",
  "config.not-a-mapping",
  "config.source-list",
  "config.sqlite-query",
  "config.unknown-key",
] as const;

/** One stable config diagnostic id. */
export type ConfigDiagnosticCode = (typeof CONFIG_DIAGNOSTIC_CODES)[number];

/** A top-level schema property, read only for its `default`. */
interface ConfigSchemaProperty {
  readonly default?: unknown;
}

/** The parts of the config schema this module reads. */
export interface ConfigSchemaDocument {
  readonly $id?: string;
  readonly $comment?: string;
  readonly properties?: Readonly<Record<string, ConfigSchemaProperty>>;
}

let parsed: ConfigSchemaDocument | undefined;

/** The config schema this build ships, parsed once. */
export function configSchema(): ConfigSchemaDocument {
  parsed ??= JSON.parse(readFileSync(CONFIG_SCHEMA_FILE, "utf8")) as ConfigSchemaDocument;
  return parsed;
}

/**
 * The defaults `schema/config.schema.json` declares for its top-level keys. Each call returns a fresh copy, so a caller
 * that keeps the resolved config cannot change the defaults of the next one.
 */
export function configDefaults(): Readonly<Record<string, unknown>> {
  const defaults: Record<string, unknown> = {};
  for (const [key, property] of Object.entries(configSchema().properties ?? {})) {
    if (property !== null && typeof property === "object" && Object.hasOwn(property, "default")) {
      defaults[key] = structuredClone(property.default);
    }
  }
  return defaults;
}

/** The version, schema id, and diagnostic codes a consumer of the config contract may rely on. */
export function configContract(): {
  readonly version: number;
  readonly schema: string;
  readonly codes: readonly ConfigDiagnosticCode[];
} {
  return { version: CONFIG_CONTRACT_VERSION, schema: CONFIG_SCHEMA_ID, codes: CONFIG_DIAGNOSTIC_CODES };
}

// ajv is CommonJS: its default export is the class at run time, but its types name it.
const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020.js") as typeof Ajv2020Class;

/** The compiled validator for the config schema. Its `errors` is set after a failed call. */
export const validateConfig = new Ajv2020({ strict: true, allErrors: true }).compile(configSchema());

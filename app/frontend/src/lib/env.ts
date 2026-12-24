import { logError } from "@/lib/logger";
/**
 * Canonical frontend environment module.
 *
 * Browser bundles in this Next.js app only expose `NEXT_PUBLIC_*` variables, so
 * every read of configuration goes through this file. Nothing else should read
 * `process.env` for API or network configuration.
 *
 * Production rules:
 * - `NEXT_PUBLIC_QUICKEX_API_URL` and `NEXT_PUBLIC_STELLAR_NETWORK` are required.
 * - The API URL must be a valid http(s) URL and must not point at localhost.
 * - Callers get a typed error instead of a silently wrong default.
 */

/** Only used outside production so local development works without extra setup. */
const DEV_API_FALLBACK = "http://localhost:4000";

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]", "::1"]);

const NETWORKS = ["testnet", "mainnet"] as const;
export type StellarNetwork = (typeof NETWORKS)[number];

const requiredEnvVars = [
  "NEXT_PUBLIC_QUICKEX_API_URL",
  "NEXT_PUBLIC_STELLAR_NETWORK",
] as const;

type RequiredEnvVar = (typeof requiredEnvVars)[number];

export interface EnvValidation {
  missing: RequiredEnvVar[];
  invalid: { key: string; reason: string }[];
  isValid: boolean;
}

export class EnvConfigError extends Error {
  constructor(readonly validation: EnvValidation) {
    const parts = [
      ...validation.missing.map((key) => `${key} is missing`),
      ...validation.invalid.map(({ key, reason }) => `${key}: ${reason}`),
    ];
    super(`Invalid frontend configuration: ${parts.join("; ")}`);
    this.name = "EnvConfigError";
  }
}

export function isProductionBuild(): boolean {
  return process.env.NODE_ENV === "production";
}

function isLocalhostUrl(url: URL): boolean {
  return LOCAL_HOSTNAMES.has(url.hostname.toLowerCase());
}

/** Returns the trimmed, trailing-slash-free API URL, or null when unset. */
function readApiUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_QUICKEX_API_URL?.trim();
  return raw ? raw.replace(/\/$/, "") : null;
}

function readNetwork(): string | null {
  const raw = process.env.NEXT_PUBLIC_STELLAR_NETWORK?.trim().toLowerCase();
  return raw ? raw : null;
}
/**
 * Resolved runtime configuration. Every value must be read through a *static*
 * `process.env.NEXT_PUBLIC_*` reference: Next.js inlines literal references
 * into the client bundle at build time, but a dynamic read such as
 * `process.env[key]` is left untouched and always returns `undefined` in a
 * browser (webpack's `process.env` shim is empty). Reading dynamically made
 * EnvGuard reject every route with a "Configuration Error" page in any built
 * app (dev or production) — fixed as part of FE-56.
 */
function resolveEnv(): Record<string, string | undefined> {
  return {
    NEXT_PUBLIC_QUICKEX_API_URL: process.env.NEXT_PUBLIC_QUICKEX_API_URL,
    NEXT_PUBLIC_STELLAR_NETWORK: process.env.NEXT_PUBLIC_STELLAR_NETWORK,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_ERROR_REPORTING_ENABLED:
      process.env.NEXT_PUBLIC_ERROR_REPORTING_ENABLED,
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION,
  };
}

type RequiredEnvVar = typeof requiredEnvVars[number];

/**
 * Link to the runtime configuration documentation, surfaced on the
 * misconfiguration page for remediation guidance.
 */
export const RUNTIME_CONFIG_DOCS_URL =
  "https://github.com/Pulsefy/QiuckEx/blob/main/docs/RUNTIME-CONFIG-MATRIX.md";

/**
 * Human-readable specification for each known configuration key. Only key
 * names and their *expected shape* are described here — never actual values —
 * so the misconfiguration page can guide contributors without leaking secrets.
 */
export type EnvKeySpec = {
  /** Short description of what the variable is for. */
  description: string;
  /** Expected shape or allowed values (no real secrets/tokens). */
  expected: string;
};

export const ENV_SPEC: Record<string, EnvKeySpec> = {
  NEXT_PUBLIC_QUICKEX_API_URL: {
    description: "Base URL of the QuickEx API the frontend talks to.",
    expected: "A valid absolute URL, e.g. https://api.quickex.example",
  },
  NEXT_PUBLIC_STELLAR_NETWORK: {
    description: "Target Stellar network for links and payments.",
    expected: 'One of "testnet" or "mainnet"',
  },
};

/** Look up the expected-shape spec for a configuration key, if known. */
export function getEnvKeySpec(key: string): EnvKeySpec | undefined {
  return ENV_SPEC[key];
}

// Validate environment variables
export function validateEnv(): EnvValidation {
export function validateEnv() {
  const env = resolveEnv();
  const missing: RequiredEnvVar[] = [];
  const invalid: { key: string; reason: string }[] = [];
  const production = isProductionBuild();

  // Read each variable with a literal `process.env.X` access: Next.js only
  // inlines literal accesses into browser bundles, so dynamic lookups break.
  const presence: Record<RequiredEnvVar, string | undefined> = {
    NEXT_PUBLIC_QUICKEX_API_URL: process.env.NEXT_PUBLIC_QUICKEX_API_URL,
    NEXT_PUBLIC_STELLAR_NETWORK: process.env.NEXT_PUBLIC_STELLAR_NETWORK,
  };
  for (const key of requiredEnvVars) {
    const value = presence[key];
    const value = env[key];
    if (!value || value.trim() === "") {
      missing.push(key);
    }
  }

  const network = readNetwork();
  if (network && !(NETWORKS as readonly string[]).includes(network)) {
  // Validate NEXT_PUBLIC_STELLAR_NETWORK
  const network = env.NEXT_PUBLIC_STELLAR_NETWORK;
  if (network && !["testnet", "mainnet"].includes(network.toLowerCase())) {
    invalid.push({
      key: "NEXT_PUBLIC_STELLAR_NETWORK",
      reason: `Must be either "testnet" or "mainnet", got "${network}"`,
    });
  }

  const apiUrl = readApiUrl();
  // Validate NEXT_PUBLIC_QUICKEX_API_URL is a valid URL
  const apiUrl = env.NEXT_PUBLIC_QUICKEX_API_URL;
  if (apiUrl) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(apiUrl);
    } catch {
      invalid.push({
        key: "NEXT_PUBLIC_QUICKEX_API_URL",
        reason: `Must be a valid URL, got "${apiUrl}"`,
      });
    }
    if (parsed && production) {
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        invalid.push({
          key: "NEXT_PUBLIC_QUICKEX_API_URL",
          reason: `Must use http or https, got "${parsed.protocol}"`,
        });
      } else if (isLocalhostUrl(parsed)) {
        invalid.push({
          key: "NEXT_PUBLIC_QUICKEX_API_URL",
          reason: "Must not point at localhost in production builds",
        });
      }
    }
  }

  return { missing, invalid, isValid: missing.length === 0 && invalid.length === 0 };
}

/**
 * Backend API origin for browser calls.
 *
 * Throws `EnvConfigError` in production when the URL is missing, invalid, or
 * points at localhost. Outside production it falls back to a local backend.
 */
export function getApiBaseUrl(): string {
  const apiUrl = readApiUrl();
  if (apiUrl) {
    const validation = validateEnv();
    const apiProblem = validation.invalid.some(
      (entry) => entry.key === "NEXT_PUBLIC_QUICKEX_API_URL",
    );
    if (apiProblem) throw new EnvConfigError(validation);
    return apiUrl;
  }

  if (isProductionBuild()) {
    throw new EnvConfigError({
      missing: ["NEXT_PUBLIC_QUICKEX_API_URL"],
      invalid: [],
      isValid: false,
    });
  }
  return DEV_API_FALLBACK;
}

/**
 * Non-throwing variant for module-level constants. Returns `""` when the API
 * origin cannot be trusted, so callers can render a misconfiguration state
 * instead of calling localhost.
 */
export function getApiBaseUrlOrEmpty(): string {
  try {
    return getApiBaseUrl();
  } catch {
    return "";
  }
}

/** Validated env values. Throws `EnvConfigError` if the configuration is unusable. */
export function getEnv() {
  const env = resolveEnv();
  const validation = validateEnv();
  if (!validation.isValid) {
    throw new EnvConfigError(validation);
  }
  return {
    NEXT_PUBLIC_QUICKEX_API_URL: getApiBaseUrl(),
    NEXT_PUBLIC_STELLAR_NETWORK: readNetwork() as StellarNetwork,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_ERROR_REPORTING_ENABLED: process.env.NEXT_PUBLIC_ERROR_REPORTING_ENABLED,
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION,
    logError("Environment validation failed:", {
      missing: validation.missing,
      invalid: validation.invalid,
    });
  }
  return {
    NEXT_PUBLIC_QUICKEX_API_URL: env.NEXT_PUBLIC_QUICKEX_API_URL!,
    NEXT_PUBLIC_STELLAR_NETWORK: env.NEXT_PUBLIC_STELLAR_NETWORK! as "testnet" | "mainnet",
    NEXT_PUBLIC_SITE_URL: env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_ERROR_REPORTING_ENABLED: env.NEXT_PUBLIC_ERROR_REPORTING_ENABLED,
    NEXT_PUBLIC_APP_VERSION: env.NEXT_PUBLIC_APP_VERSION,
  };
}

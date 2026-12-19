import { describe, it, expect, afterEach, vi } from "vitest";
import { getApiBaseUrl, getApiBaseUrlOrEmpty, validateEnv, EnvConfigError } from "./env";

describe("env validation", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects a missing API URL in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_QUICKEX_API_URL", "");
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "testnet");
    expect(validateEnv().missing).toContain("NEXT_PUBLIC_QUICKEX_API_URL");
    expect(() => getApiBaseUrl()).toThrow(EnvConfigError);
    expect(getApiBaseUrlOrEmpty()).toBe("");
  });

  it("rejects localhost API URLs in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_QUICKEX_API_URL", "http://localhost:4000");
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "mainnet");
    expect(validateEnv().isValid).toBe(false);
    expect(() => getApiBaseUrl()).toThrow(EnvConfigError);
  });

  it("rejects an invalid network in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_QUICKEX_API_URL", "https://api.quickex.to");
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "devnet");
    const result = validateEnv();
    expect(result.isValid).toBe(false);
    expect(result.invalid.map((i) => i.key)).toContain("NEXT_PUBLIC_STELLAR_NETWORK");
  });

  it("accepts a valid production configuration", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_QUICKEX_API_URL", "https://api.quickex.to/");
    vi.stubEnv("NEXT_PUBLIC_STELLAR_NETWORK", "mainnet");
    expect(validateEnv().isValid).toBe(true);
    expect(getApiBaseUrl()).toBe("https://api.quickex.to");
  });

  it("falls back to localhost only outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_QUICKEX_API_URL", "");
    expect(getApiBaseUrl()).toBe("http://localhost:4000");
  });
});

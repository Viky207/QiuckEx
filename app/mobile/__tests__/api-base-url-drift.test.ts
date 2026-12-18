import * as fs from 'fs';
import * as path from 'path';
import { normalizeApiBaseUrl, resolveApiBaseUrl } from '../src/config/mobile-api-base-url';
import { ENVIRONMENTS } from '../src/config/environment';

const ROOT = path.resolve(__dirname, '..');
const SKIP = new Set(['node_modules', '__tests__', '.expo', 'coverage', 'android', 'ios']);
// Files that legitimately define default URLs.
const ALLOWED = new Set(['src/config/environment.ts', 'app.config.ts']);
// Known follow-up call sites owned by in-flight work; remove entries as they migrate.
const PENDING_MIGRATION = new Set([
  'app/_layout.tsx',
  'app/payment-confirmation.tsx',
  'services/contract-registry.ts',
  'services/feedback.ts',
]);
const BAD = /localhost:3000|localhost:4000|api\.quickex\.com/;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.(test|spec|unit\.spec)\./.test(e.name)) out.push(full);
  }
  return out;
}

describe('API base URL drift', () => {
  it('no source file outside the config hardcodes a base URL', () => {
    const offenders = walk(ROOT)
      .map((f) => path.relative(ROOT, f))
      .filter((rel) => !ALLOWED.has(rel) && !PENDING_MIGRATION.has(rel))
      .filter((rel) => BAD.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('rejects insecure urls outside dev and falls back to production', () => {
    expect(normalizeApiBaseUrl('http://example.com', false)).toBeNull();
    expect(normalizeApiBaseUrl('ftp://example.com', true)).toBeNull();
    expect(normalizeApiBaseUrl('not a url', true)).toBeNull();
    expect(resolveApiBaseUrl({ envApiUrl: 'http://example.com', isDev: false })).toBe(ENVIRONMENTS.production.apiUrl);
  });

  it('prefers runtime override and strips trailing slash', () => {
    expect(
      resolveApiBaseUrl({ runtimeOverride: 'https://a.test/', extraApiUrl: 'https://b.test', isDev: false }),
    ).toBe('https://a.test');
  });
});

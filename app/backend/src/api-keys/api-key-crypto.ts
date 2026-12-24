import { randomBytes, scrypt, timingSafeEqual } from 'crypto';

/** Environment prefixes. `live` keys are for mainnet, `test` keys for testnet. */
export const KEY_ENV_PREFIXES = { live: 'qx_live_', test: 'qx_test_' } as const;
export type KeyEnvironment = keyof typeof KEY_ENV_PREFIXES;

/** `qx_live_` / `qx_test_` plus 8 public id characters: the indexed lookup prefix. */
export const PUBLIC_PREFIX_LENGTH = 16;
/** Length used by keys issued before the public-prefix scheme (`qx_live_` + 3 chars). */
export const LEGACY_PREFIX_LENGTH = 11;

const SCRYPT_KEYLEN = 32;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_HASH_PREFIX = 'scrypt$';

/** Maps the server's NETWORK setting onto the key environment it accepts. */
export function keyEnvironmentForNetwork(network: string | undefined): KeyEnvironment {
  return network === 'mainnet' ? 'live' : 'test';
}

/** Reads the environment a raw key was issued for, or null if it has no recognised prefix. */
export function parseKeyEnvironment(rawKey: string): KeyEnvironment | null {
  if (rawKey.startsWith(KEY_ENV_PREFIXES.live)) return 'live';
  if (rawKey.startsWith(KEY_ENV_PREFIXES.test)) return 'test';
  return null;
}

export function publicPrefixOf(rawKey: string, length = PUBLIC_PREFIX_LENGTH): string {
  return rawKey.slice(0, length);
}

export function generateRawKey(environment: KeyEnvironment): string {
  const publicId = randomBytes(4).toString('hex'); // 8 chars
  const secret = randomBytes(24).toString('hex');
  return `${KEY_ENV_PREFIXES[environment]}${publicId}${secret}`;
}

function deriveScrypt(secret: string, salt: Buffer, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, keylen, (err, derived) => (err ? reject(err) : resolve(derived)));
  });
}

/** Salted scrypt digest, stored as `scrypt$<saltHex>$<hashHex>`. */
export async function hashKeySecret(rawKey: string): Promise<string> {
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const derived = await deriveScrypt(rawKey, salt, SCRYPT_KEYLEN);
  return `${SCRYPT_HASH_PREFIX}${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function isScryptHash(stored: string): boolean {
  return stored.startsWith(SCRYPT_HASH_PREFIX);
}

/** Recomputes the digest and compares with timingSafeEqual (no early exit on mismatch). */
export async function matchesScryptHash(rawKey: string, stored: string): Promise<boolean> {
  const [, saltHex, hashHex] = stored.split('$');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await deriveScrypt(rawKey, Buffer.from(saltHex, 'hex'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

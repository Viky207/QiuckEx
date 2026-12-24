# X-Ray Proof Specification (`verify_proof`)

Issue: #456 · Status: **Experimental — testnet MVP stub, not zero-knowledge**

This document defines the on-chain proof format accepted by
`QuickexContract::verify_proof` (`contracts/quickex/src/zk_verifier.rs`). The
backend uses it to submit X-Ray privacy proofs to the Soroban contract.

> [!WARNING]
> Version `0x01` is a **hash-commitment opening**, not a zero-knowledge proof.
> Submitting the proof reveals the amount and blinding factor to anyone reading
> the transaction. It provides hiding *until* the proof is submitted and
> binding at all times. Do not market it as ZK privacy. Mainnet use is blocked
> (see [CAPABILITY-MAP.md](../../../docs/CAPABILITY-MAP.md)).

## Contract interface

```rust
/// Pure view: no storage, no auth, no events. Never panics on malformed input.
fn verify_proof(env: Env, commitment: BytesN<32>, proof: Bytes) -> bool;

/// Reference helper for client conformance testing.
/// Errors: InvalidAmount (100) if amount < 0.
fn create_xray_commitment(env: Env, amount: i128, blinding: BytesN<32>)
    -> Result<BytesN<32>, QuickexError>;
```

`verify_proof` returns `true` only when `proof` is a well-formed, supported
version **and** it opens `commitment`. Every other case returns `false`
(unknown version, wrong length, negative amount, mismatch).

## Proof envelope

Every proof starts with a 1-byte version tag so new proof systems can be
added behind the same entry point without changing the contract ABI.

| Version | Scheme | Status |
|---|---|---|
| `0x00` | — | Invalid (always `false`) |
| `0x01` | SHA-256 hash-commitment opening | **Implemented** (testnet-only; disabled on mainnet) |
| `0x02` | Groth16 over BLS12-381 | **Implemented** (Soroban `bls12_381` host primitives) |
| `0x03`–`0xFF` | — | Reserved, returns `false` |

## Version `0x01` — SHA-256 hash-commitment opening

### Commitment

```text
commitment = SHA256( DOMAIN_TAG || 0x01 || BE128(amount) || blinding )
```

| Field | Size | Encoding |
|---|---|---|
| `DOMAIN_TAG` | 22 bytes | ASCII `QUICKEX_XRAY_COMMIT_V1` |
| version | 1 byte | `0x01` |
| `amount` | 16 bytes | Big-endian two's-complement `i128`, must be `>= 0` |
| `blinding` | 32 bytes | Uniformly random, from a CSPRNG, never reused |

The domain tag separates X-Ray commitments from escrow amount commitments
(`KECCAK256(XDR(owner) || BE128(amount) || salt)`, see `commitment.rs`), so a
value from one scheme can never verify under the other.

### Proof

Exactly **49 bytes**:

```text
offset  0       1                     17                                49
        +-------+---------------------+----------------------------------+
        | 0x01  |  BE128(amount) (16) |        blinding (32)             |
        +-------+---------------------+----------------------------------+
```

### Verification algorithm

1. If `proof` is empty or `proof[0] != 0x01` → `false`.
2. If `len(proof) != 49` → `false`.
3. Decode `amount = i128::from_be_bytes(proof[1..17])`; if `amount < 0` → `false`.
4. `blinding = proof[17..49]`.
5. Return `SHA256(DOMAIN_TAG || 0x01 || proof[1..17] || blinding) == commitment`.

### Test vector

```text
amount     = 1500000           (0x0000000000000000000000000016E360)
blinding   = 0xA5 repeated 32 times
proof      = 01 000000000000000000000000 0016E360 A5A5…A5   (49 bytes)
commitment = SHA256("QUICKEX_XRAY_COMMIT_V1" || 01 || 00…0016E360 || A5…A5)
```

`zk_verifier_test.rs` contains an independent reference implementation used to
cross-check the contract; backend implementations should reproduce
`create_xray_commitment` byte-for-byte.

### Backend example (TypeScript)

```ts
import { createHash, randomBytes } from 'crypto';

const TAG = Buffer.from('QUICKEX_XRAY_COMMIT_V1', 'ascii');

function be128(amount: bigint): Buffer {
  if (amount < 0n) throw new Error('amount must be >= 0');
  const b = Buffer.alloc(16);
  b.writeBigUInt64BE(amount >> 64n, 0);
  b.writeBigUInt64BE(amount & 0xffffffffffffffffn, 8);
  return b;
}

export function makeXrayProof(amount: bigint) {
  const blinding = randomBytes(32);
  const amt = be128(amount);
  const commitment = createHash('sha256')
    .update(Buffer.concat([TAG, Buffer.from([0x01]), amt, blinding]))
    .digest();                                        // BytesN<32>
  const proof = Buffer.concat([Buffer.from([0x01]), amt, blinding]); // 49 bytes
  return { commitment, proof, blinding };
}
```

## Security properties and limitations

| Property | v0x01 |
|---|---|
| Binding | Yes (SHA-256 collision resistance) |
| Hiding before submission | Yes (32-byte random blinding) |
| Hiding after submission | **No** — amount and blinding are public in the tx |
| Sender privacy | **No** — the submitter is visible on-chain |
| Range proof | Only `amount >= 0` is checked |
| Replay protection | None at the verifier; callers that act on a proof must track spent commitments |

## Version `0x02` — Groth16 over BLS12-381

Version `0x02` implements zero-knowledge Groth16 verification using Soroban's
native `env.crypto().bls12_381()` host primitives (`g1_add`, `g1_mul`,
`pairing_check`). See [ADR 0008](../../../docs/adr/0008-groth16-bls12-381-zk-verifier.md).

### Proof layout (449 bytes)

```text
offset  0       1         97         289        385              417            449
        +-------+---------+----------+----------+----------------+--------------+
        | 0x02  | A (96B) | B (192B) | C (96B)  | commitment(32) | nullifier(32)|
        +-------+---------+----------+----------+----------------+--------------+
```

| Field | Size | Encoding |
|---|---|---|
| version | 1 byte | `0x02` |
| `A` | 96 bytes | Uncompressed BLS12-381 G1 affine point (`x \|\| y`, big-endian) |
| `B` | 192 bytes | Uncompressed BLS12-381 G2 affine point (`x_c1 \|\| x_c0 \|\| y_c1 \|\| y_c0`, big-endian) |
| `C` | 96 bytes | Uncompressed BLS12-381 G1 affine point (`x \|\| y`, big-endian) |
| `commitment` | 32 bytes | Public input 1, canonical `Fr` scalar; must equal `commitment` argument |
| `nullifier` | 32 bytes | Public input 2, canonical `Fr` scalar |

### Verifying key storage

Registered via admin/governance-gated `set_zk_verifying_key(caller, vk)` and
stored in contract instance storage under `DataKey::ZkVerifyingKey`:

- `alpha_g1: BytesN<96>` (G1)
- `beta_g2: BytesN<192>` (G2)
- `gamma_g2: BytesN<192>` (G2)
- `delta_g2: BytesN<192>` (G2)
- `ic: Vec<BytesN<96>>` (exactly 3 G1 points: `ic[0]`, `ic[1]`, `ic[2]`)

### Verification equation

1. Check `proof.len() == 449` and `vk` is present with `vk.ic.len() == 3`.
2. Check `proof[385..417] == commitment`.
3. Validate uncompressed G1/G2 encodings (flags, non-zero proof points, field bounds `< p`) and scalar bounds (`< r`).
4. Compute `vk_x = ic[0] + Fr(commitment) * ic[1] + Fr(nullifier) * ic[2]`.
5. Return `pairing_check([(-A, B), (alpha, beta), (vk_x, gamma), (C, delta)])`.

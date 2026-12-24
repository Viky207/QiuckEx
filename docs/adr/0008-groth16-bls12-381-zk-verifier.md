# ADR 0008: Groth16 over BLS12-381 Verifier Path (Version `0x02`)

- **Status:** Accepted
- **Date:** 2026-12-24
- **Issues:** #697, #456

## Context

`zk_verifier.rs` originally shipped with proof version `0x01`, a plaintext SHA-256 hash-commitment opening that reveals `amount` and `blinding` on-chain when submitted. While suitable for testnet integration testing, `0x01` does not provide zero-knowledge privacy and must never be accepted on mainnet.

Soroban Protocol 22+ (exposed via `soroban-sdk` 29's `env.crypto().bls12_381()`) provides native host functions for BLS12-381 curve arithmetic (`g1_add`, `g1_mul`) and multi-pairing checks (`pairing_check`), enabling on-chain Groth16 verification within Soroban per-transaction CPU and memory ceilings.

## Decision

1. **Proof Version `0x02` Envelope (449 bytes fixed):**
   - `offset 0..1`: version byte `0x02`
   - `offset 1..97`: proof element `A` (uncompressed BLS12-381 G1 affine point, 96 bytes)
   - `offset 97..289`: proof element `B` (uncompressed BLS12-381 G2 affine point, 192 bytes)
   - `offset 289..385`: proof element `C` (uncompressed BLS12-381 G1 affine point, 96 bytes)
   - `offset 385..417`: public input 1 — `commitment` (32-byte big-endian scalar in `Fr`)
   - `offset 417..449`: public input 2 — `nullifier` (32-byte big-endian scalar in `Fr`)

2. **Verifying Key Storage:**
   - Stored in contract instance storage under `DataKey::ZkVerifyingKey` as `ZkVerifyingKey { alpha_g1, beta_g2, gamma_g2, delta_g2, ic }`, where `ic.len() == 3` (`ic[0]` constant term, `ic[1]` for `commitment`, `ic[2]` for `nullifier`).
   - Managed via admin/governance-gated `set_zk_verifying_key(caller, vk)` which validates all G1/G2 encodings and emits `ZkVerifyingKeyUpdatedEvent`.

3. **Non-Panicking Validation:**
   - Before invoking BLS12-381 host functions, `verify_proof` validates exact byte length (`449`), checks that `pub_commitment == commitment`, checks uncompressed encoding flags (`top 3 bits == 0`), rejects identity/all-zero proof elements, and validates base-field coordinates (`< p`) and scalar inputs (`< r`).
   - Any malformed input, tampered proof, or missing verifying key returns `false` without panicking.

4. **Mainnet Gating of Version `0x01`:**
   - Version `0x01` is gated behind `#[cfg(not(feature = "mainnet"))]` and an admin-controllable `DataKey::ZkPlaintextOpeningAllowed` storage flag so mainnet builds and hardened deployments cannot accept plaintext openings.

## Consequences

- `QuickexContract::verify_proof(commitment, proof)` preserves its existing ABI while upgrading from plaintext openings to zero-knowledge Groth16 verification.
- Off-chain provers must produce uncompressed BLS12-381 G1/G2 points matching Soroban's host encoding and encode public inputs as canonical `Fr` scalars.

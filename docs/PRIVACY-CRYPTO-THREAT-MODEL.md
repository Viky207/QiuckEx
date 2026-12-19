# Privacy & Cryptographic Threat Model

This appendix extends [`docs/CUSTODY-TRUST-MODEL.md`](./CUSTODY-TRUST-MODEL.md) (which covers core escrow custody invariants `INV-01..INV-10`) with a formal adversarial model for the privacy and zero-knowledge components:

- `stealth.rs` — stealth address derivation, ephemeral keys, and claim nullifiers.
- `privacy.rs` — X-Ray commitment creation (`create_xray_commitment`) and `0x01`/`0x02` commitment handling.
- `zk_verifier.rs` — Groth16 verification path for `0x02` commitments.

It is the reference threat model auditors and contributors must consult before any X-Ray privacy claim is marketed to users. See also [`app/contract/docs/ZK-PROOF-SPEC.md`](../app/contract/docs/ZK-PROOF-SPEC.md) for the proof format specification.

## Status Legend

| Status | Meaning |
| --- | --- |
| **Live** | Implemented and enforced in the current codebase. |
| **Experimental** | Implemented behind the `Experimental` tag; guarantees are not yet audited and must not be relied on for user-facing privacy claims. |
| **Planned** | Not yet implemented; listed so the threat is tracked against the `0x02` Groth16 roadmap. |

## Guarantee Boundary: `0x01` vs `0x02`

X-Ray commitments carry a version tag. The two versions provide fundamentally different guarantees and must never be conflated:

| Property | `0x01` (testnet stub) | `0x02` (Groth16) |
| --- | --- | --- |
| Commitment contents | Plaintext commitment payload | Groth16 proof + public inputs |
| Hiding of amount/recipient | **None** — payload is readable on-chain | **Experimental** — depends on circuit soundness and trusted setup |
| Nullifier unlinkability | **None** — nullifier derived from plaintext data | **Experimental** — nullifier bound inside the circuit |
| Verifier | Structural/format check only | `zk_verifier.rs` Groth16 verification |
| Status | **Live** (testnet stub) | **Experimental** |

The `0x01` path is a **testnet stub**. It provides no confidentiality, no unlinkability, and no zero-knowledge guarantee. Any documentation, UI copy, or marketing that implies privacy for `0x01` commitments is incorrect.

## Threat Scenarios

### T-PRIV-01: RPC eavesdropping / metadata leakage on `create_xray_commitment`

- **Description:** A caller invoking `create_xray_commitment` over a public or untrusted RPC endpoint leaks the commitment preimage, sender identity, and timing to the RPC operator. The operator can correlate the request with the on-chain transaction and deanonymize the recipient.
- **Affected components:** `privacy.rs` (`create_xray_commitment`), client RPC layer.
- **Mitigation:** Clients must construct commitments locally and submit only the final commitment/proof; RPC providers must not log request bodies for privacy endpoints. Documented guidance requires users to use a trusted or self-hosted RPC for X-Ray operations.
- **Status:** **Experimental** (guidance documented; no protocol-level enforcement).

### T-PRIV-02: Front-running stealth claims

- **Description:** An observer who sees a pending stealth claim transaction can front-run it, claiming the funds first or griefing the legitimate claimant by consuming the nullifier.
- **Affected components:** `stealth.rs` (claim path), `privacy.rs`.
- **Mitigation:** Claims are authorized by a nullifier bound to the stealth address and ephemeral key; a front-runner without the ephemeral private key cannot produce a valid claim. Nullifier consumption is idempotent and reverts on replay. Residual risk: mempool visibility of claim timing.
- **Status:** **Live** (nullifier authorization); **Experimental** (unlinkability of claim timing).

### T-PRIV-03: Timing / amount correlation

- **Description:** An observer correlates deposit and claim transactions by amount and block timing, linking sender and recipient even when addresses differ.
- **Affected components:** `stealth.rs`, `privacy.rs`.
- **Mitigation:** Stealth addresses break direct address linkage. Amount/timing correlation is **not** mitigated by `0x01` (plaintext amounts). For `0x02`, amount hiding depends on the Groth16 circuit and is **Experimental**. Users should avoid unique amounts and predictable timing.
- **Status:** **Experimental** (`0x02`); **not mitigated** for `0x01`.

### T-PRIV-04: Nullifier linkability

- **Description:** If a nullifier is derived deterministically from public data, an observer can link multiple claims to the same stealth address or detect reuse.
- **Affected components:** `stealth.rs` (nullifier derivation), `privacy.rs`.
- **Mitigation:** Nullifiers are derived from the ephemeral key and stealth address secret so that only the holder can compute them; the contract stores consumed nullifiers to prevent replay. For `0x02`, the nullifier is bound inside the Groth16 circuit so it is not revealed in plaintext.
- **Status:** **Live** (replay prevention); **Experimental** (unlinkability under `0x02`).

### T-PRIV-05: Ephemeral-key reuse

- **Description:** Reusing an ephemeral key across multiple stealth payments allows an observer to link the resulting stealth addresses to a single sender.
- **Affected components:** `stealth.rs` (ephemeral key generation).
- **Mitigation:** Clients must generate a fresh ephemeral key per payment. The contract cannot enforce client-side key freshness; this is a documented client requirement.
- **Status:** **Experimental** (client-enforced; not verifiable on-chain).

### T-PRIV-06: Malicious hook reentrancy

- **Description:** A malicious hook invoked during commitment creation or claim processing re-enters the privacy entry points, corrupting nullifier state or double-claiming.
- **Affected components:** `privacy.rs`, `stealth.rs`, hook dispatch.
- **Mitigation:** Nullifier consumption is recorded before any external hook call and is checked on entry; reentrant calls observe the consumed nullifier and revert. Hook invocation is bounded to the documented hook interface.
- **Status:** **Live** (nullifier-before-hook ordering); **Experimental** (full reentrancy audit pending).

### T-PRIV-07: `0x01` vs `0x02` downgrade attacks

- **Description:** An attacker or misconfigured client submits a `0x01` plaintext commitment where a `0x02` Groth16 proof is expected, or a verifier accepts a `0x01` commitment as if it carried `0x02` guarantees, exposing plaintext data or bypassing proof verification.
- **Affected components:** `privacy.rs` (version dispatch), `zk_verifier.rs` (verification path).
- **Mitigation:** The commitment version tag is part of the commitment and is checked explicitly; `0x02` verification requires a valid Groth16 proof and rejects `0x01` payloads. Clients must pin the expected version. The `0x01` path is documented as a testnet stub with no privacy guarantees.
- **Status:** **Live** (version dispatch and rejection); **Experimental** (`0x02` verifier soundness pending audit).

## Cryptographic Audit Exit Criteria

The `Experimental` tag on X-Ray privacy (`0x02` Groth16) may be removed only when **all** of the following objective criteria are met:

1. **Independent audit:** A third-party cryptographic audit of `stealth.rs`, `privacy.rs`, and `zk_verifier.rs` is completed with no unresolved high or critical findings.
2. **Circuit soundness:** The Groth16 circuit is formally specified, and its soundness and completeness are reviewed, including nullifier binding and amount hiding.
3. **Trusted setup:** The Groth16 trusted setup ceremony is documented, reproducible, and its toxic waste is verifiably destroyed (or a transparent setup is adopted).
4. **Verifier hardening:** `zk_verifier.rs` rejects malformed proofs, wrong public inputs, and `0x01` payloads presented as `0x02`; negative test vectors are committed.
5. **Nullifier unlinkability:** A written analysis demonstrates that nullifiers reveal no linkable information beyond replay prevention, validated by test vectors.
6. **Downgrade resistance:** Tests confirm that `0x01` commitments cannot be accepted where `0x02` is required, and that version tags are enforced end-to-end.
7. **Reentrancy review:** Hook reentrancy paths are audited and covered by regression tests.
8. **Documentation parity:** This threat model, `docs/CUSTODY-TRUST-MODEL.md`, and `app/contract/docs/ZK-PROOF-SPEC.md` are updated to reflect the audited guarantees, and all links validate under `scripts/docs-check/` and `scripts/governance/check.mjs`.

Until every criterion is satisfied, X-Ray `0x02` privacy remains **Experimental** and must not be marketed as providing confidentiality or unlinkability.

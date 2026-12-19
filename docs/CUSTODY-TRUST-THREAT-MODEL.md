# QuickEx Custody Boundaries, Trust Assumptions, and Threat Mitigations

This document outlines the security architecture, custody boundaries, trust assumptions, and threat mitigations across all four QuickEx application surfaces (`app/frontend`, `app/backend`, `app/mobile`, and `app/contract`).

It serves as the formal security baseline for maintaining self-custody and enforcing the core protocol invariants defined in [INVARIANTS.md](./INVARIANTS.md).

---

## 1. Custody Boundaries

QuickEx is engineered strictly as a **non-custodial** protocol. The platform never holds, transfers, or exercises custody over user assets outside of trustless on-chain Soroban smart contracts.

```
       ┌────────────────────────────────────────────────────────┐
       │                 CLIENT CUSTODY BOUNDARY                │
       │                                                        │
       │   Frontend (Freighter / Albedo / Web3 Wallet)          │
       │   Mobile (SecureStore / Device Hardware Keystore)      │
       │                                                        │
       │   [Private Keys] ────────► [Client-Side Signer]        │
       └──────────────────────────────┬─────────────────────────┘
                                      │ Signed XDR / Auth
                                      ▼
┌───────────────────────────┐      ┌───────────────────────────┐
│     BACKEND SERVICES      │      │      STELLAR NETWORK      │
│  (Untrusted Coordinator)  │      │     (On-Chain Ledger)     │
│                           │      │                           │
│ • Unsigned XDR compose    │      │ • Horizon / Soroban RPC   │
│ • Route discovery         │      │ • Soroban Escrow Contract │
│ • Event indexing          │      │   - Funds held in escrow  │
│ • Scam heuristics         │      │   - Enforces INV-01..10   │
│ • No User Private Keys    │      │                           │
└───────────────────────────┘      └───────────────────────────┘
```

### 1.1 Client-Side Custody (`app/frontend`, `app/mobile`)
- **Key Isolation**: Private keys (Stellar seed words, Secret Keys starting with `S...`) are generated, stored, and managed solely on the client device.
  - On web (`app/frontend`), keys reside exclusively inside user-controlled browser extension wallets (Freighter, Albedo, Lobstr).
  - On mobile (`app/mobile`), keys and session seeds are persisted using hardware-backed encrypted storage (`expo-secure-store` / `services/security*.ts`). They are never synchronized to backend servers.
- **Signing Exclusivity**: All state-mutating transactions (escrow funding, fulfillment, refund claims, dispute initiation) are signed locally by the user.

### 1.2 Backend Operational Boundary (`app/backend`)
- **Zero Custody Invariant**: The backend server never possesses user private keys.
- **Unsigned Transaction Construction**: Backend endpoints (`POST /transactions/compose`, `POST /transactions/build`, `POST /stellar/path-preview`) only build unsigned transaction envelopes (XDR). The client inspects the decoded operations before providing local cryptographic authorization.
- **Server-Side Key Isolation**: The optional `STELLAR_SECRET_KEY` configured in the backend environment is strictly dedicated to protocol fee relayer actions or operational probes. When omitted, the backend boots safely in read-only mode (`validateCriticalConfig` in `main.ts`). Server keys cannot withdraw or redirect escrow balances.

### 1.3 Smart Contract Escrow Custody (`app/contract`)
- **Autonomous Escrow**: Escrow deposits (`src/escrow.rs`, `src/commitment.rs`) lock funds directly inside the Soroban contract instance on the Stellar ledger.
- **Deterministic Settlement**: Funds can only leave contract storage through authenticated contract transitions:
  - Fulfill: Releases escrow principal to the pre-designated merchant (`INV-02`).
  - Refund: Returns escrow principal to the customer after expiration (`INV-02`, `INV-06`).
  - Dispute Resolution: Executable only by the designated arbiter (`INV-08`).
- **Emergency Halt Isolation**: If `activate_emergency_mode` is triggered, all funds remain permanently locked in the contract until an audited governance upgrade is enacted. No administrator can drain or seize trapped assets.

---

## 2. Trust Assumptions

| Component | Trust Level | Justification & Mitigations |
|---|---|---|
| **User Wallet** | Fully Trusted | The user's device is responsible for safeguarding their private keys. Hardware wallet integration and PIN-protected SecureStore mitigate key theft. |
| **Backend API** | Untrusted Coordinator | The backend can fail, drop events, or delay responses, but **cannot steal funds** because it lacks signing capabilities. |
| **Stellar Horizon / RPC** | Semi-Trusted | QuickEx relies on Stellar validators for consensus and finality. RPC timeouts or split-brain forks are mitigated via multiple fallback endpoints and idempotency. |
| **Contract Admin** | Restricted Operator | The contract administrator can pause entrypoints or rotate the fee collector address, but **cannot alter past escrows** or redirect balances. |
| **Third-Party Oracles** | Deferred / Untrusted | In MVP, external price oracles are stubbed (`src/oracle.rs`); fee logic uses static on-chain basis points to eliminate oracle manipulation vectors. |

---

## 3. Threat Model & Mitigations

### 3.1 Replay Attacks & Duplicate Settlements (INV-04, INV-07)
- **Threat**: An adversary intercepts a valid payment or contract call and attempts to broadcast it multiple times.
- **Mitigation**:
  1. Stellar native transaction sequence numbers prevent replaying identical transaction envelopes.
  2. Soroban escrows require unique `(creator, nonce)` pairs (`INV-07`). Nonce consumption is verified atomically in on-chain storage.
  3. Terminal states (`Fulfilled`, `Refunded`, `DisputeResolved`) are recorded permanently; any subsequent settlement attempt fails immediately with `INV-04: No Double-Settlement`.

### 3.2 Unauthorized Fund Release & Confiscation (INV-02, INV-08)
- **Threat**: A rogue operator, compromised backend, or malicious peer attempts to claim another party's escrowed tokens.
- **Mitigation**:
  1. Every mutating contract function calls `Address::require_auth()` against the transaction invoker.
  2. Withdrawals strictly check recipient equality against the escrow record created at deposit time.
  3. The contract contains no backdoor withdrawal or administrative clawback method.

### 3.3 Overpayment and Conservation of Value (INV-01, INV-03, INV-10)
- **Threat**: Integer overflow or miscalculated fee deductions cause tokens to be minted, leaked, or drained from neighboring escrows.
- **Mitigation**:
  1. Safe arithmetic is enforced throughout Rust contracts; arithmetic overflow panics automatically rollback the transaction.
  2. Total funds disbursed (`merchant_amount + protocol_fee`) cannot exceed deposited principal (`INV-03`).
  3. Platform fees are capped by an immutable on-chain fee ceiling (`INV-10`).

### 3.4 Phishing, Scam Links, and Malicious Routing
- **Threat**: Attackers distribute fake payment links or fraudulent assets mimicking reputable tokens (e.g. counterfeit USDC).
- **Mitigation**:
  1. The backend runs a dedicated scam alert analysis service (`scam-alerts.service.ts`) evaluating domain reputation, creator history, and destination anomalies.
  2. The asset directory (`GET /stellar/verified-assets`) verifies issuer public keys against official SEP-0001 domain TOML declarations.
  3. Clients display asset contract IDs and issuer addresses prominently prior to signing.

### 3.5 Dependency Failure & Network Partition (Degraded-Mode Operation)
- **Threat**: Backend crashes, Horizon node latency spikes, or Supabase database becomes unavailable.
- **Mitigation**:
  1. **Direct Submission Fallback**: Clients can submit signed XDR envelopes directly to Stellar public Horizon nodes (`https://horizon.stellar.org`) bypassing the QuickEx backend.
  2. **Mobile Offline Action Queue**: The mobile client queues signed actions locally and replays them idempotently once connectivity returns.
  3. **Read-Only Boot**: Missing critical configuration degrades the backend to read-only mode rather than failing open.

---

## 4. Privacy & Cryptographic Threat Model (Stealth Addresses, Key Rotation, Groth16 X-Ray)

This appendix formally models adversarial threats in `app/contract/src/stealth.rs`, `app/contract/src/privacy.rs`, and `app/contract/src/zk_verifier.rs`. It is the required reference for auditors and contributors implementing X-Ray `0x02` Groth16 verification, and must be read before any privacy claim is marketed to users.

### 4.1 Guarantee Tiers: `0x01` Stub vs `0x02` Groth16

| Tier | Commitment Format | Cryptographic Guarantee | Status |
|---|---|---|---|
| **`0x01` plaintext commitment** | `0x01 \|\| commitment_bytes` | **None.** The commitment payload is stored and emitted in plaintext on-chain. It is a testnet stub for integration testing only and provides **no** hiding, **no** binding beyond the stored bytes, and **no** unlinkability. | **Live (testnet stub)** |
| **`0x02` Groth16 X-Ray** | `0x02 \|\| proof \|\| public_inputs` | Intended to provide zero-knowledge proof of commitment validity without revealing the preimage, plus nullifier-based double-claim prevention. | **Experimental** |

> **Non-negotiable**: Any documentation, UI copy, or marketing that describes X-Ray privacy must state that `0x01` is a plaintext testnet stub and that `0x02` Groth16 is `Experimental` until the audit exit criteria in §4.4 are met.

### 4.2 Threat Catalog

| ID | Threat Scenario | Affected Surface | Mitigation | Status |
|---|---|---|---|---|
| **PRIV-01** | **RPC eavesdropping / metadata leakage on `create_xray_commitment`**: An observer of Soroban RPC traffic or ledger events correlates the caller address, timestamp, and amount with the commitment, deanonymizing the recipient. | `privacy.rs`, `zk_verifier.rs` | Commitments are emitted without plaintext preimages under `0x02`; clients should submit via privacy-preserving RPC or relayers. Under `0x01` the payload is plaintext and **must not** be treated as private. | `0x01`: **Live (leaky by design)** / `0x02`: **Experimental** |
| **PRIV-02** | **Front-running stealth claims**: A mempool observer sees a claim transaction and submits a competing claim with a higher fee to redirect the stealth payout. | `stealth.rs` | Claims are bound to the one-time stealth address derived from the ephemeral key; only the holder of the corresponding spend key can produce a valid authorization. Claim ordering must not be the sole access control. | **Live** (auth binding) / **Experimental** (full stealth set) |
| **PRIV-03** | **Timing / amount correlation**: Distinct escrows with identical amounts or adjacent ledger timestamps are linked to the same user. | `privacy.rs` | Amounts and timing are not hidden by the contract; clients should batch or pad where feasible. Documented as a residual leak, not a solved problem. | **Live (residual leak)** |
| **PRIV-04** | **Nullifier linkability**: Reuse of a nullifier across two claims reveals that both claims belong to the same commitment, or a nullifier is accepted twice enabling double-claim. | `privacy.rs`, `zk_verifier.rs` | Nullifiers are recorded in persistent contract storage on first use and rejected on replay. Nullifier derivation must be domain-separated per commitment. | **Experimental** (`0x02` only) |
| **PRIV-05** | **Ephemeral-key reuse**: A client reuses an ephemeral public key across multiple stealth outputs, collapsing unlinkability. | `stealth.rs` | Ephemeral keys must be generated fresh per output; the contract cannot enforce client-side randomness, so this is a client obligation documented here and in the ZK proof spec. | **Live (client obligation)** |
| **PRIV-06** | **Malicious hook reentrancy**: A token or hook invoked during commitment creation or claim re-enters the contract to observe or mutate privacy state mid-transition. | `privacy.rs`, `zk_verifier.rs` | State transitions follow checks-effects-interactions: nullifier and commitment state are written before any external call, and re-entrant entrypoints observe the already-updated state. | **Live** |
| **PRIV-07** | **`0x01` vs `0x02` downgrade attack**: An adversary or misconfigured client submits a `0x01` plaintext commitment where a `0x02` proof was expected, silently downgrading privacy guarantees. | `zk_verifier.rs` | The commitment version byte is part of the stored record and is checked at verification time; `0x02` verification paths must reject `0x01` payloads and vice versa. Downgrade must fail closed. | **Live (version check)** / **Experimental** (`0x02` path) |

### 4.3 Status Definitions

- **Live**: Implemented and enforced in the current contract code path.
- **Experimental**: Implemented behind the `0x02` Groth16 path and **not** covered by a completed external cryptographic audit. Must not be marketed as production privacy.

### 4.4 Cryptographic Audit Exit Criteria (Removing the `Experimental` Tag)

The `Experimental` tag on X-Ray `0x02` privacy may be removed only when **all** of the following are satisfied and evidenced in the repository:

1. **Independent audit**: A third-party cryptographic audit of the Groth16 circuit, trusted setup, and `zk_verifier.rs` verification logic is completed with no unresolved high or critical findings.
2. **Trusted setup provenance**: The circuit's proving and verifying keys are reproducibly generated, and the ceremony transcript or deterministic setup parameters are published and verifiable.
3. **Soundness and completeness tests**: Property-based and negative tests demonstrate that malformed proofs, replayed nullifiers, and `0x01`/`0x02` version mismatches are rejected.
4. **Nullifier uniqueness**: On-chain tests prove a nullifier cannot be consumed twice and that nullifier derivation is domain-separated per commitment.
5. **Downgrade resistance**: Tests prove a `0x02` verification path rejects `0x01` plaintext payloads and that version bytes are authenticated.
6. **Metadata leakage disclosure**: Residual leaks (PRIV-01, PRIV-03, PRIV-05) are documented in user-facing material, and no marketing claim contradicts §4.1.
7. **Specification alignment**: `app/contract/docs/ZK-PROOF-SPEC.md` is updated to match the audited circuit and this threat model.

Until every criterion is met, `0x02` remains **Experimental** and `0x01` remains a **plaintext testnet stub**.

---

## 5. Related Documents

- [INVARIANTS.md](./INVARIANTS.md) — Core protocol invariants (`INV-01..INV-10`).
- [ZK-PROOF-SPEC.md](../app/contract/docs/ZK-PROOF-SPEC.md) — X-Ray `0x01`/`0x02` proof specification.

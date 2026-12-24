# Escrow Incident Response Runbook

This runbook defines the step-by-step operational response when a live QuickEx escrow is flagged `irreconcilable`, stuck in `Disputed`, or impacted by Soroban ledger state archival (TTL expiration).

> **Related Documents**
> - [Observability & Operations](./OBSERVABILITY-OPERATIONS.md)
> - [Mainnet Promotion & Governance](./MAINNET-PROMOTION-AND-GOVERNANCE.md)
> - [System Invariants](./INVARIANTS.md)
> - [Emergency Pause Runbook](../app/contract/docs/EMERGENCY_PAUSE_RUNBOOK.md)

---

## 1. Non-Custodial Guardrails (Read First)

QuickEx is strictly **self-custodial** ([ADR 0001](./adr/0001-self-custody-no-intermediary-custody.md), `INV-01`, `INV-02`, `INV-08`). Before touching any tool:

- **What operators CAN do**:
  - Inspect read-only on-chain state via Horizon and Soroban RPC / CLI.
  - Inspect redacted `SupportBundle` diagnostics and `reconciliation_runs` divergence records.
  - Restore archived Soroban contract/entry TTL state (`stellar contract restore`)—anyone may pay rent to restore archived ledger entries without custody of funds.
  - Trigger backend indexer replays or cursor resets to heal off-chain read projections.
  - Pause new entrypoint writes (`set_pause_flags`) via the **Operator** or **Pauser** role, or escalate to **Admin** multisig governance.
- **What operators CANNOT do**:
  - Operators **cannot** move, redirect, seize, or unilaterally release/refund user funds in escrow.
  - Operators **cannot** request or handle user secret keys (`S...`), mnemonics, or raw unsigned-to-signed wallet bypasses.
  - Operators **cannot** resolve a `Disputed` escrow without the designated `Role::Arbiter` on-chain authorization.

### Privacy & Redaction Reminder (`INV-19`)

> **WARNING (`INV-19`)**: Never paste raw `SupportBundle` payloads, user emails, IP addresses, JWTs, API keys (`qx_live_...`), or Stellar secret keys into Slack, GitHub issues, or incident tickets. Always use the redacted bundle export and reference only opaque IDs (`escrow_id`, `commitment_hash`, `tx_hash`, `ledger_sequence`).

---

## 2. Triage Decision Tree

```mermaid
flowchart TD
    A["Escrow Incident Alert"] --> B{"Incident Type?"}
    B -->|"Flagged irreconcilable"| C["Check reconciliation divergence code"]
    B -->|"Stuck in Disputed"| D["Inspect on-chain dispute & timeout"]
    B -->|"Missing / archived state"| E["Check Soroban TTL / ledger archival"]

    C --> C1["Compare DB projection vs Soroban RPC"]
    C1 -->|"Indexer lag / missed event"| C2["Replay Soroban indexer cursor"]
    C1 -->|"True on-chain / DB mismatch"| C3["Escalate to Engineering + Arbiter"]

    D --> D1["Verify dispute_timeout_secs & arbiter"]
    D1 -->|"Timeout not elapsed"| D2["Await arbiter resolution"]
    D1 -->|"Timeout elapsed / arbiter offline"| D3["Escalate to Governance Multisig"]

    E --> E1["Simulate read via Soroban CLI"]
    E1 -->|"Archived entry detected"| E2["Run stellar contract restore"]
    E1 -->|"Entry live"| C1
```

---

## 3. Read-Only Inspection Commands

All commands below are **read-only** and safe to run during initial triage. Replace `<CONTRACT_ID>`, `<ESCROW_ID>`, `<TX_HASH>`, and `<NETWORK>` (`testnet` or `mainnet`).

### 3.1 Fetch Redacted Support Bundle & Reconciliation Status

```bash
# Fetch redacted support bundle metadata (INV-19 compliant — no PII/secrets)
curl -fsS -H "Authorization: Bearer ${ADMIN_READ_TOKEN}" \
  "${BACKEND_URL}/api/v1/support/bundles?escrowId=<ESCROW_ID>&redacted=true" | jq .

# Query reconciliation runs for divergence codes
curl -fsS -H "Authorization: Bearer ${ADMIN_READ_TOKEN}" \
  "${BACKEND_URL}/api/v1/reconciliation/runs?escrowId=<ESCROW_ID>" | jq .
```

### 3.2 Inspect On-Chain Transaction via Horizon

```bash
# Testnet Horizon: https://horizon-testnet.stellar.org
# Mainnet Horizon: https://horizon.stellar.org
curl -fsS "${HORIZON_URL}/transactions/<TX_HASH>" | jq '{hash, ledger, successful, result_xdr, created_at}'
```

### 3.3 Inspect On-Chain Escrow State via Soroban CLI (Read-Only)

```bash
# Read-only simulation (does not submit a transaction or require a funded signer)
stellar contract invoke \
  --id "<CONTRACT_ID>" \
  --network "<NETWORK>" \
  -- \
  get_escrow \
  --escrow_id "<ESCROW_ID>"
```

---

## 4. Reconciliation Divergence Codes

When `reconciliation_runs` flags an escrow, act according to its divergence code:

| Divergence Code | Meaning | First-Line Action |
| --- | --- | --- |
| `missing_off_chain` | Escrow exists on-chain in Soroban but is absent from Supabase projections. | Verify `StellarIngestionService` cursor lag; trigger a bounded ledger replay for the creation ledger. |
| `missing_on_chain` | Escrow record exists in Supabase but Soroban returns not-found. | Check whether the creation tx failed on Horizon or whether the ledger entry was archived (Section 5). |
| `status_mismatch` | On-chain status (`Pending`, `Completed`, `Refunded`, `Disputed`) differs from DB. | Inspect the latest contract events for `<ESCROW_ID>` and replay missed events. |
| `amount_mismatch` | On-chain token balance/amount differs from DB ledger record. | **Stop and escalate immediately** to P0 Engineering; do not replay blindly (`INV-01`). |
| `irreconcilable` | Automated reconciliation exhausted retries or detected conflicting terminal states. | Freeze affected off-chain notifications, capture redacted `SupportBundle`, and escalate to Engineering + Governance. |

---

## 5. Soroban State Archival & TTL Restoration

Soroban persistent ledger entries expire if their TTL is not extended. An archived entry can make a valid escrow appear missing to read queries.

1. Confirm archival by running the read-only `get_escrow` simulation above; Soroban RPC will report an archived footprint entry.
2. Restore the archived ledger entry (non-custodial—restoration only pays network rent and cannot alter escrow terms):

```bash
stellar contract restore \
  --id "<CONTRACT_ID>" \
  --source-account "<OPERATOR_FEE_PAYER>" \
  --network "<NETWORK>"
```

3. Re-run `get_escrow` to confirm the entry is live, then trigger a reconciliation check for `<ESCROW_ID>`.

---

## 6. Disputed & Stuck Escrows

1. Verify the on-chain dispute timeout bounds from `app/contract/contracts/quickex/src/governance.rs`:
   - `MIN_DISPUTE_TIMEOUT_SECS`: `3_600` (1 hour)
   - `MAX_DISPUTE_TIMEOUT_SECS`: `2_592_000` (30 days)
2. Confirm which address holds `Role::Arbiter` (separate from `Role::Admin` and `Role::Operator` per `admin.rs`).
3. If the dispute is within its timeout window, coordinate with the assigned `Role::Arbiter` using only redacted evidence.
4. If the dispute timeout has elapsed or the arbiter key is unavailable, escalate to **Multisig Governance** to rotate the arbiter or update `SetDisputeTimeout` via a timelocked governance proposal.

---

## 7. Multisig Governance & Emergency Mode Criteria

Thresholds and timelocks are enforced on-chain in `app/contract/contracts/quickex/src/admin.rs` and `app/contract/contracts/quickex/src/governance.rs`:

- **Governance Multisig (`governance.rs`)**:
  - Signers: `MIN_SIGNERS = 2`, `MAX_SIGNERS = 16` (Mainnet uses **3-of-5** hardware signers).
  - Approval threshold: `threshold >= 2` (and `<= signers.len()`).
  - Timelock: `MIN_TIMELOCK_SECS = 86_400` (24h minimum on-chain; Mainnet policy requires 48h public notice).
  - Proposal grace period: `DEFAULT_GRACE_PERIOD_SECS = 604_800` (7 days).
- **Admin Multisig (`admin.rs`)**:
  - Privileged admin mutations require `approve_admin_action` quorum reaching `get_admin_threshold` before execution.

### When NOT to Trigger Emergency Mode

`QuickexContract::activate_emergency_mode` is **permanent and irreversible**—it freezes all deposits, withdrawals, and fee disbursements across the entire contract until a full multisig migration contract is deployed.

**DO NOT trigger `activate_emergency_mode` for:**
- A single stuck, disputed, or `irreconcilable` escrow.
- Backend API outages, Supabase downtime, or Soroban indexer lag.
- Soroban TTL state archival (use `stellar contract restore` instead).
- Localized frontend or wallet-connector bugs (use backend feature-flag kill-switches or reversible `set_pause_flags` instead).

**ONLY escalate for `activate_emergency_mode` when:**
- There is confirmed active exploitation of a smart contract vulnerability threatening `INV-01` (Conservation of Value) or `INV-02` (Authorization) across all locked escrows, **and**
- Reversible `set_pause_flags` and backend kill-switches are insufficient to contain the exploit, **and**
- The required Admin multisig quorum (3-of-5 on Mainnet) has signed off.

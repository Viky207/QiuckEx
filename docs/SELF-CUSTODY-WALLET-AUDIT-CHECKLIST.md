# Self-Custody Wallet & WalletConnect Integration Audit Checklist

This checklist is mandatory for all pull requests labeled `custody:sensitive` that add, modify, or integrate external wallets (`Freighter`, `WalletConnect`, browser extensions, or mobile wallet handoffs and passkeys) across web (`app/frontend`) and mobile (`app/mobile`).

> **Related Documents**
> - [System Invariants (`INV-01..INV-24`)](./INVARIANTS.md)
> - [ADR 0001: Self-Custody — No Intermediary Custody](./adr/0001-self-custody-no-intermediary-custody.md)
> - [ADR 0002: Testnet-First, Mainnet Feature-Gated](./adr/0002-testnet-first-mainnet-feature-gated.md)
> - [Contributing Guide](../CONTRIBUTING.md)

---

## 1. Zero Secret-Key Handling & Persistence (`INV-01`, `INV-02`, `INV-08`, `INV-19`)

- [ ] **No raw `secretKey` parameters**: No frontend, mobile, or backend function accepts, transmits, or stores a Stellar secret seed (`S...`), mnemonic, or raw private key material (prevents regressions like `secretKey` parameters in `path-payment.ts`).
- [ ] **No fake or mocked XDR in production paths**: Production payment flows never fabricate, stub, or bypass real XDR transaction signing (prevents regressions like mock XDR in `ActivePaymentState.tsx`).
- [ ] **No secret persistence**: Zero signing material is written to `localStorage`, `sessionStorage`, IndexedDB, `AsyncStorage`, Redux/Zustand persisted state, cookies, or crash/analytics logs (`INV-19`).
- [ ] **Redacted telemetry**: Wallet connection errors, RPC responses, and support bundles strip any sensitive payload fields before logging or reporting to Sentry.

---

## 2. Capability Discovery & Transport Boundaries

### Web (`app/frontend`)
- [ ] **Freighter detection**: Gracefully detects extension availability (`isConnected` / `isAllowed`) without throwing unhandled errors when the extension is absent or locked.
- [ ] **WalletConnect v2 session lifecycle**: Verifies session pairing, topic cleanup on disconnect, and explicit expiration handling; stale sessions are purged on logout.
- [ ] **Explicit user gesture**: Signing prompts are only triggered by direct user interaction (button click), never inside background effects or timers.

### Mobile (`app/mobile`)
- [ ] **External wallet handoff (SEP-0007 / WalletConnect deep links)**: Validates deep-link scheme, return URL, and callback state parameter to prevent cross-app hijack or replay.
- [ ] **Passkey / biometric gating**: Hardware-backed passkey or biometric confirmation is enforced for sensitive local actions without exporting private key material to JS memory.
- [ ] **Backgrounding safety**: Pending signing intents are cleared or re-validated when the app resumes from background.

---

## 3. Network Passphrase Binding (`INV-06`, ADR 0002)

- [ ] **Explicit network passphrase**: Every `signTransaction` / `stellar_signXDR` request explicitly binds the expected Stellar `networkPassphrase` (`Test SDF Network ; September 2015` for Testnet; `Public Global Stellar Network ; September 2015` for Mainnet).
- [ ] **Network mismatch rejection**: If the connected wallet reports a different network than the active app environment, the UI blocks signing and prompts the user to switch networks.
- [ ] **Mainnet feature gate**: Mainnet signing paths remain disabled by default unless explicitly enabled via the reviewed `mainnet.*` feature flag.

---

## 4. Simulation Cost Disclosure & XDR Inspection

- [ ] **Pre-sign Soroban simulation**: Soroban contract calls are simulated before presenting the signing prompt, displaying the estimated resource fee, asset, exact amount, recipient/contract ID, and memo.
- [ ] **Signing payload canonicalization**: The XDR presented to the user matches the exact canonical XDR bytes sent to the wallet signer; no silent mutation occurs between preview and sign.
- [ ] **Fee & slippage ceilings (`INV-03`, `INV-10`)**: Path payments and contract invocations enforce explicit upper bounds on fees and minimum destination amounts.
- [ ] **Replay & expiry protection (`INV-05`, `INV-07`)**: Every composed transaction includes a bounded `timeBounds` window and valid sequence/nonce.

---

## 5. Multi-Account Cache Isolation

- [ ] **Account-scoped caches**: Balances, escrows, pending transactions, and allowance queries are keyed by `(network, publicKey)` so switching wallet accounts immediately invalidates and isolates cached state.
- [ ] **Disconnect cleanup**: Disconnecting a wallet clears in-memory session state, active WalletConnect pairings, and account-scoped query caches.
- [ ] **Active-account verification**: Before submitting a signed XDR, the client verifies the transaction source account matches the currently connected public key.

---

## 6. Error-Code Mapping & Recovery

- [ ] **Canonical error mapping**: Wallet-specific errors (user rejected, locked wallet, network mismatch, session expired, simulation failed, insufficient XLM fee balance) map to deterministic, user-friendly QuickEx error codes.
- [ ] **Idempotent retry safety (`INV-04`)**: Retrying after a network timeout checks on-chain transaction status by hash before composing a duplicate transaction.
- [ ] **No silent fallbacks**: A failed wallet signature or rejected handoff never falls back to a mocked success state.

---

## 7. Reviewer Sign-Off (`custody:sensitive`)

Before approving a `custody:sensitive` PR:
1. Confirm every applicable checkbox above is verified against the diff.
2. Confirm automated unit/integration tests cover network-mismatch rejection, user-rejection error mapping, and multi-account cache isolation.
3. Confirm no invariant in `INV-01..INV-24` is weakened.

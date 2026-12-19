#!/usr/bin/env bash
# Builds and optimizes the Quickex contract WASM and enforces a size budget.
#
# Budgets (bytes) can be overridden via environment variables:
#   WASM_WARN_BYTES  (default: 59392 = 58 KiB)
#   WASM_FAIL_BYTES  (default: 65536 = 64 KiB)
#
# Outputs exact raw and optimized byte counts and writes a Markdown summary
# to $GITHUB_STEP_SUMMARY when running in GitHub Actions.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTRACT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

WARN_BYTES="${WASM_WARN_BYTES:-59392}"
FAIL_BYTES="${WASM_FAIL_BYTES:-65536}"

TARGET="wasm32v1-none"
RAW_WASM="$CONTRACT_DIR/target/$TARGET/release/quickex.wasm"
OPT_WASM="$CONTRACT_DIR/target/$TARGET/release/quickex.optimized.wasm"

cd "$CONTRACT_DIR"

echo "Building quickex.wasm ($TARGET, release)..."
cargo build --target "$TARGET" --release

if [ ! -f "$RAW_WASM" ]; then
  echo "::error::Expected WASM artifact not found at $RAW_WASM" >&2
  exit 1
fi

RAW_BYTES=$(wc -c < "$RAW_WASM" | tr -d ' ')

# Optimize with wasm-opt -Oz when available; otherwise fall back to the raw
# artifact so the guard still enforces a ceiling.
OPT_BYTES="$RAW_BYTES"
if command -v wasm-opt >/dev/null 2>&1; then
  echo "Optimizing with wasm-opt -Oz..."
  wasm-opt -Oz "$RAW_WASM" -o "$OPT_WASM"
  OPT_BYTES=$(wc -c < "$OPT_WASM" | tr -d ' ')
else
  echo "wasm-opt not found; using raw artifact size for budget check."
  cp "$RAW_WASM" "$OPT_WASM"
fi

DELTA=$((OPT_BYTES - RAW_BYTES))

fmt_kib() { awk -v b="$1" 'BEGIN { printf "%.2f KiB", b / 1024 }'; }

RAW_KIB=$(fmt_kib "$RAW_BYTES")
OPT_KIB=$(fmt_kib "$OPT_BYTES")
WARN_KIB=$(fmt_kib "$WARN_BYTES")
FAIL_KIB=$(fmt_kib "$FAIL_BYTES")

STATUS="ok"
if [ "$OPT_BYTES" -gt "$FAIL_BYTES" ]; then
  STATUS="fail"
elif [ "$OPT_BYTES" -gt "$WARN_BYTES" ]; then
  STATUS="warn"
fi

echo "Raw WASM size:       $RAW_BYTES bytes ($RAW_KIB)"
echo "Optimized WASM size: $OPT_BYTES bytes ($OPT_KIB)"
echo "Optimization delta:  $DELTA bytes"
echo "Budget: warn > $WARN_BYTES bytes ($WARN_KIB), fail > $FAIL_BYTES bytes ($FAIL_KIB)"

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo "### Contract WASM size"
    echo ""
    echo "| metric | bytes | size |"
    echo "|---|---|---|"
    echo "| raw | $RAW_BYTES | $RAW_KIB |"
    echo "| optimized | $OPT_BYTES | $OPT_KIB |"
    echo "| delta | $DELTA | $(fmt_kib "$DELTA") |"
    echo ""
    echo "Budget: warn > $WARN_BYTES bytes ($WARN_KIB), fail > $FAIL_BYTES bytes ($FAIL_KIB) — status: **$STATUS**"
  } >> "$GITHUB_STEP_SUMMARY"
fi

if [ "$OPT_BYTES" -gt "$FAIL_BYTES" ]; then
  echo "::error::Optimized WASM size $OPT_BYTES bytes exceeds hard ceiling of $FAIL_BYTES bytes ($FAIL_KIB)"
  exit 1
fi

if [ "$OPT_BYTES" -gt "$WARN_BYTES" ]; then
  echo "::warning::Optimized WASM size $OPT_BYTES bytes exceeds warning threshold of $WARN_BYTES bytes ($WARN_KIB)"
fi

echo "WASM size check passed."

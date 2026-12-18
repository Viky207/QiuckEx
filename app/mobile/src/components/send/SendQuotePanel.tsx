import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from "react-native";
import {
  DEFAULT_SLIPPAGE_BPS,
  clampSlippageBps,
  fetchSendQuote,
  isQuoteExpired,
  secondsRemaining,
  type QuoteAssetRef,
  type QuoteDisclosure,
} from "../../../services/send-quote";

export interface SendQuoteConfig {
  apiUrl: string;
  destinationAsset: QuoteAssetRef & { verified?: boolean };
  sourceAssets: QuoteAssetRef[];
}

const NOT_PROVIDED = "Not provided by simulation";

/** True when signing handoff may proceed. */
export function canContinueToWallet(
  quote: QuoteDisclosure | null,
  now: number,
  unverifiedAcknowledged: boolean,
  verified: boolean | undefined,
): boolean {
  if (!quote || isQuoteExpired(quote.expiresAtMs, now)) return false;
  if (quote.preflightFeasible === false) return false;
  if (verified === false && !unverifiedAcknowledged) return false;
  return true;
}

export function SendQuotePanel({
  config,
  amount,
  onReadyChange,
  fetchImpl,
}: {
  config: SendQuoteConfig;
  amount: string;
  onReadyChange: (ready: boolean) => void;
  fetchImpl?: typeof fetch;
}) {
  const [slippageText, setSlippageText] = useState(String(DEFAULT_SLIPPAGE_BPS));
  const [quote, setQuote] = useState<QuoteDisclosure | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [ack, setAck] = useState(false);
  const slippage = clampSlippageBps(slippageText);

  const refresh = useCallback(async () => {
    if (slippage === null) return;
    setLoading(true);
    setError(null);
    try {
      const q = await fetchSendQuote(
        {
          apiUrl: config.apiUrl,
          destinationAsset: { code: config.destinationAsset.code, issuer: config.destinationAsset.issuer },
          destinationAmount: amount,
          sourceAssets: config.sourceAssets,
          maxSlippageBps: slippage,
        },
        fetchImpl,
      );
      setQuote(q);
    } catch (e) {
      setQuote(null);
      setError(e instanceof Error ? e.message : "Quote unavailable");
    } finally {
      setLoading(false);
    }
  }, [config, amount, slippage, fetchImpl]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const verified = config.destinationAsset.verified;
  const ready = canContinueToWallet(quote, now, ack, verified);
  useEffect(() => onReadyChange(ready), [ready, onReadyChange]);

  const expired = quote ? isQuoteExpired(quote.expiresAtMs, now) : false;

  return (
    <View style={styles.box}>
      <Text style={styles.title}>Cost disclosure</Text>
      <Text>
        Destination: {config.destinationAsset.code}{" "}
        {verified === undefined ? "" : verified ? "(Verified)" : "(Unverified)"}
      </Text>
      <Text selectable>Issuer: {config.destinationAsset.issuer ?? "Native (no issuer)"}</Text>
      {verified === false && (
        <TouchableOpacity onPress={() => setAck((a) => !a)}>
          <Text style={styles.warn}>
            {ack ? "[x]" : "[ ]"} I understand this asset is unverified
          </Text>
        </TouchableOpacity>
      )}
      <Text>Max slippage (bps)</Text>
      <TextInput style={styles.input} keyboardType="number-pad" value={slippageText} onChangeText={setSlippageText} />
      {slippage === null && <Text style={styles.warn}>Enter a whole number from 1 to 500</Text>}
      {loading && <Text>Fetching quote...</Text>}
      {error && <Text style={styles.warn}>{error}</Text>}
      {quote && (
        <View>
          <Text>Rate: {quote.rateDescription || NOT_PROVIDED}</Text>
          <Text>You pay up to: {quote.sourceAmountWithSlippage} {quote.sourceAsset}</Text>
          <Text>Network fee: {quote.networkFee ?? NOT_PROVIDED}</Text>
          <Text>Account reserve: {quote.accountReserve ?? NOT_PROVIDED}</Text>
          {quote.preflightFeasible === false && (
            <Text style={styles.warn}>Simulation failed: {quote.preflightError ?? "not feasible"}</Text>
          )}
          <Text style={expired ? styles.warn : undefined}>
            {expired ? "Quote expired" : `Quote expires in ${secondsRemaining(quote.expiresAtMs, now)}s`}
          </Text>
        </View>
      )}
      {(expired || error) && (
        <TouchableOpacity onPress={refresh} style={styles.btn}>
          <Text style={styles.btnText}>Refresh quote</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 16, padding: 12, borderWidth: 1, borderColor: "#ddd", borderRadius: 8 },
  title: { fontWeight: "600", marginBottom: 8 },
  input: { borderWidth: 1, borderColor: "#ccc", borderRadius: 8, padding: 8, marginVertical: 8 },
  warn: { color: "#d64545", marginVertical: 4 },
  btn: { marginTop: 8, padding: 10, backgroundColor: "#4361ee", borderRadius: 8 },
  btnText: { color: "#fff", textAlign: "center", fontWeight: "600" },
});

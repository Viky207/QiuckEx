import React from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { ReceiptScreen } from './ReceiptScreen';
import { fetchReceipt, type LiveReceiptResult } from '../../services/receipt-live';

/** Fetches a receipt from the backend and renders it; polls while pending. */
export function LiveReceiptScreen({ id, onBack }: { id: string; onBack?: () => void }) {
  const [result, setResult] = React.useState<LiveReceiptResult | null>(null);

  React.useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const r = await fetchReceipt(id);
      if (!active) return;
      setResult(r);
      if (r.kind === 'live' && r.receipt.status === 'pending') timer = setTimeout(run, 5000);
    };
    run();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  if (!result) return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator /></View>;
  if (result.kind === 'not_found')
    return <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}><Text>Receipt not found.</Text></View>;
  if (result.kind === 'error')
    return <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}><Text>Could not load receipt: {result.message}</Text></View>;
  return <ReceiptScreen receipt={result.receipt} onBack={onBack} />;
}

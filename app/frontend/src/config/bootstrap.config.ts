import { getApiBaseUrlOrEmpty } from '@/lib/env';

export interface BootstrapConfig {
  network: {
    environment: string;
    rpcUrl: string;
    horizonUrl: string;
    networkPassphrase: string;
  };
  contracts: {
    registryId: string;
    routerId: string;
    allowedTokens: string[];
  };
  backendMetadata: {
    version: string;
    apiUrl: string;
    featureFlags: Record<string, boolean>;
  };
}

export const FALLBACK_BOOTSTRAP_CONFIG: BootstrapConfig = {
  network: {
    environment: 'testnet',
    rpcUrl: 'https://soroban-testnet.stellar.org',
    horizonUrl: 'https://horizon-testnet.stellar.org',
    networkPassphrase: 'Test SDF Network ; September 2015',
  },
  contracts: {
    registryId: '',
    routerId: '',
    allowedTokens: [],
  },
  backendMetadata: {
    version: 'fallback',
    // Sourced from the canonical env module; empty when unset/unsafe in production.
    apiUrl: getApiBaseUrlOrEmpty(),
    featureFlags: {
      contractWriteKillSwitch: false,
      enableShadowTraffic: false,
    },
  },
};
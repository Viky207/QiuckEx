import { BootstrapConfig, FALLBACK_BOOTSTRAP_CONFIG } from '../config/bootstrap.config';
import { getApiBaseUrl } from '@/lib/env';
import { logWarning } from "@/lib/logger";

export const fetchBootstrapConfig = async (): Promise<BootstrapConfig> => {
  let baseUrl: string;
  try {
    baseUrl = getApiBaseUrl();
  } catch (error) {
    // Never guess a backend origin: in production that would hit localhost.
    console.warn('Backend API URL is not configured. Using fallback configuration.', error);
    return FALLBACK_BOOTSTRAP_CONFIG;
  }

  try {
    const response = await fetch(`${baseUrl}/v1/network/bootstrap`, {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(5000) 
    });

    if (!response.ok) {
      throw new Error(`Bootstrap fetch failed with status: ${response.status}`);
    }

    const data: Partial<BootstrapConfig> = await response.json();

    return {
      network: { ...FALLBACK_BOOTSTRAP_CONFIG.network, ...data.network },
      contracts: { ...FALLBACK_BOOTSTRAP_CONFIG.contracts, ...data.contracts },
      backendMetadata: { ...FALLBACK_BOOTSTRAP_CONFIG.backendMetadata, ...data.backendMetadata },
    };
  } catch (error) {
    logWarning('Failed to load backend bootstrap. Using fallback configuration.', error);
    return FALLBACK_BOOTSTRAP_CONFIG;
  }
};
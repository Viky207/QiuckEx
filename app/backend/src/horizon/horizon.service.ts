import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Minimal read-only Horizon / Soroban RPC client used by reconciliation.
 *
 * This service intentionally exposes only read operations so that
 * reconciliation can never mutate on-chain state or move funds
 * (read-only self-custody guarantee).
 */

export interface HorizonPaymentRecord {
  id: string;
  transactionHash: string;
  amount: string;
  assetType: string;
  assetCode?: string;
  assetIssuer?: string;
  destination: string;
  sourceAccount?: string;
  status: string;
  createdAt: string;
}

export interface HorizonPage<T> {
  records: T[];
  nextCursor?: string;
}

export interface SorobanEscrowState {
  escrowId: string;
  amount: string;
  assetCode: string;
  assetIssuer?: string;
  destination: string;
  status: string;
}

export interface SorobanCumulativeFees {
  assetCode: string;
  assetIssuer?: string;
  totalFees: string;
}

@Injectable()
export class HorizonService {
  private readonly logger = new Logger(HorizonService.name);
  private readonly horizonUrl: string;
  private readonly sorobanRpcUrl: string;
  private readonly contractId: string;

  constructor(private readonly configService: ConfigService) {
    this.horizonUrl = (
      this.configService.get<string>('HORIZON_URL') ??
      'https://horizon.stellar.org'
    ).replace(/\/$/, '');
    this.sorobanRpcUrl = (
      this.configService.get<string>('SOROBAN_RPC_URL') ??
      'https://soroban-rpc.stellar.org'
    ).replace(/\/$/, '');
    this.contractId = this.configService.get<string>('ESCROW_CONTRACT_ID') ?? '';
  }

  /**
   * Fetch a single page of payments for an account from Horizon.
   * Read-only: performs an HTTP GET only.
   */
  async getAccountPayments(
    account: string,
    cursor?: string,
    limit = 200,
  ): Promise<HorizonPage<HorizonPaymentRecord>> {
    const params = new URLSearchParams({
      order: 'asc',
      limit: String(limit),
    });
    if (cursor) {
      params.set('cursor', cursor);
    }

    const url = `${this.horizonUrl}/accounts/${encodeURIComponent(
      account,
    )}/payments?${params.toString()}`;

    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) {
      this.logger.warn(
        `Horizon payments query failed for ${account}: ${response.status}`,
      );
      throw new Error(
        `Horizon payments query failed with status ${response.status}`,
      );
    }

    const body = (await response.json()) as {
      _embedded?: { records?: any[] };
    };
    const rawRecords = body._embedded?.records ?? [];

    const records: HorizonPaymentRecord[] = rawRecords
      .filter((r) => r && r.type === 'payment')
      .map((r) => ({
        id: String(r.id),
        transactionHash: String(r.transaction_hash ?? r.id),
        amount: String(r.amount),
        assetType: String(r.asset_type),
        assetCode: r.asset_code ? String(r.asset_code) : undefined,
        assetIssuer: r.asset_issuer ? String(r.asset_issuer) : undefined,
        destination: String(r.to ?? r.destination ?? ''),
        sourceAccount: r.from ? String(r.from) : undefined,
        status: 'completed',
        createdAt: String(r.created_at ?? ''),
      }));

    const nextCursor =
      rawRecords.length > 0
        ? String(rawRecords[rawRecords.length - 1].paging_token ?? '')
        : undefined;

    return { records, nextCursor: nextCursor || undefined };
  }

  /**
   * Paginate through all payments for an account.
   */
  async getAllAccountPayments(
    account: string,
    maxPages = 50,
  ): Promise<HorizonPaymentRecord[]> {
    const all: HorizonPaymentRecord[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < maxPages; page += 1) {
      const result = await this.getAccountPayments(account, cursor);
      all.push(...result.records);
      if (!result.nextCursor || result.records.length === 0) {
        break;
      }
      cursor = result.nextCursor;
    }

    return all;
  }

  /**
   * Read an escrow record from the Soroban contract via `get_escrow`.
   * Read-only simulation call.
   */
  async getEscrow(escrowId: string): Promise<SorobanEscrowState | null> {
    const result = await this.simulateContractCall('get_escrow', [escrowId]);
    if (!result) {
      return null;
    }

    return {
      escrowId,
      amount: String(result.amount ?? '0'),
      assetCode: String(result.asset_code ?? result.assetCode ?? ''),
      assetIssuer: result.asset_issuer
        ? String(result.asset_issuer)
        : result.assetIssuer
          ? String(result.assetIssuer)
          : undefined,
      destination: String(result.destination ?? result.to ?? ''),
      status: String(result.status ?? ''),
    };
  }

  /**
   * Read cumulative fees from the Soroban contract via `get_cumulative_fees`.
   * Read-only simulation call.
   */
  async getCumulativeFees(): Promise<SorobanCumulativeFees | null> {
    const result = await this.simulateContractCall('get_cumulative_fees', []);
    if (!result) {
      return null;
    }

    return {
      assetCode: String(result.asset_code ?? result.assetCode ?? ''),
      assetIssuer: result.asset_issuer
        ? String(result.asset_issuer)
        : result.assetIssuer
          ? String(result.assetIssuer)
          : undefined,
      totalFees: String(result.total_fees ?? result.totalFees ?? '0'),
    };
  }

  /**
   * Perform a read-only Soroban RPC `simulateTransaction` call.
   * Never submits a transaction.
   */
  private async simulateContractCall(
    method: string,
    args: string[],
  ): Promise<Record<string, any> | null> {
    if (!this.contractId) {
      this.logger.warn(
        `ESCROW_CONTRACT_ID not configured; cannot call ${method}`,
      );
      return null;
    }

    const response = await fetch(this.sorobanRpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'simulateTransaction',
        params: {
          contractId: this.contractId,
          function: method,
          args,
        },
      }),
    });

    if (!response.ok) {
      this.logger.warn(
        `Soroban ${method} call failed: ${response.status}`,
      );
      throw new Error(`Soroban ${method} call failed: ${response.status}`);
    }

    const body = (await response.json()) as {
      result?: { retval?: Record<string, any> };
      error?: { message?: string };
    };

    if (body.error) {
      this.logger.warn(
        `Soroban ${method} returned error: ${body.error.message ?? 'unknown'}`,
      );
      return null;
    }

    return body.result?.retval ?? null;
  }
}

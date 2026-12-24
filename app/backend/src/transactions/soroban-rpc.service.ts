// src/soroban/soroban-rpc.service.ts
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import * as StellarSdk from "@stellar/stellar-sdk";
import { rpc as SorobanRpc } from "@stellar/stellar-sdk";
import type { Span } from "@opentelemetry/api";

import { MetricsService } from "../metrics/metrics.service";
import { withSpan } from "../tracing/trace-span.util";

/** Per-transaction network limits (protocol maximums); padding never exceeds these. */
export const SOROBAN_NETWORK_MAX_INSTRUCTIONS = 100_000_000;
export const SOROBAN_NETWORK_MAX_WRITE_BYTES = 132_096;
const DEFAULT_RESOURCE_PADDING_PCT = 15;
/** Hard ceiling on configurable padding, regardless of configuration. */
const MAX_RESOURCE_PADDING_PCT = 25;
const DEFAULT_MAX_RESOURCE_FEE_STROOPS = 10_000_000;

export interface RestoreRequirement {
  /** Fee (stroops) for the restore operation, from simulation.restorePreamble. */
  minResourceFee: string;
  /** Base64 SorobanTransactionData footprint that must be restored before retrying. */
  transactionData: string;
}

@Injectable()
export class SorobanRpcService {
  private readonly logger = new Logger(SorobanRpcService.name);
  private readonly rpcUrls: string[];
  private readonly requestTimeoutMs: number;
  private readonly maxRetries: number;
  private activeIndex = 0;
  private readonly resourcePaddingPct: number;
  private readonly maxResourceFeeStroops: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly metricsService: MetricsService,
  ) {
    const configuredUrls =
      this.configService.get<string[]>('stellar.sorobanRpcUrls') ?? [];
    const primaryUrl =
      this.configService.get<string>('stellar.sorobanRpcUrl') ??
      'https://soroban-testnet.stellar.org';
    this.rpcUrls = Array.from(new Set([primaryUrl, ...configuredUrls]));

    this.requestTimeoutMs = Number(
      this.configService.get<string>('SOROBAN_RPC_TIMEOUT_MS') ?? 10_000,
    );
    this.maxRetries = Math.max(
      1,
      Number(this.configService.get<string>('SOROBAN_RPC_MAX_RETRIES') ?? 3),
    );

    const configuredPadding = Number(
      this.configService.get<string>('SOROBAN_RESOURCE_PADDING_PCT') ??
        DEFAULT_RESOURCE_PADDING_PCT,
    );
    this.resourcePaddingPct = Number.isFinite(configuredPadding)
      ? Math.min(Math.max(configuredPadding, 0), MAX_RESOURCE_PADDING_PCT)
      : DEFAULT_RESOURCE_PADDING_PCT;
    const configuredMaxFee = Number(
      this.configService.get<string>('SOROBAN_MAX_RESOURCE_FEE_STROOPS') ??
        DEFAULT_MAX_RESOURCE_FEE_STROOPS,
    );
    this.maxResourceFeeStroops = Number.isFinite(configuredMaxFee) && configuredMaxFee > 0
      ? configuredMaxFee
      : DEFAULT_MAX_RESOURCE_FEE_STROOPS;

    this.metricsService.setSorobanRpcActiveEndpoint(
      this.rpcUrls[this.activeIndex],
      this.rpcUrls,
    );
    this.logger.log(
      `Soroban RPC initialized with ${this.rpcUrls.length} endpoint(s). Active: ${this.rpcUrls[this.activeIndex]}`,
    );
  }

  private createServer(url: string): SorobanRpc.Server {
    const headers: Record<string, string> = {};
    const correlationId = getCurrentCorrelationId();
    if (correlationId) headers[CORRELATION_ID_HEADER] = correlationId;
    return new SorobanRpc.Server(url, { allowHttp: false, headers });
  }

  private getActiveUrl(): string {
    return this.rpcUrls[this.activeIndex];
  }

  private rotateEndpoint(reason: string): void {
    if (this.rpcUrls.length <= 1) return;
    const previous = this.getActiveUrl();
    this.activeIndex = (this.activeIndex + 1) % this.rpcUrls.length;
    const next = this.getActiveUrl();
    this.metricsService.recordSorobanRpcFailover(previous, next, reason);
    this.metricsService.setSorobanRpcActiveEndpoint(next, this.rpcUrls);
    this.logger.warn(`Soroban RPC failover: ${previous} -> ${next} (${reason})`);
  }

  private isTransientError(error: unknown): boolean {
    const message = String((error as Error)?.message ?? error).toLowerCase();
    return (
      message.includes('timeout') ||
      message.includes('network') ||
      message.includes('fetch') ||
      message.includes('econn') ||
      message.includes('429') ||
      message.includes('503') ||
      message.includes('502') ||
      message.includes('500')
    );
  }

  private async withTimeout<T>(promise: Promise<T>, operation: string): Promise<T> {
    let timeout: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<T>((_, reject) => {
      timeout = setTimeout(() => {
        reject(
          new Error(
            `Soroban RPC ${operation} timed out after ${this.requestTimeoutMs}ms`,
          ),
        );
      }, this.requestTimeoutMs);
    });
    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private async executeWithFailover<T>(
    operation: string,
    call: (server: SorobanRpc.Server) => Promise<T>,
  ): Promise<T> {
    return withSpan(
      `soroban_rpc.${operation}`,
      {
        'rpc.system': 'soroban-rpc',
        'rpc.method': operation,
        'server.address': this.getActiveUrl(),
      },
      (span) => this.executeWithFailoverAttempts(operation, call, span),
    );
  }

  private async executeWithFailoverAttempts<T>(
    operation: string,
    call: (server: SorobanRpc.Server) => Promise<T>,
    span: Span,
  ): Promise<T> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
      const url = this.getActiveUrl();
      const startedAt = Date.now();
      try {
        const server = this.createServer(url);
        const result = await this.withTimeout(call(server), operation);
        this.metricsService.recordExternalCall(
          'soroban_rpc',
          `${operation}:${url}`,
          (Date.now() - startedAt) / 1000,
        );
        if (attempt > 1) {
          span.setAttribute('rpc.retry_count', attempt - 1);
        }
        return result;
      } catch (error) {
        lastError = error;
        this.metricsService.recordError(
          'soroban_rpc',
          this.isTransientError(error) ? 'transient' : 'non_transient',
        );
        span.addEvent('soroban_rpc.attempt_failed', {
          attempt,
          'server.address': url,
          message: (error as Error)?.message ?? String(error),
        });
        if (!this.isTransientError(error) || attempt >= this.maxRetries) {
          break;
        }

        const backoffMs = Math.min(
          250 * 2 ** (attempt - 1) + Math.floor(Math.random() * 200),
          3000,
        );
        this.rotateEndpoint((error as Error).message ?? 'transient-error');
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`Soroban RPC ${operation} failed`);
  }

  async getAccount(publicKey: string): Promise<StellarSdk.Account> {
    try {
      return await this.executeWithFailover("getAccount", (server) =>
        server.getAccount(publicKey),
      );
    } catch (err) {
      // Re-map to a stable HTTP error; not-found produces 404, network issues 502.
      throwMappedStellarException(
        err instanceof Error && err.message.toLowerCase().includes('does not exist')
          ? Object.assign(err, { response: { status: 404 } })
          : err,
      );
    }
  }

  async simulateTransaction(
    tx: StellarSdk.Transaction,
  ): Promise<SorobanRpc.Api.SimulateTransactionResponse> {
    const startedAt = Date.now();
    let outcome = "success";
    try {
      const result = await this.executeWithFailover("simulateTransaction", (server) =>
        server.simulateTransaction(tx),
      );
      if (SorobanRpc.Api.isSimulationError(result)) {
        outcome = "error";
      } else if (SorobanRpc.Api.isSimulationRestore(result)) {
        outcome = "restore_required";
        this.metricsService.recordSorobanRestoreRequired("simulateTransaction");
      }
      return result;
    } catch (err) {
      outcome = "failed";
      throwMappedStellarException(err);
    } finally {
      this.metricsService.recordSorobanSimulation(
        "simulateTransaction",
        outcome,
        (Date.now() - startedAt) / 1000,
      );
    }
  }

  /**
   * Returns a structured restore block when simulation requires state restoration,
   * so wallets can prompt the user to restore before deposit/withdraw.
   */
  getRestoreRequirement(
    simulation: SorobanRpc.Api.SimulateTransactionResponse,
  ): RestoreRequirement | null {
    if (!SorobanRpc.Api.isSimulationRestore(simulation)) return null;
    return {
      minResourceFee: simulation.restorePreamble.minResourceFee,
      transactionData: simulation.restorePreamble.transactionData.build().toXDR("base64"),
    };
  }

  /**
   * Applies the configured safety headroom to instructions, write bytes and the
   * resource fee. Values are padded by at most the configured percentage, clamped to
   * network maximums, and never reduced below the simulated estimate.
   */
  applyResourcePadding(
    simulation: SorobanRpc.Api.SimulateTransactionSuccessResponse,
  ): SorobanRpc.Api.SimulateTransactionSuccessResponse {
    if (this.resourcePaddingPct === 0) return simulation;

    const factor = 1 + this.resourcePaddingPct / 100;
    const data = simulation.transactionData.build();
    const resources = data.resources;

    const simulatedInstructions = Number(resources.instructions);
    const simulatedWriteBytes = Number(resources.writeBytes);
    const simulatedFee = Number(simulation.minResourceFee ?? 0);

    const instructions = Math.max(
      simulatedInstructions,
      Math.min(Math.ceil(simulatedInstructions * factor), SOROBAN_NETWORK_MAX_INSTRUCTIONS),
    );
    const writeBytes = Math.max(
      simulatedWriteBytes,
      Math.min(Math.ceil(simulatedWriteBytes * factor), SOROBAN_NETWORK_MAX_WRITE_BYTES),
    );
    const fee = Math.max(
      simulatedFee,
      Math.min(Math.ceil(simulatedFee * factor), this.maxResourceFeeStroops),
    );

    const builder = new StellarSdk.SorobanDataBuilder(data);
    builder.setResources(instructions, Number(resources.diskReadBytes), writeBytes);
    builder.setResourceFee(BigInt(fee));

    return { ...simulation, transactionData: builder, minResourceFee: String(fee) };
  }

  async getNetworkPassphrase(): Promise<string> {
    try {
      const network = await this.executeWithFailover("getNetwork", (server) =>
        server.getNetwork(),
      );
      return network.passphrase;
    } catch (err) {
      throwMappedStellarException(err);
    }
  }
}

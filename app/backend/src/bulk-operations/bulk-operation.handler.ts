import { Injectable } from '@nestjs/common';
import { CancellationToken, Job, JobHandler } from '../job-queue/types';
import { BulkOperationPayload } from '../job-queue/types';
import { BulkOperationRepository } from './bulk-operation.repository';
import { BulkFailedItem } from './dto/bulk-operation.dto';
import { errorCodeOf } from './bulk-operation.util';

export const BULK_OPERATION_EXECUTORS = Symbol('BULK_OPERATION_EXECUTORS');

export interface BulkRowContext {
  /** Deterministic key; executors must use it to dedupe side effects on retry. */
  idempotencyKey: string;
  rowIndex: number;
}

export type BulkOperationExecutor = (
  item: unknown,
  payload: Record<string, unknown>,
  context: BulkRowContext,
) => Promise<void>;

@Injectable()
export class BulkOperationHandler implements JobHandler<BulkOperationPayload> {
  private readonly executors = new Map<string, BulkOperationExecutor>();

  constructor(private readonly repository: BulkOperationRepository) {}

  registerExecutor(operation: string, executor: BulkOperationExecutor): void {
    this.executors.set(operation, executor);
  }

  async validate(payload: BulkOperationPayload): Promise<void> {
    if (!payload?.operationId) throw new Error('operationId is required');
  }

  async execute(job: Job<BulkOperationPayload>, cancellationToken: CancellationToken): Promise<void> {
    const operationId = job.payload.operationId;
    const operation = await this.repository.getOperation(operationId);
    if (!operation) throw new Error(`Bulk operation not found: ${operationId}`);

    // Resume from persisted state: rows interrupted mid-flight go back to pending, and
    // counters are rebuilt from the items table so a retried batch reports true totals.
    await this.repository.resetProcessingItems(operationId);
    const counts = await this.repository.getItemCounts(operationId);
    let succeeded = counts.succeeded;
    let failed = counts.failed;
    let processed = succeeded + failed;
    const failedItems: BulkFailedItem[] = await this.repository.listFailedItems(operationId);

    await this.repository.updateProgress(operationId,
      { total: operation.total, processed, succeeded, failed, currentItem: null }, failedItems, 'running');

    while (true) {
      cancellationToken.throwIfCancelled();
      const next = await this.repository.claimNextItem(operationId);
      if (!next) break;
      try {
        await this.executeItem(operation.operation, next.item, operation.payload,
          { idempotencyKey: next.idempotencyKey, rowIndex: next.itemIndex });
        await this.repository.completeItem(next.id, true);
        succeeded++;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const code = errorCodeOf(error);
        await this.repository.completeItem(next.id, false, message, code);
        failedItems.push({ rowIndex: next.itemIndex, item: next.item, error: message, code });
        failed++;
      }
      processed++;
      await this.repository.updateProgress(operationId,
        { total: operation.total, processed, succeeded, failed, currentItem: next.item }, failedItems, 'running');
    }

    const finalCounts = await this.repository.getItemCounts(operationId);
    const finalStatus = finalCounts.failed > 0 ? 'partial_failed' : 'completed';
    await this.repository.updateProgress(operationId,
      { total: operation.total, processed: finalCounts.succeeded + finalCounts.failed,
        succeeded: finalCounts.succeeded, failed: finalCounts.failed, currentItem: null },
      await this.repository.listFailedItems(operationId), finalStatus);
  }

  async onFailure(job: Job<BulkOperationPayload>, error: Error): Promise<void> {
    await this.repository.updateProgress(job.payload.operationId,
      { total: 0, processed: 0, succeeded: 0, failed: 0, currentItem: null },
      [{ item: null, error: error.message, code: 'BULK_OPERATION_FAILED' }], 'failed');
  }

  private async executeItem(operation: string, item: unknown, payload: Record<string, unknown>, context: BulkRowContext): Promise<void> {
    const executor = this.executors.get(operation);
    if (!executor) throw new Error(`Unsupported bulk operation: ${operation}`);
    await executor(item, payload, context);
  }
}

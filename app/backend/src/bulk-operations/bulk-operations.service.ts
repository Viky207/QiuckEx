import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { JobQueueService } from '../job-queue/job-queue.service';
import { BulkOperationPayload, JobType } from '../job-queue/types';
import { BulkOperationRepository } from './bulk-operation.repository';
import { CreateBulkOperationDto } from './dto/bulk-operation.dto';
import { MAX_BULK_ROWS, sanitizeRow } from './bulk-operation.util';

@Injectable()
export class BulkOperationsService {
  constructor(private readonly repository: BulkOperationRepository, private readonly queue: JobQueueService) {}

  async enqueue(request: CreateBulkOperationDto): Promise<{ jobId: string; status: 'queued' }> {
    const rawItems = request.filters.items ?? request.filters.ids;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new BadRequestException('filters.items or filters.ids must contain at least one item');
    }
    if (rawItems.length > MAX_BULK_ROWS) {
      throw new BadRequestException(`Bulk batch exceeds the ${MAX_BULK_ROWS} row limit`);
    }
    // Sanitise before hashing so the idempotency key is computed over the stored form.
    const items = sanitizeRow(rawItems);
    const payload = sanitizeRow(request.payload);
    const operationId = await this.repository.create(request.operation, request.filters, payload, items);
    const jobId = await this.queue.enqueue<BulkOperationPayload>(JobType.BULK_OPERATION, { operationId });
    await this.repository.attachJob(operationId, jobId);
    return { jobId, status: 'queued' };
  }

  /** Re-queues only the rows that failed; rows that succeeded are never reprocessed. */
  async retryFailed(batchId: string): Promise<{ batchId: string; jobId: string; status: 'queued'; retriedRows: number }> {
    const operation = await this.repository.getOperation(batchId);
    if (!operation) throw new NotFoundException(`Bulk batch not found: ${batchId}`);
    if (operation.status === 'queued' || operation.status === 'running') {
      throw new ConflictException(`Bulk batch is ${operation.status}; retry is only allowed once it has finished`);
    }
    const retriedRows = await this.repository.resetFailedItems(batchId);
    if (retriedRows === 0) throw new BadRequestException('Bulk batch has no failed rows to retry');

    await this.repository.setStatus(batchId, 'queued');
    const jobId = await this.queue.enqueue<BulkOperationPayload>(JobType.BULK_OPERATION, { operationId: batchId });
    await this.repository.attachJob(batchId, jobId);
    return { batchId, jobId, status: 'queued', retriedRows };
  }

  getStatus(jobId: string) {
    return this.repository.getByJobId(jobId);
  }
}

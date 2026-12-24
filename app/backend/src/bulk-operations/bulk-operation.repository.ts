import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { BulkOperationProgress, BulkOperationResponse, BulkFailedItem } from './dto/bulk-operation.dto';
import { rowIdempotencyKey } from './bulk-operation.util';

interface OperationRow {
  id: string;
  job_id: string | null;
  status: string;
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  current_item: unknown;
  failed_items: BulkFailedItem[];
}

export interface BulkItemCounts {
  pending: number;
  succeeded: number;
  failed: number;
}

@Injectable()
export class BulkOperationRepository {
  constructor(private readonly supabase: SupabaseService) {}

  async create(operation: string, filters: Record<string, unknown>, payload: Record<string, unknown>, items: unknown[]) {
    const { data, error } = await this.supabase.getClient()
      .from('bulk_operations')
      .insert({ operation, filters, payload, total: items.length, status: 'queued' })
      .select('id')
      .single();
    if (error) throw error;

    const batchId = data.id as string;
    const rows = items.map((item, index) => ({
      operation_id: batchId,
      item,
      item_index: index,
      idempotency_key: rowIdempotencyKey(batchId, index, item),
    }));
    if (rows.length > 0) {
      const result = await this.supabase.getClient().from('bulk_operation_items').insert(rows);
      if (result.error) throw result.error;
    }
    return batchId;
  }

  async attachJob(operationId: string, jobId: string): Promise<void> {
    const { error } = await this.supabase.getClient().from('bulk_operations')
      .update({ job_id: jobId }).eq('id', operationId);
    if (error) throw error;
  }

  async get(operationId: string): Promise<BulkOperationResponse | null> {
    const { data, error } = await this.supabase.getClient().from('bulk_operations')
      .select('*').eq('id', operationId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return this.toResponse(data as OperationRow, (data as OperationRow).job_id ?? '');
  }

  async getByJobId(jobId: string): Promise<BulkOperationResponse | null> {
    const { data, error } = await this.supabase.getClient().from('bulk_operations')
      .select('*').eq('job_id', jobId).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return this.toResponse(data as OperationRow, (data as OperationRow).job_id ?? jobId);
  }

  async getOperation(operationId: string): Promise<{ operation: string; payload: Record<string, unknown>; total: number; status: string } | null> {
    const { data, error } = await this.supabase.getClient().from('bulk_operations')
      .select('operation,payload,total,status').eq('id', operationId).maybeSingle();
    if (error) throw error;
    return data as { operation: string; payload: Record<string, unknown>; total: number; status: string } | null;
  }

  /** Atomically claims the next pending row (pending -> processing). */
  async claimNextItem(operationId: string): Promise<{ id: string; item: unknown; itemIndex: number; idempotencyKey: string } | null> {
    const client = this.supabase.getClient();
    const { data, error } = await client.from('bulk_operation_items')
      .select('id,item,item_index,idempotency_key').eq('operation_id', operationId).eq('status', 'pending')
      .order('item_index', { ascending: true }).limit(1).maybeSingle();
    if (error) throw error;
    if (!data) return null;

    const row = data as { id: string; item: unknown; item_index: number; idempotency_key: string };
    const claim = await client.from('bulk_operation_items')
      .update({ status: 'processing' }).eq('id', row.id).eq('status', 'pending').select('id');
    if (claim.error) throw claim.error;
    if (!claim.data || claim.data.length === 0) return this.claimNextItem(operationId);
    return { id: row.id, item: row.item, itemIndex: row.item_index, idempotencyKey: row.idempotency_key };
  }

  /** Rows left in `processing` by an interrupted run are returned to `pending` (resumable cursor). */
  async resetProcessingItems(operationId: string): Promise<void> {
    const { error } = await this.supabase.getClient().from('bulk_operation_items')
      .update({ status: 'pending' }).eq('operation_id', operationId).eq('status', 'processing');
    if (error) throw error;
  }

  async getItemCounts(operationId: string): Promise<BulkItemCounts> {
    const client = this.supabase.getClient();
    const count = async (status: string) => {
      const { count, error } = await client.from('bulk_operation_items')
        .select('id', { count: 'exact', head: true }).eq('operation_id', operationId).eq('status', status);
      if (error) throw error;
      return count ?? 0;
    };
    return { pending: await count('pending'), succeeded: await count('succeeded'), failed: await count('failed') };
  }

  async listFailedItems(operationId: string): Promise<BulkFailedItem[]> {
    const { data, error } = await this.supabase.getClient().from('bulk_operation_items')
      .select('item_index,item,error,error_code').eq('operation_id', operationId).eq('status', 'failed')
      .order('item_index', { ascending: true });
    if (error) throw error;
    return (data ?? []).map((row: { item_index: number; item: unknown; error: string | null; error_code: string | null }) => ({
      rowIndex: row.item_index,
      item: row.item,
      error: row.error ?? '',
      code: row.error_code ?? 'BULK_ROW_FAILED',
    }));
  }

  /** Moves failed rows back to pending so a retry only touches rows that did not succeed. */
  async resetFailedItems(operationId: string): Promise<number> {
    const { data, error } = await this.supabase.getClient().from('bulk_operation_items')
      .update({ status: 'pending', error: null, error_code: null, processed_at: null })
      .eq('operation_id', operationId).eq('status', 'failed').select('id');
    if (error) throw error;
    return data?.length ?? 0;
  }

  async updateProgress(operationId: string, progress: BulkOperationProgress, failedItems: BulkFailedItem[], status: string): Promise<void> {
    const { error } = await this.supabase.getClient().from('bulk_operations').update({
      ...progress, current_item: progress.currentItem, failed_items: failedItems, status,
    }).eq('id', operationId);
    if (error) throw error;
  }

  async setStatus(operationId: string, status: string): Promise<void> {
    const { error } = await this.supabase.getClient().from('bulk_operations')
      .update({ status }).eq('id', operationId);
    if (error) throw error;
  }

  async completeItem(itemId: string, succeeded: boolean, errorMessage?: string, errorCode?: string): Promise<void> {
    const { error } = await this.supabase.getClient().from('bulk_operation_items').update({
      status: succeeded ? 'succeeded' : 'failed',
      error: errorMessage ?? null,
      error_code: errorCode ?? null,
      processed_at: new Date().toISOString(),
    }).eq('id', itemId);
    if (error) throw error;
  }

  private toResponse(row: OperationRow, jobId: string): BulkOperationResponse {
    return { jobId, status: row.status, total: row.total, processed: row.processed,
      succeeded: row.succeeded, failed: row.failed, currentItem: row.current_item ?? null,
      failedItems: row.failed_items ?? [] };
  }
}

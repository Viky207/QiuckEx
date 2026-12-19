import { IsObject, IsString } from 'class-validator';

export class CreateBulkOperationDto {
  @IsString()
  operation!: string;

  @IsObject()
  filters!: Record<string, unknown>;

  @IsObject()
  payload!: Record<string, unknown>;
}

export interface BulkOperationProgress {
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  currentItem: unknown | null;
}

export interface BulkFailedItem {
  rowIndex?: number;
  item: unknown;
  error: string;
  code?: string;
}

export interface BulkOperationResponse extends BulkOperationProgress {
  jobId: string;
  status: string;
  failedItems: BulkFailedItem[];
}

export type BulkOperationStatus = 'queued' | 'running' | 'partial_failed' | 'completed' | 'failed';
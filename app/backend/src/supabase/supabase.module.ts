import { Module } from '@nestjs/common';

import { MetricsModule } from '../metrics/metrics.module';
import { SupabaseService } from './supabase.service';

@Module({
  imports: [MetricsModule],
  providers: [SupabaseService],
  exports: [SupabaseService],
})
export class SupabaseModule {}

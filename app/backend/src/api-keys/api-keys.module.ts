import { Module } from '@nestjs/common';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';
import { ApiKeysRepository } from './api-keys.repository';
import { SupabaseModule } from '../supabase/supabase.module';
import { AbuseSignalsModule } from '../abuse-signals/abuse-signal.module';

@Module({
  imports: [SupabaseModule, AbuseSignalsModule],
  controllers: [ApiKeysController],
  providers: [ApiKeysService, ApiKeysRepository],
  exports: [ApiKeysService],
})
export class ApiKeysModule {}

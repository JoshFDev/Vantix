import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { NOTIFICATIONS_QUEUE } from '../../infra/jobs/jobs.constants';
import { RealtimeModule } from '../realtime/realtime.module';
import { NotificationsProcessor } from './notifications.processor';
import { NotificationsService } from './notifications.service';

const queueImports =
  process.env.NODE_ENV === 'test' ? [] : [BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE })];
const queueProviders = process.env.NODE_ENV === 'test' ? [] : [NotificationsProcessor];

@Global()
@Module({
  imports: [...queueImports, RealtimeModule],
  providers: [NotificationsService, ...queueProviders],
  exports: [NotificationsService],
})
export class NotificationsModule {}

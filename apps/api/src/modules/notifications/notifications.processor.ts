import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { NOTIFICATIONS_QUEUE, NOTIFICATION_DISPATCH_JOB } from '../../infra/jobs/jobs.constants';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationDispatchJob } from './notifications.types';

@Processor(NOTIFICATIONS_QUEUE)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(private readonly realtime: RealtimeGateway) {
    super();
  }

  async process(job: Job<NotificationDispatchJob>): Promise<void> {
    if (job.name !== NOTIFICATION_DISPATCH_JOB) {
      this.logger.warn(`Unknown job name: ${job.name}`);
      return;
    }

    // Foundation: log + push realtime event. Real delivery channels (email/push/in-app)
    // can be added in later phases.
    this.logger.log(`Dispatching notification ${job.data.type} for org ${job.data.organizationId}`);
    this.realtime.emitToOrganization(job.data.organizationId, 'notification.created', {
      type: job.data.type,
      payload: job.data.payload,
    });
  }
}

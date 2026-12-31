import { getQueueToken } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Queue } from 'bullmq';
import { NOTIFICATIONS_QUEUE, NOTIFICATION_DISPATCH_JOB } from '../../infra/jobs/jobs.constants';
import { NotificationDispatchJob } from './notifications.types';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @Optional()
    @Inject(getQueueToken(NOTIFICATIONS_QUEUE))
    private readonly queue?: Queue<NotificationDispatchJob>,
  ) {}

  async dispatch(job: NotificationDispatchJob): Promise<void> {
    if (!this.queue) {
      this.logger.debug(
        `Notification skipped (queue disabled): ${job.type} org=${job.organizationId}`,
      );
      return;
    }

    await this.queue.add(NOTIFICATION_DISPATCH_JOB, job, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: 100,
      removeOnFail: 100,
    });
    this.logger.debug(`Notification enqueued: ${job.type} org=${job.organizationId}`);
  }
}

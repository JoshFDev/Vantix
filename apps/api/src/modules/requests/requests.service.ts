import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MembershipRole, RequestStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateRequestDto } from './dto/create-request.dto';

@Injectable()
export class RequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(organizationId: string, actor: AuthUser, dto: CreateRequestDto) {
    return this.prisma.withTenant(organizationId, async (tx) => {
      const request = await tx.request.create({
        data: {
          organizationId,
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          createdById: actor.userId,
          status: RequestStatus.draft,
        },
      });
      await this.audit.record(
        {
          organizationId,
          actorUserId: actor.userId,
          action: 'request.created',
          entityType: 'request',
          entityId: request.id,
          metadata: { title: request.title },
        },
        tx,
      );
      return request;
    });
  }

  async list(organizationId: string) {
    return this.prisma.withTenant(organizationId, async (tx) => {
      return tx.request.findMany({
        where: { organizationId },
        include: {
          createdBy: { select: { id: true, email: true } },
          decidedBy: { select: { id: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
      });
    });
  }

  async findOne(organizationId: string, id: string) {
    return this.prisma.withTenant(organizationId, async (tx) => {
      const request = await tx.request.findUnique({
        where: { id },
        include: {
          createdBy: { select: { id: true, email: true } },
          decidedBy: { select: { id: true, email: true } },
        },
      });
      if (!request || request.organizationId !== organizationId) {
        throw new NotFoundException('Request not found');
      }
      return request;
    });
  }

  async submit(organizationId: string, actor: AuthUser, id: string) {
    const request = await this.prisma.withTenant(organizationId, async (tx) => {
      const existing = await tx.request.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Request not found');
      if (existing.createdById !== actor.userId) {
        throw new ForbiddenException('Only the creator can submit this request');
      }
      if (existing.status !== RequestStatus.draft) {
        throw new BadRequestException('Only draft requests can be submitted');
      }
      const updated = await tx.request.update({
        where: { id },
        data: { status: RequestStatus.pending_approval },
      });
      await this.audit.record(
        {
          organizationId,
          actorUserId: actor.userId,
          action: 'request.submitted',
          entityType: 'request',
          entityId: id,
        },
        tx,
      );
      return updated;
    });

    await this.notifications.dispatch({
      organizationId,
      type: 'request.submitted',
      payload: { requestId: request.id, title: request.title, createdById: actor.userId },
    });
    return request;
  }

  async decide(
    organizationId: string,
    actor: AuthUser,
    id: string,
    decision: 'approved' | 'rejected',
  ) {
    if (actor.role === MembershipRole.member) {
      throw new ForbiddenException('Only admins or owners can approve/reject requests');
    }

    const request = await this.prisma.withTenant(organizationId, async (tx) => {
      const existing = await tx.request.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Request not found');
      if (existing.status !== RequestStatus.pending_approval) {
        throw new BadRequestException('Only pending requests can be decided');
      }

      const updated = await tx.request.update({
        where: { id },
        data: {
          status: decision,
          decidedById: actor.userId,
          decidedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          organizationId,
          actorUserId: actor.userId,
          action: decision === RequestStatus.approved ? 'request.approved' : 'request.rejected',
          entityType: 'request',
          entityId: id,
          metadata: { decidedById: actor.userId },
        },
        tx,
      );
      return updated;
    });

    await this.notifications.dispatch({
      organizationId,
      type: decision === RequestStatus.approved ? 'request.approved' : 'request.rejected',
      recipientUserId: request.createdById,
      payload: { requestId: request.id, title: request.title },
    });
    return request;
  }

  async cancel(organizationId: string, actor: AuthUser, id: string) {
    return this.prisma.withTenant(organizationId, async (tx) => {
      const existing = await tx.request.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Request not found');
      const isCreator = existing.createdById === actor.userId;
      const isAdmin = actor.role === MembershipRole.owner || actor.role === MembershipRole.admin;
      if (!isCreator && !isAdmin) {
        throw new ForbiddenException('Not allowed to cancel this request');
      }
      if (
        existing.status === RequestStatus.approved ||
        existing.status === RequestStatus.rejected ||
        existing.status === RequestStatus.cancelled
      ) {
        throw new BadRequestException('Request cannot be cancelled in its current status');
      }
      const updated = await tx.request.update({
        where: { id },
        data: { status: RequestStatus.cancelled },
      });
      await this.audit.record(
        {
          organizationId,
          actorUserId: actor.userId,
          action: 'request.cancelled',
          entityType: 'request',
          entityId: id,
        },
        tx,
      );
      return updated;
    });
  }
}

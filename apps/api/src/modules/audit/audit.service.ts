import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService, PrismaTransactionClient } from '../../infra/prisma/prisma.service';

export interface AuditRecordInput {
  organizationId: string;
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditRecordInput, tx?: PrismaTransactionClient) {
    const client = tx ?? this.prisma;
    return client.auditLog.create({
      data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        metadata: input.metadata,
      },
    });
  }

  async list(organizationId: string, limit = 50) {
    const take = Math.min(Math.max(limit, 1), 100);
    return this.prisma.withTenant(organizationId, async (tx) => {
      return tx.auditLog.findMany({
        where: { organizationId },
        include: { actorUser: { select: { id: true, email: true } } },
        orderBy: { createdAt: 'desc' },
        take,
      });
    });
  }
}

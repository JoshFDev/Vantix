import { Injectable } from '@nestjs/common';
import { PrismaService, PrismaTransactionClient } from '../../infra/prisma/prisma.service';

@Injectable()
export class OrganizationsService {
  constructor(private readonly prisma: PrismaService) {}

  async createWithOwner(
    input: { id: string; name: string; slug: string; ownerId: string },
    tx?: PrismaTransactionClient,
  ) {
    const client = tx ?? this.prisma;
    const organization = await client.organization.create({
      data: { id: input.id, name: input.name, slug: input.slug },
    });
    await client.membership.create({
      data: {
        organizationId: organization.id,
        userId: input.ownerId,
        role: 'owner',
      },
    });
    return organization;
  }

  findById(organizationId: string, tx?: PrismaTransactionClient) {
    const client = tx ?? this.prisma;
    return client.organization.findUnique({ where: { id: organizationId } });
  }

  findMembership(userId: string, organizationId: string, tx?: PrismaTransactionClient) {
    const client = tx ?? this.prisma;
    return client.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
    });
  }

  findFirstMembershipForUser(userId: string, tx?: PrismaTransactionClient) {
    const client = tx ?? this.prisma;
    return client.membership.findFirst({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
  }
}

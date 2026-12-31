import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MembershipRole, Prisma } from '@prisma/client';
import { PrismaService, PrismaTransactionClient } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateInvitationDto } from './dto/create-invitation.dto';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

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
        role: MembershipRole.owner,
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

  listMembershipsForUser(userId: string, tx?: PrismaTransactionClient) {
    const client = tx ?? this.prisma;
    return client.membership.findMany({
      where: { userId },
      include: { organization: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async getCurrentOrganization(organizationId: string) {
    return this.prisma.withTenant(organizationId, async (tx) => {
      const organization = await tx.organization.findUnique({ where: { id: organizationId } });
      if (!organization) {
        throw new NotFoundException('Organization not found');
      }
      return organization;
    });
  }

  async listMembers(organizationId: string) {
    return this.prisma.withTenant(organizationId, async (tx) => {
      const members = await tx.membership.findMany({
        where: { organizationId },
        include: { user: { select: { id: true, email: true, isActive: true } } },
        orderBy: { createdAt: 'asc' },
      });
      return members.map((m) => ({
        id: m.id,
        role: m.role,
        createdAt: m.createdAt,
        user: m.user,
      }));
    });
  }

  async updateMemberRole(
    organizationId: string,
    actor: AuthUser,
    targetUserId: string,
    role: MembershipRole,
  ) {
    if (actor.role !== MembershipRole.owner) {
      throw new ForbiddenException('Only owners can change member roles');
    }
    if (actor.userId === targetUserId) {
      throw new BadRequestException('Owner cannot change their own role');
    }

    return this.prisma.withTenant(organizationId, async (tx) => {
      const target = await tx.membership.findUnique({
        where: { organizationId_userId: { organizationId, userId: targetUserId } },
      });
      if (!target) {
        throw new NotFoundException('Member not found');
      }
      if (target.role === MembershipRole.owner) {
        throw new BadRequestException('Owner role cannot be changed');
      }

      const updated = await tx.membership.update({
        where: { id: target.id },
        data: { role },
        include: { user: { select: { id: true, email: true, isActive: true } } },
      });
      await this.audit.record(
        {
          organizationId,
          actorUserId: actor.userId,
          action: 'organization.member.role_updated',
          entityType: 'membership',
          entityId: updated.id,
          metadata: { targetUserId, role },
        },
        tx,
      );
      return {
        id: updated.id,
        role: updated.role,
        createdAt: updated.createdAt,
        user: updated.user,
      };
    });
  }

  async removeMember(organizationId: string, actor: AuthUser, targetUserId: string) {
    return this.prisma.withTenant(organizationId, async (tx) => {
      const target = await tx.membership.findUnique({
        where: { organizationId_userId: { organizationId, userId: targetUserId } },
      });
      if (!target) {
        throw new NotFoundException('Member not found');
      }

      const isSelf = actor.userId === targetUserId;
      const actorIsOwner = actor.role === MembershipRole.owner;
      const actorIsAdmin = actor.role === MembershipRole.admin;

      if (target.role === MembershipRole.owner) {
        throw new BadRequestException('Owner cannot be removed');
      }
      if (!isSelf && !actorIsOwner && !(actorIsAdmin && target.role === MembershipRole.member)) {
        throw new ForbiddenException('Insufficient permissions to remove this member');
      }

      await tx.membership.delete({ where: { id: target.id } });
      await this.audit.record(
        {
          organizationId,
          actorUserId: actor.userId,
          action: 'organization.member.removed',
          entityType: 'membership',
          entityId: target.id,
          metadata: { targetUserId, removedRole: target.role },
        },
        tx,
      );
      return { removed: true };
    });
  }

  async createInvitation(organizationId: string, invitedById: string, dto: CreateInvitationDto) {
    const email = dto.email.trim().toLowerCase();
    if (dto.role === MembershipRole.owner) {
      throw new BadRequestException('Owner role cannot be granted through invitation');
    }

    const token = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(token);

    const invitation = await this.prisma.withTenant(organizationId, async (tx) => {
      const existingMember = await tx.membership.findFirst({
        where: { organizationId, user: { email } },
      });
      if (existingMember) {
        throw new ConflictException('User is already a member of this organization');
      }

      // Revoke pending invitations for same email+org to keep a single active one.
      await tx.organizationInvitation.updateMany({
        where: { organizationId, email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      const created = await tx.organizationInvitation.create({
        data: {
          organizationId,
          email,
          role: dto.role,
          tokenHash,
          invitedById,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        },
      });
      await this.audit.record(
        {
          organizationId,
          actorUserId: invitedById,
          action: 'organization.invitation.created',
          entityType: 'organization_invitation',
          entityId: created.id,
          metadata: { email, role: dto.role },
        },
        tx,
      );
      return created;
    });

    await this.notifications.dispatch({
      organizationId,
      type: 'organization.invitation.created',
      payload: {
        invitationId: invitation.id,
        email: invitation.email,
        role: invitation.role,
      },
    });

    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt,
      token, // returned once; only the hash is stored
    };
  }

  async listInvitations(organizationId: string) {
    return this.prisma.withTenant(organizationId, async (tx) => {
      const invitations = await tx.organizationInvitation.findMany({
        where: { organizationId },
        include: { invitedBy: { select: { id: true, email: true } } },
        orderBy: { createdAt: 'desc' },
      });
      return invitations.map((inv) => ({
        id: inv.id,
        email: inv.email,
        role: inv.role,
        expiresAt: inv.expiresAt,
        acceptedAt: inv.acceptedAt,
        revokedAt: inv.revokedAt,
        createdAt: inv.createdAt,
        invitedBy: inv.invitedBy,
      }));
    });
  }

  async revokeInvitation(organizationId: string, actorUserId: string, invitationId: string) {
    return this.prisma.withTenant(organizationId, async (tx) => {
      const invitation = await tx.organizationInvitation.findUnique({
        where: { id: invitationId },
      });
      if (!invitation || invitation.organizationId !== organizationId) {
        throw new NotFoundException('Invitation not found');
      }
      if (invitation.acceptedAt) {
        throw new BadRequestException('Accepted invitation cannot be revoked');
      }
      if (invitation.revokedAt) {
        return { revoked: true };
      }
      await tx.organizationInvitation.update({
        where: { id: invitationId },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          organizationId,
          actorUserId,
          action: 'organization.invitation.revoked',
          entityType: 'organization_invitation',
          entityId: invitationId,
        },
        tx,
      );
      return { revoked: true };
    });
  }

  async acceptInvitation(token: string, authUser: AuthUser) {
    const tokenHash = this.hashToken(token);

    // Locate invitation by secret token across tenants, then mutate within its tenant.
    const invitation = await this.prisma.withCrossTenant(async (tx) => {
      return tx.organizationInvitation.findUnique({
        where: { tokenHash },
        include: { organization: true },
      });
    });

    if (!invitation) {
      throw new NotFoundException('Invitation not found');
    }
    if (invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt <= new Date()) {
      throw new BadRequestException('Invitation is no longer valid');
    }
    if (invitation.email.toLowerCase() !== authUser.email.toLowerCase()) {
      throw new ForbiddenException('Invitation was issued to a different email address');
    }

    try {
      return await this.prisma.withTenant(invitation.organizationId, async (tx) => {
        const existing = await tx.membership.findUnique({
          where: {
            organizationId_userId: {
              organizationId: invitation.organizationId,
              userId: authUser.userId,
            },
          },
        });
        if (existing) {
          // Mark as accepted to avoid dangling valid token.
          await tx.organizationInvitation.update({
            where: { id: invitation.id },
            data: { acceptedAt: new Date() },
          });
          return {
            organization: invitation.organization,
            role: existing.role,
            alreadyMember: true,
          };
        }

        const membership = await tx.membership.create({
          data: {
            organizationId: invitation.organizationId,
            userId: authUser.userId,
            role: invitation.role,
          },
        });
        await tx.organizationInvitation.update({
          where: { id: invitation.id },
          data: { acceptedAt: new Date() },
        });
        await this.audit.record(
          {
            organizationId: invitation.organizationId,
            actorUserId: authUser.userId,
            action: 'organization.invitation.accepted',
            entityType: 'organization_invitation',
            entityId: invitation.id,
            metadata: { email: authUser.email, role: membership.role },
          },
          tx,
        );
        return {
          organization: invitation.organization,
          role: membership.role,
          alreadyMember: false,
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('User is already a member of this organization');
      }
      throw error;
    }
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}

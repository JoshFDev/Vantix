import { randomUUID } from 'node:crypto';
import { MembershipRole, Prisma } from '@prisma/client';

interface FakeUser {
  id: string;
  email: string;
  passwordHash: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeOrganization {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeMembership {
  id: string;
  organizationId: string;
  userId: string;
  role: MembershipRole;
  createdAt: Date;
}

interface FakeRefreshToken {
  id: string;
  userId: string;
  organizationId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

interface FakeInvitation {
  id: string;
  organizationId: string;
  email: string;
  role: MembershipRole;
  tokenHash: string;
  invitedById: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

interface FakeAuditLog {
  id: string;
  organizationId: string;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: unknown;
  createdAt: Date;
}

interface FakeRequest {
  id: string;
  organizationId: string;
  title: string;
  description: string | null;
  status: 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'cancelled';
  createdById: string;
  decidedById: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function uniqueError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '6.19.3',
  });
}

/**
 * In-memory PrismaService double for tests. Simulates tenant isolation using the
 * same transaction-local context model as the PostgreSQL RLS policies.
 */
export class FakePrismaService {
  users: FakeUser[] = [];
  organizations: FakeOrganization[] = [];
  memberships: FakeMembership[] = [];
  refreshTokens: FakeRefreshToken[] = [];
  invitations: FakeInvitation[] = [];
  auditLogs: FakeAuditLog[] = [];
  requests: FakeRequest[] = [];
  contextCalls: string[] = [];

  private currentOrganizationId: string | null = null;
  private allowCrossTenant = false;

  private isolated<T extends { organizationId?: string; id?: string }>(
    row: T | undefined | null,
    isOrganization = false,
  ): T | null {
    if (!row) return null;
    if (this.allowCrossTenant || !this.currentOrganizationId) return row;
    const tenantColumn = isOrganization ? row.id : row.organizationId;
    return tenantColumn === this.currentOrganizationId ? row : null;
  }

  private filtered<T extends { organizationId?: string; id?: string }>(
    rows: T[],
    isOrganization = false,
  ): T[] {
    if (this.allowCrossTenant || !this.currentOrganizationId) return rows;
    return rows.filter((row) => {
      const tenantColumn = isOrganization ? row.id : row.organizationId;
      return tenantColumn === this.currentOrganizationId;
    });
  }

  async $connect(): Promise<void> {}
  async $disconnect(): Promise<void> {}
  async $executeRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<number> {
    this.contextCalls.push(`${query.join('?')}:${values.join(',')}`);
    return 0;
  }
  async $queryRaw(): Promise<Array<{ result: number }>> {
    return [{ result: 1 }];
  }
  async $transaction<T>(callback: (tx: FakePrismaService) => Promise<T>): Promise<T> {
    return callback(this);
  }

  async withTenant<T>(
    organizationId: string,
    callback: (tx: FakePrismaService) => Promise<T>,
  ): Promise<T> {
    this.contextCalls.push(`tenant:${organizationId}`);
    const previousOrg = this.currentOrganizationId;
    const previousCross = this.allowCrossTenant;
    this.currentOrganizationId = organizationId;
    this.allowCrossTenant = false;
    try {
      return await this.$transaction(callback);
    } finally {
      this.currentOrganizationId = previousOrg;
      this.allowCrossTenant = previousCross;
    }
  }

  async withCrossTenant<T>(callback: (tx: FakePrismaService) => Promise<T>): Promise<T> {
    this.contextCalls.push('cross-tenant');
    const previousOrg = this.currentOrganizationId;
    const previousCross = this.allowCrossTenant;
    this.allowCrossTenant = true;
    try {
      return await this.$transaction(callback);
    } finally {
      this.currentOrganizationId = previousOrg;
      this.allowCrossTenant = previousCross;
    }
  }

  user = {
    create: async (args: { data: { email: string; passwordHash: string } }) => {
      if (this.users.some((u) => u.email === args.data.email)) throw uniqueError();
      const now = new Date();
      const user: FakeUser = {
        id: randomUUID(),
        email: args.data.email,
        passwordHash: args.data.passwordHash,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      this.users.push(user);
      return user;
    },
    findUnique: async (args: { where: { email?: string; id?: string } }) => {
      const row = this.users.find(
        (u) =>
          (args.where.email !== undefined && u.email === args.where.email) ||
          (args.where.id !== undefined && u.id === args.where.id),
      );
      return row ?? null;
    },
  };

  organization = {
    create: async (args: { data: { id: string; name: string; slug: string } }) => {
      if (this.organizations.some((o) => o.slug === args.data.slug)) throw uniqueError();
      const now = new Date();
      const org: FakeOrganization = { ...args.data, createdAt: now, updatedAt: now };
      this.organizations.push(org);
      return org;
    },
    findUnique: async (args: { where: { id: string } }) =>
      this.isolated(
        this.organizations.find((o) => o.id === args.where.id),
        true,
      ),
  };

  membership = {
    create: async (args: {
      data: { organizationId: string; userId: string; role: MembershipRole };
    }) => {
      if (
        this.memberships.some(
          (m) => m.organizationId === args.data.organizationId && m.userId === args.data.userId,
        )
      ) {
        throw uniqueError();
      }
      const membership: FakeMembership = {
        id: randomUUID(),
        ...args.data,
        createdAt: new Date(),
      };
      this.memberships.push(membership);
      return membership;
    },
    findUnique: async (args: {
      where: { organizationId_userId: { organizationId: string; userId: string } };
      include?: { user?: { select?: Record<string, boolean> } };
    }) => {
      const { organizationId, userId } = args.where.organizationId_userId;
      const row = this.isolated(
        this.memberships.find((m) => m.organizationId === organizationId && m.userId === userId),
      );
      if (!row) return null;
      return this.withMembershipInclude(row, args.include);
    },
    findFirst: async (args: {
      where: { userId?: string; organizationId?: string; user?: { email?: string } };
      orderBy?: { createdAt?: 'asc' | 'desc' };
    }) => {
      const rows = this.filtered(this.memberships).filter((m) => {
        if (args.where.userId && m.userId !== args.where.userId) return false;
        if (args.where.organizationId && m.organizationId !== args.where.organizationId)
          return false;
        if (args.where.user?.email) {
          const user = this.users.find((u) => u.id === m.userId);
          if (user?.email !== args.where.user.email) return false;
        }
        return true;
      });
      return rows[0] ?? null;
    },
    findMany: async (args: {
      where: { userId?: string; organizationId?: string };
      include?: { organization?: boolean; user?: { select?: Record<string, boolean> } };
      orderBy?: { createdAt?: 'asc' | 'desc' };
    }) => {
      const rows = this.filtered(this.memberships).filter((m) => {
        if (args.where.userId && m.userId !== args.where.userId) return false;
        if (args.where.organizationId && m.organizationId !== args.where.organizationId)
          return false;
        return true;
      });
      return rows.map((row) => this.withMembershipInclude(row, args.include));
    },
    update: async (args: {
      where: { id: string };
      data: { role: MembershipRole };
      include?: { user?: { select?: Record<string, boolean> } };
    }) => {
      const row = this.memberships.find((m) => m.id === args.where.id);
      if (!row) throw new Error('Membership not found');
      row.role = args.data.role;
      return this.withMembershipInclude(row, args.include);
    },
    delete: async (args: { where: { id: string } }) => {
      const index = this.memberships.findIndex((m) => m.id === args.where.id);
      if (index === -1) throw new Error('Membership not found');
      const [row] = this.memberships.splice(index, 1);
      return row;
    },
  };

  private withMembershipInclude(
    row: FakeMembership,
    include?: { organization?: boolean; user?: { select?: Record<string, boolean> } },
  ) {
    const result: Record<string, unknown> = { ...row };
    if (include?.organization) {
      result.organization = this.organizations.find((o) => o.id === row.organizationId) ?? null;
    }
    if (include?.user) {
      const user = this.users.find((u) => u.id === row.userId);
      result.user = user ? { id: user.id, email: user.email, isActive: user.isActive } : null;
    }
    return result;
  }

  refreshToken = {
    create: async (args: {
      data: { userId: string; organizationId: string; tokenHash: string; expiresAt: Date };
    }) => {
      if (this.refreshTokens.some((t) => t.tokenHash === args.data.tokenHash)) {
        throw uniqueError();
      }
      const token: FakeRefreshToken = {
        id: randomUUID(),
        revokedAt: null,
        createdAt: new Date(),
        ...args.data,
      };
      this.refreshTokens.push(token);
      return token;
    },
    findUnique: async (args: { where: { tokenHash: string } }) =>
      this.isolated(this.refreshTokens.find((t) => t.tokenHash === args.where.tokenHash)),
    update: async (args: { where: { id: string }; data: { revokedAt: Date } }) => {
      const token = this.refreshTokens.find((t) => t.id === args.where.id);
      if (!token) throw new Error('Refresh token not found');
      token.revokedAt = args.data.revokedAt;
      return token;
    },
    updateMany: async (args: {
      where: { tokenHash: string; userId: string; revokedAt: null };
      data: { revokedAt: Date };
    }) => {
      const count = this.refreshTokens.filter(
        (t) =>
          t.tokenHash === args.where.tokenHash &&
          t.userId === args.where.userId &&
          t.revokedAt === null,
      ).length;
      this.refreshTokens
        .filter(
          (t) =>
            t.tokenHash === args.where.tokenHash &&
            t.userId === args.where.userId &&
            t.revokedAt === null,
        )
        .forEach((t) => {
          t.revokedAt = args.data.revokedAt;
        });
      return { count };
    },
  };

  organizationInvitation = {
    create: async (args: {
      data: Omit<FakeInvitation, 'id' | 'createdAt' | 'acceptedAt' | 'revokedAt'>;
    }) => {
      if (this.invitations.some((i) => i.tokenHash === args.data.tokenHash)) throw uniqueError();
      const invitation: FakeInvitation = {
        id: randomUUID(),
        createdAt: new Date(),
        acceptedAt: null,
        revokedAt: null,
        ...args.data,
      };
      this.invitations.push(invitation);
      return invitation;
    },
    findUnique: async (args: {
      where: { id?: string; tokenHash?: string };
      include?: { organization?: boolean; invitedBy?: { select?: Record<string, boolean> } };
    }) => {
      const row = this.isolated(
        this.invitations.find(
          (i) =>
            (args.where.id !== undefined && i.id === args.where.id) ||
            (args.where.tokenHash !== undefined && i.tokenHash === args.where.tokenHash),
        ),
      );
      if (!row) return null;
      return this.withInvitationInclude(row, args.include);
    },
    findMany: async (args: {
      where: { organizationId: string };
      include?: { invitedBy?: { select?: Record<string, boolean> } };
      orderBy?: { createdAt?: 'desc' | 'asc' };
    }) => {
      const rows = this.filtered(this.invitations).filter(
        (i) => i.organizationId === args.where.organizationId,
      );
      return rows.map((row) => this.withInvitationInclude(row, args.include));
    },
    update: async (args: {
      where: { id: string };
      data: { acceptedAt?: Date; revokedAt?: Date };
    }) => {
      const row = this.invitations.find((i) => i.id === args.where.id);
      if (!row) throw new Error('Invitation not found');
      Object.assign(row, args.data);
      return row;
    },
    updateMany: async (args: {
      where: { organizationId: string; email: string; acceptedAt: null; revokedAt: null };
      data: { revokedAt: Date };
    }) => {
      const rows = this.filtered(this.invitations).filter(
        (i) =>
          i.organizationId === args.where.organizationId &&
          i.email === args.where.email &&
          i.acceptedAt === null &&
          i.revokedAt === null,
      );
      rows.forEach((r) => (r.revokedAt = args.data.revokedAt));
      return { count: rows.length };
    },
  };

  private withInvitationInclude(
    row: FakeInvitation,
    include?: { organization?: boolean; invitedBy?: { select?: Record<string, boolean> } },
  ) {
    const result: Record<string, unknown> = { ...row };
    if (include?.organization) {
      result.organization = this.organizations.find((o) => o.id === row.organizationId) ?? null;
    }
    if (include?.invitedBy) {
      const user = this.users.find((u) => u.id === row.invitedById);
      result.invitedBy = user ? { id: user.id, email: user.email } : null;
    }
    return result;
  }

  auditLog = {
    create: async (args: { data: Omit<FakeAuditLog, 'id' | 'createdAt'> }) => {
      const row: FakeAuditLog = {
        id: randomUUID(),
        createdAt: new Date(),
        ...args.data,
      };
      this.auditLogs.push(row);
      return row;
    },
    findMany: async (args: {
      where: { organizationId: string };
      include?: { actorUser?: { select?: Record<string, boolean> } };
      orderBy?: { createdAt?: 'desc' | 'asc' };
      take?: number;
    }) => {
      let rows = this.filtered(this.auditLogs).filter(
        (r) => r.organizationId === args.where.organizationId,
      );
      rows = rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      if (args.take) rows = rows.slice(0, args.take);
      return rows.map((row) => {
        const result: Record<string, unknown> = { ...row };
        if (args.include?.actorUser) {
          const user = row.actorUserId ? this.users.find((u) => u.id === row.actorUserId) : null;
          result.actorUser = user ? { id: user.id, email: user.email } : null;
        }
        return result;
      });
    },
  };

  request = {
    create: async (args: {
      data: Omit<FakeRequest, 'id' | 'createdAt' | 'updatedAt' | 'decidedById' | 'decidedAt'> & {
        decidedById?: string | null;
        decidedAt?: Date | null;
      };
    }) => {
      const now = new Date();
      const row: FakeRequest = {
        id: randomUUID(),
        organizationId: args.data.organizationId,
        title: args.data.title,
        description: args.data.description ?? null,
        status: args.data.status,
        createdById: args.data.createdById,
        decidedById: args.data.decidedById ?? null,
        decidedAt: args.data.decidedAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.requests.push(row);
      return row;
    },
    findMany: async (args: {
      where: { organizationId: string };
      include?: {
        createdBy?: { select?: Record<string, boolean> };
        decidedBy?: { select?: Record<string, boolean> };
      };
      orderBy?: { createdAt?: 'desc' | 'asc' };
    }) => {
      const rows = this.filtered(this.requests).filter(
        (r) => r.organizationId === args.where.organizationId,
      );
      return rows
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((r) => this.withRequestInclude(r, args.include));
    },
    findUnique: async (args: {
      where: { id: string };
      include?: {
        createdBy?: { select?: Record<string, boolean> };
        decidedBy?: { select?: Record<string, boolean> };
      };
    }) => {
      const row = this.isolated(this.requests.find((r) => r.id === args.where.id));
      if (!row) return null;
      return this.withRequestInclude(row, args.include);
    },
    update: async (args: { where: { id: string }; data: Partial<FakeRequest> }) => {
      const row = this.requests.find((r) => r.id === args.where.id);
      if (!row) throw new Error('Request not found');
      Object.assign(row, args.data, { updatedAt: new Date() });
      return row;
    },
  };

  private withRequestInclude(
    row: FakeRequest,
    include?: {
      createdBy?: { select?: Record<string, boolean> };
      decidedBy?: { select?: Record<string, boolean> };
    },
  ) {
    const result: Record<string, unknown> = { ...row };
    if (include?.createdBy) {
      const user = this.users.find((u) => u.id === row.createdById);
      result.createdBy = user ? { id: user.id, email: user.email } : null;
    }
    if (include?.decidedBy) {
      const user = row.decidedById ? this.users.find((u) => u.id === row.decidedById) : null;
      result.decidedBy = user ? { id: user.id, email: user.email } : null;
    }
    return result;
  }
}

import { Prisma } from '@prisma/client';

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
  role: string;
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

function uniqueError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: '6.19.3',
  });
}

/**
 * In-memory PrismaService double for auth tests. Simulates tenant isolation
 * using the same transaction-local context that the PostgreSQL RLS policies use.
 */
export class FakePrismaService {
  users: FakeUser[] = [];
  organizations: FakeOrganization[] = [];
  memberships: FakeMembership[] = [];
  refreshTokens: FakeRefreshToken[] = [];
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
        id: `user-${this.users.length + 1}`,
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
    create: async (args: { data: { organizationId: string; userId: string; role: string } }) => {
      const membership: FakeMembership = {
        id: `membership-${this.memberships.length + 1}`,
        ...args.data,
        createdAt: new Date(),
      };
      this.memberships.push(membership);
      return membership;
    },
    findUnique: async (args: {
      where: { organizationId_userId: { organizationId: string; userId: string } };
    }) => {
      const { organizationId, userId } = args.where.organizationId_userId;
      return this.isolated(
        this.memberships.find((m) => m.organizationId === organizationId && m.userId === userId),
      );
    },
    findFirst: async (args: { where: { userId: string } }) =>
      this.isolated(this.memberships.find((m) => m.userId === args.where.userId) ?? undefined),
  };

  refreshToken = {
    create: async (args: {
      data: {
        userId: string;
        organizationId: string;
        tokenHash: string;
        expiresAt: Date;
      };
    }) => {
      if (this.refreshTokens.some((t) => t.tokenHash === args.data.tokenHash)) {
        throw uniqueError();
      }
      const token: FakeRefreshToken = {
        id: `refresh-${this.refreshTokens.length + 1}`,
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
}

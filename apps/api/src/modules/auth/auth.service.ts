import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from 'argon2';
import { MembershipRole, Prisma } from '@prisma/client';
import { PrismaService, PrismaTransactionClient } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { UsersService } from '../users/users.service';
import { AuthUser, JwtPayload } from './auth.types';
import { AuthResponseDto } from './dto/auth-response.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RegisterInvitationDto } from './dto/register-invitation.dto';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

type JwtExpiresIn = NonNullable<NonNullable<Parameters<JwtService['signAsync']>[1]>['expiresIn']>;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly organizations: OrganizationsService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const organizationId = randomUUID();
    const slug = dto.organizationSlug ?? this.generateSlug(dto.organizationName);
    const passwordHash = await hash(dto.password);

    try {
      return await this.prisma.withCrossTenant(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_organization_id', ${organizationId}, true)`;
        const user = await this.users.create({ email, passwordHash }, tx);
        const organization = await this.organizations.createWithOwner(
          {
            id: organizationId,
            name: dto.organizationName.trim(),
            slug,
            ownerId: user.id,
          },
          tx,
        );
        await this.audit.record(
          {
            organizationId: organization.id,
            actorUserId: user.id,
            action: 'auth.register',
            entityType: 'organization',
            entityId: organization.id,
            metadata: { email: user.email },
          },
          tx,
        );
        return this.issueAndStoreTokens(
          {
            id: user.id,
            email: user.email,
            organizationId: organization.id,
            organizationName: organization.name,
            organizationSlug: organization.slug,
            role: MembershipRole.owner,
          },
          tx,
        );
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Email or organization slug is already in use');
      }
      throw error;
    }
  }

  async login(dto: LoginDto): Promise<AuthResponseDto> {
    const email = dto.email.trim().toLowerCase();
    const { user, membership } = await this.prisma.withCrossTenant(async (tx) => {
      const foundUser = await this.users.findByEmail(email, tx);
      if (!foundUser || !foundUser.isActive) {
        throw new UnauthorizedException('Invalid credentials');
      }
      const passwordValid = await verify(foundUser.passwordHash, dto.password);
      if (!passwordValid) {
        throw new UnauthorizedException('Invalid credentials');
      }
      const foundMembership = await this.organizations.findFirstMembershipForUser(foundUser.id, tx);
      if (!foundMembership) {
        throw new UnauthorizedException('No active organization');
      }
      return { user: foundUser, membership: foundMembership };
    });

    return this.prisma.withTenant(membership.organizationId, async (tx) => {
      const organization = await this.organizations.findById(membership.organizationId, tx);
      if (!organization) {
        throw new UnauthorizedException('No active organization');
      }
      const response = await this.issueAndStoreTokens(
        {
          id: user.id,
          email: user.email,
          organizationId: organization.id,
          organizationName: organization.name,
          organizationSlug: organization.slug,
          role: membership.role,
        },
        tx,
      );
      await this.audit.record(
        {
          organizationId: organization.id,
          actorUserId: user.id,
          action: 'auth.login',
          entityType: 'user',
          entityId: user.id,
        },
        tx,
      );
      return response;
    });
  }

  async refresh(refreshToken: string, authUser: AuthUser): Promise<AuthResponseDto> {
    const payload = await this.verifyRefreshToken(refreshToken, authUser);
    const tokenHash = this.hashToken(refreshToken);

    return this.prisma.withTenant(payload.organizationId, async (tx) => {
      const stored = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (
        !stored ||
        stored.revokedAt !== null ||
        stored.expiresAt <= new Date() ||
        stored.userId !== payload.sub
      ) {
        throw new UnauthorizedException('Invalid refresh token');
      }

      const [user, organization, membership] = await Promise.all([
        this.users.findById(payload.sub, tx),
        this.organizations.findById(payload.organizationId, tx),
        this.organizations.findMembership(payload.sub, payload.organizationId, tx),
      ]);
      if (!user || !user.isActive || !organization || !membership) {
        throw new UnauthorizedException('Invalid refresh token');
      }

      await tx.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      });
      return this.issueAndStoreTokens(
        {
          id: user.id,
          email: user.email,
          organizationId: organization.id,
          organizationName: organization.name,
          organizationSlug: organization.slug,
          role: membership.role,
        },
        tx,
      );
    });
  }

  async logout(refreshToken: string, authUser: AuthUser): Promise<void> {
    const payload = await this.verifyRefreshToken(refreshToken, authUser);
    await this.prisma.withTenant(payload.organizationId, async (tx) => {
      await tx.refreshToken.updateMany({
        where: { tokenHash: this.hashToken(refreshToken), userId: payload.sub, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          organizationId: payload.organizationId,
          actorUserId: payload.sub,
          action: 'auth.logout',
          entityType: 'user',
          entityId: payload.sub,
        },
        tx,
      );
    });
  }

  async me(authUser: AuthUser) {
    return this.prisma.withTenant(authUser.organizationId, async (tx) => {
      const [user, organization, membership] = await Promise.all([
        this.users.findById(authUser.userId, tx),
        this.organizations.findById(authUser.organizationId, tx),
        this.organizations.findMembership(authUser.userId, authUser.organizationId, tx),
      ]);
      if (!user || !organization || !membership) {
        throw new UnauthorizedException();
      }
      return {
        user: { id: user.id, email: user.email },
        organization: {
          id: organization.id,
          name: organization.name,
          slug: organization.slug,
        },
        role: membership.role,
      };
    });
  }

  async registerWithInvitation(dto: RegisterInvitationDto): Promise<AuthResponseDto> {
    const tokenHash = this.hashToken(dto.token);

    const invitation = await this.prisma.withCrossTenant(async (tx) => {
      return tx.organizationInvitation.findUnique({
        where: { tokenHash },
        include: { organization: true },
      });
    });

    if (!invitation) {
      throw new UnauthorizedException('Invitation not found');
    }
    if (invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt <= new Date()) {
      throw new UnauthorizedException('Invitation is no longer valid');
    }

    const email = invitation.email.trim().toLowerCase();
    const passwordHash = await hash(dto.password);

    try {
      const user = await this.prisma.withCrossTenant(async (tx) => {
        const existing = await this.users.findByEmail(email, tx);
        if (existing) {
          throw new ConflictException('Account already exists. Sign in and accept the invitation.');
        }
        return this.users.create({ email, passwordHash }, tx);
      });

      return await this.prisma.withTenant(invitation.organizationId, async (tx) => {
        const existingMembership = await tx.membership.findUnique({
          where: {
            organizationId_userId: {
              organizationId: invitation.organizationId,
              userId: user.id,
            },
          },
        });
        if (existingMembership) {
          throw new ConflictException('User is already a member of this organization');
        }

        await tx.membership.create({
          data: {
            organizationId: invitation.organizationId,
            userId: user.id,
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
            actorUserId: user.id,
            action: 'auth.register_invitation',
            entityType: 'user',
            entityId: user.id,
            metadata: { invitationId: invitation.id, email },
          },
          tx,
        );

        return this.issueAndStoreTokens(
          {
            id: user.id,
            email: user.email,
            organizationId: invitation.organization.id,
            organizationName: invitation.organization.name,
            organizationSlug: invitation.organization.slug,
            role: invitation.role,
          },
          tx,
        );
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Account already exists. Sign in and accept the invitation.');
      }
      throw error;
    }
  }

  async listMemberships(authUser: AuthUser) {
    return this.prisma.withCrossTenant(async (tx) => {
      const memberships = await this.organizations.listMembershipsForUser(authUser.userId, tx);
      return memberships.map((membership) => ({
        organization: {
          id: membership.organization.id,
          name: membership.organization.name,
          slug: membership.organization.slug,
        },
        role: membership.role,
        isActive: membership.organizationId === authUser.organizationId,
      }));
    });
  }

  async switchOrganization(authUser: AuthUser, organizationId: string): Promise<AuthResponseDto> {
    const { user, organization, membership } = await this.prisma.withCrossTenant(async (tx) => {
      const foundUser = await this.users.findById(authUser.userId, tx);
      if (!foundUser || !foundUser.isActive) {
        throw new UnauthorizedException();
      }
      const foundMembership = await this.organizations.findMembership(
        authUser.userId,
        organizationId,
        tx,
      );
      if (!foundMembership) {
        throw new ForbiddenException('You are not a member of this organization');
      }
      const foundOrganization = await tx.organization.findUnique({
        where: { id: organizationId },
      });
      if (!foundOrganization) {
        throw new UnauthorizedException('No active organization');
      }
      return { user: foundUser, organization: foundOrganization, membership: foundMembership };
    });

    return this.prisma.withTenant(organizationId, async (tx) => {
      const response = await this.issueAndStoreTokens(
        {
          id: user.id,
          email: user.email,
          organizationId: organization.id,
          organizationName: organization.name,
          organizationSlug: organization.slug,
          role: membership.role,
        },
        tx,
      );
      await this.audit.record(
        {
          organizationId: organization.id,
          actorUserId: user.id,
          action: 'auth.switch_organization',
          entityType: 'organization',
          entityId: organization.id,
        },
        tx,
      );
      return response;
    });
  }

  private async verifyRefreshToken(token: string, authUser: AuthUser): Promise<JwtPayload> {
    const payload = await this.jwt.verifyAsync<JwtPayload>(token, {
      secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
    });
    if (
      payload.type !== 'refresh' ||
      !payload.jti ||
      payload.sub !== authUser.userId ||
      payload.organizationId !== authUser.organizationId
    ) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    return payload;
  }

  private async signTokens(base: Omit<JwtPayload, 'type' | 'jti'>): Promise<TokenPair> {
    const accessToken = await this.jwt.signAsync(
      { ...base, type: 'access' },
      {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: this.config.get<string>('JWT_ACCESS_TTL', '15m') as JwtExpiresIn,
      },
    );
    const refreshToken = await this.jwt.signAsync(
      { ...base, type: 'refresh', jti: randomUUID() },
      {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: this.config.get<string>('JWT_REFRESH_TTL', '7d') as JwtExpiresIn,
      },
    );
    const decoded = this.jwt.decode<{ exp: number }>(refreshToken);
    return {
      accessToken,
      refreshToken,
      refreshExpiresAt: new Date((decoded?.exp ?? 0) * 1000),
    };
  }

  private async issueAndStoreTokens(
    context: {
      id: string;
      email: string;
      organizationId: string;
      organizationName: string;
      organizationSlug: string;
      role: MembershipRole;
    },
    tx: PrismaTransactionClient,
  ): Promise<AuthResponseDto> {
    const base: Omit<JwtPayload, 'type' | 'jti'> = {
      sub: context.id,
      email: context.email,
      organizationId: context.organizationId,
      role: context.role,
    };
    const tokens = await this.signTokens(base);
    await tx.refreshToken.create({
      data: {
        userId: context.id,
        organizationId: context.organizationId,
        tokenHash: this.hashToken(tokens.refreshToken),
        expiresAt: tokens.refreshExpiresAt,
      },
    });
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      tokenType: 'Bearer',
      user: { id: context.id, email: context.email },
      organization: {
        id: context.organizationId,
        name: context.organizationName,
        slug: context.organizationSlug,
      },
      role: context.role,
    };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private generateSlug(name: string): string {
    const base = name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60);
    return `${base || 'org'}-${randomBytes(3).toString('hex')}`;
  }
}

import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { UsersService } from '../users/users.service';
import { FakePrismaService } from '../../../test/fake-prisma';
import { AuthService } from './auth.service';
import { AuthUser } from './auth.types';
import { MembershipRole } from '@prisma/client';

const TEST_CONFIG = {
  JWT_ACCESS_SECRET: 'test-access-secret-with-at-least-32-characters',
  JWT_REFRESH_SECRET: 'test-refresh-secret-with-at-least-32-characters',
  JWT_ACCESS_TTL: '15m',
  JWT_REFRESH_TTL: '7d',
};

describe('AuthService', () => {
  let fake: FakePrismaService;
  let service: AuthService;
  let jwt: JwtService;

  beforeEach(() => {
    fake = new FakePrismaService();
    const prisma = fake as unknown as PrismaService;
    const audit = new AuditService(prisma);
    jwt = new JwtService();
    service = new AuthService(
      prisma,
      new UsersService(prisma),
      new OrganizationsService(prisma, audit, new NotificationsService()),
      jwt,
      new ConfigService(TEST_CONFIG),
      audit,
    );
  });

  const registerInput = {
    email: 'Admin@Vantix.io',
    password: 'StrongPassword123!',
    organizationName: 'Acme Corp',
    organizationSlug: 'acme-corp',
  };

  it('registers a user with an owner organization and issues tokens', async () => {
    const result = await service.register(registerInput);

    expect(result.user.email).toBe('admin@vantix.io');
    expect(result.organization.slug).toBe('acme-corp');
    expect(result.role).toBe('owner');
    expect(result.accessToken).toBeTruthy();
    expect(result.refreshToken).toBeTruthy();
    expect(fake.users).toHaveLength(1);
    expect(fake.organizations).toHaveLength(1);
    expect(fake.memberships[0]?.role).toBe('owner');
    expect(fake.refreshTokens).toHaveLength(1);
    expect(fake.contextCalls).toContain('cross-tenant');
    expect(fake.contextCalls.some((call) => call.includes(result.organization.id))).toBe(true);

    const payload = jwt.verify<{ type: string; organizationId: string }>(result.accessToken, {
      secret: TEST_CONFIG.JWT_ACCESS_SECRET,
    });
    expect(payload.type).toBe('access');
    expect(payload.organizationId).toBe(result.organization.id);
  });

  it('rejects duplicate email on registration', async () => {
    await service.register(registerInput);
    await expect(service.register(registerInput)).rejects.toBeInstanceOf(ConflictException);
  });

  it('logs in with valid credentials and rejects invalid passwords', async () => {
    const registered = await service.register(registerInput);
    const loggedIn = await service.login({
      email: 'admin@vantix.io',
      password: registerInput.password,
    });

    expect(loggedIn.organization.id).toBe(registered.organization.id);
    expect(loggedIn.refreshToken).not.toBe(registered.refreshToken);
    await expect(
      service.login({ email: 'admin@vantix.io', password: 'WrongPassword123!' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rotates refresh tokens and rejects reuse of revoked tokens', async () => {
    const registered = await service.register(registerInput);
    const authUser: AuthUser = {
      userId: registered.user.id,
      email: registered.user.email,
      organizationId: registered.organization.id,
      role: registered.role as MembershipRole,
    };

    const refreshed = await service.refresh(registered.refreshToken, authUser);
    expect(refreshed.accessToken).toBeTruthy();
    expect(refreshed.refreshToken).not.toBe(registered.refreshToken);
    await expect(service.refresh(registered.refreshToken, authUser)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('revokes the refresh token on logout', async () => {
    const registered = await service.register(registerInput);
    const authUser: AuthUser = {
      userId: registered.user.id,
      email: registered.user.email,
      organizationId: registered.organization.id,
      role: registered.role as MembershipRole,
    };

    await service.logout(registered.refreshToken, authUser);
    await expect(service.refresh(registered.refreshToken, authUser)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('returns profile for the active tenant and isolates other tenants', async () => {
    const registered = await service.register(registerInput);
    const authUser: AuthUser = {
      userId: registered.user.id,
      email: registered.user.email,
      organizationId: registered.organization.id,
      role: registered.role as MembershipRole,
    };

    const profile = await service.me(authUser);
    expect(profile.organization.slug).toBe('acme-corp');
    expect(profile.role).toBe('owner');

    await expect(
      service.me({ ...authUser, organizationId: '00000000-0000-4000-8000-000000000000' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { FakePrismaService } from './fake-prisma';

describe('Vantix API (e2e)', () => {
  let app: INestApplication;
  let fake: FakePrismaService;

  beforeAll(() => {
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-with-at-least-32-characters';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-with-at-least-32-characters';
    process.env.JWT_ACCESS_TTL = '15m';
    process.env.JWT_REFRESH_TTL = '7d';
  });

  beforeEach(async () => {
    fake = new FakePrismaService();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(fake)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app, {
      API_PORT: 3000,
      API_HOST: '0.0.0.0',
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://vantix:vantix@localhost:5432/vantix',
      JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET ?? '',
      JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET ?? '',
      JWT_ACCESS_TTL: '15m',
      JWT_REFRESH_TTL: '7d',
      CORS_ORIGIN: 'http://localhost:4200',
      REDIS_HOST: 'localhost',
      REDIS_PORT: 6379,
      REDIS_PASSWORD: '',
    });
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('/api/health (GET)', () => {
    return request(app.getHttpServer()).get('/api/health').expect(200).expect({ status: 'ok' });
  });

  it('/api/health/db (GET)', () => {
    return request(app.getHttpServer())
      .get('/api/health/db')
      .expect(200)
      .expect({ status: 'ok', database: 'ok' });
  });

  describe('auth', () => {
    const registerPayload = {
      email: 'owner@acme.io',
      password: 'StrongPassword123!',
      organizationName: 'Acme Corp',
      organizationSlug: 'acme-corp',
    };

    it('registers, authenticates, refreshes and logs out', async () => {
      const server = app.getHttpServer();

      const registered = await request(server)
        .post('/api/auth/register')
        .send(registerPayload)
        .expect(201);
      expect(registered.body.tokenType).toBe('Bearer');
      expect(registered.body.role).toBe('owner');

      const loggedIn = await request(server)
        .post('/api/auth/login')
        .send({ email: registerPayload.email, password: registerPayload.password })
        .expect(200);
      expect(loggedIn.body.organization.id).toBe(registered.body.organization.id);

      const profile = await request(server)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${loggedIn.body.accessToken}`)
        .expect(200);
      expect(profile.body.user.email).toBe(registerPayload.email);

      const refreshed = await request(server)
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${loggedIn.body.refreshToken}`)
        .expect(200);
      expect(refreshed.body.accessToken).toBeTruthy();

      await request(server)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${refreshed.body.refreshToken}`)
        .expect(204);

      await request(server)
        .post('/api/auth/refresh')
        .set('Authorization', `Bearer ${refreshed.body.refreshToken}`)
        .expect(401);
    });

    it('rejects invalid login and protected requests without a token', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/register')
        .send(registerPayload)
        .expect(201);

      await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: registerPayload.email, password: 'WrongPassword123!' })
        .expect(401);

      const response = await request(app.getHttpServer()).get('/api/auth/me').expect(401);
      expect(response.body.statusCode).toBe(401);
      expect(response.body.message).toBeDefined();
    });

    it('validates registration input and returns a centralized error envelope', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ email: 'not-an-email', password: 'short' })
        .expect(400);

      expect(response.body.statusCode).toBe(400);
      expect(response.body.timestamp).toBeDefined();
      expect(response.body.path).toBe('/api/auth/register');
    });
  });

  describe('organizations & RBAC', () => {
    const owner = {
      email: 'owner@acme.io',
      password: 'StrongPassword123!',
      organizationName: 'Acme Corp',
      organizationSlug: 'acme-corp',
    };
    const member = {
      email: 'member@acme.io',
      password: 'StrongPassword123!',
      organizationName: 'Member Space',
      organizationSlug: 'member-space',
    };

    async function registerUser(payload: typeof owner) {
      const res = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send(payload)
        .expect(201);
      return res.body;
    }

    it('manages members, invitations and tenant switching', async () => {
      const server = app.getHttpServer();
      const ownerSession = await registerUser(owner);
      const memberSession = await registerUser(member);

      // Owner lists own org
      const orgRes = await request(server)
        .get('/api/organizations/me')
        .set('Authorization', `Bearer ${ownerSession.accessToken}`)
        .expect(200);
      expect(orgRes.body.slug).toBe('acme-corp');

      // Owner creates invitation for member
      const inviteRes = await request(server)
        .post('/api/organizations/invitations')
        .set('Authorization', `Bearer ${ownerSession.accessToken}`)
        .send({ email: member.email, role: 'member' })
        .expect(201);
      expect(inviteRes.body.token).toBeDefined();
      expect(inviteRes.body.email).toBe(member.email);

      // Member cannot create invitation in their own org? they are owner of their own org; test against acme
      await request(server)
        .post('/api/organizations/invitations')
        .set('Authorization', `Bearer ${memberSession.accessToken}`)
        .send({ email: 'x@y.io', role: 'member' })
        .expect(201); // owner of own org, allowed

      // Member accepts invitation to Acme
      const acceptRes = await request(server)
        .post('/api/organizations/invitations/accept')
        .set('Authorization', `Bearer ${memberSession.accessToken}`)
        .send({ token: inviteRes.body.token })
        .expect(200);
      expect(acceptRes.body.organization.slug).toBe('acme-corp');
      expect(acceptRes.body.alreadyMember).toBe(false);

      // Member can list memberships (has 2)
      const membershipsRes = await request(server)
        .get('/api/auth/memberships')
        .set('Authorization', `Bearer ${memberSession.accessToken}`)
        .expect(200);
      expect(membershipsRes.body).toHaveLength(2);

      // Member switches to Acme
      const switched = await request(server)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${memberSession.accessToken}`)
        .send({ organizationId: ownerSession.organization.id })
        .expect(200);
      expect(switched.body.organization.id).toBe(ownerSession.organization.id);
      expect(switched.body.role).toBe('member');

      // Owner sees both members
      const membersRes = await request(server)
        .get('/api/organizations/members')
        .set('Authorization', `Bearer ${ownerSession.accessToken}`)
        .expect(200);
      expect(membersRes.body).toHaveLength(2);

      // Member (now in acme context) cannot change roles
      await request(server)
        .patch(`/api/organizations/members/${ownerSession.user.id}/role`)
        .set('Authorization', `Bearer ${switched.body.accessToken}`)
        .send({ role: 'admin' })
        .expect(403);

      // Owner promotes member to admin
      const promoted = await request(server)
        .patch(`/api/organizations/members/${memberSession.user.id}/role`)
        .set('Authorization', `Bearer ${ownerSession.accessToken}`)
        .send({ role: 'admin' })
        .expect(200);
      expect(promoted.body.role).toBe('admin');

      // Owner removes member
      await request(server)
        .delete(`/api/organizations/members/${memberSession.user.id}`)
        .set('Authorization', `Bearer ${ownerSession.accessToken}`)
        .expect(200);

      const membersAfter = await request(server)
        .get('/api/organizations/members')
        .set('Authorization', `Bearer ${ownerSession.accessToken}`)
        .expect(200);
      expect(membersAfter.body).toHaveLength(1);
    });

    it('rejects invalid invitation acceptance and enforces role rules', async () => {
      const server = app.getHttpServer();
      const ownerSession = await registerUser({
        ...owner,
        email: 'o2@acme.io',
        organizationSlug: 'acme-2',
      });
      const memberSession = await registerUser({
        ...member,
        email: 'm2@acme.io',
        organizationSlug: 'member-2',
      });

      // Wrong token
      await request(server)
        .post('/api/organizations/invitations/accept')
        .set('Authorization', `Bearer ${memberSession.accessToken}`)
        .send({ token: 'invalid-token-value-1234567890' })
        .expect(404);

      // Cannot invite as owner role
      await request(server)
        .post('/api/organizations/invitations')
        .set('Authorization', `Bearer ${ownerSession.accessToken}`)
        .send({ email: memberSession.user.email, role: 'owner' })
        .expect(400);

      // Owner cannot change own role
      await request(server)
        .patch(`/api/organizations/members/${ownerSession.user.id}/role`)
        .set('Authorization', `Bearer ${ownerSession.accessToken}`)
        .send({ role: 'admin' })
        .expect(400);

      // Non-member cannot switch into org
      await request(server)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${memberSession.accessToken}`)
        .send({ organizationId: ownerSession.organization.id })
        .expect(403);
    });
  });

  describe('invitation onboarding and audit', () => {
    it('registers a new user from invitation and records audit logs', async () => {
      const server = app.getHttpServer();
      const owner = await request(server)
        .post('/api/auth/register')
        .send({
          email: 'owner@audit.io',
          password: 'StrongPassword123!',
          organizationName: 'Audit Corp',
          organizationSlug: 'audit-corp',
        })
        .expect(201);

      const invite = await request(server)
        .post('/api/organizations/invitations')
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .send({ email: 'newhire@audit.io', role: 'member' })
        .expect(201);

      const registered = await request(server)
        .post('/api/auth/register-invitation')
        .send({ token: invite.body.token, password: 'StrongPassword123!' })
        .expect(201);

      expect(registered.body.user.email).toBe('newhire@audit.io');
      expect(registered.body.organization.id).toBe(owner.body.organization.id);
      expect(registered.body.role).toBe('member');

      const logs = await request(server)
        .get('/api/audit/logs')
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .expect(200);

      const actions = logs.body.map((l: { action: string }) => l.action);
      expect(actions).toContain('auth.register');
      expect(actions).toContain('organization.invitation.created');
      expect(actions).toContain('auth.register_invitation');

      // member cannot read audit logs
      await request(server)
        .get('/api/audit/logs')
        .set('Authorization', `Bearer ${registered.body.accessToken}`)
        .expect(403);
    });

    it('rejects invitation registration when account already exists', async () => {
      const server = app.getHttpServer();
      const owner = await request(server)
        .post('/api/auth/register')
        .send({
          email: 'owner2@audit.io',
          password: 'StrongPassword123!',
          organizationName: 'Audit2',
          organizationSlug: 'audit-2',
        })
        .expect(201);

      await request(server)
        .post('/api/auth/register')
        .send({
          email: 'existing@audit.io',
          password: 'StrongPassword123!',
          organizationName: 'Existing',
          organizationSlug: 'existing-org',
        })
        .expect(201);

      const invite = await request(server)
        .post('/api/organizations/invitations')
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .send({ email: 'existing@audit.io', role: 'member' })
        .expect(201);

      await request(server)
        .post('/api/auth/register-invitation')
        .send({ token: invite.body.token, password: 'StrongPassword123!' })
        .expect(409);
    });
  });

  describe('requests', () => {
    it('creates, submits and approves a request', async () => {
      const server = app.getHttpServer();
      const owner = await request(server)
        .post('/api/auth/register')
        .send({
          email: 'req-owner@acme.io',
          password: 'StrongPassword123!',
          organizationName: 'Req Corp',
          organizationSlug: 'req-corp',
        })
        .expect(201);

      const created = await request(server)
        .post('/api/requests')
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .send({ title: 'New laptop', description: 'For dev work' })
        .expect(201);
      expect(created.body.status).toBe('draft');

      const submitted = await request(server)
        .post(`/api/requests/${created.body.id}/submit`)
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .expect(201);
      expect(submitted.body.status).toBe('pending_approval');

      const approved = await request(server)
        .post(`/api/requests/${created.body.id}/approve`)
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .expect(201);
      expect(approved.body.status).toBe('approved');

      const list = await request(server)
        .get('/api/requests')
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0].title).toBe('New laptop');
    });

    it('enforces RBAC and status transitions', async () => {
      const server = app.getHttpServer();
      const owner = await request(server)
        .post('/api/auth/register')
        .send({
          email: 'req-owner2@acme.io',
          password: 'StrongPassword123!',
          organizationName: 'Req2',
          organizationSlug: 'req-2',
        })
        .expect(201);
      const member = await request(server)
        .post('/api/auth/register')
        .send({
          email: 'req-member@acme.io',
          password: 'StrongPassword123!',
          organizationName: 'ReqM',
          organizationSlug: 'req-m',
        })
        .expect(201);

      // invite member into owner's org
      const invite = await request(server)
        .post('/api/organizations/invitations')
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .send({ email: 'req-member@acme.io', role: 'member' })
        .expect(201);
      await request(server)
        .post('/api/organizations/invitations/accept')
        .set('Authorization', `Bearer ${member.body.accessToken}`)
        .send({ token: invite.body.token })
        .expect(200);
      const switched = await request(server)
        .post('/api/auth/switch-organization')
        .set('Authorization', `Bearer ${member.body.accessToken}`)
        .send({ organizationId: owner.body.organization.id })
        .expect(200);

      const created = await request(server)
        .post('/api/requests')
        .set('Authorization', `Bearer ${switched.body.accessToken}`)
        .send({ title: 'Vacation request' })
        .expect(201);

      await request(server)
        .post(`/api/requests/${created.body.id}/submit`)
        .set('Authorization', `Bearer ${switched.body.accessToken}`)
        .expect(201);

      // member cannot approve
      await request(server)
        .post(`/api/requests/${created.body.id}/approve`)
        .set('Authorization', `Bearer ${switched.body.accessToken}`)
        .expect(403);

      // owner can reject
      const rejected = await request(server)
        .post(`/api/requests/${created.body.id}/reject`)
        .set('Authorization', `Bearer ${owner.body.accessToken}`)
        .expect(201);
      expect(rejected.body.status).toBe('rejected');
    });
  });
});

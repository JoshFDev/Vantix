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
});

# Vantix

Vantix is a multi-tenant SaaS platform to manage and automate workflows, requests, tasks, and approvals across organizations.

## Tech stack

- **Backend:** NestJS + TypeScript
- **Frontend:** Angular + TypeScript
- **Database:** PostgreSQL
- **ORM:** Prisma
- **Auth:** JWT + Passport + Argon2
- **Cache / Jobs:** Redis + BullMQ
- **Realtime:** Socket.IO
- **Testing:** Jest + Supertest
- **Docs:** Swagger / OpenAPI
- **Monorepo:** pnpm workspaces

## Repository structure

```txt
apps/
  api/   # NestJS API (modular monolith)
  web/   # Angular web app
packages/
  shared/    # Shared contracts/types (minimal at first)
  tsconfig/  # Shared TS configs (optional)
docs/        # Architecture and technical docs
docker/      # Local infrastructure (Postgres/Redis)
```

## Commit conventions

Commits follow [Conventional Commits](https://www.conventionalcommits.org/) in English (e.g. `feat(api): add health endpoint`, `fix(config): validate API port`, `chore: update pnpm workspace`).

## Status

- Phase 1 (foundation): pnpm monorepo, strict TypeScript base config, `@vantix/shared`.
- Phase 2 (API foundation): `@vantix/api` with NestJS, strict TS, env validation, Swagger, ESLint/Prettier, Jest + Supertest.
- Phase 3 (Web foundation): `@vantix/web` with Angular 22 (standalone, Vitest), strict TS, ESLint/Prettier, dev proxy to the API and health status screen.
- Phase 4 (Database foundation): Prisma 6 + PostgreSQL, base multi-tenant schema (`organizations`, `users`, `memberships` with `organization_id`), initial migration, `PrismaService`, `/api/health/db`, and local Docker Compose for Postgres/Redis.
- Phase 5 (Auth & tenant isolation): JWT + Passport + Argon2, refresh-token rotation/revocation, registration/login/me/refresh/logout, `users`/`organizations`/`refresh_tokens` services, PostgreSQL RLS with transaction-local tenant context, centralized error filter, and unit/e2e tests.
- Phase 6 (RBAC & organizations): role-based access (`owner`/`admin`/`member`), organization member management, invitation tokens (create/list/revoke/accept), tenant switching, and RLS-protected `organization_invitations`.
- Phase 7 (Audit & auth hardening): tenant-scoped audit logs (`audit_logs` + RLS), audit trail for auth/org actions, invitation-based registration (`/api/auth/register-invitation`), audit log endpoint for admins, and global API rate limiting via Nest Throttler.
- Phase 8 (Async/realtime foundation): Redis + BullMQ jobs infrastructure (`notifications` queue + processor), Socket.IO `/realtime` gateway with JWT auth and per-organization rooms (`org:<organizationId>`), and invitation events enqueued/emitted through the pipeline.
- Phase 9 (Requests module): tenant-owned `requests` with RLS, create/list/detail + submit/approve/reject/cancel flow, RBAC (members create/submit own; owner/admin decide), audit trail and notification/realtime events.

## Local development

```bash
cp .env.example .env
docker compose -f docker/docker-compose.yml up -d
pnpm install
pnpm --filter @vantix/api prisma:migrate
pnpm dev
```

> The project is built incrementally. Functional modules are added only after the base is validated.

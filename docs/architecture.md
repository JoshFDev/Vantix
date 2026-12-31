# Vantix — Architecture (Foundation)

## Goals

- Multi-tenant SaaS for workflows, requests, tasks, and approvals.
- Modular monolith first, with a clear path to microservices later.
- Strong isolation between organizations (tenant isolation).

## High-level approach

- **Monorepo (pnpm workspaces):** `apps/*` for deployable apps, `packages/*` for shared code.
- **Backend (NestJS):** modular monolith. Each business domain lives in its own module under `apps/api/src/modules/`.
- **Frontend (Angular):** standalone app consuming the API.
- **Database (PostgreSQL + Prisma):** shared database with `organization_id` on tenant-owned tables. Prisma schema and migrations live in `apps/api/prisma`; `PrismaService` is provided globally via `PrismaModule` (`apps/api/src/infra/prisma`).
- **Multi-tenancy:** PostgreSQL Row-Level Security (RLS) enforces tenant isolation with `FORCE ROW LEVEL SECURITY` on `organizations`, `memberships`, and `refresh_tokens`. `PrismaService.withTenant(organizationId, callback)` sets `app.current_organization_id` with `set_config(..., true)` (transaction-local), so tenant context cannot leak across pooled connections. `withCrossTenant()` is restricted to auth bootstrap flows (registration/login) where the tenant is not yet known. `users` is a global identity directory resolved by email.
- **Auth:** Argon2id password hashing, separate access/refresh JWT secrets, short-lived access token (`type: 'access'`) and opaque-looking refresh token (`type: 'refresh'`, `jti`), SHA-256 hashed refresh tokens persisted in `refresh_tokens` with rotation and revocation. `JwtAuthGuard` / `JwtRefreshGuard` and `@CurrentAuthUser()` expose the tenant context to controllers.
- **Async & realtime (later phases):** BullMQ + Redis for jobs, Socket.IO for realtime events.

## Implemented domain modules

- Auth (`apps/api/src/modules/auth`): register, login, refresh, logout, me
- Users (`apps/api/src/modules/users`): global identity directory
- Organizations (`apps/api/src/modules/organizations`): organizations and memberships

## Planned domain modules (later phases)

- Roles & permissions (RBAC)
- Workflows
- Requests & approvals
- Tasks & assignments
- Notifications
- Audit log
- Plans & subscriptions

## Conventions

- TypeScript strict mode.
- Centralized validation and error handling.
- English code and descriptive naming.
- Incremental development with tests and documentation per phase.

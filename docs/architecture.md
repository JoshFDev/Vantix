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
- **Multi-tenancy:** PostgreSQL Row-Level Security (RLS) enforces tenant isolation with `FORCE ROW LEVEL SECURITY` on `organizations`, `memberships`, `refresh_tokens`, and `organization_invitations`. `PrismaService.withTenant(organizationId, callback)` sets `app.current_organization_id` with `set_config(..., true)` (transaction-local), so tenant context cannot leak across pooled connections. `withCrossTenant()` is restricted to auth bootstrap and invitation-token lookup flows where the tenant is not yet known. `users` is a global identity directory resolved by email.
- **Auth:** Argon2id password hashing, separate access/refresh JWT secrets, short-lived access token (`type: 'access'`) and opaque-looking refresh token (`type: 'refresh'`, `jti`), SHA-256 hashed refresh tokens persisted in `refresh_tokens` with rotation and revocation. `JwtAuthGuard` / `JwtRefreshGuard` and `@CurrentAuthUser()` expose the tenant context to controllers.
- **RBAC:** `MembershipRole` (`owner`, `admin`, `member`) stored on memberships, enforced with `@Roles(...)` + `RolesGuard`. Owners manage roles/invitations; admins can manage invitations and remove members (not owners/admins). Invitation tokens are random, stored hashed, time-limited, revocable, and accepted by the authenticated invited email.
- **Audit:** `audit_logs` is tenant-owned and RLS-protected. Auth/org flows record key actions (register/login/logout/switch, invitation create/accept/revoke, member role/remove). `GET /api/audit/logs` is restricted to `owner/admin`.
- **Hardening:** global rate limiting via `@nestjs/throttler` (default + stricter auth endpoints). Invitation onboarding supports new users via `POST /api/auth/register-invitation`.
- **Async jobs:** BullMQ + Redis (`JobsModule`) provide background processing. `NotificationsModule` enqueues `notification.dispatch` jobs; the processor handles delivery and can fan out to realtime.
- **Realtime:** Socket.IO gateway (`/realtime`) authenticates the access JWT on connection, joins the client to `org:<organizationId>`, and emits tenant-scoped events (e.g. `notification.created`).

## Implemented domain modules

- Auth (`apps/api/src/modules/auth`): register, login, refresh, logout, me, memberships, switch-organization, register-invitation
- Users (`apps/api/src/modules/users`): global identity directory
- Organizations (`apps/api/src/modules/organizations`): current org, members, role changes, removal, invitations (create/list/revoke/accept)
- Audit (`apps/api/src/modules/audit`): tenant audit log listing
- Requests (`apps/api/src/modules/requests`): tenant-owned requests with submit/approve/reject/cancel flow, RBAC, audit and notifications

## Planned domain modules (later phases)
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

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
- **Multi-tenancy:** PostgreSQL Row-Level Security (RLS) will enforce tenant isolation. The application will set tenant context per request/transaction (implemented in a later phase). The current foundation includes `organizations`, `users`, and `memberships` (with `organization_id`) plus RLS-ready UUID keys and indexes.
- **Async & realtime (later phases):** BullMQ + Redis for jobs, Socket.IO for realtime events.

## Planned domain modules (later phases)

- Auth & users
- Organizations & memberships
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

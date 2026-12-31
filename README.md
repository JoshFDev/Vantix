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

## Status

Phase 1 (foundation): monorepo initialization, NestJS + Angular scaffolding, Prisma + PostgreSQL connection.

> The project is built incrementally. Functional modules are added only after the base is validated.

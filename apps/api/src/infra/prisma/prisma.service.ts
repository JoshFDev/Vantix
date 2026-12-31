import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

export type PrismaTransactionClient = Prisma.TransactionClient;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Runs a callback inside a transaction with the PostgreSQL RLS tenant context set.
   * `set_config(..., true)` is transaction-local, so it cannot leak across pooled connections.
   */
  async withTenant<T>(
    organizationId: string,
    callback: (tx: PrismaTransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_organization_id', ${organizationId}, true)`;
      return callback(tx);
    });
  }

  /**
   * Transaction-local cross-tenant access used ONLY during auth bootstrap flows
   * (registration and login) before an active tenant context exists.
   */
  async withCrossTenant<T>(callback: (tx: PrismaTransactionClient) => Promise<T>): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.allow_cross_tenant', 'true', true)`;
      return callback(tx);
    });
  }
}

import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { PrismaService } from './infra/prisma/prisma.service';

export class StatusResponse {
  @ApiProperty({ example: 'ok' })
  status!: string;
}

export class DatabaseStatusResponse extends StatusResponse {
  @ApiProperty({ example: 'ok' })
  database!: string;
}

@Injectable()
export class AppService {
  constructor(private readonly prisma: PrismaService) {}

  getStatus(): StatusResponse {
    return { status: 'ok' };
  }

  async getDatabaseStatus(): Promise<DatabaseStatusResponse> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'ok' };
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'unavailable',
      });
    }
  }
}

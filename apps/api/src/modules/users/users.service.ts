import { Injectable } from '@nestjs/common';
import { PrismaService, PrismaTransactionClient } from '../../infra/prisma/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  create(data: { email: string; passwordHash: string }, tx?: PrismaTransactionClient) {
    const client = tx ?? this.prisma;
    return client.user.create({ data });
  }

  findByEmail(email: string, tx?: PrismaTransactionClient) {
    const client = tx ?? this.prisma;
    return client.user.findUnique({ where: { email } });
  }

  findById(id: string, tx?: PrismaTransactionClient) {
    const client = tx ?? this.prisma;
    return client.user.findUnique({ where: { id } });
  }
}

import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaService } from './infra/prisma/prisma.service';

describe('AppController', () => {
  let controller: AppController;
  const prismaMock = {
    $queryRaw: jest.fn().mockResolvedValue([{ result: 1 }]),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService, { provide: PrismaService, useValue: prismaMock }],
    }).compile();

    controller = module.get<AppController>(AppController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should return ok status', () => {
    expect(controller.getHealth()).toEqual({ status: 'ok' });
  });

  it('should return ok database status when the query succeeds', async () => {
    await expect(controller.getDatabaseHealth()).resolves.toEqual({
      status: 'ok',
      database: 'ok',
    });
  });

  it('should throw when the database is unavailable', async () => {
    prismaMock.$queryRaw.mockRejectedValueOnce(new Error('connection refused'));
    await expect(controller.getDatabaseHealth()).rejects.toThrow();
  });
});

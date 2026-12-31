import { plainToInstance } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export class ApiConfig {
  @IsInt()
  @Min(1)
  @Max(65535)
  API_PORT = 3000;

  @IsString()
  API_HOST = '0.0.0.0';

  @IsIn(['development', 'test', 'production'])
  NODE_ENV = 'development';

  @Matches(/^postgres(ql)?:\/\//, {
    message: 'DATABASE_URL must be a PostgreSQL connection string',
  })
  DATABASE_URL = '';

  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET = '';

  @IsString()
  @MinLength(32)
  JWT_REFRESH_SECRET = '';

  @Matches(/^\d+[smhd]$/)
  JWT_ACCESS_TTL = '15m';

  @Matches(/^\d+[smhd]$/)
  JWT_REFRESH_TTL = '7d';

  @IsOptional()
  @IsString()
  CORS_ORIGIN = 'http://localhost:4200';

  @IsString()
  REDIS_HOST = 'localhost';

  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT = 6379;

  @IsOptional()
  @IsString()
  REDIS_PASSWORD = '';
}

export function validateEnv(config: Record<string, unknown>): ApiConfig {
  const validated = plainToInstance(ApiConfig, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validated, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    const details = errors.flatMap((error) => Object.values(error.constraints ?? {})).join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return validated;
}

import { Injectable } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';

export class StatusResponse {
  @ApiProperty({ example: 'ok' })
  status!: string;
}

@Injectable()
export class AppService {
  getStatus(): StatusResponse {
    return { status: 'ok' };
  }
}

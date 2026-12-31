import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { AppService, DatabaseStatusResponse, StatusResponse } from './app.service';

@ApiTags('health')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('health')
  @ApiOkResponse({ type: StatusResponse })
  getHealth(): StatusResponse {
    return this.appService.getStatus();
  }

  @Get('health/db')
  @ApiOkResponse({ type: DatabaseStatusResponse })
  @ApiServiceUnavailableResponse({ description: 'Database unavailable' })
  getDatabaseHealth(): Promise<DatabaseStatusResponse> {
    return this.appService.getDatabaseStatus();
  }
}

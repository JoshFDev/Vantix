import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { RequestStatus } from '@prisma/client';
import { CurrentAuthUser } from '../auth/decorators/current-auth-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/auth.types';
import { CreateRequestDto } from './dto/create-request.dto';
import { RequestsService } from './requests.service';

@ApiTags('requests')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('requests')
export class RequestsController {
  constructor(private readonly requestsService: RequestsService) {}

  @Post()
  @ApiOkResponse({ description: 'Request created' })
  create(@CurrentAuthUser() user: AuthUser, @Body() dto: CreateRequestDto) {
    return this.requestsService.create(user.organizationId, user, dto);
  }

  @Get()
  list(@CurrentAuthUser() user: AuthUser) {
    return this.requestsService.list(user.organizationId);
  }

  @Get(':id')
  findOne(@CurrentAuthUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.requestsService.findOne(user.organizationId, id);
  }

  @Post(':id/submit')
  submit(@CurrentAuthUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.requestsService.submit(user.organizationId, user, id);
  }

  @Post(':id/approve')
  approve(@CurrentAuthUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.requestsService.decide(user.organizationId, user, id, RequestStatus.approved);
  }

  @Post(':id/reject')
  reject(@CurrentAuthUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.requestsService.decide(user.organizationId, user, id, RequestStatus.rejected);
  }

  @Post(':id/cancel')
  cancel(@CurrentAuthUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.requestsService.cancel(user.organizationId, user, id);
  }
}

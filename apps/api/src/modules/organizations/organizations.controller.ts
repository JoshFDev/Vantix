import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { MembershipRole } from '@prisma/client';
import { CurrentAuthUser } from '../auth/decorators/current-auth-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthUser } from '../auth/auth.types';
import { AcceptInvitationDto } from './dto/accept-invitation.dto';
import { CreateInvitationDto } from './dto/create-invitation.dto';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto';
import { OrganizationsService } from './organizations.service';

@ApiTags('organizations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Get('me')
  @ApiOkResponse({ description: 'Current organization' })
  getCurrent(@CurrentAuthUser() user: AuthUser) {
    return this.organizationsService.getCurrentOrganization(user.organizationId);
  }

  @Get('members')
  @ApiOkResponse({ description: 'List organization members' })
  listMembers(@CurrentAuthUser() user: AuthUser) {
    return this.organizationsService.listMembers(user.organizationId);
  }

  @Patch('members/:userId/role')
  @Roles(MembershipRole.owner)
  @ApiOkResponse({ description: 'Member role updated' })
  updateMemberRole(
    @CurrentAuthUser() user: AuthUser,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.organizationsService.updateMemberRole(user.organizationId, user, userId, dto.role);
  }

  @Delete('members/:userId')
  @Roles(MembershipRole.owner, MembershipRole.admin)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Member removed' })
  removeMember(
    @CurrentAuthUser() user: AuthUser,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    return this.organizationsService.removeMember(user.organizationId, user, userId);
  }

  @Post('invitations')
  @Roles(MembershipRole.owner, MembershipRole.admin)
  @ApiOkResponse({ description: 'Invitation created' })
  createInvitation(@CurrentAuthUser() user: AuthUser, @Body() dto: CreateInvitationDto) {
    return this.organizationsService.createInvitation(user.organizationId, user.userId, dto);
  }

  @Get('invitations')
  @Roles(MembershipRole.owner, MembershipRole.admin)
  @ApiOkResponse({ description: 'List invitations' })
  listInvitations(@CurrentAuthUser() user: AuthUser) {
    return this.organizationsService.listInvitations(user.organizationId);
  }

  @Post('invitations/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Invitation accepted' })
  acceptInvitation(@CurrentAuthUser() user: AuthUser, @Body() dto: AcceptInvitationDto) {
    return this.organizationsService.acceptInvitation(dto.token, user);
  }

  @Post('invitations/:id/revoke')
  @Roles(MembershipRole.owner, MembershipRole.admin)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ description: 'Invitation revoked' })
  revokeInvitation(
    @CurrentAuthUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.organizationsService.revokeInvitation(user.organizationId, user.userId, id);
  }
}

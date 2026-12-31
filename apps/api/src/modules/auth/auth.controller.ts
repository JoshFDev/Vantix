import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { AuthUser } from './auth.types';
import { CurrentAuthUser } from './decorators/current-auth-user.decorator';
import { AuthResponseDto } from './dto/auth-response.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RegisterInvitationDto } from './dto/register-invitation.dto';
import { SwitchOrganizationDto } from './dto/switch-organization.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { JwtRefreshGuard } from './guards/jwt-refresh.guard';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiCreatedResponse({ type: AuthResponseDto })
  register(@Body() dto: RegisterDto): Promise<AuthResponseDto> {
    return this.authService.register(dto);
  }

  @Post('register-invitation')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiCreatedResponse({ type: AuthResponseDto })
  registerWithInvitation(@Body() dto: RegisterInvitationDto): Promise<AuthResponseDto> {
    return this.authService.registerWithInvitation(dto);
  }

  @Post('login')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: AuthResponseDto })
  login(@Body() dto: LoginDto): Promise<AuthResponseDto> {
    return this.authService.login(dto);
  }

  @Post('refresh')
  @UseGuards(JwtRefreshGuard)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOkResponse({ type: AuthResponseDto })
  refresh(
    @CurrentAuthUser() user: AuthUser,
    @Headers('authorization') authorization: string,
  ): Promise<AuthResponseDto> {
    return this.authService.refresh(this.extractToken(authorization), user);
  }

  @Post('logout')
  @UseGuards(JwtRefreshGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiNoContentResponse()
  async logout(
    @CurrentAuthUser() user: AuthUser,
    @Headers('authorization') authorization: string,
  ): Promise<void> {
    await this.authService.logout(this.extractToken(authorization), user);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  me(@CurrentAuthUser() user: AuthUser) {
    return this.authService.me(user);
  }

  @Get('memberships')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOkResponse({ description: 'List memberships for the authenticated user' })
  listMemberships(@CurrentAuthUser() user: AuthUser) {
    return this.authService.listMemberships(user);
  }

  @Post('switch-organization')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOkResponse({ type: AuthResponseDto })
  switchOrganization(
    @CurrentAuthUser() user: AuthUser,
    @Body() dto: SwitchOrganizationDto,
  ): Promise<AuthResponseDto> {
    return this.authService.switchOrganization(user, dto.organizationId);
  }

  private extractToken(authorization: string): string {
    const token = authorization?.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      throw new UnauthorizedException('Missing refresh token');
    }
    return token;
  }
}

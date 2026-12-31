import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class AcceptInvitationDto {
  @ApiProperty({ description: 'Invitation token received by the invited user' })
  @IsString()
  @MinLength(10)
  token!: string;
}

import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsEnum } from 'class-validator';
import { MembershipRole } from '@prisma/client';

export class CreateInvitationDto {
  @ApiProperty({ example: 'member@vantix.io' })
  @IsEmail()
  email!: string;

  @ApiProperty({ enum: MembershipRole, example: MembershipRole.member })
  @IsEnum(MembershipRole)
  role!: MembershipRole;
}

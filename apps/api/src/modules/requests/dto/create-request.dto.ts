import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateRequestDto {
  @ApiProperty({ example: 'New laptop purchase' })
  @IsString()
  @MinLength(3)
  @MaxLength(160)
  title!: string;

  @ApiPropertyOptional({ example: 'Need a laptop for the new developer.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;
}

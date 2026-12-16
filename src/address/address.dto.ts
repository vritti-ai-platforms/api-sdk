import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ADDRESS_MAX_LENGTHS } from '@vritti/country-rules/address';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

// An address as a request sends it; requireAddress checks it against its country and tidies it
export class AddressDto {
  @ApiProperty({ description: 'ISO 3166-1 alpha-2 country code', example: 'IN' })
  @IsString()
  @Length(2, 2)
  countryCode: string;

  @ApiProperty({ example: 'Plot 12, Road 3' })
  @IsString()
  @MaxLength(ADDRESS_MAX_LENGTHS.line1)
  line1: string;

  @ApiPropertyOptional({ example: 'Banjara Hills' })
  @IsOptional()
  @IsString()
  @MaxLength(ADDRESS_MAX_LENGTHS.line2)
  line2?: string;

  @ApiPropertyOptional({ description: 'Neighbourhood or suburb, where the country writes one', example: 'Bela Vista' })
  @IsOptional()
  @IsString()
  @MaxLength(ADDRESS_MAX_LENGTHS.dependentLocality)
  dependentLocality?: string;

  @ApiPropertyOptional({ example: 'Hyderabad' })
  @IsOptional()
  @IsString()
  @MaxLength(ADDRESS_MAX_LENGTHS.city)
  city?: string;

  @ApiPropertyOptional({ description: "The region as the country's list stores it", example: 'Telangana' })
  @IsOptional()
  @IsString()
  @MaxLength(ADDRESS_MAX_LENGTHS.region)
  region?: string;

  @ApiPropertyOptional({ example: '500034' })
  @IsOptional()
  @IsString()
  @MaxLength(ADDRESS_MAX_LENGTHS.postalCode)
  postalCode?: string;
}

import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';

// Standardized query params for select dropdown option endpoints
export class SelectOptionsQueryDto {
  @ApiPropertyOptional({ description: 'Search term to filter by label', example: 'united' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Maximum number of results', example: 20, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Also count every matching option into totalCount; off by default, since the count adds a full pass',
    default: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  withTotalCount?: boolean;

  @ApiPropertyOptional({ description: 'Number of results to skip', example: 0, default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @ApiPropertyOptional({ description: 'Comma-separated values to fetch specific options', example: '1,2,3' })
  @IsOptional()
  @IsString()
  values?: string;

  @ApiPropertyOptional({
    description: 'Comma-separated IDs to exclude from results (already selected)',
    example: '5,10',
  })
  @IsOptional()
  @IsString()
  excludeIds?: string;

  @ApiPropertyOptional({
    description: "Key of the source the select allows for the option value; the select's default when left out",
    example: 'id',
  })
  @IsOptional()
  @IsString()
  valueKey?: string;

  @ApiPropertyOptional({
    description: "Key of the source the select allows for the option label; the select's default when left out",
    example: 'name',
  })
  @IsOptional()
  @IsString()
  labelKey?: string;

  @ApiPropertyOptional({
    description: 'Key of the source the select allows for the option description',
    example: 'description',
  })
  @IsOptional()
  @IsString()
  descriptionKey?: string;

  @ApiPropertyOptional({
    description: 'Comma-separated keys of the additionals the select allows',
    example: 'locationName,availableQuantity',
  })
  @IsOptional()
  @IsString()
  additionalKeys?: string;

  @ApiPropertyOptional({ description: 'Key of the grouping the select allows', example: 'regionId' })
  @IsOptional()
  @IsString()
  groupIdKey?: string;

  @ApiPropertyOptional({
    description: "Key of a sort the select allows; the select's default sort when left out",
    example: 'name',
  })
  @IsOptional()
  @IsString()
  orderByKey?: string;

  @ApiPropertyOptional({
    description: 'Direction of the sort columns that do not fix their own; ascending when left out',
    example: 'asc',
    enum: ['asc', 'desc'],
  })
  @IsOptional()
  @IsString()
  @IsIn(['asc', 'desc'])
  orderDirection?: 'asc' | 'desc';
}

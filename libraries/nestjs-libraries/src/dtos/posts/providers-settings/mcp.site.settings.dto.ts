import { IsDefined, IsIn, IsOptional, IsString, MinLength } from 'class-validator';

export class McpSiteSettingsDto {
  @IsString()
  @MinLength(2)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsString()
  slug?: string;

  // comma separated
  @IsOptional()
  @IsString()
  tags?: string;

  @IsOptional()
  @IsIn(['draft', 'published'])
  status?: 'draft' | 'published';
}

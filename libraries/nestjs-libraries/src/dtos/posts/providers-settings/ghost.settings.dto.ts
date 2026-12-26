import { IsArray, IsDefined, IsIn, IsOptional, IsString, MinLength } from 'class-validator';

export class GhostSettingsDto {
  @IsString()
  @MinLength(2)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsString()
  excerpt?: string;

  @IsOptional()
  @IsString()
  canonical?: string;

  @IsOptional()
  @IsArray()
  tags?: { value: string; label: string }[];

  // draft keeps it unpublished so it can be reviewed in Ghost
  @IsOptional()
  @IsIn(['published', 'draft'])
  status?: 'published' | 'draft';
}

import { IsDefined, IsIn, IsOptional, IsString, MinLength } from 'class-validator';

export class MataroaSettingsDto {
  @IsString()
  @MinLength(2)
  @IsDefined()
  title: string;

  // draft: saved unpublished. published: live with today's date.
  @IsOptional()
  @IsIn(['published', 'draft'])
  status?: 'published' | 'draft';
}

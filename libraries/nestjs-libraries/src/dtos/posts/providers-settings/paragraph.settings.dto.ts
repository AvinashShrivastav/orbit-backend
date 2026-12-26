import { IsBoolean, IsDefined, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ParagraphSettingsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  subtitle?: string;

  @IsOptional()
  @IsIn(['published', 'draft'])
  status?: 'published' | 'draft';

  // emails the post to all subscribers when published
  @IsOptional()
  @IsBoolean()
  sendNewsletter?: boolean;

  // comma separated
  @IsOptional()
  @IsString()
  categories?: string;
}

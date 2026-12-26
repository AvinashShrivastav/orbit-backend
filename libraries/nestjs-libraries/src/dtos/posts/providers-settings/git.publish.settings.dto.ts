import { ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class GitPublishSettingsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  tags?: { value: string; label: string }[];

  // Publishing again with the same slug updates that file. Blank = generated from the title.
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9_-]*$/, { message: 'Slug may contain lowercase letters, numbers, dashes and underscores' })
  @MaxLength(80)
  slug?: string;

  // commits the file with draft: true / published: false
  @IsOptional()
  @IsBoolean()
  draft?: boolean;

  // Zenn only
  @IsOptional()
  @IsString()
  @MaxLength(8)
  emoji?: string;

  @IsOptional()
  @IsIn(['tech', 'idea'])
  zennType?: 'tech' | 'idea';
}

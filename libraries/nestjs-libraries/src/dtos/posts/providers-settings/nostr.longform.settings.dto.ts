import { ArrayMaxSize, IsArray, IsDefined, IsOptional, IsString, IsUrl, Matches, MaxLength, MinLength } from 'class-validator';

export class NostrLongformSettingsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(300)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  summary?: string;

  // cover image; defaults to the first attached image
  @IsOptional()
  @IsUrl({ require_protocol: true })
  image?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  tags?: { value: string; label: string }[];

  // The article's identifier. Publishing again with the same slug EDITS the article
  // (kind 30023 is replaceable). Blank = generated from the title.
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]*$/, { message: 'Slug may contain lowercase letters, numbers and dashes' })
  @MaxLength(120)
  slug?: string;
}

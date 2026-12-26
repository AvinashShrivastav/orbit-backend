import { ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

// Title + tags: Imgur, Mixcloud, Vimeo
export class MediaPostSettingsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  tags?: { value: string; label: string }[];
}

export class DailymotionSettingsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  @IsDefined()
  title: string;

  // Dailymotion channel slug, e.g. news, music, tech, lifestyle, fun, travel, sport
  @IsOptional()
  @IsString()
  @MaxLength(40)
  channel?: string;

  @IsOptional()
  @IsBoolean()
  madeForKids?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  tags?: { value: string; label: string }[];
}

export class DeviantartSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  title?: string;

  @IsOptional()
  @IsBoolean()
  mature?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  tags?: { value: string; label: string }[];
}

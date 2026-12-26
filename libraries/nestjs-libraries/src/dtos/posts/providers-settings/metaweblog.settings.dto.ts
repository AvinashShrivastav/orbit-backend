import { ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class MetaweblogSettingsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  tags?: { value: string; label: string }[];

  // comma separated; most servers require a category to already exist
  @IsOptional()
  @IsString()
  @MaxLength(300)
  categories?: string;

  // saves as a draft instead of publishing
  @IsOptional()
  @IsBoolean()
  draft?: boolean;
}

import { ArrayMaxSize, IsArray, IsDefined, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class AtprotoLongformSettingsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  tags?: { value: string; label: string }[];

  // WhiteWind: public = listed, url = only people with the link, author = only you
  @IsOptional()
  @IsIn(['public', 'url', 'author'])
  visibility?: 'public' | 'url' | 'author';
}

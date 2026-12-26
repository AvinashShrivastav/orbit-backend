import { ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class AtompubSettingsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  tags?: { value: string; label: string }[];

  // saves as a draft (Hatena only; Livedoor always publishes)
  @IsOptional()
  @IsBoolean()
  draft?: boolean;
}

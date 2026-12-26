import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class QiitaSettingsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  @IsDefined()
  title: string;

  // Qiita needs at least 1 tag, at most 5
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @IsDefined()
  tags: { value: string; label: string }[];

  // limited-share: only people with the link can read it
  @IsOptional()
  @IsBoolean()
  private?: boolean;
}

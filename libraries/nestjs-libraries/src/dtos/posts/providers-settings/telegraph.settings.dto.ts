import { IsDefined, IsOptional, IsString, MinLength } from 'class-validator';

export class TelegraphSettingsDto {
  @IsString()
  @MinLength(2)
  @IsDefined()
  title: string;

  @IsOptional()
  @IsString()
  author?: string;
}

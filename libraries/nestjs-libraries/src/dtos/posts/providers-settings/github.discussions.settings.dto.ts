import { IsDefined, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class GithubDiscussionsSettingsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(256)
  @IsDefined()
  title: string;

  // category name or id; blank = "General", else the first category
  @IsOptional()
  @IsString()
  category?: string;
}

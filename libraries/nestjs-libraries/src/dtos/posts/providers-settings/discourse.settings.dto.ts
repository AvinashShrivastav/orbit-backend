import { ArrayMaxSize, IsArray, IsDefined, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class DiscourseSettingsDto {
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  @IsDefined()
  title: string;

  // numeric category id (use the categories tool to list them)
  @IsOptional()
  @IsString()
  @Matches(/^\d*$/, { message: 'Category must be a numeric id' })
  category?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  tags?: { value: string; label: string }[];
}

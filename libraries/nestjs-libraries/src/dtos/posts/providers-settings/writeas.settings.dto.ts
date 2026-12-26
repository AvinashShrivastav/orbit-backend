import { IsOptional, IsString, MaxLength } from 'class-validator';

export class WriteasSettingsDto {
  // optional: Write.as posts may be untitled
  @IsOptional()
  @IsString()
  @MaxLength(300)
  title?: string;

  // overrides the blog chosen when connecting
  @IsOptional()
  @IsString()
  collection?: string;
}

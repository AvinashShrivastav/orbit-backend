import { IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';

export class ArenaSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  // when set, the block is a link to this URL and the post text becomes its description
  @IsOptional()
  @IsUrl({ require_protocol: true })
  url?: string;
}

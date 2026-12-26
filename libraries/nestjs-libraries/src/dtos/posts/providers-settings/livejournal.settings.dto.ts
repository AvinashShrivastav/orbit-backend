import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class LivejournalSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  tags?: { value: string; label: string }[];

  @IsOptional()
  @IsIn(['public', 'private', 'friends'])
  security?: 'public' | 'private' | 'friends';

  // post into a community you belong to instead of your own journal
  @IsOptional()
  @IsString()
  @MaxLength(40)
  community?: string;
}

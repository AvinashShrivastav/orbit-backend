import { ArrayMaxSize, ArrayMinSize, IsArray, IsDefined, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class HiveFamilySettingsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  @IsDefined()
  title: string;

  // the first tag becomes the post's category
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsDefined()
  tags: { value: string; label: string }[];

  // Hive only: post into a community, e.g. hive-174301. Blank = no community.
  @IsOptional()
  @IsString()
  @Matches(/^(hive-\d{4,8})?$/, { message: 'Community looks like hive-174301' })
  community?: string;
}

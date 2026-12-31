import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

export const ALL_POSTS_STATES = [
  'all',
  'posted',
  'failed',
  'scheduled',
  'draft',
] as const;
export type AllPostsState = (typeof ALL_POSTS_STATES)[number];

export class AllPostsDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Transform(({ value }) => parseInt(value, 10))
  page?: number = 0;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Transform(({ value }) => parseInt(value, 10))
  limit?: number = 30;

  @IsOptional()
  @IsIn(ALL_POSTS_STATES)
  state?: AllPostsState = 'all';

  @IsOptional()
  @IsString()
  channel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}

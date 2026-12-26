import { IsDefined, IsIn, IsOptional, IsString, MinLength } from 'class-validator';

export class ButtondownSettingsDto {
  @IsString()
  @MinLength(2)
  @IsDefined()
  subject: string;

  // draft: saved only. about_to_send: emails all subscribers. imported: web archive only, no email.
  @IsOptional()
  @IsIn(['draft', 'about_to_send', 'imported'])
  status?: 'draft' | 'about_to_send' | 'imported';
}

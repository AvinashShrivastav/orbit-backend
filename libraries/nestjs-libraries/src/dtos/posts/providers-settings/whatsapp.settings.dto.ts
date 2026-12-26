import { IsDefined, IsIn, IsOptional, IsString, MinLength } from 'class-validator';

export class WhatsappSettingsDto {
  // template: an approved template (works any time). text: free text, only inside the 24 hour window.
  @IsIn(['template', 'text'])
  @IsDefined()
  mode: 'template' | 'text';

  // phone numbers in international form, separated by commas or new lines
  @IsString()
  @MinLength(8)
  @IsDefined()
  recipients: string;

  @IsOptional()
  @IsString()
  templateName?: string;

  // template language code, for example en_US
  @IsOptional()
  @IsString()
  language?: string;

  // values for {{1}}, {{2}}... of the template body: comma separated or a JSON array
  @IsOptional()
  @IsString()
  variables?: string;
}

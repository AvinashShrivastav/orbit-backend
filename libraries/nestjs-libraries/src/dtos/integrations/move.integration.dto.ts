import { IsString } from 'class-validator';

export class MoveIntegrationDto {
  @IsString()
  organizationId: string;
}

import { HttpException, Injectable } from '@nestjs/common';
import { AgenciesRepository } from '@gitroom/nestjs-libraries/database/prisma/agencies/agencies.repository';
import { User } from '@prisma/client';
import { CreateAgencyDto } from '@gitroom/nestjs-libraries/dtos/agencies/create.agency.dto';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';

@Injectable()
export class AgenciesService {
  constructor(
    private _agenciesRepository: AgenciesRepository,
    private _notificationService: NotificationService
  ) {}
  getAgencyByUser(user: User) {
    return this._agenciesRepository.getAgencyByUser(user);
  }

  getCount() {
    return this._agenciesRepository.getCount();
  }

  getAllAgencies() {
    return this._agenciesRepository.getAllAgencies();
  }

  getAllAgenciesSlug() {
    return this._agenciesRepository.getAllAgenciesSlug();
  }

  getAgencyInformation(agency: string) {
    return this._agenciesRepository.getAgencyInformation(agency);
  }

  getPending() {
    return this._agenciesRepository.getPending();
  }

  async approveOrDecline(action: string, id: string) {
    const agency = await this._agenciesRepository.getAgencyWithUser(id);
    if (!agency) {
      throw new HttpException('Agency not found', 404);
    }
    await this._agenciesRepository.approveOrDecline(action, id);
    const approved = action === 'approve';
    try {
      await this._notificationService.sendEmail(
        agency.user.email,
        approved ? 'Your agency is listed on Orbit' : 'About your agency listing',
        approved
          ? `Your agency was approved. <a href="${process.env.FRONTEND_URL}/#/agencies">See the directory</a>.`
          : 'Your agency was not approved for the directory. You can edit it and send it again.'
      );
    } catch (err) {
      console.error('Could not send the agency email:', err);
    }
  }

  // stays hidden until this server's owner approves it
  createAgency(user: User, body: CreateAgencyDto) {
    return this._agenciesRepository.createAgency(user, body);
  }
}

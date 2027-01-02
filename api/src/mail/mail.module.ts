import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { MailSender } from './mail-sender'
import { MailService } from './mail.service'
import { SentEmail, SentEmailSchema } from './schemas/sent-email.schema'
import {
  EmailTemplate,
  EmailTemplateSchema,
} from './schemas/email-template.schema'
import { EmailTemplatesService } from './email-templates.service'
import {
  EmailSuppression,
  EmailSuppressionSchema,
} from './schemas/email-suppression.schema'
import { User, UserSchema } from '../users/schemas/user.schema'
import { EmailController } from './email.controller'
import { SesEventsService } from './ses-events.service'

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SentEmail.name, schema: SentEmailSchema },
      { name: EmailTemplate.name, schema: EmailTemplateSchema },
      { name: EmailSuppression.name, schema: EmailSuppressionSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [EmailController],
  providers: [MailSender, MailService, EmailTemplatesService, SesEventsService],
  exports: [MailService, EmailTemplatesService],
})
export class MailModule {}

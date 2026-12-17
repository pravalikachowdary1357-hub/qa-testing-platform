import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/current-user.decorator';
import { ESignaturesService } from './e-signatures.service';

@Controller('e-signatures')
@UseGuards(AuthGuard)
export class ESignaturesController {
  constructor(private readonly eSignatures: ESignaturesService) {}

  // Lets the UI know whether to show the signing fields, and whether this
  // user must also type a two-step code.
  @Get('status')
  status(@CurrentUser() actor: AuthenticatedUser) {
    return this.eSignatures.status(actor.id);
  }
}

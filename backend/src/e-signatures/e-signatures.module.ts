import { Module } from '@nestjs/common';
import { MfaService } from '../auth/mfa/mfa.service';
import { ESignaturesController } from './e-signatures.controller';
import { ESignaturesService } from './e-signatures.service';

// MfaService only needs PrismaService (global), so it is provided here as
// well rather than changing what AuthModule exports.
@Module({
  controllers: [ESignaturesController],
  providers: [ESignaturesService, MfaService],
  exports: [ESignaturesService],
})
export class ESignaturesModule {}

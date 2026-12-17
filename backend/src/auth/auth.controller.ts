import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { MfaCodeDto, MfaDisableDto, MfaPasswordDto, MfaVerifyDto } from './dto/mfa.dto';
import { MfaService } from './mfa/mfa.service';
import { AuthGuard } from './auth.guard';
import { CurrentSessionId, CurrentUser } from './current-user.decorator';
import type { AuthenticatedUser } from './current-user.decorator';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly mfaService: MfaService,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto, @Req() request: Request) {
    return this.authService.login(dto, request.headers['user-agent']);
  }

  // Second step of a two-step sign-in (no session yet: the signed token from
  // /auth/login proves the password step was passed).
  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  verifyMfa(@Body() dto: MfaVerifyDto, @Req() request: Request) {
    return this.authService.verifyMfa(dto, request.headers['user-agent']);
  }

  @Get('mfa/status')
  @UseGuards(AuthGuard)
  mfaStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.mfaService.status(user.id);
  }

  @Post('mfa/setup')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  mfaSetup(@CurrentUser() user: AuthenticatedUser, @Body() dto: MfaPasswordDto) {
    return this.mfaService.beginSetup(user.id, dto.password);
  }

  @Post('mfa/enable')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  mfaEnable(@CurrentUser() user: AuthenticatedUser, @Body() dto: MfaCodeDto) {
    return this.mfaService.confirmSetup(user.id, dto.code);
  }

  @Post('mfa/disable')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async mfaDisable(@CurrentUser() user: AuthenticatedUser, @Body() dto: MfaDisableDto) {
    await this.mfaService.disable(user.id, dto.password, dto.code);
  }

  @Post('logout')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@CurrentSessionId() sessionId: string) {
    await this.authService.logout(sessionId);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: AuthenticatedUser) {
    return user;
  }

  @Get('sessions')
  @UseGuards(AuthGuard)
  listSessions(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentSessionId() sessionId: string,
  ) {
    return this.authService.listSessions(user.id, sessionId);
  }

  @Delete('sessions/:id')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    await this.authService.revokeSession(user.id, id);
  }

  @Patch('password')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ) {
    await this.authService.changePassword(user.id, dto);
  }
}

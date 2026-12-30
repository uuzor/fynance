import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService, SESSION_COOKIE } from './auth.service.js';
import { sessionTokenFromRequest } from './session-token.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function secureCookies(): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

function setSessionCookie(response: Response, token: string, expiresAt: string) {
  response.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies(),
    path: '/',
    expires: new Date(expiresAt),
  });
}

function clearSessionCookie(response: Response) {
  response.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookies(),
    path: '/',
  });
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('signup')
  async signup(
    @Body()
    body:
      | {
          name?: unknown;
          email?: unknown;
          password?: unknown;
          companyName?: unknown;
        }
      | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const created = await this.auth.signup(
      {
        name: body?.name,
        email: body?.email,
        password: body?.password,
        companyName: body?.companyName,
      },
      {
        userAgent: request.headers['user-agent'] ?? null,
        ip: request.ip ?? null,
      },
    );
    setSessionCookie(response, created.token, created.session.expiresAt);
    return this.auth.toPublic(created.session);
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: { email?: unknown; password?: unknown } | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const created = await this.auth.login(body?.email, body?.password, {
      userAgent: request.headers['user-agent'] ?? null,
      ip: request.ip ?? null,
    });
    if (!created) throw new UnauthorizedException('Invalid email or password');
    setSessionCookie(response, created.token, created.session.expiresAt);
    return { ...this.auth.toPublic(created.session), expiresAt: created.session.expiresAt };
  }

  @Post('forgot-password')
  @HttpCode(202)
  async forgotPassword(
    @Body() body: { email?: unknown } | undefined,
    @Req() request: Request,
  ) {
    await this.auth.requestPasswordReset(body?.email, {
      userAgent: request.headers['user-agent'] ?? null,
      ip: request.ip ?? null,
    });
    return {
      message: 'If an account exists for that email, a reset link has been sent.',
    };
  }

  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(@Body() body: { token?: unknown; password?: unknown } | undefined) {
    await this.auth.resetPassword(body?.token, body?.password);
    return { message: 'Password updated. Sign in with the new password.' };
  }

  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(@Body() body: { token?: unknown } | undefined) {
    await this.auth.verifyEmail(body?.token);
    return { message: 'Email verified.' };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(sessionTokenFromRequest(request));
    clearSessionCookie(response);
  }

  @Get('session')
  async session(@Req() request: Request) {
    const session = await this.auth.resolveToken(sessionTokenFromRequest(request));
    if (!session) throw new UnauthorizedException('Authentication required');
    return this.auth.toPublic(session);
  }

  @Post('switch-org')
  @HttpCode(200)
  async switchOrg(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: { orgId?: unknown } | undefined,
  ) {
    const orgId = body?.orgId;
    if (typeof orgId !== 'string' || !UUID.test(orgId)) {
      throw new BadRequestException('orgId must be a UUID');
    }
    const created = await this.auth.switchOrg(
      sessionTokenFromRequest(request),
      orgId,
    );
    if (!created) throw new UnauthorizedException('Session is invalid or org is not available');
    setSessionCookie(response, created.token, created.session.expiresAt);
    return this.auth.toPublic(created.session);
  }
}

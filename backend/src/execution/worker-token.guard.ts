import { CanActivate, ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { safeEqual } from '../security/secret-crypto.util';

// Authenticates workers with a shared service token (WORKER_SERVICE_TOKEN).
// Workers have no user session and no database credentials. With no token
// configured the worker API is closed, not open.
@Injectable()
export class WorkerTokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.WORKER_SERVICE_TOKEN ?? '';
    if (expected.length < 32) throw new ServiceUnavailableException('Worker API is not configured');
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const header = request.headers['authorization'];
    const value = Array.isArray(header) ? header[0] : header;
    const presented = value?.startsWith('Bearer ') ? value.slice(7) : '';
    if (!presented || !safeEqual(presented, expected)) throw new UnauthorizedException('Invalid worker token');
    return true;
  }
}

import { BadRequestException } from '@nestjs/common';
import { ApiAuthType } from '../../generated/prisma/enums.js';

// Request-building helpers shared by the inline API test runner and the
// execution gateway (which prepares jobs for workers). Moved here unchanged
// from ApiTestingService so both paths build requests identically.

export function applyAuth(
  headers: Record<string, string>,
  authType: ApiAuthType,
  authConfig: Record<string, string> | null,
): void {
  switch (authType) {
    case ApiAuthType.BEARER:
      headers['Authorization'] = `Bearer ${authConfig?.token ?? ''}`;
      break;
    case ApiAuthType.BASIC: {
      const username = authConfig?.username ?? '';
      const password = authConfig?.password ?? '';
      headers['Authorization'] = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
      break;
    }
    case ApiAuthType.API_KEY: {
      const headerName = authConfig?.headerName;
      if (headerName) {
        headers[headerName] = authConfig?.value ?? '';
      }
      break;
    }
    case ApiAuthType.NONE:
    default:
      break;
  }
}

export function buildEffectiveUrl(
  rawUrl: string,
  baseUrl: string | null,
  queryParams: Record<string, string>,
): string {
  let combinedUrl: string;

  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
    combinedUrl = rawUrl;
  } else if (baseUrl) {
    const trimmedBase = baseUrl.replace(/\/+$/, '');
    const pathPart = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
    combinedUrl = `${trimmedBase}${pathPart}`;
  } else {
    throw new BadRequestException(
      'This request URL is relative but no environment with a base URL is selected.',
    );
  }

  const queryIndex = combinedUrl.indexOf('?');
  const basePath = queryIndex === -1 ? combinedUrl : combinedUrl.slice(0, queryIndex);
  const existingQuery = queryIndex === -1 ? '' : combinedUrl.slice(queryIndex + 1);

  const searchParams = new URLSearchParams(existingQuery);
  Object.entries(queryParams ?? {}).forEach(([key, value]) => {
    searchParams.set(key, value);
  });

  const queryString = searchParams.toString();
  return queryString ? `${basePath}?${queryString}` : basePath;
}

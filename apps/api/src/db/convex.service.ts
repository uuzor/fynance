import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConvexHttpClient } from 'convex/browser';
import type { FunctionReference } from 'convex/server';
import { ConvexError } from 'convex/values';
import { optionalEnv } from '../config/env.js';

type ErrorCode =
  | 'bad_request'
  | 'not_found'
  | 'conflict'
  | 'unauthorized'
  | 'forbidden'
  | 'service_unavailable';

function translate(error: unknown): never {
  if (error instanceof ConvexError) {
    const data = (error as ConvexError<{ code?: string; message?: string }>).data;
    if (data && typeof data === 'object' && typeof data.message === 'string') {
      switch (data.code as ErrorCode) {
        case 'bad_request':
          throw new BadRequestException(data.message);
        case 'not_found':
          throw new NotFoundException(data.message);
        case 'conflict':
          throw new ConflictException(data.message);
        case 'unauthorized':
          throw new UnauthorizedException(data.message);
        case 'forbidden':
          throw new ForbiddenException(data.message);
        case 'service_unavailable':
          throw new ServiceUnavailableException(data.message);
        default:
          throw new BadRequestException(data.message);
      }
    }
  }
  throw error;
}

/**
 * Thin transport to the Convex deployment. Every tenant check, invariant and
 * multi-row write lives in the Convex functions; Nest keeps HTTP concerns,
 * request-scoped actor attribution and provider integration.
 */
@Injectable()
export class ConvexService {
  private client: ConvexHttpClient | null = null;

  private http(): ConvexHttpClient {
    if (this.client) return this.client;
    const url = optionalEnv('CONVEX_URL');
    if (!url) {
      throw new ServiceUnavailableException('CONVEX_URL is not set');
    }
    this.client = new ConvexHttpClient(url);
    return this.client;
  }

  async query<T = unknown>(path: string, args: Record<string, unknown> = {}): Promise<T> {
    try {
      const ref = path as unknown as FunctionReference<'query'>;
      return (await this.http().query(ref, args)) as T;
    } catch (error) {
      translate(error);
    }
  }

  async mutation<T = unknown>(path: string, args: Record<string, unknown> = {}): Promise<T> {
    try {
      const ref = path as unknown as FunctionReference<'mutation'>;
      return (await this.http().mutation(ref, args)) as T;
    } catch (error) {
      translate(error);
    }
  }
}

import { createHash } from 'node:crypto';

import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * A tiny in-memory cache for the read endpoints the frontend calls on every
 * page load (`/stats` and `/releases`). The home page can be refreshed often,
 * so a short TTL keeps repeated visits cheap without making data stale for
 * long. Indexer writes clear it immediately.
 */
export const CACHE_TTL_MS = 10_000;
export const CACHE_MAX_AGE = Math.floor(CACHE_TTL_MS / 1000);

interface Entry<T> {
  value: T;
  expiresAt: number;
}

export class ResponseCache {
  private readonly entries = new Map<string, Entry<unknown>>();

  constructor(private readonly ttlMs: number = CACHE_TTL_MS) {}

  get<T>(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T): void {
    this.entries.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  /** Called after every indexer write so reads never serve stale aggregates. */
  clear(): void {
    this.entries.clear();
  }
}

/** Cache headers for both a hit and a miss, so clients can avoid revalidating. */
export function setCacheHeaders(reply: FastifyReply, hit: boolean): void {
  reply.header('cache-control', `public, max-age=${CACHE_MAX_AGE}`);
  reply.header('x-cache', hit ? 'HIT' : 'MISS');
}

/** Computes a deterministic weak ETag for a JSON response payload (#280). */
export function computeEtag(payload: unknown): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('base64url')
    .slice(0, 22);
  return `W/"${digest}"`;
}

function stripWeak(tag: string): string {
  return tag.startsWith('W/') ? tag.slice(2) : tag;
}

/** RFC 9110 weak ETag comparison supporting `*` and comma-separated `If-None-Match` lists. */
export function etagMatches(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  const target = stripWeak(etag.trim());
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (!candidate) continue;
    if (candidate === '*') return true;
    if (stripWeak(candidate) === target) return true;
  }
  return false;
}

/**
 * Sets `ETag` on the response and short-circuits with `304 Not Modified` (empty
 * body) when the request's `If-None-Match` header matches.
 */
export function sendWithEtag<T>(
  req: FastifyRequest,
  reply: FastifyReply,
  payload: T,
): T | FastifyReply {
  const etag = computeEtag(payload);
  reply.header('etag', etag);
  if (etagMatches(req.headers['if-none-match'], etag)) {
    return reply.code(304).send();
  }
  return payload;
}

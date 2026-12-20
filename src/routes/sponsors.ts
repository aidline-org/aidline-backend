import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { stellarAddress } from '../lib/http.js';
import { amount, errorResponse, nullableDateTime, nullableString } from '../lib/openapi.js';

const sponsorPoolSummary = {
  type: 'object',
  properties: {
    campaignId: { type: 'string' },
    campaignTitle: nullableString,
    kind: { type: 'string', enum: ['emergency', 'climate'] },
    deposited: amount,
    matched: amount,
    returned: amount,
    remaining: amount,
    ratioBps: { type: 'integer' },
    cap: amount,
    latestDepositAt: nullableDateTime,
  },
} as const;

const sponsorSchema = {
  type: 'object',
  properties: {
    address: { type: 'string' },
    totalDeposited: amount,
    totalMatched: amount,
    totalReturned: amount,
    totalRemaining: amount,
    pools: { type: 'array', items: sponsorPoolSummary },
  },
} as const;

/**
 * #282: cross-campaign matching pool history for a sponsor address.
 */
export async function sponsorRoutes(app: FastifyInstance) {
  app.get(
    '/sponsors/:address',
    {
      schema: {
        tags: ['sponsors'],
        summary: "A sponsor's matching pool totals and per-campaign pools",
        params: {
          type: 'object',
          properties: {
            address: { type: 'string' },
          },
          required: ['address'],
        },
        response: {
          200: sponsorSchema,
          400: errorResponse('Invalid Stellar account address'),
        },
      },
    },
    async (req) => {
      const { address } = z.object({ address: stellarAddress }).parse(req.params);

      const [totalsRes, poolsRes] = await Promise.all([
        app.db.query<{
          totalDeposited: string;
          totalMatched: string;
          totalReturned: string;
        }>(
          `SELECT
             (SELECT COALESCE(sum(amount), 0) FROM sponsor_pool_deposits WHERE sponsor = $1) AS "totalDeposited",
             (SELECT COALESCE(sum(matched_amount), 0) FROM sponsor_pool_matches WHERE sponsor = $1) AS "totalMatched",
             (SELECT COALESCE(sum(amount), 0) FROM sponsor_pool_returns WHERE sponsor = $1) AS "totalReturned"`,
          [address],
        ),
        app.db.query<{
          campaignId: string;
          campaignTitle: string | null;
          kind: 'emergency' | 'climate';
          deposited: string;
          matched: string;
          returned: string;
          ratioBps: number;
          cap: string;
          latestDepositAt: string | Date | null;
        }>(
          `WITH sponsor_campaigns AS (
             SELECT campaign_id FROM sponsor_pool_deposits WHERE sponsor = $1
             UNION
             SELECT campaign_id FROM sponsor_pool_matches WHERE sponsor = $1
             UNION
             SELECT campaign_id FROM sponsor_pool_returns WHERE sponsor = $1
           )
           SELECT
             c.id::text AS "campaignId",
             m.title AS "campaignTitle",
             c.kind,
             COALESCE((SELECT sum(d.amount) FROM sponsor_pool_deposits d WHERE d.sponsor = $1 AND d.campaign_id = c.id), 0) AS deposited,
             COALESCE((SELECT sum(mt.matched_amount) FROM sponsor_pool_matches mt WHERE mt.sponsor = $1 AND mt.campaign_id = c.id), 0) AS matched,
             COALESCE((SELECT sum(r.amount) FROM sponsor_pool_returns r WHERE r.sponsor = $1 AND r.campaign_id = c.id), 0) AS returned,
             COALESCE((SELECT d.ratio_bps FROM sponsor_pool_deposits d WHERE d.sponsor = $1 AND d.campaign_id = c.id ORDER BY d.created_at DESC, d.ledger DESC LIMIT 1), 0)::int AS "ratioBps",
             COALESCE((SELECT d.cap FROM sponsor_pool_deposits d WHERE d.sponsor = $1 AND d.campaign_id = c.id ORDER BY d.created_at DESC, d.ledger DESC LIMIT 1), 0) AS cap,
             (SELECT max(d.created_at) FROM sponsor_pool_deposits d WHERE d.sponsor = $1 AND d.campaign_id = c.id) AS "latestDepositAt"
           FROM sponsor_campaigns sc
           JOIN campaigns c ON c.id = sc.campaign_id
           LEFT JOIN campaign_metadata m ON m.id = c.metadata_id
           ORDER BY "latestDepositAt" DESC NULLS LAST, c.id DESC`,
          [address],
        ),
      ]);

      const totals = totalsRes.rows[0] ?? {
        totalDeposited: '0',
        totalMatched: '0',
        totalReturned: '0',
      };
      const totalRemaining = (
        BigInt(totals.totalDeposited) -
        BigInt(totals.totalMatched) -
        BigInt(totals.totalReturned)
      ).toString();

      const pools = poolsRes.rows.map((p) => ({
        ...p,
        remaining: (BigInt(p.deposited) - BigInt(p.matched) - BigInt(p.returned)).toString(),
      }));

      return {
        address,
        totalDeposited: totals.totalDeposited,
        totalMatched: totals.totalMatched,
        totalReturned: totals.totalReturned,
        totalRemaining,
        pools,
      };
    },
  );
}

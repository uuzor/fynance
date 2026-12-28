import { Injectable } from '@nestjs/common';
import { WritebackService } from '../accounting/writeback.service.js';
import { ConnectionsService } from '../connections/connections.service.js';
import { ConvexService } from '../db/convex.service.js';
import { buildReviewItems } from '../costs/review.js';

interface WorkerOnJob {
  jobId: string;
  label: string;
  reference: string | null;
  since: string;
  minutes: number;
}

interface WorkerRow {
  id: string;
  name: string;
  initials: string;
  onJob: WorkerOnJob | null;
}

interface TodayVisit {
  id: string;
  jobId: string;
  jobReference: string;
  jobLabel: string;
  startAt: string;
  endAt: string | null;
  status: string | null;
  captures: number;
  crew: { workerId: string; name: string; minutes: number }[];
  startLabel: string;
  durationLabel: string | null;
}

interface ReviewData {
  bases: Parameters<typeof buildReviewItems>[0];
  candidates: Parameters<typeof buildReviewItems>[1];
  attachments: Parameters<typeof buildReviewItems>[2];
  links: Parameters<typeof buildReviewItems>[3];
  pending: Parameters<typeof buildReviewItems>[4];
  messages: Parameters<typeof buildReviewItems>[5];
  thresholds: Parameters<typeof buildReviewItems>[6];
}

export interface TodayChangeOrder {
  id: string;
  jobId: string;
  number: string | null;
  description: string | null;
  amountCents: number;
  status: string;
  createdAt: string;
  approvedAt: string | null;
}

export interface TodayWrittenOff {
  id: string;
  vendor: string | null;
  amountCents: number;
  incurredOn: string;
  reason: string | null;
  at: string;
}

export interface TodayReceiptChase {
  id: string;
  alertId: string;
  vendor: string;
  amountCents: number;
  reason: string;
  jobId: string | null;
  jobLabel: string;
  jobReference: string | null;
  waitingOn: {
    workerId: string | null;
    workerName: string;
    channel: string;
    askedAt: string;
    expiresAt: string;
    question: string;
  } | null;
}

export interface TodayFloor {
  asOf: string;
  dayLabel: string;
  timezone: string;
  jobs: unknown[];
  workers: WorkerRow[];
  onSite: {
    workerId: string;
    name: string;
    initials: string;
    jobId: string;
    jobLabel: string;
    jobReference: string;
    since: string;
    minutes: number;
  }[];
  visits: TodayVisit[];
  alerts: unknown[];
  review: {
    count: number;
    totalCents: number;
    items: ReturnType<typeof buildReviewItems>;
  };
  eligible: {
    count: number;
    totalCents: number;
    items: unknown[];
  };
  settings: unknown;
  feeds: unknown;
  lastBatch: Awaited<ReturnType<WritebackService['getBatch']>> | null;
  changeOrders: TodayChangeOrder[];
  writtenOffToday: TodayWrittenOff[];
  receiptChase: TodayReceiptChase[];
}

@Injectable()
export class TodayService {
  constructor(
    private readonly convex: ConvexService,
    private readonly writeback: WritebackService,
    private readonly connections: ConnectionsService,
  ) {}

  async floor(orgId: string): Promise<TodayFloor> {
    const [
      jobList,
      workers,
      reviewData,
      alerts,
      eligible,
      settings,
      visitData,
      feeds,
      latestBatch,
      changeOrders,
      writtenOffToday,
      receiptChase,
    ] = await Promise.all([
      this.convex.query<{ items: unknown[] }>('jobs:list', {
        orgId,
        status: null,
        review: null,
        q: null,
        limit: 200,
        offset: 0,
      }),
      this.convex.query<WorkerRow[]>('workers:list', { orgId }),
      this.convex.query<ReviewData>('costs:reviewData', {
        orgId,
        kind: null,
        limit: 200,
        offset: 0,
      }),
      this.convex.query<unknown[]>('costs:alerts', { orgId, state: 'open' }),
      this.convex.query<{
        count: number;
        totalCents: number;
        items: unknown[];
      }>('writeback:eligible', {
        orgId,
        jobId: null,
        costRecordIds: null,
      }),
      this.convex.query<unknown>('settings:get', { orgId }),
      this.convex.query<{
        timezone: string;
        today: string;
        dayLabel: string;
        asOf: string;
        visits: TodayVisit[];
      }>('today:visits', { orgId }),
      this.connections.health(orgId),
      this.convex.query<{ batchId: string } | null>('writeback:latestBatch', {
        orgId,
      }),
      this.convex.query<TodayChangeOrder[]>('today:changeOrders', { orgId }),
      this.convex.query<TodayWrittenOff[]>('today:writtenOffToday', { orgId }),
      this.convex.query<TodayReceiptChase[]>('today:receiptChase', { orgId }),
    ]);

    const reviewItems = buildReviewItems(
      reviewData.bases,
      reviewData.candidates,
      reviewData.attachments,
      reviewData.links,
      reviewData.pending,
      reviewData.messages,
      reviewData.thresholds,
    );

    const onSite = workers
      .filter((worker) => worker.onJob)
      .map((worker) => {
        const job = worker.onJob!;
        return {
          workerId: worker.id,
          name: worker.name,
          initials: worker.initials,
          jobId: job.jobId,
          jobLabel: job.label,
          jobReference: job.reference ?? job.jobId.slice(0, 8),
          since: job.since,
          minutes: job.minutes,
        };
      });

    const lastBatch = latestBatch
      ? await this.writeback
          .getBatch(orgId, latestBatch.batchId)
          .catch(() => null)
      : null;

    return {
      asOf: visitData.asOf,
      dayLabel: visitData.dayLabel,
      timezone: visitData.timezone,
      jobs: jobList.items,
      workers,
      onSite,
      visits: visitData.visits,
      alerts,
      review: {
        count: reviewItems.length,
        totalCents: reviewItems.reduce(
          (sum, item) => sum + Number(item.amountCents ?? 0),
          0,
        ),
        items: reviewItems,
      },
      eligible,
      settings,
      feeds,
      lastBatch,
      changeOrders,
      writtenOffToday,
      receiptChase,
    };
  }
}

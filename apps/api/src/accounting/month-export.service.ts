import { BadRequestException, Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';

export interface MonthExportCost {
  id: string;
  incurredOn: string;
  amountCents: number;
  allocatedCents: number;
  vendor: string | null;
  description: string | null;
  status: string;
  source: string | null;
  sourceProvider: string | null;
  sourceExternalId: string | null;
  jobId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  reference: string | null;
  writeBackStatus: string | null;
  quickBooksId: string | null;
  reason: string | null;
}

export interface MonthExportWrittenOff {
  id: string;
  incurredOn: string;
  amountCents: number;
  vendor: string | null;
  description: string | null;
  reason: string | null;
}

export interface MonthExportClosedJob {
  id: string;
  jobNumber: string | null;
  reference: string | null;
  label: string;
  status: string;
  completedOn: string | null;
  budgetCents: number;
  knownCents: number;
  varianceCents: number;
  marginPct: number | null;
}

export interface MonthExportBatch {
  batchId: string;
  trigger: string | null;
  createdAt: string;
  entries: number;
  succeeded: number;
  needsAttention: number;
  totalCents: number;
  succeededCents: number;
  quickBooksIds: string[];
}

export interface MonthExport {
  month: string;
  period: { start: string; end: string };
  generatedAt: string;
  summary: {
    costRecords: number;
    allocatedCents: number;
    writtenOff: number;
    writtenOffCents: number;
    closedJobs: number;
    batches: number;
    succeededCents: number;
    missingBatches: boolean;
  };
  costs: MonthExportCost[];
  writtenOff: MonthExportWrittenOff[];
  closedJobs: MonthExportClosedJob[];
  batches: MonthExportBatch[];
}

interface CostRow {
  id: string;
  incurred_on: Date | string;
  amount_cents: number | string;
  allocated_cents: number | string | null;
  vendor_name_raw: string | null;
  description: string | null;
  status: string;
  source: string | null;
  source_provider: string | null;
  source_external_id: string | null;
  job_id: string | null;
  job_label: string | null;
  job_number: string | null;
  reference: string | null;
  write_back_status: string | null;
  external_id: string | null;
  reason: string | null;
}

interface WrittenOffRow {
  id: string;
  incurred_on: Date | string;
  amount_cents: number | string;
  vendor_name_raw: string | null;
  description: string | null;
  reason: string | null;
}

interface ClosedJobRow {
  id: string;
  job_number: string | null;
  reference: string | null;
  label: string;
  status: string;
  completed_at: Date | string | null;
  budget_cents: number | string | null;
  known_cents: number | string | null;
  variance_cents: number | string | null;
  margin_pct: number | string | null;
}

interface BatchRow {
  batchId: string;
  trigger: string | null;
  createdAt: Date | string;
  entries: number | string;
  succeeded: number | string;
  needsAttention: number | string;
  totalCents: number | string | null;
  succeededCents: number | string | null;
  quickBooksIds: string[] | null;
}

function isoDay(value: Date | string | null): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function isoDateTime(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

export function parseMonth(month?: string): {
  month: string;
  start: string;
  end: string;
} {
  const value = month?.trim() || new Date().toISOString().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw new BadRequestException('month must be formatted as YYYY-MM');
  }
  const [year, monthNumber] = value.split('-').map(Number);
  const start = `${value}-01`;
  const next = new Date(Date.UTC(year, monthNumber, 1));
  const end = next.toISOString().slice(0, 10);
  return { month: value, start, end };
}

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function csvRow(cells: Array<string | number | null | undefined>): string {
  return cells.map(csvCell).join(',');
}

function dollars(cents: number): string {
  return (Math.round(cents) / 100).toFixed(2);
}

export function monthExportToCsv(data: MonthExport): string {
  const header = [
    'section',
    'date',
    'job_reference',
    'job_label',
    'vendor',
    'amount_cents',
    'amount',
    'status',
    'write_back_status',
    'quickbooks_id',
    'note',
  ];
  const lines: string[] = [header.join(',')];

  for (const cost of data.costs) {
    lines.push(
      csvRow([
        'cost',
        cost.incurredOn,
        cost.reference ?? cost.jobNumber,
        cost.jobLabel,
        cost.vendor,
        cost.amountCents,
        dollars(cost.amountCents),
        cost.status,
        cost.writeBackStatus,
        cost.quickBooksId,
        cost.description,
      ]),
    );
  }
  for (const item of data.writtenOff) {
    lines.push(
      csvRow([
        'written_off',
        item.incurredOn,
        '',
        '',
        item.vendor,
        item.amountCents,
        dollars(item.amountCents),
        'written_off',
        '',
        '',
        [item.description, item.reason ? `reason: ${item.reason}` : null]
          .filter(Boolean)
          .join(' · '),
      ]),
    );
  }
  for (const job of data.closedJobs) {
    lines.push(
      csvRow([
        'closed_job',
        job.completedOn,
        job.reference ?? job.jobNumber,
        job.label,
        '',
        job.knownCents,
        dollars(job.knownCents),
        job.status,
        '',
        '',
        `budget: ${dollars(job.budgetCents)} · variance: ${dollars(job.varianceCents)}`,
      ]),
    );
  }
  for (const batch of data.batches) {
    lines.push(
      csvRow([
        'quickbooks_batch',
        isoDay(batch.createdAt),
        '',
        '',
        '',
        batch.totalCents,
        dollars(batch.totalCents),
        'sent',
        batch.trigger,
        batch.quickBooksIds.join(' '),
        `${batch.entries} entries · ${batch.succeeded} succeeded · ${batch.needsAttention} need attention`,
      ]),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

@Injectable()
export class MonthExportService {
  constructor(private readonly convex: ConvexService) {}

  async build(orgId: string, month?: string): Promise<MonthExport> {
    const period = parseMonth(month);
    const data = await this.convex.query<{
      costs: CostRow[];
      writtenOff: WrittenOffRow[];
      closedJobs: ClosedJobRow[];
      batches: BatchRow[];
    }>('accounting:monthExportData', {
      orgId,
      start: period.start,
      end: period.end,
    });

    const costs: MonthExportCost[] = data.costs.map((row) => ({
      id: row.id,
      incurredOn: isoDay(row.incurred_on) ?? period.start,
      amountCents: Number(row.amount_cents),
      allocatedCents: Number(row.allocated_cents ?? 0),
      vendor: row.vendor_name_raw,
      description: row.description,
      status: row.status,
      source: row.source,
      sourceProvider: row.source_provider,
      sourceExternalId: row.source_external_id,
      jobId: row.job_id,
      jobLabel: row.job_label,
      jobNumber: row.job_number,
      reference: row.reference,
      writeBackStatus: row.write_back_status,
      quickBooksId: row.external_id,
      reason: row.reason,
    }));
    const writtenOff: MonthExportWrittenOff[] = data.writtenOff.map((row) => ({
      id: row.id,
      incurredOn: isoDay(row.incurred_on) ?? period.start,
      amountCents: Number(row.amount_cents),
      vendor: row.vendor_name_raw,
      description: row.description,
      reason: row.reason,
    }));
    const closedJobs: MonthExportClosedJob[] = data.closedJobs.map((row) => ({
      id: row.id,
      jobNumber: row.job_number,
      reference: row.reference,
      label: row.label,
      status: row.status,
      completedOn: isoDay(row.completed_at),
      budgetCents: Number(row.budget_cents ?? 0),
      knownCents: Number(row.known_cents ?? 0),
      varianceCents: Number(row.variance_cents ?? 0),
      marginPct: row.margin_pct == null ? null : Number(row.margin_pct),
    }));
    const batches: MonthExportBatch[] = data.batches.map((row) => ({
      batchId: row.batchId,
      trigger: row.trigger,
      createdAt: isoDateTime(row.createdAt),
      entries: Number(row.entries),
      succeeded: Number(row.succeeded),
      needsAttention: Number(row.needsAttention),
      totalCents: Number(row.totalCents ?? 0),
      succeededCents: Number(row.succeededCents ?? 0),
      quickBooksIds: row.quickBooksIds ?? [],
    }));

    return {
      month: period.month,
      period: { start: period.start, end: period.end },
      generatedAt: new Date().toISOString(),
      summary: {
        costRecords: costs.length,
        allocatedCents: costs.reduce((sum, cost) => sum + cost.allocatedCents, 0),
        writtenOff: writtenOff.length,
        writtenOffCents: writtenOff.reduce((sum, item) => sum + item.amountCents, 0),
        closedJobs: closedJobs.length,
        batches: batches.length,
        succeededCents: batches.reduce((sum, batch) => sum + batch.succeededCents, 0),
        missingBatches:
          costs.filter(
            (cost) =>
              cost.jobId &&
              cost.status === 'matched' &&
              cost.source !== 'qbo' &&
              cost.writeBackStatus == null,
          ).length > 0,
      },
      costs,
      writtenOff,
      closedJobs,
      batches,
    };
  }

}

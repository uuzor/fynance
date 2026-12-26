export interface CandidateDto {
  jobId: string;
  label: string;
  reference: string | null;
  jobNumber: string | null;
  customer: string | null;
  rank: number;
  score: number;
  confidence: 'strong' | 'medium' | 'weak';
  reasons: string[];
  counter?: string;
}

export interface ReviewItemDto {
  kind: 'cost_record' | 'time_entry';
  id: string;
  status: 'needs_you' | 'waiting_worker' | 'duplicate';
  source: 'sms' | 'whatsapp' | 'qbo' | 'jobber' | 'voice';
  costType: string;
  amountCents: number;
  currency: string;
  incurredOn: string;
  vendor: string;
  description: string | null;
  sourceExternalId: string | null;
  confidence: number | null;
  createdAt: string;
  reason: string;
  candidates: CandidateDto[];
  attachments: { id: string; contentType: string; sizeBytes: number }[];
  sender: { workerId: string; name: string; channel: 'sms' | 'whatsapp'; at: string } | null;
  message: string | null;
  media: { url: string; contentType: string }[];
  waitingOn: {
    workerId: string;
    workerName: string;
    channel: 'sms' | 'whatsapp';
    askedAt: string;
    expiresAt: string;
    question: string;
  } | null;
  duplicateOf: {
    costRecordId: string;
    reference: string | null;
    vendor: string;
    amountCents: number;
    incurredOn: string;
    jobId: string | null;
    jobLabel: string | null;
  } | null;
}

const CONFIDENCE = (score: number, strong: number, medium: number): CandidateDto['confidence'] =>
  score >= strong ? 'strong' : score >= medium ? 'medium' : 'weak';

function candidateReasons(signals: unknown): string[] {
  const values = (signals ?? {}) as Record<string, number>;
  const reasons: string[] = [];
  if ((values.crew ?? 0) >= 0.5) reasons.push('a crew member was on this job');
  if ((values.date ?? 0) >= 0.8) reasons.push('incurred on a day this job had a visit');
  if ((values.category ?? 0) >= 0.4) reasons.push('vendor is on this job’s material list');
  if ((values.amount ?? 0) >= 0.7) reasons.push('amount fits the remaining budget');
  if ((values.prior ?? 0) >= 0.5) reasons.push('this job has bought here before');
  return reasons.length > 0 ? reasons : ['ranked by the matcher'];
}

function sourceFor(
  channel: string | null | undefined,
  provider: string | null | undefined,
): ReviewItemDto['source'] {
  if (channel === 'whatsapp' || channel === 'sms') return channel;
  if (provider === 'quickbooks' || provider === 'qbo') return 'qbo';
  if (provider === 'jobber' || provider === 'fsm') return 'jobber';
  return 'sms';
}

interface BaseRow {
  item_kind: 'cost_record' | 'time_entry';
  item_id: string;
  status: string;
  cost_type: string;
  amount_cents: number;
  currency: string;
  incurred_on: string;
  vendor: string | null;
  description: string | null;
  source_provider: string | null;
  confidence: number | null;
  created_at: string;
  source: string | null;
  source_external_id: string | null;
}

interface CandidateRow {
  cost_record_id: string;
  job_id: string;
  job_number: string | null;
  reference: string | null;
  label: string;
  customer: string | null;
  rank: number;
  score: number;
  signals: unknown;
}

interface AttachmentRow {
  id: string;
  cost_record_id: string;
  content_type: string;
  size_bytes: number;
}

interface LinkRow {
  duplicate_cost_record_id: string;
  primary_cost_record_id: string;
  amount_cents: number;
  vendor_name_raw: string | null;
  incurred_on: string;
  source_external_id: string | null;
  job_id: string | null;
  job_label: string | null;
}

interface PendingRow {
  cost_record_id: string;
  worker_id: string;
  worker_name: string;
  channel: 'sms' | 'whatsapp';
  created_at: string;
  expires_at: string;
  state: string;
  candidates: unknown;
}

interface MessageRow {
  cost_record_id: string;
  worker_id: string | null;
  worker_name: string | null;
  channel: 'sms' | 'whatsapp';
  body: string | null;
  media_refs: { url?: string; contentType?: string }[] | null;
  received_at: string;
}

interface ThresholdRow {
  auto_propose_threshold: number;
  ask_threshold: number;
}

function byItem<T extends { cost_record_id: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.cost_record_id) ?? [];
    list.push(row);
    map.set(row.cost_record_id, list);
  }
  return map;
}

function reasonFor(
  base: BaseRow,
  candidates: CandidateDto[],
  waiting: PendingRow | undefined,
  duplicate: LinkRow | undefined,
): string {
  if (duplicate) {
    return `duplicate of ${duplicate.source_external_id ?? 'another charge'}`;
  }
  if (waiting) {
    return waiting.state === 'awaiting_amount'
      ? 'waiting for the worker to send the total'
      : 'waiting for the worker to pick the job';
  }
  if (base.item_kind === 'time_entry') return 'labour has no job';
  if (candidates.length === 0) return 'no job reference';
  const top = candidates[0];
  if (top.confidence === 'weak') return 'no confident job';
  return base.status === 'proposed' ? 'needs you to confirm' : 'ambiguous customer';
}

export function buildReviewItems(
  bases: BaseRow[],
  candidates: CandidateRow[],
  attachments: AttachmentRow[],
  links: LinkRow[],
  pending: PendingRow[],
  messages: MessageRow[],
  thresholds: ThresholdRow,
): ReviewItemDto[] {
  const candidateMap = byItem(candidates);
  const attachmentMap = byItem(attachments);
  const linkMap = new Map(links.map((row) => [row.duplicate_cost_record_id, row]));
  const pendingMap = new Map(pending.map((row) => [row.cost_record_id, row]));
  const messageMap = new Map(messages.map((row) => [row.cost_record_id, row]));

  return bases.map((base) => {
    const message = messageMap.get(base.item_id);
    const waiting = pendingMap.get(base.item_id);
    const duplicate = linkMap.get(base.item_id);

    const itemCandidates: CandidateDto[] = (candidateMap.get(base.item_id) ?? []).map((row) => ({
      jobId: row.job_id,
      label: row.label,
      reference: row.reference,
      jobNumber: row.job_number,
      customer: row.customer,
      rank: row.rank,
      score: Number(row.score),
      confidence: CONFIDENCE(Number(row.score), thresholds.auto_propose_threshold, thresholds.ask_threshold),
      reasons: candidateReasons(row.signals),
      ...(row.rank > 1 ? { counter: 'lower score on date and crew' } : {}),
    }));

    return {
      kind: base.item_kind,
      id: base.item_id,
      status: duplicate ? 'duplicate' : waiting ? 'waiting_worker' : 'needs_you',
      source: sourceFor(message?.channel ?? waiting?.channel, base.source_provider),
      costType: base.cost_type,
      amountCents: Number(base.amount_cents),
      currency: base.currency,
      incurredOn: base.incurred_on,
      vendor: base.vendor ?? 'Unread receipt',
      description: base.description,
      sourceExternalId: base.source_external_id,
      confidence: base.confidence === null ? null : Number(base.confidence),
      createdAt: base.created_at,
      reason: reasonFor(base, itemCandidates, waiting, duplicate),
      candidates: itemCandidates,
      attachments: (attachmentMap.get(base.item_id) ?? []).map((row) => ({
        id: row.id,
        contentType: row.content_type,
        sizeBytes: Number(row.size_bytes),
      })),
      sender:
        message?.worker_id && message.worker_name
          ? {
              workerId: message.worker_id,
              name: message.worker_name,
              channel: message.channel,
              at: message.received_at,
            }
          : null,
      message: message?.body ?? null,
      media: (message?.media_refs ?? []).map((media) => ({
        url: media.url ?? '',
        contentType: media.contentType ?? 'image/png',
      })),
      waitingOn: waiting
        ? {
            workerId: waiting.worker_id,
            workerName: waiting.worker_name,
            channel: waiting.channel,
            askedAt: waiting.created_at,
            expiresAt: waiting.expires_at,
            question:
              waiting.state === 'awaiting_amount'
                ? 'What was the total on the receipt?'
                : 'Which job was this purchase for?',
          }
        : null,
      duplicateOf: duplicate
        ? {
            costRecordId: duplicate.primary_cost_record_id,
            reference: duplicate.source_external_id,
            vendor: duplicate.vendor_name_raw ?? 'Unknown vendor',
            amountCents: Number(duplicate.amount_cents),
            incurredOn: duplicate.incurred_on,
            jobId: duplicate.job_id,
            jobLabel: duplicate.job_label,
          }
        : null,
    };
  });
}

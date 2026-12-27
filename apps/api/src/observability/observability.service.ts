import { Injectable } from '@nestjs/common';

const BUCKETS = [5, 25, 100, 500, 1000, 5000];

interface HistogramEntry {
  buckets: number[];
  sum: number;
  count: number;
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function labelsKey(labels: Record<string, string>): string {
  return Object.keys(labels)
    .sort()
    .map((key) => `${key}="${escapeLabel(labels[key])}"`)
    .join(',');
}

@Injectable()
export class ObservabilityService {
  private readonly startedAt = Date.now();
  private readonly counters = new Map<string, { labels: string; value: number }>();
  private readonly histograms = new Map<string, { labels: string; entry: HistogramEntry }>();

  increment(name: string, labels: Record<string, string> = {}, delta = 1): void {
    const key = `${name}|${labelsKey(labels)}`;
    const existing = this.counters.get(key);
    if (existing) existing.value += delta;
    else this.counters.set(key, { labels: labelsKey(labels), value: delta });
  }

  observe(
    name: string,
    labels: Record<string, string>,
    valueMs: number,
  ): void {
    const key = `${name}|${labelsKey(labels)}`;
    let record = this.histograms.get(key);
    if (!record) {
      record = {
        labels: labelsKey(labels),
        entry: { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 },
      };
      this.histograms.set(key, record);
    }
    const value = Math.max(0, valueMs);
    BUCKETS.forEach((bucket, index) => {
      if (value <= bucket) record.entry.buckets[index] += 1;
    });
    record.entry.sum += value;
    record.entry.count += 1;
  }

  renderPrometheus(): string {
    const lines: string[] = [];
    const counterNames = new Set<string>();
    for (const key of this.counters.keys()) counterNames.add(key.split('|')[0] ?? '');
    for (const name of [...counterNames].sort()) {
      lines.push(`# TYPE ${name} counter`);
      for (const [key, entry] of this.counters) {
        if (key.startsWith(`${name}|`)) {
          lines.push(`${name}{${entry.labels}} ${entry.value}`);
        }
      }
    }

    const histogramNames = new Set<string>();
    for (const key of this.histograms.keys()) histogramNames.add(key.split('|')[0] ?? '');
    for (const name of [...histogramNames].sort()) {
      lines.push(`# TYPE ${name} histogram`);
      for (const [key, record] of this.histograms) {
        if (!key.startsWith(`${name}|`)) continue;
        const prefix = record.labels ? `${record.labels},` : '';
        BUCKETS.forEach((bucket, index) => {
          lines.push(
            `${name}_bucket{${prefix}le="${bucket}"} ${record.entry.buckets[index]}`,
          );
        });
        lines.push(
          `${name}_bucket{${prefix}le="+Inf"} ${record.entry.count}`,
        );
        lines.push(`${name}_sum{${record.labels}} ${record.entry.sum}`);
        lines.push(`${name}_count{${record.labels}} ${record.entry.count}`);
      }
    }

    const memory = process.memoryUsage();
    lines.push('# TYPE process_uptime_seconds gauge');
    lines.push(`process_uptime_seconds ${(Date.now() - this.startedAt) / 1000}`);
    lines.push('# TYPE process_resident_memory_bytes gauge');
    lines.push(`process_resident_memory_bytes ${memory.rss}`);
    lines.push('# TYPE process_heap_used_bytes gauge');
    lines.push(`process_heap_used_bytes ${memory.heapUsed}`);
    return `${lines.join('\n')}\n`;
  }
}

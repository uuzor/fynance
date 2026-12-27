import { describe, expect, it } from 'vitest';
import { ObservabilityService } from './observability.service.js';
import { requestPathLabel } from './request-context.middleware.js';

describe('ObservabilityService', () => {
  it('renders counters and histograms in Prometheus format', () => {
    const service = new ObservabilityService();
    service.increment('http_requests_total', {
      method: 'GET',
      route: '/api/jobs',
      status: '200',
    });
    service.increment('http_requests_total', {
      method: 'GET',
      route: '/api/jobs',
      status: '200',
    });
    service.observe('http_request_duration_ms', { method: 'GET', route: '/api/jobs' }, 25);

    const metrics = service.renderPrometheus();
    expect(metrics).toContain('# TYPE http_requests_total counter');
    expect(metrics).toContain(
      'http_requests_total{method="GET",route="/api/jobs",status="200"} 2',
    );
    expect(metrics).toContain('# TYPE http_request_duration_ms histogram');
    expect(metrics).toContain(
      'http_request_duration_ms_bucket{method="GET",route="/api/jobs",le="25"} 1',
    );
    expect(metrics).toContain(
      'http_request_duration_ms_bucket{method="GET",route="/api/jobs",le="5"} 0',
    );
    expect(metrics).toContain('http_request_duration_ms_count{method="GET",route="/api/jobs"} 1');
    expect(metrics).toContain('process_uptime_seconds');
  });

  it('escapes label values', () => {
    const service = new ObservabilityService();
    service.increment('quotes_total', { route: '/a"b\\c' });
    expect(service.renderPrometheus()).toContain(
      'quotes_total{route="/a\\"b\\\\c"} 1',
    );
  });
});

describe('requestPathLabel', () => {
  it('uses the matched route when available and masks UUIDs otherwise', () => {
    expect(
      requestPathLabel({
        route: { path: '/jobs/:id' },
        baseUrl: '/api',
        path: '/api/jobs/123',
      } as never),
    ).toBe('/api/jobs/:id');
    expect(
      requestPathLabel({
        route: undefined,
        baseUrl: '',
        path: '/api/jobs/f1a2b3c4-0000-4000-8000-000000000001',
      } as never),
    ).toBe('/api/jobs/:id');
  });
});

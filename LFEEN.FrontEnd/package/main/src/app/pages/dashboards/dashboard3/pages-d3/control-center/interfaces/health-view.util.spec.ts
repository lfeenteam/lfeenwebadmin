import { readHealth } from './health-view.util';

// Shape of GET app-runtime/insights/health?range=Last24Hours for one app (BUG-4190).
const row = (platform: string | null, requests: number, errors4xx = 0) => ({
  app: 'Client', platform, status: 'NoData', requests, errors5xx: 0, errors4xx, p95LatencyMs: 300, series: [],
});

describe('readHealth: unknown-platform row (BUG-4190)', () => {
  it('flags the platform=null items row as unknown and keeps real platforms as they are', () => {
    const view = readHealth({ bucketMinutes: 15, items: [row('Android', 10), row('Ios', 5), row(null, 130, 22)] });

    expect(view.entries.map(e => e.platform)).toEqual(['Android', 'Ios', null]);
    expect(view.entries.map(e => e.unknownPlatform)).toEqual([false, false, true]);
    const unknown = view.entries[2];
    expect(unknown.metrics.find(m => m.key === 'requests')?.value).toBe(130);
    expect(unknown.metrics.find(m => m.key === 'errors4xx')?.value).toBe(22);
  });

  it('puts the unknown row after the real platforms even when the API sends it first', () => {
    const view = readHealth({ items: [row(null, 38), row('Web', 1), row('Android', 2), row('Ios', 3)] });

    expect(view.entries.map(e => e.platform)).toEqual(['Web', 'Android', 'Ios', null]);
  });

  it('treats an empty platform string like null', () => {
    const view = readHealth({ items: [row('', 4)] });

    expect(view.entries[0].platform).toBeNull();
    expect(view.entries[0].unknownPlatform).toBeTrue();
  });

  it('does not flag a bare single-entry response (no items) as an unknown platform', () => {
    const view = readHealth({ status: 'Healthy', requests: 7 });

    expect(view.entries.length).toBe(1);
    expect(view.entries[0].platform).toBeNull();
    expect(view.entries[0].unknownPlatform).toBeFalse();
  });

  it('still drops a row with no numbers, points or status', () => {
    const view = readHealth({ items: [{ platform: null }, row('Android', 1)] });

    expect(view.entries.map(e => e.platform)).toEqual(['Android']);
  });
});

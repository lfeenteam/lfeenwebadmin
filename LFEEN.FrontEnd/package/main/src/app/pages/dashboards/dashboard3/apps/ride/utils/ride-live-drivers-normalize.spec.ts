import { RideLivePage } from '../interfaces/ride-live-drivers.model';
import { mapAnswerFromLivePage, pageZones, toLiveMapAnswer, toLiveZonesPage } from './ride-live-drivers-normalize';

describe('ride live drivers normalize (TAS-3861)', () => {
  it('reads drivers/live/map, dropping points without an id or a valid location', () => {
    const a = toLiveMapAnswer({
      points: [
        { driverId: 'd1', nameAr: 'خالد', nameEn: null, availability: 'busy', isStale: false, latitude: 24.7, longitude: 46.6, headingDegrees: 90 },
        { driverId: 'd2', availability: 'online', latitude: null, longitude: 46.6 },
        { driverId: 'd3', availability: 'online', latitude: 95, longitude: 46.6 },
        { availability: 'online', latitude: 24.7, longitude: 46.6 },
      ],
      isTruncated: true,
      generatedAtUtc: '2026-12-27T10:00:00Z',
    });
    expect(a.points.map((p) => p.driverId)).toEqual(['d1']);
    expect(a.points[0]).toEqual(jasmine.objectContaining({ availability: 'busy', latitude: 24.7, longitude: 46.6, headingDegrees: 90 }));
    expect(a.isTruncated).toBeTrue();
  });

  it('accepts an answer wrapped in { data }, and an empty or broken one', () => {
    expect(toLiveMapAnswer({ success: true, data: { points: [{ driverId: 'x', latitude: 1, longitude: 2 }] } }).points.length).toBe(1);
    expect(toLiveMapAnswer(null)).toEqual({ points: [], isTruncated: false, generatedAtUtc: null });
  });

  it('reads drivers/live/zones with its paging, falling back on the query', () => {
    const p = toLiveZonesPage(
      { items: [{ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', online: 214, busy: 92 }, { nameAr: 'no code' }], totalCount: 3 },
      { pageNumber: 2, pageSize: 1 },
    );
    expect(p.items).toEqual([{ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', online: 214, busy: 92 }]);
    expect(p.pageNumber).toBe(2);
    expect(p.pageSize).toBe(1);
    expect(p.totalCount).toBe(3);
    expect(p.totalPages).toBe(3);
  });

  it('pages zones locally with the relay rules: search, busiest first, then code', () => {
    const zones = [
      { code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam', online: 0, busy: 0 },
      { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah', online: 1, busy: 1 },
      { code: 'abha', nameAr: 'أبها', nameEn: 'Abha', online: 0, busy: 0 },
      { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', online: 4, busy: 3 },
    ];
    const first = pageZones(zones, { pageNumber: 1, pageSize: 3, search: '' });
    expect(first.items.map((z) => z.code)).toEqual(['riyadh', 'jeddah', 'abha']);
    expect(first.totalPages).toBe(2);
    expect(pageZones(zones, { pageNumber: 2, pageSize: 3, search: '' }).items.map((z) => z.code)).toEqual(['dammam']);
    expect(pageZones(zones, { pageNumber: 1, pageSize: 3, search: 'جدة' }).items.map((z) => z.code)).toEqual(['jeddah']);
    expect(pageZones(zones, { pageNumber: 1, pageSize: 3, search: 'RIY' }).items.map((z) => z.code)).toEqual(['riyadh']);
    // A page past the end shows the last one.
    expect(pageZones(zones, { pageNumber: 9, pageSize: 3, search: '' }).pageNumber).toBe(2);
  });

  it('makes map points from a drivers/live page (the fallback), marking a partial page', () => {
    const page = {
      items: [
        { driverId: 'a', nameAr: 'أ', nameEn: null, availability: 'online', isStale: false, latitude: 24, longitude: 46, headingDegrees: null },
        { driverId: 'b', nameAr: 'ب', nameEn: null, availability: 'busy', isStale: true, latitude: null, longitude: null, headingDegrees: null },
      ],
      totalCount: 300,
      generatedAtUtc: null,
    } as unknown as RideLivePage;
    const a = mapAnswerFromLivePage(page);
    expect(a.points.map((p) => p.driverId)).toEqual(['a']);
    expect(a.isTruncated).toBeTrue();
  });
});

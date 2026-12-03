import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FeatureSwitchesService } from '../../services/feature-switches.service';
import {
  FeatureSwitch, canUnlock, featureAction, featureErrorKey, featureStatus, groupFeatures, latestChange, normalizeFeature,
  pickText, sortFeatures, unwrapList,
} from './feature-switches.model';

const item = (over: Partial<FeatureSwitch> = {}): FeatureSwitch =>
  ({ key: 'qrLogin', isEnabled: true, serverReady: true, isLive: true, ...over });

const httpError = (status: number, errorCode?: string) =>
  new HttpErrorResponse({ status, error: errorCode ? { success: false, errorCode } : null });

describe('feature switches model (TAS-2929)', () => {
  it('reads the three states, trusting statusKey and falling back to the flags', () => {
    expect(featureStatus(item({ statusKey: 'Open' }))).toBe('Open');
    expect(featureStatus(item({ statusKey: null }))).toBe('Open');
    expect(featureStatus(item({ isEnabled: false, statusKey: undefined }))).toBe('Closed');
    expect(featureStatus(item({ serverReady: false, statusKey: 'Weird' }))).toBe('ServerNotReady');
    expect(featureStatus(item({ isEnabled: false, serverReady: false }))).toBe('Closed');
  });

  it('offers lock while the admin decision is on — even if the server is not ready', () => {
    expect(featureAction(item())).toBe('lock');
    expect(featureAction(item({ serverReady: false }))).toBe('lock');
    expect(featureAction(item({ isEnabled: false }))).toBe('unlock');
  });

  it('only allows unlocking when the server is ready', () => {
    expect(canUnlock(item({ isEnabled: false, serverReady: true }))).toBeTrue();
    expect(canUnlock(item({ isEnabled: false, serverReady: false }))).toBeFalse();
    expect(canUnlock(item({ isEnabled: true }))).toBeFalse();
  });

  it('treats a missing decision as on and derives isLive', () => {
    const f = normalizeFeature({ key: 'demoLinks' } as FeatureSwitch);
    expect(f.isEnabled).toBeTrue();
    expect(f.serverReady).toBeTrue();
    expect(f.isLive).toBeTrue();
    expect(normalizeFeature(item({ isLive: undefined as unknown as boolean, serverReady: false })).isLive).toBeFalse();
  });

  it('keeps the guide order and puts unknown keys last', () => {
    const keys = sortFeatures([{ key: 'zzz' }, { key: 'demoLinks' }, { key: 'directBooking' }, { key: 'qrLogin' }]).map(f => f.key);
    expect(keys).toEqual(['directBooking', 'qrLogin', 'demoLinks', 'zzz']);
  });

  it('unwraps the list from data, data.items or a bare array', () => {
    expect(unwrapList([{ key: 'a' }]).length).toBe(1);
    expect(unwrapList({ success: true, data: [{ key: 'a' }] }).length).toBe(1);
    expect(unwrapList({ success: true, data: { items: [{ key: 'a' }, { key: 'b' }] } }).length).toBe(2);
    expect(unwrapList({ success: true, data: null })).toEqual([]);
  });

  it('maps each API error code to its own message', () => {
    expect(featureErrorKey(httpError(404, 'FEATURE_SWITCH_NOT_FOUND'))).toBe('d3.featureSwitches.errors.notFound');
    expect(featureErrorKey(httpError(400, 'FEATURE_SWITCH_INVALID'))).toBe('d3.featureSwitches.errors.invalid');
    expect(featureErrorKey(httpError(409, 'FEATURE_SWITCH_CONFIRM_REQUIRED'))).toBe('d3.featureSwitches.errors.confirmRequired');
    expect(featureErrorKey(httpError(409, 'FEATURE_SWITCH_SERVER_NOT_READY'))).toBe('d3.featureSwitches.errors.serverNotReady');
    expect(featureErrorKey(httpError(403))).toBe('d3.featureSwitches.errors.forbidden');
    expect(featureErrorKey(httpError(500))).toBeNull();
  });

  it('groups features by area in screen order, unknown keys under "other"', () => {
    const groups = groupFeatures([
      { key: 'zzz' }, { key: 'searchDemand' }, { key: 'qrLogin' }, { key: 'guestAddOns' }, { key: 'calendarSync' }, { key: 'directBooking' },
    ]);
    expect(groups.map(g => g.id)).toEqual(['booking', 'guests', 'operations', 'reports', 'other']);
    expect(groups[0].items.map(f => f.key)).toEqual(['directBooking', 'calendarSync']);
    expect(groupFeatures([{ key: 'qrLogin' }]).map(g => g.id)).toEqual(['operations']);
  });

  it('finds the most recent change, reading a zone-less time as UTC', () => {
    const items = [
      item({ key: 'a', changedAtUtc: '2026-12-01T10:00:00Z' }),
      item({ key: 'b', changedAtUtc: '2026-12-03T08:00:00' }),
      item({ key: 'c', changedAtUtc: null }),
    ];
    expect(latestChange(items)?.key).toBe('b');
    expect(latestChange([item({ changedAtUtc: null })])).toBeNull();
  });

  it('picks the language with the other one as fallback', () => {
    expect(pickText('ar', 'عربي', 'English')).toBe('عربي');
    expect(pickText('en', 'عربي', 'English')).toBe('English');
    expect(pickText('en', 'عربي', '  ')).toBe('عربي');
    expect(pickText('ar', null, null)).toBe('');
  });
});

describe('FeatureSwitchesService (TAS-2929)', () => {
  let service: FeatureSwitchesService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(FeatureSwitchesService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists the switches unwrapped, normalized and in order', () => {
    let result: FeatureSwitch[] = [];
    service.list().subscribe(r => (result = r));
    const req = http.expectOne(r => r.url.endsWith('/api/admin/feature-switches'));
    expect(req.request.method).toBe('GET');
    req.flush({ success: true, data: [{ key: 'qrLogin', isEnabled: false, serverReady: true }, { key: 'directBooking' }] });
    expect(result.map(f => f.key)).toEqual(['directBooking', 'qrLogin']);
    expect(result[0].isEnabled).toBeTrue();
    expect(result[1].isLive).toBeFalse();
  });

  it('loads one switch with its impact (empty when missing)', () => {
    let impact: unknown;
    service.get('directBooking').subscribe(r => (impact = r.impact));
    http.expectOne(r => r.url.endsWith('/api/admin/feature-switches/directBooking'))
      .flush({ success: true, data: { key: 'directBooking', isEnabled: true, serverReady: true } });
    expect(impact).toEqual([]);
  });

  it('sends lock with confirm and note, unlock without confirm', () => {
    service.set('qrLogin', { enabled: false, confirm: true, note: 'صيانة' }).subscribe();
    const lock = http.expectOne(r => r.url.endsWith('/api/admin/feature-switches/qrLogin'));
    expect(lock.request.method).toBe('PUT');
    expect(lock.request.body).toEqual({ enabled: false, confirm: true, note: 'صيانة' });
    lock.flush({ success: true });

    service.set('qrLogin', { enabled: true }).subscribe();
    const unlock = http.expectOne(r => r.url.endsWith('/api/admin/feature-switches/qrLogin'));
    expect(unlock.request.body).toEqual({ enabled: true });
    unlock.flush({ success: true });
  });

  it('asks for the last 20 history entries', () => {
    let count = 0;
    service.history('qrLogin').subscribe(r => (count = r.length));
    const req = http.expectOne(r => r.url.endsWith('/api/admin/feature-switches/qrLogin/history'));
    expect(req.request.params.get('limit')).toBe('20');
    req.flush({ success: true, data: [{ isEnabled: false, changedAtUtc: '2026-12-03T10:00:00Z', note: null }] });
    expect(count).toBe(1);
  });
});

import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { CertificationStep } from '../../interfaces/connectivity.model';
import { certStepEvidence, certStepEvidenceFullId } from './connectivity.util';

/** The evidence keys, as in src/assets/i18n/{ar,en}.json. */
const evidence = (ar: boolean) => ({
  d3: { connect: { certification: { evidence: ar ? {
    used: 'آخر استخدام: {{date}}',
    task: 'المهمة رقم {{id}}',
    event: 'الحدث رقم {{id}}',
    room: 'الغرفة {{id}}',
    nights: { one: 'ليلة واحدة', two: 'ليلتان', few: '{{count}} ليالٍ', many: '{{count}} ليلة', other: '{{count}} ليلة' },
    noWebhook: 'لا يوجد رابط webhook مسجّل؛ يسحب النظام الحجوزات بنفسه.',
  } : {
    used: 'Last used: {{date}}',
    task: 'Task {{id}}',
    event: 'Event {{id}}',
    room: 'Room {{id}}',
    nights: { one: '1 night', other: '{{count}} nights' },
    noWebhook: 'No webhook registered; the system pulls its reservations itself.',
  } } } },
});

const GUID = '0b7e2f0e-7c55-4f7a-9a8a-1f7f8a1d2c3e';

function step(partial: Partial<CertificationStep>): CertificationStep {
  return { key: 'k', title: '', automatic: true, passed: true, optional: false, evidence: null, ...partial };
}

describe('certStepEvidence', () => {
  let translate: TranslateService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
    translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', evidence(true));
    translate.setTranslation('en', evidence(false));
    translate.use('ar');
  });

  const ev = (partial: Partial<CertificationStep>) => certStepEvidence(translate, step(partial));
  // Digits and the date's shape depend on the locale data; assert on the parts that matter.
  const riyadh = (text: string | null) => expect(text).not.toContain('UTC');

  describe('structured fields', () => {
    it('shows a room with its Riyadh date, the id whole', () => {
      const text = ev({ evidenceKind: 'room', evidenceId: 'ROOM-1', evidenceAtUtc: '2026-12-08T09:30:00Z' });
      expect(text).toMatch(/^الغرفة ROOM-1 · /);
      riyadh(text);
    });

    it('cuts a task GUID to 8 characters and adds the nights in Arabic plural', () => {
      expect(ev({ evidenceKind: 'task', evidenceId: GUID })).toBe('المهمة رقم 0b7e2f0e…');
      expect(ev({ evidenceKind: 'task', evidenceId: GUID, evidenceNights: 2 })).toBe('المهمة رقم 0b7e2f0e… · ليلتان');
      expect(ev({ evidenceKind: 'task', evidenceId: GUID, evidenceNights: 1 })).toContain('ليلة واحدة');
      expect(ev({ evidenceKind: 'task', evidenceId: GUID, evidenceNights: 5 })).toContain('ليالٍ');
      expect(ev({ evidenceKind: 'task', evidenceId: GUID, evidenceNights: 365 })).toMatch(/ليلة$/);
    });

    it('shows an event and the token use with their dates', () => {
      const event = ev({ evidenceKind: 'event', evidenceId: GUID, evidenceAtUtc: '2026-12-08T09:30:00Z' });
      expect(event).toMatch(/^الحدث رقم 0b7e2f0e… · /);
      riyadh(event);
      const used = ev({ evidenceKind: 'used', evidenceAtUtc: '2026-12-08T09:30:00Z' });
      expect(used).toMatch(/^آخر استخدام: /);
      riyadh(used);
    });

    it('shows noWebhook', () => {
      expect(ev({ evidenceKind: 'noWebhook' })).toContain('لا يوجد رابط webhook');
    });

    it('translates in English too', () => {
      translate.use('en');
      expect(ev({ evidenceKind: 'task', evidenceId: GUID, evidenceNights: 365 })).toBe('Task 0b7e2f0e… · 365 nights');
      expect(ev({ evidenceKind: 'task', evidenceId: '4513', evidenceNights: 1 })).toBe('Task 4513 · 1 night');
    });

    it('prefers the fields over the text', () => {
      expect(ev({ evidenceKind: 'task', evidenceId: '4512', evidenceNights: 2, evidence: 'something new' }))
        .toBe('المهمة رقم 4512 · ليلتان');
    });
  });

  describe('an older API (text only)', () => {
    it('reads every format the core writes', () => {
      expect(ev({ evidence: 'task 4513' })).toBe('المهمة رقم 4513');
      expect(ev({ evidence: 'task 4514: 14 nights' })).toBe(ev({ evidenceKind: 'task', evidenceId: '4514', evidenceNights: 14 }));
      expect(ev({ evidence: 'event 901, 2026-12-08 09:30 UTC' }))
        .toBe(ev({ evidenceKind: 'event', evidenceId: '901', evidenceAtUtc: '2026-12-08T09:30:00Z' }));
      expect(ev({ evidence: 'room ROOM-1, 2026-12-08 09:30 UTC' }))
        .toBe(ev({ evidenceKind: 'room', evidenceId: 'ROOM-1', evidenceAtUtc: '2026-12-08T09:30:00Z' }));
      expect(ev({ evidence: 'used 2026-12-08 09:30 UTC' }))
        .toBe(ev({ evidenceKind: 'used', evidenceAtUtc: '2026-12-08T09:30:00Z' }));
      expect(ev({ evidence: 'no webhook registered; reservations by pull' })).toContain('لا يوجد رابط webhook');
    });

    it('falls back to the text when the kind is unknown', () => {
      expect(ev({ evidenceKind: 'later', evidence: 'task 4513' })).toBe('المهمة رقم 4513');
    });

    it('hides an unknown format in Arabic and shows it as sent in English', () => {
      expect(ev({ evidence: 'something new' })).toBeNull();
      translate.use('en');
      expect(ev({ evidence: 'something new' })).toBe('something new');
    });
  });

  it('shows nothing for a manual step or one without proof', () => {
    expect(ev({ automatic: false, evidence: 'checked by operations during the session' })).toBeNull();
    expect(ev({ passed: false })).toBeNull();
  });
});

describe('certStepEvidenceFullId', () => {
  it('gives the whole GUID only when the line cuts it', () => {
    expect(certStepEvidenceFullId(step({ evidenceKind: 'task', evidenceId: GUID }))).toBe(GUID);
    expect(certStepEvidenceFullId(step({ evidence: `event ${GUID}, 2026-12-08 09:30 UTC` }))).toBe(GUID);
    expect(certStepEvidenceFullId(step({ evidence: `task ${GUID}: 365 nights` }))).toBe(GUID);
    expect(certStepEvidenceFullId(step({ evidenceKind: 'room', evidenceId: 'ROOM-1' }))).toBeNull();
    expect(certStepEvidenceFullId(step({ evidence: 'task 4513' }))).toBeNull();
  });
});

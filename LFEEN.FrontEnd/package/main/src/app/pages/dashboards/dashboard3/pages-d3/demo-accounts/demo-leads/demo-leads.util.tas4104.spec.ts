import { TranslateService } from '@ngx-translate/core';
import { DemoCampaign } from '../../../interfaces/demo-lead.model';
import {
  CampaignFormValue,
  buildCampaignBody,
  campaignIsActive,
  campaignState,
  campaignToForm,
  canSubmitReject,
  dateRangeDays,
  demoLeadErrorMessage,
  emptyCampaignForm,
  fileNameFromDisposition,
  formatPercent,
  formatSar,
  isValidCampaignCode,
  leadStageClass,
  leadStageKey,
  rejectNoteRequired,
  toAmount,
  toPositiveInt,
  toRiyadhDay,
  validateCampaignForm
} from './demo-leads.util';

const translate = { instant: (key: string) => `T:${key}` } as unknown as TranslateService;

function form(changes: Partial<CampaignFormValue> = {}): CampaignFormValue {
  return { ...emptyCampaignForm(), name: 'فيسبوك – ديسمبر', platform: 'Facebook', ...changes };
}

describe('demo-leads util (TAS-4104)', () => {
  describe('stage', () => {
    it('maps the eight stages to their own class and key', () => {
      expect(leadStageClass('send_failed')).toBe('lead-stage-send_failed');
      expect(leadStageKey('activation_requested')).toBe('d3.demoLeads.stage.activation_requested');
    });

    it('an unknown stage gets the neutral class and no key (the raw value is shown)', () => {
      expect(leadStageClass('something_new')).toBe('lead-stage-new');
      expect(leadStageKey('something_new')).toBeNull();
      expect(leadStageKey(null)).toBeNull();
    });
  });

  describe('reject', () => {
    it('needs a reason', () => {
      expect(canSubmitReject(null, 'x')).toBeFalse();
    });

    it('fake / duplicate / not_relevant need no note', () => {
      for (const r of ['fake', 'duplicate', 'not_relevant'] as const) {
        expect(rejectNoteRequired(r)).toBeFalse();
        expect(canSubmitReject(r, '')).toBeTrue();
      }
    });

    it('other needs a note that is not just spaces', () => {
      expect(rejectNoteRequired('other')).toBeTrue();
      expect(canSubmitReject('other', '')).toBeFalse();
      expect(canSubmitReject('other', '   ')).toBeFalse();
      expect(canSubmitReject('other', 'رقم وهمي')).toBeTrue();
    });
  });

  describe('campaign state', () => {
    const now = Date.parse('2026-12-30T10:00:00Z');

    it('reads active or isActive; missing means active', () => {
      expect(campaignIsActive({ active: false })).toBeFalse();
      expect(campaignIsActive({ isActive: false })).toBeFalse();
      expect(campaignIsActive({})).toBeTrue();
    });

    it('ended wins over active / stopped', () => {
      expect(campaignState({ active: true, endsAt: '2026-12-01T00:00:00Z' }, now)).toBe('ended');
      expect(campaignState({ active: false, endsAt: '2027-01-30T00:00:00Z' }, now)).toBe('stopped');
      expect(campaignState({ active: true, endsAt: null }, now)).toBe('active');
    });
  });

  describe('campaign code', () => {
    it('accepts 3–40 of a-z, 0-9 and -', () => {
      expect(isValidCampaignCode('fb-dec')).toBeTrue();
      expect(isValidCampaignCode('abc')).toBeTrue();
      expect(isValidCampaignCode('a'.repeat(40))).toBeTrue();
    });

    it('refuses short, long, upper-case, spaces and other characters', () => {
      expect(isValidCampaignCode('ab')).toBeFalse();
      expect(isValidCampaignCode('a'.repeat(41))).toBeFalse();
      expect(isValidCampaignCode('FB-DEC')).toBeFalse();
      expect(isValidCampaignCode('fb dec')).toBeFalse();
      expect(isValidCampaignCode('fb_dec')).toBeFalse();
      expect(isValidCampaignCode('فيس')).toBeFalse();
    });
  });

  describe('campaign form validation', () => {
    it('a filled form is valid', () => {
      expect(validateCampaignForm(form(), false)).toEqual({});
    });

    it('name and platform are required', () => {
      const e = validateCampaignForm(form({ name: '  ', platform: null }), false);
      expect(e.name).toBeTruthy();
      expect(e.platform).toBeTruthy();
    });

    it('checks the own code only when not generated, and never on edit', () => {
      expect(validateCampaignForm(form({ autoCode: false, code: 'X' }), false).code).toBeTruthy();
      expect(validateCampaignForm(form({ autoCode: true, code: 'X' }), false).code).toBeUndefined();
      expect(validateCampaignForm(form({ autoCode: false, code: 'X' }), true).code).toBeUndefined();
    });

    it('duration, budget and dates are optional but must be valid when filled', () => {
      expect(validateCampaignForm(form({ durationDays: '0' }), false).durationDays).toBeTruthy();
      expect(validateCampaignForm(form({ durationDays: '2.5' }), false).durationDays).toBeTruthy();
      expect(validateCampaignForm(form({ budget: '-5' }), false).budget).toBeTruthy();
      expect(validateCampaignForm(form({ startsAt: '2027-02-01', endsAt: '2027-01-01' }), false).dates).toBeTruthy();
      expect(validateCampaignForm(form({ durationDays: '14', budget: '1500.5', startsAt: '2027-01-01', endsAt: '2027-01-31' }), false)).toEqual({});
    });
  });

  describe('buildCampaignBody — create', () => {
    it('sends only what was filled; no code when the system makes it', () => {
      expect(buildCampaignBody(form())).toEqual({ name: 'فيسبوك – ديسمبر', platform: 'Facebook', kind: 'Merchant' });
    });

    it('sends the own code, numbers as numbers and trimmed texts', () => {
      const body = buildCampaignBody(form({
        autoCode: false, code: 'fb-dec', kind: 'Client', durationDays: '14', budget: '1500',
        invitationLanguage: 'ar', invitationSubject: ' مرحبًا ', invitationMessage: ' نص ',
        startsAt: '2027-01-01', endsAt: '2027-01-31', note: ' ملاحظة ',
      }));
      expect(body).toEqual({
        name: 'فيسبوك – ديسمبر', platform: 'Facebook', kind: 'Client', code: 'fb-dec', durationDays: 14,
        invitationLanguage: 'ar', invitationSubject: 'مرحبًا', invitationMessage: 'نص', budget: 1500,
        startsAt: '2027-01-01', endsAt: '2027-01-31', note: 'ملاحظة',
      });
    });
  });

  describe('buildCampaignBody — edit', () => {
    const original: DemoCampaign = {
      id: 'c1', name: 'قديم', code: 'fb-dec', platform: 'Facebook', kind: 'Merchant', budget: 1500,
      startsAt: '2027-01-01T00:00:00Z', endsAt: '2027-01-31T00:00:00Z', invitationSubject: 'قديم',
    };

    it('never sends the code; always sends the texts ("" clears)', () => {
      const body = buildCampaignBody({ ...campaignToForm(original), invitationSubject: '' }, original);
      expect(body.code).toBeUndefined();
      expect(body.invitationSubject).toBe('');
      expect(body.note).toBe('');
    });

    it('an emptied budget goes as clearBudget', () => {
      const body = buildCampaignBody({ ...campaignToForm(original), budget: '' }, original);
      expect(body.clearBudget).toBeTrue();
      expect(body.budget).toBeUndefined();
    });

    it('a kept budget is sent, without clearBudget', () => {
      const body = buildCampaignBody(campaignToForm(original), original);
      expect(body.budget).toBe(1500);
      expect(body.clearBudget).toBeUndefined();
    });

    it('emptied dates go as clearDates; the date that stays is sent back', () => {
      const both = buildCampaignBody({ ...campaignToForm(original), startsAt: '', endsAt: '' }, original);
      expect(both.clearDates).toBeTrue();
      expect(both.startsAt).toBeUndefined();

      const endOnly = buildCampaignBody({ ...campaignToForm(original), endsAt: '' }, original);
      expect(endOnly.clearDates).toBeTrue();
      expect(endOnly.startsAt).toBe('2027-01-01');
    });

    it('unchanged dates do not clear anything', () => {
      const body = buildCampaignBody(campaignToForm(original), original);
      expect(body.clearDates).toBeUndefined();
      expect(body.startsAt).toBe('2027-01-01');
      expect(body.endsAt).toBe('2027-01-31');
    });
  });

  describe('campaignToForm', () => {
    it('keeps unknown platform / kind safe', () => {
      const f = campaignToForm({ id: 'c', name: 'n', code: 'abc', platform: 'MySpace', kind: 'Robot' });
      expect(f.platform).toBe('Other');
      expect(f.kind).toBe('Merchant');
      expect(f.autoCode).toBeFalse();
    });
  });

  describe('numbers and dates', () => {
    it('toPositiveInt / toAmount', () => {
      expect(toPositiveInt('14')).toBe(14);
      expect(toPositiveInt('')).toBeNull();
      expect(toPositiveInt('0')).toBeNull();
      expect(toAmount('0')).toBe(0);
      expect(toAmount('12.5')).toBe(12.5);
      expect(toAmount('abc')).toBeNull();
    });

    it('toRiyadhDay uses Riyadh time (UTC+3)', () => {
      expect(toRiyadhDay('2026-12-30T22:30:00Z')).toBe('2026-12-31');
      expect(toRiyadhDay('2026-12-30T10:00:00')).toBe('2026-12-30');
      expect(toRiyadhDay(null)).toBe('');
    });

    it('dateRangeDays gives Riyadh days', () => {
      const now = new Date('2026-12-30T10:00:00Z');
      expect(dateRangeDays(null, now)).toEqual({ from: null, to: null });
      expect(dateRangeDays('today', now)).toEqual({ from: '2026-12-30', to: '2026-12-30' });
      expect(dateRangeDays('7d', now)).toEqual({ from: '2026-12-24', to: '2026-12-30' });
      expect(dateRangeDays('30d', now)).toEqual({ from: '2026-12-01', to: '2026-12-30' });
      expect(dateRangeDays('month', now)).toEqual({ from: '2026-12-01', to: '2026-12-30' });
    });

    it('money and percent are blank (null) without a value', () => {
      expect(formatSar(null, 'ar')).toBeNull();
      expect(formatSar(1500, 'en')).toBe('SAR 1,500');
      expect(formatPercent(undefined, 'en')).toBeNull();
      expect(formatPercent(2.345, 'en')).toBe('2.3%');
    });
  });

  describe('fileNameFromDisposition', () => {
    it('reads filename* first, then filename, else the fallback', () => {
      expect(fileNameFromDisposition("attachment; filename*=UTF-8''demo%20leads.csv", 'x.csv')).toBe('demo leads.csv');
      expect(fileNameFromDisposition('attachment; filename="leads.csv"', 'x.csv')).toBe('leads.csv');
      expect(fileNameFromDisposition(null, 'x.csv')).toBe('x.csv');
    });
  });

  describe('demoLeadErrorMessage', () => {
    it('uses our own text for the demo-leads codes', () => {
      const msg = demoLeadErrorMessage({ code: 'DEMO_LEAD_ALREADY_DECIDED', status: 409, message: 'server', fieldErrors: [] }, translate);
      expect(msg).toBe('T:d3.demoLeads.errors.DEMO_LEAD_ALREADY_DECIDED');
    });

    it('hands other codes (e.g. the trial-account service) to the demo-accounts handling', () => {
      const msg = demoLeadErrorMessage({ code: 'DEMO_LIMIT_REACHED', status: 409, message: 'server', fieldErrors: [] }, translate);
      expect(msg).toBe('T:d3.demoAccounts.errors.DEMO_LIMIT_REACHED');
    });
  });
});

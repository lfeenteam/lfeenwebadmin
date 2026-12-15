import { FormBuilder, FormGroup } from '@angular/forms';
import { PlatformOfferFormComponent } from './platform-offer-form.component';
import { OFFER_LIMITS } from './platform-offer.validators';

/**
 * BUG-4037: offer terms (nvarchar 1000) and custom messages (nvarchar 500) had no length limit,
 * so a longer text reached the database and failed with a 500. Only the row builders and their
 * error text are under test, so they run against a minimal stand-in for the component.
 */
describe('Platform offer terms / custom messages — length limits (BUG-4037)', () => {
  const proto = PlatformOfferFormComponent.prototype as any;
  const ctx = {
    fb: new FormBuilder(),
    terms: { length: 0 },
    tr: { instant: (k: string, p?: { max?: string }) => (p?.max ? `${k}:${p.max}` : k) },
    formatLimit: (n: number) => String(n),
  };
  const term = (v: object = {}): FormGroup => proto.term.call(ctx, v);
  const message = (v: object = {}): FormGroup => proto.message.call(ctx, v);
  const text = (n: number, ch = 'ش') => ch.repeat(n);

  it('uses the database column sizes', () => {
    expect(OFFER_LIMITS.termMax).toBe(1000);
    expect(OFFER_LIMITS.messageMax).toBe(500);
  });

  describe('terms', () => {
    it('accepts exactly 1000 characters in both languages', () => {
      const row = term({ termAr: text(1000), termEn: text(1000, 'a'), order: 1 });
      expect(row.valid).toBeTrue();
    });

    for (const field of ['termAr', 'termEn']) {
      it(`rejects 1001 characters in ${field} and says the limit`, () => {
        const row = term({ termAr: 'شرط', termEn: 'term', order: 1, [field]: text(1001) });
        expect(row.get(field)!.hasError('maxlength')).toBeTrue();
        expect(row.valid).toBeFalse();
        expect(proto.termRowError.call(ctx, row)).toBe('d3.platformOffers.validation.maxLength:1000');
      });
    }

    it('still says "complete the row" for an empty term, and the order rule comes first', () => {
      expect(proto.termRowError.call(ctx, term({ termAr: '', termEn: 'x', order: 1 })))
        .toBe('d3.platformOffers.validation.rowIncomplete');
      expect(proto.termRowError.call(ctx, term({ termAr: text(1001), termEn: 'x', order: 0 })))
        .toBe('d3.platformOffers.validation.positive');
    });
  });

  describe('custom messages', () => {
    it('accepts exactly 500 characters in both languages', () => {
      const row = message({ type: 'Expired', messageAr: text(500), messageEn: text(500, 'a') });
      expect(row.valid).toBeTrue();
    });

    for (const field of ['messageAr', 'messageEn']) {
      it(`rejects 501 characters in ${field} and says the limit`, () => {
        const row = message({ type: 'Expired', messageAr: 'رسالة', messageEn: 'msg', [field]: text(501) });
        expect(row.get(field)!.hasError('maxlength')).toBeTrue();
        expect(row.valid).toBeFalse();
        expect(proto.messageRowError.call(ctx, row)).toBe('d3.platformOffers.validation.maxLength:500');
      });
    }

    it('still says "complete the row" for an empty message', () => {
      expect(proto.messageRowError.call(ctx, message({ type: 'Expired', messageAr: '', messageEn: 'x' })))
        .toBe('d3.platformOffers.validation.rowIncomplete');
    });
  });
});

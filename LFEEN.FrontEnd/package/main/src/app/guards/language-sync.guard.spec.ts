import { DefaultUrlSerializer } from '@angular/router';
import { normalizeLang, withSupportedLang } from './language-sync.guard';

const serializer = new DefaultUrlSerializer();
const fix = (url: string, fallback = 'ar') => {
  const tree = withSupportedLang(serializer.parse(url), fallback);
  return tree ? serializer.serialize(tree) : null;
};

describe('language-sync.guard (BUG-3965)', () => {
  it('normalizes case and region codes', () => {
    expect(normalizeLang('AR')).toBe('ar');
    expect(normalizeLang('ar-SA')).toBe('ar');
    expect(normalizeLang('en_US')).toBe('en');
    expect(normalizeLang('fr')).toBeNull();
    expect(normalizeLang('')).toBeNull();
    expect(normalizeLang(null)).toBeNull();
  });

  it('leaves a supported language alone', () => {
    expect(fix('/ar/d3/bookings')).toBeNull();
    expect(fix('/en/d3/ceo')).toBeNull();
    expect(fix('/')).toBeNull();
  });

  it('replaces an unsupported code with the fallback, keeping the page', () => {
    expect(fix('/fr/d3/bookings')).toBe('/ar/d3/bookings');
    expect(fix('/xx/d3/ceo', 'en')).toBe('/en/d3/ceo');
    expect(fix('/fr')).toBe('/ar');
  });

  it('uses the language hidden in a regional or upper-case code', () => {
    expect(fix('/ar-SA/d3/settings', 'en')).toBe('/ar/d3/settings');
    expect(fix('/AR/d3/bookings', 'en')).toBe('/ar/d3/bookings');
    expect(fix('/en-GB/d3/bookings', 'ar')).toBe('/en/d3/bookings');
  });

  it('adds a language in front of a URL that has none', () => {
    expect(fix('/d3/bookings')).toBe('/ar/d3/bookings');
    expect(fix('/authentication/error', 'en')).toBe('/en/authentication/error');
  });

  it('keeps query params and fragment', () => {
    expect(fix('/fr/d3/login?returnUrl=%2Ffr%2Fd3%2Fbookings&reason=expired'))
      .toBe('/ar/d3/login?returnUrl=%2Ffr%2Fd3%2Fbookings&reason=expired');
    expect(fix('/xx/d3/client-faq?tab=service#top')).toBe('/ar/d3/client-faq?tab=service#top');
  });
});

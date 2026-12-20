import { localizedAddressPart } from './building-card.model';

describe('localizedAddressPart (BUG-4181)', () => {
  // Real reply: GET /api/properties/14/location with Accept-Language: en
  const jazan = {
    region: 'منطقة جازان', city: 'جازان', district: 'حي الاراك', formattedAddress: '2062, بدائع قنى, حي الاراك',
    cityAr: 'جازان', cityEn: 'Jazan', districtAr: null, districtEn: 'Al Arak',
    formattedAddressAr: null, formattedAddressEn: 'Jazan, Al Arak',
  };

  it('picks the English part in /en', () => {
    expect(localizedAddressPart(jazan, 'city', 'en')).toBe('Jazan');
    expect(localizedAddressPart(jazan, 'district', 'en')).toBe('Al Arak');
    expect(localizedAddressPart(jazan, 'formattedAddress', 'en')).toBe('Jazan, Al Arak');
  });

  it('picks the Arabic part in /ar, else the plain field when the Ar one is null', () => {
    expect(localizedAddressPart(jazan, 'city', 'ar')).toBe('جازان');
    expect(localizedAddressPart(jazan, 'district', 'ar')).toBe('حي الاراك');
    expect(localizedAddressPart(jazan, 'formattedAddress', 'ar')).toBe('2062, بدائع قنى, حي الاراك');
  });

  it('older API without the Ar/En fields keeps the plain value', () => {
    expect(localizedAddressPart({ city: 'الرياض' }, 'city', 'en')).toBe('الرياض');
  });

  it('null when nothing is set', () => {
    expect(localizedAddressPart({ streetName: '  ', streetNameEn: null }, 'streetName', 'en')).toBeNull();
  });
});

import { buildSvg, renderBrandedQrDataUrl, renderBrandedQrSvg } from './qr-svg.util';

describe('branded authenticator QR (TAS-2362)', () => {
  const uri = 'otpauth://totp/LFEEN%20Admin:noran%40lfeen.sa?secret=JBSWY3DPEHPK3PXP&issuer=LFEEN%20Admin&digits=6';

  it('draws round dots, three rounded finders and the logo tile', async () => {
    const svg = await renderBrandedQrSvg(uri);
    expect(svg.startsWith('<svg')).toBeTrue();
    expect((svg.match(/<circle /g) ?? []).length).toBeGreaterThan(100);
    expect((svg.match(/rx="1.9"/g) ?? []).length).toBe(3);
    expect(svg).toContain('fill-rule="evenodd"');
  });

  it('returns a data URL an <img> can show', async () => {
    const url = await renderBrandedQrDataUrl(uri);
    expect(url.startsWith('data:image/svg+xml;charset=utf-8,%3Csvg')).toBeTrue();
  });

  it('keeps the timing line as square modules and leaves the centre for the logo', () => {
    const size = 25; // version 2, one alignment pattern at (18,18)
    const svg = buildSvg({ size, get: () => true });
    // Row 6 between the finders is the timing line: squares, not dots.
    expect(svg).toContain(`<rect x="${8 + 2}" y="${6 + 2}" width="1" height="1"/>`);
    // The centre module (12,12) is under the logo: no dot there.
    expect(svg).not.toContain(`<circle cx="${12 + 2.5}" cy="${12 + 2.5}"`);
    // The alignment pattern around (18,18) is square too.
    expect(svg).toContain(`<rect x="${18 + 2}" y="${18 + 2}" width="1" height="1"/>`);
  });
});

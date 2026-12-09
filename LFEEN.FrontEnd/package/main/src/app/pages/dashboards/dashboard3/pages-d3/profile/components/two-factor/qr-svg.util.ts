/**
 * The authenticator QR in the LFEEN look (TAS-2362): round dots, rounded finder squares
 * and the logo mark in the middle. Built from the module matrix of the `qrcode` library.
 *
 * Checked with a real decoder (jsQR) on short and very long otpauth URIs: level Q (recovers
 * 25%, the logo hides ~5%) with near-full dots and square timing/alignment patterns decodes
 * from 200px up — level H makes more, smaller modules and decodes worse at screen sizes.
 * Show it at 200px or more.
 */

/** The LFEEN mark (assets/images/logos/Group 4.svg), drawn white with its two dots cut out. */
const MARK_VIEWBOX = { w: 34, h: 23 };
const MARK_BODY =
  'M22.3597 16.109C21.6782 15.7703 22.2967 16.1484 21.86 15.7896L12.7205 4.51264C12.1186 3.77809 10.9444 1.98889 9.7098 3.56201L4.98795 14.5807C0.689214 14.9916 -0.75747 17.8402 0.364814 20.4293C1.49415 23.0344 5.52995 23.827 7.81482 21.6203C8.67567 20.7897 9.46248 19.4699 8.96732 17.7982C8.36689 15.7696 7.01037 16.3217 7.86116 14.4292C8.87262 12.1812 10.3012 9.14324 11.0583 6.83009L20.6491 18.4703C21.3663 19.3561 22.81 21.1367 23.8844 19.1481L28.6103 8.32683C33.2083 8.02158 34.2484 4.71122 33.2717 2.49113C31.3304 -1.91892 23.6452 -0.0686534 24.5463 4.87366C24.8843 6.72412 26.6075 6.5868 25.7024 8.45965C24.5519 10.8391 23.2417 13.7236 22.3597 16.109Z';
const MARK_DOTS = [
  { cx: 4.5725, cy: 18.7194, r: 2.2858 },
  { cx: 29.1411, cy: 4.1005, r: 2.2858 },
];

/** Alignment pattern centre coordinates per QR version (ISO/IEC 18004, table E.1), versions 0–20. */
const ALIGNMENT_CENTRES: number[][] = [
  [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62],
  [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90],
];

const INK = '#111110';
const MARGIN = 2; // modules of quiet zone around the code

interface QrMatrix {
  size: number;
  get(row: number, col: number): boolean | number;
}

/** CommonJS `qrcode`: the production build exposes only `default`, dev/tests may expose both. */
async function loadCreate(): Promise<(text: string, opts: object) => { modules: QrMatrix }> {
  const mod: any = await import('qrcode');
  const create = mod?.create ?? mod?.default?.create;
  if (typeof create !== 'function') throw new Error('qrcode.create not found');
  return create;
}

/** SVG markup of the styled QR for `text` (an otpauth:// URI). */
export async function renderBrandedQrSvg(text: string): Promise<string> {
  const create = await loadCreate();
  const { modules } = create(text, { errorCorrectionLevel: 'Q' });
  return buildSvg(modules);
}

/** The same SVG as a data: URL, ready for <img src>. */
export async function renderBrandedQrDataUrl(text: string): Promise<string> {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(await renderBrandedQrSvg(text));
}

export function buildSvg(modules: QrMatrix): string {
  const n = modules.size;
  const total = n + MARGIN * 2;

  // Centre square kept clear for the logo: ~22% of the code, odd so it stays centred.
  let hole = Math.round(n * 0.22);
  if (hole % 2 === 0) hole += 1;
  const holeStart = (n - hole) / 2;
  const inHole = (r: number, c: number) =>
    r >= holeStart - 0.5 && r < holeStart + hole + 0.5 && c >= holeStart - 0.5 && c < holeStart + hole + 0.5;
  const inFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  // Decoders lean on the timing lines and alignment patterns: keep those as plain squares
  // (rounding the alignment patterns made 1 in 40 codes fail at display size).
  const alignCentres = ALIGNMENT_CENTRES[(n - 17) / 4] ?? [];
  const alignments: Array<[number, number]> = [];
  for (const a of alignCentres) {
    for (const b of alignCentres) {
      if ((a === 6 && b === 6) || (a === 6 && b === n - 7) || (a === n - 7 && b === 6)) continue;
      alignments.push([a, b]);
    }
  }
  const inAlignment = (r: number, c: number) => alignments.some(([a, b]) => Math.abs(r - a) <= 2 && Math.abs(c - b) <= 2);
  const isFixedPattern = (r: number, c: number) => r === 6 || c === 6 || inAlignment(r, c);

  const dots: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!modules.get(r, c) || inFinder(r, c) || inHole(r, c)) continue;
      const x = c + MARGIN;
      const y = r + MARGIN;
      dots.push(
        isFixedPattern(r, c)
          ? `<rect x="${x}" y="${y}" width="1" height="1"/>`
          : `<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.48"/>`
      );
    }
  }

  const finder = (row: number, col: number) => {
    const x = col + MARGIN;
    const y = row + MARGIN;
    return (
      `<rect x="${x + 0.5}" y="${y + 0.5}" width="6" height="6" rx="1.9" fill="none" stroke="${INK}" stroke-width="1"/>` +
      `<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="1" fill="${INK}"/>`
    );
  };

  // Logo: a black rounded tile slightly inside the cleared square, the mark centred in it.
  const tile = hole - 1;
  const tileXY = holeStart + MARGIN + 0.5;
  const markW = tile * 0.62;
  const scale = markW / MARK_VIEWBOX.w;
  const markX = tileXY + (tile - markW) / 2;
  const markY = tileXY + (tile - MARK_VIEWBOX.h * scale) / 2;
  const logo =
    `<rect x="${tileXY}" y="${tileXY}" width="${tile}" height="${tile}" rx="${tile * 0.22}" fill="${INK}"/>` +
    `<g transform="translate(${markX} ${markY}) scale(${scale})">` +
    `<path fill-rule="evenodd" d="${MARK_BODY}" fill="#fff"/>` +
    MARK_DOTS.map((d) => `<circle cx="${d.cx}" cy="${d.cy}" r="${d.r}" fill="${INK}"/>`).join('') +
    `</g>`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="geometricPrecision">` +
    `<rect width="${total}" height="${total}" fill="#fff"/>` +
    `<g fill="${INK}">${dots.join('')}</g>` +
    finder(0, 0) +
    finder(0, n - 7) +
    finder(n - 7, 0) +
    logo +
    `</svg>`
  );
}

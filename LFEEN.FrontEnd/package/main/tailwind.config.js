/**
 * Tailwind for the LFEEN admin — added for the executive dashboard (/d3/ceo) and new work.
 *
 * Safe next to the existing Angular Material + SCSS pages:
 *  - prefix `tw-`: no utility can collide with an existing class (flex, grid, rounded…).
 *  - preflight off: Tailwind's base reset is NOT applied, so no current page changes.
 *
 * The theme carries the LFEEN host-dashboard design values (colours, radii, shadows,
 * motion), so `tw-shadow-card`, `tw-ease-soft`, `tw-duration-hover`… mean the same thing
 * in both products.
 *
 * Metric colour: put `tw-tone-{navy|green|blue|red|amber|violet}` on an element, then use
 * `tw-text-tone`, `tw-bg-tone-soft`, `tw-shadow-icon` inside it.
 *
 * @type {import('tailwindcss').Config}
 */
const plugin = require('tailwindcss/plugin');

// Every colour is a CSS variable from src/assets/scss/d3/_palette.scss, so utilities switch
// with dark mode on their own (no `dark:` variants needed). `/25`-style opacity still works.
const v = (name) => `color-mix(in srgb, var(--d3-${name}) calc(<alpha-value> * 100%), transparent)`;
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const FAMILIES = ['slate', 'gray', 'zinc', 'neutral', 'stone', 'red', 'orange', 'amber', 'yellow', 'lime', 'green',
  'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose'];
const scale = (fam, steps = STEPS) => Object.fromEntries(steps.map((s) => [s, v(`${fam}-${s}`)]));
const PALETTE = {
  transparent: 'transparent',
  current: 'currentColor',
  inherit: 'inherit',
  white: v('ink-0'),
  black: v('ink-950'),
  // the admin pages' warm neutral (ink-900 text … ink-0 cards)
  'warm': scale('ink', [0, 25, 50, 100, 150, 200, 300, 400, 450, 500, 550, 600, 700, 800, 900, 950]),
  ...Object.fromEntries(FAMILIES.map((f) => [f, scale(f)])),
};

const TONES = {
  navy: ['gray-900', 'slate-100'],
  green: ['emerald-600', 'emerald-50'],
  blue: ['blue-600', 'blue-50'],
  red: ['red-600', 'red-50'],
  amber: ['amber-600', 'amber-50'],
  violet: ['violet-600', 'violet-50'],
};

module.exports = {
  prefix: 'tw-',
  content: ['./src/**/*.{html,ts}'],
  corePlugins: { preflight: false },
  theme: {
    colors: PALETTE,
    extend: {
      fontFamily: { cairo: ['Cairo', 'sans-serif'] },
      colors: {
        ink: v('gray-900'),
        body: v('slate-600'),
        muted: v('slate-500'),
        faint: v('slate-400'),
        line: v('slate-100'),
        'line-strong': v('slate-200'),
        divider: v('slate-100'),
        tile: v('slate-50'),
        tone: { DEFAULT: 'var(--tone)', soft: 'var(--tone-soft)' },
        // Admin site palette (warm greys) used by the redesigned admin pages: tw-text-site-ink, tw-border-site-line…
        // Palette variables like every other colour here, so they follow dark mode — never hex.
        site: {
          ink: v('ink-900'),
          sub: v('ink-600'),
          faint: v('ink-500'),
          line: v('ink-200'),
          'line-strong': v('ink-300'),
          canvas: v('ink-50'),
          soft: v('ink-100'),
        },
      },
      borderRadius: { card: '18px', tile: '14px', icon: '14px', 'icon-sm': '11px' },
      boxShadow: {
        card: '0 14px 40px rgba(15, 23, 42, 0.04)',
        'card-hover': '0 18px 44px rgba(15, 23, 42, 0.08)',
        'tile-hover': '0 10px 24px rgba(15, 23, 42, 0.06)',
        icon: 'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 6px 14px -10px var(--tone-shadow)',
        'icon-hover': 'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 10px 18px -10px var(--tone-shadow)',
      },
      backgroundImage: {
        'icon-light': 'linear-gradient(150deg, rgba(255, 255, 255, 0.85) 0%, rgba(255, 255, 255, 0) 60%)',
      },
      // Host dashboard motion (shared/styles/_motion.scss there).
      transitionTimingFunction: { soft: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      transitionDuration: { hover: '260ms', icon: '420ms', enter: '600ms' },
      keyframes: {
        enter: { from: { opacity: '0', transform: 'translateY(10px)' } },
        rise: { from: { opacity: '0', transform: 'translateY(12px)' }, to: { opacity: '1', transform: 'none' } },
        pop: { '0%': { opacity: '0', transform: 'scale(0.6)' }, '70%': { transform: 'scale(1.08)' }, '100%': { opacity: '1', transform: 'scale(1)' } },
        fade: { from: { opacity: '0' }, to: { opacity: '1' } },
      },
      animation: {
        enter: 'enter 600ms cubic-bezier(0.22, 1, 0.36, 1) backwards',
        // Stagger with an inline animation-delay.
        rise: 'rise 600ms cubic-bezier(0.22, 1, 0.36, 1) both',
        pop: 'pop 500ms cubic-bezier(0.22, 1, 0.36, 1) both',
        fade: 'fade 250ms ease both',
      },
    },
  },
  plugins: [
    plugin(({ addUtilities, addVariant }) => {
      addUtilities(
        Object.fromEntries(
          Object.entries(TONES).map(([name, [tone, soft]]) => [
            `.tone-${name}`,
            {
              '--tone': `var(--d3-${tone})`,
              '--tone-soft': `var(--d3-${soft})`,
              '--tone-shadow': `color-mix(in srgb, var(--d3-${tone}) 28%, transparent)`,
            },
          ]),
        ),
      );
      // Hover effects only with a real pointer — on touch screens :hover sticks after a tap.
      addVariant('can-hover', '@media (hover: hover) and (pointer: fine)');
    }),
  ],
};

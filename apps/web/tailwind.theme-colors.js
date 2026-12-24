/**
 * Theme-aware colours.
 *
 * Most of the site is written with dark-theme utilities (text-white, bg-gray-900,
 * text-emerald-400 …). Here those utilities resolve to CSS variables, so one class
 * reads correctly in both themes, at any opacity and in any hover/focus variant:
 *
 *   --t-*  text colours       --c-*  fills, gradients, rings       --bd-*  gray borders
 *
 * Text variables are re-scoped by the nearest background: a solid dark fill gives
 * everything inside it light text, and a cream/white surface nested in it switches
 * back to dark ink. Never add per-button text overrides; add the fill to a list below.
 *
 * The variables themselves live in src/app/theme-colors.css, generated from this file.
 * After editing here run:  npm run theme:css
 */
const colors = require('tailwindcss/colors');

const HUES = ['red', 'orange', 'amber', 'yellow', 'green', 'emerald', 'teal', 'sky', 'blue', 'indigo', 'violet', 'purple', 'pink', 'rose'];
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const PRIMARY = {
  50: '#f0fdf4', 100: '#dcfce7', 200: '#bbf7d0', 300: '#86efac', 400: '#4ade80',
  500: '#00E676', 600: '#00C853', 700: '#00A144', 800: '#008137', 900: '#00652B',
};
// Brand green for admin: 600 is the site's forest (#193F25).
const FOREST = {
  50: '#eef5f0', 100: '#dcebe0', 200: '#bfd9c6', 300: '#93bd9f', 400: '#5f9670',
  500: '#2f6b41', 600: '#193f25', 700: '#142e1b', 800: '#0f2415', 900: '#0b1b10',
};
const SURFACE = { light: '#2A2A2A', DEFAULT: '#1A1A1A', dark: '#0A0A0A' };

const rgb = (hex) => {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)).join(' ');
};

/* ---- default values (dark theme, and light text on dark fills) ---- */
const BASE = { white: '#ffffff', muted: '#B3B3B3' };
for (const s of SHADES) {
  BASE[`gray-${s}`] = colors.gray[s];
  for (const h of HUES) BASE[`${h}-${s}`] = colors[h][s];
}
for (const s of Object.keys(PRIMARY)) BASE[`primary-${s}`] = PRIMARY[s];
for (const s of Object.keys(FOREST)) BASE[`forest-${s}`] = FOREST[s];

// Fills that carry white text: one step darker where Tailwind's shade is under 4.5:1.
const FILL_BASE = {
  'amber-600': '#b45309', 'amber-700': '#92400e', 'yellow-600': '#a16207', 'yellow-700': '#854d0e',
  'emerald-600': '#047857', 'emerald-700': '#065f46', 'green-600': '#15803d', 'green-700': '#166534',
};

const block = (prefix, map) =>
  Object.fromEntries(Object.entries(map).map(([k, v]) => [`--${prefix}-${k}`, rgb(v)]));

/* ---- light theme text: every value is AA on cream (#ECD5BB) ---- */
const INK_HUE = {
  red: '#9f1d1d', rose: '#9f1239', pink: '#9d174d', orange: '#7c2d12', amber: '#7c2d12', yellow: '#713f12',
  green: '#14532d', emerald: '#14532d', teal: '#134e4a', sky: '#0c4a6e', blue: '#1e40af', indigo: '#3730a3',
  violet: '#5b21b6', purple: '#5b21b6',
};
const INK = { white: '#51372b', muted: '#5f483c' };
for (const s of [50, 100, 200, 300, 400]) INK[`gray-${s}`] = '#5f483c';
INK['gray-500'] = INK['gray-600'] = '#5f483c';
for (const s of [700, 800, 900, 950]) INK[`gray-${s}`] = colors.gray[s];
for (const h of HUES) {
  for (const s of [50, 100, 200, 300, 400, 500, 600, 700]) INK[`${h}-${s}`] = INK_HUE[h];
  for (const s of [800, 900, 950]) INK[`${h}-${s}`] = colors[h][s];
}
for (const s of Object.keys(PRIMARY)) INK[`primary-${s}`] = '#193f25';
for (const s of Object.keys(FOREST)) INK[`forest-${s}`] = FOREST[s];

/* ---- text on solid dark fills in the light theme ---- */
const ON_FILL = { white: '#ffffff', muted: '#e7e5e4', 'gray-950': '#ffffff' };
for (const s of [50, 100, 200, 300, 400, 500]) ON_FILL[`gray-${s}`] = s < 300 ? '#ffffff' : '#e7e5e4';
for (const h of HUES) {
  for (const s of [50, 100, 200]) ON_FILL[`${h}-${s}`] = colors[h][s];
  for (const s of [300, 400, 500]) ON_FILL[`${h}-${s}`] = colors[h][200];
}
for (const s of [300, 400, 500]) ON_FILL[`primary-${s}`] = PRIMARY[200];

/* ---- light theme fills ---- */
const LIGHT_FILL = {
  'gray-950': '#ecd5bb', 'gray-900': '#ecd5bb', 'gray-850': '#f4e6d4', 'gray-800': '#f4e6d4', 'gray-700': '#faf3ea', 'gray-600': '#d9c0a2',
  'surface-dark': '#ecd5bb', surface: '#f4e6d4', 'surface-light': '#faf3ea',
  'primary-400': '#2f5a3c', 'primary-500': '#193f25', 'primary-600': '#142e1b', 'primary-700': '#142e1b',
  'emerald-400': '#2f5a3c', 'emerald-500': '#193f25', 'emerald-600': '#193f25', 'emerald-700': '#142e1b', 'emerald-800': '#142e1b',
  'green-400': '#2f5a3c', 'green-500': '#193f25', 'green-600': '#193f25', 'green-700': '#142e1b',
  'teal-800': '#142e1b',
  'red-500': '#dc2626', 'rose-500': '#e11d48', 'pink-500': '#db2777', 'orange-600': '#c2410c',
  'blue-500': '#2563eb', 'blue-600': '#51372b', 'blue-700': '#3d291f', 'purple-600': '#51372b', 'purple-700': '#3d291f', 'sky-500': '#0369a1', 'sky-600': '#0369a1', 'purple-500': '#9333ea',
};
// 900/950 are dark-theme tints; on cream they become pale tints of the same hue.
for (const h of HUES) LIGHT_FILL[`${h}-900`] = LIGHT_FILL[`${h}-950`] = colors[h][200];

/* ---- dark theme inside the admin area, which is authored light ---- */
const ADMIN_DARK_TEXT = {
  'gray-950': '#ffffff', 'gray-900': '#ffffff', 'gray-800': '#f3f4f6', 'gray-700': '#e5e7eb',
  'gray-600': '#d1d5db', 'gray-500': '#b3b3b3', 'gray-400': '#a3a3a3',
};
for (const h of HUES) for (const s of [500, 600, 700, 800, 900]) ADMIN_DARK_TEXT[`${h}-${s}`] = colors[h][300];
for (const s of [500, 600, 700, 800, 900]) ADMIN_DARK_TEXT[`forest-${s}`] = PRIMARY[300];
const ADMIN_DARK_FILL = { white: '#1a1a1a', 'gray-50': '#121212', 'gray-100': '#2a2a2a', 'gray-200': '#3a3a3a', 'gray-300': '#4a4a4a' };
const ADMIN_TINT_TEXT = {};
for (const k of Object.keys(ADMIN_DARK_TEXT)) ADMIN_TINT_TEXT[k] = BASE[k];
for (const s of [400, 500]) ADMIN_TINT_TEXT[`gray-${s}`] = colors.gray[600];

/* ---- which backgrounds switch the text ---- */
const FILL_HUES = ['red', 'rose', 'pink', 'purple', 'violet', 'indigo', 'blue', 'sky', 'emerald', 'green', 'teal', 'primary', 'forest'];
const FILLS = [
  ...FILL_HUES.flatMap((h) => [500, 600, 700, 800].flatMap((s) => [`${h}-${s}`, `${h}-${s}/80`, `${h}-${s}/90`, `${h}-${s}/95`])),
  'emerald-400', 'green-400', 'primary-400',
  'orange-600', 'orange-700', 'amber-600', 'amber-700', 'amber-600/90', 'yellow-600', 'yellow-700',
  '[#193F25]', '[#142e1b]', '[#142E1B]', '[#234F30]', '[#51372B]',
  ...[45, 50, 55, 60, 70, 75, 80, 90, 95].map((o) => `black/${o}`),
];
const SURFACES = [
  'white', 'white/80', 'white/90', 'white/95', 'gray-50', 'gray-100', 'gray-200', 'gray-600', 'gray-700', 'gray-800', 'gray-900', 'gray-950',
  'gray-800/80', 'gray-900/80', 'gray-900/90', 'gray-900/95', 'gray-950/85', 'gray-950/95',
  'surface', 'surface/90', 'surface-light', 'surface-dark', 'black', '[#ECD5BB]', '[#F4E6D4]', '[#FAF3EA]', '[#FFF8F0]',
  ...HUES.flatMap((h) => [`${h}-50`, `${h}-100`, `${h}-200`]), 'forest-50', 'forest-100',
];
const TINTS = [...HUES.flatMap((h) => [`${h}-50`, `${h}-100`, `${h}-200`]), 'forest-50', 'forest-100'];

const esc = (s) => s.replace(/[^\w-]/g, (c) => `\\${c}`);
// Opacity variants (red-600/90) only occur at rest; plain fills also as hover states.
const bg = (names) =>
  names
    .flatMap((n) => {
      const rest = `.${esc(`bg-${n}`)}`;
      if (n.includes('/') && !n.startsWith('black')) return [rest];
      return [rest, `.${esc(`hover:bg-${n}`)}:hover`, `.group:hover .${esc(`group-hover:bg-${n}`)}`];
    })
    .join(',');
// Gradients written with brand hex values that also carry white text.
const HEX_GRADIENTS = ['from-[#7a5220]', 'from-[#51372B]'].map((c) => `.${esc(c)}`).join(',');
const grad = FILL_HUES.flatMap((h) => [500, 600, 700].map((s) => `.${esc(`from-${h}-${s}`)}:not(.bg-clip-text)`)).join(',');

const cls = (names) => names.map((n) => `.${esc(`bg-${n}`)}`).join(',');
const NEUTRAL_BG = cls(['white', 'white/80', 'white/90', 'white/95', 'gray-50', 'gray-100', 'gray-200']);
const PALE_BG = `${NEUTRAL_BG},${cls(TINTS)}`;

const themeBase = {
  ':root': { ...block('t', BASE), ...block('c', { ...BASE, ...FILL_BASE, surface: SURFACE.DEFAULT, 'surface-light': SURFACE.light, 'surface-dark': SURFACE.dark }), ...block('bd', Object.fromEntries(SHADES.map((s) => [`gray-${s}`, colors.gray[s]]))) },
  'html:not(.dark)': {
    ...block('t', INK),
    ...block('c', LIGHT_FILL),
    ...block('bd', { 'gray-600': '#c9ad8c', 'gray-700': '#d3ba9c', 'gray-800': '#d3ba9c', 'gray-900': '#d3ba9c' }),
  },
  [`html:not(.dark) :is(${bg(SURFACES)})`]: { ...block('t', INK), '--veil': '#51372b' },
  [`html:not(.dark) :is(${bg(FILLS)},${grad},${HEX_GRADIENTS},.btn-forest-solid)`]: { ...block('t', ON_FILL), '--veil': '#ffffff' },
  // Default text colour on a fill or surface, for children without a text-* class (zero specificity).
  [`:where(html:not(.dark)) :where(${bg(SURFACES)})`]: { color: 'var(--ink)' },
  [`:where(html:not(.dark)) :where(${bg(FILLS)})`]: { color: '#ffffff' },
  'html.dark': {
    ...block('t', { 'gray-500': '#9ca3af', 'gray-600': '#9ca3af', 'gray-700': '#6b7280' }),
    ...block('c', { 'forest-500': '#059669', 'forest-600': '#047857', 'forest-700': '#065f46' }),
  },
  // White/pale surfaces keep their dark text in the dark theme, unless they define their own
  // dark background or sit in admin,
  [`html.dark :is(${PALE_BG}):not(.admin-shell, .admin-shell *, [class*='dark:bg-'])`]: block('t', { 'gray-400': colors.gray[600], 'gray-500': colors.gray[600], 'gray-600': colors.gray[600], 'gray-700': colors.gray[700], 'emerald-600': '#047857' }),
  'html.dark .admin-shell': {
    ...block('t', ADMIN_DARK_TEXT),
    ...block('c', ADMIN_DARK_FILL),
    ...block('bd', { 'gray-100': '#2a2a2a', 'gray-200': '#333333', 'gray-300': '#4a4a4a' }),
  },
  // where white/gray surfaces themselves turn dark.
  [`html.dark .admin-shell :is(${NEUTRAL_BG})`]: block('t', ADMIN_DARK_TEXT),
  [`html.dark .admin-shell :is(${TINTS.map((n) => `.${esc(`bg-${n}`)}`).join(',')})`]: { ...block('t', ADMIN_TINT_TEXT), color: '#111827' },
};

/* ---- Tailwind theme values ---- */
const ref = (prefix, name) => `rgb(var(--${prefix}-${name}) / <alpha-value>)`;
const scale = (prefix, h, shades) => Object.fromEntries(shades.map((s) => [s, ref(prefix, `${h}-${s}`)]));
const palette = (prefix) => ({
  white: ref(prefix, 'white'),
  gray: scale(prefix, 'gray', SHADES),
  primary: scale(prefix, 'primary', Object.keys(PRIMARY)),
  forest: scale(prefix, 'forest', Object.keys(FOREST)),
  ...Object.fromEntries(HUES.map((h) => [h, scale(prefix, h, SHADES)])),
});
const text = { ...palette('t'), muted: ref('t', 'muted') };
const fill = {
  ...palette('c'),
  surface: { light: ref('c', 'surface-light'), DEFAULT: ref('c', 'surface'), dark: ref('c', 'surface-dark') },
};

module.exports = {
  PRIMARY, FOREST, SURFACE,
  extend: {
    textColor: text,
    placeholderColor: text,
    backgroundColor: fill,
    gradientColorStops: fill,
    ringColor: { primary: fill.primary, emerald: fill.emerald, forest: fill.forest },
    borderColor: { DEFAULT: 'rgb(var(--bd-gray-200))', gray: scale('bd', 'gray', SHADES), primary: fill.primary, emerald: fill.emerald, forest: fill.forest },
  },
};

if (require.main === module) {
  const css = Object.entries(themeBase)
    .map(([sel, decls]) => `${sel} {\n${Object.entries(decls).map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`)
    .join('\n\n');
  require('fs').writeFileSync(
    require('path').join(__dirname, 'src/app/theme-colors.css'),
    `/* Generated by tailwind.theme-colors.js (npm run theme:css). Do not edit by hand. */\n${css}\n`
  );
}

const plugin = require('tailwindcss/plugin');
const themeColors = require('./tailwind.theme-colors');

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      ...themeColors.extend,
      keyframes: {
        'vibes-loadbar': {
          '0%': { left: '-45%' },
          '100%': { left: '100%' },
        },
      },
      animation: {
        'vibes-loadbar': 'vibes-loadbar 1.35s ease-in-out infinite',
      },
      colors: {
        // Text, background, border and gradient uses of these follow the theme:
        // see tailwind.theme-colors.js.
        primary: themeColors.PRIMARY,
        forest: themeColors.FOREST,
        gold: {
          DEFAULT: '#B78438',
          500: '#B78438',
        },
        cream: {
          DEFAULT: '#ECD5BB',
          500: '#ECD5BB',
        },
        sand: {
          DEFAULT: '#B8A487',
          500: '#B8A487',
        },
        espresso: {
          DEFAULT: '#51372B',
          500: '#51372B',
        },
        surface: themeColors.SURFACE,
        // ~7.6:1 on #0A0A0A — WCAG 2.2 AA for normal text in dark mode
        muted: '#B3B3B3',
      },
    },
  },
  plugins: [
    plugin(({ addVariant }) => {
      // Phones held sideways, incl. iPhone Duo folded (594x368 CSS px in Safari).
      // The 560px floor keeps an open keyboard on a portrait phone from matching.
      addVariant(
        'short',
        '@media (max-height: 480px) and (min-width: 560px) and (max-width: 1023px)'
      );
      // Tablet-width but not tall: iPhone Duo unfolded in landscape (951x585-620).
      addVariant(
        'squat',
        '@media (min-height: 481px) and (max-height: 680px) and (min-width: 768px) and (max-width: 1023px)'
      );
    }),
  ],
};



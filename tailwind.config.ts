import type { Config } from 'tailwindcss';

// Hindi-first UI: the Devanagari face is self-hosted in /public/fonts (see globals.css), so the app
// renders Hindi correctly offline and on machines with no Indic fonts installed (E41).
const devanagariStack = ['"Noto Sans Devanagari"', '"Nirmala UI"', 'Mangal', 'system-ui', 'sans-serif'];

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: devanagariStack,
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      colors: {
        // Brand: a deep "call green" for actions and a construction amber for progress.
        brand: { 50: '#ecfdf3', 100: '#d1fadf', 600: '#047857', 700: '#065f46', 800: '#064e3b' },
        site: { 400: '#f59e0b', 500: '#d97706', 600: '#b45309' },
      },
      keyframes: {
        'bubble-in': { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'none' } },
        ring: { '0%,100%': { transform: 'rotate(0)' }, '20%': { transform: 'rotate(-12deg)' }, '40%': { transform: 'rotate(12deg)' } },
      },
      animation: {
        'bubble-in': 'bubble-in 180ms ease-out both',
        ring: 'ring 900ms ease-in-out infinite',
      },
    },
  },
  plugins: [],
} satisfies Config;

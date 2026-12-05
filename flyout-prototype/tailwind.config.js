// Renk adları ana frontend'le (frontend/tailwind.config.js) birebir aynı: taşınınca sınıflar değişmez.
function withOpacity(variableName) {
  return ({ opacityValue }) => {
    if (opacityValue !== undefined) {
      return `color-mix(in oklab, var(${variableName}) calc(${opacityValue} * 100%), transparent)`;
    }
    return `var(${variableName})`;
  };
}

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Manrope Variable"', 'Manrope', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        serif: ['"Instrument Serif"', 'Georgia', 'serif'],
        display: ['"Instrument Serif"', 'Georgia', 'serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
        win: ['"Segoe UI Variable Text"', '"Segoe UI Variable"', '"Segoe UI"', 'system-ui', 'sans-serif'],
      },
      borderRadius: { flyout: '8px', window: '7px' },
      colors: {
        background: withOpacity('--background'),
        foreground: withOpacity('--foreground'),
        card: { DEFAULT: withOpacity('--card'), foreground: withOpacity('--card-foreground') },
        popover: { DEFAULT: withOpacity('--popover'), foreground: withOpacity('--popover-foreground') },
        primary: { DEFAULT: withOpacity('--primary'), foreground: withOpacity('--primary-foreground') },
        secondary: { DEFAULT: withOpacity('--secondary'), foreground: withOpacity('--secondary-foreground') },
        muted: { DEFAULT: withOpacity('--muted'), foreground: withOpacity('--muted-foreground') },
        accent: { DEFAULT: withOpacity('--accent'), foreground: withOpacity('--accent-foreground') },
        destructive: { DEFAULT: withOpacity('--destructive'), foreground: withOpacity('--destructive-foreground') },
        warning: { DEFAULT: withOpacity('--warning'), foreground: withOpacity('--warning-foreground') },
        'warning-text': withOpacity('--warning-text'),
        scrim: { DEFAULT: withOpacity('--scrim'), foreground: withOpacity('--scrim-foreground') },
        success: withOpacity('--status-active'),
        border: withOpacity('--border'),
        ring: withOpacity('--ring'),
        workspace: withOpacity('--workspace'),
        frame: withOpacity('--frame'),
        'frame-border': withOpacity('--frame-border'),
        flyout: withOpacity('--flyout'),
        'flyout-card': withOpacity('--flyout-card'),
      },
    },
  },
  plugins: [],
};

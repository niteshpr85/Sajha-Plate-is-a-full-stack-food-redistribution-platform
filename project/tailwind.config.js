/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        forest: {
          50: '#f0f7f3',
          100: '#dcebe2',
          200: '#bcd8c8',
          300: '#8fbfa6',
          400: '#47745b',
          500: '#3d7f60',
          600: '#2c6549',
          700: '#23503b',
          800: '#1c4031',
          900: '#163328',
          950: '#0b1f17',
        },
        cream: {
          50: '#fdfbf6',
          100: '#faf4e8',
          200: '#f4e9d0',
          300: '#ecd9b0',
          400: '#e0c388',
        },
        amber: {
          400: '#f0a859',
          500: '#e8902e',
          600: '#cf7418',
          700: '#b45309',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        serif: ['Fraunces', 'Georgia', 'serif'],
      },
      boxShadow: {
        soft: '0 2px 12px -2px rgba(35, 80, 59, 0.08)',
        card: '0 4px 24px -6px rgba(35, 80, 59, 0.12)',
      },
    },
  },
  plugins: [],
};

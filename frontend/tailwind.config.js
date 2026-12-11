/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,jsx,ts,tsx}'],
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#1E3F3B',
          hover: '#16312E',
          active: '#0F2421',
          light: '#E6EEEC',
        },
        accent: {
          DEFAULT: '#C45A2C',
        },
        ink: {
          DEFAULT: '#1A201E',
          secondary: '#5C6460',
          disabled: '#9CA39E',
        },
        canvas: '#F8F6F1',
        paper: '#FFFDF9',
        line: '#E5DFD3',
        sidebar: {
          DEFAULT: '#F2EFE7',
          hover: '#E8E3D8',
          active: '#1E3F3B',
          text: '#5C6460',
        },
      },
      fontFamily: {
        serif: ['"Noto Serif SC"', '"Source Han Serif SC"', '"Songti SC"', '"STSong"', 'Georgia', 'serif'],
        sans: ['-apple-system', 'BlinkMacSystemFont', '"PingFang SC"', '"Hiragino Sans GB"', '"Microsoft YaHei"', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"IBM Plex Mono"', 'ui-monospace', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(26, 32, 30, 0.04), 0 4px 12px rgba(26, 32, 30, 0.03)',
        'card-hover': '0 6px 20px rgba(26, 32, 30, 0.07), 0 2px 6px rgba(26, 32, 30, 0.04)',
        pop: '0 8px 24px rgba(26, 32, 30, 0.08)',
        modal: '0 20px 50px rgba(26, 32, 30, 0.12)',
      },
      borderRadius: {
        card: '12px',
        control: '8px',
      },
    },
  },
  plugins: [],
};

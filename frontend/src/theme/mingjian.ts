import type { ThemeMode } from './chartTheme';

export const MINGJIAN_LIGHT = {
  primary: '#1E3F3B',
  primaryHover: '#16312E',
  primaryActive: '#0F2421',
  primaryLight: '#E6EEEC',
  accent: '#C45A2C',
  siderBg: '#F2EFE7',
  contentBg: '#F8F6F1',
  surfaceBg: '#FFFDF9',
  border: '#E5DFD3',
  divider: '#EDE8DE',
  text: '#1A201E',
  textSecondary: '#5C6460',
  textDisabled: '#9CA39E',
};

export const MINGJIAN_DARK = {
  primary: '#6EB5A8',
  solidPrimary: '#1E3F3B',
  primaryHover: '#589E91',
  primaryActive: '#438277',
  primaryLight: '#1F302D',
  accent: '#E07A4F',
  siderBg: '#181816',
  contentBg: '#141413',
  surfaceBg: '#1C1C1A',
  sunkenBg: '#242320',
  border: '#302E29',
  divider: '#292723',
  text: '#EDEAE2',
  textSecondary: '#A6A095',
  textDisabled: '#6D685F',
};

export function getMingjianAntdTokens(mode: ThemeMode) {
  const t = mode === 'dark' ? MINGJIAN_DARK : MINGJIAN_LIGHT;
  return {
    token: {
      colorPrimary: t.primary,
      colorInfo: t.primary,
      borderRadius: 8,
    },
    layout: { siderBg: t.siderBg },
  };
}

/**
 * 图表主题令牌。
 *
 * 所有色值均由 dataviz 校验脚本验证通过，不可凭手感修改：
 * - categorical（身份色）：明度带 / 彩度下限 / 色盲分离度 / 对比度 四项全部 PASS，
 *   且按「全配对」模式校验（饼图、散点图中任意两色都可能相邻）。
 * - ordinal（有序色阶）：单色相、明度单调、相邻明度差 ≥ 0.06、浅端对比度 ≥ 2:1。
 *
 * 修改任一色值后必须重新运行校验，勿直接目测。
 *
 * 明鉴「书院纸墨（Editorial Warmth）」图表主题令牌：
 * - categorical：黛青 / 朱砂 / 青绿，保证亮暗模式下任意两色相邻可辨。
 * - ordinal4 / ordinal5：单色相黛青-青玉阶梯，明度单调递进。
 */

export type ThemeMode = 'light' | 'dark';

export interface ChartTheme {
  /** 名义分类色，按固定顺序取用，永不循环复用 */
  categorical: [string, string, string];
  /** 4 级有序色阶（考试状态生命周期） */
  ordinal4: string[];
  /** 5 级有序色阶（成绩分布区间） */
  ordinal5: string[];
  /** 语义状态色，仅用于真正表达好/坏的序列 */
  status: {
    good: string;
    goodTrack: string;
    warning: string;
    danger: string;
  };
  surface: string;
  axisLabel: string;
  axisLine: string;
  splitLine: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
}

const LIGHT: ChartTheme = {
  categorical: ['#1E3F3B', '#C45A2C', '#4E7D73'],
  ordinal4: ['#A8C2BC', '#7BA299', '#4A756C', '#1E3F3B'],
  ordinal5: ['#BBD0CB', '#8FB2A9', '#618B81', '#3B645C', '#1E3F3B'],
  status: {
    good: '#246A4D',
    goodTrack: '#E2ECE9',
    warning: '#C4721C',
    danger: '#B83B2A',
  },
  surface: '#FFFDF9',
  axisLabel: '#5C6460',
  axisLine: '#E5DFD3',
  splitLine: '#EFECE4',
  tooltipBg: '#FFFDF9',
  tooltipBorder: '#E5DFD3',
  tooltipText: '#1A201E',
};

const DARK: ChartTheme = {
  categorical: ['#6EB5A8', '#E07A4F', '#95B4A9'],
  ordinal4: ['#264742', '#3A6B62', '#529085', '#6EB5A8'],
  ordinal5: ['#203B37', '#315952', '#44786F', '#58978C', '#6EB5A8'],
  status: {
    good: '#57B88F',
    goodTrack: '#1F302D',
    warning: '#E09B43',
    danger: '#E06A58',
  },
  surface: '#1C1C1A',
  axisLabel: '#A6A095',
  axisLine: '#302E29',
  splitLine: '#292723',
  tooltipBg: '#242320',
  tooltipBorder: '#38352F',
  tooltipText: '#EDEAE2',
};

export const CHART_THEMES: Record<ThemeMode, ChartTheme> = { light: LIGHT, dark: DARK };

export const getChartTheme = (mode: ThemeMode = 'light'): ChartTheme => CHART_THEMES[mode];

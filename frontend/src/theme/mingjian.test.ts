import { describe, expect, it } from 'vitest';
import { MINGJIAN_LIGHT, MINGJIAN_DARK, getMingjianAntdTokens } from './mingjian';
import { getChartTheme } from './chartTheme';

describe('mingjian editorial warmth tokens', () => {
  it('亮色使用宣纸黛青色系', () => {
    expect(MINGJIAN_LIGHT.primary).toBe('#1E3F3B');
    expect(MINGJIAN_LIGHT.accent).toBe('#C45A2C');
    expect(MINGJIAN_LIGHT.siderBg).toBe('#F2EFE7');
    expect(MINGJIAN_LIGHT.contentBg).toBe('#F8F6F1');
    expect(MINGJIAN_LIGHT.surfaceBg).toBe('#FFFDF9');
    expect(MINGJIAN_LIGHT.border).toBe('#E5DFD3');
  });

  it('暗色使用黑曜研墨色系', () => {
    expect(MINGJIAN_DARK.primary).toBe('#6EB5A8');
    expect(MINGJIAN_DARK.solidPrimary).toBe('#1E3F3B');
    expect(MINGJIAN_DARK.accent).toBe('#E07A4F');
    expect(MINGJIAN_DARK.siderBg).toBe('#181816');
    expect(MINGJIAN_DARK.contentBg).toBe('#141413');
    expect(MINGJIAN_DARK.surfaceBg).toBe('#1C1C1A');
  });

  it('产出对应明暗模式的 Antd tokens', () => {
    const light = getMingjianAntdTokens('light');
    const dark = getMingjianAntdTokens('dark');
    expect(light.token.colorPrimary).toBe('#1E3F3B');
    expect(light.layout.siderBg).toBe('#F2EFE7');
    expect(dark.token.colorPrimary).toBe('#6EB5A8');
    expect(dark.layout.siderBg).toBe('#181816');
  });

  it('图表主题同步使用书院纸墨色板且不含旧冷灰蓝底色', () => {
    const lightChart = getChartTheme('light');
    const darkChart = getChartTheme('dark');
    expect(lightChart.categorical[0]).toBe('#1E3F3B');
    expect(lightChart.categorical[1]).toBe('#C45A2C');
    expect(lightChart.surface).toBe('#FFFDF9');
    expect(darkChart.categorical[0]).toBe('#6EB5A8');
    expect(darkChart.categorical[1]).toBe('#E07A4F');
    expect(darkChart.surface).toBe('#1C1C1A');
  });
});

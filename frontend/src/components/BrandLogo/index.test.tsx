import { render, screen } from '@testing-library/react';
import BrandLogo from './index';

describe('BrandLogo', () => {
  it('渲染 SVG 图形', () => {
    render(<BrandLogo />);
    expect(document.querySelector('.brand-logo svg')).toBeTruthy();
  });

  it('showName 时显示明鉴名称', () => {
    render(<BrandLogo showName />);
    expect(screen.getByText('明鉴')).toBeTruthy();
  });

  it('不传 showName 时不显示名称', () => {
    render(<BrandLogo />);
    expect(screen.queryByText('明鉴')).toBeNull();
  });

  it('使用书院纸墨黛青渐变与暖金点缀', () => {
    render(<BrandLogo />);
    const stops = Array.from(document.querySelectorAll('#brand-logo-bg stop')).map((s) =>
      s.getAttribute('stop-color')
    );
    expect(stops).toEqual(['#1E3F3B', '#122825']);
    const accentPath = document.querySelector('.brand-logo svg > path');
    expect(accentPath?.getAttribute('stroke')).toBe('#E5A97C');
  });
});

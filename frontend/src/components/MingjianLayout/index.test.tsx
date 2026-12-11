import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MingjianLayout from './index';
import useAuthStore from '../../store/auth';

describe('MingjianLayout', () => {
  beforeEach(() => {
    useAuthStore.setState({
      user: {
        id: 1,
        username: 't',
        role: 'admin',
        name: 'T',
        is_active: true,
        created_at: '2026-01-01',
      },
    });
  });

  it('显示品牌与分组导航', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route element={<MingjianLayout />}>
            <Route path="/dashboard" element={<div>page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('明鉴')).toBeTruthy();
    expect(screen.getByText('考试运行')).toBeTruthy();
  });

  it('渲染书院印章副标题并响应主题侧栏底色', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route element={<MingjianLayout />}>
            <Route path="/dashboard" element={<div>page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('EXAM & GRADING')).toBeTruthy();
    const sider = document.querySelector('.mj-sider') as HTMLElement | null;
    expect(sider?.style.background).toBe('rgb(242, 239, 231)');
  });

  it('窄屏断点下侧边栏可折叠为抽屉触发器，不挤占主内容区', () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('991'),
      media: query,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      render(
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route element={<MingjianLayout />}>
              <Route path="/dashboard" element={<div>page</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
      expect(document.querySelector('.mj-sider.ant-layout-sider-collapsed')).toBeTruthy();
      expect(document.querySelector('.ant-layout-sider-zero-width-trigger')).toBeTruthy();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});

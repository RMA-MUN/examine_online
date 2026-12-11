import type { Mock } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Login from './index';
import { login } from '../../api/auth';
import useThemeStore from '../../store/theme';

vi.mock('../../api/auth', () => ({ login: vi.fn() }));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => vi.fn() };
});

vi.mock('../../store/auth', () => ({ default: () => ({ setToken: vi.fn() }) }));

const mockLogin = login as Mock;

describe('Login', () => {
  beforeEach(() => {
    mockLogin.mockResolvedValue({ data: { access_token: 'token' } });
    useThemeStore.getState().setMode('light');
  });

  it('渲染明鉴品牌区与表单', () => {
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );
    expect(screen.getByText('明鉴')).toBeTruthy();
    expect(screen.getByText('在线考试与阅卷系统')).toBeTruthy();
    expect(screen.getByPlaceholderText('请输入用户名')).toBeTruthy();
    expect(screen.getByPlaceholderText('请输入密码')).toBeTruthy();
    expect(screen.getByRole('button', { name: (name) => name.replace(/\s+/g, '') === '登录' })).toBeTruthy();
  });

  it('支持在登录页切换明暗主题并展示书院眉标', () => {
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );
    expect(screen.getByText('SIGN IN · PORTAL')).toBeInTheDocument();
    const toggleBtn = screen.getByRole('button', { name: /切换到暗色模式|切换到亮色模式/ });
    expect(toggleBtn).toBeInTheDocument();
    fireEvent.click(toggleBtn);
    expect(useThemeStore.getState().mode).toBe('dark');
  });
});

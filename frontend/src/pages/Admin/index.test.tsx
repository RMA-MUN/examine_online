import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import Admin from './index';
import axios from '../../api/axios';
import * as usersApi from '../../api/users';
import * as classesApi from '../../api/classes';

beforeEach(() => {
  vi.spyOn(usersApi, 'getUsers').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
  vi.spyOn(classesApi, 'getClasses').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
  vi.spyOn(axios, 'get').mockImplementation((url: string) => {
    if (url === '/api/admin/params') {
      return Promise.resolve({
        code: 200,
        message: 'success',
        data: {
          'default.duration': '100',
          'default.pass_score': '65',
          'default.save_interval': '20',
          'default.max_switch': '4',
          'switch.show_objective_score': 'true',
          'switch.show_answer': 'false',
          'switch.auto_objective': 'true',
          'switch.ai_assist': 'false',
        },
      }) as never;
    }
    return Promise.resolve({
      code: 200,
      message: 'success',
      data: { items: [], total: 0, page: 1, page_size: 10 },
    }) as never;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

test('考试参数页签仅展示 8 个系统参数且保存时只提交白名单 8 个 key', async () => {
  const putSpy = vi.spyOn(axios, 'put').mockResolvedValue({
    code: 200,
    message: 'success',
    data: {},
  } as never);

  render(
    <MemoryRouter>
      <App>
        <Admin />
      </App>
    </MemoryRouter>
  );

  fireEvent.click(screen.getByRole('tab', { name: '考试参数' }));

  expect(await screen.findByLabelText('默认考试时长（分钟）')).toHaveValue('100');
  expect(screen.getByLabelText('默认及格线（分）')).toHaveValue('65');
  expect(screen.getByLabelText('自动保存间隔（秒）')).toHaveValue('20');
  expect(screen.getByLabelText('最大允许切屏次数（超出自动标记异常）')).toHaveValue('4');

  expect(screen.queryByText(/断线宽限时间/)).not.toBeInTheDocument();
  expect(screen.queryByText(/二次审核/)).not.toBeInTheDocument();
  expect(screen.queryByText(/成绩申诉/)).not.toBeInTheDocument();

  const switches = screen.getAllByRole('switch');
  expect(switches).toHaveLength(4);
  expect(screen.getByRole('switch', { name: '交卷后立即公布成绩' })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('switch', { name: '交卷后显示参考答案' })).toHaveAttribute('aria-checked', 'false');
  expect(screen.getByRole('switch', { name: '客观题自动判分' })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('switch', { name: '主观题机器预判（辅助）' })).toHaveAttribute('aria-checked', 'false');

  fireEvent.click(screen.getByRole('switch', { name: '交卷后显示参考答案' }));
  fireEvent.click(screen.getByRole('button', { name: '保存参数' }));

  await waitFor(() =>
    expect(putSpy).toHaveBeenCalledWith('/api/admin/params', {
      items: {
        'default.duration': '100',
        'default.pass_score': '65',
        'default.save_interval': '20',
        'default.max_switch': '4',
        'switch.show_objective_score': 'true',
        'switch.show_answer': 'true',
        'switch.auto_objective': 'true',
        'switch.ai_assist': 'false',
      },
    })
  );
});

import type { Mock } from 'vitest';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import CourseManage from './index';
import useAuthStore from '../../../store/auth';
import { createCourse, deleteCourse, getCourses, updateCourse } from '../../../api/courses';
import { getUsers } from '../../../api/users';

vi.mock('../../../api/courses', () => ({
  getCourses: vi.fn(),
  createCourse: vi.fn(),
  updateCourse: vi.fn(),
  deleteCourse: vi.fn(),
}));

vi.mock('../../../api/users', () => ({
  getUsers: vi.fn(),
}));

const mockGetCourses = getCourses as Mock;
const mockCreateCourse = createCourse as Mock;
const mockUpdateCourse = updateCourse as Mock;
const mockDeleteCourse = deleteCourse as Mock;
const mockGetUsers = getUsers as Mock;

const renderPage = () =>
  render(
    <App>
      <CourseManage />
    </App>
  );

describe('CourseManage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCourses.mockResolvedValue({
      code: 200,
      message: 'success',
      data: {
        items: [
          {
            id: 1,
            name: '数据结构',
            description: '核心基础课',
            teacher_id: 2,
            teacher_name: '李老师',
            created_at: '2026-08-01T10:00:00',
          },
        ],
        total: 1,
        page: 1,
        page_size: 10,
      },
    });
    mockGetUsers.mockResolvedValue({
      code: 200,
      message: 'success',
      data: {
        items: [
          {
            id: 2,
            username: 'teacher1',
            name: '李老师',
            role: 'teacher',
            is_active: true,
            created_at: '2026-08-01T09:00:00',
          },
        ],
        total: 1,
        page: 1,
        page_size: 100,
      },
    });
    mockCreateCourse.mockResolvedValue({ code: 200, message: 'success', data: {} });
    mockUpdateCourse.mockResolvedValue({ code: 200, message: 'success', data: {} });
    mockDeleteCourse.mockResolvedValue({ code: 200, message: 'success', data: null });
  });

  it('管理员看到归属教师列，新建时必填归属教师，编辑时不阻塞提交', async () => {
    useAuthStore.setState({
      user: {
        id: 99,
        username: 'admin',
        name: '管理员',
        role: 'admin',
        is_active: true,
        created_at: '2026-08-01T08:00:00',
      },
    });

    renderPage();

    expect(await screen.findByText('李老师')).toBeInTheDocument();
    expect(screen.getByText('归属教师')).toBeInTheDocument();
    expect(mockGetUsers).toHaveBeenCalledWith({ role: 'teacher', page: 1, page_size: 100 });

    // 打开新建课程弹窗，应存在归属教师必填项，未选时阻止创建
    fireEvent.click(screen.getByRole('button', { name: /新建课程/ }));
    const createDialog = await screen.findByRole('dialog');
    expect(within(createDialog).getByLabelText('归属教师')).toBeInTheDocument();

    fireEvent.change(within(createDialog).getByPlaceholderText('请输入课程名称'), {
      target: { value: '计算机网络' },
    });
    fireEvent.click(within(createDialog).getByRole('button', { name: /确\s*定|OK/i }));

    expect(await screen.findByText('请选择归属教师')).toBeInTheDocument();
    expect(mockCreateCourse).not.toHaveBeenCalled();

    // 选择归属教师并提交
    fireEvent.mouseDown(createDialog.querySelector('.ant-select') as HTMLElement);
    fireEvent.click(await screen.findByTitle('李老师（teacher1）'));
    fireEvent.click(within(createDialog).getByRole('button', { name: /确\s*定|OK/i }));

    await waitFor(() => {
      expect(mockCreateCourse).toHaveBeenCalledWith({
        name: '计算机网络',
        description: undefined,
        teacher_id: 2,
      });
    });

    // 打开编辑弹窗：不显示归属教师字段且可直接保存更新
    fireEvent.click(screen.getByRole('button', { name: /编\s*辑/ }));
    const editDialog = await screen.findByRole('dialog');
    expect(within(editDialog).getByText('编辑课程')).toBeInTheDocument();
    expect(within(editDialog).queryByLabelText('归属教师')).not.toBeInTheDocument();

    fireEvent.change(within(editDialog).getByPlaceholderText('请输入课程名称'), {
      target: { value: '数据结构（修订）' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: /确\s*定|OK/i }));

    await waitFor(() => {
      expect(mockUpdateCourse).toHaveBeenCalledWith(1, {
        name: '数据结构（修订）',
        description: '核心基础课',
      });
    });
  });

  it('教师不请求教师列表也不显示归属教师列与选择框', async () => {
    useAuthStore.setState({
      user: {
        id: 2,
        username: 'teacher1',
        name: '李老师',
        role: 'teacher',
        is_active: true,
        created_at: '2026-08-01T08:00:00',
      },
    });

    renderPage();

    expect(await screen.findByText('数据结构')).toBeInTheDocument();
    expect(mockGetUsers).not.toHaveBeenCalled();
    expect(screen.queryByText('归属教师')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /新建课程/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('新建课程')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('归属教师')).not.toBeInTheDocument();
  });

  it('后端返回 detail 错误时优先提示 detail', async () => {
    useAuthStore.setState({
      user: {
        id: 2,
        username: 'teacher1',
        name: '李老师',
        role: 'teacher',
        is_active: true,
        created_at: '2026-08-01T08:00:00',
      },
    });
    mockCreateCourse.mockRejectedValueOnce({
      response: { data: { detail: '课程名称已存在' } },
    });

    renderPage();

    await screen.findByText('数据结构');
    fireEvent.click(screen.getByRole('button', { name: /新建课程/ }));
    fireEvent.change(screen.getByPlaceholderText('请输入课程名称'), {
      target: { value: '重复课程' },
    });
    fireEvent.click(screen.getByRole('button', { name: /确\s*定|OK/i }));

    expect(await screen.findByText('课程名称已存在')).toBeInTheDocument();
  });
});

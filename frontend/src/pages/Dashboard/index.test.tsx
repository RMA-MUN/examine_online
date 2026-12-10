import type { Mock, MockedFunction } from 'vitest';
import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Dashboard from './index';
import { exportScores, getDashboard, getScoreExportOptions } from '../../api/statistics';
import { getEffectiveParams } from '../../api/params';
import { downloadDashboardFile } from '../../utils/dashboardExport';
import type { ApiResponse } from '../../types/api';
import type {
  AdminDashboardData,
  StudentDashboardData,
  TeacherDashboardData,
} from '../../types/dashboard';

vi.mock('../../api/statistics', () => ({
  getDashboard: vi.fn(),
  exportScores: vi.fn(),
  getScoreExportOptions: vi.fn(),
}));

vi.mock('../../api/params', () => ({
  getEffectiveParams: vi.fn().mockResolvedValue({
    data: {
      'default.duration': '90',
      'default.pass_score': '50',
      'default.max_switch': '2',
      'default.save_interval': '15',
      'switch.show_objective_score': 'true',
      'switch.show_answer': 'false',
      'switch.auto_objective': 'true',
      'switch.ai_assist': 'true',
    },
  }),
}));

vi.mock('../../utils/dashboardExport', () => ({
  downloadDashboardFile: vi.fn(),
}));

vi.mock('../../components/EChart', () => ({
  __esModule: true,
  default: ({ ariaLabel }: { ariaLabel: string }) => (
    <div role="img" aria-label={ariaLabel} />
  ),
}));

const { mockNavigate } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

const mockGetDashboard = getDashboard as Mock;
const mockDownloadDashboardFile = downloadDashboardFile as Mock;
const mockExportScores = exportScores as Mock;
const mockGetScoreExportOptions = getScoreExportOptions as Mock;
const mockGetEffectiveParams = getEffectiveParams as Mock;

const studentData: StudentDashboardData = {
  role: 'student',
  stats: { available_exams: 2, my_exam_count: 5, avg_score: 82.5, pass_rate: 80 },
  upcoming_exams: [
    { id: 1, title: '期中考试', start_time: '2026-08-10 09:00:00', duration: 90 },
  ],
  recent_records: [
    {
      id: 1,
      exam_id: 1,
      exam_title: '期末考试',
      score: 88,
      pass_score: 60,
      status: 'graded',
      submit_time: '2026-07-01 11:00:00',
    },
  ],
};

const teacherData: TeacherDashboardData = {
  role: 'teacher',
  stats: { published_exams: 2, pending_grading_count: 3, course_count: 1, total_records: 8 },
  pending_grading: [{ exam_id: 2, exam_title: '数据结构', pending_count: 3 }],
  recent_exams: [
    { id: 2, title: '数据结构', status: 'published', start_time: '2026-08-08 09:00:00' },
  ],
};

const adminData: AdminDashboardData = {
  role: 'admin',
  stats: { student_count: 4, teacher_count: 2, admin_count: 1, exam_count: 3 },
  role_distribution: [
    { role: 'student', count: 4 },
    { role: 'teacher', count: 2 },
    { role: 'admin', count: 1 },
  ],
  recent_users: [],
  exam_status_distribution: [{ status: 'finished', count: 1 }],
  exams_per_course: [{ course_name: '计算机网络', count: 1 }],
  exam_avg_scores: [{ exam_id: 1, exam_title: '期中考试', avg_score: 75.5 }],
  exam_pass_rates: [{ exam_id: 1, exam_title: '期中考试', pass_rate: 50 }],
  score_distribution: [
    { label: '0-59', count: 0 },
    { label: '60-69', count: 0 },
    { label: '70-79', count: 0 },
    { label: '80-89', count: 1 },
    { label: '90-100', count: 0 },
  ],
  exam_participation: [{ exam_id: 1, exam_title: '期中考试', count: 1 }],
  pending_grading_by_exam: [{ exam_id: 1, exam_title: '期中考试', pending_count: 1 }],
  switch_counts_by_exam: [{ exam_id: 1, exam_title: '期中考试', switch_count: 3 }],
  class_student_distribution: [{ class_name: '计科2401班', count: 4 }],
};

const renderDashboard = (data: StudentDashboardData | TeacherDashboardData | AdminDashboardData) => {
  mockGetDashboard.mockResolvedValue({ data } as ApiResponse<typeof data>);
  return render(
    <App>
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </App>
  );
};

describe('Dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetEffectiveParams.mockResolvedValue({
      data: {
        'default.duration': '90',
        'default.pass_score': '50',
        'default.max_switch': '2',
        'default.save_interval': '15',
        'switch.show_objective_score': 'true',
        'switch.show_answer': 'false',
        'switch.auto_objective': 'true',
        'switch.ai_assist': 'true',
      },
    });
    mockGetScoreExportOptions.mockResolvedValue({
      data: {
        classes: [{ id: 1, name: '计科2401班' }],
        courses: [{ id: 2, name: '数学' }],
      },
    });
  });

  it.each([
    [studentData, ['最近成绩与及格线图表', '考试通过率图表']],
    [teacherData, ['待批改题目数量图表', '最近考试时间线图表']],
    [
      adminData,
      [
        '用户角色分布图表',
        '考试状态分布图表',
        '各课程考试数量图表',
        '各考试平均分图表',
        '各考试及格率图表',
        '成绩分布图表',
        '各考试参与人数图表',
        '各考试待批改量图表',
        '各考试切屏次数图表',
        '班级学生分布图表',
      ],
    ],
  ] as const)('renders only the charts for the current role', async (data, labels) => {
    renderDashboard(data);

    expect(await screen.findByRole('img', { name: labels[0] })).toBeInTheDocument();
    labels.forEach((label) => expect(screen.getByRole('img', { name: label })).toBeInTheDocument());
    const chartLabels = [
      '最近成绩与及格线图表',
      '考试通过率图表',
      '待批改题目数量图表',
      '最近考试时间线图表',
      '用户角色分布图表',
      '考试状态分布图表',
      '各课程考试数量图表',
      '各考试平均分图表',
      '各考试及格率图表',
      '成绩分布图表',
      '各考试参与人数图表',
      '各考试待批改量图表',
      '各考试切屏次数图表',
      '班级学生分布图表',
    ];
    expect(
      chartLabels.filter((label) => screen.queryByRole('img', { name: label }))
    ).toHaveLength(labels.length);
  });

  it('uses EmptyState instead of chart canvases when role datasets are empty', async () => {
    renderDashboard({ ...teacherData, pending_grading: [], recent_exams: [] });

    expect(await screen.findAllByText('没有待批改题目')).not.toHaveLength(0);
    expect(screen.getAllByText('还没有考试')).not.toHaveLength(0);
    expect(screen.queryByRole('img', { name: '待批改题目数量图表' })).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: '最近考试时间线图表' })).not.toBeInTheDocument();
  });

  it('opens the score export modal and downloads filtered data for teacher', async () => {
    mockExportScores.mockResolvedValue({ data: new Blob(['xlsx']), headers: {} });
    renderDashboard(teacherData);

    fireEvent.click(await screen.findByRole('button', { name: /成绩明细导出/ }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getAllByText('请选择班级')[0].closest('.ant-select-content') as Element);
    fireEvent.click(await screen.findByTitle('计科2401班'));
    fireEvent.mouseDown(screen.getAllByText('请选择科目')[0].closest('.ant-select-content') as Element);
    fireEvent.click(await screen.findByTitle('数学'));
    fireEvent.click(screen.getByRole('button', { name: /^导\s*出$/ }));

    await waitFor(() =>
      expect(mockExportScores).toHaveBeenCalledWith(1, 2)
    );
    await waitFor(() =>
      expect(mockDownloadDashboardFile).toHaveBeenCalledWith(
        { data: new Blob(['xlsx']), headers: {} },
        '成绩明细.xlsx'
      )
    );
  });

  it('hides the score export entry for students', async () => {
    renderDashboard(studentData);

    await screen.findByRole('button', { name: /去参加/ });

    expect(screen.queryByRole('button', { name: /成绩明细导出/ })).not.toBeInTheDocument();
  });

  it('shows an error when score export fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockExportScores.mockRejectedValue(new Error('network error'));
    renderDashboard(teacherData);

    fireEvent.click(await screen.findByRole('button', { name: /成绩明细导出/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^导\s*出$/ }));

    expect(await screen.findByText('导出成绩明细失败')).toBeInTheDocument();
    error.mockRestore();
  });

  it('shows an error when score export options fail to load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockGetScoreExportOptions.mockRejectedValue(new Error('network error'));
    renderDashboard(teacherData);

    fireEvent.click(await screen.findByRole('button', { name: /成绩明细导出/ }));

    expect(await screen.findByText('获取导出选项失败')).toBeInTheDocument();
    error.mockRestore();
  });

  it('教师渲染 4 张 KPI 与 5 个功能模组', async () => {
    renderDashboard(teacherData);
    expect(await screen.findByTestId('kpi-running')).toBeInTheDocument();
    expect(screen.getAllByTestId(/module-/)).toHaveLength(5);
    expect(screen.getByText('5 个模块 · 桌面网页端')).toBeInTheDocument();
    expect(screen.queryByTestId('module-admin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('module-my-records')).not.toBeInTheDocument();
  });

  it('管理员渲染 4 张 KPI 与 6 个功能模组', async () => {
    renderDashboard(adminData);
    expect(await screen.findByTestId('kpi-running')).toBeInTheDocument();
    expect(screen.getAllByTestId(/module-/)).toHaveLength(6);
    expect(screen.getByText('6 个模块 · 桌面网页端')).toBeInTheDocument();
    expect(screen.getByTestId('module-admin')).toBeInTheDocument();
    expect(screen.queryByTestId('module-my-records')).not.toBeInTheDocument();
  });

  it('学生只看到学生模块，没有新建考试和全局 KPI', async () => {
    renderDashboard(studentData);
    await screen.findByRole('img', { name: '最近成绩与及格线图表' });
    expect(screen.getAllByTestId(/module-/)).toHaveLength(2);
    expect(screen.getByText('2 个模块 · 桌面网页端')).toBeInTheDocument();
    expect(screen.getByTestId('module-student-exam')).toBeInTheDocument();
    expect(screen.getByTestId('module-my-records')).toBeInTheDocument();
    expect(screen.queryByTestId('module-admin')).not.toBeInTheDocument();
    expect(screen.queryByTestId('module-teacher-grading')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /新建考试/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /成绩明细导出/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('kpi-running')).not.toBeInTheDocument();
    expect(screen.queryByText('进行中的考试')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('module-my-records'));
    expect(mockNavigate).toHaveBeenCalledWith('/my-records');
  });

  it('总览表格渲染接口真实数据而非演示数据', async () => {
    renderDashboard({
      ...teacherData,
      online: 12,
      peak: 20,
      pending: 7,
      eta: 0.5,
      alerts: 1,
      running_exams: [
        {
          id: 9, title: '真实考试', status: 'ongoing', online: 5, total: 10,
          start_time: '2026-09-15 09:00:00', end_time: '2026-09-15 11:00:00',
          total_score: 100, question_count: 20, classes: ['计科2401班'], progress: 50,
        },
      ],
      grading_progress: [{ exam_id: 9, exam_title: '真实考试', done: 3, total: 10, percent: 30 }],
      feed: [{ level: 'warn', title: '真实动态', meta: '真实考试 · 刚才' }],
    });

    expect((await screen.findAllByText('真实考试')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('20 题 · 100 分')).toBeInTheDocument();
    expect(screen.getByText('计科2401班')).toBeInTheDocument();
    expect(screen.getByText('真实动态')).toBeInTheDocument();
    expect(screen.queryByText('《数据结构与算法》期中考试')).not.toBeInTheDocument();
    expect(screen.queryByText(/12,480/)).not.toBeInTheDocument();
  });

  it('总览无数据时展示空态而非演示数据', async () => {
    renderDashboard({ ...teacherData, running_exams: [], grading_progress: [], feed: [] });

    expect(await screen.findByText('暂无进行中的考试')).toBeInTheDocument();
    expect(screen.getByText('暂无阅卷进度')).toBeInTheDocument();
    expect(screen.getByText('暂无动态')).toBeInTheDocument();
  });

  it('学生点击或键盘触发最近成绩项时跳转到我的成绩详情', async () => {
    renderDashboard(studentData);

    const recordItem = (await screen.findByText('期末考试')).closest('.dashboard-list-item') as HTMLElement;
    expect(recordItem).toHaveAttribute('role', 'button');
    expect(recordItem).toHaveAttribute('tabindex', '0');

    fireEvent.click(recordItem);
    expect(mockNavigate).toHaveBeenCalledWith('/my-records', { state: { recordId: 1 } });

    mockNavigate.mockClear();
    fireEvent.keyDown(recordItem, { key: 'Enter' });
    expect(mockNavigate).toHaveBeenCalledWith('/my-records', { state: { recordId: 1 } });

    mockNavigate.mockClear();
    fireEvent.keyDown(recordItem, { key: ' ' });
    expect(mockNavigate).toHaveBeenCalledWith('/my-records', { state: { recordId: 1 } });
  });

  it('新建考试弹窗回填系统默认参数并透传 pass_score 与 max_switch', async () => {
    renderDashboard(teacherData);

    fireEvent.click(await screen.findByRole('button', { name: /新建考试/ }));

    await waitFor(() => {
      expect(screen.getByLabelText('考试时长（分钟）')).toHaveValue('90');
      expect(screen.getByLabelText('试卷总分')).toHaveValue('100');
      expect(screen.getByLabelText('及格分')).toHaveValue('50');
      expect(screen.getByLabelText('最大切屏次数')).toHaveValue('2');
    });

    fireEvent.change(screen.getByLabelText('考试名称'), { target: { value: '编译原理期末考' } });
    fireEvent.click(screen.getByRole('button', { name: /创建并组卷/ }));

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/exams/new', {
        state: {
          name: '编译原理期末考',
          duration: 90,
          total: 100,
          pass_score: 50,
          max_switch: 2,
        },
      })
    );
  });

  it('学生模块不展示后端刻意置零的在线人数与进行中考试', async () => {
    renderDashboard({ ...studentData, online: 0, running_exams: [] });

    const card = await screen.findByTestId('module-student-exam');
    expect(card).toHaveTextContent('2 场可参加');
    expect(card).not.toHaveTextContent('0 人在线');
    expect(screen.queryByText(/0 人在线 · 0 场进行中/)).not.toBeInTheDocument();
  });

  it('学生端最近成绩全部未公布时显示成绩待公布并展示图表 EmptyState', async () => {
    renderDashboard({
      ...studentData,
      recent_records: [
        {
          id: 10,
          exam_id: 5,
          exam_title: '待公布期中考试',
          score: null,
          pass_score: 60,
          status: 'submitted',
          submit_time: '2026-07-01 11:00:00',
        },
      ],
    });

    expect(await screen.findByText('待公布期中考试')).toBeInTheDocument();
    expect(screen.getByText(/成绩待公布/)).toBeInTheDocument();
    expect(screen.queryByText('已通过')).not.toBeInTheDocument();
    expect(screen.queryByText('未通过')).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: '最近成绩与及格线图表' })).not.toBeInTheDocument();
    expect(screen.getByText('暂无已公布成绩')).toBeInTheDocument();
  });
});

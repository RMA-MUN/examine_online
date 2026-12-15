import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import Analytics from './index';
import { getExams } from '../../api/exams';
import { getExamAnalytics, getExamStudentScores } from '../../api/statistics';

vi.mock('../../api/exams', () => ({
  getExams: vi.fn(),
}));

vi.mock('../../api/statistics', () => ({
  buildExamReport: vi.fn(),
  exportScores: vi.fn(),
  getExamAnalytics: vi.fn(),
  getExamQuestionStats: vi.fn().mockResolvedValue({ data: [] }),
  getExamStudentScores: vi.fn(),
}));

vi.mock('../../utils/dashboardExport', () => ({
  downloadDashboardFile: vi.fn(),
}));

const mockGetExams = vi.mocked(getExams);
const mockGetExamAnalytics = vi.mocked(getExamAnalytics);
const mockGetExamStudentScores = vi.mocked(getExamStudentScores);

const ANALYTICS_PAYLOAD = {
  items: [
    {
      question_id: 101,
      type: '单选',
      avg_score: 2.1,
      correct_rate: 0.41,
      distribution: { full: 10, partial: 20, zero: 30, total: 60 },
      knowledge: '线性表',
      p: 0.41,
      d: 0.55,
    },
  ],
  knowledge: [{ name: '线性表', rate: 86 }],
  classes: [{ class_id: 1, name: '计科 2401', avg: 78.2, pass_rate: 90.0, count: 60 }],
  bins: [
    { label: '0–39', count: 2 },
    { label: '60–69', count: 19 },
  ],
  discrimination: [{ question_id: 101, p: 0.41, d: 0.55 }],
};

const SCORES_PAYLOAD = {
  total: 58,
  items: [
    {
      student: { id: 1, name: '张三', username: 's1', class_id: 1 },
      score: 80,
      switch_count: 0,
      status: 'submitted',
      rank: 1,
    },
  ],
};

const SEVEN_ZERO_BINS = [
  '0–39',
  '40–49',
  '50–59',
  '60–69',
  '70–79',
  '80–89',
  '90–100',
].map((label) => ({ label, count: 0 }));

const renderAnalytics = () =>
  render(
    <App>
      <Analytics />
    </App>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockGetExams.mockResolvedValue({ data: { items: [], total: 0, page: 1, page_size: 100 } } as never);
  mockGetExamAnalytics.mockResolvedValue({ data: ANALYTICS_PAYLOAD } as never);
  mockGetExamStudentScores.mockResolvedValue({ data: SCORES_PAYLOAD } as never);
});

it('无考试时显示空状态', async () => {
  renderAnalytics();
  expect(await screen.findByText('暂无考试')).toBeInTheDocument();
  expect(mockGetExamAnalytics).not.toHaveBeenCalled();
});

it('不再渲染成绩发布与待接入占位', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  renderAnalytics();
  await waitFor(() => expect(mockGetExamAnalytics).toHaveBeenCalledWith(7));
  await screen.findByText('计科 2401');
  expect(screen.queryByText('成绩发布')).not.toBeInTheDocument();
  expect(screen.queryByText('待接入')).not.toBeInTheDocument();
  expect(screen.queryByText(/PDF/)).not.toBeInTheDocument();
});

it('P2演示按钮已裁剪、无可点教务同步', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  renderAnalytics();
  await screen.findByText('计科 2401');
  // 待接入为纯展示 pill，不应是可点按钮（发布 panel 已整体删除）
  expect(screen.queryByText('成绩发布')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /教务同步/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /申诉/ })).not.toBeInTheDocument();
});

it('从真实聚合渲染各分区', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  renderAnalytics();
  await screen.findByText('计科 2401');
  // KPI：参考人数来自 student-scores total，题目均分来自 items.avg_score 均值
  expect(screen.getByText('参考人数')).toBeInTheDocument();
  expect(screen.getByText('58')).toBeInTheDocument();
  expect(screen.getByText('题目均分')).toBeInTheDocument();
  expect(screen.getAllByText('2.1').length).toBeGreaterThanOrEqual(1);
  // 分数段分布：bins label/count（坐标轴 + 明细表各一处）
  expect(screen.getAllByText('60–69').length).toBeGreaterThanOrEqual(1);
  // 题目质量：question_id/type/avg_score/correct_rate + discrimination D
  expect(screen.getByText('第 101 题')).toBeInTheDocument();
  expect(screen.getByText('0.41')).toBeInTheDocument();
  expect(screen.getByText('0.55')).toBeInTheDocument();
  expect(screen.getByText('偏难')).toBeInTheDocument();
  expect(screen.getByText('线性表')).toBeInTheDocument();
  // 班级对比：classes name
  expect(screen.getByText('班级对比')).toBeInTheDocument();
});

it('报告弹窗仅含三项且无PDF项', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  const user = userEvent;
  renderAnalytics();
  await screen.findByText('计科 2401');
  await user.click(screen.getByRole('button', { name: '生成分析报告' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('班级成绩单（含排名与分数段）')).toBeInTheDocument();
  expect(within(dialog).getByText('试题质量分析（难度、区分度）')).toBeInTheDocument();
  expect(within(dialog).getByText('知识点掌握度分析')).toBeInTheDocument();
  expect(within(dialog).queryByText(/PDF/)).not.toBeInTheDocument();
  expect(within(dialog).getAllByRole('checkbox')).toHaveLength(3);
});

it('切换班级后整页重新请求并带 class_id', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  renderAnalytics();
  await screen.findByText('计科 2401');
  fireEvent.mouseDown(screen.getByLabelText('选择班级'));
  fireEvent.click(await screen.findByTitle('计科 2401'));
  await waitFor(() => expect(mockGetExamAnalytics).toHaveBeenCalledWith(7, 1));
});

it('选择未分班时以 class_id=-1 请求', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  mockGetExamAnalytics.mockResolvedValue({
    data: {
      ...ANALYTICS_PAYLOAD,
      classes: [
        ...ANALYTICS_PAYLOAD.classes,
        { class_id: null, name: '未分班', avg: 66.0, pass_rate: 50.0, count: 2 },
      ],
    },
  } as never);
  renderAnalytics();
  await screen.findByText('计科 2401');
  fireEvent.mouseDown(screen.getByLabelText('选择班级'));
  fireEvent.click(await screen.findByTitle('未分班'));
  await waitFor(() => expect(mockGetExamAnalytics).toHaveBeenCalledWith(7, -1));
});

it('所选班级无数据时展示该班级空状态而非全零图表', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  // 后端对空班级返回空聚合，但 classes（全量）保持不变，用于下拉选项
  mockGetExamAnalytics.mockImplementation(((_examId: number, classId?: number) =>
    Promise.resolve({
      data:
        classId == null
          ? ANALYTICS_PAYLOAD
          : {
              items: [],
              knowledge: [],
              classes: ANALYTICS_PAYLOAD.classes,
              classes_filtered: [],
              bins: [],
              discrimination: [],
            },
    })) as never);
  renderAnalytics();
  await screen.findByText('计科 2401');
  fireEvent.mouseDown(screen.getByLabelText('选择班级'));
  fireEvent.click(await screen.findByTitle('计科 2401'));
  await waitFor(() => expect(mockGetExamAnalytics).toHaveBeenCalledWith(7, 1));
  // 分布图与明细表都落到空状态，而不是渲染 0 值柱状图
  expect((await screen.findAllByText('该班级暂无分数段数据')).length).toBe(2);
  expect(screen.queryByRole('img', { name: '分数段分布柱状图' })).not.toBeInTheDocument();
  // 班级对比改用 classes_filtered（空），下拉选项仍来自全量 classes
  expect(screen.getByText('暂无班级数据')).toBeInTheDocument();
  expect(screen.getByText('暂无题目统计')).toBeInTheDocument();
  expect(screen.getByText('暂无知识点数据')).toBeInTheDocument();
});

it('存在待出分记录时展示 N 份待出分，为 0 时不展示', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  mockGetExamAnalytics.mockResolvedValue({
    data: { ...ANALYTICS_PAYLOAD, ungraded_count: 3 },
  } as never);
  const { unmount } = renderAnalytics();
  await screen.findByText('计科 2401');
  expect(await screen.findByText('3 份待出分')).toBeInTheDocument();
  unmount();

  mockGetExamAnalytics.mockResolvedValue({
    data: { ...ANALYTICS_PAYLOAD, ungraded_count: 0 },
  } as never);
  renderAnalytics();
  await screen.findByText('计科 2401');
  expect(screen.queryByText(/份待出分/)).not.toBeInTheDocument();
});

it('班级筛选激活时提示导出仍为全部班级，全部班级时不提示', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  renderAnalytics();
  await screen.findByText('计科 2401');

  // 全部班级：不提示
  expect(
    screen.queryByText('当前已按班级筛选，导出与报告仍为全部班级'),
  ).not.toBeInTheDocument();

  fireEvent.mouseDown(screen.getByLabelText('选择班级'));
  fireEvent.click(await screen.findByTitle('计科 2401'));
  await waitFor(() => expect(mockGetExamAnalytics).toHaveBeenCalledWith(7, 1));
  expect(
    await screen.findByText('当前已按班级筛选，导出与报告仍为全部班级'),
  ).toBeInTheDocument();

  // 切回全部班级：提示消失
  fireEvent.mouseDown(screen.getByLabelText('选择班级'));
  const allOptions = await screen.findAllByTitle('全部班级');
  fireEvent.click(allOptions[allOptions.length - 1]);
  await waitFor(() =>
    expect(
      screen.queryByText('当前已按班级筛选，导出与报告仍为全部班级'),
    ).not.toBeInTheDocument(),
  );
});

it('全部未出分时展示待出分空态，导出与报告说明覆盖全部班级', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  mockGetExamAnalytics.mockResolvedValue({
    data: {
      items: [],
      knowledge: [],
      classes: [
        { class_id: 1, name: '计科 2401', avg: null, pass_rate: null, count: 0, ungraded_count: 2 },
      ],
      bins: SEVEN_ZERO_BINS,
      discrimination: [],
      ungraded_count: 2,
    },
  } as never);
  mockGetExamStudentScores.mockResolvedValue({ data: { total: 2, items: [] } } as never);

  renderAnalytics();
  await screen.findByText('计科 2401');
  expect(screen.getByText('2 份待出分')).toBeInTheDocument();
  // 七个零计数分段不画 0 值图，落到待出分空态
  expect(screen.getAllByText('成绩发布后会显示分布').length).toBe(2);

  fireEvent.mouseDown(screen.getByLabelText('选择班级'));
  fireEvent.click(await screen.findByTitle('计科 2401'));
  await waitFor(() => expect(mockGetExamAnalytics).toHaveBeenCalledWith(7, 1));

  expect(screen.getAllByText('该班级 2 份答卷待出分').length).toBe(2);
  expect(
    screen.getByText('当前已按班级筛选，导出与报告仍为全部班级'),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '生成分析报告' }));
  expect(await screen.findByText(/报告覆盖全部班级/)).toBeInTheDocument();
});

it('全待出分班级仍出现在下拉中且不画成 0 分', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  mockGetExamAnalytics.mockResolvedValue({
    data: {
      items: [],
      knowledge: [],
      classes: [
        { class_id: 1, name: '已出分班', avg: 80, pass_rate: 100, count: 1, ungraded_count: 0 },
        { class_id: 2, name: '全待出分班', avg: null, pass_rate: null, count: 0, ungraded_count: 3 },
      ],
      bins: SEVEN_ZERO_BINS,
      discrimination: [],
      ungraded_count: 3,
    },
  } as never);

  renderAnalytics();
  await screen.findByText('已出分班');

  // 下拉来自全量 classes，全待出分班级仍可选
  fireEvent.mouseDown(screen.getByLabelText('选择班级'));
  expect(await screen.findByTitle('全待出分班')).toBeInTheDocument();

  // 班级对比中该班显示待出分，而不是伪造的 0.0
  expect(screen.getByText('0 人 · 3 人待出分')).toBeInTheDocument();
  expect(screen.getByText('待出分')).toBeInTheDocument();
  expect(screen.getByText('80.0')).toBeInTheDocument();
  expect(screen.queryByText('0.0')).not.toBeInTheDocument();
});

it('KPI 三列满宽且知识点掌握度与班级对比同排配对无孤立空白栏', async () => {
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  const { container } = renderAnalytics();
  await screen.findByText('计科 2401');
  expect(container.querySelectorAll('.mj-analytics .kpi-grid .kpi')).toHaveLength(3);
  expect(container.querySelector('.mj-analytics .cols-equal')).not.toBeNull();
  const halfCols = container.querySelector('.mj-analytics .cols-half');
  expect(halfCols).not.toBeNull();
  expect(halfCols?.textContent).toContain('知识点掌握度');
  expect(halfCols?.textContent).toContain('班级对比');
});

it('超过 10 道题目时渲染在 .quality-scroll 滚动容器内，且班级提示位于 .head-status 而非 .toolbar', async () => {
  const manyItems = Array.from({ length: 12 }, (_, idx) => ({
    question_id: 200 + idx,
    type: '单选',
    avg_score: 3.5,
    correct_rate: 0.7,
    distribution: { full: 40, partial: 10, zero: 10, total: 60 },
  }));
  mockGetExams.mockResolvedValue({
    data: { items: [{ id: 7, title: '《数据结构》期中' }], total: 1, page: 1, page_size: 100 },
  } as never);
  mockGetExamAnalytics.mockResolvedValue({
    data: { ...ANALYTICS_PAYLOAD, items: manyItems },
  } as never);
  const { container } = renderAnalytics();
  await screen.findByText('第 211 题');
  const qualityRows = container.querySelectorAll('.quality-scroll tbody tr');
  expect(qualityRows).toHaveLength(12);
  fireEvent.mouseDown(screen.getByLabelText('选择班级'));
  fireEvent.click(await screen.findByTitle('计科 2401'));
  const note = await screen.findByText('当前已按班级筛选，导出与报告仍为全部班级');
  expect(note.closest('.head-status')).not.toBeNull();
  expect(note.closest('.toolbar')).toBeNull();
});

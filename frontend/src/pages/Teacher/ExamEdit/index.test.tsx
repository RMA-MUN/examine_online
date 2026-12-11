import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { App } from 'antd';
import ExamEdit from './index';
import * as examsApi from '../../../api/exams';
import * as coursesApi from '../../../api/courses';
import * as classesApi from '../../../api/classes';
import * as paramsApi from '../../../api/params';
import type { Question } from '../../../types/question';

const baseExam = {
  id: 7,
  title: '数据结构期中考试',
  description: null,
  duration: 60,
  total_score: 100,
  pass_score: 60,
  start_time: '2026-09-15 09:00:00',
  end_time: '2026-09-15 11:00:00',
  random_order: false,
  max_switch: 3,
  status: 'draft' as const,
  course_id: 1,
  assigned_class_ids: [],
  student_overrides: [],
  created_at: '',
};

const renderExamEdit = () =>
  render(
    <MemoryRouter initialEntries={['/exams/7/edit']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/edit" element={<ExamEdit />} />
        </Routes>
      </App>
    </MemoryRouter>,
  );

const setupBaseMocks = (questions: Question[]) => {
  vi.spyOn(examsApi, 'getExam').mockResolvedValue({
    code: 200,
    message: 'success',
    data: baseExam,
  } as never);
  vi.spyOn(examsApi, 'getExamQuestions').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: questions, total: questions.length, page: 1, page_size: 10 },
  } as never);
  vi.spyOn(coursesApi, 'getCourses').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
  vi.spyOn(classesApi, 'getClasses').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
};

afterEach(() => {
  vi.restoreAllMocks();
});

test('编辑题目回填并调用 updateQuestion', async () => {
  setupBaseMocks([
    {
      id: 11,
      exam_id: 7,
      type: 'single',
      content: '旧题',
      answer: 'A',
      score: 5,
      sort_order: 2,
      options: ['选项一', '选项二'],
      created_at: '',
    },
  ]);
  const updateSpy = vi.spyOn(examsApi, 'updateQuestion').mockResolvedValue({
    code: 200,
    message: 'success',
    data: {} as never,
  } as never);

  renderExamEdit();
  fireEvent.click(await screen.findByText('编辑'));
  expect(screen.getByText('删除')).toBeInTheDocument();

  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('编辑题目')).toBeInTheDocument();
  expect(within(dialog).getByDisplayValue('旧题')).toBeInTheDocument();
  expect(within(dialog).getByDisplayValue('选项一')).toBeInTheDocument();
  expect(within(dialog).getByDisplayValue('选项二')).toBeInTheDocument();
  expect(within(dialog).getByDisplayValue('A')).toBeInTheDocument();

  fireEvent.change(within(dialog).getByLabelText('题目内容'), { target: { value: '新题干' } });
  fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存/ }));

  await waitFor(() =>
    expect(updateSpy).toHaveBeenCalledWith(11, {
      type: 'single',
      content: '新题干',
      answer: 'A',
      score: 5,
      sort_order: 2,
      options: ['选项一', '选项二'],
      grading_rubric: null,
    }),
  );
});

test('编辑简答题回填评分要点并支持校验与清空保存', async () => {
  setupBaseMocks([
    {
      id: 12,
      exam_id: 7,
      type: 'essay',
      content: '简述进程与线程区别',
      answer: '旧参考答案',
      score: 10,
      sort_order: 3,
      options: null,
      grading_rubric: [
        { criterion_id: 'p1', criterion: '定义', points: 4 },
        { criterion_id: 'p2', criterion: '差异', points: 6 },
      ],
      created_at: '',
    },
  ]);
  const updateSpy = vi.spyOn(examsApi, 'updateQuestion').mockResolvedValue({
    code: 200,
    message: 'success',
    data: {} as never,
  } as never);

  renderExamEdit();
  fireEvent.click(await screen.findByText('编辑'));

  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('编辑题目')).toBeInTheDocument();
  expect(within(dialog).getByText('分项合计 10 / 题目分值 10')).toBeInTheDocument();
  expect(within(dialog).getByDisplayValue('定义')).toBeInTheDocument();
  expect(within(dialog).getByDisplayValue('差异')).toBeInTheDocument();
  expect(within(dialog).getByDisplayValue('旧参考答案')).toBeInTheDocument();

  // 1. 新增空评分要点触发非空校验
  fireEvent.click(within(dialog).getByText('添加评分要点'));
  fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存/ }));
  await within(dialog).findByText('评分要点标识和描述不能为空');
  expect(updateSpy).not.toHaveBeenCalled();

  // 2. 填写重复 criterion_id 触发唯一性校验
  fireEvent.change(within(dialog).getAllByPlaceholderText('标识')[2], { target: { value: 'p1' } });
  fireEvent.change(within(dialog).getAllByPlaceholderText('评分要点')[2], { target: { value: '补充' } });
  fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存/ }));
  await within(dialog).findByText('评分要点标识不能重复');
  expect(updateSpy).not.toHaveBeenCalled();

  // 3. 修改分值使总分与题目分值不一致触发总分校验
  fireEvent.change(within(dialog).getAllByPlaceholderText('标识')[2], { target: { value: 'p3' } });
  fireEvent.change(within(dialog).getAllByLabelText('评分要点分值')[2], { target: { value: '2' } });
  fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存/ }));
  await within(dialog).findByText('评分要点总分必须等于题目分值');
  expect(updateSpy).not.toHaveBeenCalled();

  // 4. 清空参考答案和全部评分要点后保存
  fireEvent.change(within(dialog).getByLabelText('参考答案'), { target: { value: '' } });
  fireEvent.click(within(dialog).getAllByLabelText('删除评分要点')[0]);
  fireEvent.click(within(dialog).getAllByLabelText('删除评分要点')[0]);
  fireEvent.click(within(dialog).getAllByLabelText('删除评分要点')[0]);
  fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存/ }));

  await waitFor(() =>
    expect(updateSpy).toHaveBeenCalledWith(12, {
      type: 'essay',
      content: '简述进程与线程区别',
      answer: null,
      score: 10,
      sort_order: 3,
      options: null,
      grading_rubric: null,
    }),
  );
});

test('取消编辑后打开添加题目重置表单，支持新增带评分要点的简答题且免填参考答案', async () => {
  setupBaseMocks([
    {
      id: 11,
      exam_id: 7,
      type: 'single',
      content: '旧题',
      answer: 'A',
      score: 5,
      sort_order: 1,
      options: ['A', 'B'],
      created_at: '',
    },
  ]);
  const createSpy = vi.spyOn(examsApi, 'createQuestion').mockResolvedValue({
    code: 201,
    message: 'success',
    data: {} as never,
  } as never);

  renderExamEdit();
  fireEvent.click(await screen.findByText('编辑'));
  const editDialog = await screen.findByRole('dialog');
  expect(within(editDialog).getByText('编辑题目')).toBeInTheDocument();
  expect(within(editDialog).getByDisplayValue('旧题')).toBeInTheDocument();
  fireEvent.click(within(editDialog).getByRole('button', { name: /取\s*消|Cancel/ }));

  fireEvent.click(screen.getByRole('button', { name: /添加题目/ }));
  const addDialog = await screen.findByRole('dialog');
  await within(addDialog).findByText('添加题目');
  expect(within(addDialog).queryByDisplayValue('旧题')).not.toBeInTheDocument();

  fireEvent.mouseDown(within(addDialog).getByLabelText('题型'));
  fireEvent.click(await screen.findByText('简答题', { selector: '.ant-select-item-option-content' }));

  fireEvent.change(within(addDialog).getByLabelText('题目内容'), { target: { value: '新简答题' } });
  fireEvent.click(await within(addDialog).findByText('添加评分要点'));
  fireEvent.change(within(addDialog).getByPlaceholderText('评分要点'), { target: { value: '核心原理' } });
  fireEvent.change(within(addDialog).getByLabelText('评分要点分值'), { target: { value: '5' } });
  fireEvent.click(within(addDialog).getByRole('button', { name: /^添\s*加$/ }));

  await waitFor(() =>
    expect(createSpy).toHaveBeenCalledWith(7, {
      type: 'essay',
      content: '新简答题',
      answer: null,
      score: 5,
      sort_order: 2,
      options: null,
      grading_rubric: [{ criterion_id: 'p1', criterion: '核心原理', points: 5 }],
    }),
  );
});

test('保存失败优先展示后端 422 detail 错误提示', async () => {
  setupBaseMocks([
    {
      id: 11,
      exam_id: 7,
      type: 'single',
      content: '旧题',
      answer: 'A',
      score: 5,
      sort_order: 1,
      options: ['A', 'B'],
      created_at: '',
    },
  ]);
  vi.spyOn(examsApi, 'updateQuestion').mockRejectedValueOnce({
    response: { status: 422, data: { detail: '评分要点总分必须等于题目分值' } },
  });

  renderExamEdit();
  fireEvent.click(await screen.findByText('编辑'));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('编辑题目')).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存/ }));

  expect(await screen.findByText('评分要点总分必须等于题目分值')).toBeInTheDocument();
});

test('行内删除调用 deleteQuestion', async () => {
  setupBaseMocks([
    {
      id: 11,
      exam_id: 7,
      type: 'single',
      content: '待删除题目',
      answer: 'A',
      score: 5,
      sort_order: 1,
      options: ['A', 'B'],
      created_at: '',
    },
  ]);
  const deleteSpy = vi.spyOn(examsApi, 'deleteQuestion').mockResolvedValue({
    code: 200,
    message: 'success',
    data: null,
  } as never);

  renderExamEdit();
  fireEvent.click(await screen.findByText('删除'));
  fireEvent.click(await screen.findByRole('button', { name: /^(确\s*定|OK)$/ }));

  await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith(11));
});

const renderNewExam = (state?: Record<string, unknown>) =>
  render(
    <MemoryRouter initialEntries={[{ pathname: '/exams/new', state }]}>
      <App>
        <Routes>
          <Route path="/exams/new" element={<ExamEdit />} />
        </Routes>
      </App>
    </MemoryRouter>,
  );

test('新建考试无路由 preset 时回填系统有效默认参数', async () => {
  vi.spyOn(coursesApi, 'getCourses').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
  vi.spyOn(classesApi, 'getClasses').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
  vi.spyOn(paramsApi, 'getEffectiveParams').mockResolvedValue({
    code: 200,
    message: 'success',
    data: {
      'default.duration': '90',
      'default.pass_score': '50',
      'default.save_interval': '15',
      'default.max_switch': '2',
      'switch.show_objective_score': 'true',
      'switch.show_answer': 'false',
      'switch.auto_objective': 'true',
      'switch.ai_assist': 'true',
    },
  } as never);

  renderNewExam();

  await waitFor(() => {
    expect(screen.getByLabelText('考试时长(分钟)')).toHaveValue('90');
    expect(screen.getByLabelText('及格分')).toHaveValue('50');
    expect(screen.getByLabelText('最大切屏次数')).toHaveValue('2');
  });
});

test('新建考试路由 preset 优先覆盖系统默认参数', async () => {
  vi.spyOn(coursesApi, 'getCourses').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
  vi.spyOn(classesApi, 'getClasses').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
  vi.spyOn(paramsApi, 'getEffectiveParams').mockResolvedValue({
    code: 200,
    message: 'success',
    data: {
      'default.duration': '90',
      'default.pass_score': '50',
      'default.save_interval': '15',
      'default.max_switch': '2',
      'switch.show_objective_score': 'true',
      'switch.show_answer': 'false',
      'switch.auto_objective': 'true',
      'switch.ai_assist': 'true',
    },
  } as never);

  renderNewExam({
    name: '编译原理期末考',
    duration: 150,
    total: 120,
    pass_score: 72,
    max_switch: 0,
  });

  await waitFor(() => {
    expect(screen.getByLabelText('考试标题')).toHaveValue('编译原理期末考');
    expect(screen.getByLabelText('考试时长(分钟)')).toHaveValue('150');
    expect(screen.getByLabelText('总分')).toHaveValue('120');
    expect(screen.getByLabelText('及格分')).toHaveValue('72');
    expect(screen.getByLabelText('最大切屏次数')).toHaveValue('0');
  });
});

test('新建考试有效参数请求失败时回退本地默认值', async () => {
  vi.spyOn(coursesApi, 'getCourses').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
  vi.spyOn(classesApi, 'getClasses').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0, page: 1, page_size: 100 },
  } as never);
  vi.spyOn(paramsApi, 'getEffectiveParams').mockRejectedValue(new Error('network error'));

  renderNewExam();

  await waitFor(() => {
    expect(screen.getByLabelText('考试时长(分钟)')).toHaveValue('120');
    expect(screen.getByLabelText('及格分')).toHaveValue('60');
    expect(screen.getByLabelText('最大切屏次数')).toHaveValue('3');
  });
});

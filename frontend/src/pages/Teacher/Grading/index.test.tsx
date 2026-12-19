import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import Grading from './index';
import Workspace from './Workspace';
import * as examsApi from '../../../api/exams';
import * as gradingApi from '../../../api/grading';
import type { ExamRecord } from '../../../types/record';
import type { Answer } from '../../../types/answer';

beforeEach(() => {
  vi.spyOn(examsApi, 'getExams').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0 },
  } as never);
  vi.spyOn(gradingApi, 'getExamRecords').mockResolvedValue({
    code: 200,
    message: 'success',
    data: { items: [], total: 0 },
  } as never);
  vi.spyOn(gradingApi, 'getRecordAnswers').mockResolvedValue({
    code: 200,
    message: 'success',
    data: [],
  } as never);
});

const renderGrading = (entry = '/grading') =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <App>
        <Grading />
      </App>
    </MemoryRouter>
  );

it('按题/按人seg切换', async () => {
  const { container } = renderGrading();
  const byStudent = await screen.findByText('按人阅卷');
  // 默认按题阅卷高亮
  expect(screen.getByText('按题阅卷')).toHaveClass('on');
  fireEvent.click(byStudent);
  expect(screen.getByText('按人阅卷')).toHaveClass('on');
  // 等价断言：对应模式内容区出现
  expect(container.querySelector('.mj-grading')).not.toBeNull();
});

it('点击表格“阅卷”打开该生整卷抽屉', async () => {
  vi.spyOn(gradingApi, 'getExamRecords').mockResolvedValue({
    code: 200,
    message: 'success',
    data: {
      items: [
        {
          id: 1,
          exam_id: 10,
          student_id: 1,
          score: 50,
          status: 'graded',
          switch_count: 0,
          submit_time: '2026-08-05 11:00:00',
          student: {
            id: 1,
            username: 'stu01',
            role: 'student',
            name: '王浩然',
            email: 'stu01@example.com',
            phone: null,
            is_active: true,
            created_at: '2026-01-01 00:00:00',
          },
        },
      ],
      total: 1,
    },
  } as never);
  renderGrading('/grading?examId=10');
  fireEvent.click(await screen.findByRole('button', { name: '阅卷' }));
  // 抽屉标题为“{学生姓名} 的答卷”，且打开时会拉取该记录答案
  expect(await screen.findByText('王浩然 的答卷')).toBeInTheDocument();
  expect(gradingApi.getRecordAnswers).toHaveBeenCalledWith(1);
}, 15000);

it('Workspace 在 pending 无 ai_score 与 failed 时展示 AI 评分触发按钮并可调用重试接口', async () => {
  const retrySpy = vi
    .spyOn(gradingApi, 'retryAiGrading')
    .mockResolvedValue({ code: 200, message: 'success', data: { answer_id: 11, status: 'pending' } } as never);
  const rec: ExamRecord = {
    id: 1,
    exam_id: 10,
    student_id: 1,
    score: 0,
    status: 'submitted',
    switch_count: 0,
    start_time: '2026-08-05 10:00:00',
    submit_time: '2026-08-05 11:00:00',
    created_at: '2026-08-05 09:00:00',
  };
  const pendingEssay: Answer = {
    id: 11,
    record_id: 1,
    question_id: 101,
    student_answer: '作答',
    score: 0,
    created_at: '2026-08-05 09:00:00',
    question: { type: 'essay', content: '简答题', score: 10, answer: '参考' },
    ai_grading: {
      answer_id: 11,
      question_id: 101,
      record_id: 1,
      grading_status: 'pending',
      grading_source: 'pending',
      has_ai_task: false,
      ai_score: null,
    },
  };
  const { rerender } = render(
    <App>
      <Workspace record={rec} answers={[pendingEssay]} loading={false} selectedIdx={0} onSelectIdx={vi.fn()} />
    </App>
  );
  fireEvent.click(screen.getByRole('button', { name: 'AI 评分' }));
  await waitFor(() => expect(retrySpy).toHaveBeenCalledWith(11));
  await screen.findByText('已提交 AI 评分');
  expect(screen.queryByRole('button', { name: /^(重新 )?AI 评分$/ })).toBeNull();

  const failedEssay: Answer = {
    ...pendingEssay,
    id: 12,
    ai_grading: {
      answer_id: 12,
      question_id: 101,
      record_id: 1,
      grading_status: 'failed',
      grading_source: 'failed',
      has_ai_task: true,
      ai_score: null,
      last_error: 'timeout',
    },
  };
  rerender(
    <App>
      <Workspace record={rec} answers={[failedEssay]} loading={false} selectedIdx={0} onSelectIdx={vi.fn()} />
    </App>
  );
  fireEvent.click(await screen.findByText(/AI 评分依据（failed）/));
  expect(await screen.findByText('timeout')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重新 AI 评分' }));
  await waitFor(() => expect(retrySpy).toHaveBeenCalledWith(12));
  await screen.findByText('已重新提交 AI 评分');
  expect(screen.queryByRole('button', { name: /^(重新 )?AI 评分$/ })).toBeNull();
  expect(screen.queryByText('timeout')).toBeNull();
  expect(screen.getByText(/AI 评分依据（pending）/)).toBeInTheDocument();

  const queuedPendingEssay: Answer = {
    ...pendingEssay,
    id: 13,
    ai_grading: {
      answer_id: 13,
      question_id: 101,
      record_id: 1,
      grading_status: 'pending',
      grading_source: 'pending',
      has_ai_task: true,
      ai_score: null,
    },
  };
  rerender(
    <App>
      <Workspace record={rec} answers={[queuedPendingEssay]} loading={false} selectedIdx={0} onSelectIdx={vi.fn()} />
    </App>
  );
  expect(screen.queryByRole('button', { name: /^(重新 )?AI 评分$/ })).toBeNull();
});

it('得分列在 score 为 null 时显示待批改', async () => {
  vi.spyOn(gradingApi, 'getExamRecords').mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: {
      items: [
        {
          id: 2,
          exam_id: 10,
          student_id: 2,
          score: null,
          status: 'submitted',
          switch_count: 0,
          start_time: '2026-08-05 10:00:00',
          submit_time: '2026-08-05 11:00:00',
          created_at: '2026-08-05 09:00:00',
          student: {
            id: 2,
            username: 'stu02',
            role: 'student',
            name: '李四',
            email: 'stu02@example.com',
            phone: null,
            is_active: true,
            created_at: '2026-01-01 00:00:00',
          },
        },
      ],
      total: 1,
    },
  } as never);
  renderGrading('/grading?examId=10');
  expect(await screen.findByText('李四')).toBeInTheDocument();
  expect(screen.getByText('待批改')).toBeInTheDocument();
});

it('考试切换下拉框位于顶部 .page-head 便于切换科目且记录表支持横向滚动', async () => {
  vi.spyOn(examsApi, 'getExams').mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: {
      items: [
        { id: 10, title: '计算机网络期末测验' },
        { id: 11, title: '操作系统期中考试' },
      ],
      total: 2,
    },
  } as never);
  const { container } = renderGrading('/grading?examId=10');
  await screen.findByText('考试与记录（队列数据源）');
  const headToolbar = container.querySelector('.page-head .toolbar') as HTMLElement | null;
  expect(headToolbar).not.toBeNull();
  const topSelect = headToolbar?.querySelector('.ant-select') as HTMLElement | null;
  expect(topSelect).not.toBeNull();
  const tableContent = container.querySelector('.ant-table-content') as HTMLElement | null;
  expect(tableContent?.style.overflowX).toBe('auto');
});

it('单一页头合并模式切换与规则按钮，工作区使用定比容器与队列列表', async () => {
  const { container } = renderGrading('/grading?examId=10');
  await screen.findByText('考试与记录（队列数据源）');
  expect(container.querySelector('.mj-grading .topbar')).toBeNull();
  const toolbar = container.querySelector('.mj-grading .page-head .toolbar');
  expect(toolbar).not.toBeNull();
  expect(toolbar?.querySelector('.seg')).not.toBeNull();
  expect(screen.getByRole('button', { name: '阅卷规则' }).closest('.toolbar')).toBe(toolbar);
  expect(container.querySelector('.grading-workspace')).not.toBeNull();
  expect(container.querySelector('.queue-list')).not.toBeNull();
});

it('队列含 30+ 项长姓名记录时全部渲染在 .queue-list 内且中间题干面板头部可收缩', async () => {
  const manyRecords = Array.from({ length: 32 }, (_, idx) => ({
    id: idx + 1,
    exam_id: 10,
    student_id: idx + 1,
    score: null,
    status: 'submitted' as const,
    switch_count: 0,
    submit_time: '2026-08-05 11:00:00',
    student: {
      id: idx + 1,
      username: `student_long_username_${idx + 1}`,
      role: 'student' as const,
      name: `阿卜杜拉·超长姓名测试学生_${idx + 1}`,
      email: `s${idx + 1}@example.com`,
      phone: null,
      is_active: true,
      created_at: '2026-01-01 00:00:00',
    },
  }));
  vi.spyOn(gradingApi, 'getExamRecords').mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: { items: manyRecords, total: 32 },
  } as never);
  const { container } = renderGrading('/grading?examId=10');
  await screen.findByText('阿卜杜拉·超长姓名测试学生_1');
  fireEvent.click(screen.getByText('按人阅卷'));
  const queueList = container.querySelector('.queue-list');
  expect(queueList?.querySelectorAll('.queue-item')).toHaveLength(32);
  expect(queueList?.querySelectorAll('.queue-main')).toHaveLength(32);
  expect(container.querySelector('[data-od-id="paper"] .panel-head-main')).not.toBeNull();
});

it('Workspace 渲染单选与多选选项并高亮参考答案与考生选择', () => {
  const rec: ExamRecord = {
    id: 1,
    exam_id: 10,
    student_id: 1,
    score: 20,
    status: 'graded',
    switch_count: 0,
    start_time: '2026-08-05 10:00:00',
    submit_time: '2026-08-05 11:00:00',
    created_at: '2026-08-05 09:00:00',
  };
  const singleAnswer: Answer = {
    id: 21,
    record_id: 1,
    question_id: 201,
    student_answer: 'C',
    score: 0,
    created_at: '2026-08-05 09:00:00',
    question: {
      type: 'single',
      content: 'Java中用于创建对象的关键字是？',
      options: ['class', 'new', 'this', 'extends'],
      answer: 'B',
      score: 20,
    },
  };
  const multipleAnswer: Answer = {
    id: 22,
    record_id: 1,
    question_id: 202,
    student_answer: 'A, C',
    score: 10,
    created_at: '2026-08-05 09:00:00',
    question: {
      type: 'multiple',
      content: '下列哪些属于Java集合框架中的常用接口？',
      options: ['List', 'Set', 'Map', 'Thread'],
      answer: 'ABC',
      score: 20,
    },
  };

  const { container, rerender } = render(
    <App>
      <Workspace
        record={rec}
        answers={[singleAnswer, multipleAnswer]}
        loading={false}
        selectedIdx={0}
        onSelectIdx={vi.fn()}
      />
    </App>
  );

  expect(screen.getByText('选项')).toBeInTheDocument();
  expect(screen.getByText('class')).toBeInTheDocument();
  expect(screen.getByText('new')).toBeInTheDocument();
  expect(screen.getByText('this')).toBeInTheDocument();
  expect(screen.getByText('extends')).toBeInTheDocument();
  const singleItems = container.querySelectorAll('.option-item');
  expect(singleItems).toHaveLength(4);
  expect(singleItems[1]).toHaveClass('is-ref');
  expect(singleItems[1]).toHaveTextContent('参考答案');
  expect(singleItems[2]).toHaveClass('is-wrong');
  expect(singleItems[2]).toHaveTextContent('考生选择');

  rerender(
    <App>
      <Workspace
        record={rec}
        answers={[singleAnswer, multipleAnswer]}
        loading={false}
        selectedIdx={1}
        onSelectIdx={vi.fn()}
      />
    </App>
  );

  const multiItems = container.querySelectorAll('.option-item');
  expect(multiItems).toHaveLength(4);
  expect(multiItems[0]).toHaveClass('is-ref');
  expect(multiItems[0]).toHaveTextContent('考生选择');
  expect(multiItems[1]).toHaveClass('is-ref');
  expect(multiItems[1]).not.toHaveTextContent('考生选择');
  expect(multiItems[2]).toHaveClass('is-ref');
  expect(multiItems[2]).toHaveTextContent('考生选择');
  expect(multiItems[3]).not.toHaveClass('is-ref');
  expect(multiItems[3]).not.toHaveClass('is-wrong');
});

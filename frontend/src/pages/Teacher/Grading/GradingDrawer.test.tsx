import type { Mock, MockedFunction } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { App } from 'antd';
import GradingDrawer from './GradingDrawer';
import * as gradingApi from '../../../api/grading';
import type { ExamRecord } from '../../../types/record';
import type { Answer } from '../../../types/answer';

const record: ExamRecord = {
  id: 1,
  exam_id: 10,
  student_id: 1,
  score: 0,
  status: 'submitted',
  switch_count: 0,
  start_time: '2026-08-05 10:00:00',
  submit_time: '2026-08-05 11:00:00',
  created_at: '2026-08-05 09:00:00',
  student: {
    id: 1,
    username: 'stu01',
    role: 'student',
    name: '张三',
    email: 'stu@example.com',
    phone: null,
    is_active: true,
    created_at: '2026-01-01 00:00:00',
  },
};

const wrongBlank: Answer = {
  id: 2,
  record_id: 1,
  question_id: 2,
  student_answer: '上海',
  score: 0,
  is_correct: false,
  created_at: '2026-08-05 09:00:00',
  question: { type: 'blank', content: '我国首都是哪座城市？', score: 5, answer: '北京' },
  ai_grading: {
    answer_id: 2,
    question_id: 2,
    record_id: 1,
    grading_status: 'completed',
    grading_source: 'ai',
    ai_score: 5,
    ai_feedback: { reasoning: '答案等价，判为正确', confidence: 0.95 },
  },
};

beforeEach(() => {
  vi.spyOn(gradingApi, 'getRecordAnswers').mockResolvedValue({
    code: 200,
    message: 'success',
    data: [wrongBlank],
  } as never);
});

test('判错的填空题展示 AI 评分依据', async () => {
  render(
    <App>
      <GradingDrawer record={record} open onClose={vi.fn()} />
    </App>
  );
  await screen.findByText('我国首都是哪座城市？');
  fireEvent.click(screen.getByText(/AI 评分依据/));
  await waitFor(() => {
    expect(screen.getByText(/答案等价，判为正确/)).toBeInTheDocument();
  });
});

test('答对的填空题不展示 AI 评分依据', async () => {
  const correctBlank: Answer = {
    ...wrongBlank,
    id: 3,
    question_id: 3,
    student_answer: '北京',
    score: 5,
    is_correct: true,
    ai_grading: {
      answer_id: 3,
      question_id: 3,
      record_id: 1,
      grading_status: 'pending',
      grading_source: 'pending',
    },
  };
  (gradingApi.getRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [correctBlank],
  } as never);
  render(
    <App>
      <GradingDrawer record={record} open onClose={vi.fn()} />
    </App>
  );
  await screen.findByText('我国首都是哪座城市？');
  expect(screen.queryByText(/AI 评分依据/)).toBeNull();
});

test('回显并保存教师评语', async () => {
  (gradingApi.getRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [{ ...wrongBlank, score: 5, teacher_comment: '思路正确' }],
  } as never);
  const gradeSpy = vi
    .spyOn(gradingApi, 'gradeAnswer')
    .mockResolvedValue({ code: 200, message: 'success', data: {} } as never);
  render(
    <App>
      <GradingDrawer record={record} open onClose={vi.fn()} />
    </App>
  );
  const box = await screen.findByDisplayValue('思路正确');
  fireEvent.change(box, { target: { value: '补充细节' } });
  fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
  await waitFor(() =>
    expect(gradeSpy).toHaveBeenCalledWith(2, expect.objectContaining({ teacher_comment: '补充细节' }))
  );
});

test('客观题（单选题）不展示 AI 评分依据', async () => {
  const single: Answer = {
    ...wrongBlank,
    id: 4,
    question_id: 4,
    question: { type: 'single', content: '1+1=？', score: 2, answer: 'A', options: ['A', 'B'] },
    ai_grading: {
      answer_id: 4,
      question_id: 4,
      record_id: 1,
      grading_status: 'pending',
      grading_source: 'pending',
    },
  };
  (gradingApi.getRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [single],
  } as never);
  render(
    <App>
      <GradingDrawer record={record} open onClose={vi.fn()} />
    </App>
  );
  await screen.findByText('1+1=？');
  expect(screen.queryByText(/AI 评分依据/)).toBeNull();
});

test('待评分简答题展示 AI 评分按钮并可手动触发', async () => {
  const pendingEssay: Answer = {
    ...wrongBlank,
    id: 5,
    question_id: 5,
    student_answer: '简答作答',
    score: 0,
    is_correct: null,
    question: { type: 'essay', content: '简述原理', score: 10, answer: '参考' },
    ai_grading: {
      answer_id: 5,
      question_id: 5,
      record_id: 1,
      grading_status: 'pending',
      grading_source: 'pending',
      has_ai_task: false,
      ai_score: null,
    },
  };
  (gradingApi.getRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [pendingEssay],
  } as never);
  const retrySpy = vi
    .spyOn(gradingApi, 'retryAiGrading')
    .mockResolvedValue({ code: 200, message: 'success', data: { answer_id: 5, status: 'pending' } } as never);
  render(
    <App>
      <GradingDrawer record={record} open onClose={vi.fn()} />
    </App>
  );
  const btn = await screen.findByRole('button', { name: 'AI 评分' });
  fireEvent.click(btn);
  await waitFor(() => expect(retrySpy).toHaveBeenCalledWith(5));
  await screen.findByText('已提交 AI 评分');
  expect(screen.queryByRole('button', { name: /^(重新 )?AI 评分$/ })).toBeNull();
});

test('AI 评分失败时展示重新 AI 评分按钮，重试后按钮消失且错误清空', async () => {
  const failedEssay: Answer = {
    ...wrongBlank,
    id: 6,
    question_id: 6,
    student_answer: '简答作答',
    score: 0,
    is_correct: null,
    question: { type: 'essay', content: '简述应用', score: 10, answer: '参考' },
    ai_grading: {
      answer_id: 6,
      question_id: 6,
      record_id: 1,
      grading_status: 'failed',
      grading_source: 'failed',
      has_ai_task: true,
      ai_score: null,
      last_error: 'timeout',
    },
  };
  (gradingApi.getRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [failedEssay],
  } as never);
  const retrySpy = vi
    .spyOn(gradingApi, 'retryAiGrading')
    .mockResolvedValue({ code: 200, message: 'success', data: { answer_id: 6, status: 'pending' } } as never);
  render(
    <App>
      <GradingDrawer record={record} open onClose={vi.fn()} />
    </App>
  );
  fireEvent.click(await screen.findByText(/AI 评分依据（failed）/));
  expect(await screen.findByText('timeout')).toBeInTheDocument();
  const btn = screen.getByRole('button', { name: '重新 AI 评分' });
  fireEvent.click(btn);
  await waitFor(() => expect(retrySpy).toHaveBeenCalledWith(6));
  await screen.findByText('已重新提交 AI 评分');
  expect(screen.queryByRole('button', { name: /^(重新 )?AI 评分$/ })).toBeNull();
  expect(screen.queryByText('timeout')).toBeNull();
  expect(screen.getByText(/AI 评分依据（pending）/)).toBeInTheDocument();
});

test('单选、已完成及已入队题目不展示 AI 评分触发按钮', async () => {
  const singlePending: Answer = {
    ...wrongBlank,
    id: 7,
    question_id: 7,
    question: { type: 'single', content: '2+2=？', score: 2, answer: 'A', options: ['A', 'B'] },
    ai_grading: {
      answer_id: 7,
      question_id: 7,
      record_id: 1,
      grading_status: 'pending',
      grading_source: 'pending',
      has_ai_task: false,
      ai_score: null,
    },
  };
  const essayCompleted: Answer = {
    ...wrongBlank,
    id: 8,
    question_id: 8,
    question: { type: 'essay', content: '已完成简答', score: 10, answer: '参考' },
    ai_grading: {
      answer_id: 8,
      question_id: 8,
      record_id: 1,
      grading_status: 'completed',
      grading_source: 'ai',
      has_ai_task: true,
      ai_score: 8,
    },
  };
  const essayQueued: Answer = {
    ...wrongBlank,
    id: 9,
    question_id: 9,
    question: { type: 'essay', content: '已入队简答', score: 10, answer: '参考' },
    ai_grading: {
      answer_id: 9,
      question_id: 9,
      record_id: 1,
      grading_status: 'pending',
      grading_source: 'pending',
      has_ai_task: true,
      ai_score: null,
    },
  };
  (gradingApi.getRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [singlePending, essayCompleted, essayQueued],
  } as never);
  render(
    <App>
      <GradingDrawer record={record} open onClose={vi.fn()} />
    </App>
  );
  await screen.findByText('2+2=？');
  expect(screen.queryByRole('button', { name: /^(重新 )?AI 评分$/ })).toBeNull();
});

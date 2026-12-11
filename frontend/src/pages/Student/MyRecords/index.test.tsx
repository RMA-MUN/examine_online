import type { Mock, MockedFunction } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import MyRecords from './index';
import * as examsApi from '../../../api/exams';
import * as gradingApi from '../../../api/grading';
import type { ExamRecord } from '../../../types/record';
import type { Answer } from '../../../types/answer';

const records: ExamRecord[] = [
  {
    id: 1,
    exam_id: 10,
    student_id: 1,
    score: 7,
    status: 'submitted',
    switch_count: 0,
    start_time: '2026-08-05 10:00:00',
    submit_time: '2026-08-05 11:00:00',
    created_at: '2026-08-05 09:00:00',
    exam_title: '期中考试',
  },
];

const answers: Answer[] = [
  {
    id: 1,
    record_id: 1,
    question_id: 1,
    student_answer: '要点A',
    score: 7,
    teacher_comment: '继续加油',
    created_at: '2026-08-05 09:00:00',
    question: { type: 'essay', content: '简述', score: 10, answer: '要点B' },
    ai_grading: {
      answer_id: 1,
      question_id: 1,
      record_id: 1,
      grading_status: 'completed',
      grading_source: 'ai',
      ai_score: 7,
      ai_feedback: { reasoning: '答案完整', confidence: 0.9 },
    },
  },
];

beforeEach(() => {
  vi.spyOn(examsApi, 'getMyRecords').mockResolvedValue({
    code: 200, message: 'success', data: records,
  } as never);
  vi.spyOn(gradingApi, 'getMyRecordAnswers').mockResolvedValue({
    code: 200, message: 'success', data: answers,
  } as never);
});

const wrongBlankAnswer: Answer = {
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

test('判错的填空题在结果详情中展示 AI 评分依据', async () => {
  (gradingApi.getMyRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [wrongBlankAnswer],
  } as never);
  render(
    <MemoryRouter>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );
  await screen.findByText('期中考试');
  fireEvent.click(screen.getByRole('button', { name: /查看详情/ }));
  await waitFor(() => {
    expect(screen.getByText('我国首都是哪座城市？')).toBeInTheDocument();
  });
  fireEvent.click(screen.getByText(/AI 评分依据/));
  await waitFor(() => {
    expect(screen.getByText(/答案等价，判为正确/)).toBeInTheDocument();
  });
});

test('我的记录展示完成状态并可查看结果详情', async () => {
  render(
    <MemoryRouter>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );
  await screen.findByText('期中考试');
  const detailBtn = screen.getByRole('button', { name: /查看详情/ });
  fireEvent.click(detailBtn);
  await waitFor(() => {
    expect(screen.getByText('简述')).toBeInTheDocument();
  });
  expect(screen.getByText('要点A')).toBeInTheDocument();
  expect(await screen.findByText(/教师评语/)).toBeInTheDocument();
  expect(screen.getByText(/继续加油/)).toBeInTheDocument();
  fireEvent.click(screen.getByText(/AI 评分依据/));
  await waitFor(() => {
    expect(screen.getByText(/答案完整/)).toBeInTheDocument();
  });
});

test('切换考试记录时详情抽屉的滚动位置被重置', async () => {
  const secondRecord: ExamRecord = {
    id: 2,
    exam_id: 11,
    student_id: 1,
    score: 8,
    status: 'graded',
    switch_count: 0,
    start_time: '2026-08-04 10:00:00',
    submit_time: '2026-08-04 11:00:00',
    created_at: '2026-08-04 09:00:00',
    exam_title: '期末考试',
  };
  (examsApi.getMyRecords as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [records[0], secondRecord],
  } as never);
  const secondAnswers: Answer[] = [
    {
      ...answers[0],
      id: 2,
      record_id: 2,
      question_id: 3,
      student_answer: '要点C',
      question: { type: 'essay', content: '简述二', score: 10, answer: '要点D' },
    },
  ];
  (gradingApi.getMyRecordAnswers as Mock)
    .mockResolvedValueOnce({ code: 200, message: 'success', data: answers } as never)
    .mockResolvedValueOnce({ code: 200, message: 'success', data: secondAnswers } as never);

  render(
    <MemoryRouter>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );
  await screen.findByText('期中考试');
  const detailButtons = screen.getAllByRole('button', { name: /查看详情/ });
  fireEvent.click(detailButtons[0]);
  await screen.findByText('简述');
  const firstBody = document.querySelector('.ant-drawer-body') as HTMLElement;
  firstBody.scrollTop = 500;

  fireEvent.click(document.querySelector('.ant-drawer-close') as HTMLElement);
  await waitFor(
    () => {
      expect(document.querySelector('.ant-drawer-body')).not.toBeInTheDocument();
    },
    { timeout: 3000 }
  );

  fireEvent.click(screen.getAllByRole('button', { name: /查看详情/ })[1]);
  await waitFor(
    () => {
      expect(screen.getByText('简述二')).toBeInTheDocument();
      expect((document.querySelector('.ant-drawer-body') as HTMLElement).scrollTop).toBe(0);
    },
    { timeout: 3000 }
  );
});

test('通过路由 state.recordId 自动打开结果抽屉并在关闭后保持关闭', async () => {
  render(
    <MemoryRouter initialEntries={[{ pathname: '/my-records', state: { recordId: 1 } }]}>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );
  expect(await screen.findByText('简述')).toBeInTheDocument();

  fireEvent.click(document.querySelector('.ant-drawer-close') as HTMLElement);
  await waitFor(
    () => {
      expect(document.querySelector('.ant-drawer-body')).not.toBeInTheDocument();
    },
    { timeout: 3000 }
  );
  expect(document.querySelector('.ant-drawer-body')).not.toBeInTheDocument();
});

test('路由 state.recordId 指向进行中记录时不自动打开结果抽屉', async () => {
  (examsApi.getMyRecords as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [{ ...records[0], id: 9, status: 'ongoing' }],
  } as never);
  (gradingApi.getMyRecordAnswers as Mock).mockClear();

  render(
    <MemoryRouter initialEntries={[{ pathname: '/my-records', state: { recordId: 9 } }]}>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );
  await screen.findByText('期中考试');
  expect(document.querySelector('.ant-drawer-body')).not.toBeInTheDocument();
  expect(gradingApi.getMyRecordAnswers).not.toHaveBeenCalled();
});

test('未公布成绩显示待公布', async () => {
  (examsApi.getMyRecords as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [
      {
        id: 1,
        exam_id: 1,
        student_id: 1,
        exam_title: '考试',
        score: null,
        status: 'submitted',
        switch_count: 0,
        start_time: '',
        created_at: '',
      },
    ],
  } as never);
  render(
    <MemoryRouter>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );
  expect(await screen.findByText('待公布')).toBeInTheDocument();
});

test('成绩未公布与答案隐藏时结果抽屉展示待公布并隐藏正确答案及AI评分', async () => {
  (examsApi.getMyRecords as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [
      {
        ...records[0],
        score: null,
        status: 'submitted',
      },
    ],
  } as never);
  (gradingApi.getMyRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [
      {
        id: 11,
        record_id: 1,
        question_id: 11,
        student_answer: '我的回答',
        score: null,
        is_correct: null,
        created_at: '2026-08-05 09:00:00',
        question: { type: 'essay', content: '未公布简答题', score: 10, answer: null },
        ai_grading: {
          answer_id: 11,
          question_id: 11,
          record_id: 1,
          grading_status: 'pending',
          grading_source: 'pending',
          ai_score: null,
          ai_feedback: null,
        },
      },
    ],
  } as never);

  render(
    <MemoryRouter>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );

  await screen.findByText('期中考试');
  fireEvent.click(screen.getByRole('button', { name: /查看详情/ }));
  expect(await screen.findByText('未公布简答题')).toBeInTheDocument();
  expect(screen.queryByText(/正确答案/)).not.toBeInTheDocument();
  expect(screen.queryByText(/AI 评分依据/)).not.toBeInTheDocument();
  expect(screen.queryByText(/0 \/ 10/)).not.toBeInTheDocument();
  expect(screen.getAllByText('待公布').length).toBeGreaterThanOrEqual(3);
});

test('成绩已公布但隐藏答案时仅隐藏正确答案行', async () => {
  (gradingApi.getMyRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [
      {
        ...answers[0],
        question: { type: 'essay', content: '隐藏答案题', score: 10, answer: null },
      },
    ],
  } as never);

  render(
    <MemoryRouter>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );

  await screen.findByText('期中考试');
  fireEvent.click(screen.getByRole('button', { name: /查看详情/ }));
  expect(await screen.findByText('隐藏答案题')).toBeInTheDocument();
  expect(screen.queryByText(/正确答案/)).not.toBeInTheDocument();
  expect(screen.getAllByText(/7 \/ 10/).length).toBeGreaterThanOrEqual(2);
});

test('记录总分已公布但主观题未批改时展示小计与待批改提示', async () => {
  (examsApi.getMyRecords as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [{ ...records[0], score: 30, status: 'submitted' }],
  } as never);
  (gradingApi.getMyRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [
      {
        ...answers[0],
        id: 21,
        question_id: 21,
        student_answer: 'A',
        score: 30,
        question: { type: 'single', content: '客观题', score: 30, answer: 'A' },
      },
      {
        ...answers[0],
        id: 22,
        question_id: 22,
        student_answer: '要点C',
        score: null,
        is_correct: null,
        question: { type: 'essay', content: '待批改简答题', score: 20, answer: '要点' },
      },
    ],
  } as never);

  render(
    <MemoryRouter>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );

  await screen.findByText('期中考试');
  fireEvent.click(screen.getByRole('button', { name: /查看详情/ }));
  expect(await screen.findByText('待批改简答题')).toBeInTheDocument();
  // 汇总按记录已公布的小计展示，不再因为逐题未批改而整体显示待公布
  expect(screen.getByText('30 / 50')).toBeInTheDocument();
  expect(screen.getByText('主观题待批改')).toBeInTheDocument();
  // 仅该未批改题的逐题行仍显示待公布，汇总不再是待公布
  expect(screen.getAllByText('待公布')).toHaveLength(1);
});

test('记录总分未公布时即使逐题已批改也显示待公布', async () => {
  (examsApi.getMyRecords as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [{ ...records[0], score: null, status: 'submitted' }],
  } as never);
  (gradingApi.getMyRecordAnswers as Mock).mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: [answers[0]],
  } as never);

  render(
    <MemoryRouter>
      <App>
        <MyRecords />
      </App>
    </MemoryRouter>
  );

  await screen.findByText('期中考试');
  fireEvent.click(screen.getByRole('button', { name: /查看详情/ }));
  expect(await screen.findByText('简述')).toBeInTheDocument();
  // 列表行与抽屉汇总均为待公布
  expect(screen.getAllByText('待公布').length).toBeGreaterThanOrEqual(2);
  expect(screen.queryByText('主观题待批改')).not.toBeInTheDocument();
});

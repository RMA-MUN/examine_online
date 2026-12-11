import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { App, Modal } from 'antd';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ExamTaking from './index';
import * as examsApi from '../../../api/exams';
import * as paramsApi from '../../../api/params';
import { countAnswered } from './utils';
import type { Paper } from '../../../types/record';
import type { Exam } from '../../../types/exam';

const paper: Paper = {
  record_id: 99,
  saved_answers: { 1: 'A' },
  server_time: '2026-09-15 10:00:00',
  record_start_time: '2026-09-15 09:00:00',
  duration_minutes: 30,
  remaining_seconds: 1800,
  questions: [
    {
      id: 1, exam_id: 7, type: 'single', content: '快速排序最坏时间复杂度是？',
      options: ['O(n log n)', 'O(n²)', 'O(n)', 'O(log n)'], score: 5,
      sort_order: 1, created_at: '2026-09-01 10:00:00',
    },
    {
      id: 2, exam_id: 7, type: 'judge', content: '栈是先进后出的线性结构。',
      options: null, score: 5,
      sort_order: 2, created_at: '2026-09-01 10:00:00',
    },
    {
      id: 3, exam_id: 7, type: 'blank', content: '二叉链表空指针域个数为 ______。',
      options: null, score: 6,
      sort_order: 3, created_at: '2026-09-01 10:00:00',
    },
  ],
};

const exam: Exam = {
  id: 7, course_id: 3, title: '《数据结构与算法》期中考试',
  description: null, start_time: '2026-09-15 09:00:00', end_time: '2026-09-15 11:00:00',
  duration: 30, total_score: 100, pass_score: 60, random_order: false,
  max_switch: 5, status: 'ongoing', created_at: '2026-09-01 09:00:00',
};

beforeEach(() => {
  vi.spyOn(examsApi, 'getPaper').mockResolvedValue({
    code: 200, message: 'success', data: paper,
  } as never);
  vi.spyOn(examsApi, 'getExam').mockResolvedValue({
    code: 200, message: 'success', data: exam,
  } as never);
  vi.spyOn(examsApi, 'saveAnswers').mockResolvedValue({
    code: 200, message: 'success', data: null,
  } as never);
  vi.spyOn(examsApi, 'recordSwitch').mockResolvedValue({
    code: 200, message: 'success', data: null,
  } as never);
  vi.spyOn(examsApi, 'getAnnouncements').mockResolvedValue({
    code: 200, message: 'success', data: [],
  } as never);
  vi.spyOn(examsApi, 'autoSubmitExam').mockResolvedValue({
    code: 200, message: 'success', data: { record_id: 99, exam_id: 7, status: 'submitted', score: 0 },
  } as never);
  vi.spyOn(paramsApi, 'getEffectiveParams').mockResolvedValue({
    code: 200,
    message: 'success',
    data: {
      'default.duration': '120',
      'default.pass_score': '60',
      'default.save_interval': '15',
      'default.max_switch': '3',
      'switch.show_objective_score': 'true',
      'switch.show_answer': 'false',
      'switch.auto_objective': 'true',
      'switch.ai_assist': 'true',
    },
  } as never);
});

afterEach(() => {
  vi.useRealTimers();
  Modal.destroyAll();
  document.querySelectorAll('.ant-modal-root').forEach((el) => el.parentElement?.remove());
  vi.restoreAllMocks();
});

const renderTaking = () =>
  render(
    <MemoryRouter
      initialEntries={[{ pathname: '/exams/7/take', state: { duration: 30 } }]}
    >
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
        </Routes>
      </App>
    </MemoryRouter>
  );

// utils 真实签名为 (answers: Record<string, AnswerValue|undefined>, questionIds: number[]) ——
// brief 示例用字符串 id，与实际不符，此处按真实签名断言"已答计数"语义。
test('countAnswered 真实签名：已答计数语义', () => {
  expect(countAnswered({ 1: 'A', 2: '' }, [1, 2])).toBe(1);
});

test('顶栏 .exam-bar 含品牌、考试名、.timer 与交卷按钮', async () => {
  const { container } = renderTaking();
  const bar = await screen.findByText('《数据结构与算法》期中考试');
  expect(bar.closest('.exam-bar')).not.toBeNull();
  // duration=30 → 1800s → 30:00
  expect(container.querySelector('.exam-bar .timer .timer-num')?.textContent).toBe('30:00');
  expect(screen.getByRole('button', { name: '交卷' })).toBeInTheDocument();
});

test('答题卡 .sheet 格子数与题目数一致，progress 统计已答', async () => {
  const { container } = renderTaking();
  await screen.findByText('《数据结构与算法》期中考试');
  const cells = container.querySelectorAll('.sheet button');
  expect(cells).toHaveLength(3);
  // saved_answers 中第 1 题已答
  expect(container.querySelector('#progress-pill')?.textContent).toMatch(/已答 1 \/ 3/);
  expect(container.querySelector('.sheet button.done')).not.toBeNull();
});

test('题目区 .q-card 渲染当前题，标记按钮可切换', async () => {
  const { container } = renderTaking();
  await screen.findByText('快速排序最坏时间复杂度是？');
  expect(container.querySelector('.q-card')).not.toBeNull();
  expect(container.querySelector('.q-card .q-no')).not.toBeNull();
  const markBtn = screen.getByRole('button', { name: /标记本题/ });
  fireEvent.click(markBtn);
  expect(screen.getByRole('button', { name: /取消标记/ })).toBeInTheDocument();
  expect(container.querySelector('.sheet button.flag')).not.toBeNull();
});

test('未切屏时不显示切屏 banner', async () => {
  const { container } = renderTaking();
  await screen.findByText('《数据结构与算法》期中考试');
  expect(container.querySelector('.banner-danger, .banner-warn')).toBeNull();
});

test('一次切屏只调用 recordSwitch，不重复上报 switch 事件', async () => {
  const reportSpy = vi.spyOn(examsApi, 'reportEvent').mockResolvedValue({
    code: 200, message: 'success', data: null,
  } as never);
  renderTaking();
  await screen.findByText('《数据结构与算法》期中考试');

  Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  document.dispatchEvent(new Event('visibilitychange'));

  await waitFor(() => expect(examsApi.recordSwitch).toHaveBeenCalledTimes(1));
  expect(reportSpy).not.toHaveBeenCalled();
  reportSpy.mockRestore();
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
});

test('用服务端 remaining_seconds 初始化倒计时并忽略路由 state.duration', async () => {
  vi.spyOn(examsApi, 'getPaper').mockResolvedValue({
    code: 200, message: 'success',
    data: { ...paper, remaining_seconds: 900 },
  } as never);
  const { container } = renderTaking();
  await screen.findByText('《数据结构与算法》期中考试');
  expect(container.querySelector('.exam-bar .timer .timer-num')?.textContent).toBe('15:00');
});

test('剩余时间为 0 时自动交卷并跳转成绩页', async () => {
  vi.spyOn(examsApi, 'getPaper').mockResolvedValue({
    code: 200, message: 'success',
    data: { ...paper, remaining_seconds: 0 },
  } as never);
  render(
    <MemoryRouter initialEntries={['/exams/7/take']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
          <Route path="/my-records" element={<div>成绩记录页</div>} />
        </Routes>
      </App>
    </MemoryRouter>
  );
  await waitFor(() => expect(examsApi.autoSubmitExam).toHaveBeenCalledWith(7));
  expect(await screen.findByText('成绩记录页')).toBeInTheDocument();
});

test('切屏响应 submitted=true 时提示并跳转', async () => {
  const infoSpy = vi.spyOn(Modal, 'info');
  vi.spyOn(examsApi, 'recordSwitch').mockResolvedValue({
    code: 200, message: 'success', data: { submitted: true },
  } as never);
  render(
    <MemoryRouter initialEntries={['/exams/7/take']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
          <Route path="/my-records" element={<div>成绩记录页</div>} />
        </Routes>
      </App>
    </MemoryRouter>
  );
  await screen.findByText('《数据结构与算法》期中考试');
  try {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findByText('切屏次数达到本场考试上限，系统已自动交卷。')).toBeInTheDocument();
    expect(screen.getAllByText('已自动交卷').length).toBeGreaterThanOrEqual(1);
    expect(infoSpy).toHaveBeenCalledWith(
      expect.objectContaining({ keyboard: false, maskClosable: false })
    );
    fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' });
    expect(screen.getByText('切屏次数达到本场考试上限，系统已自动交卷。')).toBeInTheDocument();
    const okBtn = document.querySelector('.ant-modal-confirm-btns button');
    expect(okBtn).not.toBeNull();
    fireEvent.click(okBtn!);
    expect(await screen.findByText('成绩记录页')).toBeInTheDocument();
  } finally {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  }
});

test('每 60 秒向服务端校准剩余时间；校准返回非 200 时提示考试已结束', async () => {
  vi.useFakeTimers();
  const getPaperSpy = vi.spyOn(examsApi, 'getPaper')
    .mockResolvedValueOnce({
      code: 200, message: 'success', data: { ...paper, remaining_seconds: 1800 },
    } as never)
    .mockResolvedValueOnce({
      code: 200, message: 'success', data: { ...paper, remaining_seconds: 1700 },
    } as never)
    .mockResolvedValueOnce({
      code: 400, message: '考试未开始或已结束', data: null,
    } as never);

  const { container } = render(
    <MemoryRouter initialEntries={['/exams/7/take']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
          <Route path="/my-records" element={<div>成绩记录页</div>} />
        </Routes>
      </App>
    </MemoryRouter>
  );

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(container.querySelector('.exam-bar .timer .timer-num')?.textContent).toBe('30:00');

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
  });
  expect(getPaperSpy).toHaveBeenCalledTimes(2);
  expect(container.querySelector('.exam-bar .timer .timer-num')?.textContent).toBe('28:20');

  await act(async () => {
    await vi.advanceTimersByTimeAsync(60000);
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(getPaperSpy).toHaveBeenCalledTimes(3);
  expect(screen.getAllByText('考试已结束').length).toBeGreaterThanOrEqual(1);
});

test('自动交卷失败时 5 秒后重试并成功跳转', async () => {
  vi.useFakeTimers();
  vi.spyOn(examsApi, 'getPaper').mockResolvedValue({
    code: 200, message: 'success', data: { ...paper, remaining_seconds: 2 },
  } as never);
  const autoSpy = vi.spyOn(examsApi, 'autoSubmitExam')
    .mockRejectedValueOnce(new Error('network error'))
    .mockResolvedValueOnce({
      code: 200, message: 'success', data: { record_id: 99, exam_id: 7, status: 'submitted', score: 0 },
    } as never);

  render(
    <MemoryRouter initialEntries={['/exams/7/take']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
          <Route path="/my-records" element={<div>成绩记录页</div>} />
        </Routes>
      </App>
    </MemoryRouter>
  );

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(autoSpy).not.toHaveBeenCalled();

  // 倒计时 2 秒归零触发首次自动交卷（失败）
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(autoSpy).toHaveBeenCalledTimes(1);

  // 5 秒后自动重试并成功跳转
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(autoSpy).toHaveBeenCalledTimes(2);
  expect(screen.getByText('成绩记录页')).toBeInTheDocument();
});

test('切屏强交后自动保存返回非 200 不再重复弹出考试已结束', async () => {
  vi.useFakeTimers();
  const confirmSpy = vi.spyOn(Modal, 'confirm');
  vi.spyOn(examsApi, 'recordSwitch').mockResolvedValue({
    code: 200, message: 'success', data: { submitted: true },
  } as never);
  vi.spyOn(examsApi, 'saveAnswers').mockResolvedValue({
    code: 400, message: '考试未进行中', data: null,
  } as never);

  render(
    <MemoryRouter initialEntries={['/exams/7/take']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
          <Route path="/my-records" element={<div>成绩记录页</div>} />
        </Routes>
      </App>
    </MemoryRouter>
  );

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  try {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(screen.getByText('切屏次数达到本场考试上限，系统已自动交卷。')).toBeInTheDocument();

    // 30 秒自动保存触发且返回非 200，应被 autoSubmittedRef 守卫拦截
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(examsApi.saveAnswers).toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.queryByText('考试已结束')).toBeNull();
  } finally {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  }
});

test('自动交卷返回非 200 code 时提示错误并在 5 秒后重试', async () => {
  vi.useFakeTimers();
  vi.spyOn(examsApi, 'getPaper').mockResolvedValue({
    code: 200, message: 'success', data: { ...paper, remaining_seconds: 1 },
  } as never);
  const autoSpy = vi.spyOn(examsApi, 'autoSubmitExam')
    .mockResolvedValueOnce({
      code: 400, message: '提交失败', data: null,
    } as never)
    .mockResolvedValueOnce({
      code: 200, message: 'success', data: { record_id: 99, exam_id: 7, status: 'submitted', score: 0 },
    } as never);

  render(
    <MemoryRouter initialEntries={['/exams/7/take']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
          <Route path="/my-records" element={<div>成绩记录页</div>} />
        </Routes>
      </App>
    </MemoryRouter>
  );

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  // 1 秒后倒计时归零，首次返回 code=400 不应跳转并提示重试
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(autoSpy).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('成绩记录页')).toBeNull();
  expect(screen.getByText('自动交卷失败，将自动重试')).toBeInTheDocument();

  // 5 秒后重试返回 code=200，成功跳转
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(autoSpy).toHaveBeenCalledTimes(2);
  expect(screen.getByText('成绩记录页')).toBeInTheDocument();
});

test('考试已结束弹窗打开后倒计时归零不再触发自动交卷或后台跳转', async () => {
  vi.useFakeTimers();
  vi.spyOn(examsApi, 'getPaper').mockResolvedValue({
    code: 200, message: 'success', data: { ...paper, remaining_seconds: 35 },
  } as never);
  vi.spyOn(examsApi, 'saveAnswers').mockResolvedValue({
    code: 400, message: '考试未进行中', data: null,
  } as never);

  render(
    <MemoryRouter initialEntries={['/exams/7/take']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
          <Route path="/my-records" element={<div>成绩记录页</div>} />
        </Routes>
      </App>
    </MemoryRouter>
  );

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  // 30 秒自动保存返回非 200，弹出考试已结束弹窗
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(screen.getAllByText('考试已结束').length).toBeGreaterThanOrEqual(1);

  // 再过 6 秒倒计时归零，不应触发 autoSubmitExam 也不应后台跳转
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });
  expect(examsApi.autoSubmitExam).not.toHaveBeenCalled();
  expect(screen.queryByText('成绩记录页')).toBeNull();
});

test('按有效参数 default.save_interval 展示提示并触发自动保存', async () => {
  vi.useFakeTimers();
  renderTaking();

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(screen.getByText('作答将每 15 秒自动保存')).toBeInTheDocument();
  expect(screen.getByText(/答案每 15 秒自动保存/)).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(14000);
  });
  expect(examsApi.saveAnswers).not.toHaveBeenCalled();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.resolve();
  });
  expect(examsApi.saveAnswers).toHaveBeenCalledTimes(1);
});

test('自动保存间隔限幅到 [3, 300] 秒并在参数接口失败时回退 30 秒', async () => {
  vi.spyOn(paramsApi, 'getEffectiveParams').mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: {
      'default.duration': '120',
      'default.pass_score': '60',
      'default.save_interval': '1',
      'default.max_switch': '3',
      'switch.show_objective_score': 'true',
      'switch.show_answer': 'false',
      'switch.auto_objective': 'true',
      'switch.ai_assist': 'true',
    },
  } as never);
  const first = renderTaking();
  expect(await screen.findByText('作答将每 3 秒自动保存')).toBeInTheDocument();
  first.unmount();

  vi.spyOn(paramsApi, 'getEffectiveParams').mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: {
      'default.duration': '120',
      'default.pass_score': '60',
      'default.save_interval': '999',
      'default.max_switch': '3',
      'switch.show_objective_score': 'true',
      'switch.show_answer': 'false',
      'switch.auto_objective': 'true',
      'switch.ai_assist': 'true',
    },
  } as never);
  const second = renderTaking();
  expect(await screen.findByText('作答将每 300 秒自动保存')).toBeInTheDocument();
  second.unmount();

  vi.spyOn(paramsApi, 'getEffectiveParams').mockRejectedValueOnce(new Error('network error'));
  renderTaking();
  expect(await screen.findByText('作答将每 30 秒自动保存')).toBeInTheDocument();
});

test('交卷返回 score 为 null 时提示成绩待公布并跳转成绩页', async () => {
  vi.spyOn(examsApi, 'submitExam').mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: { score: null },
  } as never);
  render(
    <MemoryRouter initialEntries={['/exams/7/take']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
          <Route path="/my-records" element={<div>成绩记录页</div>} />
        </Routes>
      </App>
    </MemoryRouter>
  );

  await screen.findByText('《数据结构与算法》期中考试');
  fireEvent.click(screen.getByRole('button', { name: '交卷' }));
  const okBtn = await screen.findByRole('button', { name: /^(确\s*定|OK)$/ });
  fireEvent.click(okBtn);
  expect(await screen.findByText('交卷成功，成绩待公布')).toBeInTheDocument();
  expect(await screen.findByText('成绩记录页')).toBeInTheDocument();
});

test('交卷返回具体 score 时提示得分并跳转成绩页', async () => {
  vi.spyOn(examsApi, 'submitExam').mockResolvedValueOnce({
    code: 200,
    message: 'success',
    data: { score: 85 },
  } as never);
  render(
    <MemoryRouter initialEntries={['/exams/7/take']}>
      <App>
        <Routes>
          <Route path="/exams/:examId/take" element={<ExamTaking />} />
          <Route path="/my-records" element={<div>成绩记录页</div>} />
        </Routes>
      </App>
    </MemoryRouter>
  );

  await screen.findByText('《数据结构与算法》期中考试');
  fireEvent.click(screen.getByRole('button', { name: '交卷' }));
  const okBtn = await screen.findByRole('button', { name: /^(确\s*定|OK)$/ });
  fireEvent.click(okBtn);
  expect(await screen.findByText('交卷成功，得分：85')).toBeInTheDocument();
  expect(await screen.findByText('成绩记录页')).toBeInTheDocument();
});

test('连续输入跨多个保存间隔仍按间隔保存最新答案', async () => {
  vi.useFakeTimers();
  renderTaking();

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  // 填空题不会自动跳题，便于持续改写同一题答案
  fireEvent.click(screen.getByRole('button', { name: '第 3 题' }));
  const input = screen.getByPlaceholderText('请输入答案');

  for (let i = 0; i < 45; i += 1) {
    fireEvent.change(input, { target: { value: `答案${i}` } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
  }

  const calls = vi.mocked(examsApi.saveAnswers).mock.calls;
  // 15s 保存间隔横跨 45s：稳定定时器应触发 3 次，而不是被连续输入一直重置
  expect(calls).toHaveLength(3);
  expect(calls[calls.length - 1][1]).toMatchObject({ 3: '答案44' });
});

test('试卷未加载时隐藏页不触发保存，加载后 flush 保存已加载答案', async () => {
  let resolvePaper: (value: unknown) => void = () => {};
  const pending = new Promise((resolve) => {
    resolvePaper = resolve;
  });
  vi.mocked(examsApi.getPaper).mockReturnValue(pending as never);

  try {
    renderTaking();
    await act(async () => {
      await Promise.resolve();
    });

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => {
      await Promise.resolve();
    });
    // getPaper 仍未返回：flush 必须 no-op，不能用空 answers 覆盖服务端草稿
    expect(examsApi.saveAnswers).not.toHaveBeenCalled();

    await act(async () => {
      resolvePaper({ code: 200, message: 'success', data: paper });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(await screen.findByText('《数据结构与算法》期中考试')).toBeInTheDocument();

    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(examsApi.saveAnswers).toHaveBeenCalled());
    const lastCall = vi.mocked(examsApi.saveAnswers).mock.calls.at(-1);
    expect(lastCall?.[1]).toEqual({ 1: 'A' });
    expect(lastCall?.[2]).toEqual([]);
  } finally {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  }
});

it('答题卡题干区不重复渲染 QuestionRenderer 的 .question-card-head', async () => {
  const { container } = renderTaking();
  expect(await screen.findByText('《数据结构与算法》期中考试')).toBeInTheDocument();
  expect(container.querySelector('.q-card .q-head')).not.toBeNull();
  expect(container.querySelector('.q-card .question-card-head')).toBeNull();
});

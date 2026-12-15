import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import QuestionBank from './index';
import axios from '../../api/axios';
import { deleteQuestion, generatePaperFromBasket, importBankFile } from '../../api/exams';

vi.mock('../../api/courses', () => ({
  getCourses: vi.fn().mockResolvedValue({ data: { items: [{ id: 3, name: '数据结构' }] } }),
}));

vi.mock('../../api/exams', () => ({
  getExams: vi.fn().mockResolvedValue({ data: { items: [] } }),
  importBankFile: vi.fn(),
  generatePaperFromBasket: vi.fn(),
  deleteQuestion: vi.fn().mockResolvedValue({ data: null }),
}));

vi.mock('../../api/axios', () => ({
  default: {
    get: vi.fn().mockResolvedValue({ data: { items: [] } }),
    post: vi.fn().mockResolvedValue({ data: {} }),
    put: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

const mockedGet = vi.mocked(axios.get as unknown as ReturnType<typeof vi.fn>);
const mockedPost = vi.mocked(axios.post as unknown as ReturnType<typeof vi.fn>);
const mockedPut = vi.mocked(axios.put as unknown as ReturnType<typeof vi.fn>);

const renderBank = () =>
  render(
    <App>
      <QuestionBank />
    </App>,
  );

beforeEach(() => {
  mockedGet.mockReset();
  mockedGet.mockResolvedValue({ data: { items: [] } } as unknown as never);
  mockedPost.mockReset();
  mockedPost.mockResolvedValue({ data: {} } as unknown as never);
  mockedPut.mockReset();
  mockedPut.mockResolvedValue({ data: {} } as unknown as never);
  vi.mocked(importBankFile).mockReset();
  vi.mocked(generatePaperFromBasket).mockReset();
  vi.mocked(deleteQuestion).mockReset();
  vi.mocked(deleteQuestion).mockResolvedValue({ data: null } as unknown as never);
});

it('P2按钮已裁剪：无替换同类题按钮', () => {
  renderBank();
  expect(screen.queryByRole('button', { name: '替换同类题' })).not.toBeInTheDocument();
});

it('编辑按钮已启用（不再disabled）', async () => {
  // 真实空题库渲染 EmptyState（不再回退 mocks），故此处 seed 一条真实题目
  mockedGet.mockResolvedValue({
    data: {
      total: 1,
      items: [
        {
          id: 7,
          type: 'single',
          content: '链表题干',
          options: ['A1', 'B1', 'C1'],
          answer: 'A',
          score: 5,
          course_id: 3,
          tags: ['线性表'],
          difficulty: 'easy',
        },
      ],
    },
  } as unknown as never);
  renderBank();
  await screen.findByText('链表题干');
  const btns = screen.getAllByRole('button', { name: '编辑' });
  expect(btns.length).toBeGreaterThan(0);
  btns.forEach((b) => expect(b).not.toBeDisabled());
});

it('无查重pill（假展示已删除）', () => {
  renderBank();
  expect(screen.queryByText(/题目查重/)).not.toBeInTheDocument();
});

it('无正确率/使用次数假列', () => {
  renderBank();
  expect(screen.queryByText(/正确率/)).not.toBeInTheDocument();
  expect(screen.queryByText(/使用次数/)).not.toBeInTheDocument();
});

it('头部统计使用接口 total（subjects/假总数已删除）', async () => {
  mockedGet.mockResolvedValueOnce({
    data: {
      total: 42,
      items: [
        {
          id: 7,
          type: 'single',
          content: '链表题干',
          options: ['A1', 'B1', 'C1'],
          answer: 'A',
          score: 5,
          course_id: 3,
          tags: ['线性表'],
          difficulty: 'easy',
        },
      ],
    },
  } as unknown as never);
  renderBank();
  await screen.findByText('链表题干');
  expect(screen.getByText('42')).toBeInTheDocument();
  expect(screen.queryByText(/4268/)).not.toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain('MOCK');
});

it('新建题目：Modal 含真实字段，提交调 POST /api/bank/questions 后刷新列表', async () => {
  mockedGet.mockResolvedValue({ data: { items: [], total: 0 } } as unknown as never);
  renderBank();
  fireEvent.click(screen.getByRole('button', { name: '新建题目' }));
  // ExamEdit 风格字段：题型/题目内容/选项（single 显示）/参考答案/分值/课程 ID/难度/知识点标签
  // 注：Antd 两字按钮会渲染为空格分隔（新 建），故用 dialog + 空格名定位 Modal 确认键
  const dialog = await screen.findByRole('dialog', { name: '新建题目' });
  expect(dialog).toBeInTheDocument();
  expect(screen.getByLabelText('题目内容')).toBeInTheDocument();
  expect(screen.getByLabelText('分值')).toBeInTheDocument();
  expect(screen.getByLabelText('参考答案')).toBeInTheDocument();
  expect(screen.getByLabelText('难度')).toBeInTheDocument();
  expect(screen.getByLabelText('所属学科')).toBeInTheDocument();
  expect(screen.getByLabelText('知识点标签')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('题目内容'), { target: { value: '新题干内容' } });
  fireEvent.change(screen.getByLabelText('参考答案'), { target: { value: 'A' } });
  fireEvent.mouseDown(screen.getByLabelText('所属学科'));
  fireEvent.click(await screen.findByTitle('数据结构'));
  // single 题型选项必填（与 ExamEdit 一致）：填满默认 4 个空选项
  const optionInputs = screen.getAllByPlaceholderText('选项内容');
  expect(optionInputs.length).toBeGreaterThanOrEqual(2);
  optionInputs.forEach((input, i) => {
    fireEvent.change(input, { target: { value: `选项${i + 1}` } });
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '新 建' }));

  await waitFor(() => {
    expect(mockedPost).toHaveBeenCalledWith(
      '/api/bank/questions',
      expect.objectContaining({ type: 'single', content: '新题干内容', answer: 'A', score: 5, course_id: 3 }),
    );
  });
  await waitFor(() => {
    expect(mockedGet).toHaveBeenCalledTimes(2);
  });
});

it('编辑：同 Modal 预填并调 PUT /api/questions/{id} 后刷新', async () => {
  mockedGet.mockResolvedValue({
    data: {
      total: 1,
      items: [
        {
          id: 7,
          type: 'single',
          content: '链表题干',
          options: ['A1', 'B1', 'C1'],
          answer: 'A',
          score: 5,
          course_id: 3,
          tags: ['线性表'],
          difficulty: 'easy',
        },
      ],
    },
  } as unknown as never);
  renderBank();
  await screen.findByText('链表题干');
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  const contentInput = await screen.findByLabelText('题目内容');
  expect((contentInput as HTMLTextAreaElement).value).toBe('链表题干');
  fireEvent.change(screen.getByLabelText('参考答案'), { target: { value: 'B' } });
  const editDialog = screen.getByRole('dialog', { name: '编辑题目' });
  fireEvent.click(within(editDialog).getByRole('button', { name: '保 存' }));
  await waitFor(() => {
    expect(mockedPut).toHaveBeenCalledWith(
      '/api/questions/7',
      expect.objectContaining({ content: '链表题干', answer: 'B' }),
    );
  });
});

it('真实空题库渲染 EmptyState，不再回退到 mocks 假数据', async () => {
  mockedGet.mockResolvedValue({ data: { items: [], total: 0 } } as unknown as never);
  renderBank();
  await screen.findByText(/没有符合条件的题目/);
  expect(screen.queryByRole('button', { name: '加入组卷' })).not.toBeInTheDocument();
  expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(1);
});

it('后端不可达时回退到 mocks 演示数据（离线占位保留）', async () => {
  mockedGet.mockRejectedValueOnce(new Error('network down'));
  renderBank();
  await waitFor(() => {
    expect(screen.getAllByRole('button', { name: '加入组卷' }).length).toBeGreaterThan(0);
  });
});

it('F2 导入失败透出第X行（reject映射error.response.data.data.errors）', async () => {
  vi.mocked(importBankFile).mockRejectedValueOnce({
    response: { data: { data: { errors: [{ row: 2, error: '题型非法' }] } } },
  });
  renderBank();
  fireEvent.click(screen.getByRole('button', { name: '导入题库' }));
  const dialog = await screen.findByRole('dialog', { name: '导入题库' });
  expect(within(dialog).getByRole('button', { name: '开始导入' })).toBeDisabled();

  fireEvent.mouseDown(dialog.querySelector('.ant-select') as HTMLElement);
  fireEvent.click(await screen.findByTitle('数据结构'));

  const input = within(dialog).getByLabelText('选择题库文件') as HTMLInputElement;
  const file = new File(['x'], 'bank.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  fireEvent.change(input, { target: { files: [file] } });

  const okBtn = within(dialog).getByRole('button', { name: '开始导入' });
  expect(okBtn).not.toBeDisabled();
  fireEvent.click(okBtn);

  await waitFor(() => {
    expect(importBankFile).toHaveBeenCalledWith(file, 3);
  });
  await screen.findByText(/第2行题型非法/);
  expect(input.value).toBe('');
  const openDialog = screen.getByRole('dialog', { name: '导入题库' });
  expect(openDialog).toBeInTheDocument();
  expect(openDialog.className).not.toContain('ant-zoom-leave');
});

it('导入题库弹窗：选学科与文件后调 importBankFile(file, courseId) 并关闭刷新', async () => {
  vi.mocked(importBankFile).mockResolvedValueOnce({
    code: 201,
    data: { count: 2, imported_count: 2 },
  } as unknown as never);
  renderBank();
  fireEvent.click(screen.getByRole('button', { name: '导入题库' }));
  const dialog = await screen.findByRole('dialog', { name: '导入题库' });

  fireEvent.mouseDown(dialog.querySelector('.ant-select') as HTMLElement);
  fireEvent.click(await screen.findByTitle('数据结构'));

  const input = within(dialog).getByLabelText('选择题库文件') as HTMLInputElement;
  const file = new File(['x'], 'bank.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(within(dialog).getByRole('button', { name: '开始导入' }));

  await waitFor(() => {
    expect(importBankFile).toHaveBeenCalledWith(file, 3);
  });
  await screen.findByText(/题库导入成功，共 2 题/);
  await waitFor(() => {
    expect(mockedGet).toHaveBeenCalledTimes(2);
    const d = screen.queryByRole('dialog', { name: '导入题库' });
    expect(d === null || d.className.includes('ant-zoom-leave')).toBe(true);
  });
});

it('F3 死字段已删除（生成试卷 Modal 无 paperName/duration/publishClass 与乱序/发布checkbox）', async () => {
  // 真实空题库渲染 EmptyState（不再回退 mocks），故此处 seed 一条真实题目
  mockedGet.mockResolvedValue({
    data: {
      total: 1,
      items: [
        {
          id: 7,
          type: 'single',
          content: '链表题干',
          options: ['A1', 'B1', 'C1'],
          answer: 'A',
          score: 5,
          course_id: 3,
          tags: ['线性表'],
          difficulty: 'easy',
        },
      ],
    },
  } as unknown as never);
  renderBank();
  await screen.findByText('链表题干');
  // 先加入一题以启用“生成试卷”
  const addBtns = screen.getAllByRole('button', { name: '加入组卷' });
  fireEvent.click(addBtns[0]);
  const genBtn = screen.getByRole('button', { name: '生成试卷' });
  fireEvent.click(genBtn);
  await screen.findByText('落盘目标考试');
  expect(screen.queryByLabelText('试卷名称')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('考试时长（分钟）')).not.toBeInTheDocument();
  expect(screen.queryByText('发布班级')).not.toBeInTheDocument();
  expect(document.body.innerHTML).not.toContain('P2待接入暂不生效');
  expect(screen.queryByText(/题目乱序/)).not.toBeInTheDocument();
  expect(screen.queryByText(/选项乱序/)).not.toBeInTheDocument();
  expect(screen.queryByText(/立即发布/)).not.toBeInTheDocument();
});

it('新建简答题可配置评分要点并提交', async () => {
  mockedGet.mockResolvedValue({ data: { items: [], total: 0 } } as unknown as never);
  renderBank();
  fireEvent.click(await screen.findByRole('button', { name: '新建题目' }));
  const dialog = await screen.findByRole('dialog', { name: '新建题目' });

  fireEvent.mouseDown(screen.getByLabelText('题型'));
  fireEvent.click(await screen.findByTitle('简答'));

  fireEvent.click(await screen.findByText('添加评分要点'));
  expect(screen.getByText('分项合计 0 / 题目分值 5')).toBeInTheDocument();

  fireEvent.mouseDown(screen.getByLabelText('所属学科'));
  fireEvent.click(await screen.findByTitle('数据结构'));
  fireEvent.change(screen.getByLabelText('题目内容'), { target: { value: '简述二叉树性质' } });
  fireEvent.change(screen.getByPlaceholderText('评分要点'), { target: { value: '核心性质' } });
  fireEvent.change(screen.getByLabelText('评分要点分值'), { target: { value: '5' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '新 建' }));

  await waitFor(() => {
    expect(mockedPost).toHaveBeenCalledWith(
      '/api/bank/questions',
      expect.objectContaining({
        type: 'essay',
        content: '简述二叉树性质',
        answer: null,
        score: 5,
        course_id: 3,
        grading_rubric: [{ criterion_id: 'p1', criterion: '核心性质', points: 5 }],
      }),
    );
  });
});

it('简答题评分要点校验：空项、重复标识、分值和不等于题目分值均阻止提交', async () => {
  mockedGet.mockResolvedValue({ data: { items: [], total: 0 } } as unknown as never);
  renderBank();
  fireEvent.click(await screen.findByRole('button', { name: '新建题目' }));
  const dialog = await screen.findByRole('dialog', { name: '新建题目' });

  fireEvent.mouseDown(screen.getByLabelText('题型'));
  fireEvent.click(await screen.findByTitle('简答'));
  fireEvent.mouseDown(screen.getByLabelText('所属学科'));
  fireEvent.click(await screen.findByTitle('数据结构'));
  fireEvent.change(screen.getByLabelText('题目内容'), { target: { value: '简答题校验' } });

  fireEvent.click(screen.getByText('添加评分要点'));
  fireEvent.click(within(dialog).getByRole('button', { name: '新 建' }));
  await screen.findByText('评分要点标识和描述不能为空');
  expect(mockedPost).not.toHaveBeenCalled();

  fireEvent.change(screen.getByPlaceholderText('评分要点'), { target: { value: '要点1' } });
  fireEvent.change(screen.getByLabelText('评分要点分值'), { target: { value: '2' } });
  fireEvent.click(screen.getByText('添加评分要点'));
  fireEvent.change(screen.getAllByPlaceholderText('标识')[1], { target: { value: 'p1' } });
  fireEvent.change(screen.getAllByPlaceholderText('评分要点')[1], { target: { value: '要点2' } });
  fireEvent.change(screen.getAllByLabelText('评分要点分值')[1], { target: { value: '3' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '新 建' }));
  await screen.findByText('评分要点标识不能重复');
  expect(mockedPost).not.toHaveBeenCalled();

  fireEvent.change(screen.getAllByPlaceholderText('标识')[1], { target: { value: 'p2' } });
  fireEvent.change(screen.getAllByLabelText('评分要点分值')[1], { target: { value: '1' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '新 建' }));
  await screen.findByText('评分要点总分必须等于题目分值');
  expect(mockedPost).not.toHaveBeenCalled();
});

it('编辑简答题回填评分要点并支持清空答案与评分要点', async () => {
  mockedGet.mockResolvedValue({
    data: {
      total: 1,
      items: [
        {
          id: 8,
          type: 'essay',
          content: '解释封装',
          answer: '旧答案',
          score: 10,
          course_id: 3,
          tags: ['面向对象'],
          difficulty: 'medium',
          grading_rubric: [
            { criterion_id: 'a', criterion: '定义', points: 6 },
            { criterion_id: 'b', criterion: '作用', points: 4 },
          ],
        },
      ],
    },
  } as unknown as never);
  renderBank();
  await screen.findByText('解释封装');
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  const dialog = await screen.findByRole('dialog', { name: '编辑题目' });
  expect(screen.getByText('分项合计 10 / 题目分值 10')).toBeInTheDocument();
  expect(screen.getByDisplayValue('定义')).toBeInTheDocument();
  expect(screen.getByDisplayValue('作用')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('参考答案'), { target: { value: '' } });
  fireEvent.click(screen.getAllByLabelText('删除评分要点')[0]);
  fireEvent.click(screen.getAllByLabelText('删除评分要点')[0]);
  fireEvent.click(within(dialog).getByRole('button', { name: '保 存' }));

  await waitFor(() => {
    expect(mockedPut).toHaveBeenCalledWith(
      '/api/questions/8',
      expect.objectContaining({
        type: 'essay',
        content: '解释封装',
        answer: null,
        grading_rubric: null,
      }),
    );
  });
});

it('保存失败优先展示后端 detail 错误提示', async () => {
  mockedGet.mockResolvedValue({ data: { items: [], total: 0 } } as unknown as never);
  mockedPost.mockRejectedValueOnce({
    response: { status: 422, data: { detail: '评分要点总分必须等于题目分值' } },
  });
  renderBank();
  fireEvent.click(await screen.findByRole('button', { name: '新建题目' }));
  const dialog = await screen.findByRole('dialog', { name: '新建题目' });
  fireEvent.mouseDown(screen.getByLabelText('所属学科'));
  fireEvent.click(await screen.findByTitle('数据结构'));
  fireEvent.change(screen.getByLabelText('题目内容'), { target: { value: '测试detail' } });
  fireEvent.change(screen.getByLabelText('参考答案'), { target: { value: 'A' } });
  screen.getAllByPlaceholderText('选项内容').forEach((input, i) => {
    fireEvent.change(input, { target: { value: `选项${i + 1}` } });
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '新 建' }));
  await screen.findByText('评分要点总分必须等于题目分值');
});

it('行内删除调用 deleteQuestion', async () => {
  mockedGet.mockResolvedValue({
    data: { items: [{ id: 9, type: 'single', content: '题', score: 5, answer: 'A', options: ['A', 'B'], course_id: 3 }], total: 1 },
  } as unknown as never);
  renderBank();
  fireEvent.click(await screen.findByText('删除'));
  fireEvent.click(screen.getByText('确 定'));
  await waitFor(() => expect(deleteQuestion).toHaveBeenCalledWith(9));
});

it('页头置顶、横向筛选条与题目列表/组卷篮两栏布局且题型筛选不重复', async () => {
  mockedGet.mockResolvedValue({ data: { items: [], total: 0 } } as unknown as never);
  const { container } = renderBank();
  await screen.findByText(/没有符合条件的题目/);
  expect(container.querySelector('.bank-topbar')).toBeNull();
  expect(container.querySelector('.page-head .toolbar')).not.toBeNull();
  expect(container.querySelector('.bank-filterbar')).not.toBeNull();
  expect(container.querySelector('.bank-cols')).not.toBeNull();
  expect(container.querySelector('.mj-bank .cols-3')).toBeNull();
  expect(container.querySelectorAll('.bank-filterbar .seg')).toHaveLength(1);
  expect(container.querySelectorAll('.mj-bank .seg')).toHaveLength(1);
});

it('组卷篮加入 10+ 题时列表限高在 .basket-list 内、题型汇总用紧凑网格且操作按钮在列表外', async () => {
  const items = Array.from({ length: 12 }, (_, idx) => ({
    id: idx + 1,
    type: ['single', 'multiple', 'judge', 'blank', 'essay'][idx % 5],
    content: `第 ${idx + 1} 题题干内容`,
    options: ['A', 'B'],
    answer: 'A',
    score: 5,
    course_id: 3,
    tags: ['综合'],
    difficulty: 'medium',
  }));
  mockedGet.mockResolvedValue({ data: { items, total: 12 } } as unknown as never);
  const { container } = renderBank();
  await screen.findByText('第 12 题题干内容');
  const addBtns = screen.getAllByRole('button', { name: '加入组卷' });
  addBtns.forEach((btn) => fireEvent.click(btn));
  const basketList = container.querySelector('.basket-panel .basket-list');
  expect(basketList).not.toBeNull();
  expect(basketList?.querySelectorAll('.basket-row')).toHaveLength(12);
  expect(container.querySelector('.basket-panel .basket-struct')).not.toBeNull();
  const genBtn = screen.getByRole('button', { name: '生成试卷' });
  expect(basketList?.contains(genBtn)).toBe(false);
});

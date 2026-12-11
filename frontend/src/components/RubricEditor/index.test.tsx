import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import RubricEditor from './index';

describe('RubricEditor', () => {
  test('新增评分要点并回调', () => {
    const onChange = vi.fn();
    render(<RubricEditor value={[]} onChange={onChange} fullScore={10} />);
    fireEvent.click(screen.getByText('添加评分要点'));
    expect(onChange).toHaveBeenCalledWith([
      { criterion_id: 'p1', criterion: '', points: 0 },
    ]);
  });

  test('删除首项后再新增会跳过已存在的 criterion_id', () => {
    const onChange = vi.fn();
    render(
      <RubricEditor
        value={[{ criterion_id: 'p2', criterion: '要点二', points: 10 }]}
        onChange={onChange}
        fullScore={10}
      />
    );
    fireEvent.click(screen.getByText('添加评分要点'));
    expect(onChange).toHaveBeenCalledWith([
      { criterion_id: 'p2', criterion: '要点二', points: 10 },
      { criterion_id: 'p3', criterion: '', points: 0 },
    ]);
  });

  test('编辑评分要点字段与删除行触发对应回调', () => {
    const onChange = vi.fn();
    render(
      <RubricEditor
        value={[
          { criterion_id: 'p1', criterion: '定义', points: 4 },
          { criterion_id: 'p2', criterion: '举例', points: 6 },
        ]}
        onChange={onChange}
        fullScore={10}
      />
    );

    const idInputs = screen.getAllByPlaceholderText('标识');
    fireEvent.change(idInputs[0], { target: { value: 'def' } });
    expect(onChange).toHaveBeenLastCalledWith([
      { criterion_id: 'def', criterion: '定义', points: 4 },
      { criterion_id: 'p2', criterion: '举例', points: 6 },
    ]);

    const textInputs = screen.getAllByPlaceholderText('评分要点');
    fireEvent.change(textInputs[1], { target: { value: '实际案例' } });
    expect(onChange).toHaveBeenLastCalledWith([
      { criterion_id: 'p1', criterion: '定义', points: 4 },
      { criterion_id: 'p2', criterion: '实际案例', points: 6 },
    ]);

    const pointInputs = screen.getAllByLabelText('评分要点分值');
    fireEvent.change(pointInputs[0], { target: { value: '5' } });
    expect(onChange).toHaveBeenLastCalledWith([
      { criterion_id: 'p1', criterion: '定义', points: 5 },
      { criterion_id: 'p2', criterion: '举例', points: 6 },
    ]);

    const removeButtons = screen.getAllByLabelText('删除评分要点');
    fireEvent.click(removeButtons[0]);
    expect(onChange).toHaveBeenLastCalledWith([
      { criterion_id: 'p2', criterion: '举例', points: 6 },
    ]);
  });

  test('分项合计与题目分值一致与否决定告警样式', () => {
    const { rerender } = render(
      <RubricEditor
        value={[{ criterion_id: 'p1', criterion: '定义', points: 6 }]}
        fullScore={10}
      />
    );
    const mismatchSummary = screen.getByText('分项合计 6 / 题目分值 10');
    expect(mismatchSummary).toHaveClass('pill', 'pill-warn');

    rerender(
      <RubricEditor
        value={[{ criterion_id: 'p1', criterion: '定义', points: 10 }]}
        fullScore={10}
      />
    );
    const matchSummary = screen.getByText('分项合计 10 / 题目分值 10');
    expect(matchSummary).not.toHaveClass('pill-warn');
  });

  test('value 为 null 时安全降级为空列表', () => {
    const onChange = vi.fn();
    render(<RubricEditor value={null} onChange={onChange} fullScore={5} />);
    expect(screen.getByText('分项合计 0 / 题目分值 5')).toHaveClass('pill', 'pill-warn');
    fireEvent.click(screen.getByText('添加评分要点'));
    expect(onChange).toHaveBeenCalledWith([
      { criterion_id: 'p1', criterion: '', points: 0 },
    ]);
  });
});

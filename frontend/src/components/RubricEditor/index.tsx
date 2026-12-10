import React from 'react';
import { Button, Input, InputNumber, Space } from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import type { RubricItem } from '../../types/question';

interface RubricEditorProps {
  value?: RubricItem[] | null;
  onChange?: (value: RubricItem[]) => void;
  fullScore: number;
}

/** 受控简答题评分要点编辑器：支持增删改要点，并校验分项合计与题目分值。 */
const RubricEditor = ({ value, onChange, fullScore }: RubricEditorProps) => {
  const items = value ?? [];

  const update = (index: number, patch: Partial<RubricItem>) => {
    const next = items.map((item, i) => (i === index ? { ...item, ...patch } : item));
    onChange?.(next);
  };

  const add = () => {
    const used = new Set(items.map((item) => item.criterion_id));
    let n = items.length + 1;
    while (used.has(`p${n}`)) n += 1;
    onChange?.([
      ...items,
      { criterion_id: `p${n}`, criterion: '', points: 0 },
    ]);
  };

  const remove = (index: number) => {
    onChange?.(items.filter((_, i) => i !== index));
  };

  const total = items.reduce((sum, item) => sum + (Number(item.points) || 0), 0);

  return (
    <Space orientation="vertical" style={{ width: '100%' }}>
      {items.map((item, index) => (
        <Space key={index} align="baseline" style={{ width: '100%' }}>
          <Input
            value={item.criterion_id}
            onChange={(e) => update(index, { criterion_id: e.target.value })}
            placeholder="标识"
            style={{ width: 110 }}
          />
          <Input
            value={item.criterion}
            onChange={(e) => update(index, { criterion: e.target.value })}
            placeholder="评分要点"
            style={{ width: 300 }}
          />
          <InputNumber
            min={0}
            aria-label="评分要点分值"
            value={item.points}
            onChange={(v) => update(index, { points: v ?? 0 })}
            style={{ width: 90 }}
          />
          <MinusCircleOutlined aria-label="删除评分要点" onClick={() => remove(index)} />
        </Space>
      ))}
      <Button type="dashed" onClick={add} icon={<PlusOutlined />} block>
        添加评分要点
      </Button>
      <span className={total === fullScore ? '' : 'pill pill-warn'}>
        分项合计 {total} / 题目分值 {fullScore}
      </span>
    </Space>
  );
};

export default RubricEditor;

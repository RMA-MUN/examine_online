import React, { useEffect, useMemo, useState } from 'react';
import { App, Button, Collapse, Input, InputNumber, Popconfirm, Space, Spin, Switch, Tag } from 'antd';
import { gradeAnswer, finalizeRecord, retryAiGrading } from '../../../api/grading';
import { shouldShowAiGrading, canTriggerAiGrading } from '../../../utils/aiGrading';
import { getQuestionTypeMeta } from '../../../constants/questionTypes';
import type { ExamRecord } from '../../../types/record';
import type { AiGrading, Answer, GradeRequest } from '../../../types/answer';
import type { RubricItem, QuestionType } from '../../../types/question';

export type GradingMode = 'by-question' | 'by-student';

interface WorkspaceProps {
  record: ExamRecord | null;
  answers: Answer[];
  loading: boolean;
  selectedIdx: number;
  onSelectIdx: (idx: number) => void;
  onChanged?: () => void;
  onNext?: () => void;
}

export interface ScorePoint {
  id: string;
  label: string;
  score: number;
}

/** 由题目评分要点（grading_rubric）拆出评分点，供 .pt 勾选联动总分。
 * rubric 缺失时回退为单个满分点（不虚构拆分）。RubricItem 形状见 backend/app/schemas/question.py：
 * { criterion_id, criterion, points }。 */
export const buildPoints = (full: number, rubric?: RubricItem[] | null): ScorePoint[] => {
  if (rubric && rubric.length > 0) {
    return rubric.map((item) => ({ id: item.criterion_id, label: item.criterion, score: item.points }));
  }
  if (!full || full <= 0) return [];
  return [{ id: 'p1', label: '答案正确', score: full }];
};

const COMMENT_TEMPLATES = [
  '思路正确，细节可再补充。',
  '过程完整，书写规范。',
  '答案有误，请复习相关知识点。',
];

const clampScore = (value: number | null, full: number) => {
  const v = value ?? 0;
  return Math.max(0, Math.min(full, Math.round(v)));
};

const parseChoiceKeys = (type?: QuestionType, value?: string | null): Set<string> => {
  if (type !== 'single' && type !== 'multiple') return new Set();
  const raw = (value == null ? '' : String(value)).trim().toUpperCase().replace(/[,，\s]+/g, '');
  if (!raw) return new Set();
  return new Set(raw.split(''));
};

const Workspace = ({ record, answers, loading, selectedIdx, onSelectIdx, onChanged, onNext }: WorkspaceProps) => {
  const { message } = App.useApp();
  const [scores, setScores] = useState<Record<number, number>>({});
  const [correctness, setCorrectness] = useState<Record<number, boolean>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [overrideReasons, setOverrideReasons] = useState<Record<number, string>>({});
  const [checkedPoints, setCheckedPoints] = useState<Record<number, string[]>>({});
  const [comments, setComments] = useState<Record<number, string>>({});
  const [aiPatches, setAiPatches] = useState<Record<number, Partial<AiGrading>>>({});

  // 判分输入初始化语义与 GradingDrawer 一致：score 回填、客观题回填正确性；评语回填 teacher_comment
  useEffect(() => {
    const s: Record<number, number> = {};
    const c: Record<number, boolean> = {};
    const cm: Record<number, string> = {};
    answers.forEach((a) => {
      s[a.id] = a.score ?? 0;
      c[a.id] = a.is_correct === true;
      cm[a.id] = a.teacher_comment ?? '';
    });
    setScores(s);
    setCorrectness(c);
    setComments(cm);
    setAiPatches({});
  }, [answers]);

  const effectiveAnswers = useMemo(
    () =>
      answers.map((a) =>
        aiPatches[a.id] && a.ai_grading
          ? { ...a, ai_grading: { ...a.ai_grading, ...aiPatches[a.id] } }
          : a
      ),
    [answers, aiPatches]
  );

  const current: Answer | undefined = effectiveAnswers[selectedIdx];
  const full = current?.question?.score ?? 0;
  const rubric = current?.question?.grading_rubric;
  const points = useMemo(() => buildPoints(full, rubric), [full, rubric]);
  const isObjective = current
    ? ['single', 'multiple', 'judge'].includes(current.question?.type ?? '')
    : false;
  const refKeys = parseChoiceKeys(current?.question?.type, current?.question?.answer);
  const stuKeys = parseChoiceKeys(current?.question?.type, current?.student_answer);

  const handleSave = async (answer: Answer): Promise<boolean> => {
    setSavingId(answer.id);
    try {
      const objective = ['single', 'multiple', 'judge'].includes(answer.question?.type ?? '');
      const payload: GradeRequest = { score: scores[answer.id] ?? 0 };
      const aiScore = answer.ai_grading?.ai_score;
      if ((answer.question?.type === 'essay' || answer.question?.type === 'blank') && aiScore != null && payload.score !== aiScore) {
        const reason = overrideReasons[answer.id]?.trim();
        if (!reason) {
          message.error('请填写修改原因');
          return false;
        }
        payload.override_reason = reason;
      }
      if (objective) payload.is_correct = correctness[answer.id];
      const comment = comments[answer.id];
      if (comment !== undefined) payload.teacher_comment = comment;
      await gradeAnswer(answer.id, payload);
      message.success('已保存');
      onChanged?.();
      return true;
    } catch (error) {
      message.error('保存失败');
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const handleRetryAiGrading = async (answerId: number, isRetry = true) => {
    setSavingId(answerId);
    try {
      await retryAiGrading(answerId);
      setAiPatches((prev) => ({
        ...prev,
        [answerId]: { grading_status: 'pending', last_error: null, has_ai_task: true },
      }));
      message.success(isRetry ? '已重新提交 AI 评分' : '已提交 AI 评分');
      onChanged?.();
    } catch (error) {
      const detail = (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      message.error(detail || (isRetry ? '重新 AI 评分失败' : 'AI 评分触发失败'));
    } finally {
      setSavingId(null);
    }
  };

  const handleAutoGrade = async () => {
    if (!record) return;
    const objective = effectiveAnswers.filter((a) =>
      ['single', 'multiple', 'judge'].includes(a.question?.type ?? '')
    );
    if (objective.length === 0) {
      message.info('没有客观题');
      return;
    }
    const nextScores: Record<number, number> = { ...scores };
    const nextCorrect: Record<number, boolean> = { ...correctness };
    const judgeMap: Record<string, string> = {
      TRUE: '对', FALSE: '错', 正确: '对', 错误: '错',
      T: '对', F: '错', YES: '对', NO: '错', Y: '对', N: '错', 1: '对', 0: '错',
    };
    const normalize = (type: QuestionType, value?: string | null): string => {
      let v = (value == null ? '' : String(value)).trim().toUpperCase();
      if (type === 'multiple') v = v.replace(/[,，\s]+/g, '').split('').sort().join('');
      if (type === 'judge') v = judgeMap[v] || v;
      return v;
    };
    objective.forEach((a) => {
      const type = a.question?.type ?? 'blank';
      const stu = normalize(type, a.student_answer);
      const ans = normalize(type, a.question?.answer);
      const ok = !!stu && stu === ans;
      nextScores[a.id] = ok ? (a.question?.score ?? 0) : 0;
      nextCorrect[a.id] = ok;
    });
    setScores(nextScores);
    setCorrectness(nextCorrect);
    for (const a of objective) {
      try {
        await gradeAnswer(a.id, { score: nextScores[a.id], is_correct: nextCorrect[a.id] });
      } catch (e) {
        // 单题失败不中断，继续其余题目
      }
    }
    message.success(`已自动判分 ${objective.length} 道客观题`);
    onChanged?.();
  };

  const handleFinalize = async () => {
    if (!record) return;
    try {
      await finalizeRecord(record.id);
      message.success('终评成功');
      onChanged?.();
    } catch (error) {
      // 后端在主观题未批改完时返回 400 + detail，优先展示具体原因
      const detail = (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      message.error(detail || '终评失败');
    }
  };

  const togglePoint = (answerId: number, pointId: string) => {
    const prev = checkedPoints[answerId] ?? [];
    const next = prev.includes(pointId) ? prev.filter((id) => id !== pointId) : [...prev, pointId];
    setCheckedPoints((p) => ({ ...p, [answerId]: next }));
    const sum = points.filter((pt) => next.includes(pt.id)).reduce((a, x) => a + x.score, 0);
    setScores((p) => ({ ...p, [answerId]: clampScore(sum, full) }));
  };

  const giveFull = () => {
    if (!current) return;
    setCheckedPoints((p) => ({ ...p, [current.id]: points.map((pt) => pt.id) }));
    setScores((p) => ({ ...p, [current.id]: full }));
  };

  const aiScore = current?.ai_grading?.ai_score;
  const confidence = current?.ai_grading?.ai_feedback?.confidence;
  const myScore = current ? (scores[current.id] ?? 0) : 0;
  const diffPct = current && full > 0 && aiScore != null
    ? (Math.abs(myScore - aiScore) / full) * 100
    : null;
  const overThreshold = diffPct != null && diffPct > 10;

  // 快捷键：Enter 提交并下一篇 · 数字 1–9 勾选对应评分点。
  // 焦点在输入类控件或按钮上时忽略，避免与原生交互（按钮 Enter 点击、输入框回车）重复触发
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(target.tagName) ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Enter') {
        if (!current) return;
        e.preventDefault();
        void handleSave(current).then((ok) => {
          if (ok) onNext?.();
        });
        return;
      }
      const n = Number(e.key);
      if (Number.isInteger(n) && n >= 1 && n <= 9 && current) {
        const pt = points[n - 1];
        if (!pt) return;
        e.preventDefault();
        togglePoint(current.id, pt.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current, points, handleSave, onNext, togglePoint]);

  if (!record) {
    return (
      <>
        <div className="stack">
          <div className="panel">
            <div className="panel-body">
              <span className="meta">请先选择考试并挑选阅卷记录</span>
            </div>
          </div>
        </div>
        <div className="stack rail" />
      </>
    );
  }

  return (
    <>
      <div className="stack" data-od-id="paper">
        <div className="panel">
          <div className="panel-head">
            <div className="panel-head-main">
              <span className="title-sm">
                {record.student?.name || `学生 ${record.student_id}`} · {record.student?.username ?? record.student_id}
              </span>
              <div className="meta">
                交卷 {record.submit_time ? new Date(record.submit_time).toLocaleString() : '-'} · 切屏 {record.switch_count} 次
              </div>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <Button
                className="btn btn-secondary btn-sm"
                disabled={selectedIdx <= 0}
                onClick={() => onSelectIdx(selectedIdx - 1)}
              >
                上一份
              </Button>
              <Button
                className="btn btn-secondary btn-sm"
                disabled={selectedIdx >= effectiveAnswers.length - 1}
                onClick={() => onSelectIdx(selectedIdx + 1)}
              >
                下一份
              </Button>
            </div>
          </div>
          <div className="panel-body stack">
            <Spin spinning={loading}>
              {current ? (
                <>
                  <div>
                    <div className="label" style={{ marginBottom: 7 }}>题目</div>
                    <p className="answer-box">
                      <Tag color={getQuestionTypeMeta(current.question?.type).color}>
                        {getQuestionTypeMeta(current.question?.type).text}
                      </Tag>{' '}
                      {current.question?.content}
                      <span className="meta" style={{ marginLeft: 8 }}>（{full} 分）</span>
                    </p>
                  </div>
                  {Array.isArray(current.question?.options) && current.question.options.length > 0 && (
                    <div>
                      <div className="label" style={{ marginBottom: 7 }}>选项</div>
                      <div className="option-list">
                        {current.question.options.map((opt, idx) => {
                          const key = String.fromCharCode(65 + idx);
                          const isRef = refKeys.has(key);
                          const isStu = stuKeys.has(key);
                          const cls = isRef
                            ? 'option-item is-ref'
                            : isStu
                              ? 'option-item is-wrong'
                              : 'option-item';
                          return (
                            <div key={`${current.id}-opt-${idx}`} className={cls}>
                              <span className="option-key">{key}</span>
                              <span className="option-text">{opt}</span>
                              {(isRef || isStu) && (
                                <span className="option-tags">
                                  {isRef && <span className="pill pill-ok">参考答案</span>}
                                  {isStu && (
                                    <span className={`pill ${isRef ? 'pill-info' : 'pill-warn'}`}>
                                      考生选择
                                    </span>
                                  )}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div>
                    <div className="label" style={{ marginBottom: 7 }}>参考答案</div>
                    <p className="answer-box ref">{current.question?.answer || '（无）'}</p>
                  </div>
                  <div>
                    <div className="label" style={{ marginBottom: 7 }}>考生作答</div>
                    <p className="answer-box">{current.student_answer || '（未作答）'}</p>
                  </div>
                  <div>
                    <div className="label" style={{ marginBottom: 7 }}>机器预判</div>
                    <div className="row-wrap">
                      {aiScore != null && (
                        <span className="pill pill-info"><i className="pill-dot" />AI 预判 {aiScore} 分</span>
                      )}
                      {confidence != null && (
                        <span className="pill pill-neutral">置信度 {confidence}</span>
                      )}
                      {isObjective && (
                        <span className="pill pill-neutral">客观题可自动判分</span>
                      )}
                      {aiScore == null && !isObjective && (
                        <span className="pill pill-neutral">暂无机器预判</span>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <span className="meta">{loading ? '加载中…' : '该记录暂无答案'}</span>
              )}
            </Spin>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head">
            <span className="title-sm">AI 预评对比</span>
            {diffPct == null ? (
              <span className="pill pill-neutral">待评分</span>
            ) : (
              <span className={`pill ${overThreshold ? 'pill-warn' : 'pill-ok'}`}>
                <i className="pill-dot" />与 AI 差异 {diffPct.toFixed(1)}%
              </span>
            )}
          </div>
          <div className="panel-body">
            <div className="cols-2" style={{ gap: 12 }}>
              <div>
                <div className="label">本次评分</div>
                <div className="kpi-num" style={{ fontSize: 22, marginTop: 6 }}>{current ? myScore : '—'}</div>
              </div>
              <div>
                <div className="label">AI 预评</div>
                <div className="kpi-num" style={{ fontSize: 22, marginTop: 6 }}>{aiScore ?? '—'}</div>
              </div>
            </div>
            <div style={{ marginTop: 12 }}>
              <div className="between" style={{ marginBottom: 6 }}>
                <span className="meta">评分差异</span>
                <span className="num meta">{diffPct == null ? '待评分' : `${diffPct.toFixed(1)}%`}</span>
              </div>
              <div className="bar-thick"><i style={{ width: `${diffPct == null ? 0 : Math.min(100, diffPct * 5)}%` }} /></div>
            </div>
          </div>
        </div>
      </div>

      <div className="stack rail" data-od-id="scoring">
        <div className="panel">
          <div className="panel-head">
            <span className="title-sm">评分</span>
            <span className="pill pill-neutral">满分 {full}</span>
          </div>
          <div className="panel-body stack-sm">
            {current ? (
              <>
                <div className="score-box">
                  <InputNumber
                    className="score-input"
                    aria-label="本题得分"
                    min={0}
                    max={full}
                    value={scores[current.id] ?? 0}
                    onChange={(v: number | null) => setScores((p) => ({ ...p, [current.id]: clampScore(v, full) }))}
                  />
                  <span className="muted">/ {full} 分</span>
                  <div className="grow" />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={giveFull}>
                    给满分
                  </button>
                </div>
                <div className="stack-sm" style={{ gap: 6, marginTop: 4 }}>
                  {points.map((pt) => {
                    const on = (checkedPoints[current.id] ?? []).includes(pt.id);
                    return (
                      <button
                        key={pt.id}
                        type="button"
                        className={`pt${on ? ' on' : ''}`}
                        onClick={() => togglePoint(current.id, pt.id)}
                      >
                        <span className="pt-mark">✓</span>
                        <span>{pt.label}</span>
                        <span className="pt-score">{pt.score} 分</span>
                      </button>
                    );
                  })}
                </div>
                <Space align="center" style={{ marginTop: 12 }} wrap>
                  {isObjective && (
                    <>
                      <span>正确</span>
                      <Switch
                        checked={!!correctness[current.id]}
                        onChange={(v: boolean) => setCorrectness((p) => ({ ...p, [current.id]: v }))}
                      />
                    </>
                  )}
                  <Button size="small" onClick={handleAutoGrade}>
                    自动判分客观题
                  </Button>
                  <Button
                    type="primary"
                    size="small"
                    loading={savingId === current.id}
                    onClick={() => handleSave(current)}
                  >
                    保存
                  </Button>
                  {canTriggerAiGrading(current) && (
                    <Button
                      key={`ai-trigger-${current.id}`}
                      size="small"
                      loading={savingId === current.id}
                      onClick={() => handleRetryAiGrading(current.id, current.ai_grading.grading_status === 'failed')}
                    >
                      {current.ai_grading.grading_status === 'failed' ? '重新 AI 评分' : 'AI 评分'}
                    </Button>
                  )}
                </Space>
                {shouldShowAiGrading(current) && (
                  <Collapse
                    size="small"
                    style={{ marginTop: 12 }}
                    items={[{
                      key: 'ai-grading',
                      label: `AI 评分依据（${current.ai_grading.grading_source === 'teacher' ? '教师已复核' : current.ai_grading.grading_status}）`,
                      children: current.ai_grading.grading_status === 'failed' ? (
                        <span>{current.ai_grading.last_error || 'AI 评分失败'}</span>
                      ) : (
                        <Space direction="vertical" style={{ width: '100%' }}>
                          <span>AI 得分：{current.ai_grading.ai_score ?? '-'} / {current.question.score}</span>
                          <span>置信度：{current.ai_grading.ai_feedback?.confidence ?? '-'}</span>
                          <span>{current.ai_grading.ai_feedback?.reasoning || '评分中'}</span>
                          {current.ai_grading.ai_feedback?.criterion_results?.map((item) => (
                            <div key={item.criterion_id}>{item.criterion_id}: {item.score} 分，{item.reason}</div>
                          ))}
                        </Space>
                      ),
                    }]}
                  />
                )}
                {(current.question?.type === 'essay' || current.question?.type === 'blank') && aiScore != null && scores[current.id] !== aiScore && (
                  <Input.TextArea
                    aria-label="修改原因"
                    value={overrideReasons[current.id]}
                    onChange={(event) => setOverrideReasons((previous) => ({ ...previous, [current.id]: event.target.value }))}
                    placeholder="修改原因"
                    rows={2}
                    style={{ marginTop: 8 }}
                  />
                )}
              </>
            ) : (
              <span className="meta">暂无可评分题目</span>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-head"><span className="title-sm">评语</span></div>
          <div className="panel-body stack-sm">
            <div className="row-wrap">
              {COMMENT_TEMPLATES.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="chip"
                  onClick={() => {
                    if (!current) return;
                    setComments((p) => ({ ...p, [current.id]: p[current.id] ? `${p[current.id].replace(/\s*$/, '')} ${t}` : t }));
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="field">
              <label htmlFor="mj-grading-comment">评语内容（学生可见）</label>
              <textarea
                className="textarea"
                id="mj-grading-comment"
                rows={4}
                placeholder="填写针对本题的批改说明"
                value={current ? (comments[current.id] ?? '') : ''}
                onChange={(e) => {
                  if (!current) return;
                  setComments((p) => ({ ...p, [current.id]: e.target.value }));
                }}
              />
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-body stack-sm">
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={!current}
              onClick={async () => {
                if (!current) return;
                const ok = await handleSave(current);
                if (ok) onNext?.();
              }}
            >
              提交并下一篇
            </button>
            <div className="cols-2" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!current}
                onClick={() => onNext?.()}
              >
                下一篇
              </button>
              <Popconfirm
                title="确认终评？"
                description="终评将锁定该生成绩，且要求全部主观题已完成批改。"
                okText="确认终评"
                cancelText="取消"
                disabled={!current}
                onConfirm={handleFinalize}
              >
                <button type="button" className="btn btn-secondary btn-block" disabled={!current}>
                  终评
                </button>
              </Popconfirm>
            </div>
            <p className="meta" style={{ textAlign: 'center' }}>快捷键：Enter 提交并下一篇 · 1–9 勾选评分点</p>
          </div>
        </div>
      </div>
    </>
  );
};

export default Workspace;

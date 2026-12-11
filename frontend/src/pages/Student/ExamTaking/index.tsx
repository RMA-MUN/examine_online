import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { App, Button, Modal } from 'antd';
import { useNavigate, useParams } from 'react-router-dom';
import { getExam, getPaper, saveAnswers, submitExam, autoSubmitExam, recordSwitch, getSwitchStatus, reportEvent, getAnnouncements } from '../../../api/exams';
import { getEffectiveParams } from '../../../api/params';
import QuestionRenderer from '../../../components/QuestionRenderer';
import EmptyState from '../../../components/EmptyState';
import useAuthStore from '../../../store/auth';
import type { Exam } from '../../../types/exam';
import type { Paper } from '../../../types/record';
import type { AnswerValue } from '../../../types/answer';
import type { QuestionType } from '../../../types/question';
import { countAnswered, isQuestionAnswered } from './utils';
import './index.css';

const formatTime = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const formatClock = (d: Date) => {
  const p = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const AUTO_ADVANCE_TYPES: QuestionType[] = ['single', 'multiple', 'judge'];

const TYPE_TEXT: Record<QuestionType, string> = {
  single: '单选题',
  multiple: '多选题',
  judge: '判断题',
  blank: '填空题',
  essay: '简答题',
};

const TYPE_ORDER: QuestionType[] = ['single', 'multiple', 'judge', 'blank', 'essay'];

const ExamTaking = () => {
  const { message } = App.useApp();
  const { examId } = useParams();
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const [paper, setPaper] = useState<Paper | null>(null);
  const [exam, setExam] = useState<Exam | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [current, setCurrent] = useState(0);
  const [loading, setLoading] = useState(false);
  const [marked, setMarked] = useState<number[]>([]);
  const [switchCount, setSwitchCount] = useState(0);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [online, setOnline] = useState(
    () => (typeof navigator !== 'undefined' ? navigator.onLine : true)
  );
  // 全屏公告：轮询 GET /api/exams/{id}/announcements，未见过的公告全屏 Modal 展示
  // 已见 id 用 ref 去重（updater 保持纯函数，避免 StrictMode 双调重复弹公告）
  const [notice, setNotice] = useState<{ id: number; message: string } | null>(null);
  const seenNoticeIds = useRef<Set<number>>(new Set());
  const [timeLeft, setTimeLeft] = useState(0);
  const [saveInterval, setSaveInterval] = useState(30);
  const autoSubmittedRef = useRef(false);
  const endedNotified = useRef(false);
  // 试卷未加载前禁止自动保存：否则隐藏/刷新会用空 answers 覆盖已存草稿并清空标记
  const paperLoadedRef = useRef(false);
  // 自动保存读取 ref 而非依赖 state：连续作答不会重置保存计时器，避免保存被一直推迟
  const answersRef = useRef(answers);
  const markedRef = useRef(marked);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  useEffect(() => {
    markedRef.current = marked;
  }, [marked]);

  useEffect(() => {
    getEffectiveParams()
      .then((res) => {
        const val = res?.data?.['default.save_interval'];
        if (val == null || String(val).trim() === '') return;
        const raw = Number(val);
        if (Number.isFinite(raw)) setSaveInterval(Math.min(300, Math.max(3, raw)));
      })
      .catch(() => {});
  }, []);

  // 自动保存 / 60s 校准发现记录已不在进行中（强交 / 超时 / 已交卷）时提示并离场；
  // 若已由自动交卷或切屏强交触发弹窗，不再重复弹结束确认框
  const handleExamEnded = useCallback(() => {
    if (autoSubmittedRef.current || endedNotified.current) return;
    endedNotified.current = true;
    Modal.confirm({
      title: '考试已结束',
      content: '本次作答已被结束（可能被监考老师收取或考试时间已到），即将返回考试记录。',
      okText: '知道了',
      cancelButtonProps: { style: { display: 'none' } },
      keyboard: false,
      maskClosable: false,
      onOk: () => navigate('/my-records'),
    });
  }, [navigate]);

  const handleAutoSubmit = useCallback(async () => {
    if (autoSubmittedRef.current || endedNotified.current) return;
    autoSubmittedRef.current = true;
    try {
      const res = await autoSubmitExam(Number(examId));
      if (res.code !== 200) {
        throw new Error(res.message || '自动交卷失败');
      }
      navigate('/my-records');
    } catch {
      autoSubmittedRef.current = false;
      message.error('自动交卷失败，将自动重试');
    }
  }, [examId, navigate, message]);

  // 切屏计数 hydration：挂载时以后端 switch-status 为准，失败回退 0；上报路径不变
  useEffect(() => {
    let cancelled = false;
    getSwitchStatus(Number(examId))
      .then((res) => {
        const count = (res.data as { switch_count?: number } | null | undefined)?.switch_count;
        if (!cancelled && typeof count === 'number') setSwitchCount(count);
      })
      .catch(() => {
        /* 后端不可用时保持初始 0，仅展示用 */
      });
    return () => {
      cancelled = true;
    };
  }, [examId]);

  // 切屏检测：recordSwitch 完成计数与事件明细写入，达上限时后端返回 submitted=true
  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (!document.hidden) return;
      setSwitchCount((c) => c + 1);
      try {
        const res = await recordSwitch(Number(examId));
        const data = (res as { data?: { submitted?: boolean } | null } | undefined)?.data;
        if (data?.submitted) {
          if (!autoSubmittedRef.current && !endedNotified.current) {
            autoSubmittedRef.current = true;
            Modal.info({
              title: '已自动交卷',
              content: '切屏次数达到本场考试上限，系统已自动交卷。',
              keyboard: false,
              maskClosable: false,
              onOk: () => navigate('/my-records'),
            });
          }
        }
      } catch {
        /* 后端不可用时忽略，仅展示用 */
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [examId, navigate]);

  // 网络状态仅用于顶栏展示，不影响作答流程
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // 监考事件产生端：失焦 / 粘贴 / 退出全屏（切屏另有 visibilitychange 上报），失败静默不阻塞作答
  useEffect(() => {
    const id = Number(examId);
    let lastPasteAt = 0;
    const report = async (type: string, detail?: Record<string, unknown>) => {
      try {
        await reportEvent(id, type, detail);
      } catch {
        /* 明细上报失败不阻塞作答 */
      }
    };
    // 窗口失焦但页面未隐藏（如点到浏览器地址栏）——页面隐藏场景由切屏上报覆盖，避免一次行为双报
    const handleBlur = () => {
      if (!document.hidden) report('blur');
    };
    const handlePaste = (e: ClipboardEvent) => {
      const now = Date.now();
      if (now - lastPasteAt < 2000) return;
      lastPasteAt = now;
      report('paste', { target: (e.target as HTMLElement | null)?.tagName ?? null });
    };
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) report('fullscreen_exit');
    };
    window.addEventListener('blur', handleBlur);
    document.addEventListener('paste', handlePaste, true);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('paste', handlePaste, true);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [examId]);

  // 全屏公告轮询（10s）：仅展示未见过的新公告，失败静默（不阻塞作答）
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await getAnnouncements(Number(examId));
        if (cancelled) return;
        const items = res?.data ?? [];
        const fresh = items.find(
          (a) => a.event_type === 'announcement' && !seenNoticeIds.current.has(a.id)
        );
        if (fresh) {
          seenNoticeIds.current.add(fresh.id);
          const text =
            typeof fresh.detail?.message === 'string' ? fresh.detail.message : '请注意考试安排';
          setNotice({ id: fresh.id, message: text });
        }
      } catch {
        /* 公告不可用时静默，作答不受影响 */
      }
    };
    poll();
    const timer = window.setInterval(poll, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [examId]);

  const handleSubmit = useCallback(async () => {
    const total = paper?.questions.length ?? 0;
    const answered = countAnswered(answers, paper?.questions.map((q) => q.id) ?? []);
    const unanswered = total - answered;
    Modal.confirm({
      title: '确认交卷？',
      content: `已答 ${answered} / 共 ${total} 题${unanswered > 0 ? `,还有 ${unanswered} 题未作答` : ''}${marked.length > 0 ? `,已标记 ${marked.length} 题` : ''},交卷后将无法修改答案`,
      okButtonProps: unanswered > 0 ? { danger: true } : undefined,
      onOk: async () => {
        setLoading(true);
        try {
          const res = await submitExam(Number(examId), answers);
          message.success(
            res.data.score == null ? '交卷成功，成绩待公布' : `交卷成功，得分：${res.data.score}`
          );
          navigate('/my-records');
        } catch (error) {
          message.error('交卷失败');
        } finally {
          setLoading(false);
        }
      },
    });
  }, [examId, answers, navigate, message, paper, marked]);

  // 服务端权威倒计时：稳定 1s 递减（不依赖 timeLeft 重建定时器），到 0 自动交卷并每 5s 重试
  const hasPaper = paper !== null;
  useEffect(() => {
    if (!hasPaper) return;
    const timer = setInterval(() => {
      setTimeLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [hasPaper]);

  useEffect(() => {
    if (!hasPaper || timeLeft > 0) return;
    void handleAutoSubmit();
    const retry = setInterval(() => void handleAutoSubmit(), 5000);
    return () => clearInterval(retry);
  }, [hasPaper, timeLeft, handleAutoSubmit]);

  // 每 60s 向服务端校准剩余时间，避免客户端定时器长期漂移并感知强交/结束
  useEffect(() => {
    if (!hasPaper) return;
    const timer = setInterval(async () => {
      if (autoSubmittedRef.current) return;
      try {
        const res = await getPaper(Number(examId));
        if (res.code !== 200 || !res.data) {
          handleExamEnded();
          return;
        }
        setTimeLeft(res.data.remaining_seconds);
      } catch {
        /* 网络异常跳过本轮 */
      }
    }, 60000);
    return () => clearInterval(timer);
  }, [hasPaper, examId, handleExamEnded]);

  // 稳定间隔自动保存：定时器不因作答变化重建，读 ref 拿最新答案，避免打字饿死保存
  const saveNow = useCallback(async () => {
    if (!paperLoadedRef.current) return;
    try {
      const res = await saveAnswers(Number(examId), answersRef.current, markedRef.current);
      if (res.code !== 200) {
        handleExamEnded();
        return;
      }
      setLastSavedAt(new Date());
    } catch {
      /* 网络异常时跳过本轮，下一轮重试 */
    }
  }, [examId, handleExamEnded]);

  useEffect(() => {
    const timer = setInterval(() => void saveNow(), saveInterval * 1000);
    return () => clearInterval(timer);
  }, [saveNow, saveInterval]);

  // 页面隐藏/关闭前立即保存一次，缩窄最后一次定时保存到超时/强交之间的丢字窗口
  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.hidden) void saveNow();
    };
    document.addEventListener('visibilitychange', flushWhenHidden);
    window.addEventListener('beforeunload', saveNow);
    return () => {
      document.removeEventListener('visibilitychange', flushWhenHidden);
      window.removeEventListener('beforeunload', saveNow);
    };
  }, [saveNow]);

  useEffect(() => {
    const fetchPaper = async () => {
      paperLoadedRef.current = false;
      try {
        const res = await getPaper(Number(examId));
        if (!res.data) {
          setLoadError(res.message || '获取试卷失败');
          return;
        }
        const loadedAnswers = res.data.saved_answers || {};
        const loadedMarked = res.data.marked_question_ids || [];
        // 先同步写入 ref 再允许保存，确保 flush/interval 不会用初始空值覆盖服务端草稿
        answersRef.current = loadedAnswers;
        markedRef.current = loadedMarked;
        paperLoadedRef.current = true;
        setTimeLeft(res.data.remaining_seconds);
        setPaper(res.data);
        setAnswers(loadedAnswers);
        setMarked(loadedMarked);
        setLoadError(null);
      } catch (error) {
        setLoadError('获取试卷失败');
      }
    };
    fetchPaper();
  }, [examId, message]);

  // 考试元信息仅用于顶栏/须知展示，失败则回退默认文案，不阻塞作答
  useEffect(() => {
    const fetchExam = async () => {
      try {
        const res = await getExam(Number(examId));
        if (res.code === 200 && res.data) {
          setExam(res.data);
        }
      } catch (error) {
        setExam(null);
      }
    };
    fetchExam();
  }, [examId]);

  const handleAnswerChange = (questionId: number, value: AnswerValue) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
  };

  const toggleMark = (questionId: number) => {
    setMarked((prev) =>
      prev.includes(questionId) ? prev.filter((id) => id !== questionId) : [...prev, questionId]
    );
  };

  const questionIds = useMemo(() => paper?.questions.map((q) => q.id) ?? [], [paper]);
  const answeredCount = countAnswered(answers, questionIds);
  const total = questionIds.length;
  const currentQuestion = paper?.questions[current];
  const warn = timeLeft <= 600;
  const maxSwitch = exam?.max_switch ?? null;
  const switchDanger = maxSwitch !== null && switchCount >= maxSwitch;
  const isMarked = currentQuestion ? marked.includes(currentQuestion.id) : false;

  const typeSummary = useMemo(
    () =>
      TYPE_ORDER.map((t) => ({
        type: t,
        items: paper?.questions.filter((q) => q.type === t) ?? [],
      }))
        .filter((g) => g.items.length > 0)
        .map((g) => ({
          type: g.type,
          count: g.items.length,
          score: g.items.reduce((s, q) => s + q.score, 0),
        })),
    [paper]
  );

  if (!paper) {
    if (loadError) {
      return (
        <EmptyState
          title="无法进入考试"
          description={loadError}
          action={
            <Button type="primary" onClick={() => navigate(-1)}>
              返回
            </Button>
          }
        />
      );
    }
    return null;
  }

  const autoAdvance = (q: { id: number; type: QuestionType }, value: AnswerValue) => {
    handleAnswerChange(q.id, value);
    if (AUTO_ADVANCE_TYPES.includes(q.type) && isQuestionAnswered(value) && current < total - 1) {
      setCurrent((c) => c + 1);
    }
  };

  const displayName = user?.name || user?.username || '考生';

  return (
    <div className="exam-body mj-exam">
      <header className="exam-bar">
        <div className="exam-bar-in">
          <button type="button" className="side-link" onClick={() => navigate(-1)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="16" height="16">
              <path d="M15 18l-6-6 6-6" />
            </svg>
            <span>返回</span>
          </button>
          <div className="brand-mark">明</div>
          <div>
            <div className="exam-name">{exam?.title ?? '考试进行中'}</div>
            <div className="meta">
              {exam ? `${total} 题 · 满分 ${exam.total_score}` : `共 ${total} 题`}
            </div>
          </div>
          <div className="grow" />
          <div className="row">
            <span className={`pill ${online ? 'pill-ok' : 'pill-warn'}`} id="net-pill">
              <i className="pill-dot" />
              {online ? '网络正常' : '网络断开'}
            </span>
          </div>
          <div className={`timer${warn ? ' warn' : ''}`}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" width="17" height="17">
              <circle cx="12" cy="13" r="8" />
              <path d="M12 9v4l2.5 2M9 2h6" />
            </svg>
            <span className="timer-num">{formatTime(timeLeft)}</span>
            <span className="meta">剩余</span>
          </div>
          <div className="who">
            <div className="avatar">{displayName.slice(0, 1)}</div>
            <div className="who-txt">
              <div className="who-name">{displayName}</div>
              <div className="who-role">{user?.username ?? '考生'}</div>
            </div>
          </div>
          <button type="button" className="btn btn-primary" onClick={handleSubmit} disabled={loading}>
            {loading ? '交卷中…' : '交卷'}
          </button>
        </div>
      </header>

      <main className="exam-main">
        <div className="stack">
          {switchCount >= 1 && (
            <div className={`banner ${switchDanger ? 'banner-danger' : 'banner-warn'}`} role="alert">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="17" height="17">
                <path d="M12 9v4M12 17h.01" />
                <path d="M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z" />
              </svg>
              <span>
                检测到切屏 <b className="num">{switchCount}</b> 次，
                {switchDanger ? '已达到异常阈值，巡考老师将收到提醒。' : '该行为已记录至考试异常报告。'}
              </span>
            </div>
          )}

          <div className="q-card">
            <div className="q-head">
              <span className="q-no">
                第 {current + 1} 题 / 共 {total} 题
              </span>
              {currentQuestion && (
                <span className="pill pill-neutral">{TYPE_TEXT[currentQuestion.type]}</span>
              )}
              {currentQuestion && (
                <span className="pill pill-neutral">{currentQuestion.score} 分</span>
              )}
              {isMarked && (
                <span className="pill pill-warn">
                  <i className="pill-dot" />
                  已标记
                </span>
              )}
            </div>
            {currentQuestion && (
              <QuestionRenderer
                key={currentQuestion.id}
                question={currentQuestion}
                value={answers[currentQuestion.id]}
                index={current}
                hideHeader
                onChange={(value: AnswerValue) => autoAdvance(currentQuestion, value)}
              />
            )}
          </div>

          <div className="between">
            <div className="row">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={current === 0}
                onClick={() => setCurrent((c) => c - 1)}
              >
                上一题
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={current === total - 1}
                onClick={() => setCurrent((c) => c + 1)}
              >
                下一题
              </button>
            </div>
            <div className="row">
              <span className="meta" id="save-state">
                {lastSavedAt ? `已自动保存 ${formatClock(lastSavedAt)}` : `作答将每 ${saveInterval} 秒自动保存`}
              </span>
              <button type="button" className="btn btn-secondary" onClick={() => currentQuestion && toggleMark(currentQuestion.id)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="15" height="15">
                  <path d="M6 3v18l6-4.5L18 21V3z" />
                </svg>
                <span id="mark-label">{isMarked ? '取消标记' : '标记本题'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="stack exam-side">
          <div className="panel">
            <div className="panel-head">
              <span className="title-sm">答题卡</span>
              <span className="pill pill-neutral" id="progress-pill">
                已答 {answeredCount} / {total}
              </span>
            </div>
            <div className="panel-body stack">
              <div className="sheet">
                {paper.questions.map((q, i) => {
                  const answered = isQuestionAnswered(answers[q.id]);
                  const flagged = marked.includes(q.id);
                  const active = i === current;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      className={[
                        answered ? 'done' : '',
                        flagged ? 'flag' : '',
                        active ? 'cur' : '',
                      ].join(' ')}
                      onClick={() => setCurrent(i)}
                      aria-label={`第 ${i + 1} 题`}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>
              <div className="legend">
                <span>
                  <i className="done" />
                  已答
                </span>
                <span>
                  <i />
                  未答
                </span>
                <span>
                  <i className="flag" />
                  已标记
                </span>
                <span>
                  <i className="cur" />
                  当前题
                </span>
              </div>
              <hr className="rule" />
              <div className="stack-sm">
                {typeSummary.map((g) => (
                  <div className="between" key={g.type}>
                    <span className="meta">
                      {TYPE_TEXT[g.type]} {g.count} 题
                    </span>
                    <span className="num meta">{g.score} 分</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <span className="title-sm">考试须知</span>
            </div>
            <div className="panel-body stack-sm exam-notice">
              <p>
                · 考试过程中请勿切换窗口
                {maxSwitch !== null ? `，切屏超过 ${maxSwitch} 次系统将标记为异常。` : '，切屏行为将被记录。'}
              </p>
              <p>· 答案每 {saveInterval} 秒自动保存，如遇断网可重新登录继续作答。</p>
              <p>· 交卷后不可修改，请确认答题卡无遗漏。</p>
            </div>
          </div>
        </div>
      </main>

      <Modal
        title="监考公告"
        open={notice != null}
        onOk={() => setNotice(null)}
        onCancel={() => setNotice(null)}
        okText="我已知晓"
        cancelButtonProps={{ style: { display: 'none' } }}
        centered
        width="min(640px, 90vw)"
        maskClosable={false}
      >
        <p style={{ fontSize: 16, lineHeight: 1.8 }}>{notice?.message}</p>
      </Modal>
    </div>
  );
};

export default ExamTaking;

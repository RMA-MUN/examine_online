"""AI 评分任务队列服务：任务入队、并发领取、结果落库、失败重试与结果校验。"""

from datetime import datetime, timedelta

from sqlalchemy import select, or_, and_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ai_grading_task import AiGradingTask
from app.models.answer import Answer
from app.models.exam_record import ExamRecord
from app.models.question import Question
from app.schemas.ai_grading import AiGradingResult
from app.schemas.question import RubricItem


def validate_grading_result(
    result: AiGradingResult,
    rubric: list[RubricItem] | None,
    question_score: int,
) -> None:
    """校验 AI 评分结果：要点不重复、与 rubric 一致、分项与总分都不超限。

    :raises ValueError: 校验不通过时抛出，带中文错误说明
    """
    criterion_results = result.criterion_results
    result_ids = [item.criterion_id for item in criterion_results]

    if len(result_ids) != len(set(result_ids)):
        raise ValueError("评分要点不能重复")

    if rubric:
        # 有 rubric 的题目：AI 返回的要点必须与题目 rubric 完全一致
        rubric_by_id = {item.criterion_id: item for item in rubric}
        if set(result_ids) != set(rubric_by_id):
            raise ValueError("评分要点与题目 rubric 不一致")
        for item in criterion_results:
            if item.score > rubric_by_id[item.criterion_id].points:
                raise ValueError("分项得分超过评分要点满分")
    else:
        # 无 rubric 的题目：只允许返回默认评分要点
        if len(criterion_results) != 1 or result_ids != ["default"]:
            raise ValueError("无 rubric 题目必须返回默认评分要点")
        if criterion_results[0].score > question_score:
            raise ValueError("分项得分超过题目满分")

    item_total = sum(item.score for item in criterion_results)
    # 总分必须等于分项之和且不超过题目满分，防止 AI 捏造分数
    if result.score != item_total or result.score > question_score:
        raise ValueError("总分与分项得分不一致")


async def enqueue_ai_grading_task(db: AsyncSession, answer_id: int) -> AiGradingTask:
    """将答案加入 AI 评分队列；已有任务时直接返回，保证幂等与并发安全。

    并发入队时两个事务可能同时通过 SELECT 检查，后插入的那个会撞上
    answer_id 唯一约束；此时回滚保存点后重读，返回先入队的那条任务。
    """
    for _ in range(2):
        existing = await db.scalar(select(AiGradingTask).where(AiGradingTask.answer_id == answer_id))
        if existing:
            return existing
        try:
            async with db.begin_nested():
                task = AiGradingTask(answer_id=answer_id, status="pending")
                db.add(task)
                await db.flush()
            return task
        except IntegrityError:
            # 竞态：另一请求已抢先入队同一答案，保存点已回滚，重读后返回既有任务
            continue
    raise IntegrityError("AI 评分任务入队失败：存在未预期的唯一约束冲突")


async def claim_next_ai_grading_task(
    db: AsyncSession,
    worker_id: str,
    now: datetime | None = None,
) -> AiGradingTask | None:
    """领取下一个待处理的评分任务。

    :return: 领取到的任务；无任务可领时返回 None
    """
    now = now or datetime.now()
    # 领取待处理任务，或回收崩溃 worker 遗留、处理超时的任务
    # 锁超时回收窗口为 5 分钟：locked_at 早于该时间点的 processing 任务视为失联
    reclaim_before = now - timedelta(minutes=5)
    task = await db.scalar(
        select(AiGradingTask)
        .where(
            or_(
                and_(AiGradingTask.status == "pending", AiGradingTask.available_at <= now),
                and_(AiGradingTask.status == "processing", AiGradingTask.locked_at < reclaim_before),
            )
        )
        .order_by(AiGradingTask.available_at, AiGradingTask.id)
        .with_for_update(skip_locked=True)
        .limit(1)
    )
    if not task:
        return None
    # 加锁后标记为处理中并记录领取人，防止多 worker 重复处理同一任务
    task.status = "processing"
    task.attempt_count += 1
    task.locked_at = now
    task.locked_by = worker_id
    await db.flush()
    return task


async def renew_ai_grading_lock(
    db: AsyncSession,
    task_id: int,
    worker_id: str,
    now: datetime | None = None,
) -> bool:
    """续期任务锁：仅当任务仍由当前 worker 持有（processing 且 locked_by 匹配）时刷新锁定时间。

    :return: 续期成功返回 True；任务已被回收或完成返回 False，调用方应放弃本次处理
    """
    now = now or datetime.now()
    result = await db.execute(
        update(AiGradingTask)
        .where(
            AiGradingTask.id == task_id,
            AiGradingTask.status == "processing",
            AiGradingTask.locked_by == worker_id,
        )
        .values(locked_at=now)
    )
    await db.commit()
    return result.rowcount == 1


async def complete_ai_grading_task(
    db: AsyncSession,
    task_id: int,
    result: AiGradingResult,
    model_name: str,
    worker_id: str | None = None,
) -> bool:
    """AI 评分成功：写入评分结果，并在无人工干预时同步学生分数与总分。

    仅当任务仍由当前 worker 持有（processing 且 locked_by 匹配）时写入；
    任务已被回收或由其他 worker 完成时返回 False，避免旧结果覆盖新评分。
    """
    task = await db.scalar(select(AiGradingTask).where(AiGradingTask.id == task_id).with_for_update())
    if not task:
        raise ValueError("AI 评分任务不存在")
    if task.status != "processing" or (worker_id and task.locked_by != worker_id):
        return False
    answer = await db.scalar(select(Answer).where(Answer.id == task.answer_id).with_for_update())
    if not answer:
        raise ValueError("AI 评分答案不存在")
    record = await db.scalar(
        select(ExamRecord).where(ExamRecord.id == answer.record_id).with_for_update()
    )
    record_locked = record is not None and record.status == "graded"

    now = datetime.now()
    answer.ai_score = result.score
    answer.ai_feedback = result.model_dump()
    answer.ai_model = model_name
    answer.ai_graded_at = now
    # 仅当答案仍处于待批改/纯 AI 状态且记录未终评时采用 AI 分数；
    # 教师已人工批改或成绩已终评的答案不被覆盖。
    if not record_locked and answer.grading_source in {"pending", "ai"}:
        answer.score = result.score
        answer.grading_source = "ai"
        from app.services.grading_service import recalculate_total_score

        # commit=False：总分更新与任务完成状态在同一事务内一并提交
        await recalculate_total_score(db, answer.record_id, commit=False)

    task.status = "completed"
    task.completed_at = now
    task.last_error = None
    task.locked_at = None
    task.locked_by = None
    await db.commit()
    return True


async def fail_ai_grading_task(
    db: AsyncSession,
    task_id: int,
    error: Exception | str,
    worker_id: str | None = None,
    now: datetime | None = None,
) -> None:
    """AI 评分失败：按指数退避安排重试，超过最大次数后标记失败。

    仅当任务仍由当前 worker 持有（processing 且 locked_by 匹配）时记录失败；
    任务已被回收或由其他 worker 完成时直接跳过，防止把已完成任务重新排队。
    """
    task = await db.scalar(select(AiGradingTask).where(AiGradingTask.id == task_id).with_for_update())
    if not task:
        return
    if task.status != "processing" or (worker_id and task.locked_by != worker_id):
        return
    now = now or datetime.now()
    message = str(error).replace("\n", " ")[:500]
    task.last_error = message
    task.locked_at = None
    task.locked_by = None
    if task.attempt_count >= task.max_attempts:
        # 重试次数耗尽：任务定档为 failed，待批改答案标记为评分失败供人工介入
        task.status = "failed"
        answer = await db.get(Answer, task.answer_id)
        if answer and answer.grading_source == "pending":
            answer.grading_source = "failed"
    else:
        # 指数退避：第 n 次失败后延迟 2^n 秒再重试
        task.status = "pending"
        task.available_at = now + timedelta(seconds=2 ** task.attempt_count)
    await db.commit()


async def retry_ai_grading_task(db: AsyncSession, answer_id: int) -> AiGradingTask | None:
    """手动重试失败任务，或为关闭 AI 辅助时留下的待评分主观题/错填空题补建任务。

    :return: 重试/补建成功返回任务对象；任务已存在且非失败或题目不符合条件时返回 None
    """
    task = await db.scalar(select(AiGradingTask).where(AiGradingTask.answer_id == answer_id).with_for_update())
    if task is None:
        row = (
            await db.execute(
                select(Answer, Question)
                .join(Question, Answer.question_id == Question.id)
                .where(Answer.id == answer_id)
            )
        ).first()
        if not row:
            return None
        answer, question = row
        eligible = (
            answer.grading_source == "pending"
            and (question.type == "essay" or (question.type == "blank" and answer.is_correct is False))
        )
        if not eligible:
            return None
        task = await enqueue_ai_grading_task(db, answer_id)
        await db.commit()
        await db.refresh(task)
        return task
    if task.status != "failed":
        return None
    task.status = "pending"
    task.available_at = datetime.now()
    task.locked_at = None
    task.locked_by = None
    task.last_error = None
    answer = await db.get(Answer, answer_id)
    if answer and answer.grading_source == "failed":
        answer.grading_source = "pending"
    await db.commit()
    return task

"""防作弊服务：记录并查询学生考试期间的切屏次数，超限时提示强制交卷。"""

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.redis_client import redis_client
from app.models.exam import Exam
from app.models.exam_record import ExamRecord
from app.models.monitor_event import MonitorEvent
from app.services.system_param_service import get_all_params

async def incr_switch_count(exam_id: int, student_id: int, duration_minutes: int) -> int:
    """切屏计数的唯一写入入口：Redis INCR + 首写同步 TTL，返回最新计数值。

    record_switch 与 POST /api/exams/{id}/events 的 switch 上报共用此计数源，
    消除 DB +1 与 Redis 回写交错时的丢增量。
    """
    key = f"exam:switch:{exam_id}:{student_id}"
    count = await redis_client.incr(key)
    # 计数键与考试时长同步过期，避免长期占用内存；ttl 为 -1 表示键无过期时间
    ttl = await redis_client.ttl(key)
    if ttl == -1:
        await redis_client.expire(key, duration_minutes * 60)
    return count

async def _force_submit(db: AsyncSession, exam: Exam, student_id: int):
    """达到上限时调用学生交卷服务；返回已交卷记录或 None。"""
    from app.services.exam_student_service import submit_exam

    record, _ = await submit_exam(db, exam.id, student_id, None, force=True)
    return record


def _visible_score(record: ExamRecord, show_score: bool):
    """成绩隐藏开关只作用于 submitted（待阅卷）记录；graded 后恢复公布。"""
    if record.status == "submitted" and not show_score:
        return None
    return record.score


async def register_switch(
    db: AsyncSession,
    exam: Exam,
    record: ExamRecord | None,
    student_id: int,
    *,
    event_detail: dict | None = None,
    add_event: bool = True,
) -> tuple[dict, MonitorEvent | None]:
    """登记一次切屏；先落库 switch_count 与事件，再在达上限时强制交卷。"""
    max_switch = exam.max_switch
    # 每次调用只读一次成绩可见性，两个返回分支（已交卷早退 / 强交结果）共用
    params = await get_all_params(db)
    show_score = params["switch.show_objective_score"] == "true"
    if record is not None and record.status != "ongoing":
        return {
            "switch_count": record.switch_count or 0,
            "max_switch": max_switch,
            "should_force_submit": False,
            "submitted": False,
            "forced_submit": False,
            "record_id": record.id,
            "score": _visible_score(record, show_score),
        }, None

    count = await incr_switch_count(exam.id, student_id, exam.duration)
    should_force = max_switch is not None and count >= max_switch
    record_id = record.id if record else None
    event: MonitorEvent | None = None
    if record is not None:
        record.switch_count = count
        if add_event:
            event = MonitorEvent(
                exam_id=exam.id,
                record_id=record.id,
                student_id=student_id,
                event_type="switch",
                detail=event_detail,
            )
            db.add(event)
        # 先落库切屏计数与事件再触发强交，确保并发已交卷导致 _force_submit 返回 None 或回滚时不丢事件
        await db.commit()

    data = {
        "switch_count": count,
        "max_switch": max_switch,
        "should_force_submit": should_force,
        "submitted": False,
        "forced_submit": False,
        "record_id": record_id,
        "score": None,
    }
    if should_force and record is not None:
        submitted = await _force_submit(db, exam, student_id)
        if submitted is not None:
            data.update({
                "submitted": True,
                "forced_submit": True,
                "record_id": submitted.id,
                "score": _visible_score(submitted, show_score),
            })

    if event is not None:
        await db.refresh(event)
    return data, event


async def record_switch(db: AsyncSession, exam_id: int, student_id: int):
    """记录一次切屏行为并同步数据库计数；达上限时触发服务端强制交卷。

    :return: 元组 (切屏信息字典或 None, 错误信息或 None)；切屏信息含当前次数/上限/是否触发强交与交卷结果
    """
    exam = await db.get(Exam, exam_id)
    if not exam:
        return None, "考试不存在"

    result = await db.execute(
        select(ExamRecord).where(
            ExamRecord.student_id == student_id,
            ExamRecord.exam_id == exam_id,
        )
    )
    record = result.scalar_one_or_none()
    data, _ = await register_switch(db, exam, record, student_id)
    return data, None

async def get_switch_status(db: AsyncSession, exam_id: int, student_id: int):
    """查询学生当前的切屏次数与上限。

    :return: 切屏信息字典；考试不存在时返回 None
    """
    count = await redis_client.get(f"exam:switch:{exam_id}:{student_id}")
    count = int(count) if count else 0

    exam = await db.get(Exam, exam_id)
    if not exam:
        return None

    return {
        "switch_count": count,
        "max_switch": exam.max_switch
    }

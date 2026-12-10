"""学生考试接口：负责学生查看考试记录、开始考试、获取试卷、保存/提交答案及切屏防作弊记录。"""

from fastapi import APIRouter, Depends, HTTPException, Body
from typing import Optional
from datetime import datetime
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.database import get_db
from app.models.exam_record import ExamRecord
from app.models.user import User
from app.redis_client import redis_client
from app.services.exam_student_service import start_exam, get_paper, save_answers, submit_exam, get_my_records
from app.services.anti_cheat_service import record_switch, get_switch_status
from app.services.system_param_service import get_all_params
from app.services.teacher_subject_service import can_teacher_manage_exam
from app.utils.deps import get_current_user, require_role
from app.utils.response import success_response, error_response

router = APIRouter(tags=["学生考试"])

@router.get("/api/records")
async def list_my_records(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["student"]))
):
    """获取当前学生的考试记录列表，仅学生可调用。"""
    records = await get_my_records(db, current_user.id)
    return success_response(data=records)

@router.post("/api/exams/{exam_id}/start")
async def start_exam_action(
    exam_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["student"]))
):
    """开始考试：创建考试记录并启动计时，仅学生可调用。"""
    record, error = await start_exam(db, exam_id, current_user.id)
    if error:
        return error_response(message=error)
    return success_response(data={"record_id": record.id})

@router.get("/api/exams/{exam_id}/paper")
async def get_paper_action(
    exam_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["student"]))
):
    """获取当前学生的考试试卷内容（含题目），仅学生可调用。"""
    paper, error = await get_paper(db, exam_id, current_user.id)
    if error:
        return error_response(message=error)
    return success_response(data=paper)

@router.post("/api/exams/{exam_id}/save")
async def save_answers_action(
    exam_id: int,
    payload: dict,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["student"]))
):
    """暂存当前学生的答题内容与标记题目（草稿保存），仅学生可调用。

    body 形如 {"answers": {...}, "marked": [题目ID]}；兼容旧的裸 answers dict。
    """
    answers = payload.get("answers")
    if not isinstance(answers, dict):
        answers = payload
    marked = payload.get("marked")
    success, error = await save_answers(db, exam_id, current_user.id, answers, marked)
    if not success:
        return error_response(message=error)
    return success_response(message="保存成功")

@router.post("/api/exams/{exam_id}/submit")
async def submit_exam_action(
    exam_id: int,
    payload: Optional[dict] = Body(default=None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["student"]))
):
    """提交考试：结束考试并返回得分，仅学生可调用。"""
    submitted_answers = payload.get("answers") if payload else None
    record, error = await submit_exam(db, exam_id, current_user.id, submitted_answers)
    if error:
        return error_response(message=error)
    params = await get_all_params(db)
    visible = params["switch.show_objective_score"] == "true"
    return success_response(data={"score": record.score if visible else None})

def _auto_submit_data(record: ExamRecord, params: dict[str, str]) -> dict:
    """自动交卷的幂等响应体：已提交记录在成绩隐藏开关下不回传分数。"""
    hide_score = (
        params["switch.show_objective_score"] != "true" and record.status == "submitted"
    )
    return {
        "record_id": record.id,
        "exam_id": record.exam_id,
        "status": record.status,
        "score": None if hide_score else record.score,
    }


@router.post("/api/exams/{exam_id}/auto-submit")
async def auto_submit_action(
    exam_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["student"]))
):
    """到点自动交卷：只合并 Redis 自动保存，不接受请求体答案；已交卷/已评分幂等返回当前状态。"""
    result = await db.execute(
        select(ExamRecord).where(
            ExamRecord.student_id == current_user.id,
            ExamRecord.exam_id == exam_id,
        )
    )
    existing = result.scalar_one_or_none()
    if existing is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    # 单次请求只读一次参数，已交卷分支与交卷结果共用同一可见性判定
    params = await get_all_params(db)
    if existing.status in ("submitted", "graded"):
        return success_response(data=_auto_submit_data(existing, params))
    # 先取出主键：submit_exam 抢占失败会 rollback 并 expire 实例，之后再访问会触发异步懒加载
    record_id = existing.id
    record, error = await submit_exam(db, exam_id, current_user.id, None, force=True)
    if error:
        # 并发下手动交卷/另一路自动交卷可能已抢占成功：重新读取状态，按幂等成功返回，
        # 避免前端把「已提交，请勿重复提交」当成失败而无限重试
        fresh = await db.get(ExamRecord, record_id, populate_existing=True)
        if fresh is not None and fresh.status in ("submitted", "graded"):
            return success_response(data=_auto_submit_data(fresh, params))
        return error_response(message=error)
    return success_response(data=_auto_submit_data(record, params))

@router.post("/api/records/{record_id}/force-submit")
async def force_submit_action(
    record_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"]))
):
    """教师强制交卷：将进行中的考试记录置为已交卷（不受学生侧时长限制），仅教师/管理员可调用；教师需具备该考试的管理权限。"""
    record = await db.get(ExamRecord, record_id)
    if not record:
        raise HTTPException(status_code=404, detail="记录不存在")
    if current_user.role == "teacher" and not await can_teacher_manage_exam(
        db, current_user.id, record.exam_id
    ):
        raise HTTPException(status_code=403, detail="无权管理该考试")
    # 幂等：已交卷/已评分的记录重复调用仍返回当前状态
    if record.status == "ongoing":
        record.status = "submitted"
        record.submit_time = datetime.now()
        await db.commit()
        await db.refresh(record)
        # 与 submit_exam 对齐清理暂存缓存，避免学生端拿到与已交卷状态不一致的旧试卷/草稿
        await redis_client.delete(f"exam:paper:{record.exam_id}:{record.student_id}")
        await redis_client.delete(f"exam:autosave:{record.exam_id}:{record.student_id}")
    return success_response(data={
        "record_id": record.id,
        "exam_id": record.exam_id,
        "student_id": record.student_id,
        "status": record.status,
        "submit_time": record.submit_time,
    })

@router.post("/api/exams/{exam_id}/switch")
async def record_switch_action(
    exam_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["student"]))
):
    """记录一次切屏行为（防作弊检测），仅学生可调用。"""
    data, error = await record_switch(db, exam_id, current_user.id)
    if error:
        return error_response(message=error)
    return success_response(data=data)

@router.get("/api/exams/{exam_id}/switch-status")
async def get_switch_status_action(
    exam_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["student"]))
):
    """获取当前学生的切屏次数状态（防作弊检测），仅学生可调用。"""
    data = await get_switch_status(db, exam_id, current_user.id)
    if not data:
        return error_response(message="考试不存在")
    return success_response(data=data)

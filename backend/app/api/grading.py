"""阅卷管理接口：负责教师查看考试记录与答卷、手动评分、AI评分重试、成绩定稿及学生查看成绩。"""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.database import get_db
from app.schemas.answer import GradeRequest
from app.services.grading_service import get_exam_records, get_record_answers, grade_answer, finalize_record, get_exam_id_by_record, get_exam_id_by_answer, get_grading_stats
from app.services.audit_service import log_action
from app.services.ai_grading_service import retry_ai_grading_task
from app.services.system_param_service import get_all_params
from app.services.teacher_subject_service import can_teacher_manage_exam
from app.utils.deps import get_current_user, require_role
from app.utils.response import success_response, paginated_response
from app.models.exam_record import ExamRecord
from app.models.ai_grading_task import AiGradingTask
from app.models.exam import Exam
from app.models.question import Question
from app.models.answer import Answer
from app.models.user import User

router = APIRouter(tags=["阅卷管理"])

async def _ensure_teacher_can_manage_exam(db: AsyncSession, current_user: User, exam_id: int):
    """校验教师是否具备管理指定考试的权限，不具备则抛出 403；管理员不受限。"""
    if current_user.role == "teacher" and not await can_teacher_manage_exam(
        db, current_user.id, exam_id
    ):
        raise HTTPException(status_code=403, detail="无权管理该考试")

async def _get_record_status_by_answer(db: AsyncSession, answer_id: int):
    """按答案 ID 反查考试记录状态，用于终评后的写保护。"""
    return (
        await db.execute(
            select(ExamRecord.status)
            .join(Answer, Answer.record_id == ExamRecord.id)
            .where(Answer.id == answer_id)
        )
    ).scalar_one_or_none()

async def _ensure_answer_editable(db: AsyncSession, answer_id: int):
    """已终评记录的成绩不可再修改，返回 409。"""
    if await _get_record_status_by_answer(db, answer_id) == "graded":
        raise HTTPException(status_code=409, detail="成绩已终评，无法修改")

@router.get("/api/exams/{exam_id}/records")
async def list_exam_records(
    exam_id: int,
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"]))
):
    """分页获取某场考试的学生考试记录列表，仅教师/管理员可调用；教师需有该考试管理权。"""
    await _ensure_teacher_can_manage_exam(db, current_user, exam_id)
    records, total = await get_exam_records(db, exam_id, page, page_size)
    return paginated_response(records, total, page, page_size)

@router.get("/api/records/{record_id}/answers")
async def list_record_answers(
    record_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"]))
):
    """获取某条考试记录下所有题目的答卷详情，仅教师/管理员可调用。"""
    exam_id = await get_exam_id_by_record(db, record_id)
    if exam_id is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    await _ensure_teacher_can_manage_exam(db, current_user, exam_id)
    answers = await get_record_answers(db, record_id)
    return success_response(data=answers)

@router.put("/api/answers/{answer_id}/grade")
async def grade_single_answer(
    answer_id: int,
    grade_data: GradeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"]))
):
    """手动评分单道题目（可覆盖AI评分结果），仅教师/管理员可调用。"""
    exam_id = await get_exam_id_by_answer(db, answer_id)
    if exam_id is None:
        raise HTTPException(status_code=404, detail="答案不存在")
    await _ensure_teacher_can_manage_exam(db, current_user, exam_id)
    await _ensure_answer_editable(db, answer_id)
    # 校验分数不超过题目分值，防止总分失真（负数已在 Pydantic 层拒绝）
    max_score = (
        await db.execute(
            select(Question.score)
            .join(Answer, Answer.question_id == Question.id)
            .where(Answer.id == answer_id)
        )
    ).scalar_one_or_none()
    if max_score is None:
        raise HTTPException(status_code=404, detail="答案不存在")
    if grade_data.score > max_score:
        raise HTTPException(
            status_code=400,
            detail=f"分数不能超过题目分值 {max_score}",
        )
    answer = await grade_answer(
        db,
        answer_id,
        current_user.id,
        grade_data.score,
        grade_data.is_correct,
        grade_data.override_reason,
        teacher_comment=grade_data.teacher_comment,
    )
    if not answer:
        raise HTTPException(status_code=404, detail="答案不存在")
    return success_response(data={"id": answer.id, "score": answer.score})

@router.post("/api/answers/{answer_id}/ai-grading/retry")
async def retry_ai_grading(
    answer_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"])),
):
    """对失败的 AI 评分任务发起重试，仅教师/管理员可调用。"""
    exam_id = await get_exam_id_by_answer(db, answer_id)
    if exam_id is None:
        raise HTTPException(status_code=404, detail="答案不存在")
    await _ensure_teacher_can_manage_exam(db, current_user, exam_id)
    await _ensure_answer_editable(db, answer_id)
    task = await retry_ai_grading_task(db, answer_id)
    if not task:
        # 区分「任务已在排队/处理中」与「不支持或不允许重试的题目/状态」
        existing_task = await db.scalar(
            select(AiGradingTask).where(AiGradingTask.answer_id == answer_id)
        )
        if existing_task and existing_task.status in ("pending", "processing"):
            raise HTTPException(status_code=409, detail="AI 评分任务已在排队或处理中，请稍后刷新")
        raise HTTPException(status_code=409, detail="当前仅支持为待评分主观题/错填空题触发或重试失败任务")
    return success_response(data={"answer_id": answer_id, "status": task.status})

@router.put("/api/records/{record_id}/finalize")
async def finalize_record_action(
    record_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"]))
):
    """定稿考试记录（结束阅卷、锁定成绩），仅教师/管理员可调用。"""
    exam_id = await get_exam_id_by_record(db, record_id)
    if exam_id is None:
        raise HTTPException(status_code=404, detail="记录不存在")
    await _ensure_teacher_can_manage_exam(db, current_user, exam_id)
    # 状态校验：仅已提交待阅卷的记录可定稿，进行中/已定稿不可重复操作
    record = await db.get(ExamRecord, record_id)
    if not record:
        raise HTTPException(status_code=404, detail="记录不存在")
    if record.status != "submitted":
        raise HTTPException(status_code=400, detail="仅已提交的记录可定稿")
    # 仍有 AI 评分任务在排队/处理中时禁止终评，避免终评后分数被后台任务改写
    pending_task_id = (
        await db.execute(
            select(AiGradingTask.id)
            .join(Answer, Answer.id == AiGradingTask.answer_id)
            .where(
                Answer.record_id == record_id,
                Answer.grading_source.in_(("pending", "ai")),
                AiGradingTask.status.in_(("pending", "processing")),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if pending_task_id is not None:
        raise HTTPException(
            status_code=409,
            detail="仍有 AI 评分任务未完成，请等待批改结束后再终评",
        )
    record = await finalize_record(db, record_id)
    if not record:
        raise HTTPException(status_code=404, detail="记录不存在")
    await log_action(db, actor_id=current_user.id, action="grade.finalize",
                     target_type="record", target_id=record.id)
    return success_response(data={"id": record.id, "status": record.status})

@router.get("/api/records/{record_id}/result")
async def get_my_result(
    record_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["student"]))
):
    """学生查看自己的考试结果详情，仅学生可调用。"""
    record = await db.get(ExamRecord, record_id)
    if not record:
        raise HTTPException(status_code=404, detail="记录不存在")
    # 越权校验：只能查看本人的考试记录
    if record.student_id != current_user.id:
        raise HTTPException(status_code=403, detail="无权查看该记录")
    # 状态校验：仅已提交或已阅卷定稿的记录可查看成绩
    if record.status not in ("submitted", "graded"):
        raise HTTPException(status_code=403, detail="考试尚未提交")
    answers = await get_record_answers(db, record_id)
    params = await get_all_params(db)
    hide_score = params["switch.show_objective_score"] != "true"
    hide_answer = params["switch.show_answer"] != "true"
    for answer in answers:
        # 对外隐藏 AI 评分内部错误信息，仅保留评分结果
        answer["ai_grading"].pop("last_error", None)
        # 学生端不暴露评分要点（grading_rubric），教师端保持不变；按参数控制标准答案与未终评得分可见性
        if isinstance(answer.get("question"), dict):
            answer["question"]["grading_rubric"] = None
            if hide_answer:
                answer["question"]["answer"] = None
        if record.status == "submitted" and hide_score:
            answer["score"] = None
            answer["is_correct"] = None
            if answer.get("ai_grading"):
                answer["ai_grading"]["ai_score"] = None
                answer["ai_grading"]["ai_feedback"] = None
    return success_response(data=answers)

@router.get("/api/exams/{exam_id}/grading-stats")
async def get_grading_stats_action(
    exam_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"]))
):
    """实时阅卷统计（待阅/已阅/总数/平均用时/与 AI 一致率），仅教师/管理员可调用。"""
    exam = await db.get(Exam, exam_id)
    if exam is None:
        raise HTTPException(status_code=404, detail="考试不存在")
    await _ensure_teacher_can_manage_exam(db, current_user, exam_id)
    return success_response(data=await get_grading_stats(db, exam_id))

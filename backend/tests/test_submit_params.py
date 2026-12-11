"""交卷参数：自动判分、AI 辅助、成绩与答案隐藏、终评前兜底与手动触发 AI 评分。"""

import json
from datetime import datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.main import app
from app.models.ai_grading_task import AiGradingTask
from app.models.answer import Answer
from app.models.course import Course
from app.models.exam import Exam
from app.models.exam_record import ExamRecord
from app.models.question import Question
from app.models.system_param import SystemParam
from app.models.user import User
from app.services.teacher_subject_service import assign_subject_to_teacher
from app.utils.security import create_access_token


@pytest_asyncio.fixture
async def client(db: AsyncSession):
    async def override_get_db():
        yield db

    app.dependency_overrides[get_db] = override_get_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as c:
        yield c
    app.dependency_overrides.clear()


def _auth_header(user: User) -> dict:
    token = create_access_token({"sub": str(user.id), "role": user.role})
    return {"Authorization": f"Bearer {token}"}


async def _seed(db: AsyncSession, prefix: str = "sp", with_teacher_auth: bool = False):
    teacher = User(username=f"{prefix}_t", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name=f"{prefix}_参数课", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    if with_teacher_auth:
        await assign_subject_to_teacher(db, teacher.id, course.id)
    exam = Exam(
        course_id=course.id,
        title=f"{prefix}_参数考试",
        start_time=datetime.now() - timedelta(minutes=10),
        end_time=datetime.now() + timedelta(minutes=60),
        duration=60,
        total_score=100,
        pass_score=60,
        status="published",
    )
    db.add(exam)
    await db.flush()
    student = User(username=f"{prefix}_s", password_hash="x", role="student", name="S")
    db.add(student)
    await db.flush()
    record = ExamRecord(
        student_id=student.id,
        exam_id=exam.id,
        start_time=datetime.now() - timedelta(minutes=5),
        status="ongoing",
    )
    db.add(record)
    q_obj = Question(exam_id=exam.id, type="single", content="客观题", answer="A", score=10)
    q_essay = Question(exam_id=exam.id, type="essay", content="主观题", answer="参考", score=10)
    db.add_all([q_obj, q_essay])
    await db.commit()
    await db.refresh(record)
    await db.refresh(q_obj)
    await db.refresh(q_essay)
    if with_teacher_auth:
        return teacher, student, exam, record, q_obj, q_essay
    return student, exam, record, q_obj, q_essay


async def _set_params(db: AsyncSession, **values: str):
    for key, value in values.items():
        db.add(SystemParam(key=key, value=value))
    await db.commit()


@pytest.mark.asyncio
async def test_auto_objective_off_leaves_objective_pending(client, db: AsyncSession):
    student, exam, record, q_obj, _ = await _seed(db, prefix="sp1")
    await _set_params(db, **{"switch.auto_objective": "false"})
    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(return_value=None)
    redis_mock.delete = AsyncMock(return_value=True)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        resp = await client.post(
            f"/api/exams/{exam.id}/submit",
            json={"answers": {str(q_obj.id): "A"}},
            headers=_auth_header(student),
        )
    assert resp.json()["data"]["score"] is None
    await db.refresh(record)
    assert record.score is None
    rows = (await db.execute(Answer.__table__.select().where(Answer.record_id == record.id))).all()
    objective = [r for r in rows if r.question_id == q_obj.id][0]
    assert objective.grading_source == "pending"
    assert objective.score is None


@pytest.mark.asyncio
async def test_ai_assist_off_does_not_enqueue_essay(client, db: AsyncSession):
    student, exam, record, _, q_essay = await _seed(db, prefix="sp2")
    await _set_params(db, **{"switch.ai_assist": "false"})
    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(return_value=None)
    redis_mock.delete = AsyncMock(return_value=True)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        resp = await client.post(
            f"/api/exams/{exam.id}/submit",
            json={"answers": {str(q_essay.id): "答案"}},
            headers=_auth_header(student),
        )
    assert resp.status_code == 200
    tasks = (await db.execute(select(AiGradingTask))).scalars().all()
    assert tasks == []


@pytest.mark.asyncio
async def test_hidden_score_and_answer_for_submitted(client, db: AsyncSession):
    student, exam, record, q_obj, _ = await _seed(db, prefix="sp3")
    await _set_params(db, **{
        "switch.show_objective_score": "false",
        "switch.show_answer": "false",
    })
    record.status = "submitted"
    record.score = 10
    db.add(Answer(
        record_id=record.id,
        question_id=q_obj.id,
        student_answer="A",
        score=10,
        is_correct=True,
        grading_source="auto",
    ))
    await db.commit()

    records = await client.get("/api/records", headers=_auth_header(student))
    assert records.json()["data"][0]["score"] is None

    result = await client.get(f"/api/records/{record.id}/result", headers=_auth_header(student))
    answer = result.json()["data"][0]
    assert answer["score"] is None
    assert answer["is_correct"] is None
    assert answer["question"]["answer"] is None


@pytest.mark.asyncio
async def test_manual_ai_retry_works_when_ai_assist_was_off(client, db: AsyncSession):
    teacher, _, _, record, _, q_essay = await _seed(db, prefix="sp4", with_teacher_auth=True)
    record.status = "submitted"
    await db.flush()
    ans = Answer(
        record_id=record.id,
        question_id=q_essay.id,
        student_answer="作答",
        score=None,
        grading_source="pending",
    )
    db.add(ans)
    await db.commit()

    before = await client.get(f"/api/records/{record.id}/answers", headers=_auth_header(teacher))
    assert before.status_code == 200
    assert before.json()["data"][0]["ai_grading"]["has_ai_task"] is False

    resp = await client.post(f"/api/answers/{ans.id}/ai-grading/retry", headers=_auth_header(teacher))
    assert resp.status_code == 200
    task = (await db.execute(select(AiGradingTask).where(AiGradingTask.answer_id == ans.id))).scalar_one_or_none()
    assert task is not None
    assert task.status == "pending"

    after = await client.get(f"/api/records/{record.id}/answers", headers=_auth_header(teacher))
    assert after.status_code == 200
    assert after.json()["data"][0]["ai_grading"]["has_ai_task"] is True

    # 任务已在队列中时再次触发应明确提示排队/处理中
    dup = await client.post(f"/api/answers/{ans.id}/ai-grading/retry", headers=_auth_header(teacher))
    assert dup.status_code == 409
    assert "排队或处理中" in dup.json()["detail"]


@pytest.mark.asyncio
async def test_finalize_rejects_ungraded_objective_when_auto_objective_off(client, db: AsyncSession):
    teacher, student, exam, record, q_obj, q_essay = await _seed(db, prefix="sp5", with_teacher_auth=True)
    await _set_params(db, **{"switch.auto_objective": "false", "switch.ai_assist": "false"})
    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(return_value=None)
    redis_mock.delete = AsyncMock(return_value=True)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        await client.post(
            f"/api/exams/{exam.id}/submit",
            json={"answers": {str(q_obj.id): "A", str(q_essay.id): "论述"}},
            headers=_auth_header(student),
        )

    rows = (await db.execute(select(Answer).where(Answer.record_id == record.id))).scalars().all()
    by_q = {r.question_id: r for r in rows}
    # 先把主观题批改完，仅剩客观题为 pending
    resp_grade_essay = await client.put(
        f"/api/answers/{by_q[q_essay.id].id}/grade",
        json={"score": 8},
        headers=_auth_header(teacher),
    )
    assert resp_grade_essay.status_code == 200

    resp_finalize = await client.put(f"/api/records/{record.id}/finalize", headers=_auth_header(teacher))
    assert resp_finalize.status_code == 400
    assert "未完成批改" in resp_finalize.json()["detail"]

    # 批改客观题后允许终评
    resp_grade_obj = await client.put(
        f"/api/answers/{by_q[q_obj.id].id}/grade",
        json={"score": 10, "is_correct": True},
        headers=_auth_header(teacher),
    )
    assert resp_grade_obj.status_code == 200
    resp_ok = await client.put(f"/api/records/{record.id}/finalize", headers=_auth_header(teacher))
    assert resp_ok.status_code == 200
    assert resp_ok.json()["data"]["status"] == "graded"
    await db.refresh(record)
    assert record.score == 18


@pytest.mark.asyncio
async def test_finalize_recalculates_total_score_when_record_score_is_none(client, db: AsyncSession):
    teacher, _, _, record, q_obj, _ = await _seed(db, prefix="sp6", with_teacher_auth=True)
    record.status = "submitted"
    record.score = None
    db.add(Answer(
        record_id=record.id,
        question_id=q_obj.id,
        student_answer="A",
        score=10,
        is_correct=True,
        grading_source="auto",
    ))
    await db.commit()

    resp = await client.put(f"/api/records/{record.id}/finalize", headers=_auth_header(teacher))
    assert resp.status_code == 200
    await db.refresh(record)
    assert record.status == "graded"
    assert record.score == 10


@pytest.mark.asyncio
async def test_dashboard_hides_submitted_scores_when_show_objective_score_off(client, db: AsyncSession):
    teacher, student, exam1, rec_submitted, _, _ = await _seed(db, prefix="sp7", with_teacher_auth=True)
    await _set_params(db, **{"switch.show_objective_score": "false"})
    rec_submitted.status = "submitted"
    rec_submitted.score = 80
    rec_submitted.submit_time = datetime.now() - timedelta(minutes=2)

    exam2 = Exam(
        course_id=exam1.course_id,
        title="已定档考试",
        start_time=datetime.now() - timedelta(hours=2),
        end_time=datetime.now() + timedelta(hours=1),
        duration=60,
        total_score=100,
        pass_score=60,
        status="published",
    )
    db.add(exam2)
    await db.flush()
    rec_graded = ExamRecord(
        student_id=student.id,
        exam_id=exam2.id,
        start_time=datetime.now() - timedelta(minutes=20),
        submit_time=datetime.now() - timedelta(minutes=10),
        status="graded",
        score=50,
    )
    db.add(rec_graded)
    await db.commit()

    resp = await client.get("/api/statistics/dashboard", headers=_auth_header(student))
    assert resp.status_code == 200
    data = resp.json()["data"]
    # 仅统计 graded 记录（50 分 < 60 及格线），不计入 submitted 记录的 80 分
    assert data["stats"]["avg_score"] == 50
    assert data["stats"]["pass_rate"] == 0
    by_id = {r["id"]: r for r in data["recent_records"]}
    assert by_id[rec_submitted.id]["score"] is None
    assert by_id[rec_graded.id]["score"] == 50


@pytest.mark.asyncio
async def test_auto_submit_hides_score_when_show_objective_score_off(client, db: AsyncSession):
    student, exam, record, q_obj, _ = await _seed(db, prefix="sp8")
    await _set_params(db, **{"switch.show_objective_score": "false"})
    autosave_payload = json.dumps({str(q_obj.id): "A"})

    async def fake_get(key: str):
        if key == f"exam:autosave:{exam.id}:{student.id}":
            return autosave_payload
        return None

    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(side_effect=fake_get)
    redis_mock.delete = AsyncMock(return_value=True)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        first = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student))
    assert first.status_code == 200
    d1 = first.json()["data"]
    assert d1["record_id"] == record.id
    assert d1["exam_id"] == exam.id
    assert d1["status"] == "submitted"
    assert d1["score"] is None

    await db.refresh(record)
    assert record.score == 10

    # 幂等：仍为 submitted 时继续隐藏
    second = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student))
    assert second.status_code == 200
    d2 = second.json()["data"]
    assert d2["status"] == "submitted"
    assert d2["score"] is None

    # 已终评（graded）后恢复可见
    record.status = "graded"
    await db.commit()
    third = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student))
    assert third.status_code == 200
    d3 = third.json()["data"]
    assert d3["status"] == "graded"
    assert d3["score"] == 10


@pytest.mark.asyncio
async def test_graded_record_reveals_score_and_show_answer_toggle(client, db: AsyncSession):
    student, exam, record, q_obj, _ = await _seed(db, prefix="sp9")
    await _set_params(db, **{
        "switch.show_objective_score": "false",
        "switch.show_answer": "true",
    })
    record.status = "graded"
    record.score = 10
    db.add(Answer(
        record_id=record.id,
        question_id=q_obj.id,
        student_answer="A",
        score=10,
        is_correct=True,
        grading_source="auto",
    ))
    await db.commit()

    records = await client.get("/api/records", headers=_auth_header(student))
    assert records.json()["data"][0]["score"] == 10

    result = await client.get(f"/api/records/{record.id}/result", headers=_auth_header(student))
    answer = result.json()["data"][0]
    assert answer["score"] == 10
    assert answer["is_correct"] is True
    assert answer["question"]["answer"] == "A"


@pytest.mark.asyncio
async def test_manual_ai_retry_guards_and_wrong_blank(client, db: AsyncSession):
    teacher, _, exam, record, q_obj, q_essay = await _seed(db, prefix="sp10", with_teacher_auth=True)
    record.status = "submitted"
    q_blank = Question(exam_id=exam.id, type="blank", content="填空题", answer="北京", score=5)
    db.add(q_blank)
    await db.flush()
    ans_obj = Answer(
        record_id=record.id, question_id=q_obj.id, student_answer="A", score=None, grading_source="pending",
    )
    ans_blank_wrong = Answer(
        record_id=record.id, question_id=q_blank.id, student_answer="上海", score=0, is_correct=False, grading_source="pending",
    )
    ans_essay_existing = Answer(
        record_id=record.id, question_id=q_essay.id, student_answer="作答", score=None, grading_source="pending",
    )
    db.add_all([ans_obj, ans_blank_wrong, ans_essay_existing])
    await db.flush()
    db.add(AiGradingTask(answer_id=ans_essay_existing.id, status="pending"))
    await db.commit()

    # 普通单选即使为 pending 也不允许触发 AI 评分（409）
    r_obj = await client.post(f"/api/answers/{ans_obj.id}/ai-grading/retry", headers=_auth_header(teacher))
    assert r_obj.status_code == 409
    assert "待评分主观题/错填空题" in r_obj.json()["detail"]

    # 已有 pending 任务的简答题不重复触发（409）
    r_dup = await client.post(f"/api/answers/{ans_essay_existing.id}/ai-grading/retry", headers=_auth_header(teacher))
    assert r_dup.status_code == 409
    assert "排队或处理中" in r_dup.json()["detail"]

    # 判错的填空题无任务时允许手动触发 AI 评分（200）
    r_blank = await client.post(f"/api/answers/{ans_blank_wrong.id}/ai-grading/retry", headers=_auth_header(teacher))
    assert r_blank.status_code == 200
    assert r_blank.json()["data"]["status"] == "pending"


@pytest.mark.asyncio
async def test_exam_statistics_handles_none_scores(client, db: AsyncSession):
    teacher, student1, exam, rec_none, _, _ = await _seed(db, prefix="sp11", with_teacher_auth=True)
    rec_none.status = "submitted"
    rec_none.score = None
    await db.commit()

    # 全部记录均为 score=None 时不报 500，统计指标回落为 0
    only_none = await client.get(f"/api/statistics/exam/{exam.id}", headers=_auth_header(teacher))
    assert only_none.status_code == 200
    d_none = only_none.json()["data"]
    assert d_none["total_students"] == 1
    assert d_none["avg_score"] == 0
    assert d_none["max_score"] == 0
    assert d_none["min_score"] == 0
    assert d_none["pass_rate"] == 0

    # 混合 score=None 与已出分记录时仅按已出分记录计算均值/最值/及格率，总人数保留全量
    student2 = User(username="sp11_s2", password_hash="x", role="student", name="S2")
    db.add(student2)
    await db.flush()
    db.add(ExamRecord(
        student_id=student2.id,
        exam_id=exam.id,
        start_time=datetime.now() - timedelta(minutes=5),
        status="graded",
        score=80,
    ))
    await db.commit()

    mixed = await client.get(f"/api/statistics/exam/{exam.id}", headers=_auth_header(teacher))
    assert mixed.status_code == 200
    d_mixed = mixed.json()["data"]
    assert d_mixed["total_students"] == 2
    assert d_mixed["avg_score"] == 80
    assert d_mixed["max_score"] == 80
    assert d_mixed["min_score"] == 80
    assert d_mixed["pass_rate"] == 100
    assert d_mixed["distribution"]["80-89"] == 1



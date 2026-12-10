"""试卷剩余时间字段与服务端时间状态测试。"""

import json
from datetime import datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.course import Course
from app.models.exam import Exam
from app.models.exam_record import ExamRecord
from app.models.question import Question
from app.models.user import User
from app.services.exam_student_service import get_paper


async def _seed(db: AsyncSession, elapsed_minutes: int = 10, status: str = "ongoing"):
    teacher = User(username="time_t", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="时间课", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    exam = Exam(
        course_id=course.id, title="时间考试",
        start_time=datetime.now() - timedelta(minutes=elapsed_minutes),
        end_time=datetime.now() + timedelta(minutes=60),
        duration=60, total_score=100, pass_score=60, status="published",
    )
    db.add(exam)
    await db.flush()
    student = User(username="time_s", password_hash="x", role="student", name="S")
    db.add(student)
    await db.flush()
    record = ExamRecord(
        student_id=student.id, exam_id=exam.id,
        start_time=datetime.now() - timedelta(minutes=elapsed_minutes), status=status,
    )
    db.add(record)
    await db.flush()
    q = Question(exam_id=exam.id, type="single", content="题", answer="A", score=5)
    db.add(q)
    await db.commit()
    await db.refresh(record)
    await db.refresh(q)
    return exam, student, record, q


@pytest.mark.asyncio
async def test_paper_returns_remaining_seconds(db: AsyncSession):
    exam, student, record, _ = await _seed(db)
    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(return_value=None)
    redis_mock.set = AsyncMock(return_value=True)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        paper, error = await get_paper(db, exam.id, student.id)
    assert error is None
    assert paper["duration_minutes"] == 60
    assert paper["record_start_time"] == record.start_time
    assert isinstance(paper["server_time"], datetime)
    assert 2990 <= paper["remaining_seconds"] <= 3000


@pytest.mark.asyncio
async def test_paper_cache_hit_returns_remaining_seconds(db: AsyncSession):
    exam, student, record, q = await _seed(db)
    cached_paper = json.dumps({
        "exam_id": exam.id,
        "record_id": record.id,
        "questions": [{"id": q.id, "order": 0}],
    })

    async def fake_get(key):
        if key == f"exam:paper:{exam.id}:{student.id}":
            return cached_paper
        return None

    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(side_effect=fake_get)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        paper, error = await get_paper(db, exam.id, student.id)
    assert error is None
    assert paper["duration_minutes"] == 60
    assert paper["record_start_time"] == record.start_time
    assert isinstance(paper["server_time"], datetime)
    assert 2990 <= paper["remaining_seconds"] <= 3000


@pytest.mark.asyncio
async def test_paper_cache_hit_rejects_non_ongoing_record(db: AsyncSession):
    exam, student, record, q = await _seed(db, status="submitted")
    cached_paper = json.dumps({
        "exam_id": exam.id,
        "record_id": record.id,
        "questions": [{"id": q.id, "order": 0}],
    })
    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(return_value=cached_paper)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        paper, error = await get_paper(db, exam.id, student.id)
    assert paper is None
    assert error == "考试未开始或已结束"


@pytest.mark.asyncio
async def test_get_exam_time_state_clamps_to_zero_when_past_deadline(db: AsyncSession):
    from app.services.exam_student_service import get_exam_time_state

    exam, _, record, _ = await _seed(db, elapsed_minutes=70)
    now = record.start_time + timedelta(minutes=70)
    state = get_exam_time_state(exam, record, now=now)
    assert state["deadline"] == record.start_time + timedelta(minutes=60)
    assert state["remaining_seconds"] == 0


@pytest.mark.asyncio
async def test_paper_returns_zero_remaining_when_ongoing_past_deadline(db: AsyncSession):
    exam, student, record, _ = await _seed(db, elapsed_minutes=70, status="ongoing")
    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(return_value=None)
    redis_mock.set = AsyncMock(return_value=True)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        paper, error = await get_paper(db, exam.id, student.id)
    assert error is None
    assert paper["remaining_seconds"] == 0
    assert paper["duration_minutes"] == 60
    assert paper["record_start_time"] == record.start_time

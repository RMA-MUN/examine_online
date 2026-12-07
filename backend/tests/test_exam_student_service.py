"""考试作答提交服务测试：交卷幂等性（记录已存在答案行时不冲突）。"""

import asyncio
import json
from datetime import datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select

from app.models.answer import Answer
from app.models.course import Course
from app.models.exam import Exam
from app.models.exam_record import ExamRecord
from app.models.question import Question
from app.models.user import User
from app.services.exam_student_service import submit_exam
from app.services.statistics_service import get_dashboard_data


@pytest.mark.asyncio
async def test_submit_exam_replaces_existing_answers_without_conflict(db):
    """进行中记录已存在答案行（占位答案/上次提交残留）时，交卷应替换而非报唯一键冲突。"""
    teacher = User(username="t1", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="课程", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    student = User(username="s1", password_hash="x", role="student", name="S")
    db.add(student)
    await db.flush()
    exam = Exam(
        course_id=course.id,
        title="考试",
        start_time=datetime.now() - timedelta(minutes=10),
        end_time=datetime.now() + timedelta(minutes=20),
        duration=30,
        total_score=100,
        pass_score=60,
        status="ongoing",
    )
    db.add(exam)
    await db.flush()
    question = Question(
        exam_id=exam.id, type="single", content="1+1=?", options='["A","B"]', answer="A", score=10
    )
    db.add(question)
    await db.flush()
    record = ExamRecord(
        student_id=student.id,
        exam_id=exam.id,
        start_time=datetime.now() - timedelta(minutes=5),
        status="ongoing",
    )
    db.add(record)
    await db.flush()
    db.add(Answer(record_id=record.id, question_id=question.id, student_answer="B", score=0))
    await db.commit()

    with patch(
        "app.services.exam_student_service.redis_client", new=AsyncMock()
    ) as redis_mock:
        result, err = await submit_exam(db, exam.id, student.id, {str(question.id): "A"})

    assert result is not None and err is None
    assert result.status == "submitted"
    assert result.score == 10

    answers = (
        await db.execute(select(Answer).where(Answer.record_id == record.id))
    ).scalars().all()
    assert len(answers) == 1
    assert answers[0].student_answer == "A"
    assert answers[0].is_correct is True


@pytest.mark.asyncio
async def test_second_submit_after_first_is_rejected(db):
    """记录已提交后再次交卷应被拒绝，且不产生重复答案行。"""
    teacher = User(username="t1", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="课程", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    student = User(username="s1", password_hash="x", role="student", name="S")
    db.add(student)
    await db.flush()
    exam = Exam(
        course_id=course.id, title="考试",
        start_time=datetime.now() - timedelta(minutes=10),
        end_time=datetime.now() + timedelta(minutes=20),
        duration=30, total_score=100, pass_score=60, status="ongoing",
    )
    db.add(exam)
    await db.flush()
    question = Question(
        exam_id=exam.id, type="single", content="1+1=?", options='["A","B"]', answer="A", score=10
    )
    db.add(question)
    await db.flush()
    record = ExamRecord(
        student_id=student.id, exam_id=exam.id,
        start_time=datetime.now() - timedelta(minutes=5), status="ongoing",
    )
    db.add(record)
    await db.commit()

    with patch("app.services.exam_student_service.redis_client", new=AsyncMock()):
        first, err1 = await submit_exam(db, exam.id, student.id, {str(question.id): "A"})
        second, err2 = await submit_exam(db, exam.id, student.id, {str(question.id): "B"})

    assert first is not None and err1 is None
    assert second is None and err2 is not None

    answers = (
        await db.execute(select(Answer).where(Answer.record_id == record.id))
    ).scalars().all()
    assert len(answers) == 1
    assert answers[0].student_answer == "A"


@pytest.mark.asyncio
async def test_claim_submit_succeeds_only_once(db):
    """交卷抢占原子性：同一记录只能被抢占成功一次，第二次抢占失败。"""
    teacher = User(username="t1", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="课程", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    student = User(username="s1", password_hash="x", role="student", name="S")
    db.add(student)
    await db.flush()
    exam = Exam(
        course_id=course.id, title="考试",
        start_time=datetime.now() - timedelta(minutes=10),
        end_time=datetime.now() + timedelta(minutes=20),
        duration=30, total_score=100, pass_score=60, status="ongoing",
    )
    db.add(exam)
    await db.flush()
    record = ExamRecord(
        student_id=student.id, exam_id=exam.id,
        start_time=datetime.now() - timedelta(minutes=5), status="ongoing",
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)

    from app.services.exam_student_service import _claim_submit

    assert await _claim_submit(db, record.id) is True
    await db.refresh(record)
    assert record.status == "submitted"
    assert await _claim_submit(db, record.id) is False


async def _seed_single_question_exam(db, *, answers: dict[int, str], scores: int = 5):
    teacher = User(username="t_auto", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="课程", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    student = User(username="s_auto", password_hash="x", role="student", name="S")
    db.add(student)
    await db.flush()
    exam = Exam(
        course_id=course.id, title="考试",
        start_time=datetime.now() - timedelta(minutes=10),
        end_time=datetime.now() + timedelta(minutes=20),
        duration=30, total_score=100, pass_score=60, status="published",
    )
    db.add(exam)
    await db.flush()
    questions = []
    for index, answer in enumerate(answers.values(), start=1):
        question = Question(
            exam_id=exam.id, type="single", content=f"题{index}",
            options='["A","B","C","D"]', answer=answer,
            score=scores, sort_order=index,
        )
        db.add(question)
        questions.append(question)
    await db.flush()
    record = ExamRecord(
        student_id=student.id, exam_id=exam.id,
        start_time=datetime.now() - timedelta(minutes=5), status="ongoing",
    )
    db.add(record)
    await db.commit()
    for obj in (teacher, student, exam, record, *questions):
        await db.refresh(obj)
    return teacher, student, exam, record, questions


@pytest.mark.asyncio
async def test_submit_marks_objective_answers_auto_and_not_pending(db):
    teacher, student, exam, _, questions = await _seed_single_question_exam(
        db, answers={1: "A"}, scores=10
    )

    with patch("app.services.exam_student_service.redis_client", new=AsyncMock()):
        result, err = await submit_exam(db, exam.id, student.id, {str(questions[0].id): "A"})

    assert result is not None and err is None
    answer = (
        await db.execute(select(Answer).where(Answer.record_id == result.id))
    ).scalar_one()
    assert answer.grading_source == "auto"

    dashboard = await get_dashboard_data(db, teacher)
    assert dashboard["stats"]["pending_grading_count"] == 0
    assert dashboard["pending"] == 0


@pytest.mark.asyncio
async def test_submit_merges_partial_answers_with_autosave(db):
    _, student, exam, _, questions = await _seed_single_question_exam(
        db, answers={1: "A", 2: "C"}, scores=5
    )
    autosave = {str(questions[0].id): "A", str(questions[1].id): "C"}

    async def fake_get(key):
        if key.startswith("exam:autosave:"):
            return json.dumps(autosave)
        return None

    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(side_effect=fake_get)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        result, err = await submit_exam(
            db, exam.id, student.id, {str(questions[0].id): "B"}
        )

    assert result is not None and err is None
    rows = (
        await db.execute(select(Answer).where(Answer.record_id == result.id))
    ).scalars().all()
    by_question = {row.question_id: row.student_answer for row in rows}
    assert len(rows) == 2
    assert by_question[questions[0].id] == "B"
    assert by_question[questions[1].id] == "C"
    assert result.score == 5

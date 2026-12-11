"""学生总览：不返回全局运行数据，可参加考试按资格。"""

from datetime import datetime, timedelta

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.answer import Answer
from app.models.class_ import SchoolClass
from app.models.course import Course
from app.models.exam import Exam
from app.models.exam_class import ExamClass
from app.models.exam_record import ExamRecord
from app.models.question import Question
from app.models.user import User
from app.services.statistics_service import get_dashboard_data


@pytest.mark.asyncio
async def test_student_dashboard_has_no_global_extension(db: AsyncSession):
    teacher = User(username="sd_t", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="总览课", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    exam = Exam(
        course_id=course.id, title="总览考试",
        start_time=datetime.now() - timedelta(minutes=10),
        end_time=datetime.now() + timedelta(minutes=60),
        duration=60, total_score=100, pass_score=60, status="published",
    )
    db.add(exam)
    await db.flush()
    student = User(username="sd_s", password_hash="x", role="student", name="S")
    db.add(student)
    await db.commit()
    await db.refresh(student)

    data = await get_dashboard_data(db, student)
    assert data["role"] == "student"
    # 无班级分配的考试对所有学生开放，仍计入可参加考试
    assert data["stats"]["available_exams"] == 1
    assert data["online"] == 0
    assert data["pending"] == 0
    assert data["alerts"] == 0
    assert data["running_exams"] == []
    assert data["grading_progress"] == []
    assert data["feed"] == []


@pytest.mark.asyncio
async def test_available_exams_excludes_other_class(db: AsyncSession):
    teacher = User(username="sd_t2", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="总览课2", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    c1 = SchoolClass(name="一班")
    c2 = SchoolClass(name="二班")
    db.add_all([c1, c2])
    await db.flush()
    exam = Exam(
        course_id=course.id, title="分班考试",
        start_time=datetime.now() - timedelta(minutes=10),
        end_time=datetime.now() + timedelta(minutes=60),
        duration=60, total_score=100, pass_score=60, status="published",
    )
    db.add(exam)
    await db.flush()
    db.add(ExamClass(exam_id=exam.id, class_id=c1.id))
    student = User(username="sd_s2", password_hash="x", role="student", name="S",
                   class_id=c2.id)
    db.add(student)
    await db.commit()
    await db.refresh(student)

    data = await get_dashboard_data(db, student)
    assert data["stats"]["available_exams"] == 0


@pytest.mark.asyncio
async def test_student_dashboard_does_not_leak_other_students_activity(db: AsyncSession):
    """其他学生的在考、切屏、待批改数据都不得出现在学生总览。"""
    teacher = User(username="sd_t3", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="总览课3", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    exam = Exam(
        course_id=course.id, title="他人考试",
        start_time=datetime.now() - timedelta(minutes=10),
        end_time=datetime.now() + timedelta(minutes=60),
        duration=60, total_score=100, pass_score=60, status="ongoing",
    )
    db.add(exam)
    await db.flush()
    question = Question(
        exam_id=exam.id, type="essay", content="主观题",
        answer="参考答案", score=10, sort_order=1,
    )
    db.add(question)
    await db.flush()
    other = User(username="sd_other", password_hash="x", role="student", name="他人")
    db.add(other)
    await db.flush()
    record = ExamRecord(
        student_id=other.id, exam_id=exam.id,
        start_time=datetime.now() - timedelta(minutes=5),
        status="ongoing", switch_count=9,
    )
    db.add(record)
    await db.flush()
    db.add(Answer(record_id=record.id, question_id=question.id,
                  student_answer="某答案", grading_source="pending"))
    student = User(username="sd_s3", password_hash="x", role="student", name="S")
    db.add(student)
    await db.commit()
    await db.refresh(student)

    data = await get_dashboard_data(db, student)
    assert data["online"] == 0
    assert data["peak"] == 0
    assert data["pending"] == 0
    assert data["eta"] == 0
    assert data["alerts"] == 0
    assert data["running_exams"] == []
    assert data["grading_progress"] == []
    assert data["feed"] == []

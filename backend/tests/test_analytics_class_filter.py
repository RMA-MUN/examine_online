"""Analytics 班级筛选：逐题/知识点/分数段/区分度按班级重算。"""

from datetime import datetime

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.main import app
from app.models.answer import Answer
from app.models.class_ import SchoolClass
from app.models.course import Course
from app.models.exam import Exam
from app.models.exam_record import ExamRecord
from app.models.question import Question
from app.models.user import User
from app.utils.security import create_access_token


async def _seed(db: AsyncSession):
    teacher = User(username="ac_t", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="班级课", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    c1 = SchoolClass(name="一班")
    c2 = SchoolClass(name="二班")
    db.add_all([c1, c2])
    await db.flush()
    exam = Exam(
        course_id=course.id, title="班级考试",
        start_time=datetime(2026, 8, 10, 10, 0), end_time=datetime(2026, 8, 10, 12, 0),
        duration=120, total_score=100, pass_score=60, status="finished",
    )
    db.add(exam)
    await db.flush()
    q = Question(exam_id=exam.id, type="single", content="题", score=10, tags=["线性表"])
    db.add(q)
    await db.flush()
    s1 = User(username="ac_s1", password_hash="x", role="student", name="S1", class_id=c1.id)
    s2 = User(username="ac_s2", password_hash="x", role="student", name="S2", class_id=c2.id)
    db.add_all([s1, s2])
    await db.flush()
    r1 = ExamRecord(student_id=s1.id, exam_id=exam.id, start_time=datetime.now(), status="graded", score=95)
    r2 = ExamRecord(student_id=s2.id, exam_id=exam.id, start_time=datetime.now(), status="graded", score=0)
    db.add_all([r1, r2])
    await db.flush()
    db.add_all([
        Answer(record_id=r1.id, question_id=q.id, score=10, is_correct=True, grading_source="teacher"),
        Answer(record_id=r2.id, question_id=q.id, score=0, is_correct=False, grading_source="teacher"),
    ])
    await db.commit()
    return exam, c1, c2


@pytest.mark.asyncio
async def test_class_filter_changes_aggregates(db: AsyncSession):
    from app.services.analytics_service import (
        get_exam_question_stats, get_knowledge_stats, get_score_bins, get_class_compare,
        get_discrimination,
    )
    exam, c1, c2 = await _seed(db)
    items = await get_exam_question_stats(db, exam.id, class_id=c1.id)
    assert items[0]["avg_score"] == 10
    knowledge = await get_knowledge_stats(db, exam.id, class_id=c1.id)
    assert knowledge == [{"name": "线性表", "rate": 100.0}]
    bins = await get_score_bins(db, exam.id, class_id=c1.id)
    assert sum(b["count"] for b in bins) == 1
    assert next(b["count"] for b in bins if b["label"] == "90–100") == 1
    # 单班单卷：p=平均分/满分=1.0，高低分组为同一条记录 → d=0.0；
    # 若 record_ids 班级过滤被丢弃，此处会得到 p=0.5 / d=1.0 而失败
    disc = await get_discrimination(db, exam.id, class_id=c1.id)
    assert len(disc) == 1
    assert disc[0]["p"] == 1.0
    assert disc[0]["d"] == 0.0
    assert await get_exam_question_stats(db, exam.id, class_id=-1) == []
    assert await get_score_bins(db, exam.id, class_id=-1) == []
    assert await get_knowledge_stats(db, exam.id, class_id=-1) == []
    assert await get_discrimination(db, exam.id, class_id=-1) == []
    assert len(await get_class_compare(db, exam.id)) == 2
    assert len(await get_class_compare(db, exam.id, class_id=c1.id)) == 1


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


@pytest.mark.asyncio
async def test_questions_endpoint_exposes_classes_filtered(client, db: AsyncSession):
    """HTTP 层：classes 保持全量，classes_filtered 仅含被筛选班级；其余聚合按班级重算。"""
    from app.services.teacher_subject_service import assign_subject_to_teacher

    exam, c1, _ = await _seed(db)
    teacher = (await db.execute(select(User).where(User.username == "ac_t"))).scalar_one()
    await assign_subject_to_teacher(db, teacher.id, exam.course_id)

    resp = await client.get(
        f"/api/statistics/exam/{exam.id}/questions",
        params={"include": "knowledge,classes,bins,discrimination", "class_id": c1.id},
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert len(data["classes"]) == 2
    assert len(data["classes_filtered"]) == 1
    assert data["classes_filtered"][0]["class_id"] == c1.id
    assert len(data["items"]) == 1
    assert data["items"][0]["avg_score"] == 10
    assert data["knowledge"] == [{"name": "线性表", "rate": 100.0}]
    assert sum(b["count"] for b in data["bins"]) == 1

    # 四个独立聚合端点同样透传 class_id；筛选后无记录的班级返回 []
    headers = _auth_header(teacher)
    knowledge_resp = await client.get(
        f"/api/statistics/exam/{exam.id}/knowledge", params={"class_id": c1.id}, headers=headers
    )
    assert knowledge_resp.json()["data"] == [{"name": "线性表", "rate": 100.0}]
    classes_resp = await client.get(
        f"/api/statistics/exam/{exam.id}/classes", params={"class_id": c1.id}, headers=headers
    )
    assert len(classes_resp.json()["data"]) == 1
    bins_resp = await client.get(
        f"/api/statistics/exam/{exam.id}/bins", params={"class_id": -1}, headers=headers
    )
    assert bins_resp.json()["data"] == []
    disc_resp = await client.get(
        f"/api/statistics/exam/{exam.id}/discrimination", params={"class_id": c1.id}, headers=headers
    )
    assert len(disc_resp.json()["data"]) == 1

"""未出分记录不得被压成 0 分：记录级/答题级聚合排除 score=NULL，并上报 ungraded_count。"""

from datetime import datetime

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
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


async def _make_user(db: AsyncSession, role: str, username: str, **kw) -> User:
    user = User(username=username, password_hash="x", role=role, name=username, **kw)
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


async def _seed(db: AsyncSession):
    """2 班 × 2 学生：每班 1 份已出分 + 1 份未出分；q1 有已出分作答，q2 无作答。"""
    teacher = await _make_user(db, "teacher", "ug_t")
    course = Course(name="未出分课", teacher_id=teacher.id)
    db.add(course)
    await db.commit()
    await db.refresh(course)
    await assign_subject_to_teacher(db, teacher.id, course.id)

    c1 = SchoolClass(name="计科 2501")
    c2 = SchoolClass(name="计科 2502")
    db.add_all([c1, c2])
    await db.commit()
    await db.refresh(c1)
    await db.refresh(c2)

    exam = Exam(
        course_id=course.id,
        title="未出分考试",
        start_time=datetime(2026, 9, 10, 10, 0, 0),
        end_time=datetime(2026, 9, 10, 12, 0, 0),
        duration=120,
        total_score=100,
        pass_score=60,
        status="finished",
    )
    db.add(exam)
    await db.commit()
    await db.refresh(exam)

    q1 = Question(exam_id=exam.id, type="single", content="单选", score=10, sort_order=1, tags=["线性表"])
    q2 = Question(exam_id=exam.id, type="single", content="全待批改", score=10, sort_order=2, tags=["排序"])
    db.add_all([q1, q2])
    await db.commit()
    await db.refresh(q1)
    await db.refresh(q2)

    s1 = await _make_user(db, "student", "ug_s1", class_id=c1.id)
    s2 = await _make_user(db, "student", "ug_s2", class_id=c1.id)
    s3 = await _make_user(db, "student", "ug_s3", class_id=c2.id)
    s4 = await _make_user(db, "student", "ug_s4", class_id=c2.id)
    r1 = ExamRecord(
        student_id=s1.id, exam_id=exam.id,
        start_time=datetime(2026, 9, 10, 10, 1, 0), score=80, status="graded",
    )
    r2 = ExamRecord(
        student_id=s2.id, exam_id=exam.id,
        start_time=datetime(2026, 9, 10, 10, 2, 0), score=None, status="submitted",
    )
    r3 = ExamRecord(
        student_id=s3.id, exam_id=exam.id,
        start_time=datetime(2026, 9, 10, 10, 3, 0), score=40, status="graded",
    )
    r4 = ExamRecord(
        student_id=s4.id, exam_id=exam.id,
        start_time=datetime(2026, 9, 10, 10, 4, 0), score=None, status="submitted",
    )
    db.add_all([r1, r2, r3, r4])
    await db.commit()
    for r in (r1, r2, r3, r4):
        await db.refresh(r)
    # ExamRecord.score 定义了 Python 侧 default=0：构造时显式传 None 也会落成 0，
    # 需在 INSERT 后显式置 NULL 才能模拟未出分记录
    r2.score = None
    r4.score = None

    a1_q1 = Answer(record_id=r1.id, question_id=q1.id, student_answer="A", score=10, is_correct=True, grading_source="auto")
    a2_q1 = Answer(record_id=r2.id, question_id=q1.id, student_answer="A", score=0, is_correct=True, grading_source="pending")
    a3_q1 = Answer(record_id=r3.id, question_id=q1.id, student_answer="B", score=0, is_correct=False, grading_source="auto")
    a4_q1 = Answer(record_id=r4.id, question_id=q1.id, student_answer="A", score=0, is_correct=True, grading_source="pending")
    db.add_all([a1_q1, a2_q1, a3_q1, a4_q1])
    await db.commit()
    # 同理：Answer.score 的 default=0 会覆盖构造时的 None，INSERT 后再置 NULL
    for answer in (a2_q1, a4_q1):
        answer.score = None
    await db.commit()
    # q2 完全没有作答记录：逐题行与知识点条目都应被省略，且不影响记录的出分判定
    return exam, teacher, c1, c2, q1, q2, r1


@pytest.mark.asyncio
async def test_aggregates_exclude_ungraded(db: AsyncSession):
    from app.services.analytics_service import (
        get_class_compare,
        get_discrimination,
        get_exam_question_stats,
        get_knowledge_stats,
        get_score_bins,
    )

    exam, _, c1, c2, q1, q2, _ = await _seed(db)

    rows = await get_exam_question_stats(db, exam.id)
    by_q = {row["question_id"]: row for row in rows}
    assert set(by_q) == {q1.id}  # q2 无作答，无已出分数据，整行省略
    row = by_q[q1.id]
    assert row["avg_score"] == 5.0  # (10 + 0) / 2，两条 NULL 不参与
    assert row["correct_rate"] == 0.5
    assert row["distribution"] == {"full": 1, "partial": 0, "zero": 1, "total": 2}
    assert row["p"] == 0.5
    assert row["d"] == 1.0  # 高低分组仅含已出分记录 r1/r3

    knowledge = await get_knowledge_stats(db, exam.id)
    assert knowledge == [{"name": "线性表", "rate": 50.0}]  # 排序无作答 → 条目省略

    classes = {row["class_id"]: row for row in await get_class_compare(db, exam.id)}
    assert classes[c1.id]["avg"] == 80.0
    assert classes[c1.id]["pass_rate"] == 100.0
    assert classes[c1.id]["count"] == 1  # 未出分的 r2 不计入
    assert classes[c2.id]["avg"] == 40.0
    assert classes[c2.id]["pass_rate"] == 0.0
    assert classes[c2.id]["count"] == 1

    bins = {row["label"]: row["count"] for row in await get_score_bins(db, exam.id)}
    assert bins["80–89"] == 1
    assert bins["40–49"] == 1
    assert sum(bins.values()) == 2  # 未出分不落任何分数段

    disc = await get_discrimination(db, exam.id)
    assert len(disc) == 1 and disc[0]["question_id"] == q1.id
    assert disc[0]["p"] == 0.5
    assert disc[0]["d"] == 1.0


@pytest.mark.asyncio
async def test_student_scores_keep_ungraded_attendance(db: AsyncSession):
    from app.services.analytics_service import get_exam_student_scores

    exam, *_ = await _seed(db)
    data = await get_exam_student_scores(db, exam.id, page_size=100)
    assert data["total"] == 4  # 出勤/参与人数保留全量
    scores = [item["score"] for item in data["items"]]
    assert scores == [80, 40, None, None]  # 未出分保持 None 且排在最后
    assert [item["rank"] for item in data["items"]] == [1, 2, 3, 4]


@pytest.mark.asyncio
async def test_ungraded_count_in_analytics_payload(client, db: AsyncSession):
    exam, teacher, c1, _, _, _, _ = await _seed(db)
    headers = _auth_header(teacher)
    qs = {"include": "knowledge,classes,bins,discrimination"}

    resp = await client.get(f"/api/statistics/exam/{exam.id}/questions", params=qs, headers=headers)
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["ungraded_count"] == 2
    assert len(data["items"]) == 1
    assert len(data["classes"]) == 2
    assert "classes_filtered" not in data

    filtered = await client.get(
        f"/api/statistics/exam/{exam.id}/questions",
        params={**qs, "class_id": c1.id},
        headers=headers,
    )
    assert filtered.status_code == 200
    filtered_data = filtered.json()["data"]
    assert filtered_data["ungraded_count"] == 1  # 仅 c1 内未出分的 r2
    assert len(filtered_data["classes"]) == 2  # 下拉仍用全量
    assert [row["class_id"] for row in filtered_data["classes_filtered"]] == [c1.id]

    unassigned = await client.get(
        f"/api/statistics/exam/{exam.id}/questions",
        params={**qs, "class_id": -1},
        headers=headers,
    )
    assert unassigned.status_code == 200
    unassigned_data = unassigned.json()["data"]
    assert unassigned_data["ungraded_count"] == 0
    assert unassigned_data["items"] == []
    assert unassigned_data["classes_filtered"] == []


@pytest.mark.asyncio
async def test_all_ungraded_class_still_listed_without_fake_zero(db: AsyncSession):
    """班级全未出分时仍出现在 classes（供下拉选择），但 avg/pass_rate 为 None。"""
    from app.services.analytics_service import get_class_compare, get_score_bins

    teacher = await _make_user(db, "teacher", "ug_cls_t")
    course = Course(name="全待出分课", teacher_id=teacher.id)
    db.add(course)
    await db.commit()
    await db.refresh(course)
    await assign_subject_to_teacher(db, teacher.id, course.id)

    cg = SchoolClass(name="已出分班")
    cu = SchoolClass(name="全待出分班")
    db.add_all([cg, cu])
    await db.commit()
    await db.refresh(cg)
    await db.refresh(cu)

    exam = Exam(
        course_id=course.id, title="班级列表考试",
        start_time=datetime(2026, 9, 11, 10, 0, 0),
        end_time=datetime(2026, 9, 11, 12, 0, 0),
        duration=120, total_score=100, pass_score=60, status="finished",
    )
    db.add(exam)
    await db.commit()
    await db.refresh(exam)

    s1 = await _make_user(db, "student", "ug_cls_s1", class_id=cg.id)
    s2 = await _make_user(db, "student", "ug_cls_s2", class_id=cu.id)
    r1 = ExamRecord(student_id=s1.id, exam_id=exam.id,
                    start_time=datetime(2026, 9, 11, 10, 1, 0), score=80, status="graded")
    r2 = ExamRecord(student_id=s2.id, exam_id=exam.id,
                    start_time=datetime(2026, 9, 11, 10, 2, 0), score=0, status="submitted")
    db.add_all([r1, r2])
    await db.commit()
    await db.refresh(r1)
    await db.refresh(r2)
    r2.score = None
    await db.commit()

    classes = {row["class_id"]: row for row in await get_class_compare(db, exam.id)}
    assert set(classes) == {cg.id, cu.id}
    assert classes[cg.id]["avg"] == 80.0
    assert classes[cg.id]["count"] == 1
    assert classes[cu.id]["avg"] is None
    assert classes[cu.id]["pass_rate"] is None
    assert classes[cu.id]["count"] == 0
    assert classes[cu.id]["ungraded_count"] == 1

    bins = {row["label"]: row["count"] for row in await get_score_bins(db, exam.id)}
    assert sum(bins.values()) == 1  # 只有已出分的 80 分落段


@pytest.mark.asyncio
async def test_record_with_null_answer_is_ungraded_even_score_zero(db: AsyncSession):
    """auto_objective 把全主观题总分落成 0，但逐题仍 NULL 时必须视为待出分。"""
    from app.services.analytics_service import (
        get_class_compare,
        get_exam_question_stats,
        get_score_bins,
        get_ungraded_count,
    )

    teacher = await _make_user(db, "teacher", "ug_auto_t")
    course = Course(name="全主观题课", teacher_id=teacher.id)
    db.add(course)
    await db.commit()
    await db.refresh(course)
    await assign_subject_to_teacher(db, teacher.id, course.id)

    klass = SchoolClass(name="主观题班")
    db.add(klass)
    await db.commit()
    await db.refresh(klass)

    exam = Exam(
        course_id=course.id, title="全主观题考试",
        start_time=datetime(2026, 9, 12, 10, 0, 0),
        end_time=datetime(2026, 9, 12, 12, 0, 0),
        duration=120, total_score=100, pass_score=60, status="finished",
    )
    db.add(exam)
    await db.commit()
    await db.refresh(exam)

    q = Question(exam_id=exam.id, type="essay", content="简答", score=10, sort_order=1)
    db.add(q)
    await db.commit()
    await db.refresh(q)

    s1 = await _make_user(db, "student", "ug_auto_s1", class_id=klass.id)
    s2 = await _make_user(db, "student", "ug_auto_s2", class_id=klass.id)
    # auto_objective=true 交卷后：r1 总分 0 但简答未批改；r2 已完整评分
    r1 = ExamRecord(student_id=s1.id, exam_id=exam.id,
                    start_time=datetime(2026, 9, 12, 10, 1, 0), score=0, status="submitted")
    r2 = ExamRecord(student_id=s2.id, exam_id=exam.id,
                    start_time=datetime(2026, 9, 12, 10, 2, 0), score=80, status="graded")
    db.add_all([r1, r2])
    await db.commit()
    await db.refresh(r1)
    await db.refresh(r2)

    a1 = Answer(record_id=r1.id, question_id=q.id, student_answer="作答", score=0, grading_source="pending")
    a2 = Answer(record_id=r2.id, question_id=q.id, student_answer="作答", score=10, grading_source="teacher")
    db.add_all([a1, a2])
    await db.commit()
    a1.score = None  # INSERT 后置 NULL，模拟真正未批改的简答
    await db.commit()

    assert await get_ungraded_count(db, exam.id) == 1

    classes = {row["class_id"]: row for row in await get_class_compare(db, exam.id)}
    assert classes[klass.id]["avg"] == 80.0  # 只按已出分的 r2 计算
    assert classes[klass.id]["count"] == 1
    assert classes[klass.id]["ungraded_count"] == 1
    assert classes[klass.id]["pass_rate"] == 100.0

    bins = {row["label"]: row["count"] for row in await get_score_bins(db, exam.id)}
    assert bins["80–89"] == 1
    assert sum(bins.values()) == 1  # 0 分待出分记录不落段

    # 题目均分只按已批改作答（10 分）计算，不把 NULL 当 0
    q_rows = await get_exam_question_stats(db, exam.id)
    assert len(q_rows) == 1
    assert q_rows[0]["avg_score"] == 10.0
    assert q_rows[0]["distribution"]["total"] == 1

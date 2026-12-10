"""题目更新：清空字段、权限守卫与 rubric 最终态校验。"""

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.main import app
from app.models.course import Course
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


async def _seed_question(db: AsyncSession):
    teacher = User(username="rub_t", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="rubric课", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    await assign_subject_to_teacher(db, teacher.id, course.id)
    question = Question(
        exam_id=None,
        type="essay",
        content="解释封装",
        answer="参考答案",
        analysis="解析文本",
        score=10,
        is_bank=True,
        course_id=course.id,
        tags=["面向对象"],
        difficulty="medium",
        grading_rubric=[
            {"criterion_id": "a", "criterion": "定义", "points": 6},
            {"criterion_id": "b", "criterion": "作用", "points": 4},
        ],
    )
    db.add(question)
    await db.commit()
    await db.refresh(question)
    return teacher, course, question


@pytest.mark.asyncio
async def test_update_can_clear_rubric_and_answer(client, db: AsyncSession):
    teacher, _, question = await _seed_question(db)
    resp = await client.put(
        f"/api/questions/{question.id}",
        json={"grading_rubric": None, "answer": None},
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 200
    await db.refresh(question)
    assert question.grading_rubric is None
    assert question.answer is None


@pytest.mark.asyncio
async def test_update_can_clear_nullable_metadata_fields(client, db: AsyncSession):
    teacher, _, question = await _seed_question(db)
    single_q = Question(
        exam_id=None,
        type="single",
        content="1+1=?",
        options='["1", "2"]',
        answer="B",
        analysis="基础加法",
        score=5,
        is_bank=True,
        course_id=question.course_id,
        tags=["算术"],
        difficulty="easy",
    )
    db.add(single_q)
    await db.commit()
    await db.refresh(single_q)

    resp = await client.put(
        f"/api/questions/{single_q.id}",
        json={"options": None, "analysis": None, "tags": None, "difficulty": None},
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 200
    await db.refresh(single_q)
    assert single_q.options is None
    assert single_q.analysis is None
    assert single_q.tags is None
    assert single_q.difficulty is None


@pytest.mark.asyncio
@pytest.mark.parametrize("field", ["type", "content", "score", "sort_order"])
async def test_update_rejects_clearing_non_nullable_fields(client, db: AsyncSession, field: str):
    teacher, _, question = await _seed_question(db)
    resp = await client.put(
        f"/api/questions/{question.id}",
        json={field: None},
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 422
    assert "不能为空" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_update_rejects_rubric_sum_mismatch(client, db: AsyncSession):
    teacher, _, question = await _seed_question(db)
    resp = await client.put(
        f"/api/questions/{question.id}",
        json={"score": 12},
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 422
    assert "评分要点" in resp.json()["detail"]
    await db.refresh(question)
    assert question.score == 10


@pytest.mark.asyncio
async def test_update_type_change_requires_clearing_rubric(client, db: AsyncSession):
    teacher, _, question = await _seed_question(db)
    qid = question.id
    headers = _auth_header(teacher)

    bad = await client.put(
        f"/api/questions/{qid}",
        json={"type": "single"},
        headers=headers,
    )
    assert bad.status_code == 422
    assert "仅简答题" in bad.json()["detail"]

    ok = await client.put(
        f"/api/questions/{qid}",
        json={"type": "single", "grading_rubric": None},
        headers=headers,
    )
    assert ok.status_code == 200
    await db.refresh(question)
    assert question.type == "single"
    assert question.grading_rubric is None


@pytest.mark.asyncio
async def test_update_rejects_empty_list_rubric_and_duplicate_ids(client, db: AsyncSession):
    teacher, _, question = await _seed_question(db)
    qid = question.id
    headers = _auth_header(teacher)

    empty_resp = await client.put(
        f"/api/questions/{qid}",
        json={"grading_rubric": []},
        headers=headers,
    )
    assert empty_resp.status_code == 422

    dup_resp = await client.put(
        f"/api/questions/{qid}",
        json={
            "grading_rubric": [
                {"criterion_id": "a", "criterion": "定义", "points": 5},
                {"criterion_id": "a", "criterion": "作用", "points": 5},
            ]
        },
        headers=headers,
    )
    assert dup_resp.status_code == 422
    assert "不能重复" in dup_resp.json()["detail"]


@pytest.mark.asyncio
async def test_update_rejects_invalid_type_and_difficulty(client, db: AsyncSession):
    teacher, _, question = await _seed_question(db)
    qid = question.id
    headers = _auth_header(teacher)

    bad_type = await client.put(
        f"/api/questions/{qid}",
        json={"type": "unknown"},
        headers=headers,
    )
    assert bad_type.status_code == 422

    bad_diff = await client.put(
        f"/api/questions/{qid}",
        json={"difficulty": "extreme"},
        headers=headers,
    )
    assert bad_diff.status_code == 422


@pytest.mark.asyncio
async def test_update_course_id_checks_existence_and_permissions(client, db: AsyncSession):
    teacher, _, question = await _seed_question(db)
    other_teacher = User(username="rub_t2", password_hash="x", role="teacher", name="T2")
    admin = User(username="rub_admin", password_hash="x", role="admin", name="Admin")
    db.add_all([other_teacher, admin])
    await db.flush()
    other_course = Course(name="他科", teacher_id=other_teacher.id)
    db.add(other_course)
    await db.commit()
    await db.refresh(other_course)

    qid = question.id
    other_course_id = other_course.id
    teacher_headers = _auth_header(teacher)
    admin_headers = _auth_header(admin)

    missing_course = await client.put(
        f"/api/questions/{qid}",
        json={"course_id": 999999},
        headers=admin_headers,
    )
    assert missing_course.status_code == 400

    teacher_clear = await client.put(
        f"/api/questions/{qid}",
        json={"course_id": None},
        headers=teacher_headers,
    )
    assert teacher_clear.status_code == 403

    teacher_other = await client.put(
        f"/api/questions/{qid}",
        json={"course_id": other_course_id},
        headers=teacher_headers,
    )
    assert teacher_other.status_code == 403

    admin_clear = await client.put(
        f"/api/questions/{qid}",
        json={"course_id": None},
        headers=admin_headers,
    )
    assert admin_clear.status_code == 200
    await db.refresh(question)
    assert question.course_id is None

"""自动交卷接口：超时强制交卷、合并草稿、幂等、未开考 404 与角色限制。"""

import json
from datetime import datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.main import app
from app.models.course import Course
from app.models.exam import Exam
from app.models.exam_record import ExamRecord
from app.models.question import Question
from app.models.system_param import SystemParam
from app.models.user import User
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


async def _seed(db: AsyncSession, duration=60, start_minutes_ago=120, with_record=True):
    teacher = User(username="auto_t", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="自动交卷课", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    exam = Exam(
        course_id=course.id,
        title="自动交卷考试",
        start_time=datetime.now() - timedelta(hours=3),
        end_time=datetime.now() + timedelta(hours=1),
        duration=duration,
        total_score=100,
        pass_score=60,
        status="published",
    )
    db.add(exam)
    await db.flush()
    student = User(username="auto_s", password_hash="x", role="student", name="S")
    db.add(student)
    await db.flush()
    record = None
    if with_record:
        record = ExamRecord(
            student_id=student.id,
            exam_id=exam.id,
            start_time=datetime.now() - timedelta(minutes=start_minutes_ago),
            status="ongoing",
        )
        db.add(record)
    question = Question(exam_id=exam.id, type="single", content="1+1=?", answer="A", score=5)
    db.add(question)
    await db.commit()
    if record is not None:
        await db.refresh(record)
    await db.refresh(question)
    return teacher, student, exam, record, question


@pytest.mark.asyncio
async def test_auto_submit_after_deadline(client, db: AsyncSession):
    _, student, exam, record, _ = await _seed(db)
    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(return_value=None)
    redis_mock.delete = AsyncMock(return_value=True)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        resp = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student))
    assert resp.status_code == 200
    assert resp.json()["data"]["status"] == "submitted"
    await db.refresh(record)
    assert record.status == "submitted"


@pytest.mark.asyncio
async def test_auto_submit_merges_autosaved_answers(client, db: AsyncSession):
    _, student, exam, record, question = await _seed(db)
    autosave_payload = json.dumps({str(question.id): "A"})

    async def fake_get(key: str):
        if key == f"exam:autosave:{exam.id}:{student.id}":
            return autosave_payload
        return None

    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(side_effect=fake_get)
    redis_mock.delete = AsyncMock(return_value=True)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        resp = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student))
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["status"] == "submitted"
    assert data["score"] == 5
    await db.refresh(record)
    assert record.score == 5


@pytest.mark.asyncio
async def test_auto_submit_is_idempotent(client, db: AsyncSession):
    _, student, exam, _, _ = await _seed(db)
    redis_mock = AsyncMock()
    redis_mock.get = AsyncMock(return_value=None)
    redis_mock.delete = AsyncMock(return_value=True)
    with patch("app.services.exam_student_service.redis_client", new=redis_mock):
        first = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student))
        second = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student))
    assert first.status_code == 200
    assert second.status_code == 200
    assert first.json()["data"]["status"] == "submitted"
    assert second.json()["data"]["status"] == "submitted"


@pytest.mark.asyncio
async def test_auto_submit_idempotent_when_already_graded(client, db: AsyncSession):
    _, student, exam, record, _ = await _seed(db)
    record.status = "graded"
    record.score = 88
    await db.commit()
    resp = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student))
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["status"] == "graded"
    assert data["score"] == 88


@pytest.mark.asyncio
@pytest.mark.parametrize("visible", [True, False])
async def test_auto_submit_race_with_manual_submit_returns_idempotent_success(
    client, db: AsyncSession, monkeypatch, visible: bool
):
    """并发手动交卷先抢占时，自动交卷应重新读取状态并返回幂等成功而非 400。"""
    _, student, exam, record, _ = await _seed(db)
    if not visible:
        db.add(SystemParam(key="switch.show_objective_score", value="false"))
        await db.commit()

    import app.api.exam_student as exam_student_api

    async def fake_submit(db_arg, exam_id, student_id, submitted_answers=None, force=False):
        # 模拟另一个请求已交卷：状态先落库，本请求的抢占随后失败
        record.status = "submitted"
        record.score = 5
        await db.commit()
        return None, "考试已提交，请勿重复提交"

    monkeypatch.setattr(exam_student_api, "submit_exam", fake_submit)

    resp = await client.post(
        f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student)
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert set(data) == {"record_id", "exam_id", "status", "score"}
    assert data["record_id"] == record.id
    assert data["status"] == "submitted"
    assert data["score"] == (5 if visible else None)


@pytest.mark.asyncio
async def test_auto_submit_without_record_returns_404(client, db: AsyncSession):
    _, student, exam, _, _ = await _seed(db, with_record=False)
    resp = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(student))
    assert resp.status_code == 404
    assert resp.json()["detail"] == "记录不存在"


@pytest.mark.asyncio
async def test_auto_submit_requires_student(client, db: AsyncSession):
    teacher, _, exam, _, _ = await _seed(db)
    resp = await client.post(f"/api/exams/{exam.id}/auto-submit", headers=_auth_header(teacher))
    assert resp.status_code == 403

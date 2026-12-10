"""切屏达上限触发服务端强制交卷（switch 与 events 双通道一致，且不重复交卷）。"""

import json
from datetime import datetime, timedelta
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.main import app
from app.models.course import Course
from app.models.exam import Exam
from app.models.exam_record import ExamRecord
from app.models.monitor_event import MonitorEvent
from app.models.question import Question
from app.models.system_param import SystemParam
from app.models.user import User
from app.services.anti_cheat_service import record_switch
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


class FakeRedis:
    def __init__(self):
        self.counts = {}
        self.values = {}

    async def incr(self, key):
        self.counts[key] = self.counts.get(key, 0) + 1
        return self.counts[key]

    async def ttl(self, key):
        return -1

    async def expire(self, key, seconds):
        return True

    async def get(self, key):
        if key in self.values:
            return self.values[key]
        if key in self.counts:
            return str(self.counts[key])
        return None

    async def delete(self, key):
        self.counts.pop(key, None)
        self.values.pop(key, None)
        return True


async def _seed(
    db: AsyncSession,
    max_switch=2,
    username_prefix="sw",
    start_minutes_ago=5,
    duration=60,
):
    teacher = User(username=f"{username_prefix}_t", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="切屏课", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    exam = Exam(
        course_id=course.id,
        title="切屏考试",
        start_time=datetime.now() - timedelta(minutes=max(10, start_minutes_ago + 5)),
        end_time=datetime.now() + timedelta(minutes=60),
        duration=duration,
        total_score=100,
        pass_score=60,
        status="published",
        max_switch=max_switch,
    )
    db.add(exam)
    await db.flush()
    student = User(username=f"{username_prefix}_s", password_hash="x", role="student", name="S")
    db.add(student)
    await db.flush()
    record = ExamRecord(
        student_id=student.id,
        exam_id=exam.id,
        start_time=datetime.now() - timedelta(minutes=start_minutes_ago),
        status="ongoing",
    )
    db.add(record)
    question = Question(exam_id=exam.id, type="single", content="题", answer="A", score=5)
    db.add(question)
    await db.commit()
    await db.refresh(record)
    await db.refresh(question)
    return exam, student, record, question


@pytest.mark.asyncio
@pytest.mark.parametrize("branch", ["normal", "force", "graded"])
@pytest.mark.parametrize("visible", [True, False])
async def test_switch_score_respects_visibility(
    db: AsyncSession, monkeypatch, branch: str, visible: bool
):
    """切屏通道按 show_objective_score 隐藏 submitted 分数；graded 后恢复公布。"""
    import app.services.anti_cheat_service as anti
    import app.services.exam_student_service as student_svc

    fake = FakeRedis()
    monkeypatch.setattr(anti, "redis_client", fake, raising=False)
    monkeypatch.setattr(student_svc, "redis_client", fake, raising=False)

    prefix = f"vis_{branch}_{'on' if visible else 'off'}"
    exam, student, record, question = await _seed(db, max_switch=1, username_prefix=prefix)
    if not visible:
        db.add(SystemParam(key="switch.show_objective_score", value="false"))
        await db.commit()

    if branch == "normal":
        expected = 30
        record.status = "submitted"
        record.score = expected
        await db.commit()
    elif branch == "graded":
        # 已评分记录即使隐藏开关关闭也必须公布分数（与 _auto_submit_data 一致）
        expected = 88
        record.status = "graded"
        record.score = expected
        await db.commit()
    else:
        expected = 5
        fake.values[f"exam:autosave:{exam.id}:{student.id}"] = json.dumps(
            {str(question.id): "A"}
        )

    data, error = await record_switch(db, exam.id, student.id)
    assert error is None
    if branch == "graded":
        assert data["score"] == expected
    else:
        assert data["score"] == (expected if visible else None)


@pytest.mark.asyncio
async def test_switch_at_limit_forces_submit(db: AsyncSession, monkeypatch):
    import app.services.anti_cheat_service as anti
    import app.services.exam_student_service as student_svc

    fake = FakeRedis()
    monkeypatch.setattr(anti, "redis_client", fake, raising=False)
    monkeypatch.setattr(student_svc, "redis_client", fake, raising=False)

    exam, student, record, _ = await _seed(db, max_switch=2, username_prefix="sw1")
    first, err1 = await record_switch(db, exam.id, student.id)
    assert err1 is None
    assert first["submitted"] is False
    assert first["switch_count"] == 1

    second, err2 = await record_switch(db, exam.id, student.id)
    assert err2 is None
    assert second["submitted"] is True
    assert second["forced_submit"] is True
    assert second["switch_count"] == 2
    assert second["record_id"] == record.id
    await db.refresh(record)
    assert record.status == "submitted"
    assert record.switch_count == 2

    # 已交卷后再次切屏不再累加也不报错
    third, err3 = await record_switch(db, exam.id, student.id)
    assert err3 is None
    assert third["submitted"] is False
    assert third["forced_submit"] is False
    assert third["should_force_submit"] is False
    assert third["switch_count"] == 2
    await db.refresh(record)
    assert record.switch_count == 2


@pytest.mark.asyncio
async def test_switch_event_endpoint_forces_submit(client, db: AsyncSession, monkeypatch):
    import app.services.anti_cheat_service as anti
    import app.services.exam_student_service as student_svc

    fake = FakeRedis()
    monkeypatch.setattr(anti, "redis_client", fake, raising=False)
    monkeypatch.setattr(student_svc, "redis_client", fake, raising=False)

    exam, student, record, _ = await _seed(db, max_switch=1, username_prefix="sw2")
    resp = await client.post(
        f"/api/exams/{exam.id}/events",
        json={"event_type": "switch"},
        headers=_auth_header(student),
    )
    assert resp.status_code == 201
    data = resp.json()["data"]
    assert data["event_type"] == "switch"
    assert data["switch_count"] == 1
    assert data["max_switch"] == 1
    assert data["should_force_submit"] is True
    assert data["submitted"] is True
    assert data["forced_submit"] is True
    assert data["record_id"] == record.id
    await db.refresh(record)
    assert record.status == "submitted"


@pytest.mark.asyncio
async def test_switch_endpoint_forces_submit_and_ignores_post_submit(
    client, db: AsyncSession, monkeypatch
):
    import app.services.anti_cheat_service as anti
    import app.services.exam_student_service as student_svc

    fake = FakeRedis()
    monkeypatch.setattr(anti, "redis_client", fake, raising=False)
    monkeypatch.setattr(student_svc, "redis_client", fake, raising=False)

    exam, student, record, question = await _seed(db, max_switch=2, username_prefix="sw3")
    fake.values[f"exam:autosave:{exam.id}:{student.id}"] = json.dumps({str(question.id): "A"})

    r1 = await client.post(f"/api/exams/{exam.id}/switch", headers=_auth_header(student))
    assert r1.status_code == 200
    d1 = r1.json()["data"]
    assert d1["switch_count"] == 1
    assert d1["submitted"] is False
    assert d1["forced_submit"] is False
    assert d1["should_force_submit"] is False

    r2 = await client.post(f"/api/exams/{exam.id}/switch", headers=_auth_header(student))
    assert r2.status_code == 200
    d2 = r2.json()["data"]
    assert d2["switch_count"] == 2
    assert d2["max_switch"] == 2
    assert d2["should_force_submit"] is True
    assert d2["submitted"] is True
    assert d2["forced_submit"] is True
    assert d2["record_id"] == record.id
    assert d2["score"] == 5

    await db.refresh(record)
    assert record.status == "submitted"
    assert record.score == 5

    # 已交卷/已批改后通过 /switch 再次切屏不再累加计数也不再触发交卷
    r3 = await client.post(f"/api/exams/{exam.id}/switch", headers=_auth_header(student))
    assert r3.status_code == 200
    d3 = r3.json()["data"]
    assert d3["switch_count"] == 2
    assert d3["submitted"] is False
    assert d3["forced_submit"] is False
    assert d3["should_force_submit"] is False
    assert d3["score"] == 5
    assert f"exam:switch:{exam.id}:{student.id}" not in fake.counts


@pytest.mark.asyncio
async def test_switch_event_after_graded_does_not_increment_or_resubmit(
    client, db: AsyncSession, monkeypatch
):
    import app.services.anti_cheat_service as anti
    import app.services.exam_student_service as student_svc

    fake = FakeRedis()
    monkeypatch.setattr(anti, "redis_client", fake, raising=False)
    monkeypatch.setattr(student_svc, "redis_client", fake, raising=False)

    exam, student, record, _ = await _seed(db, max_switch=1, username_prefix="sw4")
    record.status = "graded"
    record.switch_count = 1
    record.score = 88
    await db.commit()

    resp = await client.post(
        f"/api/exams/{exam.id}/events",
        json={"event_type": "switch", "detail": {"source": "late"}},
        headers=_auth_header(student),
    )
    assert resp.status_code == 201
    data = resp.json()["data"]
    assert data["event_type"] == "switch"
    assert data["switch_count"] == 1
    assert data["max_switch"] == 1
    assert data["should_force_submit"] is False
    assert data["submitted"] is False
    assert data["forced_submit"] is False
    assert data["record_id"] == record.id
    assert data["score"] == 88

    await db.refresh(record)
    assert record.status == "graded"
    assert record.switch_count == 1
    assert f"exam:switch:{exam.id}:{student.id}" not in fake.counts


@pytest.mark.asyncio
async def test_switch_cross_channel_count_consistency(client, db: AsyncSession, monkeypatch):
    import app.services.anti_cheat_service as anti
    import app.services.exam_student_service as student_svc

    fake = FakeRedis()
    monkeypatch.setattr(anti, "redis_client", fake, raising=False)
    monkeypatch.setattr(student_svc, "redis_client", fake, raising=False)

    exam, student, record, _ = await _seed(db, max_switch=2, username_prefix="sw5")

    r1 = await client.post(f"/api/exams/{exam.id}/switch", headers=_auth_header(student))
    assert r1.status_code == 200
    assert r1.json()["data"]["switch_count"] == 1
    assert r1.json()["data"]["submitted"] is False

    r2 = await client.post(
        f"/api/exams/{exam.id}/events",
        json={"event_type": "switch"},
        headers=_auth_header(student),
    )
    assert r2.status_code == 201
    d2 = r2.json()["data"]
    assert d2["switch_count"] == 2
    assert d2["should_force_submit"] is True
    assert d2["submitted"] is True
    assert d2["forced_submit"] is True
    await db.refresh(record)
    assert record.status == "submitted"
    assert record.switch_count == 2


@pytest.mark.asyncio
async def test_switch_event_when_force_submit_returns_none_commits_event(
    client, db: AsyncSession, monkeypatch
):
    """并发下 _force_submit 返回 None 时仍须提交并刷新 MonitorEvent，不触发 MissingGreenlet。"""
    import app.services.anti_cheat_service as anti

    fake = FakeRedis()
    monkeypatch.setattr(anti, "redis_client", fake, raising=False)
    monkeypatch.setattr(anti, "_force_submit", AsyncMock(return_value=None))

    exam, student, record, _ = await _seed(db, max_switch=1, username_prefix="sw6")
    resp = await client.post(
        f"/api/exams/{exam.id}/events",
        json={"event_type": "switch"},
        headers=_auth_header(student),
    )
    assert resp.status_code == 201
    data = resp.json()["data"]
    assert data["id"] is not None
    assert data["switch_count"] == 1
    assert data["should_force_submit"] is True
    assert data["submitted"] is False
    assert data["forced_submit"] is False

    await db.refresh(record)
    assert record.switch_count == 1
    events = (
        await db.execute(select(MonitorEvent).where(MonitorEvent.record_id == record.id))
    ).scalars().all()
    assert len(events) == 1


@pytest.mark.asyncio
async def test_switch_event_when_claim_submit_loses_race_preserves_event(
    client, db: AsyncSession, monkeypatch
):
    """submit_exam 抢占失败触发内部 rollback 时，已落库的切屏计数与事件不得丢失或导致 refresh 报错。"""
    import app.services.anti_cheat_service as anti
    import app.services.exam_student_service as student_svc

    fake = FakeRedis()
    monkeypatch.setattr(anti, "redis_client", fake, raising=False)
    monkeypatch.setattr(student_svc, "redis_client", fake, raising=False)
    monkeypatch.setattr(student_svc, "_claim_submit", AsyncMock(return_value=False))

    exam, student, record, _ = await _seed(db, max_switch=1, username_prefix="sw6b")
    resp = await client.post(
        f"/api/exams/{exam.id}/events",
        json={"event_type": "switch"},
        headers=_auth_header(student),
    )
    assert resp.status_code == 201
    data = resp.json()["data"]
    assert data["id"] is not None
    assert data["switch_count"] == 1
    assert data["should_force_submit"] is True
    assert data["submitted"] is False
    assert data["forced_submit"] is False

    await db.refresh(record)
    assert record.switch_count == 1
    events = (
        await db.execute(select(MonitorEvent).where(MonitorEvent.record_id == record.id))
    ).scalars().all()
    assert len(events) == 1


@pytest.mark.asyncio
async def test_switch_at_limit_after_duration_still_force_submits(
    client, db: AsyncSession, monkeypatch
):
    """考试时长已过时达切屏上限仍应强制交卷（force=True 跳过时长校验）。"""
    import app.services.anti_cheat_service as anti
    import app.services.exam_student_service as student_svc

    fake = FakeRedis()
    monkeypatch.setattr(anti, "redis_client", fake, raising=False)
    monkeypatch.setattr(student_svc, "redis_client", fake, raising=False)

    exam, student, record, _ = await _seed(
        db, max_switch=1, username_prefix="sw7", start_minutes_ago=90, duration=60
    )
    resp = await client.post(f"/api/exams/{exam.id}/switch", headers=_auth_header(student))
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["submitted"] is True
    assert data["forced_submit"] is True
    await db.refresh(record)
    assert record.status == "submitted"

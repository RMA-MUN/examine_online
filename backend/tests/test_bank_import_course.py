"""题库导入必须归属学科，且教师不能导入未授权学科。"""

from io import BytesIO

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from openpyxl import Workbook
from sqlalchemy import select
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


def _xlsx_bytes() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.append(["题型", "题干", "选项", "答案", "分值", "解析"])
    ws.append(["单选", "1+1=?", "A.1\nB.2", "B", "5", ""])
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


async def _seed(db: AsyncSession):
    teacher = User(username="bank_t", password_hash="x", role="teacher", name="T")
    db.add(teacher)
    await db.flush()
    course = Course(name="题库课", teacher_id=teacher.id)
    db.add(course)
    await db.flush()
    await assign_subject_to_teacher(db, teacher.id, course.id)
    await db.commit()
    return teacher, course


@pytest.mark.asyncio
async def test_bank_import_writes_course_id(client, db: AsyncSession):
    teacher, course = await _seed(db)
    resp = await client.post(
        "/api/bank/questions/import-file",
        data={"course_id": str(course.id)},
        files={
            "file": (
                "bank.xlsx",
                _xlsx_bytes(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        headers=_auth_header(teacher),
    )
    assert resp.status_code in (200, 201)
    rows = (await db.execute(select(Question).where(Question.is_bank == True))).scalars().all()
    assert rows and all(q.course_id == course.id for q in rows)


@pytest.mark.asyncio
async def test_bank_import_rejects_unauthorized_course(client, db: AsyncSession):
    teacher, _ = await _seed(db)
    other = User(username="bank_t2", password_hash="x", role="teacher", name="T2")
    db.add(other)
    await db.flush()
    other_course = Course(name="别人的课", teacher_id=other.id)
    db.add(other_course)
    await db.commit()
    await db.refresh(other_course)

    resp = await client.post(
        "/api/bank/questions/import-file",
        data={"course_id": str(other_course.id)},
        files={
            "file": (
                "bank.xlsx",
                _xlsx_bytes(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_bank_import_rejects_nonexistent_course(client, db: AsyncSession):
    teacher, _ = await _seed(db)
    resp = await client.post(
        "/api/bank/questions/import-file",
        data={"course_id": "999999"},
        files={
            "file": (
                "bank.xlsx",
                _xlsx_bytes(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 400


@pytest.mark.asyncio
async def test_bank_import_admin_can_import_any_course(client, db: AsyncSession):
    _, course = await _seed(db)
    admin = User(username="bank_admin", password_hash="x", role="admin", name="Admin")
    db.add(admin)
    await db.commit()
    await db.refresh(admin)

    resp = await client.post(
        "/api/bank/questions/import-file",
        data={"course_id": str(course.id)},
        files={
            "file": (
                "bank.xlsx",
                _xlsx_bytes(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        headers=_auth_header(admin),
    )
    assert resp.status_code in (200, 201)
    rows = (await db.execute(select(Question).where(Question.is_bank == True))).scalars().all()
    assert rows and all(q.course_id == course.id for q in rows)

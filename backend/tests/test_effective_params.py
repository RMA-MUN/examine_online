"""系统参数有效值接口测试：8 个白名单 key、旧 key 忽略、未知 key 拒绝。"""

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.main import app
from app.models.system_param import SystemParam
from app.models.user import User
from app.services.system_param_service import ALLOWED_PARAM_KEYS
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


async def _make_user(db: AsyncSession, role: str, username: str) -> User:
    user = User(username=username, password_hash="x", role=role, name=username)
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


@pytest.mark.asyncio
async def test_effective_params_returns_eight_defaults_for_student(client, db: AsyncSession):
    student = await _make_user(db, "student", "param_s")
    resp = await client.get("/api/params/effective", headers=_auth_header(student))
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert set(data) == set(ALLOWED_PARAM_KEYS)
    assert len(data) == 8
    assert data["default.duration"] == "120"
    assert data["switch.show_answer"] == "false"


@pytest.mark.asyncio
async def test_effective_params_ignores_removed_keys(client, db: AsyncSession):
    teacher = await _make_user(db, "teacher", "param_t")
    db.add(SystemParam(key="switch.allow_appeal", value="true"))
    db.add(SystemParam(key="default.grace_seconds", value="30"))
    await db.commit()
    resp = await client.get("/api/params/effective", headers=_auth_header(teacher))
    data = resp.json()["data"]
    assert "switch.allow_appeal" not in data
    assert "default.grace_seconds" not in data
    assert set(data) == set(ALLOWED_PARAM_KEYS)


@pytest.mark.asyncio
async def test_admin_cannot_write_removed_key(client, db: AsyncSession):
    admin = await _make_user(db, "admin", "param_a")
    resp = await client.put(
        "/api/admin/params",
        json={"items": {"switch.allow_appeal": "true"}},
        headers=_auth_header(admin),
    )
    assert resp.status_code == 400

"""课程归属、自动授权与教师权限测试。"""

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.main import app
from app.models.course import Course
from app.models.teacher_subject import TeacherSubject
from app.models.user import User
from app.services.teacher_subject_service import can_teacher_manage_subject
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


async def _make_user(db: AsyncSession, role: str, username: str, name: str | None = None) -> User:
    user = User(username=username, password_hash="x", role=role, name=name or username)
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


@pytest.mark.asyncio
async def test_teacher_create_course_auto_assigns_subject(client, db: AsyncSession):
    teacher = await _make_user(db, "teacher", "course_t1", "张老师")
    resp = await client.post(
        "/api/courses",
        json={"name": "操作系统"},
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    course_id = data["id"]
    assert data["teacher_id"] == teacher.id
    assert data["teacher_name"] == "张老师"
    assert await can_teacher_manage_subject(db, teacher.id, course_id) is True


@pytest.mark.asyncio
async def test_teacher_create_course_ignores_spoofed_teacher_id(client, db: AsyncSession):
    teacher = await _make_user(db, "teacher", "course_t_self", "本人")
    other = await _make_user(db, "teacher", "course_t_other", "他人")
    resp = await client.post(
        "/api/courses",
        json={"name": "编译原理", "teacher_id": other.id},
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 200
    data = resp.json()["data"]
    assert data["teacher_id"] == teacher.id
    assert data["teacher_name"] == "本人"
    assert await can_teacher_manage_subject(db, teacher.id, data["id"]) is True
    assert await can_teacher_manage_subject(db, other.id, data["id"]) is False


@pytest.mark.asyncio
async def test_admin_create_course_requires_teacher_and_assigns(client, db: AsyncSession):
    admin = await _make_user(db, "admin", "course_a1", "管理员")
    teacher = await _make_user(db, "teacher", "course_t2", "李老师")
    student = await _make_user(db, "student", "course_s1", "学生甲")

    missing = await client.post(
        "/api/courses", json={"name": "无归属课程"}, headers=_auth_header(admin)
    )
    assert missing.status_code == 400

    non_teacher = await client.post(
        "/api/courses",
        json={"name": "学生名下课程", "teacher_id": student.id},
        headers=_auth_header(admin),
    )
    assert non_teacher.status_code == 400

    non_existent = await client.post(
        "/api/courses",
        json={"name": "不存在教师课程", "teacher_id": 999999},
        headers=_auth_header(admin),
    )
    assert non_existent.status_code == 400

    resp = await client.post(
        "/api/courses",
        json={"name": "代建课程", "teacher_id": teacher.id},
        headers=_auth_header(admin),
    )
    assert resp.status_code == 200
    course_id = resp.json()["data"]["id"]
    assert await can_teacher_manage_subject(db, teacher.id, course_id) is True
    assert resp.json()["data"]["teacher_name"] == teacher.name


@pytest.mark.asyncio
async def test_teacher_cannot_update_or_delete_others_course(client, db: AsyncSession):
    teacher = await _make_user(db, "teacher", "course_t3")
    other = await _make_user(db, "teacher", "course_t4")
    course = Course(name="别人的课", teacher_id=other.id)
    db.add(course)
    await db.commit()
    await db.refresh(course)

    resp = await client.put(
        f"/api/courses/{course.id}",
        json={"name": "改名"},
        headers=_auth_header(teacher),
    )
    assert resp.status_code == 403

    del_resp = await client.delete(
        f"/api/courses/{course.id}", headers=_auth_header(teacher)
    )
    assert del_resp.status_code == 403


@pytest.mark.asyncio
async def test_teacher_sees_authorized_and_owned_courses_without_duplicates(client, db: AsyncSession):
    teacher = await _make_user(db, "teacher", "course_t5", "王老师")
    owner = await _make_user(db, "teacher", "course_t6", "赵老师")

    own_course = Course(name="自有课程", teacher_id=teacher.id)
    auth_course = Course(name="被授权课程", teacher_id=owner.id)
    other_course = Course(name="无关课程", teacher_id=owner.id)
    db.add_all([own_course, auth_course, other_course])
    await db.commit()
    await db.refresh(own_course)
    await db.refresh(auth_course)

    # 同时存在自有 + TeacherSubject 记录，也不应重复返回
    db.add_all([
        TeacherSubject(teacher_id=teacher.id, subject_id=own_course.id),
        TeacherSubject(teacher_id=teacher.id, subject_id=auth_course.id),
    ])
    await db.commit()

    resp = await client.get("/api/courses", headers=_auth_header(teacher))
    assert resp.status_code == 200
    items = resp.json()["data"]["items"]
    names = [item["name"] for item in items]
    assert sorted(names) == ["自有课程", "被授权课程"]
    assert resp.json()["data"]["total"] == 2
    by_name = {item["name"]: item for item in items}
    assert by_name["自有课程"]["teacher_name"] == "王老师"
    assert by_name["被授权课程"]["teacher_name"] == "赵老师"


@pytest.mark.asyncio
async def test_authorized_teacher_can_update_detail_and_delete_course(client, db: AsyncSession):
    owner = await _make_user(db, "teacher", "course_owner", "陈老师")
    helper = await _make_user(db, "teacher", "course_helper", "周老师")

    create_resp = await client.post(
        "/api/courses",
        json={"name": "计算机网络", "description": "初始描述"},
        headers=_auth_header(owner),
    )
    assert create_resp.status_code == 200
    course_id = create_resp.json()["data"]["id"]

    # 详情接口回填 teacher_name
    detail_resp = await client.get(
        f"/api/courses/{course_id}", headers=_auth_header(helper)
    )
    assert detail_resp.status_code == 200
    assert detail_resp.json()["data"]["teacher_name"] == "陈老师"

    # 授权给 helper
    db.add(TeacherSubject(teacher_id=helper.id, subject_id=course_id))
    await db.commit()

    # 被授权教师可更新，且返回原归属教师名
    update_resp = await client.put(
        f"/api/courses/{course_id}",
        json={"name": "计算机网络（进阶）"},
        headers=_auth_header(helper),
    )
    assert update_resp.status_code == 200
    assert update_resp.json()["data"]["name"] == "计算机网络（进阶）"
    assert update_resp.json()["data"]["teacher_name"] == "陈老师"

    # 被授权教师可删除（验证存在 TeacherSubject 时删除不报约束错误）
    delete_resp = await client.delete(
        f"/api/courses/{course_id}", headers=_auth_header(helper)
    )
    assert delete_resp.status_code == 200

    # 不存在课程返回 404
    missing_put = await client.put(
        f"/api/courses/{course_id}",
        json={"name": "不存在"},
        headers=_auth_header(owner),
    )
    assert missing_put.status_code == 404


@pytest.mark.asyncio
async def test_admin_can_list_all_and_manage_any_course(client, db: AsyncSession):
    admin = await _make_user(db, "admin", "course_admin2", "超管")
    t1 = await _make_user(db, "teacher", "course_t7", "教师A")
    t2 = await _make_user(db, "teacher", "course_t8", "教师B")
    c1 = Course(name="课程一", teacher_id=t1.id)
    c2 = Course(name="课程二", teacher_id=t2.id)
    db.add_all([c1, c2])
    await db.commit()
    await db.refresh(c1)
    await db.refresh(c2)

    list_resp = await client.get("/api/courses", headers=_auth_header(admin))
    assert list_resp.status_code == 200
    items = list_resp.json()["data"]["items"]
    assert list_resp.json()["data"]["total"] == 2
    assert [i["teacher_name"] for i in items] == ["教师A", "教师B"]

    upd = await client.put(
        f"/api/courses/{c1.id}",
        json={"description": "管理员修改"},
        headers=_auth_header(admin),
    )
    assert upd.status_code == 200
    assert upd.json()["data"]["teacher_name"] == "教师A"

    dele = await client.delete(f"/api/courses/{c2.id}", headers=_auth_header(admin))
    assert dele.status_code == 200

"""课程管理接口：负责课程的查询、创建、修改与删除；课程查询对所有登录用户开放，增删改仅教师/管理员可操作。"""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.database import get_db
from app.schemas.course import CourseCreate, CourseUpdate, CourseResponse
from app.services.course_service import get_courses, get_course, create_course, update_course, delete_course
from app.services.teacher_subject_service import can_teacher_manage_subject
from app.utils.deps import get_current_user, require_role
from app.utils.response import success_response, paginated_response
from app.models.course import Course
from app.models.user import User

router = APIRouter(prefix="/api/courses", tags=["课程管理"])


async def _names_by_teacher(db: AsyncSession, courses: list[Course]) -> dict[int, str]:
    """批量查询课程归属教师姓名，避免列表序列化 N+1 查询。"""
    ids = {c.teacher_id for c in courses if c.teacher_id is not None}
    if not ids:
        return {}
    users = (await db.execute(select(User).where(User.id.in_(ids)))).scalars().all()
    return {u.id: u.name for u in users}


def _serialize_course(course: Course, names: dict[int, str]) -> dict:
    """将课程 ORM 对象序列化为响应字典并回填归属教师姓名。"""
    payload = CourseResponse.model_validate(course).model_dump()
    payload["teacher_name"] = names.get(course.teacher_id)
    return payload


async def _ensure_course_access(
    db: AsyncSession, current_user: User, course_id: int
) -> Course:
    """校验课程存在性及教师管理权限（归属本人或被授权），管理员不受限。"""
    course = await get_course(db, course_id)
    if not course:
        raise HTTPException(status_code=404, detail="课程不存在")
    if current_user.role == "teacher":
        allowed = (
            course.teacher_id == current_user.id
            or await can_teacher_manage_subject(db, current_user.id, course_id)
        )
        if not allowed:
            raise HTTPException(status_code=403, detail="无权管理该课程")
    return course


@router.get("")
async def list_courses(
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """分页获取课程列表，所有已登录用户均可调用；教师仅返回自己创建或被授权的课程。"""
    courses, total = await get_courses(
        db, current_user.id if current_user.role == "teacher" else None, page, page_size
    )
    names = await _names_by_teacher(db, courses)
    courses_data = [_serialize_course(c, names) for c in courses]
    return paginated_response(courses_data, total, page, page_size)

@router.post("")
async def create_new_course(
    course_data: CourseCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"]))
):
    """创建新课程，仅教师/管理员可调用；管理员须指定归属教师。"""
    if current_user.role == "admin":
        if course_data.teacher_id is None:
            raise HTTPException(status_code=400, detail="请选择归属教师")
        owner = await db.get(User, course_data.teacher_id)
        if owner is None or owner.role != "teacher":
            raise HTTPException(status_code=400, detail="归属教师不存在或不是教师角色")
    else:
        owner = current_user
    owner_id = owner.id
    owner_name = owner.name
    course = await create_course(db, course_data.model_dump(), owner_id)
    return success_response(data=_serialize_course(course, {owner_id: owner_name}))

@router.get("/{course_id}")
async def get_course_detail(
    course_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """获取指定课程的详细信息，所有已登录用户均可调用。"""
    course = await get_course(db, course_id)
    if not course:
        raise HTTPException(status_code=404, detail="课程不存在")
    names = await _names_by_teacher(db, [course])
    return success_response(data=_serialize_course(course, names))

@router.put("/{course_id}")
async def update_course_info(
    course_id: int,
    course_data: CourseUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"]))
):
    """修改指定课程的信息，仅教师/管理员可调用；教师需为归属或被授权教师。"""
    await _ensure_course_access(db, current_user, course_id)
    course = await update_course(db, course_id, course_data.model_dump(exclude_unset=True))
    if not course:
        raise HTTPException(status_code=404, detail="课程不存在")
    names = await _names_by_teacher(db, [course])
    return success_response(data=_serialize_course(course, names))

@router.delete("/{course_id}")
async def delete_course_info(
    course_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role(["teacher", "admin"]))
):
    """删除指定课程，仅教师/管理员可调用；教师需为归属或被授权教师。"""
    await _ensure_course_access(db, current_user, course_id)
    success = await delete_course(db, course_id)
    if not success:
        raise HTTPException(status_code=404, detail="课程不存在")
    return success_response(message="删除成功")

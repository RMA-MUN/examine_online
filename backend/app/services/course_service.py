"""课程管理服务：课程的增删改查与分页列表，课程归属创建或被授权教师。"""

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import delete, func, or_, select
from app.models.course import Course
from app.models.exam import Exam
from app.models.teacher_subject import TeacherSubject

async def get_courses(db: AsyncSession, teacher_id: int = None, page: int = 1, page_size: int = 10):
    """分页查询课程；教师返回自己创建或被授权的课程，管理员返回全部。

    :return: 元组 (当前页课程列表, 总记录数)
    """
    query = select(Course)
    if teacher_id is not None:
        authorized = select(TeacherSubject.subject_id).where(
            TeacherSubject.teacher_id == teacher_id
        )
        query = query.where(
            or_(Course.teacher_id == teacher_id, Course.id.in_(authorized))
        )
    count_query = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_query)).scalar_one()
    result = await db.execute(
        query.order_by(Course.id).offset((page - 1) * page_size).limit(page_size)
    )
    return result.scalars().all(), total

async def get_course(db: AsyncSession, course_id: int):
    """按 ID 查询课程，不存在时返回 None。"""
    result = await db.execute(select(Course).where(Course.id == course_id))
    return result.scalar_one_or_none()

async def create_course(db: AsyncSession, course_data: dict, teacher_id: int):
    """创建课程并写入教师学科授权，保证创建者立即具备管理权限。"""
    course = Course(
        name=course_data["name"],
        description=course_data.get("description"),
        teacher_id=teacher_id
    )
    db.add(course)
    # flush 先拿到 course.id，保证课程与默认授权在同一事务内原子落库
    await db.flush()

    existing = await db.execute(
        select(TeacherSubject).where(
            TeacherSubject.teacher_id == teacher_id,
            TeacherSubject.subject_id == course.id,
        )
    )
    if existing.scalar_one_or_none() is None:
        db.add(TeacherSubject(teacher_id=teacher_id, subject_id=course.id))
    await db.commit()
    await db.refresh(course)
    return course

async def update_course(db: AsyncSession, course_id: int, course_data: dict):
    """更新课程信息，值为 None 的字段不修改。

    :return: 更新后的课程对象；课程不存在时返回 None
    """
    course = await get_course(db, course_id)
    if not course:
        return None
    for key, value in course_data.items():
        if value is not None:
            setattr(course, key, value)
    await db.commit()
    await db.refresh(course)
    return course

async def delete_course(db: AsyncSession, course_id: int):
    """删除课程，先清理教师学科授权记录以避免 ORM backref 置空外键约束冲突。

    :return: 删除成功返回 True，课程不存在返回 False；课程下仍有考试时抛 409
    """
    course = await get_course(db, course_id)
    if not course:
        return False
    exam_count = (
        await db.execute(
            select(func.count()).select_from(Exam).where(Exam.course_id == course_id)
        )
    ).scalar_one()
    # exams.course_id 非空且无级联，先拦下有考试的课程，避免 IntegrityError 变成 500
    if exam_count:
        raise HTTPException(status_code=409, detail="该课程下仍有考试，无法删除")
    await db.execute(delete(TeacherSubject).where(TeacherSubject.subject_id == course_id))
    # 清理当前会话中可能已加载的 teacher_subjects 反向引用集合，避免 db.delete 尝试将 subject_id 置为 NULL
    db.expire(course)
    await db.delete(course)
    await db.commit()
    return True

"""系统参数服务：KV 读写，白名单校验 key。"""

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.models.system_param import SystemParam

ALLOWED_PARAM_KEYS = frozenset({
    "default.duration",
    "default.pass_score",
    "default.save_interval",
    "default.max_switch",
    "switch.show_objective_score",
    "switch.show_answer",
    "switch.auto_objective",
    "switch.ai_assist",
})

# 出厂默认值：与前端管理页表单初值保持一致，「恢复默认」以此为唯一契约来源
DEFAULT_PARAMS: dict[str, str] = {
    "default.duration": "120",
    "default.pass_score": "60",
    "default.save_interval": "15",
    "default.max_switch": "3",
    "switch.show_objective_score": "true",
    "switch.show_answer": "false",
    "switch.auto_objective": "true",
    "switch.ai_assist": "true",
}


async def get_all_params(db: AsyncSession) -> dict[str, str]:
    """返回白名单内参数的最终值：库中值优先，缺失补默认值。"""
    result = await db.execute(
        select(SystemParam).where(SystemParam.key.in_(ALLOWED_PARAM_KEYS))
    )
    stored = {p.key: p.value for p in result.scalars().all()}
    return {key: stored.get(key, DEFAULT_PARAMS[key]) for key in ALLOWED_PARAM_KEYS}


async def upsert_params(db: AsyncSession, items: dict[str, str], updated_by: int) -> dict[str, str]:
    """批量更新参数；未知 key 直接 400。"""
    for k in items:
        if k not in ALLOWED_PARAM_KEYS:
            raise HTTPException(status_code=400, detail=f"未知参数: {k}")
    for k, v in items.items():
        param = await db.get(SystemParam, k)
        if param is None:
            db.add(SystemParam(key=k, value=str(v), updated_by=updated_by))
        else:
            param.value = str(v)
            param.updated_by = updated_by
    await db.commit()
    return await get_all_params(db)

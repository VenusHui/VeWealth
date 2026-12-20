"""
预警路由：历史记录 + 条件规则 CRUD。
"""

from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_active_user
from app.models.user import User
from app.models.alert_history import AlertHistory
from app.models.alert_rule import AlertRule
from app.services.study_specs import GMM_DEFAULT_THRESHOLD
from app.schemas.alert import (
    AlertHistoryResponse,
    AlertRuleCreateRequest,
    AlertRuleDeleteResponse,
    AlertRuleItem,
    AlertRuleListResponse,
    AlertRuleResponse,
    AlertRuleUpdateRequest,
)

router = APIRouter(prefix="/alerts", tags=["预警"])


@router.get("/rules", response_model=AlertRuleListResponse)
def list_alert_rules(
    symbol: Optional[str] = Query(None, description="按股票代码过滤"),
    enabled: Optional[bool] = Query(None, description="按启用状态过滤"),
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """获取当前用户的预警规则列表。"""
    query = db.query(AlertRule).filter(AlertRule.user_id == current_user.id)
    if symbol:
        query = query.filter(AlertRule.stock_code == symbol)
    if enabled is not None:
        query = query.filter(AlertRule.enabled.is_(enabled))
    items = query.order_by(AlertRule.created_at.desc()).all()
    return AlertRuleListResponse(success=True, data=items, total=len(items))


@router.post(
    "/rules",
    response_model=AlertRuleResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_alert_rule(
    request: AlertRuleCreateRequest,
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """创建条件预警规则。"""
    rule = AlertRule(
        user_id=current_user.id,
        stock_code=request.stock_code,
        stock_name=request.stock_name,
        condition=request.condition,
        threshold=request.threshold,
        timeframe=request.timeframe,
        enabled=request.enabled,
        note=request.note,
    )
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return AlertRuleResponse(success=True, data=rule)


@router.put("/rules/{rule_id}", response_model=AlertRuleResponse)
def update_alert_rule(
    rule_id: int,
    request: AlertRuleUpdateRequest,
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """更新条件预警规则。"""
    rule = (
        db.query(AlertRule)
        .filter(AlertRule.id == rule_id, AlertRule.user_id == current_user.id)
        .first()
    )
    if not rule:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="预警规则不存在"
        )
    next_condition = request.condition or rule.condition
    condition_changed = next_condition != rule.condition
    threshold_kind_changed = condition_changed and (
        (next_condition in ("price_above", "price_below"))
        != (rule.condition in ("price_above", "price_below"))
    )
    threshold_given = request.threshold is not None

    if next_condition in ("price_above", "price_below"):
        if threshold_kind_changed and not threshold_given:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="切换为价格条件时必须同时提供大于 0 的 threshold",
            )
        next_threshold = request.threshold if threshold_given else rule.threshold
        if next_threshold is None or next_threshold <= 0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="价格条件必须提供大于 0 的 threshold",
            )
    else:
        if threshold_given:
            next_threshold = request.threshold
        elif threshold_kind_changed or rule.threshold is None:
            next_threshold = GMM_DEFAULT_THRESHOLD
        else:
            next_threshold = rule.threshold
        if next_threshold is None or not 0 < next_threshold <= 1:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="GMM 条件 threshold 必须在 (0, 1] 之间",
            )

    if request.stock_name is not None:
        rule.stock_name = request.stock_name
    if request.condition is not None:
        rule.condition = request.condition
    rule.threshold = next_threshold
    if request.timeframe is not None:
        rule.timeframe = request.timeframe
    if request.enabled is not None:
        rule.enabled = request.enabled
    if request.note is not None:
        rule.note = request.note
    db.commit()
    db.refresh(rule)
    return AlertRuleResponse(success=True, data=rule)


@router.delete("/rules/{rule_id}", response_model=AlertRuleDeleteResponse)
def delete_alert_rule(
    rule_id: int,
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """删除条件预警规则。"""
    rule = (
        db.query(AlertRule)
        .filter(AlertRule.id == rule_id, AlertRule.user_id == current_user.id)
        .first()
    )
    if not rule:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="预警规则不存在"
        )
    db.delete(rule)
    db.commit()
    return AlertRuleDeleteResponse(success=True, message="删除成功")


@router.get("", response_model=AlertHistoryResponse)
def get_alert_history(
    limit: int = Query(20, ge=1, le=200, description="每页条数"),
    offset: int = Query(0, ge=0, description="偏移量"),
    direction: Optional[str] = Query(None, description="按方向筛选: buy / sell"),
    current_user: User = Depends(get_current_active_user),
    db: Session = Depends(get_db),
):
    """获取当前用户的预警历史记录（按时间倒序）。"""
    query = db.query(AlertHistory).filter(AlertHistory.user_id == current_user.id)
    if direction and direction in ("buy", "sell"):
        query = query.filter(AlertHistory.alert_direction == direction)
    query = query.order_by(AlertHistory.created_at.desc())
    total = query.count()
    items = query.offset(offset).limit(limit).all()

    return AlertHistoryResponse(success=True, data=items, total=total)

"""TradingView 风格重构的后端回归测试。

覆盖：指标注册表接口、实时行情 SSE 生成器、条件预警规则 CRUD 与服务端评估、
自选分组字段透传。
"""

from __future__ import annotations

import asyncio
from datetime import datetime
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base
from app.models.alert_history import AlertHistory
from app.models.alert_rule import AlertRule
from app.models.stock_data import StockMinuteData
from app.models.user import User
from app.models.watchlist import WatchList
from app.services import alert_service as alert_module
from app.services import quote_stream
from app.services.alert_service import AlertService


def _memory_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(
        engine,
        tables=[
            User.__table__,
            WatchList.__table__,
            StockMinuteData.__table__,
            AlertHistory.__table__,
            AlertRule.__table__,
        ],
    )
    return engine, sessionmaker(bind=engine)


def test_studies_endpoint_returns_registry(client):
    resp = client.get("/api/stock/studies")
    assert resp.status_code == 200
    payload = resp.json()
    assert payload["success"] is True
    assert payload["gmm_threshold_default"] == 0.7
    ids = {item["id"] for item in payload["studies"]}
    assert {"ma", "vwap", "volume_profile", "gmm", "cyq"} <= ids


def test_quote_stream_emits_changed_quotes():
    async def _run():
        events = []
        with patch.object(
            quote_stream,
            "tencent_quote",
            return_value={"000001": {"price": 12.5}},
        ):
            async for chunk in quote_stream.iter_quote_events(
                ["000001"], interval_seconds=0.05, max_events=1
            ):
                events.append(chunk)
        return events

    events = asyncio.run(_run())
    assert len(events) == 1
    assert events[0].startswith("event: quotes\ndata: ")
    assert '"000001"' in events[0]


def test_alert_rule_crud_and_validation(make_client):
    engine, Session = _memory_db()
    try:

        def db_override():
            db = Session()
            try:
                yield db
            finally:
                db.close()

        client = make_client(db_override=db_override)
        body = {
            "stock_code": "600519",
            "stock_name": "贵州茅台",
            "condition": "price_above",
            "threshold": 1500,
            "timeframe": "1min",
            "enabled": True,
            "note": "突破提醒",
        }
        created = client.post("/api/alerts/rules", json=body)
        assert created.status_code == 201, created.text
        rule = created.json()["data"]
        assert rule["condition"] == "price_above"
        assert rule["threshold"] == 1500

        invalid = client.post(
            "/api/alerts/rules",
            json={
                "stock_code": "600519",
                "condition": "price_above",
                "threshold": None,
            },
        )
        assert invalid.status_code == 422

        listed = client.get("/api/alerts/rules?symbol=600519")
        assert listed.status_code == 200
        assert listed.json()["total"] == 1

        updated = client.put(
            f"/api/alerts/rules/{rule['id']}",
            json={"enabled": False, "threshold": 1600},
        )
        assert updated.status_code == 200
        assert updated.json()["data"]["enabled"] is False
        assert updated.json()["data"]["threshold"] == 1600

        deleted = client.delete(f"/api/alerts/rules/{rule['id']}")
        assert deleted.status_code == 200
        assert client.get("/api/alerts/rules").json()["total"] == 0
    finally:
        engine.dispose()


def test_alert_rule_evaluation_records_history():
    engine, Session = _memory_db()
    db = Session()
    try:
        now = datetime.utcnow()
        db.add(
            User(
                id=1,
                username="u1",
                hashed_password="x",
                is_active=True,
                alert_threshold=0.7,
                created_at=now,
                updated_at=now,
            )
        )
        db.add(
            AlertRule(
                id=1,
                user_id=1,
                stock_code="000001",
                stock_name="平安银行",
                condition="price_above",
                threshold=10.0,
                timeframe="1min",
                enabled=True,
                created_at=now,
                updated_at=now,
            )
        )
        db.commit()
        alert_module._fit_cache.clear()

        with patch.object(
            alert_module,
            "tencent_quote",
            return_value={"000001": {"price": 11.0, "change_pct": 2.5}},
        ):
            results = AlertService(db).check_all_alerts()

        assert results["total_checks"] == 1
        assert results["alerts_triggered"] == 1
        history = db.query(AlertHistory).all()
        assert len(history) == 1
        assert history[0].stock_code == "000001"
        assert history[0].alert_direction == "sell"
        rule = db.query(AlertRule).one()
        assert rule.last_triggered_at is not None
    finally:
        db.close()
        engine.dispose()


def test_watchlist_group_create_update_and_clear(make_client):
    from app.routers import watchlist as watchlist_router

    engine, Session = _memory_db()
    try:

        def db_override():
            db = Session()
            try:
                yield db
            finally:
                db.close()

        client = make_client(db_override=db_override)
        with patch.object(
            watchlist_router,
            "tencent_quote",
            return_value={"000001": {"price": 10.0, "change_pct": 1.0}},
        ):
            created = client.post(
                "/api/watchlist",
                json={
                    "stock_code": "000001",
                    "stock_name": "平安银行",
                    "group_name": "核心持仓",
                    "alert_enabled": False,
                },
            )
            assert created.status_code == 200, created.text
            item = created.json()["data"]
            assert item["group_name"] == "核心持仓"

            listed = client.get("/api/watchlist")
            assert listed.status_code == 200, listed.text
            assert listed.json()["data"][0]["sparkline"] == []

            updated = client.put(
                f"/api/watchlist/{item['id']}", json={"group_name": None}
            )
            assert updated.status_code == 200
            assert updated.json()["data"]["group_name"] is None
    finally:
        engine.dispose()


def test_alert_rule_condition_switch_validates_or_resets_threshold(make_client):
    engine, Session = _memory_db()
    try:

        def db_override():
            db = Session()
            try:
                yield db
            finally:
                db.close()

        client = make_client(db_override=db_override)
        created = client.post(
            "/api/alerts/rules",
            json={
                "stock_code": "600519",
                "condition": "gmm_sell",
                "timeframe": "5min",
            },
        )
        assert created.status_code == 201, created.text
        rule = created.json()["data"]
        assert rule["threshold"] == 0.7

        # gmm -> price without threshold must be rejected instead of reusing 0.7
        rejected = client.put(
            f"/api/alerts/rules/{rule['id']}",
            json={"condition": "price_above"},
        )
        assert rejected.status_code == 422

        switched = client.put(
            f"/api/alerts/rules/{rule['id']}",
            json={"condition": "price_above", "threshold": 1500},
        )
        assert switched.status_code == 200
        assert switched.json()["data"]["threshold"] == 1500

        # price -> gmm without threshold resets to GMM default
        reset = client.put(
            f"/api/alerts/rules/{rule['id']}",
            json={"condition": "gmm_buy"},
        )
        assert reset.status_code == 200
        assert reset.json()["data"]["threshold"] == 0.7

        invalid_timeframe = client.put(
            f"/api/alerts/rules/{rule['id']}",
            json={"timeframe": "weekly"},
        )
        assert invalid_timeframe.status_code == 422
    finally:
        engine.dispose()

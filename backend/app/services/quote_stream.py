"""实时行情推送（SSE）辅助生成器。

TradingView 风格的订阅模型：服务端按固定间隔批量拉取行情，仅在内容变化时推送，
降低前端轮询压力。生成器与 FastAPI 路由解耦，便于单元测试。
"""

from __future__ import annotations

import asyncio
import json
import time
from typing import AsyncIterator, List, Optional

from app.providers.astock_data import tencent_quote


async def iter_quote_events(
    codes: List[str],
    interval_seconds: float = 3.0,
    max_events: Optional[int] = None,
) -> AsyncIterator[str]:
    """持续产出 SSE 文本事件；``max_events`` 用于测试时限制事件数量。"""
    normalized = [str(c).strip() for c in codes if str(c).strip()]
    if not normalized:
        payload = json.dumps(
            {"success": True, "quotes": {}, "ts": time.time()}, ensure_ascii=False
        )
        yield f"event: quotes\ndata: {payload}\n\n"
        return

    last_payload: Optional[str] = None
    emitted = 0
    while True:
        try:
            quotes = await asyncio.to_thread(tencent_quote, normalized)
        except Exception:
            quotes = {}
        payload_quotes = json.dumps(quotes, ensure_ascii=False, sort_keys=True)
        if payload_quotes != last_payload:
            last_payload = payload_quotes
            payload = json.dumps(
                {"success": True, "quotes": quotes, "ts": time.time()},
                ensure_ascii=False,
            )
            yield f"event: quotes\ndata: {payload}\n\n"
            emitted += 1
            if max_events is not None and emitted >= max_events:
                return
        await asyncio.sleep(max(0.05, interval_seconds))

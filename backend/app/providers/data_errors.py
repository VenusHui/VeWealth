"""统一的数据源错误分类。

把「该数据源回答了什么」和「接下来路由怎么走」绑定成同一个类型：

- ``NO_DATA``：源明确回答本次请求没有数据（停牌、未上市、区间外等），本身是关于市场的
  结论，不是源故障；
- ``INVALID``：请求本身不合法（代码/日期/参数需要修改），换源也没有意义；
- ``UNSUPPORTED``：该源不覆盖这个能力/周期/标的，可以换下一个源；
- ``NOT_CONFIGURED``：未启用、缺凭证或依赖未安装，可以换下一个源（无需先发请求）；
- ``UNAVAILABLE``：网络、上游、解析、镜像抖动等源侧失败，可以换下一个源；
- ``RATE_LIMITED``：限流，可以换源；重试同一源前应按退避等待；
- ``QUOTA``：配额耗尽，换源；
- ``REJECTED``：凭证被拒绝或无权限，换源。

与 TradingAgents（TauricResearch）的数据层契约同构：**源故障绝不伪装成市场没有数据，
市场没有数据也不触发无意义的回退**；只有 ``FALLBACK_KINDS``（以及路由能力显式允许时的
``NO_DATA``）才继续沿路由表往后走。A 股各源覆盖范围不同（北交所、新股、长历史等），
是否需要「单源 NO_DATA 仍继续回退」由 :mod:`app.providers.routing` 按能力声明。
"""

from __future__ import annotations

import json
import socket
import urllib.error
from enum import Enum
from typing import Any, Optional


class DataErrorKind(str, Enum):
    """数据源失败的分类，取值与路由裁决一一对应。"""

    NO_DATA = "no_data"
    INVALID = "invalid"
    UNSUPPORTED = "unsupported"
    NOT_CONFIGURED = "not_configured"
    UNAVAILABLE = "unavailable"
    RATE_LIMITED = "rate_limited"
    QUOTA = "quota"
    REJECTED = "rejected"


#: 允许直接换下一个数据源的失败类型（NO_DATA / INVALID 默认终止链路）。
FALLBACK_KINDS: frozenset[DataErrorKind] = frozenset(
    {
        DataErrorKind.UNSUPPORTED,
        DataErrorKind.NOT_CONFIGURED,
        DataErrorKind.UNAVAILABLE,
        DataErrorKind.RATE_LIMITED,
        DataErrorKind.QUOTA,
        DataErrorKind.REJECTED,
    }
)

#: 换下一个源之前，值得对同一个源重试的类型。
RETRYABLE_KINDS: frozenset[DataErrorKind] = frozenset(
    {
        DataErrorKind.UNAVAILABLE,
        DataErrorKind.RATE_LIMITED,
    }
)

#: 默认终止链路、不继续回退的类型。
STOP_KINDS: frozenset[DataErrorKind] = frozenset(
    {
        DataErrorKind.NO_DATA,
        DataErrorKind.INVALID,
    }
)


def normalize_kind(kind: DataErrorKind | str) -> DataErrorKind:
    """把枚举值/字符串归一化为 :class:`DataErrorKind`；未知值按源不可用处理。"""
    if isinstance(kind, DataErrorKind):
        return kind
    try:
        return DataErrorKind(str(kind))
    except ValueError:
        return DataErrorKind.UNAVAILABLE


def is_fallback_kind(kind: DataErrorKind | str) -> bool:
    """该失败类型是否允许换下一个数据源。"""
    return normalize_kind(kind) in FALLBACK_KINDS


def is_retryable(kind: DataErrorKind | str) -> bool:
    """该失败类型是否值得对同一个源重试。"""
    return normalize_kind(kind) in RETRYABLE_KINDS


def classify_http_status(
    status: int,
    message: str = "",
    *,
    source: str = "",
    context: str = "",
) -> "DataError":
    """把 HTTP 状态码映射为 :class:`DataError`。"""
    if status == 429:
        kind = DataErrorKind.RATE_LIMITED
    elif status in (401, 403):
        kind = DataErrorKind.REJECTED
    elif status == 404:
        kind = DataErrorKind.UNSUPPORTED
    elif status == 400:
        kind = DataErrorKind.INVALID
    else:
        kind = DataErrorKind.UNAVAILABLE
    detail = f"HTTP {status}"
    if message:
        detail = f"{detail}: {message}"
    details: dict[str, Any] = {"status": status}
    if context:
        details["context"] = context
    return DataError(kind, detail, source=source, details=details)


class DataError(Exception):
    """带分类、来源与上下文的数据源错误。"""

    def __init__(
        self,
        kind: DataErrorKind | str,
        message: str,
        *,
        source: str = "",
        details: Optional[dict[str, Any]] = None,
    ) -> None:
        super().__init__(message)
        self.kind = normalize_kind(kind)
        self.message = str(message)
        self.source = source or ""
        self.details = dict(details or {})

    def with_source(self, source: str) -> "DataError":
        """补齐来源（已有来源时保持不变），供路由层归属失败。"""
        if self.source or not source:
            return self
        return DataError(self.kind, self.message, source=source, details=self.details)

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "source": self.source,
            "kind": self.kind.value,
            "message": self.message,
        }
        if self.details:
            out["details"] = dict(self.details)
        return out


def classify_exception(
    error: BaseException,
    *,
    source: str = "",
    context: str = "",
) -> DataError:
    """把任意异常尽量归类为 :class:`DataError`（无法细分时按 ``UNAVAILABLE``）。"""
    if isinstance(error, DataError):
        err = error
        if context and "context" not in err.details:
            details = dict(err.details)
            details["context"] = context
            err = DataError(err.kind, err.message, source=err.source, details=details)
        return err.with_source(source)

    details: dict[str, Any] = {"error_type": type(error).__name__}
    if context:
        details["context"] = context

    if isinstance(error, urllib.error.HTTPError):
        reason = str(getattr(error, "reason", "") or error)
        if context:
            details["context"] = context
        err = classify_http_status(
            int(getattr(error, "code", 0) or 0),
            reason,
            source=source,
            context=context,
        )
        err.details.setdefault("error_type", "HTTPError")
        return err

    if isinstance(error, urllib.error.URLError):
        reason = getattr(error, "reason", None)
        message = str(reason if reason is not None else error)
        details["reason_type"] = type(reason).__name__ if reason is not None else ""
        return DataError(
            DataErrorKind.UNAVAILABLE,
            message or "网络请求失败",
            source=source,
            details=details,
        )

    if isinstance(error, (TimeoutError, socket.timeout)):
        return DataError(
            DataErrorKind.UNAVAILABLE,
            str(error) or "请求超时",
            source=source,
            details=details,
        )

    if isinstance(error, ConnectionError):
        return DataError(
            DataErrorKind.UNAVAILABLE,
            str(error) or "连接失败",
            source=source,
            details=details,
        )

    if isinstance(error, json.JSONDecodeError):
        return DataError(
            DataErrorKind.UNAVAILABLE,
            f"响应解析失败: {error}",
            source=source,
            details=details,
        )

    return DataError(
        DataErrorKind.UNAVAILABLE,
        str(error) or type(error).__name__,
        source=source,
        details=details,
    )

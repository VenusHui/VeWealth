"""数据源能力路由。

一张 ``ROUTES`` 表声明每项能力的数据源优先级；每个数据源只实现自己的取数尝试
（成功返回值，或抛出 :class:`~app.providers.data_errors.DataError`）。``route`` 统一负责：

- 按路由表顺序尝试，记录每个失败源的分类、消息与细节；
- 只对可回退类型继续；``INVALID`` 立即终止；``NO_DATA`` 是否继续由能力策略决定；
- 跳过不适用/未配置的源，把回退事件写入 ``source_monitor``（observable）；
- 返回带 ``source / failures / notes / kind`` 的 ``RoutedResult``，调用方不需要自己拼装
  「为什么没有数据」。

A 股策略说明：``DAILY`` / ``MINUTE`` / ``CYQ`` 允许「单源 ``NO_DATA`` 仍继续回退」。
各源覆盖范围不同（北交所、新股、长历史、复权能力），而且 mootdx 公开镜像存在单次空返回
抖动（VEW-70 实测约半数失败），单个源的空结果不足以证明「市场无数据」。只有当整条链路
都拿不到数据时，结果类型才按失败尝试归类（``NO_DATA`` 优先于 ``NOT_CONFIGURED`` 等）。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Callable, Generic, Mapping, Optional, TypeVar

from app.providers.data_errors import (
    FALLBACK_KINDS,
    DataError,
    DataErrorKind,
    classify_exception,
)

T = TypeVar("T")


class DataCapability(str, Enum):
    """有明确取数链路的数据能力。"""

    DAILY = "daily"
    MINUTE = "minute"
    CYQ = "cyq"
    REALTIME = "realtime"


#: 能力 → 数据源优先级（顺序即回退顺序）。
ROUTES: dict[DataCapability, tuple[str, ...]] = {
    DataCapability.DAILY: ("mootdx", "eastmoney", "tushare"),
    DataCapability.MINUTE: ("mootdx", "eastmoney", "tencent"),
    DataCapability.CYQ: ("eastmoney", "mootdx"),
    DataCapability.REALTIME: ("eastmoney",),
}

#: 允许「单源 NO_DATA 仍继续回退」的能力（A 股各源覆盖范围不同）。
FALLBACK_ON_NO_DATA: frozenset[DataCapability] = frozenset(
    {
        DataCapability.DAILY,
        DataCapability.MINUTE,
        DataCapability.CYQ,
    }
)


@dataclass(frozen=True)
class SourceFailure:
    """一次数据源尝试失败的记录。"""

    source: str
    kind: DataErrorKind
    message: str = ""
    details: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "source": self.source,
            "kind": self.kind.value,
            "message": self.message,
        }
        if self.details:
            out["details"] = dict(self.details)
        return out

    def describe(self) -> str:
        if self.message:
            return f"{self.source}={self.kind.value}: {self.message}"
        return f"{self.source}={self.kind.value}"


@dataclass
class RoutedResult(Generic[T]):
    """一次路由调用的完整结果（成功或失败都带尝试记录）。"""

    value: Optional[T] = None
    source: Optional[str] = None
    failures: list[SourceFailure] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    kind: Optional[DataErrorKind] = None

    @property
    def ok(self) -> bool:
        return self.value is not None and self.kind is None

    @property
    def attempted_sources(self) -> list[str]:
        """按尝试顺序列出已经请求过的数据源（失败源 + 成功源）。"""
        names = [f.source for f in self.failures]
        if self.source:
            names.append(self.source)
        return names

    def summary(self) -> str:
        """失败尝试的一行摘要（不含成功源）。"""
        return "; ".join(f.describe() for f in self.failures)

    def failure_reason(self) -> Optional[str]:
        """给 provenance.failure_reason / 日志消费的中文失败说明。"""
        if self.ok:
            return None
        detail = self.summary()
        if self.kind == DataErrorKind.INVALID:
            return f"数据请求无效: {detail}" if detail else "数据请求无效"
        if self.kind == DataErrorKind.NO_DATA:
            return f"全部数据源无数据: {detail}" if detail else "全部数据源无数据"
        return (
            f"全部数据源不可用或失败: {detail}" if detail else "全部数据源不可用或失败"
        )


Handler = Callable[[], Optional[T]]


def route(
    capability: DataCapability,
    handlers: Mapping[str, Handler[T]],
    *,
    monitor: Any = None,
    context: str = "",
    fallback_on_no_data: Optional[bool] = None,
) -> RoutedResult[T]:
    """按 ``ROUTES[capability]`` 顺序执行数据源处理器并返回结构化结果。

    Args:
        capability: 要执行的能力（决定数据源顺序与 NO_DATA 策略）。
        handlers: 数据源名 → 无参处理器；返回 ``None`` 视为 ``NO_DATA``，也可抛出
            :class:`DataError`（或任意异常，统一归类为 ``UNAVAILABLE``）。
        monitor: 可选的 ``SourceHealthMonitor``；成功回退时调用 ``record_fallback``。
        context: 写入回退事件/健康上下文的短标签（如 ``daily:600519``）。
        fallback_on_no_data: 覆盖能力的默认 ``NO_DATA`` 策略。
    """
    chain = ROUTES.get(capability, ())
    allow_no_data = (
        capability in FALLBACK_ON_NO_DATA
        if fallback_on_no_data is None
        else bool(fallback_on_no_data)
    )
    failures: list[SourceFailure] = []
    stopped = False

    for source in chain:
        handler = handlers.get(source)
        if handler is None:
            failures.append(
                SourceFailure(
                    source=source,
                    kind=DataErrorKind.NOT_CONFIGURED,
                    message="未注册该数据源处理器",
                )
            )
            continue
        try:
            value = handler()
            if value is None:
                raise DataError(DataErrorKind.NO_DATA, "数据源返回空", source=source)
        except Exception as exc:  # noqa: BLE001 - 路由边界统一归类
            err = (
                exc
                if isinstance(exc, DataError)
                else classify_exception(exc, source=source, context=context)
            ).with_source(source)
            failures.append(
                SourceFailure(
                    source=source,
                    kind=err.kind,
                    message=err.message,
                    details=err.details,
                )
            )
            if err.kind == DataErrorKind.INVALID:
                stopped = True
                break
            if err.kind == DataErrorKind.NO_DATA and not allow_no_data:
                stopped = True
                break
            if err.kind not in FALLBACK_KINDS and err.kind != DataErrorKind.NO_DATA:
                stopped = True
                break
            continue

        notes = [f"数据源 {f.describe()}" for f in failures]
        if failures and monitor is not None and hasattr(monitor, "record_fallback"):
            last = failures[-1]
            reason = "; ".join(f.describe() for f in failures)
            try:
                monitor.record_fallback(
                    last.source,
                    source,
                    reason=reason,
                    context=context or capability.value,
                    kind=last.kind,
                )
            except TypeError:
                # 兼容只接受 4 个参数的轻量 monitor 替身。
                monitor.record_fallback(
                    last.source,
                    source,
                    reason=reason,
                    context=context or capability.value,
                )
        return RoutedResult(
            value=value,
            source=source,
            failures=failures,
            notes=notes,
            kind=None,
        )

    if not failures:
        failures.append(
            SourceFailure(
                source=capability.value,
                kind=DataErrorKind.NOT_CONFIGURED,
                message="该能力没有可用的数据源",
            )
        )
    if any(f.kind == DataErrorKind.INVALID for f in failures):
        final_kind = DataErrorKind.INVALID
    else:
        # 只有整条链路都明确回答 NO_DATA 时才算「市场无数据」；只要还存在源侧失败
        # （不可用 / 限流 / 未配置等），就不能把整条链路伪装成无数据（以最后一个
        # 非 NO_DATA 失败为准）。
        source_failures = [f for f in failures if f.kind != DataErrorKind.NO_DATA]
        final_kind = (
            source_failures[-1].kind if source_failures else DataErrorKind.NO_DATA
        )
    notes = [f"数据源 {f.describe()}" for f in failures]
    if stopped and final_kind == DataErrorKind.NO_DATA:
        notes.append("单源明确无数据，按能力策略终止回退")
    elif stopped and final_kind == DataErrorKind.INVALID:
        notes.append("请求无效，终止回退")
    return RoutedResult(
        value=None,
        source=None,
        failures=failures,
        notes=notes,
        kind=final_kind,
    )


def routes_snapshot() -> dict[str, Any]:
    """数据源路由表的可观测快照（供 ``GET /api/health/routes`` 使用）。"""
    return {
        capability.value: {
            "sources": list(chain),
            "fallback_on_no_data": capability in FALLBACK_ON_NO_DATA,
        }
        for capability, chain in ROUTES.items()
    }

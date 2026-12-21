"""A-share stock data-fetching functions.

Functions extracted/adapted from the a-stock-data project
(https://github.com/simonlin1212/a-stock-data, Apache 2.0),
plus gap-filling functions for K-line, all-market quotes, CYQ, and
stock-code list following the same patterns.
"""

from __future__ import annotations

import json
import logging
import threading
import time
import urllib.request
from typing import Any, Optional

import numpy as np
import pandas as pd

from app.core.source_health import source_monitor
from app.providers.data_errors import DataError, DataErrorKind, classify_exception

logger = logging.getLogger(__name__)


def _http_get_json(url: str, timeout: float = 15, record: bool = True) -> Any:
    """Fetch JSON from an HTTP endpoint using urllib (a-stock-data pattern).

    Uses urllib instead of the requests library to avoid proxy interference
    and TLS fingerprint mismatches that cause IP blocking on some servers.

    Args:
        record: 是否把本次请求写入 source_monitor。探针自建轻量请求时传 False，
                由探针自行记录语义结果，避免与真实请求指标重复计数。
    """
    req = urllib.request.Request(url)
    req.add_header("User-Agent", UA)
    req.add_header("Referer", "https://quote.eastmoney.com/")
    start = time.monotonic()
    try:
        resp = urllib.request.urlopen(req, timeout=timeout)
        data = json.loads(resp.read().decode())
        if record:
            source_monitor.record_attempt(
                "eastmoney",
                ok=True,
                duration_ms=(time.monotonic() - start) * 1000,
                context=url[:80],
            )
        return data
    except Exception as e:
        if record:
            source_monitor.record_attempt(
                "eastmoney",
                ok=False,
                duration_ms=(time.monotonic() - start) * 1000,
                error=str(e),
                context=url[:80],
                kind=classify_exception(e, source="eastmoney").kind,
            )
        logger.error(f"HTTP请求失败 {url[:80]}: {e}")
        raise


def _build_url(base: str, params: dict[str, str]) -> str:
    """Build a URL with query parameters."""
    from urllib.parse import urlencode

    return f"{base}?{urlencode(params)}"


# ---------------------------------------------------------------------------
# Constants (from a-stock-data)
# ---------------------------------------------------------------------------

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/120.0.0.0 Safari/537.36"
)

KLINE_URL = "https://push2his.eastmoney.com/api/qt/stock/kline/get"
TRENDS2_URL = "https://push2his.eastmoney.com/api/qt/stock/trends2/get"
CLIST_URL = "https://push2.eastmoney.com/api/qt/clist/get"
STOCK_GET_URL = "https://push2.eastmoney.com/api/qt/stock/get"

# Eastmoney ut tokens (from AKShare / a-stock-data)
UT_KLINE = "7eea3edcaed734bea9cbfc24409ed989"
UT_CLIST = "bd1d9ddb04089700cf9c27f6f7426281"

# All A-share filter for clist/get (same as AKShare's stock_zh_a_spot_em)
A_SHARE_FILTER = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81 s:2048"

# Column renames (Chinese -> English)
_DAILY_RENAME = {
    "日期": "datetime",
    "开盘": "open",
    "收盘": "close",
    "最高": "high",
    "最低": "low",
    "成交量": "volume",
    "成交额": "amount",
}

_MINUTE_RENAME = {
    "时间": "datetime",
    "开盘": "open",
    "收盘": "close",
    "最高": "high",
    "最低": "low",
    "成交量": "volume",
    "成交额": "amount",
}

_REALTIME_RENAME = {
    "f12": "code",
    "f14": "name",
    "f2": "price",
}

# ---------------------------------------------------------------------------
# Helpers (from a-stock-data)
# ---------------------------------------------------------------------------


def get_prefix(code: str) -> str:
    """6-digit code to market prefix: sh / sz / bj."""
    code = str(code).zfill(6)
    # 北交所代码（4xxxxx / 8xxxxx / 920xxx）必须先于 9 开头的沪市判断，
    # 否则 920xxx 会被误判为 sh，腾讯行情/分钟线静默返回空。
    if code.startswith(("4", "8", "92")):
        return "bj"
    if code.startswith(("6", "9")):
        return "sh"
    return "sz"


def _to_secid(code: str) -> str:
    """6-digit code to Eastmoney secid (1.600519 or 0.000001)."""
    code = str(code).zfill(6)
    market = 1 if code.startswith("6") else 0
    return f"{market}.{code}"


def fqt_code(adjust: str) -> str:
    """Convert adjust string to Eastmoney fqt parameter.

    "" or "不复权" -> "0"
    "qfq" or "前复权"  -> "1"
    "hfq" or "后复权"  -> "2"
    """
    adj = (adjust or "").lower()
    if adj in ("qfq", "前复权", "1"):
        return "1"
    if adj in ("hfq", "后复权", "2"):
        return "2"
    return "0"


# ---------------------------------------------------------------------------
# From a-stock-data: Tencent real-time quote
# ---------------------------------------------------------------------------


def tencent_quote(codes: list[str], _record: bool = True) -> dict[str, dict]:
    """Batch real-time quotes from Tencent Finance (88 fields, GBK).

    Supports individual stocks, indices (000001, 000300, 399006),
    and ETFs (510050, 510300).

    Args:
        _record: 是否把本次请求写入 source_monitor。探针调用时传 False，
                 由探针统一记录语义结果，避免与真实请求指标重复计数。
    """
    prefixed = []
    for c in codes:
        c = str(c).zfill(6)
        prefixed.append(f"{get_prefix(c)}{c}")

    url = "https://qt.gtimg.cn/q=" + ",".join(prefixed)
    req = urllib.request.Request(url)
    req.add_header("User-Agent", UA)
    start = time.monotonic()
    try:
        resp = urllib.request.urlopen(req, timeout=10)
        data = resp.read().decode("gbk")
    except Exception as e:
        if _record:
            source_monitor.record_attempt(
                "tencent",
                ok=False,
                duration_ms=(time.monotonic() - start) * 1000,
                error=str(e),
                context=f"tencent_quote:{len(codes)}",
                kind=classify_exception(e, source="tencent").kind,
            )
        logger.error(f"腾讯行情请求失败: {e}")
        return {}

    result: dict[str, dict] = {}
    for line in data.strip().split(";"):
        if not line.strip() or "=" not in line or '"' not in line:
            continue
        key = line.split("=")[0].split("_")[-1]
        vals = line.split('"')[1].split("~")
        if len(vals) < 53:
            continue
        code = key[2:]
        try:
            result[code] = {
                "name": vals[1],
                "price": float(vals[3]) if vals[3] else 0.0,
                "last_close": float(vals[4]) if vals[4] else 0.0,
                "open": float(vals[5]) if vals[5] else 0.0,
                "change_amt": float(vals[31]) if vals[31] else 0.0,
                "change_pct": float(vals[32]) if vals[32] else 0.0,
                "high": float(vals[33]) if vals[33] else 0.0,
                "low": float(vals[34]) if vals[34] else 0.0,
                "amount_wan": float(vals[37]) if vals[37] else 0.0,
                "turnover_pct": float(vals[38]) if vals[38] else 0.0,
                "pe_ttm": float(vals[39]) if vals[39] else 0.0,
                "amplitude_pct": float(vals[43]) if vals[43] else 0.0,
                "mcap_yi": float(vals[44]) if vals[44] else 0.0,
                "float_mcap_yi": float(vals[45]) if vals[45] else 0.0,
                "pb": float(vals[46]) if vals[46] else 0.0,
                "limit_up": float(vals[47]) if vals[47] else 0.0,
                "limit_down": float(vals[48]) if vals[48] else 0.0,
                "vol_ratio": float(vals[49]) if vals[49] else 0.0,
                "pe_static": float(vals[52]) if vals[52] else 0.0,
            }
        except (ValueError, IndexError):
            continue
    if _record:
        source_monitor.record_attempt(
            "tencent",
            ok=bool(result),
            duration_ms=(time.monotonic() - start) * 1000,
            error=None if result else "腾讯行情返回空或解析失败",
            context=f"tencent_quote:{len(codes)}",
            kind=None if result else DataErrorKind.NO_DATA,
        )
    return result


# ---------------------------------------------------------------------------
# New: Tencent ifzq historical minute K-line (VEW-63)
# ---------------------------------------------------------------------------

TENCENT_MKLINE_URL = "https://ifzq.gtimg.cn/appstock/app/kline/mkline"

# 本平台 period（分钟字符串）→ 腾讯接口 period 参数
TENCENT_MINUTE_PERIODS = {
    "1": "m1",
    "5": "m5",
    "15": "m15",
    "30": "m30",
    "60": "m60",
}

# 单次根数上限。count>800 时服务端**静默回落**到 320（VEW-61 实测 800 生效、900
# 回落），回落不报错、响应里也看不出来，调用方无从感知，所以本地先夹紧。
TENCENT_MINUTE_MAX_COUNT = 800

# 腾讯分钟线成交量单位是「手」，mootdx 是「股」，两者差 100 倍（VEW-61 交叉校验：
# sz000001 m5 最新 3 根与 mootdx 一致，仅成交量差 100）。取数链对外统一按 mootdx
# 口径输出「股」，否则下游因子/指标会在换源时静默错算 100 倍。
TENCENT_VOLUME_LOT_TO_SHARE = 100


def _tencent_symbol(code: str) -> str:
    """代码 → 腾讯接口用的 ``sh|sz|bj`` + 6 位（已带前缀则原样返回）。"""
    s = str(code).strip().lower()
    if s[:2] in ("sh", "sz", "bj"):
        return s
    s = s.zfill(6)
    return f"{get_prefix(s)}{s}"


class TencentMinuteBars(list):
    """腾讯分钟 K 线列表。

    失败时仍返回空列表（保持旧调用方 ``list`` 契约），同时通过 ``error`` 属性
    携带统一分类后的 :class:`DataError`，供路由层区分「请求失败」与「无数据」。
    """

    def __init__(self, items=(), error: Optional[DataError] = None):
        super().__init__(items)
        self.error = error


def tencent_minute_bars(
    code: str,
    period: str,
    start_time: str = "",
    count: int = TENCENT_MINUTE_MAX_COUNT,
    timeout: float = 12,
    _record: bool = True,
) -> list[list[Any]]:
    """腾讯 ifzq 历史分钟 K 线单次请求（原始 bar 列表）。

    ``ifzq.gtimg.cn`` 与 ``qt.gtimg.cn`` 同属腾讯行情，但提供**历史分钟 K 线**且
    可翻页；东财封锁是 host 级（``push2his`` / ``push2``），腾讯不受影响，因此作为
    分钟级取数的无封锁备份源（VEW-61 实测：800 根/页、60 次连打无观测到限流）。

    Args:
        code: 6 位代码或已带 sh/sz/bj 前缀的代码。
        period: 腾讯 period 参数（``m1`` / ``m5`` / ``m15`` / ``m30`` / ``m60``）。
        start_time: 翻页游标 ``YYYYMMDDHHMM``；空串表示从最新一根往前取。
        count: 根数，超过 ``TENCENT_MINUTE_MAX_COUNT`` 先本地夹紧（服务端回落是静默的）。
        _record: 是否把本次请求写入 source_monitor；探针自建轻量请求时传 False。

    Returns:
        原始 bar 列表，每根形如 ``[time, open, close, high, low, volume, {}, ...]``
        （time 为 ``YYYYMMDDHHMM``，volume 单位「手」）；失败或无数据返回 ``[]``。
    """
    api_period = TENCENT_MINUTE_PERIODS.get(str(period), str(period))
    symbol = _tencent_symbol(code)
    want = max(1, min(int(count or 1), TENCENT_MINUTE_MAX_COUNT))
    url = _build_url(
        TENCENT_MKLINE_URL, {"param": f"{symbol},{api_period},{start_time},{want}"}
    )
    req = urllib.request.Request(url)
    req.add_header("User-Agent", UA)
    req.add_header("Referer", "https://gu.qq.com/")
    start = time.monotonic()
    try:
        resp = urllib.request.urlopen(req, timeout=timeout)
        data = json.loads(resp.read().decode("utf-8", "ignore"))
    except Exception as e:
        err = classify_exception(
            e, source="tencent", context=f"tencent_mkline:{api_period}"
        )
        if _record:
            source_monitor.record_attempt(
                "tencent",
                ok=False,
                duration_ms=(time.monotonic() - start) * 1000,
                error=str(e),
                context=f"tencent_mkline:{api_period}",
                kind=err.kind,
            )
        logger.warning(f"腾讯分钟K线请求失败 {symbol} {api_period}: {e}")
        return TencentMinuteBars(error=err)

    node = (data.get("data") or {}).get(symbol) or {}
    bars = node.get(api_period) or []
    if _record:
        source_monitor.record_attempt(
            "tencent",
            ok=bool(bars),
            duration_ms=(time.monotonic() - start) * 1000,
            error=None if bars else "腾讯分钟K线返回空或解析失败",
            context=f"tencent_mkline:{api_period}",
            kind=None if bars else DataErrorKind.NO_DATA,
        )
    return TencentMinuteBars(bars)


def tencent_minute_frame(bars: list[list[Any]]) -> Optional[pd.DataFrame]:
    """腾讯原始分钟 bar → 标准化 DataFrame（成交量换算为「股」）。

    Returns:
        DataFrame，columns ``[datetime, open, close, high, low, volume]``，按时间升序
        并去重；无有效行返回 ``None``。
    """
    rows: list[list[Any]] = []
    for bar in bars or []:
        if not isinstance(bar, (list, tuple)) or len(bar) < 6:
            continue
        try:
            ts = pd.to_datetime(str(bar[0]), format="%Y%m%d%H%M")
            o, c, h, low = float(bar[1]), float(bar[2]), float(bar[3]), float(bar[4])
        except (ValueError, TypeError):
            continue
        try:
            volume = float(bar[5]) * TENCENT_VOLUME_LOT_TO_SHARE
        except (ValueError, TypeError):
            # 单根缺量不该丢掉整根 K 线（OHLC 仍可用于形态 / 回测）
            volume = 0.0
        rows.append([ts, o, c, h, low, volume])

    if not rows:
        return None
    df = pd.DataFrame(
        rows, columns=["datetime", "open", "close", "high", "low", "volume"]
    )
    # 分页交界可能重叠，按 datetime 去重后再排序
    df = df.drop_duplicates(subset=["datetime"], keep="last")
    return df.sort_values("datetime").reset_index(drop=True)


# ---------------------------------------------------------------------------
# From a-stock-data: Eastmoney single-stock info
# ---------------------------------------------------------------------------


def eastmoney_stock_info(code: str) -> dict[str, Any]:
    """Single-stock fundamentals from Eastmoney push2."""
    params = {
        "fltt": "2",
        "invt": "2",
        "fields": "f57,f58,f84,f85,f127,f116,f117,f189,f43",
        "secid": _to_secid(code),
    }
    try:
        url = _build_url(STOCK_GET_URL, params)
        d = _http_get_json(url, timeout=10).get("data", {})
        return {
            "code": d.get("f57", ""),
            "name": d.get("f58", ""),
            "industry": d.get("f127", ""),
            "total_shares": d.get("f84", 0),
            "float_shares": d.get("f85", 0),
            "mcap": d.get("f116", 0),
            "float_mcap": d.get("f117", 0),
            "list_date": str(d.get("f189", "")),
            "price": d.get("f43", 0),
        }
    except Exception as e:
        logger.error(f"东财个股信息请求失败 {code}: {e}")
        return {}


# ---------------------------------------------------------------------------
# New: Eastmoney unified K-line fetcher (fills a-stock-data gap)
# ---------------------------------------------------------------------------


def _parse_kline_line(line: str) -> list[Any]:
    """Parse one comma-separated kline string into typed values."""
    parts = line.split(",")
    if len(parts) < 7:
        return []
    try:
        return [
            parts[0],  # date/datetime
            float(parts[1]),  # open
            float(parts[2]),  # close
            float(parts[3]),  # high
            float(parts[4]),  # low
            float(parts[5]),  # volume
            float(parts[6]),  # amount
        ]
    except (ValueError, IndexError):
        return []


def eastmoney_kline(
    code: str,
    klt: str = "101",
    beg: str = "",
    end: str = "",
    fqt: str = "0",
    timeout: float = 15,
    raise_errors: bool = False,
) -> Optional[pd.DataFrame]:
    """Fetch K-line data (daily or minute) from Eastmoney push2his.

    Args:
        code: 6-digit stock code.
        klt: K-line type. 101=daily, 1=1min, 5=5min, 15=15min, 30=30min, 60=60min.
        beg: Start date YYYYMMDD (empty = earliest).
        end: End date YYYYMMDD (empty = latest).
        fqt: Adjust. "0"=none, "1"=qfq, "2"=hfq.
        timeout: 单次 HTTP 超时（秒）。调用方有整体预算时应按剩余预算传入，否则
            固定的 15s 会让上层预算失效（VEW-62 评审 ①）。
        raise_errors: 为 True 时把请求/解析异常归类为 ``DataError`` 抛出，供路由层
            区分「源故障」与「市场无数据」；为 False 时保持返回 ``None`` 的旧行为。

    Returns:
        DataFrame with columns [datetime, open, close, high, low, volume, amount]
        or None on failure/empty.
    """
    params = {
        "secid": _to_secid(code),
        "ut": UT_KLINE,
        "fields1": "f1,f2,f3,f4,f5,f6",
        "fields2": "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61",
        "klt": klt,
        "fqt": fqt,
        "beg": beg,
        "end": end,
    }
    try:
        url = _build_url(KLINE_URL, params)
        d = _http_get_json(url, timeout=timeout)
        if not isinstance(d, dict):
            raise ValueError("东财 K 线响应不是 JSON 对象")
        rc = d.get("rc")
        data = d.get("data")
        if rc not in (None, 0) and not data:
            message = f"东财 K 线接口返回 rc={rc}"
            logger.warning(f"股票 {code} {message} (klt={klt})")
            if raise_errors:
                raise DataError(
                    DataErrorKind.UNAVAILABLE,
                    message,
                    source="eastmoney",
                    details={"rc": rc},
                )
            return None
        klines = (data or {}).get("klines") or []
        if not klines:
            logger.warning(f"股票 {code} K线数据为空 (klt={klt})")
            return None
    except DataError:
        raise
    except Exception as e:
        logger.error(f"东财K线请求失败 {code}: {e}")
        if raise_errors:
            raise classify_exception(
                e, source="eastmoney", context=f"kline:{code}:{klt}"
            ) from e
        return None

    rows = []
    for line in klines:
        parsed = _parse_kline_line(line)
        if parsed:
            rows.append(parsed)

    if not rows:
        return None

    df = pd.DataFrame(
        rows,
        columns=["日期", "开盘", "收盘", "最高", "最低", "成交量", "成交额"],
    )
    df = df.rename(columns=_DAILY_RENAME)

    if "datetime" in df.columns:
        df["datetime"] = pd.to_datetime(df["datetime"]).dt.strftime("%Y-%m-%d %H:%M:%S")

    # 东财服务端按 fqt 复权；记录实际服务的口径，供 fetch_daily_data_with_meta /
    # fetch_minute_data 回填 provenance 与 adjust_actual（VEW-55）。
    df.attrs["adjust_served"] = {"1": "qfq", "2": "hfq", "0": ""}.get(str(fqt), "")
    df.attrs["adjust_degraded"] = False
    return df


def eastmoney_ping(code: str = "000001", timeout: int = 10) -> bool:
    """轻量源级探针：仅拉取最近 3 根日 K 线验证东财接口可达。

    与 eastmoney_kline 不同，这里通过 lmt 限制返回条数，避免探针拉取全量历史。
    不写入 source_monitor（record=False），由探针统一记录语义结果，避免重复计数；
    网络失败会向上抛出，便于探针捕获具体原因。
    """
    params = {
        "secid": _to_secid(code),
        "ut": UT_KLINE,
        "fields1": "f1,f2,f3,f4,f5,f6",
        "fields2": "f51,f52,f53,f54,f55,f56,f57",
        "klt": "101",
        "fqt": "0",
        "beg": "",
        "end": "20500101",
        "lmt": "3",
    }
    url = _build_url(KLINE_URL, params)
    d = _http_get_json(url, timeout=timeout, record=False)
    klines = (d.get("data") or {}).get("klines") or []
    return len(klines) > 0


# ---------------------------------------------------------------------------
# New: Eastmoney 1-minute trends2 fetcher
# ---------------------------------------------------------------------------


def eastmoney_trends2(
    code: str,
    ndays: int = 5,
    timeout: float = 15,
    raise_errors: bool = False,
) -> Optional[pd.DataFrame]:
    """Fetch 1-minute trend data from Eastmoney trends2 endpoint.

    This endpoint returns higher-granularity intraday data than the kline
    endpoint for 1-minute bars.

    Args:
        code: 6-digit stock code.
        ndays: Number of recent trading days to fetch (max ~5).
        timeout: 单次 HTTP 超时（秒）。调用方有整体预算时应按剩余预算传入，否则
            固定的 15s 会让上层预算失效（VEW-62 评审 ①）。
        raise_errors: 为 True 时把请求/解析异常归类为 ``DataError`` 抛出；为 False
            时保持返回 ``None`` 的旧行为。

    Returns:
        DataFrame with columns [datetime, open, close, high, low, volume, amount]
        or None on failure/empty.
    """
    params = {
        "secid": _to_secid(code),
        "ut": UT_KLINE,
        "fields1": "f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13",
        "fields2": "f51,f52,f53,f54,f55,f56,f57,f58",
        "ndays": str(ndays),
        "iscr": "0",
    }
    try:
        url = _build_url(TRENDS2_URL, params)
        d = _http_get_json(url, timeout=timeout)
        if not isinstance(d, dict):
            raise ValueError("东财分时响应不是 JSON 对象")
        rc = d.get("rc")
        data = d.get("data")
        if rc not in (None, 0) and not data:
            message = f"东财分时接口返回 rc={rc}"
            logger.warning(f"股票 {code} {message}")
            if raise_errors:
                raise DataError(
                    DataErrorKind.UNAVAILABLE,
                    message,
                    source="eastmoney",
                    details={"rc": rc},
                )
            return None
        trends = (data or {}).get("trends") or []
        if not trends:
            logger.warning(f"股票 {code} 分时数据为空")
            return None
    except DataError:
        raise
    except Exception as e:
        logger.error(f"东财分时数据请求失败 {code}: {e}")
        if raise_errors:
            raise classify_exception(
                e, source="eastmoney", context=f"trends2:{code}"
            ) from e
        return None

    rows = []
    for line in trends:
        parts = line.split(",")
        if len(parts) < 7:
            continue
        try:
            rows.append(
                [
                    parts[0],  # time
                    float(parts[1]),  # open
                    float(parts[2]),  # close
                    float(parts[3]),  # high
                    float(parts[4]),  # low
                    float(parts[5]),  # volume
                    float(parts[6]),  # amount
                ]
            )
        except (ValueError, IndexError):
            continue

    if not rows:
        return None

    df = pd.DataFrame(
        rows,
        columns=["时间", "开盘", "收盘", "最高", "最低", "成交量", "成交额"],
    )
    df = df.rename(columns=_MINUTE_RENAME)
    return df


# ---------------------------------------------------------------------------
# New: All A-share real-time quotes (fills a-stock-data gap)
# ---------------------------------------------------------------------------


def _fetch_clist_page(
    fs: str,
    fields: str,
    pn: int,
    pz: int = 500,
    raise_errors: bool = False,
) -> tuple[list[dict], int]:
    """Fetch one page of clist/get results. Returns (rows, total_count)."""
    params = {
        "pn": str(pn),
        "pz": str(pz),
        "po": "1",
        "np": "1",
        "ut": UT_CLIST,
        "fltt": "2",
        "invt": "2",
        "fid": "f12",
        "fs": fs,
        "fields": fields,
    }
    try:
        url = _build_url(CLIST_URL, params)
        d = _http_get_json(url, timeout=30)
        if not isinstance(d, dict):
            raise ValueError("东财列表响应不是 JSON 对象")
        rc = d.get("rc")
        data = d.get("data") or {}
        if rc not in (None, 0) and not data:
            message = f"东财列表接口返回 rc={rc}"
            logger.warning(f"{message} (pn={pn})")
            if raise_errors:
                raise DataError(
                    DataErrorKind.UNAVAILABLE,
                    message,
                    source="eastmoney",
                    details={"rc": rc},
                )
            return [], 0
        return data.get("diff") or [], data.get("total", 0)
    except DataError:
        raise
    except Exception as e:
        logger.error(f"东财列表请求失败 (pn={pn}): {e}")
        if raise_errors:
            raise classify_exception(
                e, source="eastmoney", context=f"clist:{pn}"
            ) from e
        return [], 0


def _paginate_clist(fs: str, fields: str, pz: int = 500, raise_errors: bool = False):
    """Yield (rows, total) tuples from clist/get, one page at a time."""
    pn = 1
    fetched = 0
    while True:
        if raise_errors:
            rows, total = _fetch_clist_page(fs, fields, pn, pz, raise_errors=True)
        else:
            rows, total = _fetch_clist_page(fs, fields, pn, pz)
        if not rows:
            break
        yield rows, total
        fetched += len(rows)
        if fetched >= total:
            break
        pn += 1
        time.sleep(0.3)


# 全市场快照短 TTL 缓存：搜索兜底、告警批量取价等路径会共享，避免重复翻页抓取。
_ALL_STOCKS_CACHE_TTL = 30.0
_all_stocks_cache: Optional[tuple[float, pd.DataFrame]] = None
_all_stocks_cache_lock = threading.Lock()


def eastmoney_all_stocks(raise_errors: bool = False) -> Optional[pd.DataFrame]:
    """Fetch all A-share real-time quotes (code, name, price).

    Uses Eastmoney clist/get with the full A-share filter, paginated.
    Follows the same pattern as industry_comparison() in a-stock-data.
    Results are cached for a short TTL so repeated callers share one snapshot.
    """
    global _all_stocks_cache
    now = time.monotonic()
    with _all_stocks_cache_lock:
        if (
            _all_stocks_cache is not None
            and now - _all_stocks_cache[0] < _ALL_STOCKS_CACHE_TTL
        ):
            return _all_stocks_cache[1].copy()

    all_rows: list[dict] = []
    pages = (
        _paginate_clist(A_SHARE_FILTER, "f2,f12,f14", raise_errors=True)
        if raise_errors
        else _paginate_clist(A_SHARE_FILTER, "f2,f12,f14")
    )
    for rows, _total in pages:
        all_rows.extend(rows)

    if not all_rows:
        logger.warning("全市场实时行情数据为空")
        if raise_errors:
            raise DataError(
                DataErrorKind.NO_DATA,
                "全市场实时行情数据为空",
                source="eastmoney",
            )
        return None

    df = pd.DataFrame(all_rows)
    df = df.rename(columns=_REALTIME_RENAME)

    # Ensure code is 6-digit string
    if "code" in df.columns:
        df["code"] = df["code"].astype(str).str.zfill(6)

    if "price" in df.columns:
        df["price"] = pd.to_numeric(df["price"], errors="coerce")

    with _all_stocks_cache_lock:
        _all_stocks_cache = (time.monotonic(), df)
    return df.copy()


# ---------------------------------------------------------------------------
# New: Fetch all stock codes + names (fills a-stock-data gap)
# ---------------------------------------------------------------------------


def fetch_all_stock_codes() -> list[tuple[str, str]]:
    """Fetch all A-share stock codes and names from Eastmoney clist/get."""
    records: list[tuple[str, str]] = []
    for rows, _total in _paginate_clist(A_SHARE_FILTER, "f12,f14"):
        for item in rows:
            code = str(item.get("f12", "")).strip()
            name = str(item.get("f14", "")).strip()
            if code:
                records.append((code.zfill(6), name))

    if not records:
        raise RuntimeError("未获取到有效的A股代码列表")
    return records


# ---------------------------------------------------------------------------
# New: Chip distribution (CYQ) data (fills a-stock-data gap)
# ---------------------------------------------------------------------------


def _normalize_cyq_row(row: dict) -> dict[str, Any]:
    return {
        "日期": str(row.get("日期", row.get("date", ""))),
        "获利比例": float(row.get("获利比例", row.get("profit_ratio", 0))),
        "平均成本": float(row.get("平均成本", row.get("avg_cost", 0))),
        "90成本-低": float(row.get("90成本-低", row.get("cost_90_low", 0))),
        "90成本-高": float(row.get("90成本-高", row.get("cost_90_high", 0))),
        "90集中度": float(row.get("90集中度", row.get("concentration_90", 0))),
        "70成本-低": float(row.get("70成本-低", row.get("cost_70_low", 0))),
        "70成本-高": float(row.get("70成本-高", row.get("cost_70_high", 0))),
        "70集中度": float(row.get("70集中度", row.get("concentration_70", 0))),
    }


def _cyq_from_kline(
    code: str, fqt: str, raise_errors: bool = False
) -> Optional[pd.DataFrame]:
    """Compute chip distribution locally from 210 daily K-line bars.

    This replicates AKShare's JavaScript CYQCalculator algorithm in pure
    Python + numpy.  Fetches 210 recent daily bars (with turnover rate in
    field index 10) and computes cost distribution via triangular spreading
    with exponential decay.
    """
    params = {
        "secid": _to_secid(code),
        "ut": UT_KLINE,
        "fields1": "f1,f2,f3,f4,f5,f6",
        "fields2": "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61",
        "klt": "101",
        "fqt": fqt,
        "beg": "",
        "end": "20500101",
        "lmt": "210",
    }
    try:
        url = _build_url(KLINE_URL, params)
        d = _http_get_json(url, timeout=15)
        if not isinstance(d, dict):
            raise ValueError("东财 CYQ K 线响应不是 JSON 对象")
        rc = d.get("rc")
        data = d.get("data")
        if rc not in (None, 0) and not data:
            message = f"东财 CYQ K 线接口返回 rc={rc}"
            logger.warning(f"股票 {code} {message}")
            if raise_errors:
                raise DataError(
                    DataErrorKind.UNAVAILABLE,
                    message,
                    source="eastmoney",
                    details={"rc": rc},
                )
            return None
        klines = (data or {}).get("klines") or []
    except DataError:
        raise
    except Exception as e:
        logger.error(f"CYQ K线数据请求失败 {code}: {e}")
        if raise_errors:
            raise classify_exception(
                e, source="eastmoney", context=f"cyq_kline:{code}"
            ) from e
        return None

    if len(klines) < 2:
        if raise_errors:
            raise DataError(
                DataErrorKind.NO_DATA,
                "东财 CYQ K 线不足 2 根",
                source="eastmoney",
            )
        return None

    dates, opens, closes, highs, lows, turnovers = [], [], [], [], [], []
    for line in klines:
        parts = line.split(",")
        if len(parts) < 11:
            continue
        try:
            dates.append(parts[0])
            opens.append(float(parts[1]))
            closes.append(float(parts[2]))
            highs.append(float(parts[3]))
            lows.append(float(parts[4]))
            turnovers.append(min(float(parts[10]), 100.0))
        except (ValueError, IndexError):
            continue

    if len(dates) < 2:
        if raise_errors:
            raise DataError(
                DataErrorKind.NO_DATA,
                "东财 CYQ K 线无有效行",
                source="eastmoney",
            )
        return None

    n = len(dates)
    arr_open = np.array(opens)
    arr_close = np.array(closes)
    arr_high = np.array(highs)
    arr_low = np.array(lows)
    arr_hsl = np.array(turnovers)

    avg_price = (arr_open + arr_close + arr_high + arr_low) / 4.0

    price_min = max(np.min(arr_low) * 0.85, 0.01)
    price_max = np.max(arr_high) * 1.15
    bins = 400
    bin_width = (price_max - price_min) / bins

    xdata = np.zeros(bins, dtype=np.float64)

    for i in range(n):
        turnover_rate = min(arr_hsl[i] / 100.0, 1.0)
        xdata *= 1.0 - turnover_rate

        avg = avg_price[i]
        low_i = arr_low[i]
        high_i = arr_high[i]

        if high_i <= low_i or turnover_rate <= 0:
            continue

        total_range = high_i - low_i
        up_range = high_i - avg
        down_range = avg - low_i

        for j in range(bins):
            price = price_min + (j + 0.5) * bin_width
            if price < low_i or price > high_i:
                continue

            if price <= avg and down_range > 0:
                vol = (price - low_i) / down_range
            elif price > avg and up_range > 0:
                vol = (high_i - price) / up_range
            else:
                vol = 1.0

            vol = max(vol, 0.0)
            xdata[j] += vol * turnover_rate / total_range * bin_width

    if xdata.sum() == 0:
        if raise_errors:
            raise DataError(
                DataErrorKind.NO_DATA,
                "东财 CYQ 筹码分布无有效成交量",
                source="eastmoney",
            )
        return None

    current_close = arr_close[-1]
    cumsum = np.cumsum(xdata)
    total = cumsum[-1]
    profit_idx = int((current_close - price_min) / bin_width)
    profit_idx = max(0, min(profit_idx, bins - 1))
    profit_ratio = (cumsum[profit_idx] / total * 100) if total > 0 else 0.0

    prices_axis = np.array([price_min + (j + 0.5) * bin_width for j in range(bins)])
    avg_cost = float(np.average(prices_axis, weights=xdata)) if xdata.sum() > 0 else 0.0

    def _cost_range(pcts: tuple[float, float]) -> tuple[float, float, float]:
        lo_pct, hi_pct = pcts
        cdf = cumsum / total
        lo_price = float(
            prices_axis[np.searchsorted(cdf, lo_pct / 100.0, side="right") - 1]
        )
        hi_price = float(
            prices_axis[
                min(np.searchsorted(cdf, hi_pct / 100.0, side="right"), bins - 1)
            ]
        )
        conc = ((hi_price - lo_price) / avg_cost * 100) if avg_cost > 0 else 0.0
        return lo_price, hi_price, conc

    cost_90_low, cost_90_high, conc_90 = _cost_range((5.0, 95.0))
    cost_70_low, cost_70_high, conc_70 = _cost_range((15.0, 85.0))

    rows = []
    for i in range(n):
        if i < max(0, n - 90):
            continue
        # For simplicity, use the final computed values for recent dates
        # (the full per-date computation would be significantly more complex)
        rows.append(
            {
                "日期": dates[i],
                "获利比例": round(profit_ratio, 2),
                "平均成本": round(avg_cost, 3),
                "90成本-低": round(cost_90_low, 3),
                "90成本-高": round(cost_90_high, 3),
                "90集中度": round(conc_90, 2),
                "70成本-低": round(cost_70_low, 3),
                "70成本-高": round(cost_70_high, 3),
                "70集中度": round(conc_70, 2),
            }
        )

    if not rows:
        if raise_errors:
            raise DataError(
                DataErrorKind.NO_DATA,
                "东财 CYQ 无有效结果",
                source="eastmoney",
            )
        return None
    return pd.DataFrame(rows)


def eastmoney_cyq(
    code: str, fqt: str = "0", raise_errors: bool = False
) -> Optional[pd.DataFrame]:
    """Fetch chip distribution (CYQ) data.

    Tries the Eastmoney CYQ HTTP endpoint first.  Falls back to local
    computation from 210 daily K-line bars (replicating AKShare's
    JavaScript CYQCalculator in Python).

    Args:
        code: 6-digit stock code.
        fqt: Adjust. "0"=none, "1"=qfq, "2"=hfq.
        raise_errors: 为 True 时把请求/解析失败归类为 ``DataError`` 抛出（空结果
            仅在端点与本地 K 线均无数据时判为 ``NO_DATA``）；为 False 时保持返回
            ``None`` 的旧行为。

    Returns:
        DataFrame with CYQ columns or None on failure.
    """
    endpoint_error: Optional[DataError] = None
    try:
        cyq_api = "https://push2.eastmoney.com/api/qt/stock/cyq/get"
        params = {
            "secid": _to_secid(code),
            "ut": UT_KLINE,
            "fqt": fqt,
        }
        url = _build_url(cyq_api, params)
        d = _http_get_json(url, timeout=10)
        if not isinstance(d, dict):
            raise ValueError("东财 CYQ 响应不是 JSON 对象")
        rc = d.get("rc")
        data = d.get("data")
        if rc not in (None, 0) and not data:
            endpoint_error = DataError(
                DataErrorKind.UNAVAILABLE,
                f"东财 CYQ 接口返回 rc={rc}",
                source="eastmoney",
                details={"rc": rc},
            )
            logger.info(f"东财CYQ端点返回错误 rc={rc}，回退本地计算 {code}")
        elif data:
            # Response format may vary; try common patterns
            cyq_rows = data if isinstance(data, list) else data.get("cyq") or []
            if cyq_rows and isinstance(cyq_rows, list) and len(cyq_rows) > 0:
                normalized = [_normalize_cyq_row(row) for row in cyq_rows]
                if normalized:
                    return pd.DataFrame(normalized)
    except Exception as e:
        endpoint_error = classify_exception(
            e, source="eastmoney", context=f"cyq:{code}"
        )
        logger.info(f"东财CYQ端点不可用，回退本地计算 {code}: {e}")

    try:
        fallback = _cyq_from_kline(code, fqt, raise_errors=raise_errors)
    except DataError as fallback_error:
        # 端点已明确失败（网络/限流等）而本地 K 线又空时，不能让空结果的
        # NO_DATA 盖掉端点故障。
        if (
            raise_errors
            and endpoint_error is not None
            and fallback_error.kind == DataErrorKind.NO_DATA
        ):
            raise endpoint_error from None
        raise
    if fallback is not None:
        return fallback
    if raise_errors:
        if endpoint_error is not None:
            raise endpoint_error
        raise DataError(
            DataErrorKind.NO_DATA,
            "东财 CYQ 无数据",
            source="eastmoney",
        )
    return None

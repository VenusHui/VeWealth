"""指标 / Study 定义注册表（前后端共享语义的单一事实来源）。

前端图表、自选信号、预警与回测在参数默认值上保持一致：
- 前端通过 ``GET /api/stock/studies`` 获取本注册表，接口不可用时回退到本地同构定义；
- 后端默认阈值统一引用本模块常量，避免散落魔法数字。
"""

from __future__ import annotations

from typing import Any, Dict, List

# GMM 密度阈值默认值：密度百分位 >= upper 为卖出区，<= 1-upper 为买入区。
GMM_DEFAULT_THRESHOLD = 0.7
# GMM 拟合默认分量上限（客户端可见区间拟合 / 服务端固定区间拟合共用语义）
GMM_DEFAULT_MAX_COMPONENTS = 5
# 均线默认周期
MA_DEFAULT_PERIODS: List[int] = [5, 10, 20]
# 默认 Volume Profile 分箱数
VOLUME_PROFILE_DEFAULT_BINS = 80


STUDY_SPECS: List[Dict[str, Any]] = [
    {
        "id": "ma",
        "label": "MA 移动平均线",
        "description": "在主图叠加短期/中期/长期简单移动平均线。",
        "pane": "main",
        "params": [
            {
                "key": "periods",
                "label": "均线周期",
                "type": "number-list",
                "default": MA_DEFAULT_PERIODS,
                "min": 1,
                "max": 250,
                "step": 1,
            }
        ],
    },
    {
        "id": "vwap",
        "label": "VWAP",
        "description": "成交量加权平均价，按典型价格累计计算。",
        "pane": "main",
        "params": [],
    },
    {
        "id": "volume_profile",
        "label": "Volume Profile",
        "description": "按可见区间 K 线聚合的量价分布，含 POC / Value Area / HVN / LVN。",
        "pane": "main",
        "params": [
            {
                "key": "bins",
                "label": "价格分箱数",
                "type": "number",
                "default": VOLUME_PROFILE_DEFAULT_BINS,
                "min": 20,
                "max": 300,
                "step": 10,
            }
        ],
    },
    {
        "id": "gmm",
        "label": "GMM 多峰拟合",
        "description": "对 Volume Profile 做高斯混合拟合，识别筹码密集区并生成买卖区间。",
        "pane": "main",
        "params": [
            {
                "key": "threshold",
                "label": "密度阈值",
                "type": "number",
                "default": GMM_DEFAULT_THRESHOLD,
                "min": 0.5,
                "max": 0.95,
                "step": 0.05,
            },
            {
                "key": "max_components",
                "label": "最大分量数",
                "type": "number",
                "default": GMM_DEFAULT_MAX_COMPONENTS,
                "min": 1,
                "max": 8,
                "step": 1,
            },
        ],
    },
    {
        "id": "cyq",
        "label": "CYQ 筹码分布",
        "description": "在独立副窗格展示获利比例、平均成本与 70%/90% 成本区间。",
        "pane": "sub",
        "params": [],
    },
]


def get_study_specs() -> Dict[str, Any]:
    """返回前端可直接消费的 study 注册表响应体。"""
    return {
        "success": True,
        "gmm_threshold_default": GMM_DEFAULT_THRESHOLD,
        "studies": STUDY_SPECS,
    }

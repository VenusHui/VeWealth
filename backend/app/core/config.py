"""
应用配置 - 支持多环境配置
"""

import os
import logging
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings
import json

# 使用标准logging，因为logger模块依赖config
logger = logging.getLogger("vewealth.config")

# 仅供开发/测试使用的占位密钥；生产环境（ENV=prod）启动时会拒绝使用这些默认值。
DEFAULT_SECRET_KEY = "default_secret_key_please_change_in_production"
DEFAULT_MASTER_KEY = "default_master_key_please_change"


def get_env_file() -> str:
    """
    根据 ENV 环境变量获取对应的配置文件路径

    Returns:
        str: 环境配置文件路径
    """
    env = os.getenv("ENV", "local")  # 默认使用 local 环境
    base_dir = Path(__file__).parent.parent.parent  # backend/
    env_file = base_dir / "settings" / f".{env}.env"

    if not env_file.exists():
        logger.warning(f"环境配置文件 {env_file} 不存在，将使用默认配置")
        return ""

    logger.info(f"加载环境配置: {env_file} (ENV={env})")
    return str(env_file)


class Settings(BaseSettings):
    """应用配置类 - 支持多环境"""

    # 环境标识
    ENV: str = "local"

    # 应用信息
    APP_NAME: str = "VeWealth A股股票平台API"
    APP_VERSION: str = "1.2.0"
    API_PREFIX: str = "/api"

    # CORS配置 (支持 JSON 字符串或列表)
    CORS_ORIGINS: List[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]

    # 服务器配置
    HOST: str = "0.0.0.0"
    PORT: int = 8001

    # 数据库配置
    DATABASE_URL: str = "postgresql://postgres:password@localhost:5432/vewealth"
    DATABASE_POOL_SIZE: int = 10
    DATABASE_MAX_OVERFLOW: int = 20

    # JWT配置
    SECRET_KEY: str = DEFAULT_SECRET_KEY
    MASTER_KEY: str = DEFAULT_MASTER_KEY
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440  # 1天

    # 微信公众号配置
    WECHAT_APP_ID: str = ""
    WECHAT_APP_SECRET: str = ""
    WECHAT_TOKEN: str = ""
    WECHAT_ENCODING_AES_KEY: str = ""

    # 数据源配置
    DATA_PROVIDER: str = "astock"

    # 搜索配置
    MAX_SEARCH_RESULTS: int = 20

    # Tushare 备源配置
    TUSHARE_ENABLED: bool = True
    TUSHARE_TOKEN: str = ""
    TUSHARE_TIMEOUT: int = 30
    TUSHARE_RETRY_TIMES: int = 2
    # adj_factor 接口配额极低（5次/天 + 1次/分钟 + 1次/小时），qfq/hfq 日线依赖它。
    # 通过缓存 + 配额管理避免常规请求撞限；耗尽时降级为非复权（VEW-55）。
    TUSHARE_ADJ_FACTOR_DAILY_QUOTA: int = 5
    TUSHARE_ADJ_FACTOR_MIN_INTERVAL: int = 60  # 两次拉取的最小间隔（秒）
    TUSHARE_ADJ_FACTOR_CACHE_DIR: str = "data/tushare_adj"
    # 复权因子缓存新鲜度：超过该天数视为陈旧，配额允许时在请求路径上顺手刷新；
    # 配额耗尽时仍返回陈旧缓存，但通过 adjust_factor_date 暴露缓存日期（VEW-55）。
    TUSHARE_ADJ_FACTOR_CACHE_TTL_DAYS: int = 7

    # 数据查询限制（999999 表示不限制）
    MAX_MINUTE_QUERY_DAYS: int = 999999

    # 多线程配置
    MAX_WORKERS: int = 4

    # 后台任务并发上限（选股与回测共享的有界 worker 池）
    MAX_TASK_WORKERS: int = 4

    # 定时任务配置
    SCHEDULER_ENABLED: bool = True
    DATA_COLLECT_CRON: str = "0 20 * * 1-5"  # 每周一到周五的20:00执行
    ALERT_CHECK_CRON: str = "*/5 9-15 * * 1-5"
    # 每个交易日收盘后落一次 point-in-time universe 快照（累积历史 ST/退市信息）
    UNIVERSE_SNAPSHOT_CRON: str = "40 20 * * 1-5"

    # 数据源健康检查 / 监控配置
    SOURCE_HEALTH_PROBE_CRON: str = "*/5 * * * *"  # 源级探针运行周期（每5分钟）
    SOURCE_HEALTH_EVENT_LIMIT: int = 200  # 降级事件环形缓冲上限
    SOURCE_HEALTH_FAIL_THRESHOLD: int = 3  # 连续失败升级为 ERROR 告警的阈值
    SOURCE_HEALTH_PROBE_SYMBOL: str = "000001"  # 探针使用的样本股票代码

    # 磁盘余量观测 / 告警（VEW-67）
    # 生产 / 是单块 40 GB 盘，postgres + backend + frontend 都在上面，写满是一起挂。
    # VEW-68 给构建缓存加了 1 GB 封顶（「能削」），本条补的是「削不动了有人知道」：
    # 后端进程内定时采样 + 状态跃迁告警日志，部署流水线另按同一组阈值判定
    # （.github/scripts/disk_headroom_check.sh，那才是会通知到人的通道）。
    DISK_HEADROOM_ENABLED: bool = True
    # 逗号分隔的挂载点。容器内 / 是 overlay、/app/data 是持久卷，两者都在宿主同一块盘上。
    DISK_HEADROOM_PATHS: str = "/"
    # 阈值口径是**可用空间**（不是使用率）：40 GB 盘上的风险由「一次部署构建需要几个 GB
    # 的瞬时空间」决定，绝对 GB 才对应这个风险，百分比不对应。
    #
    # 下面两个数值由队长拍板（VEW-67 评审 Q1，2026-10-11），依据：
    #   - 临界 10 GB = 容量规划文档（docs/plans/2026-10-05-…-capacity.md）里唯一一个政策
    #     数字「安全口径取**回填后剩余 ≥ 10 GB**」。把这条**必须留住的余量下限**直接当临界
    #     线，含义很干净：低于它就意味着我们把承诺要留住的余量吃掉了。文档自己写明该口径
    #     「偏保守、不是从数据反推的」，正适合当闸门线。
    #   - 不用 5 GB：它引的那次 5.0 GB 读数已被文档标为**失效**（复测 15 GB），且低于文档
    #     实测的同日波动幅度（约 10 GB）—— 8 GB 可用就能过闸门，下一次部署构建按同一份文档
    #     的推断就可能把盘吃穿。定在一个作废的读数上，等于自己给自己造盲区。
    #   - 警告 12 GB 落在「下限（10）之上、常态（13–15）之下」。生产 / 实测常态区间就是
    #     13–15 GB（2026-10-11 实测 13.09 GB；6 天前文档复测 15 GB）。warn 定 15 会让
    #     **常态下每次部署都打 warning** —— 一条什么都没坏时也亮的告警，正是通道被忽略的
    #     方式，而这条闸门是仓库内唯一的通道。2 GB 预警带的作用是提前开启「腾空间还是扩盘」
    #     这个对话，不是精确预报。
    #   - 临界线敢取政策下限，是因为 post-prune 判红发生在**部署完成之后**（两个 workflow
    #     里闸门都在收尾位置），它不拦发布，只把运行标红并通知。
    #   两侧（后端 + 部署闸门）共用这两个键，改一处记得同步另一处（有测试钉住一致）。
    DISK_HEADROOM_WARN_GB: float = 12.0
    DISK_HEADROOM_CRITICAL_GB: float = 10.0
    DISK_HEADROOM_EVENT_LIMIT: int = 100  # 容量事件环形缓冲上限
    DISK_HEADROOM_CRON: str = "*/10 * * * *"  # 余量采样周期（每10分钟，一次 statfs）

    # mootdx 镜像候选机制（VEW-55 / VEW-62）
    # 逗号分隔的 "ip:port"（或裸 ip，默认 7709 端口）。非空时**完整覆盖**内置
    # curated 列表：用于镜像池整体失效时的应急止血，代价是把主源收敛到配置的
    # 这几个镜像（单点）。要在保留内置列表的前提下追加镜像，用
    # MOOTDX_EXTRA_SERVERS。内置列表失效时会触发有界的公开镜像扫描
    # （见 astock_provider._mootdx_scan_candidates）。
    MOOTDX_SERVERS: str = ""
    # 逗号分隔的 "ip:port"，**追加**在内置 curated 列表之前（不覆盖）。用于把实测
    # 可用的外部镜像纳入候选池，同时保留 curated 作为回退（VEW-62）。镜像池是
    # 公开资源、会整体漂移，这条配置让运维能扩充池子而不必收敛到单点。
    MOOTDX_EXTRA_SERVERS: str = ""
    # 每次公开镜像扫描最多探测的镜像数；0 表示禁用扫描。
    # 候选先经一次并发 TCP 可达性预筛（VEW-62），死镜像在预筛阶段被剪掉，不再
    # 逐个吃满建连超时；因此默认放开到覆盖整个内置池（38 个），一轮扫描即可扫完
    # 全部候选，而不是像以前那样每轮只推进 5 个。
    MOOTDX_SCAN_LIMIT: int = 40
    # 两次公开镜像扫描之间的最小间隔（秒），避免镜像全挂时每次请求都做全量扫描。
    # 配合上面的快速失败，一轮扫描成本已从「数十秒」降到秒级，故由 1800s 收紧到
    # 300s，使镜像池的变化能在分钟级被感知。
    MOOTDX_SCAN_COOLDOWN: int = 300

    # 分钟级回测 P0：本地分钟库 + 每日增量采集（VEW-64）
    # 分钟库根目录。容器内 /app/data 是持久卷（vewealth-backend-data），重部署不丢；
    # 本地开发相对 backend/ 解析。
    MINUTE_LIBRARY_DIR: str = "data/minute_bars"
    # 默认关闭（VEW-64 裁定）：生产磁盘余量不足，首次上线不得自动开跑。
    # 实测（2026-10-04，ssh tencent-ollama）：/ 为单块 40 GB 盘、仅剩 5.6 GB，而分钟库
    # ≈13 GB/年/周期 —— 开跑后约 107 天写满 /，写满的是系统盘，postgres + backend +
    # frontend 会一起挂，不只是分钟库单独失败。且 PR base 为 dev/**，合并即触发生产部署，
    # 带着 True 合进去当晚 21:00 就会开跑。
    #
    # 打开条件（可机械判定）：生产 / 可用空间 ≥ 20 GB（≈13 GB/年 + ~7 GB 余量）。
    # 注（VEW-65 实测）：这里的 13 GB/年 与 5.6 GB 盘余量都已被后续实测推翻 ——
    # 真实行情下 1min 全市场约 4.8 GB/年（规划口径 5.4 GB），而盘余量同日两次读数
    # 从 5 GB 变到 15 GB（docker 构建活动主导，振幅约 10 GB）。本闸门的**数值**是否
    # 随之下调属于 P0 的决定，未擅自改动；重算依据见
    # docs/plans/2026-10-05-minute-backfill-p1-capacity.md。
    # 谁在何时打开：由队长 Venus 在容量满足后打开（扩盘 / 挂数据盘，或按裁定先回收
    # docker build cache、npm cache 等腾出空间），并**手工 force=True 跑首轮**（不走 cron）、
    # 亲自盯日志确认 elapsed_sec（夜间窗口余量）与盘余量，确认无误后再交由
    # MINUTE_COLLECT_CRON 自动接管。
    #
    # 不要「临时先关着」当默认：本系统没有自动重跑机制、调度只针对 date.today()，
    # 漏采的交易日不可补回，长期关闭等于 P0 交付物不生效 —— 必须由上述责任人显式打开。
    MINUTE_COLLECT_ENABLED: bool = False
    # 收盘后采集：晚于日线采集（20:00）与 universe 快照（20:40），
    # 保证当日股票池快照已落盘，采集按点状态选池。
    MINUTE_COLLECT_CRON: str = "0 21 * * 1-5"
    # 采集周期（分钟，逗号分隔），如 "1" 或 "1,5"。全市场 1min 单日 ≈ 1.4M 根。
    MINUTE_COLLECT_PERIODS: str = "1"
    # 并发取数线程数。共享 mootdx client 的取数由取数锁串行化（VEW-60），并发主要
    # 摊薄建连与解析开销，不改变网络串行事实。**不要调高**：线程只是在锁上排队，
    # 而源级探针（source_health）等锁的超时是 5s（_MOOTDX_PROBE_LOCK_TIMEOUT）——
    # 20 个线程排队时探针平均要等 ~12s，会在整个采集窗口内一直拿不到锁，
    # 使镜像熔断/恢复（VEW-62）失去健康信号。4 个线程的排队期望 ~2.4s，探针可用。
    MINUTE_COLLECT_WORKERS: int = 4
    # 单标的取数墙钟预算（秒）。批量任务无前端 15s 约束，比分钟链路的 12s 宽松，
    # 给镜像慢但可用的标的留余量。
    MINUTE_COLLECT_FETCH_BUDGET: float = 20.0
    # 每采集 N 个标的落盘一次并推进断点（限制内存峰值与重跑代价）。
    MINUTE_COLLECT_FLUSH_EVERY: int = 500
    # 单轮采集里「空结果」占全市场的比例上限。超过即认为源只坏了一部分（探针恰好
    # 落在好的那部分），本轮空结果改记可重试失败。正常日空结果只有个位数百分比
    # （停牌 / 退市），50% 不会误触发。
    MINUTE_COLLECT_EMPTY_RATIO_LIMIT: float = 0.5

    # 历史分钟数据回填（VEW-65 P1）
    # 与 MINUTE_COLLECT_ENABLED 同一思路：**默认不执行**。回填是一次性大范围跑批，
    # 写入量远超每日增量（全市场 1min 4 个月 ≈ 1.7 GB、5min 2 年 ≈ 2.8 GB，实测见
    # docs/plans/2026-10-05-minute-backfill-p1-capacity.md），且会把取数锁长时间占满，
    # 因此必须同时满足两个条件才会真正执行：本开关为 True **且** 调用方显式传
    # confirm=True。任何一个缺失都只产出计划、不取数、不落盘。
    #
    # 谁在何时打开：容量拍板后由队长 Venus 打开。打开前按 VEW-65 实测口径核对
    # 「一次性回填体积 + 至少一年的增量增长」（规划口径：1min 4 个月 1.8 GB +
    # 5min 2 年 2.9 GB = 4.7 GB；增量 5.4 + 1.5 = 6.9 GB/年），先跑 plan() 核对
    # 估算与盘余量，再按标的范围分批执行、盯日志。
    #
    # run() 自带盘余量硬校验（估算含一年增量，放不下即抛 BackfillRefused，除非显式
    # force=True），所以「忘了看盘余量」不会静默写满 —— 但**盘余量本身要先实测**：
    # 生产 / 的可用空间同日两次读数差约 10 GB（成因推断为 docker 构建活动，未实测峰值），
    # 单次 df 不能当闸门依据，量法、稳态占用复核与「策略性预留」的口径见
    # docs/plans/2026-10-05-minute-backfill-p1-capacity.md。
    MINUTE_BACKFILL_ENABLED: bool = False
    # 单标的单次取数墙钟预算（秒）。回填走「区间取数」，一次调用内部会翻多页，
    # 比每日采集的 20s 宽松；仍保留上界，避免坏镜像把单个标的拖成分钟级。
    MINUTE_BACKFILL_FETCH_BUDGET: float = 45.0
    # 区间取数的分块（日历日）。**不要调大**：取数锁在整段翻页期间一直被持有，
    # 源级探针等锁超时是 5s（_MOOTDX_PROBE_LOCK_TIMEOUT），块太大（如一次取 2 年
    # 5min = 30 页）会让探针在整个回填期间拿不到锁，使镜像熔断/恢复失去健康信号。
    # 30 个日历日 ≈ 21 个交易日 ≈ 5,000 根 1min ≈ 7 页，锁持有约 2–4s。
    MINUTE_BACKFILL_CHUNK_DAYS: int = 30
    # 并发取数线程数。与每日采集同理（VEW-60 取数锁），并发只摊薄建连与解析开销，
    # 不改变网络取数串行的事实；同样不要调高，否则线程都在锁上排队、探针拿不到锁。
    MINUTE_BACKFILL_WORKERS: int = 4
    # 每 N 个标的落盘一次（限制内存峰值）。回填一个标的产出的行数远多于每日采集
    # （1min 4 个月 ≈ 2 万行/标的），因此这里比 MINUTE_COLLECT_FLUSH_EVERY 小得多：
    # 100 标的 × 2 万行 ≈ 200 万行 ≈ 160 MB，是可控的内存峰值。
    MINUTE_BACKFILL_FLUSH_SYMBOLS: int = 100
    # 同一标的**连续**多少轮「块内覆盖不足」后转入 ``gapped``（有缺口完成）终态、
    # 不再重取。为什么必须有上限：块首缺失有两种成因，单标的判据分不开 ——
    #   · 可重试的：源端深度抖动、取数 offset 估偏；
    #   · 永久的：块首那段**停牌**，复牌后才有 bar（该块不是空的，list_date 也豁免不了）。
    # 没有上限时停牌标的永远停在 failed，每轮重取整段区间（1min 4 个月 = 23 块），
    # skipped 永远填不满，回填跑不完第二轮；运维上还与真实源故障长得一样。
    #
    # 计次**只**对「逐块块内覆盖不足」生效，也就是只对「可能是该标的自己的事」生效。
    # 源侧条件一律不计次、保持可重试：整区间取空、取数抛异常、**预算截断**（纯墙钟判据，
    # 慢但在线的镜像每块数据完整也会命中）、**整体覆盖不足**（源端深度）。否则源一慢/
    # 一浅，全市场就收敛到「有缺口完成」，而源恢复后取不回来 —— 正是回填要防的事。
    # 另有市场级占比兜底：本轮计次标的占本轮尝试数过半时视作源侧事件、整轮不计次。
    #
    # 3 轮是「给真故障留够重试、又不让永久缺口拖住长跑」的折中；调大只是多跑几轮取数。
    # 要重取已记 gapped 的标的：run(..., retry_gaps=True)。
    MINUTE_BACKFILL_MAX_ATTEMPTS: int = 3

    # 预警配置
    DEFAULT_ALERT_THRESHOLD: float = 0.7

    class Config:
        case_sensitive = True
        env_file = get_env_file()
        env_file_encoding = "utf-8"
        extra = "ignore"

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        # 如果 CORS_ORIGINS 是 JSON 字符串，解析它
        if isinstance(self.CORS_ORIGINS, str):
            try:
                self.CORS_ORIGINS = json.loads(self.CORS_ORIGINS)
            except json.JSONDecodeError:
                logger.warning("CORS_ORIGINS 格式错误，使用默认值")
                self.CORS_ORIGINS = ["http://localhost:3000"]


# 创建全局配置实例
settings = Settings()

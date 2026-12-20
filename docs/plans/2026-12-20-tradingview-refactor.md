# TradingView 风格重构（v2.0.0）

## 目标
将 VeWealth 从“页面 + 独立图表组件”重构为接近 TradingView 的分层架构：
图表核心只负责渲染，数据通过 Datafeed 注入；行情实时更新经由共享订阅层；
研究/指标定义、预警规则与工作区布局按 TradingView 的使用方式组织。

## 已完成（P0 / P1 / P2）

### P0 图表与数据层
- `frontend/app/chart/`
  - `ChartController.ts`：lightweight-charts v5 控制器，支持主图 + 成交量副图 + CYQ 副窗格、多窗格伸缩、主题切换、预警价格线、历史加载保持视口。
  - `datafeed/vewealthDatafeed.ts`：TradingView Datafeed API 风格适配（searchSymbols / resolveSymbol / getBars / getDepth / getCyq / subscribeBars）。
  - `primitives/volumeProfilePrimitive.ts`：Volume Profile + GMM 曲线/峰值/买卖区改为 Series Primitive 画布绘制。
  - `primitives/cyqPrimitive.ts`：CYQ 改为独立 Pane Primitive，与主图可见价格区间对齐。
  - `studies/registry.ts`：前端指标注册表，运行时优先读取 `GET /api/stock/studies`。
- `frontend/app/lib/apiClient.ts`：统一 axios 客户端（运行时 baseURL、自动 JWT、错误提取）。
- `frontend/app/lib/quoteStore.ts` + `useQuotes.ts`：全站共享行情 store，单轮询 + SSE 增量推送，页面隐藏时暂停。
- 后端 `GET /api/stock/quotes/stream`：SSE 行情流；`app/services/quote_stream.py`。

### P1 工作区、指标注册、预警
- `/depth` 重写为终端工作区：自选侧栏、最近访问、顶部搜索/周期/复权/指标栏、布局持久化（localStorage + URL 参数）。
- `GET /api/stock/studies` 与 `app/services/study_specs.py`：前后端统一指标 ID、默认参数与 GMM 阈值默认值。
- 条件预警规则：`alert_rules` 表（迁移 `0005`）、`/api/alerts/rules` CRUD、`AlertService` 定时评估（价格上/下破、GMM 买入/卖出区），图表价格线展示，工作区支持点选图表价格创建预警。
- 预警页升级为“规则 + 历史”双视图。

### P2 体验与主题
- 暗色终端主题：`ThemeToggle` + `globals.css` 暗色令牌 + 图表 palette 同步。
- 自选：分组字段（迁移 `0006`）、行内分组编辑、分组筛选、搜索、列显隐、排序持久化、迷你 sparkline（后端返回最近 20 个分钟收盘价）。
- 选股：本地保存筛选方案（策略/参数/板块/ST），复用统一 API 客户端。
- 首页指数行情接入共享 quote store。

## 后续可继续演进
- 将后端 REST 数据源进一步封装为 UDF 兼容端点，评估接入 Advanced Charts 授权。
- 自定义画线工具（趋势线/水平线）与布局序列化（primitive + JSON）。
- 前端可见区间 GMM 与服务端历史区间 GMM 的算法收敛为共享计算模块。
- 预警条件扩展更多指标条件，通知通道扩展站内/邮件。

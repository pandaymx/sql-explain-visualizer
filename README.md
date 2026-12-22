# sql-explain-visualizer

[![License](https://img.shields.io/badge/License-MITNC--1.0-orange.svg)](LICENSE)
[![CI](https://github.com/pandaymx/sql-explain-visualizer/actions/workflows/ci.yml/badge.svg)](https://github.com/pandaymx/sql-explain-visualizer/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Demo-GitHub%20Pages-blue.svg)](https://pandaymx.github.io/sql-explain-visualizer/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-336791.svg)](https://www.postgresql.org/)

**在线体验**：[https://pandaymx.github.io/sql-explain-visualizer/](https://pandaymx.github.io/sql-explain-visualizer/)

**PostgreSQL 18 `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` 火焰图 & 索引顾问** — 100% 零上传纯前端离线诊断工作台。

## 核心特性

- **零上传纯前端**：所有解析、火焰图渲染、诊断推理与报告导出均在浏览器标签页内存中完成，不发送任何网络请求，可放心粘贴生产环境执行计划。
- **宽容解析引擎**：支持标准 JSON 数组、`{ "Plan": ... }` 对象、双层转义字符串，以及直接从 `psql` 终端复制的带 `QUERY PLAN` / `---+` / `+` 换行符包裹输出。
- **交互式火焰图 / 冰柱图**：支持按 `耗时 ms` / `Buffer 块数` 切换维度，按 `热点` / `算子类别` / `估算偏差` 切换配色，双击缩放子树、面包屑导航、关键字高亮与 SVG 矢量导出。
- **执行树 & 热点排行表**：精确计算独占耗时（含并行 `Gather` Worker 修正与 `Actual Loops = 0` 过滤）与独占 Buffer 块数，内置 `SEQ SCAN`、`ROWS ×N`、`DISK SPILL`、`FILTER LOSS`、`LOSSY BITMAP`、`HEAP FETCHES` 等预警徽章。
- **Buffer / PG18 遥测面板**：8 KiB/块换算、Shared Hit Ratio 环形仪表盘、Planning Buffers、PG17/18 分项 I/O 读写耗时、WAL 写入量、JIT LLVM 拆解及 `SETTINGS` 非默认参数展示。
- **智能索引与调优顾问**：自动生成遵循 **ESR 原则**（等值 → 排序 → 范围）与部分索引谓词的 `CREATE INDEX CONCURRENTLY` DDL，覆盖 `pg_trgm` GIN、`jsonb_path_ops` GIN、表达式索引、`pgvector` HNSW、PG18 扩展统计信息 `CREATE STATISTICS`、`VACUUM (ANALYZE)`、`work_mem` 估算、Nested Loop 爆炸、JIT 负优化及并行 Worker 争用等 12 条核心规则。
- **Before / After 对比**：双栏粘贴优化前后 JSON，一键计算执行加速倍数、物理读降幅、Temp 溢出消除与 Top 热点变化。
- **一键导出**：支持导出完整 `.sql` 优化脚本（不包裹事务块，附 `lock_timeout` 防护）、Markdown 性能诊断报告与火焰图 SVG。

## 推荐采集命令（PG18）

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE, SETTINGS, FORMAT JSON)
SELECT ...;
```

## 本地运行与构建

```bash
# 安装依赖
bun install

# 启动开发服务器（http://localhost:4190）
bun run dev

# 运行单元测试
bun test

# 类型检查
bun run typecheck

# 构建纯静态产物（dist/）
bun run build
```

> 说明：`vite.config.ts` 已配置 `base: './'`，`dist/` 目录可部署至任意静态路径或本地离线服务。

# Supabase 数据库迁移与种子

诈骗知识图谱（工作包二 · 方向 B）的存储层由两张表承载：`entities`（实体）、`edges`（实体关系边）。

> 说明：洞察页目前读取 `src/lib/graph/graph-data.json` 离线数据，演示无需数据库。
> 以下步骤用于把离线图谱落地为生产可查的 Supabase 表，供后续「在线建图 / 实时回溯」使用。

## 一、执行迁移（建表 + 只读 RLS）

在 Supabase Dashboard → SQL Editor 依次执行 `supabase/migrations/` 下的迁移文件。
与图谱相关的只有这一个：

```text
supabase/migrations/08_graph_tables.sql
```

它创建：

| 表 | 字段 | 说明 |
|---|---|---|
| `entities` | `id UUID, type, value, UNIQUE(type,value)` | 实体：domain/phone/bankcard/qrcode/fingerprint |
| `edges` | `src UUID, dst UUID, kind, weight` | 关系：CO_OCCURS / REUSES / SAME_OWNER |

两表均启用 RLS，只开放 `SELECT`（只读公开），与案例库策略一致。

## 二、灌入种子数据（离线图谱 → 表）

种子 SQL 已由 `scripts/graph-seed.ts` 从 `src/lib/graph/graph-data.json` 生成：

```text
supabase/seed/08_graph_seed.sql   （49 个实体 + 57 条边，幂等）
```

两种执行方式：

1. 直接在 Supabase SQL Editor 粘贴执行 `08_graph_seed.sql`。
2. 或重新生成后执行（图数据更新时）：

```bash
npm run graph:seed      # 重新生成 supabase/seed/08_graph_seed.sql
```

种子 SQL 使用 `ON CONFLICT DO NOTHING`，可重复执行不产生重复数据。

## 三、验证

执行后在 SQL Editor 查询：

```sql
SELECT type, COUNT(*) FROM entities GROUP BY type;
SELECT kind, COUNT(*) FROM edges GROUP BY kind;
```

预期：节点分布 `fingerprint 37 / domain 8 / phone 3 / qrcode 1`，边 `CO_OCCURS 37 / REUSES 20`。

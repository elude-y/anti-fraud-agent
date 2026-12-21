-- 工作包二 · 方向 B：诈骗知识图谱存储层（Supabase / Postgres，不上图数据库）
-- 对应需求文档 3.2 的 entities / edges 两张表
--
-- 实体类型：domain / phone / bankcard / qrcode / fingerprint
-- 边类型：CO_OCCURS（同案共现）/ REUSES（复用同一话术指纹）/ SAME_OWNER（同一收款账户或收款码）

-- gen_random_uuid() 在 Postgres 13+ 内置；若已启用 pgcrypto 也可用其版本
CREATE TABLE IF NOT EXISTS entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL,
  value TEXT NOT NULL,
  UNIQUE (type, value)
);

CREATE TABLE IF NOT EXISTS edges (
  src UUID REFERENCES entities(id) ON DELETE CASCADE,
  dst UUID REFERENCES entities(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  weight INT DEFAULT 1,
  PRIMARY KEY (src, dst, kind)
);

CREATE INDEX IF NOT EXISTS idx_entities_type ON entities(type);
CREATE INDEX IF NOT EXISTS idx_entities_value ON entities(value);
CREATE INDEX IF NOT EXISTS idx_edges_kind ON edges(kind);
CREATE INDEX IF NOT EXISTS idx_edges_src ON edges(src);
CREATE INDEX IF NOT EXISTS idx_edges_dst ON edges(dst);

-- 只读公开（与 04_kb_read_policies.sql 的案例库策略保持一致）
ALTER TABLE entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE edges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graph_entities_public_read" ON entities;
CREATE POLICY "graph_entities_public_read" ON entities FOR SELECT USING (true);

DROP POLICY IF EXISTS "graph_edges_public_read" ON edges;
CREATE POLICY "graph_edges_public_read" ON edges FOR SELECT USING (true);

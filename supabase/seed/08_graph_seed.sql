-- SafeAgent 诈骗知识图谱种子数据（由 scripts/graph-seed.ts 生成）
-- 生成时间：2026-12-21T14:16:51.472Z
-- 前置：先执行 supabase/migrations/08_graph_tables.sql 建表

BEGIN;

-- ===== 实体 ===== 
INSERT INTO entities (type, value) VALUES
  ('domain', 'cbgc.scol.com.cn'),
  ('fingerprint', '冒充公检法-C0T1U0A0'),
  ('fingerprint', '冒充公检法-C0T1U1A0'),
  ('fingerprint', '冒充公检法-C0T0U0A0'),
  ('domain', 'daan.cpd.com.cn'),
  ('fingerprint', '贷款/信用服务-C0T1U0A0'),
  ('fingerprint', '贷款/信用服务-C0T1U1A0'),
  ('fingerprint', '贷款/信用服务-C0T0U0A0'),
  ('domain', 'epaper.sxxynews.com.cn'),
  ('fingerprint', '快递理赔-C0T0U0A0'),
  ('fingerprint', '网络婚恋/交友-C0T0U0A0'),
  ('domain', 'news.cn'),
  ('fingerprint', '中奖-C0T0U0A0'),
  ('fingerprint', '中奖-C0T1U0A0'),
  ('fingerprint', '中奖-C0T1U1A0'),
  ('domain', 'm.gmw.cn'),
  ('fingerprint', '快递理赔-C1T0U0A0'),
  ('domain', 'news.cctv.cn'),
  ('fingerprint', '虚拟货币与AI伪造-C0T0U1A0'),
  ('fingerprint', '机票退改签-C0T1U1A0'),
  ('fingerprint', '机票退改签-C0T0U1A0'),
  ('fingerprint', '机票退改签-C0T0U0A0'),
  ('fingerprint', '虚拟货币与AI伪造-C0T1U0A0'),
  ('domain', 'news.ycwb.com'),
  ('fingerprint', 'ETC-C0T1U0A0'),
  ('fingerprint', 'ETC-C0T1U1A1'),
  ('fingerprint', 'ETC-C0T1U0A1'),
  ('fingerprint', '网络游戏交易-C0T0U0A0'),
  ('fingerprint', '网络游戏交易-C0T0U1A0'),
  ('fingerprint', '冒充领导/熟人-C0T1U0A0'),
  ('fingerprint', '网络游戏交易-C0T1U0A0'),
  ('fingerprint', '冒充领导/熟人-C0T0U0A0'),
  ('fingerprint', '网络游戏交易-C0T1U1A0'),
  ('qrcode', 'qr-f8b67972'),
  ('fingerprint', '刷单返利-C0T1U0A1'),
  ('fingerprint', '机票退改签-C1T1U0A0'),
  ('fingerprint', '机票退改签-C1T1U0A1'),
  ('fingerprint', '机票退改签-C1T0U1A1'),
  ('fingerprint', '正常服务-C0T1U0A0'),
  ('phone', '95588'),
  ('phone', '0261020001'),
  ('fingerprint', '正常服务-C0T0U0A0'),
  ('fingerprint', '银行-C0T1U0A0'),
  ('phone', '95555'),
  ('fingerprint', '银行-C0T0U0A0'),
  ('fingerprint', 'ETC-C1T0U1A1'),
  ('domain', 'news.youth.cn'),
  ('fingerprint', 'KYC/账户核验-C0T1U1A1'),
  ('fingerprint', 'ETC-C1T1U0A1')
ON CONFLICT (type, value) DO NOTHING;

-- ===== 边 ===== 
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'cbgc.scol.com.cn'
  AND b.type = 'fingerprint' AND b.value = '冒充公检法-C0T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'cbgc.scol.com.cn'
  AND b.type = 'fingerprint' AND b.value = '冒充公检法-C0T1U1A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'cbgc.scol.com.cn'
  AND b.type = 'fingerprint' AND b.value = '冒充公检法-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'daan.cpd.com.cn'
  AND b.type = 'fingerprint' AND b.value = '贷款/信用服务-C0T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'daan.cpd.com.cn'
  AND b.type = 'fingerprint' AND b.value = '贷款/信用服务-C0T1U1A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'daan.cpd.com.cn'
  AND b.type = 'fingerprint' AND b.value = '贷款/信用服务-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 4
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'epaper.sxxynews.com.cn'
  AND b.type = 'fingerprint' AND b.value = '快递理赔-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.cn'
  AND b.type = 'fingerprint' AND b.value = '中奖-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.cn'
  AND b.type = 'fingerprint' AND b.value = '中奖-C0T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.cn'
  AND b.type = 'fingerprint' AND b.value = '中奖-C0T1U1A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'm.gmw.cn'
  AND b.type = 'fingerprint' AND b.value = '快递理赔-C1T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.cctv.cn'
  AND b.type = 'fingerprint' AND b.value = '虚拟货币与AI伪造-C0T0U1A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.cctv.cn'
  AND b.type = 'fingerprint' AND b.value = '机票退改签-C0T1U1A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.cctv.cn'
  AND b.type = 'fingerprint' AND b.value = '机票退改签-C0T0U1A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.cctv.cn'
  AND b.type = 'fingerprint' AND b.value = '机票退改签-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.cctv.cn'
  AND b.type = 'fingerprint' AND b.value = '虚拟货币与AI伪造-C0T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'm.gmw.cn'
  AND b.type = 'fingerprint' AND b.value = '网络婚恋/交友-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.ycwb.com'
  AND b.type = 'fingerprint' AND b.value = 'ETC-C0T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.ycwb.com'
  AND b.type = 'fingerprint' AND b.value = 'ETC-C0T1U1A1'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.ycwb.com'
  AND b.type = 'fingerprint' AND b.value = 'ETC-C0T1U0A1'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'daan.cpd.com.cn'
  AND b.type = 'fingerprint' AND b.value = '网络游戏交易-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'daan.cpd.com.cn'
  AND b.type = 'fingerprint' AND b.value = '网络游戏交易-C0T0U1A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'qrcode' AND a.value = 'qr-f8b67972'
  AND b.type = 'fingerprint' AND b.value = '刷单返利-C0T1U0A1'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'm.gmw.cn'
  AND b.type = 'fingerprint' AND b.value = '机票退改签-C1T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'm.gmw.cn'
  AND b.type = 'fingerprint' AND b.value = '机票退改签-C1T1U0A1'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'm.gmw.cn'
  AND b.type = 'fingerprint' AND b.value = '机票退改签-C1T0U1A1'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'm.gmw.cn'
  AND b.type = 'fingerprint' AND b.value = '网络游戏交易-C0T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'm.gmw.cn'
  AND b.type = 'fingerprint' AND b.value = '网络游戏交易-C0T1U1A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'daan.cpd.com.cn'
  AND b.type = 'fingerprint' AND b.value = '冒充领导/熟人-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'daan.cpd.com.cn'
  AND b.type = 'fingerprint' AND b.value = '冒充领导/熟人-C0T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'phone' AND a.value = '95588'
  AND b.type = 'fingerprint' AND b.value = '正常服务-C0T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'phone' AND a.value = '0261020001'
  AND b.type = 'fingerprint' AND b.value = '正常服务-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'phone' AND a.value = '95555'
  AND b.type = 'fingerprint' AND b.value = '银行-C0T0U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'phone' AND a.value = '95588'
  AND b.type = 'fingerprint' AND b.value = '银行-C0T1U0A0'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 2
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'm.gmw.cn'
  AND b.type = 'fingerprint' AND b.value = 'ETC-C1T0U1A1'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'news.youth.cn'
  AND b.type = 'fingerprint' AND b.value = 'KYC/账户核验-C0T1U1A1'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'CO_OCCURS', 1
FROM entities a, entities b
WHERE a.type = 'domain' AND a.value = 'm.gmw.cn'
  AND b.type = 'fingerprint' AND b.value = 'ETC-C1T1U0A1'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '冒充公检法-C0T1U0A0'
  AND b.type = 'domain' AND b.value = 'cbgc.scol.com.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '贷款/信用服务-C0T1U0A0'
  AND b.type = 'domain' AND b.value = 'daan.cpd.com.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '贷款/信用服务-C0T1U1A0'
  AND b.type = 'domain' AND b.value = 'daan.cpd.com.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '贷款/信用服务-C0T0U0A0'
  AND b.type = 'domain' AND b.value = 'daan.cpd.com.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '快递理赔-C0T0U0A0'
  AND b.type = 'domain' AND b.value = 'epaper.sxxynews.com.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '网络婚恋/交友-C0T0U0A0'
  AND b.type = 'domain' AND b.value = 'm.gmw.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '中奖-C0T0U0A0'
  AND b.type = 'domain' AND b.value = 'news.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '中奖-C0T1U0A0'
  AND b.type = 'domain' AND b.value = 'news.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '中奖-C0T1U1A0'
  AND b.type = 'domain' AND b.value = 'news.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '快递理赔-C1T0U0A0'
  AND b.type = 'domain' AND b.value = 'm.gmw.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '虚拟货币与AI伪造-C0T0U1A0'
  AND b.type = 'domain' AND b.value = 'news.cctv.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '虚拟货币与AI伪造-C0T1U0A0'
  AND b.type = 'domain' AND b.value = 'news.cctv.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '网络游戏交易-C0T0U0A0'
  AND b.type = 'domain' AND b.value = 'daan.cpd.com.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '冒充领导/熟人-C0T1U0A0'
  AND b.type = 'domain' AND b.value = 'daan.cpd.com.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '网络游戏交易-C0T1U0A0'
  AND b.type = 'domain' AND b.value = 'm.gmw.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '冒充领导/熟人-C0T0U0A0'
  AND b.type = 'domain' AND b.value = 'daan.cpd.com.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '网络游戏交易-C0T1U1A0'
  AND b.type = 'domain' AND b.value = 'm.gmw.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '正常服务-C0T1U0A0'
  AND b.type = 'phone' AND b.value = '95588'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = '银行-C0T1U0A0'
  AND b.type = 'phone' AND b.value = '95588'
ON CONFLICT (src, dst, kind) DO NOTHING;
INSERT INTO edges (src, dst, kind, weight)
SELECT a.id, b.id, 'REUSES', 1
FROM entities a, entities b
WHERE a.type = 'fingerprint' AND a.value = 'ETC-C1T0U1A1'
  AND b.type = 'domain' AND b.value = 'm.gmw.cn'
ON CONFLICT (src, dst, kind) DO NOTHING;

COMMIT;

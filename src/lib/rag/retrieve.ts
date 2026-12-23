import type { RagMatch, RagPatternMatch, RagSearchResult } from "@/lib/contracts";
import { vectorSearchCases, type VectorSearchRow } from "@/lib/db/cases";
import { vectorSearchPatterns } from "@/lib/db/patterns";
import { isSupabaseConfigured } from "@/lib/db/supabase";
import { createEmbedding } from "@/lib/rag/embedding";
import { calcSignals, normalizeText } from "@/lib/rag/signals";
import { rerank } from "@/lib/rag/rerank";
import { searchMemory, searchMemoryPatterns, memoryStoreSize } from "@/lib/rag/memoryStore";
import { searchAntiFraudCases } from "@/lib/rag/search";
import { hydeQuery } from "./hyde";
import { mmrSelect } from "./mmr";

const MIN_RELEVANCE = 0.3;
const RRF_RANK_CONST = 60;

/**
 * 多查询 RRF 融合：把多个查询（HyDE 改写 + 原文归一化）各自向量检索后，
 * 用 Reciprocal Rank Fusion 按排名融合、按 id 去重；similarity 保留各查询中的
 * 最高余弦相似度（供后续 MIN_RELEVANCE 过滤与 rerank 使用）。
 */
async function searchCasesMulti(queries: string[], topK: number): Promise<VectorSearchRow[]> {
  const perQuery = await Promise.all(
    queries.map(async (q) => {
      const vec = await createEmbedding(q);
      return vectorSearchCases(vec, topK);
    }),
  );

  const fused = new Map<string, { row: VectorSearchRow; rrf: number }>();
  perQuery.forEach((rows) => {
    rows.forEach((row, rank) => {
      const existing = fused.get(row.id);
      if (existing) {
        existing.rrf += 1 / (RRF_RANK_CONST + rank + 1);
        if (Number(row.similarity) > Number(existing.row.similarity)) existing.row = row;
      } else {
        fused.set(row.id, { row, rrf: 1 / (RRF_RANK_CONST + rank + 1) });
      }
    });
  });

  return [...fused.values()]
    .sort((a, b) => b.rrf - a.rrf)
    .slice(0, topK)
    .map((entry) => entry.row);
}

/**
 * RAG 检索（合并 B 第二/三周 + C 第二周）：
 *   1) 联网：Supabase 向量检索（案例 match_cases + 话术 match_patterns）
 *   2) 离线：内存向量库兜底（B 的 memoryStore，案例 + 话术）
 *   3) 兜底：demo 关键词检索（C 的 search.ts）
 *   4) 重排：混合打分 + 可选 LLM（B 的 rerank）
 *   5) 信号：要素覆盖度 + 加权一致性（B 的 calcSignals）
 */
export async function rag_search(query: string): Promise<RagSearchResult> {
  const forcedOffline = process.env.RAG_OFFLINE === "1";
  // 向量编码前先归一化（谐音/拆字），让「信用咔」「点.击.认.领」能命中正常词库
  const embeddedQuery = normalizeText(query);
  // HyDE 查询改写：优先用改写后的检索文本，提升长尾/口语化话术召回（失败回退原文）
  const hyde = await hydeQuery(query);
  const searchQuery = hyde ? normalizeText(hyde) : embeddedQuery;
  let matches: RagMatch[] = [];
  let patterns: RagPatternMatch[] = [];
  let retrievalMode = "keyword-fallback";

  // 1. 联网路径：Supabase 向量检索（案例 + 话术）
  if (isSupabaseConfigured() && !forcedOffline) {
    try {
      const queryVec = await createEmbedding(searchQuery);
      // 多查询 RRF：HyDE 改写查询 + 原文归一化查询，双角度召回后融合（HyDE 失败则单查询）
      const queryList = hyde ? [searchQuery, embeddedQuery] : [searchQuery];

      // 案例检索与话术检索互不依赖，并行发起（C2：两次往返收敛为一次）
      const [casesState, patternsState] = await Promise.allSettled([
        searchCasesMulti(queryList, 8),
        vectorSearchPatterns(queryVec, 3),
      ]);

      // 案例检索失败仍走外层降级（内存库 / 关键词兜底）
      if (casesState.status === "rejected") throw casesState.reason;

      matches = casesState.value.map((item) => ({
        caseId: item.id,
        title: item.title,
        category: item.category,
        riskLabel: item.risk_label as RagMatch["riskLabel"],
        content: item.content,
        similarity: Number(item.similarity),
        source: item.source ?? "Supabase 案例库",
      })).filter((item) => item.similarity >= MIN_RELEVANCE);

      if (matches.length > 0) {
        retrievalMode = hyde ? "supabase-vector+hyde+rrf" : "supabase-vector+rrf";
      }

      // 话术模式单独兜底：它失败不应影响已拿到的案例结果
      if (patternsState.status === "fulfilled") {
        patterns = patternsState.value.map((r) => ({
          patternId: r.id,
          pattern: r.pattern,
          category: r.category,
          keywords: r.keywords ?? [],
          similarity: Number(Number(r.similarity).toFixed(4)),
        })).filter((item) => item.similarity >= MIN_RELEVANCE);
      } else {
        console.warn(`话术模式检索失败，改用内存库：${(patternsState.reason as Error)?.message ?? "请求失败"}`);
        patterns = searchMemoryPatterns(query, queryVec, 3);
      }
    } catch (err) {
      console.warn(`向量检索失败，降级内存库（${(err as Error).message}）`);
      matches = [];
    }
  }

  // 2. 离线兜底：内存向量库（案例 + 话术）
  if (matches.length === 0 && memoryStoreSize() > 0) {
    let queryVec: number[] | null = null;
    try {
      queryVec = await createEmbedding(searchQuery);
    } catch {
      queryVec = null;
    }
    matches = searchMemory(query, queryVec, 8).map((m) => ({
      caseId: m.caseId,
      title: m.title,
      category: m.category,
      riskLabel: m.riskLabel as RagMatch["riskLabel"],
      content: m.content,
      similarity: m.similarity,
      source: m.source ?? "本地案例库",
    })).filter((item) => item.similarity >= MIN_RELEVANCE);
    patterns = searchMemoryPatterns(query, queryVec, 3)
      .filter((item) => item.similarity >= MIN_RELEVANCE);
    if (matches.length > 0) retrievalMode = "memory-vector";
  }

  // 3. 最终兜底：demo 关键词检索（C 的 search.ts）
  if (matches.length === 0) {
    const fallback = searchAntiFraudCases(query);
    return { ...fallback, patterns, retrievalMode: "keyword-fallback" };
  }

  // 4. 重排（B 的 rerank：混合打分 + 可选 LLM）
  const reranked = await rerank(query, {
    matches,
    topSimilarity: 0,
    labelAgreement: 0,
    coverageScore: 0,
  });

  // 5. MMR 去冗余：避免 Top-K 里出现同一案件变体，再计算信号
  const deduped = mmrSelect(reranked.matches, 5);

  // 6. 信号（B 的 calcSignals，含 query 要素覆盖）
  const sig = calcSignals(deduped, query);
  return { matches: deduped, patterns, ...sig, retrievalMode };
}

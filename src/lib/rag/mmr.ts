// src/lib/rag/mmr.ts —— MMR（最大边际相关）去冗余
//
// 目的：Top-K 里避免出现 3 条同一案件的变体。用「相似度（相关性）」
// 与「与已选集合的最大文本重合（冗余度）」之间的权衡，逐条贪心选取。
// 文本重合用字符二元组重合率近似，无需额外 embedding，离线可算。

import type { RagMatch } from "@/lib/contracts";

function bigrams(text: string): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i < text.length - 1; i++) set.add(text.slice(i, i + 2));
  return set;
}

function textSimilarity(a: string, b: string): number {
  const A = bigrams(a);
  const B = bigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / Math.min(A.size, B.size);
}

export function mmrSelect(matches: RagMatch[], k: number, lambda = 0.7): RagMatch[] {
  if (matches.length <= k) return matches;
  const selected: RagMatch[] = [];
  const remaining = [...matches];

  while (selected.length < k && remaining.length > 0) {
    let bestIndex = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < remaining.length; i++) {
      const relevance = remaining[i].similarity;
      const maxSim = selected.length
        ? Math.max(...selected.map((s) => textSimilarity(s.content, remaining[i].content)))
        : 0;
      const score = lambda * relevance - (1 - lambda) * maxSim;
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    selected.push(remaining.splice(bestIndex, 1)[0]);
  }
  return selected;
}

import type { RAGChunkMatch } from '../ai/types';

export interface KnowledgeChunk {
  id: string;
  source: string;
  heading: string;
  content: string;
  tokens: string[];
  headingTokens: string[];
}

const STOPWORDS_PT = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'dos', 'das',
  'em', 'no', 'na', 'nos', 'nas', 'por', 'para', 'com', 'sem', 'sob', 'sobre',
  'e', 'ou', 'mas', 'que', 'se', 'como', 'quando', 'onde', 'qual', 'quais',
  'eu', 'voce', 'voces', 'ele', 'ela', 'nos', 'eles', 'elas', 'meu', 'minha',
  'seu', 'sua', 'seus', 'suas', 'isso', 'isto', 'esse', 'essa', 'este', 'esta',
  'sao', 'eh', 'ser', 'esta', 'estao', 'tem', 'tenho', 'ter', 'foi', 'vai',
  'mais', 'muito', 'muita', 'tambem', 'ja', 'nao', 'sim', 'ola', 'oi', 'bom', 'dia', 'boa', 'tarde', 'noite',
]);

export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(text: string): string[] {
  return normalizeText(text)
    .split(' ')
    .filter((token) => token.length >= 2 && !STOPWORDS_PT.has(token));
}

export function splitMarkdownIntoChunks(source: string, markdown: string): KnowledgeChunk[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let docTitle = source.replace(/\.md$/i, '');
  let currentHeading = docTitle;
  let buffer: string[] = [];
  const chunks: KnowledgeChunk[] = [];

  const flush = () => {
    const content = buffer.join('\n').trim();
    if (!content) return;
    const heading = currentHeading || docTitle;
    chunks.push({
      id: `${source}#${chunks.length + 1}`,
      source,
      heading,
      content,
      tokens: tokenize(`${heading} ${content}`),
      headingTokens: tokenize(heading),
    });
    buffer = [];
  };

  for (const line of lines) {
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1) {
      flush();
      docTitle = h1[1].trim();
      currentHeading = docTitle;
      continue;
    }

    const h23 = line.match(/^#{2,3}\s+(.+)$/);
    if (h23) {
      flush();
      currentHeading = `${docTitle} — ${h23[1].trim()}`;
      continue;
    }

    buffer.push(line);
  }

  flush();
  return chunks;
}

export function retrieveFromChunks(
  query: string,
  chunks: KnowledgeChunk[],
  topK = 4,
): RAGChunkMatch[] {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0 || chunks.length === 0) {
    return chunks.slice(0, topK).map((c) => ({
      id: c.id,
      source: c.source,
      heading: c.heading,
      content: c.content,
      score: 0,
    }));
  }

  const N = chunks.length;
  const avgDocLen = chunks.reduce((sum, c) => sum + Math.max(c.tokens.length, 1), 0) / N;
  const k1 = 1.5;
  const b = 0.75;

  // Document frequency for each query term
  const df = new Map<string, number>();
  for (const qt of new Set(queryTokens)) {
    let count = 0;
    for (const chunk of chunks) {
      if (chunk.tokens.some((t) => t === qt || (qt.length >= 4 && t.startsWith(qt)))) {
        count++;
      }
    }
    df.set(qt, count);
  }

  const scored: RAGChunkMatch[] = chunks.map((chunk) => {
    const docLen = Math.max(chunk.tokens.length, 1);
    let score = 0;

    for (const qt of queryTokens) {
      let tf = 0;
      for (const t of chunk.tokens) {
        if (t === qt) tf += 1;
        else if (qt.length >= 4 && t.startsWith(qt)) tf += 0.75;
      }

      if (tf === 0) continue;

      const docFreq = df.get(qt) || 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const bm25 = idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (docLen / avgDocLen))));

      // Extra boost when the term appears in the section heading
      const headingHit = chunk.headingTokens.some(
        (ht) => ht === qt || (qt.length >= 4 && ht.startsWith(qt)),
      );
      score += bm25 * (headingHit ? 1.6 : 1);
    }

    return {
      id: chunk.id,
      source: chunk.source,
      heading: chunk.heading,
      content: chunk.content,
      score: Number(score.toFixed(3)),
    };
  });

  const ranked = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  // Fallback to general company info if no lexical match was found
  if (ranked.length === 0) {
    return chunks
      .filter((c) => c.source.includes('empresa'))
      .slice(0, 2)
      .map((c) => ({
        id: c.id,
        source: c.source,
        heading: c.heading,
        content: c.content,
        score: 0,
      }));
  }

  return ranked;
}

// Load all markdown files from src/data/knowledge at build time
const rawKnowledgeFiles = import.meta.glob('../../data/knowledge/*.md', {
  query: '?raw',
  eager: true,
  import: 'default',
}) as Record<string, string>;

let cachedChunks: KnowledgeChunk[] | null = null;

export function getKnowledgeChunks(): KnowledgeChunk[] {
  if (cachedChunks) return cachedChunks;

  const chunks: KnowledgeChunk[] = [];
  for (const [filePath, content] of Object.entries(rawKnowledgeFiles)) {
    const fileName = filePath.split('/').pop() || filePath;
    chunks.push(...splitMarkdownIntoChunks(fileName, content));
  }
  cachedChunks = chunks;
  return chunks;
}

export function retrieveContext(query: string, topK = 4): RAGChunkMatch[] {
  return retrieveFromChunks(query, getKnowledgeChunks(), topK);
}

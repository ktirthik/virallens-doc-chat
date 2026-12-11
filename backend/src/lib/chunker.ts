const TARGET_TOKENS = 800;
const OVERLAP_TOKENS = 150;
// rough chars-per-token for latin text
const CPT = 4;
const TARGET_CHARS = TARGET_TOKENS * CPT;
const OVERLAP_CHARS = OVERLAP_TOKENS * CPT;

export interface Chunk {
  content: string;
  pageNumber: number;
  chunkIndex: number;
}

export function chunkText(text: string, startPage = 1): Chunk[] {
  const chunks: Chunk[] = [];
  // Split by double newline into paragraphs; track page by form-feeds
  const paragraphs = text.split(/\n{2,}|\f/);
  let page = startPage;
  let buffer = '';
  let chunkIndex = 0;
  let bufferPage = page;

  const flush = () => {
    if (buffer.trim()) {
      chunks.push({ content: buffer.trim(), pageNumber: bufferPage, chunkIndex: chunkIndex++ });
    }
  };

  for (const para of paragraphs) {
    if (para === '\f') { page++; continue; }
    const p = para.trim();
    if (!p) continue;
    if (p.includes('\f')) page++;

    if (buffer.length + p.length + 2 > TARGET_CHARS) {
      flush();
      // carry overlap from end of buffer
      buffer = buffer.slice(-OVERLAP_CHARS) + '\n\n' + p;
      bufferPage = page;
    } else {
      buffer = buffer ? buffer + '\n\n' + p : p;
    }
  }
  flush();
  return chunks;
}

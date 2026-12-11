import { env } from '../config/env';

export async function embed(text: string): Promise<number[]> {
  const res = await fetch(`${env.OLLAMA_URL}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'nomic-embed-text', input: text }),
  });
  if (!res.ok) throw new Error(`Ollama embed failed: ${res.status}`);
  const data = await res.json() as { embeddings: number[][] };
  return data.embeddings[0];
}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

export async function chat(messages: ChatMessage[]): Promise<string> {
  const res = await fetch(`${env.OLLAMA_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'qwen2.5:3b',
      messages,
      stream: false,
      options: { temperature: 0 },
      format: 'json',
    }),
  });
  if (!res.ok) throw new Error(`Ollama chat failed: ${res.status}`);
  const data = await res.json() as { message: { content: string } };
  return data.message.content;
}

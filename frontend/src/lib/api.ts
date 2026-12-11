const BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('token');
}

export function setToken(t: string) { localStorage.setItem('token', t); }
export function clearToken() { localStorage.removeItem('token'); localStorage.removeItem('user'); }
export function setUser(u: object) { localStorage.setItem('user', JSON.stringify(u)); }
export function getUser<T>(): T | null {
  if (typeof window === 'undefined') return null;
  const s = localStorage.getItem('user');
  return s ? (JSON.parse(s) as T) : null;
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText })) as { error: string };
    throw new Error(err.error ?? res.statusText);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export interface AuthResponse { token: string; user: { id: string; email: string } }
export const api = {
  register: (email: string, password: string) =>
    req<AuthResponse>('POST', '/api/auth/register', { email, password }),
  login: (email: string, password: string) =>
    req<AuthResponse>('POST', '/api/auth/login', { email, password }),

  listDocuments: () => req<Document[]>('GET', '/api/documents'),
  getDocument: (id: string) => req<Document>('GET', `/api/documents/${id}`),
  deleteDocument: (id: string) => req<void>('DELETE', `/api/documents/${id}`),
  uploadDocument: async (file: File): Promise<Document> => {
    const form = new FormData();
    form.append('file', file);
    const token = getToken();
    const res = await fetch(`${BASE}/api/documents`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText })) as { error: string };
      throw new Error(err.error ?? res.statusText);
    }
    return res.json() as Promise<Document>;
  },

  chat: (query: string, documentIds?: string[]) =>
    req<ChatResponse>('POST', '/api/chat', { query, documentIds }),
  chatHistory: () => req<ChatMessage[]>('GET', '/api/chat/history'),
  clearHistory: () => req<void>('DELETE', '/api/chat/history'),
};

export interface Document {
  id: string;
  filename: string;
  version: number;
  is_active: boolean;
  summary: string | null;
  suggested_questions: string[];
  status: 'processing' | 'ready' | 'failed';
  created_at: string;
}

export interface Citation {
  documentId: string;
  filename: string;
  pageNumber: number;
  quote: string;
}

export interface ChatResponse {
  answer: string;
  grounded: boolean;
  citations: Citation[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  created_at: string;
}

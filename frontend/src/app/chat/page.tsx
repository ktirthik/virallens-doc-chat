'use client';
import { useState, useEffect, useRef, useCallback, DragEvent, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  FileText, Upload, Trash2, ChevronRight, ChevronDown,
  FileSearch, X, LogOut, MessageSquare, AlertCircle,
} from 'lucide-react';
import {
  api, clearToken, Document, Citation, ChatMessage, ChatResponse,
} from '@/lib/api';

// ── types ──────────────────────────────────────────────────────────────────

interface LocalMessage {
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  grounded?: boolean;
}

interface DeleteModal { docId: string; filename: string }
interface ActiveCitation extends Citation { version?: number }

// ── helpers ────────────────────────────────────────────────────────────────

function StatusDot({ status }: { status: Document['status'] }) {
  const color = status === 'ready' ? 'bg-green-500' : status === 'failed' ? 'bg-red-400' : 'bg-amber-400 animate-pulse';
  return <span className={`inline-block w-2 h-2 rounded-full ${color}`} />;
}

// ── component ──────────────────────────────────────────────────────────────

export default function ChatPage() {
  const router = useRouter();
  const [docs, setDocs] = useState<Document[]>([]);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [expandedSummaries, setExpandedSummaries] = useState<Set<string>>(new Set());
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [deleteModal, setDeleteModal] = useState<DeleteModal | null>(null);
  const [activeCitation, setActiveCitation] = useState<ActiveCitation | null>(null);
  const [uploadError, setUploadError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const pollRef = useRef<NodeJS.Timeout | null>(null);

  // Guard: redirect if not authed
  useEffect(() => {
    if (!localStorage.getItem('token')) router.replace('/auth/login');
  }, [router]);

  // Load docs + history
  useEffect(() => {
    api.listDocuments().then(setDocs).catch(() => {});
    api.chatHistory().then(rows => {
      setMessages(rows.map((m: ChatMessage) => ({
        role: m.role,
        content: m.content,
        citations: m.citations ?? [],
      })));
    }).catch(() => {});
  }, []);

  // Poll processing docs
  useEffect(() => {
    const processing = docs.filter(d => d.status === 'processing');
    if (!processing.length) { if (pollRef.current) clearInterval(pollRef.current); return; }
    pollRef.current = setInterval(async () => {
      const updated = await api.listDocuments().catch(() => null);
      if (updated) setDocs(updated);
    }, 3000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [docs]);

  // Scroll to bottom on new messages
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    setUploadError('');
    const arr = Array.from(files);
    for (const file of arr) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (!['pdf', 'docx', 'txt', 'md'].includes(ext)) {
        setUploadError(`Unsupported file type: .${ext}`);
        continue;
      }
      try {
        const doc = await api.uploadDocument(file);
        setDocs(prev => {
          // Replace old active doc with same filename, prepend new
          const filtered = prev.filter(d => !(d.filename === doc.filename && d.is_active));
          return [doc, ...filtered];
        });
      } catch (err: unknown) {
        setUploadError(err instanceof Error ? err.message : 'Upload failed');
      }
    }
  }, []);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files) handleFiles(e.dataTransfer.files);
  };

  async function confirmDelete() {
    if (!deleteModal) return;
    await api.deleteDocument(deleteModal.docId).catch(() => {});
    setDocs(prev => prev.filter(d => d.id !== deleteModal.docId));
    if (activeCitation?.documentId === deleteModal.docId) setActiveCitation(null);
    setDeleteModal(null);
  }

  function toggleCheck(id: string) {
    setCheckedIds(prev => {
      const s = new Set(prev);
      s.has(id) ? s.delete(id) : s.add(id);
      return s;
    });
  }

  function toggleSummary(id: string) {
    setExpandedSummaries(prev => {
      const s = new Set(prev);
      s.has(id) ? s.delete(id) : s.add(id);
      return s;
    });
  }

  async function sendMessage(text: string) {
    if (!text.trim() || loading) return;
    setInput('');
    setLoading(true);
    const userMsg: LocalMessage = { role: 'user', content: text, citations: [] };
    setMessages(prev => [...prev, userMsg]);

    const docIds = checkedIds.size > 0 ? Array.from(checkedIds) : undefined;
    try {
      const res: ChatResponse = await api.chat(text, docIds);
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: res.answer,
        citations: res.citations,
        grounded: res.grounded,
      }]);
    } catch (err: unknown) {
      setMessages(prev => [...prev, {
        role: 'assistant',
        content: err instanceof Error ? err.message : 'Error getting response',
        citations: [],
        grounded: false,
      }]);
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    sendMessage(input);
  }

  function logout() {
    clearToken();
    router.replace('/auth/login');
  }

  const readyDocs = docs.filter(d => d.status === 'ready');
  const suggestedQuestions = readyDocs
    .flatMap(d => d.suggested_questions ?? [])
    .slice(0, 5);

  // ── render ────────────────────────────────────────────────────────────────

  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">

      {/* ── LEFT SIDEBAR ── */}
      <aside className="w-72 flex-shrink-0 bg-white border-r border-gray-200 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-blue-600" />
            <span className="font-semibold text-sm text-gray-900">DocChat</span>
          </div>
          <button onClick={logout} title="Log out" className="p-1 hover:bg-gray-100 rounded-lg text-gray-400 hover:text-gray-600 transition-colors">
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        {/* Drop zone */}
        <div
          className={`mx-3 mt-3 rounded-xl border-2 border-dashed p-4 text-center cursor-pointer transition-colors ${
            dragActive ? 'border-blue-400 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
          }`}
          onClick={() => fileInputRef.current?.click()}
          onDragEnter={e => { e.preventDefault(); setDragActive(true); }}
          onDragOver={e => { e.preventDefault(); setDragActive(true); }}
          onDragLeave={() => setDragActive(false)}
          onDrop={onDrop}
        >
          <Upload className="w-5 h-5 text-gray-400 mx-auto mb-1" />
          <p className="text-xs text-gray-500">Drop files or <span className="text-blue-600 font-medium">browse</span></p>
          <p className="text-xs text-gray-400 mt-0.5">PDF, DOCX, TXT, MD</p>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.txt,.md"
          className="hidden"
          onChange={e => e.target.files && handleFiles(e.target.files)}
        />
        {uploadError && (
          <p className="mx-3 mt-2 text-xs text-red-600 flex items-center gap-1">
            <AlertCircle className="w-3 h-3 flex-shrink-0" />{uploadError}
          </p>
        )}

        {/* Doc list */}
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
          {docs.length === 0 && (
            <p className="text-xs text-gray-400 text-center mt-6">No documents yet</p>
          )}
          {docs.map(doc => (
            <div key={doc.id} className="rounded-lg border border-gray-100 bg-gray-50 hover:bg-gray-100 transition-colors">
              <div className="flex items-center gap-2 px-2 py-2">
                <input
                  type="checkbox"
                  checked={checkedIds.has(doc.id)}
                  onChange={() => toggleCheck(doc.id)}
                  className="rounded text-blue-600 cursor-pointer"
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <StatusDot status={doc.status} />
                    <span className="text-xs font-medium text-gray-800 truncate">{doc.filename}</span>
                    <span className="text-xs text-gray-400 bg-gray-200 px-1.5 py-0.5 rounded-full flex-shrink-0">
                      v{doc.version}
                    </span>
                  </div>
                </div>
                {doc.summary && (
                  <button
                    onClick={() => toggleSummary(doc.id)}
                    className="text-gray-400 hover:text-gray-600 flex-shrink-0"
                  >
                    {expandedSummaries.has(doc.id)
                      ? <ChevronDown className="w-3.5 h-3.5" />
                      : <ChevronRight className="w-3.5 h-3.5" />}
                  </button>
                )}
                <button
                  onClick={() => setDeleteModal({ docId: doc.id, filename: doc.filename })}
                  className="text-gray-300 hover:text-red-500 flex-shrink-0 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {expandedSummaries.has(doc.id) && doc.summary && (
                <div className="px-3 pb-2 text-xs text-gray-600 leading-relaxed border-t border-gray-100 pt-2">
                  {doc.summary}
                </div>
              )}
            </div>
          ))}
        </div>

        {checkedIds.size > 0 && (
          <div className="px-3 py-2 border-t border-gray-100 text-xs text-blue-600 font-medium">
            Filtering by {checkedIds.size} doc{checkedIds.size > 1 ? 's' : ''}
          </div>
        )}
      </aside>

      {/* ── CENTER CHAT ── */}
      <main className="flex-1 flex flex-col min-w-0">
        {/* Chat messages */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {messages.length === 0 && (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <MessageSquare className="w-10 h-10 text-gray-300 mb-4" />
              <h2 className="text-lg font-medium text-gray-700 mb-1">Ask your documents anything</h2>
              <p className="text-sm text-gray-400 mb-6">Upload files in the sidebar, then ask a question</p>
              {suggestedQuestions.length > 0 && (
                <div className="space-y-2 w-full max-w-lg">
                  <p className="text-xs text-gray-400 font-medium uppercase tracking-wide mb-3">Suggested questions</p>
                  {suggestedQuestions.map((q, i) => (
                    <button
                      key={i}
                      onClick={() => sendMessage(q)}
                      className="w-full text-left px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-blue-50 hover:border-blue-200 text-sm text-gray-700 transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {messages.map((msg, i) => (
            <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-2xl w-full ${msg.role === 'user' ? 'ml-12' : 'mr-12'}`}>
                <div className={`rounded-2xl px-4 py-3 ${
                  msg.role === 'user'
                    ? 'bg-blue-600 text-white'
                    : 'bg-white border border-gray-200 text-gray-800'
                }`}>
                  {msg.role === 'user' ? (
                    <p className="text-sm">{msg.content}</p>
                  ) : (
                    <div className="prose prose-sm max-w-none prose-table:overflow-auto">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          table: ({ children }) => (
                            <div className="overflow-x-auto my-2">
                              <table className="text-xs border-collapse w-full">{children}</table>
                            </div>
                          ),
                          th: ({ children }) => (
                            <th className="border border-gray-200 bg-gray-50 px-2 py-1 text-left font-semibold">{children}</th>
                          ),
                          td: ({ children }) => (
                            <td className="border border-gray-200 px-2 py-1">{children}</td>
                          ),
                          code: ({ children, className }) => {
                            const isBlock = className?.includes('language-');
                            return isBlock
                              ? <code className="block bg-gray-50 rounded px-3 py-2 text-xs overflow-x-auto">{children}</code>
                              : <code className="bg-gray-100 rounded px-1 py-0.5 text-xs font-mono">{children}</code>;
                          },
                        }}
                      >
                        {msg.content}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>

                {/* Citation chips */}
                {msg.role === 'assistant' && msg.citations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2 ml-1">
                    {msg.citations.map((c, ci) => {
                      const isActive =
                        activeCitation?.documentId === c.documentId &&
                        activeCitation?.pageNumber === c.pageNumber &&
                        activeCitation?.quote === c.quote;
                      const docVersion = docs.find(d => d.id === c.documentId)?.version;
                      return (
                        <button
                          key={ci}
                          onClick={() => setActiveCitation(isActive ? null : { ...c, version: docVersion })}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium border transition-colors ${
                            isActive
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-gray-600 border-gray-200 hover:border-blue-300 hover:text-blue-600'
                          }`}
                        >
                          <FileSearch className="w-3 h-3" />
                          {c.filename}, p.{c.pageNumber}
                        </button>
                      );
                    })}
                  </div>
                )}

                {msg.role === 'assistant' && !msg.grounded && (
                  <p className="text-xs text-gray-400 mt-1 ml-1 flex items-center gap-1">
                    <AlertCircle className="w-3 h-3" /> No relevant content found
                  </p>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex justify-start">
              <div className="bg-white border border-gray-200 rounded-2xl px-4 py-3">
                <div className="flex gap-1">
                  {[0, 1, 2].map(i => (
                    <span key={i} className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce"
                      style={{ animationDelay: `${i * 0.15}s` }} />
                  ))}
                </div>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div className="border-t border-gray-200 bg-white px-6 py-4">
          <form onSubmit={onSubmit} className="flex gap-3">
            <input
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="Ask a question about your documents…"
              className="flex-1 px-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-gray-50"
              disabled={loading}
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition-colors"
            >
              Send
            </button>
          </form>
        </div>
      </main>

      {/* ── RIGHT DRAWER – Source Inspector ── */}
      {activeCitation && (
        <aside className="w-80 flex-shrink-0 bg-white border-l border-gray-200 flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
            <span className="text-sm font-semibold text-gray-900">Source</span>
            <button onClick={() => setActiveCitation(null)} className="p-1 hover:bg-gray-100 rounded-lg text-gray-400">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
            <div>
              <p className="text-xs text-gray-400 uppercase tracking-wide font-medium mb-1">Document</p>
              <p className="text-sm font-medium text-gray-800">{activeCitation.filename}</p>
              <div className="flex gap-3 mt-1">
                <span className="text-xs text-gray-500">Page {activeCitation.pageNumber}</span>
                {activeCitation.version && (
                  <span className="text-xs text-gray-400">v{activeCitation.version}</span>
                )}
              </div>
            </div>
            <div>
              <p className="text-xs text-gray-400 uppercase tracking-wide font-medium mb-2">Verbatim excerpt</p>
              <blockquote className="border-l-4 border-blue-400 bg-blue-50 px-3 py-2 rounded-r-lg">
                <p className="text-sm text-blue-900 leading-relaxed italic">&ldquo;{activeCitation.quote}&rdquo;</p>
              </blockquote>
            </div>
          </div>
        </aside>
      )}

      {/* ── DELETE MODAL ── */}
      {deleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center backdrop-blur-sm bg-black/30"
          onClick={() => setDeleteModal(null)}>
          <div className="bg-white rounded-2xl shadow-xl p-6 max-w-sm w-full mx-4"
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
                <Trash2 className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <h3 className="font-semibold text-gray-900">Delete document</h3>
                <p className="text-sm text-gray-500 truncate">{deleteModal.filename}</p>
              </div>
            </div>
            <p className="text-sm text-gray-600 mb-5">
              This will permanently erase the file and all indexed data. This cannot be undone.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteModal(null)}
                className="flex-1 py-2 rounded-xl border border-gray-200 text-sm text-gray-700 hover:bg-gray-50 transition-colors">
                Cancel
              </button>
              <button onClick={confirmDelete}
                className="flex-1 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-medium transition-colors">
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

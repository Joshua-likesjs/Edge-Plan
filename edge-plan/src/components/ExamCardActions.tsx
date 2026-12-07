'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Pencil, Trash2 } from 'lucide-react';

/**
 * Ações discretas de card de simulado: Renomear (edição inline) e Excluir
 * (com window.confirm). Usado na Home (/) e em /treino.
 */
export default function ExamCardActions({
  examId,
  currentTitle,
}: {
  examId: string;
  currentTitle: string;
}) {
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(currentTitle);
  const [loading, setLoading] = useState<'rename' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function saveRename() {
    const trimmed = title.trim();
    if (!trimmed) {
      setError('O título não pode ficar vazio.');
      return;
    }
    setLoading('rename');
    setError(null);
    try {
      const res = await fetch(`/api/exams/${examId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: trimmed }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Falha ao renomear.');
      } else {
        setRenaming(false);
        router.refresh();
      }
    } catch {
      setError('Erro de rede ao renomear.');
    }
    setLoading(null);
  }

  async function remove() {
    if (!window.confirm(`Excluir "${currentTitle}"? Questões e tentativas vinculadas também serão removidas.`)) {
      return;
    }
    setLoading('delete');
    setError(null);
    try {
      const res = await fetch(`/api/exams/${examId}`, { method: 'DELETE' });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error ?? 'Falha ao excluir.');
      } else {
        router.refresh();
      }
    } catch {
      setError('Erro de rede ao excluir.');
    }
    setLoading(null);
  }

  return (
    <div className="mt-3">
      {renaming ? (
        <div className="flex items-center gap-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveRename();
              if (e.key === 'Escape') setRenaming(false);
            }}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
            aria-label="Novo título do simulado"
          />
          <button
            type="button"
            onClick={saveRename}
            disabled={loading !== null}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-60"
          >
            {loading === 'rename' && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            Salvar
          </button>
          <button
            type="button"
            onClick={() => {
              setRenaming(false);
              setTitle(currentTitle);
              setError(null);
            }}
            disabled={loading !== null}
            className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-700"
          >
            Cancelar
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRenaming(true)}
            disabled={loading !== null}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 ring-1 ring-slate-200 transition-colors hover:bg-slate-50 hover:text-slate-700 disabled:opacity-60"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden />
            Renomear
          </button>
          <button
            type="button"
            onClick={remove}
            disabled={loading !== null}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 ring-1 ring-red-200 transition-colors hover:bg-red-50 disabled:opacity-60"
          >
            {loading === 'delete' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
            )}
            Excluir
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
    </div>
  );
}

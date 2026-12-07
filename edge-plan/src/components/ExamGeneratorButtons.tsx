'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Crosshair, Loader2, Sparkles } from 'lucide-react';

/**
 * Tarefa 2 — Botões de geração dinâmica de simulados.
 *
 * - "Gerar Novo Simulado Oficial (24q)": POST /api/exams/generate-official
 *   → exam mode='official', allow_discard=true, escada 8+6+6+4.
 * - "Gerar Simulado das Minhas Dificuldades": POST /api/exams/generate-difficulty-drill
 *   → exam mode='difficulty_drill', allow_discard=false (sem descarte),
 *   puxando topic_tags ativas (mastery_streak < 3).
 */
export default function ExamGeneratorButtons({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState<'official' | 'drill' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function generate(kind: 'official' | 'drill') {
    setLoading(kind);
    setError(null);
    try {
      const res = await fetch(
        kind === 'official' ? '/api/exams/generate-official' : '/api/exams/generate-difficulty-drill',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      );
      const data = (await res.json()) as { ok?: boolean; slug?: string; error?: string };
      if (!res.ok || !data.ok || !data.slug) {
        setError(data.error ?? 'Falha ao gerar o simulado.');
        setLoading(null);
        return;
      }
      router.push(`/simulado/${data.slug}`);
    } catch {
      setError('Erro de rede ao gerar o simulado.');
      setLoading(null);
    }
  }

  return (
    <div className={compact ? '' : 'space-y-3'}>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => generate('official')}
          disabled={loading !== null}
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading === 'official' ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Sparkles className="h-4 w-4" aria-hidden />
          )}
          Gerar Novo Simulado Oficial (24q)
        </button>
        <button
          type="button"
          onClick={() => generate('drill')}
          disabled={loading !== null}
          className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading === 'drill' ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Crosshair className="h-4 w-4" aria-hidden />
          )}
          Gerar Simulado das Minhas Dificuldades
        </button>
      </div>
      <p className="text-xs leading-relaxed text-slate-400">
        O simulado oficial sorteia 24 questões inéditas/menos vistas no formato do Edital 2027
        (Blocos 8+6+6+4, escada fácil → média → difícil → extra difícil, com descarte). O simulado
        de dificuldades monta uma bateria sem descarte com os tópicos ativos no seu radar
        (mastery_streak &lt; 3).
      </p>
      {error && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}
    </div>
  );
}

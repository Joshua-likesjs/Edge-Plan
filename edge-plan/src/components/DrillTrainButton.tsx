'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Crosshair, Loader2 } from 'lucide-react';

/**
 * "Treinar Dificuldades Agora" — dispara POST
 * /api/exams/generate-difficulty-drill e redireciona para o simulado
 * gerado (reusa o contrato do ExamGeneratorButtons, isolado em um único
 * botão para caber nas barras de navegação do resultado).
 */
export default function DrillTrainButton({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generateDrill() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/exams/generate-difficulty-drill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = (await res.json()) as { ok?: boolean; slug?: string; error?: string };
      if (!res.ok || !data.ok || !data.slug) {
        setError(data.error ?? 'Falha ao gerar o treino de dificuldades.');
        setLoading(false);
        return;
      }
      router.push(`/simulado/${data.slug}`);
    } catch {
      setError('Erro de rede ao gerar o treino de dificuldades.');
      setLoading(false);
    }
  }

  return (
    <div className="inline-flex flex-col">
      <button
        type="button"
        onClick={generateDrill}
        disabled={loading}
        className={
          compact
            ? 'inline-flex items-center gap-2 rounded-lg bg-red-600 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60'
            : 'inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60'
        }
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <Crosshair className="h-4 w-4" aria-hidden />
        )}
        Treinar Dificuldades Agora
      </button>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}

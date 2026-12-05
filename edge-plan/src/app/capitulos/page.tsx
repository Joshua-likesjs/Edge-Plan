import Link from 'next/link';
import { createServerClient } from '@/lib/supabase';
import { BookOpen, ChevronRight, Layers } from 'lucide-react';
import type { Chapter } from '@/types/database';

export const dynamic = 'force-dynamic';

/* ------------------------------------------------------------------ */
/* Rótulos dos volumes                                                 */
/* ------------------------------------------------------------------ */

const VOLUME_INFO: Record<number, { label: string; description: string }> = {
  1: {
    label: 'Volume 1 — Base',
    description:
      'Fundamentos operacionais: leitura crítica, lógica proposicional, matemática básica e geometria plana.',
  },
  2: {
    label: 'Volume 2 — Núcleo',
    description:
      'O coração da prova: raciocínio quantitativo avançado, probabilidade, combinações e interpretação de dados.',
  },
  3: {
    label: 'Volume 3 — Avançado',
    description:
      'Conteúdo de ponta e historicamente inédito: geometria espacial, cônicas, sequências e problemas de otimização.',
  },
};

/* ------------------------------------------------------------------ */
/* Página                                                              */
/* ------------------------------------------------------------------ */

export default async function CapitulosPage() {
  const supabase = createServerClient();

  // 18 capítulos com contagem de subtópicos via join.
  const { data: chapters } = await supabase
    .from('chapters')
    .select('id, code, volume, title, edital_topic, real_exam_frequency, subtopics ( id )')
    .order('volume', { ascending: true })
    .order('code', { ascending: true });

  const list = (chapters ?? []) as unknown as Array<
    Pick<Chapter, 'id' | 'code' | 'volume' | 'title' | 'edital_topic' | 'real_exam_frequency'> & {
      subtopics: Array<{ id: string }> | { id: string } | null;
    }
  >;

  // Agrupa por volume (1, 2, 3), preservando a ordem.
  const byVolume = new Map<number, typeof list>();
  for (const chapter of list) {
    const v = byVolume.get(chapter.volume) ?? [];
    v.push(chapter);
    byVolume.set(chapter.volume, v);
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* ============ Cabeçalho ============ */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <Link
            href="/"
            className="text-xs font-medium text-slate-400 hover:text-slate-600 hover:underline"
          >
            ← Central de Treino
          </Link>
          <h1 className="mt-2 flex items-center gap-2.5 text-2xl font-bold text-slate-900">
            <BookOpen className="h-6 w-6 text-blue-600" aria-hidden />
            Biblioteca de Capítulos & Decoders
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            As apostilas completas do Eixo Prova, organizadas em 18 capítulos e
            três volumes. Cada capítulo traz teoria contextualizada com tech,
            quadro de fórmulas (decoder), pegadinhas mapeadas da banca e uma
            revisão de 60 segundos para a véspera.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {byVolume.size === 0 && (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
            Nenhum capítulo cadastrado ainda. Faça o seed de conteúdo
            (chapters + subtopics) para popular a biblioteca.
          </p>
        )}

        {[...byVolume.entries()].map(([volume, chapters]) => {
          const info = VOLUME_INFO[volume] ?? {
            label: `Volume ${volume}`,
            description: '',
          };
          return (
            <section key={volume} className="mb-10" aria-labelledby={`vol-${volume}`}>
              <div className="mb-4">
                <h2
                  id={`vol-${volume}`}
                  className="flex items-center gap-2 text-lg font-semibold text-slate-900"
                >
                  <Layers className="h-5 w-5 text-slate-400" aria-hidden />
                  {info.label}
                </h2>
                <p className="mt-1 text-sm text-slate-500">{info.description}</p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {chapters.map((chapter) => {
                  const subtopicCount = Array.isArray(chapter.subtopics)
                    ? chapter.subtopics.length
                    : chapter.subtopics
                      ? 1
                      : 0;
                  const freq = chapter.real_exam_frequency;
                  return (
                    <Link
                      key={chapter.id}
                      href={`/capitulos/${chapter.code}`}
                      className="group flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-all hover:border-slate-400 hover:shadow"
                    >
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 font-mono text-xs font-bold text-slate-500">
                        {String(chapters.indexOf(chapter) + 1).padStart(2, '0')}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold leading-snug text-slate-900 group-hover:underline">
                          {chapter.title}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-slate-500">
                          {chapter.edital_topic}
                        </span>
                        <span className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                            {subtopicCount} subtópicos
                          </span>
                          {freq != null && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                freq >= 0.6
                                  ? 'bg-red-50 text-red-600'
                                  : freq >= 0.3
                                    ? 'bg-amber-50 text-amber-600'
                                    : 'bg-slate-50 text-slate-400'
                              }`}
                              title="Frequência em provas reais"
                            >
                              {Math.round(freq * 100)}% das provas
                            </span>
                          )}
                        </span>
                      </span>
                      <ChevronRight
                        className="mt-1 h-5 w-5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-500"
                        aria-hidden
                      />
                    </Link>
                  );
                })}
              </div>
            </section>
          );
        })}
      </main>
    </div>
  );
}

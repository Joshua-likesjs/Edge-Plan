import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createServerClient } from '@/lib/supabase';
import { ArrowLeft, Dumbbell, Sparkles } from 'lucide-react';
import ChapterTabs from '@/components/ChapterTabs';
import MathRenderer from '@/components/MathRenderer';
import type { Chapter, Subtopic } from '@/types/database';

export const dynamic = 'force-dynamic';

interface CapituloPageProps {
  params: Promise<{ code: string }>;
}

export default async function CapituloPage({ params }: CapituloPageProps) {
  const { code } = await params;
  const supabase = createServerClient();

  // Capítulo por código + seus subtópicos.
  const { data: chapter } = await supabase
    .from('chapters')
    .select(
      `id, code, volume, title, edital_topic, theory_md, formulas_card_md,
       traps_md, sixty_sec_review_md, real_exam_frequency,
       subtopics ( id, name, decoder_formula, decoder_tip, is_unprecedented )`,
    )
    .eq('code', decodeURIComponent(code))
    .maybeSingle();

  if (!chapter) notFound();

  const subtopics = ((chapter as unknown as { subtopics: Subtopic[] }).subtopics ?? []).slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  const meta = chapter as unknown as Chapter & { subtopics: Subtopic[] };
  const freq = meta.real_exam_frequency;

  return (
    <div className="min-h-screen bg-slate-50">
      {/* ============ Cabeçalho ============ */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <Link
            href="/capitulos"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-600 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
            Biblioteca de Capítulos
          </Link>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-slate-900 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-white">
              Volume {meta.volume}
            </span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 font-mono text-[10px] font-medium text-slate-500">
              {meta.code}
            </span>
            {freq != null && (
              <span
                className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${
                  freq >= 0.6
                    ? 'bg-red-50 text-red-600'
                    : freq >= 0.3
                      ? 'bg-amber-50 text-amber-600'
                      : 'bg-slate-50 text-slate-400'
                }`}
                title="Frequência em provas reais"
              >
                aparece em {Math.round(freq * 100)}% das provas reais
              </span>
            )}
          </div>

          <h1 className="mt-3 text-2xl font-bold leading-tight text-slate-900 sm:text-3xl">
            {meta.title}
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            Anexo II · {meta.edital_topic}
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-6">
        {/* ============ Abas do capítulo ============ */}
        <section aria-label="Conteúdo do capítulo">
          <ChapterTabs
            theory_md={meta.theory_md}
            formulas_card_md={meta.formulas_card_md}
            traps_md={meta.traps_md}
            sixty_sec_review_md={meta.sixty_sec_review_md}
          />
        </section>

        {/* ============ Subtópicos & Decoders ============ */}
        <section aria-labelledby="subtopicos">
          <h2
            id="subtopicos"
            className="flex items-center gap-2 text-lg font-semibold text-slate-900"
          >
            <Sparkles className="h-5 w-5 text-slate-400" aria-hidden />
            Decoders dos subtópicos ({subtopics.length})
          </h2>

          {subtopics.length === 0 ? (
            <p className="mt-3 rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">
              Este capítulo ainda não tem subtópicos cadastrados.
            </p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {subtopics.map((st) => (
                <div
                  key={st.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">{st.name}</h3>
                    {st.is_unprecedented && (
                      <span className="shrink-0 rounded-full bg-purple-50 px-2 py-0.5 text-[10px] font-semibold text-purple-600">
                        inédito
                      </span>
                    )}
                  </div>
                  {st.decoder_formula && (
                    <div className="mt-2 rounded-lg bg-slate-50 px-3 py-2">
                      <MathRenderer content={st.decoder_formula} className="text-sm" />
                    </div>
                  )}
                  {st.decoder_tip && (
                    <p className="mt-2 text-xs leading-relaxed text-slate-500">
                      <strong className="text-slate-600">Dica:</strong> {st.decoder_tip}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* ============ CTA de treino ============ */}
        <section
          aria-label="Treinar capítulo"
          className="rounded-2xl border border-green-200 bg-gradient-to-r from-green-50 to-white p-6"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Pronto para blindar este capítulo?
          </h2>
          <p className="mt-1 max-w-xl text-sm text-slate-600">
            Resolva questões reais dos subtópicos deste capítulo em uma sessão
            rápida, com correção Adalove e diagnóstico das armadilhas em que
            você caiu.
          </p>
          <Link
            href={`/treino?chapter=${encodeURIComponent(meta.code)}`}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-green-700"
          >
            <Dumbbell className="h-4 w-4" aria-hidden />
            Treinar Questões deste Capítulo
          </Link>
        </section>
      </main>
    </div>
  );
}

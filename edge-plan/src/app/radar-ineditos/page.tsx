import Link from 'next/link';
import { createServerClient } from '@/lib/supabase';
import { ArrowLeft, Dumbbell, Radar, ShieldAlert, Sparkles } from 'lucide-react';
import MathRenderer from '@/components/MathRenderer';
import type { Chapter, Question, Subtopic } from '@/types/database';

export const dynamic = 'force-dynamic';

/* ------------------------------------------------------------------ */
/* Tipos locais                                                        */
/* ------------------------------------------------------------------ */

/** Subtópico inédito com capítulo via join. */
type UnprecedentedSubtopic = Subtopic & {
  chapters: Pick<Chapter, 'code' | 'title' | 'volume'> | null;
};

/** Questão de exemplo vinculada ao subtópico inédito. */
interface SampleQuestion {
  id: string;
  external_code: string;
  difficulty_tag: Question['difficulty_tag'];
  examTitle: string;
}

/* ------------------------------------------------------------------ */
/* Página                                                              */
/* ------------------------------------------------------------------ */

export default async function RadarIneditosPage() {
  const supabase = createServerClient();

  // Subtópicos oficiais do Anexo II ainda sem incidência histórica.
  const { data: subtopics } = await supabase
    .from('subtopics')
    .select(
      `id, chapter_id, name, decoder_formula, decoder_tip, is_unprecedented,
       chapters ( code, title, volume )`,
    )
    .eq('is_unprecedented', true)
    .order('name', { ascending: true });

  const unprecedented = (subtopics ?? []) as unknown as UnprecedentedSubtopic[];

  // Questões disponíveis para treinar cada subtópico inédito.
  const { data: sampleQuestions } = await supabase
    .from('questions')
    .select('id, external_code, difficulty_tag, subtopic_id, exams ( title )')
    .limit(2000);

  const questionsBySubtopic = new Map<string, SampleQuestion[]>();
  for (const q of (sampleQuestions ?? []) as unknown as Array<
    SampleQuestion & { subtopic_id: string | null; exams: { title: string } | null }
  >) {
    if (!q.subtopic_id) continue;
    const list = questionsBySubtopic.get(q.subtopic_id) ?? [];
    list.push({
      id: q.id,
      external_code: q.external_code,
      difficulty_tag: q.difficulty_tag,
      examTitle: q.exams?.title ?? '',
    });
    questionsBySubtopic.set(q.subtopic_id, list);
  }

  // Ordena por volume do capítulo (base → avançado).
  unprecedented.sort((a, b) => (a.chapters?.volume ?? 9) - (b.chapters?.volume ?? 9));

  const withQuestions = unprecedented.filter(
    (st) => (questionsBySubtopic.get(st.id) ?? []).length > 0,
  ).length;

  return (
    <div className="min-h-screen bg-slate-50">
      {/* ============ Cabeçalho ============ */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-600 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
            Central de Treino
          </Link>
          <h1 className="mt-2 flex items-center gap-2.5 text-2xl font-bold text-slate-900">
            <Radar className="h-6 w-6 text-purple-600" aria-hidden />
            Radar de Assuntos Inéditos
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Tópicos oficiais do Anexo II do edital que ainda tiveram baixa
            incidência histórica em provas — como cônicas (hipérbole) e poliedros
            de Platão. É exatamente aqui que a banca costuma surpreender:
            blindar estes assuntos elimina o fator surpresa.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {unprecedented.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
            Nenhum subtópico marcado como inédito (<code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">is_unprecedented</code>).
            Atualize o seed de conteúdo para mapear os tópicos do Anexo II.
          </p>
        ) : (
          <>
            {/* Resumo */}
            <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border border-purple-200 bg-purple-50 px-5 py-4 text-sm text-purple-900">
              <span className="inline-flex items-center gap-2">
                <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden />
                <strong>{unprecedented.length}</strong> assunto(s) inédito(s) no radar
              </span>
              <span>
                <strong>{withQuestions}</strong> com questões de treino disponíveis
              </span>
            </div>

            {/* Cards dos inéditos */}
            <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {unprecedented.map((st) => {
                const questions = questionsBySubtopic.get(st.id) ?? [];
                return (
                  <li
                    key={st.id}
                    className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                  >
                    {/* Cabeçalho do card */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="text-base font-semibold leading-snug text-slate-900">
                          {st.name}
                        </h2>
                        <p className="mt-1 text-xs text-slate-400">
                          {st.chapters
                            ? `Volume ${st.chapters.volume} · ${st.chapters.title}`
                            : 'Capítulo não mapeado'}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-purple-100 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-purple-700">
                        inédito
                      </span>
                    </div>

                    {/* Decoder */}
                    {(st.decoder_formula || st.decoder_tip) && (
                      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                        <p className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                          <Sparkles className="h-3.5 w-3.5" aria-hidden />
                          Decoder
                        </p>
                        {st.decoder_formula && (
                          <MathRenderer content={st.decoder_formula} className="text-sm" />
                        )}
                        {st.decoder_tip && (
                          <p className="mt-2 text-xs leading-relaxed text-slate-600">
                            <strong>Dica:</strong> {st.decoder_tip}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Questões inéditas disponíveis */}
                    <div className="mt-4 flex-1">
                      {questions.length > 0 ? (
                        <>
                          <p className="text-xs font-medium text-slate-500">
                            {questions.length} questão(ões) inédita(s) para treino:
                          </p>
                          <ul className="mt-2 space-y-1.5">
                            {questions.slice(0, 3).map((q) => (
                              <li
                                key={q.id}
                                className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-xs"
                              >
                                <span className="truncate font-mono text-slate-600">
                                  {q.external_code}
                                </span>
                                <span className="shrink-0 text-slate-400">
                                  {q.examTitle}
                                </span>
                              </li>
                            ))}
                            {questions.length > 3 && (
                              <li className="px-3 text-xs text-slate-400">
                                + {questions.length - 3} outra(s)…
                              </li>
                            )}
                          </ul>
                        </>
                      ) : (
                        <p className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-xs text-slate-400">
                          Ainda sem questões cadastradas neste subtópico — o
                          decoder acima é sua defesa principal.
                        </p>
                      )}
                    </div>

                    {/* CTA */}
                    {questions.length > 0 && (
                      <Link
                        href={`/treino?subtopic=${st.id}&limit=5`}
                        className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-purple-700"
                      >
                        <Dumbbell className="h-4 w-4" aria-hidden />
                        Blinder com Bateria Focada
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}

import Link from 'next/link';
import { createServerClient } from '@/lib/supabase';
import { ArrowLeft, Crosshair, Dumbbell, TrendingDown, TrendingUp } from 'lucide-react';
import MathRenderer from '@/components/MathRenderer';
import ExamGeneratorButtons from '@/components/ExamGeneratorButtons';
import { DEFAULT_USER_ID } from '@/lib/user';
import type { Chapter, Subtopic } from '@/types/database';

export const dynamic = 'force-dynamic';

/* ------------------------------------------------------------------ */
/* Tipos locais                                                        */
/* ------------------------------------------------------------------ */

/** Linha de attempt_answer com questão + subtópico via join. */
type AnswerRow = {
  is_correct: boolean;
  is_discarded: boolean;
  questions: {
    subtopic_id: string | null;
    subtopics: Subtopic & { chapters: Pick<Chapter, 'code' | 'title'> | null } | null;
  } | null;
};

interface SubtopicStats {
  subtopic: Subtopic & { chapters: Pick<Chapter, 'code' | 'title'> | null };
  attempts: number;
  errors: number;
  /** Taxa de erro real: erros / tentativas (0–1). */
  errorRate: number;
}

/* ------------------------------------------------------------------ */
/* Página                                                              */
/* ------------------------------------------------------------------ */

export default async function DificuldadesPage() {
  const supabase = createServerClient();

  // Radar oficial por tópico (user_topic_difficulties) — gravado ao
  // finalizar cada simulado. MESMO user_id do finish (src/lib/user.ts).
  const { data: topicDifficulties, error: topicDifficultiesError } = await supabase
    .from('user_topic_difficulties')
    .select('topic_tag, mastery_streak, is_active, updated_at')
    .eq('user_id', DEFAULT_USER_ID)
    .order('updated_at', { ascending: false });

  if (topicDifficultiesError) {
    // Erro do Supabase nunca é silencioso: loga no servidor e sinaliza na UI.
    console.error('[dificuldades] falha ao ler user_topic_difficulties:', topicDifficultiesError.message);
  }
  const activeTopics = (topicDifficulties ?? []).filter((t) => t.is_active);
  const supersededTopics = (topicDifficulties ?? []).filter((t) => !t.is_active);

  // Todas as respostas com subtópico + capítulo (join duplo).
  // V1 sem auth: histórico global; V2 filtrará por user_id.
  const { data: answers } = await supabase
    .from('attempt_answers')
    .select(
      `is_correct, is_discarded,
       questions ( subtopic_id, subtopics ( id, chapter_id, name,
         decoder_formula, decoder_tip, is_unprecedented,
         chapters ( code, title ) ) )`,
    )
    .limit(5000);

  const rows = (answers ?? []) as unknown as AnswerRow[];

  // Agrupa por subtopic_id e calcula a taxa de erro real.
  const stats = new Map<string, SubtopicStats>();
  for (const row of rows) {
    const st = row.questions?.subtopics;
    if (!st || !row.questions?.subtopic_id) continue;
    const entry =
      stats.get(st.id) ??
      { subtopic: st, attempts: 0, errors: 0, errorRate: 0 };
    entry.attempts += 1;
    // Descarte não confirma nem refuta domínio: conta como erro "de
    // oportunidade"? Não — taxa de erro real considera apenas questões
    // respondidas (tentativas efetivas).
    if (!row.is_discarded) {
      if (!row.is_correct) entry.errors += 1;
    }
    stats.set(st.id, entry);
  }

  // Taxa de erro + ordenação do maior sangramento para o menor.
  // Só ranqueia subtópicos com ao menos 2 respostas (amostra mínima).
  const difficulties = [...stats.values()]
    .map((s) => ({
      ...s,
      errorRate: s.attempts > 0 ? s.errors / s.attempts : 0,
    }))
    .filter((s) => s.attempts >= 2)
    .sort((a, b) => b.errorRate - a.errorRate || b.attempts - a.attempts);

  const worst = difficulties[0];
  const totalAnalyzed = difficulties.length;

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
            <Crosshair className="h-6 w-6 text-red-600" aria-hidden />
            Aba de Dificuldades
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Diagnóstico de sangramento: taxa de erro real por subtópico,
            calculada sobre as suas tentativas (erros ÷ questões respondidas),
            ordenada do maior sangramento para o menor. Cada card traz o
            decoder do subtópico e uma bateria focada de 5 questões.
          </p>
          {/* Tarefa 2: geradores dinâmicos de simulado */}
          <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-5">
            <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-slate-400">
              Geradores dinâmicos
            </p>
            <ExamGeneratorButtons />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {/* ============ Radar por tópico (user_topic_difficulties) ============ */}
        <section aria-labelledby="radar-topicos" className="mb-8">
          <h2
            id="radar-topicos"
            className="flex items-center gap-2 text-lg font-semibold text-slate-900"
          >
            <Crosshair className="h-5 w-5 text-red-500" aria-hidden />
            Dificuldades salvas por tópico
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Atualizadas automaticamente ao final de cada simulado (erro, chute
            marcado ou acerto lento ativa o tópico; 3 acertos rápidos seguidos
            o superam).
          </p>

          {topicDifficultiesError && (
            <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <strong>Erro ao carregar dificuldades:</strong>{' '}
              {topicDifficultiesError.message} — verifique as policies/RLS da tabela
              <code className="mx-1 rounded bg-red-100 px-1 py-0.5 text-xs">user_topic_difficulties</code>
              e rode o SQL de migração (constraint UNIQUE e user_id padrão).
            </div>
          )}

          {activeTopics.length === 0 && !topicDifficultiesError ? (
            <p className="mt-3 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
              Nenhum tópico ativo no radar. Finalize um simulado para o sistema
              registrar suas dificuldades automaticamente.
            </p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {activeTopics.map((t) => (
                <span
                  key={t.topic_tag}
                  className="inline-flex items-center gap-2 rounded-full border border-red-200 bg-red-50 px-3 py-1.5 text-sm font-medium text-red-700"
                >
                  {t.topic_tag}
                  <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    streak {t.mastery_streak}/3
                  </span>
                </span>
              ))}
              {supersededTopics.map((t) => (
                <span
                  key={t.topic_tag}
                  className="inline-flex items-center gap-2 rounded-full border border-green-200 bg-green-50 px-3 py-1.5 text-sm font-medium text-green-700"
                >
                  {t.topic_tag}
                  <span className="text-[10px] font-semibold uppercase tracking-wide">
                    superado
                  </span>
                </span>
              ))}
            </div>
          )}
        </section>

        {difficulties.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
            Ainda não há dados suficientes para o diagnóstico. Complete ao menos
            um simulado (com respostas em subtópicos mapeados) para o radar de
            dificuldades calibrar seus pontos fracos.
          </p>
        ) : (
          <>
            {/* Resumo do sangramento */}
            {worst && worst.errorRate > 0 && (
              <div className="mb-6 flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-4">
                <TrendingDown className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden />
                <p className="text-sm leading-relaxed text-red-800">
                  <strong>Maior ponto de sangramento:</strong> {worst.subtopic.name} —{' '}
                  {Math.round(worst.errorRate * 100)}% de erro ({worst.errors} erros em{' '}
                  {worst.attempts} questões respondidas). Priorize a bateria focada
                  deste subtópico antes de avançar para conteúdo novo.
                </p>
              </div>
            )}

            {/* Lista de dificuldades */}
            <p className="mb-4 text-xs font-medium uppercase tracking-wide text-slate-400">
              {totalAnalyzed} subtópico(s) com amostra suficiente (≥ 2 respostas)
            </p>

            <ul className="space-y-3">
              {difficulties.map((d, i) => {
                const errorPct = Math.round(d.errorRate * 100);
                const severity =
                  errorPct >= 60
                    ? { bar: 'bg-red-600', chip: 'bg-red-50 text-red-700 ring-red-200', label: 'crítico' }
                    : errorPct >= 30
                      ? { bar: 'bg-amber-500', chip: 'bg-amber-50 text-amber-700 ring-amber-200', label: 'atenção' }
                      : { bar: 'bg-green-500', chip: 'bg-green-50 text-green-700 ring-green-200', label: 'controlado' };
                return (
                  <li
                    key={d.subtopic.id}
                    className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                  >
                    <div className="p-5">
                      {/* Linha 1: ranking + subtópico + capítulo */}
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-sm font-bold text-slate-500">
                            #{i + 1}
                          </span>
                          <div className="min-w-0">
                            <h2 className="text-base font-semibold leading-snug text-slate-900">
                              {d.subtopic.name}
                            </h2>
                            <p className="mt-0.5 truncate text-xs text-slate-400">
                              {d.subtopic.chapters?.title ?? 'Capítulo não mapeado'}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ring-1 ${severity.chip}`}
                        >
                          {severity.label}
                        </span>
                      </div>

                      {/* Linha 2: métricas */}
                      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                        <span className="inline-flex items-center gap-1.5">
                          <TrendingDown className="h-4 w-4 text-red-500" aria-hidden />
                          <strong className="font-semibold text-slate-900">{errorPct}%</strong>
                          <span className="text-slate-500">de erro real</span>
                        </span>
                        <span className="text-slate-400">
                          {d.errors} erro(s) · {d.attempts} respondida(s)
                        </span>
                      </div>

                      {/* Barra de gravidade */}
                      <div
                        className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
                        role="img"
                        aria-label={`Taxa de erro: ${errorPct}%`}
                      >
                        <div
                          className={`h-full rounded-full ${severity.bar}`}
                          style={{ width: `${Math.max(errorPct, 2)}%` }}
                        />
                      </div>

                      {/* Card Decoder embutido */}
                      {(d.subtopic.decoder_formula || d.subtopic.decoder_tip) && (
                        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                          <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                            Card Decoder
                          </p>
                          {d.subtopic.decoder_formula && (
                            <MathRenderer
                              content={d.subtopic.decoder_formula}
                              className="text-sm"
                            />
                          )}
                          {d.subtopic.decoder_tip && (
                            <p className="mt-2 text-xs leading-relaxed text-slate-600">
                              <strong>Dica:</strong> {d.subtopic.decoder_tip}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Linha 3: bateria focada */}
                      <div className="mt-4 flex items-center justify-between gap-3">
                        <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                          <TrendingUp className="h-3.5 w-3.5" aria-hidden />
                          treino focado corrige o sangramento mais rápido
                        </span>
                        <Link
                          href={`/treino?subtopic=${d.subtopic.id}&limit=5`}
                          className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-slate-700"
                        >
                          <Dumbbell className="h-4 w-4" aria-hidden />
                          Gerar Bateria Focada (5 Questões)
                        </Link>
                      </div>
                    </div>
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

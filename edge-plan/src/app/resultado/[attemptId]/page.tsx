import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createServerClient } from '@/lib/supabase';
import { detectKnownTerritoryDiscard, BLOCK_CONFIG } from '@/lib/scoring-engine';
import { computeDifficultyChanges } from '@/lib/difficulty-tracker';
import QuestionReviewCard, { type ReviewQuestion } from '@/components/QuestionReviewCard';
import DrillTrainButton from '@/components/DrillTrainButton';
import { AlarmClock, ArrowLeft, Award, CheckCircle2, Crosshair, Home, ListChecks, MapPin, XCircle } from 'lucide-react';
import type { AttemptAnswer, DistractorTrap, Question } from '@/types/database';

export const dynamic = 'force-dynamic';

interface ResultadoPageProps {
  params: Promise<{ attemptId: string }>;
}

/** Dados da resposta com questões e subtópicos via join. */
type AnswerWithQuestion = AttemptAnswer & {
  questions: Omit<Question, 'subtopic'> & {
    subtopics: Question['subtopic'];
  } | null;
};

export default async function ResultadoPage({ params }: ResultadoPageProps) {
  const { attemptId } = await params;
  const supabase = createServerClient();

  // 1. Tentativa + prova.
  const { data: attempt } = await supabase
    .from('exam_attempts')
    .select(
      `id, exam_id, mode, started_at, passada_1_at, finished_at,
       time_bank_left_seconds, total_answered, total_correct,
       penalties_applied, final_weighted_score, honest_score, gross_score,
       exams ( id, slug, title )`,
    )
    .eq('id', attemptId)
    .maybeSingle();

  if (!attempt) notFound();

  const exam = attempt.exams as unknown as { id: string; slug: string; title: string } | null;

  // 2. Respostas com questões (gabarito + armadilhas + resolução + subtópico).
  const { data: answers } = await supabase
    .from('attempt_answers')
    .select(
      `id, attempt_id, question_id, block_number, selected_option, is_discarded,
       is_penalized, is_correct, flagged_passada_2, flagged_topic_tags,
       time_spent_seconds,
       questions ( id, external_code, exam_id, subtopic_id, block_number,
         difficulty_tag, tags, topic_tags, points_value, statement_md, image_url, options,
         correct_option, distractor_traps, solution_md,
         subtopics ( id, name, decoder_formula, decoder_tip ) )`,
    )
    .eq('attempt_id', attemptId)
    .order('question_id');

  if (!answers) notFound();

  // 3. Acurácia histórica por subtópico (base para "território sabido"):
  //    proporção de acertos em tentativas anteriores. Em V1 (sem auth) usamos
  //    o histórico global como proxy; com auth, o filtro será por usuário.
  const { data: allAnswers } = await supabase
    .from('attempt_answers')
    .select('is_correct, questions ( subtopic_id )');
  const accuracyBySubtopic = new Map<string, { correct: number; total: number }>();
  for (const row of (allAnswers ?? []) as unknown as Array<{
    is_correct: boolean;
    questions: { subtopic_id: string | null } | null;
  }>) {
    const st = row.questions?.subtopic_id;
    if (!st) continue;
    const s = accuracyBySubtopic.get(st) ?? { correct: 0, total: 0 };
    s.total += 1;
    if (row.is_correct) s.correct += 1;
    accuracyBySubtopic.set(st, s);
  }
  const historicalAccuracy: Record<string, number> = {};
  for (const [st, s] of accuracyBySubtopic) {
    if (s.total > 0) historicalAccuracy[st] = s.correct / s.total;
  }

  // 4. Detector "X em Território Sabido".
  const territoryFlags = detectKnownTerritoryDiscard(
    (answers as unknown as AnswerWithQuestion[]).map((a) => ({
      question_id: a.question_id,
      subtopic_id: a.questions?.subtopic_id ?? null,
      block_number: a.block_number,
      selected_option: a.selected_option,
      is_discarded: a.is_discarded,
      is_correct: a.is_correct,
      is_penalized: a.is_penalized,
    })),
    historicalAccuracy,
  );

  // 5. Resumo das dificuldades salvas nesta tentativa — mesma regra pura
  //    usada pelo POST /api/attempt/finish (src/lib/difficulty-tracker.ts).
  const typedAnswers = answers as unknown as AnswerWithQuestion[];
  const difficultyChanges = computeDifficultyChanges(
    typedAnswers.map((a) => ({
      id: a.question_id,
      difficulty_tag: a.questions?.difficulty_tag ?? null,
      topic_tags: a.questions?.topic_tags ?? [],
    })),
    typedAnswers.map((a) => ({
      question_id: a.question_id,
      is_correct: a.is_correct,
      is_discarded: a.is_discarded,
      is_honesty_voided: a.is_correct && (a.flagged_topic_tags ?? []).length > 0,
      flagged_topic_tags: a.flagged_topic_tags ?? [],
      time_spent_seconds: a.time_spent_seconds ?? 0,
    })),
  );
  const difficultyLabel: Record<string, string> = {
    reset: 'zerada / marcada como dificuldade',
    slow_keep: 'mantida ativa (acerto lento)',
    advance: 'streak avançado (quase superada)',
  };

  // 6. Monta a lista de revisão por bloco.
  const reviewByBlock = new Map<number, ReviewQuestion[]>();
  for (const a of answers as unknown as AnswerWithQuestion[]) {
    const q = a.questions;
    if (!q) continue;
    const block = a.block_number ?? q.block_number ?? 0;

    // Armadilha em que o aluno caiu: distractor mapeado para a alternativa escolhida.
    const traps = (q.distractor_traps ?? []) as DistractorTrap[];
    const fallenTrap =
      !a.is_correct && a.selected_option
        ? traps.find((t) => t.option_key.toUpperCase() === a.selected_option?.toUpperCase()) ?? null
        : null;

    const question: Question = {
      ...q,
      options: (q.options ?? []) as Question['options'],
      subtopic: q.subtopics ?? null,
    };

    const list = reviewByBlock.get(block) ?? [];
    list.push({ question, answer: a, fallenTrap });
    reviewByBlock.set(block, list);
  }

  const blockNumbers = Object.keys(BLOCK_CONFIG)
    .map(Number)
    .sort((a, b) => a - b);

  // KPIs derivados.
  const totalQuestions = answers.length;
  const honestScore = attempt.honest_score ?? attempt.final_weighted_score ?? 0;
  const grossScore = attempt.gross_score ?? honestScore;
  const timeLeft = attempt.time_bank_left_seconds ?? 0;
  const minutesLeft = Math.floor(timeLeft / 60);

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      {/* ============ Cabeçalho ============ */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
            Folha de Prova Corrigida · {attempt.mode === 'real' ? 'Modo Real' : 'Modo Treino'}
          </p>
          <h1 className="mt-1 text-xl font-semibold text-slate-900 sm:text-2xl">
            {exam?.title ?? 'Simulado'}
          </h1>
          {attempt.passada_1_at && (
            <p className="mt-1 text-xs text-slate-500">
              Passada 1 concluída às{' '}
              {new Date(attempt.passada_1_at).toLocaleTimeString('pt-BR')} · prova finalizada às{' '}
              {attempt.finished_at
                ? new Date(attempt.finished_at).toLocaleTimeString('pt-BR')
                : '—'}
            </p>
          )}
        </div>
      </header>

      {/* ============ Navegação (topo) ============ */}
      <nav
        aria-label="Navegação do resultado"
        className="border-b border-slate-200 bg-slate-100/60"
      >
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 px-4 py-3 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-lg bg-white px-3.5 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Voltar para o Início
          </Link>
          <Link
            href="/dificuldades"
            className="inline-flex items-center gap-2 rounded-lg bg-white px-3.5 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
          >
            <Crosshair className="h-4 w-4 text-red-500" aria-hidden />
            Ver Minhas Dificuldades
          </Link>
          <DrillTrainButton compact />
        </div>
      </nav>

      <main className="mx-auto max-w-5xl px-4 sm:px-6">
        {/* ============ KPIs principais ============ */}
        <section
          className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5"
          aria-label="Indicadores principais"
        >
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2 text-slate-400">
              <ListChecks className="h-4 w-4" aria-hidden />
              <span className="text-xs font-medium uppercase tracking-wide">Respostas</span>
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {attempt.total_answered}
              <span className="text-sm font-normal text-slate-400"> / {totalQuestions}</span>
            </p>
          </div>

          <div className="rounded-2xl border border-green-200 bg-green-50 p-4 shadow-sm">
            <div className="flex items-center gap-2 text-green-600">
              <CheckCircle2 className="h-4 w-4" aria-hidden />
              <span className="text-xs font-medium uppercase tracking-wide">Acertos</span>
            </div>
            <p className="mt-2 text-2xl font-bold text-green-700">{attempt.total_correct}</p>
          </div>

          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm">
            <div className="flex items-center gap-2 text-red-600">
              <XCircle className="h-4 w-4" aria-hidden />
              <span className="text-xs font-medium uppercase tracking-wide">Penalizações</span>
            </div>
            <p className="mt-2 text-2xl font-bold text-red-600">{attempt.penalties_applied}</p>
          </div>

          <div className="rounded-2xl border border-slate-900 bg-slate-900 p-4 shadow-sm">
            <div className="flex items-center gap-2 text-slate-300">
              <Award className="h-4 w-4" aria-hidden />
              <span className="text-xs font-medium uppercase tracking-wide">
                Nota Honesta
              </span>
            </div>
            <p
              className={`mt-2 text-2xl font-bold ${honestScore >= 0 ? 'text-white' : 'text-red-400'}`}
            >
              {honestScore.toFixed(1)}
            </p>
          </div>
          <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 shadow-sm">
            <div className="flex items-center gap-2 text-blue-600">
              <Award className="h-4 w-4" aria-hidden />
              <span className="text-xs font-medium uppercase tracking-wide">Nota Bruta</span>
            </div>
            <p className="mt-2 text-2xl font-bold text-blue-700">{grossScore.toFixed(1)}</p>
            <p className="mt-1 text-[11px] leading-snug text-blue-600">Inclui os acertos marcados como dificuldade.</p>
          </div>
        </section>

        {/* ============ Alertas comportamentais ============ */}
        <section className="mt-6 space-y-3" aria-label="Alertas comportamentais">
          {/* Banco de tempo */}
          <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
            <AlarmClock className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" aria-hidden />
            <div className="text-sm text-amber-800">
              <p className="font-medium">Banco de tempo</p>
              <p>
                Você encerrou com{' '}
                <strong>
                  {minutesLeft} min {timeLeft % 60}s
                </strong>{' '}
                restantes no cronômetro (
                {(timeLeft / 60).toFixed(1)} min não utilizados). Aproveitar o banco
                de tempo na Passada 2 em questões marcadas aumenta a conversão de
                acertos.
              </p>
            </div>
          </div>

          {/* X em Território Sabido */}
          {territoryFlags.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-red-700">
                <MapPin className="h-4 w-4" aria-hidden />
                X em Território Sabido ({territoryFlags.length})
              </p>
              <ul className="mt-2 space-y-1 text-sm text-red-800">
                {territoryFlags.map((f) => {
                  const q = (answers as unknown as AnswerWithQuestion[]).find(
                    (a) => a.question_id === f.question_id,
                  )?.questions;
                  return (
                    <li key={f.question_id} className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs">{q?.external_code ?? f.question_id}</span>
                      <span>
                        — descartada no Bloco {f.block_number} apesar de acerto histórico de{' '}
                        <strong>{Math.round(f.historical_accuracy * 100)}%</strong> no subtópico.
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-xs text-red-600">
                Descartar onde você costuma acertar desperdiça pontos quase garantidos —
                reserve o descarte para território hostil.
              </p>
            </div>
          )}
        </section>

        {/* ============ Dificuldades salvas nesta tentativa ============ */}
        <section className="mt-6" aria-labelledby="dificuldades-salvas">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2
              id="dificuldades-salvas"
              className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-500"
            >
              <Crosshair className="h-4 w-4 text-red-500" aria-hidden />
              Dificuldades salvas nesta tentativa
            </h2>
            {difficultyChanges.length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed text-slate-500">
                Nenhuma tag de dificuldade foi gravada ou atualizada nesta
                tentativa (acertos rápidos sem marcação em tópicos que já não
                estavam ativos, ou questões sem topic_tags).
              </p>
            ) : (
              <ul className="mt-3 flex flex-wrap gap-2">
                {difficultyChanges.map((c) => (
                  <li
                    key={c.topic_tag}
                    className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-medium ring-1 ${
                      c.action === 'reset'
                        ? 'bg-red-50 text-red-700 ring-red-200'
                        : c.action === 'slow_keep'
                          ? 'bg-amber-50 text-amber-700 ring-amber-200'
                          : 'bg-green-50 text-green-700 ring-green-200'
                    }`}
                  >
                    {c.topic_tag}
                    <span className="text-[10px] font-normal opacity-80">
                      {difficultyLabel[c.action]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs leading-relaxed text-slate-400">
              Regras: erro/chute zera o streak e ativa o tópico; acerto lento
              mantém ativo sem avançar; 3 acertos rápidos seguidos superam a
              dificuldade. Confira o radar completo em{' '}
              <Link href="/dificuldades" className="font-medium text-blue-600 hover:underline">
                Minhas Dificuldades
              </Link>
              .
            </p>
          </div>
        </section>

        {/* ============ Questões por bloco ============ */}
        <section className="mt-8 space-y-8">
          {blockNumbers.map((block) => {
            const list = reviewByBlock.get(block) ?? [];
            if (list.length === 0) return null;
            const blockCorrect = list.filter((r) => r.answer.is_correct).length;
            return (
              <div key={block}>
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                    Bloco {block}
                    <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-600">
                      {list.length} questões
                    </span>
                  </h2>
                  <span className="text-xs text-slate-400">
                    {blockCorrect}/{list.length} acertos
                  </span>
                </div>
                <div className="space-y-2.5">
                  {list.map((item, i) => (
                    <QuestionReviewCard key={item.question.id} index={i + 1} data={item} />
                  ))}
                </div>
              </div>
            );
          })}

          {/* Questões fora dos blocos oficiais (módulos de treino) */}
          {(() => {
            const orphan = reviewByBlock.get(0) ?? [];
            if (orphan.length === 0) return null;
            return (
              <div>
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
                  Questões sem bloco
                </h2>
                <div className="space-y-2.5">
                  {orphan.map((item, i) => (
                    <QuestionReviewCard key={item.question.id} index={i + 1} data={item} />
                  ))}
                </div>
              </div>
            );
          })()}
        </section>

        {/* ============ Navegação (rodapé) ============ */}
        <nav
          aria-label="Navegação do fim do resultado"
          className="mt-10 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-6"
        >
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
          >
            <Home className="h-4 w-4" aria-hidden />
            ← Voltar para o Início
          </Link>
          <Link
            href="/dificuldades"
            className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 transition-colors hover:bg-slate-50"
          >
            <Crosshair className="h-4 w-4 text-red-500" aria-hidden />
            Ver Minhas Dificuldades
          </Link>
          <DrillTrainButton />
        </nav>
      </main>
    </div>
  );
}

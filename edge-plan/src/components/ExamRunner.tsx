'use client';

/**
 * Edge Plan — ExamRunner
 *
 * Fluxo Adalove:
 *  - Cronômetro regressivo (banco de tempo de 120:00 por default).
 *  - Seletor dos 4 blocos (8/6/6/4 questões).
 *  - Passada 1: responder ou descartar; "Concluir Passada 1" registra
 *    passada_1_at (telemetria de ritmo).
 *  - Passada 2: revisão das questões marcadas com bandeira.
 *  - Finalizar: POST /api/attempt/finish → scoring no servidor → redirect.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlarmClock,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flag,
  FlagOff,
  Loader2,
  Timer,
  XCircle,
} from 'lucide-react';
import MathRenderer from '@/components/MathRenderer';
import type { Question } from '@/types/database';

/* ------------------------------------------------------------------ */
/* Tipos                                                               */
/* ------------------------------------------------------------------ */

interface ExamRunnerProps {
  exam: {
    id: string;
    slug: string;
    title: string;
    duration_minutes: number;
    mode?: 'official' | 'difficulty_drill';
    allow_discard?: boolean;
  };
  /** Questões SEM gabarito (correct_option removido no servidor). */
  questions: Question[];
  blockConfig: Record<number, number>;
  /**
   * Modo treino (bateria focada): quando definido, o bloco deixa de ser a
   * unidade de navegação (todas as questões em uma lista única) e a
   * finalização envia question_ids para a API.
   */
  mode?: 'real' | 'treino';
  /** IDs da bateria focada (modo treino); undefined no simulado completo. */
  questionIds?: string[];
  /** Tarefa 2: false desabilita a passada de descarte (ex.: difficulty_drill). */
  allowDiscard?: boolean;
}

interface AnswerState {
  selected_option: string | null;
  is_discarded: boolean;
  flagged_passada_2: boolean;
  flagged_topic_tags: string[];
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------ */
/* Componente                                                          */
/* ------------------------------------------------------------------ */

export default function ExamRunner({
  exam,
  questions,
  blockConfig,
  mode = 'real',
  questionIds,
  allowDiscard = true,
}: ExamRunnerProps) {
  const router = useRouter();
  const isTreino = mode === 'treino';
  const allowDiscard = !isTreino && (exam.allow_discard ?? exam.mode !== 'difficulty_drill');

  // ---- Estado principal ---------------------------------------------
  // Respostas por questão (não persistido até finalizar — V1).
  const [answers, setAnswers] = useState<Record<string, AnswerState>>(() => {
    const initial: Record<string, AnswerState> = {};
    for (const q of questions) {
      initial[q.id] = { selected_option: null, is_discarded: false, flagged_passada_2: false, flagged_topic_tags: [] };
    }
    return initial;
  });

  const [currentBlock, setCurrentBlock] = useState<number>(() => {
    const first = questions.find((q) => q.block_number != null)?.block_number;
    return first ?? 1;
  });
  const [currentIndex, setCurrentIndex] = useState(0); // índice dentro do bloco
  const [passada, setPassada] = useState<1 | 2>(1);
  const [passada1At, setPassada1At] = useState<string | null>(null);
  const [startedAt] = useState(() => new Date().toISOString());
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [difficultyPickerOpen, setDifficultyPickerOpen] = useState<Record<string, boolean>>({});
  const openedAtRef = useRef<Record<string, number>>({});
  const elapsedByQuestionRef = useRef<Record<string, number>>({});

  // ---- Cronômetro regressivo -----------------------------------------
  const totalSeconds = exam.duration_minutes * 60;
  const [secondsLeft, setSecondsLeft] = useState(totalSeconds);
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setSecondsLeft(Math.max(0, totalSeconds - elapsed));
    }, 1000);
    return () => clearInterval(timer);
  }, [totalSeconds]);

  // Auto-finaliza quando o tempo acaba (banco de tempo esgotado).
  const finishRef = useRef(false);
  useEffect(() => {
    if (secondsLeft === 0 && !finishing && !finishRef.current) {
      handleFinish('real');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft]);

  // ---- Questões da unidade de navegação atual -------------------------
  // Simulado: bloco atual. Treino: todas as questões em lista única.
  const blockNumbers = useMemo(
    () => Object.keys(blockConfig).map(Number).sort((a, b) => a - b),
    [blockConfig],
  );

  const blockQuestions = useMemo(
    () =>
      isTreino
        ? questions
        : questions.filter((q) => q.block_number === currentBlock),
    [questions, currentBlock, isTreino],
  );

  const currentQuestion = blockQuestions[Math.min(currentIndex, blockQuestions.length - 1)];

  const discardCountByBlock = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const b of blockNumbers) counts[b] = 0;
    for (const q of questions) {
      if (q.block_number != null && answers[q.id]?.is_discarded) {
        counts[q.block_number] = (counts[q.block_number] ?? 0) + 1;
      }
    }
    return counts;
  }, [questions, answers, blockNumbers]);

  // ---- Ações ----------------------------------------------------------
  const setAnswer = useCallback(
    (questionId: string, patch: Partial<AnswerState>) => {
      setAnswers((prev) => ({
        ...prev,
        [questionId]: { ...prev[questionId], ...patch },
      }));
    },
    [],
  );

  const selectOption = useCallback(
    (questionId: string, key: string) => {
      // Marcar alternativa remove o descarte (respondeu de fato).
      setAnswer(questionId, { selected_option: key, is_discarded: false });
    },
    [setAnswer],
  );

  const discardQuestion = useCallback(
    (questionId: string) => {
      if (!allowDiscard) return;
      // Descartar limpa qualquer alternativa marcada (regra Adalove).
      setAnswer(questionId, { selected_option: null, is_discarded: true });
    },
    [allowDiscard, setAnswer],
  );

  const toggleFlag = useCallback(
    (questionId: string) => {
      setAnswers((prev) => ({
        ...prev,
        [questionId]: {
          ...prev[questionId],
          flagged_passada_2: !prev[questionId]?.flagged_passada_2,
        },
      }));
    },
    [],
  );

  const toggleTopicDifficulty = useCallback((questionId: string, tag: string) => {
    setAnswers((prev) => {
      const tags = prev[questionId]?.flagged_topic_tags ?? [];
      return {
        ...prev,
        [questionId]: {
          ...prev[questionId],
          flagged_topic_tags: tags.includes(tag) ? tags.filter((value) => value !== tag) : [...tags, tag],
        },
      };
    });
  }, []);

  useEffect(() => {
    if (!currentQuestion) return;
    const id = currentQuestion.id;
    openedAtRef.current[id] ??= Date.now();
    return () => {
      const started = openedAtRef.current[id];
      if (started) {
        elapsedByQuestionRef.current[id] = (elapsedByQuestionRef.current[id] ?? 0) + Math.round((Date.now() - started) / 1000);
        delete openedAtRef.current[id];
      }
    };
  }, [currentQuestion?.id]);

  const goToBlock = useCallback(
    (block: number) => {
      setCurrentBlock(block);
      setCurrentIndex(0);
    },
    [],
  );

  const goToQuestion = useCallback(
    (index: number) => {
      setCurrentIndex(Math.max(0, Math.min(index, blockQuestions.length - 1)));
    },
    [blockQuestions.length],
  );

  const concludePassada1 = useCallback(() => {
    if (passada === 1) {
      setPassada1At(new Date().toISOString());
      setPassada(2);
    }
  }, [passada]);

  // ---- Finalização -----------------------------------------------------
  const handleFinish = useCallback(
    async (finishMode: 'real' | 'treino' = 'real') => {
      if (finishing || finishRef.current) return;
      finishRef.current = true;
      setFinishing(true);
      setError(null);

      const actions = questions.map((q) => ({
        question_id: q.id,
        selected_option: answers[q.id]?.selected_option ?? null,
        is_discarded: answers[q.id]?.is_discarded ?? false,
        flagged_passada_2: answers[q.id]?.flagged_passada_2 ?? false,
        flagged_topic_tags: answers[q.id]?.flagged_topic_tags ?? [],
        time_spent_seconds: (elapsedByQuestionRef.current[q.id] ?? 0) + (openedAtRef.current[q.id] ? Math.round((Date.now() - openedAtRef.current[q.id]) / 1000) : 0),
      }));

      try {
        const res = await fetch('/api/attempt/finish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            exam_id: exam.id,
            mode: finishMode,
            started_at: startedAt,
            passada_1_at: passada1At,
            time_bank_left_seconds: secondsLeft,
            actions,
            // Bateria focada: a API corrige apenas estas questões.
            ...(questionIds ? { question_ids: questionIds } : {}),
          }),
        });
        const data = (await res.json()) as { attempt_id?: string; error?: string };
        if (!res.ok || !data.attempt_id) {
          throw new Error(data.error ?? `erro ${res.status}`);
        }
        router.push(`/resultado/${data.attempt_id}`);
      } catch (err) {
        finishRef.current = false;
        setFinishing(false);
        setError((err as Error).message);
      }
    },
    [answers, exam.id, finishing, passada1At, questions, questionIds, router, secondsLeft, startedAt],
  );

  // Aviso de penalização: bloco atual com 0 descartes (apenas simulado —
  // no modo treino não existe penalização de bloco).
  const currentBlockDiscards = discardCountByBlock[currentBlock] ?? 0;
  const showDiscardWarning = allowDiscard && currentBlockDiscards === 0 && passada === 1;

  const timeLow = secondsLeft <= 300; // últimos 5 minutos

  if (!currentQuestion) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <p className="text-slate-500">Nenhuma questão encontrada neste bloco.</p>
      </div>
    );
  }

  const answer = answers[currentQuestion.id] ?? {
    selected_option: null,
    is_discarded: false,
    flagged_passada_2: false,
    flagged_topic_tags: [],
  };

  return (
    <div className="min-h-screen bg-slate-50">
      {/* ============ Cabeçalho fixo ============ */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-3 sm:px-6">
          {/* Linha 1: título + cronômetro */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold text-slate-900 sm:text-lg">
                {exam.title}
              </h1>
              <p className="text-xs text-slate-500">
                {passada === 1 ? 'Passada 1 — resolva ou descarte' : 'Passada 2 — revisão das questões marcadas'}
              </p>
            </div>
            <div
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 font-mono text-lg font-semibold tabular-nums ${
                timeLow ? 'bg-red-50 text-red-600' : 'bg-slate-100 text-slate-900'
              }`}
              role="timer"
              aria-label={`Tempo restante: ${formatClock(secondsLeft)}`}
            >
              <Timer className="h-4 w-4" aria-hidden />
              {formatClock(secondsLeft)}
            </div>
          </div>

          {/* Linha 2: seletor de blocos (apenas simulado completo) */}
          {!isTreino && (
            <div className="flex flex-wrap items-center gap-2">
              {blockNumbers.map((block) => {
                const isActive = block === currentBlock;
                const discards = discardCountByBlock[block] ?? 0;
                return (
                  <button
                    key={block}
                    type="button"
                    onClick={() => goToBlock(block)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:text-sm ${
                      isActive
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-400'
                    }`}
                    aria-pressed={isActive}
                  >
                    Bloco {block}
                    <span className={`ml-1 ${isActive ? 'text-slate-300' : 'text-slate-400'}`}>
                      [{blockConfig[block]}]
                    </span>
                    {discards > 0 && (
                      <span
                        className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-100 px-1 text-[10px] font-semibold text-red-600"
                        title={`${discards} descarte(s) neste bloco`}
                      >
                        {discards}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Linha 3: ações de passada/finalização */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {!allowDiscard ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-600">
                <CheckCircle2 className="h-4 w-4 text-slate-400" aria-hidden />
                Modo dificuldades — responda todas as questões; sem descarte
              </span>
            ) : passada === 1 ? (
              <button
                type="button"
                onClick={concludePassada1}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
              >
                Concluir Passada 1
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-green-50 px-3 py-2 text-xs font-medium text-green-700">
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                Passada 1 concluída às{' '}
                {passada1At ? new Date(passada1At).toLocaleTimeString('pt-BR') : '—'}
              </span>
            )}
            <button
              type="button"
              onClick={() => handleFinish(isTreino ? 'treino' : 'real')}
              disabled={finishing}
              className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {finishing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Corrigindo…
                </>
              ) : isTreino ? (
                'Finalizar Treino'
              ) : (
                'Finalizar Prova'
              )}
            </button>
          </div>
        </div>
      </header>

      {/* ============ Conteúdo ============ */}
      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        {/* Aviso não-bloqueante de descarte */}
        {showDiscardWarning && (
          <div
            className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
            role="status"
          >
            <AlarmClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>
              <strong>Atenção:</strong> você ainda não descartou 1 questão neste bloco
              (sujeito a penalização de −1 acerto). Você pode avançar livremente.
            </p>
          </div>
        )}

        {/* Navegação da questão atual */}
        <div className="mb-3 flex items-center justify-between text-sm text-slate-500">
          <span>
            {isTreino
              ? `Questão ${currentIndex + 1} de ${blockQuestions.length}`
              : `Bloco ${currentBlock} · Questão ${currentIndex + 1} de ${blockQuestions.length}`}
          </span>
          <span className="font-mono text-xs">{currentQuestion.external_code}</span>
        </div>

        {/* ============ Cartão da questão ============ */}
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          {/* Barra lateral de ações rápidas */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              {currentQuestion.difficulty_tag && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 capitalize">
                  {currentQuestion.difficulty_tag.replace('_', ' ')}
                </span>
              )}
              {(currentQuestion.tags ?? []).slice(0, 3).map((tag) => (
                <span key={tag} className="rounded-full bg-slate-50 px-2 py-0.5 text-slate-400">
                  {tag}
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={() => toggleFlag(currentQuestion.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                answer.flagged_passada_2
                  ? 'border-amber-300 bg-amber-50 text-amber-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-amber-300'
              }`}
              aria-pressed={answer.flagged_passada_2}
              title="Marcar para revisão na Passada 2"
            >
              {answer.flagged_passada_2 ? (
                <Flag className="h-4 w-4 fill-amber-400 text-amber-600" aria-hidden />
              ) : (
                <FlagOff className="h-4 w-4" aria-hidden />
              )}
              {answer.flagged_passada_2 ? 'Marcada p/ Passada 2' : 'Marcar para Passada 2'}
            </button>
          </div>

          <div className="mb-4 rounded-lg border border-slate-100 bg-slate-50 p-3">
            <button
              type="button"
              onClick={() => setDifficultyPickerOpen((prev) => ({ ...prev, [currentQuestion.id]: !prev[currentQuestion.id] }))}
              className={`text-xs font-medium ${answer.flagged_topic_tags.length ? 'text-amber-700' : 'text-slate-500 hover:text-amber-700'}`}
              aria-expanded={difficultyPickerOpen[currentQuestion.id] ?? false}
            >
              ⚑ Tive dificuldade neste assunto
            </button>
            {difficultyPickerOpen[currentQuestion.id] && (
              <div className="mt-2 flex flex-wrap gap-2">
                {(currentQuestion.topic_tags ?? []).map((tag) => {
                  const selected = answer.flagged_topic_tags.includes(tag);
                  return <button key={tag} type="button" onClick={() => toggleTopicDifficulty(currentQuestion.id, tag)} className={`rounded-full px-2.5 py-1 text-xs font-medium ${selected ? 'bg-amber-200 text-amber-900' : 'bg-white text-slate-500 ring-1 ring-slate-200'}`}>{tag}</button>;
                })}
              </div>
            )}
          </div>

          {/* Enunciado */}
          <MathRenderer content={currentQuestion.statement_md} />

          {/* Imagem da questão, se houver */}
          {currentQuestion.image_url && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={currentQuestion.image_url}
              alt={`Imagem da questão ${currentQuestion.external_code}`}
              className="mt-4 max-w-full rounded-xl border border-slate-200"
            />
          )}

          {/* Alternativas */}
          <ul className="mt-5 space-y-2" role="listbox" aria-label="Alternativas">
            {currentQuestion.options.map((opt) => {
              const isSelected = answer.selected_option === opt.key;
              return (
                <li key={opt.key}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={answer.is_discarded}
                    onClick={() => selectOption(currentQuestion.id, opt.key)}
                    className={`flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                      answer.is_discarded
                        ? 'cursor-not-allowed border-slate-100 bg-slate-50 opacity-50'
                        : isSelected
                          ? 'border-green-600 bg-green-50 ring-1 ring-green-600'
                          : 'border-slate-200 bg-white hover:border-slate-400'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                        isSelected
                          ? 'border-green-600 bg-green-600 text-white'
                          : 'border-slate-300 text-slate-600'
                      }`}
                    >
                      {opt.key.toUpperCase()}
                    </span>
                    <MathRenderer content={opt.text_md} className="text-sm" />
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Ações da questão */}
<<<<<<< HEAD
          <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
            {allowDiscard && answer.is_discarded ? (
              <button
                type="button"
                onClick={() => setAnswer(currentQuestion.id, { is_discarded: false })}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                <XCircle className="h-4 w-4" aria-hidden />
                Desfazer descarte
              </button>
            ) : allowDiscard ? (
              <button
                type="button"
                onClick={() => discardQuestion(currentQuestion.id)}
                className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-600 hover:border-red-400"
              >
                <XCircle className="h-4 w-4" aria-hidden />
                Não quero responder esta questão
              </button>
            ) : null}
          </div>
=======
          {allowDiscard && (
            <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
              {answer.is_discarded ? (
                <button
                  type="button"
                  onClick={() => setAnswer(currentQuestion.id, { is_discarded: false })}
                  className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
                >
                  <XCircle className="h-4 w-4" aria-hidden />
                  Desfazer descarte
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => discardQuestion(currentQuestion.id)}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-600 hover:border-red-400"
                >
                  <XCircle className="h-4 w-4" aria-hidden />
                  Não quero responder esta questão
                </button>
              )}
            </div>
          )}
>>>>>>> 5e4817a94e0c4e98430376ec2f78e57d213d8ea4

          {/* Badge de descarte */}
          {answer.is_discarded && (
            <div className="mt-3 inline-flex items-center gap-2 rounded-lg bg-red-50 px-3 py-1.5 text-sm font-medium text-red-600 ring-1 ring-red-200">
              <XCircle className="h-4 w-4" aria-hidden />
              X — Questão descartada
            </div>
          )}
        </article>

        {/* ============ Navegação inferior ============ */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => goToQuestion(currentIndex - 1)}
              disabled={currentIndex === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:border-slate-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
              Anterior
            </button>
            <button
              type="button"
              onClick={() => goToQuestion(currentIndex + 1)}
              disabled={currentIndex >= blockQuestions.length - 1}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:border-slate-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Próxima
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          </div>

          {/* Mini-navegação de questões do bloco */}
          <div className="flex flex-wrap items-center gap-1.5">
            {blockQuestions.map((q, i) => {
              const a = answers[q.id];
              const state = a?.is_discarded
                ? 'bg-red-100 text-red-600 ring-red-200'
                : a?.selected_option
                  ? 'bg-green-100 text-green-700 ring-green-200'
                  : a?.flagged_passada_2
                    ? 'bg-amber-100 text-amber-700 ring-amber-200'
                    : 'bg-white text-slate-500 ring-slate-200';
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => goToQuestion(i)}
                  className={`h-8 w-8 rounded-lg text-xs font-medium ring-1 transition-all hover:scale-105 ${state} ${
                    i === currentIndex ? 'ring-2 ring-slate-900' : ''
                  }`}
                  aria-label={`Ir para questão ${i + 1}`}
                  aria-current={i === currentIndex}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>

          {/* Troca de bloco (apenas simulado completo) */}
          {!isTreino && (
            <div className="flex items-center gap-2">
              {currentBlock > blockNumbers[0] && (
                <button
                  type="button"
                  onClick={() => goToBlock(currentBlock - 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:border-slate-400"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden />
                  Bloco {currentBlock - 1}
                </button>
              )}
              {currentBlock < blockNumbers[blockNumbers.length - 1] && (
                <button
                  type="button"
                  onClick={() => goToBlock(currentBlock + 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 hover:border-slate-400"
                >
                  Bloco {currentBlock + 1}
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Erro de finalização */}
        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
            Falha ao finalizar a prova: {error}. Verifique sua conexão e tente novamente.
          </div>
        )}

        {/* Rodapé informativo */}
        <p className="mt-6 text-center text-xs text-slate-400">
          O cronômetro salva automaticamente o banco de tempo restante ao finalizar
          (time_bank_left_seconds).
        </p>
      </main>
    </div>
  );
}

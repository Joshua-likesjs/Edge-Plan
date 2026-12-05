'use client';

/**
 * Edge Plan — QuestionReviewCard
 * Acordeão expansível da questão corrigida: alternativa marcada vs. correta,
 * diagnóstico da armadilha, card decoder do subtópico e resolução.
 */

import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Lightbulb,
  MinusCircle,
  Sparkles,
  Target,
  XCircle,
} from 'lucide-react';
import MathRenderer from '@/components/MathRenderer';
import type { AttemptAnswer, DistractorTrap, Question } from '@/types/database';

export interface ReviewQuestion {
  question: Question;
  answer: AttemptAnswer;
  /** Armadilha da alternativa que o aluno escolheu (se mapeada). */
  fallenTrap: DistractorTrap | null;
}

interface Props {
  index: number;
  data: ReviewQuestion;
}

export default function QuestionReviewCard({ index, data }: Props) {
  const [open, setOpen] = useState(false);
  const { question, answer, fallenTrap } = data;

  // Status visual da questão.
  const status = answer.is_correct
    ? { label: 'Acerto', icon: CheckCircle2, cls: 'text-green-600 bg-green-50 ring-green-200' }
    : answer.is_discarded
      ? { label: 'Descartada', icon: MinusCircle, cls: 'text-red-600 bg-red-50 ring-red-200' }
      : answer.is_penalized
        ? { label: 'Acerto penalizado', icon: XCircle, cls: 'text-red-600 bg-red-50 ring-red-200' }
        : { label: 'Erro', icon: XCircle, cls: 'text-red-600 bg-red-50 ring-red-200' };

  const StatusIcon = status.icon;
  const selected = answer.selected_option?.toUpperCase();
  const correct = question.correct_option.toUpperCase();

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Cabeçalho do acordeão */}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-slate-50 sm:px-5"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-sm font-semibold text-slate-600">
          {index}
        </span>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${status.cls}`}
        >
          <StatusIcon className="h-3.5 w-3.5" aria-hidden />
          {status.label}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-slate-500">
          {question.external_code}
          {answer.flagged_passada_2 && (
            <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-700">
              marcada p/ passada 2
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-5 w-5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>

      {/* Corpo expandido */}
      {open && (
        <div className="border-t border-slate-100 px-4 pb-5 pt-4 sm:px-5">
          {/* Resumo rápido: marcada vs. correta */}
          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
            <span className="inline-flex items-center gap-2">
              <span className="text-slate-500">Sua resposta:</span>
              <span
                className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                  answer.is_correct
                    ? 'bg-green-100 text-green-700'
                    : 'bg-red-100 text-red-600'
                }`}
              >
                {selected ?? '—'}
              </span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="text-slate-500">Correta:</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-green-100 text-xs font-bold text-green-700">
                {correct}
              </span>
            </span>
            {question.points_value != null && (
              <span className="ml-auto text-xs text-slate-400">
                valor da questão: {question.points_value.toFixed(1)} pts
              </span>
            )}
          </div>

          {/* Enunciado */}
          <MathRenderer content={question.statement_md} />

          {question.image_url && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={question.image_url}
              alt={`Imagem da questão ${question.external_code}`}
              className="mt-4 max-w-full rounded-xl border border-slate-200"
            />
          )}

          {/* Alternativas com marcação de correta/errada */}
          <ul className="mt-4 space-y-2">
            {question.options.map((opt) => {
              const key = opt.key.toUpperCase();
              const isCorrectOpt = key === correct;
              const isSelectedOpt = key === selected;
              return (
                <li
                  key={key}
                  className={`flex items-start gap-3 rounded-xl border px-4 py-2.5 ${
                    isCorrectOpt
                      ? 'border-green-500 bg-green-50'
                      : isSelectedOpt
                        ? 'border-red-400 bg-red-50'
                        : 'border-slate-200'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                      isCorrectOpt
                        ? 'border-green-600 bg-green-600 text-white'
                        : isSelectedOpt
                          ? 'border-red-500 bg-red-500 text-white'
                          : 'border-slate-300 text-slate-600'
                    }`}
                  >
                    {key}
                  </span>
                  <MathRenderer content={opt.text_md} className="min-w-0 flex-1 text-sm" />
                  {isCorrectOpt && (
                    <span className="mt-0.5 shrink-0 text-xs font-medium text-green-700">✓ correta</span>
                  )}
                  {isSelectedOpt && !isCorrectOpt && (
                    <span className="mt-0.5 shrink-0 text-xs font-medium text-red-600">
                      sua escolha
                    </span>
                  )}
                </li>
              );
            })}
          </ul>

          {/* Diagnóstico da Armadilha */}
          {fallenTrap && (
            <div className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4">
              <h4 className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-red-700">
                <Target className="h-4 w-4" aria-hidden />
                Diagnóstico da Armadilha — alternativa {selected}
              </h4>
              <p className="text-sm leading-relaxed text-red-800">{fallenTrap.trap}</p>
            </div>
          )}

          {/* Card Decoder do subtópico */}
          {question.subtopic && (
            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-800">
                <Sparkles className="h-4 w-4 text-slate-500" aria-hidden />
                Card Decoder — {question.subtopic.name}
              </h4>
              {question.subtopic.decoder_formula && (
                <div className="mb-2">
                  <span className="text-xs font-medium uppercase tracking-wide text-slate-400">
                    Fórmula
                  </span>
                  <MathRenderer content={question.subtopic.decoder_formula} className="text-sm" />
                </div>
              )}
              {question.subtopic.decoder_tip && (
                <div className="flex items-start gap-2">
                  <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden />
                  <p className="text-sm text-slate-600">{question.subtopic.decoder_tip}</p>
                </div>
              )}
            </div>
          )}

          {/* Resolução passo a passo */}
          {question.solution_md && (
            <div className="mt-5 rounded-xl border border-green-200 bg-green-50/50 p-4">
              <h4 className="mb-2 text-sm font-semibold text-green-800">
                Resolução passo a passo
              </h4>
              <MathRenderer content={question.solution_md} className="text-sm" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

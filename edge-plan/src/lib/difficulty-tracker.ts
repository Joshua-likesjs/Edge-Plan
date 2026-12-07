/**
 * Edge Plan — Rastreador de dificuldades por tópico (user_topic_difficulties).
 *
 * Função pura compartilhada entre:
 *   - POST /api/attempt/finish (persiste as mudanças)
 *   - /resultado/[attemptId]   (exibe o resumo do que foi salvo)
 *
 * Regras oficiais (Tarefa 3 — blindagem do salvamento):
 *  1. Erro (!is_correct && !is_discarded): usa flagged_topic_tags; se vazio,
 *     todas as topic_tags da questão → streak 0, is_active true.
 *  2. Acerto marcado como chute (is_correct && flagged_topic_tags > 0):
 *     anulado na honest_score e grava as flags → streak 0, is_active true.
 *  3. Acerto lento (is_correct, sem flags, acima da meta de tempo):
 *     mantém/cria as topic_tags como dificuldade ativa, SEM avançar streak.
 *  4. Acerto rápido sem marcação (dentro da meta): incrementa streak APENAS
 *     se a tag já estava ativa; ao chegar a 3 → is_active false (superada).
 *  5. Descartada (is_discarded): neutra; só entra com flagged_topic_tags.
 */

import { DIFFICULTY_TIME_TARGET_SECONDS } from '@/lib/scoring-engine';
import type { DifficultyTag, TopicTag } from '@/types/database';

/** Valida e deduplica tags no formato CAP 1..18 | SUPLEMENTO. */
export function validTopicTags(tags: string[] | undefined | null): TopicTag[] {
  return [...new Set(tags ?? [])].filter((tag): tag is TopicTag =>
    /^(CAP ([1-9]|1[0-8])|SUPLEMENTO)$/.test(tag),
  );
}

export interface TrackedQuestion {
  id: string;
  difficulty_tag: DifficultyTag | null;
  topic_tags: string[] | null;
}

export interface TrackedAnswer {
  question_id: string;
  is_correct: boolean;
  is_discarded: boolean;
  /** Acerto marcado como dificuldade/chute (is_honesty_voided). */
  is_honesty_voided: boolean;
  flagged_topic_tags: string[];
  time_spent_seconds: number;
}

/** Ação de dificuldade calculada para uma tag. */
export type DifficultyAction =
  /** Erro/chute: zera streak e ativa a dificuldade. */
  | 'reset'
  /** Acerto lento: mantém/cria ativa sem avançar streak. */
  | 'slow_keep'
  /** Acerto rápido: incrementa streak (apenas se já ativa). */
  | 'advance';

export interface DifficultyChange {
  topic_tag: TopicTag;
  action: DifficultyAction;
}

const ACTION_PRIORITY: Record<DifficultyAction, number> = {
  reset: 3,
  slow_keep: 2,
  advance: 1,
};

/**
 * Calcula as mudanças de dificuldade de uma tentativa inteira.
 * Se a mesma tag recebe ações conflitantes, vence a de maior prioridade
 * (reset > slow_keep > advance): um erro no tópico zera qualquer avanço.
 */
export function computeDifficultyChanges(
  questions: TrackedQuestion[],
  answers: TrackedAnswer[],
): DifficultyChange[] {
  const questionById = new Map(questions.map((q) => [q.id, q]));
  const byTag = new Map<TopicTag, DifficultyAction>();

  for (const answer of answers) {
    const question = questionById.get(answer.question_id);
    if (!question) continue;

    const explicitTags = validTopicTags(answer.flagged_topic_tags);
    const questionTags = validTopicTags(question.topic_tags);

    // Regra 5: descartada é neutra — só as flags explícitas contam.
    if (answer.is_discarded) {
      if (explicitTags.length === 0) continue;
      for (const tag of explicitTags) setAction(tag, 'reset');
      continue;
    }

    // Regra 1: erro → flags (ou todas as tags da questão) zera a dificuldade.
    if (!answer.is_correct) {
      const tags = explicitTags.length > 0 ? explicitTags : questionTags;
      for (const tag of tags) setAction(tag, 'reset');
      continue;
    }

    // Regra 2: acerto marcado como chute → flags zera a dificuldade.
    if (answer.is_honesty_voided || explicitTags.length > 0) {
      for (const tag of explicitTags) setAction(tag, 'reset');
      continue;
    }

    // Acerto honesto: lento (regra 3) ou rápido (regra 4).
    const target = question.difficulty_tag
      ? DIFFICULTY_TIME_TARGET_SECONDS[question.difficulty_tag]
      : DIFFICULTY_TIME_TARGET_SECONDS.media;
    const isSlow = answer.time_spent_seconds > target;

    for (const tag of questionTags) {
      setAction(tag, isSlow ? 'slow_keep' : 'advance');
    }
  }

  function setAction(tag: TopicTag, action: DifficultyAction) {
    const current = byTag.get(tag);
    if (!current || ACTION_PRIORITY[action] > ACTION_PRIORITY[current]) {
      byTag.set(tag, action);
    }
  }

  return [...byTag.entries()].map(([topic_tag, action]) => ({ topic_tag, action }));
}

/** Aplica as mudanças sobre os rows atuais e retorna rows prontos p/ upsert. */
export function applyDifficultyChanges(
  changes: DifficultyChange[],
  existing: Array<{ topic_tag: string; mastery_streak: number; is_active: boolean }>,
): Array<{ topic_tag: string; mastery_streak: number; is_active: boolean }> {
  const existingByTag = new Map(existing.map((row) => [row.topic_tag, row]));

  const rows: Array<{ topic_tag: string; mastery_streak: number; is_active: boolean }> = [];
  for (const change of changes) {
    const current = existingByTag.get(change.topic_tag);

    if (change.action === 'reset') {
      rows.push({ topic_tag: change.topic_tag, mastery_streak: 0, is_active: true });
    } else if (change.action === 'slow_keep') {
      // Mantém ativa sem avançar streak; cria com 0 se não existia.
      rows.push({
        topic_tag: change.topic_tag,
        mastery_streak: current?.mastery_streak ?? 0,
        is_active: true,
      });
    } else {
      // 'advance': só incrementa se a tag já estava ativa.
      if (current && current.is_active) {
        const streak = Math.min(3, current.mastery_streak + 1);
        rows.push({
          topic_tag: change.topic_tag,
          mastery_streak: streak,
          is_active: streak < 3,
        });
      }
      // Sem row ativo: acerto rápido de tópico nunca registrado como
      // dificuldade — nada a incrementar (regra 4 exige tag já ativa).
    }
  }
  return rows;
}

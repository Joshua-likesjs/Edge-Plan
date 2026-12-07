/**
 * Edge Plan — Motor de correção (scoring engine) · Regras oficiais Adalove.
 *
 * Regras de negócio (V1):
 *
 * 1. DESCARTE POR BLOCO:
 *    A prova tem 4 blocos (Bloco 1: 8 questões, Bloco 2: 6, Bloco 3: 6,
 *    Bloco 4: 4). O aluno NÃO é bloqueado de avançar sem descartar, mas na
 *    finalização da tentativa, para cada bloco:
 *      - discardCount === 0  → 1 penalização de bloco: a PRIMEIRA questão
 *        respondida corretamente do bloco é marcada is_penalized = true e
 *        seus pontos são anulados (penalties_applied += 1).
 *      - discardCount > 1    → apenas 1 descarte é válido no bloco; os
 *        demais não pontuam (descarte extra nunca vale pontos).
 *
 * 2. PONTUAÇÃO DINÂMICA:
 *    points_value por dificuldade: FACIL = 4.0, MEDIA = 5.5, DIFICIL = 7.0
 *    (ou valor explícito no JSON da questão). final_weighted_score é a soma
 *    de points_value APENAS das questões com:
 *      is_correct === true && is_discarded === false && is_penalized === false.
 *
 * 3. "X EM TERRITÓRIO SABIDO":
 *    detectKnownTerritoryDiscard() sinaliza descartes em Bloco 1 ou 2 cujo
 *    subtopic_id tem acerto histórico >= 75%.
 */

import type { DifficultyTag } from '@/types/database';

/* ------------------------------------------------------------------ */
/* Configuração oficial da prova (Adalove)                              */
/* ------------------------------------------------------------------ */

/** Tamanho oficial de cada bloco da prova do Inteli. */
export const BLOCK_CONFIG: Record<number, number> = {
  1: 8,
  2: 6,
  3: 6,
  4: 4,
};

export const TOTAL_QUESTIONS = Object.values(BLOCK_CONFIG).reduce((a, b) => a + b, 0); // 24

/** Pontuação dinâmica por dificuldade (quando points_value não é explícito). */
export const DIFFICULTY_POINTS: Record<DifficultyTag, number> = {
  facil: 4.0,
  media: 5.5,
  dificil: 7.0,
  extra_dificil: 7.0,
};

/** Meta máxima por dificuldade para contar um acerto como superação. */
export const DIFFICULTY_TIME_TARGET_SECONDS: Record<DifficultyTag, number> = {
  facil: 210,
  media: 270,
  dificil: 360,
  extra_dificil: 450,
};

/** Limite de descartes válidos por bloco. */
export const MAX_VALID_DISCARDS_PER_BLOCK = 1;

/** Acurácia histórica mínima que caracteriza "território sabido" (75%). */
export const KNOWN_TERRITORY_THRESHOLD = 0.75;

/* ------------------------------------------------------------------ */
/* Contratos de entrada                                                */
/* ------------------------------------------------------------------ */

/** Questão mínima exigida pelo motor. */
export interface ScorableQuestion {
  id: string;
  external_code?: string;
  block_number: number | null;
  difficulty_tag: DifficultyTag | null;
  /** Se ausente/zero, deriva de DIFFICULTY_POINTS pela dificuldade. */
  points_value: number | null;
  correct_option: string;
  tags?: string[] | null;
  topic_tags?: string[] | null;
  subtopic_id?: string | null;
}

/** Ação final do aluno sobre uma questão. */
export interface AnswerAction {
  question_id: string;
  selected_option: string | null;
  is_discarded: boolean;
  flagged_passada_2?: boolean;
  flagged_topic_tags?: string[];
  time_spent_seconds?: number;
}

/** Linha de resposta persistida (attempt_answers) — entrada do detector. */
export interface AttemptAnswerLike {
  question_id: string;
  subtopic_id?: string | null;
  block_number: number | null;
  selected_option: string | null;
  is_discarded: boolean;
  is_correct: boolean;
  is_penalized: boolean;
}

/* ------------------------------------------------------------------ */
/* Resultados                                                          */
/* ------------------------------------------------------------------ */

export interface QuestionResult {
  question_id: string;
  block_number: number | null;
  selected_option: string | null;
  is_discarded: boolean;
  /** Descarte além do limite de 1 por bloco (inválido, não pontua). */
  is_extra_discard: boolean;
  is_correct: boolean;
  /** Penalização de bloco: anulou os pontos da questão. */
  is_penalized: boolean;
  /** Pontos efetivos (0 se descartada/penalizada/errada). */
  effective_points: number;
  /** Acerto marcado como dificuldade: entra no bruto, nunca na nota honesta. */
  is_honesty_voided: boolean;
  flagged_topic_tags: string[];
  time_spent_seconds: number;
  tags: string[];
  subtopic_id: string | null;
}

export interface BlockReport {
  block_number: number;
  block_size: number;
  discard_count: number;
  /** Descartes além do primeiro no bloco (inválidos). */
  extra_discards: number;
  /** Penalização aplicada por não descartar nada no bloco. */
  block_penalty_applied: boolean;
  penalized_question_id: string | null;
}

export interface AttemptScoreResult {
  total_answered: number;
  total_correct: number;
  total_discarded: number;
  valid_discards: number;
  penalties_applied: number;
  /** Soma bruta dos acertos antes das penalizações de bloco. */
  gross_score: number;
  /** Pontuação principal: exclui acertos marcados como dificuldade. */
  honest_score: number;
  /** Pontos anulados por penalização de bloco. */
  penalty_total: number;
  final_weighted_score: number;
  blocks: BlockReport[];
  results: QuestionResult[];
  score_by_tag: Record<string, number>;
}

export interface KnownTerritoryFlag {
  question_id: string;
  subtopic_id: string;
  block_number: number;
  historical_accuracy: number;
}

/* ------------------------------------------------------------------ */
/* Auxiliares                                                          */
/* ------------------------------------------------------------------ */

function normalizeKey(key: string): string {
  return key.trim().toUpperCase();
}

function round(value: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

/** Pontos de uma questão: valor explícito ou derivado da dificuldade. */
export function resolvePointsValue(question: ScorableQuestion): number {
  if (question.points_value != null && question.points_value > 0) {
    return question.points_value;
  }
  if (question.difficulty_tag) {
    return DIFFICULTY_POINTS[question.difficulty_tag];
  }
  // Sem dificuldade nem valor explícito: default MÉDIA.
  return DIFFICULTY_POINTS.media;
}

/* ------------------------------------------------------------------ */
/* Correção principal                                                  */
/* ------------------------------------------------------------------ */

/**
 * Corrige uma tentativa completa aplicando as regras oficiais de bloco.
 *
 * @param questions Questões da prova (com bloco, dificuldade e resposta correta).
 * @param actions   Ações do aluno; a última ação por question_id vence.
 */
export function scoreAttempt(
  questions: ScorableQuestion[],
  actions: AnswerAction[],
  options: { allowDiscard?: boolean } = {},
): AttemptScoreResult {
  const allowDiscard = options.allowDiscard ?? true;
  // Última ação por questão.
  const actionByQuestion = new Map<string, AnswerAction>();
  for (const action of actions) {
    actionByQuestion.set(action.question_id, action);
  }

  // 1ª fase: correção individual (sem regras de bloco).
  const results: QuestionResult[] = questions.map((question) => {
    const action = actionByQuestion.get(question.id);
    const selected =
      action?.selected_option != null && action.selected_option.trim() !== ''
        ? normalizeKey(action.selected_option)
        : null;
    const isDiscarded = action?.is_discarded ?? false;
    const flaggedTopicTags = [...new Set(action?.flagged_topic_tags ?? [])];

    const isCorrect =
      selected != null && selected === normalizeKey(question.correct_option);

    return {
      question_id: question.id,
      block_number: question.block_number ?? null,
      selected_option: selected,
      is_discarded: allowDiscard ? isDiscarded : false,
      is_extra_discard: false,
      is_correct: isCorrect,
      is_penalized: false,
      effective_points: 0,
      is_honesty_voided: isCorrect && flaggedTopicTags.length > 0,
      flagged_topic_tags: flaggedTopicTags,
      time_spent_seconds: Math.max(0, Math.round(action?.time_spent_seconds ?? 0)),
      tags: question.tags ?? [],
      subtopic_id: question.subtopic_id ?? null,
    };
  });

  const questionsById = new Map(questions.map((q) => [q.id, q]));
  const blocks: BlockReport[] = [];

  let validDiscards = 0;
  let penaltiesApplied = 0;

  // 2ª fase: regras por bloco.
  for (const [blockStr, blockSize] of Object.entries(BLOCK_CONFIG)) {
    if (!allowDiscard) break;
    const blockNumber = Number(blockStr);
    const inBlock = results.filter((r) => r.block_number === blockNumber);

    // Ordenar por external_code para "primeira questão respondida
    // corretamente" ser determinística (ordem de aparição na prova).
    const ordered = [...inBlock].sort((a, b) => {
      const ca = questionsById.get(a.question_id)?.external_code ?? '';
      const cb = questionsById.get(b.question_id)?.external_code ?? '';
      return ca.localeCompare(cb, undefined, { numeric: true });
    });

    const discardCount = ordered.filter((r) => r.is_discarded).length;
    const blockReport: BlockReport = {
      block_number: blockNumber,
      block_size: blockSize,
      discard_count: discardCount,
      extra_discards: 0,
      block_penalty_applied: false,
      penalized_question_id: null,
    };

    // Regra 1a: >1 descarte no bloco → apenas o 1º é válido; os demais são
    // marcados como descarte extra (nunca pontuam — o flag serve para
    // auditoria/analytics da estratégia de descarte).
    if (discardCount > MAX_VALID_DISCARDS_PER_BLOCK) {
      blockReport.extra_discards = discardCount - MAX_VALID_DISCARDS_PER_BLOCK;
      let seenDiscard = 0;
      for (const r of ordered) {
        if (r.is_discarded) {
          seenDiscard += 1;
          if (seenDiscard > MAX_VALID_DISCARDS_PER_BLOCK) {
            r.is_extra_discard = true;
          }
        }
      }
    }
    if (discardCount >= 1) validDiscards += 1;

    // Regra 1b: 0 descartes no bloco → penalização de bloco: anula os
    // pontos da primeira questão respondida corretamente.
    if (discardCount === 0) {
      const firstCorrect = ordered.find((r) => r.is_correct && !r.is_discarded);
      if (firstCorrect) {
        firstCorrect.is_penalized = true;
        blockReport.block_penalty_applied = true;
        blockReport.penalized_question_id = firstCorrect.question_id;
        penaltiesApplied += 1;
      }
      // Sem acerto no bloco e sem descarte: a penalização "não encontra"
      // questão para anular — nada a fazer (a regra exige uma questão
      // respondida corretamente para marcar is_penalized).
    }

    blocks.push(blockReport);
  }

  // 3ª fase: contadores + pontuação efetiva.
  let totalAnswered = 0;
  let totalCorrect = 0;
  let totalDiscarded = 0;
  let grossScore = 0;
  let honestScore = 0;
  let penaltyTotal = 0;
  const scoreByTag = new Map<string, number>();

  for (const r of results) {
    const question = questionsById.get(r.question_id);
    if (!question) continue;
    const points = resolvePointsValue(question);

    if (r.selected_option != null) totalAnswered += 1;
    if (r.is_discarded) totalDiscarded += 1;
    if (r.is_correct) totalCorrect += 1;

    // Regra 2: pontua apenas acerto + não descartada + não penalizada.
    const scores = r.is_correct && !r.is_discarded && !r.is_penalized && !r.is_honesty_voided;
    if (r.is_correct) grossScore += points; // bruto: todos os acertos
    if (r.is_correct && !r.is_discarded && !r.is_penalized && !r.is_honesty_voided) honestScore += points;
    if (scores) {
      r.effective_points = round(points);
      for (const tag of r.tags) {
        scoreByTag.set(tag, (scoreByTag.get(tag) ?? 0) + points);
      }
    } else if (r.is_penalized) {
      penaltyTotal += points; // pontos anulados pela penalização de bloco
    }
  }

  const scoreByTagRecord: Record<string, number> = {};
  for (const [tag, v] of scoreByTag) scoreByTagRecord[tag] = round(v);

  return {
    total_answered: totalAnswered,
    total_correct: totalCorrect,
    total_discarded: totalDiscarded,
    valid_discards: validDiscards,
    penalties_applied: penaltiesApplied,
    gross_score: round(grossScore),
    penalty_total: round(penaltyTotal),
    honest_score: round(honestScore),
    final_weighted_score: round(honestScore),
    blocks,
    results,
    score_by_tag: scoreByTagRecord,
  };
}

/* ------------------------------------------------------------------ */
/* Detector de "X em Território Sabido"                                */
/* ------------------------------------------------------------------ */

/**
 * Sinaliza descartes suspeitos: questões do Bloco 1 ou Bloco 2 cujo
 * subtópico tem acerto histórico >= 75%.
 *
 * "Território sabido" = o aluno historicamente acerta aquele subtópico;
 * descartar ali indica insegurança anômala (ou manejo incorreto da
 * estratégia de descarte) — insumo para o decodificador de erros.
 *
 * @param attemptAnswers                Respostas da tentativa (com subtopic_id).
 * @param historicalAccuracyBySubtopic  Mapa subtopic_id → acerto histórico [0..1].
 */
export function detectKnownTerritoryDiscard(
  attemptAnswers: AttemptAnswerLike[],
  historicalAccuracyBySubtopic: Record<string, number>,
): KnownTerritoryFlag[] {
  const flags: KnownTerritoryFlag[] = [];

  for (const answer of attemptAnswers) {
    if (!answer.is_discarded) continue;
    // Apenas Blocos 1 e 2 (início da prova, onde o candidato deveria
    // aproveitar o terreno favorável).
    if (answer.block_number !== 1 && answer.block_number !== 2) continue;
    if (!answer.subtopic_id) continue;

    const accuracy = historicalAccuracyBySubtopic[answer.subtopic_id];
    if (accuracy == null) continue;
    if (accuracy >= KNOWN_TERRITORY_THRESHOLD) {
      flags.push({
        question_id: answer.question_id,
        subtopic_id: answer.subtopic_id,
        block_number: answer.block_number,
        historical_accuracy: accuracy,
      });
    }
  }

  return flags;
}

/* ------------------------------------------------------------------ */
/* Métricas derivadas (dashboards de análise)                          */
/* ------------------------------------------------------------------ */

export interface TagPerformance {
  tag: string;
  answered: number;
  correct: number;
  accuracy: number;
  net_score: number;
}

/** Desempenho por tag: acurácia e pontuação efetiva acumulada. */
export function performanceByTags(
  questions: ScorableQuestion[],
  result: AttemptScoreResult,
): TagPerformance[] {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const stats = new Map<string, { answered: number; correct: number; net: number }>();

  for (const r of result.results) {
    const tags = byId.get(r.question_id)?.tags ?? r.tags;
    if (r.selected_option == null) continue;
    for (const tag of tags ?? []) {
      const s = stats.get(tag) ?? { answered: 0, correct: 0, net: 0 };
      s.answered += 1;
      if (r.is_correct) s.correct += 1;
      s.net += r.effective_points;
      stats.set(tag, s);
    }
  }

  return [...stats.entries()]
    .map(([tag, s]) => ({
      tag,
      answered: s.answered,
      correct: s.correct,
      accuracy: s.answered > 0 ? round(s.correct / s.answered, 4) : 0,
      net_score: round(s.net),
    }))
    .sort((a, b) => b.net_score - a.net_score);
}

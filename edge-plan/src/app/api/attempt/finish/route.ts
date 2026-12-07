import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { scoreAttempt } from '@/lib/scoring-engine';
import { DIFFICULTY_TIME_TARGET_SECONDS } from '@/lib/scoring-engine';
import type { DifficultyTag, TopicTag } from '@/types/database';

function validTopicTags(tags: string[] | undefined): TopicTag[] {
  return [...new Set(tags ?? [])].filter((tag): tag is TopicTag => /^(CAP ([1-9]|1[0-8])|SUPLEMENTO)$/.test(tag));
}

export const dynamic = 'force-dynamic';

interface FinishPayload {
  exam_id: string;
  mode: 'real' | 'treino';
  /** ISO timestamp do cliente (início da tentativa). */
  started_at: string;
  /** ISO timestamp de quando a passada 1 foi concluída (ou null). */
  passada_1_at: string | null;
  /** Segundos restantes no banco de tempo ao finalizar. */
  time_bank_left_seconds: number;
  actions: Array<{
    question_id: string;
    selected_option: string | null;
    is_discarded: boolean;
    flagged_passada_2: boolean;
    flagged_topic_tags: string[];
    time_spent_seconds: number;
  }>;
  /**
   * Baterias focadas de treino: quando presente, corrige apenas estas
   * questões (podem vir de provas diferentes). exam_id continua sendo o
   * "dono" da tentativa.
   */
  question_ids?: string[];
}

export async function POST(request: NextRequest) {
  let payload: FinishPayload;
  try {
    payload = (await request.json()) as FinishPayload;
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }

  // Validação básica do payload.
  if (!payload?.exam_id || !Array.isArray(payload.actions)) {
    return NextResponse.json(
      { error: 'exam_id e actions são obrigatórios' },
      { status: 400 },
    );
  }

  const supabase = createServerClient();

  // 1. Busca as questões a corrigir COM o gabarito (só no servidor).
  //    Bateria focada: por question_ids; simulado completo: por exam_id.
  const { data: exam, error: examError } = await supabase
    .from('exams')
    .select('id, mode, allow_discard')
    .eq('id', payload.exam_id)
    .maybeSingle();
  if (examError || !exam) {
    return NextResponse.json({ error: `simulado inválido: ${examError?.message ?? 'não encontrado'}` }, { status: 400 });
  }

  const questionsQuery = supabase
    .from('questions')
    .select(
      'id, external_code, block_number, difficulty_tag, tags, topic_tags, points_value, correct_option, subtopic_id',
    );
  const { data: questions, error: qError } =
    payload.question_ids && payload.question_ids.length > 0
      ? await questionsQuery.in('id', payload.question_ids)
      : await questionsQuery.eq('exam_id', payload.exam_id);

  if (qError || !questions) {
    return NextResponse.json(
      { error: `falha ao buscar questões: ${qError?.message}` },
      { status: 500 },
    );
  }

  // 2. Executa o motor de correção com as regras oficiais de bloco.
  const result = scoreAttempt(questions, payload.actions, { allowDiscard: exam.allow_discard });

  // 3. Persiste a tentativa.
  const { data: attempt, error: attemptError } = await supabase
    .from('exam_attempts')
    .insert({
      exam_id: payload.exam_id,
      mode: payload.mode === 'real' ? 'real' : 'treino',
      started_at: payload.started_at || new Date().toISOString(),
      passada_1_at: payload.passada_1_at,
      finished_at: new Date().toISOString(),
      time_bank_left_seconds: Math.max(0, Math.round(payload.time_bank_left_seconds)),
      total_answered: result.total_answered,
      total_correct: result.total_correct,
      penalties_applied: result.penalties_applied,
      final_weighted_score: result.final_weighted_score,
      honest_score: result.honest_score,
      gross_score: result.gross_score,
    })
    .select('id')
    .single();

  if (attemptError || !attempt) {
    return NextResponse.json(
      { error: `falha ao salvar tentativa: ${attemptError?.message}` },
      { status: 500 },
    );
  }

  // 4. Persiste as respostas com o resultado da correção individual.
  const resultByQuestion = new Map(result.results.map((r) => [r.question_id, r]));
  const answers = payload.actions.map((action) => {
    const r = resultByQuestion.get(action.question_id);
    return {
      attempt_id: attempt.id,
      question_id: action.question_id,
      block_number: r?.block_number ?? null,
      selected_option: action.selected_option,
      is_discarded: r?.is_discarded ?? false,
      is_penalized: r?.is_penalized ?? false,
      is_correct: r?.is_correct ?? false,
      flagged_passada_2: action.flagged_passada_2,
      flagged_topic_tags: validTopicTags(action.flagged_topic_tags),
      time_spent_seconds: Math.max(0, Math.round(action.time_spent_seconds ?? 0)),
    };
  });

  if (answers.length > 0) {
    const { error: answersError } = await supabase
      .from('attempt_answers')
      .insert(answers);
    if (answersError) {
      // Tentativa foi criada mas as respostas falharam: reporta e limpa
      // a tentativa órfã para manter consistência.
      await supabase.from('exam_attempts').delete().eq('id', attempt.id);
      return NextResponse.json(
        { error: `falha ao salvar respostas: ${answersError.message}` },
        { status: 500 },
      );
    }
  }

  // 5. Atualiza dificuldades por tag. Erro ativa/zera; acerto honesto no
  // tempo-alvo avança; acerto lento mantém a sequência e chute marcado zera.
  const questionById = new Map(questions.map((q) => [q.id, q]));
  const resultById = new Map(result.results.map((r) => [r.question_id, r]));
  const changes = new Map<TopicTag, { reset: boolean; advance: boolean }>();
  for (const action of payload.actions) {
    const question = questionById.get(action.question_id);
    const scored = resultById.get(action.question_id);
    if (!question || !scored) continue;
    const explicitTags = validTopicTags(action.flagged_topic_tags);
    const affectedTags = explicitTags.length > 0 ? explicitTags : validTopicTags(question.topic_tags ?? []);
    const tags = scored.is_discarded ? explicitTags : affectedTags;
    if (tags.length === 0) continue;
    const reset = !scored.is_correct || scored.is_honesty_voided;
    const target = question.difficulty_tag
      ? DIFFICULTY_TIME_TARGET_SECONDS[question.difficulty_tag as DifficultyTag]
      : DIFFICULTY_TIME_TARGET_SECONDS.media;
    const advance = scored.is_correct && !scored.is_honesty_voided && !scored.is_discarded && scored.time_spent_seconds <= target;
    for (const tag of tags) {
      const prior = changes.get(tag) ?? { reset: false, advance: false };
      changes.set(tag, { reset: prior.reset || reset, advance: prior.advance || advance });
    }
  }
  if (changes.size > 0) {
    const tags = [...changes.keys()];
    const { data: existing } = await supabase
      .from('user_topic_difficulties')
      .select('topic_tag, mastery_streak')
      .eq('user_id', 'anonymous')
      .in('topic_tag', tags);
    const current = new Map((existing ?? []).map((row) => [row.topic_tag, row.mastery_streak]));
    const rows = tags.map((topic_tag) => {
      const change = changes.get(topic_tag)!;
      const old = current.get(topic_tag) ?? 0;
      const mastery_streak = change.reset ? 0 : change.advance ? Math.min(3, old + 1) : old;
      return { user_id: 'anonymous', topic_tag, mastery_streak, is_active: mastery_streak < 3 };
    });
    const { error: difficultyError } = await supabase
      .from('user_topic_difficulties')
      .upsert(rows, { onConflict: 'user_id,topic_tag' });
    if (difficultyError) console.error('Falha ao atualizar dificuldades:', difficultyError.message);
  }

  return NextResponse.json({ attempt_id: attempt.id });
}

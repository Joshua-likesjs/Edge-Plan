import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { scoreAttempt } from '@/lib/scoring-engine';
import {
  computeDifficultyChanges,
  applyDifficultyChanges,
  validTopicTags,
} from '@/lib/difficulty-tracker';
import { DEFAULT_USER_ID } from '@/lib/user';
import type { DifficultyTag, TopicTag } from '@/types/database';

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
      'id, external_code, block_number, difficulty_tag, tags, topic_tags, points_value, correct_option, subtopic_id, statement_md',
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

  // 1b. Fallback de segurança: questões de simulados dinâmicos gerados
  //     sem topic_tags (bug dos geradores anteriores). Recupera as tags
  //     da questão ORIGINAL do catálogo — primeiro pelo statement_md
  //     idêntico, depois pelo conjunto de tags idêntico. Assim nenhum
  //     erro do aluno fica sem tag de dificuldade gravada.
  const missingTags = questions.filter(
    (q) => validTopicTags(q.topic_tags ?? []).length === 0 && !!q.statement_md,
  );
  let tagsRecovered = 0;
  if (missingTags.length > 0) {
    const statements = [...new Set(missingTags.map((q) => q.statement_md))];
    // .eq (e não .in) porque statement_md contém vírgulas, que quebram
    // o filtro `in.()` do PostgREST.
    const originals = (
      await Promise.all(
        statements.map(async (st) => {
          const { data } = await supabase
            .from('questions')
            .select('id, statement_md, tags, topic_tags')
            .eq('statement_md', st)
            .limit(1)
            .maybeSingle();
          return data as { statement_md: string | null; tags: string[] | null; topic_tags: string[] | null } | null;
        }),
      )
    ).filter((o): o is { statement_md: string | null; tags: string[] | null; topic_tags: string[] | null } => !!o);

    const byStatement = new Map<string, TopicTag[]>();
    const byTagsKey = new Map<string, TopicTag[]>();
    for (const o of originals) {
      const tags = validTopicTags(o.topic_tags);
      if (tags.length === 0) continue;
      if (o.statement_md && !byStatement.has(o.statement_md)) byStatement.set(o.statement_md, tags);
      const key = [...(o.tags ?? [])].sort().join('|');
      if (key && !byTagsKey.has(key)) byTagsKey.set(key, tags);
    }

    // Fallback secundário: tags idênticas (as cópias dinâmicas herdam o
    // array `tags` exato da original do catálogo).
    const stillMissing = missingTags.filter((q) => !byStatement.get(q.statement_md));
    if (stillMissing.length > 0) {
      const distinctTags = [...new Set(stillMissing.flatMap((q) => q.tags ?? []))].filter(
        (t) => !t.includes(','),
      );
      const byTagCandidates = (
        await Promise.all(
          distinctTags.map(async (t) => {
            const { data } = await supabase
              .from('questions')
              .select('tags, topic_tags')
              .contains('tags', [t])
              .limit(20);
            return (data ?? []) as Array<{ tags: string[] | null; topic_tags: string[] | null }>;
          }),
        )
      ).flat();
      for (const o of byTagCandidates) {
        const tags = validTopicTags(o.topic_tags);
        const key = [...(o.tags ?? [])].sort().join('|');
        if (tags.length > 0 && key && !byTagsKey.has(key)) byTagsKey.set(key, tags);
      }
    }

    for (const q of missingTags) {
      const recovered =
        byStatement.get(q.statement_md) ??
        byTagsKey.get([...(q.tags ?? [])].sort().join('|'));
      if (recovered && recovered.length > 0) {
        q.topic_tags = recovered;
        tagsRecovered += 1;
      }
    }
    if (tagsRecovered > 0) {
      console.info(
        `[finish] topic_tags recuperadas de questões originais: ${tagsRecovered}/${missingTags.length}`,
      );
    }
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

  // 5. Blindagem do salvamento automático de dificuldades (user_topic_difficulties).
  //    Mesmo user_id da leitura em /dificuldades (DEFAULT_USER_ID de src/lib/user.ts).
  //    Erro do Supabase é reportado na resposta — nunca falha silenciosamente.
  const changes = computeDifficultyChanges(
    questions.map((q) => ({
      id: q.id,
      difficulty_tag: (q as { difficulty_tag: DifficultyTag | null }).difficulty_tag,
      topic_tags: q.topic_tags ?? [],
    })),
    result.results.map((r) => ({
      question_id: r.question_id,
      is_correct: r.is_correct,
      is_discarded: r.is_discarded,
      is_honesty_voided: r.is_honesty_voided,
      flagged_topic_tags: r.flagged_topic_tags,
      time_spent_seconds: r.time_spent_seconds,
    })),
  );

  let difficultySaveError: string | null = null;
  if (changes.length > 0) {
    const tags = changes.map((c) => c.topic_tag);
    const { data: existing, error: fetchError } = await supabase
      .from('user_topic_difficulties')
      .select('topic_tag, mastery_streak, is_active')
      .eq('user_id', DEFAULT_USER_ID)
      .in('topic_tag', tags);

    if (fetchError) {
      difficultySaveError = `falha ao ler dificuldades: ${fetchError.message}`;
      console.error('[finish] dificuldades (leitura):', fetchError.message);
    } else {
      const rows = applyDifficultyChanges(changes, existing ?? []).map((row) => ({
        user_id: DEFAULT_USER_ID,
        topic_tag: row.topic_tag as TopicTag,
        mastery_streak: row.mastery_streak,
        is_active: row.is_active,
      }));
      if (rows.length > 0) {
        const { error: difficultyError } = await supabase
          .from('user_topic_difficulties')
          .upsert(rows, { onConflict: 'user_id,topic_tag' });
        if (difficultyError) {
          difficultySaveError = `falha ao salvar dificuldades: ${difficultyError.message}`;
          console.error('[finish] dificuldades (upsert):', difficultyError.message);
        }
      }
    }
  }

  return NextResponse.json({
    attempt_id: attempt.id,
    ...(tagsRecovered > 0 ? { topic_tags_recovered: tagsRecovered } : {}),
    ...(difficultySaveError ? { difficulty_save_error: difficultySaveError } : {}),
  });
}

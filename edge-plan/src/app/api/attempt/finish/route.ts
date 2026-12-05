import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { scoreAttempt } from '@/lib/scoring-engine';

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
  const questionsQuery = supabase
    .from('questions')
    .select(
      'id, external_code, block_number, difficulty_tag, tags, points_value, correct_option, subtopic_id',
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
  const result = scoreAttempt(questions, payload.actions);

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
      is_discarded: action.is_discarded,
      is_penalized: r?.is_penalized ?? false,
      is_correct: r?.is_correct ?? false,
      flagged_passada_2: action.flagged_passada_2,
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

  return NextResponse.json({ attempt_id: attempt.id });
}

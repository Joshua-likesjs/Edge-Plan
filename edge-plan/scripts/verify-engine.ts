/**
 * Testes (sem framework) do scoring engine — regras oficiais Adalove —
 * e da validação do contrato JSON do seed.
 * Executar: npx tsx scripts/verify-engine.ts
 */
import {
  scoreAttempt,
  performanceByTags,
  detectKnownTerritoryDiscard,
  resolvePointsValue,
  DIFFICULTY_POINTS,
  BLOCK_CONFIG,
  TOTAL_QUESTIONS,
  type ScorableQuestion,
  type AnswerAction,
  type AttemptAnswerLike,
} from '../src/lib/scoring-engine';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

let failures = 0;
function check(name: string, cond: boolean, got?: unknown, expected?: unknown) {
  if (cond) {
    console.log(`✓ ${name}`);
  } else {
    failures++;
    console.log(`✗ ${name} — obtido: ${JSON.stringify(got)} / esperado: ${JSON.stringify(expected)}`);
  }
}

/* ------------------------------------------------------------------ */
/* Fixture: prova completa de 24 questões (8+6+6+4)                    */
/* ------------------------------------------------------------------ */

function makeExam(): ScorableQuestion[] {
  const questions: ScorableQuestion[] = [];
  let n = 0;
  for (const [blockStr, size] of Object.entries(BLOCK_CONFIG)) {
    const block = Number(blockStr);
    for (let i = 0; i < size; i++) {
      n += 1;
      questions.push({
        id: `q${String(n).padStart(2, '0')}`,
        external_code: `INTELI-B${block}-Q${String(i + 1).padStart(2, '0')}`,
        block_number: block,
        // Alterna dificuldades: facil (4.0), media (5.5), dificil (7.0).
        difficulty_tag: (['facil', 'media', 'dificil'] as const)[n % 3],
        points_value: null, // deriva da dificuldade
        correct_option: 'A',
        tags: [`tag${block}`],
        subtopic_id: `st-${block}-${i}`,
      });
    }
  }
  return questions;
}

/** Ação default: acerta tudo (selected 'A' = correct). */
function answerAll(questions: ScorableQuestion[], overrides: Record<string, Partial<AnswerAction>> = {}): AnswerAction[] {
  return questions.map((q) => ({
    question_id: q.id,
    selected_option: 'A',
    is_discarded: false,
    ...overrides[q.id],
  }));
}

/* ------------------------------------------------------------------ */
/* Configuração base                                                   */
/* ------------------------------------------------------------------ */

check('blocos: 8+6+6+4 = 24 questões', TOTAL_QUESTIONS === 24, TOTAL_QUESTIONS, 24);
check('pontos: FACIL=4.0, MEDIA=5.5, DIFICIL=7.0',
  DIFFICULTY_POINTS.facil === 4 && DIFFICULTY_POINTS.media === 5.5 && DIFFICULTY_POINTS.dificil === 7);

check('resolvePointsValue: explícito vence dificuldade',
  resolvePointsValue({ id: 'x', block_number: 1, difficulty_tag: 'facil', points_value: 9, correct_option: 'A' }) === 9);
check('resolvePointsValue: deriva da dificuldade quando ausente',
  resolvePointsValue({ id: 'x', block_number: 1, difficulty_tag: 'dificil', points_value: null, correct_option: 'A' }) === 7);
check('resolvePointsValue: default MÉDIA sem dificuldade',
  resolvePointsValue({ id: 'x', block_number: null, difficulty_tag: null, points_value: null, correct_option: 'A' }) === 5.5);

/* ------------------------------------------------------------------ */
/* Regra 1b: bloco sem descartes → penaliza primeiro acerto            */
/* ------------------------------------------------------------------ */

{
  const exam = makeExam();
  // Aluno acerta TUDO e não descarta nada → 4 penalizações (1 por bloco).
  const result = scoreAttempt(exam, answerAll(exam));

  check('sem descartes: penalties_applied = 4 (1 por bloco)',
    result.penalties_applied === 4, result.penalties_applied, 4);
  check('sem descartes: 24 acertos', result.total_correct === 24, result.total_correct, 24);
  check('todos os blocos reportam penalização',
    result.blocks.every((b) => b.block_penalty_applied && b.penalized_question_id !== null),
    result.blocks.map((b) => b.block_penalty_applied));
  check('questão penalizada tem is_penalized = true e pontos anulados',
    result.results.filter((r) => r.is_penalized).every((r) => r.effective_points === 0));
  check('final < gross (4 acertos anulados)', result.final_weighted_score < result.gross_score,
    { gross: result.gross_score, final: result.final_weighted_score });
  check('final = gross - penalty_total',
    Math.abs(result.final_weighted_score - (result.gross_score - result.penalty_total)) < 0.001);
}

/* ------------------------------------------------------------------ */
/* Regra 1a: >1 descarte por bloco → só 1 é válido                     */
/* ------------------------------------------------------------------ */

{
  const exam = makeExam();
  // Bloco 1: 3 descartes → 1 válido + 2 extras. Blocos 2-4: 1 descarte cada.
  const overrides: Record<string, Partial<AnswerAction>> = {
    q01: { selected_option: null, is_discarded: true },
    q02: { selected_option: null, is_discarded: true },
    q03: { selected_option: null, is_discarded: true },
    q09: { selected_option: null, is_discarded: true }, // bloco 2, 1º descarte
    q15: { selected_option: null, is_discarded: true }, // bloco 3
    q21: { selected_option: null, is_discarded: true }, // bloco 4
  };
  const result = scoreAttempt(exam, answerAll(exam, overrides));

  const b1 = result.blocks.find((b) => b.block_number === 1)!;
  check('bloco 1 com 3 descartes: extra_discards = 2', b1.extra_discards === 2, b1.extra_discards, 2);
  check('2 questões marcadas is_extra_discard',
    result.results.filter((r) => r.is_extra_discard).length === 2);
  check('blocos com 1 descarte: sem penalização e sem extras',
    result.blocks.filter((b) => b.block_number !== 1).every((b) => !b.block_penalty_applied && b.extra_discards === 0));
  check('valid_discards = 4 (1 por bloco)', result.valid_discards === 4, result.valid_discards, 4);
  check('nenhuma penalização (todos os blocos descartaram)',
    result.penalties_applied === 0, result.penalties_applied, 0);
  // 24 - 6 descartes = 18 respondidas, todas corretas.
  check('total_answered = 18', result.total_answered === 18, result.total_answered, 18);
}

/* ------------------------------------------------------------------ */
/* Regra 1b (borda): bloco sem descartes e SEM acertos → nada a anular */
/* ------------------------------------------------------------------ */

{
  const exam = makeExam();
  // Bloco 1: erra tudo (selected 'B'), sem descarte → penalização não encontra
  // questão correta para anular.
  const overrides: Record<string, Partial<AnswerAction>> = {};
  for (let i = 1; i <= 8; i++) overrides[`q${String(i).padStart(2, '0')}`] = { selected_option: 'B' };
  const result = scoreAttempt(exam, answerAll(exam, overrides));

  const b1 = result.blocks.find((b) => b.block_number === 1)!;
  check('bloco sem descarte e sem acertos: penalização não se aplica',
    !b1.block_penalty_applied && b1.penalized_question_id === null, b1);
  check('penalties_applied = 3 (blocos 2-4 com acertos)',
    result.penalties_applied === 3, result.penalties_applied, 3);
}

/* ------------------------------------------------------------------ */
/* Regra 2: pontuação final = acertos válidos apenas                   */
/* ------------------------------------------------------------------ */

{
  const exam = makeExam();
  // Erros simples (sem descarte) não pontuam nem penalizam.
  const overrides: Record<string, Partial<AnswerAction>> = {
    q09: { selected_option: 'B' }, // erro simples no bloco 2
    q15: { selected_option: null, is_discarded: true }, // 1 descarte no bloco 3
    q21: { selected_option: null, is_discarded: true }, // 1 descarte no bloco 4
    q01: { selected_option: null, is_discarded: true }, // 1 descarte no bloco 1
  };
  const result = scoreAttempt(exam, answerAll(exam, overrides));

  const q09 = result.results.find((r) => r.question_id === 'q09')!;
  check('erro simples: sem pontos, sem penalização', q09.effective_points === 0 && !q09.is_penalized, q09);
  check('descarte mantido: neutro (0 pontos)',
    result.results.filter((r) => r.is_discarded).every((r) => r.effective_points === 0));
  // 21 respondidas (24 - 3 descartes), 20 corretas (q09 errou).
  check('total_answered = 21', result.total_answered === 21, result.total_answered, 21);
  check('total_correct = 20', result.total_correct === 20, result.total_correct, 20);
  // Bloco 2 sem descarte → penalização anula o 1º acerto do bloco:
  // 19 questões pontuam (20 acertos - 1 penalizada).
  const scoring = result.results.filter((r) => r.effective_points > 0);
  check('19 questões pontuam (20 acertos - 1 penalizada)', scoring.length === 19, scoring.length, 19);
  check('final_weighted_score = soma dos effective_points',
    Math.abs(result.final_weighted_score - scoring.reduce((s, r) => s + r.effective_points, 0)) < 0.001,
    result.final_weighted_score);
}

/* ------------------------------------------------------------------ */
/* Pontos explícitos no JSON vencem a dificuldade                      */
/* ------------------------------------------------------------------ */

{
  // Todas as questões num mesmo bloco (1), com 1 descarte válido: sem
  // penalização de bloco, e o valor explícito (10) vence a dificuldade.
  const exam: ScorableQuestion[] = [
    { id: 'x1', external_code: 'X-1', block_number: 1, difficulty_tag: 'facil', points_value: 10, correct_option: 'A', tags: ['t'] },
    { id: 'x2', external_code: 'X-2', block_number: 1, difficulty_tag: 'dificil', points_value: null, correct_option: 'A', tags: ['t'] },
    { id: 'x3', external_code: 'X-3', block_number: 1, difficulty_tag: null, points_value: null, correct_option: 'A', tags: ['t'] },
    { id: 'x4', external_code: 'X-4', block_number: 1, difficulty_tag: null, points_value: null, correct_option: 'A', tags: ['t'] },
  ];
  const result = scoreAttempt(exam, [
    { question_id: 'x1', selected_option: 'A', is_discarded: false },
    { question_id: 'x2', selected_option: 'A', is_discarded: false },
    { question_id: 'x3', selected_option: 'A', is_discarded: false },
    { question_id: 'x4', selected_option: null, is_discarded: true }, // descarte válido do bloco
  ]);
  // 10 (explícito) + 7 (difícil derivado) + 5.5 (default MÉDIA) = 22.5.
  check('pontos explícitos vencem dificuldade (x1=10, não 4); derivados: 7 + 5.5',
    result.final_weighted_score === 22.5, result.final_weighted_score, 22.5);
  check('nenhuma penalização de bloco (1 descarte válido no bloco)',
    result.penalties_applied === 0, result.penalties_applied, 0);
}

{
  // Default MÉDIA (5.5) quando dificuldade e valor explícito ausentes.
  const exam: ScorableQuestion[] = [
    { id: 'y1', external_code: 'Y-1', block_number: 1, difficulty_tag: null, points_value: null, correct_option: 'A' },
    { id: 'y2', external_code: 'Y-2', block_number: 1, difficulty_tag: null, points_value: null, correct_option: 'B' },
  ];
  const result = scoreAttempt(exam, [
    { question_id: 'y1', selected_option: 'A', is_discarded: false },
    { question_id: 'y2', selected_option: null, is_discarded: true },
  ]);
  check('sem dificuldade e sem valor: default MÉDIA 5.5 pontua',
    result.final_weighted_score === 5.5, result.final_weighted_score, 5.5);
}

/* ------------------------------------------------------------------ */
/* Regra 3: detector "X em Território Sabido"                          */
/* ------------------------------------------------------------------ */

{
  const answers: AttemptAnswerLike[] = [
    // Bloco 1, subtópico com 90% histórico → flag.
    { question_id: 'q01', subtopic_id: 'st-a', block_number: 1, selected_option: null, is_discarded: true, is_correct: false, is_penalized: false },
    // Bloco 2, subtópico com exatamente 75% → flag (>=).
    { question_id: 'q09', subtopic_id: 'st-b', block_number: 2, selected_option: null, is_discarded: true, is_correct: false, is_penalized: false },
    // Bloco 1, subtópico com 60% histórico → sem flag.
    { question_id: 'q02', subtopic_id: 'st-c', block_number: 1, selected_option: null, is_discarded: true, is_correct: false, is_penalized: false },
    // Bloco 3 (fora de 1-2), subtópico com 95% → sem flag.
    { question_id: 'q15', subtopic_id: 'st-a', block_number: 3, selected_option: null, is_discarded: true, is_correct: false, is_penalized: false },
    // Bloco 1, sem subtopic_id → sem flag.
    { question_id: 'q03', subtopic_id: null, block_number: 1, selected_option: null, is_discarded: true, is_correct: false, is_penalized: false },
    // Bloco 1, NÃO descartada → sem flag.
    { question_id: 'q04', subtopic_id: 'st-a', block_number: 1, selected_option: 'A', is_discarded: false, is_correct: true, is_penalized: false },
    // Bloco 2, subtópico sem histórico → sem flag.
    { question_id: 'q10', subtopic_id: 'st-unknown', block_number: 2, selected_option: null, is_discarded: true, is_correct: false, is_penalized: false },
  ];
  const accuracy: Record<string, number> = {
    'st-a': 0.9,
    'st-b': 0.75,
    'st-c': 0.6,
  };
  const flags = detectKnownTerritoryDiscard(answers, accuracy);

  check('detector: 2 flags (st-a bloco 1, st-b bloco 2)',
    flags.length === 2, flags, '2 flags');
  check('flag inclui acurácia histórica',
    flags.some((f) => f.subtopic_id === 'st-a' && f.historical_accuracy === 0.9));
  check('limiar é >= 75% (inclusivo)',
    flags.some((f) => f.subtopic_id === 'st-b' && f.historical_accuracy === 0.75));
  check('bloco 3 não é território sabido (fora de blocos 1-2)',
    !flags.some((f) => f.question_id === 'q15'));
  check('descartes <75% não sinalizados', !flags.some((f) => f.subtopic_id === 'st-c'));
}

/* ------------------------------------------------------------------ */
/* performanceByTags                                                   */
/* ------------------------------------------------------------------ */

{
  const exam = makeExam();
  const result = scoreAttempt(exam, answerAll(exam, { q01: { selected_option: null, is_discarded: true } }));
  const perf = performanceByTags(exam, result);
  check('performanceByTags retorna 4 tags (uma por bloco)', perf.length === 4, perf.length, 4);
  check('tag1 tem 7 respondidas (8 - 1 descartada)',
    perf.find((p) => p.tag === 'tag1')?.answered === 7);
}

/* ------------------------------------------------------------------ */
/* Validação do JSON de exemplo (contrato do seed)                     */
/* ------------------------------------------------------------------ */

{
  const sample = JSON.parse(
    readFileSync(resolve(__dirname, '../data/exams/sample-2027.json'), 'utf-8'),
  );
  check('sample-2027.json: slug presente', typeof sample.slug === 'string' && sample.slug.length > 0);
  check('sample-2027.json: 2 questões', sample.questions.length === 2, sample.questions.length, 2);
  check('sample-2027.json: questões têm chapter_code + subtopic_name',
    sample.questions.every((q: { chapter_code?: string; subtopic_name?: string }) => q.chapter_code && q.subtopic_name));
  check('sample-2027.json: questões têm LaTeX ($ ou $$) em enunciado ou alternativas',
    sample.questions.every((q: { statement_md: string; options: { text_md: string }[] }) =>
      /\$/.test(q.statement_md) || q.options.some((o) => /\$/.test(o.text_md))));
  check('sample-2027.json: questões têm distractor_traps não vazios',
    sample.questions.every((q: { distractor_traps?: unknown[] }) => Array.isArray(q.distractor_traps) && q.distractor_traps.length >= 4));
  check('sample-2027.json: 5 alternativas por questão',
    sample.questions.every((q: { options: unknown[] }) => q.options.length === 5));
  check('sample-2027.json: correct_option dentro das opções',
    sample.questions.every((q: { options: { key: string }[]; correct_option: string }) =>
      q.options.some((o) => o.key === q.correct_option)));
  // Dificuldades mapeiam para os valores oficiais.
  const difficulties: Record<string, number> = { facil: 4.0, media: 5.5, dificil: 7.0 };
  check('sample-2027.json: difficulty_tags válidos',
    sample.questions.every((q: { difficulty_tag: string }) => q.difficulty_tag in difficulties));
}

console.log(failures === 0 ? '\nTODOS OS TESTES PASSARAM ✓' : `\n${failures} FALHA(S) ✗`);
process.exit(failures === 0 ? 0 : 1);

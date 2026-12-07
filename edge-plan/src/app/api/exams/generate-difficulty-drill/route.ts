import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { validTopicTags } from '@/lib/difficulty-tracker';
import { DEFAULT_USER_ID } from '@/lib/user';
import type { Database, Question, QuestionOption } from '@/types/database';

export const dynamic = 'force-dynamic';

/**
 * Tarefa 2 — Gerador "Simulado das Minhas Dificuldades".
 *
 * POST /api/exams/generate-difficulty-drill
 *   Cria exam (mode='difficulty_drill', allow_discard=false, sem descarte)
 *   puxando questões das topic_tags ativas em user_topic_difficulties
 *   (com mastery_streak < 3), priorizando as menos vistas.
 *
 * Tamanho default: 15 questões (3 por tópico ativo, máx. 5 tópicos);
 * aceita { "size": N } no corpo (5–24).
 */

type BankQuestion = Omit<Question, 'id' | 'created_at'> & { id: string };

export async function POST(req: NextRequest) {
  const supabase = createServerClient();

  let size = 15;
  try {
    const body = (await req.json()) as { size?: number };
    if (typeof body?.size === 'number') size = Math.min(Math.max(Math.floor(body.size), 5), 24);
  } catch {
    // corpo vazio → default
  }

  // 1. Tópicos ativos (mastery_streak < 3), do maior sangramento para o menor.
  const { data: activeTopics, error: utdError } = await supabase
    .from('user_topic_difficulties')
    .select('topic_tag, mastery_streak')
    .eq('user_id', DEFAULT_USER_ID)
    .eq('is_active', true)
    .lt('mastery_streak', 3)
    .order('last_seen_at', { ascending: false })
    .limit(5);

  if (utdError) {
    return NextResponse.json({ error: `falha ao ler dificuldades: ${utdError.message}` }, { status: 500 });
  }

  const tags = (activeTopics ?? []).map((t) => t.topic_tag as string);
  if (tags.length === 0) {
    return NextResponse.json(
      {
        error:
          'Nenhum tópico com dificuldade ativa (mastery_streak < 3). Resolva simulados para o radar calibrar seus pontos fracos.',
      },
      { status: 409 },
    );
  }

  // 2. Questões das tags ativas (o array `tags` das questões contém 'CAP n').
  const { data: rawQuestions, error: qError } = await supabase
    .from('questions')
    .select(
      `id, external_code, exam_id, subtopic_id, block_number, difficulty_tag,
       tags, topic_tags, points_value, statement_md, image_url, options, correct_option,
       distractor_traps, solution_md`,
    )
    .contains('tags', tags)
    .limit(1000);

  if (qError) {
    return NextResponse.json({ error: `falha ao carregar questões: ${qError.message}` }, { status: 500 });
  }
  let pool = (rawQuestions ?? []) as unknown as BankQuestion[];
  if (pool.length === 0) {
    // fallback: sem matches por tag, usa o banco inteiro
    const { data: all } = await supabase
      .from('questions')
      .select(
        `id, external_code, exam_id, subtopic_id, block_number, difficulty_tag,
         tags, topic_tags, points_value, statement_md, image_url, options, correct_option,
         distractor_traps, solution_md`,
      )
      .limit(1000);
    pool = (all ?? []) as unknown as BankQuestion[];
  }

  // 3. Menos vistas primeiro (histórico de respostas).
  const { data: answers } = await supabase
    .from('attempt_answers')
    .select('question_id')
    .limit(20000);
  const seen = new Map<string, number>();
  for (const row of (answers ?? []) as Array<{ question_id: string }>) {
    seen.set(row.question_id, (seen.get(row.question_id) ?? 0) + 1);
  }
  pool.sort((a, b) => (seen.get(a.id) ?? 0) - (seen.get(b.id) ?? 0));

  // 4. Distribuição equilibrada entre as tags ativas (round-robin).
  const byTag = new Map<string, BankQuestion[]>();
  for (const q of pool) {
    const matched = (q.tags ?? []).find((t) => tags.includes(t)) ?? '__other__';
    const list = byTag.get(matched) ?? [];
    if (list.length < Math.ceil(size / Math.min(tags.length, 5)) + 2) {
      list.push(q);
      byTag.set(matched, list);
    }
  }
  const selected: BankQuestion[] = [];
  const usedIds = new Set<string>();
  let progressed = true;
  while (selected.length < size && progressed) {
    progressed = false;
    for (const tag of [...tags, '__other__']) {
      const list = byTag.get(tag) ?? [];
      const next = list.find((q) => !usedIds.has(q.id));
      if (next && selected.length < size) {
        selected.push(next);
        usedIds.add(next.id);
        progressed = true;
      }
    }
  }

  if (selected.length === 0) {
    return NextResponse.json({ error: 'Sem questões disponíveis para os tópicos ativos.' }, { status: 409 });
  }

  // 5. Cria o exame drill (sem descarte).
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  const slug = `simulado-dificuldades-${stamp}-${rand}`;
  const { data: examRow, error: examError } = await supabase
    .from('exams')
    .insert({
      slug,
      title: `Simulado das Minhas Dificuldades — ${tags.slice(0, 3).join(', ')}${tags.length > 3 ? ' +' : ''} (${selected.length} questões)`,
      exam_type: 'simulado',
      mode: 'difficulty_drill',
      allow_discard: false,
      duration_minutes: Math.max(15, selected.length * 4),
    })
    .select('id, slug')
    .single();

  if (examError || !examRow) {
    return NextResponse.json({ error: `falha ao criar exame: ${examError?.message}` }, { status: 500 });
  }

  // 6. Questões vinculadas ao drill, em escada crescente de dificuldade.
  const rank = { facil: 0, media: 1, dificil: 2, extra_dificil: 3 } as const;
  selected.sort((a, b) => rank[a.difficulty_tag ?? 'media'] - rank[b.difficulty_tag ?? 'media']);

  const inserts = selected.map((q, i) => ({
    external_code: `${slug.toUpperCase()}-Q${String(i + 1).padStart(2, '0')}`,
    exam_id: examRow.id,
    subtopic_id: q.subtopic_id,
    block_number: q.block_number,
    difficulty_tag: q.difficulty_tag,
    tags: q.tags ?? [],
    // Tarefa 3: herda as topic_tags do catálogo — base do radar de
    // dificuldades e do próprio drill (senão o tópico nunca sai do radar).
    topic_tags: validTopicTags((q as { topic_tags?: string[] }).topic_tags),
    statement_md: q.statement_md,
    image_url: q.image_url,
    options: (q.options ?? []) as QuestionOption[],
    correct_option: q.correct_option,
    distractor_traps: q.distractor_traps ?? null,
    solution_md: q.solution_md ?? null,
  }));

  const { error: insertError } = await supabase.from('questions').insert(inserts);
  if (insertError) {
    return NextResponse.json({ error: `falha ao inserir questões: ${insertError.message}` }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    slug: examRow.slug,
    exam_id: examRow.id,
    questions: selected.length,
    active_tags: tags,
  });
}

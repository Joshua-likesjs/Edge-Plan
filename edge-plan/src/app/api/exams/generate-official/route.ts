import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { validTopicTags } from '@/lib/difficulty-tracker';
import type { Database, Question, QuestionOption } from '@/types/database';

export const dynamic = 'force-dynamic';

/**
 * Tarefa 2 — Gerador dinâmico de Simulado Oficial (formato Edital 2027).
 *
 * POST /api/exams/generate-official
 *   Sorteia 24 questões inéditas/menos vistas do banco, respeitando a escada
 *   facil → media → dificil → extra_dificil nos 4 blocos (8+6+6+4):
 *     Bloco 1 (8q): CAP 1–6   → facil/media
 *     Bloco 2 (6q): CAP 7–12  → media/dificil
 *     Bloco 3 (6q): CAP 13–18 → dificil/extra_dificil
 *     Bloco 4 (4q): extra_dificil (Bayes, Markov, existência/monotonicidade…)
 *
 * Cria exam (mode='official', allow_discard=true, duration=90min) e retorna
 * o slug para redirecionar ao runner.
 */

const BLOCK_CAPS: Record<number, [number, number]> = {
  1: [1, 6],
  2: [7, 12],
  3: [13, 18],
  4: [13, 18],
};
const BLOCK_COUNTS: Record<number, number> = { 1: 8, 2: 6, 3: 6, 4: 4 };
/** Escada de dificuldade por bloco (ordem crescente dentro do bloco). */
const BLOCK_LADDER: Record<number, Array<'facil' | 'media' | 'dificil' | 'extra_dificil'>> = {
  1: ['facil', 'facil', 'facil', 'facil', 'facil', 'media', 'media', 'media'],
  2: ['facil', 'media', 'media', 'media', 'dificil', 'dificil'],
  3: ['media', 'dificil', 'dificil', 'dificil', 'extra_dificil', 'extra_dificil'],
  4: ['dificil', 'extra_dificil', 'extra_dificil', 'extra_dificil'],
};
const DIFF_RANK = { facil: 0, media: 1, dificil: 2, extra_dificil: 3 } as const;

type BankQuestion = Omit<Question, 'id' | 'created_at'> & {
  id: string;
  /** tags de assunto: ['CAP 7', ...] */
  tags: string[] | null;
};

function capNum(q: BankQuestion): number | null {
  const tag = (q.tags ?? []).find((t) => /^CAP \d+$/.test(t));
  return tag ? parseInt(tag.slice(4), 10) : null;
}

/** Conta quantas vezes cada questão já foi respondida (menos vista = prioridade). */
async function seenCounts(supabase: ReturnType<typeof createServerClient>): Promise<Map<string, number>> {
  const { data } = await supabase
    .from('attempt_answers')
    .select('question_id')
    .limit(20000);
  const counts = new Map<string, number>();
  for (const row of (data ?? []) as Array<{ question_id: string }>) {
    counts.set(row.question_id, (counts.get(row.question_id) ?? 0) + 1);
  }
  return counts;
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function POST(_req: NextRequest) {
  const supabase = createServerClient();

  // 1. Banco completo: questões do catálogo (exam 'banco-de-questoes' + seeds).
  const { data: rawQuestions, error: qError } = await supabase
    .from('questions')
    .select(
      `id, external_code, exam_id, subtopic_id, block_number, difficulty_tag,
       tags, topic_tags, points_value, statement_md, image_url, options, correct_option,
       distractor_traps, solution_md`,
    )
    .limit(2000);

  if (qError) {
    return NextResponse.json({ error: `falha ao carregar questões: ${qError.message}` }, { status: 500 });
  }
  const bank = (rawQuestions ?? []) as unknown as BankQuestion[];
  if (bank.length === 0) {
    return NextResponse.json(
      { error: 'Banco vazio — rode o seed (scripts/seed-exams.ts) antes.' },
      { status: 409 },
    );
  }

  const seen = await seenCounts(supabase);

  // 2. Seleção por bloco: tema do bloco + escada de dificuldade.
  const selected: Array<{ q: BankQuestion; block: number }> = [];
  const usedIds = new Set<string>();

  for (const block of [1, 2, 3, 4] as const) {
    const [lo, hi] = BLOCK_CAPS[block];
    const ladder = BLOCK_LADDER[block];
    const wantCount: Record<string, number> = {};
    for (const d of ladder) wantCount[d] = (wantCount[d] ?? 0) + 1;

    const inTheme = (q: BankQuestion): boolean => {
      const c = capNum(q);
      if (block === 4) return c !== null && c >= 11; // CAP 11–18 + extra
      return c !== null && lo <= c && c <= hi;
    };

    const picked: BankQuestion[] = [];
    // 1ª passada: dificuldade exata
    for (const [diff, count] of Object.entries(wantCount)) {
      let pool = bank.filter(
        (q) => !usedIds.has(q.id) && inTheme(q) && (q.difficulty_tag ?? 'media') === diff,
      );
      // prioriza as menos vistas
      pool.sort((a, b) => (seen.get(a.id) ?? 0) - (seen.get(b.id) ?? 0));
      for (const q of pool.slice(0, count)) {
        picked.push(q);
        usedIds.add(q.id);
      }
    }
    // 2ª passada: relaxa dificuldade mantendo o tema, mais próxima da escada
    if (picked.length < BLOCK_COUNTS[block]) {
      const target = Math.max(...ladder.map((d) => DIFF_RANK[d]));
      const pool = bank
        .filter((q) => !usedIds.has(q.id) && inTheme(q))
        .sort(
          (a, b) =>
            Math.abs(DIFF_RANK[a.difficulty_tag ?? 'media'] - target) -
              Math.abs(DIFF_RANK[b.difficulty_tag ?? 'media'] - target) ||
            (seen.get(a.id) ?? 0) - (seen.get(b.id) ?? 0),
        );
      for (const q of pool) {
        if (picked.length >= BLOCK_COUNTS[block]) break;
        picked.push(q);
        usedIds.add(q.id);
      }
    }
    // 3ª passada: qualquer questão restante (mantém o exame completo)
    if (picked.length < BLOCK_COUNTS[block]) {
      const pool = shuffle(bank.filter((q) => !usedIds.has(q.id)));
      for (const q of pool) {
        if (picked.length >= BLOCK_COUNTS[block]) break;
        picked.push(q);
        usedIds.add(q.id);
      }
    }
    for (const q of picked) selected.push({ q, block });
  }

  if (selected.length === 0) {
    return NextResponse.json({ error: 'Sem questões disponíveis para gerar o simulado.' }, { status: 409 });
  }

  // 3. Ordena dentro do exame: bloco → escada de dificuldade.
  selected.sort(
    (a, b) => a.block - b.block || DIFF_RANK[a.q.difficulty_tag ?? 'media'] - DIFF_RANK[b.q.difficulty_tag ?? 'media'],
  );

  // 4. Cria o exame dinâmico.
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  const slug = `simulado-oficial-dinamico-${stamp}-${rand}`;
  const { data: examRow, error: examError } = await supabase
    .from('exams')
    .insert({
      slug,
      title: `Simulado Oficial Gerado — Edital 2027 (${selected.length} questões · 4 blocos)`,
      exam_type: 'simulado',
      mode: 'official',
      allow_discard: true,
      duration_minutes: 90,
    })
    .select('id, slug')
    .single();

  if (examError || !examRow) {
    return NextResponse.json({ error: `falha ao criar exame: ${examError?.message}` }, { status: 500 });
  }

  // 5. Vincula as questões selecionadas ao novo exame.
  // As questões pertencem ao exame original (banco); duplicamos com novo
  // external_code derivado para compor o simulado (o catálogo permanece).
  const inserts = selected.map(({ q, block }, i) => ({
    external_code: `${slug.toUpperCase()}-Q${String(i + 1).padStart(2, '0')}`,
    // aponta para o exame novo; herda subtopic do catálogo
    exam_id: examRow.id,
    subtopic_id: q.subtopic_id,
    block_number: block,
    difficulty_tag: q.difficulty_tag,
    tags: q.tags ?? [],
    // Tarefa 3: herda as topic_tags do catálogo — sem isso o tracker de
    // dificuldades não tem o que gravar ao finalizar o simulado dinâmico.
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

  const blocksSummary = { 1: 0, 2: 0, 3: 0, 4: 0 } as Record<number, number>;
  for (const { block } of selected) blocksSummary[block] += 1;

  return NextResponse.json({
    ok: true,
    slug: examRow.slug,
    exam_id: examRow.id,
    questions: selected.length,
    blocks: blocksSummary,
  });
}

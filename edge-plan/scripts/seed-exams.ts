#!/usr/bin/env tsx
/**
 * Edge Plan — Seed de provas a partir de JSONs em data/exams/.
 *
 * Uso:
 *   npx tsx scripts/seed-exams.ts                     # processa todos os JSONs
 *   npx tsx scripts/seed-exams.ts data/exams/foo.json # processa um arquivo
 *
 * Variáveis de ambiente (carregadas automaticamente de .env.local):
 *   NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY
 *   (fallback: SUPABASE_URL / SUPABASE_ANON_KEY)
 *
 * Pipeline por arquivo:
 *   1. Valida o contrato do JSON (ver SeedExam em src/types/database.ts).
 *   2. Upsert do exame em `exams` pelo `slug`.
 *   3. Para cada questão com (chapter_code, subtopic_name):
 *      busca o capítulo por código → busca subtópico por (chapter_id, name);
 *      se não existir, CRIA o subtópico; se o capítulo não existir, reporta
 *      erro (capítulos vêm do seed de conteúdo).
 *   4. Upsert da questão em `questions` pelo conflito único `external_code`.
 *
 * Idempotente: re-rodar nunca duplica (upserts por chaves únicas).
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type {
  Database,
  SeedExam,
  SeedQuestion,
  QuestionInsert,
} from '../src/types/database';
import { loadEnvLocal } from './load-env-local';

// Garante que .env.local esteja em process.env mesmo sem export manual.
loadEnvLocal();

/* ------------------------------------------------------------------ */
/* Ambiente e cliente                                                  */
/* ------------------------------------------------------------------ */

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error(
    '✗ Configure NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY ' +
      '(ou SUPABASE_URL / SUPABASE_ANON_KEY) antes de rodar o seed.',
  );
  process.exit(1);
}

const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/* ------------------------------------------------------------------ */
/* Validação do JSON de entrada                                        */
/* ------------------------------------------------------------------ */

const EXAM_TYPES = ['prova_anterior', 'simulado', 'modulo_treino'] as const;
const DIFFICULTIES = ['facil', 'media', 'dificil', 'extra_dificil'] as const;
const BLOCKS = [1, 2, 3, 4] as const;

/**
 * Compatibilidade com JSONs antigos: 'medio' e 'muito_dificil' eram os rótulos
 * usados antes da unificação do enum de dificuldade. O validador aceita ambos
 * e os normaliza para o contrato atual ('media' / 'extra_dificil').
 */
const DIFFICULTY_LEGACY_MAP: Record<string, (typeof DIFFICULTIES)[number]> = {
  medio: 'media',
  muito_dificil: 'extra_dificil',
};

/** Normaliza difficulty_tag (legacy → contrato atual) ou falha se inválida. */
function normalizeDifficultyTag(
  file: string,
  where: string,
  value: unknown,
): (typeof DIFFICULTIES)[number] {
  if (typeof value !== 'string') {
    fail(file, `${where}.difficulty_tag deve ser string`);
  }
  if ((DIFFICULTIES as readonly string[]).includes(value)) {
    return value as (typeof DIFFICULTIES)[number];
  }
  const mapped = DIFFICULTY_LEGACY_MAP[value];
  if (mapped) {
    console.warn(`    ⚠ ${file}: ${where}.difficulty_tag "${value}" (legacy) → "${mapped}"`);
    return mapped;
  }
  fail(
    file,
    `${where}.difficulty_tag inválido: ${value} (use ${DIFFICULTIES.join(' | ')}; ` +
      `legados 'medio' e 'muito_dificil' são mapeados automaticamente)`,
  );
}

function fail(file: string, message: string): never {
  throw new Error(`[${file}] ${message}`);
}

function validateSeedExam(file: string, data: unknown): SeedExam {
  const name = basename(file);
  if (typeof data !== 'object' || data === null) fail(name, 'raiz deve ser um objeto');
  const exam = data as Record<string, unknown>;

  if (typeof exam.slug !== 'string' || !exam.slug.trim()) fail(name, 'slug é obrigatório');
  if (typeof exam.title !== 'string' || !exam.title.trim()) fail(name, 'title é obrigatório');
  if (!EXAM_TYPES.includes(exam.exam_type as never)) {
    fail(name, `exam_type inválido: ${String(exam.exam_type)} (use ${EXAM_TYPES.join(' | ')})`);
  }
  if (typeof exam.duration_minutes !== 'number' || exam.duration_minutes <= 0) {
    fail(name, 'duration_minutes deve ser um número positivo');
  }
  if (!Array.isArray(exam.questions) || exam.questions.length === 0) {
    fail(name, 'questions deve ser um array não vazio');
  }

  const seenCodes = new Set<string>();
  exam.questions.forEach((q: unknown, i: number) => {
    const question = q as Record<string, unknown>;
    const where = `questions[${i}]`;
    if (typeof question.external_code !== 'string' || !question.external_code.trim()) {
      fail(name, `${where}.external_code é obrigatório`);
    }
    if (seenCodes.has(question.external_code)) {
      fail(name, `${where}.external_code duplicado: ${String(question.external_code)}`);
    }
    seenCodes.add(question.external_code);

    // subtopic_name exige chapter_code (par usado para resolver subtopic_id).
    if (question.subtopic_name != null && question.chapter_code == null) {
      fail(name, `${where}.subtopic_name exige chapter_code`);
    }

    if (question.block_number != null && !BLOCKS.includes(question.block_number as never)) {
      fail(name, `${where}.block_number inválido: ${String(question.block_number)} (use 1–4)`);
    }

    if (typeof question.statement_md !== 'string' || !question.statement_md.trim()) {
      fail(name, `${where}.statement_md é obrigatório`);
    }
    if (!Array.isArray(question.options) || question.options.length < 2) {
      fail(name, `${where}.options deve ter ao menos 2 alternativas`);
    }
    const keys = new Set<string>();
    for (const opt of question.options as Record<string, unknown>[]) {
      if (typeof opt.key !== 'string' || !/^[A-Za-z]$/.test(opt.key)) {
        fail(name, `${where}.options[].key deve ser uma letra (A–E)`);
      }
      if (typeof opt.text_md !== 'string') {
        fail(name, `${where}.options[].text_md deve ser string`);
      }
      keys.add((opt.key as string).toUpperCase());
    }
    if (typeof question.correct_option !== 'string' || !keys.has(question.correct_option.toUpperCase())) {
      fail(name, `${where}.correct_option "${String(question.correct_option)}" não está entre as opções`);
    }
    if (question.difficulty_tag != null) {
      // Aceita o contrato atual + legados ('medio' → 'media',
      // 'muito_dificil' → 'extra_dificil'); reescreve in-place para o
      // upsert gravar sempre o valor normalizado.
      question.difficulty_tag = normalizeDifficultyTag(
        name,
        where,
        question.difficulty_tag,
      );
    }
    if (
      question.points_value != null &&
      (typeof question.points_value !== 'number' || question.points_value < 0)
    ) {
      fail(name, `${where}.points_value deve ser número >= 0`);
    }
  });

  return exam as unknown as SeedExam;
}

/* ------------------------------------------------------------------ */
/* Resolução de subtópicos (busca ou cria)                             */
/* ------------------------------------------------------------------ */

/** Cache local para evitar queries repetidas de chapters/subtopics. */
const chapterCache = new Map<string, string | null>(); // code -> id
const subtopicCache = new Map<string, string | null>(); // `${chapterId}::${name}` -> id

async function resolveSubtopicId(
  chapterCode: string,
  subtopicName: string,
  report: { errors: string[] },
): Promise<string | null> {
  // 1. Capítulo por código.
  let chapterId = chapterCache.get(chapterCode);
  if (chapterId === undefined) {
    const { data, error } = await supabase
      .from('chapters')
      .select('id')
      .eq('code', chapterCode)
      .limit(1);
    if (error) {
      report.errors.push(`falha ao buscar capítulo "${chapterCode}": ${error.message}`);
      chapterCache.set(chapterCode, null);
      return null;
    }
    chapterId = data[0]?.id ?? null;
    chapterCache.set(chapterCode, chapterId);
  }
  if (!chapterId) {
    report.errors.push(
      `capítulo "${chapterCode}" não encontrado — faça o seed de conteúdo (chapters) antes.`,
    );
    return null;
  }

  // 2. Subtópico por (chapter_id, name) — busca ou cria.
  const cacheKey = `${chapterId}::${subtopicName}`;
  let subtopicId = subtopicCache.get(cacheKey);
  if (subtopicId === undefined) {
    const { data, error } = await supabase
      .from('subtopics')
      .select('id')
      .eq('chapter_id', chapterId)
      .eq('name', subtopicName)
      .limit(1);
    if (error) {
      report.errors.push(`falha ao buscar subtópico "${subtopicName}": ${error.message}`);
      subtopicCache.set(cacheKey, null);
      return null;
    }
    if (data[0]?.id) {
      subtopicId = data[0].id;
    } else {
      // Não existe: cria (o JSON de seed é fonte suficiente para subtópicos).
      const { data: created, error: insertError } = await supabase
        .from('subtopics')
        .insert({ chapter_id: chapterId, name: subtopicName })
        .select('id')
        .single();
      if (insertError || !created) {
        report.errors.push(
          `falha ao criar subtópico "${subtopicName}" no capítulo ${chapterCode}: ${insertError?.message}`,
        );
        subtopicCache.set(cacheKey, null);
        return null;
      }
      console.log(`    + subtópico criado: "${subtopicName}" (${chapterCode})`);
      subtopicId = created.id;
    }
    subtopicCache.set(cacheKey, subtopicId);
  }
  return subtopicId ?? null;
}

/* ------------------------------------------------------------------ */
/* Upsert de um exame                                                  */
/* ------------------------------------------------------------------ */

/**
 * Tarefa 2: converte data/questions/question-bank.json (catálogo deduplicado
 * e filtrado) em um SeedExam virtual 'banco-de-questoes'. Todas as questões
 * ficam disponíveis no Supabase para os geradores dinâmicos sorteados.
 */
function buildBankExam(bankPath: string): SeedExam {
  type BankEntry = {
    external_code: string;
    statement_md: string;
    options: Array<{ key: string; text_md: string }>;
    correct_option: string;
    solution_md: string | null;
    topic_tags: string[];
    primary_cap: string;
    difficulty_tag: string;
    source: string;
  };
  const bank = JSON.parse(readFileSync(bankPath, 'utf-8')) as BankEntry[];
  if (!Array.isArray(bank) || bank.length === 0) {
    throw new Error('question-bank.json vazio — rode scripts/build-question-bank.py antes.');
  }
  // Normaliza difficulty_tag legacy do catálogo ('medio'/'muito_dificil').
  for (const entry of bank) {
    entry.difficulty_tag = normalizeDifficultyTag(
      basename(bankPath),
      `bank[${entry.external_code}]`,
      entry.difficulty_tag,
    );
  }
  return {
    slug: 'banco-de-questoes',
    title: 'Banco de Questões — catálogo textual deduplicado (2022.1–2025)',
    exam_type: 'modulo_treino',
    mode: 'fixed',
    allow_discard: true,
    duration_minutes: 90,
    questions: bank.map((e) => ({
      external_code: e.external_code,
      // capítulo primário da classificação temática (CAP 1..18 / SUPLEMENTO→null)
      chapter_code: /^CAP \d+$/.test(e.primary_cap) ? e.primary_cap : null,
      subtopic_name: null,
      block_number: null,
      difficulty_tag: e.difficulty_tag as SeedQuestion['difficulty_tag'],
      topic_tags: e.topic_tags as SeedQuestion['topic_tags'],
      tags: e.topic_tags,
      statement_md: e.statement_md,
      options: e.options,
      correct_option: e.correct_option,
      solution_md: e.solution_md ?? null,
    })),
  };
}

interface SeedReport {
  file: string;
  slug: string;
  exam_id: string;
  questions_upserted: number;
  subtopics_linked: number;
  subtopics_created: number;
  errors: string[];
}

async function seedExam(filePath: string): Promise<SeedReport> {
  const file = basename(filePath);
  const report: SeedReport = {
    file,
    slug: '',
    exam_id: '',
    questions_upserted: 0,
    subtopics_linked: 0,
    subtopics_created: 0,
    errors: [],
  };

  const raw = JSON.parse(readFileSync(filePath, 'utf-8'));
  const exam = validateSeedExam(file, raw);
  report.slug = exam.slug;

  // 1. Upsert do exame por slug.
  const { data: examRow, error: examError } = await supabase
    .from('exams')
    .upsert(
      {
        slug: exam.slug,
        title: exam.title,
        exam_type: exam.exam_type,
        mode: exam.mode ?? 'fixed',
        allow_discard: exam.allow_discard ?? true,
        duration_minutes: exam.duration_minutes,
      },
      { onConflict: 'slug' },
    )
    .select('id')
    .single();

  if (examError || !examRow) {
    fail(file, `falha no upsert de exams (${exam.slug}): ${examError?.message}`);
  }
  report.exam_id = examRow.id;

  // 2. Upsert das questões por external_code (conflito único global).
  for (const q of exam.questions) {
    let subtopicId: string | null = null;
    if (q.chapter_code && q.subtopic_name) {
      const cacheSizeBefore = subtopicCache.size;
      subtopicId = await resolveSubtopicId(q.chapter_code, q.subtopic_name, report);
      if (subtopicId) {
        report.subtopics_linked += 1;
        if (subtopicCache.size > cacheSizeBefore) report.subtopics_created += 1;
      }
    }

    const insert: QuestionInsert = {
      external_code: q.external_code,
      exam_id: report.exam_id,
      subtopic_id: subtopicId,
      block_number: q.block_number ?? null,
      difficulty_tag: q.difficulty_tag ?? null,
      topic_tags: (q.topic_tags ?? q.tags ?? []) as QuestionInsert['topic_tags'],
      tags: q.tags ?? [],
      // Sem valor explícito, o default do banco (5.50 = MÉDIA) é mantido;
      // o motor de correção também deriva 4.0/5.5/7.0 pela dificuldade.
      ...(q.points_value != null ? { points_value: q.points_value } : {}),
      statement_md: q.statement_md,
      image_url: q.image_url ?? null,
      options: q.options.map((o) => ({ key: o.key.toUpperCase(), text_md: o.text_md })),
      correct_option: q.correct_option.toUpperCase(),
      distractor_traps: q.distractor_traps ?? null,
      solution_md: q.solution_md ?? null,
    };

    const { error } = await supabase
      .from('questions')
      .upsert(insert, { onConflict: 'external_code' });

    if (error) {
      report.errors.push(`questão ${q.external_code}: ${error.message}`);
    } else {
      report.questions_upserted += 1;
    }
  }

  return report;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dataDir = resolve(__dirname, '../data/exams');

  let files: string[];
  if (args.length > 0) {
    files = args.map((a) => resolve(a));
  } else {
    files = readdirSync(dataDir)
      // '.question-bank.generated.json' é gerado pelo próprio seed (abaixo)
      // e persiste em data/exams/ — excluído do scan para não processar o
      // banco duas vezes em execuções seguintes.
      .filter((f) => f.endsWith('.json') && f !== '.question-bank.generated.json')
      .map((f) => join(dataDir, f));
    // Tarefa 2: inclui o banco de questões (catálogo completo) como exame
    // virtual 'banco-de-questoes' — os geradores dinâmicos sorteiam dele.
    const bankPath = resolve(__dirname, '../data/questions/question-bank.json');
    if (existsSync(bankPath)) {
      const bankExam = buildBankExam(bankPath);
      const bankFile = join(dataDir, '.question-bank.generated.json');
      writeFileSync(bankFile, JSON.stringify(bankExam));
      // O banco compartilha external_code com os simulados oficiais (o catálogo
      // é deduplicado sobre as mesmas provas). Como o upsert usa o conflito
      // único global external_code, quem for processado por último "possui" a
      // questão — e o exame anterior fica vazio. Processamos o banco PRIMEIRO:
      // os simulados oficiais (24 questões cada) ficam íntegros e o catálogo
      // retém apenas as questões que não entram em nenhum simulado.
      files.unshift(bankFile);
    }
  }

  if (files.length === 0) {
    console.log('Nenhum JSON encontrado em data/exams/ (nem passado como argumento). Nada a fazer.');
    return;
  }

  console.log(`\nEdge Plan — seed de provas`);
  console.log(`${files.length} arquivo(s) para processar\n`);

  const reports: SeedReport[] = [];
  for (const file of files) {
    if (!statSync(file).isFile()) continue;
    try {
      const report = await seedExam(file);
      reports.push(report);
      const status = report.errors.length === 0 ? '✓' : '⚠';
      console.log(
        `${status} ${report.file} → "${report.slug}": ` +
          `${report.questions_upserted} questão(ões) upsertadas, ` +
          `${report.subtopics_linked} vinculada(s) a subtópicos ` +
          `(${report.subtopics_created} criado(s))` +
          (report.errors.length ? `, ${report.errors.length} aviso(s)` : ''),
      );
      for (const err of report.errors) console.log(`    ⚠ ${err}`);
    } catch (err) {
      console.error(`✗ ${basename(file)}: ${(err as Error).message}`);
      reports.push({
        file: basename(file),
        slug: '',
        exam_id: '',
        questions_upserted: 0,
        subtopics_linked: 0,
        subtopics_created: 0,
        errors: [(err as Error).message],
      });
    }
  }

  // Relatório em arquivo para auditoria.
  const reportDir = resolve(__dirname, '../data/reports');
  mkdirSync(reportDir, { recursive: true });
  const reportPath = join(reportDir, `seed-${new Date().toISOString().slice(0, 10)}.json`);
  writeFileSync(reportPath, JSON.stringify(reports, null, 2));

  const totalQuestions = reports.reduce((s, r) => s + r.questions_upserted, 0);
  const totalErrors = reports.reduce((s, r) => s + r.errors.length, 0);
  console.log(`\nResumo: ${totalQuestions} questões upsertadas, ${totalErrors} aviso(s)/erro(s).`);
  console.log(`Relatório: ${reportPath}\n`);

  process.exit(totalErrors > 0 && totalQuestions === 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Erro fatal no seed:', err);
  process.exit(1);
});

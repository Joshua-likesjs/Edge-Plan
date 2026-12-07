#!/usr/bin/env tsx
/**
 * Edge Plan — Seed de capítulos a partir de JSONs em data/chapters/.
 *
 * Uso:
 *   npx tsx scripts/seed-chapters.ts                          # processa todos os JSONs
 *   npx tsx scripts/seed-chapters.ts data/chapters/volume-1.json
 *
 * Variáveis de ambiente (carregadas automaticamente de .env.local):
 *   NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY
 *   (fallback: SUPABASE_URL / SUPABASE_ANON_KEY)
 *
 * Formato esperado: cada arquivo .json em data/chapters/ contém um ARRAY de
 * capítulos no contrato:
 *   { code, volume, title, edital_topic, real_exam_frequency,
 *     theory_md, formulas_card_md, traps_md, sixty_sec_review_md }
 *
 * Os arquivos são processados em ordem alfabética (volume-1.json, volume-2.json,
 * volume-3.json, ...). pages-manifest.json é ignorado: é um manifesto de
 * extração do PDF (objeto, não array de capítulos). Cada capítulo é
 * sincronizado com UPSERT na tabela `chapters` pelo conflito único `code` —
 * idempotente, re-rodar nunca duplica.
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { Database, ChapterInsert } from '../src/types/database';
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
      '(ou SUPABASE_URL / SUPABASE_ANON_KEY) em .env.local antes de rodar o seed.',
  );
  process.exit(1);
}

if (!/^https?:\/\//.test(SUPABASE_URL)) {
  console.error(
    '✗ NEXT_PUBLIC_SUPABASE_URL não parece uma URL válida (deve começar com http:// ou https://). ' +
      'Verifique se .env.local contém as credenciais reais, e não placeholders.',
  );
  process.exit(1);
}

const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/* ------------------------------------------------------------------ */
/* Validação do contrato de cada capítulo                              */
/* ------------------------------------------------------------------ */

type SeedChapter = ChapterInsert;

function fail(file: string, message: string): never {
  throw new Error(`[${file}] ${message}`);
}

function optionalString(
  file: string,
  where: string,
  value: unknown,
): string | null {
  if (value == null) return null;
  if (typeof value !== 'string') fail(file, `${where} deve ser string`);
  return value;
}

function validateSeedChapter(
  file: string,
  raw: unknown,
  index: number,
): SeedChapter {
  const where = `chapters[${index}]`;
  if (typeof raw !== 'object' || raw === null) fail(file, `${where} deve ser um objeto`);

  const c = raw as Record<string, unknown>;

  if (typeof c.code !== 'string' || !c.code.trim()) {
    fail(file, `${where}.code é obrigatório (ex.: 'MAT-V1-C03')`);
  }
  if (typeof c.volume !== 'number' || !Number.isInteger(c.volume) || c.volume < 1) {
    fail(file, `${where}.volume deve ser um inteiro >= 1`);
  }
  if (typeof c.title !== 'string' || !c.title.trim()) {
    fail(file, `${where}.title é obrigatório`);
  }
  if (typeof c.edital_topic !== 'string' || !c.edital_topic.trim()) {
    fail(file, `${where}.edital_topic é obrigatório (tópico oficial do edital)`);
  }

  let realExamFrequency: number | null = null;
  if (c.real_exam_frequency != null) {
    if (
      typeof c.real_exam_frequency !== 'number' ||
      c.real_exam_frequency < 0 ||
      c.real_exam_frequency > 1
    ) {
      fail(file, `${where}.real_exam_frequency deve ser número entre 0 e 1`);
    }
    realExamFrequency = c.real_exam_frequency;
  }

  return {
    code: c.code,
    volume: c.volume,
    title: c.title,
    edital_topic: c.edital_topic,
    ...(realExamFrequency != null ? { real_exam_frequency: realExamFrequency } : {}),
    theory_md: optionalString(file, `${where}.theory_md`, c.theory_md),
    formulas_card_md: optionalString(file, `${where}.formulas_card_md`, c.formulas_card_md),
    traps_md: optionalString(file, `${where}.traps_md`, c.traps_md),
    sixty_sec_review_md: optionalString(file, `${where}.sixty_sec_review_md`, c.sixty_sec_review_md),
  };
}

/* ------------------------------------------------------------------ */
/* Seed de um arquivo (array de capítulos)                             */
/* ------------------------------------------------------------------ */

async function seedChaptersFile(filePath: string): Promise<number> {
  const file = basename(filePath);
  const raw: unknown = JSON.parse(readFileSync(filePath, 'utf-8'));
  if (!Array.isArray(raw)) fail(file, 'a raiz do JSON deve ser um array de capítulos');
  if (raw.length === 0) fail(file, 'array de capítulos vazio');

  const chapters = raw.map((c, i) => validateSeedChapter(file, c, i));

  // Códigos duplicados dentro do mesmo arquivo => erro explícito.
  const seen = new Set<string>();
  for (const c of chapters) {
    if (seen.has(c.code)) fail(file, `code duplicado no arquivo: "${c.code}"`);
    seen.add(c.code);
  }

  let upserted = 0;
  for (const chapter of chapters) {
    const { error } = await supabase
      .from('chapters')
      .upsert(chapter, { onConflict: 'code' });

    if (error) {
      console.error(`  ✗ ${chapter.code}: ${error.message}`);
    } else {
      console.log(`  ✓ ${chapter.code} — ${chapter.title}`);
      upserted += 1;
    }
  }
  return upserted;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dataDir = resolve(__dirname, '../data/chapters');

  let files: string[];
  if (args.length > 0) {
    files = args.map((a) => resolve(a));
  } else {
    files = readdirSync(dataDir)
      .filter((f) => f.endsWith('.json') && f !== 'pages-manifest.json')
      .sort() // ordem alfabética: volume-1.json, volume-2.json, volume-3.json...
      .map((f) => join(dataDir, f));
  }

  console.log(`\nEdge Plan — seed de capítulos`);
  if (files.length === 0) {
    console.log('Nenhum JSON encontrado em data/chapters/ (nem passado como argumento). Nada a fazer.\n');
    return;
  }
  console.log(`${files.length} arquivo(s) para processar\n`);

  let total = 0;
  let hadError = false;
  for (const file of files) {
    if (!statSync(file).isFile()) continue;
    try {
      const upserted = await seedChaptersFile(file);
      total += upserted;
    } catch (err) {
      console.error(`✗ ${basename(file)}: ${(err as Error).message}`);
      hadError = true;
    }
  }

  console.log(`\nResumo: ${total} capítulo(s) sincronizado(s) na tabela chapters.`);
  console.log('');
  process.exit(hadError && total === 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Erro fatal no seed:', err);
  process.exit(1);
});

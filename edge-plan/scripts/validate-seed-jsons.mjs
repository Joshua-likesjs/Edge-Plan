#!/usr/bin/env node
/**
 * Validação offline dos JSONs de seed gerados pela Tarefa 2
 * (espelha validateSeedExam do scripts/seed-exams.ts sem tocar no Supabase).
 *
 * Uso: node scripts/validate-seed-jsons.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const EXAM_TYPES = ['prova_anterior', 'simulado', 'modulo_treino'];
const DIFFICULTIES = ['facil', 'media', 'dificil', 'extra_dificil'];
const BLOCKS = [1, 2, 3, 4];

let files = readdirSync(resolve('data/exams'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => join('data/exams', f));
files.push(resolve('data/questions/question-bank.json'));

let ok = 0;
let fail = 0;
const bankCodes = new Set();

for (const file of files) {
  const name = basename(file);
  const isBank = name === 'question-bank.json';
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf-8'));
  } catch (e) {
    console.error(`✗ ${name}: JSON inválido (${e.message})`);
    fail++;
    continue;
  }

  if (isBank) {
    // Contrato do catálogo: external_code, statement_md, options, correct,
    // topic_tags (1..3), difficulty_tag com extra_dificil.
    let i = 0;
    for (const q of data) {
      i++;
      const where = `${name}[${i}]`;
      const problems = [];
      if (typeof q.external_code !== 'string' || !q.external_code.trim()) problems.push('external_code');
      if (bankCodes.has(q.external_code)) problems.push('external_code duplicado');
      bankCodes.add(q.external_code);
      if (typeof q.statement_md !== 'string' || q.statement_md.trim().length < 30) problems.push('statement_md curto/vazio');
      if (!Array.isArray(q.options) || q.options.length !== 5) problems.push(`options=${q.options?.length}`);
      else {
        const keys = q.options.map((o) => o.key);
        if (keys.join('') !== 'ABCDE') problems.push(`keys=${keys}`);
        for (const o of q.options) if (typeof o.text_md !== 'string' || !o.text_md.trim()) problems.push(`option ${o.key} vazia`);
      }
      if (!/^[A-E]$/.test(q.correct_option ?? '')) problems.push(`correct_option=${q.correct_option}`);
      if (!Array.isArray(q.topic_tags) || q.topic_tags.length < 1 || q.topic_tags.length > 3) problems.push('topic_tags 1..3');
      if (!['facil', 'media', 'dificil', 'extra_dificil'].includes(q.difficulty_tag)) problems.push(`difficulty_tag=${q.difficulty_tag}`);
      if (problems.length) {
        console.error(`✗ ${where} (${q.external_code}): ${problems.join(', ')}`);
        fail++;
      } else ok++;
    }
    console.log(`✓ ${name}: ${data.length} questões validadas (catálogo)`);
    continue;
  }

  // Contrato SeedExam
  const problems = [];
  if (typeof data.slug !== 'string' || !data.slug.trim()) problems.push('slug');
  if (typeof data.title !== 'string' || !data.title.trim()) problems.push('title');
  if (!EXAM_TYPES.includes(data.exam_type)) problems.push(`exam_type=${data.exam_type}`);
  if (typeof data.duration_minutes !== 'number' || data.duration_minutes <= 0) problems.push('duration_minutes');
  if (!Array.isArray(data.questions) || data.questions.length === 0) problems.push('questions vazio');
  const seen = new Set();
  const blockCount = {};
  for (const [i, q] of (data.questions ?? []).entries()) {
    const where = `questions[${i}]`;
    if (typeof q.external_code !== 'string' || !q.external_code.trim()) problems.push(`${where}.external_code`);
    if (seen.has(q.external_code)) problems.push(`${where}.external_code duplicado`);
    seen.add(q.external_code);
    if (q.statement_md == null || String(q.statement_md).trim().length < 30) problems.push(`${where}.statement_md`);
    if (!Array.isArray(q.options) || q.options.length !== 5) problems.push(`${where}.options`);
    else {
      const keys = new Set(q.options.map((o) => o.key));
      if (!keys.has(q.correct_option)) problems.push(`${where}.correct_option fora das opções`);
    }
    if (q.difficulty_tag != null && !DIFFICULTIES.includes(q.difficulty_tag)) problems.push(`${where}.difficulty_tag=${q.difficulty_tag}`);
    if (q.block_number != null) {
      if (!BLOCKS.includes(q.block_number)) problems.push(`${where}.block_number=${q.block_number}`);
      blockCount[q.block_number] = (blockCount[q.block_number] ?? 0) + 1;
    }
  }
  // simulados oficiais: 24 questões, 8+6+6+4
  if (String(data.slug).startsWith('simulado-oficial-')) {
    if (data.questions.length !== 24) problems.push(`total=${data.questions.length} (esperado 24)`);
    for (const b of [1, 2, 3, 4]) {
      if (blockCount[b] !== [8, 6, 6, 4][b - 1]) problems.push(`bloco ${b}=${blockCount[b]} (esperado ${[8, 6, 6, 4][b - 1]})`);
    }
    if (data.mode !== 'official') problems.push(`mode=${data.mode}`);
    if (data.allow_discard !== true) problems.push('allow_discard !== true');
    if (data.duration_minutes !== 90) problems.push(`duration=${data.duration_minutes}`);
  }
  if (problems.length) {
    console.error(`✗ ${name}: ${problems.join(' | ')}`);
    fail++;
  } else {
    console.log(`✓ ${name}: ${data.questions.length} questões OK${Object.keys(blockCount).length ? ` blocos=${JSON.stringify(blockCount)}` : ''}`);
    ok++;
  }
}

console.log(`\n${ok} OK, ${fail} falha(s)`);
process.exit(fail > 0 ? 1 : 0);

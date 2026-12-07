#!/usr/bin/env node
/**
 * Mock PostgREST para validar os seeds do Edge Plan sem Supabase real.
 *
 * Sobe um servidor HTTP em 127.0.0.1:59921 que fala o protocolo do
 * postgrest-js (o que @supabase/supabase-js usa por baixo):
 *   - POST com Prefer: resolution=merge-duplicates → upsert
 *     (merge do body sobre a linha existente pelo on_conflict)
 *   - GET com filtros eq./ov./cs. + order + limit + Accept vnd.pgrst.object
 *   - aplica as constraints do supabase/schema.sql:
 *       exams_mode_check, questions_difficulty_tag_check,
 *       FKs (exam_id, chapter_id, subtopic_id, attempt_id, question_id),
 *       uniques (slug, code, external_code, (chapter_id,name))
 *   - default columns: id (uuid), created_at
 *
 * Uso: node scripts/mock-postgrest.mjs [porta]
 * Depois: NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:59921 \
 *         NEXT_PUBLIC_SUPABASE_ANON_KEY=test-anon-key \
 *         npx tsx scripts/seed-chapters.ts
 */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2] ?? 59921);

/* ------------------------------------------------------------------ */
/* Constraints espelhadas de supabase/schema.sql                       */
/* ------------------------------------------------------------------ */
const EXAM_MODES = new Set(['official', 'difficulty_drill', 'real', 'treino', 'fixed']);
const DIFFICULTY_TAGS = new Set(['facil', 'media', 'dificil', 'extra_dificil']);
const EXAM_TYPES = new Set(['prova_anterior', 'simulado', 'modulo_treino']);
const ATTEMPT_MODES = new Set(['real', 'treino']);
const TOPIC_TAG_RE = /^(CAP ([1-9]|1[0-8])|SUPLEMENTO)$/;

const TABLES = {
  chapters: {
    unique: ['code'],
    required: ['code', 'volume', 'title', 'edital_topic'],
    defaults: { theory_md: null, formulas_card_md: null, traps_md: null, sixty_sec_review_md: null, real_exam_frequency: null },
  },
  subtopics: {
    unique: null, // UNIQUE (chapter_id, name) — composto, validado à parte
    required: ['chapter_id', 'name'],
    defaults: { decoder_formula: null, decoder_tip: null, is_unprecedented: false },
  },
  exams: {
    unique: ['slug'],
    required: ['slug', 'title', 'exam_type', 'duration_minutes'],
    defaults: { mode: 'fixed', allow_discard: true },
  },
  questions: {
    unique: ['external_code'],
    required: ['external_code', 'exam_id', 'statement_md', 'options', 'correct_option'],
    defaults: { subtopic_id: null, block_number: null, difficulty_tag: null, topic_tags: [], tags: [], points_value: 5.5, image_url: null, distractor_traps: null, solution_md: null },
  },
  exam_attempts: { unique: null, required: ['exam_id'], defaults: { mode: 'treino' } },
  attempt_answers: { unique: null, required: ['attempt_id', 'question_id'], defaults: {} },
  user_topic_difficulties: { unique: null, required: ['user_id', 'topic_tag'], defaults: { mastery_streak: 0, is_active: true } },
};

//FKs: tabela → [coluna, tabela referenciada]
const FOREIGN_KEYS = {
  subtopics: [['chapter_id', 'chapters']],
  questions: [['exam_id', 'exams'], ['subtopic_id', 'subtopics']],
  exam_attempts: [['exam_id', 'exams']],
  attempt_answers: [['attempt_id', 'exam_attempts'], ['question_id', 'questions']],
};

// Estado em memória (reset por execução do processo).
const db = Object.fromEntries(Object.keys(TABLES).map((t) => [t, []]));

/* ------------------------------------------------------------------ */
/* Validação de constraints                                            */
/* ------------------------------------------------------------------ */
function validateRow(table, row, existingRow = null) {
  const cfg = TABLES[table];

  // NOT NULL (defaults já aplicados; required nunca pode faltar/vazio)
  for (const col of cfg.required) {
    if (row[col] === undefined || row[col] === null || row[col] === '') {
      return `${table}.${col} é NOT NULL (recebeu ${JSON.stringify(row[col])})`;
    }
  }

  // CHECK constraints
  if (table === 'exams') {
    if (!EXAM_TYPES.has(row.exam_type)) {
      return `exams.exam_type inválido: ${row.exam_type}`;
    }
    if (!EXAM_MODES.has(row.mode)) {
      return `exams_mode_check violada: mode=${row.mode} (aceitos: ${[...EXAM_MODES].join(', ')})`;
    }
    if (!(row.duration_minutes > 0)) {
      return `exams.duration_minutes deve ser > 0`;
    }
  }
  if (table === 'questions' && row.difficulty_tag != null) {
    if (!DIFFICULTY_TAGS.has(row.difficulty_tag)) {
      return `questions_difficulty_tag_check violada: ${row.difficulty_tag} (aceitos: ${[...DIFFICULTY_TAGS].join(', ')} ou NULL)`;
    }
  }
  if (table === 'exam_attempts' && !ATTEMPT_MODES.has(row.mode)) {
    return `exam_attempts.mode inválido: ${row.mode}`;
  }
  if (table === 'user_topic_difficulties' && !TOPIC_TAG_RE.test(row.topic_tag)) {
    return `user_topic_difficulties.topic_tag inválido: ${row.topic_tag}`;
  }
  if (table === 'chapters' && row.real_exam_frequency != null) {
    if (!(row.real_exam_frequency >= 0 && row.real_exam_frequency <= 1)) {
      return `chapters.real_exam_frequency deve estar entre 0 e 1`;
    }
  }

  // FKs
  for (const [col, refTable] of FOREIGN_KEYS[table] ?? []) {
    const val = row[col];
    if (val == null) continue;
    if (!db[refTable].some((r) => r.id === val)) {
      const refLabel = refTable === 'chapters'
        ? ` (chapters com esse id não existe — rode o seed de capítulos antes)`
        : '';
      return `FK violada: ${table}.${col}=${val} não existe em ${refTable}${refLabel}`;
    }
  }

  return null;
}

function uniqueConflict(table, row, excludeRow = null) {
  const cfg = TABLES[table];
  if (!cfg.unique) return null;
  for (const col of cfg.unique) {
    const other = db[table].find(
      (r) => r !== excludeRow && r[col] === row[col],
    );
    if (other) {
      return { col, value: row[col] };
    }
  }
  // UNIQUE composto de subtopics: (chapter_id, name)
  if (table === 'subtopics') {
    const other = db.subtopics.find(
      (r) => r !== excludeRow && r.chapter_id === row.chapter_id && r.name === row.name,
    );
    if (other) return { col: '(chapter_id,name)', value: `${row.chapter_id}/${row.name}` };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Filtros PostgREST (subconjunto usado pelos seeds e rotas)           */
/* ------------------------------------------------------------------ */
function matchesFilter(row, key, expr) {
  const op = expr.slice(0, expr.indexOf('.'));
  const val = expr.slice(expr.indexOf('.') + 1);
  switch (op) {
    case 'eq': {
      let parsed = val;
      try { parsed = JSON.parse(val); } catch { /* string crua */ }
      return String(row[key]) === String(parsed);
    }
    case 'cs': { // contains (array)
      try {
        const arr = JSON.parse(val);
        const rowArr = Array.isArray(row[key]) ? row[key] : [row[key]];
        return (Array.isArray(arr) ? arr : [arr]).every((v) => rowArr.includes(v));
      } catch { return false; }
    }
    case 'ov': { // overlaps (array)
      let items;
      if (val.startsWith('{')) items = val.slice(1, -1).split(',').map((s) => s.trim());
      else items = val.split(',').map((s) => s.trim());
      const rowArr = Array.isArray(row[key]) ? row[key] : [row[key]];
      return items.some((v) => rowArr.includes(v));
    }
    default:
      return false;
  }
}

function applyOrder(rows, params) {
  let out = [...rows];
  const orders = [...params.entries()].filter(([k]) => k === 'order');
  for (const [, spec] of orders.reverse()) {
    const [col, dir = 'asc'] = spec.split('.');
    out.sort((a, b) => {
      const av = a[col] ?? (dir === 'asc' ? Infinity : -Infinity);
      const bv = b[col] ?? (dir === 'asc' ? Infinity : -Infinity);
      const cmp = av === bv ? 0 : av > bv ? 1 : -1;
      return dir === 'desc' ? -cmp : cmp;
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Servidor                                                            */
/* ------------------------------------------------------------------ */
const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  // supabase-js monta {SUPABASE_URL}/rest/v1/{tabela} — aceita com ou sem
  // o prefixo para funcionar também com PostgREST puro.
  const parts = url.pathname.split('/').filter(Boolean);
  const table = parts[0] === 'rest' ? parts[2] : parts[0];
  let body = '';

  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const json = (status, data, extraHeaders = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...extraHeaders });
      res.end(JSON.stringify(data));
    };

    if (!table || !db[table]) {
      return json(404, { message: `relation "${table}" does not exist`, code: '42P01' });
    }

    const params = url.searchParams;
    const accept = req.headers.accept ?? '';
    const prefer = req.headers.prefer ?? '';
    const wantsObject = accept.includes('vnd.pgrst.object');

    try {
      /* ---------------- GET (select) ---------------- */
      if (req.method === 'GET') {
        let rows = [...db[table]];
        for (const [key, expr] of params.entries()) {
          if (['order', 'limit', 'offset', 'select', 'on_conflict'].includes(key)) continue;
          rows = rows.filter((r) => matchesFilter(r, key, expr));
        }
        rows = applyOrder(rows, params);
        const limit = Number(params.get('limit') ?? 0);
        if (limit > 0) rows = rows.slice(0, limit);
        const offset = Number(params.get('offset') ?? 0);
        if (offset > 0) rows = rows.slice(offset);

        if (wantsObject) {
          if (rows.length === 0) {
            return json(406, { code: 'PGRST116', message: 'JSON object requested,HTTP 406' });
          }
          return json(200, rows[0]);
        }
        return json(200, rows);
      }

      /* ---------------- POST (insert/upsert) ---------------- */
      if (req.method === 'POST') {
        const payload = JSON.parse(body || '[]');
        const rowsIn = Array.isArray(payload) ? payload : [payload];
        const isUpsert = prefer.includes('resolution=merge-duplicates')
          || prefer.includes('resolution=ignore-duplicates');
        const onConflict = params.get('on_conflict') ?? TABLES[table].unique?.[0];

        const inserted = [];
        for (const raw of rowsIn) {
          // aplica defaults do schema
          const cfg = TABLES[table];
          const row = { ...cfg.defaults, ...raw };
          if (!row.id) row.id = randomUUID();
          if (!row.created_at) row.created_at = new Date().toISOString();

          // valida constraints
          const err = validateRow(table, row);
          if (err) {
            return json(400, { code: '23514', message: `new row violates check constraint: ${err}` });
          }

          // unique / upsert
          if (isUpsert && onConflict) {
            const conflictRow = db[table].find(
              (r) => r[onConflict] === row[onConflict],
            );
            if (conflictRow) {
              if (prefer.includes('ignore-duplicates')) {
                inserted.push(conflictRow);
                continue;
              }
              // merge-duplicates: atualiza a linha existente (merge raso)
              const merged = { ...conflictRow, ...raw };
              const mergeErr = validateRow(table, merged, conflictRow);
              if (mergeErr) {
                return json(400, { code: '23514', message: `new row violates check constraint: ${mergeErr}` });
              }
              Object.assign(conflictRow, merged);
              inserted.push(conflictRow);
              continue;
            }
          }

          const conflict = uniqueConflict(table, row);
          if (conflict) {
            return json(409, {
              code: '23505',
              message: `duplicate key value violates unique constraint "${table}_${conflict.col}_key": ${conflict.value}`,
            });
          }

          db[table].push(row);
          inserted.push(row);
        }

        if (wantsObject) return json(201, inserted[0]);
        return json(201, inserted);
      }

      /* ---------------- PATCH (update) ---------------- */
      if (req.method === 'PATCH') {
        const payload = JSON.parse(body || '{}');
        let rows = [...db[table]];
        for (const [key, expr] of params.entries()) {
          if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(key)) continue;
          rows = rows.filter((r) => matchesFilter(r, key, expr));
        }
        for (const row of rows) {
          const merged = { ...row, ...payload };
          const err = validateRow(table, merged, row);
          if (err) {
            return json(400, { code: '23514', message: `new row violates check constraint: ${err}` });
          }
          Object.assign(row, merged);
        }
        if (wantsObject && rows.length > 0) return json(200, rows[0]);
        return json(200, rows);
      }

      /* ---------------- DELETE ---------------- */
      if (req.method === 'DELETE') {
        let rows = [...db[table]];
        for (const [key, expr] of params.entries()) {
          if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
          rows = rows.filter((r) => matchesFilter(r, key, expr));
        }
        for (const row of rows) {
          db[table] = db[table].filter((r) => r !== row);
        }
        return json(204, []);
      }

      return json(405, { message: 'method not allowed' });
    } catch (e) {
      return json(500, { message: e.message });
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-postgrest] ouvindo em http://127.0.0.1:${PORT}`);
  console.log('[mock-postgrest] constraints ativas: exams_mode_check, questions_difficulty_tag_check, FKs, uniques');
});

// Shutdown explícito via SIGTERM/SIGINT (o harness de validação usa isso).
const shutdown = () => {
  console.log('[mock-postgrest] desligando');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

#!/usr/bin/env bash
# Validação ponta a ponta dos seeds do Edge Plan contra o mock PostgREST.
#
# Sequência:
#   1. Sobe mock-postgrest.mjs (constraints do schema.sql aplicadas).
#   2. seed-chapters.ts  → 18 capítulos (3 volumes, sem pages-manifest).
#   3. seed-exams.ts     → 7 exames (banco primeiro + 5 simulados + sample).
#   4. Roda os seeds UMA SEGUNDA VEZ → idempotência (mesmos números).
#   5.Consulta o "banco" final e verifica o estado esperado.
#
# Falha (exit != 0) se qualquer seed reportar erro ou o estado divergir.
set -euo pipefail
# edge-plan/scripts/ → edge-plan/
cd "$(dirname "$0")/.."

PORT=59921
BASE="http://127.0.0.1:$PORT"

echo "=== [1] Subindo mock PostgREST (constraints do schema.sql) ==="
node scripts/mock-postgrest.mjs "$PORT" &
MOCK_PID=$!
trap 'kill $MOCK_PID 2>/dev/null || true' EXIT
sleep 1

export NEXT_PUBLIC_SUPABASE_URL="$BASE"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="test-anon-key"

echo ""
echo "=== [2] seed-chapters.ts (1ª execução) ==="
npx tsx scripts/seed-chapters.ts

echo ""
echo "=== [3] seed-exams.ts (1ª execução) ==="
npx tsx scripts/seed-exams.ts

echo ""
echo "=== [4] seed-chapters.ts + seed-exams.ts (2ª execução — idempotência) ==="
npx tsx scripts/seed-chapters.ts
npx tsx scripts/seed-exams.ts

echo ""
echo "=== [5] Estado final do banco (mock) ==="
python3 - "$BASE" <<'PYEOF'
import json, sys, urllib.request

base = sys.argv[1]
def get(path):
    with urllib.request.urlopen(base + path) as r:
        return json.load(r)

chapters = get('/chapters?select=id,code,volume,title')
exams = get('/exams?select=id,slug,mode,exam_type')
questions = get('/questions?select=id,external_code,exam_id,difficulty_tag,topic_tags')
subtopics = get('/subtopics?select=id,chapter_id,name')

print(f"chapters:   {len(chapters)}")
print(f"subtopics:  {len(subtopics)}")
print(f"exams:      {len(exams)}")
for e in exams:
    n = sum(1 for q in questions if q['exam_id'] == e['id'])
    print(f"  - {e['slug']:32} mode={e['mode']:17} type={e['exam_type']:16} questões={n}")
print(f"questions:  {len(questions)} (códigos únicos: {len({q['external_code'] for q in questions})})")
diffs = {}
for q in questions:
    d = q['difficulty_tag'] or 'NULL'
    diffs[d] = diffs.get(d, 0) + 1
print(f"difficulty_tag: {dict(sorted(diffs.items()))}")

# ------- Verificações -------
errors = []
def check(name, cond, detail=''):
    mark = '✓' if cond else '✗'
    print(f"  {mark} {name}" + (f" — {detail}" if detail and not cond else ''))
    if not cond:
        errors.append(name)

check('18 capítulos', len(chapters) == 18, f'obtive {len(chapters)}')
vols = {}
for c in chapters:
    vols[c['volume']] = vols.get(c['volume'], 0) + 1
check('6 capítulos por volume (1,2,3)', vols == {1: 6, 2: 6, 3: 6}, str(vols))

check('7 exames', len(exams) == 7, f'obtive {len(exams)}')
by_slug = {e['slug']: e for e in exams}
check("exame 'banco-de-questoes' existe", 'banco-de-questoes' in by_slug)
check("exame 'inteli-2027-sample' existe", 'inteli-2027-sample' in by_slug)
for i in range(1, 6):
    check(f"simulado-oficial-{i} existe", f'simulado-oficial-{i}' in by_slug)

# Simulados com 24 questões cada (banco processado primeiro não pode esvaziar)
exam_ids = {e['id']: e['slug'] for e in exams}
per_exam = {}
for q in questions:
    per_exam.setdefault(exam_ids[q['exam_id']], []).append(q)
for i in range(1, 6):
    n = len(per_exam.get(f'simulado-oficial-{i}', []))
    check(f'simulado-oficial-{i} tem 24 questões', n == 24, f'obtive {n}')
n_bank = len(per_exam.get('banco-de-questoes', []))
check('banco-de-questoes retém 137 − 120 = 17 questões próprias', n_bank == 17, f'obtive {n_bank}')
n_sample = len(per_exam.get('inteli-2027-sample', []))
check('inteli-2027-sample tem 2 questões', n_sample == 2, f'obtive {n_sample}')

check('139 questões no total (137 do banco + 2 do sample)', len(questions) == 139, f'obtive {len(questions)}')
check('todos os external_code únicos',
      len({q['external_code'] for q in questions}) == len(questions))

# difficulty_tag dentro do contrato unificado
bad_diffs = [q['external_code'] for q in questions
             if q['difficulty_tag'] and q['difficulty_tag'] not in
             ('facil', 'media', 'dificil', 'extra_dificil')]
check('nenhum difficulty_tag fora do contrato', not bad_diffs, str(bad_diffs[:5]))

# modes dentro do contrato
bad_modes = [e['slug'] for e in exams if e['mode'] not in
             ('fixed', 'official', 'difficulty_drill', 'real', 'treino')]
check('nenhum mode fora do contrato', not bad_modes, str(bad_modes))

# Toda questão tem topic_tags não vazio
no_tags = [q['external_code'] for q in questions if not q.get('topic_tags')]
check('todas as questões têm topic_tags', not no_tags, f'{len(no_tags)} sem tags')

print()
if errors:
    print(f"FALHOU: {len(errors)} verificação(ões) falharam: {errors}")
    sys.exit(1)
print("Mock + seeds: TODAS as verificações passaram.")
PYEOF

echo ""
echo "✓ Validação completa dos seeds passou."

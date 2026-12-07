# Relatório — Tarefa 2: Ingestão do Banco de Questões + Geradores Dinâmicos
Gerado em 2026-12-07 (rebuild completo v2) · Edge Plan (Edge-Plan/edge-plan)

## 1. Totais

- **Questões extraídas** das 5 provas oficiais: **212**
  - Inteli-2022.1: 24 · Inteli-2022.2: 24 (+24 da cópia com gabarito comentado) · Inteli-2023: 24 · Inteli-2024: 54 · Inteli-2025: 62
- **Questões catalogadas** (100% textuais, deduplicadas, em `data/questions/question-bank.json`): **137**
- **Descartadas por dependência de figura/imagem**: **30**
  - `dependencia_de_figura` (enunciado remete a figura/gráfico/foto indispensável): 22
  - `opções_em_imagem` (alternativas eram imagens no PDF): 6
  - `alternativa_degenerada_imagem` (glifo de fonte em vez de texto): 1
  - `alternativa_vazia_imagem`: 1
- **Descartadas por outros motivos**: **16**
  - `sem_gabarito_definido` (resposta era imagem/irrecuperável do texto): 6
  - `opções_duplicadas_ocr` (OCR colapsou frações das alternativas): 4
  - `enunciado_curto`: 6
- **Duplicatas removidas** (entre provas e a cópia comentada da 2022.2): **29**
- **Com solução comentada**: 115 de 137 (84%) — as demais provas trazem apenas o gabarito

## 2. Distribuição por dificuldade (escada Edital 2027)

- facil: **48**
- média: **48**
- difícil: **34**
- extra_difícil: **7** (Bayes tabular, Markov, análise de existência/monotonicidade, cadeias de 4+ degraus)

## 3. Distribuição por tag de assunto (CAP 1–18 + SUPLEMENTO)

| CAP | Q | | CAP | Q | | CAP | Q |
|---|---|---|---|---|---|---|---|
| CAP 1 | 44 | | CAP 8 | 18 | | CAP 15 | 3 |
| CAP 2 | 30 | | CAP 9 | 20 | | CAP 16 | 2 |
| CAP 3 | 14 | | CAP 10 | 11 | | CAP 17 | 6 |
| CAP 4 | 10 | | CAP 11 | 4 | | CAP 18 | 8 |
| CAP 6 | 23 | | CAP 12 | 2 | | SUPLEMENTO | 6 |
| CAP 7 | 19 | | CAP 13 | 29 | | CAP 14 | 5 |

## 4. Procedência (após dedup, fonte preferida = prova original)

- Inteli-2025: 47 · Inteli-2024: 42 · Inteli-2022.2: 17 · Inteli-2023: 17 · Inteli-2022.1: 14

## 5. Simulados Oficiais gerados (formato Edital 2027)

5 provas × 24 questões = 120 questões únicas (zero reuso entre provas), blocos 8+6+6+4,
`mode=official`, `allow_discard=true`, `duration_minutes=90`, **0 questões dependentes de figura**.

| Prova | Blocos | Escada (facil/média/difícil/extra) |
|---|---|---|
| simulado-oficial-1 | 8+6+6+4 | 5 / 12 / 6 / 1 |
| simulado-oficial-2 | 8+6+6+4 | 5 / 12 / 5 / 2 |
| simulado-oficial-3 | 8+6+6+4 | 8 / 9 / 4 / 3 |
| simulado-oficial-4 | 8+6+6+4 | 8 / 9 / 6 / 1 |
| simulado-oficial-5 | 8+6+6+4 | 8 / 3 / 13 / 0 |

Nota: o acervo oficial tem 41 questões difíceis/extra; a escada ideal pediria ~65.
O montador distribui por quota (7/7/7/7 + 13) em vez de esgotar as difíceis nas
primeiras provas. Questões extra_dificil de CAP baixo (ex.: Markov de audiência
classificado sob CAP 1/10) alimentam os blocos 3/4.

## 6. Fontes processadas

- `raw-txts/Inteli-2022.1.txt` — contém **três provas embutidas** (2022.1, 2022.2 e 2023), separadas pelos cabeçalhos "PROCESSO SELETIVO/Graduação/ano"
- `raw-txts/Inteli-2022.2.txt` — cópia integral da 2022.2 **com soluções completas + justificativa dos distratores**; usada para enriquecer a 2022.2 embutida (merge de soluções no dedup)
- `raw-txts/Inteli-2024.txt` — 54 questões sem numeração (gabarito comentado; gabaritos com dígitos matemáticos Unicode e 6 gabaritos deslocados pelo OCR, todos recuperados)
- `raw-txts/Inteli-2025.txt` — 62 questões sem gabarito explícito; gabarito **derivado da solução** por casamento numérico (61/62; escala mil/milhões, números por extenso)
- `raw-txts/Inteli-Simulado-{1..8}-*.txt` — enunciados são imagens; apenas a tabela de gabarito é texto (Nº → letra → CAP → bloco). As questões são recortes das provas oficiais, portanto já cobertas pelo banco
- `raw-txts/eixo prova.txt` — print da plataforma Adalove com camadas de texto sobrepostas; sem questões extraíveis
- `raw-txts/questoes.txt` — concatenação de todos os arquivos acima (mesmo conteúdo)

## 7. Correções vs. versão anterior (v1)

1. **2022.2 e 2023 agora são fontes reais** — antes, as três provas embutidas em `Inteli-2022.1.txt` eram tratadas como "cadernos" de uma única prova (2022.2 contribuída com 1 questão; 2023, zero). Agora: 17 + 17.
2. **Merge de soluções no dedup** — a cópia comentada da 2022.2 enriquece as questões sem solução.
3. **Fim de solução de 2025 corrigido** — a solução agora termina no início do enunciado seguinte (antes era cortada no primeiro bloco de linhas vazias, perdendo a resposta final).
4. **Gabaritos 2024 deslocados pelo OCR recuperados** — valor bold antes/depois de "Gabarito:" vazio + derivação pela solução (Q30 matriz=imagem excluída corretamente).
5. **Enunciados sem lixo** — rodapés de página e cabeçalhos "Processo de Admissão" removidos de todos os statements.
6. **Filtro anti-figura reforçado** — "indicado na figura" (medida só na figura) e alternativas degeneradas/duplicadas por OCR.
7. **Escada de dificuldade rebalanceada** entre as 5 provas (quota acumulada de difíceis).
8. **Questões extra_dificil de CAP baixo** (Markov/Bayes) elegíveis para blocos 3/4.

## 8. Como rodar

```bash
python3 scripts/build-question-bank.py        # reconstrói banco + 5 simulados + relatório
npm run validate:seeds                        # valida contratos (143 OK)
npm run seed:chapters                         # popula chapters (requer .env.local)
npm run seed:exams                            # popula exams + questions (requer .env.local)
npm run build                                 # build Next.js (OK)
npm run dev                                   # dev server
```

Ordem de execução dos seeds (importante): `seed-exams.ts` processa o exame
virtual `banco-de-questoes` **primeiro** e os simulados oficiais depois — o
catálogo e os 5 simulados compartilham `external_code` e o upsert pelo conflito
único global deixaria os simulados vazios na ordem inversa.

## 8.1 Correções pós-seed (2026-12-07)

Problemas reportados ao rodar os seeds e `npm run dev`, e suas correções:

1. **`exams_mode_check` antiga no Supabase** — instalações anteriores tinham
   `CHECK (mode IN ('official', 'difficulty_drill'))`, sem `'fixed'` (o modo
   que o seed grava). `supabase/schema.sql` agora derruba e recria a constraint
   no bloco de migração idempotente com o conjunto completo
   `('official', 'difficulty_drill', 'real', 'treino', 'fixed')`; idem para
   `questions_difficulty_tag_check` (`facil/media/dificil/extra_dificil`),
   derrubada **antes** do rewrite `ALTER TYPE` dos valores legados.
2. **Validador de `difficulty_tag`** — `seed-exams.ts` aceita agora os rótulos
   legados `'medio'` → `'media'` e `'muito_dificil'` → `'extra_dificil'`
   (normaliza in-place, com aviso no log), além dos 4 valores do contrato.
3. **`pages-manifest.json` quebrava o seed de capítulos** — o loop de arquivos
   em `seed-chapters.ts` o incluía (é um objeto, não array). Agora é ignorado
   explicitamente; os volumes 1–3 estavam íntegros no git (18 capítulos).
4. **Scripts npm ausentes** — `package.json` agora tem `dev`/`build`/`start`
   e atalhos `seed:chapters`/`seed:exams`/`verify:engine`/`validate:seeds`.

Correções adicionais encontradas durante a validação:

- `sample-2027.json` referenciava capítulos `RAC-V1-C02/C04` (taxonomia V1
  obsoleta, inexistente na tabela `chapters`) — mapeados para `CAP 7`/`CAP 8`.
- `tsconfig.json` tinha `ignoreDeprecations: "6.0"` (inválido no TS 5.9.3,
  quebrava o build) — corrigido para `"5.0"`.
- `seed-exams.ts` reprocessava o dotfile `.question-bank.generated.json` de
  execuções anteriores — agora excluído do scan (e gitignored).
- `schema.sql` criava a policy `"anon all utd"` sem `DROP POLICY IF EXISTS`
  antes — quebrava a reexecução do schema; corrigido.

Validação sem Supabase real: `scripts/mock-postgrest.mjs` simula o PostgREST
aplicando as constraints do schema; `scripts/validate-seeds-e2e.sh` roda ambos
os seeds 2× contra o mock (idempotência) e confere o estado final: 18 capítulos,
7 exames, 139 questões (137 do catálogo + 2 do sample), 0 erros. `npm run build`
compila as 12 rotas e `npm run dev` serve todas as páginas com 200.

## 9. Pendências

- **Seed do Supabase real não executado** neste ambiente: sem `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY` (`.env.local` ausente). Na sua máquina, rode
  `npm run seed:chapters && npm run seed:exams` com as credenciais configuradas
  — a validação completa foi feita contra um mock que aplica as mesmas
  constraints do `schema.sql`.

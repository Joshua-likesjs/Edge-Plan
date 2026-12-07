# Relatório — Tarefa 2: Ingestão do Banco de Questões + Geradores Dinâmicos
Gerado em 2026-12-07 · Edge Plan (Edge-Plan/edge-plan)

## 1. Totais

- **Questões extraídas** (provas oficiais 2022.1, 2022.2, 2024, 2025): **211**
- **Questões catalogadas** (100% textuais, em `data/questions/question-bank.json`): **142**
- **Descartadas por dependência de figura/imagem**: **26**
  - `dependencia_de_figura` (enunciado remete a figura/gráfico ausente): 19
  - `opções_em_imagem` (alternativas eram imagens no PDF): 6
  - `alternativa_vazia_imagem` (alternativa com fórmula em imagem): 1
- **Descartadas por outros motivos**: **14** (gabarito não recuperável do texto)
- **Duplicatas removidas** (simulados 1–8 recortam as provas oficiais): **29**

## 2. Distribuição por dificuldade (escada Edital 2027)

- facil: **52**
- média: **49**
- dificil: **35**
- extra_difícil: **6**

## 3. Distribuição por tag de assunto (CAP 1–18 + SUPLEMENTO)

- CAP 1: 44
- CAP 2: 32
- CAP 13: 27
- CAP 9: 22
- CAP 6: 21
- CAP 7: 20
- CAP 8: 19
- CAP 3: 16
- CAP 10: 11
- CAP 4: 11
- CAP 18: 9
- CAP 14: 8
- CAP 17: 7
- SUPLEMENTO: 6
- CAP 11: 5
- CAP 12: 4
- CAP 15: 4
- CAP 16: 2
- CAP 5: 1

## 4. Procedência

- Inteli-2022.1: 53
- Inteli-2025: 45
- Inteli-2024: 43
- Inteli-2022.2: 1

## 5. Simulados Oficiais gerados (formato Edital 2027)

- `simulado-oficial-1.json`: 24 questões · blocos 8+6+6+4 · mode=official · allow_discard=true · 90 min
- `simulado-oficial-2.json`: 24 questões · blocos 8+6+6+4 · mode=official · allow_discard=true · 90 min
- `simulado-oficial-3.json`: 24 questões · blocos 8+6+6+4 · mode=official · allow_discard=true · 90 min
- `simulado-oficial-4.json`: 24 questões · blocos 8+6+6+4 · mode=official · allow_discard=true · 90 min
- `simulado-oficial-5.json`: 24 questões · blocos 8+6+6+4 · mode=official · allow_discard=true · 90 min

## 6. Fontes processadas

- Inteli-2022.1.txt: 72 questões (3 cadernos de 24) — 53 catalogadas
- Inteli-2022.2.txt: 24 questões — 1 catalogada (23 dependentes de figura/sem gabarito textual)
- Inteli-2024.txt: 54 questões — 43 catalogadas
- Inteli-2025.txt: 62 questões — 45 catalogadas (gabarito derivado da solução comentada)
- Simulados 1–8 (Gabaritando a Inteli): PDFs de imagem, apenas tabelas de gabarito em texto;
  as questões são recortes das provas oficiais → contabilizadas como duplicatas temáticas.
- eixo prova.txt: print da plataforma Adalove com texto sobreposto — sem questões extraíveis.

## 7. Notas de limitação

- O seed no Supabase não foi executado neste ambiente (`.env` sem credenciais
  NEXT_PUBLIC_SUPABASE_URL/ANON_KEY). Executar `npx tsx scripts/seed-exams.ts`
  após configurar `.env.local`.
- Gabaritos de 2025 são derivados da solução comentada por casamento numérico/textual
  (a prova não marca a alternativa correta); 14 questões ficaram sem gabarito definido e foram descartadas.
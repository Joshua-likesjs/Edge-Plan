# 🎯 Edge Plan — Plataforma Estratégica de Preparação para Processos Seletivos de Alta Performance

> **Engenharia de estudo, simulados adaptativos no padrão Edital 2027 (Inteli) e diagnóstico granular de domínio.**

O **Edge Plan** é uma plataforma web full-stack desenvolvida para preparar candidatos de processos seletivos não-tradicionais de alta exigência — como **Inteli (Instituto de Tecnologia e Liderança)**, Insper, Link School e FGV — que avaliam raciocínio matemático aplicado, gestão estratégica de tempo e provas adaptativas muito além da memorização tradicional.

🌐 **Deploy em Produção:** [edge-plan.vercel.app](https://vercel.app)

---

## ✨ Principais Funcionalidades

### 1. 📚 Trilha Estruturada em 18 Capítulos + Suplemento
* **Cobertura completa do Anexo II (Edital 2027):** 18 capítulos organizados por frequência real de cobrança e progressão de dificuldade (`CAP 1` a `CAP 18` + `SUPLEMENTO`).
* **Estudo orientado à execução:** cada capítulo conta com teoria em Markdown + LaTeX (`KaTeX`), cartão rápido de fórmulas, mapeamento de pegadinhas recorrentes, revisão de 60 segundos e visualização otimizada (`.webp`) das páginas de estudo e gabarito comentado.

### 2. ⏱️ Simulador Oficial no Padrão Real (Edital 2027)
* **Arquitetura fiel à prova real:** **24 questões divididas em 4 blocos progressivos (`8 + 6 + 6 + 4`)** com cronômetro regressivo e banco de tempo.
* **Descarte tático obrigatório (`1 X` por bloco):** implementa a regra oficial de descarte estratégico de 1 questão por bloco (20 questões válidas × 5 pts = 100 pts), com penalização automática caso o bloco seja finalizado sem o descarte regulamentar.
* **Protocolo de Duas Passadas:** marcação rápida para retorno na Passada 2 (`flagged_passada_2`) e cálculo de tempo líquido aproveitado ao final da prova.

### 3. 🛡️ Pontuação Honesta ("Anti-Chute") & Anotação Não-Bloqueante
* **Marcação granular durante a prova (`⚑ Tive dificuldade neste assunto`):** em questões híbridas (ex.: Matrizes + Sistemas Lineares), o candidato pode sinalizar exatamente em qual tag de assunto travou sem interromper a questão nem substituir a decisão de prova.
* **Nota Honesta vs. Nota Bruta:** acertos obtidos em questões sinalizadas com dificuldade são anulados na **Nota Honesta** (tratados como chute) e exibidos lado a lado com a **Nota Bruta** na folha de correção (`/resultado/[attemptId]`).

### 4. 🧠 Motor de Superação de Dificuldades (`/dificuldades` & `difficulty_drill`)
* **Rastreamento automático e cirúrgico:** erros reais, chutes marcados e acertos acima do tempo-alvo alimentam automaticamente a tabela `user_topic_difficulties`. Descartes táticos (`X`) permanecem neutros, a menos que o aluno marque explicitamente um tópico de dificuldade.
* **Regra de Domínio por Consistência + Agilidade (`0/3 → 3/3`):** um assunto só deixa a fila de dificuldades ativas após **3 acertos consecutivos sem marcação de chute dentro do tempo-alvo** calibrado por nível:
  * `facil`: **≤ 3 min 30 s** (`210s`)
  * `media`: **≤ 4 min 30 s** (`270s`)
  * `dificil`: **≤ 6 min 00 s** (`360s`)
  * `extra_dificil`: **≤ 7 min 30 s** (`450s`)
* **Simulado das Minhas Dificuldades (`mode = 'difficulty_drill'`):** bateria focada gerada a partir dos tópicos ativos (`mastery_streak < 3`) com o **botão de descarte (`X`) desabilitado**, obrigando o candidato a enfrentar e resolver cada lacuna.

### 5. ⚙️ Banco de Questões Catalogado & Geradores Dinâmicos
* **Pipeline de ingestão e curadoria (`scripts/build-question-bank.py`):** extração, deduplicação por similaridade textual, normalização matemática e filtragem rigorosa contra questões dependentes de imagem externa — garantindo **100% de questões resolvíveis pelo enunciado e fórmulas**.
* **Dupla taxonomia:** cada questão possui múltiplas tags de assunto (`topic_tags`: `CAP 1`..`CAP 18` + `SUPLEMENTO`) e tag de dificuldade calibrada (`facil`, `media`, `dificil`, `extra_dificil`).
* **Geradores sob demanda e gestão de provas:** endpoints para gerar novos **Simulados Oficiais (24q)** inéditos, **Drills de Dificuldade**, além de renomear (`PATCH`) e excluir (`DELETE`) simulados diretamente pela interface.

---

## 🛠️ Stack Tecnológica

* **Framework:** [Next.js 15](https://nextjs.org) (App Router, Server Components & Route Handlers)
* **Linguagem:** TypeScript 5 & Python 3 (pipeline de processamento e curadoria de questões)
* **Estilização:** Tailwind CSS
* **Renderização Matemática:** `react-markdown`, `remark-math`, `rehype-katex` & `KaTeX`
* **Banco de Dados & API:** [Supabase](https://supabase.com) (PostgreSQL + RLS + PostgREST)
* **Hospedagem & CI/CD:** [Vercel](https://vercel.com)

---

## 📂 Estrutura do Repositório

```text
Edge-Plan/
├── edge-plan/                          # Aplicação principal Next.js (Root Directory na Vercel)
│   ├── data/
│   │   ├── chapters/                   # Conteúdo estruturado dos 18 capítulos (volumes 1 a 3)
│   │   ├── exams/                      # 5 Simulados Oficiais completos (24q · Edital 2027)
│   │   ├── questions/                  # Banco único de questões textuais catalogadas (JSON)
│   │   └── reports/                    # Relatórios de curadoria, seed e auditoria técnica
│   ├── public/
│   │   └── chapters/                   # Páginas de estudo e gabarito comentado (.webp)
│   ├── scripts/
│   │   ├── build-question-bank.py      # Extração, deduplicação, filtro anti-figura e tagging
│   │   ├── seed-chapters.ts            # Carga idempotente dos 18 capítulos no Supabase
│   │   ├── seed-exams.ts               # Carga dos simulados e do banco de questões no Supabase
│   │   ├── validate-seed-jsons.mjs     # Validação de contrato dos JSONs de prova
│   │   └── verify-engine.ts            # Testes unitários do motor de correção e descarte
│   ├── src/
│   │   ├── app/
│   │   │   ├── api/
│   │   │   │   ├── attempt/finish/     # Correção, Nota Honesta/Bruta e tracker de dificuldades
│   │   │   │   └── exams/              # Geradores dinâmicos (official / difficulty-drill) e CRUD
│   │   │   ├── capitulos/              # Listagem e leitor interativo dos 18 capítulos
│   │   │   ├── dificuldades/           # Painel de tópicos sangrando (streak 0/3 → 3/3)
│   │   │   ├── radar-ineditos/         # Mapeamento de tópicos inéditos de alta probabilidade
│   │   │   ├── resultado/[attemptId]/  # Folha de prova corrigida, banco de tempo e diagnóstico
│   │   │   ├── simulado/[slug]/        # Ambiente de execução de prova (Official & Drill)
│   │   │   └── treino/                 # Treino livre filtrado por capítulo, subtópico e nível
│   │   ├── components/                 # ExamRunner, MathRenderer, QuestionReviewCard, Actions
│   │   ├── lib/                        # scoring-engine.ts, difficulty-tracker.ts, supabase.ts
│   │   └── types/                      # Tipagens estritas alinhadas ao schema PostgreSQL
│   └── supabase/
│       └── schema.sql                  # Schema completo e idempotente (tabelas, índices e RLS)
└── .gitignore
```

---

## 🚀 Como Executar Localmente

### Pré-requisitos
* **Node.js 20+** e `npm`
* Projeto gratuito no **[Supabase](https://supabase.com)**

### 1. Clonar o repositório e instalar dependências
```bash
git clone https://github.com
cd Edge-Plan/edge-plan
npm install
```

### 2. Configurar variáveis de ambiente
Crie um arquivo `.env.local` dentro de `edge-plan/` com as credenciais do seu projeto Supabase:
```env
NEXT_PUBLIC_SUPABASE_URL=https://supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=sua-chave-anon-publica
```

### 3. Criar o banco de dados no Supabase
1. Acesse o **SQL Editor** no painel do seu projeto Supabase.
2. Copie e execute o conteúdo completo de `edge-plan/supabase/schema.sql` (o script é idempotente e cria tabelas, enums, índices e políticas RLS).

### 4. Popular capítulos, simulados e banco de questões
```bash
npx tsx scripts/seed-chapters.ts
npx tsx scripts/seed-exams.ts
```

### 5. Iniciar o servidor de desenvolvimento
```bash
npm run dev
```
Acesse **[http://localhost:3000](http://localhost:3000)** no navegador.

---

## ☁️ Deploy na Vercel

1. Importe o repositório `Joshua-likesjs/Edge-Plan` na **Vercel**.
2. Em **Settings → General → Root Directory**, defina **`edge-plan`**.
3. Em **Settings → Environment Variables**, adicione `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. Clique em **Deploy**.

---

## 📄 Licença

Projeto desenvolvido para fins educacionais e preparação de alta performance.

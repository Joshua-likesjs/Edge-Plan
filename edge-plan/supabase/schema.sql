-- ============================================================================
-- Edge Plan — Schema PostgreSQL (Supabase)
-- MVP V1 · sem autenticação · fonte da verdade para src/types/database.ts
-- ============================================================================

-- --------------------------------------------------------------------------
-- Enums de domínio
-- --------------------------------------------------------------------------
CREATE TYPE IF NOT EXISTS exam_type AS ENUM (
  'prova_anterior',
  'simulado',
  'modulo_treino'
);

CREATE TYPE IF NOT EXISTS difficulty_tag AS ENUM (
  'facil',
  'medio',
  'dificil',
  'muito_dificil'
);

CREATE TYPE IF NOT EXISTS attempt_mode AS ENUM (
  'real',
  'treino'
);

-- --------------------------------------------------------------------------
-- chapters — capítulos do edital (teoria, cartão de fórmulas, armadilhas)
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chapters (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                TEXT NOT NULL UNIQUE,          -- ex.: 'MAT-V1-C03'
  volume              INTEGER NOT NULL,              -- volume do material (1..N)
  title               TEXT NOT NULL,
  edital_topic        TEXT NOT NULL,                 -- tópico oficial do edital
  theory_md           TEXT,                          -- teoria em Markdown + LaTeX
  formulas_card_md    TEXT,                          -- cartão de fórmulas
  traps_md            TEXT,                          -- armadilhas recorrentes
  sixty_sec_review_md TEXT,                          -- revisão de 60 segundos
  real_exam_frequency NUMERIC(4,3) CHECK (real_exam_frequency BETWEEN 0 AND 1),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chapters_volume ON chapters (volume);
CREATE INDEX IF NOT EXISTS idx_chapters_frequency ON chapters (real_exam_frequency DESC);

-- --------------------------------------------------------------------------
-- subtopics — subtópicos ligados a um capítulo (decoder por subtópico)
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subtopics (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chapter_id        UUID NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  decoder_formula   TEXT,                            -- fórmula "decoy" do decoder
  decoder_tip       TEXT,                            -- dica de identificação
  is_unprecedented  BOOLEAN NOT NULL DEFAULT FALSE,  -- nunca caiu em prova
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (chapter_id, name)
);

CREATE INDEX IF NOT EXISTS idx_subtopics_chapter ON subtopics (chapter_id);

-- --------------------------------------------------------------------------
-- exams — provas (anteriores, simulados, módulos de treino)
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exams (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             TEXT NOT NULL UNIQUE,             -- ex.: 'inteli-2024-prova'
  title            TEXT NOT NULL,
  exam_type        exam_type NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Extensão Tarefa 2 — geradores dinâmicos:
--   mode: 'official' (simulado oficial 24q com descarte) |
--         'difficulty_drill' (bateria das dificuldades do usuário, sem
--         descarte) | 'fixed' (provas/simulados carregados via seed).
--   allow_discard: habilita a passada de descarte do formato Adalove.
ALTER TABLE exams ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'fixed'
  CHECK (mode IN ('fixed', 'official', 'difficulty_drill'));
ALTER TABLE exams ADD COLUMN IF NOT EXISTS allow_discard BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_exams_type ON exams (exam_type);
CREATE INDEX IF NOT EXISTS idx_exams_mode ON exams (mode);

-- --------------------------------------------------------------------------
-- questions — questões de prova
--   options:          JSONB -> [{ "key": "A", "text_md": "..." }, ...]
--   distractor_traps: JSONB -> [{ "option_key": "B", "trap": "..." }, ...]
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS questions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_code   TEXT NOT NULL UNIQUE,                -- código único global na prova original
  exam_id         UUID NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
  subtopic_id     UUID REFERENCES subtopics (id) ON DELETE SET NULL,
  block_number    INTEGER,                           -- bloco da prova (1..4)
  difficulty_tag  difficulty_tag,
  tags            TEXT[] DEFAULT '{}',
  points_value    NUMERIC(5,2) NOT NULL DEFAULT 5.50 CHECK (points_value >= 0),
  statement_md    TEXT NOT NULL,                     -- enunciado Markdown + LaTeX
  image_url       TEXT,
  options         JSONB NOT NULL,                    -- [{ key, text_md }]
  correct_option  TEXT NOT NULL,                     -- 'A'..'E'
  distractor_traps JSONB,                            -- [{ option_key, trap }]
  solution_md     TEXT,                              -- resolução comentada
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_questions_exam ON questions (exam_id);
CREATE INDEX IF NOT EXISTS idx_questions_subtopic ON questions (subtopic_id);
CREATE INDEX IF NOT EXISTS idx_questions_block ON questions (exam_id, block_number);
CREATE INDEX IF NOT EXISTS idx_questions_tags ON questions USING GIN (tags);

-- Validação dos contratos JSONB
COMMENT ON COLUMN questions.options IS
  'Contrato: [{ "key": "A".."E", "text_md": string }] — alternativas em Markdown + LaTeX';
COMMENT ON COLUMN questions.distractor_traps IS
  'Contrato: [{ "option_key": "A".."E", "trap": string }] — armadilhas das distratoras';

-- --------------------------------------------------------------------------
-- exam_attempts — tentativas de prova (passada 1 + passada 2)
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exam_attempts (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id                 UUID NOT NULL REFERENCES exams (id) ON DELETE CASCADE,
  mode                    attempt_mode NOT NULL DEFAULT 'treino',
  started_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  passada_1_at            TIMESTAMPTZ,               -- fim da primeira passada
  finished_at             TIMESTAMPTZ,               -- fim da tentativa
  time_bank_left_seconds  INTEGER CHECK (time_bank_left_seconds >= 0),
  total_answered          INTEGER NOT NULL DEFAULT 0,
  total_correct           INTEGER NOT NULL DEFAULT 0,
  penalties_applied       INTEGER NOT NULL DEFAULT 0, -- penalizações de bloco (0 descartes)
  final_weighted_score    NUMERIC(8,2),               -- pode ser negativa
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attempts_exam ON exam_attempts (exam_id);
CREATE INDEX IF NOT EXISTS idx_attempts_finished ON exam_attempts (finished_at DESC);

-- --------------------------------------------------------------------------
-- attempt_answers — resposta do candidato por questão
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attempt_answers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id        UUID NOT NULL REFERENCES exam_attempts (id) ON DELETE CASCADE,
  question_id       UUID NOT NULL REFERENCES questions (id) ON DELETE CASCADE,
  block_number      INTEGER,
  selected_option   TEXT,                             -- 'A'..'E' ou NULL (descartada/branco)
  is_discarded      BOOLEAN NOT NULL DEFAULT FALSE,   -- descartada na passada 1
  is_penalized      BOOLEAN NOT NULL DEFAULT FALSE,   -- errou após descartar
  is_correct        BOOLEAN NOT NULL DEFAULT FALSE,
  flagged_passada_2 BOOLEAN NOT NULL DEFAULT FALSE,   -- marcada p/ retorno na passada 2
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_answers_attempt ON attempt_answers (attempt_id);
CREATE INDEX IF NOT EXISTS idx_answers_question ON attempt_answers (question_id);
CREATE INDEX IF NOT EXISTS idx_answers_flagged ON attempt_answers (attempt_id, flagged_passada_2)
  WHERE flagged_passada_2;

-- --------------------------------------------------------------------------
-- user_topic_difficulties — tópicos com dificuldade ativa do usuário
-- (Tarefa 2: base do "Simulado das Minhas Dificuldades")
--   mastery_streak < 3  → tópico ainda ativo (sangramento não dominado)
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_topic_difficulties (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  topic_tag          TEXT NOT NULL,                  -- 'CAP 1'..'CAP 18' | 'SUPLEMENTO'
  error_count        INTEGER NOT NULL DEFAULT 0,     -- erros acumulados no tópico
  attempt_count      INTEGER NOT NULL DEFAULT 0,     -- tentativas acumuladas no tópico
  mastery_streak     INTEGER NOT NULL DEFAULT 0,     -- acertos consecutivos (>= 3 = dominado)
  last_seen_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (topic_tag)
);

CREATE INDEX IF NOT EXISTS idx_utd_active ON user_topic_difficulties (mastery_streak)
  WHERE mastery_streak < 3;

-- --------------------------------------------------------------------------
-- RLS — V1 roda com anon key e sem usuários: políticas permissivas para
-- permitir o uso anônimo do cliente. Quando a autenticação entrar (V2),
-- trocar por políticas baseadas em auth.uid().
-- --------------------------------------------------------------------------
ALTER TABLE chapters        ENABLE ROW LEVEL SECURITY;
ALTER TABLE subtopics       ENABLE ROW LEVEL SECURITY;
ALTER TABLE exams           ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_attempts   ENABLE ROW LEVEL SECURITY;
ALTER TABLE attempt_answers ENABLE ROW LEVEL SECURITY;

-- Leitura anônima de conteúdo (modo claro Adalove: material público do MVP)
CREATE POLICY "anon read chapters"  ON chapters        FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "anon read subtopics" ON subtopics       FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "anon read exams"     ON exams           FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "anon read questions" ON questions       FOR SELECT TO anon, authenticated USING (true);

-- Tentativas e respostas: leitura e escrita anônimas no MVP (sem usuário).
-- Em V2, escopo por auth.uid() via coluna user_id.
CREATE POLICY "anon all attempts" ON exam_attempts   FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "anon all answers"  ON attempt_answers FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Tarefa 2: dificuldades por tópico (MVP anônimo, como attempts/answers).
ALTER TABLE user_topic_difficulties ENABLE ROW LEVEL SECURITY;
CREATE POLICY "anon all utd" ON user_topic_difficulties FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- --------------------------------------------------------------------------
-- updated_at opcional (mantém compatibilidade com futuras triggers)
-- (V1: apenas created_at; triggers de updated_at entram quando houver edição
--  de conteúdo no app.)
-- --------------------------------------------------------------------------

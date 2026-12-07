-- ============================================================================
-- Edge Plan — Schema PostgreSQL (Supabase)
-- MVP V1 · sem autenticação · fonte da verdade para src/types/database.ts
-- ============================================================================

-- --------------------------------------------------------------------------
-- Enums de domínio
-- --------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE exam_type AS ENUM ('prova_anterior', 'simulado', 'modulo_treino');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE difficulty_tag AS ENUM ('facil', 'media', 'dificil', 'extra_dificil');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE attempt_mode AS ENUM ('real', 'treino');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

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
  mode             TEXT NOT NULL DEFAULT 'fixed' CHECK (mode IN ('fixed', 'official', 'difficulty_drill', 'real', 'treino')),
  allow_discard    BOOLEAN NOT NULL DEFAULT TRUE,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Extensão Tarefa 2 — geradores dinâmicos:
--   mode: 'official' (simulado oficial 24q com descarte) |
--         'difficulty_drill' (bateria das dificuldades do usuário, sem
--         descarte) | 'fixed' (provas/simulados carregados via seed).
--   allow_discard: habilita a passada de descarte do formato Adalove.
ALTER TABLE exams ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'fixed'
  CHECK (mode IN ('fixed', 'official', 'difficulty_drill', 'real', 'treino'));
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
  topic_tags      TEXT[] NOT NULL DEFAULT '{}',     -- CAP 1..18 ou SUPLEMENTO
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
  honest_score            NUMERIC(8,2),               -- exclui acertos marcados como dificuldade
  gross_score             NUMERIC(8,2),               -- todos os acertos, apenas comparativo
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
  flagged_topic_tags TEXT[] NOT NULL DEFAULT '{}',    -- assuntos em que o aluno travou
  time_spent_seconds INTEGER NOT NULL DEFAULT 0 CHECK (time_spent_seconds >= 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (attempt_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_answers_attempt ON attempt_answers (attempt_id);
CREATE INDEX IF NOT EXISTS idx_answers_question ON attempt_answers (question_id);
CREATE INDEX IF NOT EXISTS idx_answers_flagged ON attempt_answers (attempt_id, flagged_passada_2)
  WHERE flagged_passada_2;

-- --------------------------------------------------------------------------
-- user_topic_difficulties — domínio do aluno por assunto do edital.
-- Base do "Simulado das Minhas Dificuldades" (Tarefa 2):
--   mastery_streak < 3 → tópico ainda ativo (sangramento não dominado).
-- V1 é anônimo; V2 substituirá user_id por auth.uid().
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_topic_difficulties (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL DEFAULT 'default',
  topic_tag       TEXT NOT NULL CHECK (topic_tag ~ '^(CAP ([1-9]|1[0-8])|SUPLEMENTO)$'),
  mastery_streak  INTEGER NOT NULL DEFAULT 0 CHECK (mastery_streak BETWEEN 0 AND 3),
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, topic_tag)
);
-- V1 sem auth: user_id único padrão 'default' (src/lib/user.ts).
-- Migração idempotente de instalações que usavam 'anonymous':
UPDATE user_topic_difficulties SET user_id = 'default' WHERE user_id = 'anonymous';
ALTER TABLE user_topic_difficulties ALTER COLUMN user_id SET DEFAULT 'default';
ALTER TABLE user_topic_difficulties DROP CONSTRAINT IF EXISTS user_topic_difficulties_user_id_topic_tag_key;
ALTER TABLE user_topic_difficulties ADD CONSTRAINT user_topic_difficulties_user_id_topic_tag_key UNIQUE (user_id, topic_tag);
CREATE INDEX IF NOT EXISTS idx_user_topic_difficulties_active
  ON user_topic_difficulties (user_id, is_active, updated_at DESC);
-- índice parcial pelos tópicos ainda sangrando (drill)
CREATE INDEX IF NOT EXISTS idx_utd_active ON user_topic_difficulties (mastery_streak)
  WHERE mastery_streak < 3;

-- --------------------------------------------------------------------------
-- Migração idempotente para instalações anteriores a esta versão.
-- --------------------------------------------------------------------------
ALTER TABLE exams ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'official';
ALTER TABLE exams ADD COLUMN IF NOT EXISTS allow_discard BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS topic_tags TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_questions_topic_tags ON questions USING GIN (topic_tags);
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS honest_score NUMERIC(8,2);
ALTER TABLE exam_attempts ADD COLUMN IF NOT EXISTS gross_score NUMERIC(8,2);
ALTER TABLE attempt_answers ADD COLUMN IF NOT EXISTS flagged_topic_tags TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE attempt_answers ADD COLUMN IF NOT EXISTS time_spent_seconds INTEGER NOT NULL DEFAULT 0;

-- Unificação do enum de dificuldade (instalações antigas usavam 'medio' e
-- 'muito_dificil'): primeiro derruba a constraint antiga (senão o rewrite
-- abaixo a viola), reescreve os valores e recria a constraint unificada.
-- O mesmo vale para exams.mode, que agora aceita os modos de geração da
-- Tarefa 2 ('fixed' para seeds, 'official'/'difficulty_drill' para geradores)
-- além de 'real'/'treino'.
ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_difficulty_tag_check;
ALTER TABLE questions ALTER COLUMN difficulty_tag TYPE TEXT USING
  CASE difficulty_tag::TEXT WHEN 'medio' THEN 'media' WHEN 'muito_dificil' THEN 'extra_dificil' ELSE difficulty_tag::TEXT END;
ALTER TABLE questions ADD CONSTRAINT questions_difficulty_tag_check
  CHECK (difficulty_tag IS NULL OR difficulty_tag IN ('facil', 'media', 'dificil', 'extra_dificil'));

-- Drop da constraint antiga de exams.mode (instalações anteriores tinham
-- CHECK (mode IN ('official', 'difficulty_drill')) sem 'fixed') e recriação
-- com todos os modos usados pelo app e pelos seeds.
ALTER TABLE exams DROP CONSTRAINT IF EXISTS exams_mode_check;
ALTER TABLE exams ADD CONSTRAINT exams_mode_check
  CHECK (mode IN ('official', 'difficulty_drill', 'real', 'treino', 'fixed'));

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
ALTER TABLE user_topic_difficulties ENABLE ROW LEVEL SECURITY;

-- Leitura anônima de conteúdo (modo claro Adalove: material público do MVP)
DROP POLICY IF EXISTS "anon read chapters" ON chapters;
DROP POLICY IF EXISTS "anon read subtopics" ON subtopics;
DROP POLICY IF EXISTS "anon read exams" ON exams;
DROP POLICY IF EXISTS "anon read questions" ON questions;
CREATE POLICY "anon read chapters"  ON chapters        FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "anon read subtopics" ON subtopics       FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "anon read exams"     ON exams           FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "anon read questions" ON questions       FOR SELECT TO anon, authenticated USING (true);

-- Tentativas e respostas: leitura e escrita anônimas no MVP (sem usuário).
-- Em V2, escopo por auth.uid() via coluna user_id.
DROP POLICY IF EXISTS "anon all attempts" ON exam_attempts;
DROP POLICY IF EXISTS "anon all answers" ON attempt_answers;
DROP POLICY IF EXISTS "anon all topic difficulties" ON user_topic_difficulties;
CREATE POLICY "anon all attempts" ON exam_attempts FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "anon all answers" ON attempt_answers FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "anon all topic difficulties" ON user_topic_difficulties FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Tarefa 2: dificuldades por tópico (MVP anônimo, como attempts/answers).
ALTER TABLE user_topic_difficulties ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "anon all utd" ON user_topic_difficulties;
CREATE POLICY "anon all utd" ON user_topic_difficulties FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- --------------------------------------------------------------------------
-- updated_at opcional (mantém compatibilidade com futuras triggers)
-- (V1: apenas created_at; triggers de updated_at entram quando houver edição
--  de conteúdo no app.)
-- --------------------------------------------------------------------------

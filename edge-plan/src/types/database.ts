/**
 * Edge Plan — Tipagem estrita das tabelas Supabase e contratos JSON.
 * Gerado manualmente a partir de supabase/schema.sql (fonte da verdade).
 */

/* ------------------------------------------------------------------ */
/* Tipos primitivos de domínio                                         */
/* ------------------------------------------------------------------ */

export type ExamType = 'prova_anterior' | 'simulado' | 'modulo_treino';

export type DifficultyTag = 'facil' | 'media' | 'dificil' | 'extra_dificil';
export type ExamMode = 'official' | 'difficulty_drill';
export type TopicTag = `CAP ${number}` | 'SUPLEMENTO';

export type AttemptMode = 'real' | 'treino';

/** Modo de geração do exame (Tarefa 2 — geradores dinâmicos). */
export type ExamMode = 'fixed' | 'official' | 'difficulty_drill';

/** Alternativa de uma questão (contrato JSONB `options`). */
export type QuestionOption = {
  /** Letra da alternativa: 'A' | 'B' | 'C' | 'D' | 'E' */
  key: string;
  /** Conteúdo da alternativa em Markdown + LaTeX. */
  text_md: string;
}

/** Armadilha da alternativa incorreta (contrato JSONB `distractor_traps`). */
export type DistractorTrap = {
  /** Letra da alternativa incorreta a que a armadilha se refere. */
  option_key: string;
  /** Descrição da pegadinha / erro conceitual que leva à escolha. */
  trap: string;
}

/* ------------------------------------------------------------------ */
/* Linhas das tabelas (Row types)                                      */
/* ------------------------------------------------------------------ */

export type Chapter = {
  id: string;
  code: string;
  volume: number;
  title: string;
  edital_topic: string;
  theory_md: string | null;
  formulas_card_md: string | null;
  traps_md: string | null;
  sixty_sec_review_md: string | null;
  /** Frequência do capítulo em provas reais (0–1). */
  real_exam_frequency: number | null;
  created_at: string;
}

export type Subtopic = {
  id: string;
  chapter_id: string;
  name: string;
  decoder_formula: string | null;
  decoder_tip: string | null;
  is_unprecedented: boolean;
  created_at: string;
}

export type Exam = {
  id: string;
  slug: string;
  title: string;
  exam_type: ExamType;
<<<<<<< HEAD
  mode: ExamMode;
=======
  /** 'fixed' (seed) | 'official' (24q com descarte) | 'difficulty_drill' (sem descarte). */
  mode: ExamMode;
  /** Habilita a passada de descarte do formato Adalove. */
>>>>>>> 5e4817a94e0c4e98430376ec2f78e57d213d8ea4
  allow_discard: boolean;
  duration_minutes: number;
  created_at: string;
}

/** Subtópico expandido via join (não é coluna da tabela questions). */
export type QuestionSubtopic = {
  id: string;
  name: string;
  decoder_formula: string | null;
  decoder_tip: string | null;
};

export type Question = {
  id: string;
  external_code: string;
  exam_id: string;
  subtopic_id: string | null;
  /** Apenas no cliente: dados do subtópico via join do Supabase. */
  subtopic?: QuestionSubtopic | null;
  block_number: number | null;
  difficulty_tag: DifficultyTag | null;
  /** Assuntos do edital associados à questão (CAP 1..18/SUPLEMENTO). */
  topic_tags: TopicTag[];
  tags: string[] | null;
  points_value: number;
  statement_md: string;
  image_url: string | null;
  options: QuestionOption[];
  correct_option: string;
  distractor_traps: DistractorTrap[] | null;
  solution_md: string | null;
  created_at: string;
}

/** Questão enviada ao navegador (sem gabarito e sem metadados de servidor). */
export type ClientQuestion = Omit<Question, 'correct_option' | 'exam_id' | 'created_at'> & {
  /** Pontos derivados da dificuldade, calculados no cliente apenas para exibição. */
  subtopic?: QuestionSubtopic | null;
};

export type ExamAttempt = {
  id: string;
  exam_id: string;
  mode: AttemptMode;
  started_at: string;
  passada_1_at: string | null;
  finished_at: string | null;
  time_bank_left_seconds: number | null;
  total_answered: number;
  total_correct: number;
  /** Penalidades Adalove aplicadas na passada 2 (descartes incorretos). */
  penalties_applied: number;
  final_weighted_score: number | null;
  honest_score: number | null;
  gross_score: number | null;
  created_at: string;
}

export type AttemptAnswer = {
  id: string;
  attempt_id: string;
  question_id: string;
  block_number: number | null;
  selected_option: string | null;
  is_discarded: boolean;
  is_penalized: boolean;
  is_correct: boolean;
  flagged_passada_2: boolean;
  flagged_topic_tags: TopicTag[];
  time_spent_seconds: number;
  created_at: string;
}

<<<<<<< HEAD
export type UserTopicDifficulty = {
  id: string;
  user_id: string;
  topic_tag: TopicTag;
  mastery_streak: number;
  is_active: boolean;
  last_seen_at: string;
  updated_at: string;
}

export type UserTopicDifficultyInsert = Omit<UserTopicDifficulty, 'id' | 'last_seen_at' | 'updated_at' | 'mastery_streak' | 'is_active'>
  & Partial<Pick<UserTopicDifficulty, 'mastery_streak' | 'is_active'>> & { id?: string };

=======
/** Tópico com dificuldade ativa do usuário (Tarefa 2). */
export type UserTopicDifficulty = {
  id: string;
  topic_tag: string;              // 'CAP 1'..'CAP 18' | 'SUPLEMENTO'
  error_count: number;
  attempt_count: number;
  mastery_streak: number;         // >= 3 → dominado (sai do radar)
  last_seen_at: string;
  created_at: string;
}

>>>>>>> 5e4817a94e0c4e98430376ec2f78e57d213d8ea4
/* ------------------------------------------------------------------ */
/* Tipos de inserção (Insert types) — ids/timestamps gerados pelo DB;    */
/* colunas nullable ou com default no banco são opcionais.              */
/* ------------------------------------------------------------------ */

export type ChapterInsert = Omit<Chapter, 'id' | 'created_at' | 'theory_md' | 'formulas_card_md' | 'traps_md' | 'sixty_sec_review_md' | 'real_exam_frequency'>
  & Partial<Pick<Chapter, 'theory_md' | 'formulas_card_md' | 'traps_md' | 'sixty_sec_review_md' | 'real_exam_frequency'>> & { id?: string };
export type SubtopicInsert = Omit<Subtopic, 'id' | 'created_at' | 'decoder_formula' | 'decoder_tip' | 'is_unprecedented'>
  & Partial<Pick<Subtopic, 'decoder_formula' | 'decoder_tip'>> & { is_unprecedented?: boolean; id?: string };
<<<<<<< HEAD
export type ExamInsert = Omit<Exam, 'id' | 'created_at' | 'mode' | 'allow_discard'> & Partial<Pick<Exam, 'mode' | 'allow_discard'>> & { id?: string };
export type QuestionInsert = Omit<Question, 'id' | 'created_at' | 'subtopic_id' | 'block_number' | 'difficulty_tag' | 'topic_tags' | 'tags' | 'points_value' | 'image_url' | 'distractor_traps' | 'solution_md'>
  & Partial<Pick<Question, 'subtopic_id' | 'block_number' | 'difficulty_tag' | 'topic_tags' | 'tags' | 'points_value' | 'image_url' | 'distractor_traps' | 'solution_md'>> & { id?: string };
export type ExamAttemptInsert = Omit<ExamAttempt, 'id' | 'created_at' | 'total_answered' | 'total_correct' | 'penalties_applied' | 'honest_score' | 'gross_score'>
  & Partial<Pick<ExamAttempt, 'total_answered' | 'total_correct' | 'penalties_applied' | 'honest_score' | 'gross_score'>> & { id?: string };
=======
export type ExamInsert = Omit<Exam, 'id' | 'created_at'> & { id?: string };export type QuestionInsert = Omit<Question, 'id' | 'created_at' | 'subtopic_id' | 'block_number' | 'difficulty_tag' | 'tags' | 'points_value' | 'image_url' | 'distractor_traps' | 'solution_md'>
  & Partial<Pick<Question, 'subtopic_id' | 'block_number' | 'difficulty_tag' | 'tags' | 'points_value' | 'image_url' | 'distractor_traps' | 'solution_md'>> & { id?: string };
export type ExamAttemptInsert = Omit<ExamAttempt, 'id' | 'created_at' | 'total_answered' | 'total_correct' | 'penalties_applied'>
  & Partial<Pick<ExamAttempt, 'total_answered' | 'total_correct' | 'penalties_applied'>> & { id?: string };
>>>>>>> 5e4817a94e0c4e98430376ec2f78e57d213d8ea4
export type AttemptAnswerInsert = Omit<AttemptAnswer, 'id' | 'created_at' | 'block_number' | 'selected_option'>
  & Partial<Pick<AttemptAnswer, 'block_number' | 'selected_option'>> & { id?: string };
export type UserTopicDifficultyInsert = Omit<UserTopicDifficulty, 'id' | 'created_at' | 'error_count' | 'attempt_count' | 'mastery_streak' | 'last_seen_at'>
  & Partial<Pick<UserTopicDifficulty, 'error_count' | 'attempt_count' | 'mastery_streak' | 'last_seen_at'>> & { id?: string };

/* ------------------------------------------------------------------ */
/* Schema tipado para o supabase-js                                    */
/* ------------------------------------------------------------------ */

/** Mapeamento das tabelas do Edge Plan para o tipagem do supabase-js. */
export interface Database {
  public: {
    Tables: {
      chapters: { Row: Chapter; Insert: ChapterInsert; Update: Partial<ChapterInsert>; Relationships: [] };
      subtopics: {
        Row: Subtopic; Insert: SubtopicInsert; Update: Partial<SubtopicInsert>;
        Relationships: [{
          foreignKeyName: 'subtopics_chapter_id_fkey';
          columns: ['chapter_id'];
          referencedRelation: 'chapters';
          referencedColumns: ['id'];
        }];
      };
      exams: { Row: Exam; Insert: ExamInsert; Update: Partial<ExamInsert>; Relationships: [] };
      questions: {
        Row: Question; Insert: QuestionInsert; Update: Partial<QuestionInsert>;
        Relationships: [
          { foreignKeyName: 'questions_exam_id_fkey'; columns: ['exam_id']; referencedRelation: 'exams'; referencedColumns: ['id'] },
          { foreignKeyName: 'questions_subtopic_id_fkey'; columns: ['subtopic_id']; referencedRelation: 'subtopics'; referencedColumns: ['id'] },
        ];
      };
      exam_attempts: {
        Row: ExamAttempt; Insert: ExamAttemptInsert; Update: Partial<ExamAttemptInsert>;
        Relationships: [{
          foreignKeyName: 'exam_attempts_exam_id_fkey';
          columns: ['exam_id'];
          referencedRelation: 'exams';
          referencedColumns: ['id'];
        }];
      };
      attempt_answers: {
        Row: AttemptAnswer; Insert: AttemptAnswerInsert; Update: Partial<AttemptAnswerInsert>;
        Relationships: [
          { foreignKeyName: 'attempt_answers_attempt_id_fkey'; columns: ['attempt_id']; referencedRelation: 'exam_attempts'; referencedColumns: ['id'] },
          { foreignKeyName: 'attempt_answers_question_id_fkey'; columns: ['question_id']; referencedRelation: 'questions'; referencedColumns: ['id'] },
        ];
      };
      user_topic_difficulties: {
<<<<<<< HEAD
        Row: UserTopicDifficulty; Insert: UserTopicDifficultyInsert; Update: Partial<UserTopicDifficultyInsert>;
=======
        Row: UserTopicDifficulty;
        Insert: UserTopicDifficultyInsert;
        Update: Partial<UserTopicDifficultyInsert>;
>>>>>>> 5e4817a94e0c4e98430376ec2f78e57d213d8ea4
        Relationships: [];
      };
    };
    // V1 não tem views nem funções: objetos vazios satisfazem o GenericSchema
    // do supabase-js (Record<string, GenericView/Function>).
    Views: {};
    Functions: {};
    Enums: {
      exam_type: ExamType;
      difficulty_tag: DifficultyTag;
      attempt_mode: AttemptMode;
    };
  };
}

/* ------------------------------------------------------------------ */
/* Contrato dos arquivos JSON de seed (data/exams/*.json)              */
/* ------------------------------------------------------------------ */

export interface SeedQuestion {
  external_code: string;
  /** Código do capítulo (chapters.code) para vincular o subtópico. */
  chapter_code?: string | null;
  /** Nome do subtópico dentro do capítulo (resolve subtopic_id). */
  subtopic_name?: string | null;
  block_number?: number | null;
  difficulty_tag?: DifficultyTag | null;
  topic_tags?: TopicTag[];
  tags?: string[];
  /** Opcional: sobrepõe o valor derivado da dificuldade (4.0/5.5/7.0). */
  points_value?: number;
  statement_md: string;
  image_url?: string | null;
  options: QuestionOption[];
  correct_option: string;
  distractor_traps?: DistractorTrap[] | null;
  solution_md?: string | null;
}

export interface SeedExam {
  slug: string;
  title: string;
  exam_type: ExamType;
  /** Opcional (default 'fixed'): 'official' | 'difficulty_drill' para gerados. */
  mode?: ExamMode;
  /** Opcional (default true): false desabilita a passada de descarte. */
  allow_discard?: boolean;
  duration_minutes: number;
  mode?: ExamMode;
  allow_discard?: boolean;
  questions: SeedQuestion[];
}

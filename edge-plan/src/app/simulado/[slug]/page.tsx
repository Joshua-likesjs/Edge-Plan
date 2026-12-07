import { notFound } from 'next/navigation';
import { createServerClient } from '@/lib/supabase';
import { DEFAULT_USER_ID } from '@/lib/user';
import { BLOCK_CONFIG } from '@/lib/scoring-engine';
import ExamRunner from '@/components/ExamRunner';
import type { Question } from '@/types/database';

export const dynamic = 'force-dynamic';

interface SimuladoPageProps {
  params: Promise<{ slug: string }>;
}

export default async function SimuladoPage({ params }: SimuladoPageProps) {
  const { slug } = await params;
  const supabase = createServerClient();

  // Exame por slug + questões ordenadas por bloco e código externo.
  const { data: exam } = await supabase
    .from('exams')
    .select('id, slug, title, exam_type, mode, allow_discard, duration_minutes')
    .eq('slug', slug)
    .maybeSingle();

  if (!exam) notFound();

  let activeTopicTags: string[] | null = null;
  if (exam.mode === 'difficulty_drill') {
    const { data: difficulties } = await supabase
      .from('user_topic_difficulties')
      .select('topic_tag')
      .eq('user_id', DEFAULT_USER_ID)
      .eq('is_active', true);
    activeTopicTags = (difficulties ?? []).map((row) => row.topic_tag);
  }

  let questionsQuery = supabase
    .from('questions')
    .select(
      `id, external_code, block_number, difficulty_tag, tags, topic_tags, points_value,
       statement_md, image_url, options, correct_option, distractor_traps,
       solution_md, subtopic_id,
       subtopics ( id, name, decoder_formula, decoder_tip )`,
    )
    .eq('exam_id', exam.id);
  if (activeTopicTags !== null) questionsQuery = questionsQuery.overlaps('topic_tags', activeTopicTags);
  const { data: questions } = await questionsQuery
    .order('block_number', { ascending: true, nullsFirst: false })
    .order('external_code', { ascending: true });

  // Sem questões → simulado vazio (exibe 404 para evitar tela quebrada).
  if (!questions || questions.length === 0) notFound();

  // Normaliza o join de subtopics (pode vir como objeto ou null).
  const normalizedQuestions: Question[] = questions.map((q) => {
    const { subtopics, ...rest } = q as unknown as {
      subtopics: { id: string; name: string; decoder_formula: string | null; decoder_tip: string | null } | null;
    } & Record<string, unknown>;
    return {
      ...rest,
      // O gabarito não é enviado ao cliente — o ExamRunner trabalha sem ele
      // e a correção roda no servidor na finalização. Removemos aqui para
      // não vazar a resposta correta no payload do SSR.
      correct_option: '',
      options: (rest.options ?? []) as Question['options'],
      subtopic: subtopics ?? null,
    } as unknown as Question;
  });

  return (
    <ExamRunner
      exam={{
        id: exam.id,
        slug: exam.slug,
        title: exam.title,
        duration_minutes: exam.duration_minutes,
        mode: exam.mode,
        allow_discard: exam.allow_discard,
      }}
      questions={normalizedQuestions}
      blockConfig={BLOCK_CONFIG}
      allowDiscard={exam.allow_discard !== false}
    />
  );
}

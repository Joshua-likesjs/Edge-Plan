import Link from 'next/link';
import { createServerClient } from '@/lib/supabase';
import { ArrowLeft, Dumbbell } from 'lucide-react';
import ExamRunner from '@/components/ExamRunner';
import ExamGeneratorButtons from '@/components/ExamGeneratorButtons';
import ExamCardActions from '@/components/ExamCardActions';
import { BLOCK_CONFIG } from '@/lib/scoring-engine';
import type { Chapter, Question, Subtopic } from '@/types/database';

export const dynamic = 'force-dynamic';

interface TreinoPageProps {
  searchParams: Promise<{ subtopic?: string; chapter?: string; limit?: string }>;
}

export default async function TreinoPage({ searchParams }: TreinoPageProps) {
  const { subtopic: subtopicId, chapter: chapterCode, limit: limitParam } = await searchParams;
  const supabase = createServerClient();

  // Bateria focada por subtópico OU por capítulo (mínimo exigido: um deles).
  if (!subtopicId && !chapterCode) {
    // Treinos gerados dinamicamente (difficulty_drill) — renomear/excluir.
    const { data: generatedExams } = await supabase
      .from('exams')
      .select('id, slug, title, duration_minutes, created_at')
      .eq('mode', 'difficulty_drill')
      .order('created_at', { ascending: false })
      .limit(8);
    const treinoExams = (generatedExams ?? []) as Array<{
      id: string;
      slug: string;
      title: string;
      duration_minutes: number;
      created_at: string;
    }>;

    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <Dumbbell className="mx-auto h-10 w-10 text-slate-300" aria-hidden />
          <h1 className="mt-3 text-lg font-semibold text-slate-900">
            Sessão de treino rápido
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            Especifique um subtópico ou capítulo para gerar a bateria.
            Use os atalhos na{' '}
            <Link href="/dificuldades" className="font-medium text-blue-600 hover:underline">
              Aba de Dificuldades
            </Link>{' '}
            ou na{' '}
            <Link href="/capitulos" className="font-medium text-blue-600 hover:underline">
              Biblioteca de Capítulos
            </Link>
            .
          </p>
          {/* Tarefa 2: geradores dinâmicos de simulado */}
          <div className="mt-6 border-t border-slate-100 pt-5 text-left">
            <p className="mb-3 text-center text-[10px] font-semibold uppercase tracking-widest text-slate-400">
              Ou gere um simulado completo
            </p>
            <ExamGeneratorButtons compact />
          </div>
          {treinoExams.length > 0 && (
            <div className="mt-6 border-t border-slate-100 pt-5 text-left">
              <p className="mb-3 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                Treinos de dificuldades gerados
              </p>
              <ul className="space-y-2">
                {treinoExams.map((exam) => (
                  <li
                    key={exam.id}
                    className="rounded-xl border border-slate-200 p-3"
                  >
                    <Link
                      href={`/simulado/${exam.slug}`}
                      className="block text-sm font-medium text-slate-900 hover:underline"
                    >
                      {exam.title}
                    </Link>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {exam.duration_minutes} min ·{' '}
                      {new Date(exam.created_at).toLocaleDateString('pt-BR')}
                    </p>
                    <ExamCardActions examId={exam.id} currentTitle={exam.title} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    );
  }

  const limit = Math.min(Math.max(Number(limitParam) || 5, 1), 20);

  // Monta a bateria: questões do subtópico (ou de todos os subtópicos do
  // capítulo), priorizando as ainda não respondidas, até o limite.
  let query = supabase
    .from('questions')
    .select(
      `id, external_code, block_number, difficulty_tag, tags, points_value,
       statement_md, image_url, options, distractor_traps, solution_md,
       subtopic_id, exam_id, correct_option,
       subtopics ( id, name, decoder_formula, decoder_tip )`,
    )
    .order('difficulty_tag', { ascending: true })
    .limit(limit);

  let subtitle = 'Bateria focada';
  let subtitleDetail = '';

  if (subtopicId) {
    // Bateria por subtópico: busca o subtópico para o título da sessão.
    const { data: st } = await supabase
      .from('subtopics')
      .select('id, name, chapters ( code, title )')
      .eq('id', subtopicId)
      .maybeSingle();
    const subtopic = st as unknown as
      | (Subtopic & { chapters: Pick<Chapter, 'code' | 'title'> | null })
      | null;
    if (!subtopic) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50">
          <p className="text-sm text-slate-500">Subtópico não encontrado.</p>
        </div>
      );
    }
    query = query.eq('subtopic_id', subtopicId);
    subtitle = subtopic.name;
    subtitleDetail = subtopic.chapters?.title ?? '';
  } else if (chapterCode) {
    // Bateria por capítulo: junta os subtópicos do capítulo via subquery.
    const { data: chapterRow } = await supabase
      .from('chapters')
      .select('id, code, title')
      .eq('code', chapterCode)
      .maybeSingle();
    const chapter = chapterRow as unknown as Chapter | null;
    if (!chapter) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50">
          <p className="text-sm text-slate-500">Capítulo não encontrado.</p>
        </div>
      );
    }
    const { data: chapterSubtopics } = await supabase
      .from('subtopics')
      .select('id')
      .eq('chapter_id', chapter.id);
    const ids = (chapterSubtopics ?? []).map((s) => (s as { id: string }).id);
    if (ids.length === 0) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50">
          <p className="text-sm text-slate-500">
            Este capítulo ainda não tem subtópicos com questões.
          </p>
        </div>
      );
    }
    query = query.in('subtopic_id', ids);
    subtitle = chapter.title;
    subtitleDetail = `Capítulo ${chapter.code}`;
  }

  const { data: battery } = await query;

  if (!battery || battery.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">
            Sem questões disponíveis
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            Ainda não há questões cadastradas para “{subtitle}”. Rode o seed de
            provas para popular o banco.
          </p>
          <div className="mt-6 border-t border-slate-100 pt-5 text-left">
            <ExamGeneratorButtons compact />
          </div>
        </div>
      </div>
    );
  }

  // Normaliza: remove o gabarito antes de enviar ao cliente.
  const questions: Question[] = (
    battery as unknown as Array<
      Omit<Question, 'subtopic'> & {
        subtopics: Question['subtopic'];
      }
    >
  ).map((q) => ({
    ...q,
    correct_option: '',
    options: (q.options ?? []) as Question['options'],
    subtopic: q.subtopics ?? null,
  }));

  // exam_id "dono" da tentativa: prova da primeira questão da bateria.
  const ownerId = questions[0].exam_id;

  return (
    <div>
      {/* Faixa de contexto da bateria */}
      <div className="bg-slate-900 px-4 py-2.5 text-center text-xs text-slate-300 sm:px-6">
        <Link
          href="/dificuldades"
          className="inline-flex items-center gap-1 font-medium text-slate-400 hover:text-white hover:underline"
        >
          <ArrowLeft className="h-3 w-3" aria-hidden />
          voltar ao diagnóstico
        </Link>
        <span className="mx-2 text-slate-600">·</span>
        <span className="font-medium text-white">
          <Dumbbell className="mr-1 inline h-3.5 w-3.5" aria-hidden />
          {subtitle}
        </span>
        {subtitleDetail && <span className="ml-2 text-slate-400">({subtitleDetail})</span>}
        <span className="mx-2 text-slate-600">·</span>
        <span>
          {questions.length} questão(ões) · modo treino · sem penalização de bloco
        </span>
      </div>

      <ExamRunner
        exam={{
          id: ownerId,
          slug: 'treino',
          title: `Treino rápido — ${subtitle}`,
          // Sessão de treino rápido: 5 min por questão, sem banco oficial.
          duration_minutes: Math.max(10, questions.length * 5),
        }}
        questions={questions}
        blockConfig={BLOCK_CONFIG}
        questionIds={questions.map((q) => q.id)}
        mode="treino"
      />
    </div>
  );
}

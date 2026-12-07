import Link from 'next/link';
import { createServerClient } from '@/lib/supabase';
import ExamCardActions from '@/components/ExamCardActions';
import {
  BookOpen,
  Crosshair,
  Clock,
  FileText,
  Gauge,
  Play,
  Radar,
  TrendingUp,
} from 'lucide-react';
import type { Exam, ExamAttempt } from '@/types/database';

export const dynamic = 'force-dynamic';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const EXAM_TYPE_LABEL: Record<Exam['exam_type'], string> = {
  prova_anterior: 'Prova oficial',
  simulado: 'Simulado',
  modulo_treino: 'Módulo de treino',
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/* ------------------------------------------------------------------ */
/* Página                                                              */
/* ------------------------------------------------------------------ */

export default async function HomePage() {
  const supabase = createServerClient();

  // Simulados e provas oficiais cadastrados.
  const { data: exams } = await supabase
    .from('exams')
    .select('id, slug, title, exam_type, duration_minutes, created_at')
    .neq('exam_type', 'modulo_treino')
    .order('created_at', { ascending: false })
    .limit(12);

  // Últimas tentativas (com título da prova via join).
  const { data: attempts } = await supabase
    .from('exam_attempts')
    .select(
      `id, exam_id, mode, finished_at, total_answered, total_correct,
       penalties_applied, final_weighted_score,
       exams ( slug, title )`,
    )
    .order('created_at', { ascending: false })
    .limit(6);

  const attemptList = (attempts ?? []) as unknown as Array<
    Pick<
      ExamAttempt,
      'id' | 'mode' | 'finished_at' | 'total_answered' | 'total_correct' | 'penalties_applied' | 'final_weighted_score'
    > & { exams: { slug: string; title: string } | null }
  >;

  return (
    <div className="min-h-screen bg-slate-50">
      {/* ============ Hero ============ */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">
            Edge Plan · Eixo Prova
          </p>
          <h1 className="mt-2 text-2xl font-bold text-slate-900 sm:text-3xl">
            Central de Treino
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base">
            Preparação de alta precisão para o Processo Seletivo do Inteli:
            simulados com descarte estratégico por bloco, correção estilo Adalove
            e diagnóstico inteligente dos seus pontos de sangramento.
          </p>

          {/* Atalhos rápidos */}
          <nav className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Atalhos">
            <Link
              href="/capitulos"
              className="group flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-all hover:border-slate-400 hover:shadow"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <BookOpen className="h-5 w-5" aria-hidden />
              </span>
              <span>
                <span className="block text-sm font-semibold text-slate-900 group-hover:underline">
                  Apostilas por Capítulo
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  Teoria, decoders e pegadinhas dos 18 capítulos
                </span>
              </span>
            </Link>

            <Link
              href="/dificuldades"
              className="group flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-all hover:border-slate-400 hover:shadow"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600">
                <Crosshair className="h-5 w-5" aria-hidden />
              </span>
              <span>
                <span className="block text-sm font-semibold text-slate-900 group-hover:underline">
                  Aba de Dificuldades
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  Subtópicos com maior taxa de erro real
                </span>
              </span>
            </Link>

            <Link
              href="/radar-ineditos"
              className="group flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-all hover:border-slate-400 hover:shadow"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-50 text-purple-600">
                <Radar className="h-5 w-5" aria-hidden />
              </span>
              <span>
                <span className="block text-sm font-semibold text-slate-900 group-hover:underline">
                  Radar de Inéditos
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  Assuntos do Anexo II ainda não cobrados
                </span>
              </span>
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {/* ============ Simulados e provas ============ */}
        <section aria-labelledby="simulados">
          <h2
            id="simulados"
            className="flex items-center gap-2 text-lg font-semibold text-slate-900"
          >
            <FileText className="h-5 w-5 text-slate-400" aria-hidden />
            Simulados e provas oficiais
          </h2>

          {(exams ?? []).length === 0 ? (
            <p className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
              Nenhum exame cadastrado ainda. Rode o seed{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                npx tsx scripts/seed-exams.ts
              </code>{' '}
              para carregar as provas de <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">data/exams/</code>.
            </p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {exams!.map((exam) => (
                <article
                  key={exam.id}
                  className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${
                        exam.exam_type === 'prova_anterior'
                          ? 'bg-blue-50 text-blue-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {EXAM_TYPE_LABEL[exam.exam_type]}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                      <Clock className="h-3.5 w-3.5" aria-hidden />
                      {exam.duration_minutes} min
                    </span>
                  </div>
                  <h3 className="mt-3 text-base font-semibold leading-snug text-slate-900">
                    {exam.title}
                  </h3>
                  <p className="mt-1 font-mono text-xs text-slate-400">/{exam.slug}</p>
                  <ExamCardActions examId={exam.id} currentTitle={exam.title} />
                  <div className="mt-1 flex-1" />
                  <Link
                    href={`/simulado/${exam.slug}`}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-green-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-green-700"
                  >
                    <Play className="h-4 w-4" aria-hidden />
                    Iniciar Simulado
                  </Link>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* ============ Histórico de tentativas ============ */}
        <section aria-labelledby="historico" className="mt-10">
          <h2
            id="historico"
            className="flex items-center gap-2 text-lg font-semibold text-slate-900"
          >
            <Gauge className="h-5 w-5 text-slate-400" aria-hidden />
            Últimas tentativas
          </h2>

          {attemptList.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
              Você ainda não realizou nenhuma tentativa. Inicie um simulado acima
              para começar a construir seu diagnóstico.
            </p>
          ) : (
            <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-400">
                      <th className="px-4 py-3 font-medium">Prova</th>
                      <th className="px-4 py-3 font-medium">Data</th>
                      <th className="px-4 py-3 font-medium">Acertos</th>
                      <th className="px-4 py-3 font-medium">Penalizações</th>
                      <th className="px-4 py-3 font-medium">Pontuação</th>
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {attemptList.map((a) => (
                      <tr key={a.id} className="border-b border-slate-100 last:border-0">
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">
                            {a.exams?.title ?? '—'}
                          </p>
                          <p className="text-xs text-slate-400">
                            {a.mode === 'real' ? 'Modo real' : 'Modo treino'}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-slate-500">
                          {a.finished_at ? formatDate(a.finished_at) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-medium text-slate-900">
                            {a.total_correct}
                          </span>
                          <span className="text-slate-400"> / {a.total_answered}</span>
                        </td>
                        <td className="px-4 py-3">
                          {a.penalties_applied > 0 ? (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600">
                              {a.penalties_applied}
                            </span>
                          ) : (
                            <span className="text-slate-300">0</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                            <TrendingUp className="h-3.5 w-3.5 text-slate-400" aria-hidden />
                            {(a.final_weighted_score ?? 0).toFixed(1)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Link
                            href={`/resultado/${a.id}`}
                            className="text-sm font-medium text-blue-600 hover:underline"
                          >
                            Ver correção
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-6">
        <p className="text-center text-xs text-slate-400">
          Edge Plan — preparação de alta precisão para o Processo Seletivo do Inteli
        </p>
      </footer>
    </div>
  );
}

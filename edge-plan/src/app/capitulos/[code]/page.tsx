import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ChevronLeft, ChevronRight, Dumbbell } from 'lucide-react';
import { createServerClient } from '@/lib/supabase';
import type { Chapter } from '@/types/database';
import pagesManifest from '../../../../data/chapters/pages-manifest.json';

export const dynamic = 'force-dynamic';

interface CapituloPageProps {
  params: Promise<{ code: string }>;
}

type PageSet = { studyPages: string[]; answerPages: string[] };
const chapterPages = pagesManifest as Record<string, PageSet>;

export default async function CapituloPage({ params }: CapituloPageProps) {
  const { code } = await params;
  const supabase = createServerClient();
  const { data: chapter } = await supabase
    .from('chapters')
    .select('id, code, volume, title, edital_topic, real_exam_frequency')
    .eq('code', decodeURIComponent(code))
    .maybeSingle();

  if (!chapter) notFound();
  const meta = chapter as Chapter;
  const pages = chapterPages[meta.code];
  if (!pages) notFound();

  const chapterNumber = Number(meta.code.match(/\d+/)?.[0]);
  const previousCode = chapterNumber > 1 ? `CAP ${chapterNumber - 1}` : null;
  const nextCode = chapterNumber < 18 ? `CAP ${chapterNumber + 1}` : null;

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
          <Link href="/capitulos" className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-600 hover:underline">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Biblioteca de Capítulos
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-slate-900 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-white">Volume {meta.volume}</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 font-mono text-[10px] font-medium text-slate-500">{meta.code}</span>
          </div>
          <h1 className="mt-3 text-2xl font-bold leading-tight text-slate-900 sm:text-3xl">{meta.title}</h1>
          <p className="mt-1.5 text-sm text-slate-500">Anexo II · {meta.edital_topic}</p>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-6">
        <section aria-label={`Apostila completa: ${meta.title}`} className="space-y-4">
          {pages.studyPages.map((src, index) => (
            <Image key={src} src={src} alt={`${meta.title} — página de estudo ${index + 1}`} width={1800} height={2546} priority={index === 0} loading={index === 0 ? undefined : 'lazy'} className="mx-auto w-full max-w-3xl rounded-lg border border-slate-200 bg-white shadow-sm" />
          ))}
        </section>

        <details className="mx-auto max-w-3xl rounded-lg border border-slate-200 bg-white shadow-sm">
          <summary className="cursor-pointer px-5 py-4 text-sm font-semibold text-slate-800 marker:text-slate-400">Ver Gabarito Comentado e Resoluções Passo a Passo</summary>
          <div className="space-y-4 border-t border-slate-200 p-4">
            {pages.answerPages.map((src, index) => (
              <Image key={src} src={src} alt={`${meta.title} — resolução comentada ${index + 1}`} width={1800} height={2546} loading="lazy" className="mx-auto w-full rounded-lg border border-slate-200 bg-white shadow-sm" />
            ))}
          </div>
        </details>

        <section aria-label="Treinar capítulo" className="rounded-2xl border border-green-200 bg-gradient-to-r from-green-50 to-white p-6">
          <h2 className="text-base font-semibold text-slate-900">Pronto para blindar este capítulo?</h2>
          <p className="mt-1 max-w-xl text-sm text-slate-600">Resolva questões reais dos subtópicos deste capítulo em uma sessão rápida, com correção e diagnóstico.</p>
          <Link href={`/treino?chapter=${encodeURIComponent(meta.code)}`} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-green-700">
            <Dumbbell className="h-4 w-4" aria-hidden /> Treinar Questões deste Capítulo
          </Link>
        </section>

        <nav className="flex items-center justify-between gap-3 border-t border-slate-200 pt-6" aria-label="Navegação entre capítulos">
          {previousCode ? <Link href={`/capitulos/${previousCode}`} className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900"><ChevronLeft className="h-4 w-4" />Capítulo anterior</Link> : <span />}
          {nextCode ? <Link href={`/capitulos/${nextCode}`} className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900">Próximo capítulo<ChevronRight className="h-4 w-4" /></Link> : <span />}
        </nav>
      </main>
    </div>
  );
}

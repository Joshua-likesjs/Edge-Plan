'use client';

/**
 * Edge Plan — ChapterTabs
 * Abas limpas do capítulo: Teoria & Contexto Tech, Quadro de Fórmulas /
 * Decoder, Pegadinhas da Banca e Revisão de 60 Segundos.
 */

import { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Sigma,
  Timer,
} from 'lucide-react';
import MathRenderer from '@/components/MathRenderer';

interface ChapterTabsProps {
  theory_md: string | null;
  formulas_card_md: string | null;
  traps_md: string | null;
  sixty_sec_review_md: string | null;
}

type TabKey = 'teoria' | 'formulas' | 'pegadinhas' | 'revisao60';

const TABS: Array<{
  key: TabKey;
  label: string;
  icon: typeof BookOpen;
}> = [
  { key: 'teoria', label: 'Teoria & Contexto Tech', icon: BookOpen },
  { key: 'formulas', label: 'Quadro de Fórmulas / Decoder', icon: Sigma },
  { key: 'pegadinhas', label: 'Pegadinhas da Banca', icon: AlertTriangle },
  { key: 'revisao60', label: 'Revisão de 60 Segundos', icon: Timer },
];

export default function ChapterTabs({
  theory_md,
  formulas_card_md,
  traps_md,
  sixty_sec_review_md,
}: ChapterTabsProps) {
  const [active, setActive] = useState<TabKey>('teoria');

  const contents: Record<TabKey, string | null> = {
    teoria: theory_md,
    formulas: formulas_card_md,
    pegadinhas: traps_md,
    revisao60: sixty_sec_review_md,
  };

  return (
    <div>
      {/* Navegação de abas */}
      <div
        className="flex flex-wrap gap-1.5 border-b border-slate-200"
        role="tablist"
        aria-label="Seções do capítulo"
      >
        {TABS.map(({ key, label, icon: Icon }) => {
          const isActive = active === key;
          const isEmpty = !contents[key];
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActive(key)}
              className={`inline-flex items-center gap-1.5 rounded-t-lg border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors sm:text-sm ${
                isActive
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              } ${isEmpty ? 'opacity-40' : ''}`}
            >
              <Icon className="h-4 w-4" aria-hidden />
              {label}
              {isEmpty && <span className="text-[10px] text-slate-400">(a preencher)</span>}
            </button>
          );
        })}
      </div>

      {/* Conteúdo da aba ativa */}
      <div
        role="tabpanel"
        className="rounded-b-2xl border border-t-0 border-slate-200 bg-white px-5 py-6 sm:px-7"
      >
        {contents[active] ? (
          <MathRenderer content={contents[active]!} />
        ) : (
          <p className="text-sm text-slate-400">
            O conteúdo desta seção ainda não foi redigido para este capítulo.
          </p>
        )}
      </div>
    </div>
  );
}

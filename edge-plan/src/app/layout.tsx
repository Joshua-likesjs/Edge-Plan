import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Edge Plan — Preparação de alta precisão para o Inteli',
  description:
    'Simulador de alta precisão do Eixo Prova do Processo Seletivo do Inteli: passada 1, descarte estratégico por bloco e correção Adalove.',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body className="min-h-screen bg-white font-sans text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}

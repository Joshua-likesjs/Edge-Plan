import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

// Carrega .env.local automaticamente se as variáveis não estiverem no shell
const envPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf-8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('❌ Erro: NEXT_PUBLIC_SUPABASE_URL ou NEXT_PUBLIC_SUPABASE_ANON_KEY ausentes.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

interface ChapterSeed {
  code: string;
  volume: number;
  title: string;
  edital_topic: string;
  real_exam_frequency: number;
  theory_md: string;
  formulas_card_md: string;
  traps_md: string;
  sixty_sec_review_md: string;
}

async function main() {
  const filePath = path.resolve(process.cwd(), 'data/chapters/chapters-content.json');
  if (!fs.existsSync(filePath)) {
    console.error(`❌ Arquivo não encontrado: ${filePath}`);
    process.exit(1);
  }

  const chapters: ChapterSeed[] = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  console.log(`📚 Carregando ${chapters.length} capítulos para o Supabase...`);

  const { data, error } = await supabase
    .from('chapters')
    .upsert(chapters, { onConflict: 'code' })
    .select('code, title');

  if (error) {
    console.error('❌ Erro no upsert de chapters:', error.message);
    process.exit(1);
  }

  console.log(`✅ Sucesso! ${data?.length ?? 0} capítulos sincronizados:`);
  data?.forEach((c) => console.log(`   • ${c.code} — ${c.title}`));
}

main();

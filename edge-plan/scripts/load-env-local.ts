/**
 * Edge Plan — carregador leve de .env.local para scripts executados via tsx.
 *
 * O Next.js carrega .env.local automaticamente no dev/build, mas scripts
 * standalone (npx tsx scripts/...) não. Este helper lê o arquivo e injeta
 * em process.env APENAS as variáveis que ainda não estão definidas
 * (variáveis exportadas no terminal têm precedência).
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = typeof __dirname === 'string'
  ? __dirname
  : dirname(fileURLToPath(import.meta.url));

export function loadEnvLocal(): void {
  const envPath = resolve(here, '../.env.local');
  if (!existsSync(envPath)) return;

  const lines = readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;

    const eq = line.indexOf('=');
    if (eq <= 0) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();

    // Remove aspas envolventes (VAR="valor" / VAR='valor').
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

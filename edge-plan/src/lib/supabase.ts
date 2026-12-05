/**
 * Edge Plan — Clientes Supabase (server e client).
 *
 * V1 não tem autenticação: usamos anon key em ambos os ambientes.
 * - createServerClient(): para Server Components, Route Handlers e scripts CLI (tsx).
 *   Fora do navegador, @supabase/supabase-js com fetch nativo (Node 20+).
 * - createClientSide(): para Client Components ('use client').
 *
 * Variáveis de ambiente:
 *   NEXT_PUBLIC_SUPABASE_URL      — URL do projeto (ex.: https://xxx.supabase.co)
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY — anon/public key
 * Para o script de seed (fora do Next), as mesmas variáveis são lidas
 * diretamente do processo, com fallback para SUPABASE_URL/SUPABASE_ANON_KEY.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

/* ------------------------------------------------------------------ */
/* Reexport do schema tipado                                           */
/* ------------------------------------------------------------------ */

export type { Database } from '@/types/database';

export type TypedSupabaseClient = SupabaseClient<Database>;

/* ------------------------------------------------------------------ */
/* Leitura de variáveis de ambiente                                    */
/* ------------------------------------------------------------------ */

function readEnv(name: string): string | undefined {
  // No navegador apenas NEXT_PUBLIC_* é embutido no bundle.
  if (typeof process !== 'undefined' && process.env) {
    return process.env[name];
  }
  return undefined;
}

function requireEnv(name: string): string {
  const value = readEnv(name);
  if (!value) {
    throw new Error(
      `[edge-plan] Variável de ambiente ausente: ${name}. ` +
        `Configure NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY ` +
        `(ou SUPABASE_URL / SUPABASE_ANON_KEY em scripts CLI).`,
    );
  }
  return value;
}

function resolveSupabaseUrl(): string {
  return requireEnv('NEXT_PUBLIC_SUPABASE_URL') ?? requireEnv('SUPABASE_URL');
}

function resolveSupabaseAnonKey(): string {
  return (
    requireEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY') ?? requireEnv('SUPABASE_ANON_KEY')
  );
}

/* ------------------------------------------------------------------ */
/* Cliente server (Server Components, Route Handlers, scripts tsx)     */
/* ------------------------------------------------------------------ */

let serverClient: TypedSupabaseClient | null = null;

/** Singleton do cliente Supabase para uso no servidor / Node. */
export function createServerClient(): TypedSupabaseClient {
  if (serverClient) return serverClient;

  serverClient = createClient<Database>(resolveSupabaseUrl(), resolveSupabaseAnonKey(), {
    auth: {
      // V1 sem autenticação: persistência de sessão desligada.
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      // Node 20+ tem fetch global; explícito para clareza.
      fetch: (...args) => fetch(...(args as Parameters<typeof fetch>)),
    },
  });

  return serverClient;
}

/* ------------------------------------------------------------------ */
/* Cliente browser (Client Components)                                 */
/* ------------------------------------------------------------------ */

let browserClient: TypedSupabaseClient | null = null;

/** Singleton do cliente Supabase para uso no navegador ('use client'). */
export function createBrowserClient(): TypedSupabaseClient {
  if (browserClient) return browserClient;

  if (typeof window === 'undefined') {
    throw new Error(
      '[edge-plan] createBrowserClient() só pode ser usado no navegador. ' +
        'Em Server Components ou scripts, use createServerClient().',
    );
  }

  browserClient = createClient<Database>(
    resolveSupabaseUrl(),
    resolveSupabaseAnonKey(),
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    },
  );

  return browserClient;
}

/** Alias semântico para Client Components: `const supabase = useSupabase()`. */
export function useSupabase(): TypedSupabaseClient {
  return createBrowserClient();
}

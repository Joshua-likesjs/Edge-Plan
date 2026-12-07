import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * PATCH /api/exams/[id] — renomeia um simulado (atualiza exams.title).
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const { id } = await context.params;

  let body: { title?: unknown };
  try {
    body = (await request.json()) as { title?: unknown };
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!id || !title) {
    return NextResponse.json(
      { error: 'title é obrigatório (string não vazia)' },
      { status: 400 },
    );
  }
  if (title.length > 200) {
    return NextResponse.json(
      { error: 'title deve ter no máximo 200 caracteres' },
      { status: 400 },
    );
  }

  const supabase = createServerClient();
  const { data: exam, error: updateError } = await supabase
    .from('exams')
    .update({ title })
    .eq('id', id)
    .select('id, slug, title')
    .single();

  if (updateError || !exam) {
    return NextResponse.json(
      { error: `falha ao renomear simulado: ${updateError?.message ?? 'não encontrado'}` },
      { status: updateError ? 500 : 404 },
    );
  }

  return NextResponse.json({ ok: true, exam });
}

/**
 * DELETE /api/exams/[id] — exclui o simulado.
 * ON DELETE CASCADE no schema remove questions e exam_attempts vinculados
 * (e as attempt_answers, por cascata de exam_attempts).
 */
export async function DELETE(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  if (!id) {
    return NextResponse.json({ error: 'id é obrigatório' }, { status: 400 });
  }

  const supabase = createServerClient();
  const { error: deleteError, count } = await supabase
    .from('exams')
    .delete({ count: 'exact' })
    .eq('id', id);

  if (deleteError) {
    return NextResponse.json(
      { error: `falha ao excluir simulado: ${deleteError.message}` },
      { status: 500 },
    );
  }
  if (!count || count === 0) {
    return NextResponse.json({ error: 'simulado não encontrado' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, deleted: count });
}

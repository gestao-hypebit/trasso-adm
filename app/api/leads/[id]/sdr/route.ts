import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/service'
import { usuarioLogado } from '@/lib/asaas/auth'
import { pedirSugestaoSdr } from '@/lib/leads/sdr'

// Botão "Pedir sugestão ao SDR" na ficha do lead. O contexto (o que você já mandou e o
// que o lead respondeu) vai junto para o agente escrever a PRÓXIMA mensagem.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await usuarioLogado())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const { id } = await params
  const corpo = await req.json().catch(() => ({}))
  const contexto = String(corpo.contexto ?? '').trim().slice(0, 4000)

  const { data: lead } = await (createServiceClient() as any)
    .from('leads')
    .select('id, nome, frente')
    .eq('id', id)
    .maybeSingle()
  if (!lead) return NextResponse.json({ error: 'Lead não encontrado.' }, { status: 404 })

  try {
    const r = await pedirSugestaoSdr(lead, contexto)
    if (!r.ok) return NextResponse.json({ error: r.erro }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[leads] sdr', e)
    return NextResponse.json({ error: 'Não foi possível falar com a Central de Agentes.' }, { status: 502 })
  }
}

import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'

// Integração com a Central de Agentes: pede ao agente "Comercial SDR" a sugestão
// de mensagem para o lead. O agente lê o lead (respostas do formulário, contatos)
// e grava de volta em leads.sdr_mensagem / sdr_analise / sdr_status.
// Precisa de CENTRAL_URL e CENTRAL_GATILHO_KEY no servidor; sem elas, não faz nada.

export const sdrConfigurado = () => !!process.env.CENTRAL_URL && !!process.env.CENTRAL_GATILHO_KEY

export async function pedirSugestaoSdr(lead: { id: string; nome?: string | null; frente?: string | null }, contexto?: string) {
  if (!sdrConfigurado()) return { ok: false as const, erro: 'Central de Agentes não configurada (CENTRAL_URL / CENTRAL_GATILHO_KEY).' }
  const r = await fetch(`${process.env.CENTRAL_URL!.replace(/\/$/, '')}/api/gatilhos/lead-sdr`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-gatilho-key': process.env.CENTRAL_GATILHO_KEY! },
    body: JSON.stringify({ lead_id: lead.id, nome: lead.nome ?? '', frente: lead.frente ?? 'agencia', contexto: contexto?.slice(0, 4000) ?? '' }),
    signal: AbortSignal.timeout(15000),
  })
  if (!r.ok) return { ok: false as const, erro: `Central respondeu ${r.status}.` }
  // Marca no lead que a sugestão está a caminho (a tela mostra "o SDR está escrevendo…").
  await (createServiceClient() as any)
    .from('leads')
    .update({ sdr_status: 'pedido', sdr_atualizado_em: new Date().toISOString() })
    .eq('id', lead.id)
  return { ok: true as const }
}

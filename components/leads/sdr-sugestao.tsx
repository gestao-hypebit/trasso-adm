'use client'

import { useEffect, useRef, useState } from 'react'
import { Copy, Loader2, MessageCircle, RefreshCw, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { createClient } from '@/lib/supabase/client'
import { formatDate, whatsappUrl } from '@/lib/utils'
import { useAviso } from '@/components/ui/toaster'
import type { Lead } from '@/components/leads/lead-detalhe-dialog'

type CamposSdr = Pick<Lead, 'sdr_mensagem' | 'sdr_analise' | 'sdr_status' | 'sdr_atualizado_em'>

const ESPERA_MAX_MS = 8 * 60 * 1000

// Sugestão do agente "Comercial SDR" (Central de Agentes): mensagem pronta para o
// WhatsApp + análise do lead. Quando chega um lead pelo site a sugestão é pedida
// sozinha; aqui dá para pedir de novo contando o que já foi conversado.
export function SdrSugestao({ lead, onAtualizado, marcarContato }: {
  lead: Lead
  onAtualizado: (campos: CamposSdr) => void
  marcarContato: () => void
}) {
  const avisar = useAviso()
  const [mensagem, setMensagem] = useState(lead.sdr_mensagem ?? '')
  const [contexto, setContexto] = useState('')
  const [pedindo, setPedindo] = useState(false)
  const [demorou, setDemorou] = useState(false)
  const inicio = useRef(Date.now())

  // Mensagem nova do SDR substitui a do campo.
  useEffect(() => { setMensagem(lead.sdr_mensagem ?? '') }, [lead.id, lead.sdr_mensagem])

  // Enquanto o SDR escreve, confere o lead a cada 8 s.
  const esperando = lead.sdr_status === 'pedido'
  useEffect(() => {
    if (!esperando) return
    inicio.current = Date.now()
    setDemorou(false)
    const t = setInterval(async () => {
      if (Date.now() - inicio.current > ESPERA_MAX_MS) { setDemorou(true); clearInterval(t); return }
      const { data } = await (createClient() as any)
        .from('leads')
        .select('sdr_mensagem, sdr_analise, sdr_status, sdr_atualizado_em')
        .eq('id', lead.id)
        .maybeSingle()
      if (data && data.sdr_status !== 'pedido') {
        clearInterval(t)
        onAtualizado(data)
        if (data.sdr_status === 'pronto') avisar('Sugestão do SDR pronta.')
      }
    }, 8000)
    return () => clearInterval(t)
  }, [esperando, lead.id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function pedir() {
    setPedindo(true)
    const r = await fetch(`/api/leads/${lead.id}/sdr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contexto }),
    })
    const j = await r.json().catch(() => ({}))
    setPedindo(false)
    if (!r.ok) {
      avisar(j.error || 'Não foi possível pedir a sugestão.', { tipo: 'erro' })
      return
    }
    setContexto('')
    onAtualizado({
      sdr_mensagem: lead.sdr_mensagem, sdr_analise: lead.sdr_analise,
      sdr_status: 'pedido', sdr_atualizado_em: new Date().toISOString(),
    })
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(mensagem)
      avisar('Mensagem copiada.')
    } catch {
      avisar('Não foi possível copiar.', { tipo: 'erro' })
    }
  }

  const zap = mensagem ? whatsappUrl(lead.telefone, mensagem) : null

  return (
    <section className="mt-5 rounded-lg border border-brand-violeta/25 bg-brand-violeta/[0.05] p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-medium text-brand-lavanda">
          <Sparkles className="h-3.5 w-3.5 text-brand-violeta" /> Sugestão do SDR
        </h3>
        {lead.sdr_atualizado_em && !esperando && (
          <span className="text-[11px] text-brand-lavanda/40">{formatDate(lead.sdr_atualizado_em, "dd/MM 'às' HH:mm")}</span>
        )}
      </div>

      {esperando && (
        <p className="mt-3 flex items-center gap-2 text-sm text-brand-lavanda/70">
          {demorou ? 'Está demorando: confira a tarefa na Central de Agentes (o PC com o worker precisa estar ligado).'
            : <><Loader2 className="h-3.5 w-3.5 animate-spin" /> O SDR está lendo o lead e escrevendo a mensagem…</>}
        </p>
      )}

      {lead.sdr_mensagem && (
        <div className="mt-3 space-y-2">
          <Textarea rows={4} value={mensagem} onChange={(e) => setMensagem(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {zap && (
              <Button size="sm" asChild>
                <a href={zap} target="_blank" rel="noreferrer" onClick={marcarContato}><MessageCircle className="h-3.5 w-3.5" /> Enviar no WhatsApp</a>
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={copiar}><Copy className="h-3.5 w-3.5" /> Copiar</Button>
          </div>
          {lead.sdr_analise && (
            <details className="group rounded-md bg-white/[0.02] px-3 py-2">
              <summary className="cursor-pointer text-xs font-medium text-brand-lavanda/60">Análise do lead e próximos passos</summary>
              <div className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-brand-lavanda/80">{lead.sdr_analise.replace(/\*\*/g, '')}</div>
            </details>
          )}
        </div>
      )}

      <div className="mt-3 space-y-2">
        <Textarea
          rows={2}
          value={contexto}
          onChange={(e) => setContexto(e.target.value)}
          placeholder={lead.sdr_mensagem || lead.status !== 'novo'
            ? 'O que você já mandou e o que ele respondeu (cole a conversa). O SDR escreve a próxima mensagem.'
            : 'Opcional: algo que o SDR deve saber antes de escrever.'}
        />
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={pedir} disabled={pedindo || esperando}>
            {pedindo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            {lead.sdr_mensagem ? 'Pedir próxima mensagem' : 'Pedir sugestão ao SDR'}
          </Button>
        </div>
      </div>
    </section>
  )
}

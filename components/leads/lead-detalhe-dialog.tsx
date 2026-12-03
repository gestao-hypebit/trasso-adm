'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Mail, MessageCircle, UserPlus, Trash2, ExternalLink, FileText } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { createClient } from '@/lib/supabase/client'
import { formatDate, whatsappUrl } from '@/lib/utils'
import { formatarValor, leadStatusConfig, type LeadStatus, type Resposta } from '@/lib/leads/formulario'
import { ETAPAS_FUNIL, motivoPerdaOpcoes } from '@/lib/leads/funil'
import { origemOpcoes } from '@/lib/crm/opcoes'
import { frenteLeadOpcoes, labelFrenteLead } from '@/lib/leads/frente'
import { comTemperatura, pontuacaoDoLead, TEMPERATURAS, temperaturaConfig, temperaturaDoLead, type Temperatura } from '@/lib/leads/trafego'
import { normalizarUtm } from '@/lib/leads/utm'
import { TemperaturaBadge } from '@/components/leads/temperatura-badge'
import { LeadContatos } from '@/components/leads/lead-contatos'
import { ProximoPasso } from '@/components/leads/proximo-passo'
import { SdrSugestao } from '@/components/leads/sdr-sugestao'
import { useAviso } from '@/components/ui/toaster'
import type { LeadContato } from '@/lib/leads/contatos'

export type Lead = {
  id: string
  nome: string
  email: string | null
  telefone: string | null
  empresa: string | null
  respostas: Resposta[]
  status: string
  origem: string
  frente: string
  pagina: string | null
  utm: Record<string, string> | null
  cliente_id: string | null
  observacoes: string | null
  valor_estimado: number | null
  motivo_perda: string | null
  proximo_contato: string | null
  etapa_desde: string
  created_at: string
  formulario_id: string | null
  formularios: { nome: string } | null
  // Sugestão do agente SDR da Central (migration 20261203000000_lead_sdr.sql).
  sdr_mensagem: string | null
  sdr_analise: string | null
  sdr_status: 'pedido' | 'pronto' | 'erro' | null
  sdr_atualizado_em: string | null
}

export const LEAD_SELECT =
  'id, nome, email, telefone, empresa, respostas, status, origem, frente, pagina, utm, cliente_id, observacoes, valor_estimado, motivo_perda, proximo_contato, etapa_desde, created_at, formulario_id, formularios(nome), sdr_mensagem, sdr_analise, sdr_status, sdr_atualizado_em'

// Respostas que já aparecem no cabeçalho (ou no selo de temperatura) não se repetem na lista.
const CHAVES_CABECALHO = ['nome', 'email', 'telefone', 'empresa', 'classificacao', 'pontuacao']

const ROTULO_UTM: Record<string, string> = {
  utm_source: 'Fonte',
  utm_medium: 'Mídia',
  utm_campaign: 'Campanha',
  utm_content: 'Anúncio',
  utm_term: 'Termo',
  fbclid: 'fbclid',
}

interface Props {
  lead: Lead | null
  onOpenChange: (open: boolean) => void
  onChange: (lead: Lead) => void
  onDelete: (id: string) => void
  onContato?: (contato: LeadContato) => void
}

export function LeadDetalheDialog({ lead, onOpenChange, onChange, onDelete, onContato }: Props) {
  const router = useRouter()
  const avisar = useAviso()
  const [observacoes, setObservacoes] = useState('')
  const [valor, setValor] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [confirmarExclusao, setConfirmarExclusao] = useState(false)
  const [obsSalva, setObsSalva] = useState(false)

  useEffect(() => {
    setObservacoes(lead?.observacoes ?? '')
    setValor(lead?.valor_estimado != null ? String(lead.valor_estimado) : '')
    setErro(null)
    setConfirmarExclusao(false)
    setObsSalva(false)
  }, [lead?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!lead) return null
  const atual = lead
  const obsAlterada = observacoes !== (atual.observacoes ?? '')

  async function salvarObservacoes() {
    if (!obsAlterada) return
    if (await atualizar({ observacoes: observacoes || null })) setObsSalva(true)
  }

  // Fechar o lead com a anotação ainda no campo também salva.
  function fechar(open: boolean) {
    if (!open) salvarObservacoes()
    onOpenChange(open)
  }

  async function atualizar(campos: Partial<Lead>) {
    setErro(null)
    const { error } = await (createClient() as any)
      .from('leads')
      .update({ ...campos, updated_at: new Date().toISOString() })
      .eq('id', atual.id)
    if (error) {
      setErro('Não foi possível salvar.')
      avisar('Não foi possível salvar o lead.', { tipo: 'erro' })
      return false
    }
    if (campos.status && campos.status !== atual.status) {
      avisar(`${atual.nome.split(' ')[0]} → ${leadStatusConfig[campos.status as LeadStatus]?.label ?? campos.status}`)
    }
    onChange({ ...atual, ...campos, ...(campos.status && campos.status !== atual.status ? { etapa_desde: new Date().toISOString() } : {}) })
    return true
  }

  // Cria o cliente a partir do lead (se ainda não tem) e devolve o id.
  async function garantirCliente(): Promise<string | null> {
    if (atual.cliente_id) return atual.cliente_id
    setSalvando(true)
    setErro(null)
    const supabase = createClient() as any
    const detalhes = atual.respostas
      .filter((r) => !CHAVES_CABECALHO.includes(r.chave))
      .map((r) => `${r.rotulo}: ${formatarValor(r.valor)}`)
      .join('\n')

    const { data: cliente, error } = await supabase
      .from('clientes')
      .insert({
        nome: atual.nome,
        empresa: atual.empresa,
        email: atual.email,
        telefone: atual.telefone,
        whatsapp: atual.telefone,
        origem: atual.origem,
        status: 'lead',
        tipo: atual.frente === 'agencia' ? 'agencia' : 'saas',
        observacoes: [`Lead do site em ${formatDate(atual.created_at)}`, detalhes, atual.observacoes].filter(Boolean).join('\n\n'),
      })
      .select('id')
      .single()

    if (error || !cliente) {
      setErro('Não foi possível criar o cliente.')
      setSalvando(false)
      return null
    }
    // Virar cliente não é fechar a venda: o lead segue no funil até a proposta ser aprovada.
    const antesDeQualificado = ETAPAS_FUNIL.indexOf(atual.status as LeadStatus) < ETAPAS_FUNIL.indexOf('qualificado')
    await atualizar({ cliente_id: cliente.id, ...(antesDeQualificado && atual.status !== 'descartado' ? { status: 'qualificado' } : {}) })
    setSalvando(false)
    return cliente.id as string
  }

  async function converterEmCliente() {
    const id = await garantirCliente()
    if (id) router.push(`/clientes/${id}`)
  }

  async function excluir() {
    if (!confirmarExclusao) {
      setConfirmarExclusao(true)
      return
    }
    const { error } = await (createClient() as any).from('leads').delete().eq('id', atual.id)
    if (error) {
      setErro('Não foi possível excluir.')
      return
    }
    onDelete(atual.id)
  }

  // Chamar o lead no WhatsApp/e-mail já o tira da caixa de "novos".
  function marcarContato() {
    if (atual.status === 'novo') atualizar({ status: 'em_contato' })
  }

  // Com sugestão do SDR, o botão do WhatsApp já abre com ela.
  const whatsapp = whatsappUrl(atual.telefone, atual.sdr_mensagem || `Oi ${atual.nome.split(' ')[0]}! Aqui é da ${labelFrenteLead(atual.frente)}, recebemos seu contato.`)
  const extras = atual.respostas.filter((r) => !CHAVES_CABECALHO.includes(r.chave))
  const utm = Object.entries(normalizarUtm(atual.utm)).filter(([k]) => k !== 'fbclid')
  const temperatura = temperaturaDoLead(atual)

  return (
    <Dialog open={!!lead} onOpenChange={fechar}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {atual.nome}
            <TemperaturaBadge temperatura={temperatura} pontos={pontuacaoDoLead(atual)} className="text-[11px]" />
          </DialogTitle>
          <DialogDescription>
            {[atual.empresa, atual.formularios?.nome, formatDate(atual.created_at, "dd/MM/yyyy 'às' HH:mm")].filter(Boolean).join(' · ')}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-2 flex flex-wrap gap-2">
          {whatsapp && (
            <Button size="sm" asChild>
              <a href={whatsapp} target="_blank" rel="noreferrer" onClick={marcarContato}><MessageCircle className="h-3.5 w-3.5" /> {atual.telefone}</a>
            </Button>
          )}
          {atual.email && (
            <Button size="sm" variant="outline" asChild>
              <a href={`mailto:${atual.email}`} onClick={marcarContato}><Mail className="h-3.5 w-3.5" /> {atual.email}</a>
            </Button>
          )}
        </div>

        <SdrSugestao lead={atual} onAtualizado={(campos) => onChange({ ...atual, ...campos })} marcarContato={marcarContato} />

        <ProximoPasso lead={atual} atualizar={atualizar} garantirCliente={garantirCliente} marcarContato={marcarContato} />

        {extras.length > 0 && (
          <dl className="mt-5 space-y-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-4">
            {extras.map((r) => (
              <div key={r.chave}>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-brand-lavanda/40">{r.rotulo}</dt>
                <dd className="mt-1 whitespace-pre-wrap text-sm text-brand-lavanda">
                  {Array.isArray(r.valor) ? (
                    <span className="flex flex-wrap gap-1.5">
                      {r.valor.map((v) => (
                        <span key={v} className="rounded-full bg-brand-violeta/15 px-2 py-0.5 text-xs text-brand-lavanda/90">{v}</span>
                      ))}
                    </span>
                  ) : r.valor}
                </dd>
              </div>
            ))}
          </dl>
        )}

        <div className="mt-5 grid gap-4 sm:grid-cols-[200px_1fr]">
          <div className="space-y-2">
            <Label>Status</Label>
            <Select value={atual.status} onValueChange={(status) => atualizar({ status, ...(status !== 'descartado' ? { motivo_perda: null } : {}) })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(leadStatusConfig).map(([key, sc]) => (
                  <SelectItem key={key} value={key}>{sc.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {atual.status === 'descartado' && (
              <Select value={atual.motivo_perda ?? ''} onValueChange={(motivo_perda) => atualizar({ motivo_perda })}>
                <SelectTrigger><SelectValue placeholder="Motivo da perda…" /></SelectTrigger>
                <SelectContent>
                  {motivoPerdaOpcoes.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Label className="block pt-2">Temperatura</Label>
            <Select
              value={temperatura ?? 'sem'}
              onValueChange={(v) => atualizar({ respostas: comTemperatura(atual.respostas, v === 'sem' ? null : (v as Temperatura)) })}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="sem">Sem classificação</SelectItem>
                {TEMPERATURAS.map((t) => (
                  <SelectItem key={t} value={t}>{temperaturaConfig[t].emoji} {temperaturaConfig[t].label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Label htmlFor="lead-valor" className="block pt-2">Valor estimado (R$)</Label>
            <Input
              id="lead-valor"
              type="number"
              min="0"
              step="100"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              onBlur={() => {
                const novo = valor ? Number(valor) : null
                if (novo !== atual.valor_estimado) atualizar({ valor_estimado: novo })
              }}
            />
            <Label htmlFor="lead-proximo" className="block pt-2">Próximo contato</Label>
            <Input
              id="lead-proximo"
              type="date"
              value={atual.proximo_contato ?? ''}
              onChange={(e) => atualizar({ proximo_contato: e.target.value || null })}
            />
            <Label className="block pt-2">Negócio</Label>
            <Select value={atual.frente} onValueChange={(frente) => atualizar({ frente })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {frenteLeadOpcoes.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Label className="block pt-2">Origem</Label>
            <Select value={atual.origem} onValueChange={(origem) => atualizar({ origem })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {origemOpcoes.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="lead-obs">Anotações internas</Label>
            <Textarea
              id="lead-obs"
              rows={9}
              value={observacoes}
              onChange={(e) => { setObservacoes(e.target.value); setObsSalva(false) }}
              onBlur={salvarObservacoes}
              placeholder="Ex.: liguei dia 12, pediu proposta até sexta"
            />
            <div className="flex items-center justify-end gap-2">
              <span className="text-[11px] text-brand-lavanda/40">
                {obsAlterada ? 'Alterações não salvas' : obsSalva ? 'Salvo' : ''}
              </span>
              <Button size="sm" variant="outline" onClick={salvarObservacoes} disabled={!obsAlterada}>Salvar anotação</Button>
            </div>
          </div>
        </div>

        <LeadContatos lead={atual} atualizar={atualizar} onRegistrado={onContato} />

        {(atual.pagina || utm.length > 0) && (
          <p className="mt-4 text-[11px] text-brand-lavanda/40">
            {atual.pagina && <>Página: {atual.pagina}</>}
            {utm.length > 0 && <>{atual.pagina && ' · '}{utm.map(([k, v]) => `${ROTULO_UTM[k] ?? k}: ${v}`).join(' · ')}</>}
          </p>
        )}

        {erro && <p className="mt-3 text-xs text-brand-rosa">{erro}</p>}

        <div className="mt-6 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-4">
          <Button variant="ghost" size="sm" onClick={excluir} className="text-brand-rosa/70 hover:text-brand-rosa">
            <Trash2 className="h-3.5 w-3.5" /> {confirmarExclusao ? 'Clique de novo para excluir' : 'Excluir'}
          </Button>
          {atual.cliente_id ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" asChild>
                <Link href={`/clientes/${atual.cliente_id}`}><ExternalLink className="h-3.5 w-3.5" /> Ver cliente</Link>
              </Button>
              {!['convertido', 'descartado'].includes(atual.status) && (
                <Button size="sm" variant="violeta" asChild>
                  <Link href={`/propostas/nova?cliente=${atual.cliente_id}&lead=${atual.id}`}><FileText className="h-3.5 w-3.5" /> Criar proposta</Link>
                </Button>
              )}
            </div>
          ) : (
            <Button size="sm" variant="violeta" onClick={converterEmCliente} disabled={salvando}>
              <UserPlus className="h-3.5 w-3.5" /> {salvando ? 'Convertendo…' : 'Converter em cliente'}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

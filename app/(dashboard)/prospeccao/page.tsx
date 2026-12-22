'use client'

import { useEffect, useMemo, useState } from 'react'
import { Check, Copy, MessageCircle, Radar, Search } from 'lucide-react'
import { Header } from '@/components/layout/header'
import { PageHeader } from '@/components/layout/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { EstadoVazio } from '@/components/ui/estado-vazio'
import { createClient } from '@/lib/supabase/client'
import { cn, formatDate, formatRelative } from '@/lib/utils'

// Leads que os robôs do PC coletam (Google Maps) e abordam pelo WhatsApp.
// O robô espelha os bancos locais em prospeccao_leads; esta tela só lê.

type Campanha = 'catalogo' | 'sites'
type LeadProsp = {
  campanha: Campanha; lead_id: number; nome: string | null; cidade: string | null; uf: string | null
  nicho: string | null; categoria: string | null; telefone: string | null; site: string | null; tipo_site: string | null
  status: string; motivo: string | null; conta: string | null; resposta: string | null
  criado_em: string | null; enviado_em: string | null; respondeu_em: string | null; sincronizado_em: string
}

const CAMPANHAS: { key: Campanha; label: string }[] = [
  { key: 'catalogo', label: 'Catálogo Place' },
  { key: 'sites', label: 'Agência Slick' },
]

type Variante = 'default' | 'ativo' | 'inativo' | 'lead' | 'urgente' | 'pendente' | 'concluido' | 'outline'
const STATUS: Record<string, { label: string; variant: Variante }> = {
  pronto:        { label: 'Na fila',             variant: 'lead' },
  reservado:     { label: 'Na fila',             variant: 'lead' },
  novo:          { label: 'Avaliando',           variant: 'default' },
  enviado:       { label: 'Aguardando resposta', variant: 'default' },
  em_conversa:   { label: 'Em conversa',         variant: 'ativo' },
  respondeu:     { label: 'Respondeu',           variant: 'pendente' },
  sem_interesse: { label: 'Sem interesse',       variant: 'urgente' },
  finalizado:    { label: 'Follow-ups esgotados', variant: 'inativo' },
  ja_conversou:  { label: 'Já conversou',        variant: 'inativo' },
  descartado:    { label: 'Descartado',          variant: 'inativo' },
  invalido:      { label: 'Sem WhatsApp',        variant: 'inativo' },
  erro:          { label: 'Erro no envio',       variant: 'inativo' },
}
const FILTROS: { key: string; label: string; status: string[] }[] = [
  { key: 'fila', label: 'Na fila', status: ['pronto', 'reservado'] },
  { key: 'voce', label: 'Esperando você', status: ['respondeu', 'em_conversa'] },
  { key: 'enviado', label: 'Aguardando resposta', status: ['enviado'] },
  { key: 'sem', label: 'Sem interesse', status: ['sem_interesse'] },
  { key: 'desc', label: 'Descartados', status: ['descartado', 'invalido', 'erro', 'finalizado', 'ja_conversou'] },
  { key: 'todos', label: 'Todos', status: [] },
]

const RESPONDEU = ['respondeu', 'em_conversa', 'sem_interesse']
const SAIU = ['enviado', 'finalizado', ...RESPONDEU]
const diaLocal = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—')
const nichoLabel = (n: string | null) => (n ?? 'outros').replace(/_/g, ' ')

function top(itens: (string | null)[], n = 8) {
  const c = new Map<string, number>()
  for (const i of itens) c.set(i || '—', (c.get(i || '—') ?? 0) + 1)
  return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
}

// 5521977164458 → (21) 97716-4458
function formatarTelefone(t: string | null) {
  if (!t) return ''
  const d = t.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return t
}

function Telefone({ numero }: { numero: string | null }) {
  const [copiado, setCopiado] = useState(false)
  if (!numero) return <span className="text-brand-lavanda/30">—</span>
  const texto = formatarTelefone(numero)
  return (
    <button
      type="button"
      title="Copiar telefone"
      onClick={() => {
        navigator.clipboard.writeText(texto).then(() => {
          setCopiado(true)
          setTimeout(() => setCopiado(false), 1500)
        })
      }}
      className="group inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums text-brand-lavanda/80 hover:text-brand-lavanda"
    >
      <span className="select-all">{texto}</span>
      {copiado
        ? <Check className="h-3.5 w-3.5 text-brand-lima" />
        : <Copy className="h-3.5 w-3.5 text-brand-lavanda/30 group-hover:text-brand-lavanda/70" />}
    </button>
  )
}

function Kpi({ label, valor, sub, destaque }: { label: string; valor: string | number; sub?: string; destaque?: boolean }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-brand-lavanda/50">{label}</p>
        <p className={cn('mt-1 text-2xl font-bold', destaque ? 'text-brand-lima' : 'text-brand-lavanda')}>{valor}</p>
        {sub && <p className="mt-0.5 text-[11px] text-brand-lavanda/40">{sub}</p>}
      </CardContent>
    </Card>
  )
}

function Barras({ titulo, linhas }: { titulo: string; linhas: [string, number][] }) {
  const max = Math.max(1, ...linhas.map((l) => l[1]))
  return (
    <Card>
      <CardContent className="p-4">
        <p className="mb-3 text-sm font-medium text-brand-lavanda">{titulo}</p>
        {linhas.length === 0 ? <p className="text-xs text-brand-lavanda/40">Fila vazia.</p> : (
          <div className="space-y-2">
            {linhas.map(([k, v]) => (
              <div key={k} className="flex items-center gap-3 text-xs">
                <span className="w-32 shrink-0 truncate capitalize text-brand-lavanda/70">{k}</span>
                <div className="h-2 flex-1 rounded bg-white/[0.04]">
                  <div className="h-2 rounded bg-brand-violeta/70" style={{ width: `${(v / max) * 100}%` }} />
                </div>
                <span className="w-8 text-right tabular-nums text-brand-lavanda/60">{v}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export default function ProspeccaoPage() {
  const [leads, setLeads] = useState<LeadProsp[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [campanha, setCampanha] = useState<Campanha>('catalogo')
  const [filtro, setFiltro] = useState('fila')
  const [busca, setBusca] = useState('')

  useEffect(() => {
    (async () => {
      const db = createClient() as any
      const todos: LeadProsp[] = []
      // O Supabase devolve no máximo 1000 linhas por vez: busca em páginas.
      for (let de = 0; ; de += 1000) {
        const { data, error } = await db.from('prospeccao_leads').select('*')
          .order('lead_id', { ascending: false }).range(de, de + 999)
        if (error) {
          setErro(error.code === '42P01' ? 'Rode a migration 20261222000000_prospeccao_leads.sql no Supabase antes de usar.' : error.message)
          break
        }
        todos.push(...(data ?? []))
        if (!data || data.length < 1000) break
      }
      setLeads(todos)
      setLoading(false)
    })()
  }, [])

  const daCampanha = useMemo(() => leads.filter((l) => l.campanha === campanha), [leads, campanha])
  const n = (st: string[]) => daCampanha.filter((l) => st.includes(l.status)).length
  const hoje = diaLocal(new Date())
  const semana = diaLocal(new Date(Date.now() - 6 * 86_400_000))
  const enviadosDia = (l: LeadProsp) => (l.enviado_em ? diaLocal(new Date(l.enviado_em)) : '')
  const saiu = daCampanha.filter((l) => SAIU.includes(l.status) && l.enviado_em)
  const hojeN = saiu.filter((l) => enviadosDia(l) === hoje).length
  const semanaN = saiu.filter((l) => enviadosDia(l) >= semana).length
  const respostas = n(RESPONDEU)
  const fila = daCampanha.filter((l) => ['pronto', 'reservado'].includes(l.status))
  const ultimaSync = leads.reduce<string | null>((m, l) => (!m || l.sincronizado_em > m ? l.sincronizado_em : m), null)

  const f = FILTROS.find((x) => x.key === filtro)!
  const termo = busca.trim().toLowerCase()
  const visiveis = daCampanha
    .filter((l) => !f.status.length || f.status.includes(l.status))
    .filter((l) => !termo || [l.nome, l.cidade, l.nicho, l.categoria, l.telefone, l.resposta].some((v) => v?.toLowerCase().includes(termo)))
    .sort((a, b) => (b.respondeu_em ?? b.enviado_em ?? b.criado_em ?? '').localeCompare(a.respondeu_em ?? a.enviado_em ?? a.criado_em ?? ''))

  return (
    <div className="flex min-h-screen flex-col">
      <Header title="Prospecção" description="Leads coletados e abordados pelos robôs" />
      <main className="flex-1 p-4 md:p-6">
        <PageHeader
          title="Prospecção"
          description={loading ? 'Carregando…' : ultimaSync ? `Atualizado pelos robôs ${formatRelative(ultimaSync)}` : 'Os robôs ainda não mandaram dados'}
        >
          <div className="flex rounded-lg border border-white/[0.08] p-0.5">
            {CAMPANHAS.map((c) => (
              <button key={c.key} onClick={() => setCampanha(c.key)}
                className={cn('rounded-md px-3 py-1.5 text-sm transition-colors',
                  campanha === c.key ? 'bg-white/[0.08] text-brand-lavanda' : 'text-brand-lavanda/50 hover:text-brand-lavanda')}>
                {c.label}
              </button>
            ))}
          </div>
        </PageHeader>

        {erro && <p className="mb-4 text-sm text-brand-rosa">{erro}</p>}

        {!loading && !erro && leads.length === 0 ? (
          <Card><EstadoVazio icone={Radar} titulo="Nenhum lead sincronizado ainda"
            texto="O robô do PC manda os leads para cá a cada conferência (de hora em hora, 10h–20h) ou com python -m robo painel." /></Card>
        ) : (
          <>
            <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <Kpi label="Na fila para mandar" valor={fila.length} sub={`~${Math.max(0, Math.round(fila.length / (campanha === 'catalogo' ? 40 : 15)))} dia(s) de envio`} destaque />
              <Kpi label="Enviadas hoje" valor={hojeN} />
              <Kpi label="Enviadas em 7 dias" valor={semanaN} />
              <Kpi label="Responderam" valor={respostas} sub={`${pct(respostas, saiu.length)} de ${saiu.length} abordados`} />
              <Kpi label="Esperando você" valor={n(['respondeu', 'em_conversa'])} />
              <Kpi label="Total coletado" valor={daCampanha.length} sub={`${n(['descartado', 'invalido'])} descartados`} />
            </div>

            <div className="mb-5 grid grid-cols-1 gap-3 lg:grid-cols-2">
              <Barras titulo="Fila por nicho" linhas={top(fila.map((l) => nichoLabel(l.nicho)))} />
              <Barras titulo="Fila por cidade" linhas={top(fila.map((l) => l.cidade))} />
            </div>

            <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-wrap gap-1.5">
                {FILTROS.map((x) => (
                  <button key={x.key} onClick={() => setFiltro(x.key)}
                    className={cn('rounded-full border px-3 py-1 text-xs transition-colors',
                      filtro === x.key ? 'border-brand-violeta/60 bg-brand-violeta/15 text-brand-lavanda' : 'border-white/[0.08] text-brand-lavanda/50 hover:text-brand-lavanda')}>
                    {x.label} <span className="text-brand-lavanda/40">{x.status.length ? n(x.status) : daCampanha.length}</span>
                  </button>
                ))}
              </div>
              <div className="relative w-full md:max-w-xs">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-lavanda/40" />
                <Input className="pl-9" placeholder="Buscar nome, telefone, cidade, nicho..." value={busca} onChange={(e) => setBusca(e.target.value)} />
              </div>
            </div>

            <Card>
              <CardContent className="p-0">
                {loading ? <p className="py-16 text-center text-sm text-brand-lavanda/40">Carregando...</p> : visiveis.length === 0 ? (
                  <p className="py-16 text-center text-sm text-brand-lavanda/40">Nenhum lead nesse filtro.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-white/[0.06] text-left text-xs text-brand-lavanda/40">
                          <th className="px-4 py-2.5 font-normal">Empresa</th>
                          <th className="px-4 py-2.5 font-normal">Telefone</th>
                          <th className="px-4 py-2.5 font-normal">Cidade</th>
                          <th className="px-4 py-2.5 font-normal">Nicho</th>
                          <th className="px-4 py-2.5 font-normal">Situação</th>
                          <th className="px-4 py-2.5 font-normal">Enviado</th>
                          <th className="px-4 py-2.5 font-normal">Resposta</th>
                          <th className="px-4 py-2.5" />
                        </tr>
                      </thead>
                      <tbody>
                        {visiveis.slice(0, 300).map((l) => {
                          const st = STATUS[l.status] ?? { label: l.status, variant: 'default' as Variante }
                          return (
                            <tr key={`${l.campanha}-${l.lead_id}`} className="border-b border-white/[0.04] last:border-0 hover:bg-white/[0.02]">
                              <td className="max-w-[260px] px-4 py-2.5">
                                <p className="truncate text-brand-lavanda">{l.nome}</p>
                                <p className="truncate text-[11px] text-brand-lavanda/40">{l.categoria}{l.site ? ` · ${l.site.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}` : ''}</p>
                              </td>
                              <td className="px-4 py-2.5"><Telefone numero={l.telefone} /></td>
                              <td className="whitespace-nowrap px-4 py-2.5 text-brand-lavanda/70">{[l.cidade, l.uf].filter(Boolean).join(' - ') || '—'}</td>
                              <td className="whitespace-nowrap px-4 py-2.5 capitalize text-brand-lavanda/70">{nichoLabel(l.nicho)}</td>
                              <td className="whitespace-nowrap px-4 py-2.5">
                                <Badge variant={st.variant} title={l.motivo ?? undefined}>{st.label}</Badge>
                                {l.conta && SAIU.includes(l.status) && <span className="ml-1.5 text-[11px] text-brand-lavanda/40">nº{l.conta}</span>}
                              </td>
                              <td className="whitespace-nowrap px-4 py-2.5 text-brand-lavanda/50">{l.enviado_em ? formatDate(l.enviado_em, 'dd/MM HH:mm') : '—'}</td>
                              <td className="max-w-[280px] px-4 py-2.5">
                                <p className="truncate text-brand-lavanda/70" title={l.resposta ?? undefined}>{l.resposta || (l.status === 'descartado' ? l.motivo : '') || '—'}</p>
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                {l.telefone && (
                                  <a href={`https://wa.me/${l.telefone}`} target="_blank" rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-xs text-brand-lima/80 hover:text-brand-lima">
                                    <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                                  </a>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    {visiveis.length > 300 && <p className="px-4 py-3 text-xs text-brand-lavanda/40">Mostrando 300 de {visiveis.length}. Use a busca para achar os outros.</p>}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </div>
  )
}

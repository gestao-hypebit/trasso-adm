'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  Calendar, Check, CheckCircle2, Circle, Copy, ExternalLink, Megaphone, MessageCircle, Pencil, Phone, PlayCircle,
  Radar, Users, Inbox,
} from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cn, formatDate } from '@/lib/utils'

// Detalhe de uma tarefa: o que tem que ser feito (itens viram checklist que fica salvo na descrição),
// atalhos por item (WhatsApp, ligar, copiar telefone, abrir link) e atalhos pelo tipo da tarefa.

export type TarefaDetalhe = {
  id: string
  titulo: string
  descricao: string | null
  status: string
  prioridade: string
  data_vencimento: string | null
  projetos: { nome: string } | null
}

const RODAPE_ROBO = 'Gerada pela lista do dia (robô).'

const STATUS = [
  { key: 'a_fazer', label: 'A Fazer' },
  { key: 'em_andamento', label: 'Em Andamento' },
  { key: 'revisao', label: 'Revisão' },
  { key: 'concluida', label: 'Concluída' },
]

const PRIORIDADE: Record<string, { label: string; cls: string }> = {
  baixa: { label: 'Baixa', cls: 'bg-brand-lavanda/10 text-brand-lavanda/50' },
  media: { label: 'Média', cls: 'bg-brand-violeta/10 text-brand-violeta' },
  alta: { label: 'Alta', cls: 'bg-yellow-400/10 text-yellow-400' },
  urgente: { label: 'Urgente', cls: 'bg-brand-rosa/10 text-brand-rosa' },
}

type Linha = { tipo: 'item'; feito: boolean; texto: string; idx: number } | { tipo: 'texto'; texto: string; idx: number }

function parse(descricao: string | null): Linha[] {
  return (descricao ?? '').split('\n').map((l, idx) => {
    const t = l.trim()
    if (t.startsWith('•') || t.startsWith('- ')) return { tipo: 'item', feito: false, texto: t.replace(/^(•|-)\s*/, ''), idx }
    if (t.startsWith('✓')) return { tipo: 'item', feito: true, texto: t.replace(/^✓\s*/, ''), idx }
    return { tipo: 'texto', texto: t, idx }
  })
}

const WA = /(?:https?:\/\/)?wa\.me\/(\d{10,13})/
const FONE = /\((\d{2})\)\s?(\d{4,5})-(\d{4})/
const URL = /https?:\/\/[^\s)]+/

// Atalhos por item: WhatsApp, ligar/copiar telefone, abrir link.
function AtalhosItem({ texto }: { texto: string }) {
  const [copiado, setCopiado] = useState(false)
  const wa = texto.match(WA)?.[1]
  const fone = texto.match(FONE)
  const url = !wa ? texto.match(URL)?.[0] : undefined
  const digitos = wa ?? (fone ? `55${fone[1]}${fone[2]}${fone[3]}` : null)
  const legivel = fone ? fone[0] : digitos ? `(${digitos.slice(2, 4)}) ${digitos.slice(4, -4)}-${digitos.slice(-4)}` : null
  const btn = 'inline-flex items-center gap-1 rounded-md border border-white/[0.08] px-2 py-1 text-[11px] text-brand-lavanda/70 hover:border-white/[0.2] hover:text-brand-lavanda'
  return (
    <div className="flex flex-wrap gap-1.5">
      {digitos && (
        <a className={cn(btn, 'text-brand-lima/80 hover:text-brand-lima')} href={`https://wa.me/${digitos}`} target="_blank" rel="noreferrer">
          <MessageCircle className="h-3 w-3" /> WhatsApp
        </a>
      )}
      {digitos && (
        <a className={btn} href={`tel:+${digitos}`}><Phone className="h-3 w-3" /> Ligar</a>
      )}
      {legivel && (
        <button type="button" className={btn} onClick={() => navigator.clipboard.writeText(legivel).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 1500) })}>
          {copiado ? <Check className="h-3 w-3 text-brand-lima" /> : <Copy className="h-3 w-3" />} {legivel}
        </button>
      )}
      {url && (
        <a className={btn} href={url} target="_blank" rel="noreferrer"><ExternalLink className="h-3 w-3" /> Abrir link</a>
      )}
    </div>
  )
}

// Texto do item sem o link cru do WhatsApp (vira botão).
const limpar = (t: string) => t.replace(/\s*(?:https?:\/\/)?wa\.me\/\d+/g, '').replace(/\s*\((\d{2})\)\s?\d{4,5}-\d{4}\s*$/, '').trim()

// Atalhos pelo tipo da tarefa (pelo emoji/assunto do título).
function atalhosDaTarefa(titulo: string): { href: string; label: string; icon: typeof Radar }[] {
  const t = titulo.toLowerCase()
  const out: { href: string; label: string; icon: typeof Radar }[] = []
  if (/^(📅|✏️|⏳|🗓️|✅|🎨|🔜)/u.test(titulo) || /post|social|planejamento|publicar|aprova/.test(t))
    out.push({ href: '/social', label: 'Abrir Social media', icon: Megaphone })
  if (/^(🔥|📞|☎️|🎬)/u.test(titulo) || /lead|ligar|prospec|v[ií]deo/.test(t))
    out.push({ href: '/prospeccao', label: 'Abrir Prospecção', icon: Radar })
  if (/^🔥/u.test(titulo)) out.push({ href: '/leads', label: 'Abrir funil de Leads', icon: Inbox })
  if (/^🤝/u.test(titulo) || /cliente/.test(t)) out.push({ href: '/clientes', label: 'Abrir Clientes', icon: Users })
  return out
}

export function TarefaDetalheDialog({
  tarefa, onClose, onStatus, onDescricao, onEditar,
}: {
  tarefa: TarefaDetalhe | null
  onClose: () => void
  onStatus: (status: string) => Promise<void> | void
  onDescricao: (descricao: string) => Promise<void> | void
  onEditar: () => void
}) {
  if (!tarefa) return null
  const linhas = parse(tarefa.descricao)
  const itens = linhas.filter((l): l is Extract<Linha, { tipo: 'item' }> => l.tipo === 'item')
  const feitos = itens.filter((i) => i.feito).length
  const textos = linhas.filter((l) => l.tipo === 'texto' && l.texto && l.texto !== RODAPE_ROBO)
  const doRobo = (tarefa.descricao ?? '').includes(RODAPE_ROBO)
  const pri = PRIORIDADE[tarefa.prioridade]
  const atalhos = atalhosDaTarefa(tarefa.titulo)
  const concluida = tarefa.status === 'concluida'

  function alternar(idx: number) {
    const ls = (tarefa!.descricao ?? '').split('\n')
    const t = ls[idx].trim()
    ls[idx] = t.startsWith('✓') ? `• ${t.replace(/^✓\s*/, '')}` : `✓ ${t.replace(/^(•|-)\s*/, '')}`
    onDescricao(ls.join('\n'))
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">{tarefa.titulo}</DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              {pri && <span className={cn('rounded-md px-1.5 py-0.5 font-semibold', pri.cls)}>{pri.label}</span>}
              {tarefa.data_vencimento && (
                <span className="flex items-center gap-1 text-brand-lavanda/50"><Calendar className="h-3 w-3" /> {formatDate(tarefa.data_vencimento)}</span>
              )}
              {tarefa.projetos?.nome && <span className="text-brand-lavanda/50">· {tarefa.projetos.nome}</span>}
              {doRobo && <span className="text-brand-lavanda/40">· criada pela lista do dia</span>}
            </div>
          </DialogDescription>
        </DialogHeader>

        {/* Status */}
        <div className="flex flex-wrap gap-1.5">
          {STATUS.map((s) => (
            <button key={s.key} type="button" onClick={() => onStatus(s.key)}
              className={cn('rounded-full border px-3 py-1 text-xs transition-colors',
                tarefa.status === s.key ? 'border-brand-violeta/60 bg-brand-violeta/15 text-brand-lavanda' : 'border-white/[0.08] text-brand-lavanda/50 hover:text-brand-lavanda')}>
              {s.label}
            </button>
          ))}
        </div>

        {/* O que fazer */}
        <div className="space-y-3">
          {textos.map((l) => (
            <p key={l.idx} className="text-sm leading-relaxed text-brand-lavanda/80">{l.texto}</p>
          ))}

          {itens.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wide text-brand-lavanda/40">O que fazer</p>
                <p className="text-xs text-brand-lavanda/50">{feitos}/{itens.length} feitos</p>
              </div>
              <div className="mb-3 h-1.5 rounded bg-white/[0.05]">
                <div className="h-1.5 rounded bg-brand-lima/70 transition-all" style={{ width: `${(feitos / itens.length) * 100}%` }} />
              </div>
              <ul className="space-y-1.5">
                {itens.map((i) => (
                  <li key={i.idx} className={cn('rounded-lg border border-white/[0.06] p-2.5', i.feito && 'opacity-50')}>
                    <div className="flex items-start gap-2">
                      <button type="button" onClick={() => alternar(i.idx)} className="mt-0.5 shrink-0" title={i.feito ? 'Desmarcar' : 'Marcar como feito'}>
                        {i.feito ? <CheckCircle2 className="h-4 w-4 text-brand-lima" /> : <Circle className="h-4 w-4 text-brand-lavanda/30 hover:text-brand-lavanda/70" />}
                      </button>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <p className={cn('text-sm text-brand-lavanda/90', i.feito && 'line-through')}>{limpar(i.texto)}</p>
                        <AtalhosItem texto={i.texto} />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!tarefa.descricao?.trim() && <p className="text-sm text-brand-lavanda/40">Sem descrição. Use Editar para detalhar.</p>}
        </div>

        {/* Atalhos e ações */}
        <div className="flex flex-col gap-3 border-t border-white/[0.06] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {atalhos.map((a) => (
              <Button key={a.href} variant="outline" size="sm" asChild>
                <Link href={a.href}><a.icon className="h-3.5 w-3.5" /> {a.label}</Link>
              </Button>
            ))}
            <Button variant="ghost" size="sm" onClick={onEditar}><Pencil className="h-3.5 w-3.5" /> Editar</Button>
          </div>
          <div className="flex gap-2">
            {tarefa.status === 'a_fazer' && (
              <Button variant="outline" size="sm" onClick={() => onStatus('em_andamento')}><PlayCircle className="h-3.5 w-3.5" /> Começar</Button>
            )}
            {concluida ? (
              <Button variant="outline" size="sm" onClick={() => onStatus('a_fazer')}>Reabrir</Button>
            ) : (
              <Button size="sm" onClick={() => onStatus('concluida')}
                className={cn(itens.length > 0 && feitos === itens.length && 'ring-2 ring-brand-lima/50')}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Concluir tarefa
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

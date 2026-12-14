'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, ExternalLink, TrendingUp } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { hojeISO } from '@/lib/financeiro'
import { createClient } from '@/lib/supabase/client'
import { cn, formatCurrency, formatDate, toISODateLocal } from '@/lib/utils'

type Recebimento = {
  id: string
  descricao: string
  valor: number | string | null
  forma_pagamento: string | null
  asaas_payment_id: string | null
  updated_at: string
  cliente_id: string | null
  clientes: { nome: string } | null
  categorias_financeiras: { nome: string } | null
}

const formaLabel: Record<string, string> = {
  pix: 'PIX', transferencia: 'Transferência', boleto: 'Boleto',
  cartao_credito: 'Cartão crédito', cartao_debito: 'Cartão débito', dinheiro: 'Dinheiro', outro: 'Outro',
}

function deslocarDia(iso: string, dias: number) {
  const [y, m, d] = iso.split('-').map(Number)
  return toISODateLocal(new Date(y, m - 1, d + dias))
}

// O horário é o da última alteração do lançamento: para o que veio do Asaas ou
// foi marcado como recebido, é a hora em que o pagamento entrou no painel.
function hora(iso: string) {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

export function RecebidosDoDia({ aberto, onAbertoChange, atualizacao }: {
  aberto: boolean
  onAbertoChange: (aberto: boolean) => void
  // Muda quando o topo detecta pagamento novo: a lista de hoje se atualiza sozinha.
  atualizacao: string
}) {
  const hoje = hojeISO()
  const [dia, setDia] = useState(hoje)
  const [lista, setLista] = useState<Recebimento[] | null>(null)
  const [erro, setErro] = useState(false)
  const ultimaBusca = useRef(0)

  // Toda vez que abre, começa pelo dia de hoje.
  useEffect(() => { if (aberto) setDia(hojeISO()) }, [aberto])

  useEffect(() => {
    if (!aberto) return
    const busca = ++ultimaBusca.current
    setErro(false)
    ;(createClient() as any).from('lancamentos')
      .select('id, descricao, valor, forma_pagamento, asaas_payment_id, updated_at, cliente_id, clientes(nome), categorias_financeiras(nome)')
      .eq('tipo', 'receita').eq('status', 'recebido').eq('recebido_em', dia)
      .order('updated_at', { ascending: false })
      .then(({ data, error }: { data: Recebimento[] | null; error: unknown }) => {
        if (busca !== ultimaBusca.current) return
        if (error) { setErro(true); return }
        setLista(data ?? [])
      })
  }, [aberto, dia, atualizacao])

  const total = (lista ?? []).reduce((s, r) => s + Number(r.valor ?? 0), 0)
  const ehHoje = dia === hoje

  return (
    <Sheet open={aberto} onOpenChange={onAbertoChange}>
      <SheetContent className="max-w-md">
        <div className="border-b border-white/[0.08] px-5 pb-4 pt-5">
          <SheetTitle className="flex items-center gap-2 text-base font-semibold text-white">
            <TrendingUp className="h-4 w-4 text-brand-lima" />
            {ehHoje ? 'Recebido hoje' : 'Recebido no dia'}
          </SheetTitle>
          <SheetDescription className="sr-only">Pagamentos que entraram no dia escolhido</SheetDescription>

          <div className="mt-4 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setDia(deslocarDia(dia, -1))}
              className="rounded-lg p-1.5 text-brand-lavanda/70 transition-colors hover:bg-white/[0.06] hover:text-white"
              aria-label="Dia anterior"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-medium text-brand-lavanda">
              {ehHoje ? `Hoje, ${formatDate(dia, 'dd/MM')}` : formatDate(dia, "EEEE, dd/MM/yyyy")}
            </span>
            <button
              type="button"
              onClick={() => setDia(deslocarDia(dia, 1))}
              disabled={ehHoje}
              className="rounded-lg p-1.5 text-brand-lavanda/70 transition-colors hover:bg-white/[0.06] hover:text-white disabled:pointer-events-none disabled:opacity-30"
              aria-label="Próximo dia"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 rounded-xl bg-brand-lima/10 px-4 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-brand-lima/80">
              {lista ? `${lista.length} ${lista.length === 1 ? 'pagamento' : 'pagamentos'}` : 'Carregando...'}
            </div>
            <div className="text-2xl font-bold tabular-nums text-brand-lima">{formatCurrency(total)}</div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3">
          {erro ? (
            <p className="px-2 py-8 text-center text-sm text-brand-rosa">Não deu para carregar os pagamentos. Tente de novo.</p>
          ) : lista === null ? (
            <p className="px-2 py-8 text-center text-sm text-brand-lavanda/50">Carregando...</p>
          ) : lista.length === 0 ? (
            <p className="px-2 py-8 text-center text-sm text-brand-lavanda/50">Nenhum pagamento recebido neste dia.</p>
          ) : (
            <ul className="space-y-1">
              {lista.map((r) => {
                const quem = r.clientes?.nome ?? r.descricao
                const detalhes = [
                  r.clientes?.nome ? r.descricao : null,
                  r.forma_pagamento ? formaLabel[r.forma_pagamento] ?? r.forma_pagamento : null,
                  r.categorias_financeiras?.nome,
                ].filter(Boolean)
                return (
                  <li key={r.id} className="rounded-lg px-3 py-2.5 transition-colors hover:bg-white/[0.04]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {r.cliente_id ? (
                            <Link
                              href={`/clientes/${r.cliente_id}`}
                              onClick={() => onAbertoChange(false)}
                              className="truncate text-sm font-semibold text-white hover:underline"
                            >
                              {quem}
                            </Link>
                          ) : (
                            <span className="truncate text-sm font-semibold text-white">{quem}</span>
                          )}
                          {r.asaas_payment_id && (
                            <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-brand-lavanda/70">Asaas</span>
                          )}
                        </div>
                        {detalhes.length > 0 && (
                          <p className="mt-0.5 truncate text-xs text-brand-lavanda/60">{detalhes.join(' · ')}</p>
                        )}
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-sm font-bold tabular-nums text-brand-lima">{formatCurrency(Number(r.valor ?? 0))}</div>
                        <div className="text-[11px] tabular-nums text-brand-lavanda/50">{hora(r.updated_at)}</div>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <div className="border-t border-white/[0.08] px-5 py-3">
          <Link
            href="/financeiro/receitas"
            onClick={() => onAbertoChange(false)}
            className={cn('flex items-center justify-center gap-1.5 text-sm font-medium text-brand-lavanda/80 transition-colors hover:text-white')}
          >
            Ver todas as receitas <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </SheetContent>
    </Sheet>
  )
}

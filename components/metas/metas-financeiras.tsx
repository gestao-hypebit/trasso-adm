'use client'

import { useEffect, useState } from 'react'
import { Wallet } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { cn, formatCurrency } from '@/lib/utils'
import { fimMes, inicioMes, nomeMes, somarMeses } from '@/lib/metas/calculos'
import { FINANCEIRO_2027, type MetaFinanceira as Meta } from '@/lib/metas/plano-2027'

// Metas de receita, despesa e tráfego do mês. Partem do plano (lib/metas/plano-2027);
// a tabela metas_financeiras, quando existe, permite editar na tela.
// O realizado vem dos lançamentos e do gasto sincronizado do Meta Ads.

type Real = { receita: number; despesas: number; proLabore: number; trafego: number }

const PRO_LABORE_RE = /pr[oó].?labore|retirada/i
// Tráfego nunca passa desta fração da receita recebida no mês anterior.
const FRACAO_TRAFEGO = 0.12
const CAMPOS = [
  ['meta_receita', 'Receita'],
  ['teto_despesas', 'Teto despesas (com tráfego)'],
  ['teto_trafego', 'Teto tráfego'],
  ['pro_labore', 'Pró-labore'],
] as const

// O Supabase devolve no máximo 1000 linhas por consulta.
async function tudo<T>(consulta: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const linhas: T[] = []
  for (let de = 0; ; de += 1000) {
    const { data, error } = await consulta(de, de + 999)
    if (error) throw new Error(error.message)
    linhas.push(...(data ?? []))
    if ((data?.length ?? 0) < 1000) return linhas
  }
}

export function MetasFinanceiras({ mes }: { mes: string }) {
  const ano = mes.slice(0, 4)
  const [metas, setMetas] = useState<Meta[]>([])
  const [real, setReal] = useState<Record<string, Real>>({})
  const [ultimoGasto, setUltimoGasto] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [alterado, setAlterado] = useState(false)
  const [editavel, setEditavel] = useState(false)

  useEffect(() => {
    const db = createClient() as any
    const anterior = somarMeses(mes, -1)
    const de = inicioMes(anterior < `${ano}-01` ? anterior : `${ano}-01`)
    const ate = fimMes(`${ano}-12`)
    async function load() {
      try {
        setErro(null)
        const [m, lanc, ads] = await Promise.all([
          db.from('metas_financeiras').select('*').gte('competencia', `${ano}-01-01`).lte('competencia', ate).order('competencia'),
          tudo<{ tipo: string; status: string; valor: number; data: string; descricao: string }>((a, b) =>
            db.from('lancamentos').select('tipo,status,valor,data,descricao').gte('data', de).lte('data', ate).order('data').order('id').range(a, b)),
          tudo<{ data: string; spend: number }>((a, b) =>
            db.from('anuncio_metricas_diarias').select('data,spend').gte('data', de).lte('data', ate).order('data').order('ad_id').range(a, b)),
        ])
        // Sem a tabela (SQL ainda não rodado), mostra o plano só para leitura.
        const semTabela = m.error && ['PGRST205', '42P01'].includes(m.error.code)
        if (m.error && !semTabela) throw new Error(m.error.message)
        const r: Record<string, Real> = {}
        const doMes = (d: string) => (r[d.slice(0, 7)] ??= { receita: 0, despesas: 0, proLabore: 0, trafego: 0 })
        lanc.forEach((l) => {
          const x = doMes(l.data)
          if (l.tipo === 'receita' && l.status === 'recebido') x.receita += Number(l.valor)
          if (l.tipo === 'despesa' && l.status === 'pago') {
            if (PRO_LABORE_RE.test(l.descricao)) x.proLabore += Number(l.valor)
            else x.despesas += Number(l.valor)
          }
        })
        ads.forEach((a) => { doMes(a.data).trafego += Number(a.spend) })
        const porMes = new Map(FINANCEIRO_2027.filter((x) => x.competencia.startsWith(ano)).map((x) => [x.competencia, x]))
        ;((m.data ?? []) as Meta[]).forEach((x) => porMes.set(x.competencia, x))
        setMetas([...porMes.values()].sort((a, b) => a.competencia.localeCompare(b.competencia)))
        setEditavel(!semTabela)
        setReal(r)
        setUltimoGasto(ads.length ? ads[ads.length - 1].data : null)
        setAlterado(false)
      } catch (e) {
        setErro((e as Error).message)
      }
    }
    load()
  }, [mes, ano])

  const meta = metas.find((m) => m.competencia.startsWith(mes))
  const vazio: Real = { receita: 0, despesas: 0, proLabore: 0, trafego: 0 }
  const r = real[mes] ?? vazio
  const receitaAnterior = real[somarMeses(mes, -1)]?.receita ?? 0
  const liberado = meta && meta.receita_minima_anterior !== null && receitaAnterior >= Number(meta.receita_minima_anterior)
    ? Math.min(Number(meta.teto_trafego), receitaAnterior * FRACAO_TRAFEGO)
    : 0
  // O churn exigido para liberar é a meta de churn do mês anterior.
  const churnAnterior = metas.find((m) => m.competencia.startsWith(somarMeses(mes, -1)))?.churn_max ?? null

  function editar(competencia: string, campo: (typeof CAMPOS)[number][0], valor: string) {
    const novo = Number(valor) || 0
    setMetas((l) => l.map((m) => {
      if (m.competencia !== competencia) return m
      // O teto de despesas já inclui o tráfego: mudar o tráfego muda as despesas (e a sobra) junto.
      if (campo === 'teto_trafego') {
        const despesas = Number(m.teto_despesas) + novo - Number(m.teto_trafego)
        return { ...m, teto_trafego: novo, teto_despesas: Math.max(0, Math.round(despesas * 100) / 100) }
      }
      return { ...m, [campo]: novo }
    }))
    setAlterado(true)
  }

  async function salvar() {
    setSalvando(true)
    const db = createClient() as any
    const { error } = await db.from('metas_financeiras')
      .upsert(metas.map((m) => ({ ...m, updated_at: new Date().toISOString() })), { onConflict: 'competencia' })
    setSalvando(false)
    if (error) setErro(error.message)
    else setAlterado(false)
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Wallet className="h-4 w-4 text-brand-lavanda/40" /> Receita, despesas e tráfego · {nomeMes(mes)}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {erro && <p className="text-xs text-brand-rosa">{erro}</p>}
        {!meta ? (
          <p className="text-sm text-brand-lavanda/40 py-4 text-center">Sem metas financeiras para este mês.</p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Barra titulo="Receita recebida" valor={r.receita} alvo={Number(meta.meta_receita)} />
              <Barra titulo="Despesas (sem pró-labore)" valor={r.despesas} alvo={Number(meta.teto_despesas)} teto />
              <Barra titulo="Tráfego pago" valor={r.trafego} alvo={liberado} teto />
            </div>
            <p className="text-xs text-brand-lavanda/60">
              Pode investir em tráfego neste mês: <b className="text-brand-lavanda">{formatCurrency(liberado)}</b> (teto {formatCurrency(Number(meta.teto_trafego))}).
              {meta.receita_minima_anterior === null
                ? ' Mês sem tráfego.'
                : ` Exige ${formatCurrency(Number(meta.receita_minima_anterior))} recebidos no mês anterior (houve ${formatCurrency(receitaAnterior)}) e no máximo 12% disso.`}
              {meta.receita_minima_anterior !== null && churnAnterior !== null && ` Confira também se o churn do mês anterior ficou em até ${churnAnterior}%`}
              {meta.receita_minima_anterior !== null && meta.cac_max !== null && ` e o CAC em até ${formatCurrency(Number(meta.cac_max))}. Falhou um item, use metade; falharam dois, zero.`}
              {' '}Pró-labore pago: {formatCurrency(r.proLabore)} de {formatCurrency(Number(meta.pro_labore))}.
              {ultimoGasto && ` Gasto do Meta sincronizado até ${ultimoGasto.split('-').reverse().join('/')}.`}
            </p>
          </>
        )}

        {metas.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.06] text-xs text-brand-lavanda/50">
                  <th className="text-left font-medium py-2">Mês</th>
                  {CAMPOS.map(([c, label]) => <th key={c} className="text-right font-medium px-2 py-2">{label}</th>)}
                  <th className="text-right font-medium px-2 py-2">Sobra prevista</th>
                </tr>
              </thead>
              <tbody>
                {metas.map((m) => (
                  <tr key={m.competencia} className="border-b border-white/[0.04]">
                    <td className="py-1.5 text-brand-lavanda/70 whitespace-nowrap">{nomeMes(m.competencia.slice(0, 7), true)}</td>
                    {CAMPOS.map(([c]) => (
                      <td key={c} className="px-2 py-1.5 text-right">
                        <input type="number" min={0} value={Number(m[c])} readOnly={!editavel} onChange={(e) => editar(m.competencia, c, e.target.value)}
                          className="w-24 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-right text-brand-lavanda" />
                      </td>
                    ))}
                    <td className="px-2 py-1.5 text-right whitespace-nowrap text-brand-lavanda/70">
                      {formatCurrency(Number(m.meta_receita) - Number(m.teto_despesas) - Number(m.pro_labore))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {alterado && <Button size="sm" onClick={salvar} disabled={salvando}>{salvando ? 'Salvando...' : 'Salvar metas financeiras'}</Button>}
      </CardContent>
    </Card>
  )
}

function Barra({ titulo, valor, alvo, teto }: { titulo: string; valor: number; alvo: number; teto?: boolean }) {
  const pct = alvo > 0 ? valor / alvo : valor > 0 ? 1 : 0
  const estourou = teto && valor > alvo
  return (
    <div className="rounded-lg bg-white/[0.03] p-3">
      <p className="text-[11px] text-brand-lavanda/40">{titulo}</p>
      <p className={cn('text-lg font-bold', estourou ? 'text-brand-rosa' : 'text-brand-lavanda')}>
        {formatCurrency(valor)} <span className="text-xs font-normal text-brand-lavanda/40">/ {formatCurrency(alvo)}</span>
      </p>
      <div className="mt-2 h-2 rounded-full bg-white/[0.06]">
        <div className={cn('h-full rounded-full', estourou ? 'bg-brand-rosa' : 'bg-brand-lima')} style={{ width: `${Math.min(pct, 1) * 100}%` }} />
      </div>
    </div>
  )
}

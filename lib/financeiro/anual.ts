import { addMonthsISO } from '@/lib/utils'

// Plano anual vendido de uma vez: à vista ou em parcelas no cartão ("Parcela 3 de 12.
// Plano Essencial Anual — Catálogo Place"), quase sempre antecipadas.
//
// No caixa nada muda: cada parcela entra no mês em que o dinheiro caiu. No MRR, a
// venda vale 1/12 por mês durante 12 meses; senão os 12 pagamentos antecipados
// parecem uma mensalidade enorme e, dois meses depois, um cancelamento.

export const MESES_ANUAL = 12

export const ehAnual = (descricao: string | null | undefined) => /\banual\b/i.test(descricao ?? '')

// "Parcela 3 de 12" → { numero: 3, total: 12 }. Sem parcela = pagamento único.
export function parcelaDe(descricao: string | null | undefined) {
  const m = /parcela\s+(\d+)\s+de\s+(\d+)/i.exec(descricao ?? '')
  return m ? { numero: Number(m[1]), total: Number(m[2]) } : { numero: 1, total: 1 }
}

type Lancamento = {
  valor: number; data: string; status: string; descricao: string; cliente_id: string | null
  asaas_valor?: number | null
}

export type VendaAnual<T> = {
  clienteId: string | null
  inicio: string        // data do 1º lançamento da venda
  fim: string           // data em que o plano vence (inicio + 12 meses)
  mensal: number        // líquido por mês
  mensalBruto: number   // cobrado do cliente por mês
  paga: boolean         // já teve algum pagamento
  lancamentos: T[]
}

// Junta as parcelas em vendas. Número de parcela repetido, ou um ano depois da
// 1ª, é outra venda (renovação).
export function vendasAnuais<T extends Lancamento>(lancamentos: T[]): VendaAnual<T>[] {
  const abertas = new Map<string, { inicio: string; total: number; numeros: Set<number>; lancamentos: T[] }[]>()
  const anuais = lancamentos.filter((l) => l.status !== 'cancelado' && ehAnual(l.descricao)).sort((a, b) => a.data.localeCompare(b.data))
  for (const l of anuais) {
    const { numero, total } = parcelaDe(l.descricao)
    // Sem cliente ligado, a descrição (sem o número da parcela) identifica a venda.
    const chave = l.cliente_id ?? `d:${l.descricao.replace(/parcela\s+\d+\s+de\s+\d+/i, '').trim().toLowerCase()}`
    const doCliente = abertas.get(chave) ?? []
    abertas.set(chave, doCliente)
    const venda = doCliente.find((v) => v.total === total && !v.numeros.has(numero) && l.data < addMonthsISO(v.inicio, MESES_ANUAL))
    if (venda) {
      venda.numeros.add(numero)
      venda.lancamentos.push(l)
    } else {
      doCliente.push({ inicio: l.data, total, numeros: new Set([numero]), lancamentos: [l] })
    }
  }
  return [...abertas.values()].flat().map((v) => ({
    clienteId: v.lancamentos[0].cliente_id,
    inicio: v.inicio,
    fim: addMonthsISO(v.inicio, MESES_ANUAL),
    mensal: v.lancamentos.reduce((s, l) => s + Number(l.valor), 0) / MESES_ANUAL,
    mensalBruto: v.lancamentos.reduce((s, l) => s + Number(l.asaas_valor ?? l.valor), 0) / MESES_ANUAL,
    paga: v.lancamentos.some((l) => l.status === 'recebido'),
    lancamentos: v.lancamentos,
  }))
}

// Troca os lançamentos de cada venda anual por 12 mensalidades de 1/12 (só para
// calcular MRR e retenção: nada é gravado). Venda que ninguém pagou ainda conta só
// no mês em que começou, como uma mensalidade pendente.
export function distribuirAnuais<T extends Lancamento>(lancamentos: T[]): T[] {
  return [
    ...lancamentos.filter((l) => !ehAnual(l.descricao)),
    ...vendasAnuais(lancamentos).flatMap((v) => Array.from({ length: v.paga ? MESES_ANUAL : 1 }, (_, i) => ({
      ...v.lancamentos[0],
      data: addMonthsISO(v.inicio, i),
      valor: v.mensal,
      status: v.paga ? 'recebido' : 'pendente',
    }))),
  ]
}

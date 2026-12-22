import type { Frente, MetaMensal } from '@/lib/metas/calculos'

// Plano de 2027 (R$ 100 mil de faturamento), montado em 22/12/2026.
// Vale como padrão: o que for salvo no banco para o mês tem prioridade.

export type MetaFinanceira = {
  competencia: string
  meta_receita: number
  teto_despesas: number // sem pró-labore, já inclui o tráfego
  teto_trafego: number
  pro_labore: number
  receita_minima_anterior: number | null // gatilho do tráfego; nulo = não libera
  churn_max: number | null // % ao mês (Catálogo Place)
  cac_max: number | null
  lojas_fim: number | null
}

// mês, receita, despesas, tráfego, pró-labore, receita mínima, churn, CAC, lojas, novos CP, novos Slick
type Linha = [number, number, number, number, number, number | null, number, number | null, number, number, number]

const LINHAS: Linha[] = [
  [1, 4000, 1400, 0, 2300, null, 13, null, 48, 7, 1],
  [2, 5100, 1900, 450, 2300, 3800, 12, null, 51, 9, 1],
  [3, 7100, 2100, 500, 2300, 4600, 12, 137, 55, 10, 2],
  [4, 6950, 2350, 750, 2300, 6400, 11, 120, 59, 10, 1],
  [5, 6800, 2200, 600, 2300, 6250, 11, 120, 64, 11, 1],
  [6, 8950, 2500, 750, 2300, 6100, 10, 120, 69, 11, 2],
  [7, 9600, 2650, 900, 3000, 8000, 10, 120, 73, 11, 1],
  [8, 9200, 2650, 900, 3000, 8600, 10, 120, 77, 11, 2],
  [9, 10700, 3000, 900, 3000, 8300, 9, 120, 82, 12, 2],
  [10, 11750, 3250, 1050, 3000, 9600, 9, 120, 87, 12, 2],
  [11, 12050, 3250, 1050, 3000, 10600, 9, 120, 92, 13, 2],
  [12, 13000, 3150, 900, 3000, 10800, 9, 120, 94, 10, 2],
]

const competencia = (m: number) => `2027-${String(m).padStart(2, '0')}-01`

export const FINANCEIRO_2027: MetaFinanceira[] = LINHAS.map((l) => ({
  competencia: competencia(l[0]),
  meta_receita: l[1],
  teto_despesas: l[2],
  teto_trafego: l[3],
  pro_labore: l[4],
  receita_minima_anterior: l[5],
  churn_max: l[6],
  cac_max: l[7],
  lojas_fim: l[8],
}))

const NOVOS_2027: MetaMensal[] = LINHAS.flatMap((l) =>
  ([['catalogo_place', l[9]], ['trasso', l[10]], ['clubelly', 0]] as [Frente, number][]).map(([frente, meta_novos]) => ({
    id: `plano-${competencia(l[0])}-${frente}`,
    competencia: competencia(l[0]),
    frente,
    meta_novos,
    base_anterior: null,
  })),
)

// Completa as metas do banco com as do plano, sem sobrescrever o que já existe.
export function comPlano(doBanco: MetaMensal[], desde: string, ate: string): MetaMensal[] {
  const tem = new Set(doBanco.map((m) => `${m.competencia.slice(0, 7)}|${m.frente}`))
  const doPlano = NOVOS_2027.filter((m) =>
    m.competencia >= desde && m.competencia <= ate && !tem.has(`${m.competencia.slice(0, 7)}|${m.frente}`))
  return [...doBanco, ...doPlano]
}

import { describe, expect, it } from 'vitest'
import { distribuirAnuais, ehAnual, parcelaDe, vendasAnuais } from '@/lib/financeiro/anual'
import { calcularMrr, type LancamentoMrr } from '@/lib/mrr'
import { montarLinha, resumirRecorrencia, type Dados, type LancRec } from '@/lib/recorrencia'
import { addMonthsISO } from '@/lib/utils'
import type { AssinaturaAsaas } from '@/lib/asaas/rotulos'

const DESC = 'Plano Essencial Anual — Catálogo Place'

function parcelas(data: (i: number) => string, extra: Partial<LancRec> = {}): LancRec[] {
  return Array.from({ length: 12 }, (_, i) => ({
    valor: 50, asaas_valor: 58.25, data: data(i), status: 'recebido', descricao: `Parcela ${i + 1} de 12. ${DESC}`, cliente_id: 'p',
    clientes: { nome: 'p', whatsapp: null, telefone: null }, categorias_financeiras: { nome: 'Catálogo Place' },
    categoria_id: 'rec', asaas_payment_id: `pay${data(0)}${i}`, frente: 'catalogo_place', ...extra,
  }))
}
const antecipadas = parcelas(() => '2026-11-06')

const dados = (hoje: string, lancamentos: LancRec[], assinaturas: AssinaturaAsaas[] = []): Dados => ({
  clientes: [{
    id: 'p', nome: 'p', empresa: null, whatsapp: null, telefone: null, status: 'ativo', created_at: '2026-01-01', tipo: 'saas',
    asaas_customer_id: 'cus_p', produto: { nome: 'Catálogo Place' },
  }],
  lancamentos, recorrentes: ['rec'], assinaturas, asaasCarregado: true, hoje,
})
const sub = (extra: Partial<AssinaturaAsaas>): AssinaturaAsaas => ({
  id: 'sub_1', customerId: 'cus_p', customerNome: null, customerEmail: null, customerTelefone: null, valor: 49.9, ciclo: 'MONTHLY',
  proximoVencimento: '2027-01-10', proximaCobranca: '2027-01-10', vencidas: 0, cobrancasRecentes: [],
  formaPagamento: 'PIX', descricao: null, criadaEm: '2026-01-01', status: 'ACTIVE', jaPagou: true, ...extra,
})

describe('descrição', () => {
  it('reconhece o anual e a parcela', () => {
    expect(ehAnual(`Parcela 3 de 12. ${DESC}`)).toBe(true)
    expect(ehAnual('Mensalidade Catálogo Place')).toBe(false)
    expect(ehAnual(null)).toBe(false)
    expect(parcelaDe(`Parcela 3 de 12. ${DESC}`)).toEqual({ numero: 3, total: 12 })
    expect(parcelaDe(DESC)).toEqual({ numero: 1, total: 1 })
  })
})

describe('vendas anuais', () => {
  it('12 parcelas são uma venda; a renovação é outra', () => {
    const v = vendasAnuais([...antecipadas, ...parcelas(() => '2027-11-08')])
    expect(v.map((x) => [x.inicio, x.lancamentos.length])).toEqual([['2026-11-06', 12], ['2027-11-08', 12]])
    expect(v[0].mensal).toBe(50)
    expect(v[0].mensalBruto).toBeCloseTo(58.25)
  })

  it('à vista também é dividido por 12', () => {
    const avista = { ...antecipadas[0], descricao: DESC, valor: 600, asaas_valor: 699 }
    expect(vendasAnuais([avista])[0].mensal).toBe(50)
  })

  it('não paga conta só no mês em que começou; cancelada não conta', () => {
    expect(distribuirAnuais(parcelas((i) => addMonthsISO('2026-11-06', i), { status: 'pendente' }))).toHaveLength(1)
    expect(distribuirAnuais(parcelas(() => '2026-11-06', { status: 'cancelado' }))).toHaveLength(0)
  })
})

describe('MRR com plano anual', () => {
  it('antecipado ou não, vale o mesmo por mês', () => {
    const semAntecipar = parcelas((i) => addMonthsISO('2026-11-06', i))
    for (const l of [antecipadas, semAntecipar]) {
      for (const hoje of ['2026-11-10', '2026-12-10', '2027-05-10', '2027-10-10']) {
        expect(calcularMrr(l as LancamentoMrr[], hoje).mrr).toBeCloseTo(50)
      }
    }
  })

  it('não vira churn durante os 12 meses; sem renovar, vira depois', () => {
    expect(calcularMrr(antecipadas, '2027-02-10').mesPassado.churn).toBe(0)
    expect(calcularMrr(antecipadas, '2027-12-10').mesPassado.churn).toBe(1)
  })

  it('bruto pelo cobrado, líquido pelo recebido, pago e com data de renovação', () => {
    const r = montarLinha('catalogo_place', dados('2027-03-10', antecipadas))
    expect(r.mrrBruto).toBeCloseTo(58.25)
    expect(r.mrrLiquido).toBeCloseTo(50)
    expect(r.contagem.aguardando).toBe(0)
    expect(r.linhas[0]).toMatchObject({ ativo: true, pagoEsteMes: true, cancelada: false, anualAte: '2027-11-06' })
  })

  it('um mês de tolerância para renovar, depois sai', () => {
    expect(montarLinha('catalogo_place', dados('2027-11-20', antecipadas)).linhas[0]).toMatchObject({ ativo: true, pagoEsteMes: false })
    expect(montarLinha('catalogo_place', dados('2027-12-01', antecipadas)).linhas[0].ativo).toBe(false)
  })

  it('trocou a assinatura mensal (cancelada) pelo anual: continua ativo', () => {
    for (const removida of [true, false]) {
      const r = montarLinha('catalogo_place', dados('2027-03-10', antecipadas, [sub({ status: 'INACTIVE', removida })]))
      expect(r.linhas[0]).toMatchObject({ ativo: true, cancelada: false })
      expect(r.mrrBruto).toBeCloseTo(58.25)
    }
  })

  it('assinatura anual do Asaas não soma com o lançamento dela', () => {
    const avista = { ...antecipadas[0], descricao: DESC, valor: 600, asaas_valor: 699 }
    const r = montarLinha('catalogo_place', dados('2027-03-10', [avista], [sub({ ciclo: 'YEARLY', valor: 699 })]))
    expect(r.mrrBruto).toBeCloseTo(58.25)
    expect(r.mrrLiquido).toBeCloseTo(50)
  })

  it('conta como retido na safra', () => {
    const s = resumirRecorrencia(dados('2027-03-10', antecipadas)).safras.catalogo_place
    expect(s[0]).toMatchObject({ mes: '2026-11', clientes: 1, retencao: { 1: 1, 3: 1 } })
  })
})

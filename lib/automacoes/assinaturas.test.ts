import { beforeEach, describe, expect, it, vi } from 'vitest'

const asaas = vi.hoisted(() => ({ cobrancas: [] as any[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/asaas/api', () => ({
  asaasConfigurado: () => true,
  listarAssinaturas: async () => [],
  listarClientesAsaas: async () => [{ id: 'cus_a', name: 'Loja A' }],
  listarCobrancas: async () => asaas.cobrancas,
}))

import { acompanharAssinaturas } from '@/lib/automacoes/assinaturas'

// Banco em memória com o mínimo que a função usa.
function banco(registros: any[]) {
  const t: Record<string, any[]> = { asaas_assinaturas_registro: registros, clientes: [], lancamentos: [], metas_movimentacoes: [], notificacoes: [] }
  const from = (nome: string) => {
    const filtros: ((r: any) => boolean)[] = []
    let mudanca: any = null
    const q: any = {
      select: () => q, not: () => q,
      eq: (c: string, v: unknown) => (filtros.push((r) => r[c] === v), q),
      gte: (c: string, v: string) => (filtros.push((r) => r[c] >= v), q),
      lt: (c: string, v: string) => (filtros.push((r) => r[c] < v), q),
      update: (m: any) => ((mudanca = m), q),
      insert: async (x: any) => {
        if (nome === 'asaas_assinaturas_registro' && t[nome].some((r) => r.subscription_id === x.subscription_id)) return { error: { code: '23505' } }
        t[nome].push(...[x].flat())
        return { error: null }
      },
      upsert: async (xs: any[]) => {
        for (const x of xs) t[nome] = [...t[nome].filter((r) => r.subscription_id !== x.subscription_id), x]
        return { error: null }
      },
      then: (ok: any) => {
        const linhas = t[nome].filter((r) => filtros.every((f) => f(r)))
        if (mudanca) linhas.forEach((r) => Object.assign(r, mudanca))
        return Promise.resolve({ data: linhas.map((r) => ({ ...r })), error: null }).then(ok)
      },
    }
    return q
  }
  return { t, from }
}

const venda = (installment: string, dia: string, extra = {}) => Array.from({ length: 12 }, (_, i) => ({
  id: `${installment}-${i}`, customer: 'cus_a', subscription: null, installment, installmentNumber: i + 1, value: 58.25, status: 'CONFIRMED',
  dueDate: dia, dateCreated: dia, clientPaymentDate: dia, paymentDate: null, description: `Parcela ${i + 1} de 12. Plano Essencial Anual — Catálogo Place`, ...extra,
}))
const outro = { subscription_id: 'sub_x', customer_id: 'cus_x', novo_registrado: true, cancelamento_registrado: false }

describe('plano anual nas Metas', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-11T12:00:00Z'), toFake: ['Date'] })
    asaas.cobrancas = venda('inst1', '2026-12-10')
  })

  it('12 parcelas viram um cliente novo com 1/12, mesmo com execuções em paralelo', async () => {
    const db = banco([{ ...outro }])
    await Promise.all([acompanharAssinaturas(db), acompanharAssinaturas(db), acompanharAssinaturas(db)])
    await acompanharAssinaturas(db)
    expect(db.t.metas_movimentacoes).toHaveLength(1)
    expect(db.t.metas_movimentacoes[0]).toMatchObject({ tipo: 'novo', frente: 'catalogo_place', valor: 58.25, cliente_nome: 'Loja A', data: '2026-12-10' })
    expect(db.t.notificacoes).toHaveLength(1)
  })

  it('só conta depois de pago', async () => {
    const db = banco([{ ...outro }])
    asaas.cobrancas = venda('inst1', '2026-12-10', { status: 'PENDING' })
    await acompanharAssinaturas(db)
    expect(db.t.metas_movimentacoes).toHaveLength(0)
    asaas.cobrancas = venda('inst1', '2026-12-10')
    await acompanharAssinaturas(db)
    expect(db.t.metas_movimentacoes).toHaveLength(1)
  })

  it('venda antiga (já lançada à mão) e renovação não entram', async () => {
    const db = banco([{ ...outro }])
    asaas.cobrancas = venda('velha', '2026-11-06')
    await acompanharAssinaturas(db)
    asaas.cobrancas = venda('renovacao', '2026-12-10')
    await acompanharAssinaturas(db)
    expect(db.t.metas_movimentacoes).toHaveLength(0)
    expect(db.t.notificacoes).toHaveLength(0)
  })
})

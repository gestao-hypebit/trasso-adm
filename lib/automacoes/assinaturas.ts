import 'server-only'
import { asaasConfigurado, listarAssinaturas, listarClientesAsaas, listarCobrancas, type AsaasPayment } from '@/lib/asaas/api'
import { valorMensal } from '@/lib/asaas/rotulos'
import { proximoPasso, type MarcasRegistro } from '@/lib/automacoes/regras'
import { ehAnual, MESES_ANUAL, parcelaDe } from '@/lib/financeiro/anual'
import { ehLinhaSaas, linhaPelaDescricao } from '@/lib/financeiro/linhas'
import { artigoLinha, faturasDasLinhas, linhaDaAssinatura, linhaSemCliente, nomeLinha, type LinhaRec } from '@/lib/recorrencia'
import { addMonthsISO, formatCurrency, toISODateLocal } from '@/lib/utils'

// Acompanha as assinaturas do Asaas e, sem ninguém digitar nada:
//   - 1º pagamento de um SaaS (Catálogo, Clubelly) → "cliente novo" nas Metas;
//   - cancelamento depois de ter sido cliente → "cancelamento" nas Metas + aviso no sino;
//   - 1º pagamento de quem não tem cadastro → aviso para criar o cliente.
// Plano anual de SaaS (parcelado ou à vista) não é assinatura no Asaas, mas segue o
// mesmo caminho, com 1/12 do valor por mês. Renovação não conta como cliente novo.
// Roda no cron diário e logo depois dos avisos do Asaas (webhook). Pode rodar
// quantas vezes quiser: cada coisa é registrada uma vez só (asaas_assinaturas_registro).

// subscription_id guarda o id da assinatura ou, no anual, o do parcelamento/cobrança.
type Registro = MarcasRegistro & { subscription_id: string; customer_id: string }

// Anuais vendidos antes desta data já foram lançados à mão nas Metas.
const ANUAIS_DESDE = '2026-12-10'

type Item = {
  id: string; customer: string; descricao: string | null; mensal: number; criadaEm: string
  cancelada: boolean; cobrancas: string[]; primeiroPagamento: string | null; anual: boolean
}

const PAGO = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']
const pagoEm = (p: AsaasPayment) => (p.clientPaymentDate ?? p.paymentDate ?? p.dueDate).slice(0, 10)

// Vendas de plano anual entre as cobranças: as parcelas de um parcelamento ou uma
// cobrança única, sempre fora de assinatura.
function itensAnuais(cobrancas: AsaasPayment[]): Item[] {
  const vendas = new Map<string, AsaasPayment[]>()
  for (const p of cobrancas) {
    if (p.subscription || p.deleted || !ehAnual(p.description)) continue
    const id = p.installment ?? p.id
    vendas.set(id, [...(vendas.get(id) ?? []), p])
  }
  return [...vendas].map(([id, ps]) => ({
    id, customer: ps[0].customer, descricao: ps[0].description,
    mensal: Number(((Number(ps[0].value) * parcelaDe(ps[0].description).total) / MESES_ANUAL).toFixed(2)),
    criadaEm: (ps[0].dateCreated ?? ps[0].dueDate).slice(0, 10),
    cancelada: ps.every((p) => p.status === 'REFUNDED'),
    cobrancas: ps.map((p) => p.id),
    primeiroPagamento: ps.filter((p) => PAGO.includes(p.status)).map(pagoEm).sort()[0] ?? null,
    anual: true,
  }))
}

export type ResultadoAssinaturas = {
  acompanhadas: number
  novos: string[]
  cancelamentos: string[]
  semCadastro: string[]
  pulado?: string
}

export async function acompanharAssinaturas(supabase: any): Promise<ResultadoAssinaturas> {
  const resultado: ResultadoAssinaturas = { acompanhadas: 0, novos: [], cancelamentos: [], semCadastro: [] }
  if (!asaasConfigurado()) return { ...resultado, pulado: 'Asaas não configurado' }

  const { data: registros, error } = await supabase.from('asaas_assinaturas_registro').select('subscription_id, customer_id, novo_registrado, cancelamento_registrado')
  if (error) return { ...resultado, pulado: 'Rode a migration 20261024000000_automacoes.sql' }
  const porId = new Map<string, Registro>((registros ?? []).map((r: Registro) => [r.subscription_id, r]))
  const primeiraExecucao = porId.size === 0

  const hoje = toISODateLocal(new Date())
  const doisMesesAtras = addMonthsISO(hoje, -2)
  const [assinaturas, clientesAsaas, recentes, { data: clientes }, { data: lancs }] = await Promise.all([
    listarAssinaturas(),
    listarClientesAsaas(),
    listarCobrancas(doisMesesAtras),
    supabase.from('clientes').select('id, nome, tipo, asaas_customer_id, produto:produtos(nome)').not('asaas_customer_id', 'is', null),
    supabase.from('lancamentos').select('frente, asaas_payment_id').not('asaas_payment_id', 'is', null),
  ])
  const faturas = faturasDasLinhas(lancs ?? [])
  const clientePorCustomer = new Map<string, { id: string; nome: string; tipo: string; produto: { nome: string } | null }>(
    (clientes ?? []).map((c: any) => [c.asaas_customer_id, c]))
  const nomeAsaas = new Map(clientesAsaas.map((c) => [c.id, c.name]))

  // Cobranças recentes de cada assinatura e a data do 1º pagamento entre elas.
  const cobrancasDa = new Map<string, string[]>()
  const primeiroPagamento = new Map<string, string>()
  for (const p of recentes) {
    if (!p.subscription || p.deleted) continue
    cobrancasDa.set(p.subscription, [...(cobrancasDa.get(p.subscription) ?? []), p.id])
    if (!PAGO.includes(p.status)) continue
    const quando = pagoEm(p)
    const atual = primeiroPagamento.get(p.subscription)
    if (!atual || quando < atual) primeiroPagamento.set(p.subscription, quando)
  }

  const avisos: { titulo: string; mensagem: string; tipo: string; link: string }[] = []
  const gravar: Record<string, unknown>[] = []

  const itens: Item[] = [
    ...assinaturas.map((s) => ({
      id: s.id, customer: s.customer, descricao: s.description, mensal: valorMensal({ valor: Number(s.value), ciclo: s.cycle }),
      criadaEm: s.dateCreated.slice(0, 10), cancelada: !!s.deleted || s.status !== 'ACTIVE',
      cobrancas: cobrancasDa.get(s.id) ?? [], primeiroPagamento: primeiroPagamento.get(s.id) ?? null, anual: false,
    })),
    ...itensAnuais(recentes),
  ]

  for (const s of itens) {
    const cliente = clientePorCustomer.get(s.customer) ?? null
    const resumo = { cobrancasRecentes: s.cobrancas, descricao: s.descricao }
    const linha: LinhaRec = cliente ? linhaDaAssinatura(resumo, cliente, faturas) : linhaSemCliente(resumo)
    // Anual só interessa se for de um SaaS (contrato anual de serviço fica de fora).
    if (s.anual && (!ehLinhaSaas(linha) || (!cliente && !linhaPelaDescricao(s.descricao)))) continue
    const nome = (cliente?.nome ?? nomeAsaas.get(s.customer) ?? 'Cliente do Asaas').trim()
    const mensal = s.mensal
    const anterior = porId.get(s.id) ?? null
    const passo = proximoPasso(anterior, {
      pagou: !!s.primeiroPagamento,
      cancelada: s.cancelada,
      criadaEm: s.criadaEm,
    }, { primeiraExecucao, antigaAntesDe: s.anual && ANUAIS_DESDE > doisMesesAtras ? ANUAIS_DESDE : doisMesesAtras })
    resultado.acompanhadas++

    const rotulo = `${nome} (${nomeLinha[linha]}, ${formatCurrency(mensal)}/mês)`
    const linhaRegistro = {
      subscription_id: s.id, customer_id: s.customer, linha, nome, valor: mensal,
      primeiro_pagamento: s.primeiroPagamento, ...passo.registro, updated_at: new Date().toISOString(),
    }
    // Os avisos do Asaas chegam juntos e esta função pode rodar em paralelo: só quem
    // marcar o registro primeiro lança nas Metas e avisa.
    if (passo.novo && !(await reservarNovo(supabase, linhaRegistro, !!anterior))) continue
    // O cliente já tinha comprado um anual antes: é renovação, não cliente novo.
    const renovacao = s.anual && [...porId.values()].some((r) => r.customer_id === s.customer && r.subscription_id !== s.id
      && !r.subscription_id.startsWith('sub_') && r.novo_registrado)
    if (passo.novo && !renovacao) {
      if (!cliente) {
        resultado.semCadastro.push(nome)
        avisos.push({
          titulo: `${nome} pagou a 1ª fatura e não tem cadastro`,
          mensagem: s.anual
            ? `Plano anual ${artigoLinha(linha)} ${nomeLinha[linha]} (${formatCurrency(mensal)}/mês). Cadastre o cliente com o mesmo e-mail ou CPF do Asaas e clique em "Sincronizar agora".`
            : `Assinatura ${artigoLinha(linha)} ${nomeLinha[linha]} de ${formatCurrency(mensal)}/mês. Crie o cliente com os dados do Asaas na lista "Só no Asaas".`,
          tipo: 'alerta',
          link: s.anual ? '/catalogo/asaas' : `/financeiro/mrr?aba=${abaDaLinha(linha)}`,
        })
      } else {
        resultado.novos.push(rotulo)
        avisos.push({
          titulo: `Novo assinante: ${nome}`,
          mensagem: ehLinhaSaas(linha)
            ? `${nomeLinha[linha]} · ${formatCurrency(mensal)}/mês. Já entrou nas Metas: complete o canal de aquisição.`
            : `${nomeLinha[linha]} · ${formatCurrency(mensal)}/mês.`,
          tipo: 'sucesso',
          link: ehLinhaSaas(linha) ? '/metas' : `/financeiro/mrr?aba=${abaDaLinha(linha)}`,
        })
      }
      if (ehLinhaSaas(linha)) await registrarMovimentacao(supabase, 'novo', s.id, nome, linha, mensal, s.primeiroPagamento!)
    }
    if (passo.cancelamento) {
      resultado.cancelamentos.push(rotulo)
      avisos.push({
        titulo: `Assinatura cancelada: ${nome}`,
        mensagem: `${nomeLinha[linha]} · ${formatCurrency(mensal)}/mês.${ehLinhaSaas(linha) ? ' Registrado nas Metas: anote o motivo.' : ''} Ainda dá tempo de tentar reter.`,
        tipo: 'alerta',
        link: ehLinhaSaas(linha) ? '/metas' : `/financeiro/mrr?aba=${abaDaLinha(linha)}`,
      })
      if (ehLinhaSaas(linha)) await registrarMovimentacao(supabase, 'cancelamento', s.id, nome, linha, mensal, hoje)
    }

    const mudou = !anterior
      || anterior.novo_registrado !== passo.registro.novo_registrado
      || anterior.cancelamento_registrado !== passo.registro.cancelamento_registrado
    if (mudou) {
      gravar.push({
        ...linhaRegistro,
        ...(passo.cancelamento || (passo.registro.cancelamento_registrado && !anterior?.cancelamento_registrado) ? { cancelado_em: new Date().toISOString() } : {}),
      })
    }
  }

  if (gravar.length) {
    const { error: e } = await supabase.from('asaas_assinaturas_registro').upsert(gravar)
    if (e) throw e
  }
  if (avisos.length) await supabase.from('notificacoes').insert(avisos.map((a) => ({ ...a, usuario_id: null })))
  return resultado
}

// Marca "novo_registrado" de forma atômica. Falso = outra execução já marcou.
async function reservarNovo(supabase: any, registro: Record<string, unknown>, existe: boolean): Promise<boolean> {
  const tabela = supabase.from('asaas_assinaturas_registro')
  if (!existe) {
    const { error } = await tabela.insert(registro)
    if (error && error.code !== '23505') throw error
    return !error
  }
  const { data, error } = await tabela.update(registro).eq('subscription_id', registro.subscription_id).eq('novo_registrado', false).select('subscription_id')
  if (error) throw error
  return (data ?? []).length > 0
}

const abaDaLinha = (l: LinhaRec) => ({ catalogo_place: 'catalogo', clubelly: 'clubelly', agencia: 'servicos' })[l]

// Lança nas Metas, a não ser que já tenha sido lançado à mão (mesmo cliente,
// frente e tipo no mesmo mês) ou por esta mesma assinatura.
async function registrarMovimentacao(
  supabase: any, tipo: 'novo' | 'cancelamento', subscriptionId: string, nome: string, frente: string, valor: number, data: string,
) {
  const mes = data.slice(0, 7)
  const { data: existentes } = await supabase.from('metas_movimentacoes')
    .select('id, cliente_nome, asaas_subscription_id')
    .eq('tipo', tipo).eq('frente', frente)
    .gte('data', `${mes}-01`).lt('data', addMonthsISO(`${mes}-01`, 1))
  const mesmoNome = (n: string) => n.trim().toLowerCase() === nome.toLowerCase()
  if ((existentes ?? []).some((m: { cliente_nome: string; asaas_subscription_id: string | null }) =>
    m.asaas_subscription_id === subscriptionId || mesmoNome(m.cliente_nome))) return
  await supabase.from('metas_movimentacoes').insert({
    data, cliente_nome: nome, frente, tipo, canal: null, valor,
    observacoes: 'Registrado automaticamente pelo Asaas.',
    origem: 'asaas', asaas_subscription_id: subscriptionId,
  })
}

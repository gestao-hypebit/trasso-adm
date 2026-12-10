// Receita recorrente (MRR) de cada linha de receita: Catálogo Place, Clubelly e Serviços.
//
// Fonte do valor de cada cliente:
//   - tem assinatura da linha no Asaas → valor cobrado (bruto), convertido para
//     mensal; cancelou no Asaas = saiu;
//   - senão → mensalidades lançadas no financeiro (categorias marcadas como
//     recorrentes), como sempre foi;
//   - plano anual (parcelado ou à vista, não é assinatura no Asaas) → 1/12 do valor
//     cobrado, durante 12 meses.
// O MRR líquido vem sempre dos lançamentos (o que cai na conta, sem taxas).

import { calcularMrr, type LancamentoMrr } from '@/lib/mrr'
import { diasEntre } from '@/lib/financeiro'
import { distribuirAnuais, vendasAnuais } from '@/lib/financeiro/anual'
import { formatCurrency } from '@/lib/utils'
import { safras, type Safra } from '@/lib/saas/metricas'
import { cicloLabel, valorMensal, type AssinaturaAsaas } from '@/lib/asaas/rotulos'
import { ehLinhaSaas, linhaDoProduto, linhaPelaDescricao, temSaas, LINHAS_SAAS, type LinhaSaas } from '@/lib/financeiro/linhas'

export type LinhaRec = LinhaSaas | 'agencia'

// Ordem em que as linhas aparecem nas telas.
export const LINHAS_REC: LinhaRec[] = [...LINHAS_SAAS, 'agencia']

export const nomeLinha: Record<LinhaRec, string> = { catalogo_place: 'Catálogo Place', clubelly: 'Clubelly', agencia: 'Serviços' }

// "do Catálogo Place", "da Clubelly", "de Serviços".
export const artigoLinha = (l: LinhaRec) => ({ catalogo_place: 'do', clubelly: 'da', agencia: 'de' })[l]

export type ClienteRec = {
  id: string; nome: string; empresa: string | null; whatsapp: string | null; telefone: string | null
  status: string; created_at: string; tipo: string; asaas_customer_id?: string | null
  produto?: { nome: string } | null
}

// Qual SaaS o cliente assina pelo cadastro (nulo = cliente só da agência).
export const saasDoCliente = (c: Pick<ClienteRec, 'tipo' | 'produto'>): LinhaSaas | null => (temSaas(c.tipo) ? linhaDoProduto(c.produto?.nome) : null)

export type LancRec = LancamentoMrr & { categoria_id: string | null; asaas_payment_id?: string | null; asaas_valor?: number | null; frente: string }

export type Assinante = {
  chave: string
  clienteId: string | null
  nome: string
  empresa: string | null
  whatsapp: string | null
  mensalidade: number
  // O que cai na conta por mês: a última mensalidade lançada (já sem a taxa do
  // Asaas). Sem lançamento ainda (ex.: 1ª fatura não venceu) = a mensalidade.
  liquido: number
  desde: string | null
  mesesPagos: number
  pagoEsteMes: boolean
  ativo: boolean
  atraso: number
  diasAtraso: number
  status: string | null
  asaasCustomerId: string | null
  assinaturas: AssinaturaAsaas[]
  // Quais dessas assinaturas são desta linha (o cliente pode ter da outra também).
  idsDaLinha: string[]
  // De onde vêm a mensalidade e a situação: assinatura do Asaas ou lançamentos do financeiro.
  fonte: 'asaas' | 'financeiro'
  // Lançamentos desta linha no financeiro (usado quando o cliente não está no Asaas).
  historico: { data: string; valor: number; status: string; descricao: string }[]
  // Assinatura do Asaas sem cliente do sistema ligado a ela.
  soNoAsaas: boolean
  // Assinatura desta linha cancelada no Asaas (nenhuma ativa) depois de ter tido pagamento.
  cancelada: boolean
  pagamentos: number
  primeiroPagamento: string | null
  ultimoPagamento: string | null
  // Cancelada: quanto ela representava por mês (o que saiu do MRR).
  valorCancelado: number
  // Plano anual pago em vigor: até quando vale (nulo = não tem).
  anualAte: string | null
}

export type AbaLista = 'ativos' | 'aguardando' | 'atraso' | 'canceladas' | 'sem_mensalidade' | 'so_asaas' | 'todos'

export type Dados = {
  clientes: ClienteRec[]
  lancamentos: LancRec[]
  recorrentes: string[]
  assinaturas: AssinaturaAsaas[]
  asaasCarregado: boolean
  hoje: string
}

export const ativa = (s: AssinaturaAsaas) => s.status === 'ACTIVE'

// Linha de uma assinatura do Asaas:
//   - cliente do tipo "saas" (só tem SaaS): o produto do cadastro;
//   - senão, a linha da maioria dos lançamentos ligados às faturas dela no financeiro
//     (inclusive Serviços: vale mais que a descrição, que pode ter sido copiada;
//     uma fatura lançada na linha errada não arrasta a assinatura);
//   - senão, a descrição ("Catálogo" ou "Clubelly");
//   - senão, Serviços.
export function linhaDaAssinatura(
  s: Pick<AssinaturaAsaas, 'cobrancasRecentes' | 'descricao'>,
  cliente: Pick<ClienteRec, 'tipo' | 'produto'>,
  faturas: Map<string, LinhaRec>,
): LinhaRec {
  if (cliente.tipo === 'saas') return saasDoCliente(cliente)!
  const votos = new Map<LinhaRec, number>()
  for (const id of s.cobrancasRecentes) {
    const l = faturas.get(id)
    if (l) votos.set(l, (votos.get(l) ?? 0) + 1)
  }
  const pelaFatura = [...votos].sort((a, b) => b[1] - a[1])[0]?.[0]
  return pelaFatura ?? linhaPelaDescricao(s.descricao) ?? 'agencia'
}

// Assinatura sem cliente ligado: só dá para ir pela descrição. Na dúvida, Catálogo
// (onde está a maioria), para aparecer numa lista e você ligar ao cliente certo.
export const linhaSemCliente = (s: Pick<AssinaturaAsaas, 'descricao'>): LinhaSaas => linhaPelaDescricao(s.descricao) ?? 'catalogo_place'

// Fatura do Asaas → linha do lançamento ligado a ela.
export const faturasDasLinhas = (lancamentos: Pick<LancRec, 'frente' | 'asaas_payment_id'>[]) =>
  new Map(lancamentos
    .filter((l) => (ehLinhaSaas(l.frente) || l.frente === 'agencia') && l.asaas_payment_id)
    .map((l) => [l.asaas_payment_id!, l.frente as LinhaRec]))

// Assinaturas do Asaas de clientes que não estão ligados a ninguém no sistema
// (as removidas ficam de fora: não há o que ligar).
export function assinaturasSemCliente(dados: Dados) {
  const ligados = new Set(dados.clientes.map((c) => c.asaas_customer_id).filter(Boolean))
  return dados.assinaturas.filter((s) => !s.removida && !ligados.has(s.customerId))
}

export function montarLinha(linha: LinhaRec, dados: Dados) {
  const { clientes, assinaturas, asaasCarregado, hoje } = dados
  const daLinha = dados.lancamentos.filter((l) => l.frente === linha)
  const recorrente = (l: LancRec) => !!l.categoria_id && dados.recorrentes.includes(l.categoria_id)
  const mensalidades = daLinha.filter(recorrente)
  const mrr = calcularMrr(mensalidades, hoje)
  const ehSaas = linha !== 'agencia'
  const faturas = faturasDasLinhas(dados.lancamentos)

  // Assinaturas do cliente: as desta linha primeiro, ativas antes das canceladas.
  const assinaturasDo = (c: ClienteRec) => {
    if (!c.asaas_customer_id) return { todas: [] as AssinaturaAsaas[], daLinha: [] as AssinaturaAsaas[] }
    const ehDaLinha = (s: AssinaturaAsaas) => linhaDaAssinatura(s, c, faturas) === linha
    const peso = (s: AssinaturaAsaas) => Number(ehDaLinha(s)) * 2 + Number(ativa(s))
    const todas = assinaturas.filter((s) => s.customerId === c.asaas_customer_id).sort((a, b) => peso(b) - peso(a))
    return { todas, daLinha: todas.filter(ehDaLinha) }
  }

  // Quem aparece na lista desta linha.
  //   SaaS (Catálogo, Clubelly): todo cliente cadastrado com esse produto (sem
  //             mensalidade = cancelou ou falta lançar) + quem tem lançamento da
  //             linha mesmo cadastrado de outro jeito.
  //   Serviços: só quem tem (ou teve) mensalidade de serviço ou assinatura de serviço;
  //             cliente só de projeto não entra.
  const comLancamento = new Set((ehSaas ? daLinha : mensalidades).map((l) => l.cliente_id).filter(Boolean))
  const base = clientes.filter((c) => {
    if (comLancamento.has(c.id)) return true
    if (ehSaas) return saasDoCliente(c) === linha
    return c.tipo !== 'saas' && assinaturasDo(c).daLinha.length > 0
  })

  // Em atraso: nos SaaS, qualquer receita vencida; em Serviços, só mensalidades
  // (parcela de projeto atrasada não é inadimplência de assinatura).
  const paraAtraso = ehSaas ? daLinha : mensalidades
  const atrasoPorCliente = new Map<string, { valor: number; maisAntigo: string }>()
  for (const l of paraAtraso) {
    if (!l.cliente_id || l.status !== 'pendente' || l.data >= hoje) continue
    const a = atrasoPorCliente.get(l.cliente_id) ?? { valor: 0, maisAntigo: l.data }
    a.valor += Number(l.valor)
    if (l.data < a.maisAntigo) a.maisAntigo = l.data
    atrasoPorCliente.set(l.cliente_id, a)
  }
  const historicoPorCliente = new Map<string, Assinante['historico']>()
  for (const l of daLinha) {
    if (!l.cliente_id) continue
    historicoPorCliente.set(l.cliente_id, [...(historicoPorCliente.get(l.cliente_id) ?? []), { data: l.data, valor: Number(l.valor), status: l.status, descricao: l.descricao }])
  }
  const historico = (id: string) => (historicoPorCliente.get(id) ?? []).sort((a, b) => b.data.localeCompare(a.data)).slice(0, 24)
  const pagos = (id: string) => (historicoPorCliente.get(id) ?? []).filter((h) => h.status === 'recebido')

  // Faturas do Asaas recebidas no mês atual. Contam como "pago este mês" para quem é
  // cobrado por assinatura, mesmo que o lançamento esteja numa categoria não recorrente
  // (ex.: Social Media).
  const mesAtual = hoje.slice(0, 7)
  const faturasPagasMes = new Set(daLinha
    .filter((l) => l.status === 'recebido' && l.asaas_payment_id && l.data.slice(0, 7) === mesAtual)
    .map((l) => l.asaas_payment_id!))

  // Quem segue pagando por fora do Asaas: mensalidade recebida neste mês ou no
  // anterior num lançamento sem fatura do Asaas ligada.
  const [ano, mes] = hoje.split('-').map(Number)
  const ant = new Date(ano, mes - 2, 1)
  const mesAnterior = `${ant.getFullYear()}-${String(ant.getMonth() + 1).padStart(2, '0')}`
  const pagandoPorFora = new Set(daLinha
    .filter((l) => l.cliente_id && l.status === 'recebido' && !l.asaas_payment_id && [mesAtual, mesAnterior].includes(l.data.slice(0, 7)))
    .map((l) => l.cliente_id!))

  // Plano anual pago que cobre este mês ou terminou no mês passado (a mesma
  // tolerância das mensalidades: dá um mês para renovar).
  const anuaisPorCliente = new Map<string, { bruto: number; liquido: number; ate: string }>()
  const anuaisPagos = vendasAnuais(mensalidades).filter((v) => v.paga && v.clienteId)
  for (const mesRef of [mesAtual, mesAnterior]) {
    const cobertos = new Set(anuaisPorCliente.keys())
    for (const v of anuaisPagos) {
      if (cobertos.has(v.clienteId!) || v.inicio.slice(0, 7) > mesRef || v.fim.slice(0, 7) <= mesRef) continue
      const a = anuaisPorCliente.get(v.clienteId!) ?? { bruto: 0, liquido: 0, ate: v.fim }
      anuaisPorCliente.set(v.clienteId!, { bruto: a.bruto + v.mensalBruto, liquido: a.liquido + v.mensal, ate: v.fim > a.ate ? v.fim : a.ate })
    }
  }

  const ativosPorChave = new Map(mrr.ativos.map((a) => [a.chave, a]))
  const linhas: Assinante[] = base.map((c) => {
    const a = ativosPorChave.get(c.id)
    const subs = assinaturasDo(c)
    // As removidas não decidem a fonte: o cliente pode ter saído do Asaas e seguir pagando por fora.
    const peloAsaas = asaasCarregado && subs.daLinha.some((s) => !s.removida)
    const ativas = subs.daLinha.filter(ativa)
    const pagamentos = pagos(c.id)
    // Assinatura anual do Asaas já conta pela própria assinatura.
    const anual = ativas.some((s) => s.ciclo === 'YEARLY') ? undefined : anuaisPorCliente.get(c.id)
    // Cancelou no Asaas depois de ter pago e não está pagando por fora: saiu, mesmo
    // que ainda tenha fatura recente do Asaas lançada no financeiro.
    const semAssinaturaAtiva = asaasCarregado && subs.daLinha.length > 0 && ativas.length === 0 && !pagandoPorFora.has(c.id) && !anual
    const cancelada = semAssinaturaAtiva && pagamentos.length > 0
    // Assinatura cancelada não é inadimplência: fatura pendente que sobrou no
    // financeiro depois do cancelamento não conta como atraso.
    const atraso = semAssinaturaAtiva ? undefined : atrasoPorCliente.get(c.id)
    return {
      chave: c.id, clienteId: c.id, nome: c.nome.trim(), empresa: c.empresa, whatsapp: c.whatsapp ?? c.telefone,
      // O anual entra pelo valor cobrado; no financeiro (a) ele está pelo líquido.
      mensalidade: peloAsaas
        ? ativas.reduce((t, s) => t + valorMensal(s), 0) + (anual?.bruto ?? 0)
        : (a?.valorMensal ?? 0) + (anual ? anual.bruto - anual.liquido : 0),
      liquido: a?.valorMensal ?? (peloAsaas ? ativas.reduce((t, s) => t + valorMensal(s), 0) : 0),
      desde: a?.desde ?? null, mesesPagos: a?.mesesPagos ?? 0,
      pagoEsteMes: (a?.pagoEsteMes ?? false) || (peloAsaas && subs.daLinha.some((s) => s.cobrancasRecentes.some((id) => faturasPagasMes.has(id)))),
      ativo: peloAsaas ? ativas.length > 0 || !!anual : !cancelada && !!a,
      atraso: atraso?.valor ?? 0, diasAtraso: atraso ? diasEntre(atraso.maisAntigo, hoje) : 0, status: c.status,
      asaasCustomerId: c.asaas_customer_id ?? null, assinaturas: subs.todas, idsDaLinha: subs.daLinha.map((s) => s.id),
      fonte: peloAsaas ? 'asaas' : 'financeiro',
      historico: historico(c.id), soNoAsaas: false,
      cancelada,
      pagamentos: pagamentos.length,
      primeiroPagamento: pagamentos.reduce<string | null>((m, h) => (!m || h.data < m ? h.data : m), null),
      ultimoPagamento: pagamentos.reduce<string | null>((m, h) => (!m || h.data > m ? h.data : m), null),
      valorCancelado: !cancelada ? 0 : subs.daLinha[0] ? valorMensal(subs.daLinha[0])
        : [...pagamentos].sort((x, y) => y.data.localeCompare(x.data))[0]?.valor ?? 0,
      anualAte: anual?.ate ?? null,
    }
  })
  // Mensalidades lançadas sem cliente vinculado (identificadas pela descrição).
  for (const a of mrr.ativos) {
    if (base.some((c) => c.id === a.chave)) continue
    linhas.push({
      chave: a.chave, clienteId: a.chave.startsWith('d:') ? null : a.chave, nome: a.nome, empresa: null, whatsapp: a.whatsapp,
      mensalidade: a.valorMensal, liquido: a.valorMensal, desde: a.desde, mesesPagos: a.mesesPagos, pagoEsteMes: a.pagoEsteMes, ativo: true,
      atraso: 0, diasAtraso: 0, status: null, asaasCustomerId: null, assinaturas: [], idsDaLinha: [], fonte: 'financeiro',
      historico: [], soNoAsaas: false, cancelada: false, pagamentos: a.mesesPagos,
      primeiroPagamento: null, ultimoPagamento: null, valorCancelado: 0, anualAte: null,
    })
  }
  // Assinaturas do Asaas sem cliente ligado: a linha sai da descrição (ver
  // linhaSemCliente). Aparecem na lista para você ligar ao cliente certo.
  const semCliente = new Map<string, AssinaturaAsaas[]>()
  for (const s of assinaturasSemCliente(dados)) semCliente.set(s.customerId, [...(semCliente.get(s.customerId) ?? []), s])
  if (ehSaas) {
    for (const [customerId, todas] of semCliente) {
      const subs = todas.filter((s) => linhaSemCliente(s) === linha)
      if (!subs.length) continue
      const s0 = subs[0]
      linhas.push({
        chave: `a:${customerId}`, clienteId: null, nome: s0.customerNome ?? 'Cliente do Asaas', empresa: s0.customerEmail,
        whatsapp: s0.customerTelefone,
        mensalidade: subs.filter(ativa).reduce((t, s) => t + valorMensal(s), 0), liquido: 0, desde: null, mesesPagos: 0,
        pagoEsteMes: false, ativo: subs.some(ativa), atraso: 0, diasAtraso: 0, status: null,
        asaasCustomerId: customerId, assinaturas: subs.sort((a, b) => Number(ativa(b)) - Number(ativa(a))),
        idsDaLinha: subs.map((s) => s.id), fonte: 'asaas', historico: [], soNoAsaas: true,
        cancelada: false, pagamentos: 0, primeiroPagamento: null, ultimoPagamento: null, valorCancelado: 0, anualAte: null,
      })
    }
  }

  const doSistema = linhas.filter((l) => !l.soNoAsaas)
  const emAtraso = doSistema.filter((l) => l.atraso > 0)
  const ativas = doSistema.filter((l) => l.ativo)
  // Ativas de verdade: assinatura ativa e nada vencido. Inadimplente fica de fora
  // da contagem (tem a própria aba), mas segue no MRR até cancelar.
  const emDia = ativas.filter((l) => l.atraso === 0)
  const mrrBruto = ativas.reduce((t, l) => t + l.mensalidade, 0)
  // Líquido das mesmas assinaturas do bruto (quem cancelou não entra em nenhum dos dois).
  const mrrLiquido = ativas.reduce((t, l) => t + l.liquido, 0)
  return {
    linha,
    mrr, // calculado pelos lançamentos (histórico, novos/churn)
    linhas,
    mrrBruto,
    mrrLiquido,
    viaAsaas: ativas.filter((l) => l.fonte === 'asaas').length,
    viaFinanceiro: ativas.filter((l) => l.fonte === 'financeiro').length,
    totalAtraso: emAtraso.reduce((s, l) => s + l.atraso, 0),
    // Assinaturas = quem tem mensalidade recente ou está devendo.
    totalAssinaturas: doSistema.filter((l) => l.ativo || l.atraso > 0).length,
    ativas: ativas.length,
    emDia: emDia.length,
    inadimplentes: emAtraso.length,
    contagem: {
      ativos: emDia.length,
      aguardando: doSistema.filter((l) => l.ativo && !l.pagoEsteMes).length,
      atraso: emAtraso.length,
      canceladas: doSistema.filter((l) => l.cancelada).length,
      sem_mensalidade: doSistema.filter((l) => !l.ativo && !l.cancelada && l.status !== 'inativo').length,
      so_asaas: linhas.length - doSistema.length,
      todos: linhas.length,
    } as Record<AbaLista, number>,
    semCliente: doSistema.filter((l) => !l.clienteId).length,
    // Clientes com lançamento desta linha SaaS cujo cadastro não diz esse produto
    // (cadastrados só como Agência ou com o outro SaaS).
    tipoErrado: ehSaas ? base.filter((c) => saasDoCliente(c) !== linha) : [],
    clientesSemAsaas: base.filter((c) => !c.asaas_customer_id).map((c) => ({ id: c.id, nome: c.nome.trim() })),
    customersSemCliente: [...semCliente.entries()].map(([id, subs]) => ({
      id, nome: `${subs[0].customerNome ?? id} · ${formatCurrency(subs[0].valor)}/${cicloLabel[subs[0].ciclo] ?? subs[0].ciclo}`,
    })),
  }
}

export type ResultadoLinha = ReturnType<typeof montarLinha>

// Janela dos cancelamentos recentes: o Asaas não diz quando a assinatura foi
// cancelada, então vale a data do último pagamento.
export const DIAS_CHURN_RECENTE = 90

export type Cancelamento = {
  chave: string; clienteId: string | null; nome: string; linha: LinhaRec
  valor: number; primeiroPagamento: string | null; ultimoPagamento: string | null; pagamentos: number
}

// Tudo o que as telas de MRR usam, calculado de uma vez (roda no servidor).
export function resumirRecorrencia(dados: Dados) {
  const { hoje } = dados
  // Sem cliente ligado: só as que já pagaram pedem atenção; as que esperam o
  // 1º pagamento (cliente ainda não cadastrado de propósito) só são contadas.
  const ativasSemCliente = assinaturasSemCliente(dados).filter(ativa)
  const semCliente = ativasSemCliente.filter((s) => s.jaPagou !== false)
  const linhas = LINHAS_REC.map((l) => montarLinha(l, dados))
  const porLinha = Object.fromEntries(linhas.map((l) => [l.linha, l])) as Record<LinhaRec, ResultadoLinha>
  const soma = (f: (l: ResultadoLinha) => number) => linhas.reduce((t, l) => t + f(l), 0)

  const cancelamentos: Cancelamento[] = linhas
    .flatMap((l) => l.linhas
      .filter((a) => a.cancelada && !!a.ultimoPagamento && diasEntre(a.ultimoPagamento, hoje) <= DIAS_CHURN_RECENTE)
      .map((a) => ({
        chave: `${l.linha}:${a.chave}`, clienteId: a.clienteId, nome: a.nome, linha: l.linha, valor: a.valorCancelado,
        primeiroPagamento: a.primeiroPagamento, ultimoPagamento: a.ultimoPagamento, pagamentos: a.pagamentos,
      })))
    .sort((a, b) => (b.ultimoPagamento ?? '').localeCompare(a.ultimoPagamento ?? ''))

  // Mensalidades de cada SaaS (retenção por safra na tela de SaaS).
  const recorrente = (l: LancRec) => !!l.categoria_id && dados.recorrentes.includes(l.categoria_id)
  const safrasPorLinha = Object.fromEntries(LINHAS_SAAS.map((linha) => [linha, safras(
    distribuirAnuais(dados.lancamentos.filter((x) => x.frente === linha && recorrente(x)))
      .map((x) => ({ chave: x.cliente_id ?? `d:${x.descricao}`, data: x.data, status: x.status })),
    hoje,
  )])) as Record<LinhaSaas, Safra[]>

  return {
    hoje,
    // Catálogo Place, Clubelly e Serviços, nessa ordem.
    linhas,
    porLinha,
    total: {
      mrrBruto: soma((l) => l.mrrBruto),
      mrrLiquido: soma((l) => l.mrrLiquido),
      ativas: soma((l) => l.ativas),
      emDia: soma((l) => l.emDia),
      assinaturas: soma((l) => l.totalAssinaturas),
      inadimplentes: soma((l) => l.inadimplentes),
      atraso: soma((l) => l.totalAtraso),
    },
    semCliente: {
      qtd: semCliente.length,
      valor: semCliente.reduce((t, s) => t + valorMensal(s), 0),
      aguardandoPagamento: ativasSemCliente.length - semCliente.length,
    },
    churn: {
      cancelamentos,
      valor: cancelamentos.reduce((t, c) => t + c.valor, 0),
    },
    safras: safrasPorLinha,
  }
}

export type ResumoRecorrencia = ReturnType<typeof resumirRecorrencia>

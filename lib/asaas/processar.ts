import 'server-only'
import { antecipacoesDaCobranca, buscarAssinatura, buscarClienteAsaas, cobrancasDaAssinatura, type AsaasCustomer, type AsaasPayment } from '@/lib/asaas/api'
import { descontarAntecipacoes, formaAindaIndefinida, liquidoAntesDaAntecipacao } from '@/lib/asaas/taxas'
import { ehLinhaSaas, labelLinha, linhaDoProduto, linhaPelaDescricao, type LinhaSaas } from '@/lib/financeiro/linhas'

// Transforma uma cobrança do Asaas em lançamento, sem nunca duplicar:
//
// 1. Cobrança já ligada a um lançamento → só atualiza status (e o valor, se
//    foi a integração que criou o lançamento).
// 2. Vencimento antes da data de início da integração → ignora.
// 3. Acha o cliente pelo id do Asaas já salvo, ou pelo CPF/CNPJ, ou pelo e-mail.
//    Não achou ninguém (cliente novo, ex.: assinatura depois do teste grátis do
//    Catálogo Place) → cria o cliente sozinho com os dados do Asaas. Se houver
//    dúvida (vários com o mesmo CPF/CNPJ), continua virando pendência.
// 4. Procura lançamento manual do mesmo cliente no mesmo mês, ainda sem
//    cobrança ligada (o valor não precisa bater: pode ter taxa/desconto).
//    - um só → liga a ele (valor manual é mantido)
//    - nenhum → cria o lançamento
//    - vários → vira pendência para decidir na tela
// Lançamentos criados pela integração são salvos pelo valor LÍQUIDO (o que cai
// na conta, já sem a taxa do Asaas). Lançamento manual ligado mantém o seu valor.
// Enquanto o cliente não escolhe a forma de pagamento a taxa não é conhecida: o
// lançamento fica com o valor cheio e o líquido fica vazio.

export type Acao = 'ignorado' | 'atualizado' | 'ligado' | 'criado' | 'pendencia'

export type Resultado = {
  acao: Acao
  paymentId: string
  vencimento: string
  valorAsaas: number
  valorLiquido: number
  status: string
  cliente?: string
  valorSistema?: number
  detalhe?: string
}

type ClienteRow = {
  id: string; nome: string; email: string | null; cpf_cnpj: string | null; asaas_customer_id: string | null; tipo: string | null
  produto: { nome: string } | null
}

// SaaS da cobrança (nulo = é da agência): a descrição manda; senão, cliente só
// de SaaS segue o produto do cadastro.
function saasDaCobranca(p: AsaasPayment, cliente: ClienteRow): LinhaSaas | null {
  return linhaPelaDescricao(p.description) ?? (cliente.tipo === 'saas' ? linhaDoProduto(cliente.produto?.nome) : null)
}

// Fatura de assinatura sem SaaS na descrição (cliente "ambos"): segue a linha
// das outras faturas da mesma assinatura já lançadas. Senão a fatura nova do
// Catálogo cai em Serviços e leva a assinatura inteira junto.
async function saasDaAssinatura(ctx: Contexto, p: AsaasPayment): Promise<LinhaSaas | null> {
  if (!p.subscription) return null
  const outras = (await cobrancasDaAssinatura(p.subscription).catch(() => [])).map((c) => c.id).filter((id) => id !== p.id)
  if (!outras.length) return null
  const { data } = await ctx.supabase.from('lancamentos').select('frente').in('asaas_payment_id', outras).neq('status', 'cancelado')
    .order('data', { ascending: false }).limit(1)
  const frente = data?.[0]?.frente
  return ehLinhaSaas(frente) ? frente : null
}

export type Contexto = {
  supabase: any
  inicio: string
  simular?: boolean
  clientes?: ClienteRow[]
  categorias?: Map<string, string>
  // Na prévia nada é gravado: guarda em memória os lançamentos já "ligados"
  // para a próxima cobrança do mesmo cliente/mês não contar o mesmo de novo.
  usadosNaPrevia?: Set<string>
  // Situação de cada assinatura já consultada nesta execução.
  assinaturas?: Map<string, boolean>
  // Por que o cliente não foi achado (para a pendência/prévia).
  motivoCliente?: string
  // Nome do cliente criado sozinho nesta execução (cliente novo do Asaas).
  clienteCriado?: string
  // Já existem as colunas de taxa (migration 20261023000000_asaas_taxas.sql)?
  colunasTaxa?: boolean
  // Já existe a coluna recebido_em (migration 20261116000000_lancamentos_recebido_em.sql)?
  colunaRecebidoEm?: boolean
}

// Sem a migration das taxas as colunas não existem: grava sem elas, para a
// integração não parar.
async function camposTaxa(ctx: Contexto, p: AsaasPayment, liquidoConhecido: number | null) {
  if (ctx.colunasTaxa === undefined) {
    const { error } = await ctx.supabase.from('lancamentos').select('asaas_valor').limit(1)
    ctx.colunasTaxa = !error
  }
  return ctx.colunasTaxa ? { asaas_valor: Number(p.value), asaas_valor_liquido: liquidoConhecido } : {}
}

// Dia em que o pagamento entrou. Vale a liquidação no Asaas antes do dia em que o
// cliente pagou: boleto pago na sexta e compensado na segunda conta na segunda.
// Só é gravado na passagem para recebido (quem já está recebido não muda de dia),
// senão o cartão contaria de novo quando o valor é creditado, semanas depois.
// Sem data (ou sem a migration), não manda nada; o gatilho do banco preenche com hoje.
async function campoRecebidoEm(ctx: Contexto, p: AsaasPayment, statusAtual?: string) {
  const pago = p.paymentDate ?? p.clientPaymentDate
  if (statusAtual === 'recebido') return {}
  if (statusDoLancamento(p.status) !== 'recebido' || !pago) return {}
  if (ctx.colunaRecebidoEm === undefined) {
    const { error } = await ctx.supabase.from('lancamentos').select('recebido_em').limit(1)
    ctx.colunaRecebidoEm = !error
  }
  return ctx.colunaRecebidoEm ? { recebido_em: pago.slice(0, 10) } : {}
}

const so = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '')
const normalizarNome = (v: string | null | undefined) =>
  (v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

// Assinatura cancelada/expirada no Asaas? (consulta uma vez por execução)
async function assinaturaAtiva(ctx: Contexto, id: string) {
  ctx.assinaturas ??= new Map()
  if (!ctx.assinaturas.has(id)) {
    // Se a consulta falhar, considera ativa: melhor processar do que sumir com uma cobrança.
    const a = await buscarAssinatura(id).catch(() => null)
    ctx.assinaturas.set(id, !a || (!a.deleted && a.status === 'ACTIVE'))
  }
  return ctx.assinaturas.get(id)!
}

export function statusDoLancamento(statusAsaas: string): 'recebido' | 'pendente' | 'cancelado' {
  if (['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(statusAsaas)) return 'recebido'
  if (['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'].includes(statusAsaas)) return 'cancelado'
  return 'pendente'
}

// Lançamento manual que você já marcou como recebido não volta a "pendente"
// (pode ter sido pago por fora do Asaas). Estorno/cancelamento ainda vale.
function manterRecebido(l: { asaas_criado: boolean; status: string }, novo: 'recebido' | 'pendente' | 'cancelado') {
  return !l.asaas_criado && l.status === 'recebido' && novo === 'pendente' ? 'recebido' : novo
}

// Valor que cai na conta (nulo = ainda não dá para saber). Antes do pagamento o
// Asaas já informa a estimativa; quando o pagamento cai, o webhook atualiza com o
// valor final. Antecipada: o líquido dos avisos anteriores menos o custo da antecipação.
// Também devolve o dia em que a antecipação caiu (nulo = não antecipada).
async function liquidoDaCobranca(ctx: Contexto, p: AsaasPayment): Promise<{ liquido: number | null; antecipadaEm: string | null }> {
  if (formaAindaIndefinida(p)) return { liquido: null, antecipadaEm: null }
  if (!p.anticipated) return { liquido: Number(Number(p.netValue ?? p.value).toFixed(2)), antecipadaEm: null }

  const { data } = await ctx.supabase.from('asaas_eventos').select('payload').eq('payment_id', p.id).order('created_at')
  const avisos = ((data ?? []) as { payload: { payment?: AsaasPayment } }[]).flatMap((e) => e.payload.payment ?? [])
  const antecipacoes = await antecipacoesDaCobranca(p.id).catch((e) => {
    console.error('[asaas] buscar antecipações', p.id, e)
    return []
  })
  const validas = antecipacoes.filter((a) => !['DENIED', 'CANCELLED'].includes(a.status))
  const antecipadaEm = validas.map((a) => a.anticipationDate).filter((d): d is string => !!d).sort()[0]
    ?? p.paymentDate ?? p.clientPaymentDate ?? null
  return { liquido: descontarAntecipacoes(liquidoAntesDaAntecipacao(p, avisos), antecipacoes), antecipadaEm: antecipadaEm?.slice(0, 10) ?? null }
}

const formaPagamento: Record<string, string> = { PIX: 'pix', BOLETO: 'boleto', CREDIT_CARD: 'cartao_credito', DEBIT_CARD: 'cartao_debito' }

function fimDoMes(data: string) {
  const [y, m] = data.split('-').map(Number)
  return `${data.slice(0, 7)}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`
}

async function carregarClientes(ctx: Contexto) {
  if (!ctx.clientes) {
    const { data, error } = await ctx.supabase.from('clientes').select('id, nome, email, cpf_cnpj, asaas_customer_id, tipo, produto:produtos(nome)')
    if (error) throw error
    ctx.clientes = data ?? []
  }
  return ctx.clientes!
}

async function categoriaId(ctx: Contexto, nome: string, tipo: 'receita' | 'despesa') {
  if (!ctx.categorias) {
    const { data } = await ctx.supabase.from('categorias_financeiras').select('id, nome, tipo')
    ctx.categorias = new Map((data ?? []).map((c: { id: string; nome: string; tipo: string }) => [`${c.tipo}:${c.nome.toLowerCase()}`, c.id]))
  }
  return ctx.categorias!.get(`${tipo}:${nome.toLowerCase()}`) ?? null
}

// Valores dos planos do Catálogo Place (cobrança sem descrição cai aqui pelo valor).
const VALORES_CATALOGO = [49.9, 69.9, 99.9, 699]

const fone = (t: string | null | undefined) => {
  const d = so(t).replace(/^55(?=\d{10,11}$)/, '')
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return d
}

async function criarClienteDoAsaas(ctx: Contexto, doAsaas: AsaasCustomer, p?: AsaasPayment): Promise<ClienteRow | null> {
  if (ctx.simular || !doAsaas?.name) return null
  const linha = linhaPelaDescricao(p?.description) ??
    (p && VALORES_CATALOGO.some((v) => Math.abs(Number(p.value) - v) < 0.01) ? 'catalogo_place' : null)
  let produtoId: string | null = null
  if (linha) {
    const { data } = await ctx.supabase.from('produtos').select('id, nome')
    produtoId = (data ?? []).find((x: { nome: string }) => linhaDoProduto(x.nome) === linha)?.id ?? null
  }
  const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  const novo = {
    nome: doAsaas.name.trim(),
    email: doAsaas.email?.trim() || null,
    cpf_cnpj: doAsaas.cpfCnpj || null,
    whatsapp: fone(doAsaas.mobilePhone) || null,
    telefone: fone(doAsaas.phone) || null,
    tipo: produtoId ? 'saas' : 'agencia',
    produto_id: produtoId,
    status: 'ativo',
    origem: 'Asaas (automático)',
    observacoes: `Criado automaticamente em ${hoje} pela ${p?.subscription ? 'assinatura' : 'cobrança'} nova no Asaas.`,
    asaas_customer_id: doAsaas.id,
  }
  const { data, error } = await ctx.supabase.from('clientes').insert(novo)
    .select('id, nome, email, cpf_cnpj, asaas_customer_id, tipo, produto:produtos(nome)').single()
  if (error) {
    console.error('[asaas] criar cliente', error)
    return null
  }
  ctx.clientes?.push(data)
  ctx.clienteCriado = data.nome
  return data as ClienteRow
}

async function acharCliente(ctx: Contexto, customerId: string, p?: AsaasPayment): Promise<ClienteRow | null> {
  const clientes = await carregarClientes(ctx)
  const ligado = clientes.find((c) => c.asaas_customer_id === customerId)
  if (ligado) return ligado

  const doAsaas = await buscarClienteAsaas(customerId)
  const doc = so(doAsaas.cpfCnpj)
  const email = doAsaas.email?.trim().toLowerCase() || ''
  const nome = normalizarNome(doAsaas.name)

  // Cliente já ligado a outro cadastro do Asaas não entra na disputa:
  // assim duas lojas com o mesmo CPF não caem no mesmo cliente.
  const livres = clientes.filter((c) => !c.asaas_customer_id || c.asaas_customer_id === customerId)
  const porEmail = email ? livres.filter((c) => c.email?.trim().toLowerCase() === email) : []
  const porDoc = doc ? livres.filter((c) => so(c.cpf_cnpj) === doc) : []
  const ambos = porEmail.filter((c) => porDoc.includes(c))

  // Ordem: e-mail + CPF/CNPJ → só e-mail → só CPF/CNPJ (se for um cliente só) → CPF/CNPJ + nome.
  let achado: ClienteRow | null = null
  if (ambos.length === 1) achado = ambos[0]
  else if (porEmail.length === 1) achado = porEmail[0]
  else if (porDoc.length === 1) achado = porDoc[0]
  else if (porDoc.length > 1) {
    const mesmoNome = porDoc.filter((c) => normalizarNome(c.nome) === nome)
    if (mesmoNome.length === 1) achado = mesmoNome[0]
    else ctx.motivoCliente = `${porDoc.length} clientes com o mesmo CPF/CNPJ e o e-mail do Asaas (${doAsaas.email || 'vazio'}) não bate com nenhum`
  }
  if (!achado && !ctx.motivoCliente) {
    // Ninguém parecido no painel: é cliente novo, cria sozinho.
    const criado = await criarClienteDoAsaas(ctx, doAsaas, p)
    if (criado) return criado
    ctx.motivoCliente = `"${doAsaas.name}" não encontrado pelo e-mail nem pelo CPF/CNPJ`
  }

  if (achado && !achado.asaas_customer_id) {
    if (!ctx.simular) await ctx.supabase.from('clientes').update({ asaas_customer_id: customerId }).eq('id', achado.id)
    achado.asaas_customer_id = customerId
  }
  return achado
}

async function registrarPendencia(ctx: Contexto, p: AsaasPayment, motivo: string, detalhes: Record<string, unknown>) {
  if (ctx.simular) return
  await ctx.supabase.from('asaas_pendencias').upsert(
    { payment_id: p.id, motivo, detalhes: { cobranca: p, ...detalhes }, resolvida: false, updated_at: new Date().toISOString() },
    { onConflict: 'payment_id' },
  )
}

async function resolverPendencia(ctx: Contexto, paymentId: string) {
  if (ctx.simular) return
  await ctx.supabase.from('asaas_pendencias').update({ resolvida: true, updated_at: new Date().toISOString() }).eq('payment_id', paymentId).eq('resolvida', false)
}

export async function processarCobranca(
  ctx: Contexto,
  p: AsaasPayment,
  opcoes: { excluida?: boolean; lancamentoEscolhido?: string } = {},
): Promise<Resultado> {
  const { liquido: liquidoConhecido, antecipadaEm } = await liquidoDaCobranca(ctx, p)
  // Sem taxa conhecida, o lançamento fica com o valor cheio.
  const valorLancamento = liquidoConhecido ?? Number(p.value)
  const forma = formaPagamento[p.billingType]
  const base = { paymentId: p.id, vencimento: p.dueDate, valorAsaas: Number(p.value), valorLiquido: valorLancamento, status: p.status }
  const excluida = opcoes.excluida || p.deleted
  const status = statusDoLancamento(p.status)
  // Parcela antecipada já caiu na conta: entra no mês da antecipação, não no do
  // vencimento (senão a anual parcelada e antecipada "recebe" de novo todo mês).
  const dataLancamento = status === 'recebido' && antecipadaEm ? antecipadaEm : p.dueDate
  const camposAsaas = {
    asaas_status: excluida ? 'DELETED' : p.status,
    asaas_invoice_url: p.invoiceUrl,
    ...(ctx.simular ? {} : await camposTaxa(ctx, p, liquidoConhecido)),
  }

  // 1. Já ligada
  const { data: ligado } = await ctx.supabase
    .from('lancamentos')
    .select('id, valor, status, asaas_criado, cliente_id, forma_pagamento, clientes(nome)')
    .eq('asaas_payment_id', p.id)
    .maybeSingle()
  if (ligado) {
    const resultado = { ...base, acao: 'atualizado' as const, cliente: ligado.clientes?.nome, valorSistema: Number(ligado.valor) }
    if (ctx.simular) return resultado
    if (excluida) {
      if (ligado.asaas_criado) {
        await ctx.supabase.from('lancamentos').update({ ...camposAsaas, status: 'cancelado', updated_at: new Date().toISOString() }).eq('id', ligado.id)
      } else {
        // Lançamento manual: não apaga nem cancela; solta da cobrança e avisa.
        await ctx.supabase.from('lancamentos').update({ asaas_payment_id: null, asaas_status: null, asaas_invoice_url: null }).eq('id', ligado.id)
        await registrarPendencia(ctx, p, 'cobranca_excluida', { lancamento_id: ligado.id })
      }
      return { ...resultado, detalhe: 'Cobrança excluída no Asaas' }
    }
    const { error } = await ctx.supabase.from('lancamentos').update({
      ...camposAsaas,
      ...(await campoRecebidoEm(ctx, p, ligado.status)),
      status: manterRecebido(ligado, status),
      // A forma informada pelo Asaas vale mais que a do lançamento.
      forma_pagamento: forma ?? ligado.forma_pagamento ?? null,
      ...(ligado.asaas_criado ? { valor: valorLancamento, data: dataLancamento } : {}),
      updated_at: new Date().toISOString(),
    }).eq('id', ligado.id)
    if (error) throw error
    return resultado
  }

  // 2. Fora do período da integração (ou excluída sem nada ligado)
  if (p.dueDate < ctx.inicio || excluida) return { ...base, acao: 'ignorado', detalhe: excluida ? 'Cobrança excluída' : 'Vencimento antes do início da integração' }

  // 3. Assinatura cancelada: cobrança que ficou em aberto não entra (não é receita esperada).
  //    Se foi paga mesmo assim, entra normalmente.
  if (p.subscription && status !== 'recebido' && !(await assinaturaAtiva(ctx, p.subscription))) {
    return { ...base, acao: 'ignorado', detalhe: 'Assinatura cancelada no Asaas' }
  }

  // 4. Cliente
  ctx.motivoCliente = undefined
  const cliente = await acharCliente(ctx, p.customer, p)
  if (!cliente) {
    const detalhe = ctx.motivoCliente ?? 'Cliente do Asaas não encontrado'
    await registrarPendencia(ctx, p, 'cliente_nao_encontrado', { observacao: detalhe })
    return { ...base, acao: 'pendencia', detalhe }
  }

  // 5. Lançamento manual do mesmo mês
  let candidatos: { id: string; valor: number; descricao: string; data: string; status: string }[]
  if (opcoes.lancamentoEscolhido) {
    const { data } = await ctx.supabase.from('lancamentos').select('id, valor, descricao, data, status').eq('id', opcoes.lancamentoEscolhido).is('asaas_payment_id', null)
    candidatos = data ?? []
  } else {
    const { data } = await ctx.supabase
      .from('lancamentos')
      .select('id, valor, descricao, data, status')
      .eq('tipo', 'receita')
      .eq('cliente_id', cliente.id)
      .is('asaas_payment_id', null)
      .neq('status', 'cancelado')
      .gte('data', `${p.dueDate.slice(0, 7)}-01`)
      .lte('data', fimDoMes(p.dueDate))
    candidatos = data ?? []
  }
  if (ctx.simular) {
    ctx.usadosNaPrevia ??= new Set()
    candidatos = candidatos.filter((c) => !ctx.usadosNaPrevia!.has(c.id))
  }

  if (candidatos.length > 1) {
    await registrarPendencia(ctx, p, 'varios_lancamentos', { cliente_id: cliente.id, cliente_nome: cliente.nome, candidatos })
    return { ...base, acao: 'pendencia', cliente: cliente.nome, detalhe: `${candidatos.length} lançamentos desse cliente no mesmo mês` }
  }

  if (candidatos.length === 1) {
    const c = candidatos[0]
    const resultado = { ...base, acao: 'ligado' as const, cliente: cliente.nome, valorSistema: Number(c.valor) }
    if (ctx.simular) {
      ctx.usadosNaPrevia!.add(c.id)
      return resultado
    }
    const { error } = await ctx.supabase.from('lancamentos').update({
      ...camposAsaas,
      ...(await campoRecebidoEm(ctx, p, c.status)),
      asaas_payment_id: p.id,
      ...(forma ? { forma_pagamento: forma } : {}),
      status: manterRecebido({ asaas_criado: false, status: c.status }, status),
      updated_at: new Date().toISOString(),
    }).eq('id', c.id).is('asaas_payment_id', null)
    if (error) throw error
    await resolverPendencia(ctx, p.id)
    return resultado
  }

  // Nenhum: cria
  const resultado = { ...base, acao: 'criado' as const, cliente: cliente.nome, valorSistema: valorLancamento }
  if (ctx.simular) return resultado
  // A categoria de cada SaaS tem o nome dele ("Catálogo Place", "Clubelly").
  const saas = saasDaCobranca(p, cliente) ?? (await saasDaAssinatura(ctx, p))
  const categoria = saas
    ? await categoriaId(ctx, labelLinha(saas), 'receita')
    : await categoriaId(ctx, p.subscription ? 'Mensalidade de Software' : 'Serviços prestados', 'receita')
  const { error } = await ctx.supabase.from('lancamentos').insert({
    tipo: 'receita',
    descricao: p.description || `${saas ? labelLinha(saas) : 'Cobrança'} — ${cliente.nome}`,
    valor: valorLancamento,
    data: dataLancamento,
    status,
    categoria_id: categoria,
    cliente_id: cliente.id,
    forma_pagamento: forma ?? null,
    recorrente: false,
    asaas_payment_id: p.id,
    asaas_criado: true,
    ...camposAsaas,
    ...(await campoRecebidoEm(ctx, p)),
  })
  // Outro aviso criou ao mesmo tempo (índice único): trata como já ligado.
  if (error?.code === '23505') return processarCobranca(ctx, p, opcoes)
  if (error) throw error
  await resolverPendencia(ctx, p.id)
  return resultado
}

// Data de início da integração (nula = desligada).
export async function inicioIntegracao(supabase: any): Promise<string | null> {
  const { data } = await supabase.from('configuracoes_agencia').select('asaas_inicio').limit(1).maybeSingle()
  return data?.asaas_inicio ?? null
}

// Depois de alterar algo no Asaas pelo painel, já atualiza os lançamentos
// (sem esperar o webhook). Integração desligada → não faz nada. Falhas só
// são registradas: o webhook ou o "Sincronizar" corrigem depois.
export async function refletirNoSistema(supabase: any, cobrancas: AsaasPayment[], opcoes: { excluida?: boolean } = {}) {
  const inicio = await inicioIntegracao(supabase)
  if (!inicio) return
  const ctx: Contexto = { supabase, inicio }
  for (const c of cobrancas) {
    try {
      await processarCobranca(ctx, c, opcoes)
    } catch (e) {
      console.error('[asaas] refletir no sistema', c.id, e)
    }
  }
}

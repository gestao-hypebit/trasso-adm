// Linha de receita de cada lançamento (coluna `frente` no banco).
// A empresa é uma só: a linha serve para ver de onde vem o dinheiro,
// não para separar o caixa.
//   agencia         → serviços (sites, software, social…)
//   catalogo_place  → mensalidades e custos do Catálogo Place
//   clubelly        → Clubelly: ENCERRADA (dez/2026). Não aparece mais para escolher nem
//                     nas telas; os lançamentos antigos ficam e aparecem só onde há valor
//                     no período (histórico).
//   geral           → custos da empresa toda (contabilidade, impostos…)
export type Linha = 'agencia' | 'catalogo_place' | 'clubelly' | 'geral'

export const linhaOpcoes: { value: Linha; label: string }[] = [
  { value: 'agencia', label: 'Serviços' },
  { value: 'catalogo_place', label: 'Catálogo Place' },
  { value: 'geral', label: 'Geral' },
]

// Linhas encerradas: só para dar nome aos lançamentos antigos (histórico).
export const linhasEncerradas: { value: Linha; label: string }[] = [
  { value: 'clubelly', label: 'Clubelly (encerrada)' },
]

// Linhas que geram receita (as que aparecem nos filtros e na divisão da receita).
export const linhasDeReceita = linhaOpcoes.filter((o) => o.value !== 'geral')

// Linhas de receita + as encerradas que ainda têm valor no que está na tela.
export const linhasComHistorico = (temValor: (l: Linha) => boolean) =>
  [...linhasDeReceita, ...linhasEncerradas.filter((o) => temValor(o.value))]

export const LINHA_CORES: Record<Linha, string> = {
  agencia: '#7C3AED',
  catalogo_place: '#B8F000',
  clubelly: '#38BDF8',
  geral: '#FF4D8D',
}

export const labelLinha = (v: string | null | undefined) =>
  [...linhaOpcoes, ...linhasEncerradas].find((o) => o.value === v)?.label ?? '—'

// ---------------------------------------------------------------
// Os SaaS da agência
// ---------------------------------------------------------------
// O cliente tem tipo "saas" (só SaaS) ou "ambos" (agência + SaaS); qual SaaS
// é vem do produto dele. Sem produto (cadastros antigos) = Catálogo Place.
export type LinhaSaas = 'catalogo_place' | 'clubelly'

// Só os SaaS em atividade (a Clubelly foi encerrada; o tipo continua por causa do histórico).
export const LINHAS_SAAS: LinhaSaas[] = ['catalogo_place']

export const ehLinhaSaas = (v: string | null | undefined): v is LinhaSaas => v === 'catalogo_place' || v === 'clubelly'

const CLUBELLY_RE = /clubelly/i
const CATALOGO_RE = /cat[aá]logo/i

export const linhaDoProduto = (nomeProduto: string | null | undefined): LinhaSaas =>
  nomeProduto && CLUBELLY_RE.test(nomeProduto) ? 'clubelly' : 'catalogo_place'

// Linha pela descrição de uma cobrança/assinatura (nulo = a descrição não diz).
export function linhaPelaDescricao(texto: string | null | undefined): LinhaSaas | null {
  if (!texto) return null
  if (CLUBELLY_RE.test(texto)) return 'clubelly'
  if (CATALOGO_RE.test(texto)) return 'catalogo_place'
  return null
}

// Tem algum SaaS? (tipo do cliente)
export const temSaas = (tipo: string | null | undefined) => tipo === 'saas' || tipo === 'ambos'

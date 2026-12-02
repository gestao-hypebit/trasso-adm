'use client'

import { useEffect, useState } from 'react'
import { Copy, Check, Loader2, Plus, Trash2, Users } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { createClient } from '@/lib/supabase/client'
import { formatRelative } from '@/lib/utils'

type Acesso = { id: string; email: string; nome: string | null; ativo: boolean; ultimo_acesso: string | null }
type Linha = { ativo: boolean; cliente_acessos: Acesso }

const CAMPOS = 'ativo, cliente_acessos!inner(id, email, nome, ativo, ultimo_acesso)'

// Quem pode entrar em /entrar e editar ESTE site. A pessoa (e-mail) é uma só
// e pode estar liberada em quantos sites forem, de qualquer cliente.
export function AcessosCliente({ siteId, clienteId, emailSugerido }: { siteId: string; clienteId: string; emailSugerido: string | null }) {
  const [acessos, setAcessos] = useState<Acesso[]>([])
  const [carregando, setCarregando] = useState(true)
  const [email, setEmail] = useState('')
  const [nome, setNome] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)

  // "ativo" mostrado é o do vínculo com este site.
  const deLinha = (l: Linha): Acesso => ({ ...l.cliente_acessos, ativo: l.ativo })

  useEffect(() => {
    ;(createClient() as any)
      .from('site_acessos').select(CAMPOS).eq('site_id', siteId).order('created_at')
      .then(({ data, error }: { data: Linha[] | null; error: unknown }) => {
        if (error) setErro('Não foi possível carregar. A migration 20261117000000_site_acessos.sql já foi aplicada?')
        setAcessos((data ?? []).map(deLinha))
        setCarregando(false)
      })
  }, [siteId])

  async function adicionar(e: React.FormEvent) {
    e.preventDefault()
    const limpo = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(limpo)) return setErro('E-mail inválido.')
    if (acessos.some((a) => a.email === limpo)) return setErro('Este e-mail já tem acesso a este site.')
    setSalvando(true)
    setErro(null)
    const db = createClient() as any
    try {
      // A pessoa pode já existir (liberada em outro site): reaproveita.
      let { data: pessoa } = await db.from('cliente_acessos').select('id, nome').eq('email', limpo).maybeSingle()
      if (!pessoa) {
        const r = await db.from('cliente_acessos').insert({ cliente_id: clienteId, email: limpo, nome: nome.trim() || null }).select('id, nome').single()
        if (r.error) throw r.error
        pessoa = r.data
      } else {
        // Reativa o login caso tenha sido pausado; completa o nome se faltava.
        await db.from('cliente_acessos').update({ ativo: true, ...(!pessoa.nome && nome.trim() ? { nome: nome.trim() } : {}) }).eq('id', pessoa.id)
      }
      const { data, error } = await db.from('site_acessos').insert({ site_id: siteId, acesso_id: pessoa.id }).select(CAMPOS).single()
      if (error) throw error
      setAcessos((a) => [...a, deLinha(data)])
      setEmail('')
      setNome('')
    } catch (e: any) {
      setErro(e?.code === '23505' ? 'Este e-mail já tem acesso a este site.' : 'Não foi possível adicionar.')
    } finally {
      setSalvando(false)
    }
  }

  async function alternar(a: Acesso) {
    const { error } = await (createClient() as any).from('site_acessos').update({ ativo: !a.ativo }).eq('site_id', siteId).eq('acesso_id', a.id)
    if (error) return setErro('Não foi possível alterar.')
    setAcessos((l) => l.map((x) => (x.id === a.id ? { ...x, ativo: !a.ativo } : x)))
  }

  async function remover(a: Acesso) {
    if (!window.confirm(`Remover o acesso de ${a.email} a este site? Os outros sites dessa pessoa continuam liberados.`)) return
    const db = createClient() as any
    const { error } = await db.from('site_acessos').delete().eq('site_id', siteId).eq('acesso_id', a.id)
    if (error) return setErro('Não foi possível remover.')
    // Sem nenhum site, a pessoa deixa de existir (e as sessões dela caem junto).
    const { count } = await db.from('site_acessos').select('site_id', { count: 'exact', head: true }).eq('acesso_id', a.id)
    if (count === 0) await db.from('cliente_acessos').delete().eq('id', a.id)
    setAcessos((l) => l.filter((x) => x.id !== a.id))
  }

  async function copiarLink() {
    await navigator.clipboard.writeText(`${window.location.origin}/entrar`)
    setCopiado(true)
    setTimeout(() => setCopiado(false), 2000)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Users className="h-4 w-4 text-brand-lavanda/40" /> Acesso do cliente</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-brand-lavanda/50">
          Quem estiver aqui entra em <span className="font-mono text-brand-lavanda/70">/entrar</span> com um código no e-mail, edita este site e vê os contatos. A mesma pessoa pode ser liberada em outros sites.
        </p>
        <Button size="sm" variant="outline" className="gap-2" onClick={copiarLink}>
          {copiado ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copiado ? 'Copiado' : 'Copiar link de acesso'}
        </Button>

        {carregando ? (
          <Loader2 className="h-4 w-4 animate-spin text-brand-lavanda/40" />
        ) : acessos.length > 0 && (
          <ul className="divide-y divide-white/[0.06]">
            {acessos.map((a) => (
              <li key={a.id} className="flex items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-brand-lavanda/85">{a.nome || a.email}</p>
                  <p className="truncate text-[11px] text-brand-lavanda/40">
                    {a.nome && <>{a.email} · </>}{a.ultimo_acesso ? `entrou ${formatRelative(a.ultimo_acesso)}` : 'nunca entrou'}
                  </p>
                </div>
                <button type="button" onClick={() => alternar(a)} title={a.ativo ? 'Pausar acesso a este site' : 'Reativar acesso a este site'}>
                  <Badge variant={a.ativo ? 'ativo' : 'inativo'}>{a.ativo ? 'Ativo' : 'Pausado'}</Badge>
                </button>
                <button type="button" onClick={() => remover(a)} title="Remover" aria-label="Remover acesso"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-brand-lavanda/35 hover:bg-white/[0.05] hover:text-brand-rosa">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={adicionar} className="space-y-2 border-t border-white/[0.06] pt-3">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={emailSugerido || 'email@cliente.com'} />
          <div className="flex gap-2">
            <Input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome (opcional)" />
            <Button type="submit" size="sm" className="h-9 shrink-0 gap-1.5" disabled={salvando || !email.trim()}>
              {salvando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Liberar
            </Button>
          </div>
          {emailSugerido && !email && !acessos.some((a) => a.email === emailSugerido.toLowerCase()) && (
            <button type="button" onClick={() => setEmail(emailSugerido)} className="text-[11px] text-brand-lavanda/45 hover:text-brand-lavanda">
              Usar o e-mail do cadastro: {emailSugerido}
            </button>
          )}
          {erro && <p className="text-xs text-brand-rosa">{erro}</p>}
        </form>
      </CardContent>
    </Card>
  )
}

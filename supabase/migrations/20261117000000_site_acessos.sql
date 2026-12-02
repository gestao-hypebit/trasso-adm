-- Acesso do cliente POR SITE.
--
-- Antes: cliente_acessos tinha cliente_id e valia para todos os sites daquele
-- cliente. Dois sites do mesmo cliente compartilhavam a mesma lista de e-mails.
--
-- Agora:
--   cliente_acessos  é a PESSOA (e-mail único, login, sessões). cliente_id
--                    vira opcional: só serve para o link "Projetos e propostas".
--   site_acessos     liga a pessoa a cada site que ela pode editar.
--                    Uma pessoa pode ter quantos sites quiser, de qualquer cliente.
--
-- Os acessos que já existiam são ligados a todos os sites do cliente deles
-- (mesmo comportamento de antes). Depois é só remover no site certo.
--
-- Cole no SQL Editor do Supabase e execute. É idempotente.

alter table cliente_acessos alter column cliente_id drop not null;

create table if not exists site_acessos (
  site_id uuid not null references sites_clientes(id) on delete cascade,
  acesso_id uuid not null references cliente_acessos(id) on delete cascade,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (site_id, acesso_id)
);

create index if not exists site_acessos_acesso_idx on site_acessos (acesso_id);

insert into site_acessos (site_id, acesso_id)
select s.id, a.id
from cliente_acessos a
join sites_clientes s on s.cliente_id = a.cliente_id
on conflict do nothing;

alter table site_acessos enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'site_acessos' and policyname = 'authenticated_all') then
    create policy "authenticated_all" on site_acessos for all to authenticated using (true) with check (true);
  end if;
end $$;

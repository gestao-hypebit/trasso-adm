-- Prospecção: leads coletados pelos robôs do PC (Catálogo Place e Agência Slick).
--
--   prospeccao_leads  espelho dos bancos locais dos robôs (robo-catalogo-place/dados/*.db).
--                     O robô grava aqui com a service role (upsert por campanha + lead_id)
--                     depois de cada conferência/reposição; o painel só lê.
--
-- Cole este arquivo inteiro no SQL Editor do Supabase e execute. É idempotente.

create table if not exists prospeccao_leads (
  campanha        text not null check (campanha in ('catalogo', 'sites')),
  lead_id         int  not null,
  nome            text,
  cidade          text,
  uf              text,
  nicho           text,
  categoria       text,
  telefone        text,
  tipo_tel        text,
  site            text,
  tipo_site       text,
  status          text not null,          -- pronto, enviado, respondeu, em_conversa, sem_interesse, descartado, invalido, erro...
  motivo          text,
  conta           text,                   -- número do WhatsApp do robô que mandou (1, 2...)
  resposta        text,
  prioridade      numeric,
  criado_em       timestamptz,
  enviado_em      timestamptz,
  respondeu_em    timestamptz,
  sincronizado_em timestamptz not null default now(),
  primary key (campanha, lead_id)
);

create index if not exists prospeccao_leads_status_idx on prospeccao_leads (campanha, status);

alter table prospeccao_leads enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'prospeccao_leads' and policyname = 'authenticated_read') then
    create policy "authenticated_read" on prospeccao_leads for select to authenticated using (true);
  end if;
end $$;

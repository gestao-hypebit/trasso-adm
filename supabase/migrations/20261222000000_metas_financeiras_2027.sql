-- Metas financeiras mensais (receita, despesas, tráfego) e metas de clientes de 2027.
--
-- Cole este arquivo inteiro no SQL Editor do Supabase e execute.
-- É idempotente e não sobrescreve meta que já exista.

create table if not exists metas_financeiras (
  competencia date primary key,              -- primeiro dia do mês
  meta_receita numeric(12, 2) not null default 0,
  teto_despesas numeric(12, 2) not null default 0,   -- sem pró-labore, já inclui o tráfego
  teto_trafego numeric(12, 2) not null default 0,
  pro_labore numeric(12, 2) not null default 0,
  receita_minima_anterior numeric(12, 2),    -- gatilho do tráfego; nulo = não libera
  churn_max numeric(5, 2),                   -- % ao mês (Catálogo Place)
  cac_max numeric(12, 2),
  lojas_fim integer,
  updated_at timestamptz not null default now()
);

alter table metas_financeiras enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'metas_financeiras' and policyname = 'authenticated_all') then
    create policy "authenticated_all" on metas_financeiras
      for all to authenticated using (true) with check (true);
  end if;
end $$;

insert into metas_financeiras
  (competencia, meta_receita, teto_despesas, teto_trafego, pro_labore, receita_minima_anterior, churn_max, cac_max, lojas_fim)
values
  ('2027-01-01',  4000, 1400,    0, 2300,  null, 13, null, 48),
  ('2027-02-01',  5100, 1900,  450, 2300,  3800, 12, null, 51),
  ('2027-03-01',  7100, 2100,  500, 2300,  4600, 12,  137, 55),
  ('2027-04-01',  6950, 2350,  750, 2300,  6400, 11,  120, 59),
  ('2027-05-01',  6800, 2200,  600, 2300,  6250, 11,  120, 64),
  ('2027-06-01',  8950, 2500,  750, 2300,  6100, 10,  120, 69),
  ('2027-07-01',  9600, 2650,  900, 3000,  8000, 10,  120, 73),
  ('2027-08-01',  9200, 2650,  900, 3000,  8600, 10,  120, 77),
  ('2027-09-01', 10700, 3000,  900, 3000,  8300,  9,  120, 82),
  ('2027-10-01', 11750, 3250, 1050, 3000,  9600,  9,  120, 87),
  ('2027-11-01', 12050, 3250, 1050, 3000, 10600,  9,  120, 92),
  ('2027-12-01', 13000, 3150,  900, 3000, 10800,  9,  120, 94)
on conflict (competencia) do nothing;

-- Clientes novos por mês (aba Metas). trasso = Slick.
insert into metas_mensais (competencia, frente, meta_novos)
select make_date(2027, m.mes, 1), f.frente, f.meta
from (values
  (1, 7, 1), (2, 9, 1), (3, 10, 2), (4, 10, 1), (5, 11, 1), (6, 11, 2),
  (7, 11, 1), (8, 11, 2), (9, 12, 2), (10, 12, 2), (11, 13, 2), (12, 10, 2)
) as m(mes, cp, slick)
cross join lateral (values ('catalogo_place', m.cp), ('trasso', m.slick), ('clubelly', 0)) as f(frente, meta)
on conflict (competencia, frente) do nothing;

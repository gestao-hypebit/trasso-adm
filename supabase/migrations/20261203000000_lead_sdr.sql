-- Sugestão do agente "Comercial SDR" (Central de Agentes) para cada lead.
-- O painel pede a sugestão quando o lead chega (ou no botão "Pedir nova sugestão")
-- e o agente grava a mensagem pronta para WhatsApp e uma análise curta.
alter table public.leads
  add column if not exists sdr_mensagem text,
  add column if not exists sdr_analise text,
  add column if not exists sdr_status text check (sdr_status in ('pedido', 'pronto', 'erro')),
  add column if not exists sdr_atualizado_em timestamptz;

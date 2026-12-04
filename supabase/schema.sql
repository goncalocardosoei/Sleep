-- =====================================================================
--  Registo de Sono — esquema da base de dados (Supabase / PostgreSQL)
--  Como usar: Supabase → SQL Editor → New query → cola TUDO → Run.
-- =====================================================================

-- 1) Tabela principal: uma linha = uma noite (ou sesta)
create table if not exists public.sleep_sessions (
  id                 uuid        primary key default gen_random_uuid(),
  bedtime            timestamptz not null,               -- quando carregaste em "Vou dormir"
  wake_time          timestamptz,                        -- null enquanto estás a dormir
  -- Calculado automaticamente pela base de dados (não precisas de o enviar)
  duration_minutes   integer generated always as (
                       case
                         when wake_time is null then null
                         else round(extract(epoch from (wake_time - bedtime)) / 60)::integer
                       end
                     ) stored,
  fell_asleep_slowly boolean,                            -- "Demorei a adormecer?" (opcional)
  created_at         timestamptz not null default now(),
  -- Regra de segurança: acordar tem de ser depois de deitar
  constraint wake_after_bed check (wake_time is null or wake_time > bedtime)
);

-- Índice para ordenar/filtrar rapidamente por data
create index if not exists sleep_sessions_bedtime_idx on public.sleep_sessions (bedtime desc);

-- 1b) Dar acesso à tabela através da API (necessário em projetos novos,
--     onde "Grant API access to new tables automatically" vem desligado)
grant select, insert, update, delete on public.sleep_sessions to anon, authenticated;

-- 2) Segurança (Row Level Security)
--    A app não tem login: qualquer pessoa com o URL + chave pública pode ler/escrever.
--    Para uma app pessoal é aceitável — NÃO partilhes os links das apps publicamente.
alter table public.sleep_sessions enable row level security;

drop policy if exists "acesso publico leitura"  on public.sleep_sessions;
drop policy if exists "acesso publico inserir"  on public.sleep_sessions;
drop policy if exists "acesso publico editar"   on public.sleep_sessions;
drop policy if exists "acesso publico apagar"   on public.sleep_sessions;

create policy "acesso publico leitura" on public.sleep_sessions for select using (true);
create policy "acesso publico inserir" on public.sleep_sessions for insert with check (true);
create policy "acesso publico editar"  on public.sleep_sessions for update using (true) with check (true);
create policy "acesso publico apagar"  on public.sleep_sessions for delete using (true);

-- 3) Tempo real: o dashboard do PC recebe as alterações ao segundo
do $$
begin
  alter publication supabase_realtime add table public.sleep_sessions;
exception when duplicate_object then
  null; -- já estava ativo
end $$;

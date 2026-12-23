-- Linked phones for the darts scorer. Lives in the expenses project but touches nothing of it.
-- SQL Editor -> New query -> paste all of this -> Run. Safe to run again.
create table if not exists public.darts (
  code    text primary key,
  rev     bigint not null,
  state   jsonb not null,
  updated timestamptz not null default now()
);
-- No policies and no grants: the table can't be read or written directly, only through the two functions below.
alter table public.darts enable row level security;
revoke all on public.darts from anon, authenticated;

create or replace function public.darts_get(p_code text) returns jsonb
language sql security definer set search_path = public stable as $$
  select jsonb_build_object('rev', rev, 'state', state) from darts where code = p_code;
$$;

-- Saves only if nobody else has saved since the copy this phone was working from (p_base).
-- Always answers with ok, and when refused also with the newer copy.
create or replace function public.darts_put(p_code text, p_base bigint, p_rev bigint, p_state jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if p_code !~ '^[A-Z2-9]{6}$' or pg_column_size(p_state) > 200000 then
    raise exception 'bad request';
  end if;
  insert into darts as d (code, rev, state) values (p_code, p_rev, p_state)
  on conflict (code) do update set rev = excluded.rev, state = excluded.state, updated = now()
    where d.rev <= p_base and excluded.rev > d.rev;
  if found then
    return jsonb_build_object('ok', true);
  end if;
  return (select jsonb_build_object('ok', false, 'rev', rev, 'state', state) from darts where code = p_code);
end $$;

revoke all on function public.darts_get(text), public.darts_put(text, bigint, bigint, jsonb) from public;
grant execute on function public.darts_get(text), public.darts_put(text, bigint, bigint, jsonb) to anon, authenticated;

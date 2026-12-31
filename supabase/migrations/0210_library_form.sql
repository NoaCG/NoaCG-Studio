set lock_timeout = '2s';
set statement_timeout = '30s';

-- WHICH FORM AN ACCOUNT'S LIBRARY IS STORED IN, IN THE BROWSER.
--
-- WHY. A library stored one value per record makes a save as cheap as what it changed, and today only a setting
-- typed in the browser moves one there. This lets the libraries of accounts move in groups, and back
-- (docs/work-specs/per-document-library-storage/spec.md, step 3; the page's side is src/app/libraryForm.ts).
--
-- THE SWITCH is the row `library_form` in system_settings:
--   {"form": "stay" | "records" | "text", "share": 0-100, "accounts": ["<account id>", ...]}
--   stay     every library stays in the form it is in. Also: no row, or one that does not read.
--   records  the named accounts move, and `share` percent of all accounts, a whole number. A larger share only adds to it.
--   text     every account's library goes back, with all later edits.
-- THIS FILE WRITES NO ROW, so it starts off.
--
-- `library_form` answers one word for the caller's own account, never the share or who is named. With the question
-- the page may say how its last move went. That is counted per day, without an account, as a hint for people;
-- nothing acts on it, because any signed-in person could send a wrong word.
--
-- NOT LIVE PATH. Asked by the Home page only. One new table, one new function.
-- Revert: drop both; a page that gets no answer moves nothing.

create table public.library_form_results (
  day    date    not null default current_date,
  result text    not null check (result in ('records done', 'records no-room', 'records cannot', 'records failed',
                                            'text done', 'text no-room', 'text cannot', 'text failed')),
  times  integer not null default 1 check (times > 0),
  primary key (day, result)
);
comment on table public.library_form_results is
  'How moves of a library to the other stored form went, counted per day without an account.';
alter table public.library_form_results enable row level security;
revoke all on table public.library_form_results from public, anon, authenticated, service_role;
grant select on table public.library_form_results to service_role;

create or replace function public.library_form(p_result text default null)
returns text
language plpgsql security definer set search_path = '' volatile as $$
declare
  v_me    uuid := auth.uid();
  v_row   jsonb;
  v_share numeric;
begin
  if v_me is null then return 'stay'; end if;
  if p_result in ('records done', 'records no-room', 'records cannot', 'records failed',
                  'text done', 'text no-room', 'text cannot', 'text failed') then
    insert into public.library_form_results as r (result) values (p_result)
      on conflict (day, result) do update set times = least(r.times, 2147483646) + 1;
  end if;

  select s.value into v_row from public.system_settings s where s.key = 'library_form';
  if v_row->>'form' = 'text' then return 'text'; end if;
  if v_row->>'form' is distinct from 'records' or jsonb_typeof(v_row->'share') is distinct from 'number' then return 'stay'; end if;
  v_share := (v_row->>'share')::numeric;
  if v_share < 0 or v_share > 100 or v_share <> trunc(v_share) then return 'stay'; end if;
  if jsonb_typeof(v_row->'accounts') = 'array' and v_row->'accounts' ? v_me::text then return 'records'; end if;
  -- A number from 0 to 99 that is the account's own for good.
  if ('x' || substr(md5('library_form:' || v_me::text), 1, 7))::bit(28)::integer % 100 < v_share then return 'records'; end if;
  return 'stay';
end $$;
revoke all on function public.library_form(text) from public, anon, authenticated;
grant execute on function public.library_form(text) to authenticated;

-- Self-check, undone by a sentinel the block catches.
do $$
declare
  v_a uuid := '00000000-0210-4000-8000-000000000001';
  v_b uuid := '00000000-0210-4000-8000-000000000002';
  v_was text := current_setting('request.jwt.claims', true);
  v_case record;
  v_n integer;
  function_name constant text := 'public.library_form(text)';
begin
  if has_function_privilege('anon', function_name, 'execute') or not has_function_privilege('authenticated', function_name, 'execute')
     or has_table_privilege('anon', 'public.library_form_results', 'select, insert, update, delete')
     or has_table_privilege('authenticated', 'public.library_form_results', 'select, insert, update, delete') then
    raise exception '0210: the grants are not as they should be';
  end if;
  begin
    delete from public.system_settings where key = 'library_form';
    perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
    if public.library_form() <> 'stay' then raise exception '0210: no row must mean stay'; end if;
    insert into public.system_settings (key, value) values ('library_form', '{}');
    for v_case in select * from (values
      ('"garbage"'::jsonb, 'stay'), ('null', 'stay'), ('[]', 'stay'), ('{"form": "other", "share": 100}', 'stay'),
      ('{"form": "stay", "share": 100}', 'stay'), ('{"form": "records"}', 'stay'), ('{"form": "records", "share": "100"}', 'stay'),
      ('{"form": "records", "share": 101}', 'stay'), ('{"form": "records", "share": -1}', 'stay'), ('{"form": "records", "share": 99.5}', 'stay'),
      ('{"form": "records", "share": 0}', 'stay'), ('{"form": "records", "share": 100}', 'records'),
      ('{"form": "records", "share": 0, "accounts": "00000000-0210-4000-8000-000000000001"}', 'stay'),
      ('{"form": "records", "share": 0, "accounts": ["00000000-0210-4000-8000-000000000001"]}', 'records'),
      ('{"form": "text"}', 'text'), ('{"form": "text", "share": 0}', 'text')
    ) as t(value, answer) loop
      update public.system_settings set value = v_case.value where key = 'library_form';
      if public.library_form() is distinct from v_case.answer then
        raise exception '0210: % must answer %', v_case.value, v_case.answer;
      end if;
    end loop;

    -- Only the named one.
    update public.system_settings set value = jsonb_build_object('form', 'records', 'share', 0, 'accounts', jsonb_build_array(v_a)) where key = 'library_form';
    perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
    if public.library_form() <> 'stay' then raise exception '0210: an account that is not named moved'; end if;
    -- A share is that share, and a larger one keeps everybody who was in.
    create temporary table form_probe on commit drop as
      select gen_random_uuid() as id, false as fifth, false as half from generate_series(1, 2000);
    for v_case in select id from form_probe loop
      perform set_config('request.jwt.claims', json_build_object('sub', v_case.id, 'role', 'authenticated')::text, true);
      update public.system_settings set value = '{"form": "records", "share": 20}' where key = 'library_form';
      update form_probe set fifth = public.library_form() = 'records' where id = v_case.id;
      update public.system_settings set value = '{"form": "records", "share": 50}' where key = 'library_form';
      update form_probe set half = public.library_form() = 'records' where id = v_case.id;
    end loop;
    select count(*) into v_n from form_probe where fifth and not half;
    if v_n > 0 then raise exception '0210: a larger share left % out', v_n; end if;
    select count(*) into v_n from form_probe where fifth;
    if v_n not between 280 and 520 then raise exception '0210: a share of 20 took % of 2000', v_n; end if;

    -- Counted, once each time, and only the known words.
    delete from public.library_form_results;
    perform public.library_form('records done'), public.library_form('records done'), public.library_form('text failed'), public.library_form('something else');
    if (select jsonb_object_agg(result, times) from public.library_form_results) is distinct from '{"records done": 2, "text failed": 1}' then
      raise exception '0210: the results are counted wrong';
    end if;
    -- Nobody signed in.
    perform set_config('request.jwt.claims', '', true);
    update public.system_settings set value = '{"form": "text"}' where key = 'library_form';
    if public.library_form('text done') <> 'stay' or (select times from public.library_form_results where result = 'text done') is not null then
      raise exception '0210: answered without an account';
    end if;
    raise exception 'undo the self-check' using errcode = 'ZZ210';
  exception when sqlstate 'ZZ210' then null;
  end;
  perform set_config('request.jwt.claims', coalesce(v_was, ''), true);
end;
$$;

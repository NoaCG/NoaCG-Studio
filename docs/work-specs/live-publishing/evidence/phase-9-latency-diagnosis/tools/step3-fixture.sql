-- One owner, one show with N graphics each carrying ~90 KB of incompressible base64 inline.
insert into auth.users (id, email, aud, role, instance_id, created_at, updated_at)
values ('00000000-0000-4000-8000-0000000000aa', 'bench@noacg.local', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000', now(), now())
on conflict do nothing;
insert into public.system_settings (key, value) values ('partial_writes', '{"on": true}') on conflict (key) do update set value = excluded.value;
\set n :n
create temp table g as
  select i, 'G' || i as key,
         jsonb_build_object('key', 'G' || i, 'html', '<div>' || i || '</div>',
           'assets', jsonb_build_array(jsonb_build_object('path', 'a.png', 'data',
             'data:image/png;base64,' || (select string_agg(md5(random()::text || j::text), '') from generate_series(1, 2900) j)))) as body
  from generate_series(1, :n) i;
delete from public.control_shows where id = :'id';
insert into public.control_shows (id, owner_id, title, output, output_slug)
values (:'id', '00000000-0000-4000-8000-0000000000aa', 'bench', jsonb_build_object('v', 1,
  'cues', (select jsonb_agg(jsonb_build_object('id', 'c' || i, 'label', 'Cue ' || i, 'graphic', 'G' || i)) from g),
  'graphics', (select jsonb_agg(body order by i) from g), 'ver', jsonb_build_object('n', 1, 'h', 'h1', 'at', 't1')), :'slug');
insert into public.control_parts (show_id, digest, body, assets)
  select :'id', 'p' || i, body, array[]::text[] from g on conflict do nothing;
update public.control_shows s set
  published_head = (s.output - 'graphics') || jsonb_build_object('graphics', (select jsonb_agg(jsonb_build_object('key', key, 'p', 'p' || i, 'g', 'g' || i) order by i) from g)),
  published_units = jsonb_build_object('f', 1, 'n', 1)
 where s.id = :'id';
select pg_size_pretty(pg_column_size(output)::bigint) as output_size, pg_column_size(published_head) head_size,
       public.control_head_current(id, published_head, published_ver) current
  from public.control_shows where id = :'id';

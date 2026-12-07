#!/bin/bash
# step3-wal-bench.sh <function> <show id> <graphics>: WAL of 12 publishes in parts, each a one-cue edit,
# each its own transaction, against a show made by step3-fixture.sql (psql -v n=6 -v id=<uuid> -v slug=<slug>).
# DB is the local stack's database container. Prints one "landed bytes" line per call.
# WAL per parts publish (one cue label edited), each call its own transaction. $1 fn, $2 show id, $3 graphics
DB=${DB:-supabase_db_noacg-studio-s0}; FN=$1; ID=$2; N=$3
q() { docker exec -i $DB psql -U postgres -qAt -v ON_ERROR_STOP=1; }
CLAIMS="select set_config('request.jwt.claims', '{\"sub\":\"00000000-0000-4000-8000-0000000000aa\",\"role\":\"authenticated\"}', false);"
# Setup: a whole head publish over the current stamp, so the maps are valid.
q >/dev/null <<SQL
$CLAIMS
select public.$FN('$ID', (select (published_ver->>'n')::bigint from public.control_shows where id='$ID'), (select published_ver->>'at' from public.control_shows where id='$ID'),
  jsonb_build_object('n', (select (published_ver->>'n')::int+1 from public.control_shows where id='$ID'), 'h', 'setup', 'at', 'setup-$FN'),
  jsonb_build_object('whole', (select published_head - 'ver' from public.control_shows where id='$ID'),
     'units', jsonb_build_object('f',1,'m',jsonb_build_object('cues', jsonb_build_object('by','id','order',(select jsonb_agg('c'||i) from generate_series(1,$N) i),'d','{}'::jsonb)))),
  jsonb_build_object('whole', '[]'::jsonb, 'units', '{"f":1,"m":{}}'::jsonb), '[]', '{"bindings":{},"sources":[],"collections":[]}');
SQL
for k in $(seq 1 12); do
q <<SQL
$CLAIMS
select pg_current_wal_insert_lsn() as a \gset
select (public.$FN('$ID', (select (published_ver->>'n')::bigint from public.control_shows where id='$ID'), (select published_ver->>'at' from public.control_shows where id='$ID'),
  jsonb_build_object('n', (select (published_ver->>'n')::int+1 from public.control_shows where id='$ID'), 'h', 'e$k', 'at', 'e$k-$FN'),
  jsonb_build_object('ops', jsonb_build_array(jsonb_build_object('m','cues','by','id','put',jsonb_build_array(jsonb_build_object('v',jsonb_build_object('id','c1','label','Edited $k $FN','graphic','G1'),'d','d$k')),'del','[]'::jsonb,'len',$N))),
  '{"ops":[]}', '[]', '{"bindings":{},"sources":[],"collections":[]}'))->>'landed' as landed \gset
select :'landed' || ' ' || pg_wal_lsn_diff(pg_current_wal_insert_lsn(), :'a');
SQL
done | grep '^true '

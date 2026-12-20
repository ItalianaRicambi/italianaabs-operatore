set local lock_timeout = '800ms';
set local statement_timeout = '20s';

-- Campioni aggregati prima e dopo l'orario di lavoro. Nessun testo SQL o dato cliente.
create table private.io_keplero_dic26_gen27 (
 rilevata_at timestamptz primary key, db_bytes bigint not null, reset_db timestamptz, letture_db bigint, hit_db bigint,
 temp_bytes bigint, wal_totale numeric, reset_wal timestamptz, reset_query timestamptz, query_io jsonb, aggiornamenti jsonb
);
alter table private.io_keplero_dic26_gen27 enable row level security;
revoke all on private.io_keplero_dic26_gen27 from public,anon,authenticated,service_role;
insert into private.io_keplero_dic26_gen27 (rilevata_at,db_bytes,reset_db,letture_db,hit_db,temp_bytes,wal_totale,reset_wal,reset_query,query_io,aggiornamenti)
select now(),pg_database_size(current_database()),d.stats_reset,d.blks_read,d.blks_hit,d.temp_bytes,w.wal_bytes,w.stats_reset,i.stats_reset,
  (select jsonb_object_agg(q.queryid::text,jsonb_build_object('dal',q.stats_since,'calls',q.calls,'ms',round(q.total_exec_time),'wal',q.wal_bytes,'tr',q.temp_blks_read,'tw',q.temp_blks_written,'rd',q.shared_blks_read,'wr',q.shared_blks_written,'dirty',q.shared_blks_dirtied))
    from extensions.pg_stat_statements q where q.dbid=d.datid and q.toplevel and q.queryid in (7766251846620019367,5647613434960664854,-693341685439151421,-7425436580622413540,5950154561497521354,-4250641280052666384)),
  (select jsonb_object_agg(s.relname,s.n_tup_upd) from pg_stat_user_tables s where relname in ('keplero_lavori_pratiche','keplero_originali','controlli_ordini_contesto','documenti_preventivo_auto','keplero_esiti_fonti'))
from pg_stat_database d cross join pg_stat_wal w cross join extensions.pg_stat_statements_info i
where d.datname=current_database();
do $setup$
begin
 if exists(select from cron.job where jobname='io-keplero-dic26-gen27') then raise exception 'Duplicate monitor';end if;
 if now() < timestamptz '2027-01-12 17:55:00+00' then
 perform cron.schedule('io-keplero-dic26-gen27','55 6,17 7,8,11,12,21,22,23 1,12 *',$cmd$
do $run$
declare giorno date:=(now() at time zone 'Europe/Rome')::date;
begin
 if giorno in (date '2026-12-21',date '2026-12-22',date '2026-12-23',date '2027-01-07',date '2027-01-08',date '2027-01-11',date '2027-01-12') then
 insert into private.io_keplero_dic26_gen27 (rilevata_at,db_bytes,reset_db,letture_db,hit_db,temp_bytes,wal_totale,reset_wal,reset_query,query_io,aggiornamenti)
select now(),pg_database_size(current_database()),d.stats_reset,d.blks_read,d.blks_hit,d.temp_bytes,w.wal_bytes,w.stats_reset,i.stats_reset,
  (select jsonb_object_agg(q.queryid::text,jsonb_build_object('dal',q.stats_since,'calls',q.calls,'ms',round(q.total_exec_time),'wal',q.wal_bytes,'tr',q.temp_blks_read,'tw',q.temp_blks_written,'rd',q.shared_blks_read,'wr',q.shared_blks_written,'dirty',q.shared_blks_dirtied))
    from extensions.pg_stat_statements q where q.dbid=d.datid and q.toplevel and q.queryid in (7766251846620019367,5647613434960664854,-693341685439151421,-7425436580622413540,5950154561497521354,-4250641280052666384)),
  (select jsonb_object_agg(s.relname,s.n_tup_upd) from pg_stat_user_tables s where relname in ('keplero_lavori_pratiche','keplero_originali','controlli_ordini_contesto','documenti_preventivo_auto','keplero_esiti_fonti'))
from pg_stat_database d cross join pg_stat_wal w cross join extensions.pg_stat_statements_info i
where d.datname=current_database();
 end if;
 if now() >= timestamptz '2027-01-12 17:55:00+00' then perform cron.unschedule('io-keplero-dic26-gen27'); end if;
end;
$run$;
$cmd$);
 end if;
end;
$setup$;

set local lock_timeout = '800ms';
set local statement_timeout = '20s';

do $cron$
declare j record; changed integer:=0;
begin
 if not exists(select from cron.job where jobname='gestisci-code-keplero-ogni-5-minuti' and active
  and schedule='*/5 * * * *' and command='select private.esegui_manutenzione_keplero();'
  and username='postgres' and database=current_database()) then raise exception 'Missing primary job';end if;
 for j in select * from cron.job where jobname in ('gestisci-code-keplero-ogni-5-minuti','controllo-coerenza-keplero','ritenta-preventivi-non-abbinati','recupera-ordini-contestuali-keplero','recupera-offerte-ritiri-assistenza','ritenta-letture-offerte','riprova-prenotazioni-prese')
   and jobname<>'gestisci-code-keplero-ogni-5-minuti' and active=true and schedule='*/5 * * * *'
   and command='select private.esegui_manutenzione_keplero();'
   and username='postgres' and database=current_database()
 loop
  perform cron.alter_job(j.jobid,active:=false);
  changed:=changed+1;
 end loop;
 if changed<>6 then raise exception 'Unexpected duplicate job configuration';end if;
end;
$cron$;

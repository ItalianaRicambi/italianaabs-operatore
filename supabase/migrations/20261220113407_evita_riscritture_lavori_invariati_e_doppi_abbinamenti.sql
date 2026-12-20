set local lock_timeout = '800ms';
set local statement_timeout = '20s';
do $check$
begin
  if md5(pg_get_functiondef('public.conferma_invio_documento_preventivo(uuid,jsonb)'::regprocedure)) is distinct from '97d5559f74124c3de3699ff79edd5e7f' then raise exception 'Unexpected confirmation logic'; end if;
  if md5(pg_get_functiondef('private.aggiorna_lavoro_pratica_k(uuid)'::regprocedure)) is distinct from '00a8e4c19199c93b854ccbdb8b0a672f' then raise exception 'Unexpected definition of aggiorna_lavoro_pratica_k'; end if;
  if md5(pg_get_functiondef('private.aggiorna_lavori_senza_pratica_k()'::regprocedure)) is distinct from 'c8ac4473c4f83dc31a110ad6bad0ec42' then raise exception 'Unexpected definition of aggiorna_lavori_senza_pratica_k'; end if;
  if md5(pg_get_functiondef('private.ritenta_documenti_preventivo()'::regprocedure)) is distinct from 'dd9342f1a5e0bbe93e1a4703753a662a' then raise exception 'Unexpected definition of ritenta_documenti_preventivo'; end if;
end;
$check$;
CREATE OR REPLACE FUNCTION private.aggiorna_lavoro_pratica_k(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare p public.pratiche%rowtype; motivi jsonb:='{}'; prio integer:=3; fonti jsonb; sid uuid;
begin
 select * into p from public.pratiche where id=p_id;
 if p.id is null then return;end if;
 select c.sessione into sid from public.keplero_pratiche_conversazioni c where c.pratica_id=p.id order by collegata_at desc limit 1;
 if coalesce(p.dati_raw#>>'{archiviazione_test,archiviata}','false')<>'true'
  and coalesce(p.dati_raw#>>'{pratica_duplicata,archiviata}','false')<>'true'
  and not exists(select 1 from public.contatti_operativi c where c.attivo and c.blocca_automazioni_commerciali
   and c.telefono_normalizzato=regexp_replace(coalesce(p.telefono,''),'[^0-9]','','g')) then
  if p.tipo_flusso='commerciale' and p.stato_commerciale in ('nuova','raccolta_dati','da_preventivare','preventivo_pronto')
   and p.stato_fatturazione='non_applicabile' then
   motivi:=motivi||jsonb_build_object('richiesta_preventivo',jsonb_build_object('azione',
    case when p.stato_commerciale='richiesta_verifica' then 'Attendere o sollecitare i dati richiesti dall’operatore.'
    when p.stato_commerciale='preventivo_pronto' then 'Verificare e inviare il preventivo preparato.'
    when p.stato_completezza='completa_da_preventivare' then 'Preparare il preventivo.'
    else 'Completare o verificare tecnicamente la richiesta di preventivo; non perderne la presa in carico.' end,
    'dati_mancanti',case when jsonb_typeof(p.dati_raw#>'{payload_live,decisione_sistema,completezza,datiMancanti}')='array' then p.dati_raw#>'{payload_live,decisione_sistema,completezza,datiMancanti}' else '[]'::jsonb end,
    'nota',p.nota_incompletezza,'verifica_tecnica',
    p.stato_commerciale in ('nuova','raccolta_dati') and p.stato_completezza<>'completa_da_preventivare'
    and not p.blocco_operatore and not p.blocco_classificazione_operatore
    and nullif(p.targa,'') is not null and nullif(p.descrizione_guasto,'') is not null
    and (jsonb_array_length(case when jsonb_typeof(p.dati_raw->'codici_identificativi_estratti')='array' then p.dati_raw->'codici_identificativi_estratti' else '[]'::jsonb end)>0
     or exists(select 1 from public.codici_identificativi c where c.pratica_id=p.id))));
   prio:=2;
  end if;
  if p.tipo_flusso='commerciale' and p.stato_commerciale in ('preventivo_inviato','attesa_cliente') and p.preventivo_inviato_at is null then
   motivi:=motivi||jsonb_build_object('invio_da_verificare',jsonb_build_object('azione','Verificare la prova e la data di invio senza preparare un duplicato.'));prio:=1;
  end if;
  select jsonb_agg(jsonb_build_object('fonte',e.fonte,'chiave',e.chiave,'codice',e.codice,'motivo',e.motivo,'data',e.data_fonte)
   order by e.data_fonte desc) into fonti from public.keplero_esiti_fonti e where e.pratica_id=p.id
   and e.stato in ('ricevuto','da_verificare','in_attesa') and e.codice not in ('attesa_cliente','dati_amministrativi');
  if fonti is not null then
   motivi:=motivi||jsonb_build_object('eventi_senza_esito',jsonb_build_object('azione','Verificare gli eventi e completare l’azione indicata.','fonti',fonti));
   prio:=1;
   if exists(select 1 from public.keplero_esiti_fonti where pratica_id=p.id and codice in ('consenso_non_registrato','errore_elaborazione')
    and stato in ('ricevuto','in_attesa','da_verificare')) then prio:=0;end if;
  end if;
 end if;
 if motivi<>'{}'::jsonb then
  insert into public.keplero_lavori_pratiche(chiave,pratica_id,sessione,priorita,motivi)
  values('pratica:'||p.id,p.id,sid,prio,motivi)
  on conflict(chiave) do update set sessione=coalesce(excluded.sessione,public.keplero_lavori_pratiche.sessione),
   stato=case when public.keplero_lavori_pratiche.stato='risolta' then 'aperta' else public.keplero_lavori_pratiche.stato end,
   motivi=excluded.motivi,priorita=excluded.priorita,ultimo_controllo_at=now(),risolta_at=null,
   scadenza_at=case when public.keplero_lavori_pratiche.stato='risolta' then now()+interval '5 minutes' else public.keplero_lavori_pratiche.scadenza_at end,
   versione=public.keplero_lavori_pratiche.versione+case when public.keplero_lavori_pratiche.motivi is distinct from excluded.motivi then 1 else 0 end
  -- Il segnale di esecuzione globale resta su keplero_stato_riconciliazione.
  where public.keplero_lavori_pratiche.stato='risolta' or public.keplero_lavori_pratiche.risolta_at is not null
     or public.keplero_lavori_pratiche.motivi is distinct from excluded.motivi
     or public.keplero_lavori_pratiche.priorita is distinct from excluded.priorita
     or public.keplero_lavori_pratiche.ultimo_controllo_at is null
     or public.keplero_lavori_pratiche.ultimo_controllo_at <= now()-interval '1 hour'
     or (excluded.sessione is not null and public.keplero_lavori_pratiche.sessione is distinct from excluded.sessione);
 else
  update public.keplero_lavori_pratiche set stato='risolta',motivi='{}',risolta_at=coalesce(risolta_at,now()),ultimo_controllo_at=now(),
   versione=versione+case when stato<>'risolta' then 1 else 0 end where pratica_id=p.id and (stato is distinct from 'risolta' or keplero_lavori_pratiche.motivi is distinct from '{}'::jsonb or risolta_at is null
     or ultimo_controllo_at is null or ultimo_controllo_at <= now()-interval '1 hour');
 end if;
end; $function$;

CREATE OR REPLACE FUNCTION private.aggiorna_lavori_senza_pratica_k()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 -- Una scheda per conversazione, anche quando non esiste ancora la pratica.
 insert into public.keplero_lavori_pratiche(chiave,sessione,priorita,motivi)
 select coalesce('chat:'||sessione,fonte||':'||chiave),sessione,
  min(case when codice='consenso_non_registrato' then 0 else 1 end),
  jsonb_build_object('da_associare',jsonb_build_object('azione','Identificare l’episodio e completare la richiesta.',
   'fonti',jsonb_agg(jsonb_build_object('fonte',fonte,'chiave',chiave,'codice',codice,'motivo',motivo,'data',data_fonte) order by data_fonte desc)))
 from public.keplero_esiti_fonti where pratica_id is null and stato in ('ricevuto','in_attesa','da_verificare')
 group by coalesce('chat:'||sessione,fonte||':'||chiave),sessione
 on conflict(chiave) do update set motivi=excluded.motivi,priorita=excluded.priorita,ultimo_controllo_at=now(),risolta_at=null,
  stato=case when public.keplero_lavori_pratiche.stato='risolta' then 'aperta' else public.keplero_lavori_pratiche.stato end,
  versione=public.keplero_lavori_pratiche.versione+case when public.keplero_lavori_pratiche.motivi is distinct from excluded.motivi then 1 else 0 end
  -- Il segnale di esecuzione globale resta su keplero_stato_riconciliazione.
  where public.keplero_lavori_pratiche.stato='risolta' or public.keplero_lavori_pratiche.risolta_at is not null
     or public.keplero_lavori_pratiche.motivi is distinct from excluded.motivi
     or public.keplero_lavori_pratiche.priorita is distinct from excluded.priorita
     or public.keplero_lavori_pratiche.ultimo_controllo_at is null
     or public.keplero_lavori_pratiche.ultimo_controllo_at <= now()-interval '1 hour';
 update public.keplero_lavori_pratiche l set stato='risolta',motivi='{}',risolta_at=coalesce(risolta_at,now()),ultimo_controllo_at=now()
 where l.pratica_id is null and (stato is distinct from 'risolta' or motivi is distinct from '{}'::jsonb or risolta_at is null
     or ultimo_controllo_at is null or ultimo_controllo_at <= now()-interval '1 hour') and not exists(select 1 from public.keplero_esiti_fonti e
  where e.pratica_id is null and e.stato in ('ricevuto','in_attesa','da_verificare')
   and coalesce('chat:'||e.sessione,e.fonte||':'||e.chiave)=l.chiave);
end; $function$;

CREATE OR REPLACE FUNCTION private.ritenta_documenti_preventivo()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare d record; n integer:=0;
begin
 -- Stesso lock del coordinatore: nessuna attesa e nessun lock sulle pratiche se occupato.
 if not pg_catalog.pg_try_advisory_xact_lock(20261015,94749) then return 0; end if;
 for d in select id,prova_invio from public.documenti_preventivo_auto where stato<>'inviato'
 and (ultimo_tentativo_at is null or ultimo_tentativo_at<now()-interval '4 minutes')
 -- Ritardo limitato ai documenti storici privi sia di prova che di pratica.
 and (stato <> 'da_abbinare' or prova_invio is not null or pratica_id is not null
      or ricevuto_at is null or ricevuto_at >= now()-interval '14 days'
      or ultimo_tentativo_at is null or ultimo_tentativo_at <= now()-interval '1 hour'
      or exists(select from public.keplero_originali k where k.sha256_pdf=documenti_preventivo_auto.sha256_pdf
        and k.targa_pdf=documenti_preventivo_auto.targa and k.direzione='uscita' and k.tipo='file' and not k.modificato
        and k.ricevuto_at >= documenti_preventivo_auto.ultimo_tentativo_at)
      or exists(select from public.pratiche p where upper(regexp_replace(coalesce(p.targa,''),'[^A-Za-z0-9]','','g'))=documenti_preventivo_auto.targa
        and p.updated_at>=documenti_preventivo_auto.ultimo_tentativo_at))
 order by ultimo_tentativo_at nulls first limit 100
 loop
  -- conferma_invio_documento_preventivo effettua già l'abbinamento.
  if d.prova_invio is not null then perform public.conferma_invio_documento_preventivo(d.id,d.prova_invio);
  else perform private.abbina_documento_preventivo(d.id); end if;
  n:=n+1;
 end loop;
 return n;
end; $function$;

-- Esegue i due percorsi della coda in una sottotransazione sempre annullata.
do $probe$
declare r record;
begin
 begin
  for r in (select distinct on (stato) pratica_id from public.keplero_lavori_pratiche where pratica_id is not null order by stato,chiave) loop
    perform private.aggiorna_lavoro_pratica_k(r.pratica_id);
  end loop;
  perform private.aggiorna_lavori_senza_pratica_k();
  raise exception using errcode='ZX701', message='rollback probe';
 exception when sqlstate 'ZX701' then null;
 end;
end;
$probe$;

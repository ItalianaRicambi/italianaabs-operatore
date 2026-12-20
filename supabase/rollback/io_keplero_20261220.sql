-- Ripristino manuale controllato delle ottimizzazioni del 20 dicembre 2026.
-- Eseguire solo se autorizzato. Interruzione automatica se sono cambiate le funzioni.
-- Mantiene i campioni aggregati già raccolti. Non modifica dati operativi o piano.
begin;
set local lock_timeout='800ms';
do $guard$
begin
  if md5(pg_get_functiondef('private.candidati_coerenza_keplero()'::regprocedure)) is distinct from 'a74959bf67f5a786841f35a3196490f0' then raise exception 'Changed function candidati_coerenza_keplero'; end if;
  if md5(pg_get_functiondef('private.aggiorna_lavori_senza_pratica_k()'::regprocedure)) is distinct from '9a0963ba8fd092cbe04576a4b297904e' then raise exception 'Changed function aggiorna_lavori_senza_pratica_k'; end if;
  if md5(pg_get_functiondef('private.aggiorna_lavoro_pratica_k(uuid)'::regprocedure)) is distinct from '333d5afbd904005dab0b3ec83edb09df' then raise exception 'Changed function aggiorna_lavoro_pratica_k'; end if;
  if md5(pg_get_functiondef('private.ritenta_documenti_preventivo()'::regprocedure)) is distinct from '10b35cf65231e77f2b5f4cb442baed1f' then raise exception 'Changed function ritenta_documenti_preventivo'; end if;
  if md5(pg_get_functiondef('private.accoda_ordine_contesto()'::regprocedure)) is distinct from '23a4f602e7437cec1c945d26c9b6e1e2' then raise exception 'Changed function accoda_ordine_contesto'; end if;
  if md5(pg_get_functiondef('public.registra_originali_k(uuid,uuid,jsonb)'::regprocedure)) is distinct from 'e3ae8e3052fb8a4682aa645ba7af5e6a' then raise exception 'Changed function registra_originali_k'; end if;
end;
$guard$;

-- campioni_io_aggregati_sette_giorni_operativi
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
select cron.unschedule(jobid) from cron.job where jobname='io-keplero-dic26-gen27';
-- Conservare i soli campioni aggregati per il confronto finale.



-- riduci_riscritture_snapshot_preservando_verifiche_e_sdi
set local lock_timeout = '800ms';
set local statement_timeout = '20s';

CREATE OR REPLACE FUNCTION private.accoda_ordine_contesto()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 insert into private.controlli_ordini_contesto(pratica_id,richiesta_at)
 select distinct pratica_id,clock_timestamp() from public.keplero_pratiche_conversazioni where sessione=new.sessione
 on conflict(pratica_id) do update set richiesta_at=excluded.richiesta_at;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.registra_originali_k(p_lease uuid, p_sessione uuid, p_messaggi jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare x jsonb; v_id text; m record;
begin
 -- Il lotto resta valido durante la registrazione, senza serializzare chat diverse.
 perform 1 from public.keplero_recupero_originali where lease=p_lease and scade_at>now() for share;
 if not found then raise exception 'Lettura scaduta';end if;
 -- Una sola registrazione per chat: il proprietario del lotto non cambia a metà.
 perform 1 from public.keplero_sessioni_originali where sessione=p_sessione and lease=p_lease for update;
 if not found then raise exception 'Lettura scaduta';end if;
 if jsonb_typeof(p_messaggi)<>'array' or jsonb_array_length(p_messaggi)>5000 then raise exception 'Snapshot non valido';end if;
 if exists(select 1 from jsonb_array_elements(p_messaggi) a group by a->>'id' having count(*)>1) then raise exception 'ID duplicati';end if;
 for x in select value from jsonb_array_elements(p_messaggi) loop
  v_id:=x->>'id';
  if v_id is null or v_id!~'^[A-Za-z0-9_-]{1,100}$' or x->>'impronta'!~'^[a-f0-9]{64}$' or (
    (length(x->>'testo') > 30000 or (
      x->>'tipo' = 'email' and octet_length(x->>'testo') > 30000
      and length(x->>'testo') + regexp_count(x->>'testo','[\U00010000-\U0010ffff]') > 30000
    )) and not coalesce(
      x->>'tipo' = 'email'
      and octet_length(x->>'testo') <= 131072
      and x->>'impronta' = encode(sha256(convert_to(concat(
        '[', to_jsonb(p_sessione::text), ',', to_jsonb(v_id), ',', x#>'{originale,timestamp}',
        ',', x#>'{originale,sender}', ',', coalesce(x#>'{originale,sender_type}', 'null'::jsonb),
        ',', x#>'{originale,type}', ',', x#>'{originale,content}', ']'
      ), 'UTF8')), 'hex'), false)
  ) or (x->>'data')::timestamptz>now()+interval '5 minutes' then raise exception 'Originale non valido';end if;
  if exists(select 1 from public.keplero_originali where sessione=p_sessione and messaggio_id=v_id and impronta<>x->>'impronta' and coalesce(revisione->>'impronta','')<>x->>'impronta') then
   update public.keplero_verifiche_originali set esito='da_verificare',operatore=null,verificata_at=null,updated_at=now() where sessione=p_sessione and messaggio_id=v_id
     and not ((esito in ('archiviata','preservata','recuperata') or operatore is not null or verificata_at is not null)
       and motivo ~ '^(Pagamento dichiarato|Riferimento al pagamento|Allegato indicato dal cliente come contabile|Il cliente menziona una contabile|Possibile contabile rilevata)')
     and not ((esito in ('archiviata','preservata') or operatore is not null or verificata_at is not null)
       and (exists(select from private.scelta_nominale_precedente_k(p_sessione,(x->>'data')::timestamptz,v_id))
         or exists(select from public.keplero_originali o where o.sessione=p_sessione and o.messaggio_id=v_id
             and private.scelta_nominale_modulo_proprio(o.testo))));
  end if;
  insert into public.keplero_originali(sessione,messaggio_id,data_messaggio,data_originale,direzione,tipo,testo,impronta,candidato,revoca,targa_pdf,sha256_pdf,originale,consegna)
  values(p_sessione,v_id,(x->>'data')::timestamptz,x->>'data_originale',x->>'direzione',x->>'tipo',x->>'testo',x->>'impronta',((x->>'candidato')::boolean or (x->>'direzione'='entrata' and
       ((x->>'tipo'='text' and coalesce(private.espressione_pagamento_cliente_k(x->>'testo') in ('contabile','dichiarazione'),false))
        or (x->>'tipo' in ('image','file','document') and (private.indizio_contabile_immagine_k(x->'originale') or coalesce(private.espressione_pagamento_cliente_k(
           coalesce(x#>>'{originale,whatsapp_message,image,caption}',x#>>'{originale,whatsapp_message,document,caption}'))='contabile',false)))))
    or (x->>'direzione'='entrata' and x->>'tipo'='text'
    and private.scelta_nominale_modulo_proprio(x->>'testo'))),(x->>'revoca')::boolean,x->>'targa_pdf',x->>'sha256_pdf',x->'originale',jsonb_build_object('whatsapp_message',x->'originale'->'whatsapp_message','metadata',x->'originale'->'metadata'))
  on conflict(sessione,messaggio_id) do update set
   consegna=excluded.consegna,
   modificato=public.keplero_originali.modificato or public.keplero_originali.impronta<>excluded.impronta,
   revisione=case when public.keplero_originali.impronta<>excluded.impronta then x else public.keplero_originali.revisione end,
   candidato=public.keplero_originali.candidato or excluded.candidato or public.keplero_originali.impronta<>excluded.impronta,
   targa_pdf=case when public.keplero_originali.impronta=excluded.impronta and not public.keplero_originali.modificato then coalesce(public.keplero_originali.targa_pdf,excluded.targa_pdf) else public.keplero_originali.targa_pdf end,
   sha256_pdf=case when public.keplero_originali.impronta=excluded.impronta then coalesce(public.keplero_originali.sha256_pdf,excluded.sha256_pdf) else public.keplero_originali.sha256_pdf end;
 end loop;
 if exists(select from public.keplero_verifiche_originali v join public.keplero_originali n using(sessione,messaggio_id)
            where v.sessione=p_sessione and v.esito='recuperata' and private.scelta_nominale_modulo_proprio(n.testo)) then
   update public.keplero_originali n set candidato=true where n.sessione=p_sessione and not n.candidato
   and n.data_messaggio>now()-interval '30 days' and n.direzione='entrata' and n.tipo='text'
   and (private.variazione_scelta_nominale_k(n.testo) or (n.modificato and private.variazione_scelta_nominale_k(n.revisione->>'testo')))
   and exists(select from private.scelta_nominale_precedente_k(p_sessione,n.data_messaggio,n.messaggio_id));
 end if;
 for m in select messaggio_id from public.keplero_originali where sessione=p_sessione and candidato and data_messaggio>now()-interval '30 days' order by data_messaggio desc,messaggio_id desc loop
  begin
   perform private.valuta_originale_k(p_sessione,m.messaggio_id);
  exception when others then
   insert into public.keplero_verifiche_originali(sessione,messaggio_id,esito,motivo)
   values(p_sessione,m.messaggio_id,'da_verificare','Errore nella regola: originale conservato, verifica operatore richiesta.')
   on conflict(sessione,messaggio_id) do update set esito='da_verificare',motivo=excluded.motivo,updated_at=now();
  end;
 end loop;
 update public.keplero_sessioni_originali set ultimo_successo_at=now(),errore=null,messaggi=jsonb_array_length(p_messaggi) where sessione=p_sessione;
 return jsonb_build_object('esito','completato','messaggi',jsonb_array_length(p_messaggi));
end; $function$;


-- indicizza_pdf_in_uscita_e_messaggi_recenti_keplero
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
drop index public.keplero_originali_pdf_uscita_data;
drop index public.keplero_originali_entrata_data;



-- consolida_avvii_identici_manutenzione_keplero
set local lock_timeout = '800ms';
set local statement_timeout = '20s';
do $cron$
declare j record; changed integer:=0;
begin
 if not exists(select from cron.job where jobname='gestisci-code-keplero-ogni-5-minuti' and active
  and schedule='*/5 * * * *' and command='select private.esegui_manutenzione_keplero();'
  and username='postgres' and database=current_database()) then raise exception 'Missing primary job';end if;
 for j in select * from cron.job where jobname in ('gestisci-code-keplero-ogni-5-minuti','controllo-coerenza-keplero','ritenta-preventivi-non-abbinati','recupera-ordini-contestuali-keplero','recupera-offerte-ritiri-assistenza','ritenta-letture-offerte','riprova-prenotazioni-prese')
   and jobname<>'gestisci-code-keplero-ogni-5-minuti' and active=false and schedule='*/5 * * * *'
   and command='select private.esegui_manutenzione_keplero();'
   and username='postgres' and database=current_database()
 loop
  perform cron.alter_job(j.jobid,active:=true);
  changed:=changed+1;
 end loop;
 if changed<>6 then raise exception 'Unexpected duplicate job configuration';end if;
end;
$cron$;



-- evita_riscritture_lavori_invariati_e_doppi_abbinamenti
set local lock_timeout = '800ms';
set local statement_timeout = '20s';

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
 and (ultimo_tentativo_at is null or ultimo_tentativo_at<now()-interval '4 minutes') order by ultimo_tentativo_at nulls first limit 100
 loop
  perform private.abbina_documento_preventivo(d.id);
  if d.prova_invio is not null then perform public.conferma_invio_documento_preventivo(d.id,d.prova_invio); end if;
  n:=n+1;
 end loop;
 return n;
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
  versione=public.keplero_lavori_pratiche.versione+case when public.keplero_lavori_pratiche.motivi is distinct from excluded.motivi then 1 else 0 end;
 update public.keplero_lavori_pratiche l set stato='risolta',motivi='{}',risolta_at=coalesce(risolta_at,now()),ultimo_controllo_at=now()
 where l.pratica_id is null and not exists(select 1 from public.keplero_esiti_fonti e
  where e.pratica_id is null and e.stato in ('ricevuto','in_attesa','da_verificare')
   and coalesce('chat:'||e.sessione,e.fonte||':'||e.chiave)=l.chiave);
end; $function$;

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
   versione=public.keplero_lavori_pratiche.versione+case when public.keplero_lavori_pratiche.motivi is distinct from excluded.motivi then 1 else 0 end;
 else
  update public.keplero_lavori_pratiche set stato='risolta',motivi='{}',risolta_at=coalesce(risolta_at,now()),ultimo_controllo_at=now(),
   versione=versione+case when stato<>'risolta' then 1 else 0 end where pratica_id=p.id;
 end if;
end; $function$;


-- limita_pratiche_coerenza_agli_eventi_della_finestra
set local lock_timeout = '800ms';
set local statement_timeout = '20s';

CREATE OR REPLACE FUNCTION private.candidati_coerenza_keplero()
 RETURNS TABLE(chiave text, pratica_id uuid, event_id bigint, regola text, descrizione text, evidenza text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
with eventi_base as materialized (
  select e.*, lower(trim(coalesce(e.payload->>'ultimo_messaggio_cliente', e.payload->>'messaggio_cliente', e.payload->>'messaggio', ''))) as testo
  from public.keplero_live_events e
  where e.created_at >= private.inizio_finestra_controllo_keplero(now(),48)
    and e.created_at < now() - interval '10 minutes'
), eventi as materialized (
 select b.*,private.dati_fiscali_cliente(b.testo) as controllo_dati_fiscali,
 (b.testo ~ '(\m(bonifico|pagamento|saldo)\M.{0,40}\m(fatto|effettuat|eseguit|inviat)|\m(ho|abbiamo)\M.{0,30}\m(pagato|saldato)\M)'
 and b.testo !~ '(\m(non|se|domani|quando)\M|faro|farò|provvedo|provveder)') as controllo_pagamento
 from eventi_base b
), ultime as (
  select distinct on (e.pratica_id) e.* from eventi e
  where e.pratica_id is not null order by e.pratica_id, e.id desc
), pratiche as (
  select p.*, q.inviato_at as ultimo_preventivo_at
  from public.pratiche p
  left join lateral (
    select max(coalesce(pv.inviato_at,pv.creato_at)) inviato_at
    from public.preventivi pv where pv.pratica_id=p.id and pv.stato in ('inviato','accettato')
  ) q on true
  where coalesce(p.dati_raw #>> '{archiviazione_test,archiviata}', 'false') <> 'true'
    and coalesce(p.dati_raw #>> '{pratica_duplicata,archiviata}', 'false') <> 'true'
    and p.stato_commerciale::text not in ('rifiutato','chiuso')
    and not exists (
      select 1 from public.contatti_operativi c where c.attivo and c.blocca_automazioni_commerciali
      and c.telefono_normalizzato = regexp_replace(coalesce(p.telefono,''),'[^0-9]','','g')
    )
), conferme as (
  select distinct on (p.id) p.id pratica_id,e.id event_id,e.testo
  from pratiche p join eventi e on e.pratica_id=p.id
  where p.tipo_flusso::text='commerciale'
    and p.stato_commerciale::text <> 'ordine_acquisito'
    and p.stato_fatturazione::text not in ('fatturato','da_fatturare')
    and coalesce(p.ultimo_preventivo_at,p.preventivo_inviato_at) is not null
    and e.created_at >= coalesce(p.ultimo_preventivo_at,p.preventivo_inviato_at)
    and private.evidenza_accettazione_controllo(e.testo)
    and not private.rinvio_conferma_per_verifiche(e.testo)
    -- Una revoca successiva sospende la segnalazione della vecchia accettazione.
    and not exists (select 1 from eventi r where r.pratica_id=p.id and r.id>e.id
      and private.revoca_scelta_cliente(r.testo))
  order by p.id,e.id desc
), contestuali as (
  select distinct on (p.id) p.id pratica_id,e.id event_id,e.testo
  from pratiche p join eventi e on e.pratica_id=p.id
  where p.tipo_flusso::text='commerciale'
    and p.stato_commerciale::text in ('preventivo_inviato','attesa_cliente')
    and p.stato_fatturazione::text not in ('fatturato','da_fatturare')
    and coalesce(p.ultimo_preventivo_at,p.preventivo_inviato_at) is not null
    and e.created_at >= coalesce(p.ultimo_preventivo_at,p.preventivo_inviato_at)
    and e.testo ~ '^programma scambio[.! ]*$'
    and exists (select 1 from eventi a where a.pratica_id=p.id and a.id<=e.id
      and a.created_at>=coalesce(p.ultimo_preventivo_at,p.preventivo_inviato_at)
      and a.created_at >= private.inizio_finestra_controllo_keplero(e.created_at,24)
      and a.testo ~ '\m(compro|acquisto|compriamo|acquistiamo)\M'
      and a.testo !~ '(non[[:space:]]+((lo|la)[[:space:]]+)?(compr|acquist)|\mse\M|forse|valutare)')
    and not exists (select 1 from eventi r where r.pratica_id=p.id and r.id>e.id and r.testo ~ '(rifiut|annull|non.{0,25}(accett|compr|acquist))')
  order by p.id,e.id desc
)
select 'ordine:'||c.pratica_id,c.pratica_id,c.event_id,'ordine_non_acquisito',
  'Accettazione letterale dopo il preventivo, ma ordine non acquisito. Verificare offerta e pratica prima di confermare.', left(c.testo,600) from conferme c
union all
select 'contesto:'||c.pratica_id,c.pratica_id,c.event_id,'acquisto_da_verificare',
  'Intenzione di acquisto e scelta Programma Scambio nella stessa pratica. Accettazione da verificare nel contesto.',left(c.testo,600) from contestuali c
union all
select 'completezza:'||p.id,p.id,e.id,'richiesta_completa_non_in_coda',
  'Dati tecnici presenti, ma pratica ancora fuori dalla coda Da preventivare. Verificare eventuali blocchi operatore.',left(e.testo,600)
from pratiche p join ultime e on e.pratica_id=p.id
where p.tipo_flusso::text='commerciale' and p.stato_commerciale::text in ('nuova','raccolta_dati')
  and nullif(trim(p.targa),'') is not null and nullif(trim(p.descrizione_guasto),'') is not null
  and (exists(select 1 from public.codici_identificativi c where c.pratica_id=p.id and nullif(trim(c.codice),'') is not null)
       or exists(select 1 from public.allegati a where a.pratica_id=p.id and nullif(a.url,'') is not null))
  and (p.spie_accese=false or (p.spie_accese=true and exists(select 1 from public.dtc d where d.pratica_id=p.id)))
  and p.ultimo_preventivo_at is null and p.preventivo_inviato_at is null
union all
select 'preventivo:'||p.id,p.id,e.id,'preventivo_non_allineato',
  'Preventivo registrato come inviato, ma pratica ancora in una fase precedente.',left(e.testo,600)
from pratiche p join ultime e on e.pratica_id=p.id
where p.ultimo_preventivo_at is not null and p.stato_commerciale::text in ('nuova','raccolta_dati','da_preventivare','preventivo_pronto')
  and p.stato_fatturazione::text not in ('fatturato','da_fatturare')
union all
select 'allegati:'||p.id,p.id,e.id,'allegati_non_disponibili',
  'K dichiara documenti o immagini senza trasmettere i file. Verificare la conversazione originale.',left(e.testo,600)
from pratiche p join ultime e on e.pratica_id=p.id
where (e.payload->>'allegati_descritti_ma_non_trasmessi'='true' or e.payload->>'stato_lettura_immagini'='file_non_trasmessi_da_keplero')
  and not exists(select 1 from public.allegati a where a.pratica_id=p.id and a.created_at>=e.created_at)
union all
select 'evento:'||e.id,e.pratica_id,e.id,'evento_senza_pratica',
  'Evento ricevuto senza collegamento a una pratica.',left(e.testo,600)
from eventi e where e.pratica_id is null
  and coalesce(e.payload->>'instradamento_sospeso','false') <> 'true'
union all
select 'errore:'||e.id,e.pratica_id,e.id,'errore_elaborazione',
  'Errore nel motore eventi: '||left(coalesce(ep.errore,''),250),left(e.testo,600)
from eventi e join private.keplero_event_processing ep on ep.event_id=e.id where ep.stato='errore'
union all
select 'sospeso:'||e.external_key||':'||md5(coalesce(e.payload->>'marca_veicolo','')||':'||coalesce(e.payload->>'modello_veicolo','')),
  null::uuid,e.id,'nuovo_veicolo_senza_targa',
  'Invio ricevuto ma nuova pratica sospesa: manca la targa. Verificare la conversazione.',left(e.testo,600)
from (select distinct on (external_key,payload->>'marca_veicolo',payload->>'modello_veicolo') *
  from eventi where pratica_id is null and payload->>'instradamento_sospeso'='true'
  order by external_key,payload->>'marca_veicolo',payload->>'modello_veicolo',id desc) e
union all
select distinct on (e.pratica_id) 'scelta_fiscali:'||e.pratica_id,e.pratica_id,e.id,
  'ordine_contestuale_non_acquisito',
  'Scelta di lavorazione seguita da dati fiscali dopo il preventivo, ma ordine non acquisito.',left(e.testo,600)
from eventi e join pratiche p on p.id=e.pratica_id
where private.ordine_da_scelta_e_fiscali(e.id)->>'confermato'='true'
  and not exists (select 1 from eventi r where r.pratica_id=e.pratica_id and r.id>e.id
    and private.revoca_scelta_cliente(r.testo))
union all
select 'pdf_preventivo:'||d.external_id,d.pratica_id,null::bigint,'preventivo_pdf_non_abbinato',
  'PDF ricevuto ma non registrato sulla pratica: '||replace(d.esito,'_',' ')||'.',
  d.nome_file||' | Targa: '||d.targa||' | Data offerta: '||to_char(d.data_offerta at time zone 'Europe/Rome','DD/MM/YYYY HH24:MI')||' | '||coalesce(d.file_url,'')
from public.preventivi_emessi_ricevuti d
where d.risolto_at is null and d.ricevuto_at < now()-interval '10 minutes'
union all
-- Controllo indipendente dal riconoscimento dell'intenzione: segnala anche
-- formulazioni nuove quando i dati fiscali arrivano dopo una vera offerta.
select distinct on (p.id) 'fiscali_dopo_offerta:'||p.id,p.id,e.id,
 'dati_fiscali_senza_ordine',
 'Dati fiscali ricevuti dopo il preventivo ma ordine non acquisito. Verificare la conferma nella conversazione.',
 left(e.testo,600)
from pratiche p join eventi e on e.pratica_id=p.id
where p.tipo_flusso::text='commerciale'
 and p.stato_commerciale::text in ('preventivo_inviato','attesa_cliente')
 and p.stato_fatturazione::text not in ('da_fatturare','fatturato')
 and greatest(p.ultimo_preventivo_at,p.preventivo_inviato_at) is not null
 and e.created_at>=greatest(p.ultimo_preventivo_at,p.preventivo_inviato_at)
 and e.controllo_dati_fiscali
 and not exists(select 1 from eventi r where r.pratica_id=p.id and r.id>=e.id
   and private.revoca_scelta_cliente(r.testo))
union all
select distinct on (p.id) 'fattura_documento:'||p.id,p.id,e.id,
 'fattura_documento_non_allineato',
 'Documento denominato Fattura ricevuto, ma pratica non fatturata. Verificare contenuto, targa e data del PDF prima di allineare.',
 left(e.testo,400)||' | '||coalesce(e.payload->'allegati','[]'::jsonb)::text
from pratiche p join eventi e on e.pratica_id=p.id
where p.tipo_flusso::text='commerciale' and p.stato_fatturazione::text<>'fatturato'
 and exists(
   select 1 from jsonb_array_elements(case when jsonb_typeof(e.payload->'allegati')='array'
     then e.payload->'allegati' else '[]'::jsonb end) a
   where coalesce(a->>'url',a->>'file_url',a#>>'{}','') ~* '(fattura[-_]|fattura%20)'
 )

union all
select distinct on (p.id) 'scelta_offerta:'||p.id,p.id,e.id,'scelta_offerta_senza_ordine',
 'Scelta o approvazione della proposta dopo il preventivo, ma ordine non acquisito. Verificare la conferma e il collegamento alla pratica.',left(e.testo,600)
from pratiche p join eventi e on e.pratica_id=p.id
where p.tipo_flusso::text='commerciale'
 and p.stato_commerciale::text<>'ordine_acquisito'
 and p.stato_fatturazione::text not in ('da_fatturare','fatturato')
 and greatest(p.ultimo_preventivo_at,p.preventivo_inviato_at) is not null
 and e.created_at>=greatest(p.ultimo_preventivo_at,p.preventivo_inviato_at)
 and e.testo ~ '(\m(opzione|proposta|offerta|preventivo)\M.{0,80}(scelt|confermat|accettat|approvat)|\m(scelg|scegli|scelt|va bene|sta bene|conferm|accett|approv).{0,80}\m(opzione|proposta|offerta|preventivo)\M|\mpratica confermata\M)'
 and not private.domanda_su_accettazione(e.testo)
 and not private.rinvio_conferma_per_verifiche(e.testo)
 and e.testo !~ '(non.{0,30}(accett|conferm|approv|proced|scegli|scelg|va bene|sta bene)|\m(se|qualora)\M|valutare|valutando|ci penso|forse)'
 and not exists(select 1 from public.keplero_live_events r where r.pratica_id=p.id and r.id>e.id
  and private.revoca_scelta_cliente(coalesce(r.payload->>'ultimo_messaggio_cliente',r.payload->>'messaggio_cliente',r.payload->>'messaggio','')))
union all
select distinct on (p.id) 'pagamento_ordine:'||p.id,p.id,e.id,'pagamento_senza_ordine',
 'Pagamento comunicato dopo il preventivo, ma ordine non acquisito. Verificare conferma, lavorazione e documenti; il pagamento non acquisisce automaticamente l’ordine.',left(e.testo,600)
from pratiche p join eventi e on e.pratica_id=p.id
where p.tipo_flusso::text='commerciale'
 and p.stato_commerciale::text in ('preventivo_inviato','attesa_cliente')
 and p.stato_fatturazione::text not in ('da_fatturare','fatturato')
 and greatest(p.ultimo_preventivo_at,p.preventivo_inviato_at) is not null
 and e.created_at>=greatest(p.ultimo_preventivo_at,p.preventivo_inviato_at)
 and e.controllo_pagamento

union all select * from private.candidati_flussi_offerta_rientro()
union all select * from private.candidati_errori_flussi()
union all select * from private.candidati_richieste_keplero()
;
$function$;

commit;

set local lock_timeout = '800ms';
set local statement_timeout = '20s';
do $check$
begin
  if md5(pg_get_functiondef('public.registra_originali_k(uuid,uuid,jsonb)'::regprocedure)) is distinct from 'adfe84119584c90bbf4567389641f24e' then raise exception 'Unexpected definition of registra_originali_k'; end if;
  if md5(pg_get_functiondef('private.accoda_ordine_contesto()'::regprocedure)) is distinct from 'd50dc21608b50c0fc20ffc2bb2dd6efd' then raise exception 'Unexpected definition of accoda_ordine_contesto'; end if;
end;
$check$;
CREATE OR REPLACE FUNCTION public.registra_originali_k(p_lease uuid, p_sessione uuid, p_messaggi jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare x jsonb; v_id text; m record; v_accodata boolean:=false;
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
   sha256_pdf=case when public.keplero_originali.impronta=excluded.impronta then coalesce(public.keplero_originali.sha256_pdf,excluded.sha256_pdf) else public.keplero_originali.sha256_pdf end
  -- Una scrittura per snapshot garantisce il controllo del contesto anche a chat invariata.
  -- Conservare i trigger di SDI e conferme tardive sui testi in ingresso.
  where not v_accodata
    or public.keplero_originali.impronta is distinct from excluded.impronta
    or public.keplero_originali.consegna is distinct from excluded.consegna
    or (public.keplero_originali.candidato is not true and excluded.candidato)
    or (public.keplero_originali.targa_pdf is null and excluded.targa_pdf is not null)
    or (public.keplero_originali.sha256_pdf is null and excluded.sha256_pdf is not null)
    or public.keplero_originali.modificato
    or (public.keplero_originali.direzione='entrata' and public.keplero_originali.tipo='text'
       and (public.keplero_originali.data_messaggio >= private.inizio_finestra_controllo_keplero(now(),48)
         or public.keplero_originali.testo ~* '(codice (univoco|destinatario|sdi)|\msdi\M)'))
    or ((public.keplero_originali.direzione='entrata' or public.keplero_originali.targa_pdf is not null)
        and not exists(select from public.keplero_esiti_fonti ef where ef.fonte='originale'
        and ef.chiave=p_sessione::text||':'||v_id
        and ef.impronta=public.keplero_originali.impronta||coalesce(public.keplero_originali.sha256_pdf,'')
          ||public.keplero_originali.modificato::text||coalesce(public.keplero_originali.revisione->>'impronta','')));
  if found then v_accodata:=true; end if;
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

CREATE OR REPLACE FUNCTION private.accoda_ordine_contesto()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 insert into private.controlli_ordini_contesto(pratica_id,richiesta_at)
 select distinct pratica_id,clock_timestamp() from public.keplero_pratiche_conversazioni where sessione=new.sessione
 on conflict(pratica_id) do update set richiesta_at=excluded.richiesta_at
 -- La prima richiesta pendente della stessa istruzione copre le righe successive.
 where private.controlli_ordini_contesto.richiesta_at < statement_timestamp()
    or private.controlli_ordini_contesto.richiesta_at is null
    or private.controlli_ordini_contesto.controllata_at >= private.controlli_ordini_contesto.richiesta_at;
 return new;
end $function$;

do $probe$
declare p_sessione uuid; x jsonb; v_id text; v_accodata boolean:=true; pl record;
begin
 for pl in explain insert into public.keplero_originali(sessione,messaggio_id,data_messaggio,data_originale,direzione,tipo,testo,impronta,candidato,revoca,targa_pdf,sha256_pdf,originale,consegna)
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
   sha256_pdf=case when public.keplero_originali.impronta=excluded.impronta then coalesce(public.keplero_originali.sha256_pdf,excluded.sha256_pdf) else public.keplero_originali.sha256_pdf end
  -- Una scrittura per snapshot garantisce il controllo del contesto anche a chat invariata.
  -- Conservare i trigger di SDI e conferme tardive sui testi in ingresso.
  where not v_accodata
    or public.keplero_originali.impronta is distinct from excluded.impronta
    or public.keplero_originali.consegna is distinct from excluded.consegna
    or (public.keplero_originali.candidato is not true and excluded.candidato)
    or (public.keplero_originali.targa_pdf is null and excluded.targa_pdf is not null)
    or (public.keplero_originali.sha256_pdf is null and excluded.sha256_pdf is not null)
    or public.keplero_originali.modificato
    or (public.keplero_originali.direzione='entrata' and public.keplero_originali.tipo='text'
       and (public.keplero_originali.data_messaggio >= private.inizio_finestra_controllo_keplero(now(),48)
         or public.keplero_originali.testo ~* '(codice (univoco|destinatario|sdi)|\msdi\M)'))
    or ((public.keplero_originali.direzione='entrata' or public.keplero_originali.targa_pdf is not null)
        and not exists(select from public.keplero_esiti_fonti ef where ef.fonte='originale'
        and ef.chiave=p_sessione::text||':'||v_id
        and ef.impronta=public.keplero_originali.impronta||coalesce(public.keplero_originali.sha256_pdf,'')
          ||public.keplero_originali.modificato::text||coalesce(public.keplero_originali.revisione->>'impronta','')))
 loop null; end loop;
 for pl in explain insert into private.controlli_ordini_contesto(pratica_id,richiesta_at)
 select distinct pratica_id,clock_timestamp() from public.keplero_pratiche_conversazioni where sessione=p_sessione
 on conflict(pratica_id) do update set richiesta_at=excluded.richiesta_at
 -- La prima richiesta pendente della stessa istruzione copre le righe successive.
 where private.controlli_ordini_contesto.richiesta_at < statement_timestamp()
    or private.controlli_ordini_contesto.richiesta_at is null
    or private.controlli_ordini_contesto.controllata_at >= private.controlli_ordini_contesto.richiesta_at
 loop null; end loop;
end;
$probe$;

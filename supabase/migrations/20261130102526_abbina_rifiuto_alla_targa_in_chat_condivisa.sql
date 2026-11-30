create or replace function private.riallinea_rifiuti_lavorazione_chat() returns integer
language plpgsql security invoker set search_path='' as $$
declare r record; n integer:=0;
begin
 for r in
 select p.id,m.sessione,m.messaggio_id,m.data_messaggio
 from public.keplero_originali m
 join public.keplero_pratiche_conversazioni c on c.sessione=m.sessione
 join public.pratiche p on p.id=c.pratica_id
 where m.direzione='uscita' and m.tipo='text' and private.rifiuto_lavorazione_chat(m.testo)
 and not m.modificato and m.originale->>'sender_type'='user' and m.consegna#>>'{metadata,origin}'='whatsapp_coexistence'
 and coalesce(m.consegna#>>'{whatsapp_message,status}','') not in ('failed','pending')
 and m.data_messaggio between p.created_at and now()
 and p.tipo_flusso='commerciale' and p.stato_commerciale in ('da_preventivare','raccolta_dati','nuova')
 and p.stato_fatturazione='non_applicabile' and p.ordine_acquisito_at is null and p.preventivo_inviato_at is null
 and p.data_fattura is null and p.ordine_annullato_cliente_at is null and p.shopify_order_id is null
 and not p.blocco_classificazione_operatore and not p.blocco_operatore
 and coalesce(p.dati_raw#>>'{archiviazione_test,archiviata}','false')<>'true'
 and coalesce(p.dati_raw#>>'{pratica_duplicata,archiviata}','false')<>'true'
 and (p.ultima_azione_operatore_at is null or p.ultima_azione_operatore_at<=m.data_messaggio)
 and (not exists(select 1 from public.keplero_pratiche_conversazioni x where x.sessione=c.sessione and x.pratica_id<>p.id)
 or (upper(p.targa) = (select upper(trim(z.testo)) from public.keplero_originali z where z.sessione=m.sessione
       and z.direzione='entrata' and z.data_messaggio between greatest(p.created_at-interval '5 minutes',m.data_messaggio-interval '3 days') and m.data_messaggio
       order by z.data_messaggio desc,z.messaggio_id desc limit 1)
 and not exists(select 1 from public.keplero_pratiche_conversazioni x join public.pratiche altra on altra.id=x.pratica_id
   where x.sessione=c.sessione and altra.id<>p.id and altra.created_at<=m.data_messaggio
   and (altra.created_at>=p.created_at or upper(altra.targa)=upper(p.targa)))))
 and not exists(select 1 from public.preventivi x where x.pratica_id=p.id and x.inviato_at is not null)
 and not exists(select 1 from public.keplero_originali x where x.sessione=m.sessione and x.data_messaggio>m.data_messaggio
   and not (x.tipo='text' and lower(btrim(x.testo)) in ('grazie','grazie.','ok','ok grazie','grazie mille','grazie mille.')))
 order by p.id,m.data_messaggio desc for update of p skip locked
 loop
  perform public.rifiuta_pratica_operatore(r.id,'Rifiuto tecnico comunicato in chat il '||
   to_char(r.data_messaggio at time zone 'Europe/Rome','DD/MM/YYYY HH24:MI')||
   ' (ora italiana). Centralina non revisionabile. Messaggio '||r.messaggio_id||', conversazione '||r.sessione||'.',null);
  n:=n+1;
 end loop;
 return n;
end $$;

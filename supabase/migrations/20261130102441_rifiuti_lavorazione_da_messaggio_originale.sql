-- Un rifiuto completo inviato dall'azienda chiude la richiesta pre-preventivo.
create function private.rifiuto_lavorazione_chat(testo text) returns boolean
language sql immutable strict parallel safe set search_path='' as $$
 select btrim(regexp_replace(lower(replace(testo,'*','')),'[[:space:]]+',' ','g')) =
 $modello$centralina non revisionabile al momento non disponiamo di un servizio di revisione che garantisca con certezza la risoluzione del problema in esame. il nostro team di tecnici lavora ogni giorno per fornire una sempre più vasta gamma di revisioni. anche se oggi non siamo in grado di soddisfare la vostra richiesta, verrà comunque presa in considerazione per i nostri futuri studi e sviluppi. ci dispiace non esserle maggiormente utili. cordiali saluti italiana ricambi$modello$
$$;
create index keplero_rifiuto_lavorazione_chat_idx on public.keplero_originali(sessione,data_messaggio)
where direzione='uscita' and tipo='text' and private.rifiuto_lavorazione_chat(testo);

create function private.riallinea_rifiuti_lavorazione_chat() returns integer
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
 and not exists(select 1 from public.keplero_pratiche_conversazioni x where x.sessione=c.sessione and x.pratica_id<>p.id)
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
revoke all on function private.riallinea_rifiuti_lavorazione_chat() from public,anon,authenticated;
select cron.schedule('rifiuti_lavorazione_chat','*/5 * * * *','select private.riallinea_rifiuti_lavorazione_chat()');

create or replace function private.riallinea_offerte_chat_da_preventivare() returns integer
language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 with aperte as materialized (
  select p.* from public.pratiche p where
  (p.stato_commerciale='da_preventivare' or (p.stato_commerciale in ('nuova','raccolta_dati') and p.stato_completezza='completa_da_preventivare') or
   (p.stato_commerciale in ('raccolta_dati','richiesta_verifica') and p.dati_raw ? 'verifica_targa_offerta_chat'))
  and p.tipo_flusso='commerciale' and p.preventivo_inviato_at is null
  and p.ordine_acquisito_at is null and p.ordine_annullato_cliente_at is null
  and p.stato_fatturazione='non_applicabile' and not p.blocco_operatore
  and not p.blocco_classificazione_operatore and length(p.targa)>=4
  and not (coalesce(p.campi_bloccati_operatore,'{}') && array['stato_commerciale','preventivo_inviato_at'])
  and coalesce(p.dati_raw#>>'{archiviazione_test,archiviata}','false')<>'true'
  and coalesce(p.dati_raw#>>'{pratica_duplicata,archiviata}','false')<>'true'
 ), prove as (
  select p.id,p.stato_commerciale,p.targa,m.sessione,m.messaggio_id,m.data_messaggio,m.targa_pdf,
   case when m.targa_pdf is null or upper(p.targa)=m.targa_pdf then 'preventivo_inviato'
    else 'raccolta_dati' end::public.stato_commerciale esito
  from aperte p join public.keplero_pratiche_conversazioni c on c.pratica_id=p.id
  join public.keplero_originali m on m.sessione=c.sessione
  where m.direzione='uscita' and not m.modificato and m.data_messaggio between p.created_at and now()
   and coalesce(m.consegna#>>'{whatsapp_message,status}','') not in ('failed','pending')
   and ((m.originale->>'sender_type'='user' and m.consegna#>>'{metadata,origin}'='whatsapp_coexistence')
       or m.consegna#>>'{whatsapp_message,status}' in ('sent','delivered','read'))
   and (p.ultima_azione_operatore_at is null or p.ultima_azione_operatore_at<=m.data_messaggio)
   and ((m.tipo='file' and m.targa_pdf is not null and exists(
    select 1 from public.documenti_preventivo_auto d where d.targa=m.targa_pdf and d.sha256_pdf=m.sha256_pdf
    and d.contenuto->>'testo' ilike '%offerta tecnica%')
    and not exists(select 1 from public.keplero_pratiche_conversazioni c2 join public.pratiche p2 on p2.id=c2.pratica_id
     where c2.sessione=c.sessione and p2.id<>p.id and (upper(p.targa)<>m.targa_pdf or upper(p2.targa)=m.targa_pdf)))
   or (m.tipo='text' and private.link_scheda_italianaabs(m.testo)
    and length(p.marca_veicolo)>=3 and position(lower(p.marca_veicolo) in lower(split_part(substring(m.testo from 'https?://shop[.]italianaabs[.]com/[^[:space:]]+'), '?',1)))>0
    and p.targa ~* '^([a-z]{2}[0-9]{3}[a-z]{2}|[a-z]{2}[0-9]{5})$'
    and (select array_agg(distinct upper(z[1])) from public.keplero_originali i
      cross join lateral regexp_matches(i.testo,'\m([a-z]{2}[0-9]{3}[a-z]{2}|[a-z]{2}[0-9]{5})\M','gi') z
      where i.sessione=c.sessione and i.direzione='entrata' and i.tipo='text' and not i.modificato
       and i.data_messaggio between m.data_messaggio-interval '15 minutes' and m.data_messaggio)=array[upper(p.targa)]
    and not exists(select 1 from public.keplero_pratiche_conversazioni c2 join public.pratiche p2 on p2.id=c2.pratica_id
     where c2.sessione=c.sessione and p2.id<>p.id and upper(p2.targa)=upper(p.targa))))
 ), ultime as (
  select distinct on(id) * from prove order by id,data_messaggio desc,messaggio_id desc
 ), aggiornate as (
  update public.pratiche p set stato_commerciale=u.esito,
   preventivo_inviato_at=case when u.esito='preventivo_inviato' then u.data_messaggio end,
   stato_completezza=case when u.esito='raccolta_dati' then 'dati_integrati_da_verificare'::public.stato_completezza else p.stato_completezza end,
   dati_raw=case when u.esito='raccolta_dati' then
    coalesce(p.dati_raw,'{}')||jsonb_build_object('verifica_targa_offerta_chat',u.targa_pdf)
    else p.dati_raw-'verifica_targa_offerta_chat' end
  from ultime u where p.id=u.id and p.stato_commerciale=u.stato_commerciale
   and (p.stato_commerciale<>u.esito or (u.esito='raccolta_dati' and (p.stato_completezza<>'dati_integrati_da_verificare' or p.dati_raw->>'verifica_targa_offerta_chat' is distinct from u.targa_pdf))) and not p.blocco_operatore and not p.blocco_classificazione_operatore
   and p.preventivo_inviato_at is null and p.stato_fatturazione='non_applicabile'
   and (p.ultima_azione_operatore_at is null or p.ultima_azione_operatore_at<=u.data_messaggio)
  returning u.*
 )
 insert into public.azioni_operatore(pratica_id,azione,nota,stato_prima,stato_dopo)
 select a.id,'riallineamento_offerta_chat',
 case when esito='raccolta_dati' then 'Offerta tecnica inviata con targa '||targa_pdf||'. Verificare rispetto alla targa pratica '||targa||'.'
 when targa_pdf is null then 'Scheda prodotto inviata in risposta alla targa comunicata in chat.'
 else 'Offerta tecnica inviata nella chat della pratica con targa corrispondente.' end,
 jsonb_build_object('stato_commerciale',stato_commerciale),
 jsonb_build_object('stato_commerciale',esito,'sessione',sessione,'messaggio_id',messaggio_id,'data_messaggio',data_messaggio)
 from aggiornate a;
 get diagnostics n=row_count;
 return n;
end $$;

create function private.link_scheda_italianaabs(testo text) returns boolean
language sql immutable strict parallel safe set search_path='' as $$
 select testo ~* $re$(^|[[:space:]<(\[])https?://shop[.]italianaabs[.]com/([a-z]{2}(-[a-z]{2})?/)?(collections/[a-z0-9_-]+/)?products/[a-z0-9_-]+/?($|[?#[:space:])>\]]|[.,!;:]($|[[:space:]]))$re$
$$;
create index keplero_link_prodotto_in_uscita on public.keplero_originali(sessione,data_messaggio)
 where direzione='uscita' and tipo='text' and private.link_scheda_italianaabs(testo);

create function private.riconcilia_preventivi_link_prodotto() returns integer
language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 with candidati as (
  select distinct on (p.id) p.id,m.sessione,m.messaggio_id,m.data_messaggio
  from public.keplero_originali m
  join public.keplero_pratiche_conversazioni c on c.sessione=m.sessione
  join public.pratiche p on p.id=c.pratica_id
  where m.direzione='uscita' and m.tipo='text' and private.link_scheda_italianaabs(m.testo)
   and not m.modificato and m.data_messaggio between p.created_at and now()
   and coalesce(m.consegna#>>'{whatsapp_message,status}','') not in ('failed','pending')
   and ((m.originale->>'sender_type'='user' and m.consegna#>>'{metadata,origin}'='whatsapp_coexistence')
        or m.consegna#>>'{whatsapp_message,status}' in ('sent','delivered','read'))
   and not exists(select 1 from public.keplero_pratiche_conversazioni altra
       where altra.sessione=c.sessione and altra.pratica_id<>p.id)
   and p.stato_commerciale in ('nuova','raccolta_dati','da_preventivare','preventivo_pronto')
   and (p.ultima_azione_operatore_at is null or p.ultima_azione_operatore_at<=m.data_messaggio)
   and not exists(select 1 from public.azioni_operatore a where a.pratica_id=p.id
       and a.azione='preventivo_link_prodotto' and a.stato_dopo->>'messaggio_id'=m.messaggio_id
       and a.stato_dopo->>'sessione'=m.sessione::text)
  order by p.id,m.data_messaggio,m.messaggio_id
 ), aggiornate as (
  update public.pratiche p set stato_commerciale='preventivo_inviato',preventivo_inviato_at=c.data_messaggio
  from candidati c where p.id=c.id and p.tipo_flusso='commerciale'
   and p.stato_commerciale in ('nuova','raccolta_dati','da_preventivare','preventivo_pronto')
   and p.stato_fatturazione='non_applicabile' and p.ordine_acquisito_at is null
   and p.ordine_annullato_cliente_at is null and p.preventivo_inviato_at is null
   and not p.blocco_operatore and not p.blocco_classificazione_operatore
   and not (coalesce(p.campi_bloccati_operatore,'{}') && array['stato_commerciale','preventivo_inviato_at'])
   and coalesce(p.dati_raw#>>'{archiviazione_test,archiviata}','false')<>'true'
   and coalesce(p.dati_raw#>>'{pratica_duplicata,archiviata}','false')<>'true'
   and (p.ultima_azione_operatore_at is null or p.ultima_azione_operatore_at<=c.data_messaggio)
  returning p.id,c.sessione,c.messaggio_id,c.data_messaggio
 )
 insert into public.azioni_operatore(pratica_id,azione,nota,stato_dopo)
 select id,'preventivo_link_prodotto','Link alla scheda prodotto inviato in chat.',
 jsonb_build_object('stato_commerciale','preventivo_inviato','sessione',sessione,'messaggio_id',messaggio_id,'preventivo_inviato_at',data_messaggio)
 from aggiornate;
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function private.riconcilia_preventivi_link_prodotto() from public,anon,authenticated;
select cron.schedule('preventivi_link_prodotto','*/5 * * * *','select private.riconcilia_preventivi_link_prodotto()');

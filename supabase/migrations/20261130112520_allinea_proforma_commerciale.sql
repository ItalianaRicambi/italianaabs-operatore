-- La proforma emessa chiude il lavoro commerciale. La data della fattura
-- viene valorizzata soltanto in presenza della fattura effettiva.
create function private.allinea_proforma_commerciale() returns integer
language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 with candidati as (
  select p.id from public.pratiche p
  where p.tipo_flusso='commerciale' and p.stato_commerciale='ordine_acquisito'
  and p.stato_fatturazione in ('da_fatturare','non_applicabile')
  and p.ordine_annullato_cliente_at is null
  and coalesce(p.dati_raw#>>'{sospensione_fatturazione_operatore,attiva}','false')<>'true'
  and coalesce(p.dati_raw#>>'{archiviazione_test,archiviata}','false')<>'true'
  and coalesce(p.dati_raw#>>'{pratica_duplicata,archiviata}','false')<>'true'
  and exists(select 1 from public.documenti_amministrativi d where d.pratica_id=p.id
   and d.tipo_documento='proforma' and d.stato='emessa'
   and nullif(btrim(d.numero_documento),'') is not null and d.data_documento is not null
   and d.provider in ('fatture_in_cloud','documento_verificato'))
  and private.verifica_dati_cliente_fatturazione(p.cliente_id)->>'completi'='true'
  for update of p skip locked
 )
 update public.pratiche p set stato_fatturazione='fatturato',
 nota_amministrativa='Proforma emessa e collegata. Fatturazione commerciale completata.'
 from candidati c where c.id=p.id;
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function private.allinea_proforma_commerciale() from public,anon,authenticated;

-- La protezione degli stati avanzati mantiene la data precedente. Se la
-- pratica è stata completata con proforma, accetta la prima data comprovata.
create function private.data_fattura_dopo_proforma() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 select min(d.data_documento)::timestamp at time zone 'Europe/Rome' into new.data_fattura
 from public.documenti_amministrativi d where d.pratica_id=new.id and d.tipo_documento='fattura'
 and d.stato='emessa' and exists(select 1 from public.documenti_amministrativi pf
 where pf.pratica_id=new.id and pf.tipo_documento='proforma' and pf.stato='emessa');
 return new;
end $$;
revoke all on function private.data_fattura_dopo_proforma() from public,anon,authenticated;
create trigger trg_02_data_fattura_dopo_proforma before update of data_fattura on public.pratiche
for each row when (old.stato_fatturazione='fatturato' and new.stato_fatturazione='fatturato' and old.data_fattura is null and new.data_fattura is null)
execute function private.data_fattura_dopo_proforma();
select cron.schedule('allinea_proforma_commerciale','*/5 * * * *','select private.allinea_proforma_commerciale()');
select private.allinea_proforma_commerciale();
create or replace function private.registra_documento_fic_ordine_shopify(p_fic jsonb)
returns text language plpgsql set search_path = '' as $$
declare
  riferimenti text[];
  righe text;
  ordine public.ordini_shopify%rowtype;
  pratica public.pratiche%rowtype;
  documento public.documenti_amministrativi%rowtype;
  tipo text;
  giorno date;
  importo numeric;
  intestatario text;
begin
  if p_fic->>'tipo' not in ('invoice','proforma') or coalesce(p_fic->>'id','') !~ '^[1-9][0-9]{0,14}$'
     or nullif(btrim(p_fic->>'numero'),'') is null or coalesce(p_fic->>'data','') !~ '^\d{4}-\d{2}-\d{2}$'
     or coalesce(p_fic->>'importo','') !~ '^\d+(\.\d{1,2})?$' or p_fic->>'valuta' is distinct from 'EUR'
     or p_fic->>'tipo' is null or jsonb_typeof(p_fic->'righe') is distinct from 'array' then return 'documento_non_valido'; end if;
  tipo := case when p_fic->>'tipo'='invoice' then 'fattura' else 'proforma' end;
  giorno := (p_fic->>'data')::date;
  importo := (p_fic->>'importo')::numeric;
  if giorno > (now() at time zone 'Europe/Rome')::date or importo <= 0 then return 'documento_non_valido'; end if;
  select concat_ws(E'\n',p_fic->>'oggetto',string_agg(concat_ws(E'\n',r->>'nome',r->>'descrizione'),E'\n'))
    into righe from jsonb_array_elements(p_fic->'righe') r;
  select array_agg(distinct m[1]) into riferimenti from regexp_matches(righe,'#([0-9]+)\M','g') m;
  if cardinality(riferimenti) is distinct from 1 then return 'riferimento_non_univoco'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fic_fattura:'||(p_fic->>'id'),0));
  -- Un numero leggibile deve identificare un solo ordine, anche fra negozi diversi.
  begin
    select * into strict ordine from public.ordini_shopify where dati->>'numero'='#'||riferimenti[1] for share;
  exception when no_data_found or too_many_rows then return 'ordine_non_univoco'; end;
  if ordine.pratica_id is null or not ordine.attivo or ordine.conflitto
     or ordine.dati->>'test' is distinct from 'false' or ordine.dati->>'annullato' is distinct from 'false'
     or ordine.dati->>'valuta' is distinct from 'EUR' or (ordine.dati->>'totale')::numeric is distinct from importo*100
     or ordine.dati->>'partita_iva_discordante'='true' then return 'ordine_da_verificare'; end if;
  select * into pratica from public.pratiche where id=ordine.pratica_id for update;
  if not found or pratica.shopify_order_id is distinct from ordine.ordine_id or exists(
    select from public.pratiche p where p.shopify_order_id=ordine.ordine_id and p.id<>pratica.id
  ) or exists(select from public.ordini_shopify o where o.pratica_id=pratica.id and o.attivo and o.id<>ordine.id)
  then return 'pratica_non_univoca'; end if;
  intestatario := lower(regexp_replace(btrim(p_fic->>'cliente'),'\s+',' ','g'));
  if nullif(intestatario,'') is null or not exists(
    select from unnest(array[ordine.dati#>>'{fatturazione,nome}',ordine.dati#>>'{fatturazione,azienda}']) n
    where lower(regexp_replace(btrim(n),'\s+',' ','g'))=intestatario
  ) then return 'intestatario_discordante'; end if;
  if exists(select from regexp_matches(righe,'\mTarga[[:blank:]]*:[[:blank:]]*([[:alnum:]-]+)','gi') m
    where upper(m[1]) not in ('NON','N','ND','-') and upper(replace(m[1],'-','')) is distinct from upper(regexp_replace(pratica.targa,'[^[:alnum:]]','','g')))
    or (nullif(p_fic->>'partitaIva','') is not null and nullif(ordine.dati->>'partita_iva_dichiarata','') is not null
      and upper(p_fic->>'partitaIva')<>upper(ordine.dati->>'partita_iva_dichiarata'))
    or exists(select from public.clienti c where c.id=pratica.cliente_id and (c.da_verificare or c.possibile_duplicato
      or lower(regexp_replace(btrim(c.denominazione),'\s+',' ','g')) is distinct from intestatario
      or (nullif(p_fic->>'partitaIva','') is not null and nullif(c.partita_iva,'') is not null and upper(c.partita_iva)<>upper(p_fic->>'partitaIva'))
      or (nullif(p_fic->>'codiceFiscale','') is not null and nullif(c.codice_fiscale,'') is not null and upper(c.codice_fiscale)<>upper(p_fic->>'codiceFiscale'))))
  then return 'identita_da_verificare'; end if;
  if pratica.tipo_flusso<>'commerciale' or pratica.stato_commerciale<>'ordine_acquisito' or pratica.ordine_annullato_cliente_at is not null
    or pratica.blocco_operatore or pratica.campi_bloccati_operatore && array['cliente_id','stato_fatturazione','data_fattura']
    or pratica.dati_raw#>>'{archiviazione_test,archiviata}'='true' or pratica.dati_raw#>>'{pratica_duplicata,archiviata}'='true'
    or pratica.dati_raw#>>'{sospensione_fatturazione_operatore,attiva}'='true' or pratica.stato_amministrativo='corrispondenza_ambigua'
    or giorno < (pratica.created_at at time zone 'Europe/Rome')::date
  then return 'pratica_da_verificare'; end if;
  select * into documento from public.documenti_amministrativi where provider='fatture_in_cloud' and external_document_id=p_fic->>'id';
  if found then
    if documento.pratica_id=pratica.id and documento.tipo_documento=tipo and documento.stato='emessa'
      and documento.importo=importo and documento.data_documento=giorno and documento.numero_documento=p_fic->>'numero'
      and pratica.stato_fatturazione='fatturato' then return 'gia_registrato'; end if;
    return 'documento_da_verificare';
  end if;
  if pratica.stato_fatturazione not in ('da_fatturare','non_applicabile') or exists(
    select from public.documenti_amministrativi d where d.tipo_documento=tipo and
      (d.pratica_id=pratica.id or (d.data_documento=giorno and regexp_replace(d.numero_documento,'/'||left(giorno::text,4)||'$','')=
      regexp_replace(p_fic->>'numero','/'||left(giorno::text,4)||'$','')))
  ) then return 'documento_da_verificare'; end if;
  insert into public.documenti_amministrativi(pratica_id,provider,external_document_id,tipo_documento,numero_documento,data_documento,importo,stato,dati_raw)
  values(pratica.id,'fatture_in_cloud',p_fic->>'id',tipo,p_fic->>'numero',giorno,importo,'emessa',
    jsonb_build_object('fonte','originale_fic_ordine_shopify','ordine_id',ordine.ordine_id,'numero_ordine',ordine.dati->>'numero',
                       'intestatario',p_fic->>'cliente','valuta',p_fic->>'valuta'));
  if tipo='proforma' then
    update public.pratiche set stato_fatturazione='fatturato',nota_amministrativa='Proforma FIC '||(p_fic->>'numero')||' verificata con ordine Shopify '||(ordine.dati->>'numero')||'.'
    where id=pratica.id;
  end if;
  if not exists(select from public.pratiche p where p.id=pratica.id and p.stato_fatturazione='fatturato' and p.stato_amministrativo='completato'
    and (tipo<>'proforma' or p.data_fattura is not distinct from pratica.data_fattura)) then raise exception 'Stato documento non allineato'; end if;
  return 'registrato';
end $$;
revoke all on function private.registra_documento_fic_ordine_shopify(jsonb) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.valida_dati_fatturazione()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  esito jsonb;
  sospesa boolean;
begin
  -- I payload e le rivalutazioni automatiche non possono cancellare la scelta
  -- dell'operatore. Solo la RPC autorizzata può modificarla.
  if tg_op='UPDATE' and coalesce(current_setting('app.gestisci_sospensione_fatturazione',true),'')<>'true' then
    if old.dati_raw ? 'sospensione_fatturazione_operatore' then
      new.dati_raw:=coalesce(new.dati_raw,'{}'::jsonb)||jsonb_build_object(
        'sospensione_fatturazione_operatore',old.dati_raw->'sospensione_fatturazione_operatore');
    else
      new.dati_raw:=coalesce(new.dati_raw,'{}'::jsonb)-'sospensione_fatturazione_operatore';
    end if;
  elsif tg_op='INSERT' and coalesce(current_setting('app.gestisci_sospensione_fatturazione',true),'')<>'true' then
    new.dati_raw:=coalesce(new.dati_raw,'{}'::jsonb)-'sospensione_fatturazione_operatore';
  end if;
  sospesa:=coalesce(new.dati_raw#>>'{sospensione_fatturazione_operatore,attiva}','false')='true';
  if new.stato_fatturazione='fatturato' then
    -- Le fatture storiche restano documenti effettivamente emessi.
    if tg_op='INSERT' or old.stato_fatturazione is distinct from 'fatturato'::public.stato_fatturazione then
      -- Un originale FIC già emesso può chiudere l'ordine estero anche senza CF italiano.
      if tg_op='UPDATE' and not sospesa and not new.blocco_operatore
        and new.stato_commerciale='ordine_acquisito' and new.tipo_flusso='commerciale'
        and new.ordine_annullato_cliente_at is null and exists (
          select from public.documenti_amministrativi d where d.pratica_id=new.id and d.provider='fatture_in_cloud'
          and d.tipo_documento in ('proforma','fattura') and d.stato='emessa'
          and d.dati_raw->>'fonte'='originale_fic_ordine_shopify' and d.dati_raw->>'ordine_id'=new.shopify_order_id
        ) then return new; end if;
      esito:=private.verifica_dati_cliente_fatturazione(new.cliente_id);
      if sospesa or (esito->>'completi'<>'true' and not (
        tg_op='UPDATE' and new.stato_commerciale in ('preventivo_inviato','attesa_cliente')
        and new.stato_commerciale=old.stato_commerciale and not new.blocco_operatore
        and new.ordine_acquisito_at is null and new.preventivo_inviato_at is not null and exists(
          select from public.documenti_amministrativi d where d.pratica_id=new.id and d.provider='fatture_in_cloud'
          and d.tipo_documento in ('fattura','proforma') and d.stato='emessa' and d.dati_raw->>'fonte'='documento_fic_su_preventivo_verificato'
          and (d.dati_raw->>'preventivo_inviato_at')::timestamptz=new.preventivo_inviato_at))) then
        raise exception 'Fatturazione bloccata: completare e confermare i dati del cliente nella sezione Cliente fiscale.';
      end if;
    end if;
    return new;
  end if;
  if new.stato_fatturazione<>'da_fatturare' then return new; end if;
  if new.fonte_collegamento_cliente is distinct from 'operatore'
    and jsonb_array_length(coalesce(new.dati_raw#>'{anagrafica_estratta,_conflitti}','[]'::jsonb))>0 then
    new.stato_amministrativo:='corrispondenza_ambigua';
    new.nota_amministrativa:='Dati fiscali discordanti nella conversazione: verifica dell’operatore richiesta.';
    return new;
  end if;

  esito:=private.verifica_dati_cliente_fatturazione(new.cliente_id);
  if not sospesa and new.stato_commerciale='ordine_acquisito' and esito->>'completi'='true' then
    new.stato_amministrativo:='pronto_fatturazione';
  else
    if new.stato_amministrativo<>'corrispondenza_ambigua' then
      new.stato_amministrativo:='dati_mancanti';
    end if;
    new.nota_amministrativa:=case when sospesa
      then 'Fatturazione sospesa dall''operatore: completare/verificare l''anagrafica e confermare manualmente per riabilitarla.'
      when new.cliente_id is null then 'Cliente fiscale non collegato: collegare o creare l''anagrafica completa prima della fatturazione.'
      else 'Dati cliente mancanti o da verificare: '||array_to_string(array(select jsonb_array_elements_text(esito->'campi')),', ') end;
  end if;
  if tg_op='INSERT' or new.stato_amministrativo is distinct from old.stato_amministrativo then
    new.stato_amministrativo_at:=now();
  end if;
  return new;
end;
$function$
;
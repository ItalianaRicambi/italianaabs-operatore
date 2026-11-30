create or replace trigger trg_blocco_classificazione_operatore after insert on public.azioni_operatore for each row when (new.azione not in ('riallineamento_offerta_chat','preventivo_link_prodotto')) execute function public.aggiorna_blocco_classificazione_operatore();
-- Ripristina solo il blocco generato dall'azione automatica, con la prova del valore precedente.
update public.pratiche p set blocco_classificazione_operatore=false,fonte_classificazione=(e.dati_prima->>'fonte_classificazione')::public.fonte_dato,ultima_azione_operatore_at=(e.dati_prima->>'ultima_azione_operatore_at')::timestamptz
from public.eventi_pratica e join public.azioni_operatore a on a.pratica_id=e.pratica_id and a.created_at=e.created_at
where p.id=e.pratica_id and a.azione in ('preventivo_link_prodotto','riallineamento_offerta_chat') and p.ultima_azione_operatore_at=a.created_at
and e.dati_prima->>'blocco_classificazione_operatore'='false' and e.dati_dopo->>'blocco_classificazione_operatore'='true'
and p.blocco_classificazione_operatore and p.fonte_classificazione='operatore'
and not exists(select 1 from public.azioni_operatore altra where altra.pratica_id=p.id and altra.created_at>=a.created_at and altra.id<>a.id);
select private.riallinea_offerte_chat_da_preventivare();
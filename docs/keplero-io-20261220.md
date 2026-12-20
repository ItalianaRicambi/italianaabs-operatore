# I/O di Keplero e Dashboard Operatore

Le sei migrazioni del 20 dicembre 2026 risultano già applicate al progetto Italianaabs-operatore. Questo ramo ne conserva la copia. Prima di applicarle in un altro ambiente verificare la cronologia e le definizioni delle funzioni. I controlli sulle versioni fermano l'operazione se il codice differisce.

## Comportamento atteso

- La manutenzione conserva le dieci fasi, la finestra di cinque minuti e il blocco contro le esecuzioni concorrenti. Rimane attivo il coordinatore gestisci-code-keplero-ogni-5-minuti. I sei avvii identici sono disattivati e recuperabili.
- Il controllo della coerenza considera nella CTE delle pratiche solo gli ID collegati agli eventi della finestra. Restano indipendenti i controlli sugli eventi senza pratica, i PDF e i flussi aggiuntivi.
- Una variazione di stato, priorità, sessione collegata o motivi viene recepita nel normale ciclo. Per le righe immutate il solo aggiornamento di ultimo_controllo_at viene limitato a circa una volta l'ora. Il riferimento per la vitalità del processo rimane ultimo_successo_at di keplero_stato_riconciliazione.
- Sui documenti da abbinare ricevuti da oltre 14 giorni senza pratica né prova, il ritentativo di fondo è orario. Nuovi PDF corrispondenti e aggiornamenti sulla targa consentono il controllo anticipato. L'abbinamento è già eseguito dalla conferma della prova di invio.
- Per gli originali la lettura delle chat continua con la stessa cadenza. La prima scrittura per snapshot rimane attiva. Le altre riscritture identiche sono filtrate mantenendo i controlli su consegna, revisioni, nuovi dati PDF, testi recenti, SDI e fonti mancanti. Le verifiche sui candidati rimangono attive.

## Controlli ripetibili in sola lettura

```sql
select finestra, completata_at,
       (select count(*) from jsonb_each(risultati) f where f.value->>'ok'='true') as fasi_ok,
       risultati#>>'{controlla_coerenza_keplero,durata_ms}' as coerenza_ms
from private.keplero_manutenzione_esecuzioni
order by finestra desc limit 6;

select ultimo_successo_at, esiti_elaborati, errore
from public.keplero_stato_riconciliazione where id;

select ultimo_tentativo_at, ultimo_successo_at, errore_elenco is not null as errore
from public.keplero_recupero_originali where id;

select stato, count(*) from public.keplero_lavori_pratiche_elenco group by stato;
select jobname, active, schedule from cron.job
where command like '%esegui_manutenzione_keplero%' or jobname='io-keplero-dic26-gen27';
```

## Misure

Il campione di collaudo del 20 dicembre precede sette coppie di campioni alle 07:55 e 18:55 italiane del 21–23 dicembre 2026 e 7, 8, 11 e 12 gennaio 2027. Il processo di raccolta si rimuove dopo l'ultimo campione. Nessun testo di conversazione o query viene memorizzato. Escludere intervalli con reset o statistiche ricreate. WAL e blocchi temporanei misurano il lavoro di PostgreSQL. Il budget fisico va controllato sul pannello Supabase.

```sql
with campioni as (
 select *, (rilevata_at at time zone 'Europe/Rome')::date giorno,
        extract(hour from rilevata_at at time zone 'Europe/Rome') ora
 from private.io_keplero_dic26_gen27
 where rilevata_at >= timestamptz '2026-12-21 00:00:00+01'
)
select a.giorno, q.key as queryid, (b.query_io->q.key->>'calls')::bigint-(q.value->>'calls')::bigint as chiamate,
       (b.query_io->q.key->>'wal')::numeric-(q.value->>'wal')::numeric as wal_bytes,
       (b.query_io->q.key->>'tr')::bigint-(q.value->>'tr')::bigint as blocchi_temp_letti,
       (b.query_io->q.key->>'tw')::bigint-(q.value->>'tw')::bigint as blocchi_temp_scritti
from campioni a join campioni b using(giorno)
cross join lateral jsonb_each(a.query_io) q
where a.ora=7 and b.ora=18 and a.reset_query=b.reset_query and q.value->>'dal'=b.query_io->q.key->>'dal'
order by a.giorno,q.key;
```

## Ripristino

Il file [io_keplero_20261220.sql](../supabase/rollback/io_keplero_20261220.sql) ripristina le funzioni solo se le versioni coincidono, rimuove gli indici introdotti e riattiva gli avvii duplicati. Interrompe anche il campionamento SQL. Conserva le misure già raccolte. Registrare un eventuale ripristino come nuova migrazione e verificare il primo ciclo completo.

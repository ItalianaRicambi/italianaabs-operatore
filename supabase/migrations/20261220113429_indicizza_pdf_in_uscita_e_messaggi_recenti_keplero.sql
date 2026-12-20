set local lock_timeout = '800ms';
set local statement_timeout = '20s';

create index keplero_originali_pdf_uscita_data on public.keplero_originali(data_messaggio desc,sessione,messaggio_id)
 where direzione='uscita' and tipo='file' and not modificato and testo ~* '[.]pdf$';
create index keplero_originali_entrata_data on public.keplero_originali(data_messaggio desc)
 where direzione='entrata';

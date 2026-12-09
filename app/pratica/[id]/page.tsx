import {AvvisoResi} from '../../resi/Avviso';
import { AvvisoOrdine } from '../../components/AvvisoOrdine';
import Link from 'next/link';
import { SchedaPratica, SezionePraticaVisibile, CardPratica } from '../../components/SchedaPratica';
import { prossimaAzione } from '../../lib/oggi';
import { giornoRoma } from '../../lib/esitiGls';
import { leggiMbe } from "../../lib/mbeServer";
import { SpedizioniMbe } from "../../components/SpedizioniMbe";
import { leggiDocumentiPreventivo } from "../../lib/documentiPreventivoServer";
import { DocumentiPreventivoAutomatici } from "../../components/DocumentiPreventivoAutomatici";
import { AssistenzeRientro, GestioneRitiro, OfferteEScelta } from "../../components/FlussiOperativi";
import { ImportazioneDocumentoAmministrativo } from "../../components/DocumentoAmministrativo";
import { RinunciaOrdine } from "../../components/RinunciaOrdine";
import { AnagraficaFiscale } from "../../components/AnagraficaFiscale";
import { datiFiscaliDaChat } from "../../lib/datiFiscaliChat";
import { leggiEsitiGls } from "../../lib/glsServer";
import { EsitoGlsCard } from "../../components/EsitiGls";
import { etichettaPresa, type MetadatiGls } from "../../lib/esitiGls";
import { NOMI_RITIRO, type SceltaCliente, type AssistenzaRientro, type OffertaVersione, type AlternativaOfferta } from "../../lib/flussiOperativi";
import { DatiPraticaOperatore } from "../../components/DatiPraticaOperatore";
import { leggiDatiModificabili } from "../../lib/salvataggioDatiPratica";
import { NavigazionePratica } from "../../components/NavigazionePratiche";
import {
  AccessoOperatore,
  BarraOperatore,
} from "../../components/IdentitaOperatore";
import { getOperatoreAttivo } from "../../operatore";
import { clienteFiscaleCompleto, fatturazioneSospesa, prontaPerFatturazione } from "../../lib/fatturazione";
import { notFound } from "next/navigation";
import {
  aggiungiCodiceOperatore,
  aggiungiDtcOperatore,
  applicaAzioneOperatore,
  collegaClientePraticaOperatore,
  correggiStatoCommercialeOperatore,
  gestisciAttivitaOperatore,
  gestisciFatturazioneOperatore,
  registraNotaInternaOperatore,
  rivalutaClientePraticaOperatore,
  segnaRichiestaAmministrativaInviataOperatore,
  verificaCodiceOperatore,
  verificaDtcOperatore,
} from "./actions";

type RawCode = {
  codice?: string;
  fonte?: string;
  verificato?: boolean;
};

type RawAttachment = {
  url?: string;
  nome?: string;
  tipo?: string;
  timestamp?: string;
};

type RawMessage = {
  sender?: string;
  operator?: string | null;
  message?: string;
  timestamp?: string;
};

type Pratica = {
  id: string;
  numero_pratica?: number | null;
  keplero_conversation_id?: string | null;
  created_at: string;
  telefono?: string | null;
  email_cliente?: string | null;
  nome_cliente?: string | null;
  targa?: string | null;
  marca_veicolo?: string | null;
  modello_veicolo?: string | null;
  tipo_componente?: string | null;
  tipo_guasto?: string | null;
  descrizione_guasto?: string | null;
  campi_bloccati_operatore?: string[] | null;
  blocco_operatore?: boolean | null;
  verifica_tecnica_necessaria?: boolean;
  stato_completezza?: string | null;
  fonte_completezza?: string | null;
  stato_conferma_cliente?: "non_richiesta" | "in_attesa" | "confermato" | null;
  conferma_cliente_at?: string | null;
  stato_commerciale?: string | null;
  stato_fatturazione?: string | null;
  stato_followup?: string | null;
  motivo_incompletezza?: string | null;
  nota_incompletezza?: string | null;
  tipo_flusso?: string | null;
  stato_assistenza?: string | null;
  tipo_assistenza?: string | null;
  priorita_assistenza?: string | null;
  nota_assistenza?: string | null;
  fonte_classificazione?: string | null;
  blocco_classificazione_operatore?: boolean | null;
  preventivo_inviato_at?: string | null;
  ordine_acquisito_at?: string | null;
  ordine_rifiutato_cliente?: boolean;
  ordine_annullato_cliente_at?: string | null;
  data_fattura?: string | null;
  followup_previsto_at?: string | null;
  assistenza_aperta_at?: string | null;
  assistenza_chiusa_at?: string | null;
  stato_logistica?: string | null;
  ritiro_richiesto_at?: string | null;
  ritiro_programmato_at?: string | null;
  ultimo_messaggio_cliente_at?: string | null;
  cliente_id?: string | null;
  fonte_collegamento_cliente?: string | null;
  cliente_collegato_at?: string | null;
  stato_amministrativo?: string | null;
  stato_amministrativo_at?: string | null;
  nota_amministrativa?: string | null;
  stato_richiesta_amministrativa?: string | null;
  campi_richiesta_amministrativa?: string[] | null;
  messaggio_richiesta_amministrativa?: string | null;
  richiesta_amministrativa_preparata_at?: string | null;
  richiesta_amministrativa_inviata_at?: string | null;
  richiesta_amministrativa_completata_at?: string | null;
  dati_raw?: Record<string, unknown> | null;
};

type Cliente = {
  id: string;
  denominazione: string;
  indirizzo_fatturazione?: string | null;
  comune?: string | null;
  cap?: string | null;
  provincia?: string | null;
  paese?: string | null;
  email?: string | null;
  telefono?: string | null;
  partita_iva?: string | null;
  codice_fiscale?: string | null;
  pec?: string | null;
  codice_sdi?: string | null;
  dati_fiscali_completi: boolean;
  campi_amministrativi_mancanti: string[];
  da_verificare: boolean;
  possibile_duplicato: boolean;
};

type CandidatoCliente = {
  pratica_id: string;
  cliente_id: string;
  punteggio: number;
  segnali: string[];
};

type Codice = {
  id?: string;
  tipo_codice?: string | null;
  codice?: string | null;
  completo?: boolean | null;
  verificato_operatore?: boolean | null;
  fonte?: string | null;
  note?: string | null;
};

type Allegato = {
  id?: string;
  tipo?: string | null;
  url?: string | null;
  leggibile?: boolean | null;
  verificato_operatore?: boolean | null;
  fonte?: string | null;
};

type AzioneStorico = {
  id: number;
  azione: string;
  nota?: string | null;
  operatore?: string | null;
  created_at: string;
};

type AnnotazioneOperatore = {
  id: string;
  autore: string;
  testo: string;
  created_at: string;
};

type VerificaCodice = {
  id: number;
  codice: string;
  codice_normalizzato: string;
  esito: "confermato" | "scartato";
  updated_at: string;
};

type CodiceOperatore = {
  id: number;
  tipo_codice: string;
  codice: string;
  codice_normalizzato: string;
  fonte: string;
  note?: string | null;
  created_at: string;
};

type Dtc = {
  id: string;
  codice: string;
  descrizione?: string | null;
  fonte: string;
  esito: string;
  created_at: string;
};

type AttivitaOperatore = {
  id: string;
  tipo: string;
  stato: string;
  priorita: string;
  pratica_origine_id?: string | null;
  codice_pratica_origine?: string | null;
  evidenza: string;
  richiesta_at: string;
  programmata_at?: string | null;
  metadati?: MetadatiGls & { ritiro_gia_effettuato_segnalato?: boolean; evidenza_ritiro_effettuato?: string;
    prenotazione_rilevata?: { riferimento: string; data_ritiro: string; testo: string }; prenotazione_fonte?: string };
  operatore?: string | null; presa_in_carico_at?: string | null; riferimento_ritiro?: string | null; data_ritiro_prevista?: string | null;
};

function getSupabase() {
  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!url || !secretKey) {
    throw new Error("Variabili Supabase non configurate");
  }

  return { url, secretKey };
}

async function selectSupabase<T>(path: string): Promise<T> {
  const { url, secretKey } = getSupabase();

  const response = await fetch(`${url}/rest/v1/${path}`, {
    headers: {
      apikey: secretKey,
      Authorization: `Bearer ${secretKey}`,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    const dettaglio = await response.text();
    throw new Error(`Supabase ${response.status}: ${dettaglio}`);
  }

  return (await response.json()) as T;
}

async function rpcSupabase<T>(nome: string, body: Record<string, unknown>): Promise<T> {
  const { url, secretKey } = getSupabase();
  const response = await fetch(`${url}/rest/v1/rpc/${nome}`, {
    method: "POST",
    headers: {
      apikey: secretKey,
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  if (!response.ok) {
    const dettaglio = await response.text();
    throw new Error(`Supabase ${response.status}: ${dettaglio}`);
  }

  return (await response.json()) as T;
}

async function getPratica(id: string, ricercaCliente: string) {
  const pratiche = await selectSupabase<Pratica[]>(
    `pratiche?id=eq.${encodeURIComponent(id)}&select=*`
  );

  if (!pratiche.length) {
    notFound();
  }

  const [
    codici,
    allegati,
    storicoOperatore,
    verificheCodici,
    codiciOperatore,
    dtc,
    annotazioniOperatore,
    candidatiClienteRaw,
    risultatiRicercaCliente,
    attivitaOperative,
  ] = await Promise.all([
    selectSupabase<Codice[]>(
      `codici_identificativi?pratica_id=eq.${encodeURIComponent(id)}&select=*`
    ),
    selectSupabase<Allegato[]>(
      `allegati?pratica_id=eq.${encodeURIComponent(id)}&select=*`
    ),
    selectSupabase<AzioneStorico[]>(
      `azioni_operatore?pratica_id=eq.${encodeURIComponent(
        id
      )}&select=id,azione,nota,operatore,created_at&order=created_at.desc`
    ),
    selectSupabase<VerificaCodice[]>(
      `verifiche_codici_operatore?pratica_id=eq.${encodeURIComponent(
        id
      )}&select=id,codice,codice_normalizzato,esito,updated_at`
    ),
    selectSupabase<CodiceOperatore[]>(
      `codici_operatore?pratica_id=eq.${encodeURIComponent(
        id
      )}&select=id,tipo_codice,codice,codice_normalizzato,fonte,note,created_at&order=created_at.asc`
    ),
    selectSupabase<Dtc[]>(
      `dtc?pratica_id=eq.${encodeURIComponent(
        id
      )}&select=id,codice,descrizione,fonte,esito,created_at&order=created_at.asc`
    ),
    selectSupabase<AnnotazioneOperatore[]>(
      `annotazioni_operatore?pratica_id=eq.${encodeURIComponent(
        id
      )}&select=id,autore,testo,created_at&order=created_at.desc`
    ),
    selectSupabase<CandidatoCliente[]>(
      `pratiche_clienti_candidati?pratica_id=eq.${encodeURIComponent(
        id
      )}&select=pratica_id,cliente_id,punteggio,segnali&order=punteggio.desc`
    ),
    ricercaCliente.length >= 3
      ? rpcSupabase<Cliente[]>("cerca_clienti_amministrativi", {
          p_query: ricercaCliente,
        })
      : Promise.resolve([] as Cliente[]),
    selectSupabase<AttivitaOperatore[]>(
      `v_attivita_operatore_aperte?pratica_id=eq.${encodeURIComponent(
        id
      )}&select=id,tipo,stato,priorita,pratica_origine_id,codice_pratica_origine,evidenza,richiesta_at,programmata_at,operatore,presa_in_carico_at,riferimento_ritiro,data_ritiro_prevista,metadati&order=richiesta_at.asc`
    ),
  ]);

  const [scelte, offerte, assistenzeRientro, preventiviOfferta, documentiAmministrativi, messaggiAmministrativi, verificheTecniche] = await Promise.all([
    selectSupabase<SceltaCliente[]>(`v_scelte_cliente?pratica_id=eq.${id}&select=*`),
    selectSupabase<OffertaVersione[]>(`offerte_versioni?pratica_id=eq.${id}&select=id,pratica_id,preventivo_id,versione,inviato_at,stato,errore,file_url,registrata_at&order=inviato_at.desc,registrata_at.desc`),
    selectSupabase<AssistenzaRientro[]>(`assistenze_rientri?pratica_id=eq.${id}&select=*&order=aperta_at.desc`),
    selectSupabase<{id:string;file_url:string|null;inviato_at:string|null}[]>(`preventivi?pratica_id=eq.${id}&select=id,file_url,inviato_at&order=inviato_at.desc`),
    selectSupabase<{id:string;tipo_documento:string;numero_documento:string|null;data_documento:string|null;documento_url:string|null}[]>(`documenti_amministrativi?pratica_id=eq.${id}&select=id,tipo_documento,numero_documento,data_documento,documento_url&order=data_documento.desc`),
    selectSupabase<{id:number;testo:string|null}[]>(`keplero_live_events?pratica_id=eq.${id}&select=id,testo:payload->>ultimo_messaggio_cliente&order=id.desc&limit=200`),
    selectSupabase<{pratica_id: string}[]>(`keplero_lavori_pratiche_elenco?pratica_id=eq.${id}&stato=neq.risolta&verifica_tecnica_necessaria=eq.true&select=pratica_id&limit=1`),
  ]);
  const opzioniOfferta = offerte.length ? await selectSupabase<AlternativaOfferta[]>(`offerta_opzioni?offerta_id=in.(${offerte.map(q=>q.id).join(",")})&select=*&order=numero.asc`) : [];

  const clienteIds = Array.from(
    new Set(
      [pratiche[0].cliente_id, ...candidatiClienteRaw.map((riga) => riga.cliente_id)].filter(
        (value): value is string => Boolean(value)
      )
    )
  );

  const clienti = clienteIds.length
    ? await selectSupabase<Cliente[]>(
        `clienti?id=in.(${clienteIds.join(",")})&select=id,denominazione,indirizzo_fatturazione,comune,cap,provincia,paese,email,telefono,partita_iva,codice_fiscale,pec,codice_sdi,dati_fiscali_completi,campi_amministrativi_mancanti,da_verificare,possibile_duplicato`
      )
    : [];
  const clientiPerId = new Map(clienti.map((cliente) => [cliente.id, cliente]));
  const candidatiCliente = candidatiClienteRaw.flatMap((candidato) => {
    const cliente = clientiPerId.get(candidato.cliente_id);
    return cliente ? [{ ...candidato, cliente }] : [];
  });

  return {
    pratica: { ...pratiche[0], verifica_tecnica_necessaria: verificheTecniche.length > 0 },
    codici,
    allegati,
    storicoOperatore,
    verificheCodici,
    codiciOperatore,
    dtc,
    annotazioniOperatore,
    clienteCollegato: pratiche[0].cliente_id
      ? clientiPerId.get(pratiche[0].cliente_id) || null
      : null,
    candidatiCliente,
    risultatiRicercaCliente,
    attivitaOperative, sceltaCliente: scelte[0] || null, offerte, opzioniOfferta, assistenzeRientro, preventiviOfferta,
    documentiAmministrativi, datiAmministrativiChat: datiFiscaliDaChat(messaggiAmministrativi.reverse()),
  };
}

function formattaData(data?: string | null) {
  if (!data) return "—";

  return new Intl.DateTimeFormat("it-IT", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Rome",
  }).format(new Date(data));
}

function leggibile(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Sì" : "No";
  return String(value);
}

function codicePratica(pratica: Pratica) {
  if (pratica.numero_pratica) {
    return `ABS-${String(pratica.numero_pratica).padStart(6, "0")}`;
  }

  return pratica.id.slice(0, 8).toUpperCase();
}

function titoloAssistenza(tipo?: string | null) {
  switch (tipo) {
    case "post_riparazione":
      return "Post-riparazione";
    case "post_scambio":
      return "Post-scambio";
    case "garanzia":
      return "Garanzia";
    case "montaggio_codifica":
      return "Montaggio / codifica";
    case "diagnostica":
      return "Diagnostica";
    case "spedizione_rientro":
      return "Spedizione / rientro";
    case "amministrativa":
      return "Amministrativa";
    case "altro":
      return "Altro";
    default:
      return "—";
  }
}


function etichettaConfermaCliente(value?: string | null) {
  switch (value) {
    case "confermato":
      return "Dati confermati dal cliente";
    case "non_richiesta":
      return "Conferma del riepilogo non richiesta";
    default:
      return "—";
  }
}

function etichettaStato(value?: string | null) {
  if (!value) return "—";

  const labels: Record<string, string> = {
    dati_mancanti: "Dati mancanti",
    completa_da_preventivare: "Completa / da preventivare",
    completa: "Completa",
    raccolta_dati: "Raccolta dati",
    da_preventivare: "Da preventivare",
    preventivo_inviato: "Preventivo inviato",
    ordine_acquisito: "Ordine acquisito",
    non_applicabile: "Non applicabile",
    da_fatturare: "Da fatturare",
    fatturato: "Fatturata",
    cliente_riconosciuto: "Cliente riconosciuto",
    corrispondenza_ambigua: "Corrispondenza da verificare",
    pronto_fatturazione: "Pronto per la fatturazione",
    completato: "Completato",
    non_previsto: "Non previsto",
    previsto: "Previsto",
    da_verificare: "Da verificare",
    in_gestione: "In gestione",
    attesa_cliente: "Attesa cliente",
    attesa_rientro: "Attesa rientro",
    risolta: "Risolta",
    chiusa: "Chiusa",
    richiesta_verifica: "Richiesta verifiche",
    rifiutato: "Rifiutata",
    ritiro_richiesto: "Ritiro richiesto",
    ritiro_programmato: "Ritiro programmato",
    ritirato: "Ritirato",
    urgente: "Urgente",
    alta: "Alta",
    normale: "Normale",
    ai: "AI",
    operatore: "Operatore",
    cliente: "Cliente",
  };

  if (labels[value]) return labels[value];

  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (lettera) => lettera.toUpperCase());
}

function etichettaAzione(azione: string) {
  const labels: Record<string, string> = {
    assistenza_in_gestione: "Pratica presa in carico",
    assistenza_attesa_cliente: "Messa in attesa cliente",
    assistenza_attesa_rientro: "Messa in attesa rientro",
    assistenza_risolta: "Assistenza segnata come risolta",
    commerciale_dati_mancanti: "Segnata come dati mancanti",
    commerciale_dati_verificati: "Dati verificati / da preventivare",
    commerciale_preventivo_inviato: "Preventivo segnato come inviato",
    commerciale_ordine_acquisito: "Ordine segnato come acquisito",
    ordine_rifiutato_cliente: "Ordine rifiutato dal cliente",
    ordine_annullato_cliente: "Ordine annullato dal cliente",
    riapertura_dopo_rinuncia_cliente: "Pratica riaperta dopo la rinuncia",
    commerciale_fatturata: "Pratica segnata come fatturata",
    fatturazione_sospesa_dati_cliente: "Fatturazione sospesa: dati cliente",
    fatturazione_abilitata_dati_cliente: "Dati cliente confermati / fatturazione abilitata",
    operatore_non_assistenza: "Riclassificata: non è assistenza",
    commerciale_richiesta_verifica: "Messa in richiesta verifiche / attesa risposta",
    commerciale_rifiuta_lavorazione: "Lavorazione rifiutata",
    logistica_ritiro_richiesto: "Ritiro richiesto",
    logistica_ritiro_programmato: "Ritiro programmato",
    logistica_ritirato: "Componente segnato come ritirato",
    logistica_annulla_ritiro: "Ritiro annullato",
    codice_confermato: "Codice identificativo confermato",
    codice_scartato: "Codice identificativo scartato",
    codice_aggiunto_operatore: "Codice corretto aggiunto dall’operatore",
    operatore_correzione_stato: "Stato corretto manualmente dall’operatore",
    keplero_ordine_acquisito: "Ordine confermato dal cliente tramite Keplero",
    preventivo_emesso_automatico: "Preventivo inviato riconosciuto automaticamente",
    dtc_confermato: "Codice DTC confermato",
    dtc_scartato: "Codice DTC scartato",
    dtc_aggiunto_operatore: "Codice DTC aggiunto dall’operatore",
    cliente_abbinamento_ricalcolato: "Abbinamento cliente ricalcolato",
    cliente_collegato_operatore: "Cliente fiscale collegato",
    cliente_creato_collegato_operatore: "Nuova anagrafica fiscale creata",
    richiesta_dati_amministrativi_inviata: "Richiesta dati amministrativi inviata",
  };

  return labels[azione] || etichettaStato(azione);
}

function titoloAttivitaOperativa(tipo: string) {
  if (tipo === "followup_dati_preventivo") return "Dati preventivo: nessuna risposta al promemoria";
  if (tipo === "followup_dati_fatturazione") return "Dati fatturazione: nessuna risposta al promemoria";
  if (NOMI_RITIRO[tipo]) return NOMI_RITIRO[tipo];
  switch (tipo) {
    case "ritiro_programma_scambio":
      return "Ritiro programma scambio / rientro";
    case "richiamata_post_preventivo":
      return "Richiamata post-preventivo";
    case "richiamata_post_vendita":
      return "Richiamata post-vendita";
    default:
      return "Richiamata da classificare";
  }
}

function rawArray<T>(raw: Record<string, unknown> | null | undefined, key: string): T[] {
  const value = raw?.[key];
  return Array.isArray(value) ? (value as T[]) : [];
}

function rawString(raw: Record<string, unknown> | null | undefined, key: string) {
  const value = raw?.[key];
  return typeof value === "string" && value.trim() ? value : null;
}

function provenienzaPratica(raw: Pratica["dati_raw"]) {
  const payload = raw?.payload_live;
  const channel = (
    rawString(raw, "channel") ||
    (payload && typeof payload === "object" && !Array.isArray(payload)
      ? rawString(payload as Record<string, unknown>, "channel")
      : null)
  )?.trim().toLowerCase();

  switch (channel) {
    case "email":
      return { label: "Email · info@italianaabs.com", indicazione: "Apri Richieste email per consultare il messaggio originale e gli allegati in Keplero." };
    case "whatsapp":
      return {
        label: "WhatsApp",
        indicazione: "Cerca la conversazione in WhatsApp o in Keplero, assistente «whatsapp».",
      };
    case "web":
      return {
        label: "Chat del sito web",
        indicazione: "Cerca la conversazione in Keplero, assistente «Italiana ABS».",
      };
    case "test":
      return { label: "Test", indicazione: "Pratica proveniente da un canale di test." };
    default:
      return {
        label: channel || "Provenienza non disponibile",
        indicazione: "Usa il riferimento della conversazione nella sezione Origine e riferimenti.",
      };
  }
}

export default async function PraticaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{
    nav?: string | string[];
    filtro?: string | string[];
    cerca?: string | string[];
    cliente?: string | string[];
  }>;
}) {
  const { id } = await params;
  const navigazione = (await searchParams) || {};
  const ricercaCliente = Array.isArray(navigazione.cliente)
    ? navigazione.cliente[0] || ""
    : navigazione.cliente || "";
  const operatoreAttivo = await getOperatoreAttivo();

  if (!operatoreAttivo) {
    return <AccessoOperatore />;
  }

  const {
    pratica,
    codici,
    allegati,
    storicoOperatore,
    verificheCodici,
    codiciOperatore,
    dtc,
    annotazioniOperatore,
    clienteCollegato,
    candidatiCliente,
    risultatiRicercaCliente,
    attivitaOperative, sceltaCliente, offerte, opzioniOfferta, assistenzeRientro, preventiviOfferta,
    documentiAmministrativi, datiAmministrativiChat,
  } = await getPratica(id, ricercaCliente.trim());

  const spedizioniMbe = await leggiMbe(id).catch(() => null);
  const esitiGls = await leggiEsitiGls(id);
  const documentiPreventivo = await leggiDocumentiPreventivo(id).catch(() => null);
  const provenienza = provenienzaPratica(pratica.dati_raw);
  const noteInterne = annotazioniOperatore;
  const ultimaNotaOperatore = noteInterne[0] || null;
  const azioniStorico = storicoOperatore;
  const annullatoAt = pratica.ordine_annullato_cliente_at;
  const statoCommerciale = pratica.ordine_rifiutato_cliente ? "Ordine rifiutato dal cliente" : annullatoAt ? "Ordine annullato dal cliente" : etichettaStato(pratica.stato_commerciale);
  const archivioMensile = String(navigazione.filtro || "").includes("mese_precedente");
  const ordineAnnullabile = pratica.tipo_flusso === "commerciale" && pratica.stato_commerciale === "ordine_acquisito"
    && pratica.stato_fatturazione !== "fatturato" && !pratica.data_fattura
    && !documentiAmministrativi.some(documento => documento.tipo_documento === "fattura");

  const rawCodes = rawArray<RawCode>(
    pratica.dati_raw,
    "codici_identificativi_estratti"
  );
  const rawAttachments = rawArray<RawAttachment>(
    pratica.dati_raw,
    "allegati_keplero"
  );
  const rawMessages = rawArray<RawMessage>(
    pratica.dati_raw,
    "messaggi_keplero"
  );

  const ultimoClienteUtile = rawString(
    pratica.dati_raw,
    "ultimo_messaggio_cliente_utile"
  );
  const riepilogoOperativo = rawString(
    pratica.dati_raw,
    "riepilogo_operativo"
  );

  const verifichePerCodice = new Map(
    verificheCodici.map((item) => [
      item.codice_normalizzato,
      item.esito,
    ])
  );

  function normalizzaCodiceUi(codice: string) {
    return codice.trim().toUpperCase().replace(/\s+/g, "");
  }

  function esitoCodice(codice: string) {
    const conSpazi = codice.trim().toUpperCase();
    const compatto = normalizzaCodiceUi(codice);

    return (
      verifichePerCodice.get(compatto) ||
      verifichePerCodice.get(conSpazi) ||
      null
    );
  }

  const codiciMappa = new Map<
    string,
    {
      codice: string;
      tipo: string;
      fonte: string;
      esito: "confermato" | "scartato" | null;
      note: string | null;
    }
  >();

  for (const item of codici) {
    const codice = (item.codice || "").trim();
    if (!codice) continue;

    const chiave = normalizzaCodiceUi(codice);

    codiciMappa.set(chiave, {
      codice,
      tipo: item.tipo_codice || "Identificativo",
      fonte: item.fonte || "Database",
      esito:
        esitoCodice(codice) ||
        (item.verificato_operatore ? "confermato" : null),
      note: item.note || null,
    });
  }

  for (const item of rawCodes) {
    const codice = (item.codice || "").trim();
    if (!codice) continue;

    const chiave = normalizzaCodiceUi(codice);

    if (!codiciMappa.has(chiave)) {
      codiciMappa.set(chiave, {
        codice,
        tipo: "Identificativo",
        fonte:
          item.fonte === "cliente"
            ? "Cliente"
            : "Estrazione automatica dalla chat",
        esito:
          esitoCodice(codice) ||
          (item.verificato ? "confermato" : null),
        note: null,
      });
    } else {
      const esistente = codiciMappa.get(chiave)!;
      esistente.esito = esitoCodice(codice) || esistente.esito;
    }
  }

  for (const item of codiciOperatore) {
    const codice = (item.codice || "").trim();
    if (!codice) continue;

    const chiave = normalizzaCodiceUi(codice);

    codiciMappa.set(chiave, {
      codice,
      tipo: item.tipo_codice || "Altro",
      fonte: "Operatore",
      esito: esitoCodice(codice) || "confermato",
      note: item.note || null,
    });
  }

  const codiciVisualizzati = Array.from(codiciMappa.values());

  const codiciConfermati = codiciVisualizzati.filter(
    (item) => item.esito === "confermato"
  ).length;

  const codiciScartati = codiciVisualizzati.filter(
    (item) => item.esito === "scartato"
  ).length;

  const codiciInAttesa = codiciVisualizzati.filter(
    (item) => !item.esito
  ).length;

  const codiciPronti =
    codiciVisualizzati.length > 0 &&
    codiciInAttesa === 0 &&
    codiciConfermati > 0;

  const dtcConfermati = dtc.filter(
    (item) => item.esito === "confermato"
  ).length;

  const dtcScartati = dtc.filter(
    (item) => item.esito === "scartato"
  ).length;

  const dtcInAttesa = dtc.filter(
    (item) => !["confermato", "scartato"].includes(item.esito)
  ).length;

  const faseInizialeConfermaCliente =
    pratica.tipo_flusso === "commerciale" &&
    ["raccolta_dati", "richiesta_verifica", "da_preventivare"].includes(
      pratica.stato_commerciale ?? ""
    );

  // FIX_CONFERMA_RIEPILOGO_UI_20260911: modifica soltanto la presentazione.
  // Il riepilogo non richiede conferma; il vecchio stato "in_attesa" resta
  // nel database ma non genera un avviso operativo. Le conferme registrate
  // restano visibili nelle stesse fasi di prima. Codici e azioni sono separati.
  const statoConfermaClienteVisuale: "non_richiesta" | "confermato" =
    faseInizialeConfermaCliente &&
    pratica.stato_conferma_cliente === "confermato"
      ? "confermato"
      : "non_richiesta";

  const allegatiVisualizzati =
    allegati.length > 0
      ? allegati
          .filter((item) => item.url)
          .map((item) => ({
            url: item.url || "",
            tipo: item.tipo || "Allegato",
            nome: item.tipo || "Allegato",
            fonte: item.fonte || "database",
            leggibile: item.leggibile,
          }))
      : rawAttachments
          .filter((item) => item.url)
          .map((item) => ({
            url: item.url || "",
            tipo: item.tipo || "Allegato",
            nome: item.nome || item.tipo || "Allegato",
            fonte: "Keplero",
            leggibile: null,
          }));

  const prossima = prossimaAzione({ ...pratica, scelta_cliente: sceltaCliente,
    assistenze_rientro: assistenzeRientro, attivita_operative: attivitaOperative,
    offerta_da_verificare: [...offerte].sort((a, b) => Date.parse(b.registrata_at) - Date.parse(a.registrata_at) || b.id.localeCompare(a.id))[0]?.stato === 'da_verificare',
  }, giornoRoma());

  return (
    <main className="min-h-screen bg-slate-50">
      <BarraOperatore operatore={operatoreAttivo} />

      <div className="mx-auto max-w-[1500px] px-4 py-6 text-slate-900 sm:px-6">
        <NavigazionePratica
          key={`alto-${pratica.id}`}
          praticaId={pratica.id}
          nav={navigazione.nav}
          filtro={navigazione.filtro}
          cerca={navigazione.cerca}
        />

        <AvvisoResi pratica={pratica.id} veicolo={pratica.targa} />
        <AvvisoOrdine pratica={pratica}>
          {!archivioMensile && ordineAnnullabile && !documentiAmministrativi.some(d => d.tipo_documento === "proforma") && (
            <RinunciaOrdine rifiuto praticaId={pratica.id} acquisitoAt={pratica.ordine_acquisito_at} />
          )}
        </AvvisoOrdine>
        <header className="mb-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500">
                Italiana Ricambi / ItalianaABS
              </p>

              <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
                {codicePratica(pratica)} · {pratica.targa || 'Targa da completare'}
              </h1>

              <p className="mt-2 text-base font-semibold text-slate-700">{[pratica.marca_veicolo, pratica.modello_veicolo].filter(Boolean).join(' ') || 'Veicolo da identificare'} · {pratica.nome_cliente || 'Cliente da identificare'}</p>
              <p className="mt-2 text-sm text-slate-600">Stato: {pratica.tipo_flusso === 'assistenza' ? etichettaStato(pratica.stato_assistenza) : statoCommerciale} · Fatturazione: {etichettaStato(pratica.stato_fatturazione)}</p>

              <p className="mt-2 text-sm text-slate-500">
                Creata {formattaData(pratica.created_at)}
              </p>

              <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3">
                <p className="text-sm font-bold text-blue-950">
                  Provenienza: {provenienza.label}
                </p>
                <p className="mt-1 text-sm text-blue-900">{provenienza.indicazione}</p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <span
                className={`rounded-full px-4 py-2 text-xs font-bold ${
                  pratica.tipo_flusso === "assistenza"
                    ? "bg-purple-100 text-purple-800"
                    : "bg-blue-100 text-blue-800"
                }`}
              >
                {pratica.tipo_flusso === "assistenza"
                  ? "ASSISTENZA"
                  : "COMMERCIALE"}
              </span>

              {pratica.tipo_flusso === "commerciale" &&
                statoConfermaClienteVisuale === "confermato" && (
                  <span className="rounded-full px-4 py-2 text-xs font-bold bg-green-100 text-green-800">
                    DATI CONFERMATI DAL CLIENTE
                  </span>
                )}

              {pratica.tipo_flusso === "assistenza" && (
                <span
                  className={`rounded-full px-4 py-2 text-xs font-bold ${
                    pratica.priorita_assistenza === "urgente"
                      ? "bg-red-100 text-red-800"
                      : pratica.priorita_assistenza === "alta"
                      ? "bg-orange-100 text-orange-800"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  PRIORITÀ {(pratica.priorita_assistenza || "normale").toUpperCase()}
                </span>
              )}
            </div>
          </div>
        </header>

        {!archivioMensile && (ordineAnnullabile || annullatoAt) && (
          <RinunciaOrdine key={annullatoAt || "ordine-aperto"} praticaId={pratica.id}
            annullatoAt={annullatoAt} acquisitoAt={pratica.ordine_acquisito_at} />
        )}

        {ultimaNotaOperatore && (
          <section
            aria-label="Ultima annotazione operatore"
            className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 px-6 py-5 shadow-sm"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-amber-800">
                  Ultima annotazione operatore
                </p>
                <p className="mt-2 whitespace-pre-wrap text-base font-semibold leading-7 text-slate-900">
                  {ultimaNotaOperatore.testo}
                </p>
              </div>

              <div className="shrink-0 text-sm sm:text-right">
                <div className="font-bold text-amber-950">
                  {ultimaNotaOperatore.autore}
                </div>
                <div className="mt-1 text-xs text-amber-700">
                  {formattaData(ultimaNotaOperatore.created_at)}
                </div>
              </div>
            </div>
          </section>
        )}

        <SchedaPratica key={pratica.id} praticaId={pratica.id} iniziale={ricercaCliente ? 'amministrazione' : 'dati'} azione={prossima}
          protetta={Boolean(pratica.blocco_operatore || pratica.blocco_classificazione_operatore || pratica.campi_bloccati_operatore?.length)}>
        <div className="pratica-griglia grid gap-6 xl:grid-cols-3">
          <section className="space-y-6 xl:col-span-2">
            <SezionePraticaVisibile sezioni={['logistica']}>
            <AssistenzeRientro praticaId={pratica.id} assistenze={assistenzeRientro} solaLettura={String(navigazione.filtro || "").includes("mese_precedente")} />
            </SezionePraticaVisibile>
            <SezionePraticaVisibile sezioni={['offerta']}>
            {documentiPreventivo === null ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4">Acquisizione automatica preventivi da verificare: registro non disponibile.</p> : <DocumentiPreventivoAutomatici documenti={documentiPreventivo} />}
            </SezionePraticaVisibile>
            <SezionePraticaVisibile sezioni={['logistica']}>
            <section className="rounded-xl border bg-slate-50 p-4"><h2 className="text-xl font-bold">Spedizioni MBE</h2><Link href="/mbe" className="text-blue-800 underline">Apri registro MBE</Link>{spedizioniMbe === null ? <p role="alert">Registro MBE non disponibile.</p> : <SpedizioniMbe righe={spedizioniMbe} />}</section>
            </SezionePraticaVisibile>
            <SezionePraticaVisibile sezioni={['offerta']}>
            <OfferteEScelta dataInvio={pratica.preventivo_inviato_at || null} praticaId={pratica.id} scelta={sceltaCliente} offerte={offerte} opzioni={opzioniOfferta} preventivi={preventiviOfferta} solaLettura={archivioMensile || Boolean(annullatoAt)} />
            </SezionePraticaVisibile>
            <Card titolo="Cliente e veicolo">
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo label="Cliente" value={pratica.nome_cliente} />
                <Campo label="Telefono" value={pratica.telefono} />
              </div>

              <div className="mt-6 border-t border-slate-200 pt-5">
                <div className="mb-4">
                  <div className="text-sm font-bold text-slate-900">
                    Dati pratica modificabili dall&apos;operatore
                  </div>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    Correggi o completa i dati ricevuti da Keplero. Con il
                    salvataggio i valori presenti vengono confermati come dati
                    dell&apos;operatore e protetti dagli aggiornamenti automatici.
                  </p>
                </div>

                <DatiPraticaOperatore key={pratica.id} praticaId={pratica.id} iniziali={leggiDatiModificabili(pratica)} />
              </div>
            </Card>

            <Card titolo="Problema / riepilogo operativo">
              {pratica.tipo_guasto && (
                <div className="mb-3">
                  <span className="inline-flex rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">
                    Tipo guasto:{" "}
                    {pratica.tipo_guasto === "idraulico_meccanico"
                      ? "Idraulico / meccanico"
                      : pratica.tipo_guasto === "elettrico_elettronico"
                      ? "Elettrico / elettronico"
                      : "Non definito / da verificare"}
                  </span>
                </div>
              )}

              <p className="whitespace-pre-wrap text-sm leading-6 text-slate-800">
                {pratica.descrizione_guasto ||
                  riepilogoOperativo ||
                  "Nessuna descrizione disponibile."}
              </p>

              {ultimoClienteUtile && (
                <div className="mt-5 rounded-xl border border-blue-200 bg-blue-50 p-4">
                  <div className="mb-2 text-xs font-bold uppercase tracking-wide text-blue-600">
                    Ultimo messaggio cliente utile
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-6 text-slate-800">
                    {ultimoClienteUtile}
                  </p>
                </div>
              )}
            </Card>

            <Card titolo="Codici identificativi">
              <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-4">
                <div className="text-sm font-bold text-blue-900">
                  Aggiungi codice corretto
                </div>
                <p className="mt-1 text-xs leading-5 text-blue-800">
                  Se l’AI ha letto male un codice, scartalo e inserisci qui
                  quello corretto. Il nuovo codice viene registrato come
                  <strong> Operatore</strong> e confermato automaticamente.
                </p>

                <form
                  action={aggiungiCodiceOperatore}
                  className="mt-4 grid gap-3 md:grid-cols-[150px_1fr_auto]"
                >
                  <input
                    type="hidden"
                    name="pratica_id"
                    value={pratica.id}
                  />

                  <select
                    name="tipo_codice"
                    defaultValue="OE"
                    className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800"
                  >
                    <option value="OE">OE</option>
                    <option value="Bosch">Bosch</option>
                    <option value="ATE">ATE</option>
                    <option value="Identificativo">Identificativo</option>
                    <option value="Altro">Altro</option>
                  </select>

                  <input
                    type="text"
                    name="codice"
                    required
                    maxLength={100}
                    placeholder="Inserisci il codice corretto"
                    className="rounded-lg border border-blue-200 bg-white px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-blue-500"
                  />

                  <button
                    type="submit"
                    className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-blue-700"
                  >
                    Aggiungi e conferma
                  </button>
                </form>
              </div>

              {codiciVisualizzati.length ? (
                <>
                  <div className="mb-5 flex flex-wrap gap-2 text-xs font-bold">
                    <span className="rounded-full bg-green-100 px-3 py-1 text-green-800">
                      Confermati: {codiciConfermati}
                    </span>
                    <span className="rounded-full bg-red-100 px-3 py-1 text-red-800">
                      Scartati: {codiciScartati}
                    </span>
                    <span className="rounded-full bg-orange-100 px-3 py-1 text-orange-800">
                      Da verificare: {codiciInAttesa}
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="py-3 pr-4">Tipo</th>
                          <th className="py-3 pr-4">Codice</th>
                          <th className="py-3 pr-4">Fonte</th>
                          <th className="py-3 pr-4">Esito</th>
                          <th className="py-3">Azioni</th>
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-slate-100">
                        {codiciVisualizzati.map((codice, index) => (
                          <tr key={`${codice.codice}-${index}`}>
                            <td className="py-3 pr-4 text-slate-600">
                              {codice.tipo}
                            </td>

                            <td className="py-3 pr-4 font-mono font-bold text-slate-950">
                              {codice.codice}
                            </td>

                            <td className="py-3 pr-4 text-slate-600">
                              {codice.fonte === "Operatore" ? (
                                <span className="font-bold text-blue-700">
                                  Operatore
                                </span>
                              ) : (
                                codice.fonte
                              )}
                            </td>

                            <td className="py-3 pr-4">
                              {codice.esito === "confermato" ? (
                                <span className="font-bold text-green-700">
                                  ✓ Confermato
                                </span>
                              ) : codice.esito === "scartato" ? (
                                <span className="font-bold text-red-700">
                                  ✕ Scartato
                                </span>
                              ) : (
                                <span className="font-bold text-orange-700">
                                  Da verificare
                                </span>
                              )}
                            </td>

                            <td className="py-3">
                              <div className="flex flex-wrap gap-2">
                                <VerificaCodiceButton
                                  praticaId={pratica.id}
                                  codice={codice.codice}
                                  esito="confermato"
                                  label="✓ Conferma"
                                  disabilitato={
                                    codice.esito === "confermato"
                                  }
                                  className="bg-green-100 text-green-800 hover:bg-green-200"
                                />

                                <VerificaCodiceButton
                                  praticaId={pratica.id}
                                  codice={codice.codice}
                                  esito="scartato"
                                  label="✕ Scarta"
                                  disabilitato={codice.esito === "scartato"}
                                  className="bg-red-100 text-red-800 hover:bg-red-200"
                                />
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-orange-200 bg-orange-50 p-4">
                  <p className="text-sm font-bold text-orange-900">
                    Nessun codice identificativo disponibile.
                  </p>
                  <p className="mt-1 text-sm leading-6 text-orange-800">
                    Per una pratica commerciale il preventivo resta bloccato
                    finché non è presente almeno un codice identificativo
                    confermato.
                  </p>
                </div>
              )}
            </Card>

            <Card titolo="DTC / codici guasto">
              <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4">
                <div className="text-sm font-bold text-red-900">
                  Aggiungi DTC corretto
                </div>
                <p className="mt-1 text-xs leading-5 text-red-800">
                  Se Keplero ha letto male un codice guasto, scartalo e inserisci
                  qui quello corretto. Il nuovo DTC viene registrato come
                  <strong> Operatore</strong> e confermato automaticamente.
                </p>

                <form
                  action={aggiungiDtcOperatore}
                  className="mt-4 grid gap-3 md:grid-cols-[180px_1fr_auto]"
                >
                  <input
                    type="hidden"
                    name="pratica_id"
                    value={pratica.id}
                  />

                  <input
                    type="text"
                    name="codice"
                    required
                    maxLength={100}
                    placeholder="Es. C0035-5A"
                    className="rounded-lg border border-red-200 bg-white px-3 py-2 font-mono text-sm font-bold text-slate-900 outline-none focus:border-red-500"
                  />

                  <input
                    type="text"
                    name="descrizione"
                    maxLength={500}
                    placeholder="Descrizione del DTC (opzionale)"
                    className="rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-red-500"
                  />

                  <button
                    type="submit"
                    className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-red-700"
                  >
                    Aggiungi e conferma
                  </button>
                </form>
              </div>

              {dtc.length ? (
                <>
                  <div className="mb-5 flex flex-wrap gap-2 text-xs font-bold">
                    <span className="rounded-full bg-green-100 px-3 py-1 text-green-800">
                      Confermati: {dtcConfermati}
                    </span>
                    <span className="rounded-full bg-red-100 px-3 py-1 text-red-800">
                      Scartati: {dtcScartati}
                    </span>
                    <span className="rounded-full bg-orange-100 px-3 py-1 text-orange-800">
                      Da verificare: {dtcInAttesa}
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="py-3 pr-4">Codice</th>
                          <th className="py-3 pr-4">Descrizione</th>
                          <th className="py-3 pr-4">Fonte</th>
                          <th className="py-3 pr-4">Esito</th>                          <th className="py-3">Azioni</th>
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-slate-100">
                        {dtc.map((item, index) => (
                          <tr key={item.id || `${item.codice}-${index}`}>
                            <td className="py-3 pr-4 align-top font-mono font-bold text-slate-950">
                              {item.codice}
                            </td>

                            <td className="py-3 pr-4 align-top text-slate-700">
                              {item.descrizione || "—"}
                            </td>

                            <td className="py-3 pr-4 align-top text-slate-600">
                              {item.fonte === "operatore" ? (
                                <span className="font-bold text-blue-700">
                                  Operatore
                                </span>
                              ) : (
                                etichettaStato(item.fonte)
                              )}
                            </td>

                            <td className="py-3 pr-4 align-top">
                              {item.esito === "confermato" ? (
                                <span className="font-bold text-green-700">
                                  ✓ Confermato
                                </span>
                              ) : item.esito === "scartato" ? (
                                <span className="font-bold text-red-700">
                                  ✕ Scartato
                                </span>
                              ) : (
                                <span className="font-bold text-orange-700">
                                  Da verificare
                                </span>
                              )}
                            </td>

                            <td className="py-3 align-top">
                              <div className="flex flex-wrap gap-2">
                                <VerificaDtcButton
                                  praticaId={pratica.id}
                                  codice={item.codice}
                                  esito="confermato"
                                  label="✓ Conferma"
                                  disabilitato={item.esito === "confermato"}
                                  className="bg-green-100 text-green-800 hover:bg-green-200"
                                />

                                <VerificaDtcButton
                                  praticaId={pratica.id}
                                  codice={item.codice}
                                  esito="scartato"
                                  label="✕ Scarta"
                                  disabilitato={item.esito === "scartato"}
                                  className="bg-red-100 text-red-800 hover:bg-red-200"
                                />
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="text-sm font-bold text-slate-800">
                    Nessun DTC presente.
                  </p>
                  <p className="mt-1 text-sm leading-6 text-slate-600">
                    Nessun codice guasto è stato importato nella tabella DTC per
                    questa pratica.
                  </p>
                </div>
              )}
            </Card>

            <Card titolo="Allegati Keplero">
              {allegatiVisualizzati.length ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {allegatiVisualizzati.map((allegato, index) => (
                    <div
                      key={`${allegato.url}-${index}`}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="break-words text-sm font-bold text-slate-900">
                        {allegato.nome}
                      </div>

                      <div className="mt-1 text-xs text-slate-500">
                        Tipo: {allegato.tipo} · Fonte: {allegato.fonte}
                      </div>

                      <a
                        href={allegato.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 inline-flex rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white transition hover:bg-slate-700"
                      >
                        Apri allegato
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-500">
                  Nessun allegato presente nella conversazione esportata.
                </p>
              )}
            </Card>

            <Card titolo="Conversazione Keplero">
              {rawMessages.length ? (
                <details>
                  <summary className="cursor-pointer select-none text-sm font-bold text-blue-700">
                    Mostra conversazione completa ({rawMessages.length} messaggi)
                  </summary>

                  <div className="mt-5 space-y-3">
                    {rawMessages.map((messaggio, index) => (
                      <div
                        key={`${messaggio.timestamp}-${index}`}
                        className={`rounded-xl border p-4 ${
                          messaggio.sender === "user"
                            ? "border-blue-200 bg-blue-50"
                            : "border-slate-200 bg-slate-50"
                        }`}
                      >
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
                            {messaggio.sender === "user"
                              ? "Cliente"
                              : messaggio.operator
                              ? `Operatore: ${messaggio.operator}`
                              : "Keplero"}
                          </div>

                          <div className="text-xs text-slate-400">
                            {formattaData(messaggio.timestamp)}
                          </div>
                        </div>

                        <p className="break-words whitespace-pre-wrap text-sm leading-6 text-slate-800">
                          {messaggio.message}
                        </p>
                      </div>
                    ))}
                  </div>
                </details>
              ) : (
                <p className="text-sm text-slate-500">
                  Conversazione completa non ancora importata.
                </p>
              )}
            </Card>
          </section>

          <aside className="space-y-6">
            {!annullatoAt && <Card titolo="Azioni operatore">
              <p className="mb-4 text-sm leading-6 text-slate-500">
                Usa questi pulsanti solo quando vuoi cambiare realmente lo stato
                della pratica. Ogni azione viene registrata nello storico.
              </p>

              {pratica.tipo_flusso === "assistenza" ? (
                <div className="grid gap-3">
                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="assistenza_in_gestione"
                    label="Prendi in carico"
                    className="bg-blue-600 text-white hover:bg-blue-700"
                    disabilitata={pratica.stato_assistenza === "in_gestione"}
                    motivoDisabilitata="Stato attuale"
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="assistenza_attesa_cliente"
                    label="Attesa cliente"
                    className="bg-amber-100 text-amber-900 hover:bg-amber-200"
                    disabilitata={pratica.stato_assistenza === "attesa_cliente"}
                    motivoDisabilitata="Stato attuale"
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="assistenza_attesa_rientro"
                    label="Attesa rientro"
                    className="bg-orange-100 text-orange-900 hover:bg-orange-200"
                    disabilitata={pratica.stato_assistenza === "attesa_rientro"}
                    motivoDisabilitata="Stato attuale"
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="assistenza_risolta"
                    label="Segna come risolta"
                    className="bg-green-600 text-white hover:bg-green-700"
                    disabilitata={["risolta", "chiusa"].includes(
                      pratica.stato_assistenza || ""
                    )}
                    motivoDisabilitata="Stato attuale"
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="operatore_non_assistenza"
                    label="Non è un’assistenza"
                    className="bg-slate-800 text-white hover:bg-slate-900"
                  />
                </div>
              ) : (
                <div>
                  {statoConfermaClienteVisuale === "confermato" && (
                    <div className="mb-4 rounded-xl border border-green-200 bg-green-50 p-4">
                      <div className="text-sm font-bold text-green-900">
                        Dati confermati dal cliente
                      </div>
                      <p className="mt-1 text-xs leading-5 text-green-800">
                        La conferma esplicita del cliente risulta registrata
                        {pratica.conferma_cliente_at
                          ? ` il ${formattaData(pratica.conferma_cliente_at)}`
                          : ""}.
                      </p>
                    </div>
                  )}

                  <div
                    className={`mb-4 rounded-xl border p-4 ${
                      codiciPronti
                        ? "border-green-200 bg-green-50"
                        : "border-orange-200 bg-orange-50"
                    }`}
                  >
                    <div
                      className={`text-sm font-bold ${
                        codiciPronti ? "text-green-800" : "text-orange-900"
                      }`}
                    >
                      {codiciPronti
                        ? "Codici verificati: pratica sbloccata"
                        : "Verifica codici necessaria"}
                    </div>

                    <div className="mt-1 text-xs leading-5 text-slate-600">
                      {codiciVisualizzati.length === 0
                        ? "Non è presente alcun codice identificativo."
                        : `${codiciConfermati} confermati · ${codiciScartati} scartati · ${codiciInAttesa} da verificare`}
                    </div>

                    {!codiciPronti && (
                      <div className="mt-2 text-xs font-semibold text-orange-800">
                        Dati verificati e Preventivo inviato restano bloccati.
                      </div>
                    )}
                  </div>

                  <div className="grid gap-3">
                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="commerciale_richiesta_verifica"
                    label="Richiesta verifiche / attesa risposta"
                    className="bg-yellow-100 text-yellow-900 hover:bg-yellow-200"
                    disabilitata={
                      pratica.stato_commerciale === "richiesta_verifica" ||
                      ["preventivo_inviato", "ordine_acquisito", "rifiutato"].includes(
                        pratica.stato_commerciale ?? ""
                      ) ||
                      pratica.stato_fatturazione === "fatturato"
                    }
                    motivoDisabilitata={
                      pratica.stato_commerciale === "richiesta_verifica"
                        ? "Stato attuale"
                        : "Bloccato: pratica già avanzata"
                    }
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="commerciale_dati_mancanti"
                    label="Dati mancanti"
                    className="bg-slate-200 text-slate-900 hover:bg-slate-300"
                    disabilitata={
                      pratica.stato_completezza === "dati_mancanti" ||
                      ["preventivo_inviato", "ordine_acquisito", "rifiutato"].includes(
                        pratica.stato_commerciale ?? ""
                      ) ||
                      pratica.stato_fatturazione === "fatturato"
                    }
                    motivoDisabilitata={
                      pratica.stato_completezza === "dati_mancanti"
                        ? "Stato attuale"
                        : "Bloccato: pratica già avanzata"
                    }
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="commerciale_dati_verificati"
                    label="Dati verificati → da preventivare"
                    className="bg-orange-100 text-orange-900 hover:bg-orange-200"
                    disabilitata={
                      pratica.stato_commerciale === "da_preventivare" ||
                      ["preventivo_inviato", "ordine_acquisito", "rifiutato"].includes(
                        pratica.stato_commerciale ?? ""
                      ) ||
                      pratica.stato_fatturazione === "fatturato" ||
                      !codiciPronti
                    }
                    motivoDisabilitata={
                      pratica.stato_commerciale === "da_preventivare"
                        ? "Stato attuale"
                        : ["preventivo_inviato", "ordine_acquisito", "rifiutato"].includes(
                            pratica.stato_commerciale ?? ""
                          ) || pratica.stato_fatturazione === "fatturato"
                        ? "Bloccato: pratica già avanzata"
                        : "Bloccato: verifica codici"
                    }
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="commerciale_preventivo_inviato"
                    label="Preventivo inviato"
                    className="bg-blue-600 text-white hover:bg-blue-700"
                    disabilitata={
                      pratica.stato_commerciale === "preventivo_inviato" ||
                      pratica.stato_commerciale === "ordine_acquisito" ||
                      pratica.stato_commerciale === "rifiutato" ||
                      pratica.stato_fatturazione === "fatturato" ||
                      !codiciPronti
                    }
                    motivoDisabilitata={
                      pratica.stato_commerciale === "preventivo_inviato"
                        ? "Stato attuale"
                        : pratica.stato_commerciale === "ordine_acquisito"
                        ? "Bloccato: ordine già acquisito"
                        : pratica.stato_fatturazione === "fatturato"
                        ? "Bloccato: pratica già fatturata"
                        : pratica.stato_commerciale === "rifiutato"
                        ? "Bloccato: lavorazione rifiutata"
                        : "Bloccato: verifica codici"
                    }
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="commerciale_ordine_acquisito"
                    label="Ordine acquisito"
                    className="bg-red-100 text-red-900 hover:bg-red-200"
                    disabilitata={
                      pratica.stato_commerciale !== "preventivo_inviato" ||
                      pratica.stato_fatturazione === "fatturato"
                    }
                    motivoDisabilitata={
                      pratica.stato_fatturazione === "fatturato"
                        ? "Bloccato: pratica già fatturata"
                        : pratica.stato_commerciale === "ordine_acquisito"
                        ? "Completato"
                        : "Bloccato: prima invia il preventivo"
                    }
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="commerciale_fatturata"
                    label="Fatturata"
                    className="bg-green-600 text-white hover:bg-green-700"
                    disabilitata={
                      pratica.stato_fatturazione === "fatturato" ||
                      !prontaPerFatturazione(pratica)
                    }
                    motivoDisabilitata={
                      pratica.stato_fatturazione === "fatturato"
                        ? "Stato attuale"
                        : "Bloccato: completa e conferma i dati del cliente"
                    }
                  />

                  <AzioneOperatore
                    praticaId={pratica.id}
                    azione="commerciale_rifiuta_lavorazione"
                    label="Rifiuta lavorazione"
                    className="bg-red-600 text-white hover:bg-red-700"
                    disabilitata={
                      pratica.stato_commerciale === "rifiutato" ||
                      
                      pratica.stato_fatturazione === "fatturato"
                    }
                    motivoDisabilitata={
                      pratica.stato_commerciale === "rifiutato"
                        ? "Stato attuale"
                        : pratica.stato_fatturazione === "fatturato"
                        ? "Bloccato: pratica già fatturata"
                                                : "Stato attuale"
                    }
                  />
                  </div>

                  <details className="mt-5 rounded-xl border border-slate-300 bg-slate-50 p-4">
                    <summary className="cursor-pointer select-none text-sm font-bold text-slate-800">
                      Correzione manuale stato operatore
                    </summary>

                    <p className="mt-3 text-xs leading-5 text-slate-600">
                      Usa questa sezione quando la pratica è già più avanti di
                      quanto risulta dalla classificazione automatica. Questi
                      comandi bypassano i blocchi sui codici e rendono
                      prevalente lo stato scelto dall’operatore.
                    </p>

                    <div className="mt-4 grid gap-3">
                      <CorrezioneStatoOperatore
                        praticaId={pratica.id}
                        stato="da_preventivare"
                        label="Imposta: Da preventivare"
                        className="bg-orange-100 text-orange-900 hover:bg-orange-200"
                        disabilitata={
                          pratica.stato_commerciale === "da_preventivare" ||
                          pratica.stato_commerciale === "ordine_acquisito" ||
                          pratica.stato_fatturazione === "fatturato"
                        }
                        motivoDisabilitata={
                          pratica.stato_fatturazione === "fatturato"
                            ? "Bloccato: pratica già fatturata"
                            : pratica.stato_commerciale === "ordine_acquisito"
                            ? "Bloccato: ordine già acquisito"
                            : "Stato attuale"
                        }
                      />

                      <CorrezioneStatoOperatore
                        praticaId={pratica.id}
                        stato="preventivo_inviato"
                        label="Imposta: Preventivo inviato"
                        className="bg-blue-600 text-white hover:bg-blue-700"
                        disabilitata={
                          pratica.stato_commerciale === "preventivo_inviato" ||
                          pratica.stato_commerciale === "ordine_acquisito" ||
                          pratica.stato_fatturazione === "fatturato"
                        }
                        motivoDisabilitata={
                          pratica.stato_fatturazione === "fatturato"
                            ? "Bloccato: pratica già fatturata"
                            : pratica.stato_commerciale === "ordine_acquisito"
                            ? "Bloccato: ordine già acquisito"
                            : "Stato attuale"
                        }
                      />

                      <CorrezioneStatoOperatore
                        praticaId={pratica.id}
                        stato="ordine_acquisito"
                        label="Imposta: Ordine acquisito"
                        className="bg-red-100 text-red-900 hover:bg-red-200"
                        disabilitata={
                          pratica.stato_fatturazione === "fatturato" ||
                          (pratica.stato_commerciale === "ordine_acquisito" &&
                            pratica.stato_fatturazione === "da_fatturare")
                        }
                        motivoDisabilitata={
                          pratica.stato_fatturazione === "fatturato"
                            ? "Bloccato: pratica già fatturata"
                            : "Stato attuale"
                        }
                      />

                      <CorrezioneStatoOperatore
                        praticaId={pratica.id}
                        stato="fatturata"
                        label="Imposta: Fatturata"
                        className="bg-green-600 text-white hover:bg-green-700"
                        disabilitata={!prontaPerFatturazione(pratica)}
                        motivoDisabilitata={pratica.stato_fatturazione === "fatturato"
                          ? "Stato attuale" : "Completa e conferma prima i dati del cliente"}
                      />
                    </div>
                  </details>
                </div>
              )}
            </Card>}

            <SezionePraticaVisibile sezioni={['logistica']}>
            {(esitiGls.righe.length > 0 || esitiGls.errore) && <section className="mb-5 rounded-2xl border border-blue-200 bg-white p-5">
              <h2 className="mb-3 text-lg font-bold text-blue-950">Esiti delle prese GLS</h2>
              <p className="mb-3 text-xs text-slate-600">Il ritiro effettuato non equivale alla ricezione del dispositivo. Gli esiti si riferiscono al controllo indicato.</p>
              {esitiGls.errore && <p className="text-sm text-red-800">{esitiGls.errore}</p>}
              <div className="space-y-3">{esitiGls.righe.map(e => <EsitoGlsCard key={e.id} esito={e} />)}</div>
            </section>}
            </SezionePraticaVisibile>
            {attivitaOperative.length > 0 && (
              <Card titolo="Attività operative rilevate">
                <div className="space-y-4">
                  {attivitaOperative.map((attivita) => (
                    <div
                      key={attivita.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-slate-950">
                            {titoloAttivitaOperativa(attivita.tipo)}
                          </div>
                          <div className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                            {attivita.tipo.startsWith("ritiro_") ? etichettaPresa(attivita) : etichettaStato(attivita.stato)} · {formattaData(attivita.richiesta_at)}
                          </div>
                        </div>
                        {attivita.codice_pratica_origine && (
                          <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-slate-700 ring-1 ring-slate-200">
                            Origine {attivita.codice_pratica_origine}
                          </span>
                        )}
                      </div>

                      <blockquote className="mt-3 border-l-4 border-slate-300 pl-3 text-sm text-slate-700">
                        “{attivita.evidenza}”
                      </blockquote>

                      {attivita.stato === "da_collegare" && (
                        <p className="mt-3 rounded-lg bg-amber-100 px-3 py-2 text-xs font-semibold text-amber-950">
                          Collegamento non univoco: verificare pratica, targa e ordine prima di procedere.
                        </p>
                      )}

                      {attivita.tipo.startsWith("ritiro_") ? <GestioneRitiro praticaId={pratica.id} attivita={attivita} solaLettura={String(navigazione.filtro || "").includes("mese_precedente")} /> : (
                      <div className="mt-4 grid gap-2 sm:grid-cols-3">
                        {attivita.tipo === "ritiro_programma_scambio" && (
                          <AzioneAttivita
                            praticaId={pratica.id}
                            attivitaId={attivita.id}
                            azione="programma"
                            label="Segna programmato"
                            className="bg-amber-100 text-amber-950 hover:bg-amber-200"
                            disabilitata={
                              attivita.stato === "programmata" ||
                              !attivita.pratica_origine_id
                            }
                          />
                        )}
                        <AzioneAttivita
                          praticaId={pratica.id}
                          attivitaId={attivita.id}
                          azione="completa"
                          label={
                            attivita.tipo === "ritiro_programma_scambio"
                              ? "Segna ritirato"
                              : "Segna richiamato"
                          }
                          className="bg-green-600 text-white hover:bg-green-700"
                          disabilitata={attivita.stato === "da_collegare"}
                        />
                        <AzioneAttivita
                          praticaId={pratica.id}
                          attivitaId={attivita.id}
                          azione="annulla"
                          label="Annulla attività"
                          className="bg-slate-200 text-slate-900 hover:bg-slate-300"
                        />
                      </div>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            )}

            <Card titolo="Logistica / ritiro">
              {attivitaOperative.some(a => a.tipo.startsWith("ritiro_")) && <div className="mb-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
                {attivitaOperative.filter(a => a.tipo.startsWith("ritiro_")).map(a => <p key={a.id} className="font-semibold">
                  Ritiro in corso: {titoloAttivitaOperativa(a.tipo)} · {etichettaPresa(a)}
                </p>)}
                <p className="mt-1 text-xs">La presa corrente si gestisce nella sezione Attività operative. Lo stato sotto può riferirsi a un precedente invio del dispositivo.</p>
              </div>}
              <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-xs font-bold uppercase tracking-wide text-slate-400">
                  Stato logistica
                </div>
                <div className="mt-1 text-sm font-bold text-slate-900">
                  {etichettaStato(pratica.stato_logistica || "non_applicabile")}
                </div>

                {pratica.ritiro_richiesto_at && (
                  <div className="mt-2 text-xs text-slate-500">
                    Richiesto: {formattaData(pratica.ritiro_richiesto_at)}
                  </div>
                )}

                {pratica.ritiro_programmato_at && (
                  <div className="mt-1 text-xs text-slate-500">
                    Programmato: {formattaData(pratica.ritiro_programmato_at)}
                  </div>
                )}
              </div>

              {!attivitaOperative.some(a => a.tipo.startsWith("ritiro_")) && <div className="grid gap-3">
                <AzioneOperatore
                  praticaId={pratica.id}
                  azione="logistica_ritiro_richiesto"
                  label="Ritiro richiesto"
                  className="bg-blue-100 text-blue-900 hover:bg-blue-200"
                  disabilitata={[
                    "ritiro_richiesto",
                    "ritiro_programmato",
                    "ritirato",
                  ].includes(pratica.stato_logistica || "")}
                  motivoDisabilitata="Stato già avanzato"
                />

                <AzioneOperatore
                  praticaId={pratica.id}
                  azione="logistica_ritiro_programmato"
                  label="Ritiro programmato"
                  className="bg-amber-100 text-amber-900 hover:bg-amber-200"
                  disabilitata={pratica.stato_logistica !== "ritiro_richiesto"}
                  motivoDisabilitata={
                    pratica.stato_logistica === "ritiro_programmato"
                      ? "Stato attuale"
                      : "Prima segna ritiro richiesto"
                  }
                />

                <AzioneOperatore
                  praticaId={pratica.id}
                  azione="logistica_ritirato"
                  label="Ritirato"
                  className="bg-green-600 text-white hover:bg-green-700"
                  disabilitata={
                    pratica.stato_logistica === "ritirato" ||
                    !["ritiro_richiesto", "ritiro_programmato"].includes(
                      pratica.stato_logistica || ""
                    )
                  }
                  motivoDisabilitata={
                    pratica.stato_logistica === "ritirato"
                      ? "Stato attuale"
                      : "Prima richiedi o programma il ritiro"
                  }
                />

                <AzioneOperatore
                  praticaId={pratica.id}
                  azione="logistica_annulla_ritiro"
                  label="Annulla ritiro"
                  className="bg-slate-200 text-slate-900 hover:bg-slate-300"
                  disabilitata={
                    !["ritiro_richiesto", "ritiro_programmato"].includes(
                      pratica.stato_logistica || ""
                    )
                  }
                  motivoDisabilitata="Nessun ritiro attivo"
                />
              </div>}
            </Card>

            <Card titolo="Note interne operatore">
              <form action={registraNotaInternaOperatore} className="space-y-3">
                <input type="hidden" name="pratica_id" value={pratica.id} />

                <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950">
                  La nota sarà registrata come <strong>{operatoreAttivo}</strong>.
                </div>

                <div>
                  <label
                    htmlFor="testo-nota-operatore"
                    className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500"
                  >
                    Nota
                  </label>
                  <textarea
                    id="testo-nota-operatore"
                    name="testo"
                    required
                    maxLength={3000}
                    rows={4}
                    placeholder="Scrivi una nota interna sulla pratica…"
                    className="w-full resize-y rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-bold text-white transition hover:bg-slate-700"
                >
                  Salva nota interna
                </button>
              </form>

              {noteInterne.length ? (
                <div className="mt-5 space-y-3 border-t border-slate-200 pt-5">
                  {noteInterne.map((nota) => (
                      <div
                        key={nota.id}
                        className="rounded-xl border border-amber-200 bg-amber-50 p-4"
                      >
                        <div className="text-sm font-bold text-amber-950">
                          {nota.autore}
                        </div>
                        <div className="mt-1 text-xs text-amber-700">
                          {formattaData(nota.created_at)}
                        </div>
                        <div className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">
                          {nota.testo}
                        </div>
                      </div>
                  ))}
                </div>
              ) : (
                <p className="mt-4 text-sm text-slate-500">
                  Nessuna nota interna registrata.
                </p>
              )}
            </Card>

            <Card titolo="Storico operatore">
              {azioniStorico.length ? (
                <div className="space-y-3">
                  {azioniStorico.map((evento) => (
                    <div
                      key={evento.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="text-sm font-bold text-slate-900">
                        {etichettaAzione(evento.azione)}
                      </div>
                      <div className="mt-1 text-xs font-semibold text-blue-700">
                        {evento.azione === "keplero_ordine_acquisito"
                          ? "Keplero"
                          : evento.azione === "preventivo_emesso_automatico"
                            ? "Sistema preventivi"
                            : evento.operatore || "Operatore non registrato"}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {formattaData(evento.created_at)}
                      </div>
                      {evento.nota && (
                        <div className="mt-2 text-sm leading-6 text-slate-700">
                          {evento.nota}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-500">
                  Nessuna azione manuale registrata.
                </p>
              )}
            </Card>

            {documentiAmministrativi.length > 0 && <Card titolo="Documenti amministrativi registrati">
              <div className="space-y-3">{documentiAmministrativi.map(d => <div key={d.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                <p className="font-bold">{d.tipo_documento === "proforma" ? "Pro-forma" : d.tipo_documento === "fattura" ? "Fattura" : d.tipo_documento} {d.numero_documento}</p>
                <p>{d.data_documento ? new Date(`${d.data_documento}T12:00:00Z`).toLocaleDateString("it-IT", { timeZone: "Europe/Rome" }) : "Data da verificare"}</p>
                {d.documento_url && <a href={d.documento_url} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline">Apri documento</a>}
              </div>)}</div>
            </Card>}
            {pratica.tipo_flusso === "commerciale" && pratica.stato_commerciale === "ordine_acquisito" &&
              !String(navigazione.filtro || "").includes("mese_precedente") && (
                <SezionePraticaVisibile sezioni={['amministrazione']}><ImportazioneDocumentoAmministrativo praticaId={pratica.id} /></SezionePraticaVisibile>
              )}
            {(pratica.stato_fatturazione === "da_fatturare" ||
              clienteCollegato) && (
              <Card titolo="Cliente fiscale">
                {pratica.stato_fatturazione === "da_fatturare" && (
                  <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
                    <p className="text-sm font-semibold text-amber-950">
                      {fatturazioneSospesa(pratica)
                        ? "Fatturazione sospesa dall’operatore. K non può riabilitarla."
                        : prontaPerFatturazione(pratica)
                          ? "Ordine pronto per la fatturazione."
                          : "Ordine acquisito, in attesa dei dati del cliente. Escluso dalla coda Da fatturare."}
                    </p>
                    <p className="mt-2 text-sm text-slate-700">
                      Per abilitare la fatturazione collega l’anagrafica corretta con denominazione,
                      indirizzo, CAP, comune e partita IVA o codice fiscale completi.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {!fatturazioneSospesa(pratica) && (
                        <form action={gestisciFatturazioneOperatore}>
                          <input type="hidden" name="pratica_id" value={pratica.id} />
                          <input type="hidden" name="comando" value="sospendi" />
                          <button className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-bold text-white hover:bg-amber-800">
                            Sospendi: dati cliente mancanti
                          </button>
                        </form>
                      )}
                      {fatturazioneSospesa(pratica) && (
                        <form action={gestisciFatturazioneOperatore}>
                          <input type="hidden" name="pratica_id" value={pratica.id} />
                          <input type="hidden" name="comando" value="abilita" />
                          <button disabled={!clienteFiscaleCompleto(clienteCollegato)}
                            className="rounded-lg bg-green-700 px-4 py-2 text-sm font-bold text-white hover:bg-green-800 disabled:opacity-50">
                            Conferma dati e abilita fatturazione
                          </button>
                        </form>
                      )}
                    </div>
                  </div>
                )}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Stato amministrativo
                  </div>
                  <div className="mt-1 text-sm font-bold text-slate-950">
                    {etichettaStato(pratica.stato_amministrativo)}
                  </div>
                  {pratica.nota_amministrativa && (
                    <p className="mt-2 text-sm leading-6 text-slate-700">
                      {pratica.nota_amministrativa}
                    </p>
                  )}
                </div>

                {pratica.stato_richiesta_amministrativa === "da_inviare" &&
                  pratica.messaggio_richiesta_amministrativa && (
                    <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">
                      <div className="text-xs font-bold uppercase tracking-wide text-amber-800">
                        Richiesta dati pronta da inviare
                      </div>
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">
                        {pratica.messaggio_richiesta_amministrativa}
                      </p>
                      {pratica.campi_richiesta_amministrativa?.length ? (
                        <p className="mt-2 text-xs text-amber-800">
                          Contiene solo {pratica.campi_richiesta_amministrativa.length}{" "}
                          {pratica.campi_richiesta_amministrativa.length === 1
                            ? "dato mancante"
                            : "dati mancanti"}.
                        </p>
                      ) : null}
                      <form
                        action={segnaRichiestaAmministrativaInviataOperatore}
                        className="mt-3"
                      >
                        <input type="hidden" name="pratica_id" value={pratica.id} />
                        <button className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700">
                          Segna come inviata
                        </button>
                      </form>
                    </div>
                  )}

                {pratica.stato_richiesta_amministrativa === "inviata" && (
                  <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4">
                    <div className="text-xs font-bold uppercase tracking-wide text-blue-800">
                      Richiesta dati inviata
                    </div>
                    <p className="mt-1 text-sm text-slate-700">
                      In attesa della risposta del cliente
                      {pratica.richiesta_amministrativa_inviata_at
                        ? ` · ${formattaData(pratica.richiesta_amministrativa_inviata_at)}`
                        : ""}
                    </p>
                    {pratica.messaggio_richiesta_amministrativa && (
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">
                        {pratica.messaggio_richiesta_amministrativa}
                      </p>
                    )}
                  </div>
                )}

                {clienteCollegato ? (
                  <div className="mt-4">
                    <SchedaCliente cliente={clienteCollegato} />
                    <div className="mt-2 text-xs text-slate-500">
                      Collegamento {pratica.fonte_collegamento_cliente === "automatico"
                        ? "automatico"
                        : "confermato dall’operatore"}
                      {pratica.cliente_collegato_at
                        ? ` · ${formattaData(pratica.cliente_collegato_at)}`
                        : ""}
                    </div>
                  </div>
                ) : candidatiCliente.length > 0 ? (
                  <div className="mt-4 space-y-3">
                    <p className="text-sm leading-6 text-amber-900">
                      Seleziona l’anagrafica corretta. I record simili non vengono
                      mai uniti automaticamente.
                    </p>
                    {candidatiCliente.map(({ cliente, segnali }) => (
                      <SchedaCliente
                        key={cliente.id}
                        cliente={cliente}
                        praticaId={pratica.id}
                        segnali={segnali}
                      />
                    ))}
                  </div>
                ) : null}

                <form method="get" className="mt-5 border-t border-slate-200 pt-4">
                  {typeof navigazione.nav === "string" && (
                    <input type="hidden" name="nav" value={navigazione.nav} />
                  )}
                  {typeof navigazione.filtro === "string" && (
                    <input type="hidden" name="filtro" value={navigazione.filtro} />
                  )}
                  {typeof navigazione.cerca === "string" && (
                    <input type="hidden" name="cerca" value={navigazione.cerca} />
                  )}
                  <label className="mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500">
                    Cerca un’altra anagrafica
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="search"
                      name="cliente"
                      minLength={3}
                      defaultValue={ricercaCliente}
                      placeholder="Nome, e-mail, telefono, P. IVA o CF"
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                    <button className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-700">
                      Cerca
                    </button>
                  </div>
                </form>

                {ricercaCliente.trim().length > 0 && ricercaCliente.trim().length < 3 && (
                  <p className="mt-2 text-xs text-amber-700">
                    Inserisci almeno 3 caratteri.
                  </p>
                )}

                {ricercaCliente.trim().length >= 3 && (
                  <div className="mt-4 space-y-3">
                    {risultatiRicercaCliente.length ? (
                      risultatiRicercaCliente.map((cliente) => (
                        <SchedaCliente
                          key={cliente.id}
                          cliente={cliente}
                          praticaId={pratica.id}
                        />
                      ))
                    ) : (
                      <p className="text-sm text-slate-500">
                        Nessuna anagrafica trovata.
                      </p>
                    )}
                  </div>
                )}

                {!clienteCollegato && (
                  <details className="mt-5 border-t border-slate-200 pt-4">
                    <summary className="cursor-pointer text-sm font-bold text-blue-700">
                      Conferma i dati ricevuti e collega il cliente fiscale
                    </summary>
                    <p className="mt-2 text-xs leading-5 text-slate-500">
                      Verifica i dati recuperati dalla chat. La conferma crea e collega il cliente,
                      poi riabilita la fatturazione nella stessa operazione. Per un cliente già presente usa la ricerca.
                    </p>
                    {datiAmministrativiChat.fonti.length > 0 && <details className="mt-3 rounded-lg bg-blue-50 p-3">
                      <summary className="cursor-pointer text-xs font-bold text-blue-900">Dati amministrativi già ricevuti nella chat</summary>
                      {datiAmministrativiChat.fonti.map(f => <blockquote key={f.id} className="mt-2 whitespace-pre-wrap border-l-2 border-blue-300 pl-2 text-xs text-slate-700">{f.testo}</blockquote>)}
                    </details>}
                    {datiAmministrativiChat.conflitti.length > 0 && <p className="mt-2 text-xs font-bold text-amber-800">Dati discordanti da verificare: {datiAmministrativiChat.conflitti.join(', ')}. Questi campi non vengono precompilati.</p>}
                    <AnagraficaFiscale praticaId={pratica.id} iniziali={{
                      denominazione: pratica.nome_cliente || '', email: pratica.email_cliente || '',
                      telefono: pratica.telefono || '', paese: 'IT', ...datiAmministrativiChat.dati,
                      ...Object.fromEntries(datiAmministrativiChat.conflitti.map(campo => [campo, ''])),
                    }} />
                  </details>
                )}

                <form action={rivalutaClientePraticaOperatore} className="mt-4">
                  <input type="hidden" name="pratica_id" value={pratica.id} />
                  <button className="text-xs font-bold text-slate-500 underline hover:text-slate-900">
                    Ricalcola abbinamento automatico
                  </button>
                </form>
              </Card>
            )}

            <Card titolo="Stato pratica">
              <div className="space-y-4">
                <Campo label="Completezza" value={etichettaStato(pratica.stato_completezza)} />
                <Campo
                  label="Conferma cliente"
                  value={etichettaConfermaCliente(statoConfermaClienteVisuale)}
                />
                {pratica.conferma_cliente_at && (
                  <Campo
                    label="Confermata il"
                    value={formattaData(pratica.conferma_cliente_at)}
                  />
                )}
                <Campo label="Stato commerciale" value={statoCommerciale} />
                <Campo label="Fatturazione" value={pratica.stato_fatturazione === "da_fatturare" &&
                  !prontaPerFatturazione(pratica) ? "In attesa dati cliente" : etichettaStato(pratica.stato_fatturazione)} />
                <Campo label="Logistica" value={etichettaStato(pratica.stato_logistica)} />
                <Campo label="Follow-up" value={etichettaStato(pratica.stato_followup)} />
              </div>
            </Card>

            {pratica.tipo_flusso === "assistenza" && (
              <Card titolo="Assistenza / Post-vendita">
                <div className="space-y-4">
                  <Campo
                    label="Tipo assistenza"
                    value={titoloAssistenza(pratica.tipo_assistenza)}
                  />
                  <Campo
                    label="Stato assistenza"
                    value={etichettaStato(pratica.stato_assistenza)}
                  />
                  <Campo
                    label="Priorità"
                    value={etichettaStato(pratica.priorita_assistenza)}
                  />
                  <Campo
                    label="Aperta"
                    value={formattaData(pratica.assistenza_aperta_at)}
                  />
                </div>

                {pratica.nota_assistenza && (
                  <div className="mt-5 rounded-xl bg-purple-50 p-4 text-sm leading-6 text-purple-950">
                    {pratica.nota_assistenza}
                  </div>
                )}
              </Card>
            )}

            <Card titolo="Controllo operatore">
              <div className="space-y-4">
                <Campo
                  label="Fonte completezza"
                  value={etichettaStato(pratica.fonte_completezza)}
                />
                <Campo
                  label="Classificazione"
                  value={etichettaStato(pratica.fonte_classificazione)}
                />
                <Campo
                  label="Classificazione bloccata"
                  value={
                    pratica.blocco_classificazione_operatore ? "Sì" : "No"
                  }
                />
                <Campo
                  label="Ultimo messaggio cliente"
                  value={formattaData(pratica.ultimo_messaggio_cliente_at)}
                />
              </div>
            </Card>

            {pratica.nota_incompletezza && (
              <Card titolo="Dati mancanti / note">
                <p className="whitespace-pre-wrap text-sm leading-6 text-slate-800">
                  {pratica.nota_incompletezza}
                </p>
              </Card>
            )}

            <Card titolo="Origine e riferimenti">
              <div className="space-y-4">
                <Campo
                  label="Keplero conversation ID"
                  value={pratica.keplero_conversation_id}
                  mono
                />
                <Campo
                  label="Preventivo inviato"
                  value={formattaData(pratica.preventivo_inviato_at)}
                />
                <Campo
                  label="Ordine acquisito"
                  value={formattaData(pratica.ordine_acquisito_at)}
                />
                <Campo
                  label="Ritiro richiesto"
                  value={formattaData(pratica.ritiro_richiesto_at)}
                />
                <Campo
                  label="Ritiro programmato"
                  value={formattaData(pratica.ritiro_programmato_at)}
                />
                <Campo
                  label="Follow-up previsto"
                  value={formattaData(pratica.followup_previsto_at)}
                />
              </div>
            </Card>
          </aside>
        </div>
        </SchedaPratica>
        <NavigazionePratica
          key={`basso-${pratica.id}`}
          praticaId={pratica.id}
          nav={navigazione.nav}
          filtro={navigazione.filtro}
          cerca={navigazione.cerca}
          posizione="basso"
        />
      </div>
    </main>
  );
}

function Card({
  titolo,
  children,
}: {
  titolo: string;
  children: React.ReactNode;
}) {
  return (
    <CardPratica titolo={titolo}>
      {children}
    </CardPratica>
  );
}

function Campo({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: unknown;
  mono?: boolean;
}) {
  return (
    <div>
      <div className="text-xs font-bold uppercase tracking-wide text-slate-400">
        {label}
      </div>
      <div
        className={`mt-1 break-words text-sm font-semibold text-slate-900 ${
          mono ? "font-mono" : ""
        }`}
      >
        {leggibile(value)}
      </div>
    </div>
  );
}

function SchedaCliente({
  cliente,
  praticaId,
  segnali = [],
}: {
  cliente: Cliente;
  praticaId?: string;
  segnali?: string[];
}) {
  const identificativo = cliente.partita_iva
    ? `P. IVA ${cliente.partita_iva}`
    : cliente.codice_fiscale
      ? `CF ${cliente.codice_fiscale}`
      : "Identificativo fiscale mancante";

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-bold text-slate-950">{cliente.denominazione}</div>
          <div className="mt-1 text-xs text-slate-500">{identificativo}</div>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${
            cliente.dati_fiscali_completi
              ? "bg-green-100 text-green-800"
              : "bg-amber-100 text-amber-800"
          }`}
        >
          {cliente.dati_fiscali_completi ? "COMPLETO" : "DA COMPLETARE"}
        </span>
      </div>

      <div className="mt-3 space-y-1 text-xs leading-5 text-slate-600">
        {(cliente.indirizzo_fatturazione || cliente.comune) && (
          <div>
            {[cliente.indirizzo_fatturazione, cliente.cap, cliente.comune, cliente.provincia]
              .filter(Boolean)
              .join(", ")}
          </div>
        )}
        {cliente.email && <div>{cliente.email}</div>}
        {cliente.telefono && <div>{cliente.telefono}</div>}
        {segnali.length > 0 && <div>Corrispondenza: {segnali.join(" + ")}</div>}
        {cliente.campi_amministrativi_mancanti.length > 0 && (
          <div className="font-semibold text-amber-800">
            Mancano: {cliente.campi_amministrativi_mancanti.join(", ")}
          </div>
        )}
        {(cliente.da_verificare || cliente.possibile_duplicato) && (
          <div className="font-semibold text-red-700">
            Anagrafica segnalata per verifica: controllare prima del collegamento.
          </div>
        )}
      </div>

      {praticaId && (
        <form action={collegaClientePraticaOperatore} className="mt-3">
          <input type="hidden" name="pratica_id" value={praticaId} />
          <input type="hidden" name="cliente_id" value={cliente.id} />
          <button className="w-full rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700">
            Collega questa anagrafica
          </button>
        </form>
      )}
    </div>
  );
}



function VerificaDtcButton({
  praticaId,
  codice,
  esito,
  label,
  className,
  disabilitato = false,
}: {
  praticaId: string;
  codice: string;
  esito: "confermato" | "scartato";
  label: string;
  className: string;
  disabilitato?: boolean;
}) {
  return (
    <form action={verificaDtcOperatore}>
      <input type="hidden" name="pratica_id" value={praticaId} />
      <input type="hidden" name="codice" value={codice} />
      <input type="hidden" name="esito" value={esito} />

      <button
        type="submit"
        disabled={disabilitato}
        className={`rounded-lg px-3 py-2 text-xs font-bold transition ${
          disabilitato
            ? "cursor-not-allowed bg-slate-100 text-slate-400"
            : className
        }`}
      >
        {disabilitato ? "Stato attuale" : label}
      </button>
    </form>
  );
}

function VerificaCodiceButton({
  praticaId,
  codice,
  esito,
  label,
  className,
  disabilitato = false,
}: {
  praticaId: string;
  codice: string;
  esito: "confermato" | "scartato";
  label: string;
  className: string;
  disabilitato?: boolean;
}) {
  return (
    <form action={verificaCodiceOperatore}>
      <input type="hidden" name="pratica_id" value={praticaId} />
      <input type="hidden" name="codice" value={codice} />
      <input type="hidden" name="esito" value={esito} />

      <button
        type="submit"
        disabled={disabilitato}
        className={`rounded-lg px-3 py-2 text-xs font-bold transition ${
          disabilitato
            ? "cursor-not-allowed bg-slate-100 text-slate-400"
            : className
        }`}
      >
        {disabilitato ? "Stato attuale" : label}
      </button>
    </form>
  );
}

function CorrezioneStatoOperatore({
  praticaId,
  stato,
  label,
  className,
  disabilitata = false,
  motivoDisabilitata = "Stato attuale",
}: {
  praticaId: string;
  stato: "da_preventivare" | "preventivo_inviato" | "ordine_acquisito" | "fatturata";
  label: string;
  className: string;
  disabilitata?: boolean;
  motivoDisabilitata?: string;
}) {
  return (
    <form action={correggiStatoCommercialeOperatore}>
      <input type="hidden" name="pratica_id" value={praticaId} />
      <input type="hidden" name="stato" value={stato} />

      <button
        type="submit"
        disabled={disabilitata}
        className={`w-full rounded-xl px-4 py-3 text-left text-sm font-bold transition ${
          disabilitata
            ? "cursor-not-allowed bg-slate-100 text-slate-400"
            : className
        }`}
      >
        {disabilitata ? `${label} · ${motivoDisabilitata}` : label}
      </button>
    </form>
  );
}

function AzioneOperatore({
  praticaId,
  azione,
  label,
  className,
  disabilitata = false,
  motivoDisabilitata = "Bloccato",
}: {
  praticaId: string;
  azione: string;
  label: string;
  className: string;
  disabilitata?: boolean;
  motivoDisabilitata?: string;
}) {
  return (
    <form action={applicaAzioneOperatore}>
      <input type="hidden" name="pratica_id" value={praticaId} />
      <input type="hidden" name="azione" value={azione} />

      <button
        type="submit"
        disabled={disabilitata}
        className={`w-full rounded-xl px-4 py-3 text-left text-sm font-bold transition ${
          disabilitata
            ? "cursor-not-allowed bg-slate-100 text-slate-400"
            : className
        }`}
      >
        {label}
        {disabilitata ? ` · ${motivoDisabilitata}` : ""}
      </button>
    </form>
  );
}

function AzioneAttivita({
  praticaId,
  attivitaId,
  azione,
  label,
  className,
  disabilitata = false,
}: {
  praticaId: string;
  attivitaId: string;
  azione: "programma" | "completa" | "annulla";
  label: string;
  className: string;
  disabilitata?: boolean;
}) {
  return (
    <form action={gestisciAttivitaOperatore}>
      <input type="hidden" name="pratica_id" value={praticaId} />
      <input type="hidden" name="attivita_id" value={attivitaId} />
      <input type="hidden" name="azione" value={azione} />
      <button
        type="submit"
        disabled={disabilitata}
        className={`w-full rounded-xl px-3 py-2 text-left text-xs font-bold transition ${
          disabilitata
            ? "cursor-not-allowed bg-slate-100 text-slate-400"
            : className
        }`}
      >
        {label}
      </button>
    </form>
  );
}

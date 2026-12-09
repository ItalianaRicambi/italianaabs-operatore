"use server";

import { revalidatePath } from "next/cache";
import { salvaEVerificaDatiPratica, type EsitoSalvataggioDati } from "../../lib/salvataggioDatiPratica";
import { richiediOperatoreAttivo } from "../../operatore";
import { prontaPerFatturazione } from "../../lib/fatturazione";
import { createHash } from "node:crypto";
import { leggiOffertaDaPdf, normalizzaOpzioni } from "../../lib/offerte";
import { leggiPrenotazionePresa } from "../../lib/prenotazioniPrese";
import { salvaCorrezioneScelta, type EsitoCorrezioneScelta } from "../../lib/correzioneScelta";
import { leggiDocumentoAmministrativoPdf } from "../../lib/documentiAmministrativi";
import { messaggioErroreDocumento } from "../../lib/erroriDocumentoAmministrativo";

function uuidFlusso(value: FormDataEntryValue | null) {
  const id = String(value || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error("Identificativo non valido");
  return id;
}

export async function importaDocumentoAmministrativo(_state: EsitoCorrezioneScelta, formData: FormData): Promise<EsitoCorrezioneScelta> {
  let operatore;
  try { operatore = await richiediOperatoreAttivo(); }
  catch { return { ok: false, messaggio: "Sessione scaduta: torna alla Dashboard ed effettua l’accesso." }; }
  const praticaId = String(formData.get("pratica_id") || "");
  const file = formData.get("pdf");
  if (!/^[0-9a-f-]{36}$/i.test(praticaId) || formData.get("verificata") !== "on" || !(file instanceof File) || !file.size) {
    return { ok: false, messaggio: "Seleziona il PDF e conferma la verifica del documento." };
  }
  let documento;
  try {
    const pratica = await leggiPratica(praticaId);
    documento = await leggiDocumentoAmministrativoPdf(new Uint8Array(await file.arrayBuffer()), String(pratica.targa || ""));
  } catch (errore) {
    const messaggio = errore instanceof Error ? errore.message : "";
    return { ok: false, messaggio: /^(Documento |Il documento |Il PDF |Carica un PDF|La targa |La data |Data |Numero |Tipo |Targa |Totale |Destinatario |Dati del destinatario|Indirizzo |Importo )/.test(messaggio)
      ? messaggio : "Documento non leggibile. Verifica il PDF originale e riprova." };
  }
  try {
    const risultato = await chiamaRpc("registra_documento_amministrativo_verificato", { p_pratica_id: praticaId,
      p_documento: { ...documento, verificata: true, fonte_id: `pdf:${documento.impronta}` }, p_operatore: operatore }) as { esito?: string; tipo?: string };
    if (!["fatturata", "proforma_registrata", "gia_registrato"].includes(risultato?.esito || "")) return { ok: false, messaggio: "Registrazione non confermata. Ricarica la pratica per verificarla." };
    revalidatePath(`/pratica/${praticaId}`); revalidatePath("/");
    return { ok: true, messaggio: risultato.esito === "gia_registrato" ? "Documento già registrato: nessun duplicato creato."
      : documento.tipo === "fattura" ? `Fattura ${documento.numero} registrata: pratica allineata a Fatturata.`
        : `Pro-forma ${documento.numero} registrata: dati completi, ordine pronto per la fatturazione.` };
  } catch (errore) {
    return { ok: false, messaggio: messaggioErroreDocumento(errore) };
  }
}

export async function registraAlternativeOfferta(_state: EsitoCorrezioneScelta, formData: FormData): Promise<EsitoCorrezioneScelta> {
 let operatore;
 try { operatore=await richiediOperatoreAttivo(); }
 catch { return {ok:false,messaggio:"Sessione scaduta: torna alla Dashboard ed effettua l’accesso."}; }
 try {
  const praticaId=uuidFlusso(formData.get("pratica_id"));
  const preventivoId=formData.get("preventivo_id")?uuidFlusso(formData.get("preventivo_id")):null;
  const pratica=await leggiPratica(praticaId);
  const file=formData.get("pdf");
  let contenuto;
  if(file instanceof File && file.size>0) {
   contenuto=await leggiOffertaDaPdf(new Uint8Array(await file.arrayBuffer()),String(pratica.targa||""));
   if(contenuto.errore) return {ok:false,messaggio:contenuto.errore};
  } else {
   const opzioni=normalizzaOpzioni(Array.from({length:8},(_,i)=>{
    const numero=i+1;
    return {numero,numero_esplicito:true,servizio:String(formData.get(`servizio_${numero}`)||""),
     importo:String(formData.get(`importo_${numero}`)||"").replace(",","."),
     iva_inclusa:formData.get(`iva_${numero}`)==="inclusa"?true:formData.get(`iva_${numero}`)==="esclusa"?false:null,
     condizioni:String(formData.get("nota")||""),reso_vecchio:null};
   }).filter(o=>o.servizio));
   contenuto={opzioni,impronta:createHash("sha256").update(JSON.stringify(opzioni)).digest("hex"),testo:"",errore:null,validita_giorni:null};
  }
  const r=await chiamaRpc("registra_alternative_offerta_operatore",{p_pratica_id:praticaId,p_preventivo_id:preventivoId,p_contenuto:contenuto,p_operatore:operatore}) as {ok?:boolean;duplicato?:boolean};
  if(r?.ok!==true) return {ok:false,messaggio:"Salvataggio non confermato: ricarica la pratica per verificarlo."};
  revalidatePath(`/pratica/${praticaId}`);revalidatePath("/");
  return {ok:true,messaggio:r.duplicato?"Alternative già registrate: nessun duplicato creato.":"Alternative registrate e collegate al preventivo."};
 }catch(error){
  const m=error instanceof Error?error.message:"";
  return {ok:false,messaggio:/^(Da 1 a 8|Alternativa|Servizio|Importo|Valuta|PDF |Il PDF |La targa)/.test(m)?m:"Registrazione non completata. Verifica le alternative, la data di invio e il preventivo selezionato; poi riprova."};
 }
}

export async function correggiSceltaCliente(_state: EsitoCorrezioneScelta, formData: FormData): Promise<EsitoCorrezioneScelta> {
  let operatore;
  try { operatore = await richiediOperatoreAttivo(); }
  catch { return { ok: false, messaggio: "Sessione operatore non valida. Torna alla Dashboard ed effettua nuovamente l’accesso." }; }
  const esito = await salvaCorrezioneScelta(formData, operatore, dati => chiamaRpc("correggi_scelta_cliente", dati));
  if (esito.ok) { revalidatePath(`/pratica/${String(formData.get("pratica_id"))}`); revalidatePath("/"); }
  return esito;
}

export async function gestisciRitiroAssistenza(formData: FormData) {
  const operatore = await richiediOperatoreAttivo(), praticaId = uuidFlusso(formData.get("pratica_id"));
  await chiamaRpc("gestisci_ritiro_assistenza", { p_pratica_id: praticaId,
    p_attivita_id: formData.get("attivita_id") ? uuidFlusso(formData.get("attivita_id")) : null,
    p_assistenza_id: formData.get("assistenza_id") ? uuidFlusso(formData.get("assistenza_id")) : null,
    p_azione: String(formData.get("azione") || ""), p_tipo: String(formData.get("tipo") || "") || null,
    p_nota: String(formData.get("nota") || "") || null, p_riferimento: String(formData.get("riferimento") || "") || null,
    p_data_ritiro: String(formData.get("data_ritiro") || "") || null, p_operatore: operatore,
    p_origine_numero: formData.get("origine_numero") ? Number(formData.get("origine_numero")) : null });
  revalidatePath(`/pratica/${praticaId}`); revalidatePath("/");
}

export async function importaPrenotazionePresa(_state: { ok: boolean; messaggio: string }, formData: FormData) {
  const operatore = await richiediOperatoreAttivo();
  try {
    const praticaId = uuidFlusso(formData.get("pratica_id")), attivitaId = uuidFlusso(formData.get("attivita_id"));
    const testo = String(formData.get("testo") || "").trim();
    const riferimento = String(formData.get("riferimento") || "").trim();
    const data = String(formData.get("data_ritiro") || "");
    if (formData.get("verificata") !== "on" || !testo || testo.length > 30000 || riferimento.length < 6 || riferimento.length > 80 || !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
      return { ok: false, messaggio: "Verifica testo, codice completo e data della presa." };
    }
    const dati = leggiPrenotazionePresa(testo);
    if (dati.corriere !== "GLS") return { ok: false, messaggio: "La conferma deve identificare il corriere GLS." };
    const fonteId = createHash("sha256").update(JSON.stringify([attivitaId, testo, riferimento.toUpperCase(), data])).digest("hex");
    const result = await chiamaRpc("registra_prenotazione_presa", { p_dati: {
      fonte: "messaggio_operatore", fonte_id: fonteId, corriere: "GLS", riferimento, data_ritiro: data,
      testo, confermata: true, operatore, pratica_id: praticaId, attivita_id: attivitaId,
    } }) as { esito?: string };
    const riuscita = ["presa_prenotata", "gia_registrata"].includes(result.esito || "");
    revalidatePath(`/pratica/${praticaId}`); revalidatePath("/");
    return { ok: riuscita, messaggio: riuscita ? "Presa prenotata: data e codice registrati." : "Prenotazione acquisita, ma occorre verificare il collegamento, il tipo di ritiro o una precedente presa già effettuata." };
  } catch {
    return { ok: false, messaggio: "Prenotazione non registrata. Controlla i dati e che il ritiro sia ancora aperto." };
  }
}

export async function confermaAbbinamentoPresa(_state: { ok: boolean; messaggio: string }, formData: FormData) {
  const operatore = await richiediOperatoreAttivo();
  try {
    if (formData.get("verificata") !== "on") return { ok: false, messaggio: "Verifica il destinatario e la prenotazione prima di confermare." };
    const result = await chiamaRpc("conferma_abbinamento_presa", { p_id: uuidFlusso(formData.get("ricevuta_id")),
      p_attivita_id: uuidFlusso(formData.get("attivita_id")), p_operatore: operatore }) as { esito?: string; pratica_id?: string };
    revalidatePath("/");
    if (result.pratica_id) revalidatePath(`/pratica/${result.pratica_id}`);
    const ok = ["presa_prenotata", "gia_registrata"].includes(result.esito || "");
    return { ok, messaggio: ok ? "Abbinamento verificato: presa prenotata." : "Verifica il tipo, l’origine o una presa già effettuata nella pratica scelta." };
  } catch {
    return { ok: false, messaggio: "Conferma non registrata. Verifica che il ritiro sia ancora aperto." };
  }
}

const AZIONI_CONSENTITE = new Set([
  // Assistenza
  "assistenza_in_gestione",
  "assistenza_attesa_cliente",
  "assistenza_attesa_rientro",
  "assistenza_risolta",

  // Commerciale
  "commerciale_dati_mancanti",
  "commerciale_dati_verificati",
  "commerciale_preventivo_inviato",
  "commerciale_ordine_acquisito",
  "commerciale_fatturata",

  // Azioni operatore
  "operatore_non_assistenza",
  "commerciale_richiesta_verifica",
  "commerciale_rifiuta_lavorazione",

  // Logistica / ritiri
  "logistica_ritiro_richiesto",
  "logistica_ritiro_programmato",
  "logistica_ritirato",
  "logistica_annulla_ritiro",
]);

const STATI_COMMERCIALI_CORREGGIBILI = new Set([
  "da_preventivare",
  "preventivo_inviato",
  "ordine_acquisito",
  "fatturata",
]);

const TIPI_GUASTO_CONSENTITI = new Set([
  "",
  "idraulico_meccanico",
  "elettrico_elettronico",
  "non_definito",
]);

/* ============================================================
   CONNESSIONE SUPABASE
   ============================================================ */

function getSupabase() {
  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!url || !secretKey) {
    throw new Error("Variabili Supabase non configurate");
  }

  return { url, secretKey };
}

async function chiamaRpc(
  nome: string,
  body: Record<string, unknown>
) {
  const { url, secretKey } = getSupabase();
  const operatore = await richiediOperatoreAttivo();

  const response = await fetch(`${url}/rest/v1/rpc/${nome}`, {
    method: "POST",
    headers: {
      apikey: secretKey,
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
      "X-Operatore": operatore,
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  if (!response.ok) {
    const dettaglio = await response.text();

    throw new Error(
      `Operazione non riuscita (${response.status}): ${dettaglio}`
    );
  }

  const testo = await response.text();

  if (!testo) {
    return null;
  }

  try {
    return JSON.parse(testo);
  } catch {
    return testo;
  }
}

/* ============================================================
   LETTURA / AGGIORNAMENTO PRATICA
   ============================================================ */

export async function gestisciRinunciaOrdine(
  _stato: { messaggio: string }, formData: FormData
): Promise<{ messaggio: string }> {
  const comando = formData.get("comando");
  if (comando !== "annulla" && comando !== "rifiuta" && comando !== "riapri") return { messaggio: "Comando non valido." };
  try {
    const operatore = await richiediOperatoreAttivo();
    const praticaId = uuidFlusso(formData.get("pratica_id"));
    const esito = await chiamaRpc("gestisci_rinuncia_ordine_cliente", {
      p_pratica_id: praticaId,
      p_azione: comando,
      p_riferimento: formData.get("riferimento") || null,
      p_operatore: operatore,
      p_nota: String(formData.get("nota") || "").trim() || null,
    });
    if (typeof esito !== "boolean") return { messaggio: "Aggiornamento da verificare. Ricarica la scheda." };
    revalidatePath(`/pratica/${praticaId}`);
    revalidatePath("/");
    return { messaggio: esito ? "Pratica aggiornata." : "La pratica risulta già aggiornata." };
  } catch (errore) {
    const dettaglio = errore instanceof Error ? errore.message : "";
    if (dettaglio.includes("senza fattura")) return { messaggio: "Verifica la fattura e lo stato commerciale della pratica." };
    if (dettaglio.includes("stato dell’ordine è cambiato")) return { messaggio: "Lo stato dell’ordine è cambiato. Ricarica la scheda." };
    return { messaggio: "Aggiornamento non riuscito. Ricarica la scheda e verifica l’accesso operatore." };
  }
}

export async function gestisciFatturazioneOperatore(formData: FormData) {
  const praticaId = String(formData.get("pratica_id") || "").trim();
  const comando = String(formData.get("comando") || "");
  if (!/^[0-9a-f-]{36}$/i.test(praticaId) || !["sospendi", "abilita"].includes(comando)) {
    throw new Error("Comando di fatturazione non valido");
  }
  const operatore = await richiediOperatoreAttivo();
  await chiamaRpc("gestisci_sospensione_fatturazione", {
    p_pratica_id: praticaId,
    p_sospendi: comando === "sospendi",
    p_operatore: operatore,
  });
  revalidatePath(`/pratica/${praticaId}`);
  revalidatePath("/");
}

async function leggiPratica(praticaId: string) {
  const { url, secretKey } = getSupabase();

  const response = await fetch(
    `${url}/rest/v1/pratiche?id=eq.${encodeURIComponent(
      praticaId
    )}&select=*`,
    {
      headers: {
        apikey: secretKey,
        Authorization: `Bearer ${secretKey}`,
      },
      cache: "no-store",
    }
  );

  if (!response.ok) {
    const dettaglio = await response.text();

    throw new Error(
      `Lettura pratica non riuscita (${response.status}): ${dettaglio}`
    );
  }

  const righe = (await response.json()) as Array<
    Record<string, unknown>
  >;

  if (!righe.length) {
    throw new Error("Pratica non trovata");
  }

  return righe[0];
}

async function aggiornaPratica(
  praticaId: string,
  modifiche: Record<string, unknown>
) {
  const { url, secretKey } = getSupabase();
  const operatore = await richiediOperatoreAttivo();

  const response = await fetch(
    `${url}/rest/v1/pratiche?id=eq.${encodeURIComponent(
      praticaId
    )}&select=*`,
    {
      method: "PATCH",
      headers: {
        apikey: secretKey,
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
        "X-Operatore": operatore,
        Prefer: "return=representation",
      },
      body: JSON.stringify(modifiche),
      cache: "no-store",
    }
  );

  if (!response.ok) {
    const dettaglio = await response.text();

    throw new Error(
      `Aggiornamento pratica non riuscito (${response.status}): ${dettaglio}`
    );
  }

  const righe = (await response.json()) as Array<
    Record<string, unknown>
  >;

  if (!righe.length) {
    throw new Error("La pratica non è stata aggiornata");
  }

  return righe[0];
}

/* ============================================================
   STORICO CORREZIONE STATO
   ============================================================ */

async function registraCorrezioneStato(
  praticaId: string,
  statoPrima: Record<string, unknown>,
  statoDopo: Record<string, unknown>,
  nota: string
) {
  const { url, secretKey } = getSupabase();
  const operatore = await richiediOperatoreAttivo();

  const response = await fetch(
    `${url}/rest/v1/azioni_operatore`,
    {
      method: "POST",
      headers: {
        apikey: secretKey,
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
        "X-Operatore": operatore,
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        pratica_id: praticaId,
        azione: "operatore_correzione_stato",
        nota,
        stato_prima: statoPrima,
        stato_dopo: statoDopo,
      }),
      cache: "no-store",
    }
  );

  if (!response.ok) {
    const dettaglio = await response.text();

    console.error(
      `Registrazione storico non riuscita (${response.status}): ${dettaglio}`
    );
  }
}

async function registraEventoOperatore(
  praticaId: string,
  azione: string,
  nota: string
) {
  const { url, secretKey } = getSupabase();
  const operatore = await richiediOperatoreAttivo();

  const response = await fetch(
    `${url}/rest/v1/azioni_operatore`,
    {
      method: "POST",
      headers: {
        apikey: secretKey,
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
        "X-Operatore": operatore,
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        pratica_id: praticaId,
        azione,
        nota,
        stato_prima: {},
        stato_dopo: {},
      }),
      cache: "no-store",
    }
  );

  if (!response.ok) {
    const dettaglio = await response.text();
    console.error(
      `Registrazione evento operatore non riuscita (${response.status}): ${dettaglio}`
    );
  }
}

function valoreModulo(
  formData: FormData,
  nome: string,
  massimo: number
) {
  const valore = String(formData.get(nome) || "").trim();

  if (valore.length > massimo) {
    throw new Error(`${nome.replace(/_/g, " ")} supera ${massimo} caratteri`);
  }

  return valore;
}

function verificaPraticaId(praticaId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("ID pratica non valido");
  }
}

/* ============================================================
   COLLEGAMENTO PRATICA / CLIENTE FISCALE
   ============================================================ */

export async function rivalutaClientePraticaOperatore(formData: FormData) {
  const praticaId = valoreModulo(formData, "pratica_id", 36);
  verificaPraticaId(praticaId);

  await chiamaRpc("valuta_collegamento_cliente", {
    p_pratica_id: praticaId,
  });

  await registraEventoOperatore(
    praticaId,
    "cliente_abbinamento_ricalcolato",
    "Abbinamento con l’anagrafica fiscale ricalcolato dall’operatore."
  );

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

export async function collegaClientePraticaOperatore(formData: FormData) {
  const praticaId = valoreModulo(formData, "pratica_id", 36);
  const clienteId = valoreModulo(formData, "cliente_id", 36);
  verificaPraticaId(praticaId);

  if (!/^[0-9a-f-]{36}$/i.test(clienteId)) {
    throw new Error("ID cliente non valido");
  }

  await chiamaRpc("collega_cliente_pratica", {
    p_pratica_id: praticaId,
    p_cliente_id: clienteId,
  });

  await registraEventoOperatore(
    praticaId,
    "cliente_collegato_operatore",
    "Anagrafica fiscale collegata e confermata dall’operatore."
  );

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

export async function creaECollegaClientePraticaOperatore(_state: EsitoCorrezioneScelta, formData: FormData): Promise<EsitoCorrezioneScelta> {
  let operatore;
  try { operatore = await richiediOperatoreAttivo(); }
  catch { return { ok: false, messaggio: "Sessione scaduta: torna alla Dashboard ed effettua l’accesso." }; }
  const praticaId = String(formData.get("pratica_id") || "");
  const campi = ["denominazione", "indirizzo_fatturazione", "comune", "cap", "provincia", "paese",
    "partita_iva", "codice_fiscale", "email", "telefono", "pec", "codice_sdi"];
  const dati = Object.fromEntries(campi.map(k => [k, String(formData.get(k) || "").trim().slice(0, 320)]));
  if (!/^[0-9a-f-]{36}$/i.test(praticaId) || formData.get("verificata") !== "on" ||
    ["denominazione", "indirizzo_fatturazione", "comune", "cap"].some(k => !dati[k]) ||
    (!dati.partita_iva && !dati.codice_fiscale)) {
    return { ok: false, messaggio: "Completa denominazione, indirizzo, CAP, comune e identificativo fiscale; conferma la verifica dei dati." };
  }
  try {
    const risultato = await chiamaRpc("crea_e_conferma_cliente_pratica", { p_pratica_id: praticaId,
      p_dati: { ...dati, paese: dati.paese.toUpperCase() || "IT", verificata: true }, p_operatore: operatore }) as { esito?: string };
    if (risultato?.esito !== "pronto_fatturazione") return { ok: false, messaggio: "Conferma non riuscita: ricarica la pratica per verificare l’anagrafica." };
  } catch (errore) {
    const duplicata = errore instanceof Error && errore.message.includes("Esiste già un cliente");
    return { ok: false, messaggio: duplicata ? "Cliente fiscale già presente: cercalo e collega la sua anagrafica senza creare duplicati."
      : "Salvataggio non confermato. Ricarica la pratica per verificare l’anagrafica prima di riprovare; i valori inseriti sono conservati nel modulo." };
  }
  revalidatePath("/"); revalidatePath(`/pratica/${praticaId}`);
  return { ok: true, messaggio: "Cliente collegato e dati confermati: fatturazione riabilitata." };
}

export async function segnaRichiestaAmministrativaInviataOperatore(
  formData: FormData
) {
  const praticaId = valoreModulo(formData, "pratica_id", 36);
  verificaPraticaId(praticaId);

  await chiamaRpc("segna_richiesta_dati_amministrativi_inviata", {
    p_pratica_id: praticaId,
  });

  await registraEventoOperatore(
    praticaId,
    "richiesta_dati_amministrativi_inviata",
    "L’operatore ha confermato l’invio al cliente della richiesta dei dati amministrativi mancanti."
  );

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

/* ============================================================
   NOTE INTERNE OPERATORE
   ============================================================ */

export async function registraNotaInternaOperatore(
  formData: FormData
) {
  const praticaId = String(
    formData.get("pratica_id") || ""
  ).trim();

  const testo = String(
    formData.get("testo") || ""
  ).trim();

  if (!/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("ID pratica non valido");
  }

  if (!testo) {
    throw new Error("Inserire il testo della nota");
  }

  if (testo.length > 3000) {
    throw new Error("La nota non può superare 3000 caratteri");
  }

  const operatore = await richiediOperatoreAttivo();
  const { url, secretKey } = getSupabase();

  const response = await fetch(
    `${url}/rest/v1/annotazioni_operatore`,
    {
      method: "POST",
      headers: {
        apikey: secretKey,
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
        "X-Operatore": operatore,
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        pratica_id: praticaId,
        autore: operatore,
        testo,
      }),
      cache: "no-store",
    }
  );

  if (!response.ok) {
    const dettaglio = await response.text();

    throw new Error(
      `Salvataggio nota non riuscito (${response.status}): ${dettaglio}`
    );
  }

  revalidatePath(`/pratica/${praticaId}`);
}

/* ============================================================
   CORREZIONE MANUALE STATO COMMERCIALE
   ============================================================ */

export async function correggiStatoCommercialeOperatore(
  formData: FormData
) {
  const praticaId = String(
    formData.get("pratica_id") || ""
  ).trim();

  const stato = String(
    formData.get("stato") || ""
  ).trim();

  const notaOperatore = String(
    formData.get("nota") || ""
  ).trim();

  if (!/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("ID pratica non valido");
  }

  if (!STATI_COMMERCIALI_CORREGGIBILI.has(stato)) {
    throw new Error(
      "Stato commerciale non consentito"
    );
  }

  const prima = await leggiPratica(praticaId);

  if (stato === "fatturata" && prima.stato_fatturazione !== "fatturato" &&
      !prontaPerFatturazione(prima)) {
    throw new Error("Prima di fatturare completa e conferma i dati del cliente nella sezione Cliente fiscale.");
  }

  const adesso = new Date().toISOString();

  const statoCommercialePrima = String(
    prima.stato_commerciale || ""
  );

  const statoFatturazionePrima = String(
    prima.stato_fatturazione || ""
  );

  const preventivoInviatoAtPrima =
    typeof prima.preventivo_inviato_at === "string" &&
    prima.preventivo_inviato_at
      ? prima.preventivo_inviato_at
      : null;

  const ordineAcquisitoAtPrima =
    typeof prima.ordine_acquisito_at === "string" &&
    prima.ordine_acquisito_at
      ? prima.ordine_acquisito_at
      : null;

  const dataFatturaPrima =
    typeof prima.data_fattura === "string" &&
    prima.data_fattura
      ? prima.data_fattura
      : null;

  /*
   * ============================================================
   * PROTEZIONE CONTRO LE RETROCESSIONI COMMERCIALI
   * ============================================================
   *
   * - una pratica fatturata non può tornare a stati precedenti;
   * - un ordine già acquisito non può tornare a
   *   "Da preventivare" o "Preventivo inviato".
   *
   * Le correzioni idempotenti sullo stesso stato restano possibili.
   */

  if (
    statoFatturazionePrima === "fatturato" &&
    stato !== "fatturata"
  ) {
    throw new Error(
      "La pratica è già fatturata e non può essere riportata a uno stato commerciale precedente."
    );
  }

  const ordineGiaAcquisito =
    statoCommercialePrima === "ordine_acquisito" ||
    ordineAcquisitoAtPrima !== null;

  if (
    ordineGiaAcquisito &&
    (stato === "da_preventivare" ||
      stato === "preventivo_inviato")
  ) {
    throw new Error(
      "L'ordine è già acquisito e non può essere riportato a Da preventivare o Preventivo inviato."
    );
  }

  const modifiche: Record<string, unknown> = {
    tipo_flusso: "commerciale",
    fonte_classificazione: "operatore",
    blocco_classificazione_operatore: true,
    stato_assistenza: "non_applicabile",
    stato_completezza: "completa_da_preventivare",
    motivo_incompletezza: null,
    nota_incompletezza: null,
  };

  let etichetta = "";

  if (stato === "da_preventivare") {
    modifiche.stato_commerciale =
      "da_preventivare";

    modifiche.stato_fatturazione =
      "non_applicabile";

    modifiche.preventivo_inviato_at = null;
    modifiche.ordine_acquisito_at = null;
    modifiche.data_fattura = null;

    etichetta = "Da preventivare";
  }

  if (stato === "preventivo_inviato") {
    modifiche.stato_commerciale =
      "preventivo_inviato";

    modifiche.stato_fatturazione =
      "non_applicabile";

    modifiche.preventivo_inviato_at =
      preventivoInviatoAtPrima || adesso;

    modifiche.ordine_acquisito_at = null;
    modifiche.data_fattura = null;

    etichetta = "Preventivo inviato";
  }

  if (stato === "ordine_acquisito") {
    /*
     * Se l'ordine esiste già, ne preserviamo il timestamp.
     * Se manca il timestamp del preventivo, NON usiamo "adesso"
     * (che potrebbe risultare successivo all'ordine): lo allineiamo
     * al timestamp dell'ordine, mantenendo una sequenza coerente.
     *
     * Se invece stiamo acquisendo l'ordine per la prima volta,
     * entrambi i timestamp mancanti vengono valorizzati nello
     * stesso istante.
     */
    const ordineAcquisitoAt =
      ordineAcquisitoAtPrima || adesso;

    const preventivoInviatoAt =
      preventivoInviatoAtPrima ||
      ordineAcquisitoAt;

    modifiche.stato_commerciale =
      "ordine_acquisito";

    modifiche.stato_fatturazione =
      "da_fatturare";

    modifiche.preventivo_inviato_at =
      preventivoInviatoAt;

    modifiche.ordine_acquisito_at =
      ordineAcquisitoAt;

    modifiche.data_fattura = null;

    etichetta = "Ordine acquisito";
  }

  if (stato === "fatturata") {
    /*
     * Anche qui preserviamo sempre i timestamp esistenti.
     * Se manca un timestamp storico, lo ricostruiamo senza creare
     * una sequenza impossibile:
     *
     * preventivo <= ordine <= fattura
     */
    const dataFattura =
      dataFatturaPrima || adesso;

    const ordineAcquisitoAt =
      ordineAcquisitoAtPrima ||
      dataFattura;

    const preventivoInviatoAt =
      preventivoInviatoAtPrima ||
      ordineAcquisitoAt;

    modifiche.stato_commerciale =
      "ordine_acquisito";

    modifiche.stato_fatturazione =
      "fatturato";

    modifiche.preventivo_inviato_at =
      preventivoInviatoAt;

    modifiche.ordine_acquisito_at =
      ordineAcquisitoAt;

    modifiche.data_fattura =
      dataFattura;

    etichetta = "Fatturata";
  }

  const dopo = await aggiornaPratica(
    praticaId,
    modifiche
  );

  const nota = notaOperatore
    ? `Correzione manuale stato: ${etichetta}. ${notaOperatore}`
    : `Correzione manuale stato: ${etichetta}.`;

  await registraCorrezioneStato(
    praticaId,
    prima,
    dopo,
    nota
  );

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

/* ============================================================
   AZIONI OPERATORE
   ============================================================ */

export async function applicaAzioneOperatore(
  formData: FormData
) {
  const praticaId = String(
    formData.get("pratica_id") || ""
  ).trim();

  const azione = String(
    formData.get("azione") || ""
  ).trim();

  const nota = String(
    formData.get("nota") || ""
  ).trim();

  if (!/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("ID pratica non valido");
  }

  if (!AZIONI_CONSENTITE.has(azione)) {
    throw new Error("Azione non consentita");
  }  

  if (azione === "commerciale_rifiuta_lavorazione") {
    const operatore = await richiediOperatoreAttivo();

    await chiamaRpc("rifiuta_pratica_operatore", {
      p_pratica_id: praticaId,
      p_nota: nota || null,
      p_operatore: operatore,
    });
  } else {
    await chiamaRpc(
      "applica_azione_operatore_estesa",
      {
        p_pratica_id: praticaId,
        p_azione: azione,
        p_nota: nota || null,
      }
    );
  }

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

export async function gestisciAttivitaOperatore(formData: FormData) {
  const attivitaId = String(formData.get("attivita_id") || "").trim();
  const praticaId = String(formData.get("pratica_id") || "").trim();
  const azione = String(formData.get("azione") || "").trim();
  const nota = String(formData.get("nota") || "").trim();

  if (!/^[0-9a-f-]{36}$/i.test(attivitaId) || !/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("Identificativo attività non valido");
  }

  if (!["programma", "completa", "annulla"].includes(azione)) {
    throw new Error("Azione attività non consentita");
  }

  const operatore = await richiediOperatoreAttivo();
  await chiamaRpc("applica_azione_attivita_operatore", {
    p_attivita_id: attivitaId,
    p_azione: azione,
    p_nota: nota || null,
    p_operatore: operatore,
  });

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

/* ============================================================
   CODICI IDENTIFICATIVI
   ============================================================ */

export async function verificaCodiceOperatore(
  formData: FormData
) {
  const praticaId = String(
    formData.get("pratica_id") || ""
  ).trim();

  const codice = String(
    formData.get("codice") || ""
  ).trim();

  const esito = String(
    formData.get("esito") || ""
  ).trim();

  if (!/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("ID pratica non valido");
  }

  if (!codice) {
    throw new Error("Codice non valido");
  }

  if (
    !["confermato", "scartato"].includes(esito)
  ) {
    throw new Error("Esito non consentito");
  }

  await chiamaRpc(
    "verifica_codice_operatore",
    {
      p_pratica_id: praticaId,
      p_codice: codice,
      p_esito: esito,
    }
  );

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

export async function aggiungiCodiceOperatore(
  formData: FormData
) {
  const praticaId = String(
    formData.get("pratica_id") || ""
  ).trim();

  const codice = String(
    formData.get("codice") || ""
  ).trim();

  const tipoCodice = String(
    formData.get("tipo_codice") || "Altro"
  ).trim();

  const note = String(
    formData.get("note") || ""
  ).trim();

  if (!/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("ID pratica non valido");
  }

  if (!codice) {
    throw new Error(
      "Inserire il codice corretto"
    );
  }

  await chiamaRpc(
    "aggiungi_codice_operatore",
    {
      p_pratica_id: praticaId,
      p_codice: codice,
      p_tipo_codice: tipoCodice || "Altro",
      p_note: note || null,
    }
  );

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

/* ============================================================
   DTC / CODICI GUASTO
   ============================================================ */

export async function verificaDtcOperatore(
  formData: FormData
) {
  const praticaId = String(
    formData.get("pratica_id") || ""
  ).trim();

  const codice = String(
    formData.get("codice") || ""
  ).trim();

  const esito = String(
    formData.get("esito") || ""
  ).trim();

  if (!/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("ID pratica non valido");
  }

  if (!codice) {
    throw new Error("Codice DTC non valido");
  }

  if (
    !["confermato", "scartato"].includes(esito)
  ) {
    throw new Error("Esito non consentito");
  }

  await chiamaRpc(
    "verifica_dtc_operatore",
    {
      p_pratica_id: praticaId,
      p_codice: codice,
      p_esito: esito,
    }
  );

  await registraEventoOperatore(
    praticaId,
    esito === "confermato" ? "dtc_confermato" : "dtc_scartato",
    `DTC ${codice}: ${esito}.`
  );

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

export async function aggiungiDtcOperatore(
  formData: FormData
) {
  const praticaId = String(
    formData.get("pratica_id") || ""
  ).trim();

  const codice = String(
    formData.get("codice") || ""
  ).trim();

  const descrizione = String(
    formData.get("descrizione") || ""
  ).trim();

  if (!/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("ID pratica non valido");
  }

  if (!codice) {
    throw new Error(
      "Inserire il codice DTC corretto"
    );
  }

  await chiamaRpc(
    "aggiungi_dtc_operatore",
    {
      p_pratica_id: praticaId,
      p_codice: codice,
      p_descrizione: descrizione || null,
    }
  );

  await registraEventoOperatore(
    praticaId,
    "dtc_aggiunto_operatore",
    descrizione
      ? `DTC ${codice} aggiunto. ${descrizione}`
      : `DTC ${codice} aggiunto.`
  );

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

/* ============================================================
   DATI PRATICA MODIFICABILI DALL'OPERATORE
   ============================================================ */

export async function aggiornaDatiPraticaOperatore(
  formData: FormData
) {
  const praticaId = String(
    formData.get("pratica_id") || ""
  ).trim();

  const targa = String(
    formData.get("targa") ?? ""
  ).trim();

  const marcaVeicolo = String(
    formData.get("marca_veicolo") ?? ""
  ).trim();

  const modelloVeicolo = String(
    formData.get("modello_veicolo") ?? ""
  ).trim();

  const tipoComponente = String(
    formData.get("tipo_componente") ?? ""
  ).trim();

  const tipoGuasto = String(
    formData.get("tipo_guasto") ?? ""
  ).trim();

  const descrizioneGuasto = String(
    formData.get("descrizione_guasto") ?? ""
  ).trim();

  if (!/^[0-9a-f-]{36}$/i.test(praticaId)) {
    throw new Error("ID pratica non valido");
  }

  if (!TIPI_GUASTO_CONSENTITI.has(tipoGuasto)) {
    throw new Error(
      "Tipo guasto non consentito"
    );
  }

  await chiamaRpc(
    "aggiorna_dati_pratica_operatore",
    {
      p_pratica_id: praticaId,

      p_targa:
        targa !== "" ? targa : null,

      p_marca_veicolo:
        marcaVeicolo !== ""
          ? marcaVeicolo
          : null,

      p_modello_veicolo:
        modelloVeicolo !== ""
          ? modelloVeicolo
          : null,

      p_tipo_componente:
        tipoComponente !== ""
          ? tipoComponente
          : null,

      p_tipo_guasto:
        tipoGuasto !== ""
          ? tipoGuasto
          : null,

      p_descrizione_guasto:
        descrizioneGuasto !== ""
          ? descrizioneGuasto
          : null,
    }
  );

  revalidatePath("/");
  revalidatePath(`/pratica/${praticaId}`);
}

export async function salvaDatiPraticaOperatore(
  _stato: EsitoSalvataggioDati,
  formData: FormData,
): Promise<EsitoSalvataggioDati> {
  return salvaEVerificaDatiPratica(formData, aggiornaDatiPraticaOperatore, leggiPratica);
}

import { riconosciConfermaOrdine } from "./riconoscimentoOrdine.ts";
import { riconosciNuovaPratica } from "./riconoscimentoNuovaPratica.ts";
import { estraiCodiciIdentificativi, listaValori, normalizzaCodice } from "./normalizzazioneMedia.ts";

type Payload = Record<string, unknown>;

export type InputCompletezzaCommerciale = {
  targa: string;
  numeroCodici: number;
  numeroAllegati: number;
  numeroDescrizioniAllegati: number;
  descrizioneGuasto: string | null;
  spieAccese: boolean | null;
  numeroDtc: number;
  diagnosiSenzaErrori?: boolean;
  fotoComponenteVerificata?: boolean;
};

export type EsitoCompletezzaCommerciale = {
  completa: boolean;
  datiMancanti: string[];
  identificazioneDaImmagine: boolean;
};

export type ContattoOperativo = {
  nome: string;
  ruolo: "fornitore" | "interno";
  bloccaAutomazioniCommerciali: boolean;
};

// Il calo del pedale è sufficiente per chiedere un preventivo, se il componente
// è identificato. Una domanda, un sintomo risolto o un altro pedale restano da chiarire.
function pedaleFrenoCheScende(descrizione: string | null, payload: Payload): boolean {
  const testo = descrizione?.toLowerCase() ?? "";
  const riserve = /[?]|\b(?:non|mai|nessun\w*|se|ipot\w*|forse|potrebbe\w*|dovesse\w*|frizione|acceleratore|spia|spie|risolt\w*|scompars\w*|sparit\w*|ripristinat\w*|guarit\w*)\b|\b(?:ora|adesso) (?:va bene|funziona|è normale)/i;
  if (riserve.test(testo) || riserve.test(String(payload.ultimo_messaggio_cliente ?? ""))) return false;
  return /\bpedale(?: del freno| freno)?(?: tende (?:occasionalmente )?a)? (?:scende(?:re)?|affonda|(?:va |arriva )?a fondo)\b/.test(testo);
}

function codiceComponenteEsplicito(input: InputCompletezzaCommerciale, payload: Payload): boolean {
  if (input.numeroCodici === 0) return false;
  const esclusi = [input.targa, ...listaValori(payload.dtc ?? payload.codici_guasto ?? payload.error_codes),
    ...listaValori(payload.telefono ?? payload.phone), ...listaValori(payload.codice_fiscale), ...listaValori(payload.partita_iva)];
  // I token OCR di un documento amministrativo non identificano il componente.
  const codici = estraiCodiciIdentificativi({
    codici_identificativi: payload.codici_identificativi ?? payload.codice_identificativo,
    device_codes: payload.device_codes,
    codice_centralina: payload.codice_centralina,
    numero_hardware: payload.numero_hardware ?? payload.hardware_number,
    part_numbers: payload.part_numbers ?? payload.part_number,
  }, esclusi);
  return codici.some(codice => {
    const normalizzato = normalizzaCodice(codice);
    return /^[a-z0-9][a-z0-9 ./-]*$/i.test(codice) && /\d.*\d.*\d/.test(codice)
      && /^[A-Z0-9]{7,24}$/.test(normalizzato) && !/^[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]$/.test(normalizzato);
  });
}

export function richiedeVerificaFotoPedale(input: InputCompletezzaCommerciale, payload: Payload): boolean {
  return Boolean(input.targa) && input.spieAccese === null && input.numeroDtc === 0
    && !input.diagnosiSenzaErrori && pedaleFrenoCheScende(input.descrizioneGuasto, payload)
    && !codiceComponenteEsplicito(input, payload);
}

/**
 * Regola deterministica unica per la coda "Da preventivare".
 *
 * Le immagini identificative sono una prova valida anche quando l'OCR di
 * Keplero non restituisce un codice. In quel caso la pratica passa alla coda
 * corretta e l'operatore verifica il codice direttamente dall'immagine.
 */
export function valutaCompletezzaCommerciale(
  input: InputCompletezzaCommerciale,
  payload: Payload = {}
): EsitoCompletezzaCommerciale {
  const datiMancanti: string[] = [];
  const haAllegati =
    input.numeroAllegati > 0 || input.numeroDescrizioniAllegati > 0;
  const fotoVerificata = input.fotoComponenteVerificata === true;
  const haIdentificazione = input.numeroCodici > 0 || haAllegati || fotoVerificata;

  if (!input.targa) datiMancanti.push("targa");
  if (!haIdentificazione) datiMancanti.push("codice_o_immagine_componente");
  if (!input.descrizioneGuasto?.trim()) datiMancanti.push("descrizione_guasto");
  const esitoDiagnosiAcquisito = input.numeroDtc > 0 || input.diagnosiSenzaErrori === true;
  if (input.spieAccese === null && !esitoDiagnosiAcquisito) {
    const sintomoIdentificato = pedaleFrenoCheScende(input.descrizioneGuasto, payload)
      && (fotoVerificata || codiceComponenteEsplicito(input, payload));
    if (!sintomoIdentificato) datiMancanti.push("stato_spie");
  }
  if (input.spieAccese === true && !esitoDiagnosiAcquisito) {
    datiMancanti.push("dtc_con_spie_accese");
  }
  if (input.spieAccese === true && input.numeroDtc === 0 && input.diagnosiSenzaErrori === true) {
    datiMancanti.push("diagnosi_discordante_da_verificare_operatore");
  }

  return {
    completa: datiMancanti.length === 0,
    datiMancanti,
    identificazioneDaImmagine: input.numeroCodici === 0 && (haAllegati || fotoVerificata),
  };
}

export function decidiEventoKeplero(
  payload: Payload,
  completezza: InputCompletezzaCommerciale,
  contattoOperativo: ContattoOperativo | null = null
) {
  const bloccoContatto =
    contattoOperativo?.bloccaAutomazioniCommerciali === true;
  const completezzaValutata = valutaCompletezzaCommerciale(completezza, payload);
  const ordineRilevato = riconosciConfermaOrdine(payload);
  const ordine = bloccoContatto
    ? {
        confermato: false,
        fonte: "nessuna" as const,
        messaggio: ordineRilevato.messaggio,
      }
    : ordineRilevato;
  const nuovaPratica = riconosciNuovaPratica(payload);

  return {
    versioneRegole: "2026-10-19-ordini-v4",
    ordine,
    nuovaPratica,
    completezza: bloccoContatto
      ? {
          ...completezzaValutata,
          completa: false,
          datiMancanti: [
            ...completezzaValutata.datiMancanti,
            "contatto_operativo_non_cliente",
          ],
        }
      : completezzaValutata,
    contattoOperativo,
    bloccoContattoOperativo: bloccoContatto,
  };
}

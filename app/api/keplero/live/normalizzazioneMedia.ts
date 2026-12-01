type Body = Record<string, unknown>;

const CAMPI_CODICI_ESPLICITI = [
  "codici_identificativi",
  "codici",
  "device_codes",
  "codice_identificativo",
  "codice_centralina",
  "numero_hardware",
  "hardware_number",
  "part_number",
  "part_numbers",
];

const CAMPI_TESTO_OCR = [
  "ocr_text",
  "testo_ocr",
  "image_text",
  "testo_immagini",
  "lettura_immagini",
  "codici_ocr",
  "ocr_codes",
  "codici_estratti",
];

function testo(value: unknown) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function valoriScalari(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(valoriScalari);
  }

  if (value && typeof value === "object") {
    return Object.values(value).flatMap(valoriScalari);
  }

  const valueText = testo(value);
  return valueText ? [valueText] : [];
}

export function listaValori(value: unknown) {
  if (Array.isArray(value)) {
    return value.flatMap(valoriScalari).filter(Boolean);
  }

  const raw = testo(value);

  if (!raw) return [];

  return raw
    .split(/\r?\n|;|\||,/g)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function normalizzaCodice(value: string) {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function estraiCodiciDaTesto(value: string) {
  const testoMaiuscolo = value.toUpperCase();
  const candidati = [
    ...(testoMaiuscolo.match(
      /\b(?=[A-Z0-9]{7,24}\b)(?=[A-Z0-9]*[A-Z])(?=[A-Z0-9]*\d)[A-Z0-9]+\b/g
    ) || []),
    ...(testoMaiuscolo.match(
      /\b(?=[A-Z0-9.-]{7,35}\b)(?=[A-Z0-9.-]*\d)[A-Z0-9]+(?:[.-][A-Z0-9]+)+\b/g
    ) || []),
    ...(testoMaiuscolo.match(
      /\b[A-Z0-9]{1,4}(?:\s+[A-Z0-9]{2,4}){2,5}\b/g
    ) || []),
  ];

  return candidati
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter((item) => normalizzaCodice(item).length >= 7);
}

// Una lettura può contenere più fotografie; separare ciascuna descrizione
// prima di estrarre qualsiasi sequenza alfanumerica.
function separaLetture(testo: string) {
  const etichette = [...testo.matchAll(/\b(COMPONENTE|CONTABILE|DOCUMENTO_COMMERCIALE|ANAGRAFICA|TIMBRO|DIAGNOSI|TARGA|ALTRO)\|/gi)];
  if (etichette.length === 0) return [{ tipo: "", testo }];
  return etichette.map((etichetta, i) => ({
    tipo: etichetta[1].toUpperCase(),
    testo: testo.slice(etichetta.index, etichette[i + 1]?.index ?? testo.length).replace(/\]\s*\[User shared[^\[]*$/i, "]"),
  }));
}

export function soloDatiNonTecnici(body: Body, esclusivamenteAmministrativi = false) {
  const segmenti = CAMPI_TESTO_OCR.flatMap(campo => valoriScalari(body[campo]).flatMap(separaLetture));
  const ultimo = testo(body.ultimo_messaggio_cliente ?? body.messaggio_cliente ?? body.messaggio);
  if (segmenti.some(s => s.tipo === "COMPONENTE") || /\b(etichetta|centralina|componente|codice (abs|bosch|ate|oe|ricambio))\b/i.test(ultimo)) return false;
  return (segmenti.length > 0 && segmenti.every(s => s.tipo !== "" &&
    (!esclusivamenteAmministrativi || ["CONTABILE","DOCUMENTO_COMMERCIALE","ANAGRAFICA","TIMBRO"].includes(s.tipo)))) ||
    /\b(contabile|bonifico|ordine di pagamento|codice (univoco|destinatario)|dati (anagrafici|fiscali)|partita iva|timbro)\b/i.test(ultimo);
}

export function estraiCodiciIdentificativi(
  body: Body,
  esclusioni: string[] = []
) {
  const espliciti = CAMPI_CODICI_ESPLICITI.flatMap((key) =>
    listaValori(body[key])
  );

  const letture = CAMPI_TESTO_OCR.flatMap(key => valoriScalari(body[key]).flatMap(separaLetture));
  const nonTecniche = letture.filter(l => l.tipo && l.tipo !== "COMPONENTE").map(l => normalizzaCodice(l.testo));
  const estrattiOcr = letture.flatMap(lettura => {
      if (!lettura.tipo) return estraiCodiciDaTesto(lettura.testo);
      if (lettura.tipo !== "COMPONENTE") return [];
      return lettura.testo.slice("COMPONENTE|".length).split(/[;|,\]\n]+/)
        .map(valore => valore.trim()).filter(valore => /^[a-z\d][a-z\d .\/-]{3,41}$/i.test(valore) && /\d/.test(valore));
  });
  const ocrTecnici = new Set(estrattiOcr.map(normalizzaCodice));

  const esclusi = new Set(
    esclusioni.map(normalizzaCodice).filter(Boolean)
  );
  const visti = new Set<string>();

  return [...espliciti, ...estrattiOcr].filter((codice) => {
    const normalizzato = normalizzaCodice(codice);

    if (
      normalizzato.length < 4 ||
      esclusi.has(normalizzato) ||
      (!ocrTecnici.has(normalizzato) && nonTecniche.some(testo => testo.includes(normalizzato))) ||
      visti.has(normalizzato)
    ) {
      return false;
    }

    visti.add(normalizzato);
    return true;
  });
}

// Il webhook può ricopiare una lettura OCR anche in un campo strutturato.
// Per WhatsApp l'identificazione utilizza soltanto i candidati riscontrati dal server.
export function separaCodiciRiscontrati(candidati: string[], riscontro: unknown) {
  const presenti = new Set(Array.isArray(riscontro) ? riscontro.filter(c => typeof c === "string") : []);
  return {
    riscontrati: candidati.filter(c => presenti.has(c)),
    daVerificare: candidati.filter(c => !presenti.has(c)),
  };
}

export function payloadConCodiciRiscontrati(body: Body, riscontrati: string[], daVerificare: string[]): Body {
  const payload = { ...body };
  for (const campo of [...CAMPI_CODICI_ESPLICITI, "codici_identificativi_estratti"]) delete payload[campo];
  const lettureOriginali: Body = {};
  for (const campo of CAMPI_TESTO_OCR) {
    if (!(campo in body)) continue;
    const segmenti = valoriScalari(body[campo]).flatMap(separaLetture);
    const nonTecnici = segmenti.filter(s => s.tipo && s.tipo !== "COMPONENTE");
    if (nonTecnici.length === segmenti.length) continue;
    lettureOriginali[campo] = body[campo];
    if (nonTecnici.length > 0) payload[campo] = nonTecnici.map(s => s.testo);
    else delete payload[campo];
  }
  if (Object.keys(lettureOriginali).length > 0) payload.letture_ocr_originali = lettureOriginali;
  payload.codici_identificativi = riscontrati;
  payload.codici_riferiti_da_verificare = daVerificare;
  return payload;
}

function estraiUrl(value: string) {
  return value.match(/https?:\/\/[^\s<>"']+/gi) || [];
}

export function normalizzaAllegati(value: unknown) {
  const valori = listaValori(value);
  const urls: string[] = [];
  const descrizioni: string[] = [];
  const viste = new Set<string>();

  for (const item of valori) {
    const trovati = estraiUrl(item);

    if (trovati.length === 0) {
      descrizioni.push(item);
      continue;
    }

    for (const url of trovati) {
      if (!viste.has(url)) {
        viste.add(url);
        urls.push(url);
      }
    }
  }

  return { urls, descrizioni };
}

export function statoLetturaImmagini(
  numeroCodici: number,
  numeroUrl: number,
  numeroDescrizioni: number,
  numeroCodiciDaVerificare = 0
) {
  if (numeroCodiciDaVerificare > 0) return "codici_ocr_da_verificare";
  if (numeroCodici > 0) return "codici_acquisiti";
  if (numeroUrl > 0) return "file_ricevuti_senza_codici";
  if (numeroDescrizioni > 0) return "file_non_trasmessi_da_keplero";
  return "nessun_allegato";
}

import assert from "node:assert/strict";
import test from "node:test";

import {
  estraiCodiciIdentificativi,
  normalizzaAllegati,
  payloadConCodiciRiscontrati,
  separaCodiciRiscontrati,
  soloDatiNonTecnici,
  statoLetturaImmagini,
} from "./normalizzazioneMedia.ts";

test("unisce e deduplica i codici presenti nei campi strutturati", () => {
  assert.deepEqual(
    estraiCodiciIdentificativi({
      codici_identificativi: ["1K0907379AT"],
      numero_hardware: "1K0 907 379 AT",
      part_number: "10.0961-0307.3",
    }),
    ["1K0907379AT", "10.0961-0307.3"]
  );
});

test("recupera un codice dal testo OCR etichettato", () => {
  assert.deepEqual(
    estraiCodiciIdentificativi({
      testo_immagini:
        "Codice della centralina: 1K0907379AT; versione hardware H30",
    }),
    ["1K0907379AT"]
  );
});

test("esclude targa e DTC forniti come esclusioni", () => {
  assert.deepEqual(
    estraiCodiciIdentificativi(
      {
        codici_identificativi: [
          "EM859AG",
          "C123EF0",
          "1K0907379AT",
        ],
      },
      ["EM859AG", "C123EF0"]
    ),
    ["1K0907379AT"]
  );
});

test("estrae URL anche quando Keplero li inserisce in una descrizione", () => {
  assert.deepEqual(
    normalizzaAllegati([
      "Immagine ricevuta: https://v2.api.keplero.ai/file.jpg",
      "Tre immagini, contenuto non leggibile",
    ]),
    {
      urls: ["https://v2.api.keplero.ai/file.jpg"],
      descrizioni: ["Tre immagini, contenuto non leggibile"],
    }
  );
});

test("segnala quando Keplero descrive gli allegati senza trasmetterli", () => {
  assert.equal(
    statoLetturaImmagini(0, 0, 1),
    "file_non_trasmessi_da_keplero"
  );
});

test("riconosce il payload anomalo del caso 1K0907379AT", () => {
  const body = {
    allegati: [
      "Tre immagini delle schermate dati hardware, contenuto non leggibile",
    ],
    codici_identificativi: [],
  };
  const codici = estraiCodiciIdentificativi(body);
  const allegati = normalizzaAllegati(body.allegati);

  assert.deepEqual(codici, []);
  assert.deepEqual(allegati.urls, []);
  assert.equal(allegati.descrizioni.length, 1);
  assert.equal(
    statoLetturaImmagini(
      codici.length,
      allegati.urls.length,
      allegati.descrizioni.length
    ),
    "file_non_trasmessi_da_keplero"
  );
});

test("il solo OCR, anche se duplicato in un campo strutturato, non identifica il ricambio", () => {
  const origine = {
    codici: ["9911200356"], testo_immagini: "OE 99.112-0035.6", part_number: "9911200356",
    codici_identificativi_estratti: ["falso"], codici_riferiti_da_verificare: [],
    descrizione_guasto: "Il modulo ABS non comunica",
  };
  const candidati = estraiCodiciIdentificativi(origine);
  const { riscontrati, daVerificare } = separaCodiciRiscontrati(candidati, []);
  const payload = payloadConCodiciRiscontrati(origine, riscontrati, daVerificare);
  assert.deepEqual(estraiCodiciIdentificativi(payload), []);
  assert.deepEqual(payload.codici_riferiti_da_verificare, candidati);
  assert.equal(payload.descrizione_guasto, origine.descrizione_guasto);
  assert.deepEqual(origine.codici, ["9911200356"]);
  assert.equal(statoLetturaImmagini(0, 0, 0, daVerificare.length), "codici_ocr_da_verificare");
});

test("accetta soltanto l'intersezione esatta col riscontro dell'episodio e segnala le letture residue", () => {
  const candidati = ["9911200356", "99111200356"];
  const { riscontrati, daVerificare } = separaCodiciRiscontrati(candidati, [...candidati.slice(0, 1), "estraneo"]);
  assert.deepEqual(riscontrati, ["9911200356"]);
  assert.deepEqual(daVerificare, ["99111200356"]);
  assert.equal(statoLetturaImmagini(1, 0, 0, 1), "codici_ocr_da_verificare");
  assert.equal(statoLetturaImmagini(1, 0, 0), "codici_acquisiti");
  assert.deepEqual(separaCodiciRiscontrati(candidati, { ok: true }).riscontrati, []);
});

test("la lettura di un documento bancario o fiscale mantiene origine e campi senza produrre codici tecnici", () => {
  for (const tipo of ["CONTABILE","DOCUMENTO_COMMERCIALE","ANAGRAFICA","TIMBRO","DIAGNOSI","TARGA","ALTRO"]) {
    const lettura = `[User shared an image, following an automatic description of the image: ${tipo}|CODICE:TESTABC123|ALTRO:IT00A0000000000000000000000]`;
    const body = { lettura_immagini: lettura, codici_identificativi: ["TESTABC123"], dati_fiscali_testo: "Dati comunicati" };
    assert.deepEqual(estraiCodiciIdentificativi(body), []);
    assert.equal(soloDatiNonTecnici(body), true);
    const payload = payloadConCodiciRiscontrati(body, [], []);
    assert.equal(payload.lettura_immagini, lettura);
    assert.equal(payload.dati_fiscali_testo, "Dati comunicati");
  }
  assert.equal(soloDatiNonTecnici({ ultimo_messaggio_cliente: "La contabile" }), true);
});

test("in un lotto misto vengono proposti soltanto i valori della foto del componente", () => {
  const fiscale = "[User shared an image, following an automatic description of the image: ANAGRAFICA|SDI:TEST1AB]";
  const tecnico = "[User shared an image, following an automatic description of the image: COMPONENTE|9911200356;10.1222-0333.5]";
  for (const lettura of [[fiscale,tecnico], fiscale+" "+tecnico]) {
    const body = { testo_immagini: lettura, codici_identificativi: ["TEST1AB", "9911200356"] };
    assert.equal(soloDatiNonTecnici(body), false);
    assert.deepEqual(estraiCodiciIdentificativi(body), ["9911200356","10.1222-0333.5"]);
    const payload = payloadConCodiciRiscontrati(body, [], ["9911200356","10.1222-0333.5"]);
    assert.deepEqual(estraiCodiciIdentificativi(payload), []);
    assert.match(JSON.stringify(payload.testo_immagini), /ANAGRAFICA/);
    assert.deepEqual(payload.letture_ocr_originali, { testo_immagini: lettura });
  }
});

test("un referto diagnosi può richiedere informazioni tecniche mentre una contabile resta amministrativa", () => {
  assert.equal(soloDatiNonTecnici({ testo_ocr: "DIAGNOSI|DTC:U1234" }), true);
  assert.equal(soloDatiNonTecnici({ testo_ocr: "DIAGNOSI|DTC:U1234" }, true), false);
  assert.equal(soloDatiNonTecnici({ testo_ocr: "CONTABILE|STATO:INOLTRATA" }, true), true);
  assert.equal(soloDatiNonTecnici({ testo_ocr: ["COMPONENTE|9900000012", "TARGA|ZZ123QQ"] }, true), false);
});

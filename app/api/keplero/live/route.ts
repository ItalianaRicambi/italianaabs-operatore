import { prepareFiscalRequest, prepareTechnicalRequest } from "../../../lib/followupDati/initialRequest";
import { rpcOriginaliK } from "../../../lib/originaliKepleroServer";
import { createHash, randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { risolviTracking, selezionaPratica, trackingIncerto, type PraticaTracking } from "../../../lib/trackingWhatsApp";
import { leggiTrackingOrdineShopify } from "../../../lib/shopifySyncServer";
import { riconosciNuovaPratica } from "./riconoscimentoNuovaPratica";
import { leggiIdConversazioneKeplero } from "./identitaConversazione";

import {
  estraiCodiciIdentificativi,
  normalizzaAllegati,
  normalizzaCodice,
  payloadConCodiciRiscontrati,
  separaCodiciRiscontrati,
  soloDatiNonTecnici,
  statoLetturaImmagini,
} from "./normalizzazioneMedia";
import {
  decidiEventoKeplero,
  richiedeVerificaFotoPedale,
  type ContattoOperativo,
  type InputCompletezzaCommerciale,
} from "./decisioneEvento";
import { campiPerRichiestaFiscale, indicazioneIdentitaScambioNumerato, indicazioniAnagraficheKeplero, messaggioRaccoltaKeplero } from "./indicazioniRaccolta";
import { numeroProgrammaScambioConcluso } from "./riconoscimentoOrdine";
import { diagnosiSenzaErroriDichiarata } from "./esitoDiagnosi";
import { classificaRichiesta } from "./classificazioneRichiesta";
import { leggiOrdineContestuale } from "./ordineContestuale";
import { leggiEsitoRegistrazioneCommerciale } from "./esitoRegistrazioneCommerciale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = Record<string, unknown>;

function testo(value: unknown) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function bool(value: unknown) {
  if (typeof value === "boolean") return value;

  const v = testo(value).toLowerCase();

  return ["1", "true", "vero", "si", "sì", "yes", "completo"].includes(v);
}

function boolTriState(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;

  if (typeof value === "boolean") return value;

  if (typeof value === "number") {
    if (value === 1) return true;
    if (value === 0) return false;
  }

  const v = testo(value).toLowerCase();

  if (!v) return null;

  if (
    [
      "1",
      "true",
      "vero",
      "si",
      "sì",
      "yes",
      "presente",
      "presenti",
      "accesa",
      "accese",
      "acceso",
      "effettuata",
      "effettuato",
      "disponibile",
    ].includes(v)
  ) {
    return true;
  }

  if (
    [
      "0",
      "false",
      "falso",
      "no",
      "none",
      "nessuna",
      "nessuno",
      "assente",
      "assenti",
      "spenta",
      "spente",
      "spento",
      "non effettuata",
      "non effettuato",
      "non disponibile",
    ].includes(v)
  ) {
    return false;
  }

  return null;
}

function lista(value: unknown) {
  if (Array.isArray(value)) {
    return value.map(testo).filter(Boolean);
  }

  const raw = testo(value);

  if (!raw) return [];

  return raw
    .split(/\r?\n|;|\||,/g)
    .map((v) => v.trim())
    .filter(Boolean);
}

function normalizzaTarga(value: unknown) {
  return testo(value)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function uuidValido(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );
}

function primo(body: Body, ...keys: string[]) {
  for (const key of keys) {
    const value = body[key];

    if (
      value !== undefined &&
      value !== null &&
      testo(value) !== ""
    ) {
      return value;
    }
  }

  return null;
}

function normalizzaTelefono(value: unknown) {
  return testo(value).replace(/[^0-9]/g, "");
}

function normalizzaTelefonoContatto(value: unknown) {
  let telefono = normalizzaTelefono(value);

  if (telefono.startsWith("00")) {
    telefono = telefono.slice(2);
  }

  if (/^3\d{9}$/.test(telefono)) {
    telefono = `39${telefono}`;
  }

  return telefono;
}

async function cercaContattoOperativo(
  url: string,
  secretKey: string,
  telefono: string
): Promise<ContattoOperativo | null> {
  if (!telefono) return null;

  const query = new URLSearchParams({
    telefono_normalizzato: `eq.${telefono}`,
    attivo: "eq.true",
    select: "nome,ruolo,blocca_automazioni_commerciali",
    limit: "1",
  });
  const response = await fetch(
    `${url}/rest/v1/contatti_operativi?${query.toString()}`,
    {
      headers: {
        apikey: secretKey,
        Authorization: `Bearer ${secretKey}`,
      },
      cache: "no-store",
    }
  );

  if (!response.ok) {
    throw new Error(
      `Rubrica contatti operativi Supabase ${response.status}: ${await response.text()}`
    );
  }

  const [contatto] = (await response.json()) as Array<{
    nome: string;
    ruolo: "fornitore" | "interno";
    blocca_automazioni_commerciali: boolean;
  }>;

  return contatto
    ? {
        nome: contatto.nome,
        ruolo: contatto.ruolo,
        bloccaAutomazioniCommerciali:
          contatto.blocca_automazioni_commerciali,
      }
    : null;
}

function hashBreve(value: string) {
  return createHash("sha256")
    .update(value)
    .digest("hex")
    .slice(0, 32);
}

function externalKey(body: Body, conversationId: string) {
  /*
   * PRIORITA 1: identificatore reale della conversazione.
   *
   * Non imponiamo che sia per forza un UUID per costruire external_key:
   * se Keplero in futuro invia un ID stabile non-UUID, lo possiamo comunque
   * usare per riconoscere la stessa conversazione.
   */
  if (conversationId) {
    if (uuidValido(conversationId)) {
      return `conversation:${conversationId}`;
    }

    return `conversation:${hashBreve(conversationId)}`;
  }

  const channel =
    testo(primo(body, "channel", "canale"))
      .toLowerCase() || "keplero";

  /*
   * PRIORITA 2: telefono/WhatsApp.
   *
   * Nel canale WhatsApp reale è il dato più stabile:
   * NON deve cambiare quando arrivano targa, nome cliente, DTC,
   * codici identificativi, il giorno o altre informazioni successive.
   * La separazione fra vetture è gestita dall'instradamento dedicato,
   * non creando una conversazione nuova ogni giorno.
   */
  const telefono = normalizzaTelefono(
    primo(body, "telefono", "phone", "whatsapp")
  );

  if (telefono) {
    return `fallback:${hashBreve(
      [channel, "telefono", telefono].join("|")
    )}`;
  }

  /*
   * PRIORITA 3: targa.
   *
   * Serve soprattutto per il simulatore Keplero, dove il telefono
   * può non essere disponibile. La targa è normalizzata e il nome
   * cliente NON entra più nella chiave: quindi l'arrivo successivo
   * del nome dell'officina non crea una nuova pratica.
   */
  const targa = normalizzaTarga(
    primo(body, "targa", "plate")
  );

  const giorno = new Date().toISOString().slice(0, 10);

  if (targa) {
    return `fallback:${hashBreve(
      [channel, "targa", targa, giorno].join("|")
    )}`;
  }

  /*
   * Un messaggio web senza identificativo di conversazione, telefono o targa
   * non può essere collegato in modo affidabile ad altri messaggi. Una
   * chiave giornaliera mescolerebbe richieste di clienti diversi; isoliamo
   * ciascuna consegna finché Keplero non fornisce un ID di sessione stabile.
   */
  if (channel === "web") {
    return `fallback:web:anonimo:${randomUUID()}`;
  }

  /* Ultimo fallback per gli altri canali privi di identificativi. */
  return `fallback:${hashBreve(
    [channel, "anonimo", giorno].join("|")
  )}`;
}

export async function POST(request: NextRequest) {
  try {
    /*
     * ============================================================
     * AUTORIZZAZIONE KEPLERO
     * ============================================================
     */

    const secret = process.env.KEPLERO_WEBHOOK_SECRET;

    const supplied =
      request.headers.get("x-keplero-secret") ||
      request.headers
        .get("authorization")
        ?.replace(/^Bearer\s+/i, "");

    if (!secret) {
      return NextResponse.json(
        {
          ok: false,
          error: "KEPLERO_WEBHOOK_SECRET non configurata",
        },
        {
          status: 500,
        }
      );
    }

    if (!supplied || supplied !== secret) {
      return NextResponse.json(
        {
          ok: false,
          error: "Non autorizzato",
        },
        {
          status: 401,
        }
      );
    }

    /*
     * ============================================================
     * LETTURA PAYLOAD KEPLERO
     * ============================================================
     */

    const ricevutoAt = new Date().toISOString();
    const body = (await request.json()) as Body;

    // Keplero supplies the authenticated session header. The customer's text and
    // agent-supplied phone or session are never used to grant access to a shipment.
    const filtroTracking = testo(body.motivo_incompletezza).trim();
    if (/^TRACKING_CLIENTE\b/i.test(filtroTracking)) {
      const sessione = request.headers.get("x-keplero-sessionid")?.trim() ?? "";
      const filtro = /^TRACKING_CLIENTE(?:\s+(#\d{1,12}|[a-z0-9]{5,12}))?$/i.exec(filtroTracking);
      if (!filtro || !uuidValido(sessione) || bool(primo(body, "is_group", "gruppo")) ||
          testo(primo(body, "channel", "canale")).toLowerCase() !== "whatsapp") {
        return NextResponse.json(trackingIncerto(true));
      }
      const riferimento = (filtro[1] || "").toUpperCase();
      try {
        const pratiche = await rpcOriginaliK<PraticaTracking[]>("pratiche_tracking_whatsapp", {p_sessione:sessione});
        const numero = riferimento.startsWith("#") ? riferimento : "";
        const pratica = selezionaPratica(pratiche, numero ? "" : riferimento, numero);
        if (!pratica) return NextResponse.json(trackingIncerto(!!riferimento));
        const ordine = pratica.ordine_id ? await leggiTrackingOrdineShopify(pratica.ordine_id) : null;
        return NextResponse.json(risolviTracking(pratica, ordine, !!riferimento));
      } catch {
        console.warn("keplero_tracking_consultazione_non_disponibile");
        return NextResponse.json(trackingIncerto(true));
      }
    }

    const conversationId = leggiIdConversazioneKeplero(body, request.headers);

    const targa = normalizzaTarga(
      primo(body, "targa", "plate")
    );

    /*
     * ============================================================
     * CODICI IDENTIFICATIVI
     *
     * La targa non deve mai essere salvata come codice ABS.
     * ============================================================
     */

    const dtc = lista(
      primo(
        body,
        "dtc",
        "codici_guasto",
        "error_codes"
      )
    );

    const codiciOriginali = estraiCodiciIdentificativi(
      body,
      [targa, ...dtc]
    );

    const whatsapp = testo(primo(body, "channel", "canale")).toLowerCase() === "whatsapp";
    const soloNonTecnici = whatsapp && soloDatiNonTecnici(body);
    const documentoAmministrativo = soloNonTecnici && soloDatiNonTecnici(body, true);
    const candidati = soloNonTecnici ? [] : codiciOriginali.filter(codice => !targa || normalizzaCodice(codice) !== targa);
    const sessioneOriginale = request.headers.get("x-keplero-sessionid")?.trim() ?? "";
    let riscontro: unknown = whatsapp ? [] : candidati;
    const verificaOriginali = whatsapp && Boolean(targa) && uuidValido(sessioneOriginale)
      && conversationId === sessioneOriginale && !bool(primo(body, "is_group", "gruppo"))
      && !riconosciNuovaPratica(body).richiesta;
    if (verificaOriginali && candidati.length > 0) {
      try {
        riscontro = await rpcOriginaliK<string[]>("codici_componente_riscontrati_k", {
          p_sessione: sessioneOriginale, p_targa: targa,
          p_candidati: candidati, p_messaggio: testo(primo(body, "ultimo_messaggio_cliente", "messaggio_cliente", "messaggio")),
        });
      } catch {
        console.warn("keplero_riscontro_codici_non_disponibile");
      }
    }
    const { riscontrati, daVerificare } = separaCodiciRiscontrati(candidati, riscontro);
    const corpoConCodici = whatsapp ? payloadConCodiciRiscontrati(body, riscontrati, daVerificare) : body;
    const codici = riscontrati.map(codice => ({ codice, fonte: "keplero_live", verificato: false }));

    /*
     * ============================================================
     * SPIE / DIAGNOSI
     * ============================================================
     */

    const spieAccese = boolTriState(
      primo(
        body,
        "spie_accese",
        "spie_cruscotto",
        "warning_lights",
        "dashboard_lights"
      )
    );

    const diagnosiDichiarata = boolTriState(
      primo(
        body,
        "diagnosi_presente",
        "diagnosi_effettuata",
        "diagnosi_disponibile",
        "diagnosis_present"
      )
    );

    const diagnosiSenzaErrori = dtc.length === 0 && diagnosiSenzaErroriDichiarata(body);
    const diagnosiPresente =
      dtc.length > 0 || diagnosiSenzaErrori
        ? true
        : diagnosiDichiarata;

    /*
     * ============================================================
     * ALLEGATI
     * ============================================================
     */

    const allegatiNormalizzati = normalizzaAllegati(
      primo(
        body,
        "allegati",
        "attachments",
        "attachment_urls"
      )
    );

    const allegati = allegatiNormalizzati.urls.map((url) => ({
      url,
      nome: "Allegato Keplero",
      tipo: "Allegato",
      timestamp: new Date().toISOString(),
    }));

    /*
     * ============================================================
     * TIPO FLUSSO
     * ============================================================
     */

    let tipoFlusso = classificaRichiesta(body);

    const tipoAssistenza =
      testo(primo(body, "tipo_assistenza")) ||
      "altro";

    const priorita =
      testo(
        primo(
          body,
          "priorita_assistenza",
          "priorita"
        )
      ).toLowerCase() || "normale";

    /*
     * ============================================================
     * SUPABASE
     * ============================================================
     */

    const url = process.env.SUPABASE_URL;
    const secretKey = process.env.SUPABASE_SECRET_KEY;

    if (!url || !secretKey) {
      return NextResponse.json(
        {
          ok: false,
          error: "Variabili Supabase non configurate",
        },
        {
          status: 500,
        }
      );
    }

    const telefonoContatto = normalizzaTelefonoContatto(
      primo(body, "telefono", "phone", "whatsapp")
    );
    let contattoOperativo: ContattoOperativo | null = null;

    try {
      contattoOperativo = await cercaContattoOperativo(
        url,
        secretKey,
        telefonoContatto
      );
    } catch (error) {
      // La protezione equivalente nel database resta attiva anche se la
      // consultazione preventiva non e temporaneamente disponibile.
      console.error("ERRORE RUBRICA CONTATTI OPERATIVI", {
        telefono: telefonoContatto || null,
        errore: error instanceof Error ? error.message : String(error),
      });
    }

    /*
     * ============================================================
     * CHIAVE STABILE DELLA CONVERSAZIONE
     * ============================================================
     */

    const baseKey = externalKey(body, conversationId);

    /*
     * ============================================================
     * CORPO RPC
     * ============================================================
     */

    const descrizioneGuasto =
      testo(
        primo(
          body,
          "descrizione_guasto",
          "problema",
          "riepilogo_operativo",
          "richiesta"
        )
      ) || null;

    const completezza: InputCompletezzaCommerciale = {
      targa,
      numeroCodici: codici.length,
      numeroAllegati: soloNonTecnici ? 0 : allegati.length,
      numeroDescrizioniAllegati: soloNonTecnici ? 0 : allegatiNormalizzati.descrizioni.length,
      descrizioneGuasto,
      spieAccese,
      numeroDtc: dtc.length,
      diagnosiSenzaErrori,
    };
    if (tipoFlusso === "commerciale" && !soloNonTecnici && !contattoOperativo?.bloccaAutomazioniCommerciali
      && testo(primo(body, "channel", "canale")).toLowerCase() === "whatsapp"
      && !bool(primo(body, "is_group", "gruppo")) && uuidValido(sessioneOriginale)
      && conversationId === sessioneOriginale && richiedeVerificaFotoPedale(completezza, corpoConCodici)) {
      try {
        completezza.fotoComponenteVerificata = await rpcOriginaliK<boolean>(
          "foto_componente_episodio_k",
          { p_sessione: sessioneOriginale, p_targa: targa, p_evento_at: ricevutoAt }
        ) === true;
      } catch {
        console.warn("keplero_verifica_foto_componente_non_disponibile");
      }
    }
    const decisione = decidiEventoKeplero({ ...corpoConCodici, descrizione_guasto: descrizioneGuasto }, completezza, contattoOperativo);

    let riconoscimentoOrdine = decisione.ordine;

    /*
     * Una conferma esplicita di ordine/preventivo appartiene sempre al
     * flusso commerciale, anche se Keplero la etichetta come assistenza
     * perche cita una pratica o un ordine esistente.
     */
    if (riconoscimentoOrdine.confermato) {
      tipoFlusso = "commerciale";
    }

    let motivoIncompletezza =
      testo(
        primo(
          body,
          "motivo_incompletezza",
          "dati_mancanti",
          "nota_incompletezza"
        )
      ) || null;

    const datiCompleti =
      tipoFlusso === "commerciale"
        ? decisione.completezza.completa
        : bool(
            primo(
              body,
              "dati_completi",
              "completo",
              "richiesta_completa"
            )
          );

    if (tipoFlusso === "commerciale") {
      motivoIncompletezza = decisione.bloccoContattoOperativo
        ? `Contatto operativo ${contattoOperativo?.ruolo}: non trattare come richiesta commerciale cliente.`
        : datiCompleti
          ? null
          : `Dati mancanti: ${decisione.completezza.datiMancanti.join(", ")}.`;
    }

    const statoImmagini = soloNonTecnici ? "documento_non_tecnico" : statoLetturaImmagini(
      codici.length,
      allegati.length,
      allegatiNormalizzati.descrizioni.length,
      daVerificare.length
    );

    const riconoscimentoNuovaPratica = decisione.nuovaPratica;

    const payloadNormalizzato = {
      ...corpoConCodici,
      targa,
      spie_accese: spieAccese,
      diagnosi_presente: diagnosiPresente,
      dati_completi: datiCompleti,
      motivo_incompletezza: motivoIncompletezza,
      nuova_pratica_richiesta:
        riconoscimentoNuovaPratica.richiesta,
      nuova_pratica_fonte:
        riconoscimentoNuovaPratica.fonte,
      nuova_pratica_evidenza:
        riconoscimentoNuovaPratica.evidenza || null,
      ordine_confermato_rilevato:
        riconoscimentoOrdine.confermato,
      ordine_confermato_fonte:
        riconoscimentoOrdine.fonte,
      stato_lettura_immagini: statoImmagini,
      allegati_descritti_ma_non_trasmessi:
        allegati.length === 0 &&
        allegatiNormalizzati.descrizioni.length > 0,
      decisione_sistema: {
        versione_regole: decisione.versioneRegole,
        completezza: decisione.completezza,
        ...(verificaOriginali && daVerificare.length > 0 ? { verifica_codici_originali: "v1" } : {}),
        ...(completezza.fotoComponenteVerificata ? { foto_componente_originale_verificata: true } : {}),
        ordine: decisione.ordine,
        nuova_pratica: decisione.nuovaPratica,
        contatto_operativo: decisione.contattoOperativo,
        blocco_contatto_operativo:
          decisione.bloccoContattoOperativo,
      },
    };

    const instradamentoResponse = await fetch(
      `${url}/rest/v1/rpc/prepara_instradamento_keplero`,
      {
        method: "POST",
        headers: {
          apikey: secretKey,
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          p_external_key: baseKey,
          p_conversation_id:
            uuidValido(conversationId)
              ? conversationId
              : null,
          p_telefono:
            testo(
              primo(
                body,
                "telefono",
                "phone",
                "whatsapp"
              )
            ) || null,
          p_targa: targa || null,
          p_marca_veicolo:
            testo(
              primo(
                body,
                "marca_veicolo",
                "marca"
              )
            ) || null,
          p_modello_veicolo:
            testo(
              primo(
                body,
                "modello_veicolo",
                "modello"
              )
            ) || null,
          p_payload: payloadNormalizzato,
        }),
        cache: "no-store",
      }
    );

    const instradamentoRaw =
      await instradamentoResponse.text();

    if (!instradamentoResponse.ok) {
      console.error("ERRORE INSTRADAMENTO KEPLERO", {
        supabase_status: instradamentoResponse.status,
        supabase_response: instradamentoRaw,
        external_key: baseKey,
      });

      return NextResponse.json(
        {
          ok: false,
          error: `Instradamento Supabase ${instradamentoResponse.status}`,
          detail: instradamentoRaw,
        },
        { status: 500 }
      );
    }

    const instradamento = JSON.parse(
      instradamentoRaw
    ) as Record<string, unknown>;

    if (instradamento.richiedi_targa === true) {
      // Il router ha già conservato l'evento. Un documento amministrativo non
      // deve aprire una seconda richiesta tecnica per un veicolo senza targa.
      if (documentoAmministrativo && instradamento.ricezione_registrata === true
        && uuidValido(testo(instradamento.pratica_precedente_id))) {
        return NextResponse.json({
          ok: true, registrazione: { ricevuta: true, ordine_registrato: false },
          message: "Documento ricevuto nella conversazione. Non richiedere la targa o altri dati tecnici per questa comunicazione amministrativa.",
          action_required: null, risposta_suggerita: null, external_key: baseKey,
        });
      }
      const conservazione = await fetch(`${url}/rest/v1/rpc/conserva_richiesta_senza_pratica_k`, {
        method: "POST",
        headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ p_external_key: baseKey, p_sessione: uuidValido(conversationId) ? conversationId : null, p_payload: payloadNormalizzato }),
        cache: "no-store", signal: AbortSignal.timeout(15000),
      });
      if (!conservazione.ok) throw new Error("Registrazione della richiesta senza targa non completata");
      const richiestaConservata = await conservazione.json();
      return NextResponse.json({
        ok: true,
        registrazione: richiestaConservata,
        message:
          "Nuova vettura riconosciuta: prima di creare la pratica serve la targa.",
        action_required: "richiedi_targa",
        risposta_suggerita:
          "Grazie. Per aprire la nuova pratica mi serve anche la targa del veicolo.",
        result: instradamento,
        external_key: baseKey,
      });
    }

    const key =
      typeof instradamento.external_key === "string" &&
      instradamento.external_key
        ? instradamento.external_key
        : baseKey;

    const usaConversationId =
      instradamento.usa_conversation_id === true;

    const rpcBody = {
      p_external_key: key,

      p_conversation_id:
        usaConversationId && uuidValido(conversationId)
          ? conversationId
          : null,

      p_channel:
        testo(
          primo(
            body,
            "channel",
            "canale"
          )
        ) || "keplero",

      p_nome_cliente:
        testo(
          primo(
            body,
            "nome_cliente",
            "cliente",
            "nome"
          )
        ) || null,

      p_telefono:
        testo(
          primo(
            body,
            "telefono",
            "phone",
            "whatsapp"
          )
        ) || null,

      p_targa:
        targa || null,

      p_marca_veicolo:
        testo(
          primo(
            body,
            "marca_veicolo",
            "marca"
          )
        ) || null,

      p_modello_veicolo:
        testo(
          primo(
            body,
            "modello_veicolo",
            "modello"
          )
        ) || null,

      p_tipo_componente:
        testo(
          primo(
            body,
            "tipo_componente",
            "componente"
          )
        ) || "ABS",

      p_descrizione_guasto:
        descrizioneGuasto,

      p_ultimo_messaggio_cliente:
        testo(
          primo(
            body,
            "ultimo_messaggio_cliente",
            "messaggio_cliente",
            "messaggio"
          )
        ) || null,

      p_tipo_flusso:
        tipoFlusso,

      p_tipo_assistenza:
        tipoAssistenza,

      p_priorita_assistenza:
        priorita,

      p_dati_completi:
        datiCompleti,

      p_motivo_incompletezza:
        motivoIncompletezza,

      p_codici:
        codici,

      p_dtc:
        dtc,

      p_allegati:
        allegati,

      p_payload:
        payloadNormalizzato,
    };

    /*
     * ============================================================
     * CHIAMATA RPC
     * ============================================================
     */

    const response = await fetch(
      `${url}/rest/v1/rpc/upsert_keplero_live`,
      {
        method: "POST",

        headers: {
          apikey: secretKey,
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },

        body: JSON.stringify(rpcBody),

        cache: "no-store",
      }
    );

    const raw = await response.text();

    /*
     * ============================================================
     * DIAGNOSTICA ERRORI SUPABASE
     *
     * IMPORTANTE:
     * questa parte serve a far comparire finalmente nei Logs Vercel
     * il vero errore restituito da Supabase.
     * ============================================================
     */

    if (!response.ok) {
      console.error(
        "ERRORE UPSERT KEPLERO LIVE",
        {
          supabase_status: response.status,

          supabase_response: raw,

          external_key: key,

          conversation_id:
            conversationId || null,

          tipo_flusso:
            tipoFlusso,

          tipo_assistenza:
            tipoAssistenza,

          priorita_assistenza:
            priorita,

          dati_completi:
            datiCompleti,

          spie_accese:
            spieAccese,

          diagnosi_presente:
            diagnosiPresente,

          numero_codici:
            codici.length,

          numero_dtc:
            dtc.length,

          numero_allegati:
            allegati.length,

          allegati_descritti_ma_non_trasmessi:
            allegatiNormalizzati.descrizioni.length,
        }
      );

      return NextResponse.json(
        {
          ok: false,
          error: `Supabase ${response.status}`,
          detail: raw,
        },
        {
          status: 500,
        }
      );
    }

    /*
     * ============================================================
     * RISPOSTA SUPABASE
     * ============================================================
     */

    let data: unknown = raw;

    try {
      data = JSON.parse(raw);
    } catch {
      // Se Supabase restituisce testo anziché JSON,
      // conserviamo semplicemente il contenuto originale.
    }

    let sincronizzazioneCodici: unknown = {
      ok: true,
      codici_inseriti: 0,
    };
    let sincronizzazioneAllegati: unknown = {
      ok: true,
      allegati_sincronizzati: 0,
    };

    if (codici.length > 0) {
      const risultato = data as Record<string, unknown> | null;
      const praticaId =
        risultato && typeof risultato.pratica_id === "string"
          ? risultato.pratica_id
          : "";

      if (!uuidValido(praticaId)) {
        throw new Error(
          "Supabase non ha restituito un ID pratica valido per salvare i codici"
        );
      }

      const codiciResponse = await fetch(
        `${url}/rest/v1/rpc/sincronizza_codici_keplero`,
        {
          method: "POST",
          headers: {
            apikey: secretKey,
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            p_pratica_id: praticaId,
            p_codici: codici,
          }),
          cache: "no-store",
        }
      );

      const codiciRaw = await codiciResponse.text();

      if (!codiciResponse.ok) {
        console.error("ERRORE SINCRONIZZAZIONE CODICI KEPLERO", {
          supabase_status: codiciResponse.status,
          supabase_response: codiciRaw,
          pratica_id: praticaId,
          numero_codici: codici.length,
        });

        return NextResponse.json(
          {
            ok: false,
            error: `Sincronizzazione codici Supabase ${codiciResponse.status}`,
            detail: codiciRaw,
          },
          { status: 500 }
        );
      }

      try {
        sincronizzazioneCodici = JSON.parse(codiciRaw);
      } catch {
        sincronizzazioneCodici = codiciRaw;
      }
    }

    if (allegati.length > 0) {
      const risultato = data as Record<string, unknown> | null;
      const praticaId =
        risultato && typeof risultato.pratica_id === "string"
          ? risultato.pratica_id
          : "";

      if (!uuidValido(praticaId)) {
        throw new Error(
          "Supabase non ha restituito un ID pratica valido per salvare gli allegati"
        );
      }

      const allegatiResponse = await fetch(
        `${url}/rest/v1/rpc/sincronizza_allegati_keplero`,
        {
          method: "POST",
          headers: {
            apikey: secretKey,
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            p_pratica_id: praticaId,
            p_allegati: allegati,
          }),
          cache: "no-store",
        }
      );

      const allegatiRaw = await allegatiResponse.text();

      if (!allegatiResponse.ok) {
        console.error("ERRORE SINCRONIZZAZIONE ALLEGATI KEPLERO", {
          supabase_status: allegatiResponse.status,
          supabase_response: allegatiRaw,
          pratica_id: praticaId,
          numero_allegati: allegati.length,
        });

        return NextResponse.json(
          {
            ok: false,
            error: `Sincronizzazione allegati Supabase ${allegatiResponse.status}`,
            detail: allegatiRaw,
          },
          { status: 500 }
        );
      }

      try {
        sincronizzazioneAllegati = JSON.parse(allegatiRaw);
      } catch {
        sincronizzazioneAllegati = allegatiRaw;
      }
    }

    let avanzamentoOrdine: unknown = {
      aggiornato: false,
      motivo: "nessuna_conferma_esplicita",
    };
    let richiestaDatiAmministrativi: unknown = {
      necessaria: false,
      stato: "non_necessaria",
      campi: [],
      messaggio: null,
    };

    // L'intake può aver acquisito l'ordine unendo scelta e dati fiscali.
    // Restituiamo a K l'esito effettivo, invece del solo parser dell'ultimo testo.
    if (!riconoscimentoOrdine.confermato && !decisione.bloccoContattoOperativo) {
      const risultato = data as Record<string, unknown> | null;
      if (typeof risultato?.pratica_id === "string" && uuidValido(risultato.pratica_id)) {
        const response = await fetch(`${url}/rest/v1/rpc/esito_ordine_contestuale_keplero`, {
          method: "POST",
          headers: {
            apikey: secretKey,
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_pratica_id: risultato.pratica_id, p_external_key: key }),
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error(`Lettura esito ordine ${response.status}`);
        const ordineContestuale = leggiOrdineContestuale(await response.json());
        if (ordineContestuale) {
          riconoscimentoOrdine = ordineContestuale.riconoscimento;
          avanzamentoOrdine = ordineContestuale.avanzamento;
        }
      }
    }

    if (riconoscimentoOrdine.confermato) {
      const risultato = data as Record<string, unknown> | null;
      const praticaId =
        risultato && typeof risultato.pratica_id === "string"
          ? risultato.pratica_id
          : "";

      if (!uuidValido(praticaId)) {
        throw new Error(
          "Supabase non ha restituito un ID pratica valido per la conferma ordine"
        );
      }

      if (riconoscimentoOrdine.fonte !== "contesto_verificato") {
        const confermaResponse = await fetch(
          `${url}/rest/v1/rpc/conferma_ordine_da_keplero`,
          {
            method: "POST",
            headers: {
              apikey: secretKey,
              Authorization: `Bearer ${secretKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              p_pratica_id: praticaId,
              p_external_key: key,
              p_messaggio_cliente:
                riconoscimentoOrdine.messaggio || null,
            }),
            cache: "no-store",
          }
        );

        const confermaRaw = await confermaResponse.text();

        if (!confermaResponse.ok) {
          console.error("ERRORE CONFERMA ORDINE KEPLERO", {
            supabase_status: confermaResponse.status,
            supabase_response: confermaRaw,
            pratica_id: praticaId,
            external_key: key,
          });

          return NextResponse.json(
            {
              ok: false,
              error: `Conferma ordine Supabase ${confermaResponse.status}`,
              detail: confermaRaw,
            },
            { status: 500 }
          );
        }

        try {
          avanzamentoOrdine = JSON.parse(confermaRaw);
        } catch {
          avanzamentoOrdine = confermaRaw;
        }
      }
      const richiestaResponse = await fetch(
        `${url}/rest/v1/rpc/prepara_richiesta_dati_amministrativi`,
        {
          method: "POST",
          headers: {
            apikey: secretKey,
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_pratica_id: praticaId }),
          cache: "no-store",
        }
      );

      const richiestaRaw = await richiestaResponse.text();

      if (!richiestaResponse.ok) {
        console.error("ERRORE PREPARAZIONE DATI AMMINISTRATIVI", {
          supabase_status: richiestaResponse.status,
          supabase_response: richiestaRaw,
          pratica_id: praticaId,
          external_key: key,
        });

        return NextResponse.json(
          {
            ok: false,
            error: `Richiesta dati Supabase ${richiestaResponse.status}`,
            detail: richiestaRaw,
          },
          { status: 500 }
        );
      }

      try {
        richiestaDatiAmministrativi = JSON.parse(richiestaRaw);
      } catch {
        richiestaDatiAmministrativi = richiestaRaw;
      }
    }

    const risultatoPratica = data as Record<string, unknown> | null;
    const praticaIdContesto = typeof risultatoPratica?.pratica_id === "string"
      ? risultatoPratica.pratica_id
      : "";
    let contestoCliente: unknown = { stato: "errore" };
    if (uuidValido(praticaIdContesto)) {
      try {
        const response = await fetch(`${url}/rest/v1/rpc/contesto_cliente_keplero`, {
          method: "POST",
          headers: {
            apikey: secretKey,
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_pratica_id: praticaIdContesto }),
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error(`Consultazione cliente ${response.status}`);
        contestoCliente = await response.json();
      } catch (error) {
        // Il salvataggio è riuscito. Una ricerca fallita non equivale a un nuovo cliente.
        console.error("ERRORE CONSULTAZIONE CLIENTE KEPLERO", error);
      }
    }

    /*
     * ============================================================
     * RISPOSTA POSITIVA A KEPLERO
     * ============================================================
     */

    const leggiContestoFlusso = async (nome: string) => {
      if (!uuidValido(praticaIdContesto)) return { stato: "pratica_assente" };
      try {
        const response = await fetch(`${url}/rest/v1/rpc/${nome}`, {
          method: "POST", headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ p_pratica_id: praticaIdContesto, p_external_key: key }), cache: "no-store", signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error(`Contesto operativo ${response.status}`);
        return await response.json() as Record<string, unknown>;
      } catch (error) { console.error("ERRORE CONTESTO OFFERTA/RIENTRO", error); return { stato: "errore_consultazione", istruzioni: "Verifica operatore richiesta: non dichiarare scelta confermata o ritiro prenotato." }; }
    };
    const [contestoOfferta, contestoRientro] = await Promise.all([
      leggiContestoFlusso("contesto_offerta_keplero"), leggiContestoFlusso("contesto_rientro_keplero"),
    ]);
    const scelta = contestoOfferta.scelta as Record<string, unknown> | null;
    const ritiro = contestoRientro.ritiro as Record<string, unknown> | null;
    const metadatiRitiro = ritiro?.metadati as Record<string, unknown> | undefined;
    const esitoGls = metadatiRitiro?.gls as Record<string, unknown> | undefined;
    const istruzioneFlusso = scelta?.stato === "da_chiarire"
      ? " La conferma o preferenza ricevuta è registrata; chiarire quale alternativa dell’offerta intende scegliere il cliente."
      : scelta?.stato === "preferenza" || scelta?.stato === "condizionata"
        ? " La preferenza è registrata e non equivale a un ordine confermato."
        : scelta?.stato === "modifica_da_verificare"
          ? " Modifica della scelta registrata per verifica dell’operatore; preservare la scelta precedente."
          : "";
    const istruzioneRitiro = esitoGls?.stato === "effettuata"
      ? ` GLS conferma il ritiro effettuato, verificato il ${esitoGls.verificata_at}. Non prenotare nuovamente e non dichiarare il dispositivo ricevuto o l’assistenza chiusa.`
      : ["non_effettuata", "annullata", "da_verificare"].includes(String(esitoGls?.stato || ""))
      ? ` L’ultimo controllo GLS del ${esitoGls?.verificata_at} segnala: ${esitoGls?.motivo || esitoGls?.stato}. L’operatore deve verificare il ritiro; non comunicare una nuova prenotazione o un ritiro effettuato senza conferma.`
      : ritiro?.stato === "programmata" && metadatiRitiro?.prenotazione_confermata
      ? ` La presa è prenotata: ${ritiro.data_ritiro_prevista || "data in dashboard"}, codice ${ritiro.riferimento_ritiro || "in dashboard"}. Non creare una seconda prenotazione. Il pacco non risulta ancora ritirato.`
      : metadatiRitiro?.ritiro_gia_effettuato_segnalato
      ? " Il cliente segnala una prenotazione o un ritiro già effettuato: l’operatore deve verificarlo, senza prenotare un secondo ritiro."
      : ritiro?.tipo === "ritiro_da_classificare"
      ? " Il ritiro è registrato da classificare: chiedere se il pacco contiene il vecchio dispositivo da restituire per lo scambio o quello ricevuto da noi che presenta il problema."
      : ritiro?.stato === "programmata" ? " Il ritiro è già programmato: non creare una seconda prenotazione."
      : ritiro ? " La richiesta di ritiro è registrata. La prenotazione del corriere deve essere verificata dall’operatore." : "";
    const istruzioneAssistenza = tipoFlusso === "assistenza"
      ? " Richiesta di assistenza registrata per verifica dell’operatore. I dati mancanti per un nuovo preventivo non bloccano la presa in carico tecnica. Non dichiarare risolto il problema, accettata la garanzia o prenotato il ritiro."
      : "";
    const ricevutaResponse = await fetch(`${url}/rest/v1/rpc/esito_registrazione_commerciale_k`, {
      method: "POST",
      headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_pratica_id: praticaIdContesto, p_external_key: key }),
      cache: "no-store", signal: AbortSignal.timeout(15000),
    });
    if (!ricevutaResponse.ok) throw new Error("Verifica dell'esito commerciale non disponibile");
    const registrazione = leggiEsitoRegistrazioneCommerciale(await ricevutaResponse.json(), praticaIdContesto);

    // Le verifiche precedenti usano la stessa chiave dell’evento registrato.
    // Attivare prima cancellerebbe quel collegamento provvisorio, causando
    // errori o impedendo di riconoscere la conferma relativa a questo evento.
    if (instradamento.nuova_pratica === true) {
      const risultato = data as Record<string, unknown> | null;
      const nuovaPraticaId =
        risultato && typeof risultato.pratica_id === "string"
          ? risultato.pratica_id
          : "";

      if (!uuidValido(nuovaPraticaId)) {
        throw new Error(
          "Supabase non ha restituito un ID valido per la nuova pratica"
        );
      }

      const attivazioneResponse = await fetch(
        `${url}/rest/v1/rpc/attiva_pratica_conversazione_keplero`,
        {
          method: "POST",
          headers: {
            apikey: secretKey,
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            p_external_key: baseKey,
            p_pratica_id: nuovaPraticaId,
          }),
          cache: "no-store",
        }
      );

      const attivazioneRaw = await attivazioneResponse.text();

      if (!attivazioneResponse.ok) {
        console.error("ERRORE ATTIVAZIONE NUOVA PRATICA", {
          supabase_status: attivazioneResponse.status,
          supabase_response: attivazioneRaw,
          pratica_id: nuovaPraticaId,
          external_key: baseKey,
        });

        return NextResponse.json(
          {
            ok: false,
            error: `Attivazione nuova pratica Supabase ${attivazioneResponse.status}`,
            detail: attivazioneRaw,
          },
          { status: 500 }
        );
      }
      const attivazione = JSON.parse(attivazioneRaw) as Record<string, unknown>;
      if (attivazione.attiva !== true || attivazione.pratica_id !== nuovaPraticaId ||
          attivazione.external_key !== baseKey) {
        throw new Error("Attivazione della nuova pratica non verificata");
      }
    }

    let istruzioneFollowup = "";
    if (tipoFlusso === "commerciale" && !decisione.bloccoContattoOperativo
      && uuidValido(praticaIdContesto) && uuidValido(conversationId)
      && testo(primo(body, "channel", "canale")).toLowerCase() === "whatsapp"
      && !bool(primo(body,"is_group","gruppo"))) {
      const richiesta = richiestaDatiAmministrativi as {necessaria?:boolean; messaggio?:string; campi?:string[]} | null;
      const dati = richiesta?.necessaria === true
        ? prepareFiscalRequest(richiesta.messaggio ?? null, campiPerRichiestaFiscale(contestoCliente, richiesta.campi))
        : documentoAmministrativo ? null : prepareTechnicalRequest(decisione.completezza.datiMancanti);
      if (dati) {
        try {
          const proposta = await rpcOriginaliK<boolean>("followup_dati_proponi", {
            p_pratica: praticaIdContesto, p_sessione: conversationId, p_fase: dati.phase, p_testo: dati.exactText,
          });
          if (proposta) istruzioneFollowup = ` Se la richiesta dei dati mancanti è il prossimo passo e i dati non sono già stati forniti, usa esattamente questa frase senza aggiungere altro al messaggio: ${JSON.stringify(dati.exactText)}`;
        } catch {
          console.warn("keplero_followup_formulazione_non_disponibile");
        }
      }
    }

    // Alcune configurazioni Keplero leggono soltanto ok e message.
    const istruzioneClienteOrdine = registrazione.ordine_registrato && tipoFlusso === "commerciale"
      ? " " + indicazioniAnagraficheKeplero(contestoCliente, richiestaDatiAmministrativi)
      : "";
    const istruzioneIdentitaScambio = registrazione.ordine_registrato && tipoFlusso === "commerciale"
      ? indicazioneIdentitaScambioNumerato(
          numeroProgrammaScambioConcluso(riconoscimentoOrdine.messaggio) ?? numeroProgrammaScambioConcluso(testo(scelta?.evidenza)),
          scelta, contestoCliente, richiestaDatiAmministrativi)
      : "";
    const indicazioneCodici = daVerificare.length > 0
      ? " Le letture dei codici prive di riscontro sono da verificare. Non attribuirle al componente e non ripeterle come codici acquisiti."
      : "";
    return NextResponse.json({
      ok: true,

      message: registrazione.istruzione + indicazioneCodici + istruzioneFlusso + istruzioneRitiro + istruzioneAssistenza + istruzioneClienteOrdine + istruzioneIdentitaScambio + istruzioneFollowup,
      registrazione,
      indicazioni_dati: messaggioRaccoltaKeplero(contestoCliente, richiestaDatiAmministrativi, statoImmagini) + indicazioneCodici + istruzioneIdentitaScambio + istruzioneFollowup,

      contesto_offerta: contestoOfferta,
      contesto_ritiro: contestoRientro,
      classificazione_richiesta: tipoFlusso,

      contesto_cliente: contestoCliente,

      result:
        data,

      riconoscimento_ordine: {
        rilevato: riconoscimentoOrdine.confermato,
        confermato: registrazione.ordine_registrato,
        registrato: registrazione.ordine_registrato,
        fonte: riconoscimentoOrdine.fonte,
        avanzamento: avanzamentoOrdine,
      },

      riconoscimento_nuova_pratica: {
        richiesta:
          riconoscimentoNuovaPratica.richiesta,
        fonte:
          riconoscimentoNuovaPratica.fonte,
        nuova_pratica_creata:
          instradamento.nuova_pratica === true,
      },

      richiesta_dati_amministrativi:
        richiestaDatiAmministrativi,

      external_key:
        instradamento.nuova_pratica === true ? baseKey : key,

      codici_accettati:
        codici.length,

      sincronizzazione_codici:
        sincronizzazioneCodici,

      sincronizzazione_allegati:
        sincronizzazioneAllegati,

      codici_esclusi_perche_targa:
        codiciOriginali.filter(codice => targa && normalizzaCodice(codice) === targa).length,

      lettura_immagini: {
        stato: statoImmagini,
        codici_riscontrati: riscontrati,
        numero_codici_da_verificare: daVerificare.length,
        file_ricevuti: allegati.length,
        descrizioni_senza_file:
          allegatiNormalizzati.descrizioni.length,
      },

      action_required:
        statoImmagini === "file_non_trasmessi_da_keplero"
          ? "riprova_lettura_immagini_o_inoltra_a_operatore"
          : statoImmagini === "file_ricevuti_senza_codici" || daVerificare.length > 0
            ? "verifica_immagini_operatore"
            : null,

      risposta_suggerita: daVerificare.length > 0
        ? "Per identificare con certezza il componente resta da verificare la lettura dei codici."
        : statoImmagini === "file_non_trasmessi_da_keplero" ||
        statoImmagini === "file_ricevuti_senza_codici"
          ? "Grazie, ho ricevuto le immagini. Le inoltro a un operatore per la verifica dei codici, senza chiederle di inviarle nuovamente."
          : null,
    });
  } catch (error) {
    /*
     * ============================================================
     * ERRORE IMPREVISTO ENDPOINT
     * ============================================================
     */

    console.error(
      "ERRORE GENERALE /api/keplero/live",
      error
    );

    return NextResponse.json(
      {
        ok: false,

        error:
          error instanceof Error
            ? error.message
            : "Errore sconosciuto",
      },
      {
        status: 500,
      }
    );
  }
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fatturaCorrisponde } from './ficAutomazioni.ts';
import type { DocumentoAmministrativo } from './documentiAmministrativi.ts';
import type { DocumentoFic } from './fattureInCloud.ts';

const pdf = { tipo:'fattura', numero:'10/2026', data:'2026-11-08', targa:'AB123CD', importo:402.3,
  cliente:{codice_fiscale:'TSTFSC80A01F952A'} } as DocumentoAmministrativo;
const fic = { tipo:'invoice', numero:'10/2026', data:pdf.data, valuta:'EUR', importo:402.3,
  partitaIva:'', codiceFiscale:pdf.cliente.codice_fiscale, oggetto:'Targa: AB123CD', note:'', righe:[] } as unknown as DocumentoFic;

test('numerazione annuale e proforma rispettano tipo e serie del documento',()=>{
  assert.equal(fatturaCorrisponde(pdf,{...fic,numero:'10'}),true);
  assert.equal(fatturaCorrisponde({...pdf,tipo:'proforma'},{...fic,tipo:'proforma',numero:'10'}),true);
  assert.equal(fatturaCorrisponde({...pdf,tipo:'proforma'},{...fic,numero:'10'}),false);
  for (const numero of ['10/2025','10/B','100','']) {
    assert.equal(fatturaCorrisponde(pdf,{...fic,numero}),false);
  }
  assert.equal(fatturaCorrisponde({...pdf,numero:'10/A/2026'},{...fic,numero:'10/A'}),true);
  assert.equal(fatturaCorrisponde({...pdf,numero:'10/A/2026'},{...fic,numero:'10/B'}),false);
});

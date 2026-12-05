/******************************************************************
 * PRECIO DE EIMI EN LONDRES → SUPABASE
 * Lo único que queda en Google: GOOGLEFINANCE solo funciona dentro de una
 * hoja de Google. Cada 5 minutos, con Londres abierta, refresca tu hoja de
 * precios y envía el precio a Supabase.
 *
 * Cómo instalarlo (una vez):
 *   1. En tu proyecto de Apps Script: Archivos → + → Script, nómbralo
 *      "precio-eimi" y pega este archivo completo.
 *   2. Configuración del proyecto (engranaje) → Propiedades del script →
 *      agrega estas dos (los valores están en el README del proyecto):
 *        CARTERA_URL    https://TU-PROYECTO.supabase.co
 *        CLAVE_CARTERA  la misma clave que guardaste en Supabase
 *   3. Elige la función sbProbar y presiona Ejecutar: debe decir "ok".
 *   4. Elige sbConfigurar y presiona Ejecutar.
 *
 * No hay claves escritas aquí: viven en las propiedades del script, así que
 * puedes reemplazar este código cuando quieras sin volver a escribirlas.
 *
 * Mientras conviva con el script antiguo: si ejecutas configurar() o
 * detener() del script antiguo, se borra también este activador. Vuelve a
 * ejecutar sbConfigurar() después.
 ******************************************************************/

var SB_LONDRES = [
  { xtb: "EIMI.UK", google: "LON:EIMI" }
];

/* ---------- funciones que ejecutas tú ---------- */

// Deja el envío automático funcionando (cada 5 minutos).
function sbConfigurar() {
  sbDetener();
  ScriptApp.newTrigger("sbEnviarLondres").timeBased().everyMinutes(5).create();
  Logger.log("Listo: el precio de Londres se enviará a Supabase cada 5 minutos con la bolsa abierta.");
}

// Detiene solo este envío (no toca otros activadores del proyecto).
function sbDetener() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sbEnviarLondres") ScriptApp.deleteTrigger(t);
  });
}

// Envía el precio ahora mismo, aunque Londres esté cerrada, y muestra la respuesta.
function sbProbar() {
  var r = sbEnviar_(true);
  Logger.log(r.length ? r.join("\n") : "No hay precios en la hoja todavía. Ábrela y espera a que las celdas dejen de decir Loading…");
}

/* ---------- automático ---------- */

function sbEnviarLondres() {
  if (!sbLondresAbierta_()) return;
  sbEnviar_(false);
}

function sbEnviar_(forzar) {
  var P = PropertiesService.getScriptProperties();
  var url = String(P.getProperty("CARTERA_URL") || "").replace(/\/+$/, ""), clave = P.getProperty("CLAVE_CARTERA");
  if (!url || !clave) throw new Error("Faltan las propiedades CARTERA_URL y CLAVE_CARTERA (Configuración del proyecto → Propiedades del script).");
  var sh = sbHoja_().getSheets()[0];
  sbFormulas_(sh); SpreadsheetApp.flush(); Utilities.sleep(3000);
  var filas = sh.getRange(2, 1, SB_LONDRES.length, 6).getDisplayValues(), salida = [];
  filas.forEach(function (c) {
    var precio = parseFloat(String(c[2]).replace(/,/g, "")), cambio = parseFloat(String(c[3]).replace(/,/g, ""));
    if (!isFinite(precio) || !isFinite(cambio)) { salida.push(c[0] + ": sin precio todavía (" + c[2] + ")"); return; }
    var r = UrlFetchApp.fetch(url + "/functions/v1/cartera?tarea=londres", {
      method: "post", contentType: "application/json", muteHttpExceptions: true,
      headers: { "x-clave-cartera": clave },
      payload: JSON.stringify({ xtb: c[0], precio: precio, cambio_pct: cambio, moneda: c[4], hora_precio: c[5] })
    });
    var txt = c[0] + " " + precio + " (" + cambio + "%): " + (r.getResponseCode() === 200 ? "ok" : "error " + r.getResponseCode() + " " + r.getContentText());
    salida.push(txt);
    if (r.getResponseCode() !== 200) Logger.log(txt);
  });
  return salida;
}

// Londres abierta (08:00–16:30, hora de Londres), con 10 minutos extra para el precio de cierre.
function sbLondresAbierta_() {
  var n = new Date(), dia = +Utilities.formatDate(n, "Europe/London", "u");
  var min = (+Utilities.formatDate(n, "Europe/London", "H")) * 60 + (+Utilities.formatDate(n, "Europe/London", "m"));
  return dia <= 5 && min >= 8 * 60 && min < 16 * 60 + 40;
}

// Usa tu hoja de precios de siempre (la que creó el script antiguo) o crea una nueva.
function sbHoja_() {
  var P = PropertiesService.getScriptProperties(), id = P.getProperty("hoja");
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) {} }
  var ss = SpreadsheetApp.create("Precios de mis ETF (XTB)");
  ss.setSpreadsheetLocale("en_US");
  ss.setSpreadsheetTimeZone("America/Santiago");
  ss.setRecalculationInterval(SpreadsheetApp.RecalculationInterval.MINUTE);
  var sh = ss.getSheets()[0]; sh.setName("Precios");
  sh.getRange(1, 1, 1, 6).setValues([["XTB", "Google", "Precio", "Cambio %", "Moneda", "Hora del precio (Chile)"]]);
  P.setProperty("hoja", ss.getId());
  return ss;
}

// Reescribe las fórmulas: obliga a Google a traer el precio más reciente.
function sbFormulas_(sh) {
  var filas = SB_LONDRES.map(function (e, i) {
    var r = i + 2;
    return [e.xtb, e.google, '=GOOGLEFINANCE(B' + r + ',"price")', '=GOOGLEFINANCE(B' + r + ',"changepct")', '=GOOGLEFINANCE(B' + r + ',"currency")', '=TEXT(GOOGLEFINANCE(B' + r + ',"tradetime"),"yyyy-mm-dd hh:mm")'];
  });
  sh.getRange(2, 1, filas.length, 6).setValues(filas);
}

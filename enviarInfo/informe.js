/*
 * INFORME DIARIO DE EP PETROECUADOR (escaneado)
 * Entiende las hojas CMP-011 (transferencias), CMP-012 (existencias) y CMP-014
 * (ingresos y egresos) y saca los valores del registro.
 * El informe del día D llena los movimientos de D y el stock inicial de D+1.
 * Un valor queda "ok" solo si se pudo comprobar contra otro dato del mismo informe.
 */
(() => {
  "use strict";

  const limpio = (t) => t.replace(/[^\dA-Za-z.,-]/g, "").replace(/^[.,]+|[.,-]+$/g, "");

  /** Entero con miles: "217.840" → 217840. Tolera letras que el lector confunde con dígitos. */
  function entero(t) {
    let s = limpio(t);
    if (!/\d/.test(s) && !/^[oO]$/.test(s)) return null;
    s = s.replace(/[oOQ]/g, "0").replace(/[lI]/g, "1");
    if (!/^-?(\d{1,3}([.,]\d{3})+|\d{1,4})$/.test(s)) return null;
    return Number(s.replace(/[.,]/g, ""));
  }

  const nums = (l) => l.palabras.map((p) => ({ n: entero(p.t), der: p.x + p.w, caja: p })).filter((x) => x.n !== null);
  const suma = (a) => a.reduce((s, x) => s + x, 0);

  function tipoHoja(texto) {
    const t = texto.toUpperCase();
    if (/TRANSFERENCIAS\s*TERR|T\s?R\s?A\s?N\s?S\s?F\s?E\s?R\s?E\s?N\s?C\s?I\s?A\s?S\s+T|CMP.?011/.test(t)) return "transferencias";
    if (/EXISTENCIAS\s+DIARIAS|CMP.?012/.test(t)) return "existencias";
    if (/REPORTE\s+MENSUAL|CMP.?014/.test(t)) return "movimiento";
    if (/MEDTRA|MOVIMIENTO\s+DIARIO|CMP.?004/.test(t)) return "otra";
    return "";
  }

  function fechasEn(texto) {
    return Array.from(texto.matchAll(/(?<!\d)(20\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/g), (m) => m[1] + "-" + m[2] + "-" + m[3]);
  }

  function siguiente(ymd) {
    const d = new Date(ymd + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  /** CMP-014: ingresos (medidores, 60 °F, aforado) y egresos (aforado, medidores, 60 °F). */
  function leerMovimiento(hoja) {
    const texto = hoja.lineas.map((l) => l.texto).join("\n");
    const m = texto.toUpperCase().match(/PRODUCTO\W+(ET|DP|EP|PM)\b/);
    const prod = m ? m[1] : /ETANOL/i.test(texto) ? "ET" : /DIESEL/i.test(texto) ? "DP" : /PREMEZ/i.test(texto) ? "PM" : /ECO/i.test(texto) ? "EP" : "";
    const iTot = hoja.lineas.findIndex((l) => /TOTALE/i.test(l.texto));
    if (!prod || iTot < 0) return null;
    const lt = hoja.lineas[iTot], base = lt.palabras[0].x;
    // Borde derecho de cada columna, en % del ancho, contado desde la palabra TOTALES.
    const COL = [19.5, 27.3, 35, 60.7, 68.6, 76.4];
    const ubicar = (l) => {
      const out = {};
      nums(l).forEach((x) => { const i = COL.findIndex((c) => Math.abs(x.der - base - c) < 2.6); if (i >= 0) out[i] = x; });
      return out;
    };
    const tot = ubicar(lt);
    const detalle = hoja.lineas.slice(0, iTot).filter((l) => /20\d{6}/.test(l.texto) && !/PERIODO/i.test(l.texto)).map(ubicar);
    const cols = COL.map((_, i) => {
      const d = detalle.filter((r) => r[i]).map((r) => r[i].n);
      if (!tot[i]) return d.length === 1 ? { n: d[0], ok: false, caja: detalle.find((r) => r[i])[i].caja } : null;
      return { n: tot[i].n, ok: d.length > 0 && suma(d) === tot[i].n, caja: tot[i].caja };
    });
    return { prod, cols };
  }

  /** CMP-011: volumen a 60 °F recibido, por producto y terminal de origen. */
  function leerTransferencias(hojas) {
    const grupos = [], totales = {};
    let filas = [];
    hojas.forEach((h) => h.lineas.forEach((l) => {
      const t = l.texto.toUpperCase();
      const miles = nums(l).filter((x) => /[.,]\d{3}\D*$/.test(x.caja.t) || x.n >= 1000);
      if (/TOTA/.test(t)) {
        const prod = /PM\b|PREMEZ/.test(t) ? "PM" : "DP";
        const v = nums(l).filter((x) => x.n >= 1000);
        if (v.length < 3) { if (/SUB/.test(t)) filas = []; return; }
        const rec = { n: v[2].n, caja: v[2].caja, pag: h.pag };
        if (/SUB|5UB/.test(t)) {
          const votos = {};
          filas.forEach((f) => { votos[f.cod] = (votos[f.cod] || 0) + 1; });
          const cod = Object.keys(votos).sort((a, b) => votos[b] - votos[a])[0] || "";
          grupos.push({ prod, cod, rec, okFilas: filas.length > 0 && suma(filas.map((f) => f.n)) === rec.n });
          filas = [];
        } else totales[prod] = rec.n;
        return;
      }
      const i = l.palabras.findIndex((p) => /^(CU|LT|PT|LI)$/.test(limpio(p.t).toUpperCase()));
      if (i < 0 || !/20\d{6}/.test(t)) return;
      const corte = l.palabras[i].x;
      const v = miles.filter((x) => x.caja.x > corte && x.n >= 1000);
      filas.push({ cod: limpio(l.palabras[i].t).toUpperCase(), n: v.length >= 3 ? v[2].n : NaN });
    }));
    return { grupos, totales };
  }

  /** CMP-012: totales operativos y el último stock de cada tanque. */
  function leerExistencias(hoja) {
    const L = hoja.lineas;
    const texto = L.map((l) => l.texto).join("\n");
    const etanol = /ETANOL/i.test(texto);
    const op = L.find((l) => /VOLUMEN\s+OPERATIVO/i.test(l.texto));
    const total = L.find((l) => /(STOCK|VOL\S*)\s+TOTAL\s+A/i.test(l.texto));
    const res = { etanol, fecha: fechasEn(texto)[0] || "", op: op ? nums(op).filter((x) => x.caja.x > 18) : [], total: total ? nums(total).filter((x) => x.caja.x > 18) : [] };
    const pie = L.slice(op ? L.indexOf(op) + 1 : 0);
    const tras = (sigla) => {
      for (const l of pie) {
        const i = l.palabras.findIndex((p) => limpio(p.t).toUpperCase() === sigla);
        if (i < 0) continue;
        const x = nums({ palabras: l.palabras.slice(i + 1, i + 3) })[0];
        if (x) return x;
      }
      return null;
    };
    res.stock = etanol ? { ET: tras("ET") } : { DP: tras("DP"), PM: tras("PM") };
    return res;
  }

  /** Dos tanques cuyo volumen operativo suma el total impreso; devuelve su volumen total. */
  function parejaTanques(ex, objetivo) {
    const n = ex.op.length;
    if (!objetivo || n < 2) return null;
    for (let i = n - 2; i >= 0; i--) {
      if (ex.op[i].n + ex.op[n - 1].n !== objetivo) continue;
      const par = [ex.op[i], ex.op[n - 1]].map((o) => ex.total.find((t) => Math.abs(t.der - o.der) < 2));
      return par[0] && par[1] ? par : null;
    }
    return null;
  }

  /** hojas: [{ pag, tipo, lineas: [{ texto, palabras: [{ t, x, y, w, h }] }] }] → { fecha, valores } */
  function interpretar(hojas, fondos) {
    const votos = {};
    hojas.forEach((h) => { if (h.tipo !== "existencias") h.lineas.forEach((l) => fechasEn(l.texto).forEach((f) => { votos[f] = (votos[f] || 0) + 1; })); });
    const orden = Object.keys(votos).sort((a, b) => votos[b] - votos[a]);
    if (!orden.length) return null;
    const fecha = orden[0], manana = siguiente(fecha);
    const avisos = [], valores = [];
    if (orden.some((f) => f !== fecha && votos[f] > 2)) avisos.push("El informe parece traer más de un día. Revise la fecha de cada valor.");
    const pon = (f, seccion, campo, v, pag, ok, parte) => valores.push({ fecha: f, seccion, campo, parte, valor: v.n, caja: v.caja, pag, ok: !!ok });

    const mov = {};
    hojas.filter((h) => h.tipo === "movimiento").forEach((h) => {
      const m = leerMovimiento(h);
      if (m) mov[m.prod] = Object.assign(m, { pag: h.pag });
    });
    const MAPA = {
      ET: ["B", "C", null, "E", "F", null], DP: ["I", null, "K", "L", "M", "O"],
      EP: ["Q", null, null, null, "U", "V"], PM: ["X", null, "Z", "AA", "AB", null]
    };
    Object.keys(MAPA).forEach((p) => MAPA[p].forEach((campo, i) => {
      const v = campo && mov[p] && mov[p].cols[i];
      if (v) pon(fecha, "ingresos", campo, v, mov[p].pag, v.ok);
    }));

    const tr = leerTransferencias(hojas.filter((h) => h.tipo === "transferencias"));
    const REC = { DP: { PT: "L", LT: "M", LI: "N", CU: "O" }, PM: { PT: "Q", LT: "R", LI: "S", CU: "T" } };
    ["DP", "PM"].forEach((p) => {
      const g = tr.grupos.filter((x) => x.prod === p);
      if (!g.length) return;
      const total = suma(g.map((x) => x.rec.n));
      const m60 = mov[p] && mov[p].cols[1] && mov[p].cols[1].n;
      const cuadra = total === tr.totales[p] || total === m60;
      if (!cuadra) avisos.push("Las recepciones de " + (p === "DP" ? "diésel" : "premezcla") + " no suman el total del informe: revise esas casillas.");
      const porCampo = {};
      g.forEach((x) => {
        const campo = REC[p][x.cod];
        if (!campo) { avisos.push("No se reconoció el terminal de una recepción de " + x.rec.n + " gal (página " + x.rec.pag + ")."); return; }
        const a = porCampo[campo];
        if (a) { a.n += x.rec.n; a.ok = a.ok && (x.okFilas || cuadra); }
        else porCampo[campo] = { n: x.rec.n, caja: x.rec.caja, pag: x.rec.pag, ok: x.okFilas || cuadra };
      });
      Object.entries(porCampo).forEach(([c, v]) => pon(fecha, "existencias", c, v, v.pag, v.ok));
    });

    const ex = hojas.filter((h) => h.tipo === "existencias").map((h) => Object.assign(leerExistencias(h), { pag: h.pag }));
    const eta = ex.filter((e) => e.etanol).pop();
    const comb = ex.filter((e) => !e.etanol && e.fecha === manana)[0];
    if (comb) {
      const { DP, PM } = comb.stock;
      const o = comb.op.map((x) => x.n);
      if (DP) pon(manana, "existencias", "B", DP, comb.pag, o.length > 2 && o[0] + o[1] === DP.n);
      const par = PM && parejaTanques(comb, PM.n);
      const okC = par && par[0].n + par[1].n === PM.n + ((fondos && fondos.premezcla) || 6540);
      if (PM) pon(manana, "existencias", "D", PM, comb.pag, !!par);
      if (par) par.forEach((v, i) => pon(manana, "ecopais", "C", v, comb.pag, okC, i));
    } else avisos.push("No se encontró la hoja de existencias del día siguiente (diésel y premezcla).");
    if (eta) {
      const ET = eta.stock.ET, par = ET && parejaTanques(eta, ET.n);
      const okG = par && par[0].n + par[1].n === ET.n + ((fondos && fondos.etanol) || 150);
      if (ET) pon(manana, "existencias", "F", ET, eta.pag, !!par);
      if (par) par.forEach((v, i) => pon(manana, "ecopais", "G", v, eta.pag, okG, i));
    } else avisos.push("No se encontró la hoja de existencias de etanol.");
    // Lo que el informe siempre trae y no se pudo leer.
    const faltan = [];
    const falta = (f, seccion, campo, parte) => {
      if (!valores.some((v) => v.fecha === f && v.seccion === seccion && v.campo === campo && v.parte === parte)) faltan.push({ fecha: f, seccion, campo, parte });
    };
    Object.values(MAPA).forEach((cs) => cs.forEach((c) => c && falta(fecha, "ingresos", c)));
    ["B", "D", "F"].forEach((c) => falta(manana, "existencias", c));
    ["C", "G"].forEach((c) => [0, 1].forEach((i) => falta(manana, "ecopais", c, i)));
    ["DP", "PM"].forEach((p) => {
      if (!tr.grupos.some((g) => g.prod === p)) avisos.push("No se leyeron las recepciones de " + (p === "DP" ? "diésel" : "premezcla") + ". Si hubo, escríbalas en su pestaña.");
    });
    if (faltan.length) avisos.push(faltan.length + " casilla(s) no se pudieron leer: salen vacías para que las escriba.");
    return { fecha, manana, valores, avisos, faltan };
  }

  const api = { tipoHoja, interpretar, entero };
  if (typeof module !== "undefined") module.exports = api; else window.INFORME = api;
})();

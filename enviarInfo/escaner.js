/*
 * DOCUMENTO ESCANEADO
 * Lee un PDF o una foto dentro del navegador (el archivo no se envía a ningún lado),
 * marca los números que encuentra y los pasa a la casilla elegida del registro.
 * Las librerías (pdf.js y tesseract.js) están en vendor/ y se cargan al primer uso.
 */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const base = new URL("./vendor/", document.currentScript.src).href;
  const LADO_MAX = 2600; // píxeles del lado mayor al leer la página
  const NUMERO = /-?\d(?:[\d.,]*\d)?/g;

  let doc = null;       // { paginas, dibujar(n, giro) }
  let pagina = 1, giro = 0, zoom = 1, turno = 0;
  let destino = null;   // casilla donde se pondrá el número
  let lector = null, pdfjs = null;
  let informe = null;   // informe de EP Petroecuador que se está leyendo o revisando

  /* ---------------- librerías ---------------- */

  function cargarScript(src) {
    return new Promise((ok, mal) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = ok;
      s.onerror = () => { s.remove(); mal(new Error("No se pudo cargar el lector. Revise la conexión.")); };
      document.head.appendChild(s);
    });
  }

  async function obtenerPdfjs() {
    if (!pdfjs) {
      pdfjs = await import(base + "pdfjs/pdf.min.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = base + "pdfjs/pdf.worker.min.mjs";
    }
    return pdfjs;
  }

  async function crearLector() {
    if (!window.Tesseract) await cargarScript(base + "tesseract/tesseract.min.js");
    const w = await window.Tesseract.createWorker("spa", 1, {
      workerPath: base + "tesseract/worker.min.js",
      corePath: base + "tesseract",
      langPath: base + "tesseract",
      logger: (m) => { if (m.status === "recognizing text" && !informe) estado("Leyendo números… " + Math.round(m.progress * 100) + " %"); }
    });
    return w;
  }

  function obtenerLector() {
    if (!lector) lector = crearLector().catch((e) => { lector = null; throw e; });
    return lector;
  }

  /* ---------------- números ---------------- */

  /** "223.245,50" → 223245.5 · "84.027" → 84027 · "35.6" → 35.6 · "0.988" → 0.988 */
  function aNumero(texto) {
    let t = texto.replace(/[.,]+$/, "");
    const p = t.lastIndexOf("."), c = t.lastIndexOf(",");
    if (p >= 0 && c >= 0) {
      const dec = p > c ? "." : ",";
      t = t.split(dec === "." ? "," : ".").join("").replace(dec, ".");
    } else if (p >= 0 || c >= 0) {
      const s = p >= 0 ? "." : ",";
      const miles = new RegExp("^-?[1-9]\\d{0,2}(\\" + s + "\\d{3})+$").test(t);
      t = miles ? t.split(s).join("") : t.replace(s, ".");
    }
    const n = Number(t);
    return isFinite(n) ? n : null;
  }

  /** Separa los números de un texto y calcula la caja de cada uno (en % de la página). */
  function numerosEn(texto, caja, dudoso) {
    const out = [];
    for (const m of texto.matchAll(NUMERO)) {
      const n = aNumero(m[0]);
      if (n === null) continue;
      const w = caja.w / texto.length;
      out.push({ n, x: caja.x + w * m.index, y: caja.y, w: w * m[0].length, h: caja.h, dudoso });
    }
    return out;
  }

  /* ---------------- documento ---------------- */

  function lienzo(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.round(w);
    c.height = Math.round(h);
    return c;
  }

  async function abrirPdf(archivo) {
    const lib = await obtenerPdfjs();
    const pdf = await lib.getDocument({
      data: new Uint8Array(await archivo.arrayBuffer()),
      wasmUrl: base + "pdfjs/wasm/", standardFontDataUrl: base + "pdfjs/standard_fonts/", isEvalSupported: false
    }).promise;
    return {
      paginas: pdf.numPages,
      cerrar: () => pdf.loadingTask.destroy(),
      async dibujar(n, g) {
        const pag = await pdf.getPage(n);
        const rot = (pag.rotate + g) % 360;
        const v1 = pag.getViewport({ scale: 1, rotation: rot });
        const v = pag.getViewport({ scale: LADO_MAX / Math.max(v1.width, v1.height), rotation: rot });
        const canvas = lienzo(v.width, v.height);
        await pag.render({ canvas, canvasContext: canvas.getContext("2d"), viewport: v }).promise;
        // Si el PDF trae texto propio se usa ese: es exacto.
        const cajas = [];
        for (const it of (await pag.getTextContent()).items) {
          if (!it.str || !/\d/.test(it.str)) continue;
          const [a, b, , , e, f] = it.transform;
          const largo = Math.hypot(a, b) || 1, alto = it.height || largo;
          const ux = a / largo, uy = b / largo;
          const p = v.convertToViewportPoint(e, f);
          const q = v.convertToViewportPoint(e + ux * it.width - uy * alto, f + uy * it.width + ux * alto);
          cajas.push(...numerosEn(it.str, {
            x: Math.min(p[0], q[0]) / v.width * 100, y: Math.min(p[1], q[1]) / v.height * 100,
            w: Math.abs(q[0] - p[0]) / v.width * 100, h: Math.abs(q[1] - p[1]) / v.height * 100
          }, false));
        }
        return { canvas, cajas };
      }
    };
  }

  async function abrirImagen(archivo) {
    let img;
    try { img = await createImageBitmap(archivo); }
    catch (e) { throw new Error("No se pudo abrir la imagen. Use JPG, PNG o PDF."); }
    return {
      paginas: 1,
      cerrar: () => img.close(),
      async dibujar(n, g) {
        const k = Math.min(2, LADO_MAX / Math.max(img.width, img.height));
        const w = img.width * k, h = img.height * k, girada = g % 180 !== 0;
        const canvas = lienzo(girada ? h : w, girada ? w : h);
        const ctx = canvas.getContext("2d");
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(g * Math.PI / 180);
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        return { canvas, cajas: [] };
      }
    };
  }

  /** Borra guiones y signos "=" (manchas muy planas): las filas de rayas tapan la fila de al lado. */
  function quitarRayas(tinta, w, h) {
    const alto = Math.max(6, Math.round(Math.max(w, h) / 380)), visto = new Uint8Array(w * h), pila = [];
    for (let i = 0; i < tinta.length; i++) {
      if (!tinta[i] || visto[i]) continue;
      let x0 = w, x1 = 0, y0 = h, y1 = 0;
      const mancha = [];
      visto[i] = 1;
      pila.push(i);
      while (pila.length) {
        const k = pila.pop(), x = k % w, y = (k - x) / w;
        mancha.push(k);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, n = ny * w + nx;
          if (nx >= 0 && nx < w && ny >= 0 && ny < h && tinta[n] && !visto[n]) { visto[n] = 1; pila.push(n); }
        }
      }
      if (y1 - y0 < alto && x1 - x0 >= 2.2 * (y1 - y0 + 1) && x1 - x0 > alto) mancha.forEach((k) => { tinta[k] = 0; });
    }
  }

  /** Copia en blanco y negro sin las líneas de las tablas, que confunden al lector. */
  function limpiar(canvas) {
    const w = canvas.width, h = canvas.height;
    const px = canvas.getContext("2d").getImageData(0, 0, w, h).data;
    const gris = new Uint8Array(w * h);
    for (let i = 0; i < gris.length; i++) gris[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
    // Umbral según el brillo de alrededor: tolera sombras y papel gris.
    const suma = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let fila = 0;
      for (let x = 0; x < w; x++) {
        fila += gris[y * w + x];
        suma[(y + 1) * (w + 1) + x + 1] = suma[y * (w + 1) + x + 1] + fila;
      }
    }
    const r = Math.round(Math.max(w, h) / 80), tinta = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const media = (suma[y1 * (w + 1) + x1] - suma[y0 * (w + 1) + x1] - suma[y1 * (w + 1) + x0] + suma[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        if (gris[y * w + x] < media * 0.86) tinta[y * w + x] = 1;
      }
    }
    quitarRayas(tinta, w, h);
    // Líneas: tramos rectos mucho más largos que un trazo de letra (algo torcidas también).
    const borrar = new Uint8Array(w * h), minimo = Math.round(Math.max(w, h) / 30);
    const tramos = (n, m, en) => {
      for (let a = 0; a < n; a++) {
        let ini = -1;
        for (let b = 0; b <= m; b++) {
          if (b < m && tinta[en(a, b)]) { if (ini < 0) ini = b; continue; }
          if (ini >= 0 && b - ini >= minimo) for (let k = ini; k < b; k++) borrar[en(a, k)] = 1;
          ini = -1;
        }
      }
    };
    tramos(h, w, (y, x) => y * w + x);
    tramos(w, h, (x, y) => y * w + x);
    const out = lienzo(w, h), ctx = out.getContext("2d"), img = ctx.createImageData(w, h);
    for (let i = 0; i < tinta.length; i++) {
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = tinta[i] && !borrar[i] ? 0 : 255;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return out;
  }

  /** Lee la imagen y devuelve sus líneas; cada palabra con su caja en % de la página. */
  async function leerLineas(canvas, modo) {
    const w = await obtenerLector();
    await w.setParameters({ tessedit_pageseg_mode: modo });
    const r = await w.recognize(limpiar(canvas), {}, { text: false, blocks: true });
    const lineas = [];
    (r.data.blocks || []).forEach((b) => b.paragraphs.forEach((p) => p.lines.forEach((l) => lineas.push({
      texto: l.text.trim(),
      palabras: l.words.map((x) => ({
        t: x.text, conf: x.confidence,
        x: x.bbox.x0 / canvas.width * 100, y: x.bbox.y0 / canvas.height * 100,
        w: (x.bbox.x1 - x.bbox.x0) / canvas.width * 100, h: (x.bbox.y1 - x.bbox.y0) / canvas.height * 100
      }))
    }))));
    return lineas;
  }

  function cajasDe(lineas) {
    const cajas = [];
    lineas.forEach((l) => l.palabras.forEach((x) => {
      if (/\d/.test(x.t)) cajas.push(...numerosEn(x.t, x, x.conf < 80 || /[^\d.,\-+%°()$:/]/.test(x.t)));
    }));
    return cajas;
  }

  /** ¿El texto va de lado? Compara cuánto varía la tinta entre filas y entre columnas. */
  function textoDeLado(canvas) {
    const k = 700 / Math.max(canvas.width, canvas.height), c = lienzo(canvas.width * k, canvas.height * k);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(limpiar(canvas), 0, 0, c.width, c.height); // sin rayas ni bordes
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const filas = new Float64Array(c.height), cols = new Float64Array(c.width);
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const v = 255 - px[(y * c.width + x) * 4]; filas[y] += v / c.width; cols[x] += v / c.height; }
    const cambio = (a) => { let s = 0; for (let i = 1; i < a.length; i++) s += (a[i] - a[i - 1]) ** 2; return s / a.length; };
    return cambio(cols) > cambio(filas);
  }

  function encabezado(canvas) {
    const c = lienzo(canvas.width, canvas.height * 0.27);
    c.getContext("2d").drawImage(canvas, 0, 0);
    return c;
  }

  const textoDe = (lineas) => lineas.map((l) => l.texto).join("\n");

  /* ---------------- pantalla ---------------- */

  function estado(texto, error) {
    $("escEstado").textContent = texto;
    $("escEstado").classList.toggle("bad-text", !!error);
  }

  async function mostrarPagina() {
    if (informe && informe.items) {
      const n = pagina;
      pagina = 0;
      await verEnDocumento({ pag: n, caja: { x: 0, y: 0, w: 0, h: 0 } });
      $("escHoja").querySelectorAll(".esc-marca").forEach((m) => m.remove());
      return;
    }
    const mio = ++turno;
    const hoja = $("escHoja");
    $("escPagina").textContent = "Página " + pagina + " de " + doc.paginas;
    $("escAnterior").disabled = pagina <= 1;
    $("escSiguiente").disabled = pagina >= doc.paginas;
    hoja.innerHTML = "";
    estado("Abriendo la página…");
    try {
      const { canvas, cajas } = await doc.dibujar(pagina, giro);
      if (mio !== turno) return;
      hoja.appendChild(canvas);
      const propio = cajas.length > 0;
      if (!propio) estado("Preparando el lector… la primera vez tarda un poco.");
      const lista = propio ? cajas : cajasDe(await leerLineas(canvas, "3"));
      if (mio !== turno) return;
      lista.forEach((c) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "esc-num" + (c.dudoso ? " dudoso" : "");
        b.dataset.n = c.n;
        b.title = "Leído: " + c.n + (c.dudoso ? " (dudoso, revise)" : "");
        b.setAttribute("aria-label", b.title);
        Object.assign(b.style, { left: c.x + "%", top: c.y + "%", width: c.w + "%", height: c.h + "%" });
        hoja.appendChild(b);
      });
      estado(lista.length
        ? lista.length + " números encontrados. Toque una casilla abajo y luego el número en el documento."
        : "No se encontraron números. Puede girar la página o escribir los datos mirando el documento.");
    } catch (e) {
      if (mio === turno) estado("No se pudo leer: " + e.message, true);
    }
  }

  function ajustarZoom(z) {
    zoom = Math.min(4, Math.max(1, z));
    $("escHoja").style.width = zoom * 100 + "%";
  }

  async function abrir(archivo) {
    quitar();
    const mio = ++turno;
    $("escPanel").classList.remove("hidden");
    $("escNombre").textContent = archivo.name;
    estado("Abriendo el documento…");
    try {
      const nuevo = await (/pdf$/i.test(archivo.type) || /\.pdf$/i.test(archivo.name) ? abrirPdf(archivo) : abrirImagen(archivo));
      if (mio !== turno) { nuevo.cerrar(); return; }
      doc = nuevo;
      if (await leerInforme(mio) || mio !== turno) return;
      await mostrarPagina();
    } catch (e) {
      if (mio === turno) estado("No se pudo abrir: " + (e.name === "PasswordException" ? "el PDF tiene contraseña." : e.message), true);
    }
  }

  function quitar() {
    turno++;
    if (doc) doc.cerrar();
    doc = null;
    cerrarInforme();
    pagina = 1;
    giro = 0;
    ajustarZoom(1);
    $("escHoja").innerHTML = "";
    delete $("escHoja").dataset.lista;
    $("escPanel").classList.add("hidden");
    marcarDestino(null);
  }

  /* ---------------- informe de EP Petroecuador ---------------- */

  const FISC = window.APP_FISC, INF = window.INFORME;
  const escH = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const fechaCorta = (f) => f.split("-").reverse().join("/");

  function cerrarInforme() {
    informe = null;
    $("escInforme").innerHTML = "";
    $("escPanel").classList.remove("informe");
    ["regTabs", "regContent"].forEach((id) => $(id).classList.remove("hidden"));
  }

  /** Si el documento es el informe diario, lo lee completo y muestra la revisión. */
  async function leerInforme(mio) {
    const vigente = () => mio === turno;
    const cancelable = () => { if (!vigente()) throw new Error("cancelado"); };
    try {
      informe = { leyendo: true };
      estado("Preparando el lector… la primera vez tarda un poco.");
      let { canvas, cajas } = await doc.dibujar(1, 0);
      cancelable();
      if (cajas.length) { informe = null; return false; }
      $("escHoja").innerHTML = "";
      $("escHoja").appendChild(canvas);
      // El informe viene apaisado dentro de una hoja vertical: se prueba primero así.
      const deLado = textoDeLado(canvas), giros = canvas.height > canvas.width ? [270, 0, 90] : [0, 180];
      let bueno = -1;
      for (const g of giros) {
        canvas = (await doc.dibujar(1, g)).canvas;
        const t = textoDe(await leerLineas(encabezado(canvas), "6"));
        cancelable();
        if (INF.tipoHoja(t)) { bueno = g; break; }
      }
      if (bueno < 0) { informe = null; giro = deLado ? 270 : 0; return false; }
      giro = bueno;
      const hojas = [];
      for (let n = 1; n <= doc.paginas; n++) {
        estado("Leyendo el informe… página " + n + " de " + doc.paginas);
        canvas = (await doc.dibujar(n, giro)).canvas;
        cancelable();
        $("escHoja").innerHTML = "";
        $("escHoja").appendChild(canvas);
        $("escPagina").textContent = "Página " + n + " de " + doc.paginas;
        const cab = textoDe(await leerLineas(encabezado(canvas), "6"));
        cancelable();
        const tipo = INF.tipoHoja(cab);
        if (!tipo || tipo === "otra") continue;
        // De las existencias de diésel y premezcla solo sirve la del día siguiente.
        const f = (cab.match(/PROCESO\D{0,6}(20\d{6})/i) || [])[1];
        if (tipo === "existencias" && !/ETANOL/i.test(cab)) {
          const previas = hojas.filter((h) => h.tipo !== "existencias").map((h) => textoDe(h.lineas)).join("\n").match(/20\d{6}/g) || [];
          if (f && previas.includes(f)) continue;
        }
        const lineas = await leerLineas(canvas, "6");
        cancelable();
        hojas.push({ pag: n, tipo, lineas });
      }
      const r = INF.interpretar(hojas, FISC.fondos());
      if (!r || !r.valores.length) { informe = null; return false; }
      await FISC.preparar(r.fecha);
      cancelable();
      informe = r;
      pintarInforme();
      return true;
    } catch (e) {
      if (!vigente()) return true;
      informe = null;
      throw e;
    }
  }

  // Lo que el informe no trae impreso: se deja la casilla para escribirlo.
  const A_MANO = (r) => [
    { fecha: r.manana, seccion: "existencias", campo: "H" }, { fecha: r.manana, seccion: "existencias", campo: "J" },
    { fecha: r.fecha, seccion: "ecopais", campo: "O" }
  ];

  function pintarInforme() {
    const r = informe;
    const items = r.valores.concat(r.faltan.map((x) => Object.assign({ mano: true, falta: true, valor: "" }, x)), A_MANO(r).map((x) => Object.assign({ mano: true, valor: "" }, x)));
    r.items = items;
    const bloque = (titulo, fecha) => {
      const sin = !FISC.registro(fecha, "existencias");
      const grupos = [];
      items.forEach((it, i) => {
        if (it.fecha !== fecha) return;
        const c = FISC.campo(it.seccion, it.campo);
        if (!c) return;
        let g = grupos.find((x) => x.n === c.grupo);
        if (!g) grupos.push(g = { n: c.grupo, h: "" });
        const reg = FISC.registro(fecha, it.seccion) || {};
        let prev = reg[it.campo];
        if (it.parte !== undefined) prev = Array.isArray(prev) ? prev[it.parte] : "";
        it.prev = prev === "" || prev == null ? "" : Number(prev);
        const nota = it.falta ? "⚠ No se pudo leer: escríbalo" : it.mano ? "No viene impreso: escríbalo" : it.ok ? "✓ Comprobado" : "⚠ Revise con el documento";
        g.h += `<label class="field"><span>${escH(c.etiqueta)}${it.parte === undefined ? "" : " · tanque " + (it.parte + 1)}</span>
          <input type="number" step="any" inputmode="decimal" data-item="${i}" class="${it.falta ? "inf-duda" : it.mano ? "" : it.ok ? "inf-ok" : "inf-duda"}" value="${escH(it.valor)}" ${sin ? "disabled" : ""}>
          <small>${nota}${it.prev !== "" && it.prev !== it.valor ? " · Guardado: <strong>" + escH(it.prev) + "</strong>" : ""}</small></label>`;
      });
      return `<h3>${titulo} · ${fechaCorta(fecha)}</h3>${sin ? '<div class="notice">Ese día todavía no está disponible en el Google Sheet: no se guardará.</div>' : ""}
        ${grupos.map((g) => `<fieldset class="group"><legend>${escH(g.n)}</legend><div class="group-grid">${g.h}</div></fieldset>`).join("")}`;
    };
    const dudas = r.valores.filter((v) => !v.ok).length;
    $("escInforme").innerHTML = `
      ${r.avisos.map((a) => `<div class="notice">⚠️ ${escH(a)}</div>`).join("")}
      ${bloque("Movimientos", r.fecha)}
      ${bloque("Stock inicial", r.manana)}
      <div class="form-actions">
        <button id="infGuardar" class="button button-primary" type="button">Guardar todo</button>
        <button id="infCancelar" class="button button-outline" type="button">Cancelar</button>
      </div>`;
    $("escPanel").classList.add("informe");
    ["regTabs", "regContent"].forEach((id) => $(id).classList.add("hidden"));
    estado("Informe del " + fechaCorta(r.fecha) + ": " + r.valores.length + " valores leídos, " + (dudas ? dudas + " por revisar." : "todos comprobados.") + " Toque una casilla para verla en el documento.");
    const primero = r.valores.find((v) => !v.ok) || r.valores[0];
    verEnDocumento(primero);
  }

  async function verEnDocumento(it) {
    if (!it || !it.caja || !doc) return;
    const mio = ++turno, hoja = $("escHoja");
    if (pagina !== it.pag || hoja.dataset.lista !== String(it.pag)) {
      const { canvas } = await doc.dibujar(it.pag, giro);
      if (mio !== turno) return;
      pagina = it.pag;
      hoja.innerHTML = "";
      hoja.appendChild(canvas);
      hoja.dataset.lista = String(it.pag);
      $("escPagina").textContent = "Página " + pagina + " de " + doc.paginas;
      $("escAnterior").disabled = pagina <= 1;
      $("escSiguiente").disabled = pagina >= doc.paginas;
    }
    hoja.querySelectorAll(".esc-marca").forEach((m) => m.remove());
    if (zoom < 2) ajustarZoom(2);
    const m = document.createElement("div"), c = it.caja;
    m.className = "esc-marca";
    Object.assign(m.style, { left: c.x - 0.4 + "%", top: c.y - 0.5 + "%", width: c.w + 0.8 + "%", height: c.h + 1 + "%" });
    hoja.appendChild(m);
    const visor = hoja.parentElement;
    visor.scrollTo({ left: m.offsetLeft - visor.clientWidth / 2, top: m.offsetTop - visor.clientHeight / 2 });
  }

  async function guardarInforme() {
    const envios = {};
    let cambia = 0, dudas = 0, mal = false;
    $("escInforme").querySelectorAll("input[data-item]").forEach((inp) => {
      if (inp.disabled) return;
      const it = informe.items[inp.dataset.item];
      if (inp.validity.badInput) { mal = true; return; }
      if (inp.value.trim() === "") return;
      const n = Number(inp.value), k = it.fecha + "|" + it.seccion;
      if (!it.ok && !it.mano && n === it.valor) dudas++;
      const e = envios[k] = envios[k] || { fecha: it.fecha, seccion: it.seccion, valores: {}, nuevo: false };
      if (it.prev !== n) { e.nuevo = true; if (it.prev !== "") cambia++; }
      if (it.parte === undefined) { if (it.prev !== n) e.valores[it.campo] = n; }
      else (e.valores[it.campo] = e.valores[it.campo] || []).push(n);
    });
    if (mal) { estado("Hay un número no válido.", true); return; }
    const lista = Object.values(envios).filter((e) => e.nuevo);
    if (!lista.length) { estado("No hay cambios para guardar: todo ya está registrado."); return; }
    const avisos = [];
    if (dudas) avisos.push(dudas + " valor(es) no se pudieron comprobar. ¿Ya los comparó con el documento?");
    if (cambia) avisos.push("Se reemplazarán " + cambia + " valor(es) ya guardados.");
    if (avisos.length && !window.confirm(avisos.join("\n") + "\n\n¿Guardar?")) return;
    const boton = $("infGuardar"), mio = informe;
    boton.disabled = true;
    for (let i = 0; i < lista.length; i++) {
      estado("Guardando… " + (i + 1) + " de " + lista.length);
      const ok = await FISC.guardar(lista[i]);
      if (informe !== mio) return;
      if (!ok) {
        boton.disabled = false;
        estado(i ? "Se guardó una parte. Pulse Guardar todo para reintentar lo que falta." : "No se guardó. Revise el mensaje e intente otra vez.", true);
        // Lo ya enviado queda como guardado para no repetirlo.
        mio.items.forEach((it) => {
          if (!lista.slice(0, i).some((e) => e.fecha === it.fecha && e.seccion === it.seccion)) return;
          const inp = $("escInforme").querySelector(`[data-item="${mio.items.indexOf(it)}"]`);
          if (inp && inp.value !== "") it.prev = Number(inp.value);
        });
        return;
      }
    }
    quitar();
    FISC.terminado("Informe del " + fechaCorta(mio.fecha) + " guardado en el Google Sheet.");
  }

  $("escInforme").addEventListener("focusin", (e) => { if (informe && informe.items && e.target.dataset.item) verEnDocumento(informe.items[e.target.dataset.item]); });
  $("escInforme").addEventListener("click", (e) => {
    if (e.target.id === "infGuardar") guardarInforme();
    if (e.target.id === "infCancelar") quitar();
  });

  /* ---------------- casillas ---------------- */

  const casillas = () => Array.from($("regContent").querySelectorAll('input[data-campo]:not([data-tipo="texto"]), input[data-gal]'));

  function marcarDestino(inp) {
    if (destino) destino.classList.remove("esc-destino");
    destino = inp;
    if (inp && doc) inp.classList.add("esc-destino");
  }

  function poner(n) {
    const lista = casillas();
    if (!destino || !lista.includes(destino)) marcarDestino(lista.find((i) => !i.value) || null);
    if (!destino) { estado("Toque primero la casilla donde va el número."); return; }
    const inp = destino;
    inp.value = inp.dataset.tipo === "suma" && inp.value.trim() ? inp.value.trim() + " + " + n : String(n);
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    const nombre = inp.closest("label").querySelector("span").textContent;
    estado(nombre + " = " + inp.value + ". Compare con el documento antes de guardar.");
    // En las hojas diarias pasa a la siguiente casilla vacía.
    if (inp.dataset.campo && inp.dataset.tipo !== "suma") marcarDestino(lista.slice(lista.indexOf(inp) + 1).find((i) => !i.value) || inp);
  }

  $("escArchivo").addEventListener("change", (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) abrir(f);
  });
  $("escHoja").addEventListener("click", (e) => { const b = e.target.closest(".esc-num"); if (b) poner(Number(b.dataset.n)); });
  $("regContent").addEventListener("focusin", (e) => { if (casillas().includes(e.target)) marcarDestino(e.target); });
  $("escAnterior").addEventListener("click", () => { if (doc && pagina > 1 && !(informe && informe.leyendo)) { pagina--; mostrarPagina(); } });
  $("escSiguiente").addEventListener("click", () => { if (doc && pagina < doc.paginas && !(informe && informe.leyendo)) { pagina++; mostrarPagina(); } });
  $("escGirar").addEventListener("click", () => { if (doc && !(informe && informe.leyendo)) { giro = (giro + 90) % 360; mostrarPagina(); } });
  $("escMas").addEventListener("click", () => ajustarZoom(zoom + 0.5));
  $("escMenos").addEventListener("click", () => ajustarZoom(zoom - 0.5));
  $("escQuitar").addEventListener("click", quitar);
})();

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
      logger: (m) => { if (m.status === "recognizing text") estado("Leyendo números… " + Math.round(m.progress * 100) + " %"); }
    });
    await w.setParameters({ tessedit_pageseg_mode: "3" });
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

  async function leerImagen(canvas) {
    estado("Preparando el lector… la primera vez tarda un poco.");
    const w = await obtenerLector();
    const r = await w.recognize(limpiar(canvas), {}, { text: false, blocks: true });
    const cajas = [];
    (r.data.blocks || []).forEach((b) => b.paragraphs.forEach((p) => p.lines.forEach((l) => l.words.forEach((x) => {
      if (!/\d/.test(x.text)) return;
      cajas.push(...numerosEn(x.text, {
        x: x.bbox.x0 / canvas.width * 100, y: x.bbox.y0 / canvas.height * 100,
        w: (x.bbox.x1 - x.bbox.x0) / canvas.width * 100, h: (x.bbox.y1 - x.bbox.y0) / canvas.height * 100
      }, x.confidence < 80 || /[^\d.,\-+%°()$:/]/.test(x.text)));
    }))));
    return cajas;
  }

  /* ---------------- pantalla ---------------- */

  function estado(texto, error) {
    $("escEstado").textContent = texto;
    $("escEstado").classList.toggle("bad-text", !!error);
  }

  async function mostrarPagina() {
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
      const lista = propio ? cajas : await leerImagen(canvas);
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
      await mostrarPagina();
    } catch (e) {
      if (mio === turno) estado("No se pudo abrir: " + (e.name === "PasswordException" ? "el PDF tiene contraseña." : e.message), true);
    }
  }

  function quitar() {
    turno++;
    if (doc) doc.cerrar();
    doc = null;
    pagina = 1;
    giro = 0;
    ajustarZoom(1);
    $("escHoja").innerHTML = "";
    $("escPanel").classList.add("hidden");
    marcarDestino(null);
  }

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
  $("escAnterior").addEventListener("click", () => { if (doc && pagina > 1) { pagina--; mostrarPagina(); } });
  $("escSiguiente").addEventListener("click", () => { if (doc && pagina < doc.paginas) { pagina++; mostrarPagina(); } });
  $("escGirar").addEventListener("click", () => { if (doc) { giro = (giro + 90) % 360; mostrarPagina(); } });
  $("escMas").addEventListener("click", () => ajustarZoom(zoom + 0.5));
  $("escMenos").addEventListener("click", () => ajustarZoom(zoom - 0.5));
  $("escQuitar").addEventListener("click", quitar);
})();

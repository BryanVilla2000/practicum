(() => {
  "use strict";

  const CONFIG = window.APP_CONFIG || {};
  const API = String(CONFIG.fiscalizacionApi || "");
  const $ = (id) => document.getElementById(id);
  const PREFIJO = "enviarInfo:fisc:";

  const PRODUCTOS = [{ id: "ECOPAIS", label: "Ecopaís" }, { id: "DIESEL", label: "Diésel P." }];
  // Los dos documentos con los que se registra el día.
  const DOCS = {
    movimientos: { titulo: "MOVIMIENTOS LA TOMA", texto: "Suba el informe diario de movimientos escaneado. Llena Existencias, Ingresos y despachos y Mov. Ecopaís." },
    despachos: { titulo: "DESPACHO DIARIO", texto: "Suba el documento de despachos escaneado. Llena Gasolineras (EXTRA se guarda como Ecopaís), Transferencias e Industriales." }
  };

  const state = {
    activo: null,      // datos del mes en curso (para registrar)
    anterior: null,    // datos del mes anterior mientras se puede completar
    datos: null,       // datos del mes que se está consultando
    mesSel: "",
    vista: "home",
    doc: "movimientos",
    rangos: {},        // bloque de fechas elegido en cada consulta
    buscarTipo: "gasolineras",
    ocupado: false
  };

  /* ---------------- utilidades ---------------- */

  const nf = new Intl.NumberFormat("es-EC", { maximumFractionDigits: 2 });
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const suma = (lista) => (lista || []).reduce((a, b) => a + (Number(b) || 0), 0);

  function fmt(v, formato) {
    if (v === "" || v == null) return "—";
    if (Array.isArray(v)) return v.length ? nf.format(suma(v)) : "—";
    if (typeof v === "number") return formato === "porcentaje" ? nf.format(v * 100) + " %" : nf.format(v);
    return String(v);
  }

  function hoyYmd() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // Los datos se registran al día siguiente: por defecto se propone la fecha de ayer.
  function ayerYmd() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function fechaLarga(ymd) {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("es-EC", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  }

  function diasDelMes(datos) {
    const out = [];
    for (let d = 1; d <= datos.diasMes; d++) out.push(datos.clave + "-" + String(d).padStart(2, "0"));
    return out;
  }

  function limitarFecha(ymd, datos) {
    const dias = diasDelMes(datos);
    if (dias.includes(ymd)) return ymd;
    return ymd > dias[dias.length - 1] ? dias[dias.length - 1] : dias[0];
  }

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(PREFIJO + k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(PREFIJO + k, JSON.stringify(v)); } catch (e) { /* sin espacio */ } },
    del(k) { try { localStorage.removeItem(PREFIJO + k); } catch (e) { /* nada */ } }
  };

  let msgTimer = null;
  function aviso(texto, error) {
    const el = $("message");
    el.textContent = texto;
    el.classList.toggle("error", !!error);
    el.classList.remove("hidden");
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => el.classList.add("hidden"), error ? 9000 : 3500);
  }

  /* ---------------- API ---------------- */

  function apiConfigurada() {
    return /^https:\/\/script\.google\.com\/.+\/exec$/.test(API);
  }

  async function apiGet(params) {
    const url = new URL(API);
    Object.entries(params || {}).forEach(([k, v]) => url.searchParams.set(k, v));
    url.searchParams.set("t", Date.now());
    const r = await fetch(url.toString(), { cache: "no-store" });
    if (!r.ok) throw new Error("El servidor respondió HTTP " + r.status);
    const d = await r.json();
    if (!d || !d.ok) throw new Error((d && d.error) || "Respuesta no válida.");
    return d;
  }

  async function apiPost(cuerpo) {
    const r = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(cuerpo)
    });
    if (!r.ok) throw new Error("El servidor respondió HTTP " + r.status);
    const d = await r.json();
    if (!d || !d.ok) throw new Error((d && d.error) || "Respuesta no válida.");
    return d;
  }

  function guardarEnCache(datos) {
    if (datos.estado === "activo") store.set("activo", datos);
    else store.set("mes:" + datos.clave, datos);
  }

  function usarActivo(datos) {
    state.activo = datos;
    guardarEnCache(datos);
    if (!state.mesSel || state.mesSel === datos.clave || (state.datos && state.datos.estado === "activo")) {
      state.mesSel = datos.clave;
      state.datos = datos;
    }
    pintarMeses();
  }

  async function sincronizar() {
    if (!apiConfigurada()) return;
    if (!navigator.onLine) { aviso("No hay conexión: se muestran los datos guardados en este dispositivo.", true); return; }
    const boton = $("refreshButton");
    boton.disabled = true;
    try {
      if (state.mesSel && state.activo && state.mesSel !== state.activo.clave) {
        const d = await apiGet({ accion: "datos", mes: state.mesSel });
        guardarEnCache(d);
        state.datos = d;
        if (d.meses) state.activo.meses = d.meses;
      } else {
        usarActivo(await apiGet({ accion: "datos" }));
      }
      render();
      aviso("Datos actualizados.");
    } catch (err) {
      aviso("No se pudo sincronizar: " + err.message, true);
    } finally {
      boton.disabled = false;
      pintarEstado();
    }
  }

  async function cambiarMes(clave) {
    if (!state.activo) return;
    if (clave === state.activo.clave) {
      state.mesSel = clave;
      state.datos = state.activo;
      render();
      return;
    }
    const cache = store.get("mes:" + clave);
    if (cache) {
      state.mesSel = clave;
      state.datos = cache;
      render();
      return;
    }
    if (!navigator.onLine) {
      aviso("Ese mes no está guardado en este dispositivo y no hay conexión.", true);
      $("monthSelect").value = state.mesSel;
      return;
    }
    $("monthSelect").disabled = true;
    try {
      const d = await apiGet({ accion: "datos", mes: clave });
      guardarEnCache(d);
      state.mesSel = clave;
      state.datos = d;
      render();
    } catch (err) {
      aviso("No se pudo abrir el mes: " + err.message, true);
      $("monthSelect").value = state.mesSel;
    } finally {
      $("monthSelect").disabled = false;
    }
  }

  /* ---------------- encabezado ---------------- */

  function pintarEstado() {
    const st = $("connectionStatus");
    st.textContent = navigator.onLine ? "● En línea" : "● Sin conexión (datos guardados)";
    st.classList.toggle("offline", !navigator.onLine);
    const d = state.datos;
    if (!apiConfigurada()) {
      $("dataInfo").textContent = "Falta configurar la URL de Apps Script en config.js.";
      return;
    }
    if (!d) { $("dataInfo").textContent = "Cargando datos…"; return; }
    const hora = d.generado ? d.generado.replace("T", " ").slice(0, 16) : "";
    $("dataInfo").textContent = d.titulo + (d.estado === "activo" ? " · mes en curso" : " · mes cerrado (solo consulta)") +
      (hora ? " · datos del " + hora : "");
  }

  function pintarMeses() {
    const sel = $("monthSelect");
    const meses = (state.activo && state.activo.meses) || [];
    sel.innerHTML = meses.map((m) =>
      `<option value="${esc(m.clave)}">${esc(m.titulo)}${m.estado === "activo" ? " (en curso)" : ""}</option>`).join("");
    if (state.mesSel) sel.value = state.mesSel;
  }

  /* ---------------- navegación ---------------- */

  /** Tras guardar o salir: limpia lo escrito en pantalla y vuelve al menú principal. */
  function volverAlInicio() {
    if (window.APP_ESC) window.APP_ESC.quitar();
    irA("home");
  }

  function irA(vista) {
    if (DOCS[vista]) { state.doc = vista; vista = "registro"; }
    state.vista = vista;
    document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
    const id = vista === "gasolineras" || vista === "industriales" ? "buscarView" : vista + "View";
    $(id).classList.remove("hidden");
    if (vista === "gasolineras" || vista === "industriales") {
      state.buscarTipo = vista;
      $("searchInput").value = "";
      $("buscarResults").innerHTML = "";
      $("resultCount").textContent = "Escriba un dato y pulse Buscar.";
    }
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function render() {
    pintarEstado();
    if (!state.datos) return;
    pintarRango();
    if (state.vista === "registro") renderRegistro();
    else if (state.vista === "nuevo") renderNuevo();
    else if (state.vista === "dia") renderDia();
    else if (state.vista === "gasolineras" || state.vista === "industriales") renderBuscarCabecera();
    else if (state.vista === "actas") renderActas();
    else if (state.vista === "mes") renderMes();
  }

  /* ---------------- REGISTRO ---------------- */

  async function cargarAnterior() {
    const ant = state.activo.mesAnterior;
    if (!ant) return false;
    if (state.anterior && state.anterior.clave === ant.clave) return true;
    const cache = store.get("mes:" + ant.clave);
    if (cache) { state.anterior = cache; }
    if (!navigator.onLine) return !!cache;
    try {
      const d = await apiGet({ accion: "datos", mes: ant.clave });
      guardarEnCache(d);
      state.anterior = d;
      return true;
    } catch (err) {
      aviso("No se pudo abrir " + ant.titulo + ": " + err.message, true);
      return !!cache;
    }
  }

  function renderRegistro() {
    const doc = DOCS[state.doc], ant = state.activo && state.activo.mesAnterior;
    $("registroTitle").textContent = doc.titulo;
    $("registroText").textContent = doc.texto;
    const nota = $("registroNota");
    nota.classList.toggle("hidden", !ant);
    if (ant) nota.innerHTML = `Todavía puede completar <strong>${esc(ant.titulo)}</strong> hasta el <strong>${esc(fechaLarga(ant.hasta))}</strong>: suba el documento de ese día.`;
  }

  function tieneValor(v) {
    return Array.isArray(v) ? v.length > 0 : v !== "" && v != null;
  }

  function kv(etiqueta, v, formato) {
    let clase = "";
    if (v === "NO") clase = "bad";
    else if (v === "SI") clase = "good";
    else if (typeof v === "string" && v.startsWith("#")) clase = "bad";
    return `<div class="kv"><span class="kv-label">${esc(etiqueta)}</span><span class="kv-value ${clase}">${esc(fmt(v, formato))}</span></div>`;
  }

  function leerSuma(texto) {
    const partes = String(texto || "").split(/[+;\n]/).map((s) => s.trim()).filter(Boolean);
    const nums = partes.map((p) => Number(p.replace(/\s/g, "").replace(",", ".")));
    if (nums.some((n) => !isFinite(n))) return null;
    return nums;
  }

  function claveRegistro() {
    const caja = state.vista === "nuevo" ? "nue" : "reg";
    const k = $(caja + "Key").value.trim();
    if (!k) { aviso("Escriba la clave de registro.", true); $(caja + "Key").focus(); return ""; }
    if ($(caja + "Remember").checked) store.set("clave", k); else store.del("clave");
    return k;
  }

  async function enviar(cuerpo, boton, ok) {
    if (!navigator.onLine) { aviso("Sin conexión: no se puede guardar ahora.", true); return false; }
    state.ocupado = true;
    const texto = boton ? boton.textContent : "";
    if (boton) { boton.disabled = true; boton.textContent = "Guardando…"; }
    try {
      const d = await apiPost(cuerpo);
      if (d.estado === "activo") {
        usarActivo(d);
      } else {
        guardarEnCache(d);
        state.anterior = d;
        if (state.datos && state.datos.clave === d.clave) state.datos = d;
        if (state.activo && d.meses) { state.activo.meses = d.meses; pintarMeses(); }
      }
      aviso(ok);
      render();
      return true;
    } catch (err) {
      aviso(/^Acción no reconocida/.test(err.message) ? "Falta actualizar el código de Apps Script en el Google Sheet." : err.message, true);
      return false;
    } finally {
      state.ocupado = false;
      if (boton) { boton.disabled = false; boton.textContent = texto; }
    }
  }

  /* ---- gasolineras e industriales ---- */

  // Une las filas de la hoja en "destinos" con sus dos productos.
  function destinos(tipo, datos) {
    const lista = [];
    if (tipo === "gasolineras") {
      const mapa = {};
      datos.gasolineras.forEach((e) => {
        const k = [e.nombre, e.comercializadora, e.codigo, e.grupo].join("|");
        if (!mapa[k]) {
          mapa[k] = {
            key: "g" + e.fila, nombre: e.nombre, com: e.comercializadora, transferencia: /TRANSF/i.test(e.grupo),
            sub: [e.comercializadora, e.codigo && "ARCH " + e.codigo, e.canton, e.provincia, e.grupo !== "Comercializadoras" ? e.grupo : ""].filter(Boolean).join(" · "),
            buscar: norm([e.nombre, e.comercializadora, e.codigo, e.canton, e.provincia, e.parroquia].join(" ")),
            filas: {}, dias: {}
          };
          lista.push(mapa[k]);
        }
        mapa[k].filas[e.producto] = e.fila;
        Object.entries(e.dias).forEach(([f, v]) => {
          mapa[k].dias[f] = mapa[k].dias[f] || { ECOPAIS: [], DIESEL: [] };
          mapa[k].dias[f][e.producto] = v;
        });
      });
    } else {
      datos.industriales.forEach((e) => {
        lista.push({
          key: "i" + e.fila, nombre: e.nombre, com: e.comercializadora, transferencia: false,
          sub: [e.ruc && "RUC " + e.ruc, e.comercializadora, e.segmento, e.canton].filter(Boolean).join(" · "),
          buscar: norm([e.nombre, e.ruc, e.comercializadora, e.segmento, e.canton, e.provincia, e.autorizacion].join(" ")),
          filas: { ECOPAIS: e.fila, DIESEL: e.fila }, dias: e.dias
        });
      });
    }
    const vistos = {};
    lista.forEach((d) => {
      let et = d.nombre + (d.sub ? " — " + d.sub.split(" · ")[0] : "");
      while (vistos[et]) et += " ·";
      vistos[et] = true;
      d.etiqueta = et;
    });
    return lista;
  }

  /* ---------------- nueva gasolinera o industria ---------------- */

  // [campo, etiqueta, obligatorio, ayuda]
  const NUEVO = {
    gasolineras: [["nombre", "Nombre de la gasolinera", true], ["provincia", "Provincia", true], ["canton", "Cantón", true], ["parroquia", "Parroquia"],
      ["arch", "Código ARCH"], ["stc", "Código STC"], ["epp", "Código EPP", false, "El de 8 números que sale en el DESPACHO DIARIO"], ["jurisdiccion", "Jurisdicción ARCH"]],
    industriales: [["nombre", "Nombre de la empresa", true], ["ruc", "RUC"], ["provincia", "Provincia", true], ["canton", "Cantón", true], ["parroquia", "Parroquia"],
      ["direccion", "Dirección"], ["autorizacion", "Autorización"]]
  };
  const TRANSF = "TRANSFERENCIAS";

  function distintos(lista) {
    return Array.from(new Set(lista.filter(Boolean))).sort((x, y) => x.localeCompare(y, "es"));
  }

  function renderNuevo() {
    // No se vuelve a dibujar si ya está abierto, para no borrar lo escrito.
    if (state.activo && !$("nuevoCampos").childElementCount) pintarNuevo();
  }

  function pintarNuevo() {
    const tipo = $("nuevoTipo").value, gas = tipo === "gasolineras", lista = state.activo[tipo];
    const coms = distintos(lista.filter((e) => !gas || !/TRANSF/i.test(e.grupo)).map((e) => e.comercializadora));
    const opcion = (v, t) => `<option value="${esc(v)}">${esc(t || v)}</option>`;
    const campo = ([id, etiqueta, oblig, ayuda]) => {
      const lugares = ["provincia", "canton", "parroquia"].includes(id);
      return `<label class="field"><span>${etiqueta}${oblig ? " *" : ""}</span>
        <input name="${id}" type="text" maxlength="150" ${oblig ? "required" : ""} ${id === "ruc" ? 'inputmode="numeric"' : ""} ${lugares ? `list="nue-${id}"` : ""}>
        ${lugares ? `<datalist id="nue-${id}">${distintos(lista.map((e) => e[id])).map((v) => opcion(v)).join("")}</datalist>` : ""}
        ${ayuda ? `<small>${ayuda}</small>` : ""}</label>`;
    };
    $("nuevoCampos").innerHTML = `
      <label class="field"><span>Comercializadora *</span><select name="comercializadora" required>${opcion("", "— Elija —")}${coms.map((v) => opcion(v)).join("")}${gas ? opcion(TRANSF, "Transferencias EP Petroecuador") : ""}</select></label>
      ${gas ? "" : `<label class="field"><span>Segmento *</span><select name="segmento" required></select></label>`}
      ${NUEVO[tipo].map(campo).join("")}`;
    if (!gas) pintarSegmentos();
  }

  // Solo los segmentos que esa comercializadora ya tiene en la hoja.
  function pintarSegmentos() {
    const f = $("nuevoForm").elements, com = f.comercializadora.value;
    const segs = distintos(state.activo.industriales.filter((e) => e.comercializadora === com).map((e) => e.segmento));
    f.segmento.innerHTML = (segs.length === 1 ? "" : '<option value="">— Elija —</option>') + segs.map((s) => `<option>${esc(s)}</option>`).join("");
  }

  async function guardarNuevo() {
    if (state.ocupado || !state.activo) return;
    const tipo = $("nuevoTipo").value, cliente = { tipo };
    new FormData($("nuevoForm")).forEach((v, k) => { cliente[k] = String(v).trim().replace(/\s+/g, " ").toUpperCase(); });
    if (cliente.ruc && !/^\d{13}$/.test(cliente.ruc)) { aviso("El RUC debe tener 13 números.", true); $("nuevoForm").elements.ruc.focus(); return; }
    if (cliente.comercializadora === TRANSF) { cliente.comercializadora = "EP PETROECUADOR"; cliente.transferencia = true; }
    const clave = claveRegistro();
    if (!clave) return;
    if (!window.confirm(`Se agregará ${cliente.nombre} en ${cliente.transferencia ? "Transferencias" : cliente.comercializadora} al Google Sheet. ¿Continuar?`)) return;
    const ok = await enviar({ accion: "agregarCliente", clave, cliente }, $("nuevoGuardar"), cliente.nombre + " se agregó al Google Sheet.");
    if (ok) { limpiarNuevo(); irA("home"); }
  }

  function limpiarNuevo() {
    $("nuevoCampos").innerHTML = "";
  }

  async function cerrarMes() {
    const a = state.activo;
    if (!window.confirm("¿Cerrar " + a.titulo + "?\n\nSe guardará una copia en el Histórico y el archivo quedará limpio para el mes siguiente. Esto no se puede deshacer desde la app.")) return;
    const clave = claveRegistro();
    if (!clave) return;
    const ok = await enviar({ accion: "cerrarMes", clave, mes: a.clave }, $("closeMonthButton"), a.titulo + " cerrado. Ya puede registrar el mes nuevo.");
    if (ok) render();
  }

  /* ---------------- BLOQUE DE FECHAS (consultas) ---------------- */

  /** Fechas elegidas en la consulta abierta; por defecto ayer (resumen por fechas) o todo el mes. */
  function rango() {
    const d = state.datos, dias = diasDelMes(d);
    const r = state.rangos[state.vista];
    if (r && dias.includes(r.desde) && dias.includes(r.hasta)) return r;
    const ayer = limitarFecha(ayerYmd(), d);
    return (state.rangos[state.vista] = state.vista === "dia"
      ? { desde: ayer, hasta: ayer }
      : { desde: dias[0], hasta: dias[dias.length - 1] });
  }

  function diasRango() {
    const r = rango();
    return diasDelMes(state.datos).filter((f) => f >= r.desde && f <= r.hasta);
  }

  function textoRango() {
    const r = rango();
    return r.desde === r.hasta ? fechaLarga(r.desde)
      : "del " + Number(r.desde.slice(8)) + " al " + Number(r.hasta.slice(8)) + " de " + state.datos.titulo;
  }

  function avisoRango() {
    const r = rango();
    return r.desde > r.hasta ? '<div class="notice">La fecha «Desde» debe ser anterior o igual a «Hasta».</div>' : "";
  }

  function pintarRango() {
    const caja = document.querySelector(".view:not(.hidden) [data-rango]");
    if (!caja) return;
    const r = rango(), dias = diasDelMes(state.datos);
    caja.querySelectorAll("input").forEach((inp) => {
      inp.min = dias[0];
      inp.max = dias[dias.length - 1];
      const v = r[inp.dataset.extremo];
      if (inp.value !== v) inp.value = v;
    });
  }

  function cambiarRango(extremo, valor) {
    if (!valor || !state.datos) return;
    if (!diasDelMes(state.datos).includes(valor)) {
      aviso("Elija fechas de " + state.datos.titulo + ". Para otro mes, cámbielo arriba en «Mes».", true);
      return;
    }
    const r = Object.assign({}, rango());
    // Con un solo día elegido, mover «Desde» mueve también «Hasta».
    if (extremo === "desde" && r.desde === r.hasta) r.hasta = valor;
    r[extremo] = valor;
    state.rangos[state.vista] = r;
    render();
  }

  function enRango(lista) {
    const dias = diasRango();
    return lista.map((x) => Object.assign({}, x, { dias: Object.fromEntries(Object.entries(x.dias).filter(([f]) => dias.includes(f))) }));
  }

  function celda(v, formato) {
    const malo = v === "NO" || (typeof v === "string" && v.startsWith("#"));
    return `<td class="${malo ? "bad" : ""}">${esc(fmt(v, formato))}</td>`;
  }

  /* ---------------- RESUMEN POR FECHAS ---------------- */

  function renderDia() {
    const d = state.datos;
    const mal = avisoRango();
    if (mal) { $("diaContent").innerHTML = mal; return; }
    const dias = diasRango();
    const f = dias[0];
    const varios = dias.length > 1;

    const tablaSeccion = (sec) => {
      const regs = d.registros[sec.id] || {};
      const conCampos = dias.filter((x) => regs[x] && (sec.campos.length ? sec.campos : sec.calculados).some((c) => tieneValor(regs[x][c.id]) && regs[x][c.id] !== 0 && regs[x][c.id] !== "SI"));
      const cols = sec.campos.map((c) => ({ id: c.id, et: (c.grupo ? c.grupo + " · " : "") + c.etiqueta }))
        .concat(sec.calculados.map((c) => ({ id: c.id, et: c.etiqueta, formato: c.formato })))
        .filter((c) => conCampos.some((x) => tieneValor(regs[x][c.id])));
      if (!cols.length) return "";
      return `<div class="result-card"><div class="result-head"><div class="result-title">${esc(sec.titulo)}</div></div>
        <div class="result-body"><div class="table-wrap"><table class="tabla-dias"><thead><tr><th>Día</th>${cols.map((c) => `<th>${esc(c.et)}</th>`).join("")}</tr></thead>
        <tbody>${conCampos.map((x) => `<tr><td>${esc(x.slice(8))}</td>${cols.map((c) => celda(regs[x][c.id], c.formato)).join("")}</tr>`).join("")}</tbody></table></div></div></div>`;
    };

    const tarjetas = d.esquema.filter((sec) => sec.id !== "mopro").map((sec) => {
      if (varios) return tablaSeccion(sec);
      const reg = d.registros[sec.id] && d.registros[sec.id][f];
      if (!reg) return "";
      const items = sec.campos.map((c) => ({ et: (c.grupo ? c.grupo + " · " : "") + c.etiqueta, v: reg[c.id] }))
        .concat(sec.calculados.map((c) => ({ et: c.etiqueta, v: reg[c.id], formato: c.formato })))
        .filter((x) => !(x.v === "" || x.v == null || (Array.isArray(x.v) && !x.v.length)));
      if (!items.length) return "";
      return `<div class="result-card"><div class="result-head"><div class="result-title">${esc(sec.titulo)}</div></div>
        <div class="result-body kv-grid">${items.map((x) => kv(x.et, x.v, x.formato)).join("")}</div></div>`;
    }).join("");

    const despacho = (tipo, titulo) => {
      const lista = enRango(destinos(tipo, d)).filter((x) => Object.keys(x.dias).length);
      if (!lista.length) return "";
      const tot = { ECOPAIS: 0, DIESEL: 0 };
      const filas = lista.map((x) => {
        const e = Object.values(x.dias).flatMap((v) => v.ECOPAIS || []), g = Object.values(x.dias).flatMap((v) => v.DIESEL || []);
        tot.ECOPAIS += suma(e); tot.DIESEL += suma(g);
        return `<tr><td>${esc(x.nombre)}<br><small>${esc(x.sub)}</small></td><td>${varios ? fmt(e) : celdaViajes(e)}</td><td>${varios ? fmt(g) : celdaViajes(g)}</td></tr>`;
      }).join("");
      return `<div class="result-card"><div class="result-head"><div class="result-title">${titulo}</div>
        <div class="result-subtitle">${lista.length} con despachos · Ecopaís ${nf.format(tot.ECOPAIS)} gal · Diésel ${nf.format(tot.DIESEL)} gal</div></div>
        <div class="result-body"><div class="table-wrap"><table><thead><tr><th>Destino</th><th>Ecopaís</th><th>Diésel</th></tr></thead><tbody>${filas}
        <tr class="total"><td>Total</td><td>${nf.format(tot.ECOPAIS)}</td><td>${nf.format(tot.DIESEL)}</td></tr></tbody></table></div></div></div>`;
    };

    const cuerpo = tarjetas + despacho("gasolineras", "Despachos a gasolineras") + despacho("industriales", "Despachos a clientes industriales");
    $("diaContent").innerHTML = `<p class="muted"><strong>${esc(textoRango())}</strong></p>` +
      (cuerpo || `<div class="empty-state">No hay datos registrados: ${esc(textoRango())}.</div>`);
  }

  function celdaViajes(v) {
    if (!v || !v.length) return "—";
    return nf.format(suma(v)) + (v.length > 1 ? `<br><small>${v.map((x) => nf.format(x)).join(" + ")}</small>` : "");
  }

  /* ---------------- GASOLINERAS / INDUSTRIALES ---------------- */

  function renderBuscarCabecera() {
    const g = state.buscarTipo === "gasolineras";
    $("buscarEyebrow").textContent = (g ? "GASOLINERAS" : "CLIENTES INDUSTRIALES") + " · " + state.datos.titulo.toUpperCase();
    $("buscarTitle").textContent = g ? "Despachos por gasolinera" : "Despachos por cliente industrial";
    $("buscarDescription").textContent = g
      ? "Busque por nombre de la estación, comercializadora, código ARCH, cantón o provincia."
      : "Busque por nombre del cliente, RUC, comercializadora, segmento o cantón.";
    $("searchInput").placeholder = g ? "Ej.: Central, Primax o 09AU11005" : "Ej.: Municipio de Loja o 1160000240001";
    if ($("searchInput").value.trim() || state._listarTodos) buscar(state._listarTodos);
  }

  function buscar(todos) {
    state._listarTodos = !!todos;
    const q = norm($("searchInput").value);
    const mal = avisoRango();
    if (mal) { $("resultCount").textContent = ""; $("buscarResults").innerHTML = mal; return; }
    const lista = enRango(destinos(state.buscarTipo, state.datos));
    let res;
    if (todos) res = lista.filter((d) => Object.keys(d.dias).length);
    else {
      if (!q) { $("resultCount").textContent = "Escriba un dato y pulse Buscar."; $("buscarResults").innerHTML = ""; return; }
      const palabras = q.split(/\s+/);
      res = lista.filter((d) => palabras.every((p) => d.buscar.includes(p)));
    }
    $("resultCount").textContent = res.length + " resultado" + (res.length === 1 ? "" : "s") + " · " + textoRango();
    $("buscarResults").innerHTML = res.length ? res.slice(0, 80).map(tarjetaConsulta).join("") +
      (res.length > 80 ? `<div class="empty-state">Se muestran 80 de ${res.length}. Escriba un dato más preciso.</div>` : "")
      : `<div class="empty-state">No se encontraron resultados.</div>`;
  }

  function tarjetaConsulta(d) {
    const fechas = Object.keys(d.dias).sort();
    const tot = { ECOPAIS: 0, DIESEL: 0 };
    const filas = fechas.map((f) => {
      const e = d.dias[f].ECOPAIS || [], g = d.dias[f].DIESEL || [];
      tot.ECOPAIS += suma(e); tot.DIESEL += suma(g);
      return `<tr><td>${esc(f.slice(8))} ${esc(fechaLarga(f).split(",")[0])}</td><td>${celdaViajes(e)}</td><td>${celdaViajes(g)}</td></tr>`;
    }).join("");
    return `<div class="result-card"><div class="result-head"><div class="result-title">${esc(d.nombre)}</div>
      <div class="result-subtitle">${esc(d.sub)}</div>
      <div class="result-subtitle"><strong>${fechas.length}</strong> día${fechas.length === 1 ? "" : "s"} con despacho · Ecopaís <strong>${nf.format(tot.ECOPAIS)}</strong> gal · Diésel <strong>${nf.format(tot.DIESEL)}</strong> gal</div></div>
      ${fechas.length ? `<div class="result-body"><div class="table-wrap"><table><thead><tr><th>Día</th><th>Ecopaís</th><th>Diésel</th></tr></thead>
      <tbody>${filas}<tr class="total"><td>Total</td><td>${nf.format(tot.ECOPAIS)}</td><td>${nf.format(tot.DIESEL)}</td></tr></tbody></table></div></div>`
      : '<div class="result-body"><span class="muted-small">Sin despachos en estas fechas.</span></div>'}</div>`;
  }

  /* ---------------- RESUMEN DEL MES ---------------- */

  function renderActas() {
    const d = state.datos;
    $("actasTitle").textContent = "Diferencias de actas · " + d.titulo;
    const mal = avisoRango();
    if (mal) { $("actasContent").innerHTML = mal; return; }
    const reg = d.registros.actas || {};
    const vol = ["C", "E", "C@1", "E@1"];
    const cols = ["C", "E", "G", "F", "C@1", "E@1", "G@1", "F@1"];
    // Los días sin volúmenes salen como "SI" en la hoja, pero no hay nada que comparar.
    const dias = diasRango().filter((f) => reg[f] && vol.some((c) => tieneValor(reg[f][c]) && reg[f][c] !== 0));
    if (!dias.length) { $("actasContent").innerHTML = `<div class="empty-state">No hay datos para comparar: ${esc(textoRango())}.</div>`; return; }
    const malos = dias.filter((f) => reg[f].F !== "SI" || reg[f]["F@1"] !== "SI");
    $("actasContent").innerHTML = `
      <p class="muted"><strong>${esc(textoRango())}</strong> · ${dias.length} día${dias.length === 1 ? "" : "s"} con datos · ${malos.length
        ? `<span class="bad-text">Revisar: día ${malos.map((f) => Number(f.slice(8))).join(", ")}</span>`
        : '<span class="ok-text">Todo concuerda</span>'}</p>
      <div class="table-wrap"><table><thead><tr><th>Día</th>${["Ecopaís", "Diésel"].map((p) => `<th>${p} Accuload</th><th>${p} facturado</th><th>${p} diferencia</th><th>${p} ¿concuerda?</th>`).join("")}</tr></thead>
      <tbody>${dias.map((f) => `<tr><td>${esc(f.slice(8))}</td>${cols.map((c) => celda(reg[f][c])).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  function renderMes() {
    const d = state.datos;
    $("mesTitle").textContent = "Resumen del mes · " + d.titulo;
    const r = d.registros;
    const col = [
      { t: "Stock diésel", s: "existencias", c: "B" },
      { t: "Stock premezcla", s: "existencias", c: "D" },
      { t: "Stock etanol", s: "existencias", c: "F" },
      { t: "Recep. diésel", s: "existencias", c: "P" },
      { t: "Recep. premezcla", s: "existencias", c: "U" },
      { t: "Desp. diésel 60 °F", s: "ingresos", c: "O" },
      { t: "Desp. Ecopaís 60 °F", s: "ingresos", c: "V" },
      { t: "Actas Ecopaís", s: "actas", c: "F" },
      { t: "Actas diésel", s: "actas", c: "F@1" }
    ];
    const tieneDatos = (f) => r.existencias[f] && ["B", "D", "F"].some((c) => r.existencias[f][c] !== "");
    const filas = diasRango().filter(tieneDatos).map((f) => `<tr><td>${esc(f.slice(8))}</td>${col.map((c) => {
      const v = r[c.s] && r[c.s][f] ? r[c.s][f][c.c] : "";
      return `<td class="${v === "NO" ? "bad" : ""}">${esc(fmt(v))}</td>`;
    }).join("")}</tr>`).join("");
    const diaria = filas
      ? `<h3>Valores diarios · ${esc(textoRango())}</h3><div class="table-wrap"><table><thead><tr><th>Día</th>${col.map((c) => `<th>${esc(c.t)}</th>`).join("")}</tr></thead><tbody>${filas}</tbody></table></div>`
      : `<div class="empty-state">No hay días con existencias registradas en estas fechas.</div>`;
    $("mesContent").innerHTML = (avisoRango() || diaria) + tabla("Balance mensual (todo el mes)", d.balance) + tabla("Resumen de consumo por comercializadora (todo el mes)", d.consumo);
  }

  function tabla(titulo, filas) {
    if (!filas || !filas.length) return "";
    const [cab, ...resto] = filas;
    return `<h3>${esc(titulo)}</h3><div class="table-wrap"><table><thead><tr>${cab.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
      <tbody>${resto.map((f) => `<tr>${f.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  /* ---------------- eventos ---------------- */

  const sinGuardar = () => !!(window.APP_ESC && window.APP_ESC.pendiente());

  function eventos() {
    document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => irA(b.dataset.view)));
    document.querySelectorAll(".back-home").forEach((b) => b.addEventListener("click", () => {
      if (sinGuardar() && !window.confirm("El documento todavía no se ha guardado. ¿Salir y descartarlo?")) return;
      limpiarNuevo();
      volverAlInicio();
    }));
    $("refreshButton").addEventListener("click", sincronizar);
    $("monthSelect").addEventListener("change", (e) => cambiarMes(e.target.value));
    window.addEventListener("online", () => { pintarEstado(); sincronizar(); });
    window.addEventListener("offline", pintarEstado);

    $("nuevoTipo").addEventListener("change", () => { if (state.activo) pintarNuevo(); });
    $("nuevoCampos").addEventListener("change", (e) => { if (e.target.name === "comercializadora" && $("nuevoTipo").value === "industriales") pintarSegmentos(); });
    $("nuevoForm").addEventListener("submit", (e) => { e.preventDefault(); guardarNuevo(); });
    $("closeMonthButton").addEventListener("click", cerrarMes);

    document.querySelectorAll("[data-rango]").forEach((caja) => {
      caja.innerHTML = `<label class="field"><span>Desde</span><input type="date" data-extremo="desde"></label>
        <label class="field"><span>Hasta</span><input type="date" data-extremo="hasta"></label>
        <button class="button button-light" type="button">Todo el mes</button>`;
      caja.addEventListener("change", (e) => cambiarRango(e.target.dataset.extremo, e.target.value));
      caja.querySelector("button").addEventListener("click", () => {
        if (!state.datos) return;
        const dias = diasDelMes(state.datos);
        state.rangos[state.vista] = { desde: dias[0], hasta: dias[dias.length - 1] };
        render();
      });
    });
    $("searchForm").addEventListener("submit", (e) => { e.preventDefault(); buscar(false); });
    $("clearButton").addEventListener("click", () => {
      state._listarTodos = false;
      $("searchInput").value = "";
      $("buscarResults").innerHTML = "";
      $("resultCount").textContent = "Escriba un dato y pulse Buscar.";
    });
    $("listAllButton").addEventListener("click", () => buscar(true));
    window.addEventListener("beforeunload", (e) => { if (sinGuardar()) { e.preventDefault(); e.returnValue = ""; } });
  }

  /* ---------------- inicio ---------------- */

  async function iniciar() {
    eventos();
    const k = store.get("clave");
    if (k) ["reg", "nue"].forEach((c) => { $(c + "Key").value = k; $(c + "Remember").checked = true; });
    pintarEstado();
    if (!apiConfigurada()) {
      $("homeView").insertAdjacentHTML("afterbegin", '<div class="notice">Falta pegar la URL /exec de Apps Script en <strong>config.js</strong>.</div>');
      return;
    }
    const cache = store.get("activo");
    if (cache) { usarActivo(cache); render(); }
    if (navigator.onLine) {
      try {
        usarActivo(await apiGet({ accion: "datos" }));
        render();
      } catch (err) {
        aviso("No se pudieron cargar los datos: " + err.message, true);
      }
    }
    pintarEstado();
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(() => {});
    });
  }

  // Lo que necesita el lector de informes escaneados (escaner.js).
  const datosDe = (f) => [state.activo, state.anterior].find((d) => d && d.clave === f.slice(0, 7)) || null;
  window.APP_FISC = {
    fondos: () => (state.activo && state.activo.fondos) || {},
    preparar: async (f) => {
      const ant = state.activo && state.activo.mesAnterior;
      if (ant && ant.clave === f.slice(0, 7)) await cargarAnterior();
    },
    campo: (seccion, id) => {
      const s = state.activo && state.activo.esquema.find((x) => x.id === seccion);
      return s ? s.campos.find((c) => c.id === id) : null;
    },
    registro: (f, seccion) => {
      const d = datosDe(f), ant = state.activo && state.activo.mesAnterior;
      // Del mes anterior solo mientras siga abierto para completarse.
      if (!d || (d !== state.activo && !(ant && ant.clave === d.clave))) return null;
      return (d.registros[seccion] && d.registros[seccion][f]) || null;
    },
    guardar: async ({ fecha, seccion, valores }) => {
      if (state.ocupado) return false;
      const clave = claveRegistro();
      return clave ? enviar({ accion: "guardarSeccion", clave, fecha, seccion, valores }, null, "Guardado en el Google Sheet.") : false;
    },
    // Gasolineras y clientes industriales, con lo ya guardado ese día.
    destinos: (f) => {
      const d = datosDe(f) || state.activo;
      return ["gasolineras", "industriales"].flatMap((tipo) => destinos(tipo, d).map((x) => ({
        clave: tipo + ":" + x.etiqueta, tipo, nombre: x.nombre, com: x.com, transferencia: x.transferencia,
        etiqueta: x.etiqueta, filas: x.filas, dia: x.dias[f] || {}
      })));
    },
    leerSuma,
    guardarDespachos: async (fecha, tipo, cambios) => {
      if (state.ocupado) return false;
      const clave = claveRegistro();
      return clave ? enviar({ accion: "guardarDespachos", clave, fecha, tipo, cambios }, null, "Despachos guardados.") : false;
    },
    aprendidos: () => store.get("clientes") || {},
    aprender: (id, clave) => store.set("clientes", Object.assign(store.get("clientes") || {}, { [id]: clave })),
    // El lector avisa qué documento es, por si se subió en la otra sección.
    documento: (doc) => {
      if (state.doc === doc) return;
      state.doc = doc;
      renderRegistro();
      aviso("Este documento es " + DOCS[doc].titulo + ": se cambió a esa sección.");
    },
    terminado: (texto) => { volverAlInicio(); aviso(texto); }
  };

  iniciar();
})();

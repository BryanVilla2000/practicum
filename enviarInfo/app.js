(() => {
  "use strict";

  const CONFIG = window.APP_CONFIG || {};
  const API = String(CONFIG.fiscalizacionApi || "");
  const $ = (id) => document.getElementById(id);
  const PREFIJO = "enviarInfo:fisc:";

  const TABS = [
    { id: "existencias", label: "Existencias" },
    { id: "ingresos", label: "Ingresos y despachos" },
    { id: "ecopais", label: "Mov. Ecopaís" },
    { id: "gasolineras", label: "Gasolineras", despachos: true },
    { id: "industriales", label: "Industriales", despachos: true }
  ];
  const PRODUCTOS = [{ id: "ECOPAIS", label: "Ecopaís" }, { id: "DIESEL", label: "Diésel P." }];
  // Control del stock inicial de Mov. Ecopaís: debe coincidir con Existencias + fondo de tanques.
  const CONTROLES = {
    "ecopais.C": { seccion: "existencias", col: "D", fondo: "premezcla", texto: "Existencias premezcla + fondo" },
    "ecopais.G": { seccion: "existencias", col: "F", fondo: "etanol", texto: "Existencias etanol + fondo" }
  };

  const state = {
    activo: null,      // datos del mes en curso (para registrar)
    anterior: null,    // datos del mes anterior mientras se puede completar
    datos: null,       // datos del mes que se está consultando
    mesSel: "",
    vista: "home",
    tab: "existencias",
    fecha: "",
    corregir: "",      // "pestaña|fecha" cuyos datos guardados se están corrigiendo
    pend: { gasolineras: {}, industriales: {} },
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
    state.pend = { gasolineras: {}, industriales: {} };
    state.corregir = "";
    const cont = $("regContent");
    if (cont) cont.innerHTML = "";
    irA("home");
  }

  function irA(vista) {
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
    else if (state.vista === "dia") renderDia();
    else if (state.vista === "gasolineras" || state.vista === "industriales") renderBuscarCabecera();
    else if (state.vista === "actas") renderActas();
    else if (state.vista === "mes") renderMes();
  }

  /* ---------------- REGISTRO ---------------- */

  function pendientes() {
    return Object.keys(state.pend.gasolineras).length + Object.keys(state.pend.industriales).length;
  }

  // Datos del mes al que pertenece la fecha elegida en el registro.
  function regDatos() {
    const ant = state.activo.mesAnterior;
    if (ant && state.fecha.slice(0, 7) === ant.clave && state.anterior && state.anterior.clave === ant.clave) return state.anterior;
    return state.activo;
  }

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
    const a = state.activo;
    const ant = a.mesAnterior;
    const dias = diasDelMes(a);
    const inp = $("regDate");
    inp.min = ant ? ant.clave + "-01" : dias[0];
    inp.max = dias[dias.length - 1];
    const enAnterior = !!(ant && state.fecha && state.fecha.slice(0, 7) === ant.clave && state.anterior && state.anterior.clave === ant.clave);
    if (!enAnterior && (!state.fecha || !dias.includes(state.fecha))) state.fecha = limitarFecha(ayerYmd(), a);
    inp.value = state.fecha;
    const r = regDatos();
    $("registroTitle").textContent = "Registro diario · " + r.titulo;

    const bloqueo = $("registroLocked");
    if (r !== a) {
      bloqueo.innerHTML = `⚠️ Está registrando en <strong>${esc(r.titulo)}</strong>, un mes ya cerrado. Puede completarlo hasta el <strong>${esc(fechaLarga(ant.hasta))}</strong>; los datos se guardan en su copia del Histórico.`;
      bloqueo.classList.remove("hidden");
    } else if (ant) {
      bloqueo.innerHTML = `Todavía puede completar <strong>${esc(ant.titulo)}</strong> hasta el <strong>${esc(fechaLarga(ant.hasta))}</strong>: elija una fecha de ese mes.`;
      bloqueo.classList.remove("hidden");
    } else {
      bloqueo.classList.add("hidden");
    }

    $("regTabs").innerHTML = TABS.map((t) => {
      const lleno = tabConDatos(t.id);
      return `<button class="tab${t.id === state.tab ? " active" : ""}" type="button" data-tab="${t.id}">${esc(t.label)}${lleno ? '<span class="dot" title="Con datos este día"></span>' : ""}</button>`;
    }).join("");

    const tab = TABS.find((t) => t.id === state.tab);
    if (tab.despachos) renderDespachos(tab.id);
    else renderSeccion(tab.id);
  }

  function tabConDatos(id) {
    const a = regDatos(), f = state.fecha;
    if (id === "gasolineras") return a.gasolineras.some((e) => e.dias[f]);
    if (id === "industriales") return a.industriales.some((e) => e.dias[f]);
    const sec = a.esquema.find((s) => s.id === id);
    const reg = a.registros[id] && a.registros[id][f];
    if (!sec || !reg) return false;
    return sec.campos.some((c) => tieneValor(reg[c.id]));
  }

  function tieneValor(v) {
    return Array.isArray(v) ? v.length > 0 : v !== "" && v != null;
  }

  function valorInput(campo, v) {
    if (campo.tipo === "suma") return Array.isArray(v) ? v.join(" + ") : "";
    return v === "" || v == null ? "" : String(v);
  }

  function renderSeccion(id) {
    const a = regDatos();
    const sec = a.esquema.find((s) => s.id === id);
    const campos = sec.campos;
    const calculados = sec.calculados;
    const reg = (a.registros[id] && a.registros[id][state.fecha]) || null;
    if (!reg) {
      $("regContent").innerHTML = `<div class="empty-state">No se encontró la fila del ${esc(state.fecha)} en la hoja ${esc(sec.titulo)}.</div>`;
      return;
    }
    // Los campos salen vacíos; lo ya guardado se muestra debajo y solo se carga al pulsar "Corregir lo guardado".
    const hayGuardado = campos.some((c) => tieneValor(reg[c.id]));
    const corregir = hayGuardado && state.corregir === id + "|" + state.fecha;
    const guardado = (c) => {
      const v = reg[c.id];
      if (corregir || !tieneValor(v)) return "";
      return `<small>Guardado: <strong>${esc(Array.isArray(v) && v.length > 1 ? v.map((x) => nf.format(x)).join(" + ") + " = " + fmt(v) : fmt(v))}</strong></small>`;
    };
    const grupos = [];
    campos.forEach((c) => {
      let g = grupos.find((x) => x.nombre === c.grupo);
      if (!g) grupos.push(g = { nombre: c.grupo, campos: [] });
      g.campos.push(c);
    });
    const html = grupos.map((g) => `
      <fieldset class="group">
        <legend>${esc(g.nombre)}</legend>
        <div class="group-grid">
          ${g.campos.map((c) => {
            const val = corregir ? valorInput(c, reg[c.id]) : "";
            if (c.tipo === "texto") {
              return `<label class="field"><span>${esc(c.etiqueta)}</span><input type="text" data-campo="${esc(c.id)}" data-tipo="texto" data-original="${esc(val)}" value="${esc(val)}">${guardado(c)}</label>`;
            }
            if (c.tipo === "partes") {
              const previos = Array.isArray(reg[c.id]) ? reg[c.id] : [];
              const lista = corregir ? previos : [];
              const n = Math.max(c.partes || 2, previos.length);
              let casillas = "";
              for (let i = 0; i < n; i++) {
                const v = lista[i] === undefined ? "" : String(lista[i]);
                casillas += `<label class="field"><span>Valor ${i + 1}</span><input type="number" step="any" inputmode="decimal" data-campo="${esc(c.id)}" data-tipo="partes" data-parte="${i}" data-original="${esc(v)}" value="${esc(v)}"></label>`;
              }
              return `<div class="field field-partes"><span>${esc(c.etiqueta)}</span><div class="partes">${casillas}</div>
                <small data-total-de="${esc(c.id)}">${textoTotalPartes(id, c.id, lista)}</small>${guardado(c)}</div>`;
            }
            if (c.tipo === "suma") {
              return `<label class="field"><span>${esc(c.etiqueta)}</span><input type="text" inputmode="decimal" data-campo="${esc(c.id)}" data-tipo="suma" data-original="${esc(val)}" value="${esc(val)}" placeholder="Ej.: 33937 + 42068"><small data-total-de="${esc(c.id)}">Total: ${corregir ? fmt(reg[c.id]) : "—"}</small>${guardado(c)}</label>`;
            }
            return `<label class="field"><span>${esc(c.etiqueta)}</span><input type="number" step="any" inputmode="decimal" data-campo="${esc(c.id)}" data-tipo="numero" data-original="${esc(val)}" value="${esc(val)}">${guardado(c)}</label>`;
          }).join("")}
        </div>
      </fieldset>`).join("");
    const calc = calculados.length ? `
      <div class="calc-box">
        <h3>Calculado por la hoja (después de guardar)</h3>
        <div class="kv-grid">${calculados.map((c) => kv(c.etiqueta, reg[c.id], c.formato)).join("")}</div>
      </div>` : "";
    $("regContent").innerHTML = `
      <form id="seccionForm" data-seccion="${esc(id)}">
        ${html}
        <div class="form-actions">
          <button class="button button-primary" type="submit">Guardar ${esc(sec.titulo.toLowerCase())}</button>
          <button id="cancelarSeccion" class="button button-outline" type="button">Cancelar</button>
          ${hayGuardado && !corregir ? '<button id="corregirSeccion" class="button button-light" type="button">Corregir lo guardado</button>' : ""}
          <span class="muted-small">${corregir
            ? "Se guardan solo los campos que cambió (en amarillo). Deje vacío para borrar."
            : "Se guardan solo los campos que llene" + (hayGuardado ? " y reemplazan lo guardado; los vacíos no se tocan." : ".")}</span>
        </div>
      </form>${calc}`;
  }

  function textoTotalPartes(seccion, campo, lista) {
    const total = suma(lista);
    let t = "Total que se guarda: <strong>" + (lista.length ? nf.format(total) : "—") + "</strong>";
    if (lista.length > 1) t += " (=" + lista.map((x) => nf.format(x)).join(" + ") + ")";
    const ctl = CONTROLES[seccion + "." + campo];
    const r = regDatos();
    const base = ctl && r.registros[ctl.seccion] && r.registros[ctl.seccion][state.fecha] ? r.registros[ctl.seccion][state.fecha][ctl.col] : "";
    if (ctl && typeof base === "number" && lista.length) {
      const esperado = base + ((r.fondos && r.fondos[ctl.fondo]) || 0);
      const dif = Math.round((total - esperado) * 100) / 100;
      t += dif === 0
        ? `<br><span class="ok-text">✔ Cuadra con ${esc(ctl.texto)} (${nf.format(esperado)})</span>`
        : `<br><span class="bad-text">⚠ No cuadra con ${esc(ctl.texto)} (${nf.format(esperado)}): diferencia ${nf.format(dif)} gal</span>`;
    }
    return t;
  }

  function partesDe(form, campo) {
    const nums = [];
    let error = false;
    form.querySelectorAll(`input[data-campo="${campo}"][data-tipo="partes"]`).forEach((inp) => {
      const t = inp.value.trim();
      if (!t) return;
      const n = Number(t);
      if (!isFinite(n)) error = true; else nums.push(n);
    });
    return error ? null : nums;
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
    const k = $("regKey").value.trim();
    if (!k) { aviso("Escriba la clave de registro.", true); $("regKey").focus(); return ""; }
    if ($("regRemember").checked) store.set("clave", k); else store.del("clave");
    return k;
  }

  async function guardarSeccion(form) {
    if (state.ocupado) return;
    const valores = {};
    let error = "";
    form.querySelectorAll("input[data-campo]").forEach((inp) => {
      if (inp.value.trim() === inp.dataset.original.trim()) return;
      const tipo = inp.dataset.tipo;
      if (tipo === "partes") {
        const v = partesDe(form, inp.dataset.campo);
        if (v === null) error = "Hay un número no válido.";
        else valores[inp.dataset.campo] = v;
      } else if (tipo === "suma") {
        const v = leerSuma(inp.value);
        if (v === null) error = "Revise el campo con sumas: solo números separados por +.";
        else valores[inp.dataset.campo] = v;
      } else if (tipo === "numero") {
        if (inp.value.trim() === "") valores[inp.dataset.campo] = "";
        else if (!isFinite(Number(inp.value))) error = "Hay un número no válido.";
        else valores[inp.dataset.campo] = Number(inp.value);
      } else {
        valores[inp.dataset.campo] = inp.value.trim();
      }
    });
    if (error) { aviso(error, true); return; }
    if (!Object.keys(valores).length) { aviso("No hay cambios para guardar."); return; }
    const clave = claveRegistro();
    if (!clave) return;
    const ok = await enviar({ accion: "guardarSeccion", clave, fecha: state.fecha, seccion: form.dataset.seccion, valores }, form.querySelector("button[type=submit]"), "Guardado en el Google Sheet.");
    if (ok) volverAlInicio();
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
      aviso(err.message, true);
      return false;
    } finally {
      state.ocupado = false;
      if (boton) { boton.disabled = false; boton.textContent = texto; }
    }
  }

  /* ---- despachos (gasolineras e industriales) ---- */

  // Une las filas de la hoja en "destinos" con sus dos productos.
  function destinos(tipo, datos) {
    const lista = [];
    if (tipo === "gasolineras") {
      const mapa = {};
      datos.gasolineras.forEach((e) => {
        const k = [e.nombre, e.comercializadora, e.codigo, e.grupo].join("|");
        if (!mapa[k]) {
          mapa[k] = {
            key: "g" + e.fila, nombre: e.nombre,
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
          key: "i" + e.fila, nombre: e.nombre,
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

  function viajesDe(tipo, destino, prod) {
    const fila = destino.filas[prod];
    if (!fila) return null;
    const k = fila + "|" + prod;
    if (state.pend[tipo][k]) return state.pend[tipo][k];
    const dia = destino.dias[state.fecha];
    // Un 0 escrito en la hoja no es un viaje.
    return ((dia && dia[prod]) || []).filter((v) => v !== 0);
  }

  function renderDespachos(tipo) {
    const lista = destinos(tipo, regDatos());
    state._destinos = lista;
    const conDatos = lista.filter((d) => PRODUCTOS.some((p) => (viajesDe(tipo, d, p.id) || []).length) ||
      PRODUCTOS.some((p) => state.pend[tipo][d.filas[p.id] + "|" + p.id]));
    // Lo ya guardado no se lista: solo aparece al pulsar "Corregir lo guardado".
    const corregir = state.corregir === tipo + "|" + state.fecha;
    const pendiente = (d) => PRODUCTOS.some((p) => state.pend[tipo][d.filas[p.id] + "|" + p.id]);
    const visibles = corregir ? conDatos : conDatos.filter(pendiente);
    const ocultos = conDatos.length - visibles.length;
    const n = Object.keys(state.pend[tipo]).length;

    $("regContent").innerHTML = `
      <form id="despachoForm" class="dispatch-form" autocomplete="off">
        <label class="field"><span>${tipo === "gasolineras" ? "Gasolinera" : "Cliente industrial"}</span>
          <input id="destInput" list="destList" placeholder="Escriba el nombre, ${tipo === "gasolineras" ? "código ARCH o cantón" : "RUC o comercializadora"}">
          <datalist id="destList">${lista.map((d) => `<option value="${esc(d.etiqueta)}"></option>`).join("")}</datalist>
        </label>
        ${PRODUCTOS.map((p) => `<label class="field"><span>${p.label} (galones)</span><input data-gal="${p.id}" type="number" step="any" inputmode="decimal" placeholder="Ej.: 9900"></label>`).join("")}
        <button class="button button-primary" type="submit">Agregar</button>
      </form>
      <div class="form-actions">
        <button id="guardarDespachos" class="button button-primary" type="button" ${n ? "" : "disabled"}>Guardar despachos${n ? " (" + n + " cambio" + (n === 1 ? "" : "s") + ")" : ""}</button>
        <button id="cancelarDespachos" class="button button-outline" type="button">Cancelar</button>
        ${ocultos ? `<button id="corregirDespachos" class="button button-light" type="button">Corregir lo guardado (${ocultos})</button>` : ""}
      </div>
      <div class="dispatch-list">
        ${visibles.length ? visibles.map((d) => tarjetaDespacho(tipo, d)).join("") : `<div class="empty-state">No hay despachos por guardar.</div>`}
      </div>`;
  }

  function tarjetaDespacho(tipo, d) {
    const pend = PRODUCTOS.some((p) => state.pend[tipo][d.filas[p.id] + "|" + p.id]);
    const filas = PRODUCTOS.filter((p) => d.filas[p.id]).map((p) => {
      const v = viajesDe(tipo, d, p.id) || [];
      return `<div class="prod-row"><span class="prod-name">${p.label}</span>
        ${v.map((x, i) => `<span class="chip">${nf.format(x)}<button type="button" title="Quitar" data-quitar="${esc(d.key)}|${p.id}|${i}">×</button></span>`).join("") || '<span class="muted-small">—</span>'}
        <span class="prod-total">${v.length ? nf.format(suma(v)) + " gal" : ""}</span></div>`;
    }).join("");
    return `<div class="dispatch-card${pend ? " pending" : ""}">
      <div class="dispatch-head"><div><div class="dispatch-title">${esc(d.nombre)}</div><div class="dispatch-sub">${esc(d.sub)}</div></div>${pend ? '<span class="muted-small">Sin guardar</span>' : ""}</div>
      ${filas}</div>`;
  }

  function agregarViaje(tipo) {
    const etiqueta = $("destInput").value.trim();
    const destino = state._destinos.find((d) => d.etiqueta === etiqueta) ||
      state._destinos.filter((d) => d.buscar.includes(norm(etiqueta))).reduce((a, d, _, arr) => (arr.length === 1 ? d : a), null);
    if (!destino) { aviso("Elija " + (tipo === "gasolineras" ? "una gasolinera" : "un cliente") + " de la lista.", true); $("destInput").focus(); return; }
    const casilla = (id) => $("despachoForm").querySelector(`[data-gal="${id}"]`);
    const nuevos = [];
    for (const p of PRODUCTOS) {
      const inp = casilla(p.id);
      if (inp.value.trim() === "" && !inp.validity.badInput) continue;
      const gal = Number(inp.value);
      if (!isFinite(gal) || gal <= 0) { aviso("Revise los galones de " + p.label + ".", true); inp.focus(); return; }
      if (!destino.filas[p.id]) { aviso("Esa gasolinera no tiene fila de " + p.label + " en la hoja.", true); inp.focus(); return; }
      nuevos.push({ prod: p.id, gal });
    }
    if (!nuevos.length) { aviso("Escriba los galones de Ecopaís, de Diésel o de ambos.", true); casilla(PRODUCTOS[0].id).focus(); return; }
    nuevos.forEach(({ prod, gal }) => {
      state.pend[tipo][destino.filas[prod] + "|" + prod] = (viajesDe(tipo, destino, prod) || []).concat([gal]);
    });
    renderRegistro();
    $("destInput").value = destino.etiqueta;
    casilla(nuevos[0].prod).focus();
  }

  function quitarViaje(tipo, ref) {
    const [key, prod, i] = ref.split("|");
    const destino = state._destinos.find((d) => d.key === key);
    if (!destino) return;
    const lista = (viajesDe(tipo, destino, prod) || []).slice();
    lista.splice(Number(i), 1);
    state.pend[tipo][destino.filas[prod] + "|" + prod] = lista;
    renderRegistro();
  }

  async function guardarDespachos(tipo, boton) {
    const cambios = Object.entries(state.pend[tipo]).map(([k, viajes]) => {
      const [fila, producto] = k.split("|");
      return { fila: Number(fila), producto, viajes };
    });
    if (!cambios.length) return;
    const clave = claveRegistro();
    if (!clave) return;
    const pend = state.pend[tipo];
    state.pend[tipo] = {};
    const ok = await enviar({ accion: "guardarDespachos", clave, fecha: state.fecha, tipo, cambios }, boton, "Despachos guardados.");
    if (!ok) { state.pend[tipo] = pend; render(); }
    else volverAlInicio();
  }

  /** Cancelar: borra lo escrito en la pestaña sin guardar nada. */
  function cancelarIngreso() {
    if (state.ocupado) return;
    if (state.pend[state.tab]) state.pend[state.tab] = {};
    state.corregir = "";
    renderRegistro();
    aviso("Ingreso cancelado: no se guardó nada.");
  }

  async function cerrarMes() {
    const a = state.activo;
    if (!window.confirm("¿Cerrar " + a.titulo + "?\n\nSe guardará una copia en el Histórico y el archivo quedará limpio para el mes siguiente. Esto no se puede deshacer desde la app.")) return;
    const clave = claveRegistro();
    if (!clave) return;
    const ok = await enviar({ accion: "cerrarMes", clave, mes: a.clave }, $("closeMonthButton"), a.titulo + " cerrado. Ya puede registrar el mes nuevo.");
    if (ok) { state.fecha = ""; state.pend = { gasolineras: {}, industriales: {} }; render(); }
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

  function eventos() {
    document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => irA(b.dataset.view)));
    document.querySelectorAll(".back-home").forEach((b) => b.addEventListener("click", () => {
      if (pendientes() && !window.confirm("Tiene despachos sin guardar. ¿Salir y descartarlos?")) return;
      volverAlInicio();
    }));
    $("refreshButton").addEventListener("click", sincronizar);
    $("monthSelect").addEventListener("change", (e) => cambiarMes(e.target.value));
    window.addEventListener("online", () => { pintarEstado(); sincronizar(); });
    window.addEventListener("offline", pintarEstado);

    $("regDate").addEventListener("change", (e) => {
      if (!e.target.value) return;
      if (pendientes() && !window.confirm("Tiene despachos sin guardar de otra fecha. ¿Descartarlos?")) { e.target.value = state.fecha; return; }
      state.pend = { gasolineras: {}, industriales: {} };
      state.fecha = e.target.value;
      const ant = state.activo.mesAnterior;
      if (ant && state.fecha.slice(0, 7) === ant.clave) {
        e.target.disabled = true;
        cargarAnterior().then((ok) => {
          e.target.disabled = false;
          if (!ok) state.fecha = "";
          renderRegistro();
        });
        return;
      }
      renderRegistro();
    });
    $("regTabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-tab]");
      if (!b) return;
      state.tab = b.dataset.tab;
      renderRegistro();
    });
    const cont = $("regContent");
    cont.addEventListener("submit", (e) => {
      e.preventDefault();
      if (e.target.id === "seccionForm") guardarSeccion(e.target);
      if (e.target.id === "despachoForm") agregarViaje(state.tab);
    });
    cont.addEventListener("input", (e) => {
      const inp = e.target;
      if (!inp.dataset || inp.dataset.original === undefined) return;
      inp.classList.toggle("changed", inp.value.trim() !== inp.dataset.original.trim());
      if (inp.dataset.tipo === "partes") {
        const v = partesDe(cont.querySelector("#seccionForm"), inp.dataset.campo);
        const t = cont.querySelector(`[data-total-de="${inp.dataset.campo}"]`);
        if (t) t.innerHTML = v === null ? "Revise los números." : textoTotalPartes(state.tab, inp.dataset.campo, v);
      }
      if (inp.dataset.tipo === "suma") {
        const v = leerSuma(inp.value);
        const t = cont.querySelector(`[data-total-de="${inp.dataset.campo}"]`);
        if (t) t.textContent = v === null ? "Revise el formato: 33937 + 42068" : "Total: " + fmt(v);
      }
    });
    cont.addEventListener("click", (e) => {
      const q = e.target.closest("[data-quitar]");
      if (q) { quitarViaje(state.tab, q.dataset.quitar); return; }
      if (e.target.id === "guardarDespachos") guardarDespachos(state.tab, e.target);
      if (e.target.id === "cancelarSeccion" || e.target.id === "cancelarDespachos") cancelarIngreso();
      if (e.target.id === "corregirSeccion" || e.target.id === "corregirDespachos") { state.corregir = state.tab + "|" + state.fecha; renderRegistro(); }
    });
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
    window.addEventListener("beforeunload", (e) => { if (pendientes()) { e.preventDefault(); e.returnValue = ""; } });
  }

  /* ---------------- inicio ---------------- */

  async function iniciar() {
    eventos();
    const k = store.get("clave");
    if (k) { $("regKey").value = k; $("regRemember").checked = true; }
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
    terminado: (texto) => { volverAlInicio(); aviso(texto); }
  };

  iniciar();
})();

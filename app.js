(() => {
  "use strict";

  const CONFIG = window.PORTAL_CONFIG || {};
  const $ = (id) => document.getElementById(id);

  const state = {
    module: null,
    transportSheet: null,
    records: [],
    caches: {
      transport: null,
      cldh: null,
      catastro: null
    }
  };

  const MODULES = {
    glp: {
      title: "GLP",
      eyebrow: "DISTRIBUIDORES GLP",
      description: "Busque por RUC, nombre del distribuidor, código ARCERNNR, cantón o parroquia.",
      placeholder: "Ej.: RUC o nombre del distribuidor",
      cache: "cldh"
    },
    cldh: {
      title: "CLDH",
      eyebrow: "DISTRIBUIDORES CLDH",
      description: "Busque por RUC, nombre del centro, código de registro, propietario, comercializadora o cantón. Se revisan Loja y Zamora.",
      placeholder: "Ej.: RUC, nombre o código de registro",
      cache: "cldh"
    },
    catastro: {
      title: "Catastro industrial",
      eyebrow: "CATASTRO INDUSTRIAL",
      description: "Busque por RUC, beneficiario, número de formulario, número de autorización, cantón o actividad.",
      placeholder: "Ej.: RUC, beneficiario o formulario",
      cache: "catastro"
    },
    cuantias: {
      title: "Cuantías domésticas",
      eyebrow: "CUANTÍAS DOMÉSTICAS",
      description: "Busque por RUC, beneficiario, número de formulario, número de autorización, cantón o actividad.",
      placeholder: "Ej.: RUC, beneficiario o formulario",
      cache: "catastro"
    }
  };

  function normalize(value) {
    return String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("es")
      .replace(/\s+/g, " ")
      .trim();
  }

  function safeText(value) {
    if (value === null || value === undefined) return "";
    if (typeof value === "object") return JSON.stringify(value);
    return String(value).trim();
  }

  function showMessage(message) {
    $("message").textContent = message;
    $("message").classList.remove("hidden");
  }

  function hideMessage() {
    $("message").textContent = "";
    $("message").classList.add("hidden");
  }

  function setConnection() {
    const status = $("connectionStatus");
    if (navigator.onLine) {
      status.textContent = "● Con internet";
      status.classList.remove("offline");
    } else {
      status.textContent = "● Sin conexión";
      status.classList.add("offline");
    }
  }

  function setCache(name, value) {
    state.caches[name] = value;
    try {
      localStorage.setItem("portalConsultas_" + name, JSON.stringify(value));
      // Esta marca solo se actualiza cuando la descarga desde Apps Script fue exitosa.
      localStorage.setItem("portalConsultas_sync_" + name, new Date().toISOString());
    } catch (_) {}
  }

  function getSyncTimestamp(name) {
    try { return localStorage.getItem("portalConsultas_sync_" + name); } catch (_) { return null; }
  }

  function formatSyncTimestamp(value) {
    if (!value) return "fecha no registrada";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "fecha no registrada";
    return new Intl.DateTimeFormat("es-EC", {
      timeZone: "America/Guayaquil",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(date);
  }

  function getCache(name) {
    if (state.caches[name]) return state.caches[name];
    try {
      const saved = localStorage.getItem("portalConsultas_" + name);
      if (saved) state.caches[name] = JSON.parse(saved);
    } catch (_) {}
    return state.caches[name];
  }

  function jsonp(url, timeoutMs = 25000) {
    return new Promise((resolve, reject) => {
      if (!url || url.includes("PEGA_AQUI")) {
        reject(new Error("Falta configurar la URL de Apps Script."));
        return;
      }

      const callback = "__portalJsonp_" + Date.now() + "_" + Math.floor(Math.random() * 100000);
      const script = document.createElement("script");
      let timer;

      const cleanup = () => {
        clearTimeout(timer);
        try { delete window[callback]; } catch (_) { window[callback] = undefined; }
        script.remove();
      };

      window[callback] = (data) => {
        cleanup();
        if (!data || data.error) reject(new Error(data?.message || "Apps Script devolvió un error."));
        else resolve(data);
      };

      script.onerror = () => {
        cleanup();
        reject(new Error("No se pudo conectar con Apps Script. Revise la URL y los permisos de implementación."));
      };

      timer = setTimeout(() => {
        cleanup();
        reject(new Error("Se agotó el tiempo de espera de Apps Script."));
      }, timeoutMs);

      script.src = url + (url.includes("?") ? "&" : "?") +
        "callback=" + encodeURIComponent(callback) + "&t=" + Date.now();
      document.head.appendChild(script);
    });
  }

  async function fetchJson(url) {
    const response = await fetch(url + (url.includes("?") ? "&" : "?") + "t=" + Date.now(), {
      cache: "no-store"
    });
    if (!response.ok) throw new Error("La consulta devolvió HTTP " + response.status);
    const data = await response.json();
    if (!data || data.error) throw new Error(data?.message || "Respuesta no válida.");
    return data;
  }

  // Descarga forzada de cada archivo (solo con el botón Sincronizar o la primera vez).
  const DATA_SOURCES = {
    transport: {
      label: "Transporte",
      download: async () => {
        const data = await jsonp(CONFIG.transporteApi);
        if (!Array.isArray(data.sheets)) throw new Error("La respuesta de Transporte no contiene hojas.");
        return data;
      }
    },
    cldh: {
      label: "GLP y CLDH",
      download: async () => {
        const data = await fetchJson(CONFIG.cldhGlpApi);
        if (!data.hojas) throw new Error("La respuesta de GLP/CLDH no contiene hojas.");
        return data;
      }
    },
    catastro: {
      label: "Catastro y Cuantías",
      download: async () => {
        const data = await jsonp(CONFIG.catastroApi);
        if (!data.hojas) throw new Error("La respuesta del tercer Sheets no contiene hojas.");
        return data;
      }
    }
  };

  async function downloadData(name) {
    if (!navigator.onLine) throw new Error("No hay conexión a internet.");
    const data = await DATA_SOURCES[name].download();
    setCache(name, data);
    updateDataInfo();
    return data;
  }

  // Usa la copia guardada; solo descarga si todavía no existe ninguna.
  async function ensureData(name) {
    const saved = getCache(name);
    if (saved) return saved;
    if (!navigator.onLine) {
      throw new Error("No hay datos guardados de " + DATA_SOURCES[name].label + ". Conéctese a internet para sincronizar.");
    }
    return downloadData(name);
  }

  const loadTransport = () => ensureData("transport");
  const loadCldh = () => ensureData("cldh");
  const loadCatastro = () => ensureData("catastro");

  function rowToFields(headers, row) {
    const fields = {};
    headers.forEach((header, index) => {
      const label = safeText(header) || ("Columna " + (index + 1));
      const value = fixLostZero(label, safeText(row[index]));
      if (value !== "") fields[label] = value;
    });
    return fields;
  }

  // Google Sheets guarda el RUC y los teléfonos como número y borra el cero inicial
  // ("0701234567001" queda "701234567001", "0991234567" queda "991234567").
  // Se devuelve el cero para mostrarlos y buscarlos completos.
  function fixLostZero(label, value) {
    if (!/^\d+$/.test(value)) return value;
    // Ningún RUC válido tiene 12 dígitos.
    if (/\bRUC\b/i.test(label)) return value.length === 12 ? "0" + value : value;
    if (/TEL[EÉ]FONO|CELULAR/i.test(label)) {
      // Celular: 09XXXXXXXX (10 dígitos). Fijo con código de provincia: 0[2-7]XXXXXXX (9 dígitos).
      if (value.length === 9 && value[0] === "9") return "0" + value;
      if (value.length === 8 && /^[2-7]/.test(value)) return "0" + value;
    }
    return value;
  }

  function rowsFromSheet(sheet, source) {
    if (!sheet || sheet.error || !Array.isArray(sheet.filas)) return [];
    const headers = Array.isArray(sheet.encabezados) ? sheet.encabezados : [];
    return sheet.filas
      .filter(row => {
        const first = normalize(row?.[0] || "");
        const second = normalize(row?.[1] || "");
        // Algunas hojas repiten sus encabezados entre bloques; no son registros.
        return !(first === "nro." || first === "nro" || first === "no.") || !second.includes("beneficiario");
      })
      .map((row, index) => {
        const fields = rowToFields(headers, row);
        const moduleKey = source === "GLP" ? "glp"
          : source.startsWith("CLDH") ? "cldh"
          : source === "Catastro industrial" ? "catastro"
          : source === "Cuantías domésticas" ? "cuantias" : "";
        return {
          title: firstValue(fields, ["NOMBRE BENEFICIARIO", "NOMBRE C/D", "DISTRIBUIDOR", "PROPIETARIO", "BENEFICIARIO"]) || (source + " · Registro " + (index + 1)),
          source,
          moduleKey,
          fields
        };
      });
  }

  function firstValue(fields, names) {
    const entries = Object.entries(fields);
    for (const wanted of names) {
      const found = entries.find(([key, value]) => normalize(key) === normalize(wanted) && value);
      if (found) return found[1];
    }
    return "";
  }

  // Campos conservados en los datos, pero excluidos de la ficha visible.
  // Las coordenadas se mantienen internamente para generar el enlace al mapa.
  const HIDDEN_FIELDS = {
    glp: ["CODIGO EXTERNO", "LATITUD X", "LONGITUD Y", "FECHA CREACION", "ARTICULO 43"],
    cldh: ["CORREO ELECTRONICO", "COLUMNA 17"],
    cuantias: [
      "NRO FORMULARIO",
      "CORREO ELECTRONICO",
      "VOL. MENSUAL DGS",
      "NRO. COMPROBANTE",
      "EVALUADOR",
      // FECHA DE INGRESO se oculta, pero se sigue usando para calcular la FECHA DE VENCIMIENTO.
      "FECHA DE INGRESO",
      "MEDIO DE VERIFICACION",
      "FUNCIONARIO",
      "FECHA Y HORA DE RESPUESTA",
      "FECHA Y HORA DE RECEPCION",
      "FECHA DE SOLICITUD",
      "PERIODO"
    ],
    catastro: [
      "Nº FORMULARIO",
      "TELEFONO",
      "CORREO",
      "VOL MENSUAL DD1",
      "VOL MENSUAL DGS",
      "VOL MENSUAL FUEL-OIL",
      "COMPROBANTE",
      "ESTADO",
      "FUNCIONARIO",
      "PERIODO"
    ],
    transporteVehiculosGlp: [
      "N° ACTA",
      "TRAMITE EXTERNO",
      "COMPROBANTE DE INGRESO RECAUDACION",
      "PERMISO CUERPO DE BOMBEROS",
      "SICOHI",
      "VEHICULOS VINCULADOS",
      "COLUMNA K",
      "COLUMNA 11",
      "PAGO FUERA DOCUMENTO EXTERNO ACTA"
    ],
    transporteAutotanques: ["ACTA", "PAGO", "SICOHI", "DOCUMENTO EXTERNO"],
    transporteCisternas: ["ACTA", "N° ACTA", "NUMERO DE TRAMITE", "COMPROBANTE DE PAGO"]
  };

  // Identifica la hoja de Transporte para aplicar sus reglas propias.
  function transportSheetKind(sheetName) {
    const name = normalize(sheetName);
    if (name.includes("plataforma")) return "plataformas";
    if (name.includes("cisterna")) return "cisternas";
    if (name.includes("vehiculo")) return "vehiculos";
    if (name.includes("autotanque")) return "autotanques";
    return "";
  }

  function fieldKey(value) {
    return normalize(value).replace(/[^a-z0-9]+/g, "");
  }

  function visibleFields(record) {
    const moduleKey = record.moduleKey || state.module;
    let hidden = HIDDEN_FIELDS[moduleKey] || [];

    // En Transporte cada hoja tiene su propia lista de campos ocultos.
    if (moduleKey === "transporte") {
      const kind = record.sheetKind || transportSheetKind(safeText(record.source).split(" · ")[0]);
      if (kind === "vehiculos") hidden = HIDDEN_FIELDS.transporteVehiculosGlp;
      if (kind === "autotanques") hidden = HIDDEN_FIELDS.transporteAutotanques;
      if (kind === "cisternas") hidden = HIDDEN_FIELDS.transporteCisternas;
    }

    const hiddenKeys = hidden.map(fieldKey).filter(Boolean);
    return Object.entries(record.fields || {}).filter(([key]) => {
      const normalizedKey = fieldKey(key);
      // El campo NRO. es un consecutivo interno y no se muestra en ningún módulo.
      if (normalizedKey === "nro" || normalizedKey === "numero") return false;
      // En Cuantías se reemplaza VIGENCIA (por ejemplo, "180 DÍAS")
      // por la fecha de vencimiento calculada que se muestra más abajo.
      if (moduleKey === "cuantias" && normalizedKey === "vigencia") return false;
      // No mostrar columnas sin encabezado o con nombres genéricos del Apps Script.
      const genericColumn = !normalizedKey || /^columna(?:[a-z]|\d+)?$/.test(normalizedKey);
      if (genericColumn) return false;
      return !hiddenKeys.some(hiddenKey =>
        normalizedKey === hiddenKey ||
        (hiddenKey.length >= 5 && normalizedKey.startsWith(hiddenKey))
      );
    });
  }

  function getCoordinate(fields, kind) {
    const aliases = kind === "lat"
      ? ["LATITUD", "LATITUD X", "LAT", "LATITUDE"]
      : ["LONGITUD", "LONGITUD Y", "LON", "LNG", "LONGITUDE"];
    for (const alias of aliases) {
      const found = Object.entries(fields || {}).find(([key, value]) =>
        normalize(key) === normalize(alias) && safeText(value) !== ""
      );
      if (found) {
        const number = Number(safeText(found[1]).replace(",", "."));
        if (Number.isFinite(number)) return number;
      }
    }
    return null;
  }

  function mapUrl(record) {
    const fields = record.fields || {};
    const latitude = getCoordinate(fields, "lat");
    const longitude = getCoordinate(fields, "lon");
    if (latitude !== null && longitude !== null && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180) {
      return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(latitude + "," + longitude);
    }

    const locationParts = [];
    for (const key of ["UBICACION", "DIRECCION", "DIRECCION DEL ESTABLECIMIENTO", "PARROQUIA", "CANTON", "PROVINCIA"]) {
      const value = firstValue(fields, [key]);
      if (value && !locationParts.includes(value)) locationParts.push(value);
    }
    const place = locationParts.length ? locationParts.join(", ") : (record.title || "");
    return place ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(place) : "";
  }

  function recordsForCldh(moduleKey, data) {
    if (moduleKey === "glp") return rowsFromSheet(data.hojas.GLP, "GLP");
    return [
      ...rowsFromSheet(data.hojas.CLDH_LOJA, "CLDH · Loja"),
      ...rowsFromSheet(data.hojas.CLDH_ZAMORA, "CLDH · Zamora")
    ];
  }

  function recordsForCatastro(moduleKey, data) {
    if (moduleKey === "catastro") {
      return rowsFromSheet(data.hojas.CATASTRO_INDUSTRIAL, "Catastro industrial");
    }
    return rowsFromSheet(data.hojas.CUANTIAS_DOMESTICAS, "Cuantías domésticas");
  }

  function recordYear(record) {
    const fields = record.fields || {};
    for (const [key, value] of Object.entries(fields)) {
      const label = normalize(key);
      if (!/(fecha|date|periodo|ano|anio|mes)/.test(label)) continue;
      const match = safeText(value).match(/\b(20\d{2})\b/);
      if (match) return Number(match[1]);
    }
    const sourceMatch = safeText(record.source).match(/\b(20\d{2})\b/);
    if (sourceMatch) return Number(sourceMatch[1]);

    // El "Registro principal" de Transporte no tiene columnas de fecha ni año en el título,
    // pero sus códigos ARCH lo incluyen (ARCH-VGLP-DDLO-2026-LBA8123, ARCH-2026-47-042610).
    // Se toma el año más reciente encontrado en esos códigos.
    let codeYear = null;
    for (const value of Object.values(fields)) {
      const codes = safeText(value).match(/\bARCH(?:-[A-Z0-9]+)+/gi) || [];
      codes.forEach(code => {
        (code.match(/(?:^|-)(20\d{2})(?=-|$)/g) || []).forEach(part => {
          const year = Number(part.replace("-", ""));
          if (codeYear === null || year > codeYear) codeYear = year;
        });
      });
    }
    return codeYear;
  }

  function recordsForTransport(sheet) {
    const records = [];
    let order = 0;
    (sheet.sections || []).forEach(section => {
      (section.records || []).forEach((record, index) => {
        const fields = {};
        Object.entries(record.fields || {}).forEach(([key, value]) => {
          const text = safeText(value);
          if (text !== "") fields[key] = text;
        });
        const item = {
          title: firstValue(fields, TRANSPORT_PLATE_FIELDS) ||
            firstValue(fields, ["PROPIETARIO", "NOMBRE", "RAZÓN SOCIAL", "RAZON SOCIAL"]) ||
            (sheet.name + " · Registro " + (index + 1)),
          source: section.title ? (sheet.name + " · " + section.title) : sheet.name,
          moduleKey: "transporte",
          sheetKind: transportSheetKind(sheet.name),
          fields,
          order: order++
        };
        item.year = recordYear(item);
        records.push(item);
      });
    });

    // Una ficha por vehículo: de cada placa se toma su registro más reciente.
    // Si ya renovó (por ejemplo en 2027) se muestra ese registro; si no, el del año anterior.
    // No depende de la fecha en que se suba la información.
    const latestByPlate = new Map();
    const withoutPlate = [];
    records.forEach(record => {
      const plate = fieldKey(firstValue(record.fields, TRANSPORT_PLATE_FIELDS));
      if (!plate) { withoutPlate.push(record); return; }
      const current = latestByPlate.get(plate);
      const year = record.year ?? -Infinity;
      const currentYear = current ? (current.year ?? -Infinity) : null;
      // A igual año gana el registro que aparece más abajo en la hoja.
      if (!current || year > currentYear || (year === currentYear && record.order > current.order)) {
        latestByPlate.set(plate, record);
      }
    });

    // Se muestran los vehículos cuyo último registro es del periodo vigente o del anterior
    // (este último aparece como CADUCADO); los más antiguos se ocultan solos.
    const minimumYear = transportPeriodYear() - 1;
    return [...latestByPlate.values(), ...withoutPlate]
      .filter(record => Number.isInteger(record.year) && record.year >= minimumYear)
      .sort((a, b) => a.order - b.order);
  }

  const TRANSPORT_PLATE_FIELDS = ["PLACA", "PLACA CABEZAL", "AUTOTANQUE"];

  // El registro de un año vale hasta el 30 de junio del año siguiente.
  // Del 1 de enero al 30 de junio el periodo vigente es el del año anterior;
  // desde el 1 de julio pasa a ser el del año en curso.
  function transportPeriodYear() {
    const today = ecuadorTodayUtc();
    return today.getUTCMonth() >= 6 ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
  }

  function transportComplianceInfo(record) {
    // En Plataformas solo se muestra el último registro, sin etiqueta de vigencia.
    if (record.sheetKind === "plataformas" || !Number.isInteger(record.year)) return null;
    const expiry = "30/06/" + (record.year + 1);
    if (record.year >= transportPeriodYear()) {
      return { status: "VIGENTE · HASTA " + expiry, tone: "good", expiry };
    }
    return { status: "CADUCADO · VENCIÓ EL " + expiry, tone: "bad", expiry };
  }

  // Propietario de la cisterna según su código: LG-xx pertenece a LOJAGAS.
  function cisternOwner(fields) {
    const code = firstValue(fields, ["CISTERNA", "CESTERNA"]);
    if (!code) return "";
    return /^\s*LG(?![A-Z])/i.test(code) ? "LOJAGAS" : "PROPIETARIO EXTERNO";
  }

  // Cruce de Vehículos GLP con el archivo GLP: por el nombre del depósito vinculado
  // (sin importar el orden de las palabras) y, si el dueño tiene varios depósitos,
  // por el cantón de UBICACIÓN. Si no queda exactamente uno, no se adivina.
  let glpDepotIndex = { source: null, byName: new Map() };

  function depotNameKey(value) {
    return normalize(value).replace(/[^a-z0-9 ]+/g, " ").split(" ").filter(Boolean).sort().join(" ");
  }

  function findGlpDepot(record) {
    const data = getCache("cldh");
    const glpSheet = data?.hojas?.GLP;
    if (!glpSheet) return null;
    if (glpDepotIndex.source !== glpSheet) {
      const byName = new Map();
      rowsFromSheet(glpSheet, "GLP").forEach(depot => {
        const key = depotNameKey(firstValue(depot.fields, ["DISTRIBUIDOR"]));
        if (!key) return;
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(depot);
      });
      glpDepotIndex = { source: glpSheet, byName };
    }

    const key = depotNameKey(firstValue(record.fields, ["DEPÓSITO VINCULADO"]));
    const candidates = key ? (glpDepotIndex.byName.get(key) || []) : [];
    if (candidates.length === 1) return candidates[0];
    if (candidates.length > 1) {
      const canton = normalize(firstValue(record.fields, ["UBICACIÓN"]));
      const sameCanton = canton
        ? candidates.filter(depot => normalize(firstValue(depot.fields, ["CANTÓN"])) === canton)
        : [];
      if (sameCanton.length === 1) return sameCanton[0];
    }
    return null;
  }

  function isExcludedTransportSheet(name) {
    const value = normalize(name).replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    return value === "calibracion_medidores_masicos" ||
      value === "insp_valvulas_de_seguridad";
  }

  function parseLocalDate(value) {
    const text = safeText(value);
    if (!text) return null;
    let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (match) return validUtcDate(Number(match[1]), Number(match[2]), Number(match[3]));

    match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (!match) return null;
    let a = Number(match[1]);
    let b = Number(match[2]);
    const year = Number(match[3]);
    // Si el segundo componente supera 12, el texto está en formato MM/DD/YYYY.
    // En los demás casos se prioriza DD/MM/YYYY (hoja configurada para Ecuador).
    let day, month;
    if (b > 12 && a <= 12) { month = a; day = b; }
    else { day = a; month = b; }
    return validUtcDate(year, month, day);
  }

  function validUtcDate(year, month, day) {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return date;
  }

  function ecuadorTodayUtc() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Guayaquil", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const part = type => Number(parts.find(item => item.type === type)?.value);
    return validUtcDate(part("year"), part("month"), part("day"));
  }

  function complianceInfo(record) {
    if (record?.moduleKey === "transporte") return transportComplianceInfo(record);
    if (!record || !["catastro", "cuantias"].includes(record.moduleKey)) return null;
    const fields = record.fields || {};
    const today = ecuadorTodayUtc();

    if (record.moduleKey === "cuantias") {
      const entryValue = firstValue(fields, ["FECHA DE INGRESO"]);
      const validityValue = firstValue(fields, ["VIGENCIA"]);
      const entryDate = parseLocalDate(entryValue);
      const daysMatch = safeText(validityValue).match(/(\d+)/);
      if (!entryDate || !daysMatch) return { status: "SIN INFORMACIÓN", tone: "unknown", expiry: "No disponible" };
      const days = Number(daysMatch[1]);
      if (!Number.isFinite(days) || days <= 0) return { status: "SIN INFORMACIÓN", tone: "unknown", expiry: "No disponible" };
      const expiry = new Date(entryDate.getTime());
      expiry.setUTCDate(expiry.getUTCDate() + days);
      const expiryText = new Intl.DateTimeFormat("es-EC", {
        timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric"
      }).format(expiry);
      if (today < entryDate) return { status: "AÚN NO VIGENTE", tone: "pending", expiry: expiryText };
      if (today <= expiry) return { status: "VIGENTE", tone: "good", expiry: expiryText };
      return { status: "CADUCADO", tone: "bad", expiry: expiryText };
    }

    const startValue = firstValue(fields, ["FECHA INICIO AUT"]);
    const endValue = firstValue(fields, ["FECHA FIN AUT"]);
    const normalizedEnd = normalize(endValue);
    const startDate = parseLocalDate(startValue);
    if (/^indef/.test(normalizedEnd)) {
      if (startDate && today < startDate) {
        return { status: "AÚN NO VIGENTE", tone: "pending", expiry: "Indefinido" };
      }
      return { status: "VIGENTE · INDEFINIDO", tone: "good", expiry: "Indefinido" };
    }
    const endDate = parseLocalDate(endValue);
    if (!startDate || !endDate) return { status: "SIN INFORMACIÓN", tone: "unknown", expiry: "No disponible" };
    const expiryText = new Intl.DateTimeFormat("es-EC", {
      timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric"
    }).format(endDate);
    if (today < startDate) return { status: "AÚN NO VIGENTE", tone: "pending", expiry: expiryText };
    if (today <= endDate) return { status: "VIGENTE", tone: "good", expiry: expiryText };
    return { status: "CADUCADO", tone: "bad", expiry: expiryText };
  }

  function displayFields(record) {
    const fields = visibleFields(record);
    if (record.moduleKey === "transporte") {
      if (record.sheetKind === "cisternas") {
        const owner = cisternOwner(record.fields || {});
        if (owner) return [...fields, ["PROPIETARIO DE LA CISTERNA", owner]];
      }
      if (record.sheetKind === "vehiculos") {
        const depot = findGlpDepot(record);
        if (!depot) return [...fields, ["DEPÓSITO EN GLP", "No identificado en el archivo GLP"]];
        const address = [
          firstValue(depot.fields, ["DIRECCIÓN DEL DEPÓSITO"]),
          firstValue(depot.fields, ["PARROQUIA"]),
          firstValue(depot.fields, ["CANTÓN"])
        ].filter(Boolean).join(", ");
        return [
          ...fields,
          ["CÓDIGO DEL DEPÓSITO", firstValue(depot.fields, ["CÓDIGO ARCERNNR"]) || "No registrado"],
          ["DIRECCIÓN DEL DEPÓSITO", address || "No registrada"]
        ];
      }
      return fields;
    }
    const info = complianceInfo(record);
    if (!info) return fields;
    if (record.moduleKey === "cuantias") {
      return [...fields, ["FECHA DE VENCIMIENTO", info.expiry]];
    }
    return fields;
  }

  function moduleCacheName(moduleKey) {
    if (moduleKey === "transporte") return "transport";
    return MODULES[moduleKey]?.cache || null;
  }

  function syncLine(name) {
    const label = DATA_SOURCES[name].label;
    return getCache(name)
      ? label + " · Última sincronización: " + formatSyncTimestamp(getSyncTimestamp(name))
      : label + " · Sin sincronizar";
  }

  // El botón Sincronizar y su fecha solo aparecen dentro de cada módulo.
  function updateDataInfo() {
    const button = $("refreshButton");
    const info = $("dataInfo");
    const name = state.module ? moduleCacheName(state.module) : null;
    renderModuleAvailability();

    if (!name) {
      button.classList.add("hidden");
      info.textContent = navigator.onLine ? "" : "Sin conexión: solo puede abrir los módulos que ya sincronizó.";
      return;
    }

    button.classList.remove("hidden");
    if (!button.dataset.busy) {
      button.textContent = "↻ Sincronizar " + DATA_SOURCES[name].label;
      button.disabled = !navigator.onLine;
    }

    const lines = [syncLine(name)];
    if (name === "transport") lines.push(syncLine("cldh") + " (depósitos de Vehículos GLP)");
    if (name === "cldh") lines.push("GLP y CLDH vienen del mismo archivo y se sincronizan juntos.");
    if (name === "catastro") lines.push("Catastro y Cuantías vienen del mismo archivo y se sincronizan juntos.");
    if (!navigator.onLine) lines.push("Sin conexión: se muestra la copia guardada.");
    info.textContent = lines.join("\n");
  }

  // Sin internet solo se puede entrar a los módulos que ya tienen copia guardada.
  function renderModuleAvailability() {
    document.querySelectorAll("[data-module]").forEach(button => {
      const locked = !navigator.onLine && !getCache(moduleCacheName(button.dataset.module));
      button.disabled = locked;
      button.classList.toggle("module-locked", locked);
      let note = button.querySelector(".module-lock");
      if (locked && !note) {
        note = document.createElement("small");
        note.className = "module-lock";
        note.textContent = "Sin datos guardados · conéctese para sincronizar";
        button.querySelector(".module-copy")?.appendChild(note);
      } else if (!locked && note) {
        note.remove();
      }
    });
  }

  // Sincroniza solo el archivo del módulo abierto.
  // Transporte descarga también el archivo GLP, que usa Vehículos GLP para los depósitos.
  async function syncCurrentModule() {
    const name = moduleCacheName(state.module);
    if (!name) return;
    const button = $("refreshButton");
    const names = name === "transport" ? ["transport", "cldh"] : [name];
    button.dataset.busy = "1";
    button.disabled = true;
    button.textContent = "Sincronizando…";
    hideMessage();

    const results = await Promise.allSettled(names.map(downloadData));
    const failures = results
      .map((result, index) => result.status === "rejected"
        ? DATA_SOURCES[names[index]].label + ": " + result.reason.message : null)
      .filter(Boolean);

    delete button.dataset.busy;
    updateDataInfo();
    if (failures.length) showMessage("No se pudo sincronizar. " + failures.join(" | "));
    else showMessage(DATA_SOURCES[name].label + " se sincronizó correctamente.");

    if (results[0].status !== "fulfilled") return;
    if (state.module === "transporte") {
      if (state.transportSheet) await openTransportSheet(state.transportSheet.name);
      else renderTransportSheets();
    } else if (state.module) {
      await openSearchModule(state.module);
    }
  }

  function hideViews() {
    ["homeView", "transportView", "searchView"].forEach(id => $(id).classList.add("hidden"));
  }

  function showHome() {
    state.module = null;
    state.transportSheet = null;
    state.records = [];
    hideViews();
    $("homeView").classList.remove("hidden");
    hideMessage();
    $("searchInput").value = "";
    $("results").innerHTML = '<div class="empty-state">Los resultados aparecerán aquí después de pulsar Buscar.</div>';
    $("resultCount").textContent = "Escriba un dato y pulse Buscar.";
    updateDataInfo();
  }

  async function openModule(moduleKey) {
    hideMessage();
    state.module = moduleKey;
    state.transportSheet = null;
    updateDataInfo();

    if (moduleKey === "transporte") {
      hideViews();
      $("transportView").classList.remove("hidden");
      $("transportSheets").innerHTML = '<div class="empty-state">Cargando hojas de Transporte…</div>';
      try {
        await loadTransport();
        renderTransportSheets();
        // La primera vez también se guarda el archivo GLP para los depósitos de Vehículos GLP.
        if (!getCache("cldh") && navigator.onLine) loadCldh().catch(() => {});
      } catch (error) {
        $("transportSheets").innerHTML = '<div class="empty-state">No fue posible cargar las hojas. ' + escapeHtml(error.message) + '</div>';
      }
      return;
    }

    await openSearchModule(moduleKey);
  }

  function renderTransportSheets() {
    const data = getCache("transport");
    const container = $("transportSheets");
    container.innerHTML = "";
    if (!data || !Array.isArray(data.sheets) || !data.sheets.length) {
      container.innerHTML = '<div class="empty-state">No hay hojas disponibles de Transporte.</div>';
      return;
    }

    const availableSheets = data.sheets.filter(sheet => !isExcludedTransportSheet(sheet.name));
    if (!availableSheets.length) {
      container.innerHTML = '<div class="empty-state">No hay consultas de Transporte disponibles.</div>';
      return;
    }
    availableSheets.forEach((sheet, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "sheet-button";

      const symbol = document.createElement("span");
      symbol.className = "sheet-symbol";
      symbol.textContent = "T";

      const copy = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = sheet.name;
      const count = document.createElement("div");
      count.className = "muted-small";
      const sheetRecords = recordsForTransport(sheet);
      const years = sheetRecords.map(record => record.year).filter(year => Number.isInteger(year));
      const minYear = years.length ? Math.min(...years) : null;
      const maxYear = years.length ? Math.max(...years) : null;
      count.textContent = sheetRecords.length + " vehículos" +
        (maxYear ? " · " + (minYear === maxYear ? maxYear : minYear + "–" + maxYear) : "");
      copy.append(name, count);
      button.append(symbol, copy);
      button.addEventListener("click", () => openTransportSheet(sheet.name));
      container.appendChild(button);
    });
  }

  // Ayudas de búsqueda según las columnas que realmente tiene cada hoja de Transporte.
  const TRANSPORT_SEARCH_HELP = {
    autotanques: {
      description: "Busque por placa, propietario o número de certificado.",
      placeholder: "Ej.: placa o propietario"
    },
    vehiculos: {
      description: "Busque por placa, código ARC, propietario, comercializadora o depósito vinculado.",
      placeholder: "Ej.: placa, código ARC o propietario"
    },
    cisternas: {
      description: "Busque por placa del autotanque o de la cisterna, o por número de certificado.",
      placeholder: "Ej.: placa del autotanque o de la cisterna"
    },
    plataformas: {
      description: "Busque por placa del cabezal, código ARCH, número de plataforma o propietario.",
      placeholder: "Ej.: placa del cabezal o propietario"
    },
    default: {
      description: "Busque por placa, propietario o cualquier dato de esta hoja.",
      placeholder: "Ej.: placa o propietario"
    }
  };

  async function openTransportSheet(sheetName) {
    const data = getCache("transport");
    const sheet = data?.sheets?.find(item => item.name === sheetName);
    if (!sheet) {
      showMessage("No se encontró la hoja seleccionada.");
      return;
    }
    state.transportSheet = sheet;
    state.records = recordsForTransport(sheet);
    const help = TRANSPORT_SEARCH_HELP[transportSheetKind(sheet.name)] || TRANSPORT_SEARCH_HELP.default;
    showSearchView("transporte", sheet.name, help.description, help.placeholder);
    // Vehículos GLP necesita el archivo GLP para mostrar el depósito y su mapa.
    if (transportSheetKind(sheet.name) === "vehiculos" && !getCache("cldh")) {
      try { await loadCldh(); } catch (_) { /* La ficha indicará que el depósito no se identificó. */ }
    }
  }

  async function openSearchModule(moduleKey) {
    const config = MODULES[moduleKey];
    hideViews();
    $("searchView").classList.remove("hidden");
    $("moduleEyebrow").textContent = config.eyebrow;
    $("searchTitle").textContent = config.title;
    $("searchDescription").textContent = config.description;
    $("searchInput").placeholder = config.placeholder;
    $("searchInput").value = "";
    $("resultScope").textContent = "";
    $("resultCount").textContent = "Escriba un dato y pulse Buscar.";
    $("results").innerHTML = '<div class="empty-state">Los resultados aparecerán aquí después de pulsar Buscar.</div>';
    $("searchInput").focus();

    try {
      if (config.cache === "cldh") {
        const data = await loadCldh();
        state.records = recordsForCldh(moduleKey, data);
      } else {
        const data = await loadCatastro();
        state.records = recordsForCatastro(moduleKey, data);
      }
      $("resultScope").textContent = state.records.length + " registros disponibles";
    } catch (error) {
      state.records = [];
      showMessage("No se pudieron cargar los datos de " + config.title + ". " + error.message);
    }
  }

  function showSearchView(moduleKey, title, description, placeholder) {
    hideViews();
    $("searchInput").placeholder = placeholder;
    $("searchView").classList.remove("hidden");
    $("moduleEyebrow").textContent = "TRANSPORTE";
    $("searchTitle").textContent = title;
    $("searchDescription").textContent = description;
    $("searchInput").value = "";
    $("resultCount").textContent = "Escriba un dato y pulse Buscar.";
    $("resultScope").textContent = state.records.length + " registros disponibles";
    $("results").innerHTML = '<div class="empty-state">Los resultados aparecerán aquí después de pulsar Buscar.</div>';
    $("searchInput").focus();
  }

  function complianceGroupKey(record) {
    const fields = record.fields || {};
    const ruc = normalize(firstValue(fields, ["RUC", "NUMERO RUC", "R.U.C."]));
    const beneficiary = normalize(firstValue(fields, ["NOMBRE BENEFICIARIO", "BENEFICIARIO", "RAZON SOCIAL", "NOMBRE"]));
    return [record.moduleKey, ruc, beneficiary].filter(Boolean).join("|") || normalize(record.title);
  }

  function complianceDateForSort(record) {
    const fields = record.fields || {};
    const value = record.moduleKey === "cuantias"
      ? firstValue(fields, ["FECHA DE INGRESO"])
      : firstValue(fields, ["FECHA INICIO AUT"]);
    return parseLocalDate(value)?.getTime() || 0;
  }

  // En Catastro y Cuantías se priorizan las autorizaciones vigentes por beneficiario.
  // Si no hay ninguna vigente, se conserva únicamente el registro más reciente.
  function prioritizeCurrentComplianceRecords(matchingRecords) {
    if (!matchingRecords.length) return matchingRecords;
    const moduleKey = matchingRecords[0].moduleKey;
    if (!["catastro", "cuantias"].includes(moduleKey)) return matchingRecords;

    const allByGroup = new Map();
    state.records.filter(record => record.moduleKey === moduleKey).forEach(record => {
      const key = complianceGroupKey(record);
      if (!allByGroup.has(key)) allByGroup.set(key, []);
      allByGroup.get(key).push(record);
    });

    const matchingByGroup = new Map();
    matchingRecords.forEach(record => {
      const key = complianceGroupKey(record);
      if (!matchingByGroup.has(key)) matchingByGroup.set(key, []);
      matchingByGroup.get(key).push(record);
    });

    const prioritized = [];
    matchingByGroup.forEach((matches, key) => {
      const all = allByGroup.get(key) || matches;
      const active = all.filter(record => {
        const status = complianceInfo(record)?.status || "";
        return status === "VIGENTE" || status.startsWith("VIGENTE ·");
      });

      if (active.length) {
        const activeSet = new Set(active);
        matches.filter(record => activeSet.has(record)).forEach(record => prioritized.push(record));
        return;
      }

      const latest = [...all].sort((a, b) => complianceDateForSort(b) - complianceDateForSort(a))[0];
      if (latest && matches.includes(latest)) prioritized.push(latest);
      else if (latest) {
        // Si la búsqueda fue por un dato histórico concreto, se respeta esa coincidencia.
        // En búsquedas por beneficiario/RUC, el registro más reciente será el que coincida.
        const latestDate = complianceDateForSort(latest);
        const latestMatch = [...matches].sort((a, b) => complianceDateForSort(b) - complianceDateForSort(a))[0];
        if (latestMatch && complianceDateForSort(latestMatch) >= latestDate) prioritized.push(latestMatch);
      }
    });
    return prioritized;
  }

  // Datos ocultos en la ficha que igual se pueden buscar
  // (el número de formulario en Catastro y Cuantías).
  const HIDDEN_SEARCHABLE_FIELDS = {
    catastro: ["Nº FORMULARIO"],
    cuantias: ["NRO FORMULARIO"]
  };

  function hiddenSearchValues(record) {
    const names = HIDDEN_SEARCHABLE_FIELDS[record.moduleKey] || [];
    return names.map(name => firstValue(record.fields || {}, [name])).filter(Boolean);
  }

  function search() {
    hideMessage();
    const query = normalize($("searchInput").value);
    const resultsContainer = $("results");
    resultsContainer.innerHTML = "";

    if (!query) {
      $("resultCount").textContent = "Escriba un dato y pulse Buscar.";
      resultsContainer.innerHTML = '<div class="empty-state">Escriba un dato para realizar la consulta.</div>';
      return;
    }

    const terms = query.split(" ").filter(Boolean);
    const matches = state.records.filter(record => {
      const searchable = normalize([
        record.source,
        record.title,
        ...displayFields(record).flat(),
        ...hiddenSearchValues(record)
      ].join(" "));
      return terms.every(term => searchable.includes(term));
    });
    const found = prioritizeCurrentComplianceRecords(matches);

    $("resultCount").textContent = found.length === 1
      ? "Se encontró 1 resultado."
      : "Se encontraron " + found.length + " resultados.";

    if (!found.length) {
      resultsContainer.innerHTML = '<div class="empty-state">No se encontraron coincidencias. Revise lo escrito o pruebe con otro dato.</div>';
      return;
    }

    const fragment = document.createDocumentFragment();
    found.slice(0, 100).forEach(record => fragment.appendChild(renderRecord(record)));
    resultsContainer.appendChild(fragment);

    if (found.length > 100) {
      const note = document.createElement("div");
      note.className = "empty-state";
      note.textContent = "Se encontraron " + found.length + " coincidencias. Se muestran las primeras 100; escriba más datos para afinar la búsqueda.";
      resultsContainer.appendChild(note);
    }
  }

  function renderRecord(record) {
    const card = document.createElement("article");
    card.className = "result-card";

    const head = document.createElement("div");
    head.className = "result-head";

    const title = document.createElement("div");
    title.className = "result-title";
    title.textContent = record.title || record.source || "Registro";

    const subtitle = document.createElement("div");
    subtitle.className = "result-subtitle";
    subtitle.textContent = (record.source || "") +
      (Number.isInteger(record.year) && !safeText(record.source).includes(String(record.year)) ? " · " + record.year : "");
    head.append(title, subtitle);

    const compliance = complianceInfo(record);
    // En Transporte toda la tarjeta toma el color de su vigencia.
    if (compliance && record.moduleKey === "transporte") card.classList.add("tone-" + compliance.tone);
    if (compliance) {
      const badge = document.createElement("span");
      badge.className = "compliance-badge " + compliance.tone;
      badge.textContent = compliance.status;
      head.appendChild(badge);
    }

    const fields = document.createElement("div");
    fields.className = "result-fields";

    displayFields(record).forEach(([key, value]) => {
      if (safeText(value) === "") return;
      const field = document.createElement("div");
      field.className = "field";

      const label = document.createElement("span");
      label.className = "field-label";
      label.textContent = key;

      const val = document.createElement("span");
      val.className = "field-value";
      val.textContent = safeText(value);

      field.append(label, val);
      fields.appendChild(field);
    });

    card.append(head, fields);

    const isVehicle = record.moduleKey === "transporte" && record.sheetKind === "vehiculos";
    if (record.moduleKey === "glp" || record.moduleKey === "cldh" || isVehicle) {
      // En Vehículos GLP el mapa usa las coordenadas del depósito tomadas del archivo GLP.
      const depot = isVehicle ? findGlpDepot(record) : null;
      const url = isVehicle ? (depot ? mapUrl(depot) : "") : mapUrl(record);
      const actions = document.createElement("div");
      actions.className = "result-actions";
      if (url) {
        const mapButton = document.createElement("a");
        mapButton.className = "button button-map";
        mapButton.href = url;
        mapButton.target = "_blank";
        mapButton.rel = "noopener noreferrer";
        mapButton.textContent = isVehicle ? "⌖ Ver depósito en el mapa" : "⌖ Ver en el mapa";
        actions.appendChild(mapButton);
      } else {
        const unavailable = document.createElement("span");
        unavailable.className = "map-unavailable";
        unavailable.textContent = isVehicle
          ? "Ubicación del depósito no disponible"
          : "Ubicación no disponible para este registro";
        actions.appendChild(unavailable);
      }
      card.appendChild(actions);
    }

    // Transporte: botón para consultar las especificaciones del vehículo en el SRI.
    const plate = record.moduleKey === "transporte" ? cleanPlate(firstValue(record.fields || {}, TRANSPORT_PLATE_FIELDS)) : "";
    if (plate && CONFIG.vehiculoSpecsUrl) {
      let actions = card.querySelector(".result-actions");
      if (!actions) {
        actions = document.createElement("div");
        actions.className = "result-actions";
        card.appendChild(actions);
      }
      actions.appendChild(createSpecButton(plate));
    }
    return card;
  }

  // Deja la placa como la pide el SRI: sin guiones ni espacios y con 4 dígitos
  // ("LAA1682 (principal)" → "LAA1682", "ABC-123" → "ABC0123").
  function cleanPlate(value) {
    const match = safeText(value).toUpperCase().match(/\b([A-Z]{3})[-\s]?(\d{3,4})\b/);
    if (!match) return "";
    return match[1] + match[2].padStart(4, "0");
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (__) {}
      area.remove();
      return ok;
    }
  }

  // Antes de salir a la consulta del SRI se guarda dónde estaba el usuario
  // (hoja de Transporte, texto buscado y desplazamiento) para devolverlo al mismo lugar.
  const RETURN_KEY = "portalConsultas_retorno";
  const RETURN_MAX_AGE_MS = 2 * 60 * 60 * 1000;

  function saveReturnPoint() {
    try {
      localStorage.setItem(RETURN_KEY, JSON.stringify({
        module: state.module,
        sheet: state.transportSheet?.name || null,
        query: $("searchInput").value,
        scrollY: window.scrollY,
        savedAt: Date.now()
      }));
    } catch (_) {}
  }

  function takeReturnPoint() {
    try {
      const saved = JSON.parse(localStorage.getItem(RETURN_KEY) || "null");
      localStorage.removeItem(RETURN_KEY);
      if (!saved || Date.now() - saved.savedAt > RETURN_MAX_AGE_MS) return null;
      return saved;
    } catch (_) {
      return null;
    }
  }

  async function restoreReturnPoint() {
    const saved = takeReturnPoint();
    if (!saved || saved.module !== "transporte" || !saved.sheet) return;
    await openModule("transporte");
    if (!getCache("transport")) return;
    await openTransportSheet(saved.sheet);
    if (!state.transportSheet) return;
    $("searchInput").value = saved.query || "";
    if (saved.query) search();
    $("searchInput").blur();
    requestAnimationFrame(() => window.scrollTo(0, saved.scrollY || 0));
  }

  function createSpecButton(plate) {
    const link = document.createElement("a");
    link.className = "button button-map spec-button";
    link.href = CONFIG.vehiculoSpecsUrl;
    link.dataset.plate = plate;
    link.addEventListener("click", async event => {
      // La consulta del SRI se abre en la misma ventana (pensado para la app instalada
      // en el celular); se vuelve con la flecha atrás o la ✕ de la barra superior.
      event.preventDefault();
      if (!navigator.onLine) return;
      const ok = await copyText(plate);
      showMessage(ok
        ? "Placa " + plate + " copiada. Péguela en la consulta del SRI."
        : "Escriba la placa " + plate + " en la consulta del SRI.");
      saveReturnPoint();
      window.location.href = CONFIG.vehiculoSpecsUrl;
    });
    updateSpecButton(link);
    return link;
  }

  function updateSpecButton(link) {
    const online = navigator.onLine;
    link.classList.toggle("is-disabled", !online);
    link.setAttribute("aria-disabled", String(!online));
    link.textContent = online ? "🚗 Ver especificaciones del vehículo" : "🚗 Especificaciones: requiere internet";
  }

  function updateSpecButtons() {
    document.querySelectorAll(".spec-button").forEach(updateSpecButton);
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  $("searchForm").addEventListener("submit", event => {
    event.preventDefault();
    search();
  });

  $("clearButton").addEventListener("click", () => {
    $("searchInput").value = "";
    $("results").innerHTML = '<div class="empty-state">Los resultados aparecerán aquí después de pulsar Buscar.</div>';
    $("resultCount").textContent = "Escriba un dato y pulse Buscar.";
    $("searchInput").focus();
    hideMessage();
  });

  $("backButton").addEventListener("click", () => {
    if (state.module === "transporte") {
      hideViews();
      $("transportView").classList.remove("hidden");
      $("searchInput").value = "";
      $("results").innerHTML = "";
      $("resultCount").textContent = "";
      return;
    }
    showHome();
  });

  document.querySelectorAll("[data-module]").forEach(button => {
    button.addEventListener("click", () => openModule(button.dataset.module));
  });

  document.querySelectorAll(".back-home").forEach(button => {
    button.addEventListener("click", showHome);
  });

  $("refreshButton").addEventListener("click", syncCurrentModule);
  // Al cambiar la conexión ya no se descarga nada automáticamente.
  const onConnectionChange = () => { setConnection(); updateDataInfo(); updateSpecButtons(); };
  window.addEventListener("online", onConnectionChange);
  window.addEventListener("offline", onConnectionChange);

  setConnection();
  updateDataInfo();
  restoreReturnPoint().catch(() => {});

  // Si el navegador devuelve la página tal como estaba (caché de atrás/adelante),
  // no hace falta restaurar nada: solo se descarta el punto de retorno guardado.
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      takeReturnPoint();
      hideMessage();
      updateSpecButtons();
    }
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
        .catch(error => console.warn("No se pudo registrar el Service Worker:", error));
    });
  }
})();

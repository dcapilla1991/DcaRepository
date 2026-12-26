// Panel diario para Scriptable (iPhone): fecha, tiempo, próximos eventos y recordatorios.
// Tamaños: pequeño, mediano y grande.

// ---------- Ajustes ----------
const DIAS_VISTA = 7;           // días de agenda que se consultan
const CALENDARIOS = [];         // p. ej. ["Trabajo", "Casa"]; vacío = todos
const LISTAS = [];              // listas de Recordatorios; vacío = todas
const UBICACION_FIJA = null;    // p. ej. { latitude: 40.42, longitude: -3.70 }; null = GPS
const MINUTOS_REFRESCO = 30;    // orientativo: iOS decide cuándo refresca

// ---------- Colores ----------
const FONDO = [
  Color.dynamic(new Color("#f7f9fc"), new Color("#1b2433")),
  Color.dynamic(new Color("#e3ebf6"), new Color("#0e131c")),
];
const TEXTO = Color.dynamic(new Color("#17202e"), new Color("#f2f5fa"));
const SUAVE = Color.dynamic(new Color("#566173"), new Color("#a3aec0"));
const ACENTO = Color.dynamic(new Color("#c2410c"), new Color("#fb923c"));

// ---------- Datos ----------
const fm = FileManager.local();
const RUTA_CACHE = fm.joinPath(fm.documentsDirectory(), "panel-diario-cache.json");

function leerCache() {
  try {
    return JSON.parse(fm.readString(RUTA_CACHE)) || {};
  } catch (e) {
    return {};
  }
}

function guardarCache(datos) {
  try {
    fm.writeString(RUTA_CACHE, JSON.stringify(datos));
  } catch (e) {
    console.warn("No se pudo guardar la caché: " + e);
  }
}

async function obtenerUbicacion(cache) {
  if (UBICACION_FIJA) return UBICACION_FIJA;
  try {
    Location.setAccuracyToThreeKilometers();
    const { latitude, longitude } = await Location.current();
    return { latitude, longitude };
  } catch (e) {
    console.warn("Sin GPS, uso la última ubicación: " + e);
    return cache.ubicacion || null;
  }
}

// Si falla la red, devuelve el último dato si tiene menos de 3 horas.
async function obtenerTiempo() {
  const cache = leerCache();
  try {
    const u = await obtenerUbicacion(cache);
    if (!u) throw new Error("ubicación no disponible");
    // Dos decimales (~1 km): suficiente para el tiempo sin enviar el punto exacto.
    const req = new Request(
      "https://api.open-meteo.com/v1/forecast" +
        `?latitude=${u.latitude.toFixed(2)}&longitude=${u.longitude.toFixed(2)}` +
        "&current=temperature_2m,weather_code,is_day" +
        "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
        "&timezone=auto&forecast_days=1"
    );
    req.timeoutInterval = 10;
    const r = await req.loadJSON();
    const tiempo = {
      temp: Math.round(r.current.temperature_2m),
      codigo: r.current.weather_code,
      esDia: r.current.is_day === 1,
      max: Math.round(r.daily.temperature_2m_max[0]),
      min: Math.round(r.daily.temperature_2m_min[0]),
      lluvia: r.daily.precipitation_probability_max[0],
    };
    guardarCache({ ubicacion: u, tiempo, hora: Date.now() });
    return tiempo;
  } catch (e) {
    console.warn("Tiempo no disponible: " + e);
    const reciente = Date.now() - (cache.hora || 0) < 3 * 3600 * 1000;
    return reciente ? cache.tiempo : null;
  }
}

// Devuelve null si no hay permiso de calendario.
async function obtenerEventos() {
  const ahora = new Date();
  const fin = new Date(ahora);
  fin.setDate(fin.getDate() + DIAS_VISTA);
  try {
    const eventos = await CalendarEvent.between(ahora, fin);
    return eventos
      .filter((e) => e.endDate > ahora)
      .filter((e) => !CALENDARIOS.length || CALENDARIOS.includes(e.calendar.title))
      .sort((a, b) => a.startDate - b.startDate);
  } catch (e) {
    console.warn("Calendario no disponible: " + e);
    return null;
  }
}

// Pendientes con fecha: vencidos y los de los próximos días. Null si no hay permiso.
async function obtenerRecordatorios() {
  const fin = new Date();
  fin.setDate(fin.getDate() + DIAS_VISTA);
  try {
    const pendientes = await Reminder.allIncomplete();
    return pendientes
      .filter((r) => r.dueDate && r.dueDate <= fin)
      .filter((r) => !LISTAS.length || LISTAS.includes(r.calendar.title));
  } catch (e) {
    console.warn("Recordatorios no disponibles: " + e);
    return null;
  }
}

function finDelDia(d) {
  const f = new Date(d);
  f.setHours(23, 59, 59, 999);
  return f;
}

// Los recordatorios vencidos o sin hora van al final de su día (o de hoy),
// para que no tapen los eventos con hora.
function ordenRecordatorio(r) {
  const ahora = new Date();
  if (r.dueDate < ahora) return finDelDia(ahora);
  return r.dueDateIncludesTime ? r.dueDate : finDelDia(r.dueDate);
}

// Une ambas listas por fecha y reserva `cupo` huecos para cada una,
// de modo que ninguna deje fuera a la otra.
function elegir(eventos, recordatorios, maximo, cupo) {
  const ev = (eventos || []).map((e) => ({
    titulo: e.title, detalle: cuando(e), color: e.calendar.color, orden: e.startDate,
  }));
  const re = (recordatorios || [])
    .map((r) => ({
      titulo: r.title, detalle: cuandoVence(r), color: r.calendar.color,
      orden: ordenRecordatorio(r), esRecordatorio: true,
    }))
    .sort((a, b) => a.orden - b.orden);
  const porOrden = (a, b) => a.orden - b.orden;
  const reservados = [...ev.slice(0, cupo), ...re.slice(0, cupo)];
  const resto = [...ev.slice(cupo), ...re.slice(cupo)].sort(porOrden);
  return [...reservados, ...resto.slice(0, maximo - reservados.length)].sort(porOrden);
}

// ---------- Formato ----------
// Códigos WMO que usa Open-Meteo -> icono SF Symbols
function icono(codigo, esDia) {
  if (codigo === 0) return esDia ? "sun.max.fill" : "moon.stars.fill";
  if (codigo <= 2) return esDia ? "cloud.sun.fill" : "cloud.moon.fill";
  if (codigo === 3) return "cloud.fill";
  if (codigo <= 48) return "cloud.fog.fill";
  if (codigo <= 57) return "cloud.drizzle.fill";
  if (codigo <= 67) return "cloud.rain.fill";
  if (codigo <= 77) return "cloud.snow.fill";
  if (codigo <= 82) return "cloud.heavyrain.fill";
  if (codigo <= 86) return "cloud.snow.fill";
  return "cloud.bolt.rain.fill";
}

function fecha(d, formato) {
  const df = new DateFormatter();
  df.locale = "es_ES";
  df.dateFormat = formato;
  return df.string(d);
}

function cuando(e) {
  const ahora = new Date();
  const manana = new Date(ahora);
  manana.setDate(manana.getDate() + 1);
  const mismoDia = (a, b) => a.toDateString() === b.toDateString();

  if (e.startDate <= ahora) {
    if (e.isAllDay) return "Hoy · todo el día";
    return mismoDia(e.endDate, ahora)
      ? "Ahora · hasta " + fecha(e.endDate, "HH:mm")
      : "En curso";
  }
  const dia = mismoDia(e.startDate, ahora)
    ? "Hoy"
    : mismoDia(e.startDate, manana)
    ? "Mañana"
    : fecha(e.startDate, "EEE d");
  return dia + " · " + (e.isAllDay ? "todo el día" : fecha(e.startDate, "HH:mm"));
}

function cuandoVence(r) {
  const ahora = new Date();
  const manana = new Date(ahora);
  manana.setDate(manana.getDate() + 1);
  const esDia = (d) => r.dueDate.toDateString() === d.toDateString();

  const dia = esDia(ahora) ? "Hoy" : esDia(manana) ? "Mañana" : fecha(r.dueDate, "EEE d");
  const hora = r.dueDateIncludesTime ? " · " + fecha(r.dueDate, "HH:mm") : "";
  const limite = r.dueDateIncludesTime ? r.dueDate : finDelDia(r.dueDate);
  if (limite < ahora) {
    return "Vencido · " + (esDia(ahora) ? fecha(r.dueDate, "HH:mm") : fecha(r.dueDate, "d MMM"));
  }
  return dia + hora;
}

// ---------- Dibujo ----------
function texto(pila, contenido, fuente, color) {
  const t = pila.addText(contenido);
  t.font = fuente;
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.8;
  return t;
}

function pintarFecha(pila) {
  const hoy = new Date();
  texto(pila, fecha(hoy, "EEEE").toUpperCase(), Font.semiboldSystemFont(12), ACENTO);
  const fila = pila.addStack();
  fila.bottomAlignContent();
  texto(fila, fecha(hoy, "d"), Font.boldSystemFont(34), TEXTO);
  fila.addSpacer(5);
  texto(fila, fecha(hoy, "MMM"), Font.mediumSystemFont(16), SUAVE);
}

function pintarTiempo(pila, t, conDetalle) {
  if (!t) {
    texto(pila, "Tiempo no disponible", Font.systemFont(11), SUAVE);
    return;
  }
  const fila = pila.addStack();
  fila.centerAlignContent();
  const img = fila.addImage(SFSymbol.named(icono(t.codigo, t.esDia)).image);
  img.imageSize = new Size(20, 20);
  img.tintColor = ACENTO;
  fila.addSpacer(6);
  texto(fila, `${t.temp}°`, Font.semiboldSystemFont(18), TEXTO);
  if (conDetalle) {
    pila.addSpacer(2);
    const lluvia = t.lluvia == null ? "" : ` · lluvia ${t.lluvia}%`;
    texto(pila, `${t.min}°/${t.max}°${lluvia}`, Font.systemFont(11), SUAVE);
  }
}

function pintarAgenda(pila, eventos, recordatorios, maximo, cupo) {
  const elementos = elegir(eventos, recordatorios, maximo, cupo);
  if (!elementos.length) {
    const aviso = !eventos
      ? "Sin acceso al calendario"
      : !recordatorios
      ? "Sin acceso a recordatorios"
      : "Nada pendiente";
    texto(pila, aviso, Font.systemFont(12), SUAVE);
    return;
  }
  elementos.forEach((e, i) => {
    if (i) pila.addSpacer(7);
    const fila = pila.addStack();
    fila.centerAlignContent();
    if (e.esRecordatorio) {
      fila.url = "x-apple-reminderkit://"; // abre Recordatorios (mediano y grande)
      const img = fila.addImage(SFSymbol.named("circle").image);
      img.imageSize = new Size(13, 13);
      img.tintColor = e.color;
      fila.addSpacer(5);
    } else {
      const barra = fila.addStack();
      barra.size = new Size(3, 28);
      barra.cornerRadius = 1.5;
      barra.backgroundColor = e.color;
      fila.addSpacer(7);
    }
    const col = fila.addStack();
    col.layoutVertically();
    texto(col, e.titulo || "(Sin título)", Font.semiboldSystemFont(13), TEXTO);
    texto(col, e.detalle, Font.systemFont(11), SUAVE);
  });
}

function crearWidget(familia, tiempo, eventos, recordatorios) {
  const w = new ListWidget();
  const g = new LinearGradient();
  g.colors = FONDO;
  g.locations = [0, 1];
  w.backgroundGradient = g;
  w.setPadding(14, 14, 14, 14);
  w.url = "calshow://"; // al tocar, abre Calendario
  w.refreshAfterDate = new Date(Date.now() + MINUTOS_REFRESCO * 60 * 1000);

  if (familia === "small") {
    pintarFecha(w);
    pintarTiempo(w, tiempo, false);
    w.addSpacer();
    pintarAgenda(w, eventos, recordatorios, 1, 0);
  } else if (familia === "large") {
    const cab = w.addStack();
    const izq = cab.addStack();
    izq.layoutVertically();
    pintarFecha(izq);
    cab.addSpacer();
    const der = cab.addStack();
    der.layoutVertically();
    pintarTiempo(der, tiempo, true);
    w.addSpacer(14);
    pintarAgenda(w, eventos, recordatorios, 6, 2);
    w.addSpacer();
  } else {
    const fila = w.addStack();
    const izq = fila.addStack();
    izq.layoutVertically();
    izq.size = new Size(115, 0);
    pintarFecha(izq);
    izq.addSpacer();
    pintarTiempo(izq, tiempo, true);
    fila.addSpacer(14);
    const der = fila.addStack();
    der.layoutVertically();
    pintarAgenda(der, eventos, recordatorios, 3, 1);
    der.addSpacer();
    fila.addSpacer();
  }
  return w;
}

// ---------- Inicio ----------
const [tiempo, eventos, recordatorios] = await Promise.all([
  obtenerTiempo(),
  obtenerEventos(),
  obtenerRecordatorios(),
]);
const widget = crearWidget(config.widgetFamily || "medium", tiempo, eventos, recordatorios);
if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();

/* ============================================================================
   FABIO FINANZAS — APLICACIÓN WEB INDEPENDIENTE DE FINANZAS Y AGENDA
   Conexión directa a Supabase / PostgreSQL (100% independiente de Telegram)
   Zona horaria estricta: America/Bogota
   ============================================================================ */

// ==================== CONSTANTES DE NEGOCIO ====================
const META_MOTO_MENSUAL = 460000.0;
const META_TELEFONO_MENSUAL = 65000.0;
const META_AHORRO_MENSUAL = 400000.0;

const CUOTA_MOTO_BASE = META_MOTO_MENSUAL / 20.0;       // $23,000.0
const CUOTA_TEL_BASE = META_TELEFONO_MENSUAL / 20.0;    // $3,250.0
const CUOTA_AHORRO_BASE = META_AHORRO_MENSUAL / 20.0;   // $20,000.0
const CUOTA_FIJA_DIARIA_BASE = CUOTA_MOTO_BASE + CUOTA_TEL_BASE + CUOTA_AHORRO_BASE; // $46,250.0

const META_SABADO = 40000.0;
const META_MARTES_VIERNES = 115000.0;

const MAX_KM_ENTRE_TANQUEADAS = 420;
const MIN_CPK_VALIDO = 35.0;

const DIAS_SEMANA_NOMBRES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

const CUENTA_EFECTIVO = 'Efectivo';
const CUENTA_DIGITAL = 'Digital (Nequi / Bancolombia)';
const CUENTA_UBER = 'Saldo Uber (Tarjeta / App)';
const CATEGORIA_UBER = 'Uber / Pasajeros';
const CATEGORIA_GASOLINA = 'Gasolina';
const CATEGORIA_MANTENIMIENTO = 'Mantenimiento / Aceite / Repuestos';
const CATEGORIA_OTROS = 'Otros';

// ==================== ESTADO GLOBAL DE LA APLICACIÓN ====================
let supabaseClient = null;
let estadoApp = {
  cuentas: [],
  categorias: [],
  transacciones: [],
  jornadas: [],
  tanqueadas: [],
  agendaDiaria: [],
  agendaPlantilla: [],
  periodoDashboard: 'diario',
  saldosActuales: {
    efectivo: 0,
    digital: 0,
    uber: 0,
    total: 0
  }
};

// ==================== UTILIDADES DE ZONA HORARIA AMERICA/BOGOTA ====================
function obtenerPartesBogota(dateObj = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = formatter.formatToParts(dateObj);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    year: parseInt(map.year, 10),
    month: parseInt(map.month, 10),
    day: parseInt(map.day, 10),
    hour: parseInt(hour, 10),
    minute: parseInt(map.minute, 10),
    second: parseInt(map.second, 10),
    dateStr: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${hour}:${map.minute}`,
    dateTimeLocalStr: `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`
  };
}

function obtenerFechaBogotaStr(dateObj = new Date()) {
  return obtenerPartesBogota(dateObj).dateStr;
}

function parsearFechaBogota(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
}

function formatearFechaBogota(dateObj) {
  const y = dateObj.getUTCFullYear();
  const m = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sumarDiasFechaStr(dateStr, dias) {
  const dt = parsearFechaBogota(dateStr);
  dt.setUTCDate(dt.getUTCDate() + dias);
  return formatearFechaBogota(dt);
}

function obtenerWeekdayPython(dateStr) {
  const dt = parsearFechaBogota(dateStr);
  const jsDay = dt.getUTCDay();
  return jsDay === 0 ? 6 : jsDay - 1;
}

function timestampToBogotaDateStr(isoStr) {
  if (!isoStr) return obtenerFechaBogotaStr();
  return obtenerPartesBogota(new Date(isoStr)).dateStr;
}

function timestampToBogotaDisplay(isoStr) {
  if (!isoStr) return '-';
  const p = obtenerPartesBogota(new Date(isoStr));
  return `${p.dateStr} ${p.timeStr}`;
}

function timestampToDateTimeLocalInput(isoStr) {
  if (!isoStr) return obtenerPartesBogota().dateTimeLocalStr;
  return obtenerPartesBogota(new Date(isoStr)).dateTimeLocalStr;
}

function dateTimeLocalBogotaToISO(localStr) {
  if (!localStr) return new Date().toISOString();
  return `${localStr}:00-05:00`;
}

function formatCOP(val) {
  const num = Number(val) || 0;
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0
  }).format(num);
}

function formatDecimal(val) {
  const num = Number(val) || 0;
  return new Intl.NumberFormat('es-CO', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(num);
}

function iniciarRelojBogota() {
  const actualizar = () => {
    const p = obtenerPartesBogota();
    const wd = obtenerWeekdayPython(p.dateStr);
    const nombreDia = DIAS_SEMANA_NOMBRES[wd];
    const el = document.getElementById('bogotaClock');
    if (el) {
      el.textContent = `📍 Bogotá (America/Bogota): ${nombreDia}, ${p.dateStr} — ${p.timeStr}:${String(p.second).padStart(2, '0')}`;
    }
  };
  actualizar();
  setInterval(actualizar, 1000);
}

// ==================== LÓGICA FINANCIERA Y OPERATIVA ====================
function obtenerInicioSemanaOperativaStr(fechaStr) {
  const wd = obtenerWeekdayPython(fechaStr);
  const diasAMartes = 1 - wd;
  return sumarDiasFechaStr(fechaStr, diasAMartes);
}

function obtenerPrimerMartesMesStr(anio, mes) {
  let fStr = `${anio}-${String(mes).padStart(2, '0')}-01`;
  while (obtenerWeekdayPython(fStr) !== 1) {
    fStr = sumarDiasFechaStr(fStr, 1);
  }
  return fStr;
}

function calcularDesgloseBolsillosPeriodo(diasSemana, diasSabados) {
  const factor = (diasSemana * 1.15) + (diasSabados * 0.40);
  const montoMoto = CUOTA_MOTO_BASE * factor;
  const montoTel = CUOTA_TEL_BASE * factor;
  const montoAhorro = CUOTA_AHORRO_BASE * factor;
  const totalBolsillos = montoMoto + montoTel + montoAhorro;
  return { montoMoto, montoTel, montoAhorro, totalBolsillos };
}

function calcularCompromisoFijoPeriodo(fechaInicioStr, fechaFinStr) {
  let compromisoFijosTotal = 0.0;
  let metaIngresosTotal = 0.0;
  let diasSemanaTranscurridos = 0;
  let diasSabadosTranscurridos = 0;

  let actualStr = fechaInicioStr;
  while (actualStr <= fechaFinStr) {
    const wd = obtenerWeekdayPython(actualStr);
    if (wd !== 0 && wd !== 6) {
      if (wd === 5) {
        compromisoFijosTotal += CUOTA_FIJA_DIARIA_BASE * 0.40;
        metaIngresosTotal += META_SABADO;
        diasSabadosTranscurridos += 1;
      } else {
        compromisoFijosTotal += CUOTA_FIJA_DIARIA_BASE * 1.15;
        metaIngresosTotal += META_MARTES_VIERNES;
        diasSemanaTranscurridos += 1;
      }
    }
    actualStr = sumarDiasFechaStr(actualStr, 1);
  }

  const totalDias = diasSemanaTranscurridos + diasSabadosTranscurridos;
  return {
    compromisoFijosTotal,
    metaIngresosTotal,
    totalDias,
    diasSemanaTranscurridos,
    diasSabadosTranscurridos
  };
}

function calcularCompromisoFijoMes(hoyStr = obtenerFechaBogotaStr()) {
  const [anio, mes] = hoyStr.split('-').map(Number);
  const primerMartes = obtenerPrimerMartesMesStr(anio, mes);
  const primeroMes = `${anio}-${String(mes).padStart(2, '0')}-01`;
  let fInicio = primerMartes > primeroMes ? primerMartes : primeroMes;
  if (hoyStr < fInicio) {
    fInicio = hoyStr;
  }
  return calcularCompromisoFijoPeriodo(fInicio, hoyStr);
}

/**
 * Excluye únicamente movimientos de tesorería / ajuste de saldo que NO son
 * ingreso operativo ni gasto operativo del período:
 * - Traslados internos entre cuentas ("traslado")
 * - Retiros de saldo entre cuentas ("retiro")
 * - Ajustes puros de arqueo ("ajuste arqueo")
 */
function esTransaccionExcluidaDeReales(tx) {
  const desc = (tx.descripcion || '').toLowerCase();
  return (
    desc.includes('traslado') ||
    desc.includes('retiro') ||
    desc.includes('ajuste arqueo')
  );
}

function obtenerCpkGasolinaActual() {
  const ordenadas = [...estadoApp.tanqueadas].sort((a, b) => new Date(b.fecha_hora) - new Date(a.fecha_hora));
  if (ordenadas.length >= 2) {
    for (let i = 0; i < ordenadas.length - 1; i++) {
      const kmAct = Number(ordenadas[i].kilometraje);
      const mAct = Number(ordenadas[i].monto);
      const kmAnt = Number(ordenadas[i + 1].kilometraje);
      if (!isNaN(kmAct) && !isNaN(kmAnt) && !isNaN(mAct)) {
        const dist = kmAct - kmAnt;
        if (dist > 0 && dist <= MAX_KM_ENTRE_TANQUEADAS) {
          const cpk = mAct / dist;
          if (cpk >= MIN_CPK_VALIDO) {
            return cpk;
          }
        }
      }
    }
  }
  return 0.0;
}

// ==================== CONEXIÓN EXCLUSIVA DESDE config.js ====================
function obtenerCredencialesDesdeConfig() {
  try {
    localStorage.removeItem('SECOM_SUPABASE_URL');
    localStorage.removeItem('SECOM_SUPABASE_KEY');
  } catch (e) {
    // Ignorar si el navegador bloquea storage en modo privado
  }

  const cfg = window.SECOM_DEFAULT_CONFIG || {};
  const url = String(cfg.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(cfg.SUPABASE_ANON_KEY || '').trim().replace(/^["']|["']$/g, '');
  return { url, key };
}

function actualizarEstadoConexionUI(conectado, textoBadge, mensajeBanner = '') {
  const badge = document.getElementById('dbStatusBadge');
  const statusText = document.getElementById('dbStatusText');
  const banner = document.getElementById('setupBanner');
  const bannerText = document.getElementById('setupBannerText');

  if (badge) {
    badge.className = `status-badge ${conectado ? 'connected' : 'disconnected'}`;
  }
  if (statusText) {
    statusText.textContent = textoBadge;
  }

  if (!banner) return;
  if (conectado) {
    banner.classList.add('hidden');
  } else {
    if (mensajeBanner && bannerText) {
      bannerText.innerHTML = mensajeBanner;
    }
    banner.classList.remove('hidden');
  }
}

function inicializarSupabase() {
  const { url, key } = obtenerCredencialesDesdeConfig();

  if (!url || !key) {
    supabaseClient = null;
    actualizarEstadoConexionUI(
      false,
      'Falta config.js',
      '<strong>⚠️ Credenciales vacías en <code>config.js</code>:</strong> Abre <code>config.js</code>, pega tu <b>SUPABASE_URL</b> y <b>SUPABASE_ANON_KEY</b> y recarga la página.'
    );
    return false;
  }

  const esFormatoClaveValido = key.startsWith('eyJ') || key.startsWith('sb_publishable_');
  if (!url.startsWith('https://') || !esFormatoClaveValido) {
    supabaseClient = null;
    actualizarEstadoConexionUI(
      false,
      'Formato inválido en config.js',
      '<strong>⚠️ Formato inválido en <code>config.js</code>:</strong> Verifica que <b>SUPABASE_URL</b> empiece por <code>https://</code> y <b>SUPABASE_ANON_KEY</b> sea una clave pública válida (<code>sb_publishable_...</code> o <code>eyJ...</code>).'
    );
    return false;
  }

  try {
    supabaseClient = window.supabase.createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      }
    });
    actualizarEstadoConexionUI(true, 'Conectado (config.js)');
    return true;
  } catch (err) {
    console.error('Error creando cliente Supabase:', err);
    supabaseClient = null;
    actualizarEstadoConexionUI(
      false,
      'Error en config.js',
      `<strong>⚠️ Error inicializando Supabase:</strong> ${escapeHtml(err.message)}`
    );
    return false;
  }
}

// ==================== CARGA DE DATOS DESDE SUPABASE ====================
async function recargarTodo() {
  if (!supabaseClient && !inicializarSupabase()) return;

  try {
    const [
      resCuentas,
      resCategorias,
      resTransacciones,
      resJornadas,
      resTanqueadas,
      resPlantilla,
      resAgenda
    ] = await Promise.all([
      supabaseClient.from('cuentas').select('*').order('id_cuenta', { ascending: true }),
      supabaseClient.from('categorias').select('*').order('nombre', { ascending: true }),
      supabaseClient.from('transacciones').select('*').order('fecha_hora', { ascending: false }).order('id_transaccion', { ascending: false }),
      supabaseClient.from('jornadas').select('*').order('fecha', { ascending: false }).order('id_jornada', { ascending: false }),
      supabaseClient.from('tanqueadas').select('*').order('fecha_hora', { ascending: false }).order('id_tanqueada', { ascending: false }),
      supabaseClient.from('agenda_plantilla').select('*').order('hora', { ascending: true }).order('id_plantilla', { ascending: true }),
      supabaseClient.from('agenda_diaria').select('*').order('fecha', { ascending: true }).order('hora', { ascending: true }).order('id_tarea', { ascending: true })
    ]);

    const primerError =
      resCuentas.error ||
      resCategorias.error ||
      resTransacciones.error ||
      resJornadas.error ||
      resTanqueadas.error ||
      resPlantilla.error ||
      resAgenda.error;

    if (primerError) {
      throw primerError;
    }

    estadoApp.cuentas = resCuentas.data || [];
    estadoApp.categorias = resCategorias.data || [];
    estadoApp.transacciones = resTransacciones.data || [];
    estadoApp.jornadas = resJornadas.data || [];
    estadoApp.tanqueadas = resTanqueadas.data || [];
    estadoApp.agendaPlantilla = resPlantilla.data || [];
    estadoApp.agendaDiaria = resAgenda.data || [];

    actualizarEstadoConexionUI(true, 'Conectado (config.js)');

    await asegurarTareaLunesFinanzasEnPlantilla();
    await generarAgendaDiariaParaFecha(obtenerFechaBogotaStr(), false);

    calcularSaldosCuentas();
    poblarSelectoresGlobales();
    renderizarDashboard();
    renderizarTablaTransacciones();
    renderizarJornadasYGasolina();
    cargarAgendaFechaSeleccionada();
    renderizarPlanificacionSemanal();
    actualizarLayoutResponsive();
  } catch (err) {
    console.error('Error recargando datos de Supabase:', err);
    const es401 =
      String(err.status || '') === '401' ||
      String(err.code || '') === 'PGRST301' ||
      /invalid api key|jwt|401|permission denied/i.test(err.message || '');

    const detalleAyuda = es401
      ? '<strong>⚠️ Supabase rechazó la conexión (Error 401 — API Key inválida o sin permisos):</strong> Verifica en <code>config.js</code> que <code>SUPABASE_ANON_KEY</code> corresponda exactamente al proyecto de <code>SUPABASE_URL</code> (clave <b>anon / public</b> en <i>Project Settings → API</i>) y que las políticas RLS permitan lectura/escritura.'
      : `<strong>⚠️ Error consultando Supabase:</strong> ${escapeHtml(err.message || 'Error desconocido')}`;

    actualizarEstadoConexionUI(false, 'Error 401 / Permisos', detalleAyuda);
    mostrarToast(`❌ Error de conexión: ${err.message}`, 'error');
  }
}

function calcularSaldosCuentas() {
  const mapaSaldos = {};
  for (const c of estadoApp.cuentas) {
    mapaSaldos[c.id_cuenta] = 0.0;
  }
  for (const tx of estadoApp.transacciones) {
    const monto = Number(tx.monto) || 0;
    if (tx.tipo_movimiento === 'INGRESO') {
      mapaSaldos[tx.id_cuenta] = (mapaSaldos[tx.id_cuenta] || 0) + monto;
    } else if (tx.tipo_movimiento === 'GASTO') {
      mapaSaldos[tx.id_cuenta] = (mapaSaldos[tx.id_cuenta] || 0) - monto;
    }
  }

  let efectivo = 0;
  let digital = 0;
  let uber = 0;
  let total = 0;

  for (const c of estadoApp.cuentas) {
    const s = mapaSaldos[c.id_cuenta] || 0;
    c.saldo_calculado = s;
    total += s;
    if (c.nombre === CUENTA_EFECTIVO) efectivo = s;
    else if (c.nombre === CUENTA_DIGITAL) digital = s;
    else if (c.nombre === CUENTA_UBER) uber = s;
  }

  estadoApp.saldosActuales = { efectivo, digital, uber, total };
}

function poblarSelectoresGlobales() {
  const selTxCuenta = document.getElementById('txCuenta');
  const selTrOrigen = document.getElementById('trasladoOrigen');
  const selTrDestino = document.getElementById('trasladoDestino');
  const selFiltroCuenta = document.getElementById('filtroTxCuenta');
  const selTanqCuenta = document.getElementById('tanqueadaCuenta');

  const opcionesCuentas = estadoApp.cuentas
    .map((c) => `<option value="${c.id_cuenta}">${escapeHtml(c.nombre)} (${formatCOP(c.saldo_calculado)})</option>`)
    .join('');

  selTxCuenta.innerHTML = opcionesCuentas;
  selTrOrigen.innerHTML = opcionesCuentas;
  selTrDestino.innerHTML = opcionesCuentas;
  selTanqCuenta.innerHTML = opcionesCuentas;

  const prevFiltroCuenta = selFiltroCuenta.value;
  selFiltroCuenta.innerHTML =
    `<option value="TODAS">Todas las cuentas</option>` +
    estadoApp.cuentas.map((c) => `<option value="${c.id_cuenta}">${escapeHtml(c.nombre)}</option>`).join('');
  if (prevFiltroCuenta) selFiltroCuenta.value = prevFiltroCuenta;

  const selFiltroCat = document.getElementById('filtroTxCategoria');
  const prevFiltroCat = selFiltroCat.value;
  selFiltroCat.innerHTML =
    `<option value="TODAS">Todas las categorías</option>` +
    estadoApp.categorias.map((cat) => `<option value="${cat.id_categoria}">${escapeHtml(cat.nombre)}</option>`).join('');
  if (prevFiltroCat) selFiltroCat.value = prevFiltroCat;

  actualizarCategoriasPorTipo();

  const opcionesJornadas =
    `<option value="">Sin jornada (Movimiento general)</option>` +
    estadoApp.jornadas
      .map(
        (j) =>
          `<option value="${j.id_jornada}">#${j.id_jornada} — ${j.fecha} (${j.estado}${
            j.kilometraje_inicio !== null ? ` | ${j.kilometraje_inicio}→${j.kilometraje_fin ?? '?'} km` : ''
          })</option>`
      )
      .join('');

  document.getElementById('txJornada').innerHTML = opcionesJornadas;
  document.getElementById('tanqueadaJornada').innerHTML = opcionesJornadas;
}

// ==================== DASHBOARD Y CÁLCULOS POR PERÍODO ====================
function seleccionarPeriodoDashboard(periodo) {
  estadoApp.periodoDashboard = periodo;
  document.querySelectorAll('#dashboardPeriodTabs .tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.period === periodo);
  });
  renderizarDashboard();
}

function obtenerRangoFechasPeriodo(tipo, hoyStr = obtenerFechaBogotaStr()) {
  if (tipo === 'diario') {
    return {
      inicioStr: hoyStr,
      finStr: hoyStr,
      finBolsillosStr: hoyStr,
      label: 'Hoy',
      titulo: `Resumen Diario (${hoyStr})`
    };
  }
  if (tipo === 'semanal') {
    const martesStr = obtenerInicioSemanaOperativaStr(hoyStr);
    const sabadoStr = sumarDiasFechaStr(martesStr, 4);
    const finEfectivo = hoyStr < sabadoStr ? hoyStr : sabadoStr;
    return {
      inicioStr: martesStr,
      finStr: sabadoStr,
      finBolsillosStr: finEfectivo,
      label: 'Semana',
      titulo: `Resumen Semanal (${martesStr} al ${sabadoStr})`
    };
  }
  if (tipo === 'mensual') {
    const [anio, mes] = hoyStr.split('-').map(Number);
    const primerMesStr = `${anio}-${String(mes).padStart(2, '0')}-01`;
    const ultimoMesStr = formatearFechaBogota(new Date(Date.UTC(anio, mes, 0, 12, 0, 0)));
    const primerMartes = obtenerPrimerMartesMesStr(anio, mes);
    let inicioBolsillos = primerMartes > primerMesStr ? primerMartes : primerMesStr;
    if (hoyStr < inicioBolsillos) inicioBolsillos = primerMesStr;
    return {
      inicioStr: primerMesStr,
      finStr: ultimoMesStr,
      inicioBolsillosStr: inicioBolsillos,
      finBolsillosStr: hoyStr,
      label: 'Mes',
      titulo: `Resumen Mensual (${anio}-${String(mes).padStart(2, '0')})`
    };
  }
  const fechasJ = estadoApp.jornadas.map((j) => j.fecha).sort();
  const fechasTx = estadoApp.transacciones.map((t) => timestampToBogotaDateStr(t.fecha_hora)).sort();
  const candidatos = [fechasJ[0], fechasTx[0], hoyStr].filter(Boolean).sort();
  const minFecha = candidatos[0] || hoyStr;
  return {
    inicioStr: minFecha,
    finStr: hoyStr,
    inicioBolsillosStr: minFecha,
    finBolsillosStr: hoyStr,
    label: 'Histórico',
    titulo: `Resumen Histórico (${minFecha} a ${hoyStr})`
  };
}

/**
 * Calcula ingresos, gastos, kilómetros, bolsillos y ganancia libre del período
 * sin depender obligatoriamente de que exista un id_jornada vinculado, y sin
 * doble-contar ni restar gastos dos veces.
 */
function calcularMetricasPeriodo(tipo) {
  const hoyStr = obtenerFechaBogotaStr();
  const rango = obtenerRangoFechasPeriodo(tipo, hoyStr);

  const jornadasEnRango = estadoApp.jornadas.filter(
    (j) => j.fecha >= rango.inicioStr && j.fecha <= rango.finStr
  );
  const idsJornadasRango = new Set(jornadasEnRango.map((j) => j.id_jornada));

  const txsPeriodo = estadoApp.transacciones.filter((tx) => {
    if (esTransaccionExcluidaDeReales(tx)) return false;
    if (tipo === 'historico') return true;

    const fechaTx = timestampToBogotaDateStr(tx.fecha_hora);
    const dentroPorFecha = fechaTx >= rango.inicioStr && fechaTx <= rango.finStr;
    const dentroPorJornada = Boolean(tx.id_jornada && idsJornadasRango.has(tx.id_jornada));
    return dentroPorFecha || dentroPorJornada;
  });

  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [c.id_categoria, c]));

  let ingresos = 0;
  let gastos = 0;
  let ingresosUber = 0;
  const gastosPorCategoria = {};

  for (const tx of txsPeriodo) {
    const m = Number(tx.monto) || 0;
    const cat = catMap[tx.id_categoria];
    if (tx.tipo_movimiento === 'INGRESO') {
      ingresos += m;
      if (cat && cat.nombre === CATEGORIA_UBER) {
        ingresosUber += m;
      }
    } else if (tx.tipo_movimiento === 'GASTO') {
      gastos += m;
      const catNombre = cat ? cat.nombre : 'Sin categoría';
      gastosPorCategoria[catNombre] = (gastosPorCategoria[catNombre] || 0) + m;
    }
  }

  let kmTotales = 0;
  for (const j of jornadasEnRango) {
    if (j.kilometraje_inicio !== null && j.kilometraje_fin !== null) {
      const dist = Number(j.kilometraje_fin) - Number(j.kilometraje_inicio);
      if (dist > 0) kmTotales += dist;
    }
  }

  const ingresoPorKm = kmTotales > 0 ? ingresosUber / kmTotales : 0;
  const cpkGas = obtenerCpkGasolinaActual();
  const gasolinaEstimada = kmTotales * cpkGas;

  const comp = calcularCompromisoFijoPeriodo(
    rango.inicioBolsillosStr || rango.inicioStr,
    rango.finBolsillosStr || rango.finStr
  );
  const bolsillos = calcularDesgloseBolsillosPeriodo(
    comp.diasSemanaTranscurridos,
    comp.diasSabadosTranscurridos
  );

  // Ganancia Libre del Periodo = Ingresos del periodo − Gastos del periodo − Compromiso fijo del periodo
  const gananciaLibreReal = ingresos - gastos - comp.compromisoFijosTotal;

  return {
    rango,
    ingresos,
    gastos,
    ingresosUber,
    gastosPorCategoria,
    kmTotales,
    ingresoPorKm,
    cpkGas,
    gasolinaEstimada,
    comp,
    bolsillos,
    gananciaLibreReal,
    txsPeriodo
  };
}

function renderizarDashboard() {
  const hoyStr = obtenerFechaBogotaStr();
  const { efectivo, digital, uber, total } = estadoApp.saldosActuales;

  // Dinero Disponible Real = Saldo Consolidado Actual − Compromiso Fijo Acumulado del Mes
  // (Los gastos ya pagados están reflejados en el saldo actual de las cuentas)
  const compMes = calcularCompromisoFijoMes(hoyStr);
  const bolsillosMes = calcularDesgloseBolsillosPeriodo(
    compMes.diasSemanaTranscurridos,
    compMes.diasSabadosTranscurridos
  );
  const dineroDisponibleReal = total - bolsillosMes.totalBolsillos;

  document.getElementById('kpiSaldoEfectivo').textContent = formatCOP(efectivo);
  document.getElementById('kpiSaldoDigital').textContent = formatCOP(digital);
  document.getElementById('kpiSaldoUber').textContent = formatCOP(uber);
  document.getElementById('kpiConsolidado').textContent = formatCOP(total);
  document.getElementById('kpiLibreRealSub').textContent = `Disponible real (tras fijos mes): ${formatCOP(dineroDisponibleReal)}`;

  const m = calcularMetricasPeriodo(estadoApp.periodoDashboard);

  document.querySelectorAll('.lbl-periodo').forEach((el) => (el.textContent = m.rango.label));
  document.getElementById('kpiIngresosPeriodo').textContent = formatCOP(m.ingresos);
  document.getElementById('kpiMetaPeriodoSub').textContent = `Meta esperada: ${formatCOP(m.comp.metaIngresosTotal)}`;

  document.getElementById('kpiGastosPeriodo').textContent = formatCOP(m.gastos);

  const mesPrefijo = hoyStr.slice(0, 7);
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [c.id_categoria, c]));
  const totalHormigaMes = estadoApp.transacciones
    .filter((tx) => {
      if (tx.tipo_movimiento !== 'GASTO' || esTransaccionExcluidaDeReales(tx)) return false;
      const cat = catMap[tx.id_categoria];
      if (!cat || !cat.es_gasto_hormiga) return false;
      return timestampToBogotaDateStr(tx.fecha_hora).startsWith(mesPrefijo);
    })
    .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);
  document.getElementById('kpiHormigaSub').textContent = `Gastos hormiga mes: ${formatCOP(totalHormigaMes)}`;

  document.getElementById('kpiKmPeriodo').textContent = `${m.kmTotales.toLocaleString('es-CO')} km`;
  document.getElementById('kpiIngresoPorKmSub').textContent = `Ingreso/km: $${formatDecimal(m.ingresoPorKm)} | CPK Gas: $${formatDecimal(m.cpkGas)}`;

  const elGanancia = document.getElementById('kpiGananciaLibrePeriodo');
  elGanancia.textContent = formatCOP(m.gananciaLibreReal);
  elGanancia.className = `kpi-value ${m.gananciaLibreReal >= 0 ? 'text-green' : 'text-red'}`;
  document.getElementById('kpiCompromisoPeriodoSub').textContent = `Ingresos − Gastos − Fijos (${formatCOP(m.comp.compromisoFijosTotal)})`;

  document.getElementById('tituloBolsillosPeriodo').textContent =
    estadoApp.periodoDashboard === 'diario' ? 'Hoy' : `Período (${m.rango.label})`;
  document.getElementById('badgeDiasOperativos').textContent = `${m.comp.totalDias} días operativos (${m.comp.diasSemanaTranscurridos} L-V, ${m.comp.diasSabadosTranscurridos} Sáb)`;

  const pctMeta = m.comp.metaIngresosTotal > 0 ? Math.min(100, (m.ingresos / m.comp.metaIngresosTotal) * 100) : 0;
  document.getElementById('metaProgressLabel').textContent = `Meta de ingresos (${formatCOP(m.ingresos)} / ${formatCOP(m.comp.metaIngresosTotal)})`;
  document.getElementById('metaProgressPct').textContent = `${pctMeta.toFixed(0)}%`;
  document.getElementById('metaProgressFill').style.width = `${pctMeta}%`;

  const faltaMeta = m.comp.metaIngresosTotal - m.ingresos;
  document.getElementById('metaProgressAlert').textContent =
    faltaMeta <= 0
      ? '✅ ¡Meta de ingresos del período cubierta con éxito!'
      : `⚠️ Faltan ${formatCOP(faltaMeta)} para cubrir la meta del período.`;

  document.getElementById('bolsilloMotoVal').textContent = formatCOP(m.bolsillos.montoMoto);
  document.getElementById('bolsilloTelVal').textContent = formatCOP(m.bolsillos.montoTel);
  document.getElementById('bolsilloAhorroVal').textContent = formatCOP(m.bolsillos.montoAhorro);
  document.getElementById('bolsilloTotalVal').textContent = formatCOP(m.bolsillos.totalBolsillos);

  const elLabelLibreCard = document.getElementById('dineroLibreRealLabel');
  if (elLabelLibreCard) {
    elLabelLibreCard.textContent = `✨ Ganancia Libre (${m.rango.label}: Ingresos − Gastos − Fijos)`;
  }
  const elLibreCard = document.getElementById('dineroLibreRealCard');
  elLibreCard.textContent = formatCOP(m.gananciaLibreReal);
  elLibreCard.className = m.gananciaLibreReal >= 0 ? 'text-green' : 'text-red';

  const elDispRealCard = document.getElementById('dineroDisponibleRealCard');
  if (elDispRealCard) {
    elDispRealCard.textContent = formatCOP(dineroDisponibleReal);
    elDispRealCard.className = dineroDisponibleReal >= 0 ? 'text-green' : 'text-red';
  }

  const jornadaHoy = estadoApp.jornadas.find((j) => j.fecha === hoyStr);
  const statusEl = document.getElementById('dashJornadaStatus');
  const detEl = document.getElementById('dashJornadaDetalle');
  const btnJ = document.getElementById('btnDashJornadaAction');

  if (!jornadaHoy) {
    statusEl.textContent = '🛵 Sin jornada iniciada hoy';
    detEl.textContent = 'Registra tu kilometraje inicial para empezar a medir tu día.';
    btnJ.textContent = '▶ Iniciar Jornada';
    btnJ.onclick = () => abrirModalJornada(null, 'INICIAR');
  } else if (jornadaHoy.estado === 'ACTIVA') {
    statusEl.textContent = `🟢 Jornada Activa (Inicio: ${Number(jornadaHoy.kilometraje_inicio).toLocaleString('es-CO')} km)`;
    detEl.textContent = 'Cuando termines de trabajar, cierra la jornada con el odómetro final.';
    btnJ.textContent = '🏁 Cerrar Jornada';
    btnJ.onclick = () => abrirModalJornada(jornadaHoy, 'CERRAR');
  } else {
    const dist = (Number(jornadaHoy.kilometraje_fin) || 0) - (Number(jornadaHoy.kilometraje_inicio) || 0);
    statusEl.textContent = `🏁 Jornada Cerrada (${dist.toLocaleString('es-CO')} km recorridos)`;
    detEl.textContent = `Odómetro: ${jornadaHoy.kilometraje_inicio} km → ${jornadaHoy.kilometraje_fin} km`;
    btnJ.textContent = '✏️ Editar Jornada';
    btnJ.onclick = () => abrirModalJornada(jornadaHoy, 'EDITAR');
  }

  const tareasHoy = obtenerTareasAgendaUnicas(hoyStr);
  const compHoyCount = tareasHoy.filter((t) => t.estado === 'COMPLETADA').length;
  const totalHoyCount = tareasHoy.length;
  const pctAgenda = totalHoyCount > 0 ? Math.round((compHoyCount / totalHoyCount) * 100) : 0;

  document.getElementById('dashAgendaProgresoText').textContent = `Progreso de hoy: ${compHoyCount} de ${totalHoyCount} tareas`;
  document.getElementById('dashAgendaProgresoPct').textContent = `${pctAgenda}%`;
  document.getElementById('dashAgendaProgresoFill').style.width = `${pctAgenda}%`;
  document.getElementById('dashMotivacionText').textContent = generarFraseMotivacion(compHoyCount, totalHoyCount, pctAgenda, false);

  const dashTareasList = document.getElementById('dashTareasList');
  if (tareasHoy.length === 0) {
    dashTareasList.innerHTML = `<p class="empty-text">No hay tareas programadas para hoy.</p>`;
  } else {
    dashTareasList.innerHTML = tareasHoy
      .map((t) => {
        const isDone = t.estado === 'COMPLETADA';
        return `
          <div class="compact-task-item ${isDone ? 'done' : ''}">
            <div>
              <strong>${String(t.hora).slice(0, 5)}</strong> — ${escapeHtml(t.descripcion)}
            </div>
            <button class="btn btn-sm ${isDone ? 'btn-secondary' : 'btn-outline'}" onclick="toggleEstadoTareaDiaria(${t.id_tarea}, '${isDone ? 'PENDIENTE' : 'COMPLETADA'}')">
              ${isDone ? '✅ Lista' : '⏳ Marcar'}
            </button>
          </div>
        `;
      })
      .join('');
  }

  const catListEl = document.getElementById('dashGastosCategoriaList');
  const entriesCat = Object.entries(m.gastosPorCategoria).sort((a, b) => b[1] - a[1]);
  if (entriesCat.length === 0) {
    catListEl.innerHTML = `<p class="empty-text">Sin gastos reales registrados en este período.</p>`;
  } else {
    catListEl.innerHTML = entriesCat
      .map(([catNom, val]) => {
        const pct = m.gastos > 0 ? (val / m.gastos) * 100 : 0;
        return `
          <div class="cat-row">
            <div class="cat-row-top">
              <span><strong>${escapeHtml(catNom)}</strong> (${pct.toFixed(1)}%)</span>
              <span class="text-red"><strong>${formatCOP(val)}</strong></span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill" style="width: ${pct}%; background: #dc2626;"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  renderizarDesgloseTemporalDashboard(hoyStr);
}

function renderizarDesgloseTemporalDashboard(hoyStr) {
  const container = document.getElementById('dashDesgloseTemporalList');
  const titulo = document.getElementById('tituloDesgloseTemporal');
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [c.id_categoria, c]));

  if (estadoApp.periodoDashboard === 'mensual') {
    titulo.textContent = '📋 Desglose de las 4 Semanas del Mes (Dinámico)';
    const [anio, mes] = hoyStr.split('-').map(Number);
    let actualMartes = obtenerPrimerMartesMesStr(anio, mes);
    let html = '';

    for (let numSem = 1; numSem <= 4; numSem++) {
      const sabadoSem = sumarDiasFechaStr(actualMartes, 4);
      const jSem = estadoApp.jornadas.filter((j) => j.fecha >= actualMartes && j.fecha <= sabadoSem);
      const idsJ = new Set(jSem.map((j) => j.id_jornada));
      const kmS = jSem.reduce((acc, j) => {
        if (j.kilometraje_inicio !== null && j.kilometraje_fin !== null) {
          return acc + Math.max(0, Number(j.kilometraje_fin) - Number(j.kilometraje_inicio));
        }
        return acc;
      }, 0);
      const ingS = estadoApp.transacciones
        .filter((tx) => {
          if (esTransaccionExcluidaDeReales(tx) || tx.tipo_movimiento !== 'INGRESO') return false;
          const fTx = timestampToBogotaDateStr(tx.fecha_hora);
          const matchFecha = fTx >= actualMartes && fTx <= sabadoSem;
          const matchJornada = Boolean(tx.id_jornada && idsJ.has(tx.id_jornada));
          if (!matchFecha && !matchJornada) return false;
          const cat = catMap[tx.id_categoria];
          return !cat || cat.nombre === CATEGORIA_UBER || !tx.id_jornada;
        })
        .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);

      const cobroKm = kmS > 0 ? ingS / kmS : 0;
      html += `
        <div class="temporal-row">
          <div>
            <strong>Semana ${numSem}</strong> <span class="hint">(${actualMartes} al ${sabadoSem})</span>
          </div>
          <div>
            ${
              kmS > 0 || ingS > 0
                ? `<strong>${formatCOP(ingS)}</strong> / ${kmS} km = <span class="badge badge-blue">$${formatDecimal(cobroKm)}/km</span>`
                : `<span class="hint">Sin actividad</span>`
            }
          </div>
        </div>
      `;
      actualMartes = sumarDiasFechaStr(sabadoSem, 3);
    }
    container.innerHTML = html;
    return;
  }

  titulo.textContent = '📋 Detalle Diario de la Semana Operativa';
  const martesSem = obtenerInicioSemanaOperativaStr(hoyStr);
  const diasOrden = [
    { offset: -1, nombre: 'Lunes', operativo: false },
    { offset: 0, nombre: 'Martes', operativo: true },
    { offset: 1, nombre: 'Miércoles', operativo: true },
    { offset: 2, nombre: 'Jueves', operativo: true },
    { offset: 3, nombre: 'Viernes', operativo: true },
    { offset: 4, nombre: 'Sábado', operativo: true },
    { offset: 5, nombre: 'Domingo', operativo: false }
  ];

  container.innerHTML = diasOrden
    .map((d) => {
      const fStr = sumarDiasFechaStr(martesSem, d.offset);
      const jDia = estadoApp.jornadas.find((j) => j.fecha === fStr);
      const ingDia = estadoApp.transacciones
        .filter((tx) => {
          if (esTransaccionExcluidaDeReales(tx) || tx.tipo_movimiento !== 'INGRESO') return false;
          const matchFecha = timestampToBogotaDateStr(tx.fecha_hora) === fStr;
          const matchJornada = Boolean(jDia && tx.id_jornada === jDia.id_jornada);
          return matchFecha || matchJornada;
        })
        .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);

      if (!jDia && ingDia === 0) {
        return `
          <div class="temporal-row">
            <div><strong>${d.nombre}</strong> <span class="hint">(${fStr})</span></div>
            <span class="hint">${d.operativo ? 'Sin jornada ni ingresos' : 'Día no operativo'}</span>
          </div>
        `;
      }
      const kmD =
        jDia && jDia.kilometraje_inicio !== null && jDia.kilometraje_fin !== null
          ? Math.max(0, Number(jDia.kilometraje_fin) - Number(jDia.kilometraje_inicio))
          : 0;
      const cobroKm = kmD > 0 ? ingDia / kmD : 0;

      return `
        <div class="temporal-row">
          <div><strong>${d.nombre}</strong> <span class="hint">(${fStr})</span></div>
          <div>
            <strong>${formatCOP(ingDia)}</strong> / ${kmD} km = <span class="badge badge-green">$${formatDecimal(cobroKm)}/km</span>
          </div>
        </div>
      `;
    })
    .join('');
}

// ==================== CRUD DE TRANSACCIONES, TRASLADOS, UBER PASS Y ARQUEO ====================
function abrirModalTransaccion(tx = null) {
  const form = document.getElementById('formTransaccion');
  form.reset();
  document.getElementById('txId').value = tx ? tx.id_transaccion : '';
  document.getElementById('txModalTitle').textContent = tx
    ? `✏️ Editar Movimiento #${tx.id_transaccion}`
    : '➕ Registrar Nuevo Movimiento';

  const tipo = tx ? tx.tipo_movimiento : 'GASTO';
  document.getElementById('txTipo').value = tipo;
  actualizarCategoriasPorTipo(tx ? tx.id_categoria : null);

  if (tx) {
    document.getElementById('txMonto').value = Number(tx.monto);
    document.getElementById('txCuenta').value = tx.id_cuenta;
    document.getElementById('txDescripcion').value = tx.descripcion;
    document.getElementById('txJornada').value = tx.id_jornada || '';
    document.getElementById('txFechaHora').value = timestampToDateTimeLocalInput(tx.fecha_hora);
  } else {
    const hoyStr = obtenerFechaBogotaStr();
    const jHoy = estadoApp.jornadas.find((j) => j.fecha === hoyStr);
    document.getElementById('txJornada').value = jHoy ? jHoy.id_jornada : '';
    document.getElementById('txFechaHora').value = obtenerPartesBogota().dateTimeLocalStr;
    const cEf = estadoApp.cuentas.find((c) => c.nombre === CUENTA_EFECTIVO);
    if (cEf) document.getElementById('txCuenta').value = cEf.id_cuenta;
  }

  onCambioCategoriaTx();
  abrirModal('txModal');
}

function actualizarCategoriasPorTipo(selectedCatId = null) {
  const tipo = document.getElementById('txTipo').value;
  const selCat = document.getElementById('txCategoria');
  const tipoNorm = String(tipo || '').trim().toUpperCase();
  const filtradas = estadoApp.categorias.filter(
    (c) => String(c.tipo || '').trim().toUpperCase() === tipoNorm
  );
  if (filtradas.length === 0) {
    selCat.innerHTML = `<option value="">Sin categorías disponibles</option>`;
  } else {
    selCat.innerHTML = filtradas
      .map((c) => `<option value="${c.id_categoria}">${escapeHtml(c.nombre)}${c.es_gasto_hormiga ? ' 🐜' : ''}</option>`)
      .join('');
  }
  if (selectedCatId && filtradas.some((c) => String(c.id_categoria) === String(selectedCatId))) {
    selCat.value = selectedCatId;
  }
  onCambioCategoriaTx();
}

function onCambioCategoriaTx() {
  const catId = Number(document.getElementById('txCategoria').value);
  const cat = estadoApp.categorias.find((c) => c.id_categoria === catId);
  const isEdit = Boolean(document.getElementById('txId').value);
  const grupoGas = document.getElementById('grupoKmGasolina');
  if (!isEdit && cat && cat.nombre === CATEGORIA_GASOLINA) {
    grupoGas.classList.remove('hidden');
  } else {
    grupoGas.classList.add('hidden');
  }
}

document.getElementById('formTransaccion').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!supabaseClient) return;

  const idTx = document.getElementById('txId').value;
  const tipo_movimiento = document.getElementById('txTipo').value;
  const monto = parseFloat(document.getElementById('txMonto').value);
  const id_categoria = parseInt(document.getElementById('txCategoria').value, 10);
  const id_cuenta = parseInt(document.getElementById('txCuenta').value, 10);
  const descripcion = document.getElementById('txDescripcion').value.trim();
  const jornadaVal = document.getElementById('txJornada').value;
  const id_jornada = jornadaVal ? parseInt(jornadaVal, 10) : null;
  const fecha_hora = dateTimeLocalBogotaToISO(document.getElementById('txFechaHora').value);

  if (isNaN(id_categoria) || isNaN(id_cuenta)) {
    mostrarToast('⚠️ Selecciona una categoría y una cuenta válidas.', 'warning');
    return;
  }

  const kmTanqueoRaw = document.getElementById('txKmTanqueo').value;
  const esReset = document.getElementById('txGasolinaReset').checked;

  try {
    if (idTx) {
      const { error } = await supabaseClient
        .from('transacciones')
        .update({
          tipo_movimiento,
          monto,
          id_categoria,
          id_cuenta,
          descripcion,
          id_jornada,
          fecha_hora
        })
        .eq('id_transaccion', Number(idTx));
      if (error) throw error;
      mostrarToast('✅ Movimiento actualizado correctamente.', 'success');
    } else {
      const { error } = await supabaseClient.from('transacciones').insert([
        {
          tipo_movimiento,
          monto,
          id_categoria,
          id_cuenta,
          descripcion,
          id_jornada,
          fecha_hora
        }
      ]);
      if (error) throw error;

      const cat = estadoApp.categorias.find((c) => c.id_categoria === id_categoria);
      if (cat && cat.nombre === CATEGORIA_GASOLINA && kmTanqueoRaw) {
        const kmVal = parseInt(kmTanqueoRaw, 10);
        const ultTanq = estadoApp.tanqueadas[0];
        let avisoSalto = '';
        if (ultTanq && ultTanq.kilometraje !== null && !esReset) {
          const diffKm = kmVal - Number(ultTanq.kilometraje);
          if (diffKm > MAX_KM_ENTRE_TANQUEADAS) {
            avisoSalto = ` ⚠️ Salto de ${diffKm} km detectado (supera ${MAX_KM_ENTRE_TANQUEADAS} km); filtrado del promedio CPK.`;
          }
        }
        const { error: errTanq } = await supabaseClient.from('tanqueadas').insert([
          {
            id_jornada,
            monto,
            kilometraje: kmVal,
            fecha_hora
          }
        ]);
        if (errTanq) throw errTanq;

        if (id_jornada) {
          await supabaseClient
            .from('jornadas')
            .update({ kilometraje_fin: kmVal })
            .eq('id_jornada', id_jornada);
        }
        mostrarToast(`✅ Gasolina y tanqueada (${kmVal} km) registradas.${avisoSalto}`, avisoSalto ? 'warning' : 'success');
      } else {
        mostrarToast('✅ Movimiento registrado correctamente.', 'success');
      }
    }

    cerrarModal('txModal');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error guardando movimiento: ${err.message}`, 'error');
  }
});

async function eliminarTransaccion(idTx) {
  if (!confirm(`¿Seguro que deseas eliminar permanentemente el movimiento #${idTx}?`)) return;
  try {
    const { error } = await supabaseClient.from('transacciones').delete().eq('id_transaccion', idTx);
    if (error) throw error;
    mostrarToast('🗑 Movimiento eliminado.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error eliminando movimiento: ${err.message}`, 'error');
  }
}

function renderizarTablaTransacciones() {
  const tbody = document.getElementById('tablaTransaccionesBody');
  const filtroPeriodo = document.getElementById('filtroTxPeriodo').value;
  const filtroTipo = document.getElementById('filtroTxTipo').value;
  const filtroCuenta = document.getElementById('filtroTxCuenta').value;
  const filtroCategoria = document.getElementById('filtroTxCategoria').value;
  const busqueda = document.getElementById('filtroTxBuscar').value.trim().toLowerCase();

  const hoyStr = obtenerFechaBogotaStr();
  const martesSemStr = obtenerInicioSemanaOperativaStr(hoyStr);
  const inicioSemStr = sumarDiasFechaStr(martesSemStr, -1);
  const finSemStr = sumarDiasFechaStr(martesSemStr, 5);
  const mesPrefijo = hoyStr.slice(0, 7);

  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [c.id_categoria, c]));
  const cuentaMap = Object.fromEntries(estadoApp.cuentas.map((c) => [c.id_cuenta, c]));

  const filtradas = estadoApp.transacciones.filter((tx) => {
    const fechaTx = timestampToBogotaDateStr(tx.fecha_hora);
    if (filtroPeriodo === 'hoy' && fechaTx !== hoyStr) return false;
    if (filtroPeriodo === 'semana' && (fechaTx < inicioSemStr || fechaTx > finSemStr)) return false;
    if (filtroPeriodo === 'mes' && !fechaTx.startsWith(mesPrefijo)) return false;

    if (filtroTipo !== 'TODOS' && tx.tipo_movimiento !== filtroTipo) return false;
    if (filtroCuenta !== 'TODAS' && String(tx.id_cuenta) !== filtroCuenta) return false;
    if (filtroCategoria !== 'TODAS' && String(tx.id_categoria) !== filtroCategoria) return false;
    if (busqueda && !(tx.descripcion || '').toLowerCase().includes(busqueda)) return false;
    return true;
  });

  document.getElementById('contadorTxBadge').textContent = `${filtradas.length} registros`;

  if (filtradas.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="text-center">No hay movimientos que coincidan con los filtros.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtradas
    .map((tx) => {
      const cat = catMap[tx.id_categoria];
      const cuenta = cuentaMap[tx.id_cuenta];
      const esIngreso = tx.tipo_movimiento === 'INGRESO';
      const excluida = esTransaccionExcluidaDeReales(tx);

      return `
        <tr>
          <td>#${tx.id_transaccion}</td>
          <td>${timestampToBogotaDisplay(tx.fecha_hora)}</td>
          <td>
            <span class="badge ${esIngreso ? 'badge-green' : 'badge-red'}">${tx.tipo_movimiento}</span>
          </td>
          <td>
            ${escapeHtml(cat ? cat.nombre : '-')}
            ${cat && cat.es_gasto_hormiga ? '<span class="badge badge-amber">Hormiga</span>' : ''}
          </td>
          <td>
            ${escapeHtml(tx.descripcion)}
            ${excluida ? '<span class="badge badge-dark">No operativo / Ajuste</span>' : ''}
          </td>
          <td>${escapeHtml(cuenta ? cuenta.nombre : '-')}</td>
          <td>${tx.id_jornada ? `#${tx.id_jornada}` : '-'}</td>
          <td class="text-right ${esIngreso ? 'text-green' : 'text-red'}">
            <strong>${esIngreso ? '+' : '-'} ${formatCOP(tx.monto)}</strong>
          </td>
          <td class="text-center">
            <button class="btn btn-edit-ghost btn-sm" onclick='abrirModalTransaccion(${JSON.stringify(tx).replace(/'/g, "&#39;")})' title="Editar">✏️</button>
            <button class="btn btn-danger-ghost btn-sm" onclick="eliminarTransaccion(${tx.id_transaccion})" title="Eliminar">🗑</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

// ==================== TRASLADOS INTERNOS, UBER PASS Y RETIRO UBER ====================
function abrirModalTraslado() {
  document.getElementById('formTraslado').reset();
  const cEf = estadoApp.cuentas.find((c) => c.nombre === CUENTA_EFECTIVO);
  const cDig = estadoApp.cuentas.find((c) => c.nombre === CUENTA_DIGITAL);
  if (cDig) document.getElementById('trasladoOrigen').value = cDig.id_cuenta;
  if (cEf) document.getElementById('trasladoDestino').value = cEf.id_cuenta;
  abrirModal('trasladoModal');
}

document.getElementById('formTraslado').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idOrigen = parseInt(document.getElementById('trasladoOrigen').value, 10);
  const idDestino = parseInt(document.getElementById('trasladoDestino').value, 10);
  const monto = parseFloat(document.getElementById('trasladoMonto').value);

  if (idOrigen === idDestino) {
    mostrarToast('⚠️ La cuenta de origen y destino no pueden ser la misma.', 'warning');
    return;
  }

  const cOrigen = estadoApp.cuentas.find((c) => c.id_cuenta === idOrigen);
  const cDestino = estadoApp.cuentas.find((c) => c.id_cuenta === idDestino);
  const catOtros = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_OTROS) || estadoApp.categorias[0];
  const desc = `Traslado interno (${cOrigen.nombre} a ${cDestino.nombre})`;

  try {
    const { error } = await supabaseClient.from('transacciones').insert([
      {
        monto,
        descripcion: desc,
        id_categoria: catOtros.id_categoria,
        id_cuenta: idOrigen,
        id_jornada: null,
        tipo_movimiento: 'GASTO'
      },
      {
        monto,
        descripcion: desc,
        id_categoria: catOtros.id_categoria,
        id_cuenta: idDestino,
        id_jornada: null,
        tipo_movimiento: 'INGRESO'
      }
    ]);
    if (error) throw error;
    cerrarModal('trasladoModal');
    mostrarToast(`🔄 Traslado de ${formatCOP(monto)} realizado con éxito.`, 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error en traslado: ${err.message}`, 'error');
  }
});

async function activarUberPass() {
  const costoPass = 9900;
  const saldoUber = estadoApp.saldosActuales.uber;
  if (saldoUber < costoPass) {
    mostrarToast(`⚠️ Saldo insuficiente en Uber (${formatCOP(saldoUber)}). Se requieren ${formatCOP(costoPass)}.`, 'warning');
    return;
  }
  if (!confirm(`¿Confirmas activar Uber Pass por ${formatCOP(costoPass)} descontándolo de Saldo Uber (Tarjeta / App)?`)) {
    return;
  }

  const cuentaUber = estadoApp.cuentas.find((c) => c.nombre === CUENTA_UBER);
  const catMant = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_MANTENIMIENTO) || estadoApp.categorias[0];
  const jReciente = estadoApp.jornadas[0];

  try {
    const { error } = await supabaseClient.from('transacciones').insert([
      {
        monto: costoPass,
        descripcion: 'Uber Pass (24h tarifa alta)',
        id_categoria: catMant.id_categoria,
        id_cuenta: cuentaUber.id_cuenta,
        id_jornada: jReciente ? jReciente.id_jornada : null,
        tipo_movimiento: 'GASTO'
      }
    ]);
    if (error) throw error;
    mostrarToast('🎫 ¡Uber Pass activado con éxito!', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error activando Uber Pass: ${err.message}`, 'error');
  }
}

async function retirarSaldoUber() {
  const saldoUber = estadoApp.saldosActuales.uber;
  if (saldoUber <= 0) {
    mostrarToast('ℹ️ No hay saldo retenido en Uber para liberar.', 'warning');
    return;
  }
  if (!confirm(`¿Confirmas que el saldo retenido de ${formatCOP(saldoUber)} ya fue liberado hacia tu cuenta Digital (Nequi / Bancolombia)?`)) {
    return;
  }

  const cuentaUber = estadoApp.cuentas.find((c) => c.nombre === CUENTA_UBER);
  const cuentaDigital = estadoApp.cuentas.find((c) => c.nombre === CUENTA_DIGITAL);
  const catUber = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_UBER) || estadoApp.categorias[0];
  const catOtros = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_OTROS) || estadoApp.categorias[0];

  try {
    const { error } = await supabaseClient.from('transacciones').insert([
      {
        monto: saldoUber,
        descripcion: 'Traslado Saldo Uber (App a Banco)',
        id_categoria: catUber.id_categoria,
        id_cuenta: cuentaUber.id_cuenta,
        id_jornada: null,
        tipo_movimiento: 'GASTO'
      },
      {
        monto: saldoUber,
        descripcion: 'Retiro Uber a Bancolombia',
        id_categoria: catOtros.id_categoria,
        id_cuenta: cuentaDigital.id_cuenta,
        id_jornada: null,
        tipo_movimiento: 'INGRESO'
      }
    ]);
    if (error) throw error;
    mostrarToast(`💸 ${formatCOP(saldoUber)} transferidos de Uber a Digital.`, 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error en retiro de Uber: ${err.message}`, 'error');
  }
}

// ==================== ARQUEO DE SALDOS REALES ====================
function abrirModalArqueo() {
  const { efectivo, digital, uber } = estadoApp.saldosActuales;
  document.getElementById('arqEfectivo').value = efectivo;
  document.getElementById('arqDigital').value = digital;
  document.getElementById('arqUber').value = uber;

  document.getElementById('hintDbEfectivo').textContent = `En sistema: ${formatCOP(efectivo)}`;
  document.getElementById('hintDbDigital').textContent = `En sistema: ${formatCOP(digital)}`;
  document.getElementById('hintDbUber').textContent = `En sistema: ${formatCOP(uber)}`;

  actualizarPreviewArqueo();
  abrirModal('arqueoModal');
}

['arqEfectivo', 'arqDigital', 'arqUber', 'arqEsCierreJornada'].forEach((id) => {
  document.getElementById(id).addEventListener('input', actualizarPreviewArqueo);
});

function actualizarPreviewArqueo() {
  const { efectivo, digital, uber } = estadoApp.saldosActuales;
  const rEf = parseFloat(document.getElementById('arqEfectivo').value) || 0;
  const rDg = parseFloat(document.getElementById('arqDigital').value) || 0;
  const rUb = parseFloat(document.getElementById('arqUber').value) || 0;

  const dEf = rEf - efectivo;
  const dDg = rDg - digital;
  const dUb = rUb - uber;
  const varNeta = dEf + dDg + dUb;

  const hoyStr = obtenerFechaBogotaStr();
  const jHoy = estadoApp.jornadas.find((j) => j.fecha === hoyStr);
  const gastosHoyOp = estadoApp.transacciones
    .filter((tx) => {
      if (tx.tipo_movimiento !== 'GASTO' || esTransaccionExcluidaDeReales(tx)) return false;
      const matchFecha = timestampToBogotaDateStr(tx.fecha_hora) === hoyStr;
      const matchJornada = Boolean(jHoy && tx.id_jornada === jHoy.id_jornada);
      return matchFecha || matchJornada;
    })
    .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);

  const ganadoBruto = Math.max(0, varNeta + gastosHoyOp);

  document.getElementById('arqueoPreviewBox').innerHTML = `
    <strong>Vista previa del arqueo (los saldos ingresados ya reflejan los gastos pagados hoy):</strong><br/>
    • Variación Efectivo: <b>${formatCOP(dEf)}</b> | Digital: <b>${formatCOP(dDg)}</b> | Uber: <b>${formatCOP(dUb)}</b><br/>
    • Gastos operativos hoy: <b>${formatCOP(gastosHoyOp)}</b><br/>
    • Ingreso bruto calculado (sin restar gastos): <b class="text-green">${formatCOP(ganadoBruto)}</b>
  `;
}

document.getElementById('formArqueo').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { efectivo, digital, uber } = estadoApp.saldosActuales;
  const realEf = parseFloat(document.getElementById('arqEfectivo').value);
  const realDg = parseFloat(document.getElementById('arqDigital').value);
  const realUb = parseFloat(document.getElementById('arqUber').value);
  const asociarJornada = document.getElementById('arqEsCierreJornada').checked;

  const diffEf = realEf - efectivo;
  const diffDg = realDg - digital;
  const diffUb = realUb - uber;

  const hoyStr = obtenerFechaBogotaStr();
  const jHoy = estadoApp.jornadas.find((j) => j.fecha === hoyStr);
  const idJornadaHoy = jHoy ? jHoy.id_jornada : null;

  const cEf = estadoApp.cuentas.find((c) => c.nombre === CUENTA_EFECTIVO);
  const cDg = estadoApp.cuentas.find((c) => c.nombre === CUENTA_DIGITAL);
  const cUb = estadoApp.cuentas.find((c) => c.nombre === CUENTA_UBER);

  const catUber = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_UBER) || estadoApp.categorias[0];
  const catOtros = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_OTROS) || estadoApp.categorias[0];

  const inserts = [];

  if (asociarJornada) {
    const gastosHoyOp = estadoApp.transacciones
      .filter((tx) => {
        if (tx.tipo_movimiento !== 'GASTO' || esTransaccionExcluidaDeReales(tx)) return false;
        const matchFecha = timestampToBogotaDateStr(tx.fecha_hora) === hoyStr;
        const matchJornada = Boolean(idJornadaHoy && tx.id_jornada === idJornadaHoy);
        return matchFecha || matchJornada;
      })
      .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);

    if (diffEf !== 0 && cEf) {
      inserts.push({
        monto: Math.abs(diffEf),
        descripcion: diffEf > 0 ? 'Ganado en Efectivo (Jornada)' : 'Ajuste Arqueo Efectivo',
        id_categoria: diffEf > 0 ? catUber.id_categoria : catOtros.id_categoria,
        id_cuenta: cEf.id_cuenta,
        id_jornada: idJornadaHoy,
        tipo_movimiento: diffEf > 0 ? 'INGRESO' : 'GASTO'
      });
    }
    if (diffDg !== 0 && cDg) {
      inserts.push({
        monto: Math.abs(diffDg),
        descripcion: diffDg > 0 ? 'Ganado en Transferencia (Jornada)' : 'Ajuste Arqueo Digital',
        id_categoria: diffDg > 0 ? catUber.id_categoria : catOtros.id_categoria,
        id_cuenta: cDg.id_cuenta,
        id_jornada: idJornadaHoy,
        tipo_movimiento: diffDg > 0 ? 'INGRESO' : 'GASTO'
      });
    }
    if (diffUb !== 0 && cUb) {
      inserts.push({
        monto: Math.abs(diffUb),
        descripcion: diffUb > 0 ? 'Retenido en App Uber (Jornada)' : 'Ajuste Arqueo Uber',
        id_categoria: diffUb > 0 ? catUber.id_categoria : catOtros.id_categoria,
        id_cuenta: cUb.id_cuenta,
        id_jornada: idJornadaHoy,
        tipo_movimiento: diffUb > 0 ? 'INGRESO' : 'GASTO'
      });
    }

    if (gastosHoyOp > 0 && cEf) {
      inserts.push({
        monto: gastosHoyOp,
        descripcion: 'Ingreso cubierto por gastos del día',
        id_categoria: catUber.id_categoria,
        id_cuenta: cEf.id_cuenta,
        id_jornada: idJornadaHoy,
        tipo_movimiento: 'INGRESO'
      });
      inserts.push({
        monto: gastosHoyOp,
        descripcion: 'Traslado interno compensación gastos del día',
        id_categoria: catOtros.id_categoria,
        id_cuenta: cEf.id_cuenta,
        id_jornada: idJornadaHoy,
        tipo_movimiento: 'GASTO'
      });
    }
  } else {
    if (diffEf !== 0 && cEf) {
      inserts.push({
        monto: Math.abs(diffEf),
        descripcion: 'Ajuste Arqueo Efectivo',
        id_categoria: catOtros.id_categoria,
        id_cuenta: cEf.id_cuenta,
        id_jornada: null,
        tipo_movimiento: diffEf > 0 ? 'INGRESO' : 'GASTO'
      });
    }
    if (diffDg !== 0 && cDg) {
      inserts.push({
        monto: Math.abs(diffDg),
        descripcion: 'Ajuste Arqueo Digital',
        id_categoria: catOtros.id_categoria,
        id_cuenta: cDg.id_cuenta,
        id_jornada: null,
        tipo_movimiento: diffDg > 0 ? 'INGRESO' : 'GASTO'
      });
    }
    if (diffUb !== 0 && cUb) {
      inserts.push({
        monto: Math.abs(diffUb),
        descripcion: 'Ajuste Arqueo Uber',
        id_categoria: catOtros.id_categoria,
        id_cuenta: cUb.id_cuenta,
        id_jornada: null,
        tipo_movimiento: diffUb > 0 ? 'INGRESO' : 'GASTO'
      });
    }
  }

  try {
    if (inserts.length > 0) {
      const { error } = await supabaseClient.from('transacciones').insert(inserts);
      if (error) throw error;
    }
    cerrarModal('arqueoModal');
    mostrarToast('✅ Arqueo aplicado y saldos actualizados.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error en arqueo: ${err.message}`, 'error');
  }
});

// ==================== JORNADAS Y TANQUEADAS (CRUD + CPK) ====================
function abrirModalJornada(jornada = null, modo = 'NUEVA') {
  document.getElementById('formJornada').reset();
  document.getElementById('jornadaId').value = jornada ? jornada.id_jornada : '';

  if (modo === 'CERRAR' && jornada) {
    document.getElementById('jornadaModalTitle').textContent = `🏁 Cerrar Jornada (${jornada.fecha})`;
    document.getElementById('jornadaFecha').value = jornada.fecha;
    document.getElementById('jornadaKmInicio').value = jornada.kilometraje_inicio || '';
    document.getElementById('jornadaKmFin').value = jornada.kilometraje_fin || '';
    document.getElementById('jornadaEstado').value = 'CERRADA';
  } else if (jornada) {
    document.getElementById('jornadaModalTitle').textContent = `✏️ Editar Jornada #${jornada.id_jornada}`;
    document.getElementById('jornadaFecha').value = jornada.fecha;
    document.getElementById('jornadaKmInicio').value = jornada.kilometraje_inicio || '';
    document.getElementById('jornadaKmFin').value = jornada.kilometraje_fin || '';
    document.getElementById('jornadaEstado').value = jornada.estado;
  } else {
    document.getElementById('jornadaModalTitle').textContent = '🛵 Iniciar Nueva Jornada';
    document.getElementById('jornadaFecha').value = obtenerFechaBogotaStr();
    const ultConFin = estadoApp.jornadas.find((j) => j.kilometraje_fin !== null);
    document.getElementById('jornadaKmInicio').value = ultConFin ? ultConFin.kilometraje_fin : '';
    document.getElementById('jornadaEstado').value = 'ACTIVA';
  }

  abrirModal('jornadaModal');
}

function abrirModalJornadaRapida() {
  const hoyStr = obtenerFechaBogotaStr();
  const jHoy = estadoApp.jornadas.find((j) => j.fecha === hoyStr);
  if (!jHoy) abrirModalJornada(null, 'INICIAR');
  else if (jHoy.estado === 'ACTIVA') abrirModalJornada(jHoy, 'CERRAR');
  else abrirModalJornada(jHoy, 'EDITAR');
}

document.getElementById('formJornada').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idJ = document.getElementById('jornadaId').value;
  const fecha = document.getElementById('jornadaFecha').value;
  const kilometraje_inicio = parseInt(document.getElementById('jornadaKmInicio').value, 10);
  const kmFinRaw = document.getElementById('jornadaKmFin').value;
  const kilometraje_fin = kmFinRaw !== '' ? parseInt(kmFinRaw, 10) : null;
  const estado = document.getElementById('jornadaEstado').value;
  const marcarTrabajo = document.getElementById('jornadaMarcarTareaTrabajo').checked;

  if (kilometraje_fin !== null && kilometraje_fin < kilometraje_inicio) {
    mostrarToast('⚠️ El kilometraje final no puede ser menor al inicial.', 'warning');
    return;
  }

  try {
    if (idJ) {
      const { error } = await supabaseClient
        .from('jornadas')
        .update({ fecha, kilometraje_inicio, kilometraje_fin, estado })
        .eq('id_jornada', Number(idJ));
      if (error) throw error;
    } else {
      const { error } = await supabaseClient
        .from('jornadas')
        .insert([{ fecha, kilometraje_inicio, kilometraje_fin, estado }]);
      if (error) throw error;
    }

    if (estado === 'CERRADA' && marcarTrabajo) {
      const tareasTrabajo = estadoApp.agendaDiaria.filter(
        (t) =>
          t.fecha === fecha &&
          (t.es_trabajo === true || (t.descripcion || '').toLowerCase().includes('trabajar'))
      );
      for (const tt of tareasTrabajo) {
        await supabaseClient
          .from('agenda_diaria')
          .update({ estado: 'COMPLETADA' })
          .eq('id_tarea', tt.id_tarea);
      }
    }

    cerrarModal('jornadaModal');
    mostrarToast(estado === 'CERRADA' ? '🏁 Jornada cerrada correctamente.' : '🛵 Jornada guardada.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error guardando jornada: ${err.message}`, 'error');
  }
});

async function eliminarJornada(idJornada) {
  if (!confirm(`¿Eliminar la jornada #${idJornada}? Las transacciones asociadas quedarán sin jornada.`)) return;
  try {
    const { error } = await supabaseClient.from('jornadas').delete().eq('id_jornada', idJornada);
    if (error) throw error;
    mostrarToast('🗑 Jornada eliminada.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error eliminando jornada: ${err.message}`, 'error');
  }
}

document.getElementById('tanqueadaRegistrarGasto').addEventListener('change', (e) => {
  document.getElementById('grupoCuentaTanqueada').classList.toggle('hidden', !e.target.checked);
});

function abrirModalTanqueada(tanq = null) {
  document.getElementById('formTanqueada').reset();
  document.getElementById('tanqueadaId').value = tanq ? tanq.id_tanqueada : '';
  document.getElementById('tanqueadaModalTitle').textContent = tanq
    ? `✏️ Editar Tanqueada #${tanq.id_tanqueada}`
    : '⛽ Registrar Tanqueada';

  const grupoCrearGasto = document.getElementById('grupoCrearGastoTanqueada');
  const grupoCuenta = document.getElementById('grupoCuentaTanqueada');

  if (tanq) {
    document.getElementById('tanqueadaMonto').value = Number(tanq.monto);
    document.getElementById('tanqueadaKm').value = Number(tanq.kilometraje);
    document.getElementById('tanqueadaJornada').value = tanq.id_jornada || '';
    document.getElementById('tanqueadaFechaHora').value = timestampToDateTimeLocalInput(tanq.fecha_hora);
    grupoCrearGasto.classList.add('hidden');
    grupoCuenta.classList.add('hidden');
  } else {
    const jReciente = estadoApp.jornadas[0];
    document.getElementById('tanqueadaJornada').value = jReciente ? jReciente.id_jornada : '';
    document.getElementById('tanqueadaFechaHora').value = obtenerPartesBogota().dateTimeLocalStr;
    grupoCrearGasto.classList.remove('hidden');
    document.getElementById('tanqueadaRegistrarGasto').checked = true;
    grupoCuenta.classList.remove('hidden');
  }

  abrirModal('tanqueadaModal');
}

document.getElementById('formTanqueada').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idT = document.getElementById('tanqueadaId').value;
  const monto = parseFloat(document.getElementById('tanqueadaMonto').value);
  const kilometraje = parseInt(document.getElementById('tanqueadaKm').value, 10);
  const jVal = document.getElementById('tanqueadaJornada').value;
  const id_jornada = jVal ? parseInt(jVal, 10) : null;
  const fecha_hora = dateTimeLocalBogotaToISO(document.getElementById('tanqueadaFechaHora').value);

  try {
    if (idT) {
      const { error } = await supabaseClient
        .from('tanqueadas')
        .update({ monto, kilometraje, id_jornada, fecha_hora })
        .eq('id_tanqueada', Number(idT));
      if (error) throw error;
      mostrarToast('✅ Tanqueada actualizada.', 'success');
    } else {
      const { error } = await supabaseClient
        .from('tanqueadas')
        .insert([{ monto, kilometraje, id_jornada, fecha_hora }]);
      if (error) throw error;

      if (document.getElementById('tanqueadaRegistrarGasto').checked) {
        const catGas = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_GASOLINA) || estadoApp.categorias[0];
        const idCuenta = parseInt(document.getElementById('tanqueadaCuenta').value, 10);
        await supabaseClient.from('transacciones').insert([
          {
            monto,
            descripcion: 'Gasolina',
            id_categoria: catGas.id_categoria,
            id_cuenta: idCuenta,
            id_jornada,
            tipo_movimiento: 'GASTO',
            fecha_hora
          }
        ]);
      }

      if (id_jornada) {
        await supabaseClient
          .from('jornadas')
          .update({ kilometraje_fin: kilometraje })
          .eq('id_jornada', id_jornada);
      }

      mostrarToast('⛽ Tanqueada registrada con éxito.', 'success');
    }

    cerrarModal('tanqueadaModal');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error guardando tanqueada: ${err.message}`, 'error');
  }
});

async function eliminarTanqueada(idT) {
  if (!confirm(`¿Eliminar la tanqueada #${idT}?`)) return;
  try {
    const { error } = await supabaseClient.from('tanqueadas').delete().eq('id_tanqueada', idT);
    if (error) throw error;
    mostrarToast('🗑 Tanqueada eliminada.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error eliminando tanqueada: ${err.message}`, 'error');
  }
}

function renderizarJornadasYGasolina() {
  const hoyStr = obtenerFechaBogotaStr();
  const mesPrefijo = hoyStr.slice(0, 7);
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [c.id_categoria, c]));

  const tanqMes = estadoApp.tanqueadas.filter((t) => timestampToBogotaDateStr(t.fecha_hora).startsWith(mesPrefijo));
  const gastoMes = tanqMes.reduce((acc, t) => acc + Number(t.monto || 0), 0);
  document.getElementById('gasGastoMes').textContent = formatCOP(gastoMes);
  document.getElementById('gasVecesMes').textContent = `${tanqMes.length} tanqueadas este mes`;

  const ordenadas = [...estadoApp.tanqueadas].sort((a, b) => new Date(b.fecha_hora) - new Date(a.fecha_hora));
  let totalKmHist = 0;
  let totalDineroHist = 0;

  for (let i = 0; i < ordenadas.length - 1; i++) {
    const d = Number(ordenadas[i].kilometraje) - Number(ordenadas[i + 1].kilometraje);
    const m = Number(ordenadas[i].monto);
    if (d > 0 && d <= MAX_KM_ENTRE_TANQUEADAS && m / d >= MIN_CPK_VALIDO) {
      totalKmHist += d;
      totalDineroHist += m;
    }
  }
  const cpkHist = totalKmHist > 0 ? totalDineroHist / totalKmHist : 0;
  document.getElementById('gasCpkHistorico').textContent = `$${formatDecimal(cpkHist)} / km`;

  if (ordenadas.length >= 2) {
    const dUlt = Number(ordenadas[0].kilometraje) - Number(ordenadas[1].kilometraje);
    const mUlt = Number(ordenadas[0].monto);
    if (dUlt > 0 && dUlt <= MAX_KM_ENTRE_TANQUEADAS) {
      document.getElementById('gasCpkUltima').textContent = `$${formatDecimal(mUlt / dUlt)} / km`;
      document.getElementById('gasDetalleUltima').textContent = `${dUlt} km recorridos (${formatCOP(mUlt)})`;
    } else {
      document.getElementById('gasCpkUltima').textContent = 'Salto filtrado';
      document.getElementById('gasDetalleUltima').textContent = `Diferencia de ${dUlt} km (> ${MAX_KM_ENTRE_TANQUEADAS} km)`;
    }
  }

  const tbodyJ = document.getElementById('tablaJornadasBody');
  if (estadoApp.jornadas.length === 0) {
    tbodyJ.innerHTML = `<tr><td colspan="8" class="text-center">Sin jornadas registradas.</td></tr>`;
  } else {
    tbodyJ.innerHTML = estadoApp.jornadas
      .map((j) => {
        const dist =
          j.kilometraje_inicio !== null && j.kilometraje_fin !== null
            ? Math.max(0, Number(j.kilometraje_fin) - Number(j.kilometraje_inicio))
            : null;
        const ingUber = estadoApp.transacciones
          .filter((tx) => {
            if (esTransaccionExcluidaDeReales(tx) || tx.tipo_movimiento !== 'INGRESO') return false;
            const matchJornada = tx.id_jornada === j.id_jornada;
            const matchFechaSinJornada = !tx.id_jornada && timestampToBogotaDateStr(tx.fecha_hora) === j.fecha;
            if (!matchJornada && !matchFechaSinJornada) return false;
            const cat = catMap[tx.id_categoria];
            return !cat || cat.nombre === CATEGORIA_UBER || matchFechaSinJornada;
          })
          .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);
        const cobroKm = dist && dist > 0 ? ingUber / dist : 0;

        return `
          <tr>
            <td><strong>${j.fecha}</strong></td>
            <td>${j.kilometraje_inicio !== null ? Number(j.kilometraje_inicio).toLocaleString('es-CO') : '-'}</td>
            <td>${j.kilometraje_fin !== null ? Number(j.kilometraje_fin).toLocaleString('es-CO') : '-'}</td>
            <td>${dist !== null ? `${dist.toLocaleString('es-CO')} km` : '-'}</td>
            <td class="text-green"><strong>${formatCOP(ingUber)}</strong></td>
            <td>${dist && dist > 0 ? `$${formatDecimal(cobroKm)}` : '-'}</td>
            <td><span class="badge ${j.estado === 'ACTIVA' ? 'badge-green' : 'badge-dark'}">${j.estado}</span></td>
            <td class="text-center">
              <button class="btn btn-edit-ghost btn-sm" onclick='abrirModalJornada(${JSON.stringify(j).replace(/'/g, "&#39;")}, "EDITAR")'>✏️</button>
              <button class="btn btn-danger-ghost btn-sm" onclick="eliminarJornada(${j.id_jornada})">🗑</button>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  const tbodyT = document.getElementById('tablaTanqueadasBody');
  if (ordenadas.length === 0) {
    tbodyT.innerHTML = `<tr><td colspan="6" class="text-center">Sin tanqueadas registradas.</td></tr>`;
  } else {
    tbodyT.innerHTML = ordenadas
      .map((t, idx) => {
        const sig = ordenadas[idx + 1];
        let distTxt = '-';
        let cpkTxt = '-';
        if (sig) {
          const dist = Number(t.kilometraje) - Number(sig.kilometraje);
          if (dist > 0 && dist <= MAX_KM_ENTRE_TANQUEADAS) {
            distTxt = `${dist.toLocaleString('es-CO')} km`;
            cpkTxt = `$${formatDecimal(Number(t.monto) / dist)} / km`;
          } else {
            distTxt = `${dist} km ⚠️`;
            cpkTxt = 'Filtrado';
          }
        }
        return `
          <tr>
            <td>${timestampToBogotaDisplay(t.fecha_hora)}</td>
            <td><strong>${Number(t.kilometraje).toLocaleString('es-CO')} km</strong></td>
            <td>${distTxt}</td>
            <td>${formatCOP(t.monto)}</td>
            <td>${cpkTxt}</td>
            <td class="text-center">
              <button class="btn btn-edit-ghost btn-sm" onclick='abrirModalTanqueada(${JSON.stringify(t).replace(/'/g, "&#39;")})'>✏️</button>
              <button class="btn btn-danger-ghost btn-sm" onclick="eliminarTanqueada(${t.id_tanqueada})">🗑</button>
            </td>
          </tr>
        `;
      })
      .join('');
  }
}

// ==================== AGENDA DIARIA Y PLANIFICACIÓN SEMANAL ====================
async function asegurarTareaLunesFinanzasEnPlantilla() {
  const descLunes = 'Organizar mi agenda y mis finanzas';
  const existe = estadoApp.agendaPlantilla.some(
    (p) =>
      p.descripcion === descLunes &&
      String(p.hora).slice(0, 5) === '10:00' &&
      Array.isArray(p.dias_semana) &&
      p.dias_semana.includes('Lunes')
  );
  if (!existe && supabaseClient) {
    const { data, error } = await supabaseClient
      .from('agenda_plantilla')
      .insert([
        {
          descripcion: descLunes,
          hora: '10:00:00',
          dias_semana: ['Lunes'],
          es_trabajo: false
        }
      ])
      .select();
    if (!error && data) {
      estadoApp.agendaPlantilla.push(...data);
    }
  }
}

const sincronizandoAgendaFechas = new Set();

function normalizarClaveTareaAgenda(hora, descripcion) {
  const h = String(hora || '').trim().slice(0, 5);
  const d = String(descripcion || '').trim().replace(/\s+/g, ' ').toLowerCase();
  return `${h}|${d}`;
}

function obtenerTareasAgendaUnicas(fechaStr) {
  const delDia = estadoApp.agendaDiaria
    .filter((t) => t.fecha === fechaStr)
    .sort((a, b) => String(a.hora).localeCompare(String(b.hora)) || Number(a.id_tarea) - Number(b.id_tarea));

  const mapaUnicas = new Map();
  for (const t of delDia) {
    const clave = normalizarClaveTareaAgenda(t.hora, t.descripcion);
    if (!mapaUnicas.has(clave)) {
      mapaUnicas.set(clave, t);
    } else {
      const previa = mapaUnicas.get(clave);
      if (previa.estado !== 'COMPLETADA' && t.estado === 'COMPLETADA') {
        mapaUnicas.set(clave, t);
      }
    }
  }

  return Array.from(mapaUnicas.values()).sort(
    (a, b) => String(a.hora).localeCompare(String(b.hora)) || Number(a.id_tarea) - Number(b.id_tarea)
  );
}

async function generarAgendaDiariaParaFecha(fechaStr, forzarSincronizacion = false) {
  if (!supabaseClient || !fechaStr) return;
  if (sincronizandoAgendaFechas.has(fechaStr)) return;

  const existentes = estadoApp.agendaDiaria.filter((t) => t.fecha === fechaStr);
  if (existentes.length > 0 && !forzarSincronizacion) return;

  sincronizandoAgendaFechas.add(fechaStr);
  try {
    const wd = obtenerWeekdayPython(fechaStr);
    const diaNombre = DIAS_SEMANA_NOMBRES[wd];
    const plantillasDia = estadoApp.agendaPlantilla.filter(
      (p) => Array.isArray(p.dias_semana) && p.dias_semana.includes(diaNombre)
    );

    const clavesExistentes = new Set(
      existentes.map((e) => normalizarClaveTareaAgenda(e.hora, e.descripcion))
    );

    const nuevas = [];
    for (const pl of plantillasDia) {
      const clavePl = normalizarClaveTareaAgenda(pl.hora, pl.descripcion);
      if (!clavesExistentes.has(clavePl)) {
        clavesExistentes.add(clavePl);
        nuevas.push({
          fecha: fechaStr,
          descripcion: String(pl.descripcion || '').trim(),
          hora: pl.hora,
          estado: 'PENDIENTE',
          es_trabajo: Boolean(pl.es_trabajo)
        });
      }
    }

    if (nuevas.length > 0) {
      const { data, error } = await supabaseClient.from('agenda_diaria').insert(nuevas).select();
      if (!error && data) {
        for (const row of data) {
          if (!estadoApp.agendaDiaria.some((x) => x.id_tarea === row.id_tarea)) {
            estadoApp.agendaDiaria.push(row);
          }
        }
      }
    }
  } finally {
    sincronizandoAgendaFechas.delete(fechaStr);
  }
}

function generarFraseMotivacion(completadas, total, porcentaje, esParaManana = false) {
  if (esParaManana) {
    return '🌟 Prepárate con disciplina para conquistar el día de mañana.';
  }
  const hora = obtenerPartesBogota().hour;
  const pendientes = Math.max(total - completadas, 0);

  if (total > 0 && pendientes === 0) {
    return '🏆 ¡100% completado! Disciplina impecable hoy, Mateo. Con Dios y constancia todo se logra.';
  }
  if (hora < 12) {
    if (completadas === 0) return `🌅 Arranca el día con determinación: te esperan ${pendientes} tareas.`;
    if (pendientes === 1) return '🔥 ¡Tremenda mañana! Solo te queda 1 tarea pendiente para cerrar el día perfecto.';
    return `⚡ ¡Excelente ritmo matutino (${porcentaje}%)! Llevas ${completadas} listas y te quedan ${pendientes}.`;
  } else if (hora < 18) {
    if (pendientes === 1) return '🎯 ¡Recta final de la tarde! Solo 1 tarea pendiente para completar el 100%.';
    if (porcentaje >= 50) return `💪 ¡Buen avance esta tarde (${porcentaje}%)! Mantén el enfoque en las ${pendientes} tareas restantes.`;
    return `🚀 Aún tienes toda la tarde para remontar: te quedan ${pendientes} tareas.`;
  } else {
    if (pendientes === 1) return '🌙 ¡Último esfuerzo de la noche! Solo te falta 1 tarea para cerrar con broche de oro.';
    return `🔥 Cierre de jornada en marcha (${porcentaje}%): quedan ${pendientes} tareas.`;
  }
}

function seleccionarFechaAgenda(modo) {
  const hoyStr = obtenerFechaBogotaStr();
  const picker = document.getElementById('agendaFechaPicker');
  if (modo === 'hoy') {
    picker.value = hoyStr;
  } else if (modo === 'manana') {
    picker.value = sumarDiasFechaStr(hoyStr, 1);
  }
  cargarAgendaFechaSeleccionada();
}

async function cargarAgendaFechaSeleccionada() {
  const picker = document.getElementById('agendaFechaPicker');
  const hoyStr = obtenerFechaBogotaStr();
  if (!picker.value) picker.value = hoyStr;
  const fechaSel = picker.value;

  await generarAgendaDiariaParaFecha(fechaSel, false);

  const wd = obtenerWeekdayPython(fechaSel);
  const diaNombre = DIAS_SEMANA_NOMBRES[wd];
  const tareas = obtenerTareasAgendaUnicas(fechaSel);

  const completadas = tareas.filter((t) => t.estado === 'COMPLETADA').length;
  const total = tareas.length;
  const pct = total > 0 ? Math.round((completadas / total) * 100) : 0;

  document.getElementById('agendaTituloFecha').textContent = `🗓️ Agenda del ${diaNombre} (${fechaSel})`;
  document.getElementById('agendaFraseMotivacion').textContent = generarFraseMotivacion(
    completadas,
    total,
    pct,
    fechaSel > hoyStr
  );
  document.getElementById('agendaProgresoTexto').textContent = `${completadas}/${total} (${pct}%)`;
  document.getElementById('agendaProgresoBarra').style.width = `${pct}%`;

  const retroBox = document.getElementById('agendaRetroalimentacionBox');
  if (total > 0 && completadas === total) {
    retroBox.classList.remove('hidden');
    retroBox.innerHTML = `🎉 <strong>¡CUMPLIMIENTO TOTAL (100%)!</strong> ¡Has completado todas tus tareas del día! Sigue así con esa disciplina y constancia buscando siempre la guía de Dios.`;
  } else {
    retroBox.classList.add('hidden');
  }

  const container = document.getElementById('listaTareasDiarias');
  if (tareas.length === 0) {
    container.innerHTML = `<p class="empty-text">No hay tareas programadas para esta fecha.</p>`;
    return;
  }

  container.innerHTML = tareas
    .map((t) => {
      const isDone = t.estado === 'COMPLETADA';
      return `
        <div class="agenda-item-card ${isDone ? 'completed' : ''}">
          <div class="agenda-item-left">
            <input type="checkbox" class="agenda-check" ${isDone ? 'checked' : ''} onchange="toggleEstadoTareaDiaria(${t.id_tarea}, '${isDone ? 'PENDIENTE' : 'COMPLETADA'}')" />
            <span class="agenda-time">${String(t.hora).slice(0, 5)}</span>
            <span class="agenda-desc">${escapeHtml(t.descripcion)}</span>
            ${t.es_trabajo ? '<span class="badge badge-blue">🛵 Trabajo</span>' : ''}
          </div>
          <div>
            <button class="btn btn-edit-ghost btn-sm" onclick='abrirModalTareaDiaria(${JSON.stringify(t).replace(/'/g, "&#39;")})'>✏️</button>
            <button class="btn btn-danger-ghost btn-sm" onclick="eliminarTareaDiaria(${t.id_tarea})">🗑</button>
          </div>
        </div>
      `;
    })
    .join('');
}

async function sincronizarAgendaConPlantillaActual() {
  const fechaSel = document.getElementById('agendaFechaPicker').value || obtenerFechaBogotaStr();
  await generarAgendaDiariaParaFecha(fechaSel, true);
  mostrarToast(`🔄 Agenda del ${fechaSel} sincronizada con la plantilla.`, 'success');
  cargarAgendaFechaSeleccionada();
  renderizarDashboard();
}

async function toggleEstadoTareaDiaria(idTarea, nuevoEstado) {
  try {
    const tareaObj = estadoApp.agendaDiaria.find((t) => t.id_tarea === idTarea);
    if (tareaObj) {
      const claveObj = normalizarClaveTareaAgenda(tareaObj.hora, tareaObj.descripcion);
      const idsEquivalentes = estadoApp.agendaDiaria
        .filter(
          (t) =>
            t.fecha === tareaObj.fecha &&
            normalizarClaveTareaAgenda(t.hora, t.descripcion) === claveObj
        )
        .map((t) => t.id_tarea);

      const { error } = await supabaseClient
        .from('agenda_diaria')
        .update({ estado: nuevoEstado })
        .in('id_tarea', idsEquivalentes.length > 0 ? idsEquivalentes : [idTarea]);
      if (error) throw error;
    } else {
      const { error } = await supabaseClient
        .from('agenda_diaria')
        .update({ estado: nuevoEstado })
        .eq('id_tarea', idTarea);
      if (error) throw error;
    }
    mostrarToast(nuevoEstado === 'COMPLETADA' ? '✅ Tarea completada.' : '⏳ Tarea marcada como pendiente.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error actualizando tarea: ${err.message}`, 'error');
  }
}

function abrirModalTareaDiaria(tarea = null) {
  document.getElementById('formTareaDiaria').reset();
  document.getElementById('tareaDiariaId').value = tarea ? tarea.id_tarea : '';
  document.getElementById('tareaDiariaModalTitle').textContent = tarea
    ? '✏️ Editar Tarea de Agenda'
    : '➕ Nueva Tarea en Agenda';

  if (tarea) {
    document.getElementById('tareaDiariaFecha').value = tarea.fecha;
    document.getElementById('tareaDiariaHora').value = String(tarea.hora).slice(0, 5);
    document.getElementById('tareaDiariaDesc').value = tarea.descripcion;
    document.getElementById('tareaDiariaEstado').value = tarea.estado;
    document.getElementById('tareaDiariaEsTrabajo').checked = Boolean(tarea.es_trabajo);
  } else {
    document.getElementById('tareaDiariaFecha').value =
      document.getElementById('agendaFechaPicker').value || obtenerFechaBogotaStr();
    document.getElementById('tareaDiariaHora').value = obtenerPartesBogota().timeStr;
    document.getElementById('tareaDiariaEstado').value = 'PENDIENTE';
  }

  abrirModal('tareaDiariaModal');
}

document.getElementById('formTareaDiaria').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idT = document.getElementById('tareaDiariaId').value;
  const fecha = document.getElementById('tareaDiariaFecha').value;
  const hora = `${document.getElementById('tareaDiariaHora').value}:00`;
  const descripcion = document.getElementById('tareaDiariaDesc').value.trim();
  const estado = document.getElementById('tareaDiariaEstado').value;
  const es_trabajo = document.getElementById('tareaDiariaEsTrabajo').checked;

  try {
    if (idT) {
      const { error } = await supabaseClient
        .from('agenda_diaria')
        .update({ fecha, hora, descripcion, estado, es_trabajo })
        .eq('id_tarea', Number(idT));
      if (error) throw error;
    } else {
      const { error } = await supabaseClient
        .from('agenda_diaria')
        .insert([{ fecha, hora, descripcion, estado, es_trabajo }]);
      if (error) throw error;
    }

    cerrarModal('tareaDiariaModal');
    mostrarToast('✅ Tarea guardada en la agenda.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error guardando tarea: ${err.message}`, 'error');
  }
});

async function eliminarTareaDiaria(idTarea) {
  if (!confirm('¿Eliminar esta tarea de la agenda diaria?')) return;
  try {
    const tareaObj = estadoApp.agendaDiaria.find((t) => t.id_tarea === idTarea);
    if (tareaObj) {
      const claveObj = normalizarClaveTareaAgenda(tareaObj.hora, tareaObj.descripcion);
      const idsEquivalentes = estadoApp.agendaDiaria
        .filter(
          (t) =>
            t.fecha === tareaObj.fecha &&
            normalizarClaveTareaAgenda(t.hora, t.descripcion) === claveObj
        )
        .map((t) => t.id_tarea);

      const { error } = await supabaseClient
        .from('agenda_diaria')
        .delete()
        .in('id_tarea', idsEquivalentes.length > 0 ? idsEquivalentes : [idTarea]);
      if (error) throw error;
    } else {
      const { error } = await supabaseClient.from('agenda_diaria').delete().eq('id_tarea', idTarea);
      if (error) throw error;
    }
    mostrarToast('🗑 Tarea eliminada.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error eliminando tarea: ${err.message}`, 'error');
  }
}

// ==================== PLANIFICACIÓN SEMANAL (agenda_plantilla) ====================
function renderizarPlanificacionSemanal() {
  const container = document.getElementById('weekGridContainer');
  const hoyStr = obtenerFechaBogotaStr();
  const diaHoyNombre = DIAS_SEMANA_NOMBRES[obtenerWeekdayPython(hoyStr)];

  container.innerHTML = DIAS_SEMANA_NOMBRES.map((diaNom) => {
    const rutinasBrutas = estadoApp.agendaPlantilla
      .filter((p) => Array.isArray(p.dias_semana) && p.dias_semana.includes(diaNom))
      .sort((a, b) => String(a.hora).localeCompare(String(b.hora)) || Number(a.id_plantilla) - Number(b.id_plantilla));
    const mapaRutinasUnicas = new Map();
    for (const r of rutinasBrutas) {
      const claveR = normalizarClaveTareaAgenda(r.hora, r.descripcion);
      if (!mapaRutinasUnicas.has(claveR)) mapaRutinasUnicas.set(claveR, r);
    }
    const rutinasDia = Array.from(mapaRutinasUnicas.values());

    return `
      <div class="day-column ${diaNom === diaHoyNombre ? 'today-col' : ''}">
        <div class="day-col-header">
          <h4>${diaNom}</h4>
          <button class="btn btn-edit-ghost btn-sm" onclick="abrirModalPlantilla(null, '${diaNom}')" title="Agregar a ${diaNom}">+</button>
        </div>
        ${
          rutinasDia.length === 0
            ? `<p class="empty-text">Sin rutinas</p>`
            : rutinasDia
                .map(
                  (r) => `
                  <div class="plantilla-card">
                    <div class="plantilla-card-top">
                      <span>${String(r.hora).slice(0, 5)}</span>
                      ${r.es_trabajo ? '<span class="badge badge-blue">Trabajo</span>' : ''}
                    </div>
                    <div>${escapeHtml(r.descripcion)}</div>
                    <div class="plantilla-card-actions">
                      <button class="btn btn-edit-ghost btn-sm" onclick='abrirModalPlantilla(${JSON.stringify(r).replace(/'/g, "&#39;")})'>✏️</button>
                      <button class="btn btn-danger-ghost btn-sm" onclick="eliminarPlantilla(${r.id_plantilla})">🗑</button>
                    </div>
                  </div>
                `
                )
                .join('')
        }
      </div>
    `;
  }).join('');
}

function abrirModalPlantilla(plantilla = null, diaPreseleccionado = null) {
  document.getElementById('formPlantilla').reset();
  document.getElementById('plantillaId').value = plantilla ? plantilla.id_plantilla : '';
  document.getElementById('plantillaModalTitle').textContent = plantilla
    ? '✏️ Editar Rutina Recurrente'
    : '➕ Nueva Rutina Recurrente';

  const checkboxes = document.querySelectorAll('#plantillaDiasCheckboxes input[type="checkbox"]');
  checkboxes.forEach((cb) => (cb.checked = false));

  if (plantilla) {
    document.getElementById('plantillaHora').value = String(plantilla.hora).slice(0, 5);
    document.getElementById('plantillaDesc').value = plantilla.descripcion;
    document.getElementById('plantillaEsTrabajo').checked = Boolean(plantilla.es_trabajo);
    checkboxes.forEach((cb) => {
      if (Array.isArray(plantilla.dias_semana) && plantilla.dias_semana.includes(cb.value)) {
        cb.checked = true;
      }
    });
  } else if (diaPreseleccionado) {
    checkboxes.forEach((cb) => {
      if (cb.value === diaPreseleccionado) cb.checked = true;
    });
  }

  abrirModal('plantillaModal');
}

document.getElementById('formPlantilla').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idPl = document.getElementById('plantillaId').value;
  const hora = `${document.getElementById('plantillaHora').value}:00`;
  const descripcion = document.getElementById('plantillaDesc').value.trim();
  const es_trabajo = document.getElementById('plantillaEsTrabajo').checked;
  const dias_semana = Array.from(
    document.querySelectorAll('#plantillaDiasCheckboxes input[type="checkbox"]:checked')
  ).map((cb) => cb.value);

  if (dias_semana.length === 0) {
    mostrarToast('⚠️ Selecciona al menos un día de la semana.', 'warning');
    return;
  }

  const sincronizarAhora = document.getElementById('plantillaSincronizarAhora').checked;

  try {
    if (idPl) {
      const anterior = estadoApp.agendaPlantilla.find((p) => p.id_plantilla === Number(idPl));
      const { error } = await supabaseClient
        .from('agenda_plantilla')
        .update({ descripcion, hora, dias_semana, es_trabajo })
        .eq('id_plantilla', Number(idPl));
      if (error) throw error;

      if (sincronizarAhora && anterior) {
        const hoyStr = obtenerFechaBogotaStr();
        await supabaseClient
          .from('agenda_diaria')
          .update({ descripcion, hora, es_trabajo })
          .gte('fecha', hoyStr)
          .eq('descripcion', anterior.descripcion)
          .eq('hora', anterior.hora)
          .eq('estado', 'PENDIENTE');
      }
    } else {
      const { error } = await supabaseClient
        .from('agenda_plantilla')
        .insert([{ descripcion, hora, dias_semana, es_trabajo }]);
      if (error) throw error;
    }

    cerrarModal('plantillaModal');
    await recargarTodo();
    if (sincronizarAhora) {
      await sincronizarTodaLaSemana(false);
    }
    mostrarToast('✅ Plantilla semanal guardada y sincronizada.', 'success');
  } catch (err) {
    mostrarToast(`❌ Error guardando plantilla: ${err.message}`, 'error');
  }
});

async function eliminarPlantilla(idPl) {
  const pl = estadoApp.agendaPlantilla.find((p) => p.id_plantilla === idPl);
  if (!confirm('¿Eliminar permanentemente esta rutina de la plantilla semanal?')) return;
  try {
    const { error } = await supabaseClient.from('agenda_plantilla').delete().eq('id_plantilla', idPl);
    if (error) throw error;

    if (pl) {
      const hoyStr = obtenerFechaBogotaStr();
      await supabaseClient
        .from('agenda_diaria')
        .delete()
        .gte('fecha', hoyStr)
        .eq('descripcion', pl.descripcion)
        .eq('hora', pl.hora)
        .eq('estado', 'PENDIENTE');
    }

    mostrarToast('🗑 Rutina eliminada de la plantilla semanal.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error eliminando rutina: ${err.message}`, 'error');
  }
}

async function sincronizarTodaLaSemana(notificar = true) {
  const hoyStr = obtenerFechaBogotaStr();
  const wdHoy = obtenerWeekdayPython(hoyStr);
  const lunesSem = sumarDiasFechaStr(hoyStr, -wdHoy);

  for (let i = 0; i < 7; i++) {
    const diaStr = sumarDiasFechaStr(lunesSem, i);
    if (diaStr >= hoyStr) {
      await generarAgendaDiariaParaFecha(diaStr, true);
    }
  }
  if (notificar) {
    mostrarToast('🔄 Toda la semana actual fue sincronizada con tu plantilla.', 'success');
    await recargarTodo();
  }
}

// ==================== GENERACIÓN DE REPORTES PDF (jsPDF + AutoTable) ====================
function descargarPdfPeriodo() {
  const tipo = document.getElementById('repPeriodoSelect').value;
  const m = calcularMetricasPeriodo(tipo);
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [c.id_categoria, c]));

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFontSize(16);
  doc.setTextColor(27, 79, 114);
  doc.text(m.rango.titulo, 14, 18);

  doc.setFontSize(9);
  doc.setTextColor(120, 120, 120);
  doc.text(`Generado: ${timestampToBogotaDisplay(new Date().toISOString())} (America/Bogota) | Fabio Finanzas`, 14, 24);

  doc.autoTable({
    startY: 30,
    head: [['Indicador', 'Valor']],
    body: [
      ['Total Ingresos (Sin restar gastos)', formatCOP(m.ingresos)],
      ['Total Gastos Reales', formatCOP(m.gastos)],
      ['Kilómetros Recorridos', `${m.kmTotales.toLocaleString('es-CO')} km`],
      ['Ingreso por Kilómetro (Uber)', `$${formatDecimal(m.ingresoPorKm)} / km`],
      ['Meta Ingresos Esperada', formatCOP(m.comp.metaIngresosTotal)],
      ['Compromiso Fijos (Moto / Tel / Ahorro)', `${formatCOP(m.bolsillos.montoMoto)} / ${formatCOP(m.bolsillos.montoTel)} / ${formatCOP(m.bolsillos.montoAhorro)}`],
      ['Total Comprometido en Fijos', formatCOP(m.comp.compromisoFijosTotal)],
      ['Ganancia Libre del Periodo', formatCOP(m.gananciaLibreReal)]
    ],
    headStyles: { fillColor: [15, 23, 42] }
  });

  const ingresosRows = m.txsPeriodo
    .filter((tx) => tx.tipo_movimiento === 'INGRESO')
    .map((tx) => [tx.descripcion, formatCOP(tx.monto), timestampToBogotaDisplay(tx.fecha_hora)]);

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 10,
    head: [['1. Ingresos Registrados — Concepto', 'Monto', 'Fecha y Hora']],
    body: ingresosRows.length ? ingresosRows : [['Sin ingresos registrados en este período', '$0', '-']],
    headStyles: { fillColor: [39, 174, 96] }
  });

  const gastosGenRows = m.txsPeriodo
    .filter((tx) => {
      const cat = catMap[tx.id_categoria];
      return tx.tipo_movimiento === 'GASTO' && (!cat || !cat.es_gasto_hormiga);
    })
    .map((tx) => [tx.descripcion, formatCOP(tx.monto), timestampToBogotaDisplay(tx.fecha_hora)]);

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 10,
    head: [['2. Gastos Generales y Operativos — Concepto', 'Monto', 'Fecha y Hora']],
    body: gastosGenRows.length ? gastosGenRows : [['Sin gastos generales registrados', '$0', '-']],
    headStyles: { fillColor: [192, 57, 43] }
  });

  const hormigaRows = m.txsPeriodo
    .filter((tx) => {
      const cat = catMap[tx.id_categoria];
      return tx.tipo_movimiento === 'GASTO' && cat && cat.es_gasto_hormiga;
    })
    .map((tx) => [tx.descripcion, formatCOP(tx.monto), timestampToBogotaDisplay(tx.fecha_hora)]);

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 10,
    head: [['3. Gastos Hormiga — Concepto', 'Monto', 'Fecha y Hora']],
    body: hormigaRows.length ? hormigaRows : [['Sin gastos hormiga registrados', '$0', '-']],
    headStyles: { fillColor: [211, 84, 0] }
  });

  doc.save(`Reporte_${tipo}_${obtenerFechaBogotaStr()}.pdf`);
  mostrarToast('📥 PDF generado y descargado.', 'success');
}

function descargarPdfCuentas() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const hoyStr = obtenerFechaBogotaStr();
  const mesPrefijo = hoyStr.slice(0, 7);
  const cuentaMap = Object.fromEntries(estadoApp.cuentas.map((c) => [c.id_cuenta, c]));

  doc.setFontSize(16);
  doc.text('Estado de Cuentas y Movimientos del Mes', 14, 18);

  const resumenCuentas = estadoApp.cuentas.map((c) => [c.nombre, formatCOP(c.saldo_calculado)]);
  resumenCuentas.push(['CONSOLIDADO TOTAL', formatCOP(estadoApp.saldosActuales.total)]);

  doc.autoTable({
    startY: 25,
    head: [['Cuenta', 'Saldo Actual']],
    body: resumenCuentas,
    headStyles: { fillColor: [15, 23, 42] }
  });

  const movsMes = estadoApp.transacciones
    .filter((tx) => timestampToBogotaDateStr(tx.fecha_hora).startsWith(mesPrefijo))
    .map((tx) => [
      cuentaMap[tx.id_cuenta] ? cuentaMap[tx.id_cuenta].nombre : '-',
      tx.descripcion,
      `${tx.tipo_movimiento === 'INGRESO' ? '+' : '-'} ${formatCOP(tx.monto)}`,
      timestampToBogotaDisplay(tx.fecha_hora)
    ]);

  doc.autoTable({
    startY: doc.lastAutoTable.finalY + 10,
    head: [['Cuenta', 'Descripción', 'Monto', 'Fecha y Hora']],
    body: movsMes.length ? movsMes : [['-', 'Sin movimientos este mes', '$0', '-']],
    headStyles: { fillColor: [37, 99, 235] }
  });

  doc.save(`Detalle_Cuentas_${hoyStr}.pdf`);
  mostrarToast('📥 PDF de cuentas descargado.', 'success');
}

function descargarPdfHormiga() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const hoyStr = obtenerFechaBogotaStr();
  const mesPrefijo = hoyStr.slice(0, 7);
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [c.id_categoria, c]));

  doc.setFontSize(16);
  doc.text('Detalle Transaccional de Gastos Hormiga (Mes Actual)', 14, 18);

  const filas = estadoApp.transacciones
    .filter((tx) => {
      const cat = catMap[tx.id_categoria];
      return (
        tx.tipo_movimiento === 'GASTO' &&
        cat &&
        cat.es_gasto_hormiga &&
        timestampToBogotaDateStr(tx.fecha_hora).startsWith(mesPrefijo)
      );
    })
    .map((tx) => [
      catMap[tx.id_categoria].nombre,
      tx.descripcion,
      formatCOP(tx.monto),
      timestampToBogotaDisplay(tx.fecha_hora)
    ]);

  doc.autoTable({
    startY: 25,
    head: [['Categoría', 'Descripción', 'Monto', 'Fecha y Hora']],
    body: filas.length ? filas : [['-', 'Sin gastos hormiga este mes', '$0', '-']],
    headStyles: { fillColor: [211, 84, 0] }
  });

  doc.save(`Gastos_Hormiga_${hoyStr}.pdf`);
  mostrarToast('📥 PDF de gastos hormiga descargado.', 'success');
}

function descargarPdfKm() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [c.id_categoria, c]));

  doc.setFontSize(16);
  doc.text('Historial de Cobro por Kilómetro por Jornada', 14, 18);

  const filas = estadoApp.jornadas
    .filter((j) => j.kilometraje_inicio !== null && j.kilometraje_fin !== null)
    .map((j) => {
      const dist = Number(j.kilometraje_fin) - Number(j.kilometraje_inicio);
      const ing = estadoApp.transacciones
        .filter((tx) => {
          const cat = catMap[tx.id_categoria];
          return (
            tx.id_jornada === j.id_jornada &&
            tx.tipo_movimiento === 'INGRESO' &&
            cat &&
            cat.nombre === CATEGORIA_UBER
          );
        })
        .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);
      const cobroKm = dist > 0 ? ing / dist : 0;
      return [
        j.fecha,
        `${Number(j.kilometraje_inicio).toLocaleString('es-CO')} km`,
        `${Number(j.kilometraje_fin).toLocaleString('es-CO')} km`,
        `${dist.toLocaleString('es-CO')} km`,
        formatCOP(ing),
        `$${formatDecimal(cobroKm)} / km`
      ];
    });

  doc.autoTable({
    startY: 25,
    head: [['Fecha', 'Km Ini', 'Km Fin', 'Distancia', 'Ingresos Uber', 'Cobro / Km']],
    body: filas.length ? filas : [['Sin jornadas completas', '-', '-', '-', '$0', '$0.00']],
    headStyles: { fillColor: [15, 23, 42] }
  });

  doc.save(`Rendimiento_Km_${obtenerFechaBogotaStr()}.pdf`);
  mostrarToast('📥 PDF de rendimiento por km descargado.', 'success');
}

// ==================== LAYOUT RESPONSIVE, NAVEGACIÓN, MENÚ MÓVIL, MODALES Y TOASTS ====================
function actualizarLayoutResponsive() {
  const sidebar = document.getElementById('appSidebar');
  if (!sidebar) return;
  if (window.innerWidth <= 860) {
    const h = Math.ceil(sidebar.getBoundingClientRect().height);
    if (h > 0) {
      document.documentElement.style.setProperty('--mobile-header-offset', `${h}px`);
    }
  } else {
    document.documentElement.style.removeProperty('--mobile-header-offset');
  }
}

function toggleMobileMenu(forzarEstado = null) {
  const nav = document.getElementById('mainNavMenu');
  const btn = document.getElementById('mobileMenuToggle');
  if (!nav || !btn) return;

  const abrir = forzarEstado !== null ? Boolean(forzarEstado) : !nav.classList.contains('open');
  nav.classList.toggle('open', abrir);
  btn.setAttribute('aria-expanded', abrir ? 'true' : 'false');
  requestAnimationFrame(actualizarLayoutResponsive);
}

function cambiarVista(vista) {
  document.querySelectorAll('.view-section').forEach((sec) => sec.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach((btn) => btn.classList.remove('active'));

  document.getElementById(`view-${vista}`).classList.add('active');
  const activeNavBtn = document.querySelector(`.nav-item[data-view="${vista}"]`);
  if (activeNavBtn) {
    activeNavBtn.classList.add('active');
    const mobileLabel = document.getElementById('mobileCurrentSectionLabel');
    if (mobileLabel) {
      mobileLabel.textContent = activeNavBtn.textContent.trim();
    }
  }

  toggleMobileMenu(false);

  const titulos = {
    dashboard: 'Dashboard Ejecutivo & Bolsillos',
    movimientos: 'Movimientos y Cuentas',
    jornadas: 'Jornadas y Rendimiento de Gasolina',
    agenda: 'Agenda Diaria y Disciplina',
    semana: 'Planificación Semanal Recurrente',
    reportes: 'Reportes Ejecutivos y Exportación PDF'
  };
  document.getElementById('pageTitle').textContent = titulos[vista] || 'Fabio Finanzas';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('click', (e) => {
  const sidebar = document.querySelector('.sidebar');
  if (sidebar && !sidebar.contains(e.target)) {
    toggleMobileMenu(false);
  }
});

window.addEventListener('resize', actualizarLayoutResponsive);

function abrirModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function cerrarModal(id) {
  document.getElementById(id).classList.add('hidden');
}

function mostrarToast(mensaje, tipo = 'success') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${tipo}`;
  toast.textContent = mensaje;
  container.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4200);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ==================== INICIALIZACIÓN DE LA APLICACIÓN ====================
window.addEventListener('DOMContentLoaded', async () => {
  iniciarRelojBogota();
  document.getElementById('agendaFechaPicker').value = obtenerFechaBogotaStr();
  actualizarLayoutResponsive();

  if (typeof ResizeObserver !== 'undefined') {
    const sb = document.getElementById('appSidebar');
    if (sb) {
      const ro = new ResizeObserver(() => actualizarLayoutResponsive());
      ro.observe(sb);
    }
  }

  if (inicializarSupabase()) {
    await recargarTodo();
  }
});

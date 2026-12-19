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
const CATEGORIA_UBER_PASS = 'Uber Pass';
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
  carreras: [],
  tanqueadas: [],
  repuestosMoto: [],
  agendaDiaria: [],
  agendaPlantilla: [],
  valorUberPass: 9900,
  periodoDashboard: 'diario',
  jornadasExpandidas: new Set(),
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

function sameId(a, b) {
  if (a === null || a === undefined || a === '' || b === null || b === undefined || b === '') return false;
  return Number(a) === Number(b);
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
  if (hoyStr < fInicio) fInicio = hoyStr;
  return calcularCompromisoFijoPeriodo(fInicio, hoyStr);
}

function esTransaccionExcluidaDeReales(tx) {
  const desc = (tx.descripcion || '').toLowerCase();
  return desc.includes('traslado') || desc.includes('retiro') || desc.includes('ajuste arqueo');
}

function calcularIngresoRealJornada(idJornada, catMap = null) {
  const mapaCat = catMap || Object.fromEntries(estadoApp.categorias.map((c) => [Number(c.id_categoria), c]));
  return estadoApp.transacciones
    .filter((tx) => {
      if (esTransaccionExcluidaDeReales(tx) || tx.tipo_movimiento !== 'INGRESO') return false;
      if (!sameId(tx.id_jornada, idJornada)) return false;
      const cat = mapaCat[Number(tx.id_categoria)];
      return !cat || cat.nombre === CATEGORIA_UBER;
    })
    .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);
}

function esTanqueadaReset(t) {
  return Boolean(t && t.es_reset);
}

function obtenerDetalleUltimaTanqueadaValida() {
  const ordenadas = [...estadoApp.tanqueadas].sort((a, b) => new Date(b.fecha_hora) - new Date(a.fecha_hora));
  if (ordenadas.length >= 2) {
    for (let i = 0; i < ordenadas.length - 1; i++) {
      if (esTanqueadaReset(ordenadas[i])) continue;
      const kmAct = Number(ordenadas[i].kilometraje);
      const mAct = Number(ordenadas[i].monto);
      const kmAnt = Number(ordenadas[i + 1].kilometraje);
      if (!isNaN(kmAct) && !isNaN(kmAnt) && !isNaN(mAct)) {
        const dist = kmAct - kmAnt;
        if (dist > 0 && dist <= MAX_KM_ENTRE_TANQUEADAS) {
          const cpk = mAct / dist;
          if (cpk >= MIN_CPK_VALIDO) {
            return { cpk, distancia: dist, monto: mAct, esMasReciente: i === 0 };
          }
        }
      }
    }
  }
  return { cpk: 0.0, distancia: 0, monto: 0, esMasReciente: true };
}

function obtenerCpkGasolinaActual() {
  return obtenerDetalleUltimaTanqueadaValida().cpk;
}

// ==================== CONEXIÓN EXCLUSIVA DESDE config.js ====================
function obtenerCredencialesDesdeConfig() {
  try {
    localStorage.removeItem('SECOM_SUPABASE_URL');
    localStorage.removeItem('SECOM_SUPABASE_KEY');
  } catch (e) {}
  const cfg = window.SECOM_DEFAULT_CONFIG || {};
  const url = String(cfg.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(cfg.SUPABASE_ANON_KEY || '').trim().replace(/^["']|["']$/g, '');
  return { url, key };
}

function actualizarEstadoConexionUI(conectado, mensajeBanner = '') {
  const banner = document.getElementById('setupBanner');
  const bannerText = document.getElementById('setupBannerText');
  if (!banner) return;
  if (conectado) {
    banner.classList.add('hidden');
  } else {
    if (mensajeBanner && bannerText) bannerText.innerHTML = mensajeBanner;
    banner.classList.remove('hidden');
  }
}

function inicializarSupabase() {
  const { url, key } = obtenerCredencialesDesdeConfig();
  if (!url || !key) {
    supabaseClient = null;
    actualizarEstadoConexionUI(false, '<strong>⚠️ Credenciales vacías en <code>config.js</code>:</strong> Verifica tu URL y clave pública.');
    return false;
  }
  try {
    supabaseClient = window.supabase.createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    actualizarEstadoConexionUI(true);
    return true;
  } catch (err) {
    supabaseClient = null;
    actualizarEstadoConexionUI(false, `<strong>⚠️ Error inicializando Supabase:</strong> ${escapeHtml(err.message)}`);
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
      resAgenda,
      resCarreras,
      resConfig,
      resRepuestos
    ] = await Promise.all([
      supabaseClient.from('cuentas').select('*').order('id_cuenta', { ascending: true }),
      supabaseClient.from('categorias').select('*').order('nombre', { ascending: true }),
      supabaseClient.from('transacciones').select('*').order('fecha_hora', { ascending: false }).order('id_transaccion', { ascending: false }),
      supabaseClient.from('jornadas').select('*').order('fecha', { ascending: false }).order('id_jornada', { ascending: false }),
      supabaseClient.from('tanqueadas').select('*').order('fecha_hora', { ascending: false }).order('id_tanqueada', { ascending: false }),
      supabaseClient.from('agenda_plantilla').select('*').order('hora', { ascending: true }).order('id_plantilla', { ascending: true }),
      supabaseClient.from('agenda_diaria').select('*').order('fecha', { ascending: true }).order('hora', { ascending: true }).order('id_tarea', { ascending: true }),
      supabaseClient.from('carreras_uber').select('*').order('created_at', { ascending: false }).order('id_carrera', { ascending: false }),
      supabaseClient.from('configuracion_app').select('*').eq('clave', 'uber_pass_valor').maybeSingle(),
      supabaseClient.from('repuestos_moto').select('*').order('fecha_instalacion', { ascending: false }).order('id_repuesto', { ascending: false })
    ]);

    const primerError =
      resCuentas.error || resCategorias.error || resTransacciones.error ||
      resJornadas.error || resTanqueadas.error || resPlantilla.error || resAgenda.error;

    if (primerError) throw primerError;

    estadoApp.cuentas = resCuentas.data || [];
    estadoApp.categorias = resCategorias.data || [];
    estadoApp.transacciones = resTransacciones.data || [];
    estadoApp.jornadas = resJornadas.data || [];
    estadoApp.tanqueadas = resTanqueadas.data || [];
    estadoApp.agendaPlantilla = resPlantilla.data || [];
    estadoApp.agendaDiaria = resAgenda.data || [];
    estadoApp.carreras = (!resCarreras.error && resCarreras.data) ? resCarreras.data : [];
    estadoApp.repuestosMoto = (!resRepuestos.error && resRepuestos.data) ? resRepuestos.data : [];

    if (!resConfig.error && resConfig.data && resConfig.data.valor_numerico !== undefined) {
      estadoApp.valorUberPass = Number(resConfig.data.valor_numerico) || 9900;
    } else {
      try {
        const localPass = localStorage.getItem('FF_UBER_PASS_VALOR');
        if (localPass !== null && !isNaN(Number(localPass))) estadoApp.valorUberPass = Number(localPass);
      } catch (e) {}
    }

    actualizarEstadoConexionUI(true);
    await asegurarTareaLunesFinanzasEnPlantilla();
    await generarAgendaDiariaParaFecha(obtenerFechaBogotaStr(), false);

    calcularSaldosCuentas();
    poblarSelectoresGlobales();
    actualizarInputsUberPassUI();
    renderizarDashboard();
    renderizarGestionCategorias();
    renderizarTablaTransacciones();
    renderizarJornadasYGasolina();
    renderizarMotoRepuestos();
    cargarAgendaFechaSeleccionada();
    renderizarPlanificacionSemanal();
    actualizarLayoutResponsive();
  } catch (err) {
    console.error('Error recargando datos de Supabase:', err);
    actualizarEstadoConexionUI(false, `<strong>⚠️ Error consultando Supabase:</strong> ${escapeHtml(err.message || 'Error desconocido')}`);
    mostrarToast(`❌ Error de conexión: ${err.message}`, 'error');
  }
}

function actualizarInputsUberPassUI() {
  const inputPass = document.getElementById('inputValorUberPass');
  if (inputPass) inputPass.value = estadoApp.valorUberPass;
  const badgePass = document.getElementById('badgeUberPassInfo');
  if (badgePass) badgePass.textContent = `Uber Pass auto: ${formatCOP(estadoApp.valorUberPass)}`;
}

function calcularSaldosCuentas() {
  const mapaSaldos = {};
  for (const c of estadoApp.cuentas) mapaSaldos[c.id_cuenta] = 0.0;
  for (const tx of estadoApp.transacciones) {
    const monto = Number(tx.monto) || 0;
    if (tx.tipo_movimiento === 'INGRESO') mapaSaldos[tx.id_cuenta] = (mapaSaldos[tx.id_cuenta] || 0) + monto;
    else if (tx.tipo_movimiento === 'GASTO') mapaSaldos[tx.id_cuenta] = (mapaSaldos[tx.id_cuenta] || 0) - monto;
  }

  let efectivo = 0, digital = 0, uber = 0, total = 0;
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
  const opcionesCuentas = estadoApp.cuentas
    .map((c) => `<option value="${c.id_cuenta}">${escapeHtml(c.nombre)} (${formatCOP(c.saldo_calculado)})</option>`)
    .join('');

  document.getElementById('txCuenta').innerHTML = opcionesCuentas;
  document.getElementById('trasladoOrigen').innerHTML = opcionesCuentas;
  document.getElementById('trasladoDestino').innerHTML = opcionesCuentas;
  document.getElementById('tanqueadaCuenta').innerHTML = opcionesCuentas;

  const selFiltroCuenta = document.getElementById('filtroTxCuenta');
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

  const selCarreraJornada = document.getElementById('carreraModalJornada');
  if (selCarreraJornada) {
    selCarreraJornada.innerHTML = estadoApp.jornadas
      .map((j) => `<option value="${j.id_jornada}">#${j.id_jornada} — ${j.fecha} (${j.estado})</option>`)
      .join('');
  }
}

// ==================== LIMPIEZA AUTOMÁTICA DE "0" EN CAMPOS NUMÉRICOS ====================
document.addEventListener('focusin', (e) => {
  const el = e.target;
  if (el && el.tagName === 'INPUT' && el.type === 'number') {
    const val = el.value.trim();
    if (val === '0' || val === '0.0' || val === '0.00') {
      el.value = '';
    }
  }
});

// ==================== UBER PASS CONFIGURABLE Y COBRO AUTOMÁTICO ====================
document.getElementById('formConfigUberPass').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nuevoValor = parseFloat(document.getElementById('inputValorUberPass').value);
  if (isNaN(nuevoValor) || nuevoValor < 0) {
    mostrarToast('⚠️ Ingresa un valor válido para el Uber Pass.', 'warning');
    return;
  }

  estadoApp.valorUberPass = nuevoValor;
  try { localStorage.setItem('FF_UBER_PASS_VALOR', String(nuevoValor)); } catch (err) {}

  try {
    const { error } = await supabaseClient
      .from('configuracion_app')
      .upsert([{ clave: 'uber_pass_valor', valor_numerico: nuevoValor, descripcion: 'Valor diario configurable del Uber Pass en COP', updated_at: new Date().toISOString() }], { onConflict: 'clave' });
    if (error) throw error;
    mostrarToast(`✅ Valor de Uber Pass actualizado a ${formatCOP(nuevoValor)} en Supabase.`, 'success');
  } catch (err) {
    mostrarToast(`⚠️ Guardado localmente (${formatCOP(nuevoValor)}). Ejecuta el SQL de actualización para persistir en Supabase.`, 'warning');
  }
  actualizarInputsUberPassUI();
});

async function verificarYCobrarUberPassAutomatico(fechaStr, idJornada) {
  const valorPass = Number(estadoApp.valorUberPass) || 0;
  if (valorPass <= 0) return false;

  const yaCobradoHoy = estadoApp.transacciones.some((tx) => {
    const desc = (tx.descripcion || '').toLowerCase();
    return tx.tipo_movimiento === 'GASTO' && desc.includes('uber pass') && timestampToBogotaDateStr(tx.fecha_hora) === fechaStr;
  });

  if (yaCobradoHoy) return false;

  const cuentaUber = estadoApp.cuentas.find((c) => c.nombre === CUENTA_UBER);
  const catUberPass = estadoApp.categorias.find((c) => (c.nombre || '').trim().toLowerCase() === CATEGORIA_UBER_PASS.toLowerCase())
    || estadoApp.categorias.find((c) => c.nombre === CATEGORIA_MANTENIMIENTO)
    || estadoApp.categorias[0];
  if (!cuentaUber || !catUberPass) return false;

  const fechaHoraISO = `${fechaStr}T${obtenerPartesBogota().timeStr}:00-05:00`;

  const { error } = await supabaseClient.from('transacciones').insert([{
    monto: valorPass,
    descripcion: `Uber Pass (Cobro automático ${fechaStr})`,
    id_categoria: catUberPass.id_categoria,
    id_cuenta: cuentaUber.id_cuenta,
    id_jornada: idJornada || null,
    tipo_movimiento: 'GASTO',
    fecha_hora: fechaHoraISO
  }]);

  if (error) throw error;

  document.getElementById('uberPassAvisoMonto').textContent = formatCOP(valorPass);
  abrirModal('uberPassAvisoModal');
  return true;
}

// ==================== CARRERAS UBER (LÓGICA DE RETENIDO Y CRUD COMPLETO) ====================
function calcularRetenidoCarrera(total, efectivo, digital) {
  return Number((total - efectivo - digital).toFixed(2));
}

function renderizarTextoPreviewRetenido(el, total, efectivo, digital) {
  const ret = calcularRetenidoCarrera(total, efectivo, digital);
  if (total === 0 && efectivo === 0 && digital === 0) {
    el.className = 'retenido-preview retenido-neutral';
    el.innerHTML = 'Retenido en App Uber: <strong>$0</strong>';
  } else if (ret > 0) {
    el.className = 'retenido-preview retenido-positive';
    el.innerHTML = `🟣 Retenido a favor en App Uber: <strong>+${formatCOP(ret)}</strong>`;
  } else if (ret < 0) {
    el.className = 'retenido-preview retenido-negative';
    el.innerHTML = `🔴 Efectivo/Digital supera lo cobrado. Se <b>descontará del saldo retenido en Uber</b>: <strong>${formatCOP(ret)}</strong>`;
  } else {
    el.className = 'retenido-preview retenido-neutral';
    el.innerHTML = 'Retenido en App Uber: <strong>$0 (Cobrado exacto)</strong>';
  }
}

function actualizarPreviewCarreraRapida() {
  const total = parseFloat(document.getElementById('crTotal').value) || 0;
  const efectivo = parseFloat(document.getElementById('crEfectivo').value) || 0;
  const digital = parseFloat(document.getElementById('crDigital').value) || 0;
  renderizarTextoPreviewRetenido(document.getElementById('crRetenidoPreview'), total, efectivo, digital);
}

function actualizarPreviewCarreraModal() {
  const total = parseFloat(document.getElementById('carreraModalTotal').value) || 0;
  const efectivo = parseFloat(document.getElementById('carreraModalEfectivo').value) || 0;
  const digital = parseFloat(document.getElementById('carreraModalDigital').value) || 0;
  renderizarTextoPreviewRetenido(document.getElementById('carreraModalPreview'), total, efectivo, digital);
}

async function insertarTransaccionCarrera(idCuenta, monto, tipo, descripcion, idJornada, fechaHoraISO) {
  const catUber = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_UBER) || estadoApp.categorias[0];
  const { data, error } = await supabaseClient
    .from('transacciones')
    .insert([{
      tipo_movimiento: tipo,
      monto: Math.abs(monto),
      id_categoria: catUber.id_categoria,
      id_cuenta: idCuenta,
      id_jornada: idJornada || null,
      descripcion,
      fecha_hora: fechaHoraISO
    }])
    .select()
    .single();
  if (error) throw error;
  return data.id_transaccion;
}

async function guardarCarreraCompleta({ idCarrera = null, idJornada, fecha, total, efectivo, digital, nota = '' }) {
  const retenido = calcularRetenidoCarrera(total, efectivo, digital);
  const cEf = estadoApp.cuentas.find((c) => c.nombre === CUENTA_EFECTIVO);
  const cDg = estadoApp.cuentas.find((c) => c.nombre === CUENTA_DIGITAL);
  const cUb = estadoApp.cuentas.find((c) => c.nombre === CUENTA_UBER);
  const sufijoNota = nota.trim() ? ` — ${nota.trim()}` : '';
  const fechaHoraISO = `${fecha}T${obtenerPartesBogota().timeStr}:00-05:00`;

  if (idCarrera) {
    const previa = estadoApp.carreras.find((c) => sameId(c.id_carrera, idCarrera));
    if (previa) {
      const idsBorrar = [previa.id_tx_efectivo, previa.id_tx_digital, previa.id_tx_retenido].filter(Boolean);
      if (idsBorrar.length > 0) {
        await supabaseClient.from('transacciones').delete().in('id_transaccion', idsBorrar);
      }
    }
  }

  let idTxEf = null, idTxDg = null, idTxRet = null;
  if (efectivo > 0 && cEf) {
    idTxEf = await insertarTransaccionCarrera(cEf.id_cuenta, efectivo, 'INGRESO', `Carrera Uber (Efectivo)${sufijoNota}`, idJornada, fechaHoraISO);
  }
  if (digital > 0 && cDg) {
    idTxDg = await insertarTransaccionCarrera(cDg.id_cuenta, digital, 'INGRESO', `Carrera Uber (Digital)${sufijoNota}`, idJornada, fechaHoraISO);
  }
  if (retenido > 0 && cUb) {
    idTxRet = await insertarTransaccionCarrera(cUb.id_cuenta, retenido, 'INGRESO', `Carrera Uber (Retenido App)${sufijoNota}`, idJornada, fechaHoraISO);
  } else if (retenido < 0 && cUb) {
    idTxRet = await insertarTransaccionCarrera(cUb.id_cuenta, Math.abs(retenido), 'GASTO', `Descuento App Uber (Efectivo > Cobrado)${sufijoNota}`, idJornada, fechaHoraISO);
  }

  const payload = {
    id_jornada: idJornada || null,
    fecha,
    total_cobrado: total,
    efectivo,
    digital,
    retenido,
    descripcion: nota.trim() || 'Carrera Uber',
    id_tx_efectivo: idTxEf,
    id_tx_digital: idTxDg,
    id_tx_retenido: idTxRet
  };

  if (idCarrera) {
    const { error } = await supabaseClient.from('carreras_uber').update(payload).eq('id_carrera', Number(idCarrera));
    if (error) throw error;
  } else {
    const { error } = await supabaseClient.from('carreras_uber').insert([payload]);
    if (error) throw error;
    await verificarYCobrarUberPassAutomatico(fecha, idJornada);
  }
}

document.getElementById('formCarreraRapida').addEventListener('submit', async (e) => {
  e.preventDefault();
  const hoyStr = obtenerFechaBogotaStr();
  const jornadaActiva = estadoApp.jornadas.find((j) => j.estado === 'ACTIVA');
  if (!jornadaActiva) {
    mostrarToast('⚠️ Primero inicia una jornada para registrar carreras.', 'warning');
    return;
  }

  const total = parseFloat(document.getElementById('crTotal').value) || 0;
  const efectivo = parseFloat(document.getElementById('crEfectivo').value) || 0;
  const digital = parseFloat(document.getElementById('crDigital').value) || 0;

  try {
    await guardarCarreraCompleta({
      idJornada: jornadaActiva.id_jornada,
      fecha: jornadaActiva.fecha || hoyStr,
      total,
      efectivo,
      digital,
      nota: ''
    });
    document.getElementById('formCarreraRapida').reset();
    document.getElementById('crEfectivo').value = 0;
    document.getElementById('crDigital').value = 0;
    actualizarPreviewCarreraRapida();
    mostrarToast('✅ Carrera registrada y métricas actualizadas.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error registrando carrera: ${err.message}`, 'error');
  }
});

function abrirModalCarrera(carrera = null, idJornadaPre = null) {
  document.getElementById('formCarreraModal').reset();
  document.getElementById('carreraModalId').value = carrera ? carrera.id_carrera : '';
  document.getElementById('carreraModalTitle').textContent = carrera
    ? `✏️ Editar Carrera #${carrera.id_carrera}`
    : '🛵 Registrar Carrera Uber';

  const selJ = document.getElementById('carreraModalJornada');
  if (carrera) {
    selJ.value = carrera.id_jornada || '';
    document.getElementById('carreraModalTotal').value = Number(carrera.total_cobrado);
    document.getElementById('carreraModalEfectivo').value = Number(carrera.efectivo);
    document.getElementById('carreraModalDigital').value = Number(carrera.digital);
    document.getElementById('carreraModalNota').value = carrera.descripcion || '';
  } else {
    if (idJornadaPre) selJ.value = idJornadaPre;
    else if (estadoApp.jornadas[0]) selJ.value = estadoApp.jornadas[0].id_jornada;
    document.getElementById('carreraModalEfectivo').value = 0;
    document.getElementById('carreraModalDigital').value = 0;
  }
  actualizarPreviewCarreraModal();
  abrirModal('carreraModal');
}

document.getElementById('formCarreraModal').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idCarrera = document.getElementById('carreraModalId').value || null;
  const idJornada = parseInt(document.getElementById('carreraModalJornada').value, 10) || null;
  const jObj = estadoApp.jornadas.find((j) => sameId(j.id_jornada, idJornada));
  const fecha = jObj ? jObj.fecha : obtenerFechaBogotaStr();
  const total = parseFloat(document.getElementById('carreraModalTotal').value) || 0;
  const efectivo = parseFloat(document.getElementById('carreraModalEfectivo').value) || 0;
  const digital = parseFloat(document.getElementById('carreraModalDigital').value) || 0;
  const nota = document.getElementById('carreraModalNota').value.trim();

  try {
    await guardarCarreraCompleta({ idCarrera, idJornada, fecha, total, efectivo, digital, nota });
    cerrarModal('carreraModal');
    mostrarToast(idCarrera ? '✅ Carrera actualizada y saldos recalculados.' : '✅ Carrera agregada a la jornada.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error guardando carrera: ${err.message}`, 'error');
  }
});

async function eliminarCarrera(idCarrera) {
  if (!confirm(`¿Eliminar permanentemente la carrera #${idCarrera} y sus movimientos asociados?`)) return;
  try {
    const carrera = estadoApp.carreras.find((c) => sameId(c.id_carrera, idCarrera));
    if (carrera) {
      const idsBorrar = [carrera.id_tx_efectivo, carrera.id_tx_digital, carrera.id_tx_retenido].filter(Boolean);
      if (idsBorrar.length > 0) {
        await supabaseClient.from('transacciones').delete().in('id_transaccion', idsBorrar);
      }
    }
    const { error } = await supabaseClient.from('carreras_uber').delete().eq('id_carrera', Number(idCarrera));
    if (error) throw error;
    mostrarToast('🗑 Carrera eliminada y saldos recalculados.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error eliminando carrera: ${err.message}`, 'error');
  }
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
    return { inicioStr: hoyStr, finStr: hoyStr, finBolsillosStr: hoyStr, label: 'Hoy', titulo: `Resumen Diario (${hoyStr})` };
  }
  if (tipo === 'semanal') {
    const martesStr = obtenerInicioSemanaOperativaStr(hoyStr);
    const sabadoStr = sumarDiasFechaStr(martesStr, 4);
    const finEfectivo = hoyStr < sabadoStr ? hoyStr : sabadoStr;
    return { inicioStr: martesStr, finStr: sabadoStr, finBolsillosStr: finEfectivo, label: 'Semana', titulo: `Resumen Semanal (${martesStr} al ${sabadoStr})` };
  }
  if (tipo === 'mensual') {
    const [anio, mes] = hoyStr.split('-').map(Number);
    const primerMesStr = `${anio}-${String(mes).padStart(2, '0')}-01`;
    const ultimoMesStr = formatearFechaBogota(new Date(Date.UTC(anio, mes, 0, 12, 0, 0)));
    const primerMartes = obtenerPrimerMartesMesStr(anio, mes);
    let inicioBolsillos = primerMartes > primerMesStr ? primerMartes : primerMesStr;
    if (hoyStr < inicioBolsillos) inicioBolsillos = primerMesStr;
    return { inicioStr: primerMesStr, finStr: ultimoMesStr, inicioBolsillosStr: inicioBolsillos, finBolsillosStr: hoyStr, label: 'Mes', titulo: `Resumen Mensual (${anio}-${String(mes).padStart(2, '0')})` };
  }
  const [anio, mes] = hoyStr.split('-').map(Number);
  const primerMesStr = `${anio}-${String(mes).padStart(2, '0')}-01`;
  const primerMartes = obtenerPrimerMartesMesStr(anio, mes);
  let inicioHistorico = primerMartes > primerMesStr ? primerMartes : primerMesStr;
  if (hoyStr < inicioHistorico) inicioHistorico = primerMesStr;
  return { inicioStr: inicioHistorico, finStr: hoyStr, inicioBolsillosStr: inicioHistorico, finBolsillosStr: hoyStr, label: 'Histórico', titulo: `Resumen Histórico (${inicioHistorico} a ${hoyStr})` };
}

function calcularMetricasPeriodo(tipo) {
  const hoyStr = obtenerFechaBogotaStr();
  const rango = obtenerRangoFechasPeriodo(tipo, hoyStr);
  const jornadasEnRango = estadoApp.jornadas.filter((j) => j.fecha >= rango.inicioStr && j.fecha <= rango.finStr);
  const idsJornadasRango = new Set(jornadasEnRango.map((j) => Number(j.id_jornada)));

  const txsPeriodo = estadoApp.transacciones.filter((tx) => {
    if (esTransaccionExcluidaDeReales(tx)) return false;
    if (tx.id_jornada !== null && tx.id_jornada !== undefined && tx.id_jornada !== '') {
      return idsJornadasRango.has(Number(tx.id_jornada));
    }
    const fechaTx = timestampToBogotaDateStr(tx.fecha_hora);
    return fechaTx >= rango.inicioStr && fechaTx <= rango.finStr;
  });

  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [Number(c.id_categoria), c]));
  let ingresos = 0, gastos = 0, ingresosUber = 0;
  const gastosPorCategoria = {};

  for (const tx of txsPeriodo) {
    const m = Number(tx.monto) || 0;
    const cat = catMap[Number(tx.id_categoria)];
    if (tx.tipo_movimiento === 'INGRESO') {
      ingresos += m;
      if (cat && cat.nombre === CATEGORIA_UBER) ingresosUber += m;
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
  const comp = calcularCompromisoFijoPeriodo(rango.inicioBolsillosStr || rango.inicioStr, rango.finBolsillosStr || rango.finStr);
  const bolsillos = calcularDesgloseBolsillosPeriodo(comp.diasSemanaTranscurridos, comp.diasSabadosTranscurridos);
  const gananciaLibreReal = ingresos - gastos - comp.compromisoFijosTotal;

  return { rango, ingresos, gastos, ingresosUber, gastosPorCategoria, kmTotales, ingresoPorKm, cpkGas, comp, bolsillos, gananciaLibreReal, txsPeriodo };
}

function renderizarDashboard() {
  const hoyStr = obtenerFechaBogotaStr();
  const { efectivo, digital, uber, total } = estadoApp.saldosActuales;
  const compMes = calcularCompromisoFijoMes(hoyStr);
  const bolsillosMes = calcularDesgloseBolsillosPeriodo(compMes.diasSemanaTranscurridos, compMes.diasSabadosTranscurridos);
  const dineroDisponibleReal = total - bolsillosMes.totalBolsillos;

  document.getElementById('kpiSaldoEfectivo').textContent = formatCOP(efectivo);
  document.getElementById('kpiSaldoDigital').textContent = formatCOP(digital);
  document.getElementById('kpiSaldoUber').textContent = formatCOP(uber);
  document.getElementById('kpiConsolidado').textContent = formatCOP(total);
  document.getElementById('kpiLibreRealSub').textContent = `Disponible real (tras fijos mes): ${formatCOP(dineroDisponibleReal)}`;

  const m = calcularMetricasPeriodo(estadoApp.periodoDashboard);
  document.querySelectorAll('.lbl-periodo').forEach((el) => (el.textContent = m.rango.label));
  document.getElementById('kpiIngresosPeriodo').textContent = formatCOP(m.ingresos);
  const otrosIngresosPeriodo = Math.max(0, m.ingresos - m.ingresosUber);
  const elDesgloseIng = document.getElementById('kpiIngresosDesglose');
  if (elDesgloseIng) elDesgloseIng.textContent = `Uber: ${formatCOP(m.ingresosUber)} · Otros: ${formatCOP(otrosIngresosPeriodo)}`;
  document.getElementById('kpiMetaPeriodoSub').textContent = `Meta esperada: ${formatCOP(m.comp.metaIngresosTotal)}`;
  document.getElementById('kpiGastosPeriodo').textContent = formatCOP(m.gastos);

  const mesPrefijo = hoyStr.slice(0, 7);
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [Number(c.id_categoria), c]));
  const totalHormigaMes = estadoApp.transacciones
    .filter((tx) => tx.tipo_movimiento === 'GASTO' && !esTransaccionExcluidaDeReales(tx) && catMap[Number(tx.id_categoria)]?.es_gasto_hormiga && timestampToBogotaDateStr(tx.fecha_hora).startsWith(mesPrefijo))
    .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);
  document.getElementById('kpiHormigaSub').textContent = `Gastos hormiga mes: ${formatCOP(totalHormigaMes)}`;

  document.getElementById('kpiKmPeriodo').textContent = `${m.kmTotales.toLocaleString('es-CO')} km`;
  document.getElementById('kpiIngresoPorKmSub').textContent = `Ingreso/km: $${formatDecimal(m.ingresoPorKm)} | CPK Gas: $${formatDecimal(m.cpkGas)}`;

  const elGanancia = document.getElementById('kpiGananciaLibrePeriodo');
  elGanancia.textContent = formatCOP(m.gananciaLibreReal);
  elGanancia.className = `kpi-value ${m.gananciaLibreReal >= 0 ? 'text-green' : 'text-red'}`;
  document.getElementById('kpiCompromisoPeriodoSub').textContent = `Ingresos − Gastos − Fijos (${formatCOP(m.comp.compromisoFijosTotal)})`;

  document.getElementById('tituloBolsillosPeriodo').textContent = estadoApp.periodoDashboard === 'diario' ? 'Hoy' : `Período (${m.rango.label})`;
  document.getElementById('badgeDiasOperativos').textContent = `${m.comp.totalDias} días operativos (${m.comp.diasSemanaTranscurridos} L-V, ${m.comp.diasSabadosTranscurridos} Sáb)`;

  const pctMeta = m.comp.metaIngresosTotal > 0 ? Math.min(100, (m.ingresosUber / m.comp.metaIngresosTotal) * 100) : 0;
  document.getElementById('metaProgressLabel').textContent = `Meta de ingresos Uber (${formatCOP(m.ingresosUber)} / ${formatCOP(m.comp.metaIngresosTotal)})`;
  document.getElementById('metaProgressPct').textContent = `${pctMeta.toFixed(0)}%`;
  document.getElementById('metaProgressFill').style.width = `${pctMeta}%`;

  const faltaMeta = m.comp.metaIngresosTotal - m.ingresosUber;
  document.getElementById('metaProgressAlert').textContent = faltaMeta <= 0
    ? '✅ ¡Meta de ingresos Uber del período cubierta con éxito!'
    : `⚠️ Faltan ${formatCOP(faltaMeta)} de Uber para cubrir la meta del período.`;

  document.getElementById('bolsilloMotoVal').textContent = formatCOP(m.bolsillos.montoMoto);
  document.getElementById('bolsilloTelVal').textContent = formatCOP(m.bolsillos.montoTel);
  document.getElementById('bolsilloAhorroVal').textContent = formatCOP(m.bolsillos.montoAhorro);
  document.getElementById('bolsilloTotalVal').textContent = formatCOP(m.bolsillos.totalBolsillos);

  const gananciaLibreUber = m.ingresosUber - m.gastos - m.comp.compromisoFijosTotal;
  document.getElementById('dineroLibreRealLabel').textContent = `✨ Sueldo / Ganancia Libre Uber (${m.rango.label})`;
  const elLibreCard = document.getElementById('dineroLibreRealCard');
  elLibreCard.textContent = formatCOP(gananciaLibreUber);
  elLibreCard.className = gananciaLibreUber >= 0 ? 'text-green' : 'text-red';

  const elDispRealCard = document.getElementById('dineroDisponibleRealCard');
  elDispRealCard.textContent = formatCOP(dineroDisponibleReal);
  elDispRealCard.className = dineroDisponibleReal >= 0 ? 'text-green' : 'text-red';

  const jornadaActiva = estadoApp.jornadas.find((j) => j.estado === 'ACTIVA');
  const jornadaHoy = jornadaActiva || estadoApp.jornadas.find((j) => j.fecha === hoyStr);
  const statusEl = document.getElementById('dashJornadaStatus');
  const detEl = document.getElementById('dashJornadaDetalle');
  const btnJ = document.getElementById('btnDashJornadaAction');
  const carreraBox = document.getElementById('dashCarreraRapidaBox');

  if (!jornadaHoy) {
    statusEl.textContent = '🛵 Sin jornada iniciada hoy';
    detEl.textContent = 'Inicia tu jornada registrando el kilometraje inicial.';
    btnJ.textContent = '▶ Iniciar Jornada';
    btnJ.className = 'btn btn-primary btn-sm';
    btnJ.onclick = () => abrirModalJornada(null, 'INICIAR');
    carreraBox.classList.add('hidden');
  } else if (jornadaHoy.estado === 'ACTIVA') {
    statusEl.textContent = `🟢 Jornada Activa (Inicio: ${Number(jornadaHoy.kilometraje_inicio).toLocaleString('es-CO')} km)`;
    detEl.textContent = 'Agrega cada carrera abajo para actualizar tus bolsillos y meta en vivo.';
    btnJ.textContent = '🏁 Finalizar Jornada';
    btnJ.className = 'btn btn-danger btn-sm';
    btnJ.onclick = () => abrirModalJornada(jornadaHoy, 'CERRAR');
    carreraBox.classList.remove('hidden');

    const carrerasJ = estadoApp.carreras.filter((c) => sameId(c.id_jornada, jornadaHoy.id_jornada));
    const miniContainer = document.getElementById('dashCarrerasHoyMini');
    if (carrerasJ.length === 0) {
      miniContainer.innerHTML = `<p class="hint text-center">Aún no hay carreras registradas en esta jornada.</p>`;
    } else {
      miniContainer.innerHTML = carrerasJ.slice(0, 6).map((c) => `
        <div class="carrera-mini-item">
          <div>
            <strong>${formatCOP(c.total_cobrado)}</strong>
            <span class="hint"> (Ef: ${formatCOP(c.efectivo)} | Dig: ${formatCOP(c.digital)})</span>
          </div>
          <span class="badge ${Number(c.retenido) < 0 ? 'badge-red' : 'badge-purple'}">
            Ret: ${formatCOP(c.retenido)}
          </span>
        </div>
      `).join('');
    }
  } else {
    const dist = (Number(jornadaHoy.kilometraje_fin) || 0) - (Number(jornadaHoy.kilometraje_inicio) || 0);
    statusEl.textContent = `🏁 Jornada Cerrada (${dist.toLocaleString('es-CO')} km)`;
    detEl.textContent = `Odómetro: ${jornadaHoy.kilometraje_inicio} km → ${jornadaHoy.kilometraje_fin} km`;
    btnJ.textContent = '✏️ Editar Jornada';
    btnJ.className = 'btn btn-outline btn-sm';
    btnJ.onclick = () => abrirModalJornada(jornadaHoy, 'EDITAR');
    carreraBox.classList.add('hidden');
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
    dashTareasList.innerHTML = tareasHoy.map((t) => {
      const isDone = t.estado === 'COMPLETADA';
      return `
        <div class="compact-task-item ${isDone ? 'done' : ''}">
          <div><strong>${String(t.hora).slice(0, 5)}</strong> — ${escapeHtml(t.descripcion)}</div>
          <button class="btn btn-sm ${isDone ? 'btn-secondary' : 'btn-outline'}" onclick="toggleEstadoTareaDiaria(${t.id_tarea}, '${isDone ? 'PENDIENTE' : 'COMPLETADA'}')">
            ${isDone ? '✅ Lista' : '⏳ Marcar'}
          </button>
        </div>
      `;
    }).join('');
  }

  const catListEl = document.getElementById('dashGastosCategoriaList');
  const entriesCat = Object.entries(m.gastosPorCategoria).sort((a, b) => b[1] - a[1]);
  if (entriesCat.length === 0) {
    catListEl.innerHTML = `<p class="empty-text">Sin gastos reales registrados en este período.</p>`;
  } else {
    catListEl.innerHTML = entriesCat.map(([catNom, val]) => {
      const pct = m.gastos > 0 ? (val / m.gastos) * 100 : 0;
      return `
        <div class="cat-row">
          <div class="cat-row-top">
            <span><strong>${escapeHtml(catNom)}</strong> (${pct.toFixed(1)}%)</span>
            <span class="text-red"><strong>${formatCOP(val)}</strong></span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width: ${pct}%; background: #dc2626;"></div></div>
        </div>
      `;
    }).join('');
  }

  renderizarDesgloseTemporalDashboard(hoyStr);
}

function renderizarDesgloseTemporalDashboard(hoyStr) {
  const container = document.getElementById('dashDesgloseTemporalList');
  const titulo = document.getElementById('tituloDesgloseTemporal');
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [Number(c.id_categoria), c]));

  if (estadoApp.periodoDashboard === 'mensual') {
    titulo.textContent = '📋 Desglose de las 4 Semanas del Mes (Dinámico)';
    const [anio, mes] = hoyStr.split('-').map(Number);
    let actualMartes = obtenerPrimerMartesMesStr(anio, mes);
    let html = '';

    for (let numSem = 1; numSem <= 4; numSem++) {
      const sabadoSem = sumarDiasFechaStr(actualMartes, 4);
      const jSem = estadoApp.jornadas.filter((j) => j.fecha >= actualMartes && j.fecha <= sabadoSem);
      const idsJ = new Set(jSem.map((j) => Number(j.id_jornada)));
      const kmS = jSem.reduce((acc, j) => (j.kilometraje_inicio !== null && j.kilometraje_fin !== null ? acc + Math.max(0, Number(j.kilometraje_fin) - Number(j.kilometraje_inicio)) : acc), 0);
      const ingS = estadoApp.transacciones
        .filter((tx) => {
          if (esTransaccionExcluidaDeReales(tx) || tx.tipo_movimiento !== 'INGRESO') return false;
          if (tx.id_jornada !== null && tx.id_jornada !== undefined && tx.id_jornada !== '') {
            if (!idsJ.has(Number(tx.id_jornada))) return false;
            const cat = catMap[Number(tx.id_categoria)];
            return !cat || cat.nombre === CATEGORIA_UBER;
          }
          const cat = catMap[Number(tx.id_categoria)];
          if (!cat || cat.nombre !== CATEGORIA_UBER) return false;
          const fTx = timestampToBogotaDateStr(tx.fecha_hora);
          return fTx >= actualMartes && fTx <= sabadoSem;
        })
        .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);
      const cobroKm = kmS > 0 ? ingS / kmS : 0;
      html += `
        <div class="temporal-row">
          <div><strong>Semana ${numSem}</strong> <span class="hint">(${actualMartes} al ${sabadoSem})</span></div>
          <div>${kmS > 0 || ingS > 0 ? `<strong>${formatCOP(ingS)}</strong> / ${kmS} km = <span class="badge badge-blue">$${formatDecimal(cobroKm)}/km</span>` : `<span class="hint">Sin actividad</span>`}</div>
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

  container.innerHTML = diasOrden.map((d) => {
    const fStr = sumarDiasFechaStr(martesSem, d.offset);
    const jDia = estadoApp.jornadas.find((j) => j.fecha === fStr);
    const ingDia = estadoApp.transacciones
      .filter((tx) => {
        if (esTransaccionExcluidaDeReales(tx) || tx.tipo_movimiento !== 'INGRESO') return false;
        const cat = catMap[Number(tx.id_categoria)];
        if (!cat || cat.nombre !== CATEGORIA_UBER) return false;
        if (tx.id_jornada !== null && tx.id_jornada !== undefined && tx.id_jornada !== '') {
          return jDia ? sameId(tx.id_jornada, jDia.id_jornada) : false;
        }
        return timestampToBogotaDateStr(tx.fecha_hora) === fStr;
      })
      .reduce((acc, tx) => acc + Number(tx.monto || 0), 0);
    if (!jDia && ingDia === 0) {
      return `<div class="temporal-row"><div><strong>${d.nombre}</strong> <span class="hint">(${fStr})</span></div><span class="hint">${d.operativo ? 'Sin jornada ni ingresos' : 'Día no operativo'}</span></div>`;
    }
    const kmD = jDia && jDia.kilometraje_inicio !== null && jDia.kilometraje_fin !== null ? Math.max(0, Number(jDia.kilometraje_fin) - Number(jDia.kilometraje_inicio)) : 0;
    const cobroKm = kmD > 0 ? ingDia / kmD : 0;
    return `<div class="temporal-row"><div><strong>${d.nombre}</strong> <span class="hint">(${fStr})</span></div><div><strong>${formatCOP(ingDia)}</strong> / ${kmD} km = <span class="badge badge-green">$${formatDecimal(cobroKm)}/km</span></div></div>`;
  }).join('');
}

// ==================== CRUD DE TRANSACCIONES ====================
function abrirModalTransaccion(tx = null) {
  document.getElementById('formTransaccion').reset();
  document.getElementById('txId').value = tx ? tx.id_transaccion : '';
  document.getElementById('txModalTitle').textContent = tx ? `✏️ Editar Movimiento #${tx.id_transaccion}` : '➕ Registrar Nuevo Movimiento';
  document.getElementById('txTipo').value = tx ? tx.tipo_movimiento : 'GASTO';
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
  const tipoNorm = String(document.getElementById('txTipo').value || '').trim().toUpperCase();
  const selCat = document.getElementById('txCategoria');
  const filtradas = estadoApp.categorias.filter((c) => String(c.tipo || '').trim().toUpperCase() === tipoNorm);
  selCat.innerHTML = filtradas.length === 0
    ? `<option value="">Sin categorías disponibles</option>`
    : filtradas.map((c) => `<option value="${c.id_categoria}">${escapeHtml(c.nombre)}${c.es_gasto_hormiga ? ' 🐜' : ''}</option>`).join('');
  if (selectedCatId && filtradas.some((c) => sameId(c.id_categoria, selectedCatId))) selCat.value = selectedCatId;
  onCambioCategoriaTx();
}

function onCambioCategoriaTx() {
  const catId = Number(document.getElementById('txCategoria').value);
  const cat = estadoApp.categorias.find((c) => sameId(c.id_categoria, catId));
  const isEdit = Boolean(document.getElementById('txId').value);
  document.getElementById('grupoKmGasolina').classList.toggle('hidden', !(!isEdit && cat && cat.nombre === CATEGORIA_GASOLINA));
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
  const kmTanqueoRaw = document.getElementById('txKmTanqueo').value;
  const esReset = document.getElementById('txGasolinaReset').checked;

  try {
    if (idTx) {
      const { error } = await supabaseClient.from('transacciones').update({ tipo_movimiento, monto, id_categoria, id_cuenta, descripcion, id_jornada, fecha_hora }).eq('id_transaccion', Number(idTx));
      if (error) throw error;
      mostrarToast('✅ Movimiento actualizado correctamente.', 'success');
    } else {
      const { error } = await supabaseClient.from('transacciones').insert([{ tipo_movimiento, monto, id_categoria, id_cuenta, descripcion, id_jornada, fecha_hora }]);
      if (error) throw error;

      const cat = estadoApp.categorias.find((c) => sameId(c.id_categoria, id_categoria));
      if (cat && cat.nombre === CATEGORIA_GASOLINA && kmTanqueoRaw) {
        const kmVal = parseInt(kmTanqueoRaw, 10);
        const ultTanq = estadoApp.tanqueadas[0];
        let avisoSalto = '';
        if (ultTanq && ultTanq.kilometraje !== null && !esReset) {
          const diffKm = kmVal - Number(ultTanq.kilometraje);
          if (diffKm > MAX_KM_ENTRE_TANQUEADAS) avisoSalto = ` ⚠️ Salto de ${diffKm} km detectado; filtrado del promedio CPK.`;
        }
        const { error: errTanq } = await supabaseClient.from('tanqueadas').insert([{ id_jornada: null, monto, kilometraje: kmVal, fecha_hora, es_reset: esReset }]);
        if (errTanq) throw errTanq;
        mostrarToast(`✅ Gasolina y tanqueada (${kmVal} km) registradas.${esReset ? ' (Nuevo punto 0)' : ''}${avisoSalto}`, avisoSalto ? 'warning' : 'success');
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

  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [Number(c.id_categoria), c]));
  const cuentaMap = Object.fromEntries(estadoApp.cuentas.map((c) => [Number(c.id_cuenta), c]));

  const filtradas = estadoApp.transacciones.filter((tx) => {
    const fechaTx = timestampToBogotaDateStr(tx.fecha_hora);
    if (filtroPeriodo === 'hoy' && fechaTx !== hoyStr) return false;
    if (filtroPeriodo === 'semana' && (fechaTx < inicioSemStr || fechaTx > finSemStr)) return false;
    if (filtroPeriodo === 'mes' && !fechaTx.startsWith(mesPrefijo)) return false;
    const esExcluida = esTransaccionExcluidaDeReales(tx);
    if (filtroTipo === 'INGRESO' && tx.tipo_movimiento !== 'INGRESO') return false;
    if (filtroTipo === 'GASTO' && tx.tipo_movimiento !== 'GASTO') return false;
    if (filtroTipo === 'OPERATIVOS' && esExcluida) return false;
    if (filtroTipo === 'AJUSTES' && !esExcluida) return false;
    if (filtroCuenta !== 'TODAS' && !sameId(tx.id_cuenta, filtroCuenta)) return false;
    if (filtroCategoria !== 'TODAS' && !sameId(tx.id_categoria, filtroCategoria)) return false;
    if (busqueda && !(tx.descripcion || '').toLowerCase().includes(busqueda)) return false;
    return true;
  });

  document.getElementById('contadorTxBadge').textContent = `${filtradas.length} registros`;
  if (filtradas.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="text-center">No hay movimientos que coincidan con los filtros.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtradas.map((tx) => {
    const cat = catMap[Number(tx.id_categoria)];
    const cuenta = cuentaMap[Number(tx.id_cuenta)];
    const esIngreso = tx.tipo_movimiento === 'INGRESO';
    const excluida = esTransaccionExcluidaDeReales(tx);
    return `
      <tr>
        <td>#${tx.id_transaccion}</td>
        <td>${timestampToBogotaDisplay(tx.fecha_hora)}</td>
        <td><span class="badge ${esIngreso ? 'badge-green' : 'badge-red'}">${tx.tipo_movimiento}</span></td>
        <td>${escapeHtml(cat ? cat.nombre : '-')} ${cat && cat.es_gasto_hormiga ? '<span class="badge badge-amber">Hormiga</span>' : ''}</td>
        <td>${escapeHtml(tx.descripcion)} ${excluida ? '<span class="badge badge-dark">No operativo / Ajuste</span>' : ''}</td>
        <td>${escapeHtml(cuenta ? cuenta.nombre : '-')}</td>
        <td>${tx.id_jornada ? `#${tx.id_jornada}` : '-'}</td>
        <td class="text-right ${esIngreso ? 'text-green' : 'text-red'}"><strong>${esIngreso ? '+' : '-'} ${formatCOP(tx.monto)}</strong></td>
        <td class="text-center">
          <button class="btn btn-edit-ghost btn-sm" onclick='abrirModalTransaccion(${JSON.stringify(tx).replace(/'/g, "&#39;")})'>✏️</button>
          <button class="btn btn-danger-ghost btn-sm" onclick="eliminarTransaccion(${tx.id_transaccion})">🗑</button>
        </td>
      </tr>
    `;
  }).join('');
}

// ==================== TRASLADOS Y RETIRO UBER ====================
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
  const cOrigen = estadoApp.cuentas.find((c) => sameId(c.id_cuenta, idOrigen));
  const cDestino = estadoApp.cuentas.find((c) => sameId(c.id_cuenta, idDestino));
  const catOtros = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_OTROS) || estadoApp.categorias[0];
  const desc = `Traslado interno (${cOrigen.nombre} a ${cDestino.nombre})`;
  try {
    const { error } = await supabaseClient.from('transacciones').insert([
      { monto, descripcion: desc, id_categoria: catOtros.id_categoria, id_cuenta: idOrigen, id_jornada: null, tipo_movimiento: 'GASTO' },
      { monto, descripcion: desc, id_categoria: catOtros.id_categoria, id_cuenta: idDestino, id_jornada: null, tipo_movimiento: 'INGRESO' }
    ]);
    if (error) throw error;
    cerrarModal('trasladoModal');
    mostrarToast(`🔄 Traslado de ${formatCOP(monto)} realizado con éxito.`, 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error en traslado: ${err.message}`, 'error');
  }
});

async function retirarSaldoUber() {
  const saldoUber = estadoApp.saldosActuales.uber;
  if (saldoUber <= 0) {
    mostrarToast('ℹ️ No hay saldo retenido en Uber para liberar.', 'warning');
    return;
  }
  if (!confirm(`¿Confirmas que el saldo retenido de ${formatCOP(saldoUber)} ya fue liberado hacia tu cuenta Digital (Nequi / Bancolombia)?`)) return;
  const cuentaUber = estadoApp.cuentas.find((c) => c.nombre === CUENTA_UBER);
  const cuentaDigital = estadoApp.cuentas.find((c) => c.nombre === CUENTA_DIGITAL);
  const catUber = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_UBER) || estadoApp.categorias[0];
  const catOtros = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_OTROS) || estadoApp.categorias[0];
  try {
    const { error } = await supabaseClient.from('transacciones').insert([
      { monto: saldoUber, descripcion: 'Traslado Saldo Uber (App a Banco)', id_categoria: catUber.id_categoria, id_cuenta: cuentaUber.id_cuenta, id_jornada: null, tipo_movimiento: 'GASTO' },
      { monto: saldoUber, descripcion: 'Retiro Uber a Bancolombia', id_categoria: catOtros.id_categoria, id_cuenta: cuentaDigital.id_cuenta, id_jornada: null, tipo_movimiento: 'INGRESO' }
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

['arqEfectivo', 'arqDigital', 'arqUber'].forEach((id) => {
  document.getElementById(id).addEventListener('input', actualizarPreviewArqueo);
});

function actualizarPreviewArqueo() {
  const { efectivo, digital, uber } = estadoApp.saldosActuales;
  const dEf = (parseFloat(document.getElementById('arqEfectivo').value) || 0) - efectivo;
  const dDg = (parseFloat(document.getElementById('arqDigital').value) || 0) - digital;
  const dUb = (parseFloat(document.getElementById('arqUber').value) || 0) - uber;

  document.getElementById('arqueoPreviewBox').innerHTML = `
    <strong>Vista previa del arqueo:</strong><br/>
    • Variación Efectivo: <b>${formatCOP(dEf)}</b> | Digital: <b>${formatCOP(dDg)}</b> | Uber: <b>${formatCOP(dUb)}</b><br/>
    • Modo ajuste puro (sincroniza saldos sin afectar ingresos/gastos operativos).
  `;
}

document.getElementById('formArqueo').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { efectivo, digital, uber } = estadoApp.saldosActuales;
  const diffEf = (parseFloat(document.getElementById('arqEfectivo').value) || 0) - efectivo;
  const diffDg = (parseFloat(document.getElementById('arqDigital').value) || 0) - digital;
  const diffUb = (parseFloat(document.getElementById('arqUber').value) || 0) - uber;

  const cEf = estadoApp.cuentas.find((c) => c.nombre === CUENTA_EFECTIVO);
  const cDg = estadoApp.cuentas.find((c) => c.nombre === CUENTA_DIGITAL);
  const cUb = estadoApp.cuentas.find((c) => c.nombre === CUENTA_UBER);
  const catOtros = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_OTROS) || estadoApp.categorias[0];

  const inserts = [];
  const pushAdj = (diff, cuenta, labelAjuste) => {
    if (diff !== 0 && cuenta) {
      inserts.push({
        monto: Math.abs(diff),
        descripcion: labelAjuste,
        id_categoria: catOtros.id_categoria,
        id_cuenta: cuenta.id_cuenta,
        id_jornada: null,
        tipo_movimiento: diff > 0 ? 'INGRESO' : 'GASTO'
      });
    }
  };
  pushAdj(diffEf, cEf, 'Ajuste Arqueo Efectivo');
  pushAdj(diffDg, cDg, 'Ajuste Arqueo Digital');
  pushAdj(diffUb, cUb, 'Ajuste Arqueo Uber');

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

// ==================== JORNADAS (ACORDEÓN DESPLEGABLE) Y TANQUEADAS ====================
function toggleJornadaAcordeon(idJornada) {
  const idNum = Number(idJornada);
  if (estadoApp.jornadasExpandidas.has(idNum)) {
    estadoApp.jornadasExpandidas.delete(idNum);
  } else {
    estadoApp.jornadasExpandidas.add(idNum);
  }
  const card = document.getElementById(`jornada-card-${idNum}`);
  const body = document.getElementById(`jornada-body-${idNum}`);
  if (card && body) {
    const estaExpandida = estadoApp.jornadasExpandidas.has(idNum);
    card.classList.toggle('expanded', estaExpandida);
    body.classList.toggle('collapsed', !estaExpandida);
  }
}

function abrirModalJornada(jornada = null, modo = 'NUEVA') {
  document.getElementById('formJornada').reset();
  document.getElementById('jornadaId').value = jornada ? jornada.id_jornada : '';

  if (modo === 'CERRAR' && jornada) {
    document.getElementById('jornadaModalTitle').textContent = `🏁 Finalizar Jornada (${jornada.fecha})`;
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
  const jornadaActiva = estadoApp.jornadas.find((j) => j.estado === 'ACTIVA');
  const hoyStr = obtenerFechaBogotaStr();
  const jHoy = jornadaActiva || estadoApp.jornadas.find((j) => j.fecha === hoyStr);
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
      const { error } = await supabaseClient.from('jornadas').update({ fecha, kilometraje_inicio, kilometraje_fin, estado }).eq('id_jornada', Number(idJ));
      if (error) throw error;
    } else {
      const { error } = await supabaseClient.from('jornadas').insert([{ fecha, kilometraje_inicio, kilometraje_fin, estado }]);
      if (error) throw error;
    }

    if (estado === 'CERRADA' && marcarTrabajo) {
      const tareasTrabajo = estadoApp.agendaDiaria.filter((t) => t.fecha === fecha && (t.es_trabajo === true || (t.descripcion || '').toLowerCase().includes('trabajar')));
      for (const tt of tareasTrabajo) {
        await supabaseClient.from('agenda_diaria').update({ estado: 'COMPLETADA' }).eq('id_tarea', tt.id_tarea);
      }
    }
    cerrarModal('jornadaModal');
    mostrarToast(estado === 'CERRADA' ? '🏁 Jornada finalizada correctamente.' : '🛵 Jornada guardada.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error guardando jornada: ${err.message}`, 'error');
  }
});

async function eliminarJornada(idJornada) {
  if (!confirm(`¿Eliminar la jornada #${idJornada}?`)) return;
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
  document.getElementById('tanqueadaModalTitle').textContent = tanq ? `✏️ Editar Tanqueada #${tanq.id_tanqueada}` : '⛽ Registrar Tanqueada';
  const grupoCrearGasto = document.getElementById('grupoCrearGastoTanqueada');
  const grupoCuenta = document.getElementById('grupoCuentaTanqueada');

  if (tanq) {
    document.getElementById('tanqueadaMonto').value = Number(tanq.monto);
    document.getElementById('tanqueadaKm').value = Number(tanq.kilometraje);
    document.getElementById('tanqueadaFechaHora').value = timestampToDateTimeLocalInput(tanq.fecha_hora);
    document.getElementById('tanqueadaEsReset').checked = Boolean(tanq.es_reset);
    grupoCrearGasto.classList.add('hidden');
    grupoCuenta.classList.add('hidden');
  } else {
    document.getElementById('tanqueadaFechaHora').value = obtenerPartesBogota().dateTimeLocalStr;
    document.getElementById('tanqueadaEsReset').checked = false;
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
  const fecha_hora = dateTimeLocalBogotaToISO(document.getElementById('tanqueadaFechaHora').value);
  const es_reset = document.getElementById('tanqueadaEsReset').checked;

  try {
    if (idT) {
      const { error } = await supabaseClient.from('tanqueadas').update({ monto, kilometraje, fecha_hora, es_reset }).eq('id_tanqueada', Number(idT));
      if (error) throw error;
      mostrarToast('✅ Tanqueada actualizada.', 'success');
    } else {
      const { error } = await supabaseClient.from('tanqueadas').insert([{ monto, kilometraje, id_jornada: null, fecha_hora, es_reset }]);
      if (error) throw error;

      if (document.getElementById('tanqueadaRegistrarGasto').checked) {
        const catGas = estadoApp.categorias.find((c) => c.nombre === CATEGORIA_GASOLINA) || estadoApp.categorias[0];
        const idCuenta = parseInt(document.getElementById('tanqueadaCuenta').value, 10);
        await supabaseClient.from('transacciones').insert([{ monto, descripcion: 'Gasolina', id_categoria: catGas.id_categoria, id_cuenta: idCuenta, id_jornada: null, tipo_movimiento: 'GASTO', fecha_hora }]);
      }
      mostrarToast(es_reset ? '⛽ Tanqueada registrada como nuevo punto 0.' : '⛽ Tanqueada registrada.', 'success');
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
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [Number(c.id_categoria), c]));

  const tanqMes = estadoApp.tanqueadas.filter((t) => timestampToBogotaDateStr(t.fecha_hora).startsWith(mesPrefijo));
  document.getElementById('gasGastoMes').textContent = formatCOP(tanqMes.reduce((acc, t) => acc + Number(t.monto || 0), 0));
  document.getElementById('gasVecesMes').textContent = `${tanqMes.length} tanqueadas este mes`;

  const ordenadas = [...estadoApp.tanqueadas].sort((a, b) => new Date(b.fecha_hora) - new Date(a.fecha_hora));
  let totalKmHist = 0, totalDineroHist = 0;
  for (let i = 0; i < ordenadas.length - 1; i++) {
    if (esTanqueadaReset(ordenadas[i])) continue;
    const d = Number(ordenadas[i].kilometraje) - Number(ordenadas[i + 1].kilometraje);
    const m = Number(ordenadas[i].monto);
    if (d > 0 && d <= MAX_KM_ENTRE_TANQUEADAS && m / d >= MIN_CPK_VALIDO) {
      totalKmHist += d; totalDineroHist += m;
    }
  }
  document.getElementById('gasCpkHistorico').textContent = `$${formatDecimal(totalKmHist > 0 ? totalDineroHist / totalKmHist : 0)} / km`;

  const ultValida = obtenerDetalleUltimaTanqueadaValida();
  if (ultValida.cpk > 0) {
    document.getElementById('gasCpkUltima').textContent = `$${formatDecimal(ultValida.cpk)} / km`;
    document.getElementById('gasDetalleUltima').textContent = `${ultValida.distancia} km (${formatCOP(ultValida.monto)})`;
  } else {
    document.getElementById('gasCpkUltima').textContent = '$0.00 / km';
    document.getElementById('gasDetalleUltima').textContent = 'Sin datos suficientes';
  }

  const contJ = document.getElementById('listaJornadasConCarreras');
  if (estadoApp.jornadas.length === 0) {
    contJ.innerHTML = `<p class="empty-text">Sin jornadas registradas.</p>`;
  } else {
    contJ.innerHTML = estadoApp.jornadas.map((j) => {
      const idJ = Number(j.id_jornada);
      const estaExpandida = estadoApp.jornadasExpandidas.has(idJ);
      const dist = j.kilometraje_inicio !== null && j.kilometraje_fin !== null ? Math.max(0, Number(j.kilometraje_fin) - Number(j.kilometraje_inicio)) : null;

      const carrerasJ = estadoApp.carreras.filter((c) => sameId(c.id_jornada, idJ));
      const ingUberTx = calcularIngresoRealJornada(idJ, catMap);
      const totalCarrerasCobrado = carrerasJ.reduce((acc, c) => acc + Number(c.total_cobrado || 0), 0);
      const ingMostrar = ingUberTx > 0 ? ingUberTx : totalCarrerasCobrado;
      const cobroKm = dist && dist > 0 ? ingMostrar / dist : 0;

      const tablaCarreras = carrerasJ.length === 0
        ? `<p class="hint">No hay carreras detalladas en esta jornada. Usa <b>+ Carrera</b> para registrar.</p>`
        : `
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Detalle</th>
                  <th class="text-right">Total Cobrado</th>
                  <th class="text-right">Efectivo</th>
                  <th class="text-right">Digital</th>
                  <th class="text-right">Retenido App</th>
                  <th class="text-center">Acciones</th>
                </tr>
              </thead>
              <tbody>
                ${carrerasJ.map((c) => `
                  <tr>
                    <td>#${c.id_carrera}</td>
                    <td>${escapeHtml(c.descripcion || 'Carrera Uber')}</td>
                    <td class="text-right num-tabular"><strong>${formatCOP(c.total_cobrado)}</strong></td>
                    <td class="text-right num-tabular">${formatCOP(c.efectivo)}</td>
                    <td class="text-right num-tabular">${formatCOP(c.digital)}</td>
                    <td class="text-right num-tabular ${Number(c.retenido) < 0 ? 'text-red' : ''}"><strong>${formatCOP(c.retenido)}</strong></td>
                    <td class="text-center">
                      <button class="btn btn-edit-ghost btn-sm" onclick='abrirModalCarrera(${JSON.stringify(c).replace(/'/g, "&#39;")})'>✏️</button>
                      <button class="btn btn-danger-ghost btn-sm" onclick="eliminarCarrera(${c.id_carrera})">🗑</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;

      return `
        <div class="jornada-card-item ${estaExpandida ? 'expanded' : ''}" id="jornada-card-${idJ}">
          <div class="jornada-card-header" onclick="toggleJornadaAcordeon(${idJ})">
            <div class="jornada-card-title">
              <span class="jornada-accordion-chevron" aria-hidden="true">▾</span>
              <strong>Jornada #${idJ} — ${j.fecha}</strong>
              <span class="badge ${j.estado === 'ACTIVA' ? 'badge-green' : 'badge-dark'}">${j.estado}</span>
            </div>
            <div class="jornada-card-metrics">
              <span>Km: <b>${j.kilometraje_inicio ?? '-'} → ${j.kilometraje_fin ?? '-'}</b> (${dist !== null ? `${dist} km` : '-'})</span>
              <span>Ingresos: <b class="text-green">${formatCOP(ingMostrar)}</b></span>
              <span>$/km: <b>${dist && dist > 0 ? `$${formatDecimal(cobroKm)}` : '-'}</b></span>
              <span>Carreras: <b>${carrerasJ.length}</b></span>
            </div>
            <div class="jornada-card-actions" onclick="event.stopPropagation()">
              <button type="button" class="btn btn-outline btn-sm" onclick="abrirModalCarrera(null, ${idJ})">+ Carrera</button>
              <button type="button" class="btn btn-edit-ghost btn-sm" onclick='abrirModalJornada(${JSON.stringify(j).replace(/'/g, "&#39;")}, "EDITAR")'>✏️</button>
              <button type="button" class="btn btn-danger-ghost btn-sm" onclick="eliminarJornada(${idJ})">🗑</button>
            </div>
          </div>
          <div class="jornada-card-body ${estaExpandida ? '' : 'collapsed'}" id="jornada-body-${idJ}">
            ${tablaCarreras}
          </div>
        </div>
      `;
    }).join('');
  }

  const tbodyT = document.getElementById('tablaTanqueadasBody');
  if (ordenadas.length === 0) {
    tbodyT.innerHTML = `<tr><td colspan="6" class="text-center">Sin tanqueadas registradas.</td></tr>`;
  } else {
    tbodyT.innerHTML = ordenadas.map((t, idx) => {
      const sig = ordenadas[idx + 1];
      let distTxt = '-', cpkTxt = '-';
      if (esTanqueadaReset(t)) {
        distTxt = 'Punto 0 🔄';
        cpkTxt = 'Reinicio';
      } else if (sig) {
        const dist = Number(t.kilometraje) - Number(sig.kilometraje);
        if (dist > 0 && dist <= MAX_KM_ENTRE_TANQUEADAS) {
          distTxt = `${dist.toLocaleString('es-CO')} km`;
          cpkTxt = `$${formatDecimal(Number(t.monto) / dist)} / km`;
        } else {
          distTxt = `${dist} km ⚠️`; cpkTxt = 'Filtrado';
        }
      }
      return `
        <tr>
          <td>${timestampToBogotaDisplay(t.fecha_hora)}</td>
          <td class="text-right num-tabular"><strong>${Number(t.kilometraje).toLocaleString('es-CO')} km</strong></td>
          <td class="text-right num-tabular">${distTxt}</td>
          <td class="text-right num-tabular">${formatCOP(t.monto)}</td>
          <td class="text-right num-tabular">${cpkTxt}</td>
          <td class="text-center">
            <button class="btn btn-edit-ghost btn-sm" onclick='abrirModalTanqueada(${JSON.stringify(t).replace(/'/g, "&#39;")})'>✏️</button>
            <button class="btn btn-danger-ghost btn-sm" onclick="eliminarTanqueada(${t.id_tanqueada})">🗑</button>
          </td>
        </tr>
      `;
    }).join('');
  }
}

// ==================== AGENDA DIARIA Y PLANIFICACIÓN SEMANAL ====================
async function asegurarTareaLunesFinanzasEnPlantilla() {
  const descLunes = 'Organizar mi agenda y mis finanzas';
  const existe = estadoApp.agendaPlantilla.some((p) => p.descripcion === descLunes && String(p.hora).slice(0, 5) === '10:00' && Array.isArray(p.dias_semana) && p.dias_semana.includes('Lunes'));
  if (!existe && supabaseClient) {
    const { data, error } = await supabaseClient.from('agenda_plantilla').insert([{ descripcion: descLunes, hora: '10:00:00', dias_semana: ['Lunes'], es_trabajo: false }]).select();
    if (!error && data) estadoApp.agendaPlantilla.push(...data);
  }
}

const sincronizandoAgendaFechas = new Set();
function normalizarClaveTareaAgenda(hora, descripcion) {
  return `${String(hora || '').trim().slice(0, 5)}|${String(descripcion || '').trim().replace(/\s+/g, ' ').toLowerCase()}`;
}

function obtenerTareasAgendaUnicas(fechaStr) {
  const delDia = estadoApp.agendaDiaria.filter((t) => t.fecha === fechaStr).sort((a, b) => String(a.hora).localeCompare(String(b.hora)) || Number(a.id_tarea) - Number(b.id_tarea));
  const mapaUnicas = new Map();
  for (const t of delDia) {
    const clave = normalizarClaveTareaAgenda(t.hora, t.descripcion);
    if (!mapaUnicas.has(clave) || (mapaUnicas.get(clave).estado !== 'COMPLETADA' && t.estado === 'COMPLETADA')) mapaUnicas.set(clave, t);
  }
  return Array.from(mapaUnicas.values()).sort((a, b) => String(a.hora).localeCompare(String(b.hora)) || Number(a.id_tarea) - Number(b.id_tarea));
}

async function generarAgendaDiariaParaFecha(fechaStr, forzarSincronizacion = false) {
  if (!supabaseClient || !fechaStr || sincronizandoAgendaFechas.has(fechaStr)) return;
  const existentes = estadoApp.agendaDiaria.filter((t) => t.fecha === fechaStr);
  if (existentes.length > 0 && !forzarSincronizacion) return;
  sincronizandoAgendaFechas.add(fechaStr);
  try {
    const diaNombre = DIAS_SEMANA_NOMBRES[obtenerWeekdayPython(fechaStr)];
    const plantillasDia = estadoApp.agendaPlantilla.filter((p) => Array.isArray(p.dias_semana) && p.dias_semana.includes(diaNombre));
    const clavesExistentes = new Set(existentes.map((e) => normalizarClaveTareaAgenda(e.hora, e.descripcion)));
    const nuevas = [];
    for (const pl of plantillasDia) {
      const clavePl = normalizarClaveTareaAgenda(pl.hora, pl.descripcion);
      if (!clavesExistentes.has(clavePl)) {
        clavesExistentes.add(clavePl);
        nuevas.push({ fecha: fechaStr, descripcion: String(pl.descripcion || '').trim(), hora: pl.hora, estado: 'PENDIENTE', es_trabajo: Boolean(pl.es_trabajo) });
      }
    }
    if (nuevas.length > 0) {
      const { data, error } = await supabaseClient.from('agenda_diaria').insert(nuevas).select();
      if (!error && data) for (const row of data) if (!estadoApp.agendaDiaria.some((x) => x.id_tarea === row.id_tarea)) estadoApp.agendaDiaria.push(row);
    }
  } finally {
    sincronizandoAgendaFechas.delete(fechaStr);
  }
}

function generarFraseMotivacion(completadas, total, porcentaje, esParaManana = false) {
  if (esParaManana) return '🌟 Prepárate con disciplina para conquistar el día de mañana.';
  const pendientes = Math.max(total - completadas, 0);
  if (total > 0 && pendientes === 0) return '🏆 ¡100% completado! Disciplina impecable hoy.';
  return `💪 Enfoque activo (${porcentaje}%): ${completadas} listas, ${pendientes} pendientes.`;
}

function seleccionarFechaAgenda(modo) {
  const hoyStr = obtenerFechaBogotaStr();
  document.getElementById('agendaFechaPicker').value = modo === 'manana' ? sumarDiasFechaStr(hoyStr, 1) : hoyStr;
  cargarAgendaFechaSeleccionada();
}

async function cargarAgendaFechaSeleccionada() {
  const picker = document.getElementById('agendaFechaPicker');
  const hoyStr = obtenerFechaBogotaStr();
  if (!picker.value) picker.value = hoyStr;
  const fechaSel = picker.value;
  await generarAgendaDiariaParaFecha(fechaSel, false);
  const tareas = obtenerTareasAgendaUnicas(fechaSel);
  const completadas = tareas.filter((t) => t.estado === 'COMPLETADA').length;
  const total = tareas.length;
  const pct = total > 0 ? Math.round((completadas / total) * 100) : 0;

  document.getElementById('agendaTituloFecha').textContent = `🗓️ Agenda del ${DIAS_SEMANA_NOMBRES[obtenerWeekdayPython(fechaSel)]} (${fechaSel})`;
  document.getElementById('agendaFraseMotivacion').textContent = generarFraseMotivacion(completadas, total, pct, fechaSel > hoyStr);
  document.getElementById('agendaProgresoTexto').textContent = `${completadas}/${total} (${pct}%)`;
  document.getElementById('agendaProgresoBarra').style.width = `${pct}%`;

  const retroBox = document.getElementById('agendaRetroalimentacionBox');
  if (total > 0 && completadas === total) {
    retroBox.classList.remove('hidden');
    retroBox.innerHTML = `🎉 <strong>¡CUMPLIMIENTO TOTAL (100%)!</strong> ¡Todas tus tareas del día están listas!`;
  } else retroBox.classList.add('hidden');

  const container = document.getElementById('listaTareasDiarias');
  container.innerHTML = tareas.length === 0
    ? `<p class="empty-text">No hay tareas programadas para esta fecha.</p>`
    : tareas.map((t) => {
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
    }).join('');
}

async function sincronizarAgendaConPlantillaActual() {
  const fechaSel = document.getElementById('agendaFechaPicker').value || obtenerFechaBogotaStr();
  await generarAgendaDiariaParaFecha(fechaSel, true);
  mostrarToast(`🔄 Agenda del ${fechaSel} sincronizada.`, 'success');
  cargarAgendaFechaSeleccionada();
  renderizarDashboard();
}

async function toggleEstadoTareaDiaria(idTarea, nuevoEstado) {
  try {
    const tareaObj = estadoApp.agendaDiaria.find((t) => t.id_tarea === idTarea);
    if (tareaObj) {
      const claveObj = normalizarClaveTareaAgenda(tareaObj.hora, tareaObj.descripcion);
      const idsEq = estadoApp.agendaDiaria.filter((t) => t.fecha === tareaObj.fecha && normalizarClaveTareaAgenda(t.hora, t.descripcion) === claveObj).map((t) => t.id_tarea);
      const { error } = await supabaseClient.from('agenda_diaria').update({ estado: nuevoEstado }).in('id_tarea', idsEq.length ? idsEq : [idTarea]);
      if (error) throw error;
    }
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error actualizando tarea: ${err.message}`, 'error');
  }
}

function abrirModalTareaDiaria(tarea = null) {
  document.getElementById('formTareaDiaria').reset();
  document.getElementById('tareaDiariaId').value = tarea ? tarea.id_tarea : '';
  document.getElementById('tareaDiariaModalTitle').textContent = tarea ? '✏️ Editar Tarea de Agenda' : '➕ Nueva Tarea en Agenda';
  document.getElementById('tareaDiariaFecha').value = tarea ? tarea.fecha : (document.getElementById('agendaFechaPicker').value || obtenerFechaBogotaStr());
  document.getElementById('tareaDiariaHora').value = tarea ? String(tarea.hora).slice(0, 5) : obtenerPartesBogota().timeStr;
  document.getElementById('tareaDiariaDesc').value = tarea ? tarea.descripcion : '';
  document.getElementById('tareaDiariaEstado').value = tarea ? tarea.estado : 'PENDIENTE';
  document.getElementById('tareaDiariaEsTrabajo').checked = tarea ? Boolean(tarea.es_trabajo) : false;
  abrirModal('tareaDiariaModal');
}

document.getElementById('formTareaDiaria').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idT = document.getElementById('tareaDiariaId').value;
  const payload = {
    fecha: document.getElementById('tareaDiariaFecha').value,
    hora: `${document.getElementById('tareaDiariaHora').value}:00`,
    descripcion: document.getElementById('tareaDiariaDesc').value.trim(),
    estado: document.getElementById('tareaDiariaEstado').value,
    es_trabajo: document.getElementById('tareaDiariaEsTrabajo').checked
  };
  try {
    const res = idT
      ? await supabaseClient.from('agenda_diaria').update(payload).eq('id_tarea', Number(idT))
      : await supabaseClient.from('agenda_diaria').insert([payload]);
    if (res.error) throw res.error;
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
    const { error } = await supabaseClient.from('agenda_diaria').delete().eq('id_tarea', idTarea);
    if (error) throw error;
    mostrarToast('🗑 Tarea eliminada.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error eliminando tarea: ${err.message}`, 'error');
  }
}

function renderizarPlanificacionSemanal() {
  const container = document.getElementById('weekGridContainer');
  const diaHoyNombre = DIAS_SEMANA_NOMBRES[obtenerWeekdayPython(obtenerFechaBogotaStr())];
  container.innerHTML = DIAS_SEMANA_NOMBRES.map((diaNom) => {
    const rutinasBrutas = estadoApp.agendaPlantilla.filter((p) => Array.isArray(p.dias_semana) && p.dias_semana.includes(diaNom)).sort((a, b) => String(a.hora).localeCompare(String(b.hora)));
    const mapa = new Map();
    for (const r of rutinasBrutas) {
      const k = normalizarClaveTareaAgenda(r.hora, r.descripcion);
      if (!mapa.has(k)) mapa.set(k, r);
    }
    const rutinasDia = Array.from(mapa.values());
    return `
      <div class="day-column ${diaNom === diaHoyNombre ? 'today-col' : ''}">
        <div class="day-col-header">
          <h4>${diaNom}</h4>
          <button class="btn btn-edit-ghost btn-sm" onclick="abrirModalPlantilla(null, '${diaNom}')">+</button>
        </div>
        ${rutinasDia.length === 0 ? `<p class="empty-text">Sin rutinas</p>` : rutinasDia.map((r) => `
          <div class="plantilla-card">
            <div class="plantilla-card-top"><span>${String(r.hora).slice(0, 5)}</span>${r.es_trabajo ? '<span class="badge badge-blue">Trabajo</span>' : ''}</div>
            <div>${escapeHtml(r.descripcion)}</div>
            <div class="plantilla-card-actions">
              <button class="btn btn-edit-ghost btn-sm" onclick='abrirModalPlantilla(${JSON.stringify(r).replace(/'/g, "&#39;")})'>✏️</button>
              <button class="btn btn-danger-ghost btn-sm" onclick="eliminarPlantilla(${r.id_plantilla})">🗑</button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }).join('');
}

function abrirModalPlantilla(plantilla = null, diaPreseleccionado = null) {
  document.getElementById('formPlantilla').reset();
  document.getElementById('plantillaId').value = plantilla ? plantilla.id_plantilla : '';
  document.getElementById('plantillaModalTitle').textContent = plantilla ? '✏️ Editar Rutina Recurrente' : '➕ Nueva Rutina Recurrente';
  const cbs = document.querySelectorAll('#plantillaDiasCheckboxes input[type="checkbox"]');
  cbs.forEach((cb) => (cb.checked = false));
  if (plantilla) {
    document.getElementById('plantillaHora').value = String(plantilla.hora).slice(0, 5);
    document.getElementById('plantillaDesc').value = plantilla.descripcion;
    document.getElementById('plantillaEsTrabajo').checked = Boolean(plantilla.es_trabajo);
    cbs.forEach((cb) => { if (Array.isArray(plantilla.dias_semana) && plantilla.dias_semana.includes(cb.value)) cb.checked = true; });
  } else if (diaPreseleccionado) {
    cbs.forEach((cb) => { if (cb.value === diaPreseleccionado) cb.checked = true; });
  }
  abrirModal('plantillaModal');
}

document.getElementById('formPlantilla').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idPl = document.getElementById('plantillaId').value;
  const dias_semana = Array.from(document.querySelectorAll('#plantillaDiasCheckboxes input[type="checkbox"]:checked')).map((cb) => cb.value);
  if (!dias_semana.length) { mostrarToast('⚠️ Selecciona al menos un día.', 'warning'); return; }
  const payload = {
    hora: `${document.getElementById('plantillaHora').value}:00`,
    descripcion: document.getElementById('plantillaDesc').value.trim(),
    es_trabajo: document.getElementById('plantillaEsTrabajo').checked,
    dias_semana
  };
  const previa = idPl ? estadoApp.agendaPlantilla.find((p) => sameId(p.id_plantilla, idPl)) : null;
  try {
    const res = idPl
      ? await supabaseClient.from('agenda_plantilla').update(payload).eq('id_plantilla', Number(idPl))
      : await supabaseClient.from('agenda_plantilla').insert([payload]);
    if (res.error) throw res.error;

    // Si se editó una plantilla existente, actualizar las tareas existentes en agenda_diaria en lugar de duplicarlas
    if (previa) {
      const claveVieja = normalizarClaveTareaAgenda(previa.hora, previa.descripcion);
      const claveNueva = normalizarClaveTareaAgenda(payload.hora, payload.descripcion);
      const hoyStr = obtenerFechaBogotaStr();
      const tareasCoincidentes = estadoApp.agendaDiaria.filter((t) => {
        if (t.fecha < hoyStr) return false;
        const diaNombre = DIAS_SEMANA_NOMBRES[obtenerWeekdayPython(t.fecha)];
        const claveT = normalizarClaveTareaAgenda(t.hora, t.descripcion);
        return claveT === claveVieja && Array.isArray(previa.dias_semana) && previa.dias_semana.includes(diaNombre);
      });

      for (const t of tareasCoincidentes) {
        const diaNombre = DIAS_SEMANA_NOMBRES[obtenerWeekdayPython(t.fecha)];
        if (dias_semana.includes(diaNombre)) {
          // Evitar duplicar si ya existía otra fila con la clave nueva ese mismo día
          const yaExisteNueva = estadoApp.agendaDiaria.some(
            (x) => x.fecha === t.fecha && x.id_tarea !== t.id_tarea && normalizarClaveTareaAgenda(x.hora, x.descripcion) === claveNueva
          );
          if (yaExisteNueva) {
            await supabaseClient.from('agenda_diaria').delete().eq('id_tarea', t.id_tarea);
          } else {
            await supabaseClient.from('agenda_diaria').update({
              hora: payload.hora,
              descripcion: payload.descripcion,
              es_trabajo: payload.es_trabajo
            }).eq('id_tarea', t.id_tarea);
          }
        }
      }
    }

    cerrarModal('plantillaModal');
    await recargarTodo();
    if (document.getElementById('plantillaSincronizarAhora').checked) await sincronizarTodaLaSemana(false);
    mostrarToast('✅ Plantilla semanal guardada sin duplicados.', 'success');
  } catch (err) {
    mostrarToast(`❌ Error guardando plantilla: ${err.message}`, 'error');
  }
});

async function eliminarPlantilla(idPl) {
  if (!confirm('¿Eliminar permanentemente esta rutina?')) return;
  try {
    const { error } = await supabaseClient.from('agenda_plantilla').delete().eq('id_plantilla', idPl);
    if (error) throw error;
    mostrarToast('🗑 Rutina eliminada.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error eliminando rutina: ${err.message}`, 'error');
  }
}

async function sincronizarTodaLaSemana(notificar = true) {
  const hoyStr = obtenerFechaBogotaStr();
  const lunesSem = sumarDiasFechaStr(hoyStr, -obtenerWeekdayPython(hoyStr));
  for (let i = 0; i < 7; i++) {
    const diaStr = sumarDiasFechaStr(lunesSem, i);
    if (diaStr >= hoyStr) await generarAgendaDiariaParaFecha(diaStr, true);
  }
  if (notificar) { mostrarToast('🔄 Semana sincronizada.', 'success'); await recargarTodo(); }
}

// ==================== REPORTES PDF ====================
function descargarPdfPeriodo() {
  const tipo = document.getElementById('repPeriodoSelect').value;
  const m = calcularMetricasPeriodo(tipo);
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  doc.setFontSize(16); doc.text(m.rango.titulo, 14, 18);
  doc.autoTable({
    startY: 28,
    head: [['Indicador', 'Valor']],
    body: [
      ['Total Ingresos', formatCOP(m.ingresos)],
      ['Total Gastos', formatCOP(m.gastos)],
      ['Kilómetros Recorridos', `${m.kmTotales} km`],
      ['Ingreso / km', `$${formatDecimal(m.ingresoPorKm)} / km`],
      ['Total Comprometido en Fijos', formatCOP(m.comp.compromisoFijosTotal)],
      ['Ganancia Libre del Periodo', formatCOP(m.gananciaLibreReal)]
    ],
    headStyles: { fillColor: [15, 23, 42] }
  });
  doc.save(`Reporte_${tipo}_${obtenerFechaBogotaStr()}.pdf`);
  mostrarToast('📥 PDF generado.', 'success');
}

function descargarPdfCuentas() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const hoyStr = obtenerFechaBogotaStr();
  doc.setFontSize(16); doc.text('Estado de Cuentas', 14, 18);
  doc.autoTable({
    startY: 25,
    head: [['Cuenta', 'Saldo Actual']],
    body: [...estadoApp.cuentas.map((c) => [c.nombre, formatCOP(c.saldo_calculado)]), ['CONSOLIDADO TOTAL', formatCOP(estadoApp.saldosActuales.total)]],
    headStyles: { fillColor: [15, 23, 42] }
  });
  doc.save(`Detalle_Cuentas_${hoyStr}.pdf`);
}

function descargarPdfHormiga() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const hoyStr = obtenerFechaBogotaStr();
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [Number(c.id_categoria), c]));
  const filas = estadoApp.transacciones.filter((tx) => tx.tipo_movimiento === 'GASTO' && catMap[Number(tx.id_categoria)]?.es_gasto_hormiga && timestampToBogotaDateStr(tx.fecha_hora).startsWith(hoyStr.slice(0, 7)))
    .map((tx) => [catMap[Number(tx.id_categoria)].nombre, tx.descripcion, formatCOP(tx.monto), timestampToBogotaDisplay(tx.fecha_hora)]);
  doc.setFontSize(16); doc.text('Gastos Hormiga (Mes Actual)', 14, 18);
  doc.autoTable({ startY: 25, head: [['Categoría', 'Descripción', 'Monto', 'Fecha']], body: filas.length ? filas : [['-', 'Sin gastos hormiga', '$0', '-']], headStyles: { fillColor: [211, 84, 0] } });
  doc.save(`Gastos_Hormiga_${hoyStr}.pdf`);
}

function descargarPdfKm() {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const catMap = Object.fromEntries(estadoApp.categorias.map((c) => [Number(c.id_categoria), c]));
  const filas = estadoApp.jornadas.filter((j) => j.kilometraje_inicio !== null && j.kilometraje_fin !== null).map((j) => {
    const dist = Number(j.kilometraje_fin) - Number(j.kilometraje_inicio);
    const ing = calcularIngresoRealJornada(j.id_jornada, catMap);
    return [j.fecha, `${j.kilometraje_inicio} km`, `${j.kilometraje_fin} km`, `${dist} km`, formatCOP(ing), `$${formatDecimal(dist > 0 ? ing / dist : 0)}/km`];
  });
  doc.setFontSize(16); doc.text('Rendimiento por Kilómetro', 14, 18);
  doc.autoTable({ startY: 25, head: [['Fecha', 'Km Ini', 'Km Fin', 'Dist.', 'Ingresos', '$/km']], body: filas.length ? filas : [['Sin datos', '-', '-', '-', '$0', '$0']], headStyles: { fillColor: [15, 23, 42] } });
  doc.save(`Rendimiento_Km_${obtenerFechaBogotaStr()}.pdf`);
}

// ==================== LAYOUT, NAVEGACIÓN, MODALES Y TOASTS ====================
function actualizarLayoutResponsive() {
  const sidebar = document.getElementById('appSidebar');
  if (!sidebar) return;
  if (window.innerWidth <= 860) {
    const h = Math.ceil(sidebar.getBoundingClientRect().height);
    if (h > 0) document.documentElement.style.setProperty('--mobile-header-offset', `${h}px`);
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
    if (mobileLabel) mobileLabel.textContent = activeNavBtn.textContent.trim();
  }
  toggleMobileMenu(false);
  const titulos = {
    dashboard: 'Dashboard Ejecutivo & Bolsillos',
    movimientos: 'Movimientos y Cuentas',
    jornadas: 'Jornadas, Carreras & Gasolina',
    agenda: 'Agenda Diaria y Disciplina',
    semana: 'Planificación Semanal Recurrente',
    moto: 'Moto / Repuestos y Costo por Km',
    reportes: 'Reportes Ejecutivos y Exportación PDF'
  };
  document.getElementById('pageTitle').textContent = titulos[vista] || 'Fabio Finanzas';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('click', (e) => {
  const sidebar = document.querySelector('.sidebar');
  if (sidebar && !sidebar.contains(e.target)) toggleMobileMenu(false);
  if (e.target.classList?.contains('modal-backdrop')) e.target.classList.add('hidden');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => m.classList.add('hidden'));
    toggleMobileMenu(false);
  }
});

window.addEventListener('resize', actualizarLayoutResponsive);
function abrirModal(id) { document.getElementById(id).classList.remove('hidden'); }
function cerrarModal(id) { document.getElementById(id).classList.add('hidden'); }

function mostrarToast(mensaje, tipo = 'success') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${tipo}`;
  toast.textContent = mensaje;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4200);
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

window.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('agendaFechaPicker').value = obtenerFechaBogotaStr();
  actualizarLayoutResponsive();
  if (typeof ResizeObserver !== 'undefined') {
    const sb = document.getElementById('appSidebar');
    if (sb) new ResizeObserver(() => actualizarLayoutResponsive()).observe(sb);
  }
  if (inicializarSupabase()) await recargarTodo();
});


// ==================== GESTIÓN DE CATEGORÍAS Y GASTOS HORMIGA ====================
function renderizarGestionCategorias() {
  const cont = document.getElementById('listaCategoriasGestion');
  const badge = document.getElementById('badgeTotalHormigaCats');
  if (!cont) return;

  const hormigaCount = estadoApp.categorias.filter((c) => c.tipo === 'GASTO' && c.es_gasto_hormiga).length;
  if (badge) badge.textContent = `${hormigaCount} hormiga`;

  if (estadoApp.categorias.length === 0) {
    cont.innerHTML = `<p class="empty-text">No hay categorías registradas.</p>`;
    return;
  }

  const ordenadas = [...estadoApp.categorias].sort((a, b) => {
    if (a.tipo !== b.tipo) return a.tipo === 'GASTO' ? -1 : 1;
    return String(a.nombre || '').localeCompare(String(b.nombre || ''));
  });

  cont.innerHTML = ordenadas.map((cat) => {
    const isGasto = cat.tipo === 'GASTO';
    const isHormiga = Boolean(cat.es_gasto_hormiga);
    const numTx = estadoApp.transacciones.filter((t) => sameId(t.id_categoria, cat.id_categoria)).length;
    return `
      <div class="categoria-chip-card">
        <div class="categoria-chip-info">
          <strong>${escapeHtml(cat.nombre)}</strong>
          <div>
            <span class="badge ${isGasto ? 'badge-red' : 'badge-green'}">${cat.tipo}</span>
            <span class="hint">${numTx} mov.</span>
          </div>
        </div>
        <div class="categoria-chip-actions">
          ${isGasto ? `
            <label class="hormiga-toggle-label ${isHormiga ? 'is-active' : ''}" title="Marcar o desmarcar como gasto hormiga">
              <input type="checkbox" ${isHormiga ? 'checked' : ''} onchange="toggleCategoriaHormiga(${cat.id_categoria}, this.checked)" />
              <span>🐜 Hormiga</span>
            </label>
          ` : ''}
          <button type="button" class="btn btn-danger-ghost btn-sm" title="Eliminar categoría" onclick="iniciarEliminacionCategoria(${cat.id_categoria})">🗑</button>
        </div>
      </div>
    `;
  }).join('');
}

async function toggleCategoriaHormiga(idCategoria, esHormiga) {
  try {
    const { error } = await supabaseClient
      .from('categorias')
      .update({ es_gasto_hormiga: Boolean(esHormiga) })
      .eq('id_categoria', Number(idCategoria));
    if (error) throw error;
    mostrarToast(esHormiga ? '🐜 Categoría marcada como gasto hormiga.' : '✅ Marca de gasto hormiga removida.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error actualizando categoría: ${err.message}`, 'error');
  }
}

function onCambioTipoCategoriaModal() {
  const tipo = document.getElementById('categoriaTipo').value;
  const isGasto = tipo === 'GASTO';
  document.getElementById('grupoCatHormiga').classList.toggle('hidden', !isGasto);
  document.getElementById('grupoCatOperativo').classList.toggle('hidden', !isGasto);
}

function abrirModalCategoria() {
  document.getElementById('formCategoria').reset();
  document.getElementById('categoriaId').value = '';
  document.getElementById('categoriaModalTitle').textContent = '➕ Nueva Categoría';
  document.getElementById('categoriaTipo').value = 'GASTO';
  onCambioTipoCategoriaModal();
  abrirModal('categoriaModal');
}

document.getElementById('formCategoria').addEventListener('submit', async (e) => {
  e.preventDefault();
  const nombre = document.getElementById('categoriaNombre').value.trim();
  const tipo = document.getElementById('categoriaTipo').value;
  const es_gasto_hormiga = tipo === 'GASTO' ? document.getElementById('categoriaEsHormiga').checked : false;
  const es_operativo_vehiculo = tipo === 'GASTO' ? document.getElementById('categoriaEsOperativo').checked : false;
  if (!nombre) return;

  try {
    const { error } = await supabaseClient.from('categorias').insert([{ nombre, tipo, es_gasto_hormiga, es_operativo_vehiculo }]);
    if (error) throw error;
    cerrarModal('categoriaModal');
    mostrarToast(`✅ Categoría "${nombre}" creada.`, 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error creando categoría: ${err.message}`, 'error');
  }
});

async function iniciarEliminacionCategoria(idCategoria) {
  const cat = estadoApp.categorias.find((c) => sameId(c.id_categoria, idCategoria));
  if (!cat) return;

  const asociadas = estadoApp.transacciones.filter((t) => sameId(t.id_categoria, idCategoria));
  if (asociadas.length === 0) {
    if (!confirm(`¿Seguro que deseas eliminar la categoría "${cat.nombre}"?`)) return;
    try {
      const { error } = await supabaseClient.from('categorias').delete().eq('id_categoria', Number(idCategoria));
      if (error) throw error;
      mostrarToast('🗑 Categoría eliminada.', 'success');
      await recargarTodo();
    } catch (err) {
      mostrarToast(`❌ Error eliminando categoría: ${err.message}`, 'error');
    }
    return;
  }

  const otras = estadoApp.categorias.filter((c) => !sameId(c.id_categoria, idCategoria) && c.tipo === cat.tipo);
  if (otras.length === 0) {
    mostrarToast('⚠️ No hay otra categoría del mismo tipo para reasignar sus movimientos. Crea una primero.', 'warning');
    return;
  }

  document.getElementById('delCategoriaId').value = cat.id_categoria;
  document.getElementById('delCategoriaResumen').innerHTML =
    `La categoría <b>${escapeHtml(cat.nombre)}</b> tiene <b>${asociadas.length} movimiento(s)</b> asociado(s). Elige a qué categoría se reasignarán antes de borrarla.`;
  document.getElementById('delCategoriaReasignar').innerHTML = otras
    .map((o) => `<option value="${o.id_categoria}">${escapeHtml(o.nombre)} (${o.tipo})</option>`)
    .join('');
  abrirModal('eliminarCategoriaModal');
}

document.getElementById('formEliminarCategoria').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idOrigen = Number(document.getElementById('delCategoriaId').value);
  const idDestino = Number(document.getElementById('delCategoriaReasignar').value);
  if (!idOrigen || !idDestino || idOrigen === idDestino) return;

  try {
    const { error: errUpd } = await supabaseClient
      .from('transacciones')
      .update({ id_categoria: idDestino })
      .eq('id_categoria', idOrigen);
    if (errUpd) throw errUpd;

    const { error: errDel } = await supabaseClient
      .from('categorias')
      .delete()
      .eq('id_categoria', idOrigen);
    if (errDel) throw errDel;

    cerrarModal('eliminarCategoriaModal');
    mostrarToast('✅ Movimientos reasignados y categoría eliminada.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error reasignando/eliminando categoría: ${err.message}`, 'error');
  }
});

// ==================== MOTO / REPUESTOS ====================
function renderizarMotoRepuestos() {
  const tbody = document.getElementById('tablaRepuestosBody');
  if (!tbody) return;

  const lista = estadoApp.repuestosMoto || [];
  let totalInvertido = 0, activos = 0, cambiados = 0, sumaCostoCambiados = 0, sumaKmCambiados = 0;

  for (const r of lista) {
    const total = (Number(r.costo_repuesto) || 0) + (Number(r.mano_obra) || 0);
    totalInvertido += total;
    if (r.estado === 'ACTIVO') activos += 1;
    else {
      cambiados += 1;
      const kmDur = (r.km_cambio !== null && r.km_cambio !== undefined) ? (Number(r.km_cambio) - Number(r.km_instalacion)) : 0;
      if (kmDur > 0) {
        sumaCostoCambiados += total;
        sumaKmCambiados += kmDur;
      }
    }
  }

  document.getElementById('motoTotalInvertido').textContent = formatCOP(totalInvertido);
  document.getElementById('motoRepuestosActivos').textContent = String(activos);
  document.getElementById('motoRepuestosCambiados').textContent = String(cambiados);
  document.getElementById('motoCpkPromedio').textContent = sumaKmCambiados > 0
    ? `$${formatDecimal(sumaCostoCambiados / sumaKmCambiados)} / km`
    : '$0.00 / km';

  if (lista.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" class="text-center">Sin repuestos registrados aún. Usa <b>+ Registrar Repuesto</b>.</td></tr>`;
    return;
  }

  tbody.innerHTML = lista.map((r) => {
    const costo = Number(r.costo_repuesto) || 0;
    const manoObra = Number(r.mano_obra) || 0;
    const total = costo + manoObra;
    const kmInst = Number(r.km_instalacion) || 0;
    const kmCambio = (r.km_cambio !== null && r.km_cambio !== undefined && r.km_cambio !== '') ? Number(r.km_cambio) : null;
    const kmDur = (kmCambio !== null && kmCambio >= kmInst) ? (kmCambio - kmInst) : null;
    const cpkTxt = (kmDur !== null && kmDur > 0) ? `$${formatDecimal(total / kmDur)}` : (r.estado === 'ACTIVO' ? 'En uso' : '-');
    const isActivo = r.estado === 'ACTIVO';

    return `
      <tr>
        <td>
          <strong>${escapeHtml(r.nombre)}</strong>
          ${r.notas ? `<br/><small class="hint">${escapeHtml(r.notas)}</small>` : ''}
        </td>
        <td><span class="badge ${isActivo ? 'badge-green' : 'badge-dark'}">${r.estado}</span></td>
        <td>${escapeHtml(r.fecha_instalacion || '-')}${r.fecha_cambio ? `<br/><small class="hint">Cambio: ${escapeHtml(r.fecha_cambio)}</small>` : ''}</td>
        <td class="text-right num-tabular">${kmInst.toLocaleString('es-CO')} → ${kmCambio !== null ? kmCambio.toLocaleString('es-CO') : '?'}</td>
        <td class="text-right num-tabular">${kmDur !== null ? `<strong>${kmDur.toLocaleString('es-CO')} km</strong>` : 'Activo'}</td>
        <td class="text-right num-tabular">${formatCOP(costo)}</td>
        <td class="text-right num-tabular">${formatCOP(manoObra)}</td>
        <td class="text-right num-tabular"><strong>${formatCOP(total)}</strong></td>
        <td class="text-right num-tabular"><strong>${cpkTxt}</strong></td>
        <td class="text-center">
          ${isActivo ? `<button type="button" class="btn btn-swap-ghost btn-sm" onclick="abrirModalCambiarRepuesto(${r.id_repuesto})">🔄 Cambiar</button>` : ''}
          <button type="button" class="btn btn-edit-ghost btn-sm" onclick='abrirModalRepuesto(${JSON.stringify(r).replace(/'/g, "&#39;")})'>✏️</button>
          <button type="button" class="btn btn-danger-ghost btn-sm" onclick="eliminarRepuesto(${r.id_repuesto})">🗑</button>
        </td>
      </tr>
    `;
  }).join('');
}

function abrirModalRepuesto(repuesto = null) {
  document.getElementById('formRepuesto').reset();
  document.getElementById('repuestoId').value = repuesto ? repuesto.id_repuesto : '';
  document.getElementById('repuestoModalTitle').textContent = repuesto ? `✏️ Editar Repuesto` : '🔧 Registrar Repuesto';
  if (repuesto) {
    document.getElementById('repuestoNombre').value = repuesto.nombre || '';
    document.getElementById('repuestoKmInst').value = repuesto.km_instalacion ?? '';
    document.getElementById('repuestoFechaInst').value = repuesto.fecha_instalacion || obtenerFechaBogotaStr();
    document.getElementById('repuestoCosto').value = Number(repuesto.costo_repuesto) || 0;
    document.getElementById('repuestoManoObra').value = Number(repuesto.mano_obra) || 0;
    document.getElementById('repuestoNotas').value = repuesto.notas || '';
  } else {
    document.getElementById('repuestoFechaInst').value = obtenerFechaBogotaStr();
    const ultJ = estadoApp.jornadas.find((j) => j.kilometraje_fin !== null || j.kilometraje_inicio !== null);
    if (ultJ) document.getElementById('repuestoKmInst').value = ultJ.kilometraje_fin ?? ultJ.kilometraje_inicio;
    document.getElementById('repuestoCosto').value = 0;
    document.getElementById('repuestoManoObra').value = 0;
  }
  abrirModal('repuestoModal');
}

document.getElementById('formRepuesto').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idR = document.getElementById('repuestoId').value;
  const payload = {
    nombre: document.getElementById('repuestoNombre').value.trim(),
    km_instalacion: parseInt(document.getElementById('repuestoKmInst').value, 10) || 0,
    fecha_instalacion: document.getElementById('repuestoFechaInst').value || obtenerFechaBogotaStr(),
    costo_repuesto: parseFloat(document.getElementById('repuestoCosto').value) || 0,
    mano_obra: parseFloat(document.getElementById('repuestoManoObra').value) || 0,
    notas: document.getElementById('repuestoNotas').value.trim() || null
  };

  try {
    const res = idR
      ? await supabaseClient.from('repuestos_moto').update(payload).eq('id_repuesto', Number(idR))
      : await supabaseClient.from('repuestos_moto').insert([{ ...payload, estado: 'ACTIVO' }]);
    if (res.error) throw res.error;
    cerrarModal('repuestoModal');
    mostrarToast(idR ? '✅ Repuesto actualizado.' : '✅ Repuesto registrado.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error guardando repuesto: ${err.message}`, 'error');
  }
});

function abrirModalCambiarRepuesto(idRepuesto) {
  const rep = estadoApp.repuestosMoto.find((r) => sameId(r.id_repuesto, idRepuesto));
  if (!rep) return;
  document.getElementById('formCambiarRepuesto').reset();
  document.getElementById('cambiarRepuestoId').value = rep.id_repuesto;
  document.getElementById('cambiarRepuestoInfo').innerHTML =
    `<b>${escapeHtml(rep.nombre)}</b> — Instalado en <b>${Number(rep.km_instalacion).toLocaleString('es-CO')} km</b> (Costo total: ${formatCOP((Number(rep.costo_repuesto) || 0) + (Number(rep.mano_obra) || 0))})`;
  document.getElementById('cambiarRepuestoFecha').value = obtenerFechaBogotaStr();
  const ultJ = estadoApp.jornadas.find((j) => j.kilometraje_fin !== null || j.kilometraje_inicio !== null);
  if (ultJ) document.getElementById('cambiarRepuestoKm').value = ultJ.kilometraje_fin ?? ultJ.kilometraje_inicio;
  actualizarPreviewCambioRepuesto();
  abrirModal('cambiarRepuestoModal');
}

function actualizarPreviewCambioRepuesto() {
  const idRep = document.getElementById('cambiarRepuestoId').value;
  const rep = estadoApp.repuestosMoto.find((r) => sameId(r.id_repuesto, idRep));
  const box = document.getElementById('cambiarRepuestoPreview');
  if (!rep || !box) return;

  const kmCambio = parseInt(document.getElementById('cambiarRepuestoKm').value, 10);
  const kmInst = Number(rep.km_instalacion) || 0;
  const total = (Number(rep.costo_repuesto) || 0) + (Number(rep.mano_obra) || 0);

  if (isNaN(kmCambio)) {
    box.className = 'repuesto-duracion-preview';
    box.textContent = 'Ingresa el kilometraje actual para calcular la duración y el costo por km.';
    return;
  }
  const duracion = kmCambio - kmInst;
  if (duracion < 0) {
    box.className = 'repuesto-duracion-preview is-error';
    box.innerHTML = `⚠️ El kilometraje actual (${kmCambio.toLocaleString('es-CO')} km) no puede ser menor al de instalación (${kmInst.toLocaleString('es-CO')} km).`;
    return;
  }
  const cpk = duracion > 0 ? `$${formatDecimal(total / duracion)} / km` : 'Sin recorrido (0 km)';
  box.className = 'repuesto-duracion-preview';
  box.innerHTML = `📏 Duración calculada: <b>${duracion.toLocaleString('es-CO')} km</b><br/>⚡ Costo por km rodando: <b>${cpk}</b>`;
}

document.getElementById('formCambiarRepuesto').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idRep = Number(document.getElementById('cambiarRepuestoId').value);
  const rep = estadoApp.repuestosMoto.find((r) => sameId(r.id_repuesto, idRep));
  if (!rep) return;

  const kmCambio = parseInt(document.getElementById('cambiarRepuestoKm').value, 10);
  const fechaCambio = document.getElementById('cambiarRepuestoFecha').value || obtenerFechaBogotaStr();
  if (isNaN(kmCambio) || kmCambio < Number(rep.km_instalacion)) {
    mostrarToast('⚠️ El kilometraje de cambio no puede ser menor al de instalación.', 'warning');
    return;
  }

  try {
    const { error } = await supabaseClient
      .from('repuestos_moto')
      .update({
        km_cambio: kmCambio,
        fecha_cambio: fechaCambio,
        estado: 'CAMBIADO'
      })
      .eq('id_repuesto', idRep);
    if (error) throw error;
    cerrarModal('cambiarRepuestoModal');
    const dur = kmCambio - Number(rep.km_instalacion);
    mostrarToast(`✅ Cambio registrado. Duración: ${dur.toLocaleString('es-CO')} km.`, 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error registrando cambio: ${err.message}`, 'error');
  }
});

async function eliminarRepuesto(idRepuesto) {
  if (!confirm(`¿Seguro que deseas eliminar este registro de repuesto (#${idRepuesto})?`)) return;
  try {
    const { error } = await supabaseClient.from('repuestos_moto').delete().eq('id_repuesto', Number(idRepuesto));
    if (error) throw error;
    mostrarToast('🗑 Repuesto eliminado.', 'success');
    await recargarTodo();
  } catch (err) {
    mostrarToast(`❌ Error eliminando repuesto: ${err.message}`, 'error');
  }
}

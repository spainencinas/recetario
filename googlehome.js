'use strict';
/* =====================================================================
   Recetario — Google Home:
   «Ok Google, añade una tarea: berenjenas al frigorífico» crea una tarea
   en Google Tasks. Un pequeño script de Google Apps Script de la propia
   cuenta (el «puente») deja que el Recetario lea las tareas pendientes.
   Las que son para la cocina se aplican al inventario o a la lista de la
   compra y se marcan como hechas; los recordatorios normales no se tocan.
   Todo se puede deshacer (y entonces la tarea vuelve a estar pendiente).
   La URL del puente se guarda solo en este móvil, como la clave de la IA.
   ===================================================================== */

// Código que la persona pega en script.google.com (Aplicación web, ejecutar como «Yo», acceso «Cualquier usuario»)
const GH_SCRIPT = `// Puente entre Google Tasks y el Recetario.
// Lee las tareas pendientes de esta cuenta y marca como hechas las que aplica el Recetario.
// Necesita el servicio «Google Tasks API» (Servicios, +).
function doGet(e) {
  var p = (e && e.parameter) || {};
  var res;
  try {
    if (p.op === 'lista') res = lista(p.desde);
    else if (p.op === 'hecho') res = marcar(p.id, 'completed', p.nota);
    else if (p.op === 'reabrir') res = marcar(p.id, 'needsAction', p.nota);
    else res = { ok: true, version: 1, cuenta: cuenta(), listas: listas().map(function (l) { return l.title; }) };
  } catch (err) {
    res = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

function cuenta() {
  try { return Session.getEffectiveUser().getEmail(); } catch (err) { return ''; }
}

function listas() {
  return Tasks.Tasklists.list({ maxResults: 20 }).items || [];
}

function lista(desde) {
  var tareas = [];
  listas().forEach(function (l) {
    var opciones = { showCompleted: false, showHidden: false, maxResults: 100 };
    if (desde) opciones.updatedMin = desde;
    (Tasks.Tasks.list(l.id, opciones).items || []).forEach(function (t) {
      if (t.status === 'needsAction' && t.title) {
        tareas.push({ id: l.id + '|' + t.id, titulo: t.title, notas: t.notes || '', fecha: t.due || '', act: t.updated || '' });
      }
    });
  });
  return { ok: true, tareas: tareas };
}

function marcar(id, estado, nota) {
  var partes = String(id || '').split('|');
  if (partes.length !== 2) return { ok: false, error: 'id' };
  var t = Tasks.Tasks.get(partes[0], partes[1]);
  if (t.status === estado) return { ok: false, ya: true };
  var cambio = { status: estado };
  if (nota) cambio.notes = (t.notes ? t.notes + '\\n' : '') + String(nota).slice(0, 300);
  Tasks.Tasks.patch(cambio, partes[0], partes[1]);
  return { ok: true };
}
`;

const GH_URL_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[^/\s]+|macros)\/s\/[\w-]{20,}\/exec\/?$/;
// Solo estas tareas pasan a la IA (las demás no salen del móvil)
const GH_COCINA = /frigo|nevera|congela|despensa|alacena|inventario|stock|recetario|\bcompra\b|tupper|taper|tarrina|se (?:ha|han) (?:acabado|terminado)|(?:he|hemos) (?:gastado|comido|comprado|hecho|preparado|cocinado|traido|guardado)|ya no (?:hay|queda)|\bquedan?\b|\b(?:comen|cenan|comemos|cenamos)\b|no (?:come|cena)\b|abuel|esta(?:n)? fuera|de viaje|campamento/;
// Las que, si la IA las deja como recordatorio, se enseñan por si sí eran para el Recetario
const GH_SITIO = /frigo|nevera|congela|despensa|alacena|inventario|stock|recetario|\bcompra\b/;
const GH_EJEMPLOS = ['berenjenas al frigorífico', 'hemos gastado la leche', 'he hecho 6 tarrinas de natillas', 'apunta tomates en la lista de la compra', 'mañana los niños comen en casa de los abuelos'];
const GH_ACCIONES = { anadir: 'añadir', gastar: 'gastar', quitar: 'quitar', congelar: 'congelar', descongelar: 'descongelar', ajustar: 'ajustar' };

Object.assign(Gemini, {
  async googleHome(tareas, { forzar = false } = {}) {
    const esquema = CAMBIOS_REGLAS.match(/\{"accion"[^}]*\}/)[0];
    const reglas = CAMBIOS_REGLAS.slice(CAMBIOS_REGLAS.indexOf('Reglas:') + 'Reglas:'.length).trim();
    const lista = tareas.map((t, k) => ({ id: 't' + (k + 1), texto: t.titulo + (t.notas ? ` (${t.notas})` : '') }));
    const hoy = new Date();
    const prompt = `Eres el asistente de cocina de una casa en España. Hoy es ${DIAS_SEMANA[(hoy.getDay() + 6) % 7].toLowerCase()} ${todayStr()}.
${inventarioTexto()}
Familia (id, nombre, edad): ${JSON.stringify(Shared.list('familia').map((p) => ({ id: p.id, nombre: p.nombre, edad: p.edad || null })))}.
Alguien de la casa ha dictado estas tareas a Google Home («Ok Google, añade una tarea: …»):
${JSON.stringify(lista)}
${forzar ? 'La persona confirma que son órdenes para el recetario de la casa: interpreta qué hay que cambiar ("para_recetario": true).' : `Algunas son órdenes para el recetario de la casa y otras son recordatorios normales que no hay que tocar. Para cada una decide "para_recetario":
- true si cuenta lo que hay en casa o un cambio ya hecho en la nevera (o frigorífico), el congelador, la despensa o la comida casera: «berenjenas al frigorífico», «añadir 2 kilos de patatas a la despensa», «apuntar 6 yogures en el inventario», «hemos gastado la leche», «se han acabado los huevos», «he hecho 6 tarrinas de natillas», «he congelado 4 tuppers de sopa». También si pide apuntar algo en la lista de la compra: «apuntar tomates en la lista de la compra». Y si cuenta que alguien de la familia (o toda) no come o no cena en casa unos días: «mañana los niños comen en casa de los abuelos», «Pablo está fuera esta semana», «el sábado cenamos fuera».
- false si es algo que alguien tiene que hacer más tarde y quiere que se lo recuerden: «sacar el pollo del congelador», «descongelar la carne para mañana», «comprar el regalo de Ana», «hacer la compra», «limpiar la nevera». En la duda, false.`}
Devuelve SOLO JSON: {"tareas": [{"id": "t1", "para_recetario": true, "cambios": [${esquema}], "compra": ["lo que hay que apuntar en la lista de la compra, p. ej. 2 kg de tomates"], "ausencias": [{"quien": ["id de la familia", "..."] o ["todos"], "desde": "AAAA-MM-DD", "hasta": "AAAA-MM-DD", "comidas": ["comida", "cena"], "nota": "motivo corto"}], "resumen": "frase muy corta de lo que se hace, p. ej. Berenjenas a la nevera", "motivo": "si es false, por qué, en pocas palabras"}]}
Ausencias: «los niños» son los menores de edad de la familia; «esta semana» es de hoy al domingo; «está fuera» o «de viaje» es comida y cena; «comen en casa de…» es solo la comida; «cenamos fuera» es solo la cena de toda la familia.
Reglas de los cambios del inventario:
${reglas}`;
    return this.call([{ text: prompt }], { timeout: 60000, bg: true });
  },
});

// Lo que devuelve la IA, limpio
function ghCambios(xs) {
  return (Array.isArray(xs) ? xs : []).map((c) => c && {
    accion: GH_ACCIONES[norm(c.accion)], nombre: String(c.nombre || '').trim(), cantidad: parseNum(c.cantidad), unidad: String(c.unidad || '').trim(),
    lugar: ['nevera', 'congelador', 'despensa'].includes(c.lugar) ? c.lugar : null, caduca: esFecha(c.caduca) ? c.caduca : null, casero: c.casero === true || c.casero === 'true',
  }).filter((c) => c && c.accion && c.nombre);
}
const ghCompra = (xs) => (Array.isArray(xs) ? xs : []).map((t) => String(t || '').trim()).filter(Boolean).slice(0, 20);

// Para deshacer: cómo estaban el inventario y la lista de la compra antes de aplicar una orden
function ghFoto() {
  return { inv: new Map((Shared.data.inventario || []).map((x) => [x.id, JSON.stringify(x)])), compra: new Set((Shared.data.compra || []).map((x) => x.id)), aus: new Set((Shared.data.ausencias || []).map((x) => x.id)), con: new Set((Shared.data.consumo || []).map((x) => x.id)) };
}
function ghDiferencia(f) {
  const inv = [];
  for (const x of Shared.data.inventario || []) {
    const s = f.inv.get(x.id);
    if (s == null) inv.push({ id: x.id, nuevo: true });
    else if (s !== JSON.stringify(x)) inv.push({ id: x.id, antes: JSON.parse(s) });
  }
  return { inv, compra: (Shared.data.compra || []).filter((x) => !f.compra.has(x.id)).map((x) => x.id), aus: (Shared.data.ausencias || []).filter((x) => !f.aus.has(x.id)).map((x) => x.id), con: f.con ? (Shared.data.consumo || []).filter((x) => !f.con.has(x.id)).map((x) => x.id) : [] };
}
function ghDeshacer(u) {
  for (const x of u.inv || []) { if (x.nuevo) Shared.remove('inventario', x.id); else Shared.upsert('inventario', { ...x.antes }); }
  for (const id of u.compra || []) Shared.remove('compra', id);
  for (const id of u.aus || []) Shared.remove('ausencias', id);
  for (const id of u.con || []) Shared.remove('consumo', id); // lo gastado que se había apuntado
}

const GHome = {
  busy: false, ultimo: 0, pausaIA: 0,
  url() { return ls.get('ghome_url', ''); },
  estado() { return ls.get('ghome_estado', {}); },
  setEstado(p) { ls.set('ghome_estado', { ...this.estado(), ...p }); },
  log() { return ls.get('ghome_log', []); },
  anotar(e) { ls.set('ghome_log', [e, ...this.log().filter((x) => x.id !== e.id)].slice(0, 30)); },

  // Llamada al puente de Google Apps Script
  async api(op, params = {}, ms = 25000) {
    const u = new URL(this.url());
    u.searchParams.set('op', op);
    for (const [k, val] of Object.entries(params)) if (val != null && val !== '') u.searchParams.set(k, val);
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms);
    let r;
    try { r = await fetch(u, { signal: ctrl.signal }); }
    catch (e) { throw new Error(e.name === 'AbortError' ? 'Google no ha respondido a tiempo. Prueba otra vez.' : 'No puedo conectar con Google. Revisa internet y que en «Quién tiene acceso» pusieras «Cualquier usuario».'); }
    finally { clearTimeout(t); }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Error('El puente no ha contestado bien. Revisa que la URL sea la de la «Aplicación web» y termine en /exec.');
    if (j.ok === false && !j.ya) {
      const m = String(j.error || '');
      if (/Tasks is not defined|Tasks no est/i.test(m)) throw new Error('Falta el servicio «Google Tasks API» en el proyecto (paso 3). Añádelo y vuelve a implementar: Implementar → Gestionar implementaciones → ✏️ → Versión: nueva.');
      if (/autoriz|authoriz|permission|permiso/i.test(m)) throw new Error('El puente no tiene permiso para leer las tareas. Vuelve a implementarlo y autoriza tu cuenta.');
      throw new Error('Google: ' + (m || 'error desconocido'));
    }
    return j;
  },

  async conectar(url) {
    url = String(url || '').trim();
    if (/\/dev\/?$/.test(url)) throw new Error('Esa es la URL de prueba (/dev). Usa la de «Nueva implementación», que termina en /exec.');
    if (!GH_URL_RE.test(url)) throw new Error('Pega la URL completa de la aplicación web: empieza por https://script.google.com/ y termina en /exec.');
    const antes = this.url();
    ls.set('ghome_url', url);
    let j;
    try { j = await this.api('ping'); }
    catch (e) { if (antes) ls.set('ghome_url', antes); else ls.del('ghome_url'); throw e; }
    // Solo se miran las tareas creadas desde poco antes de conectar (lo antiguo no se toca)
    if (!antes) ls.set('ghome_desde', new Date(Date.now() - 2 * 3600e3).toISOString());
    this.setEstado({ t: nowISO(), error: '', cuenta: j.cuenta || '', listas: j.listas || [] });
    return j;
  },
  desconectar() { ['ghome_url', 'ghome_estado', 'ghome_desde', 'ghome_vistas'].forEach((k) => ls.del(k)); },

  // Se llama al abrir la app, al volver a ella, cada pocos minutos y con «Comprobar ahora»
  async revisar({ manual = false, minimo = 45000 } = {}) {
    if (!this.url() || ModoNinos.activo()) return;
    if (this.busy) { if (manual) toast('Ya estoy mirando las tareas de Google…'); return; }
    if (!manual && (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - this.ultimo < minimo)) return;
    this.ultimo = Date.now(); this.busy = true;
    if (manual) toast('Mirando las tareas de Google…', null, 0);
    try {
      const r = await this.procesar(manual);
      if (r.hechas.length === 1) { const e = r.hechas[0]; toast(`🗣️ ${e.resumen}`, { label: 'Deshacer', fn: () => this.deshacer(e.id) }, 9000); }
      else if (r.hechas.length) toast(`🗣️ Google Home: ${r.hechas.length} órdenes aplicadas`, { label: 'Ver', fn: () => (location.hash = '#/googlehome') }, 9000);
      else if (manual) toast(r.ignoradas ? 'Nada para el Recetario: lo he dejado como recordatorio' : r.esperan ? 'Hay órdenes esperando; las aplico en un momento' : 'No hay órdenes nuevas de Google Home', null, 5000);
      if (r.hechas.length || r.ignoradas) App.refresh();
    } catch (e) {
      this.setEstado({ t: nowISO(), error: e.message });
      if (manual) toast(e.message, null, 9000);
    } finally {
      this.busy = false;
      if (App.route === 'googlehome') App.refresh();
    }
  },

  async procesar(manual) {
    const j = await this.api('lista', { desde: ls.get('ghome_desde', '') });
    this.setEstado({ t: nowISO(), error: '' });
    const vistas = ls.get('ghome_vistas', {}), hoy = todayStr();
    const lim = new Date(Date.now() - 60 * 864e5).toISOString();
    for (const k of Object.keys(vistas)) if ((vistas[k].t || '') < lim) delete vistas[k];
    const tareas = (j.tareas || []).filter((t) => t && t.id && t.titulo
      && !/recetario:/i.test(t.notas || '') // ya aplicada o deshecha por el Recetario
      && !(vistas[t.id] && (vistas[t.id].no || vistas[t.id].hecho || vistas[t.id].n >= 3))
      && !((t.fecha || '').slice(0, 10) > hoy) // recordatorio para otro día
      && GH_COCINA.test(norm(t.titulo + ' ' + (t.notas || ''))));
    const out = { hechas: [], ignoradas: 0, esperan: 0 };
    if (!tareas.length) return out;
    if (!Gemini.key()) throw new Error('Hay órdenes de Google Home esperando, pero este móvil no tiene la clave de la IA (Ajustes → Inteligencia artificial).');
    if (!manual && Date.now() < this.pausaIA) { out.esperan = tareas.length; return out; }
    const lote = tareas.slice(0, 12);
    let res;
    try { res = await Gemini.googleHome(lote); }
    catch (e) { this.pausaIA = Date.now() + 10 * 60e3; throw new Error('La IA no ha podido leer las órdenes: ' + e.message); }
    const porId = new Map((res?.tareas || []).map((x) => [String(x?.id), x]));
    try {
      for (const [k, t] of lote.entries()) {
        const r = porId.get('t' + (k + 1));
        if (!r) { vistas[t.id] = { t: nowISO(), n: (vistas[t.id]?.n || 0) + 1 }; out.esperan++; continue; }
        const e = await this.aplicarUna(t, r, vistas);
        if (e?.ignorada) out.ignoradas++;
        else if (e?.otro) continue;
        else if (e) out.hechas.push(e);
        else out.esperan++;
      }
    } finally { ls.set('ghome_vistas', vistas); }
    return out;
  },

  // Aplica una orden: primero se marca la tarea como hecha en Google (así otro móvil no la repite) y luego se cambia el inventario
  async aplicarUna(t, r, vistas, forzada = false) {
    const cambios = ghCambios(r.cambios), compra = ghCompra(r.compra);
    const aus = (Array.isArray(r.ausencias) ? r.ausencias : []).filter((a) => a && typeof a === 'object').map(normAusencia).filter((a) => a.todos || a.quien.length);
    if ((!forzada && r.para_recetario !== true) || (!cambios.length && !compra.length && !aus.length)) {
      if (forzada) return null;
      vistas[t.id] = { t: nowISO(), no: true };
      if (!GH_SITIO.test(norm(t.titulo))) return { ignorada: true }; // recordatorio que no tiene que ver con la cocina: ni se enseña
      const e = { id: t.id, texto: t.titulo, fecha: nowISO(), ignorada: true, motivo: String(r.motivo || '').trim() };
      this.anotar(e);
      return e;
    }
    const resumen = String(r.resumen || '').trim() || cambios.map((c) => `${cap(c.accion)} ${c.nombre}`).concat(compra.map((x) => 'A la compra: ' + x), aus.map((a) => ausenciaTexto(a))).join(', ');
    let claim;
    try { claim = await this.api('hecho', { id: t.id, nota: '✓ Recetario: ' + resumen }); }
    catch { vistas[t.id] = { t: nowISO(), n: (vistas[t.id]?.n || 0) + 1 }; return null; } // se vuelve a intentar en la próxima revisión (hasta 3 veces)
    vistas[t.id] = { t: nowISO(), hecho: true };
    if (claim.ya) return { otro: true }; // otro móvil se ha adelantado
    // descongelar sin decir cuánto: solo lo que pide el menú (o una comida), no todo el paquete
    for (const c of cambios) {
      if (c.accion !== 'descongelar' || c.cantidad != null || parseNum(c.piezas) > 0) continue;
      const it = findInv(c.nombre, 'congelador'), vc = it && it.lugar === 'congelador' && vistaCantidad(it), sg = vc && sugerenciaDescongelar(it);
      if (!sg) continue;
      const pz = vc.peso && porPiezas(it) && piezasDe(it);
      if (pz && !pz.unidades) { const paso = pasoPieza(it); c.piezas = Math.min(pz.n, Math.max(paso, Math.ceil(sg.q / (vc.total / pz.n) / paso) * paso)); } // el pescado, por piezas
      else { c.cantidad = vc.peso ? sg.q : Math.round(sg.q * 100) / 100; c.unidad = vc.u; }
    }
    const foto = ghFoto();
    cambios.forEach((c) => applyChange(c));
    if (compra.length) addTextsToShopping(compra, 'Google Home');
    const ausTxt = aus.map((a) => ausenciaTexto(guardarAusencia(a)));
    const undo = ghDiferencia(foto);
    const e = { id: t.id, texto: t.titulo, fecha: nowISO(), resumen, cambios, compra, ausencias: ausTxt, undo, sinEfecto: !undo.inv.length && !undo.compra.length && !undo.aus.length };
    this.anotar(e);
    return e;
  },

  async deshacer(id) {
    const log = this.log(), e = log.find((x) => x.id === id && !x.ignorada && !x.deshecho);
    if (!e) return;
    ghDeshacer(e.undo || {});
    e.deshecho = true; ls.set('ghome_log', log);
    App.refresh();
    let ok = true;
    try { await this.api('reabrir', { id, nota: '↩ Recetario: deshecho; no se vuelve a aplicar' }); } catch { ok = false; }
    toast(ok ? 'Deshecho. La tarea vuelve a estar pendiente en Google Tasks.' : 'Deshecho en el inventario (no he podido reabrir la tarea en Google).', null, 6000);
    if (App.route === 'googlehome') App.refresh();
  },

  // «Era para el Recetario»: una tarea que se dejó como recordatorio se aplica igualmente
  async forzar(id) {
    const e = this.log().find((x) => x.id === id && x.ignorada);
    if (!e) return;
    if (this.busy) { toast('Estoy mirando las tareas de Google; prueba en unos segundos'); return; }
    if (!Gemini.key()) { toast('Falta la clave de la IA en este móvil (Ajustes)'); return; }
    this.busy = true;
    toast('Aplicando…', null, 0);
    try {
      const res = await Gemini.googleHome([{ id, titulo: e.texto }], { forzar: true });
      const vistas = ls.get('ghome_vistas', {});
      const hecha = await this.aplicarUna({ id, titulo: e.texto }, res?.tareas?.[0] || {}, vistas, true);
      ls.set('ghome_vistas', vistas);
      if (hecha && !hecha.otro) toast(`🗣️ ${hecha.resumen}`, { label: 'Deshacer', fn: () => this.deshacer(id) }, 9000);
      else toast('No he podido aplicarla: o no entiendo qué cambiar o la tarea ya no está pendiente.', null, 7000);
    } catch (err) { toast(err.message, null, 8000); }
    finally { this.busy = false; App.refresh(); }
  },
};

/* ---------- Pantalla ---------- */
const ghHora = (iso) => (iso ? new Date(iso).toLocaleString('es-ES', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
function ghItemHTML(e) {
  const cab = `<div class="gh-t">«${esc(e.texto)}» <small class="muted">${esc(ghHora(e.fecha))}</small></div>`;
  if (e.ignorada) return `<div class="gh-item">${cab}
    <div class="small muted">Lo he dejado como recordatorio${e.motivo ? `: ${esc(e.motivo.charAt(0).toLowerCase() + e.motivo.slice(1).replace(/\.$/, ''))}` : ''}.</div>
    <button class="btn small secondary" data-ghforce="${esc(e.id)}">Era para el Recetario</button></div>`;
  const lineas = [
    ...(e.cambios || []).map((c) => `${INV_ICO[c.accion] || '•'} ${c.casero ? '🏠 ' : ''}${c.nombre}${c.cantidad != null ? ` ${fmtNum(c.cantidad)} ${c.unidad || ''}` : ''}${c.lugar ? ` · ${c.lugar}` : ''}`),
    ...(e.compra || []).map((x) => '🛒 ' + cap(x)),
    ...(e.ausencias || []).map((x) => '🧳 ' + x),
  ];
  return `<div class="gh-item ${e.deshecho ? 'off' : ''}">${cab}
    <div class="small"><b>${esc(e.resumen)}</b></div>
    ${lineas.length ? `<ul class="gh-l small">${lineas.map((l) => `<li>${esc(l.trim())}</li>`).join('')}</ul>` : ''}
    ${e.sinEfecto ? '<div class="small muted">No había nada que cambiar en el inventario.</div>' : ''}
    ${e.deshecho ? '<div class="small muted">↩ Deshecho</div>' : `<button class="btn small secondary" data-ghundo="${esc(e.id)}">↩ Deshacer</button>`}
  </div>`;
}

function viewGoogleHome(v) {
  App.setTitle('Google Home', true);
  const url = GHome.url(), est = GHome.estado(), log = GHome.log();
  v.innerHTML = `<div class="stack">
  <div class="card stack">
    <h3>🗣️ Órdenes desde Google Home</h3>
    <p class="small" style="margin:0">Pide al altavoz que <b>añada una tarea</b>. El Recetario la recoge, cambia el inventario, la lista de la compra o quién come en casa, y la marca como hecha en Google Tasks. Los demás recordatorios no se tocan.</p>
    <div class="gh-ej">${GH_EJEMPLOS.map((x) => `<span>«Ok Google, añade una tarea: ${esc(x)}»</span>`).join('')}</div>
    <p class="muted small" style="margin:0">Se aplica al abrir el Recetario en este móvil y cada pocos minutos mientras está abierto. Si el altavoz pregunta para cuándo, di «hoy».</p>
  </div>
  ${url ? `<div class="card stack">
    <div class="status-line"><span class="dot ${est.error ? '' : 'ok'}"></span><span>Conectado${est.cuenta ? ` a <b>${esc(est.cuenta)}</b>` : ''}</span></div>
    ${est.error ? `<p class="small gh-err" style="margin:0">⚠️ La última comprobación ha fallado: ${esc(est.error)}</p>` : ''}
    ${est.t ? `<p class="muted small" style="margin:0">Última comprobación: ${esc(ghHora(est.t))}</p>` : ''}
    ${Gemini.key() ? '' : '<p class="small" style="margin:0">⚠️ Este móvil no tiene la clave de la IA y sin ella no entiendo las órdenes. <a href="#/ajustes">Ponerla en Ajustes</a></p>'}
    <button class="btn" id="gh-ya">🔄 Comprobar ahora</button>
  </div>` : ''}
  ${log.length ? `<div class="card stack gh-log"><h3>Últimas órdenes</h3>${log.map(ghItemHTML).join('')}</div>` : ''}
  <details class="card gh-conf" ${url ? '' : 'open'}>
    <summary><b>⚙️ ${url ? 'Conexión con Google' : 'Conectar con Google (una sola vez)'}</b></summary>
    <div class="stack" style="margin-top:10px">
      <p class="small" style="margin:0">Es más cómodo desde el ordenador. Usa la <b>misma cuenta de Google que el altavoz</b>.</p>
      <ol class="gh-pasos small">
        <li>Abre <a href="https://script.google.com/create" target="_blank" rel="noopener">script.google.com/create</a>: se crea un proyecto nuevo.</li>
        <li>Borra lo que hay y pega este código.
          <div class="row" style="margin-top:6px"><button class="btn small" id="gh-copy">📋 Copiar el código</button>${navigator.share ? '<button class="btn small secondary" id="gh-send">Enviar…</button>' : ''}</div>
          <details class="gh-code"><summary class="small">Ver el código</summary><textarea readonly rows="9" id="gh-code">${esc(GH_SCRIPT)}</textarea></details></li>
        <li>A la izquierda, junto a <b>Servicios</b>, pulsa <b>+</b>, elige <b>Google Tasks API</b> y pulsa <b>Añadir</b>.</li>
        <li>Arriba a la derecha: <b>Implementar</b> → <b>Nueva implementación</b> → tipo <b>Aplicación web</b>. En «Ejecutar como», <b>Yo</b>; en «Quién tiene acceso», <b>Cualquier usuario</b>. Pulsa <b>Implementar</b> y autoriza tu cuenta. Si sale «Google no ha verificado esta aplicación»: <b>Configuración avanzada</b> → <b>Ir a…</b> → <b>Permitir</b>.</li>
        <li>Copia la <b>URL de la aplicación web</b> (termina en <code>/exec</code>) y pégala aquí.</li>
      </ol>
      <label class="field"><span>URL del puente</span><input id="gh-url" type="url" autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(url)}"></label>
      <button class="btn" id="gh-con">${url ? 'Guardar y probar' : 'Conectar'}</button>
      <p class="muted small" style="margin:0">En la app Google Home activa <b>Voice Match</b> y <b>Resultados personales</b> para que las tareas vayan a tu cuenta. La URL se guarda solo en este móvil, y a la IA solo le llegan las tareas que hablan de la nevera, el congelador, la despensa o la compra.</p>
      ${url ? '<button class="btn danger" id="gh-off">Desconectar este móvil</button>' : ''}
    </div>
  </details></div>`;

  const on = (sel, fn) => { const el = $(sel, v); if (el) el.onclick = fn; };
  on('#gh-ya', () => GHome.revisar({ manual: true }));
  on('#gh-copy', async () => {
    try { await navigator.clipboard.writeText(GH_SCRIPT); toast('Código copiado. Pégalo en el proyecto de Google.'); }
    catch { const d = $('.gh-code', v); d.open = true; const ta = $('#gh-code', v); ta.focus(); ta.select(); toast('Selecciona el código y cópialo'); }
  });
  on('#gh-send', () => navigator.share({ title: 'Código para Google Home (Recetario)', text: GH_SCRIPT }).catch(() => {}));
  on('#gh-con', async () => {
    const b = $('#gh-con', v); b.disabled = true;
    toast('Probando la conexión…', null, 0);
    try {
      const j = await GHome.conectar($('#gh-url', v).value);
      toast(`Conectado ✓${j.cuenta ? ' a ' + j.cuenta : ''}. Prueba: «Ok Google, añade una tarea: berenjenas al frigorífico».`, null, 9000);
      App.render(true);
      setTimeout(() => GHome.revisar({ minimo: 0 }), 600); // por si ya le has dicho algo al altavoz
    } catch (e) { toast(e.message, null, 10000); b.disabled = false; }
  });
  on('#gh-off', () => { if (confirm('¿Desconectar Google Home en este móvil? Las tareas de Google no se tocan.')) { GHome.desconectar(); App.render(true); } });
  $$('[data-ghundo]', v).forEach((b) => b.onclick = () => { b.disabled = true; GHome.deshacer(b.dataset.ghundo); });
  $$('[data-ghforce]', v).forEach((b) => b.onclick = () => { b.disabled = true; GHome.forzar(b.dataset.ghforce); });
}

// Revisar al abrir la app, al volver a ella y cada 3 minutos mientras está abierta
setTimeout(() => GHome.revisar(), 4000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(() => GHome.revisar(), 1500); });
window.addEventListener('online', () => setTimeout(() => GHome.revisar(), 3000));
setInterval(() => GHome.revisar({ minimo: 175000 }), 60000);

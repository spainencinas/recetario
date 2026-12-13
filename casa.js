'use strict';
/* =====================================================================
   Recetario — la casa:
   inventario (nevera, congelador, despensa), avisos de caducidad y de
   descongelar, raciones según lo que come cada uno, lista de la compra
   con formatos de supermercado y paso a Google Keep, y ajustes.
   ===================================================================== */

const LUGARES = { nevera: '🥬 Nevera', congelador: '❄️ Congelador', despensa: '🥫 Despensa' };
const SUPERS = ['Mercadona', 'Lidl', 'Carrefour', 'Dia', 'Alcampo', 'Aldi', 'Eroski', 'Consum', 'El Corte Inglés', 'Mercado o tienda del barrio'];
const PATRONES_SUGERIDOS = [
  'Las legumbres (garbanzos, lentejas, alubias) se cocinan una vez y se comen dos días seguidos',
  'El viernes toca pescado',
  'Cenas ligeras entre semana',
  'El domingo se cocina algo especial',
  'Entre semana, platos de menos de 40 minutos',
  'Una vez por semana, comida que les encanta a los niños',
];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/* ---------------- Datos ---------------- */
Shared.data.cfg = Object.assign({
  supers: ['Mercadona'], principal: 'Mercadona', keepNota: 'compra casa', zona: 'Córdoba (España)',
  patrones: [PATRONES_SUGERIDOS[0]], ajusteRaciones: 1,
  thermomix: 2.2, ollas: OLLAS_DEF.slice(), // litros: vaso de la Thermomix (0 = no hay) y ollas de casa
  creatividad: 2, // menú: 1 = solo con lo que hay en casa … 5 = muy creativo (pide comprar)
  sinCocinar: [], // días en los que no se cocina: [{ dia: 'miércoles', comidas: ['comida', 'cena'], plan: 'descongelar un táper' }]
}, Shared.data.cfg || {});
Shared.data.inventario = Shared.data.inventario || [];
Shared.cfg = function () { return this.data.cfg; };
Shared.setCfg = function (patch) { Object.assign(this.data.cfg, patch); this.data.cfgMod = nowISO(); this.touch(); };
{
  const persist = Shared.persist.bind(Shared);
  Shared.persist = function () { persist(); Avisos.soon(); };
}

const inv = () => Shared.list('inventario');
const cap = (s) => { s = String(s || '').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
function daysLeft(it) {
  if (!it.caduca) return null;
  return Math.round((new Date(it.caduca + 'T12:00:00') - new Date(todayStr() + 'T12:00:00')) / 864e5);
}
function temporadaTexto() {
  return `Estamos en ${MESES[new Date().getMonth()]}. Zona: ${Shared.cfg().zona}. Prioriza productos de temporada y de cercanía de esa zona.`;
}
function inventarioTexto() {
  const L = inv();
  if (!L.length) return 'Inventario: no lo tienen apuntado.';
  return 'Inventario de casa: ' + L.map((i) => {
    const d = daysLeft(i);
    return `${i.nombre}${i.cantidad != null ? ` (${fmtNum(i.cantidad)} ${i.unidad || ''})`.replace(' )', ')') : ''}${parseNum(i.piezas) > 0 ? ` (${fmtPiezas(i, parseNum(i.piezas))})` : ''}${(() => { const d = i.dosis || (Shared.cfg().dosis || {})[Consumo.clave(i.nombre)]; return d ? ` (1 dosis = ${fmtNum(d.q)} ${d.u.replace(/^u:/, '')})` : ''; })()} [${i.lugar}${i.casero ? ', casero' : ''}${d != null ? (d < 0 ? ', caducado' : `, caduca en ${d} días`) : ''}]`;
  }).join('; ') + '.';
}

/* ---------------- Raciones según lo que come cada uno ---------------- */
function comeDefault(p) {
  const e = parseNum(p.edad);
  if (!e) return 1;
  if (e <= 3) return 0.4;
  if (e <= 7) return 0.6;
  if (e <= 12) return 0.8;
  return 1;
}
function racionesCasa() {
  const fam = Shared.list('familia');
  if (!fam.length) return null;
  const s = fam.reduce((a, p) => a + (parseNum(p.come) || comeDefault(p)), 0) * (Shared.cfg().ajusteRaciones || 1);
  return Math.max(1, Math.round(s * 2) / 2);
}
/* ---------------- Quién come en casa: ausencias ---------------- */
// { id, quien: [ids de la familia], todos: true si es toda la familia, desde, hasta, comidas: ['comida', 'cena'], nota }
const COMIDAS = ['comida', 'cena'];
function listaNombres(xs) { xs = xs.filter(Boolean); return xs.length <= 1 ? (xs[0] || '') : xs.slice(0, -1).join(', ') + ' y ' + xs[xs.length - 1]; }
function ausenciasDe(fecha, k) {
  return Shared.list('ausencias').filter((a) => a.desde <= fecha && fecha <= (a.hasta || a.desde) && (!a.comidas?.length || a.comidas.includes(k)));
}
function comensales(fecha, k) {
  const fam = Shared.list('familia'), aus = ausenciasDe(fecha, k);
  const nota = [...new Set(aus.map((a) => a.nota).filter(Boolean))].join('; ');
  if (aus.some((a) => a.todos)) return { todos: true, presentes: [], fuera: fam, aus, nota };
  const ids = new Set(aus.flatMap((a) => a.quien || []));
  const fuera = fam.filter((p) => ids.has(p.id));
  return { todos: fam.length > 0 && fuera.length === fam.length, presentes: fam.filter((p) => !ids.has(p.id)), fuera, aus, nota };
}
// Raciones de una comida concreta, sin los que no están (0 = nadie come en casa)
function racionesDe(fecha, k) {
  const c = comensales(fecha, k);
  if (c.todos) return 0;
  if (!c.fuera.length) return racionesCasa();
  const s = c.presentes.reduce((a, p) => a + (parseNum(p.come) || comeDefault(p)), 0) * (Shared.cfg().ajusteRaciones || 1);
  return Math.max(1, Math.round(s * 2) / 2);
}
// Raciones para una receta: si está en el menú de hoy, las de esa comida (sin los que no están)
function racionesPara(rid) {
  const hoy = todayStr(), m = Shared.get('menus', 'm' + mondayOf(new Date()));
  const d = m?.dias?.find((x) => x.fecha === hoy);
  for (const k of COMIDAS) if (d?.[k]?.id === rid) { const r = racionesDe(hoy, k); if (r) return r; }
  return racionesCasa();
}
const diaCorto = (f) => (f === todayStr() ? 'hoy' : f === addDays(todayStr(), 1) ? 'mañana' : new Date(f + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }));
function quienesTexto(a) {
  if (a.todos) return 'Toda la familia';
  return listaNombres((a.quien || []).map((id) => Shared.get('familia', id)?.nombre).filter(Boolean)) || 'Alguien';
}
function ausenciaTexto(a) {
  const rel = (f) => ['hoy', 'mañana'].includes(diaCorto(f));
  const cuando = a.desde === (a.hasta || a.desde) ? diaCorto(a.desde) : `${rel(a.desde) ? 'de' : 'del'} ${diaCorto(a.desde)} ${rel(a.hasta) ? 'a' : 'al'} ${diaCorto(a.hasta)}`;
  const que = a.comidas?.length === 1 ? (a.comidas[0] === 'cena' ? 'cena' : 'comida') : 'comida y cena';
  return `${quienesTexto(a)}: ${cuando} · ${que}${a.nota ? ` · ${a.nota}` : ''}`;
}
// Limpia una ausencia que llega de la pantalla, la voz o Google Home
function normAusencia(a) {
  const fam = Shared.list('familia');
  const q = Array.isArray(a.quien) ? a.quien : a.quien ? [a.quien] : [];
  const todos = a.todos === true || a.todos === 'true' || q.some((x) => /^tod[oa]s/i.test(String(x)));
  const quien = todos ? [] : [...new Set(q.map((x) => fam.find((p) => p.id === x || norm(p.nombre) === norm(x))?.id).filter(Boolean))];
  const fOk = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '');
  const desde = fOk(a.desde) ? a.desde : todayStr();
  const hasta = fOk(a.hasta) && a.hasta >= desde ? a.hasta : desde;
  let comidas = (Array.isArray(a.comidas) ? a.comidas : [a.comidas]).map((x) => (/cena/i.test(x || '') ? 'cena' : /comida|almuerzo/i.test(x || '') ? 'comida' : null)).filter(Boolean);
  comidas = comidas.length ? [...new Set(comidas)].sort() : COMIDAS.slice();
  return { quien, todos, desde, hasta, comidas, nota: String(a.nota || '').trim().slice(0, 80) };
}
function guardarAusencia(a) { return Shared.upsert('ausencias', { id: uid(), ...normAusencia(a) }); }
// «Al final sí come en casa»: se quita solo a esas personas, esos días y esas comidas (lo demás se queda como estaba)
function quitarAusencia(o) {
  const fam = Shared.list('familia').map((p) => p.id), tocadas = [];
  for (const a of ausenciasQueCoinciden(o)) {
    const A = a.todos ? fam : a.quien || [], hasta = a.hasta || a.desde, coms = a.comidas?.length ? a.comidas : COMIDAS;
    const R = o.todos ? A : A.filter((id) => o.quien.includes(id)), K = A.filter((id) => !R.includes(id));
    const ini = a.desde > o.desde ? a.desde : o.desde, fin = hasta < o.hasta ? hasta : o.hasta;
    const piezas = [];
    if (a.desde < ini) piezas.push({ quien: A, todos: a.todos, desde: a.desde, hasta: addDays(ini, -1), comidas: coms });
    if (hasta > fin) piezas.push({ quien: A, todos: a.todos, desde: addDays(fin, 1), hasta, comidas: coms });
    if (K.length) piezas.push({ quien: K, desde: ini, hasta: fin, comidas: coms });
    const resto = coms.filter((k) => !o.comidas.includes(k));
    if (R.length && resto.length) piezas.push({ quien: R, todos: a.todos && !K.length, desde: ini, hasta: fin, comidas: resto });
    Shared.remove('ausencias', a.id);
    piezas.filter((x) => x.todos || x.quien.length).forEach((x) => guardarAusencia({ ...x, nota: a.nota }));
    tocadas.push(a);
  }
  return tocadas;
}
// Las ausencias de esas personas que se cruzan con esas fechas (para «al final sí come en casa»)
function ausenciasQueCoinciden(o) {
  return Shared.list('ausencias').filter((a) => a.desde <= o.hasta && o.desde <= (a.hasta || a.desde) && (o.todos || a.todos || (a.quien || []).some((id) => o.quien.includes(id)))
    && (!o.comidas?.length || o.comidas.some((k) => (a.comidas || COMIDAS).includes(k))));
}
const diaPlural = (d) => (d === 'sábado' ? 'sábados' : d === 'domingo' ? 'domingos' : d);
const sinCocinarDe = (fecha) => (Shared.cfg().sinCocinar || []).find((x) => x.dia === DIAS_SEMANA[(new Date(fecha + 'T12:00:00').getDay() + 6) % 7].toLowerCase());
// Días en los que no se cocina: el menú pone un táper de comida casera del congelador
function sinCocinarTexto() {
  const xs = Shared.cfg().sinCocinar || [];
  if (!xs.length) return '';
  const tapers = [...new Set(inv().filter((i) => i.lugar === 'congelador' && i.casero).map((i) => i.nombre))];
  return `Días en los que no se cocina: ${xs.map((x) => `los ${diaPlural(x.dia)}${x.comidas?.length === 1 ? ` (solo la ${x.comidas[0]})` : ''}: ${x.plan}`).join('; ')}. Esos días pon en esa comida un táper de comida casera del congelador${tapers.length ? ` (hay: ${tapers.join(', ')})` : ''}, con un título como «Táper de sopa de cocido», en "descongelar" ese táper (se saca la noche antes) y "falta" vacío; si no hay táperes, algo que no haya que cocinar (sobras, ensalada, embutido).`;
}
// Para la IA del menú: quién come cada comida de esa semana
function quienComeTexto(semana) {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const f = addDays(semana, i);
    for (const k of COMIDAS) {
      const c = comensales(f, k);
      if (!c.aus.length) continue;
      const nota = c.nota ? ` (${c.nota})` : '';
      if (c.todos) out.push(`${DIAS_SEMANA[i]} ${f}, ${k}: nadie come en casa${nota}; pon null en esa ${k}`);
      else if (c.fuera.length) out.push(`${DIAS_SEMANA[i]} ${f}, ${k}: no están ${listaNombres(c.fuera.map((p) => p.nombre))}${nota}; comen ${listaNombres(c.presentes.map((p) => p.nombre))} (${fmtNum(racionesDe(f, k))} raciones)`);
    }
  }
  return out.length ? `Quién come en casa esta semana: ${out.join(' | ')}. Cuando faltan los niños, el plato puede ser más de mayores; cuando falta alguien, no pongas ese día sus platos favoritos.` : '';
}
function ausenciasSemana(semana) {
  const fin = addDays(semana, 6);
  return Shared.list('ausencias').filter((a) => a.desde <= fin && (a.hasta || a.desde) >= semana).sort((a, b) => a.desde.localeCompare(b.desde));
}
// Ventana para apuntar que alguien no come en casa
function ausenciaSheet(onSave) {
  const fam = Shared.list('familia'), hoy = todayStr(), lunes = mondayOf(new Date());
  const ninos = fam.filter((p) => parseNum(p.edad) && parseNum(p.edad) < 18);
  const rangos = [['Hoy', hoy, hoy], ['Mañana', addDays(hoy, 1), addDays(hoy, 1)], ['Esta semana', hoy, addDays(lunes, 6)], ['La semana que viene', addDays(lunes, 7), addDays(lunes, 13)]];
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card stack">
    <h3>🧳 ¿Quién no come en casa?</h3>
    ${fam.length ? `<div class="chips wrap" id="aq">${fam.map((p) => `<button class="chip" data-p="${p.id}">${esc(p.nombre)}</button>`).join('')}${ninos.length > 1 ? '<button class="chip" data-p="ninos">Los niños</button>' : ''}<button class="chip" data-p="todos">Toda la familia</button></div>`
      : '<p class="small muted" style="margin:0">Aún no habéis apuntado a la familia: lo guardo para toda la casa. <a href="#/planes/familia">Añadir a la familia</a></p>'}
    <div class="chips wrap" id="ar">${rangos.map(([l, d, h], n) => `<button class="chip ${n === 1 ? 'on' : ''}" data-d="${d}" data-h="${h}">${l}</button>`).join('')}</div>
    <div class="row"><label class="field grow"><span>Desde</span><input type="date" id="ad" value="${addDays(hoy, 1)}"></label><label class="field grow"><span>Hasta</span><input type="date" id="ah" value="${addDays(hoy, 1)}"></label></div>
    <div class="seg small-seg" id="ac"><a href="javascript:void 0" data-c="comida,cena" class="on">Comida y cena</a><a href="javascript:void 0" data-c="comida">Solo comida</a><a href="javascript:void 0" data-c="cena">Solo cena</a></div>
    <label class="field"><span>Motivo (opcional)</span><input id="an" placeholder="Con los abuelos, de viaje, campamento…"></label>
    <div class="row"><button class="btn secondary" id="ax">Cancelar</button><button class="btn grow" id="as">Guardar</button></div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  box.onclick = (e) => { if (e.target === box) close(); };
  const sel = new Set();
  $$('[data-p]', box).forEach((b) => b.onclick = () => {
    const p = b.dataset.p;
    if (p === 'todos') { const on = !sel.has('todos'); sel.clear(); if (on) sel.add('todos'); }
    else if (p === 'ninos') { sel.delete('todos'); const all = ninos.every((x) => sel.has(x.id)); ninos.forEach((x) => (all ? sel.delete(x.id) : sel.add(x.id))); }
    else { sel.delete('todos'); sel.has(p) ? sel.delete(p) : sel.add(p); }
    $$('[data-p]', box).forEach((x) => x.classList.toggle('on', x.dataset.p === 'ninos' ? ninos.length > 0 && ninos.every((n) => sel.has(n.id)) : sel.has(x.dataset.p)));
  });
  $$('[data-d]', box).forEach((b) => b.onclick = () => { $('#ad', box).value = b.dataset.d; $('#ah', box).value = b.dataset.h; $$('[data-d]', box).forEach((x) => x.classList.toggle('on', x === b)); });
  ['#ad', '#ah'].forEach((id) => ($(id, box).onchange = () => { $$('[data-d]', box).forEach((x) => x.classList.remove('on')); if ($('#ah', box).value < $('#ad', box).value) $('#ah', box).value = $('#ad', box).value; }));
  let comidas = COMIDAS.slice();
  $$('[data-c]', box).forEach((a) => a.onclick = () => { comidas = a.dataset.c.split(','); $$('[data-c]', box).forEach((x) => x.classList.toggle('on', x === a)); });
  $('#ax', box).onclick = close;
  $('#as', box).onclick = () => {
    if (fam.length && !sel.size) { toast('Elige quién no come en casa'); return; }
    const a = guardarAusencia({ quien: [...sel].filter((x) => x !== 'todos'), todos: !fam.length || sel.has('todos'), desde: $('#ad', box).value, hasta: $('#ah', box).value, comidas, nota: $('#an', box).value });
    close();
    onSave?.(a);
    avisoAusencia(a);
    App.render(true);
  };
}
// Tras apuntar una ausencia: las raciones ya cuentan con ello; si hay menú esas semanas, se puede reajustar
function avisoAusencia(a) {
  const ws = [mondayOf(new Date(a.desde + 'T12:00:00')), mondayOf(new Date((a.hasta || a.desde) + 'T12:00:00'))].filter((w, i, xs) => xs.indexOf(w) === i && w >= mondayOf(new Date()) && Shared.get('menus', 'm' + w));
  const txt = `🧳 Apuntado: ${ausenciaTexto(a)}. Las raciones del menú ya cuentan con ello.`;
  if (!ws.length || !Gemini.key()) { toast(txt, null, 6000); return; }
  toast(txt, { label: 'Reajustar el menú', fn: () => reajustarMenus(ws, 'Hay cambios en quién come en casa: adapta los platos de esos días.') }, 10000);
}
function reajustarMenus(ws, motivo) {
  for (const w of ws) {
    const m = Shared.get('menus', 'm' + w);
    Jobs.start('menu', 'Menú reajustado', { semana: w, nivel: m ? m.nivel : Shared.data.salud.nivel, extra: motivo, ajustar: !!m });
  }
  toast('Reajustando el menú… te aviso al terminar');
}

function calibrate(dir) {
  const c = Shared.cfg();
  let k = c.ajusteRaciones || 1;
  if (dir === 'up') k *= 1.1; else if (dir === 'down') k *= 0.9;
  k = Math.min(1.6, Math.max(0.6, Math.round(k * 100) / 100));
  Shared.setCfg({ ajusteRaciones: k });
  const r = racionesCasa();
  toast(dir === '0' ? '¡Perfecto! Mantengo las raciones' : `Anotado. La próxima vez calcularé ${r ? fmtNum(r) + ' raciones' : (dir === 'up' ? 'un poco más' : 'un poco menos')}`);
}

/* ---------------- Coincidencias y unidades ---------------- */
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'con', 'en', 'al', 'a', 'para', 'un', 'una', 'fresco', 'fresca', 'frescos', 'frescas', 'natural']);
function words(n) {
  return norm(n).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w)).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
}
function matchScore(a, b) {
  const wa = words(a), wb = words(b);
  if (!wa.length || !wb.length) return 0;
  const [s, l] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  return s.every((w) => l.includes(w)) ? s.length / l.length : 0;
}
function findInv(nombre, lugarPref) {
  let best = null, bs = 0;
  for (const it of inv()) {
    let sc = matchScore(nombre, it.nombre);
    if (!sc) continue;
    if (lugarPref && it.lugar === lugarPref) sc += 0.01;
    const d = daysLeft(it); if (d != null) sc += 0.001 / (d + 400); // antes lo que caduca antes
    if (sc > bs) { bs = sc; best = it; }
  }
  return best;
}
const LIQUIDOS = ['leche', 'agua', 'caldo', 'aceite', 'nata', 'vino', 'zumo', 'vinagre', 'bebida', 'cerveza', 'soja'];
const UNIDADES = {
  g: [1, 'g'], gr: [1, 'g'], gramo: [1, 'g'], gramos: [1, 'g'], kg: [1000, 'g'], kilo: [1000, 'g'], kilos: [1000, 'g'],
  ml: [1, 'ml'], cl: [10, 'ml'], dl: [100, 'ml'], l: [1000, 'ml'], litro: [1000, 'ml'], litros: [1000, 'ml'],
  cucharada: [15, 'x'], cucharadas: [15, 'x'], cda: [15, 'x'], cucharadita: [5, 'x'], cucharaditas: [5, 'x'], cdta: [5, 'x'],
  taza: [240, 'x'], tazas: [240, 'x'], vaso: [200, 'x'], vasos: [200, 'x'], chorro: [15, 'x'], chorrito: [10, 'x'], pizca: [0.5, 'x'],
  '': [1, 'ud'], ud: [1, 'ud'], uds: [1, 'ud'], unidad: [1, 'ud'], unidades: [1, 'ud'], pieza: [1, 'ud'], piezas: [1, 'ud'],
};
function toBase(q, unidad, nombre) {
  if (q == null || !isFinite(q)) return null;
  const u = norm(unidad).replace(/\.$/, '');
  const liquid = LIQUIDOS.some((l) => norm(nombre).includes(l));
  const t = UNIDADES[u];
  if (!t) return { q, base: 'u:' + u };
  let [k, base] = t;
  if (base === 'x') base = liquid ? 'ml' : 'g';
  if (base === 'g' && liquid) base = 'ml'; // 60 g de leche son 60 ml
  return { q: q * k, base };
}
function fromBase(q, base) {
  if (base === 'g') return q >= 1000 ? { cantidad: Math.round(q / 10) / 100, unidad: 'kg' } : { cantidad: Math.round(q), unidad: 'g' };
  if (base === 'ml') return q >= 1000 ? { cantidad: Math.round(q / 10) / 100, unidad: 'l' } : { cantidad: Math.round(q), unidad: 'ml' };
  if (base === 'ud') return { cantidad: Math.round(q * 10) / 10, unidad: 'ud' };
  return { cantidad: Math.round(q * 100) / 100, unidad: base.slice(2) };
}
const BASICOS = /\b(sal|pimienta|aceite|vinagre|azucar|harina|oregano|comino|pimenton|laurel|canela|perejil seco|ajo en polvo|especia|tomillo|romero|nuez moscada|curry|levadura|bicarbonato)\b/;

/* ---------------- Secciones del súper y formatos ---------------- */
const SECCIONES = [
  ['Frutas y verduras', /tomate(?! frito)|cebolla|ajo|patata|lechuga|pimiento|calabacin|zanahoria|manzana|platano|limon|naranja|fresa|espinaca|berenjena|pepino|puerro|champinon|seta|brocoli|coliflor|judia verde|perejil|cilantro|albahaca|aguacate|uva|pera|melon|sandia|kiwi|mandarina|calabaza|alcachofa|apio|lima|rucula|canonigo|hierbabuena|menta|jengibre|boniato|fruta|verdura|ensalada/],
  ['Carne', /pollo|ternera|cerdo|carne|pavo|cordero|chorizo|jamon|lomo|salchicha|bacon|beicon|costilla|solomillo|hamburguesa|morcilla|conejo|pechuga|muslo/],
  ['Pescado y marisco', /merluza|salmon|bacalao|gamba|langostino|calamar|mejillon|sardina|dorada|lubina|pescado|rape|boqueron|sepia|pulpo|almeja|atun fresco|emperador|lenguado|caballa/],
  ['Lácteos y huevos', /leche|yogur|queso|nata|mantequilla|huevo|kefir|cuajada/],
  ['Panadería', /\bpan\b|barra|baguette|pan de molde|tortilla de trigo|picos/],
  ['Congelados', /congelad|helado/],
  ['Despensa', /arroz|pasta|macarron|espagueti|fideo|garbanzo|lenteja|alubia|harina|azucar|aceite|vinagre|\bsal\b|especia|pimenton|comino|oregano|tomate frito|tomate triturado|atun|caldo|cafe|cacao|galleta|cereal|avena|miel|mermelada|conserva|bote|lata|legumbre|frutos secos|nuez|almendra|chocolate|levadura|soja|pimienta/],
];
function seccionDe(nombre) {
  const n = norm(nombre);
  for (const [s, re] of SECCIONES) if (re.test(n)) return s;
  return 'Otros';
}
function formatNeed(nombre, q, base) {
  const n = norm(nombre), N = cap(nombre);
  const up = (x, step) => Math.ceil(x / step - 1e-9) * step;
  const pl = (k, s, p) => `${k} ${k > 1 ? p : s}`;
  if (q == null) return N;
  if (base === 'ml') {
    if (/leche|caldo|bebida/.test(n)) return `${N} · ${pl(Math.max(1, Math.ceil(q / 1000)), 'brik de 1 L', 'briks de 1 L')}`;
    if (/nata/.test(n)) return `${N} · ${pl(Math.max(1, Math.ceil(q / 200)), 'brik de 200 ml', 'briks de 200 ml')}`;
    if (/aceite/.test(n)) return `${N} · 1 botella de 1 L`;
    if (/vino|vinagre|soja|cerveza/.test(n)) return `${N} · 1 botella`;
    if (/zumo/.test(n)) return `${N} · ${pl(Math.max(1, Math.ceil(q / 1000)), 'brik de 1 L', 'briks de 1 L')}`;
    return `${N} · ${q >= 1000 ? fmtNum(up(q, 500) / 1000) + ' L' : up(q, 250) + ' ml'}`;
  }
  if (base === 'g') {
    if (BASICOS.test(n) && !/harina|azucar/.test(n)) return `${N} · 1 bote`;
    if (/arroz|harina|azucar/.test(n)) return `${N} · ${pl(Math.max(1, Math.ceil(q / 1000)), 'paquete de 1 kg', 'paquetes de 1 kg')}`;
    if (/macarron|espagueti|pasta|fideo|tallarin|lenteja|garbanzo|alubia/.test(n) && !/cocid/.test(n)) return `${N} · ${pl(Math.max(1, Math.ceil(q / 500)), 'paquete de 500 g', 'paquetes de 500 g')}`;
    if (/queso rallado/.test(n)) return `${N} · 1 bolsa`;
    if (/mantequilla/.test(n)) return `${N} · 1 pastilla de 250 g`;
    if (q < 250) return `${N} · ${up(q, 50)} g`;
    if (q < 1000) return `${N} · ${up(q, 100)} g`;
    return `${N} · ${fmtNum(up(q, 250) / 1000)} kg`;
  }
  if (base === 'ud') {
    if (/huevo/.test(n)) { const k = q <= 6 ? 6 : q <= 12 ? 12 : up(q, 6); return `${N} · ${k === 6 ? 'media docena' : k === 12 ? '1 docena' : k + ' unidades'}`; }
    return `${N} · ${Math.ceil(q)}`;
  }
  if (/^u:dientes?$/.test(base) && /ajo/.test(n)) return `${N} · ${pl(Math.max(1, Math.ceil(q / 10)), 'cabeza', 'cabezas')}`;
  return `${N} · ${fmtNum(q)} ${base.slice(2)}`;
}
// Lo que hay que comprar para unas recetas, restando lo que ya hay en casa
function buildShopping(recs) {
  const needs = new Map();
  for (const x of recs) {
    const r = Store.get(x.rid); if (!r) continue;
    const f = (x.raciones || r.raciones) / r.raciones;
    const pl = Tandas.plan(r, x.raciones || r.raciones);
    for (const i of r.ingredientes) {
      if (/^agua\b/.test(norm(i.nombre))) continue;
      const b = toBase(Tandas.totalQty(i, f, pl), i.unidad, i.nombre);
      const key = words(i.nombre).join(' ') + '|' + (b ? b.base : '-');
      const cur = needs.get(key) || { nombre: i.nombre, q: null, base: b ? b.base : null };
      if (b) cur.q = (cur.q || 0) + b.q;
      needs.set(key, cur);
    }
  }
  const usaInventario = inv().length > 0;
  const out = [];
  for (const nd of needs.values()) {
    const m = findInv(nd.nombre);
    if (m) {
      const mb = toBase(m.cantidad, m.unidad, m.nombre);
      if (!mb || nd.q == null || mb.base !== nd.base) continue; // lo hay en casa: suficiente
      nd.q -= mb.q;
      if (nd.q <= 0.0001) continue;
    } else if (BASICOS.test(norm(nd.nombre)) && !usaInventario) continue; // básicos: solo si el inventario dice que faltan
    out.push({ texto: formatNeed(nd.nombre, nd.q, nd.base || 'ud'), seccion: seccionDe(nd.nombre) });
  }
  return out;
}

/* ---------------- Gemini: casa ---------------- */
const CAMBIOS_REGLAS = `Devuelve SOLO JSON: {"cambios": [{"accion": "añadir|gastar|quitar|congelar|descongelar|ajustar", "nombre": "...", "cantidad": número o null, "unidad": "g|kg|ml|l|ud|paquete|bote|...", "lugar": "nevera|congelador|despensa", "caduca": "AAAA-MM-DD o null", "casero": false, "piezas": número o null}], "resumen": "frase corta de lo que has entendido"}
Reglas:
- Si se refiere a algo que ya está en el inventario, usa exactamente ese nombre.
- "añadir": lo que se ha comprado o traído. Estima una caducidad razonable desde hoy: carne y pescado frescos 2-3 días, verdura 5-7, fruta 5-10, leche abierta 4, yogures 15, huevos 20, congelado 90 días, despensa sin fecha salvo que la digan.
- "gastar": se ha usado una parte (pon la cantidad usada) o todo (cantidad null), también «se ha acabado» o «ya no queda». Si dicen comensales, personas, raciones o dosis de algo que va a granel (en g, kg, ml o l), pon la cantidad multiplicando por su dosis (la que diga el inventario; si no: yogur 125 g, leche 250 ml, arroz 80 g, pasta 90 g, legumbres 70 g, carne o pescado 150 g).
- "quitar": se ha tirado, se ha estropeado o estaba mal apuntado.
- "congelar" / "descongelar": cambia de sitio. Si dice cuánto («he sacado 500 g de salmón»), pon esa cantidad.
- Piezas: el pescado y la carne se compran a peso pero se usan por piezas. Si cuenta piezas («media lubina», «3 de salmón», «4 croquetas», «2 pechugas»), pon "piezas" con ese número (media = 0.5) y deja "cantidad" a null; vale para "descongelar", "congelar" y "gastar". Al "añadir" pescado o carne, si se sabe cuántas piezas son (2 lubinas, 6 rodajas de salmón, una bolsa de 20 croquetas), pon también "piezas".
- "ajustar": la cantidad total que queda ahora.
- Cantidades en números (medio kilo = 0.5 kg; una docena = 12 ud).
- Comida casera («he hecho natillas, hay 6 tarrinas», «he congelado 4 tuppers de sopa», «tenemos 3 botes de lomo de orza»): "añadir" con "casero": true. "nombre" = el plato («Natillas», «Sopa de cocido», «Lomo de orza»); "cantidad" = número de envases y "unidad" = el envase que diga (tarrinas, tuppers, botes, flaneras…) o «envases» si no lo dice. "lugar": nevera salvo que diga otro sitio (el lomo de orza y las conservas caseras en aceite o manteca, despensa). Caducidad desde hoy: postres caseros (natillas, flan, arroz con leche, cuajada) 3 días; sopas, cremas, purés, guisos y salsas 3 días en la nevera y 90 en el congelador; lomo de orza y conservas caseras en aceite o manteca 60 días; mermelada casera 90. Si luego dice que se han comido envases, es "gastar" con ese número.`;
Object.assign(Gemini, {
  async inventoryChanges(input) {
    const base = `Eres el asistente de cocina de una casa en España. Hoy es ${todayStr()}.
${inventarioTexto()}
La persona cuenta qué ha cambiado en la nevera, el congelador o la despensa.`;
    if (input.b64) return this.call([{ text: base + ' Escucha el audio adjunto.\n' + CAMBIOS_REGLAS }, { inline_data: { mime_type: input.mime, data: input.b64 } }], { timeout: 90000 });
    return this.call([{ text: base + `\nDice: «${input.texto}»\n` + CAMBIOS_REGLAS }], { timeout: 60000 });
  },
  async scanInventory(fotos, prefs) {
    const prompt = `Eres un cocinero casero práctico en España. Hoy es ${todayStr()}. ${temporadaTexto()}
Te paso fotos de la nevera, el congelador y/o la despensa de una familia (cada foto va precedida de dónde es).
1) Haz el inventario de lo que ves con cantidades aproximadas y caducidad estimada en días (para frescos).
2) Di qué recetas de su recetario pueden hacer con lo que hay.
3) Propón 3 recetas NUEVAS sencillas que aprovechen sobre todo lo que caduca antes.
4) Haz una lista de la compra corta con lo que falta para esas recetas.
Preferencias: ${prefs || 'ninguna'}.
${familiaTexto()}
Recetario: ${JSON.stringify(recetarioResumen())}
Devuelve SOLO JSON:
{"inventario": [{"nombre": "...", "cantidad": número o null, "unidad": "g|kg|ml|l|ud|...", "lugar": "nevera|congelador|despensa", "caduca_dias": número o null}],
 "detectado": ["..."],
 "del_recetario": [{"id": "id del recetario", "titulo": "...", "faltan": ["..."]}],
 "ideas": [{"por_que": "frase corta", "faltan": ["..."], "receta": RECETA}],
 "compra": ["..."]}
Donde RECETA es un objeto con este formato y reglas:
${recipePrompt().replace(/^Eres[^\n]*\n/, '').replace(/Devuelve SOLO un objeto JSON[^\n]*\n/, '')}`;
    const parts = [{ text: prompt }];
    fotos.forEach((f, n) => { parts.push({ text: `Foto ${n + 1}: ${f.lugar}` }); parts.push({ inline_data: { mime_type: 'image/jpeg', data: f.b64 } }); });
    return this.call(parts, { timeout: 150000 });
  },
  async useUp() {
    const prompt = `Eres un cocinero casero práctico en España. Hoy es ${todayStr()}. ${temporadaTexto()}
${inventarioTexto()}
Prioridad: que no se tire nada. Propón recetas para gastar primero lo fresco que caduca antes (o di qué conviene congelar ya).
${Consumo.resumenIA()}
${familiaTexto()}
Recetario: ${JSON.stringify(recetarioResumen())}
Devuelve SOLO JSON:
{"congelar": ["lo que conviene congelar ya y por qué, muy corto"],
 "del_recetario": [{"id": "id del recetario", "titulo": "...", "faltan": ["..."]}],
 "ideas": [{"por_que": "qué aprovecha", "faltan": ["..."], "receta": RECETA}],
 "compra": ["..."]}
Donde RECETA es un objeto con este formato y reglas:
${recipePrompt().replace(/^Eres[^\n]*\n/, '').replace(/Devuelve SOLO un objeto JSON[^\n]*\n/, '')}`;
    return this.call([{ text: prompt }], { timeout: 120000 });
  },
  async alternatives(m, i, k, motivo) {
    const d = m.dias[i], cur = d[k];
    const prompt = `Eres nutricionista infantil y cocinero de casa en España. ${temporadaTexto()}
${familiaTexto()}
${inventarioTexto()}
Costumbres de la casa: ${Shared.cfg().patrones.join('; ') || 'ninguna'}.
Menú de la semana: ${JSON.stringify(m.dias.map((x) => ({ dia: x.dia, comida: x.comida?.titulo, cena: x.cena?.titulo })))}
Quieren cambiar la ${k} del ${d.dia} («${cur?.titulo || ''}»). Motivo: ${motivo || 'les apetece otra cosa'}.
${(() => { const c = comensales(d.fecha, k); return c.fuera.length && !c.todos ? `Ese día no están ${listaNombres(c.fuera.map((p) => p.nombre))}; comen ${listaNombres(c.presentes.map((p) => p.nombre))} (${fmtNum(racionesDe(d.fecha, k))} raciones).` : ''; })()}
Creatividad: ${creatividad()} sobre 5: ${CREATIVIDAD_IA[creatividad()]}
Propón 3 alternativas distintas entre sí, con nivel de salud parecido a ${m.nivel}/5, que encajen con el resto de la semana y aprovechen el inventario. Usa recetas del recetario si encajan (con su id). En "falta" pon lo que habría que comprar (vacío si se hace con lo que hay; sin contar sal, aceite ni especias).
Recetario: ${JSON.stringify(recetarioResumen())}
Devuelve SOLO JSON: {"opciones": [{"titulo": "...", "id": "id o null", "salud": 1-5, "gusto": 1-5, "truco": "corto", "descongelar": "lo que haya que sacar del congelador la noche antes o vacío", "falta": []}]}`;
    return this.call([{ text: prompt }], { timeout: 60000 });
  },
  async formats(items) {
    const c = Shared.cfg();
    const prompt = `Convierte esta lista de la compra en productos tal y como se venden en ${c.principal}${c.supers.length > 1 ? ` (si no lo tienen, en ${c.supers.filter((s) => s !== c.principal).join(', ')})` : ''}, en España.
Usa formatos reales (brik de 1 L, paquete de 500 g, bandeja de unos 500 g, malla de 1 kg, docena…), redondea hacia arriba, junta duplicados y quita lo que ya hay en casa según el inventario.
Lista: ${JSON.stringify(items)}
${inventarioTexto()}
Devuelve SOLO JSON: {"lista": [{"texto": "Leche entera · 1 brik de 1 L", "seccion": "Frutas y verduras|Carne|Pescado y marisco|Lácteos y huevos|Panadería|Congelados|Despensa|Otros"}]}`;
    return this.call([{ text: prompt }], { timeout: 60000 });
  },
});
// el menú semanal también tiene en cuenta inventario, costumbres, temporada y raciones
{
  const menuOrig = Gemini.menu.bind(Gemini);
  Gemini.menu = function (input) {
    const r = racionesCasa();
    const actual = input.ajustar ? Shared.get('menus', 'm' + input.semana) : null;
    const anterior = Shared.get('menus', 'm' + addDays(input.semana, -7));
    const platosAnt = anterior ? anterior.dias.flatMap((d) => [d.comida?.titulo, d.cena?.titulo]).filter(Boolean) : [];
    const enCurso = input.semana === mondayOf(new Date());
    const extra = [
      input.extra,
      temporadaTexto(),
      inventarioTexto() + ' Prioriza gastar lo fresco que caduca antes.',
      Consumo.textoMenu(input.semana),
      `Costumbres de la casa que debes respetar: ${Shared.cfg().patrones.join('; ') || 'ninguna'}.`,
      r ? `En casa se comen unas ${fmtNum(r)} raciones por comida.` : '',
      quienComeTexto(input.semana),
      sinCocinarTexto(),
      `Compran sobre todo en ${Shared.cfg().principal}.`,
      'Para cada plato añade "descongelar": lo que haya que sacar del congelador la noche anterior (o vacío).',
      platosAnt.length ? `Platos de la semana anterior (no los repitas): ${platosAnt.join(', ')}.` : '',
      enCurso && !actual ? `Hoy es ${todayStr()}: los días de esta semana anteriores a hoy ya han pasado; lo que importa es de hoy en adelante (devuelve igualmente los 7 días).` : '',
      actual ? `Menú actual: ${JSON.stringify(actual.dias.map((x) => ({ fecha: x.fecha, comida: x.comida?.titulo, cena: x.cena?.titulo })))}. Hoy es ${todayStr()}: deja igual los días anteriores a hoy y cambia de hoy en adelante solo lo necesario para aprovechar el inventario actual y adaptarse a quién come en casa.` : '',
    ].filter(Boolean).join('\n');
    return menuOrig({ ...input, extra });
  };
}
Object.assign(RUNNERS, {
  inv_texto: (i) => Gemini.inventoryChanges({ texto: i.texto }),
  inv_voz: (i) => Gemini.inventoryChanges({ b64: i.b64, mime: i.mime }),
  inv_fotos: (i) => Gemini.scanInventory(i.fotos, i.prefs),
  gastar: () => Gemini.useUp(),
});
Object.assign(JOB_OPENERS, {
  inv_texto: (j) => { ls.set('inv_cambios', j.result); Jobs.remove(j.id); go('#/inventario/cambios'); },
  inv_voz: (j) => { ls.set('inv_cambios', j.result); Jobs.remove(j.id); go('#/inventario/cambios'); },
  inv_fotos: (j) => { ls.set('inv_escaneo', { res: j.result, lugares: j.input.lugares }); Jobs.remove(j.id); go('#/inventario/escaneo'); },
  gastar: (j) => { ls.set('nevera_last', j.result); Jobs.remove(j.id); go('#/nevera'); },
});
function go(hash) { if (location.hash === hash) App.render(); else location.hash = hash; }

/* ---------------- Inventario ---------------- */
function cadBadge(it) {
  const d = daysLeft(it);
  if (d == null) return '';
  const cls = d <= 1 ? 'red' : d <= 3 ? 'amber' : 'green';
  const txt = d < 0 ? 'caducado' : d === 0 ? 'hoy' : d === 1 ? 'mañana' : d <= 14 ? `${d} días` : new Date(it.caduca + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  return `<span class="cad ${cls}">${txt}</span>`;
}
function viewInventory(v, [mode]) {
  if (mode === 'voz') { history.replaceState(null, '', '#/inventario'); v.innerHTML = ''; setTimeout(() => { App.render(); VozPop.open({ tipo: 'inventario' }); }, 0); return; } // el mismo micrófono de toda la app
  if (mode === 'fotos') return viewInvPhotos(v);
  if (mode === 'escaneo') return viewInvScan(v);
  if (mode === 'cambios') return viewInvChanges(v);
  if (mode === 'ticket') return viewTicket(v);
  if (mode === 'ticketok') return viewTicketResult(v);
  App.setTitle('Inventario', false);
  const L = inv();
  const al = Avisos.list();
  v.innerHTML = `
    <a class="btn btn-big ticket-btn" href="#/inventario/ticket">🧾 Foto del ticket de la compra</a>
    <div class="row" style="margin-top:8px"><a class="btn secondary grow" href="#/inventario/fotos">📷 Fotos</a><button class="btn secondary grow" id="casero">🏠 Casero</button><button class="btn secondary grow" id="add">+ Añadir</button></div>
    ${al.length ? `<div class="card alert-card" style="margin-top:12px"><b>⚠ Avisos</b>${al.map((a) => `<div class="row al-row"><span class="grow small">${esc(a.txt)}</span>
      <span class="al-acts">${a.tipo === 'caduca' ? `<button class="btn small secondary" data-frz="${a.it.id}">❄️ Congelar</button><button class="btn small secondary" data-use="${a.it.id}">Gastado</button>` : ''}${avisoTick(a)}</span></div>`).join('')}
      ${Gemini.key() ? '<button class="btn small" id="gastar" style="margin-top:8px">✨ ¿Qué cocino para gastarlo?</button>' : ''}</div>` : ''}
    <div class="inv-cols">${Object.entries(LUGARES).map(([k, label]) => {
      const items = L.filter((i) => i.lugar === k).sort((a, b) => (a.caduca || '9999').localeCompare(b.caduca || '9999') || a.nombre.localeCompare(b.nombre, 'es'));
      return `<section class="card inv-sec"><h3>${label} <span class="muted small">${items.length}</span></h3>
        ${items.length ? `<ul class="inv">${items.map((i) => invRow(i, k)).join('')}</ul>` : '<p class="muted small">Vacío</p>'}
      </section>`;
    }).join('')}</div>
    ${L.length && Gemini.key() ? `<div class="stack" style="margin-top:12px"><button class="btn secondary" id="gastar2">✨ Ideas para gastar lo que hay</button><button class="btn secondary" id="rework">🔄 Reajustar el menú de la semana con el inventario</button></div>` : ''}
    <p class="muted small">Consejo: mantén pulsado el icono de la app y arrastra «Contar cambios del inventario» a la pantalla de inicio para tener el micrófono a un toque.</p>`;
  $('#add', v).onclick = () => invSheet();
  $('#casero', v).onclick = () => caseroSheet();
  $$('[data-one]', v).forEach((b) => b.onclick = () => {
    const it = Shared.get('inventario', b.dataset.one), antes = { ...it };
    const ev = Consumo.registrar(it, 1, toBase(1, it.unidad, it.nombre)?.base || 'ud');
    it.cantidad = Math.max(0, (it.cantidad || 1) - 1); Shared.upsert('inventario', it); App.render(true);
    toast(`${it.nombre}: ${it.cantidad === 1 ? 'queda' : 'quedan'} ${fmtNum(it.cantidad)} ${it.unidad || ''}`.trim(), { label: 'Deshacer', fn: () => { Consumo.deshacer(ev); Shared.upsert('inventario', antes); App.render(true); } });
  });
  $$('[data-ed]', v).forEach((li) => li.onclick = (e) => { if (e.target.closest('button')) return; invSheet(Shared.get('inventario', li.dataset.ed)); });
  $$('[data-frz]', v).forEach((b) => b.onclick = () => { const it = Shared.get('inventario', b.dataset.frz); it.lugar = 'congelador'; it.caduca = addDays(todayStr(), 90); Shared.upsert('inventario', it); toast(`❄️ ${it.nombre} al congelador. Ponle la fecha en la bolsa.`); App.render(true); });
  $$('[data-thaw]', v).forEach((b) => b.onclick = () => descongelarSheet(Shared.get('inventario', b.dataset.thaw)));
  $$('[data-use]', v).forEach((b) => b.onclick = () => { const it = Shared.get('inventario', b.dataset.use); if (gastarParcial(it)) { gastarSheet(it); return; } const ev = Consumo.registrarTodo(it); Shared.remove('inventario', it.id); toast(`${it.nombre} gastado`, { label: 'Deshacer', fn: () => { Consumo.deshacer(ev); it._del = false; Shared.upsert('inventario', it); App.render(true); } }); App.render(true); });
  const gastar = () => { if (!Gemini.key()) return (location.hash = '#/ajustes'); Jobs.start('gastar', 'Ideas para gastar lo que hay', {}); toast('Pensando recetas para gastar lo que hay… te aviso'); };
  $('#gastar', v) && ($('#gastar', v).onclick = gastar);
  $('#gastar2', v) && ($('#gastar2', v).onclick = gastar);
  $('#rework', v) && ($('#rework', v).onclick = () => reworkMenu());
}
function invRow(i, k) {
  const frio = k !== 'congelador' ? `<button class="icon-btn" data-frz="${i.id}" aria-label="Congelar ${esc(i.nombre)}">❄️</button>` : `<button class="icon-btn" data-thaw="${i.id}" aria-label="Descongelar ${esc(i.nombre)}">🔥</button>`;
  const usar = `<button class="icon-btn" data-use="${i.id}" aria-label="Gastado ${esc(i.nombre)}">✓</button>`;
  const cant = (i.cantidad != null ? `<span class="muted small"> · ${fmtNum(i.cantidad)} ${esc(i.unidad || '')}</span>` : '') + (parseNum(i.piezas) > 0 ? `<span class="muted small"> · ${esc(fmtPiezas(i, parseNum(i.piezas)))}</span>` : '');
  if (!i.casero) return `<li data-ed="${i.id}"><div class="grow"><b>${esc(i.nombre)}</b>${cant}</div>${cadBadge(i)}${frio}${usar}</li>`;
  const hecho = i.hecho ? ` · hecho el ${new Date(i.hecho + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}` : '';
  return `<li data-ed="${i.id}" class="casero"><div class="grow"><b>🏠 ${esc(i.nombre)}</b>${cant}<div class="muted small">Casero${hecho}</div>
    <div class="cas-ctrl">${cadBadge(i)}<span class="grow"></span>${i.cantidad > 1 ? `<button class="icon-btn uno" data-one="${i.id}" aria-label="Gastar un envase de ${esc(i.nombre)}">−1</button>` : ''}${frio}${usar}</div></div></li>`;
}
function reworkMenu() {
  const semana = mondayOf(new Date());
  const m = Shared.get('menus', 'm' + semana);
  Jobs.start('menu', m ? 'Menú reajustado' : 'Menú de la semana', { semana, nivel: m ? m.nivel : Shared.data.salud.nivel, extra: 'Ajusta el menú al inventario actual.', ajustar: !!m });
  toast('Reajustando el menú… te aviso al terminar');
}
function invSheet(it) {
  const nuevo = !it;
  it = it ? { ...it } : { id: uid(), nombre: '', cantidad: null, unidad: '', lugar: 'nevera', caduca: '' };
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card"><h3>${nuevo ? 'Añadir al inventario' : 'Editar'}</h3>
    <label class="field"><span>Qué es</span><input id="in" value="${esc(it.nombre)}" placeholder="Espinacas, pechugas de pollo…"></label>
    <div class="row"><label class="field grow"><span>Cantidad</span><input id="iq" inputmode="decimal" value="${it.cantidad != null ? fmtNum(it.cantidad) : ''}"></label>
      <label class="field grow"><span>Unidad</span><input id="iu" list="inv-units" value="${esc(it.unidad || '')}" placeholder="g, kg, ud…"></label></div>
    <label class="field"><span>Piezas (opcional: lubinas, rodajas, croquetas…)</span><input id="ip" inputmode="decimal" value="${parseNum(it.piezas) > 0 ? fmtNum(it.piezas) : ''}" placeholder="Para sacar del congelador por piezas"></label>
    <datalist id="inv-units">${['g', 'kg', 'ml', 'l', 'ud', 'paquete', 'bote', 'lata', 'bandeja', 'bolsa', 'brik'].map((u) => `<option value="${u}">`).join('')}</datalist>
    <div class="seg small-seg">${Object.entries(LUGARES).map(([k, l]) => `<a href="javascript:void 0" data-lg="${k}" class="${it.lugar === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    <label class="field"><span>Caduca</span><input id="ic" type="date" value="${esc(it.caduca || '')}"></label>
    <div class="chips wrap">${[['+2 días', 2], ['+5 días', 5], ['+1 semana', 7], ['+1 mes', 30], ['+3 meses', 90], ['Sin fecha', 0]].map(([l, d]) => `<button class="chip" data-d="${d}">${l}</button>`).join('')}</div>
    ${!nuevo ? `<div class="ritmo-ficha">${Consumo.fichaHTML(it)}</div>` : ''}
    <div class="row" style="margin-top:8px">${!nuevo ? `<button class="btn danger" id="idel">${ICON.trash}</button>` : ''}<button class="btn secondary" id="ix">Cancelar</button><button class="btn grow" id="iok">Guardar</button></div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  box.onclick = (e) => { if (e.target === box) close(); };
  $$('[data-lg]', box).forEach((a) => a.onclick = () => { it.lugar = a.dataset.lg; $$('[data-lg]', box).forEach((x) => x.classList.toggle('on', x === a)); if (it.lugar === 'congelador' && !$('#ic', box).value) $('#ic', box).value = addDays(todayStr(), 90); });
  $$('[data-d]', box).forEach((c) => c.onclick = () => { const d = +c.dataset.d; $('#ic', box).value = d ? addDays(todayStr(), d) : ''; });
  $('#ix', box).onclick = close;
  $('#idel', box) && ($('#idel', box).onclick = () => { Shared.remove('inventario', it.id); close(); App.render(true); });
  $('#iok', box).onclick = () => {
    it.nombre = $('#in', box).value.trim(); if (!it.nombre) return toast('Escribe qué es');
    it.cantidad = parseNum($('#iq', box).value); it.unidad = $('#iu', box).value.trim(); it.caduca = $('#ic', box).value;
    const pz = parseNum($('#ip', box).value); if (pz > 0) it.piezas = pz; else delete it.piezas;
    Shared.upsert('inventario', it); close(); App.render(true);
  };
  setTimeout(() => $('#in', box).focus(), 50);
}

/* --- Comida casera (natillas, flan, lomo de orza, sopa, crema…) en envases --- */
// Caducidad estimada de lo hecho en casa, según lo que es y dónde se guarda (días desde hoy)
function caducaCasero(nombre, lugar) {
  const n = norm(nombre);
  if (lugar === 'congelador') return addDays(todayStr(), 90);
  if (/orza|confit|en aceite|en manteca|escabeche|conserva/.test(n)) return addDays(todayStr(), 60);
  if (/mermelada|compota|confitura|membrillo/.test(n)) return addDays(todayStr(), lugar === 'despensa' ? 90 : 21);
  if (/bizcocho|galleta|magdalena|pan\b|roscon|tarta|rosquilla|torrija/.test(n)) return addDays(todayStr(), lugar === 'despensa' ? 4 : 5);
  if (lugar === 'despensa') return addDays(todayStr(), 2);
  return addDays(todayStr(), 3); // natillas, flan, arroz con leche, sopas, cremas, guisos, salsas…
}
const ENVASES = ['envases', 'tarrinas', 'tuppers', 'botes', 'flaneras', 'raciones'];
function caseroSheet(pre = {}) {
  const it = { nombre: pre.nombre || '', cantidad: pre.cantidad || 4, unidad: pre.unidad || 'envases', lugar: pre.lugar || 'nevera', rid: pre.rid || null };
  let cadaMano = false; // si se toca la fecha a mano, ya no se recalcula sola
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card"><h3>🏠 Comida casera</h3>
    <label class="field"><span>¿Qué has hecho?</span><input id="cn" list="cn-recetas" value="${esc(it.nombre)}" placeholder="Natillas, flan, lomo de orza, sopa, crema…"></label>
    <datalist id="cn-recetas">${Store.list.map((r) => `<option value="${esc(r.titulo)}">`).join('')}</datalist>
    <div class="row cn-num"><span class="grow"><b>¿Cuántos envases?</b></span><button class="btn secondary" id="cmenos" aria-label="Uno menos">−</button><input id="cq" inputmode="numeric" value="${it.cantidad}" aria-label="Número de envases"><button class="btn secondary" id="cmas" aria-label="Uno más">+</button></div>
    <div class="chips wrap">${ENVASES.map((u) => `<button class="chip ${it.unidad === u ? 'on' : ''}" data-u="${u}">${u}</button>`).join('')}</div>
    <div class="seg small-seg">${Object.entries(LUGARES).map(([k, l]) => `<a href="javascript:void 0" data-lg="${k}" class="${it.lugar === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    <label class="field"><span>Se puede comer hasta</span><input id="cc" type="date"></label>
    <p class="muted small" style="margin:0" id="cnota"></p>
    <div class="row" style="margin-top:8px"><button class="btn secondary" id="cx">Cancelar</button><button class="btn grow" id="cok">Guardar en el inventario</button></div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  const fecha = () => {
    if (!cadaMano) $('#cc', box).value = caducaCasero($('#cn', box).value, it.lugar);
    const d = Math.round((new Date($('#cc', box).value + 'T12:00:00') - new Date(todayStr() + 'T12:00:00')) / 864e5);
    $('#cnota', box).textContent = $('#cc', box).value ? `Calculado para ${d === 1 ? '1 día' : `${d} días`} en ${LUGARES[it.lugar].replace(/^\S+\s/, '').toLowerCase()}. Cámbialo si hace falta.` : '';
  };
  box.onclick = (e) => { if (e.target === box) close(); };
  $('#cn', box).oninput = fecha;
  $('#cc', box).oninput = () => { cadaMano = true; $('#cnota', box).textContent = ''; };
  const num = (d) => { $('#cq', box).value = Math.max(1, (parseNum($('#cq', box).value) || 0) + d); };
  $('#cmenos', box).onclick = () => num(-1);
  $('#cmas', box).onclick = () => num(1);
  $$('[data-u]', box).forEach((c) => c.onclick = () => { it.unidad = c.dataset.u; $$('[data-u]', box).forEach((x) => x.classList.toggle('on', x === c)); });
  $$('[data-lg]', box).forEach((a) => a.onclick = () => { it.lugar = a.dataset.lg; $$('[data-lg]', box).forEach((x) => x.classList.toggle('on', x === a)); fecha(); });
  $('#cx', box).onclick = close;
  $('#cok', box).onclick = () => {
    const nombre = $('#cn', box).value.trim(); if (!nombre) { toast('Escribe qué has hecho'); return; }
    const n = parseNum($('#cq', box).value); if (!(n > 0)) { toast('Pon cuántos envases'); return; }
    const r = it.rid ? Store.get(it.rid) : Store.list.find((x) => norm(x.titulo) === norm(nombre));
    applyChange({ accion: 'añadir', nombre, cantidad: n, unidad: it.unidad, lugar: it.lugar, caduca: $('#cc', box).value || '', casero: true, rid: r?.id });
    close(); toast(`🏠 ${cap(nombre)}: ${fmtNum(n)} ${it.unidad} en ${LUGARES[it.lugar].replace(/^\S+\s/, '').toLowerCase()}`);
    if (App.route === 'inventario') App.render(true);
  };
  fecha();
  if (!it.nombre) setTimeout(() => $('#cn', box).focus(), 50);
}

/* --- Dictar cambios (micrófono) --- */
function applyChange(c) {
  const lugar = ['nevera', 'congelador', 'despensa'].includes(c.lugar) ? c.lugar : null;
  const acc = norm(c.accion);
  const it = findInv(c.nombre, acc === 'descongelar' ? 'congelador' : acc === 'congelar' ? 'nevera' : lugar);
  if (acc === 'anadir') {
    if (c.casero === true || c.casero === 'true') {
      const nuevo = Shared.upsert('inventario', { id: uid(), nombre: cap(c.nombre), cantidad: c.cantidad ?? null, unidad: c.unidad || 'envases', lugar: lugar || 'nevera', caduca: c.caduca || caducaCasero(c.nombre, lugar || 'nevera'), casero: true, hecho: todayStr(), ...(c.rid ? { rid: c.rid } : {}) });
      return { id: nuevo.id, antes: null };
    }
    const same = it && (!lugar || it.lugar === lugar) && !it.casero ? it : null;
    const b1 = same && toBase(same.cantidad, same.unidad, same.nombre), b2 = toBase(c.cantidad, c.unidad, c.nombre);
    if (same && b1 && b2 && b1.base === b2.base) {
      const antes = { ...same };
      const r = fromBase(b1.q + b2.q, b1.base); Object.assign(same, r); if (c.caduca && (!same.caduca || c.caduca < same.caduca)) same.caduca = c.caduca;
      if (parseNum(same.piezas) > 0 && parseNum(c.piezas) > 0) same.piezas = parseNum(same.piezas) + parseNum(c.piezas);
      Shared.upsert('inventario', same);
      return { id: same.id, antes };
    }
    const nuevo = Shared.upsert('inventario', { id: uid(), nombre: cap(c.nombre), cantidad: c.cantidad ?? null, unidad: c.unidad || '', lugar: lugar || 'nevera', caduca: c.caduca || '', ...(parseNum(c.piezas) > 0 ? { piezas: parseNum(c.piezas) } : {}) });
    return { id: nuevo.id, antes: null };
  }
  if (!it) return;
  // gastar por piezas («nos hemos comido 4 croquetas»): se pasa a cantidad
  if (acc === 'gastar' && parseNum(c.piezas) > 0 && c.cantidad == null) {
    const n = parseNum(c.piezas), pz = piezasDe(it), b = toBase(it.cantidad, it.unidad, it.nombre);
    if (!pz) return; // no se sabe cuántas piezas son: mejor no tocarlo
    const resto = Math.round((pz.n - n) * 100) / 100;
    if (resto <= 0) { Consumo.registrarTodo(it); Shared.remove('inventario', it.id); return; }
    if (pz.unidades) c = { ...c, cantidad: n, unidad: it.unidad };
    else if (b && b.q > 0) { c = { ...c, cantidad: (b.q * n) / pz.n, unidad: b.base }; it.piezas = resto; }
    else { Consumo.registrar(it, n, 'u:pieza'); it.piezas = resto; Shared.upsert('inventario', it); return; }
  }
  // lo gastado se apunta para aprender a qué ritmo se gasta cada cosa (lo tirado no cuenta)
  if (acc === 'gastar' && c.cantidad == null) Consumo.registrarTodo(it);
  if (acc === 'quitar' || (acc === 'gastar' && c.cantidad == null)) { Shared.remove('inventario', it.id); return; }
  if (acc === 'gastar') {
    const b1 = toBase(it.cantidad, it.unidad, it.nombre), b2 = toBase(c.cantidad, c.unidad, c.nombre);
    if (b1 && b2 && b1.base === b2.base) { Consumo.registrar(it, Math.min(b1.q, b2.q), b1.base); const left = b1.q - b2.q; if (left <= 0.0001) Shared.remove('inventario', it.id); else { Object.assign(it, fromBase(left, b1.base)); Shared.upsert('inventario', it); } }
    return;
  }
  if (acc === 'ajustar') { if (c.cantidad === 0) Shared.remove('inventario', it.id); else { it.cantidad = c.cantidad; if (c.unidad) it.unidad = c.unidad; Shared.upsert('inventario', it); } return; }
  if (acc === 'congelar' || acc === 'descongelar') return moverParte(it, c.cantidad, c.unidad, acc === 'congelar' ? 'congelador' : 'nevera', c.caduca, c.piezas, c.piezasTotal);
}

/* ---------------- Descongelar solo lo que hace falta ---------------- */
// Piezas: el pescado y la carne se compran a peso pero se sacan por piezas (media lubina, 3 de salmón, 4 croquetas)
const PESO_PIEZA = [[/lubina|dorada|trucha|besugo|lenguado|pargo/, 400], [/rodaballo/, 1000], [/caballa/, 300], [/sardina|boqueron|salmonete/, 50],
  [/salmon|merluza|bacalao|atun|emperador|rape|corvina|perca|panga|abadejo|bonito/, 200], [/croqueta/, 35], [/gamba|langostino|carabinero/, 25],
  [/pechuga/, 250], [/contramuslo|muslo/, 150], [/alita/, 60], [/hamburguesa/, 120], [/chuleta|costilla/, 200], [/filete|escalope|lomo/, 150],
  [/salchicha|longaniza/, 70], [/calamar|sepia/, 250], [/san jacobo|empanadilla|nugget/, 40], [/barra|baguette/, 250], [/pizza/, 400]];
const PIEZA_PALABRAS = [[/lubina/, 'lubina'], [/dorada/, 'dorada'], [/trucha/, 'trucha'], [/caballa/, 'caballa'], [/besugo/, 'besugo'], [/rodaballo/, 'rodaballo'], [/lenguado/, 'lenguado'],
  [/sardina/, 'sardina'], [/boqueron/, ['boquerón', 'boquerones']], [/salmonete/, 'salmonete'], [/croqueta/, 'croqueta'], [/gamba/, 'gamba'], [/langostino/, 'langostino'],
  [/pechuga/, 'pechuga'], [/contramuslo/, 'contramuslo'], [/muslo/, 'muslo'], [/alita/, 'alita'], [/hamburguesa/, 'hamburguesa'], [/chuleta/, 'chuleta'], [/filete/, 'filete'],
  [/escalope/, 'escalope'], [/salchicha/, 'salchicha'], [/calamar/, ['calamar', 'calamares']], [/sepia/, 'sepia'], [/empanadilla/, 'empanadilla'],
  [/san jacobo/, ['san jacobo', 'san jacobos']], [/nugget/, 'nugget'], [/barra|baguette/, 'barra'], [/pizza/, 'pizza']];
const pesoPieza = (it) => PESO_PIEZA.find(([re]) => re.test(norm(it.nombre || '')))?.[1] || null;
// Lo que se suele partir (pescado entero, pechugas, pizza…) va de media en media; lo demás, de una en una
const pasoPieza = (it) => (/lubina|dorada|trucha|besugo|lenguado|pargo|rodaballo|caballa|pechuga|pizza|barra|baguette|calamar|sepia|pulpo/.test(norm(it.nombre || '')) ? 0.5 : 1);
const porPiezas = (it) => parseNum(it.piezas) > 0 || !!pesoPieza(it);
// Cuántas piezas hay: las apuntadas, las unidades, o una estimación por el peso típico de cada pieza
function piezasDe(it) {
  if (parseNum(it.piezas) > 0) return { n: parseNum(it.piezas), estimado: false };
  const b = toBase(it.cantidad, it.unidad, it.nombre);
  if (b && b.q > 0 && b.base !== 'g' && b.base !== 'ml') return { n: b.q, estimado: false, unidades: true };
  const pp = pesoPieza(it) || 200, paso = pasoPieza(it); // si no se sabe, unos 200 g por pieza
  if (b && b.base === 'g' && b.q > 0) return { n: Math.max(paso, Math.round(b.q / pp / paso) * paso), estimado: true };
  return null;
}
function nombrePieza(it, n) {
  const x = PIEZA_PALABRAS.find(([re]) => re.test(norm(it.nombre || '')));
  const [sg, pl] = !x ? ['pieza', 'piezas'] : Array.isArray(x[1]) ? x[1] : [x[1], x[1] + 's'];
  return n > 1 ? pl : sg;
}
const fmtPiezas = (it, n) => `${fmtNum(Math.round(n * 100) / 100)} ${nombrePieza(it, n)}`;
const redondeaA = (x, paso) => Math.round(x / paso) * paso;

// Pasa una parte de un producto al congelador o a la nevera (por cantidad o por piezas); si no se sabe cuánto o es todo, se mueve entero
function moverParte(it, cantidad, unidad, destino, caduca, piezas, piezasTotal) {
  const antes = { ...it };
  caduca = caduca || addDays(todayStr(), destino === 'congelador' ? 90 : 2);
  const extra = { ...(destino === 'nevera' ? { descongelado: todayStr() } : {}), ...(it.casero ? { casero: true, hecho: it.hecho || '' } : {}), ...(it.rid ? { rid: it.rid } : {}) };
  const todo = () => {
    it.lugar = destino; it.caduca = caduca;
    if (destino === 'nevera') it.descongelado = todayStr(); else delete it.descongelado;
    Shared.upsert('inventario', it);
    return { antes, nuevo: null, todo: true };
  };
  const b1 = toBase(it.cantidad, it.unidad, it.nombre);
  piezas = parseNum(piezas);
  if (piezas > 0) {
    const pz = parseNum(piezasTotal) > 0 ? { n: parseNum(piezasTotal) } : piezasDe(it);
    if (pz?.unidades) return moverParte(it, piezas, it.unidad, destino, caduca); // ya va por unidades
    if (!pz) return todo();
    if (piezas >= pz.n - 1e-6) { it.piezas = pz.n; return todo(); }
    let parte = { cantidad: null, unidad: '' };
    if (b1 && (b1.base === 'g' || b1.base === 'ml') && b1.q > 0) { const q = (b1.q * piezas) / pz.n; Object.assign(it, fromBase(b1.q - q, b1.base)); parte = fromBase(q, b1.base); }
    it.piezas = Math.round((pz.n - piezas) * 100) / 100;
    Shared.upsert('inventario', it);
    const nuevo = Shared.upsert('inventario', { id: uid(), nombre: it.nombre, ...parte, piezas, lugar: destino, caduca, ...extra });
    return { antes, nuevo, todo: false };
  }
  const b2 = toBase(parseNum(cantidad), unidad || it.unidad, it.nombre);
  if (!(b1 && b2 && b1.base === b2.base && b2.q > 0 && b2.q < b1.q - 1e-6)) return todo();
  // si tenía las piezas apuntadas, se reparten según el peso
  let pzParte = null;
  if (parseNum(it.piezas) > 0) { const T = parseNum(it.piezas), resto = Math.max(0, redondeaA(((b1.q - b2.q) / b1.q) * T, pasoPieza(it))); pzParte = Math.max(0, T - resto) || null; it.piezas = resto || null; }
  Object.assign(it, fromBase(b1.q - b2.q, b1.base));
  Shared.upsert('inventario', it);
  const nuevo = Shared.upsert('inventario', { id: uid(), nombre: it.nombre, ...fromBase(b2.q, b2.base), ...(pzParte ? { piezas: pzParte } : {}), lugar: destino, caduca, ...extra });
  return { antes, nuevo, todo: false };
}
function deshacerParte(r) {
  if (!r) return;
  Shared.upsert('inventario', { ...r.antes, _del: false });
  if (r.nuevo) Shared.remove('inventario', r.nuevo.id);
}
const CONTABLES = /filete|pieza|muslo|contramuslo|hamburguesa|salchicha|pechuga|rodaja|lomo|chuleta|trozo|racion|tarrina|envase|tupper|taper/;
// Cuánto sacar: lo que pide el plato del menú que lo lleva (si es del recetario, su receta) o, si no, una comida de casa
function sugerenciaDescongelar(it, ref) {
  const b = toBase(it.cantidad, it.unidad, it.nombre);
  if (!b || !(b.q > 0)) return null;
  const entrada = ref || Avisos.descongelar().find((x) => matchScore(x.nombre, it.nombre)) || null;
  const rac = (entrada && racionesDe(entrada.fecha, entrada.k)) || racionesCasa() || 4;
  const para = entrada ? `para ${entrada.k === 'comida' ? 'la comida' : 'la cena'} de ${diaCorto(entrada.fecha)}` : 'para una comida';
  if (entrada) {
    const m = Shared.get('menus', 'm' + mondayOf(new Date(entrada.fecha + 'T12:00:00')));
    const p = m?.dias?.find((x) => x.fecha === entrada.fecha)?.[entrada.k];
    const r = p?.id && Store.get(p.id);
    const ing = r && r.ingredientes.find((x) => matchScore(x.nombre, it.nombre));
    const bi = ing && toBase(parseNum(ing.cantidad) * rac / (r.raciones || 4), ing.unidad, ing.nombre);
    if (bi && bi.base === b.base && bi.q > 0) return { q: Math.min(b.q, bi.q), base: b.base, motivo: para };
  }
  let q;
  if (b.base === 'g' || b.base === 'ml') q = Math.ceil((rac * (b.base === 'g' ? 150 : 250)) / 50) * 50;
  else q = b.base === 'ud' || CONTABLES.test(norm(it.unidad + ' ' + it.nombre)) ? Math.ceil(rac) : 1;
  return { q: Math.min(b.q, q), base: b.base, motivo: para };
}
// Cómo se cuenta un producto al descongelar: los pesos en g o ml; lo demás, en su unidad
function vistaCantidad(it) {
  const b = toBase(it.cantidad, it.unidad, it.nombre);
  if (!b || !(b.q > 0)) return null;
  const peso = b.base === 'g' || b.base === 'ml';
  const u = peso ? b.base : it.unidad || 'ud';
  const fmt = (x) => (peso && x >= 1000 ? `${fmtNum(Math.round(x / 10) / 100)} ${b.base === 'g' ? 'kg' : 'l'}` : `${fmtNum(Math.round(x * 100) / 100)} ${u}`);
  return { b, peso, u, total: b.q, paso: peso ? (b.q > 2000 ? 100 : 50) : 1, fmt };
}
/* ---------- Gastar una parte: por comensales, por dosis o por cantidad (lo que va a granel: yogur, arroz, leche…) ---------- */
// Una dosis = lo que toma una persona, si no se ha dicho otra cosa
const DOSIS = [
  [/yogur|kefir|cuajada/, 125, 'g'], [/leche|bebida de (avena|soja|almendra|arroz)/, 250, 'ml'], [/zumo/, 200, 'ml'],
  [/arroz|quinoa|cuscus/, 80, 'g'], [/pasta|macarron|espagueti|fideo|tallarin|lasana|ravioli/, 90, 'g'],
  [/lenteja|garbanzo|alubia|judion|frijol|legumbre/, 70, 'g'], [/cereal|avena|muesli|granola/, 40, 'g'],
  [/queso/, 40, 'g'], [/\bpan\b|baguette/, 60, 'g'], [/jamon|embutido|chorizo|salchichon|pavo en lonchas/, 50, 'g'],
  [/pollo|pechuga|ternera|cerdo|lomo|filete|carne|conejo|cordero|hamburguesa|salchicha/, 150, 'g'],
  [/merluza|salmon|bacalao|lubina|dorada|atun|pescado|rape|gamba|langostino|calamar|sepia|mejillon/, 150, 'g'],
  [/patata/, 200, 'g'], [/sopa|crema|caldo|gazpacho|pure/, 300, 'ml'], [/helado/, 100, 'g'], [/aceite/, 10, 'ml'],
  [/azucar/, 10, 'g'], [/cafe/, 7, 'g'], [/cacao|colacao|nesquik/, 15, 'g'],
];
function medidaGasto(it) {
  const b = toBase(it?.cantidad, it?.unidad, it?.nombre);
  if (b && b.q > 0) return { q: b.q, base: b.base, piezas: false };
  const pz = parseNum(it?.piezas);
  return pz > 0 ? { q: pz, base: 'u:pieza', piezas: true } : null;
}
function dosisDe(it, m = medidaGasto(it)) {
  if (!m) return null;
  const guardada = it.dosis || (Shared.cfg().dosis || {})[Consumo.clave(it.nombre)];
  if (guardada && guardada.u === m.base && guardada.q > 0) return guardada.q;
  if (m.base === 'g' || m.base === 'ml') {
    const d = DOSIS.find(([re, , u]) => u === m.base && re.test(norm(it.nombre)));
    return d ? d[1] : m.base === 'g' ? 100 : 200;
  }
  return 1;
}
// ¿Tiene sentido gastar solo una parte? (si hay más de una dosis)
function gastarParcial(it) { const m = medidaGasto(it); return !!m && m.q > dosisDe(it, m) * 1.05; }
function fmtGasto(it, x, base) {
  if (base === 'u:pieza') return fmtPiezas(it, x);
  if ((base === 'g' || base === 'ml') && x >= 1000) return `${fmtNum(Math.round(x / 10) / 100)} ${base === 'g' ? 'kg' : 'l'}`;
  return `${fmtNum(Math.round(x * 100) / 100)} ${base.startsWith('u:') ? base.slice(2) : base}`;
}
// Ventana: ¿cuánto habéis gastado? En vez de quitarlo entero
function gastarSheet(it, { onDone } = {}) {
  const m = medidaGasto(it);
  if (!m) return;
  const peso = m.base === 'g' || m.base === 'ml';
  let dosis = dosisDe(it, m);
  const dosis0 = dosis;
  const ahora = new Date(), comida = ahora.getHours() < 17 ? 'comida' : 'cena';
  const fam = Shared.list('familia').length, c = comensales(todayStr(), comida);
  const hoy = c.todos ? 0 : c.presentes.length || fam || 1;
  let modo = 'com', q = Math.max(1, hoy);
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card stack">
    <h3>✓ ¿Cuánto habéis gastado?</h3>
    <p class="small" style="margin:0"><b>${esc(it.nombre)}</b> · hay ${esc(fmtGasto(it, m.q, m.base))}. Se descuenta solo lo que digas.</p>
    <div class="seg small-seg" id="gmodo"><a href="javascript:void 0" data-m="com">Comensales</a><a href="javascript:void 0" data-m="dos">Dosis</a><a href="javascript:void 0" data-m="can">${peso ? 'Cantidad' : 'Unidades'}</a></div>
    <div class="cant-pick"><button class="icon-btn" id="gm" aria-label="Menos">−</button><input id="gq" type="number" inputmode="decimal" min="0"><span id="gu"></span><button class="icon-btn" id="gp" aria-label="Más">+</button></div>
    <div class="small dtot" id="gdos">1 dosis (lo de una persona) = <input id="gd" type="number" inputmode="decimal" min="0" value="${fmtNum(dosis).replace(',', '.')}"> ${esc(m.base === 'u:pieza' ? 'piezas' : m.base.startsWith('u:') ? m.base.slice(2) : m.base)}</div>
    <div class="chips wrap" id="gchips"></div>
    <p class="small" id="gr" style="margin:0"></p>
    <div class="row"><button class="btn secondary" id="gx">Cancelar</button><button class="btn grow" id="gok">Descontar</button></div>
    <button class="btn ghost" id="gtodo">Se ha acabado: quitarlo entero</button></div>`;
  document.body.appendChild(box);
  const inp = $('#gq', box), close = () => box.remove();
  const paso = () => (modo === 'can' ? (peso ? (m.q > 2000 ? 100 : 25) : m.piezas || m.base === 'ud' ? 1 : 0.25) : modo === 'dos' ? 0.5 : 1);
  const gasto = () => { const x = parseNum(inp.value) || 0; return Math.min(m.q, modo === 'can' ? x : x * dosis); };
  const unidadTxt = (x) => (modo === 'com' ? (x === 1 ? 'persona' : 'personas') : modo === 'dos' ? 'dosis' : peso ? m.base : m.base === 'u:pieza' ? 'piezas' : m.base.startsWith('u:') ? m.base.slice(2) : m.base);
  const pinta = () => {
    const x = parseNum(inp.value) || 0, g = gasto();
    $('#gu', box).textContent = unidadTxt(x);
    $('#gr', box).innerHTML = !(g > 0) ? '<span class="muted">Elige cuánto</span>'
      : g >= m.q - 1e-6 ? '<b>Se gasta todo</b> y se quita del inventario.' : `Se descuentan <b>${esc(fmtGasto(it, g, m.base))}</b> · quedan ${esc(fmtGasto(it, m.q - g, m.base))}.`;
  };
  const pintaModo = () => {
    $$('[data-m]', box).forEach((a) => a.classList.toggle('on', a.dataset.m === modo));
    $('#gdos', box).hidden = modo === 'can';
    inp.step = paso();
    const n = Math.max(fam, hoy, 4);
    const ops = modo === 'com' ? [...Array.from({ length: Math.min(n, 6) }, (_, i) => [`${i + 1}`, i + 1]), ...(hoy > 1 && hoy !== fam ? [[`Los que coméis hoy (${hoy})`, hoy]] : []), ...(fam > 1 ? [[`Toda la familia (${fam})`, fam]] : [])]
      : modo === 'dos' ? [1, 2, 3, 4].map((k) => [`${k} ${k === 1 ? 'dosis' : 'dosis'}`, k])
      : [[`1 dosis: ${fmtGasto(it, Math.min(dosis, m.q), m.base)}`, Math.min(dosis, m.q)], m.q / 2 >= paso() ? [`La mitad: ${fmtGasto(it, redondeaA(m.q / 2, paso()), m.base)}`, redondeaA(m.q / 2, paso())] : null].filter(Boolean);
    $('#gchips', box).innerHTML = ops.filter((o, i, xs) => xs.findIndex((y) => y[0] === o[0]) === i).map(([l, x]) => `<button class="chip" data-q="${x}">${esc(l)}</button>`).join('');
    $$('[data-q]', box).forEach((ch) => ch.onclick = () => { inp.value = ch.dataset.q; pinta(); });
    pinta();
  };
  $$('[data-m]', box).forEach((a) => a.onclick = () => {
    const g = gasto(); modo = a.dataset.m;
    inp.value = modo === 'can' ? fmtNum(redondeaA(g || dosis, paso())).replace(',', '.') : modo === 'dos' ? fmtNum(Math.max(0.5, Math.round((g / dosis) * 2) / 2)).replace(',', '.') : Math.max(1, Math.round(g / dosis));
    pintaModo();
  });
  $('#gm', box).onclick = () => { inp.value = Math.max(0, (parseNum(inp.value) || 0) - paso()); pinta(); };
  $('#gp', box).onclick = () => { inp.value = Math.round(((parseNum(inp.value) || 0) + paso()) * 100) / 100; pinta(); };
  inp.oninput = pinta;
  $('#gd', box).oninput = () => { const d = parseNum($('#gd', box).value); if (d > 0) { dosis = d; pinta(); } };
  inp.value = q;
  pintaModo();
  const hecho = (g) => {
    const antes = { ...it };
    const ev = Consumo.registrar(it, g, m.base);
    if (dosis !== dosis0 && dosis > 0) { // la dosis cambiada se recuerda para este producto
      it.dosis = { q: dosis, u: m.base };
      Shared.setCfg({ dosis: { ...(Shared.cfg().dosis || {}), [Consumo.clave(it.nombre)]: { q: dosis, u: m.base } } });
    }
    const todo = g >= m.q - 1e-6;
    if (todo) Shared.remove('inventario', it.id);
    else if (m.piezas) { it.piezas = Math.round((m.q - g) * 2) / 2; Shared.upsert('inventario', it); }
    else {
      const left = m.q - g;
      if (parseNum(it.piezas) > 0) it.piezas = Math.max(0.5, Math.round((parseNum(it.piezas) * left) / m.q * 2) / 2);
      Object.assign(it, m.base === 'g' || m.base === 'ml' ? fromBase(left, m.base) : { cantidad: Math.round(left * 100) / 100 });
      Shared.upsert('inventario', it);
    }
    close(); onDone?.(); App.render(true);
    toast(todo ? `${it.nombre} gastado` : `${it.nombre}: quedan ${fmtGasto(it, m.q - g, m.base)}`, { label: 'Deshacer', fn: () => { Consumo.deshacer(ev); Shared.upsert('inventario', { ...antes, _del: false }); App.render(true); } }, 8000);
  };
  $('#gok', box).onclick = () => { const g = gasto(); if (g > 0) hecho(g); else toast('Elige cuánto habéis gastado'); };
  $('#gtodo', box).onclick = () => hecho(m.q);
  $('#gx', box).onclick = close;
  box.onclick = (e) => { if (e.target === box) close(); };
}
// Ventana: ¿cuánto sacas del congelador? (por piezas o por peso)
function descongelarSheet(it, { ref = null, onDone } = {}) {
  const vc = vistaCantidad(it), pz0 = piezasDe(it);
  const hecho = (txt, r) => {
    onDone?.(r);
    App.render(true);
    toast(txt, { label: 'Deshacer', fn: () => { deshacerParte(r); App.render(true); } }, 8000);
  };
  if (!vc && !pz0) { hecho(`🧊 ${it.nombre} a la nevera para descongelar (úsalo en 1-2 días)`, moverParte(it, null, null, 'nevera')); return; } // sin cantidad: se pasa entero
  const pesoOk = !!vc?.peso, sug = sugerenciaDescongelar(it, ref);
  let T = pz0 && !pz0.unidades ? pz0.n : null; // piezas en total (las de peso)
  // por piezas si no hay cantidad, si va en bolsas o paquetes con las piezas apuntadas, o si es pescado, carne en piezas…
  let modo = !vc || (!pesoOk && T) ? 'piezas' : pesoOk && porPiezas(it) ? 'piezas' : 'peso';
  const pasoP = pasoPieza(it);
  const redondea = (x) => Math.max(vc.paso, Math.round(x / vc.paso) * vc.paso);
  const sugPiezas = () => (sug && pesoOk && T ? Math.min(T, Math.max(pasoP, Math.ceil(sug.q / (vc.total / T) / pasoP) * pasoP)) : Math.min(T || 1, 1));
  let q = modo === 'piezas' ? sugPiezas() : Math.min(vc.total, sug ? sug.q : vc.peso ? redondea(Math.min(vc.total, 500)) : 1);
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card stack">
    <h3>🧊 ¿Cuánto sacas del congelador?</h3>
    <p class="small" style="margin:0"><b>${esc(it.nombre)}</b> · hay ${esc(vc ? vc.fmt(vc.total) : '')}${T ? `${vc ? ' (' : ''}${pz0.estimado ? 'unas ' : ''}${esc(fmtPiezas(it, T))}${vc ? ')' : ''}` : ''} en el congelador. Saca solo lo que vayas a usar.</p>
    ${pesoOk ? `<div class="seg small-seg" id="dmodo"><a href="javascript:void 0" data-m="piezas">Por piezas</a><a href="javascript:void 0" data-m="peso">Por peso</a></div>` : ''}
    <div class="cant-pick"><button class="icon-btn" id="dm" aria-label="Menos">−</button><input id="dq" type="number" inputmode="decimal" min="0"><span id="du"></span><button class="icon-btn" id="dp" aria-label="Más">+</button></div>
    <div class="small dtot" id="dtot">En total hay <input id="dt" type="number" inputmode="decimal" min="0" step="${pasoP}" value="${T ?? ''}"> <span id="dtu"></span><span class="muted" id="dte">${pz0?.estimado ? ' (calculado por el peso: cámbialo si no es así)' : ''}</span></div>
    <div class="chips wrap" id="dchips"></div>
    <p class="small muted" id="dr" style="margin:0"></p>
    <div class="row"><button class="btn secondary" id="dx">Cancelar</button><button class="btn grow" id="dok">🧊 Descongelar</button></div></div>`;
  document.body.appendChild(box);
  const inp = $('#dq', box), tot = $('#dt', box), close = () => box.remove();
  const paso = () => (modo === 'piezas' ? pasoP : vc.paso);
  const fmtQ = (x) => (modo === 'piezas' ? fmtPiezas(it, x) : vc.fmt(x));
  const total = () => (modo === 'piezas' ? T : vc.total);
  const pintaModo = () => {
    $$('[data-m]', box).forEach((a) => a.classList.toggle('on', a.dataset.m === modo));
    $('#dtot', box).hidden = modo !== 'piezas';
    inp.step = paso();
    const tt = total();
    const opciones = [
      modo === 'piezas' ? (sug && pesoOk && T && sugPiezas() < T ? [`${cap(sug.motivo)}: ${fmtPiezas(it, sugPiezas())}`, sugPiezas()] : null) : sug && sug.q < vc.total ? [`${cap(sug.motivo)}: ${vc.fmt(sug.q)}`, sug.q] : null,
      tt && tt / 2 >= paso() ? [`La mitad: ${fmtQ(Math.max(paso(), redondeaA(tt / 2, paso())))}`, Math.max(paso(), redondeaA(tt / 2, paso()))] : null,
      tt ? [`Todo: ${fmtQ(tt)}`, tt] : null,
    ].filter((o, i, xs) => o && xs.findIndex((y) => y && y[1] === o[1]) === i);
    $('#dchips', box).innerHTML = opciones.map(([l, x]) => `<button class="chip" data-q="${x}">${esc(l)}</button>`).join('');
    $$('[data-q]', box).forEach((c) => c.onclick = () => { inp.value = c.dataset.q; pinta(); });
    pinta();
  };
  const pinta = () => {
    T = parseNum(tot.value) > 0 ? parseNum(tot.value) : T && !tot.value ? null : T;
    $('#du', box).textContent = modo === 'piezas' ? nombrePieza(it, parseNum(inp.value) || 2) : vc.u;
    $('#dtu', box).textContent = nombrePieza(it, 2);
    const tt = total();
    q = Math.max(0, parseNum(inp.value) || 0);
    if (tt) q = Math.min(tt, q);
    let txt;
    if (modo === 'piezas' && !T) txt = '¿Cuántas piezas hay en total? Así sé cuánto queda.';
    else if (!q) txt = 'Elige cuánto sacas';
    else if (q >= tt) txt = 'Se descongela todo.';
    else if (modo === 'piezas') txt = `${pesoOk ? `Son unos ${vc.fmt((vc.total * q) / T)}. ` : ''}Quedarán ${fmtPiezas(it, T - q)}${pesoOk ? ` (${vc.fmt(vc.total - (vc.total * q) / T)})` : ''} en el congelador.`;
    else txt = `Quedarán ${vc.fmt(vc.total - q)} en el congelador.`;
    $('#dr', box).textContent = txt;
    $$('[data-q]', box).forEach((c) => c.classList.toggle('on', +c.dataset.q === q));
    $('#dok', box).disabled = !q || (modo === 'piezas' && !T);
  };
  $$('[data-m]', box).forEach((a) => a.onclick = () => {
    if (a.dataset.m === modo) return;
    const v0 = parseNum(inp.value) || 0;
    modo = a.dataset.m;
    // se traduce lo elegido de piezas a gramos y al revés
    inp.value = modo === 'peso' ? (T ? redondea((vc.total * v0) / T) : redondea(Math.min(vc.total, 500))) : T ? Math.min(T, Math.max(pasoP, Math.ceil(v0 / (vc.total / T) / pasoP) * pasoP)) : 1;
    pintaModo();
  });
  $('#dm', box).onclick = () => { inp.value = Math.max(0, Math.round(((parseNum(inp.value) || 0) - paso()) * 100) / 100); pinta(); };
  $('#dp', box).onclick = () => { const tt = total(); inp.value = Math.round(((parseNum(inp.value) || 0) + paso()) * 100) / 100; if (tt) inp.value = Math.min(tt, +inp.value); pinta(); };
  inp.oninput = pinta;
  tot.oninput = () => { $('#dte', box).textContent = ''; pintaModo(); };
  box.onclick = (e) => { if (e.target === box) close(); };
  $('#dx', box).onclick = close;
  $('#dok', box).onclick = () => {
    pinta(); if (!q) return;
    close();
    if (modo === 'piezas') {
      const r = moverParte(it, null, null, 'nevera', null, q, T);
      hecho(r.todo ? `🧊 ${it.nombre} a la nevera para descongelar (úsalo en 1-2 días)` : `🧊 ${fmtPiezas(it, q)} de ${it.nombre}${pesoOk ? ` (unos ${vc.fmt((vc.total * q) / T)})` : ''} a la nevera; quedan ${fmtPiezas(it, T - q)} en el congelador`, r);
    } else {
      const r = moverParte(it, q, vc.u, 'nevera');
      hecho(r.todo ? `🧊 ${it.nombre} a la nevera para descongelar (úsalo en 1-2 días)` : `🧊 ${vc.fmt(q)} de ${it.nombre} a la nevera; quedan ${vc.fmt(vc.total - q)} en el congelador`, r);
    }
  };
  inp.value = q;
  pintaModo();
}
// En las listas de cambios (voz, Google Home…): cuánto se saca de cada cosa que se descongela, por piezas o por peso
function cantidadDescongelarHTML(c, key) {
  if (norm(c.accion) !== 'descongelar') return '';
  const it = findInv(c.nombre, 'congelador');
  if (!it || it.lugar !== 'congelador') return '';
  const vc = vistaCantidad(it), pz = piezasDe(it);
  if (!vc && !pz) return '';
  const pesoOk = !!vc?.peso, T = pz && !pz.unidades ? pz.n : null, pasoP = pasoPieza(it);
  const dichoPz = parseNum(c.piezas) > 0 ? parseNum(c.piezas) : null;
  const dicho = c.cantidad != null && vc && toBase(parseNum(c.cantidad), c.unidad || it.unidad, it.nombre);
  const sug = sugerenciaDescongelar(it);
  const modo = !vc || (!pesoOk && T) ? 'piezas' : !pesoOk ? 'peso' : dichoPz ? 'piezas' : dicho && dicho.base === vc.b.base ? 'peso' : porPiezas(it) ? 'piezas' : 'peso';
  let valor;
  if (modo === 'piezas') valor = dichoPz || (sug && pesoOk && T ? Math.min(T, Math.max(pasoP, Math.ceil(sug.q / (vc.total / T) / pasoP) * pasoP)) : 1);
  else valor = dicho && dicho.base === vc.b.base ? Math.min(vc.total, dicho.q) : !pesoOk && dichoPz ? dichoPz : sug?.q || vc.total;
  if (vc && !vc.peso) valor = Math.round(valor * 100) / 100;
  return `<div class="cq small" data-tg="${pesoOk ? vc.total : ''}" data-paso="${pasoP}" data-pasog="${vc?.paso || 1}">
    <span>¿Cuánto sacas?</span><input type="number" inputmode="decimal" min="0" step="${modo === 'piezas' ? pasoP : vc.paso}" data-cq="${key}" data-u="${esc(vc ? vc.u : '')}" value="${valor}">
    ${pesoOk ? `<select data-cqu="${key}"><option value="piezas"${modo === 'piezas' ? ' selected' : ''}>${esc(nombrePieza(it, 2))}</option><option value="peso"${modo === 'peso' ? ' selected' : ''}>${esc(vc.u)}</option></select>` : `<span>${esc(modo === 'piezas' ? nombrePieza(it, 2) : vc.u)}</span>`}
    <span class="cq-tot"${modo === 'piezas' ? '' : ' hidden'}>de <input type="number" inputmode="decimal" min="0" step="${pasoP}" data-cqt="${key}" value="${T ?? ''}"> en total</span>
    ${vc ? `<span class="cq-pes"${modo === 'peso' ? '' : ' hidden'}>de ${esc(vc.fmt(vc.total))}</span>` : ''}</div>`;
}
// Al cambiar piezas ↔ gramos en una tarjeta, se traduce la cantidad
document.addEventListener('change', (e) => {
  const s = e.target.closest('[data-cqu]'); if (!s) return;
  const box = s.closest('.cq'), key = s.dataset.cqu, q = $(`[data-cq="${key}"]`, box), t = $(`[data-cqt="${key}"]`, box);
  const tg = parseNum(box.dataset.tg), T = parseNum(t?.value), v = parseNum(q.value) || 0, pasoP = +box.dataset.paso, pasoG = +box.dataset.pasog;
  if (s.value === 'peso') { q.value = T > 0 && tg ? Math.max(pasoG, Math.round((tg * v) / T / pasoG) * pasoG) : Math.min(tg || 500, 500); q.step = pasoG; }
  else { q.value = T > 0 && tg ? Math.min(T, Math.max(pasoP, Math.ceil(v / (tg / T) / pasoP) * pasoP)) : 1; q.step = pasoP; }
  $('.cq-tot', box).hidden = s.value !== 'piezas';
  const pes = $('.cq-pes', box); if (pes) pes.hidden = s.value !== 'peso';
});
function leerCantidades(root, cambios, key = (k) => k) {
  cambios.forEach((c, k) => {
    const i = $(`[data-cq="${key(k)}"]`, root); if (!i) return;
    const q = parseNum(i.value); if (!(q > 0)) return;
    const s = $(`[data-cqu="${key(k)}"]`, root), t = $(`[data-cqt="${key(k)}"]`, root);
    const enPiezas = s ? s.value === 'piezas' : !!t && !t.closest('.cq-tot').hidden;
    if (enPiezas) { c.piezas = q; c.piezasTotal = parseNum(t?.value) || null; c.cantidad = null; }
    else { c.cantidad = q; c.unidad = i.dataset.u; c.piezas = null; }
  });
}
// Lista de cambios del inventario para revisar antes de aplicarlos (data-c = clave de cada casilla)
const INV_ICO = { 'añadir': '＋', gastar: '－', quitar: '✕', congelar: '❄️', descongelar: '🔥', ajustar: '✎' };
function cambiosHTML(cambios, key = (k) => k) {
  const fecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '') ? new Date(f + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) : f;
  return `<ul class="cambios">${cambios.map((c, k) => {
    const a = norm(c.accion), extra = [c.lugar, c.caduca && 'caduca el ' + fecha(c.caduca)].filter(Boolean).join(' · ');
    return `<li class="${a === 'anadir' ? 'add' : ['quitar', 'gastar'].includes(a) ? 'del' : 'mod'}"><label><input type="checkbox" data-c="${key(k)}" checked><i>${INV_ICO[c.accion] || '•'}</i>
      <span>${esc(cap(c.accion))}: <b>${c.casero === true || c.casero === 'true' ? '🏠 ' : ''}${esc(c.nombre)}</b>${c.cantidad != null ? ` ${esc(fmtNum(c.cantidad))} ${esc(c.unidad || '')}` : ''}${parseNum(c.piezas) > 0 && c.cantidad == null ? ` ${esc(fmtPiezas(c, parseNum(c.piezas)))}` : ''}${extra ? ` <small>(${esc(extra)})</small>` : ''}</span></label>${cantidadDescongelarHTML(c, key(k))}</li>`;
  }).join('')}</ul>`;
}
function viewInvChanges(v) {
  App.setTitle('Cambios', true);
  const res = ls.get('inv_cambios');
  if (!res) { location.hash = '#/inventario'; return; }
  const cambios = res.cambios || [];
  v.innerHTML = `<div class="card">${res.resumen ? `<p class="small" style="margin-top:0">${esc(res.resumen)}</p>` : ''}
    ${cambios.length ? cambiosHTML(cambios) : '<p class="muted">No he entendido ningún cambio. Prueba otra vez.</p>'}
  </div>
  <div class="row" style="margin-top:12px"><a class="btn secondary" href="#/inventario/voz">Volver a dictar</a><button class="btn grow" id="ok" ${cambios.length ? '' : 'disabled'}>Aplicar cambios</button></div>
  <div id="after"></div>`;
  $('#ok', v).onclick = () => {
    leerCantidades(v, cambios);
    const sel = $$('[data-c]', v).filter((c) => c.checked).map((c) => cambios[+c.dataset.c]);
    sel.forEach(applyChange);
    ls.del('inv_cambios');
    const m = Shared.get('menus', 'm' + mondayOf(new Date()));
    v.innerHTML = `<div class="card center stack"><p style="margin:0">✓ Inventario actualizado (${sel.length} cambios).</p>
      ${m && Gemini.key() ? '<button class="btn" id="rw">🔄 Reajustar el menú de la semana</button>' : ''}
      <a class="btn secondary" href="#/inventario">Ver inventario</a></div>`;
    $('#rw', v) && ($('#rw', v).onclick = () => { reworkMenu(); location.hash = '#/planes/menu'; });
  };
}

/* --- Fotos de nevera, congelador y despensa --- */
function viewInvPhotos(v) {
  App.setTitle('Fotos del inventario', true);
  const running = Jobs.list.find((j) => j.tipo === 'inv_fotos' && j.estado === 'trabajando');
  if (running) { v.innerHTML = '<div class="center" style="padding:40px 10px"><div class="spinner"></div><p>Mirando las fotos…</p><p class="small">Puedes usar otra parte de la app; te aviso al terminar.</p></div>'; return; }
  const fotos = [];
  v.innerHTML = `<p class="small">Haz varias fotos de cada sitio (abre bien la puerta y los cajones). La IA hará el inventario, te dirá qué puedes cocinar y qué falta.</p>
    ${Object.entries(LUGARES).map(([k, l]) => `<div class="card" style="margin-bottom:10px"><b>${l}</b>
      <div class="photos" id="ph-${k}" style="margin-top:8px"><label class="ph add">${ICON.cam}<input type="file" accept="image/*" capture="environment" hidden data-cam="${k}"></label>
      <label class="ph add" style="font-size:12px;text-align:center">Galería<input type="file" accept="image/*" multiple hidden data-gal="${k}"></label></div></div>`).join('')}
    <input id="pref" placeholder="Para cuántos, algo rápido, sin horno… (opcional)">
    <button class="btn btn-big" id="go" disabled style="width:100%;margin-top:10px">✨ Hacer inventario e ideas</button>
    ${!Gemini.key() ? '<p class="muted small">Necesita la clave de Gemini (Ajustes).</p>' : ''}`;
  const add = async (files, lugar) => {
    for (const f of files) {
      if (fotos.length >= 9) { toast('Máximo 9 fotos'); break; }
      try { const blob = await resizeImage(f, 1280, 0.8); fotos.push({ lugar, b64: await blobToBase64(blob) }); $('#ph-' + lugar, v).insertAdjacentHTML('afterbegin', `<div class="ph" style="background-image:url('${URL.createObjectURL(blob)}')"></div>`); } catch (e) { toast(e.message); }
    }
    $('#go', v).disabled = !fotos.length;
  };
  $$('[data-cam]', v).forEach((i) => i.onchange = (e) => add(e.target.files, i.dataset.cam));
  $$('[data-gal]', v).forEach((i) => i.onchange = (e) => add(e.target.files, i.dataset.gal));
  $('#go', v).onclick = () => {
    if (!Gemini.key()) return (location.hash = '#/ajustes');
    runJobInView(v, 'inv_fotos', 'Inventario por fotos', { fotos: fotos.slice(), lugares: [...new Set(fotos.map((f) => f.lugar))], prefs: $('#pref', v).value.trim() }, 'Mirando las fotos…');
  };
}
function viewInvScan(v) {
  App.setTitle('Lo que hay en casa', true);
  const saved = ls.get('inv_escaneo');
  if (!saved) { location.hash = '#/inventario'; return; }
  const { res, lugares } = saved;
  const items = (res.inventario || []).map((x) => ({ ...x, lugar: ['nevera', 'congelador', 'despensa'].includes(x.lugar) ? x.lugar : 'nevera' }));
  v.innerHTML = `<div class="card"><b>He encontrado ${items.length} cosas</b>
    <ul class="inv" style="margin-top:8px">${items.map((x, n) => `<li><label class="row grow" style="gap:10px"><input type="checkbox" data-i="${n}" checked><span class="grow">${esc(cap(x.nombre))}${x.cantidad != null ? ` <span class="muted small">· ${fmtNum(x.cantidad)} ${esc(x.unidad || '')}</span>` : ''}</span><span class="muted small">${LUGARES[x.lugar]}</span></label></li>`).join('')}</ul>
    <label class="row small" style="gap:8px;margin-top:8px"><input type="checkbox" id="repl" checked> Sustituir lo que tenía apuntado en ${lugares.map((l) => LUGARES[l]).join(', ')}</label>
    <button class="btn" id="save" style="width:100%;margin-top:10px">Guardar en el inventario</button></div>
    <div id="ideas"></div>`;
  $('#save', v).onclick = () => {
    if ($('#repl', v).checked) inv().filter((i) => lugares.includes(i.lugar)).forEach((i) => { i._del = true; i.mod = nowISO(); });
    $$('[data-i]', v).filter((c) => c.checked).forEach((c) => {
      const x = items[+c.dataset.i];
      Shared.data.inventario.push({ id: uid(), nombre: cap(x.nombre), cantidad: x.cantidad ?? null, unidad: x.unidad || '', lugar: x.lugar, caduca: x.caduca_dias != null ? addDays(todayStr(), Math.max(0, Math.round(x.caduca_dias))) : (x.lugar === 'congelador' ? addDays(todayStr(), 90) : ''), mod: nowISO() });
    });
    Shared.touch();
    toast('Inventario guardado', { label: 'Ver', fn: () => (location.hash = '#/inventario') });
    $('#save', v).disabled = true; $('#save', v).textContent = '✓ Guardado';
  };
  fridgeResult($('#ideas', v), res);
}

/* --- Descontar ingredientes al terminar de cocinar --- */
function consumeRecipe(r, factor) {
  const rows = [];
  const pl = Tandas.plan(r, r.raciones * factor);
  for (const i of r.ingredientes) {
    const it = findInv(i.nombre); if (!it) continue;
    const b1 = toBase(it.cantidad, it.unidad, it.nombre), b2 = toBase(Tandas.totalQty(i, factor, pl), i.unidad, i.nombre);
    if (b1 && b2 && b1.base === b2.base) { const left = b1.q - b2.q; rows.push({ it, gasto: { q: Math.min(b1.q, b2.q), base: b1.base }, left: left > 0.0001 ? fromBase(left, b1.base) : null, txt: left > 0.0001 ? `quedan ${fmtNum(fromBase(left, b1.base).cantidad)} ${fromBase(left, b1.base).unidad}` : 'se acaba' }); }
    else rows.push({ it, left: 'keep', txt: '¿se ha acabado?', ask: true });
  }
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card"><h3>Descontar del inventario</h3>
    ${rows.length ? `<ul class="inv">${rows.map((x, n) => `<li><label class="row grow" style="gap:10px"><input type="checkbox" data-r="${n}" ${x.ask ? '' : 'checked'}><span class="grow"><b>${esc(x.it.nombre)}</b> <span class="muted small">· ${esc(x.txt)}</span></span></label></li>`).join('')}</ul>` : '<p class="muted">Ningún ingrediente de esta receta está en el inventario.</p>'}
    <div class="row"><button class="btn secondary" id="cx">Cancelar</button>${rows.length ? '<button class="btn grow" id="cok">Descontar</button>' : ''}</div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  box.onclick = (e) => { if (e.target === box) close(); };
  $('#cx', box).onclick = close;
  $('#cok', box) && ($('#cok', box).onclick = () => {
    $$('[data-r]', box).filter((c) => c.checked).forEach((c) => {
      const x = rows[+c.dataset.r];
      if (x.gasto && x.left) Consumo.registrar(x.it, x.gasto.q, x.gasto.base); else Consumo.registrarTodo(x.it);
      if (x.left && x.left !== 'keep') { Object.assign(x.it, x.left); Shared.upsert('inventario', x.it); } else Shared.remove('inventario', x.it.id);
    });
    close(); toast('Inventario actualizado');
  });
}

/* ---------------- Avisos (caducidad y descongelar) ---------------- */
const Avisos = {
  _t: null,
  descongelar() {
    const out = [];
    for (const m of Shared.list('menus')) for (const d of m.dias || []) for (const k of ['comida', 'cena']) {
      const c = d[k];
      if (c && c.descongelar && d.fecha >= todayStr()) out.push({ fecha: d.fecha, nombre: c.descongelar, plato: c.titulo, k });
    }
    return out;
  },
  // Cada aviso tiene una clave fija: si se marca como hecho (✓) no vuelve a salir, tampoco en el otro móvil
  keyCad: (it) => `c|${it.id}|${it.caduca || ''}`,
  keyDes: (x) => `d|${x.fecha}|${x.k}|${norm(x.nombre)}`,
  hechos() { return new Set(Shared.list('avisos').map((x) => x.id)); },
  marcar(key) { Shared.upsert('avisos', { id: key, fecha: todayStr() }); },
  desmarcar(key) { Shared.remove('avisos', key); },
  podar() {
    if (ls.get('avisos_poda') === todayStr()) return;
    ls.set('avisos_poda', todayStr());
    const lim = addDays(todayStr(), -30);
    Shared.list('avisos').filter((x) => (x.fecha || '') < lim).forEach((x) => Shared.remove('avisos', x.id));
  },
  list() {
    const out = [], hechos = this.hechos();
    for (const it of inv()) {
      const d = daysLeft(it);
      if (d == null || it.lugar === 'congelador') continue;
      if (d <= 1) out.push({ tipo: 'caduca', it, key: this.keyCad(it), txt: `${it.nombre}: ${d < 0 ? 'caducado' : d === 0 ? 'caduca hoy' : 'caduca mañana'} → gástalo o congélalo` });
    }
    const man = addDays(todayStr(), 1);
    for (const x of this.descongelar()) {
      if (x.fecha === man) out.push({ tipo: 'descongelar', key: this.keyDes(x), txt: `❄️ Saca hoy del congelador: ${x.nombre} (para ${x.k === 'comida' ? 'la comida' : 'la cena'} de mañana: ${x.plato})` });
      else if (x.fecha === todayStr() && x.k === 'cena') out.push({ tipo: 'descongelar', key: this.keyDes(x), txt: `❄️ Para la cena de hoy: ${x.nombre} (${x.plato}). Si sigue congelado, sácalo ya.` });
    }
    return out.filter((a) => !hechos.has(a.key));
  },
  soon() { clearTimeout(this._t); this._t = setTimeout(() => this.snapshot(), 1000); },
  async snapshot() {
    try {
      const hechos = this.hechos();
      const data = { items: inv().filter((i) => !hechos.has(this.keyCad(i))).map((i) => ({ nombre: i.nombre, caduca: i.caduca, lugar: i.lugar })), descongelar: this.descongelar().filter((x) => !hechos.has(this.keyDes(x))) };
      if (ModoNinos.activo()) { data.items = []; data.descongelar = []; } // ni avisos en segundo plano
      const c = await caches.open('rcdata');
      await c.put('alertas.json', new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }));
    } catch {}
    this.badge();
  },
  badge() {
    const b = document.getElementById('inv-count'); if (!b) return;
    const n = this.list().length;
    b.hidden = !n; b.textContent = n;
  },
  check() {
    this.podar();
    this.badge();
    if (ModoNinos.activo()) return; // al móvil de los niños no le llegan los avisos de la cocina
    const al = this.list(); if (!al.length) return;
    const key = todayStr() + '|' + al.map((a) => a.txt).join('|');
    if (ls.get('avisos_ultimo') === key) return;
    ls.set('avisos_ultimo', key);
    notify('Recetario: avisos de hoy', al.map((a) => a.txt).join(' · '));
  },
  async enable() {
    if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch {} }
    await this.registerSync();
    App.render(true);
  },
  async registerSync() {
    try {
      const reg = await navigator.serviceWorker?.ready;
      if (reg && 'periodicSync' in reg) {
        const p = await navigator.permissions.query({ name: 'periodic-background-sync' });
        if (p.state === 'granted') { await reg.periodicSync.register('avisos', { minInterval: 6 * 3600e3 }); return true; }
      }
    } catch {}
    return false;
  },
};
const avisoTick = (a) => `<button class="tick-btn" data-aviso="${esc(a.key)}" aria-label="Hecho: ${esc(a.txt)}" title="Marcar como hecho">✓</button>`;
function avisosHTML() {
  const al = Avisos.list();
  if (!al.length) return '';
  return `<div class="card alert-card home-alert"><div class="row al-head"><b class="grow">⚠ Para hoy</b><a class="small" href="#/inventario">Inventario ›</a></div>
    ${al.slice(0, 5).map((a) => `<div class="row al-row"><span class="grow small">${esc(a.txt)}</span>${avisoTick(a)}</div>`).join('')}
    ${al.length > 5 ? `<a class="small muted" href="#/inventario">y ${al.length - 5} más…</a>` : ''}</div>`;
}
// ✓ en un aviso: queda hecho y desaparece (con deshacer)
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-aviso]'); if (!b) return;
  e.preventDefault();
  const key = b.dataset.aviso;
  if (key.startsWith('d|')) {
    const x = Avisos.descongelar().find((y) => Avisos.keyDes(y) === key);
    const it = x && findInv(x.nombre, 'congelador');
    if (it && it.lugar === 'congelador') { descongelarSheet(it, { ref: x, onDone: () => Avisos.marcar(key) }); return; }
  }
  Avisos.marcar(key);
  b.closest('.al-row')?.classList.add('hecho');
  setTimeout(() => App.render(true), 250);
  toast('✓ Hecho', { label: 'Deshacer', fn: () => { Avisos.desmarcar(key); App.render(true); } });
});

/* ---------------- Lista de la compra ---------------- */
function addToShopping(recs, origen) {
  const have = new Set(Shared.list('compra').filter((c) => !c.hecho && !c.enviado).map((c) => norm(c.texto)));
  let n = 0;
  for (const it of buildShopping(recs)) {
    if (have.has(norm(it.texto))) continue;
    Shared.data.compra.push({ id: uid(), texto: it.texto, seccion: it.seccion, hecho: false, origen, mod: nowISO() }); n++;
  }
  Shared.touch();
  return n;
}
function addTextsToShopping(list, origen) {
  const have = new Set(Shared.list('compra').filter((c) => !c.hecho && !c.enviado).map((c) => norm(c.texto)));
  let n = 0;
  for (const t of list) { if (!t || have.has(norm(t))) continue; Shared.data.compra.push({ id: uid(), texto: cap(t), seccion: seccionDe(t), hecho: false, origen, mod: nowISO() }); n++; }
  Shared.touch(); return n;
}
const Keep = {
  async send(items) {
    const nota = Shared.cfg().keepNota || 'compra casa';
    const txt = items.map((c) => c.texto).join('\n');
    let ok = false;
    try { await Promise.race([navigator.clipboard.writeText(txt), new Promise((_, r) => setTimeout(r, 1500))]); ok = true; } catch {}
    if (!ok) { const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); try { ok = document.execCommand('copy'); } catch {} ta.remove(); }
    items.forEach((c) => { c.enviado = true; c.mod = nowISO(); }); Shared.touch();
    App.render(true);
    toast(ok ? `Copiado ✓. En Keep abre «${nota}», toca en añadir elemento y pega: cada línea será un elemento.` : 'No he podido copiar: usa «Compartir como nota nueva».', null, 14000);
    if (/Android/i.test(navigator.userAgent)) location.href = 'intent://keep.google.com/#Intent;scheme=https;package=com.google.android.keep;S.browser_fallback_url=' + encodeURIComponent('https://keep.google.com/') + ';end';
    else window.open('https://keep.google.com/', '_blank', 'noopener');
  },
  async shareNew(items) {
    const nota = Shared.cfg().keepNota || 'compra casa';
    try {
      await navigator.share({ title: nota, text: items.map((c) => c.texto).join('\n') });
      items.forEach((c) => { c.enviado = true; c.mod = nowISO(); }); Shared.touch(); App.render(true);
    } catch (e) { if (e.name !== 'AbortError') toast('Este móvil no deja compartir desde aquí'); }
  },
};
/* ---------- Traer los cambios de Keep (Keep → ⋮ → Enviar → Recetario, o pegando la lista) ---------- */
const KEEP_SI = /^(?:[-*•]\s*)?(?:☑|☒|✅|✓|✔️?|\[[xX✓]\])\s*/, KEEP_NO = /^(?:[-*•]\s*)?(?:☐|□|▢|◻|⬜|\[\s?\])\s*/;
function leerListaKeep(texto) {
  const nota = norm(Shared.cfg().keepNota || 'compra casa');
  return String(texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    if (KEEP_SI.test(l)) return { texto: l.replace(KEEP_SI, '').trim(), marcado: true };
    if (KEEP_NO.test(l)) return { texto: l.replace(KEEP_NO, '').trim(), marcado: false };
    return { texto: l.replace(/^[-*•]\s+/, '').trim(), marcado: false };
  }).filter((x) => x.texto && !/^https?:\/\//i.test(x.texto) && norm(x.texto) !== nota);
}
// ¿Lo que han compartido con la app es una lista (de Keep o de donde sea)?
function esListaCompartida(texto) {
  const ls_ = String(texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (ls_.some((l) => KEEP_SI.test(l) || KEEP_NO.test(l))) return true;
  return ls_.length >= 2 && ls_.filter((l) => /^https?:\/\//i.test(l)).length === 0;
}
// «2 l de leche» y «leche» son lo mismo para comparar
const claveCompra = (t) => norm(t).replace(/\(.*?\)/g, ' ').replace(/\b\d+([.,]\d+)?\s*(kg|g|gr|grs|l|lt|ml|cl|uds?|unidades?|paquetes?|botes?|latas?|briks?|bricks?|bolsas?|docenas?|x)?\b/g, ' ').replace(/\b(de|del|x)\b/g, ' ').replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
function keepImportSheet(texto) {
  const keep = leerListaKeep(texto);
  if (!keep.length) { toast('No he encontrado artículos en lo que has compartido', null, 6000); return; }
  const app = Shared.list('compra'), abiertos = app.filter((x) => !x.hecho);
  const buscar = (t) => abiertos.find((x) => claveCompra(x.texto) === claveCompra(t)) || abiertos.find((x) => Consumo.clave(t) && Consumo.clave(x.texto) === Consumo.clave(t));
  const nuevos = [], comprados = [], iguales = [];
  for (const it of keep) { const x = buscar(it.texto); (it.marcado ? comprados : x ? iguales : nuevos).push({ it, x }); }
  const enKeep = new Set([...comprados, ...iguales].map((o) => o.x?.id).filter(Boolean));
  const fuera = app.filter((x) => x.enviado && !x.hecho && !enKeep.has(x.id));
  const fila = (grupo, i, txt, marcado, nota = '') => `<label class="row small keep-fila"><input type="checkbox" data-g="${grupo}" data-i="${i}" ${marcado ? 'checked' : ''}> <span class="grow">${esc(txt)}${nota ? ` <span class="muted">${esc(nota)}</span>` : ''}</span></label>`;
  const nada = !nuevos.length && !comprados.length && !fuera.length;
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card stack">
    <h3 style="margin:0">📝 Cambios de Keep</h3>
    <p class="small" style="margin:0">He leído ${keep.length} ${keep.length === 1 ? 'artículo' : 'artículos'} de Keep${iguales.length ? ` (${iguales.length} ya estaban igual en la app)` : ''}.</p>
    ${nuevos.length ? `<div><b class="small">➕ Nuevos en Keep: se añaden a la lista</b>${nuevos.map((o, i) => fila('n', i, o.it.texto, true)).join('')}</div>` : ''}
    ${comprados.length ? `<div><b class="small">✓ Marcados en Keep: se dan por comprados</b>${comprados.map((o, i) => fila('c', i, o.it.texto, true, o.x ? '' : '(no estaba en la app)')).join('')}</div>` : ''}
    ${fuera.length ? `<div><b class="small">🗑 Ya no están en Keep</b><p class="muted small" style="margin:2px 0">Los pasaste a Keep y alguien los ha quitado. Marca los que quieras quitar también de la app.</p>${fuera.map((x, i) => fila('f', i, x.texto, false)).join('')}</div>` : ''}
    ${nada ? '<p class="small" style="margin:0">✓ La lista de la app y la de Keep están igual.</p>' : ''}
    <div class="row"><button class="btn secondary" id="kx">${nada ? 'Cerrar' : 'Cancelar'}</button>${nada ? '' : '<button class="btn grow" id="kok">Pasar a la app</button>'}</div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  $('#kx', box).onclick = close;
  box.onclick = (e) => { if (e.target === box) close(); };
  // lo que ya está igual en Keep se da por pasado a Keep (para no volver a mandarlo)
  const marcarEnviados = () => iguales.forEach((o) => { if (o.x && !o.x.enviado) { o.x.enviado = true; o.x.mod = nowISO(); } });
  if (nada) { marcarEnviados(); Shared.touch(); return; }
  $('#kok', box).onclick = () => {
    const si = (g, i) => $(`[data-g="${g}"][data-i="${i}"]`, box)?.checked;
    const antes = new Map(), nuevosIds = [];
    const guarda = (x) => { if (!antes.has(x.id)) antes.set(x.id, { hecho: x.hecho, enviado: x.enviado, _del: x._del }); };
    const crea = (texto, hecho) => { const id = uid(); nuevosIds.push(id); Shared.data.compra.push({ id, texto: cap(texto), seccion: seccionDe(texto), hecho, enviado: true, origen: 'Keep', mod: nowISO() }); };
    let n = 0, c = 0, f = 0;
    iguales.forEach((o) => o.x && guarda(o.x)); marcarEnviados();
    nuevos.forEach((o, i) => { if (si('n', i)) { crea(o.it.texto, false); n++; } });
    comprados.forEach((o, i) => { if (!si('c', i)) return; if (o.x) { guarda(o.x); o.x.hecho = true; o.x.enviado = true; o.x.mod = nowISO(); } else crea(o.it.texto, true); c++; });
    fuera.forEach((x, i) => { if (si('f', i)) { guarda(x); x._del = true; x.mod = nowISO(); f++; } });
    Shared.touch(); close(); App.render(true);
    const partes = [n && `${n} ${n === 1 ? 'nuevo' : 'nuevos'}`, c && `${c} ${c === 1 ? 'comprado' : 'comprados'}`, f && `${f} ${f === 1 ? 'quitado' : 'quitados'}`].filter(Boolean);
    toast(`📝 De Keep: ${listaNombres(partes) || 'sin cambios'}${c ? '. Lo comprado puedes pasarlo al inventario.' : ''}`, { label: 'Deshacer', fn: () => {
      for (const x of Shared.data.compra) {
        if (nuevosIds.includes(x.id)) { x._del = true; x.mod = nowISO(); }
        else if (antes.has(x.id)) { Object.assign(x, antes.get(x.id)); x.mod = nowISO(); }
      }
      Shared.touch(); App.render(true);
    } }, 9000);
  };
}
// Cómo traer los cambios de Keep (y pegar la lista si el móvil no deja enviarla)
function keepTraerSheet() {
  const nota = Shared.cfg().keepNota || 'compra casa';
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card stack">
    <h3 style="margin:0">↩️ Traer los cambios de Keep</h3>
    <ol class="small" style="margin:0;padding-left:20px"><li>En Keep, abre la nota «${esc(nota)}».</li><li>Toca <b>⋮</b> → <b>Enviar</b> y elige <b>Recetario</b>.</li></ol>
    <p class="muted small" style="margin:0">La app añade lo nuevo, da por comprado lo que esté marcado y te pregunta por lo que ya no esté.</p>
    <p class="small" style="margin:0">Si Recetario no sale al enviar, elige <b>Copiar</b> y luego:</p>
    <button class="btn secondary" id="kpaste">📋 Pegar la lista copiada</button>
    <textarea id="ktxt" rows="3" placeholder="O pega aquí la lista de Keep"></textarea>
    <div class="row"><button class="btn secondary" id="kx2">Cerrar</button><button class="btn grow" id="kleer">Leer la lista</button></div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  const leer = (t) => { if (!leerListaKeep(t).length) { toast('No veo ninguna lista en lo pegado', null, 5000); return; } close(); keepImportSheet(t); };
  $('#kx2', box).onclick = close;
  box.onclick = (e) => { if (e.target === box) close(); };
  $('#kleer', box).onclick = () => leer($('#ktxt', box).value);
  $('#kpaste', box).onclick = async () => { let t = ''; try { t = await navigator.clipboard.readText(); } catch {} if (t) leer(t); else { toast('Mantén pulsado el recuadro y toca Pegar', null, 5000); $('#ktxt', box).focus(); } };
}
// Selección de varios artículos de la lista (solo en este móvil; se apaga al salir de la pantalla)
const ShopSel = { on: false, ids: new Set() };
function viewShopping(v) {
  App.setTitle('Lista de la compra', false);
  const c = Shared.cfg();
  const items = Shared.list('compra');
  const pend = items.filter((x) => !x.hecho && !x.enviado), env = items.filter((x) => x.enviado && !x.hecho), done = items.filter((x) => x.hecho);
  const order = [...SECCIONES.map((s) => s[0]), 'Otros'];
  const groups = {};
  pend.forEach((x) => { const s = x.seccion || seccionDe(x.texto); (groups[s] = groups[s] || []).push(x); });
  const all = [...pend, ...env, ...done];
  const S = ShopSel;
  if (S.on) S.ids = new Set([...S.ids].filter((id) => all.some((x) => x.id === id)));
  const nSel = S.ids.size, todos = all.length && nSel === all.length;
  const ul = `shop${S.on ? ' selecting' : ''}`;
  const row = (x) => S.on
    ? `<li class="${S.ids.has(x.id) ? 'sel' : ''} ${x.hecho ? 'done' : ''}" data-sel="${x.id}"><span class="box">${S.ids.has(x.id) ? '✓' : ''}</span><span class="grow">${esc(x.texto)}${x.origen ? `<span class="note">${esc(x.origen)}</span>` : ''}</span></li>`
    : `<li class="${x.hecho ? 'done' : ''}" data-tg="${x.id}"><span class="box">${x.hecho ? '✓' : ''}</span><span class="grow">${esc(x.texto)}${x.origen ? `<span class="note">${esc(x.origen)}</span>` : ''}</span><button class="icon-btn" data-rm="${x.id}" aria-label="Quitar">${ICON.x}</button></li>`;
  v.innerHTML = `
    ${S.on ? `<div class="sel-bar"><span class="grow small">Toca los artículos para marcarlos</span><button class="btn small secondary" id="selall">${todos ? 'Ninguno' : 'Todos'}</button><button class="btn small secondary" id="selx">Listo</button></div>`
      : `<div class="row"><input id="ni" class="grow" placeholder="Añadir: tomates, 1 kg de naranjas…"><button class="btn" id="na">Añadir</button></div>
    ${all.length ? '<div class="row shop-tools"><button class="btn small secondary" id="selmode">☑ Seleccionar varios</button></div>' : ''}`}
    ${pend.length ? order.filter((s) => groups[s]).map((s) => `<div class="section-title">${esc(s)}</div><ul class="${ul}">${groups[s].map(row).join('')}</ul>`).join('') : '<p class="muted small" style="padding:14px 2px">No hay nada pendiente. Genera la lista desde el menú semanal o un evento, o añade cosas a mano.</p>'}
    ${pend.length && !S.on ? `<div class="stack" style="margin-top:14px">
      <button class="btn btn-big" id="keep">📝 Pasar a Google Keep («${esc(c.keepNota)}»)</button>
      <div class="row"><button class="btn secondary grow" id="keepnew">Compartir como nota nueva</button>${Gemini.key() ? `<button class="btn secondary grow" id="fmt">✨ Ajustar a ${esc(c.principal)}</button>` : ''}</div>
    </div>` : ''}
    ${S.on ? '' : '<button class="btn secondary" id="keepback" style="width:100%;margin-top:10px">↩️ Traer los cambios de Keep</button>'}
    ${env.length ? `<details class="card" style="margin-top:14px" ${S.on ? 'open' : ''}><summary><b>Enviado a Keep (${env.length})</b></summary><ul class="${ul}" style="box-shadow:none">${env.map(row).join('')}</ul>
      ${S.on ? '' : '<div class="row" style="margin-top:8px"><button class="btn small secondary" id="bought">🧺 Ya lo he comprado: al inventario</button><button class="btn small secondary" id="clearenv">Vaciar</button></div>'}</details>` : ''}
    ${done.length ? `<div class="section-title">Comprado (${done.length})</div><ul class="${ul}">${done.map(row).join('')}</ul>
      ${S.on ? '' : '<div class="row" style="margin-top:8px"><button class="btn small" id="done-inv">🧺 Añadir lo comprado al inventario</button><button class="btn small secondary" id="clear">Quitar de la lista</button></div>'}` : ''}
    ${S.on ? `<div class="actions-sticky sel-actions"><button class="btn grow" id="sel-inv" ${nSel ? '' : 'disabled'}>🧺 Al inventario${nSel ? ` (${nSel})` : ''}</button><button class="btn danger" id="sel-del" ${nSel ? '' : 'disabled'}>🗑 Eliminar${nSel ? ` (${nSel})` : ''}</button></div>` : ''}
    ${S.on ? '' : `<a class="btn secondary" href="#/inventario/ticket" style="width:100%;margin-top:14px">🧾 ¿Ya habéis comprado? Foto del ticket al inventario</a>
    <p class="muted small" style="margin-top:14px">Las cantidades se calculan para lo que coméis en casa, se adaptan a los formatos del súper y se resta lo que ya tenéis en el inventario.</p>`}`;
  // selección de varios artículos
  const elegidos = () => all.filter((x) => S.ids.has(x.id));
  const salirSel = () => { S.on = false; S.ids.clear(); };
  $('#selmode', v) && ($('#selmode', v).onclick = () => { S.on = true; S.ids.clear(); window.addEventListener('hashchange', salirSel, { once: true }); App.render(true); });
  $$('[data-sel]', v).forEach((li) => li.onclick = () => { const id = li.dataset.sel; S.ids.has(id) ? S.ids.delete(id) : S.ids.add(id); App.render(true); });
  $('#selall', v) && ($('#selall', v).onclick = () => { S.ids = todos ? new Set() : new Set(all.map((x) => x.id)); App.render(true); });
  $('#selx', v) && ($('#selx', v).onclick = () => { salirSel(); App.render(true); });
  $('#sel-del', v) && ($('#sel-del', v).onclick = () => {
    const xs = elegidos(); if (!xs.length) return;
    xs.forEach((x) => { x._del = true; x.mod = nowISO(); }); Shared.touch();
    salirSel(); App.render(true);
    toast(xs.length === 1 ? 'Eliminado de la lista' : `${xs.length} artículos eliminados de la lista`, { label: 'Deshacer', fn: () => { xs.forEach((x) => { x._del = false; x.mod = nowISO(); }); Shared.touch(); App.render(true); } });
  });
  $('#sel-inv', v) && ($('#sel-inv', v).onclick = () => { const xs = elegidos(); salirSel(); compraAlInventario(xs, v); });
  $('#done-inv', v) && ($('#done-inv', v).onclick = () => compraAlInventario(done, v));
  if (S.on) return;
  const add = () => { const t = $('#ni', v).value.trim(); if (!t) return; addTextsToShopping([t], ''); App.render(true); $('#ni').focus(); };
  $('#na', v).onclick = add; $('#ni', v).onkeydown = (e) => e.key === 'Enter' && add();
  $$('[data-tg]', v).forEach((li) => li.onclick = (e) => { if (e.target.closest('[data-rm]')) return; const x = Shared.get('compra', li.dataset.tg); x.hecho = !x.hecho; Shared.upsert('compra', x); App.render(true); });
  $$('[data-rm]', v).forEach((b) => b.onclick = () => { Shared.remove('compra', b.dataset.rm); App.render(true); });
  $('#keep', v) && ($('#keep', v).onclick = () => Keep.send(pend));
  $('#keepnew', v) && ($('#keepnew', v).onclick = () => Keep.shareNew(pend));
  $('#keepback', v) && ($('#keepback', v).onclick = () => keepTraerSheet());
  // han enviado una lista a la app (desde Keep: ⋮ → Enviar → Recetario)
  if (App.sharedLista) { const t = App.sharedLista; App.sharedLista = null; setTimeout(() => keepImportSheet(t), 50); }
  $('#fmt', v) && ($('#fmt', v).onclick = async () => {
    const b = $('#fmt', v); b.disabled = true; b.textContent = 'Ajustando…';
    try {
      const res = await Gemini.formats(pend.map((x) => x.texto));
      const lista = (res.lista || []).filter((x) => x && x.texto);
      if (!lista.length) throw new Error('La IA no devolvió la lista');
      pend.forEach((x) => { x._del = true; x.mod = nowISO(); });
      lista.forEach((x) => Shared.data.compra.push({ id: uid(), texto: x.texto, seccion: x.seccion || seccionDe(x.texto), hecho: false, origen: c.principal, mod: nowISO() }));
      Shared.touch(); toast(`Lista ajustada a ${c.principal}`); App.render(true);
    } catch (e) { toast(e.message, null, 7000); b.disabled = false; b.textContent = `✨ Ajustar a ${c.principal}`; }
  });
  $('#clear', v) && ($('#clear', v).onclick = () => { done.forEach((x) => { x._del = true; x.mod = nowISO(); }); Shared.touch(); App.render(true); });
  $('#clearenv', v) && ($('#clearenv', v).onclick = () => { env.forEach((x) => { x._del = true; x.mod = nowISO(); }); Shared.touch(); App.render(true); });
  $('#bought', v) && ($('#bought', v).onclick = () => compraAlInventario(env, v));
}

/* ---------------- Ajustes ---------------- */
function viewSettings(v) {
  App.setTitle('Ajustes', true);
  const c = Shared.cfg();
  const f = Folder.get();
  const conn = Auth.connected();
  const last = ls.get('last_sync');
  const r = racionesCasa();
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  v.innerHTML = `<div class="settings">
    ${App.instalar && !instalada() ? '<div class="card stack bienvenida"><b>📲 Instala el Recetario en este móvil</b><p class="small" style="margin:0">Tendrás su icono en la pantalla de inicio y se abrirá como una app más.</p><button class="btn" id="inst">Instalar</button></div>' : ''}
    <div class="card stack">
      <h3>👨‍👩‍👧 Familia y raciones</h3>
      <p class="small" style="margin:0">${r ? `En casa coméis unas <b>${fmtNum(r)} raciones</b> por comida, según lo que come cada uno.` : 'Añade a la familia para calcular las raciones de cada comida.'}${(c.ajusteRaciones || 1) !== 1 ? ` <span class="muted">(ajustado ${c.ajusteRaciones > 1 ? '+' : ''}${Math.round((c.ajusteRaciones - 1) * 100)} % por lo que sobra o falta)</span>` : ''}</p>
      <div class="row"><a class="btn secondary grow" href="#/planes/familia">Editar familia</a>${(c.ajusteRaciones || 1) !== 1 ? '<button class="btn secondary" id="resetaj">Quitar ajuste</button>' : ''}</div>
    </div>

    <div class="card stack">
      <h3>🥘 Thermomix y ollas</h3>
      <p class="small" style="margin:0">Cuando pedís muchas raciones, la receta se reparte en tandas que quepan en la Thermomix o en estas ollas.</p>
      <label class="field"><span>Thermomix</span><select id="tmmod">${TM_MODELOS.map(([l, t]) => `<option value="${l}" ${l === Tandas.cacharros().tm ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <div class="small muted">Ollas de casa (toca una para quitarla)</div>
      <div class="chips wrap">${Tandas.cacharros().ollas.map((l) => `<button class="chip on" data-odel="${l}" aria-label="Quitar la olla de ${fmtNum(l)} litros">${fmtNum(l)} L ✕</button>`).join('')}</div>
      <div class="row"><input id="onew" class="grow" inputmode="decimal" placeholder="Litros de otra olla (p. ej. 6)"><button class="btn" id="oadd">Añadir</button></div>
    </div>

    <div class="card stack">
      <h3>🛒 Compra</h3>
      <div class="small muted">Supermercados donde compráis</div>
      <div class="chips wrap">${SUPERS.map((s) => `<button class="chip ${c.supers.includes(s) ? 'on' : ''}" data-sup="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <label class="field"><span>Principal (formatos de los productos)</span><select id="princ">${c.supers.map((s) => `<option ${s === c.principal ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      <label class="field"><span>Nota de Google Keep para la compra</span><input id="keepn" value="${esc(c.keepNota)}"></label>
    </div>

    <div class="card stack">
      <h3>🧺 Menú: ¿con lo que hay o creativo?</h3>
      <div class="row"><span class="grow small">Creatividad</span><span id="crea-p">${puntos(creatividad())}</span></div>
      <input type="range" id="crea" min="1" max="5" step="1" value="${creatividad()}" style="width:100%">
      <div class="row small muted"><span class="grow">🏠 Con lo que hay en casa</span><span>✨ Muy creativo</span></div>
      <p class="small" id="crea-txt" style="margin:0">${esc(CREATIVIDAD[creatividad()])}</p>
    </div>

    <div class="card stack">
      <h3>🍲 Costumbres de la casa</h3>
      <p class="muted small" style="margin:0">El menú semanal las respeta.</p>
      ${c.patrones.map((p, n) => `<div class="row pat"><span class="grow small">${esc(p)}</span><button class="icon-btn" data-pdel="${n}" aria-label="Quitar">${ICON.x}</button></div>`).join('')}
      ${(c.sinCocinar || []).map((x, n) => `<div class="row pat"><span class="grow small">📅 Los ${esc(diaPlural(x.dia))} no se cocina${x.comidas?.length === 1 ? ` (la ${esc(x.comidas[0])})` : ''}: ${esc(x.plan)}</span><button class="icon-btn" data-sdel="${n}" aria-label="Quitar">${ICON.x}</button></div>`).join('')}
      <p class="muted small" style="margin:0">También se lo puedes decir al micrófono: «los miércoles no da tiempo a cocinar, descongelamos un táper», o charlar con la app para que os conozca.</p>
      <div class="row"><input id="pnew" class="grow" placeholder="Ej.: los jueves cenamos pizza casera"><button class="btn" id="padd">Añadir</button></div>
      <div class="chips wrap">${PATRONES_SUGERIDOS.filter((p) => !c.patrones.includes(p)).map((p) => `<button class="chip" data-psug="${esc(p)}">+ ${esc(p)}</button>`).join('')}</div>
      <label class="field"><span>Zona (productos de temporada y cercanía)</span><input id="zona" value="${esc(c.zona)}"></label>
    </div>

    <div class="card stack">
      <h3>🔔 Avisos</h3>
      <p class="small" style="margin:0">Te aviso de lo que caduca (para gastarlo o congelarlo) y de lo que hay que sacar del congelador para el menú del día siguiente.</p>
      <div class="status-line"><span class="dot ${perm === 'granted' ? 'ok' : ''}"></span>${perm === 'granted' ? 'Notificaciones activadas' : perm === 'denied' ? 'Notificaciones bloqueadas en el móvil (actívalas en los ajustes de Android para esta app)' : 'Notificaciones sin activar'}</div>
      ${perm !== 'granted' && perm !== 'denied' ? '<button class="btn" id="avisos">Activar avisos</button>' : ''}
      <p class="muted small" style="margin:0">Con la app cerrada, Android decide cuándo dejarla comprobar (normalmente un par de veces al día). Al abrirla verás siempre los avisos arriba.</p>
    </div>

    <div class="card stack">
      <h3>✨ Inteligencia artificial</h3>
      <label class="field"><span>Clave de Google AI Studio (se guarda solo en este móvil)</span><input id="gkey" type="password" autocomplete="off" placeholder="AIza…" value="${esc(Gemini.key())}"></label>
      <div class="row"><button class="btn" id="gsave">Guardar</button><button class="btn secondary" id="gtest">Probar</button></div>
      <a class="small" href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener">Conseguir una clave gratis</a>
    </div>

    <div class="card stack">
      <h3>🗣️ Google Home</h3>
      <p class="small" style="margin:0">${GHome.url() ? '<span class="dot-in ok"></span>Conectado en este móvil. Di «Ok Google, añade una tarea: berenjenas al frigorífico».' : 'Cambia el inventario hablando al altavoz: «Ok Google, añade una tarea: berenjenas al frigorífico».'}</p>
      <a class="btn secondary" href="#/googlehome">${GHome.url() ? 'Ver órdenes y conexión' : 'Configurar Google Home'}</a>
    </div>

    <div class="card stack">
      <h3>📖 Recetario</h3>
      <p class="muted small" style="margin:0">${Store.list.length} recetas · ${Store.list.filter((x) => x.probada).length} probadas</p>
      <a class="btn secondary" href="#/categorias">📂 Categorías</a>
      <button class="btn secondary" id="share-all">📤 Compartir todo el recetario en PDF</button>
      <a class="btn secondary" href="#/imprimir/todas">${ICON.print} Imprimir todo el recetario</a>
      ${f ? '<button class="btn" id="invitar">👩‍❤️‍👨 Invitar a alguien de la familia</button><p class="muted small" style="margin:0">Le llega un enlace: su móvil se conecta solo a vuestro recetario y le ofrece instalar la app.</p>'
        : '<button class="btn secondary" data-pegar-inv>📋 Me han invitado: pegar la invitación</button>'}
    </div>

    ${ninosAjustesHTML()}

    <details class="card adv">
      <summary><b>⚙️ Opciones avanzadas</b></summary>
      <div class="stack" style="margin-top:12px">
        <h3>OneDrive</h3>
        <div class="status-line"><span class="dot ${conn ? 'ok' : ''}"></span>${conn ? 'Conectado' + (ls.get('ms_user') ? ' como ' + esc(ls.get('ms_user')) : '') : 'No conectado'}</div>
        ${conn && f ? `<div class="status-line"><span class="dot ok"></span>Carpeta <b>${esc(f.path || f.name)}</b></div>${last ? `<p class="muted small" style="margin:0">Última sincronización: ${new Date(last).toLocaleString('es-ES')}</p>` : ''}<button class="btn secondary" id="sync">Sincronizar ahora</button>` : ''}
        ${!conn ? '<button class="btn" id="login">Conectar con Microsoft</button>' : ''}
        ${conn && !f ? '<button class="btn" id="own">Crear carpeta «Documentos IA › Recetario» en mi OneDrive</button>' : ''}
        ${conn ? `<label class="field"><span>${f ? 'Cambiar a otra carpeta compartida' : 'O pega el enlace de una carpeta compartida'}</span><input id="link" type="url" placeholder="https://1drv.ms/f/…"></label><button class="btn secondary" id="uselink">Usar este enlace</button>` : ''}
        ${conn ? '<button class="btn danger" id="logout">Desvincular de Microsoft</button>' : ''}
        <h3>Modelo de IA</h3>
        <input id="gmodel" placeholder="${DEFAULT_MODEL}" value="${esc(ls.get('gemini_model', ''))}">
        <h3>Copia de seguridad</h3>
        <div class="row"><button class="btn secondary grow" id="export">Descargar copia</button><label class="btn secondary grow">Restaurar copia<input type="file" accept=".json,application/json" hidden id="import"></label></div>
        <h3>Aplicación</h3>
        <p class="muted small" style="margin:0">Versión ${APP_VERSION}. Se actualiza sola: cuando haya una versión nueva verás un aviso.</p>
        <button class="btn secondary" id="upd">Buscar actualización</button>
      </div>
    </details>
  </div>`;

  const on = (sel, fn) => { const el = $(sel, v); if (el) el.onclick = fn; };
  on('#resetaj', () => { Shared.setCfg({ ajusteRaciones: 1 }); App.render(true); });
  $('#tmmod', v).onchange = (e) => { Shared.setCfg({ thermomix: parseFloat(e.target.value) || 0 }); toast('Guardado'); };
  $$('[data-odel]', v).forEach((b) => b.onclick = () => {
    const L = Tandas.cacharros().ollas.filter((x) => x !== +b.dataset.odel);
    if (!L.length) { toast('Deja al menos una olla'); return; }
    Shared.setCfg({ ollas: L }); App.render(true);
  });
  const addOlla = () => {
    const l = parseNum($('#onew', v).value);
    if (!(l >= 0.5 && l <= 30)) { toast('Pon los litros de la olla (entre 0,5 y 30)'); return; }
    Shared.setCfg({ ollas: [...new Set([...Tandas.cacharros().ollas, Math.round(l * 10) / 10])].sort((a, b) => a - b) });
    App.render(true);
  };
  on('#oadd', addOlla);
  $('#onew', v).onkeydown = (e) => { if (e.key === 'Enter') addOlla(); };
  $$('[data-sup]', v).forEach((b) => b.onclick = () => {
    const s = b.dataset.sup; let L = c.supers.includes(s) ? c.supers.filter((x) => x !== s) : [...c.supers, s];
    if (!L.length) L = [s];
    Shared.setCfg({ supers: L, principal: L.includes(c.principal) ? c.principal : L[0] }); App.render(true);
  });
  $('#princ', v).onchange = (e) => Shared.setCfg({ principal: e.target.value });
  $$('[data-sdel]', v).forEach((b) => b.onclick = () => { const xs = (Shared.cfg().sinCocinar || []).slice(); xs.splice(+b.dataset.sdel, 1); Shared.setCfg({ sinCocinar: xs }); App.render(true); });
  $('#crea', v).oninput = (e) => { const n = +e.target.value; $('#crea-p', v).innerHTML = puntos(n); $('#crea-txt', v).textContent = CREATIVIDAD[n]; };
  $('#crea', v).onchange = (e) => { Shared.setCfg({ creatividad: +e.target.value }); toast('Guardado: los próximos menús lo tendrán en cuenta'); };
  $('#keepn', v).onchange = (e) => Shared.setCfg({ keepNota: e.target.value.trim() || 'compra casa' });
  $('#zona', v).onchange = (e) => Shared.setCfg({ zona: e.target.value.trim() });
  $$('[data-pdel]', v).forEach((b) => b.onclick = () => { Shared.setCfg({ patrones: c.patrones.filter((_, i) => i !== +b.dataset.pdel) }); App.render(true); });
  $$('[data-psug]', v).forEach((b) => b.onclick = () => { Shared.setCfg({ patrones: [...c.patrones, b.dataset.psug] }); App.render(true); });
  on('#padd', () => { const t = $('#pnew', v).value.trim(); if (t) { Shared.setCfg({ patrones: [...c.patrones, t] }); App.render(true); } });
  on('#avisos', () => Avisos.enable());
  on('#gsave', () => { ls.set('gemini_key', $('#gkey', v).value.trim()); toast('Guardado'); });
  on('#gtest', async () => {
    ls.set('gemini_key', $('#gkey', v).value.trim());
    const t0 = Date.now();
    toast('Probando… (puede tardar hasta 30 s)', null, 0);
    try {
      await Gemini.call([{ text: 'Responde solo este JSON: {"ok": true}' }], { timeout: 30000 });
      toast(`Funciona ✓ en ${Math.round((Date.now() - t0) / 1000)} s`, null, 6000);
    } catch (e) { toast(e.message, null, 9000); }
  });
  $('#gmodel', v).onchange = (e) => { ls.set('gemini_model', e.target.value.trim()); toast('Modelo guardado'); };
  on('#share-all', () => Pdf.shareRecipes(Store.list, 'Recetario'));
  on('#login', () => Auth.login());
  on('#logout', () => { if (confirm('¿Desvincular Microsoft en este móvil? Las recetas se quedan guardadas en OneDrive y en el móvil.')) { Auth.logout(); App.render(); Sync.setState('off'); } });
  on('#sync', () => Sync.run({ quiet: false }).then(() => App.render(true)));
  on('#own', async () => {
    try { await Folder.createOwn(); ls.set('hide_od_banner', true); toast('Carpeta lista'); await Sync.run({ quiet: false }); App.render(); }
    catch (e) { e.needLogin ? Auth.login() : toast('Error: ' + e.message, null, 6000); }
  });
  on('#invitar', () => invitarSheet());
  on('#inst', () => instalarApp());
  on('#uselink', async () => {
    const link = $('#link', v).value.trim();
    if (irAInvitacion(link)) return; // han pegado una invitación en vez del enlace de la carpeta
    if (!/^https?:\/\//.test(link)) { toast('Pega el enlace completo de la carpeta'); return; }
    try { const nf = await Folder.fromLink(link); ls.set('hide_od_banner', true); toast('Usando la carpeta ' + nf.name); await Sync.run({ quiet: false }); App.render(); }
    catch (e) { e.needLogin ? Auth.login() : toast('No se pudo abrir la carpeta: ' + e.message, null, 7000); }
  });
  on('#export', () => {
    const data = { app: 'recetario', version: APP_VERSION, fecha: new Date().toISOString(), recetas: Store.list.map(({ _sync, _remoteMod, _deleted, ...x }) => x), datos: Shared.data };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    a.download = `recetario-${todayStr()}.json`; a.click();
  });
  $('#import', v).onchange = async (e) => {
    try {
      const j = JSON.parse(await e.target.files[0].text());
      const list = j.recetas || (Array.isArray(j) ? j : [j]);
      for (const x of list) await Store.save(x);
      if (j.datos) { Shared.merge(j.datos); Shared.touch(); }
      toast(`${list.length} recetas importadas`); App.render(true);
    } catch { toast('Archivo no válido'); }
  };
  on('#upd', async () => { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); if (!reg?.waiting) toast('Ya tienes la última versión'); });
}

/* ---------------- Arranque ---------------- */
(async () => {
  await App.start();
  Jobs.init();
  Avisos.snapshot();
  setTimeout(() => Avisos.check(), 1500);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') Avisos.check(); });
  if ('Notification' in window && Notification.permission === 'granted') Avisos.registerSync();
})();

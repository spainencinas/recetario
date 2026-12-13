'use strict';
/* =====================================================================
   Recetario — Modo niños:
   en el móvil o la tablet de un hijo la app solo enseña el menú de esta
   semana y la siguiente y sus recetas, para mirar: no se puede cambiar
   nada, ni las cantidades. Puede pedir platos y decir si algo le gusta;
   se queda pendiente hasta que los padres dicen que sí o que no desde su
   móvil. Para quitar el modo niños hace falta el PIN de los padres.
   (Es una protección de andar por casa para que no se cambie nada sin
   querer, no una cerradura.)
   ===================================================================== */

const DIAS_LARGOS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const diaLargo = (f) => { const d = new Date(f + 'T12:00:00'); return `${DIAS_LARGOS[d.getDay()]} ${d.getDate()}`; };
const mayus1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const clonar = (x) => JSON.parse(JSON.stringify(x));
const listaTrozos = (txt) => String(txt || '').split(/\s*,\s*/).filter(Boolean);
const enLista = (txt, x) => listaTrozos(txt).some((y) => norm(y) === norm(x));
const sumaLista = (txt, x) => (enLista(txt, x) ? String(txt) : [...listaTrozos(txt), x].join(', '));
const quitaLista = (txt, x) => listaTrozos(txt).filter((y) => norm(y) !== norm(x)).join(', ');
const esNino = (p) => { const e = parseNum(p.edad); return !!e && e < 18; };
const lunesDe = (f) => mondayOf(f + 'T12:00:00');

const ModoNinos = {
  get() { return ls.get('modo_ninos', null); },
  activo() { return !!this.get(); },
  entrar({ id = null, nombre = '', pin = '' }) {
    ls.set('modo_ninos', { id: id || null, nombre: String(nombre || '').trim() || 'peque', pin: pin || this.pinPadres() });
    document.body.classList.add('modo-ninos');
  },
  salir() { ls.del('modo_ninos'); document.body.classList.remove('modo-ninos'); },
  // El PIN no se guarda tal cual, solo su huella: en la configuración compartida y, en el móvil
  // del niño, también la que trae la invitación (por si aún no ha sincronizado nunca)
  async huella(pin) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('recetario-pin:' + String(pin).trim()));
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  },
  pinPadres() { return Shared.cfg().pinPadres || ''; },
  pinBueno() { return this.pinPadres() || this.get()?.pin || ''; }, // si los padres lo cambian, vale el nuevo
  async pinOk(pin) { const b = this.pinBueno(); return !!b && (await this.huella(pin)) === b; },
  semanas() { const h = mondayOf(new Date()); return [h, addDays(h, 7)]; },
  // Los platos del menú de esta semana y la siguiente: lo único que ven
  platos() {
    const out = [];
    for (const w of this.semanas()) for (const d of Shared.get('menus', 'm' + w)?.dias || []) for (const k of COMIDAS) if (d[k]?.titulo) out.push({ fecha: d.fecha, comida: k, ...d[k] });
    return out;
  },
  recetaVisible(id) { return !!id && this.platos().some((p) => p.id === id); },
  // Pantallas que se pueden abrir en modo niños; cualquier otra lleva al menú
  ruta(route, params) {
    if (route === 'ninos' || route === 'unirse') return [route, params];
    if (route === 'ajustes') return ['ninosajustes', []];
    if (route === 'receta' && this.recetaVisible(params[0])) return ['ninosreceta', params];
    return ['ninos', []];
  },
};
if (ModoNinos.activo()) document.body.classList.add('modo-ninos');

/* ---------- Peticiones: { id, tipo: plato | gusta | nogusta, quien, quienId, texto, receta, fecha, comida, estado, creada, resuelta, mod } ---------- */
// estado: pendiente → aprobada (sí, aún no está en el menú) → aplicada (ya está en el menú o en sus gustos) | rechazada
const Peticiones = {
  todas() { return Shared.list('peticiones'); },
  pendientes() { return this.todas().filter((p) => p.estado === 'pendiente').sort((a, b) => (a.creada || '').localeCompare(b.creada || '')); },
  mias() {
    const m = ModoNinos.get(); if (!m) return [];
    return this.todas().filter((p) => (m.id ? p.quienId === m.id : !p.quienId && norm(p.quien) === norm(m.nombre))).sort((a, b) => (b.creada || '').localeCompare(a.creada || ''));
  },
  crear(o) {
    const m = ModoNinos.get();
    return Shared.upsert('peticiones', { id: uid(), quien: m.nombre, quienId: m.id || null, receta: null, fecha: null, comida: null, ...o, estado: 'pendiente', creada: nowISO() });
  },
  quitar(id) { const p = Shared.get('peticiones', id); if (p && p.estado === 'pendiente') Shared.remove('peticiones', id); },
  recetaDe(p) { return (p.receta && Store.get(p.receta)) || Store.list.find((r) => norm(r.titulo) === norm(p.texto)) || null; },
  platoEn(fecha, k) { return Shared.get('menus', 'm' + lunesDe(fecha))?.dias?.find((d) => d.fecha === fecha)?.[k] || null; },
  cuando(p) {
    if (!p.fecha) return 'cualquier día';
    const c = p.comida === 'cena' ? 'la cena' : 'la comida', hoy = todayStr();
    return p.fecha === hoy ? `${c} de hoy` : p.fecha === addDays(hoy, 1) ? `${c} de mañana` : `${c} del ${diaLargo(p.fecha)}`;
  },
  paraPadres(p) {
    const q = `<b>${esc(p.quien)}</b>`, t = `<b>${esc(p.texto)}</b>`;
    if (p.tipo === 'gusta') return `A ${q} le gusta ${t}`;
    if (p.tipo === 'nogusta') return `A ${q} no le gusta ${t}`;
    const ahora = p.fecha && this.platoEn(p.fecha, p.comida);
    return `${q} pide ${t} para ${this.cuando(p)}${p.fecha && p.fecha < todayStr() ? ' <span class="muted">(ya pasó)</span>'
      : ahora && norm(ahora.titulo) !== norm(p.texto) ? ` <span class="muted">· ahora hay ${esc(ahora.titulo)}</span>` : ''}`;
  },
  paraNino(p) {
    if (p.tipo === 'gusta') return `👍 Te gusta: ${esc(p.texto)}`;
    if (p.tipo === 'nogusta') return `👎 No te gusta: ${esc(p.texto)}`;
    return `🍽️ ${esc(p.texto)} · ${this.cuando(p)}`;
  },
  estadoNino(p) {
    if (p.estado === 'pendiente') return '⏳ Esperando';
    if (p.estado === 'rechazada') return '❌ Esta vez no';
    return p.tipo === 'plato' && p.estado === 'aprobada' ? '✅ ¡Sí! Irá en el próximo menú' : '✅ ¡Sí!';
  },
  // Pone el plato pedido en su día del menú (si ese día no ha pasado)
  ponerEn(m, p) {
    if (!p.fecha || p.fecha < todayStr()) return false;
    const d = m.dias.find((x) => x.fecha === p.fecha); if (!d) return false;
    const r = this.recetaDe(p), k = p.comida === 'cena' ? 'cena' : 'comida', titulo = r ? r.titulo : p.texto, antes = d[k];
    d[k] = { titulo, id: r ? r.id : null, pidio: p.quien, ...(antes && antes.voto && norm(antes.titulo) === norm(titulo) ? { voto: antes.voto } : {}) };
    return true;
  },
  // Sí: los gustos van a su ficha de la familia y los platos a su día del menú. Devuelve cómo deshacerlo.
  aprobar(id, donde) {
    const p = Shared.get('peticiones', id); if (!p || p.estado !== 'pendiente') return null;
    const antes = { p: clonar(p) }, upd = { ...p, ...(donde || {}), estado: 'aprobada', resuelta: nowISO() };
    if (p.tipo === 'gusta' || p.tipo === 'nogusta') {
      const f = p.quienId && Shared.get('familia', p.quienId);
      if (f) {
        antes.f = clonar(f);
        const [si, no] = p.tipo === 'gusta' ? ['gusta', 'noGusta'] : ['noGusta', 'gusta'];
        f[si] = sumaLista(f[si], p.texto); f[no] = quitaLista(f[no], p.texto);
        Shared.upsert('familia', f);
        upd.estado = 'aplicada';
      }
    } else if (upd.fecha && upd.fecha < todayStr()) upd.estado = 'aplicada'; // ese día ya pasó: no hay nada que cambiar
    else if (upd.fecha) {
      const m = Shared.get('menus', 'm' + lunesDe(upd.fecha));
      if (m) { antes.m = clonar(m); if (this.ponerEn(m, upd)) { Shared.upsert('menus', m); upd.estado = 'aplicada'; } else delete antes.m; }
    }
    Shared.upsert('peticiones', upd);
    return () => { Shared.upsert('peticiones', antes.p); if (antes.f) Shared.upsert('familia', antes.f); if (antes.m) Shared.upsert('menus', antes.m); };
  },
  rechazar(id) {
    const p = Shared.get('peticiones', id); if (!p || p.estado !== 'pendiente') return null;
    const antes = clonar(p);
    Shared.upsert('peticiones', { ...p, estado: 'rechazada', resuelta: nowISO() });
    return () => Shared.upsert('peticiones', antes);
  },
  // Al guardar un menú nuevo (saveMenu): los platos aprobados entran en su día. Los que ya estaban puestos
  // se mantienen si al rehacer el menú seguían ahí (si los padres los cambiaron después, no vuelven).
  aplicarEnMenu(m, prevM) {
    const fin = addDays(m.semana, 6), hoy = todayStr();
    for (const p of this.todas()) {
      if (p.tipo !== 'plato') continue;
      if (p.fecha && p.fecha >= m.semana && p.fecha <= fin && p.fecha >= hoy) {
        if (p.estado === 'aprobada') { if (this.ponerEn(m, p)) Shared.upsert('peticiones', { ...p, estado: 'aplicada' }); }
        else if (p.estado === 'aplicada') {
          const o = prevM?.dias?.find((d) => d.fecha === p.fecha)?.[p.comida];
          if (o && o.pidio === p.quien) this.ponerEn(m, p);
        }
      } else if (!p.fecha && p.estado === 'aprobada') {
        // sin día: se lo hemos pedido a la IA; si lo ha puesto, queda apuntado dónde
        for (const d of m.dias) for (const k of COMIDAS) {
          const t = d[k]?.titulo;
          if (p.estado === 'aprobada' && d.fecha >= hoy && t && (norm(t).includes(norm(p.texto)) || norm(p.texto).includes(norm(t)))) {
            d[k].pidio = p.quien;
            Object.assign(p, { estado: 'aplicada', fecha: d.fecha, comida: k });
            Shared.upsert('peticiones', { ...p });
          }
        }
      }
    }
  },
  // Para el texto que se manda a la IA al hacer el menú
  textoMenu(semana) {
    const fin = addDays(semana, 6), hoy = todayStr(), m = Shared.get('menus', 'm' + semana);
    const ps = this.todas().filter((p) => p.tipo === 'plato' && (p.fecha
      ? p.fecha >= semana && p.fecha <= fin && p.fecha >= hoy && (p.estado === 'aprobada' || (p.estado === 'aplicada' && m?.dias?.find((d) => d.fecha === p.fecha)?.[p.comida]?.pidio === p.quien))
      : p.estado === 'aprobada'));
    if (!ps.length) return '';
    return `Platos que han pedido los niños y sus padres han aprobado (tienen que estar en el menú): ${ps.map((p) => `${p.texto} (lo pidió ${p.quien}; ${p.fecha ? `${p.comida} del ${p.fecha}` : 'el día que mejor encaje'})`).join('; ')}.`;
  },
  // Lo contestado hace más de 45 días (o lo pendiente de días ya muy pasados) se borra en todos los móviles
  podar() {
    const lim = new Date(Date.now() - 45 * 864e5).toISOString(), pasado = addDays(todayStr(), -14);
    Shared.data.peticiones = (Shared.data.peticiones || []).filter((p) => p._del
      || !((p.estado !== 'pendiente' && (p.resuelta || p.creada || '') < lim) || (p.estado === 'pendiente' && p.fecha && p.fecha < pasado)));
  },
};

// Al llegar datos del otro móvil: a los padres les avisa de lo que piden; al niño, de lo que le han contestado
{
  const mergeAntes = Shared.merge.bind(Shared);
  Shared.merge = function (remote) {
    const antes = new Map(Peticiones.todas().map((p) => [p.id, p.estado]));
    mergeAntes(remote);
    if (ModoNinos.activo()) {
      const contestadas = Peticiones.mias().filter((p) => antes.get(p.id) === 'pendiente' && p.estado !== 'pendiente');
      if (contestadas.length) {
        const c = contestadas[0], txt = contestadas.length === 1 ? `📬 Te han contestado: ${c.texto} ${c.estado === 'rechazada' ? '❌' : '✅'}` : `📬 Te han contestado ${contestadas.length} cosas`;
        setTimeout(() => toast(txt, App.route === 'ninos' ? null : { label: 'Ver', fn: () => (location.hash = '#/ninos') }, 6000), 600);
      }
    } else {
      const nuevas = Peticiones.pendientes().filter((p) => !antes.has(p.id));
      if (nuevas.length) {
        const quienes = [...new Set(nuevas.map((p) => p.quien))];
        const txt = quienes.length > 1 ? `${listaNombres(quienes)} te piden cosas` : `${quienes[0]} te pide ${nuevas.length === 1 ? 'algo' : 'varias cosas'}`;
        setTimeout(() => toast(`🙋 ${txt}`, App.route === 'lista' ? null : { label: 'Ver', fn: () => (location.hash = '#/') }, 8000), 600);
      }
    }
  };
}

// La IA tiene en cuenta los platos aprobados al hacer el menú
{
  const menuAntes = Gemini.menu.bind(Gemini);
  Gemini.menu = function (input) {
    const t = Peticiones.textoMenu(input.semana);
    return menuAntes(t ? { ...input, extra: [input.extra, t].filter(Boolean).join('\n') } : input);
  };
}

/* ---------- Pantallas del modo niños ---------- */
function gustoDe(titulo) {
  const m = ModoNinos.get(), f = m?.id && Shared.get('familia', m.id);
  const pend = Peticiones.mias().find((p) => p.estado === 'pendiente' && (p.tipo === 'gusta' || p.tipo === 'nogusta') && norm(p.texto) === norm(titulo));
  return { pend, gusta: !!f && enLista(f.gusta, titulo), noGusta: !!f && enLista(f.noGusta, titulo) };
}
function gustoHTML(titulo, rid) {
  const g = gustoDe(titulo);
  if (g.pend) return `<div class="row small gusto"><span class="grow">⏳ Has dicho que ${g.pend.tipo === 'gusta' ? 'te gusta 😋' : 'no te gusta'}: falta que te contesten</span><button class="linkbtn small" data-nq="${g.pend.id}">Quitar</button></div>`;
  const b = (tipo, on, cls, txt) => `<button class="btn small ${on ? cls : 'secondary'}" data-ng="${tipo}" data-t="${esc(titulo)}" data-r="${esc(rid || '')}" aria-pressed="${on}">${txt}</button>`;
  return `<div class="row gusto">${b('gusta', g.gusta, 'ok', '👍 Me gusta')}${b('nogusta', g.noGusta, '', '👎 No me gusta')}</div>`;
}
function gustoPulsado(tipo, titulo, rid) {
  const g = gustoDe(titulo);
  if (tipo === 'gusta' ? g.gusta : g.noGusta) { toast(tipo === 'gusta' ? 'Ya saben que te gusta 😋' : 'Ya saben que no te gusta'); return; }
  Peticiones.crear({ tipo, texto: titulo, receta: rid || null });
  App.render(true);
  toast(tipo === 'gusta' ? '👍 ¡Apuntado! Se lo digo a tus padres' : '👎 Vale, se lo digo a tus padres');
}
function bindNinos(v) {
  $$('[data-ng]', v).forEach((b) => (b.onclick = () => gustoPulsado(b.dataset.ng, b.dataset.t, b.dataset.r)));
  $$('[data-nq]', v).forEach((b) => (b.onclick = () => { Peticiones.quitar(b.dataset.nq); App.render(true); toast('Quitado'); }));
  $$('[data-np]', v).forEach((b) => (b.onclick = () => { const [fecha, comida] = b.dataset.np.split(':'); pedirSheet({ fecha, comida }); }));
}

function platoNinoHTML(d, k, m) {
  const c = comensales(d.fecha, k), icono = k === 'comida' ? '☀️' : '🌙', nom = k === 'comida' ? 'Comida' : 'Cena';
  if (c.todos) return `<div class="meal fuera"><span class="mk">${icono}</span> <span class="small">Nadie ${k === 'comida' ? 'come' : 'cena'} en casa${c.nota ? ` · ${esc(c.nota)}` : ''}</span></div>`;
  const fuera = !!m.id && c.fuera.some((p) => p.id === m.id);
  const pl = d[k];
  const pend = Peticiones.mias().find((p) => p.tipo === 'plato' && p.estado === 'pendiente' && p.fecha === d.fecha && p.comida === k);
  const pedido = pend ? `<div class="small pet-pend">⏳ Has pedido ${esc(pend.texto)}: falta que te contesten</div>` : '';
  if (!pl) return `<div class="meal"><div class="row"><span class="mk">${icono}</span><span class="grow small muted">${nom}: sin decidir</span>${fuera || pend ? '' : `<button class="btn small secondary" data-np="${d.fecha}:${k}">🙋 Pedir</button>`}</div>${pedido}</div>`;
  const r = pl.id && Store.get(pl.id);
  return `<div class="meal">
    <div class="plato-n">
      ${r ? `<a class="ph" href="#/receta/${r.id}" aria-hidden="true" tabindex="-1" ${r.fotos[0] ? `data-foto="${esc(r.fotos[0])}" data-emoji` : ''}>🍲</a>` : '<span class="ph" aria-hidden="true">🍽️</span>'}
      <div class="grow"><div class="small muted">${icono} ${nom}${fuera ? ' · 🧳 tú no estás' : ''}</div>
        <b>${r ? `<a href="#/receta/${r.id}">${esc(pl.titulo)}</a>` : esc(pl.titulo)}</b>
        ${pl.pidio ? `<div class="small">🙋 ${norm(pl.pidio) === norm(m.nombre) ? 'Lo pediste tú' : 'Lo pidió ' + esc(pl.pidio)}</div>` : ''}</div>
    </div>
    ${fuera ? '' : gustoHTML(pl.titulo, r ? r.id : '')}
    ${pedido || (fuera ? '' : `<button class="linkbtn small otra" data-np="${d.fecha}:${k}">🙋 Prefiero otra cosa</button>`)}
  </div>`;
}

function viewNinos(v) {
  if (!ModoNinos.activo()) return viewList(v);
  const m = ModoNinos.get(), hoy = todayStr(), [hoyW, sigW] = ModoNinos.semanas();
  const semana = App.ninosSemana === sigW ? sigW : hoyW;
  const menu = Shared.get('menus', 'm' + semana);
  const dias = (menu?.dias || []).filter((d) => d.fecha >= hoy);
  const mias = Peticiones.mias(), vistas = new Set(ls.get('ninos_vistas', []));
  const nuevas = mias.filter((p) => p.estado !== 'pendiente' && !vistas.has(p.id));
  const inv = ls.get('invitacion');
  App.setTitle('Menú de casa', false);
  v.innerHTML = `
    <div class="card stack ninos-hola">
      <h2>¡Hola, ${esc(m.nombre)}! 👋</h2>
      <p class="small" style="margin:0">Aquí ves lo que se come en casa. ¿Te apetece algo? Pídelo y tus padres te dirán si sí.</p>
      <button class="btn" id="npedir">🙋 Pedir un plato</button>
    </div>
    ${Folder.get() ? '' : `<div class="card stack" style="margin-top:12px"><b>📶 Falta conectar este móvil</b>
      <p class="small" style="margin:0">Para ver el menú de casa hay que terminar de conectarlo con la invitación.</p>
      ${inv ? `<a class="btn" href="#/unirse/${esc(inv)}">Seguir con la invitación</a>` : '<button class="btn" data-pegar-inv>📋 Pegar la invitación</button>'}</div>`}
    ${nuevas.length ? `<div class="card stack ninos-nuevas" style="margin-top:12px"><b>📬 Te han contestado</b>
      ${nuevas.map((p) => `<div class="small">${Peticiones.paraNino(p)}: <b>${Peticiones.estadoNino(p)}</b></div>`).join('')}
      <button class="btn small secondary" id="nvale">👌 Vale</button></div>` : ''}
    <div class="seg small-seg week-seg" style="margin-top:12px">${[[hoyW, 'Esta semana'], [sigW, 'La que viene']].map(([w, l]) => `<a href="javascript:void 0" data-nw="${w}" class="${semana === w ? 'on' : ''}">${l}</a>`).join('')}</div>
    ${!menu ? `<div class="card center small">🍽️ Todavía no hay menú para ${semana === hoyW ? 'esta semana' : 'la semana que viene'}.<br>¡Pide lo que te apetezca!</div>`
      : !dias.length ? '<div class="card center small">Esta semana ya ha terminado: mira la que viene.</div>'
      : `<div class="menu-days">${dias.map((d) => `<div class="day ${d.fecha === hoy ? 'today' : ''}"><div class="dname">${mayus1(diaLargo(d.fecha))}${d.fecha === hoy ? ' <span class="muted small">· hoy</span>' : ''}</div>
          ${COMIDAS.map((k) => platoNinoHTML(d, k, m)).join('')}</div>`).join('')}</div>`}
    ${mias.length ? `<div class="section-title">Mis peticiones</div><div class="card mis-pet">
      ${mias.slice(0, 15).map((p) => `<div class="row pet-row"><span class="grow small">${Peticiones.paraNino(p)}</span><span class="pet-est small">${Peticiones.estadoNino(p)}</span>${p.estado === 'pendiente' ? `<button class="linkbtn small" data-nq="${p.id}">Quitar</button>` : ''}</div>`).join('')}</div>` : ''}
    <p class="muted small center" style="margin-top:18px">👀 Las recetas son solo para mirar: las cambian tus padres.</p>`;
  $('#npedir', v).onclick = () => pedirSheet();
  $$('[data-nw]', v).forEach((a) => (a.onclick = () => { App.ninosSemana = a.dataset.nw; App.render(); }));
  $('#nvale', v) && ($('#nvale', v).onclick = () => { ls.set('ninos_vistas', [...vistas, ...nuevas.map((p) => p.id)].slice(-300)); App.render(true); });
  bindNinos(v);
}

function viewNinosReceta(v, [id]) {
  if (!ModoNinos.activo()) return viewRecipe(v, [id]);
  const r = Store.get(id);
  if (!r) { App.setTitle('Receta', true); v.innerHTML = '<div class="empty">Esta receta aún no ha llegado a este móvil.</div>'; return; }
  App.setTitle(r.titulo, true);
  const rc = racionesPara(id), factor = rc ? rc / r.raciones : 1;
  v.innerHTML = `
    ${r.fotos.length ? `<div class="hero"><div class="gallery">${r.fotos.map((f) => `<img data-foto="${esc(f)}" alt="">`).join('')}</div></div>` : ''}
    <h2 class="rtitle">${esc(r.titulo)}</h2>
    ${r.descripcion ? `<p class="muted" style="margin:0 0 6px">${esc(r.descripcion)}</p>` : ''}
    <div class="meta">${r.tiempoTotalMin ? `<span>⏱ ${fmtDur(r.tiempoTotalMin * 60)}</span>` : ''}<span>👥 ${fmtNum(r.raciones * factor)} raciones</span><span>${r.pasos.length} pasos</span></div>
    ${gustoHTML(r.titulo, r.id)}
    <div class="detail-cols"><section>
      <div class="section-title">Ingredientes</div>
      <div class="card"><ul class="ing-list">${r.ingredientes.map((i) => {
        const q = ingQty(i, factor);
        return `<li><div class="fixed">${q != null ? fmtNum(q) : ''}</div>${i.unidad ? `<span class="unit">${esc(i.unidad)}</span>` : ''}<span class="name">${esc(i.nombre)}${i.nota ? `<span class="note">${esc(i.nota)}</span>` : ''}</span></li>`;
      }).join('')}</ul></div>
    </section><section>
      <div class="section-title">Paso a paso</div>
      <div class="card"><ol class="steps">${r.pasos.map((p) => `<li>${stepHTML(p.texto, r, factor)}${p.segundos ? `<div class="tag-tm"><span>⏱ ${fmtDur(p.segundos)}</span></div>` : ''}</li>`).join('')}</ol></div>
    </section></div>
    ${r.notas ? `<div class="section-title">Notas</div><div class="card" style="white-space:pre-wrap">${esc(r.notas)}</div>` : ''}
    <p class="muted small center" style="margin-top:16px">👀 Solo para mirar: las recetas y las cantidades las cambian tus padres.</p>`;
  bindNinos(v);
}

function viewNinosAjustes(v) {
  if (!ModoNinos.activo()) return viewSettings(v);
  const m = ModoNinos.get(), f = Folder.get(), conn = Auth.connected(), last = ls.get('last_sync'), inv = ls.get('invitacion');
  App.setTitle('Ajustes', true);
  v.innerHTML = `<div class="stack">
    <div class="card stack"><h3>👧 Modo niños</h3>
      <p class="small" style="margin:0">Este móvil es de <b>${esc(m.nombre)}</b>: ve el menú de casa y sus recetas, y puede pedir platos y decir lo que le gusta. No se puede cambiar nada.</p></div>
    <div class="card stack"><h3>Conexión</h3>
      <div class="status-line"><span class="dot ${conn && f ? 'ok' : ''}"></span>${conn && f ? 'Conectado al recetario de casa' + (ls.get('ms_user') ? ' como ' + esc(ls.get('ms_user')) : '') : conn ? 'Falta conectar con el recetario de casa' : 'Sin conectar'}</div>
      ${last && f ? `<p class="muted small" style="margin:0">Última vez: ${new Date(last).toLocaleString('es-ES')}</p>` : ''}
      ${conn && f ? '<button class="btn secondary" id="nsync">🔄 Actualizar ahora</button>' : ''}
      ${!f ? (inv ? `<a class="btn" href="#/unirse/${esc(inv)}">Seguir con la invitación</a>` : '<button class="btn" data-pegar-inv>📋 Pegar la invitación</button>') : !conn ? '<button class="btn" id="nlogin">Entrar con Microsoft</button>' : ''}
    </div>
    ${!instalada() && App.instalar ? '<button class="btn secondary" id="ninst">📲 Instalar la app</button>' : ''}
    <button class="btn secondary" id="nsalir">🔒 Quitar el modo niños</button>
    <p class="muted small center" style="margin:0">Para quitarlo hace falta el PIN de los padres · Versión ${APP_VERSION}</p>
  </div>`;
  $('#nsync', v) && ($('#nsync', v).onclick = async () => { await Sync.run({ quiet: false }); if (Sync.state === 'ok') toast('✓ Al día'); App.render(true); });
  $('#nlogin', v) && ($('#nlogin', v).onclick = () => Auth.login());
  $('#ninst', v) && ($('#ninst', v).onclick = instalarApp);
  $('#nsalir', v).onclick = async () => {
    if (!(await pinSheet())) return;
    ModoNinos.salir();
    toast('Modo niños quitado en este móvil', null, 5000);
    location.hash = '#/';
  };
}

/* ---------- Ventanas ---------- */
function abrirSheet(html) {
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card stack">${html}</div>`;
  document.body.appendChild(box);
  return box;
}

// El niño pide un plato (para un día concreto o para cualquier día)
function pedirSheet(pre = {}) {
  const hoy = todayStr(), fin = addDays(ModoNinos.semanas()[1], 6), dias = [];
  for (let f = hoy; f <= fin; f = addDays(f, 1)) dias.push(f);
  let comida = pre.comida === 'cena' ? 'cena' : 'comida';
  const nombreDia = (f) => (f === hoy ? `Hoy (${diaLargo(f)})` : f === addDays(hoy, 1) ? `Mañana (${diaLargo(f)})` : mayus1(diaLargo(f)));
  const box = abrirSheet(`
    <h3 style="margin:0">🙋 Pedir un plato</h3>
    <label class="field"><span>¿Qué te apetece?</span><input id="ptxt" list="precetas" maxlength="80" autocomplete="off" placeholder="Macarrones, pizza, croquetas…"></label>
    <datalist id="precetas">${Store.list.map((r) => `<option value="${esc(r.titulo)}">`).join('')}</datalist>
    <label class="field"><span>¿Para cuándo?</span><select id="pdia"><option value="">Cualquier día</option>${dias.map((f) => `<option value="${f}" ${pre.fecha === f ? 'selected' : ''}>${nombreDia(f)}</option>`).join('')}</select></label>
    <div class="chips" id="pcom" ${pre.fecha ? '' : 'hidden'}>${[['comida', '☀️ Comida'], ['cena', '🌙 Cena']].map(([k, l]) => `<button class="chip ${comida === k ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <p class="muted small" id="pahora" style="margin:0"></p>
    <div class="row"><button class="btn grow" id="pok">Pedirlo</button><button class="btn secondary" id="px">Cancelar</button></div>
    <p class="muted small" style="margin:0">Tus padres tienen que decir que sí: lo verás en «Mis peticiones».</p>`);
  const ahora = () => {
    const f = $('#pdia', box).value, pl = f && Peticiones.platoEn(f, comida);
    $('#pcom', box).hidden = !f;
    $('#pahora', box).textContent = pl ? `Ahora hay: ${pl.titulo}` : '';
  };
  $('#pdia', box).onchange = ahora;
  $$('#pcom [data-k]', box).forEach((b) => (b.onclick = () => { comida = b.dataset.k; $$('#pcom .chip', box).forEach((x) => x.classList.toggle('on', x === b)); ahora(); }));
  ahora();
  const cerrar = () => box.remove();
  $('#px', box).onclick = cerrar;
  box.onclick = (e) => { if (e.target === box) cerrar(); };
  $('#pok', box).onclick = () => {
    const txt = $('#ptxt', box).value.trim().replace(/\s+/g, ' ');
    if (txt.length < 2) { toast('Escribe qué te apetece'); $('#ptxt', box).focus(); return; }
    const fecha = $('#pdia', box).value || null;
    if (Peticiones.mias().some((p) => p.tipo === 'plato' && p.estado === 'pendiente' && norm(p.texto) === norm(txt) && (p.fecha || null) === fecha && (!fecha || p.comida === comida))) { toast('Eso ya lo has pedido: falta que te contesten'); return; }
    const r = Store.list.find((x) => norm(x.titulo) === norm(txt));
    Peticiones.crear({ tipo: 'plato', texto: r ? r.titulo : txt, receta: r ? r.id : null, fecha, comida: fecha ? comida : null });
    cerrar();
    App.render(true);
    toast('🙋 ¡Pedido! Cuando tus padres contesten lo verás aquí', null, 5000);
  };
  setTimeout(() => $('#ptxt', box)?.focus(), 50);
}

// PIN de los padres para quitar el modo niños (3 fallos: 30 segundos de espera)
function pinSheet() {
  return new Promise((done) => {
    if (!ModoNinos.pinBueno()) { done(true); return; } // no hay PIN puesto: no se puede quedar atrapado
    const box = abrirSheet(`
      <h3 style="margin:0">🔒 PIN de los padres</h3>
      <p class="small" style="margin:0">Para quitar el modo niños de este móvil.</p>
      <input id="pin" class="pin-in" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="••••" aria-label="PIN de los padres">
      <p class="small pin-err" id="perr" style="margin:0" hidden></p>
      <div class="row"><button class="btn grow" id="pinok">Quitar el modo niños</button><button class="btn secondary" id="pinx">Cancelar</button></div>`);
    const cerrar = (ok) => { box.remove(); done(ok); };
    const err = (t) => { const e = $('#perr', box); e.textContent = t; e.hidden = false; };
    const probar = async () => {
      const espera = (ls.get('pin_espera', 0) || 0) - Date.now();
      if (espera > 0) { err(`Demasiados intentos: espera ${Math.ceil(espera / 1000)} segundos`); return; }
      if (await ModoNinos.pinOk($('#pin', box).value)) { ls.del('pin_fallos'); cerrar(true); return; }
      const n = (ls.get('pin_fallos', 0) || 0) + 1;
      if (n >= 3) { ls.set('pin_espera', Date.now() + 30000); ls.del('pin_fallos'); } else ls.set('pin_fallos', n);
      err(n >= 3 ? 'PIN incorrecto. Espera 30 segundos para volver a probar' : 'PIN incorrecto');
      $('#pin', box).value = ''; $('#pin', box).focus();
    };
    $('#pinok', box).onclick = probar;
    $('#pin', box).onkeydown = (e) => { if (e.key === 'Enter') probar(); };
    $('#pinx', box).onclick = () => cerrar(false);
    box.onclick = (e) => { if (e.target === box) cerrar(false); };
    setTimeout(() => $('#pin', box)?.focus(), 50);
  });
}

// Los padres eligen (o cambian) su PIN; se guarda su huella en la configuración compartida
function crearPinSheet() {
  return new Promise((done) => {
    const cambiar = !!ModoNinos.pinPadres();
    const box = abrirSheet(`
      <h3 style="margin:0">🔑 ${cambiar ? 'Cambiar el PIN de los padres' : 'PIN de los padres'}</h3>
      <p class="small" style="margin:0">Hará falta para quitar el modo niños de un móvil. Elige de 4 a 8 números que no sepan los niños.</p>
      <input id="pn1" class="pin-in" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8" placeholder="PIN nuevo" aria-label="PIN nuevo">
      <input id="pn2" class="pin-in" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8" placeholder="Repítelo" aria-label="Repite el PIN">
      <p class="small pin-err" id="pnerr" style="margin:0" hidden></p>
      <div class="row"><button class="btn grow" id="pnok">Guardar el PIN</button><button class="btn secondary" id="pnx">Cancelar</button></div>`);
    const cerrar = (ok) => { box.remove(); done(ok); };
    const err = (t) => { const e = $('#pnerr', box); e.textContent = t; e.hidden = false; };
    $('#pnok', box).onclick = async () => {
      const a = $('#pn1', box).value.trim(), b = $('#pn2', box).value.trim();
      if (!/^\d{4,8}$/.test(a)) return err('Tienen que ser de 4 a 8 números');
      if (a !== b) return err('Los dos PIN no son iguales');
      Shared.setCfg({ pinPadres: await ModoNinos.huella(a) });
      toast(cambiar ? '🔑 PIN cambiado (también en los móviles de los niños)' : '🔑 PIN guardado');
      cerrar(true);
    };
    $('#pnx', box).onclick = () => cerrar(false);
    box.onclick = (e) => { if (e.target === box) cerrar(false); };
    setTimeout(() => $('#pn1', box)?.focus(), 50);
  });
}
const asegurarPin = () => (ModoNinos.pinPadres() ? Promise.resolve(true) : crearPinSheet());

// ¿Para qué hijo es? (si no está en la familia se escribe su nombre y se añade)
function elegirNinoHTML(sel) {
  const fam = Shared.list('familia').slice().sort((a, b) => esNino(b) - esNino(a));
  return `<div class="chips wrap" id="nquien">${fam.map((p) => `<button class="chip ${sel === p.id ? 'on' : ''}" data-q="${p.id}">${esc(p.nombre)}</button>`).join('')}<button class="chip ${sel === 'otro' || !fam.length ? 'on' : ''}" data-q="otro">${fam.length ? 'Otro…' : 'Escribir su nombre'}</button></div>
    <input id="nnombre" maxlength="30" placeholder="Su nombre" ${sel === 'otro' || !fam.length ? '' : 'hidden'} aria-label="Nombre">`;
}
function bindElegirNino(box, onSel) {
  $$('#nquien [data-q]', box).forEach((b) => (b.onclick = () => {
    $$('#nquien .chip', box).forEach((x) => x.classList.toggle('on', x === b));
    $('#nnombre', box).hidden = b.dataset.q !== 'otro';
    if (b.dataset.q === 'otro') $('#nnombre', box).focus();
    onSel(b.dataset.q);
  }));
}
function ninoElegido(box, sel) {
  if (sel && sel !== 'otro') { const p = Shared.get('familia', sel); if (p) return { id: p.id, nombre: p.nombre }; }
  const n = ($('#nnombre', box)?.value || '').trim();
  if (!n) return null;
  const ya = Shared.list('familia').find((p) => norm(p.nombre) === norm(n));
  if (ya) return { id: ya.id, nombre: ya.nombre };
  const p = Shared.upsert('familia', { id: uid(), nombre: n, edad: '', gusta: '', noGusta: '', alergias: '' });
  return { id: p.id, nombre: p.nombre };
}
const primerNino = () => (Shared.list('familia').find(esNino) || Shared.list('familia')[0] || {}).id || 'otro';

// Invitación para el móvil de un hijo: al abrirla se conecta y se queda en modo niños
async function invitarNinoSheet() {
  let link;
  try { toast('Preparando la invitación…', null, 0); link = await Invitar.enlaceCarpeta(); $('#toast').hidden = true; }
  catch (e) { e.needLogin ? Auth.login() : toast(e.message, null, 7000); return; }
  let sel = primerNino(), nino = null;
  const box = abrirSheet('');
  const card = $('.sheet-card', box);
  card.classList.add('invitar');
  const cerrar = () => box.remove();
  box.onclick = (e) => { if (e.target === box) cerrar(); };
  const pintaElegir = () => {
    card.innerHTML = `<h3 style="margin:0">👧 Invitar a uno de los niños</h3>
      <p class="small" style="margin:0">En su móvil o tablet solo verá el menú de casa y sus recetas, sin poder cambiar nada (ni las cantidades). Podrá pedir platos y decir qué le gusta: os llegará para que digáis que sí o que no.</p>
      <b class="small">¿Para quién es?</b>
      ${elegirNinoHTML(sel)}
      ${ModoNinos.pinPadres() ? '' : '<p class="muted small" style="margin:0">Después elegiréis el PIN de los padres: hará falta para quitar el modo niños.</p>'}
      <div class="row"><button class="btn grow" id="nsig">Siguiente</button><button class="btn secondary" id="ix">Cancelar</button></div>`;
    bindElegirNino(card, (q) => (sel = q));
    $('#ix', card).onclick = cerrar;
    $('#nsig', card).onclick = async () => {
      const n = ninoElegido(card, sel);
      if (!n) { toast('Elige para quién es'); return; }
      if (!(await asegurarPin())) { toast('Sin PIN no se puede poner el modo niños', null, 5000); return; }
      nino = n; pintaQR();
    };
  };
  const url = () => Invitar.url({ l: link, n: { i: nino.id, m: nino.nombre, p: ModoNinos.pinPadres() } });
  const pintaQR = async () => {
    card.innerHTML = `<h3 style="margin:0">👧 Invitación para ${esc(nino.nombre)}</h3>
      <p class="small" style="margin:0">Que abra este enlace en su móvil o tablet: se conecta solo al recetario de casa y se queda en <b>modo niños</b>. Tendrá que entrar con una cuenta de Microsoft (mejor la suya).</p>
      <div class="qr" id="iqr"></div>
      <p class="muted small center" style="margin:0">Con los dos móviles juntos: que lo escanee con la cámara.</p>
      <div class="row"><button class="btn grow" id="isend">📤 Enviar…</button><button class="btn secondary" id="icopy">Copiar</button></div>
      <p class="muted small" style="margin:0">Para quitar el modo niños en su móvil hará falta el PIN de los padres.</p>
      <button class="btn secondary" id="ix">Cerrar</button>`;
    $('#ix', card).onclick = cerrar;
    $('#isend', card).onclick = async () => {
      const u = url(), text = `${nino.nombre}, abre este enlace en tu móvil para ver el menú de casa 🍽️`;
      if (navigator.share) { try { await navigator.share({ title: 'Menú de casa', text, url: u }); } catch {} }
      else window.open('https://wa.me/?text=' + encodeURIComponent(text + ' ' + u), '_blank');
    };
    $('#icopy', card).onclick = async () => { try { await navigator.clipboard.writeText(url()); toast('Enlace copiado'); } catch { toast('No se ha podido copiar'); } };
    try { await Invitar.cargarQR(); const q = qrcode(0, 'M'); q.addData(url()); q.make(); $('#iqr', card).innerHTML = q.createSvgTag({ cellSize: 4, margin: 16, scalable: true, alt: 'Código QR de la invitación' }); }
    catch { $('#iqr', card) && ($('#iqr', card).innerHTML = ''); }
  };
  pintaElegir();
}

// Poner este mismo móvil en modo niños (por ejemplo, una tablet que ya estaba conectada)
function ponerModoNinosSheet() {
  let sel = primerNino();
  const box = abrirSheet(`
    <h3 style="margin:0">🔒 Poner este móvil en modo niños</h3>
    <p class="small" style="margin:0">Solo verá el menú de casa y sus recetas, sin poder cambiar nada. Para quitarlo hará falta el PIN de los padres.</p>
    <b class="small">¿De quién es este móvil?</b>
    ${elegirNinoHTML(sel)}
    <div class="row"><button class="btn grow" id="nok">Ponerlo en modo niños</button><button class="btn secondary" id="nx">Cancelar</button></div>`);
  bindElegirNino(box, (q) => (sel = q));
  $('#nx', box).onclick = () => box.remove();
  box.onclick = (e) => { if (e.target === box) box.remove(); };
  $('#nok', box).onclick = async () => {
    const n = ninoElegido(box, sel);
    if (!n) { toast('Elige de quién es'); return; }
    box.remove();
    if (!(await asegurarPin())) { toast('Sin PIN no se puede poner el modo niños', null, 5000); return; }
    ModoNinos.entrar(n);
    location.hash = '#/ninos';
    toast(`👧 Modo niños puesto: ${n.nombre}`, null, 5000);
  };
}

// Los padres dicen que sí a un plato pedido «para cualquier día»: eligen cuándo (o en el próximo menú)
function aprobarSheet(p) {
  const hoy = todayStr(), fin = addDays(ModoNinos.semanas()[1], 6), dias = [];
  for (let f = hoy; f <= fin; f = addDays(f, 1)) if (Shared.get('menus', 'm' + lunesDe(f))) dias.push(f);
  const def = dias.includes(addDays(hoy, 1)) ? addDays(hoy, 1) : dias[0] || '';
  let comida = 'comida';
  const box = abrirSheet(`
    <h3 style="margin:0">🙋 ${esc(p.quien)} pide ${esc(p.texto)}</h3>
    <label class="field"><span>¿Cuándo lo ponéis?</span><select id="adia">${dias.map((f) => `<option value="${f}" ${f === def ? 'selected' : ''}>${f === hoy ? 'Hoy' : f === addDays(hoy, 1) ? 'Mañana' : mayus1(diaLargo(f))}</option>`).join('')}<option value="" ${def ? '' : 'selected'}>En el próximo menú que hagáis</option></select></label>
    <div class="chips" id="acom">${[['comida', '☀️ Comida'], ['cena', '🌙 Cena']].map(([k, l]) => `<button class="chip ${comida === k ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>
    <p class="muted small" id="aahora" style="margin:0"></p>
    <div class="row"><button class="btn grow" id="aok">Sí, ponerlo</button><button class="btn secondary" id="ax">Cancelar</button></div>`);
  const ahora = () => {
    const f = $('#adia', box).value, pl = f && Peticiones.platoEn(f, comida);
    $('#acom', box).hidden = !f;
    $('#aahora', box).textContent = pl ? `Ahora hay ${pl.titulo}: se cambia por ${p.texto}` : f ? 'Ese día aún no hay nada puesto' : '';
  };
  $('#adia', box).onchange = ahora;
  $$('#acom [data-k]', box).forEach((b) => (b.onclick = () => { comida = b.dataset.k; $$('#acom .chip', box).forEach((x) => x.classList.toggle('on', x === b)); ahora(); }));
  ahora();
  $('#ax', box).onclick = () => box.remove();
  box.onclick = (e) => { if (e.target === box) box.remove(); };
  $('#aok', box).onclick = () => { const f = $('#adia', box).value; box.remove(); hechoAprobar(p, f ? { fecha: f, comida } : null); };
}
function hechoAprobar(p, donde) {
  const undo = Peticiones.aprobar(p.id, donde);
  if (!undo) return;
  const q = Shared.get('peticiones', p.id) || p;
  const msg = p.tipo !== 'plato' ? (q.estado === 'aplicada' ? `✔ Apuntado: a ${p.quien} ${p.tipo === 'gusta' ? 'le gusta' : 'no le gusta'} ${p.texto}` : `✔ Hecho (añade a ${p.quien} en Planes → Familia para que el menú lo tenga en cuenta)`)
    : q.estado === 'aplicada' ? `✔ ${p.texto} en el menú: ${Peticiones.cuando(q)}`
    : q.fecha ? `✔ Hecho: irá en ${Peticiones.cuando(q)} cuando hagáis ese menú` : '✔ Hecho: irá en el próximo menú que hagáis';
  App.render(true);
  toast(msg, { label: 'Deshacer', fn: () => { undo(); App.render(true); } }, 7000);
}

/* ---------- En el móvil de los padres ---------- */
// Tarjeta «Los niños piden» (inicio y menú de la semana)
function peticionesHTML(semana) {
  if (ModoNinos.activo()) return '';
  let ps = Peticiones.pendientes(), prox = [];
  if (semana) {
    const fin = addDays(semana, 6);
    ps = ps.filter((p) => p.tipo === 'plato' && (!p.fecha || (p.fecha >= semana && p.fecha <= fin)));
    prox = Peticiones.todas().filter((p) => p.tipo === 'plato' && p.estado === 'aprobada' && (!p.fecha || (p.fecha >= semana && p.fecha <= fin && p.fecha >= todayStr())));
  }
  if (!ps.length && !prox.length) return '';
  return `<div class="card pet-card${semana ? '' : ' home-alert'}">
    ${ps.length ? `<div class="row al-head"><b class="grow">🙋 Los niños piden</b>${ps.length > 1 ? `<span class="small muted">${ps.length}</span>` : ''}</div>
      ${ps.map((p) => `<div class="row al-row pet-row"><span class="grow small">${Peticiones.paraPadres(p)}</span><span class="al-acts"><button class="btn small ok" data-pet-si="${p.id}">Sí</button><button class="btn small secondary" data-pet-no="${p.id}">No</button></span></div>`).join('')}` : ''}
    ${prox.length ? `<p class="small" style="margin:${ps.length ? '8px' : '0'} 0 0">🙋 Aprobado, entrará en el próximo menú que hagáis: ${prox.map((p) => `${esc(p.texto)} (${esc(p.quien)}${p.fecha ? ', ' + esc(Peticiones.cuando(p)) : ''})`).join('; ')}</p>` : ''}
  </div>`;
}
document.addEventListener('click', (e) => {
  const si = e.target.closest('[data-pet-si]'), no = e.target.closest('[data-pet-no]');
  if ((!si && !no) || ModoNinos.activo()) return;
  e.preventDefault();
  if (si) {
    const p = Shared.get('peticiones', si.dataset.petSi);
    if (!p) return;
    if (p.tipo === 'plato' && !p.fecha) aprobarSheet(p); else hechoAprobar(p);
    return;
  }
  const p = Shared.get('peticiones', no.dataset.petNo), undo = Peticiones.rechazar(no.dataset.petNo);
  if (!undo) return;
  App.render(true);
  toast(`Le diremos a ${p.quien} que esta vez no`, { label: 'Deshacer', fn: () => { undo(); App.render(true); } }, 7000);
});

// Tarjeta en Ajustes
function ninosAjustesHTML() {
  const f = Folder.get(), n = Peticiones.pendientes().length;
  return `<div class="card stack">
    <h3>👧 Modo niños</h3>
    <p class="small" style="margin:0">En el móvil o la tablet de los niños: solo ven el menú y sus recetas, sin poder cambiar nada. Pueden pedir platos y decir qué les gusta, y os llega para que digáis que sí o que no.</p>
    ${n ? `<a class="small" href="#/">🙋 ${n} ${n === 1 ? 'petición' : 'peticiones'} sin contestar ›</a>` : ''}
    ${f ? '<button class="btn secondary" data-ninos="invitar">👧 Invitar a uno de los niños</button>' : ''}
    <button class="btn secondary" data-ninos="este">🔒 Poner este móvil en modo niños</button>
    <button class="btn secondary" data-ninos="pin">🔑 ${ModoNinos.pinPadres() ? 'Cambiar' : 'Poner'} el PIN de los padres</button>
  </div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ninos]');
  if (!b || ModoNinos.activo()) return;
  e.preventDefault();
  const a = b.dataset.ninos;
  if (a === 'invitar') invitarNinoSheet();
  else if (a === 'este') ponerModoNinosSheet();
  else if (a === 'pin') crearPinSheet().then((ok) => ok && App.render(true));
});

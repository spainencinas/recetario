'use strict';
/* =====================================================================
   Recetario — ticket de la compra:
   foto (cámara o galería) del ticket → la IA lo lee → se añade solo
   al inventario: lo fresco a la nevera, lo congelado al congelador y
   el resto a la despensa, con caducidad estimada. Después se puede
   cambiar de sitio, quitar o deshacer. Un ticket repetido no se suma
   dos veces (tampoco entre los dos móviles).
   ===================================================================== */

const LUGARES_OK = ['nevera', 'congelador', 'despensa'];
const esFecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '');
const fechaCorta = (f) => new Date(f + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
const euros = (n) => n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
// cantidad exacta del ticket: 0,754 kg → 754 g; 1.2 kg → 1,2 kg
function cantTicket(p) {
  if (p.cantidad == null) return '';
  const u = norm(p.unidad);
  if ((u === 'kg' || u === 'l') && p.cantidad < 1) return `${Math.round(p.cantidad * 1000)} ${u === 'kg' ? 'g' : 'ml'}`;
  return `${p.cantidad.toLocaleString('es-ES', { maximumFractionDigits: 2 })} ${p.unidad}`.trim();
}

// Cómo convertir lo comprado en cosas del inventario (para el ticket y para la lista de la compra)
const REGLAS_PRODUCTOS = `- "nombre": claro, como lo diría una persona («Leche semidesnatada», «Pechuga de pollo en filetes», «Espinacas»), sin marca salvo que importe. Si ya está en el inventario, usa exactamente ese nombre.
- "cantidad" y "unidad": lo total comprado en la unidad más útil para cocinar. Si son varias unidades de un envase de tamaño conocido, multiplica (2 × leche 1 L = 2 l; 3 × tomate frito 210 g = 630 g). Lo que se vende a peso, en kg o g (0,754 kg). Si no se sabe el tamaño, en ud (huevos 12 ud, yogures 8 ud, lechugas 2 ud).
- "lugar", donde lo guarda una familia española:
  · "congelador": todo lo que se vende congelado (CONG., CONGEL., ULTRACONG., helados, hielo, verduras, pescado, masas o platos congelados).
  · "nevera": lo fresco o refrigerado: carne, pescado y marisco frescos, embutido y fiambre, quesos, yogures y postres lácteos, leche fresca, mantequilla, huevos, nata fresca, masas refrigeradas, platos preparados y zumos refrigerados, verdura de hoja, setas y frutas delicadas (fresas, frambuesas, uvas…).
  · "despensa": lo que no necesita frío hasta abrirlo: leche y nata UHT en brik, bebidas, conservas, pasta, arroz, legumbres, harina, azúcar, aceite, especias, galletas, cereales, café, cacao, pan y bollería, patatas, cebollas, ajos y la fruta de frutero (plátanos, naranjas, manzanas…).
- "caduca": fecha estimada desde el día de la compra (la fecha del ticket o, si no hay, hoy): carne y pescado frescos 2-3 días (picada 1-2), embutido envasado 15-20, queso fresco 7, queso curado 60, yogures 20, huevos 25, leche fresca 6, verdura 5-7, fruta 5-10, pan 3, pan de molde 15, congelado 90; lo demás de despensa sin fecha (null).
- No añadas lo que no es comida ni bebida (bolsas, limpieza, higiene, droguería, mascotas…) ni descuentos, totales, IVA o pagos: pon lo que no sea comida en "omitidos".
- Si una línea no se lee bien o no está claro, haz tu mejor suposición y pon "dudoso": true.`;
Object.assign(Gemini, {
  async ticket(fotos) {
    const prompt = `Eres el asistente de cocina de una casa en España. Hoy es ${todayStr()}.
Te paso ${fotos.length > 1 ? `${fotos.length} fotos del mismo ticket de la compra, por partes y en orden (no repitas productos que salgan en dos fotos)` : 'la foto de un ticket de la compra'}.
${inventarioTexto()}
Lee cada línea de producto y conviértela en lo que entra en casa:
${REGLAS_PRODUCTOS}
Devuelve SOLO JSON:
{"tienda": "nombre del supermercado o null", "fecha": "AAAA-MM-DD del ticket o null", "total": número o null,
 "productos": [{"linea": "texto de la línea en el ticket", "nombre": "...", "cantidad": número o null, "unidad": "g|kg|ml|l|ud|paquete|bote|lata|...", "lugar": "nevera|congelador|despensa", "caduca": "AAAA-MM-DD o null", "dudoso": false}],
 "omitidos": ["Bolsa de plástico", "..."]}`;
    const parts = [{ text: prompt }];
    fotos.forEach((b64, n) => { if (fotos.length > 1) parts.push({ text: `Foto ${n + 1} de ${fotos.length}` }); parts.push({ inline_data: { mime_type: 'image/jpeg', data: b64 } }); });
    return this.call(parts, { timeout: 150000 });
  },
  async compraInventario(lineas) {
    const prompt = `Eres el asistente de cocina de una casa en España. Hoy es ${todayStr()}.
Esto se acaba de comprar, tal como estaba apuntado en la lista de la compra:
${lineas.map((l) => '- ' + l).join('\n')}
${inventarioTexto()}
Convierte cada línea en lo que entra en casa:
${REGLAS_PRODUCTOS}
Devuelve SOLO JSON:
{"productos": [{"linea": "la línea de la lista tal cual", "nombre": "...", "cantidad": número o null, "unidad": "g|kg|ml|l|ud|paquete|bote|lata|...", "lugar": "nevera|congelador|despensa", "caduca": "AAAA-MM-DD o null", "dudoso": false}],
 "omitidos": ["lo que no es comida ni bebida, tal cual"]}`;
    return this.call([{ text: prompt }], { timeout: 90000 });
  },
});

/* ---------- Añadir al inventario, quitar y deshacer ---------- */
function ticketLeer(res, id) {
  const tienda = String(res?.tienda || '').trim();
  const fecha = esFecha(res?.fecha) ? res.fecha : null;
  const total = parseNum(res?.total) || null;
  const productos = (Array.isArray(res?.productos) ? res.productos : []).filter((p) => p && String(p.nombre || '').trim()).map((p) => {
    const lugar = LUGARES_OK.includes(p.lugar) ? p.lugar : 'nevera';
    const caduca = esFecha(p.caduca) ? p.caduca : '';
    return { linea: String(p.linea || '').trim(), nombre: cap(String(p.nombre).trim()), cantidad: parseNum(p.cantidad), unidad: String(p.unidad || '').trim(), lugar, caduca, lugarIA: lugar, caducaIA: caduca, dudoso: !!p.dudoso, entry: null, quitado: false };
  });
  const omitidos = (Array.isArray(res?.omitidos) ? res.omitidos : []).map((x) => String(x || '').trim()).filter(Boolean);
  const firma = tienda && fecha && total ? norm(`${tienda}|${fecha}|${total.toFixed(2)}`) : null;
  return { id, tienda, fecha, total, firma, productos, omitidos, aplicado: false, duplicado: null };
}
function ticketAplicar(t) {
  for (const p of t.productos) if (!p.quitado && !p.entry) p.entry = applyChange({ accion: 'añadir', nombre: p.nombre, cantidad: p.cantidad, unidad: p.unidad, lugar: p.lugar, caduca: p.caduca });
  t.aplicado = true;
  // registro compartido para no sumar dos veces el mismo ticket; los de hace más de 90 días se olvidan
  const limite = addDays(todayStr(), -90);
  Shared.list('tickets').filter((x) => (x.cuando || '') < limite).forEach((x) => Shared.remove('tickets', x.id));
  if (t.firma) Shared.upsert('tickets', { id: t.id, firma: t.firma, tienda: t.tienda, fecha: t.fecha, total: t.total, n: t.productos.length, cuando: nowISO() });
}
// Quita del inventario lo que añadió esta línea (resta la cantidad; si era nuevo y no queda nada, lo borra)
function ticketQuitar(p) {
  const e = p.entry;
  p.entry = null; p.quitado = true;
  if (!e) return;
  const it = Shared.get('inventario', e.id);
  if (!it) return;
  const b1 = toBase(it.cantidad, it.unidad, it.nombre), b2 = toBase(p.cantidad, p.unidad, p.nombre);
  if (b1 && b2 && b1.base === b2.base) {
    const left = b1.q - b2.q;
    if (left <= 0.0001) Shared.remove('inventario', it.id);
    else { Object.assign(it, fromBase(left, b1.base)); if (e.antes) it.caduca = e.antes.caduca; Shared.upsert('inventario', it); }
  } else if (e.antes) Shared.upsert('inventario', { ...e.antes });
  else Shared.remove('inventario', it.id);
}
function ticketMover(p, lugar) {
  if (p.lugar === lugar) return;
  ticketQuitar(p);
  p.lugar = lugar;
  p.caduca = lugar === 'congelador' ? addDays(todayStr(), 90) : p.lugarIA !== 'congelador' ? p.caducaIA : '';
  p.quitado = false;
  p.entry = applyChange({ accion: 'añadir', nombre: p.nombre, cantidad: p.cantidad, unidad: p.unidad, lugar: p.lugar, caduca: p.caduca });
}

Object.assign(RUNNERS, {
  async inv_ticket(i) {
    // si la app se cerró justo después de añadirlo, no se vuelve a sumar al reanudar la tarea
    const hechos = ls.get('tickets_hechos', {});
    if (hechos[i.ticketId]) return hechos[i.ticketId];
    const t = ticketLeer(await Gemini.ticket(i.fotos), i.ticketId);
    const previo = t.firma && Shared.list('tickets').find((x) => x.firma === t.firma);
    if (previo) t.duplicado = { cuando: previo.cuando };
    else if (t.productos.length) ticketAplicar(t);
    ls.set('tickets_hechos', Object.fromEntries([...Object.entries(hechos).slice(-4), [i.ticketId, t]]));
    return t;
  },
});
Object.assign(JOB_OPENERS, {
  inv_ticket: (j) => { ls.set('inv_ticket', j.result); Jobs.remove(j.id); go('#/inventario/ticketok'); },
});

/* ---------- Lista de la compra → inventario ---------- */
// Lo comprado se añade al inventario y sale de la lista (si se deshace, vuelve a la lista)
function compraAplicar(t, ids) {
  t.origen = 'compra';
  if (!t.productos.length && !t.omitidos.length) return t; // no ha salido nada: no se toca la lista
  ticketAplicar(t);
  t.compraQuitada = ids.filter((id) => Shared.get('compra', id));
  t.compraQuitada.forEach((id) => Shared.remove('compra', id));
  return t;
}
Object.assign(RUNNERS, {
  async inv_compra(i) {
    const hechos = ls.get('tickets_hechos', {});
    if (hechos[i.ticketId]) return hechos[i.ticketId];
    const t = compraAplicar(ticketLeer(await Gemini.compraInventario(i.lineas), i.ticketId), i.ids);
    ls.set('tickets_hechos', Object.fromEntries([...Object.entries(hechos).slice(-4), [i.ticketId, t]]));
    return t;
  },
});
Object.assign(JOB_OPENERS, {
  inv_compra: (j) => { ls.set('inv_ticket', j.result); Jobs.remove(j.id); go('#/inventario/ticketok'); },
});
// Sin clave de Gemini: se interpreta cada línea aquí mismo («Leche · 2 briks de 1 L», «1 kg de naranjas», «2 cebollas»…)
const SECCION_LUGAR = { 'Carne': ['nevera', 3], 'Pescado y marisco': ['nevera', 2], 'Lácteos y huevos': ['nevera', 15], 'Frutas y verduras': ['nevera', 6], 'Panadería': ['despensa', 3], 'Congelados': ['congelador', 90], 'Despensa': ['despensa', 0], 'Otros': ['despensa', 0] };
const FRUTERO = /platano|naranja|mandarina|manzana|patata|cebolla|\bajos?\b|limon|aguacate|melon|sandia|pina|boniato|calabaza/;
function cantidadDe(q) {
  q = norm(q).replace(/(\d),(\d)/g, '$1.$2').trim();
  if (/media docena/.test(q)) return [6, 'ud'];
  let m = q.match(/^(\d+(?:\.\d+)?)\s*docenas?/); if (m) return [+m[1] * 12, 'ud'];
  m = q.match(/^(\d+(?:\.\d+)?)\s+[a-z]+\s+de\s+(\d+(?:\.\d+)?)\s*(kg|g|l|ml)\b/); if (m) return [+m[1] * +m[2], m[3]];
  m = q.match(/^(\d+(?:\.\d+)?)\s*(kg|g|l|ml)\b/); if (m) return [+m[1], m[2]];
  m = q.match(/^(\d+(?:\.\d+)?)\s*(?:(unidad(?:es)?|ud)\b|([a-z]+))?/);
  if (m) return [+m[1], m[3] ? m[3].replace(/s$/, '') : 'ud']; // botes → bote, latas → lata
  return [null, ''];
}
function compraLocal(lineas) {
  return lineas.map((linea) => {
    let nombre = linea.trim(), cantidad = null, unidad = '';
    let m = nombre.match(/^(.*?)\s*·\s*(.+)$/);
    if (m) { nombre = m[1]; [cantidad, unidad] = cantidadDe(m[2]); }
    else if ((m = nombre.match(/^(\d+(?:[.,]\d+)?)\s*(kg|g|l|ml)?\s+(?:de\s+)?(.+)$/i))) { cantidad = parseNum(m[1]); unidad = (m[2] || 'ud').toLowerCase(); nombre = m[3]; }
    const n = norm(nombre + ' ' + linea);
    let [lugar, dias] = SECCION_LUGAR[seccionDe(nombre)] || SECCION_LUGAR.Otros;
    if (FRUTERO.test(n) && lugar === 'nevera') { lugar = 'despensa'; dias = 10; }
    if (/brik|uht/.test(n) && /leche|nata|caldo|bebida/.test(n)) { lugar = 'despensa'; dias = 0; }
    return { linea, nombre: cap(nombre.trim()), cantidad, unidad, lugar, caduca: dias ? addDays(todayStr(), dias) : null, dudoso: false };
  });
}
// Desde la lista de la compra: con la IA si hay clave; si no, aquí mismo
function compraAlInventario(items, v) {
  if (!items.length) return;
  const lineas = items.map((c) => c.texto), ids = items.map((c) => c.id), ticketId = uid();
  if (!Gemini.key()) {
    ls.set('inv_ticket', compraAplicar(ticketLeer({ productos: compraLocal(lineas), omitidos: [] }, ticketId), ids));
    location.hash = '#/inventario/ticketok';
    return;
  }
  runJobInView(v, 'inv_compra', 'Compra al inventario', { ticketId, lineas, ids }, 'Pasando la compra al inventario…');
}

/* ---------- Hacer la foto ---------- */
function viewTicket(v) {
  App.setTitle('Ticket de la compra', true);
  if (Jobs.list.some((j) => j.tipo === 'inv_ticket' && j.estado === 'trabajando')) {
    v.innerHTML = '<div class="center" style="padding:40px 10px"><div class="spinner"></div><p>Leyendo el ticket…</p><p class="small">Puedes usar otra parte de la app; te aviso cuando esté en el inventario.</p></div>';
    return;
  }
  const fotos = [];
  const draw = () => {
    v.innerHTML = `<div class="card stack">
      <p class="small" style="margin:0">Haz una foto al ticket entero, bien estirado y con buena luz. Si es muy largo, hazle varias fotos por partes, de arriba abajo.</p>
      ${fotos.length ? `<div class="photos">${fotos.map((f, n) => `<div class="ph" style="background-image:url('${f.url}')"><button data-del="${n}" aria-label="Quitar foto">×</button></div>`).join('')}</div>` : ''}
      <div class="row">
        <label class="btn ${fotos.length ? 'secondary' : ''} grow">📷 ${fotos.length ? 'Otra foto' : 'Hacer foto'}<input type="file" accept="image/*" capture="environment" hidden id="cam"></label>
        <label class="btn secondary grow">🖼 De la galería<input type="file" accept="image/*" multiple hidden id="gal"></label>
      </div>
      ${fotos.length ? '<button class="btn btn-big" id="go">🧾 Añadir al inventario</button>' : ''}
      <p class="muted small" style="margin:0">Se añade solo: lo fresco a la nevera, lo congelado al congelador y el resto a la despensa. Luego puedes cambiar de sitio o quitar lo que quieras.</p>
      ${!Gemini.key() ? '<p class="muted small" style="margin:0">Necesita la clave de Gemini (<a href="#/ajustes">Ajustes</a>).</p>' : ''}
    </div>`;
    const add = async (files) => {
      for (const f of files) {
        if (fotos.length >= 4) { toast('Como mucho 4 fotos por ticket'); break; }
        try { const blob = await resizeImage(f, 2400, 0.85); fotos.push({ b64: await blobToBase64(blob), url: URL.createObjectURL(blob) }); } catch (e) { toast(e.message); }
      }
      draw();
    };
    $('#cam', v).onchange = (e) => add([...e.target.files]);
    $('#gal', v).onchange = (e) => add([...e.target.files]);
    $$('[data-del]', v).forEach((b) => b.onclick = () => { fotos.splice(+b.dataset.del, 1); draw(); });
    $('#go', v) && ($('#go', v).onclick = () => {
      if (!Gemini.key()) { location.hash = '#/ajustes'; return; }
      runJobInView(v, 'inv_ticket', 'Ticket de la compra', { ticketId: uid(), fotos: fotos.map((f) => f.b64) }, 'Leyendo el ticket…');
    });
  };
  draw();
}

/* ---------- Lo que se ha añadido ---------- */
function viewTicketResult(v) {
  const t = ls.get('inv_ticket');
  if (!t) { location.hash = '#/inventario'; return; }
  const deCompra = t.origen === 'compra';
  App.setTitle(deCompra ? 'Compra al inventario' : 'Ticket de la compra', true);
  const save = () => ls.set('inv_ticket', t);
  const draw = () => {
    const P = t.productos, activos = P.filter((p) => !p.quitado);
    const meta = [t.tienda, t.fecha && fechaCorta(t.fecha), t.total && euros(t.total)].filter(Boolean).join(' · ');
    // cosas de la lista de la compra que salen en el ticket
    const compra = t.aplicado && !deCompra ? Shared.list('compra').filter((c) => !c.hecho && activos.some((p) => matchScore(c.texto, p.nombre) > 0)) : [];
    let head;
    if (!P.length && deCompra) head = `<div class="card stack"><b>No he añadido nada al inventario</b><p class="small" style="margin:0">${t.omitidos.length ? 'Nada de lo marcado era comida; lo he quitado de la lista de la compra.' : 'No he sabido convertir lo marcado. Sigue en la lista de la compra.'}</p><a class="btn" href="#/compra">Volver a la lista</a></div>`;
    else if (!P.length) head = `<div class="card stack"><b>No he podido leer productos en el ticket</b><p class="small" style="margin:0">Prueba con otra foto más cerca, con más luz y con el ticket bien estirado.</p><a class="btn" href="#/inventario/ticket">📷 Probar otra vez</a></div>`;
    else if (!t.aplicado) head = `<div class="card alert-card stack"><b>⚠ Este ticket ya se añadió${t.duplicado?.cuando ? ' el ' + fechaCorta(t.duplicado.cuando.slice(0, 10)) : ''}</b>
      <p class="small" style="margin:0">${meta ? esc(meta) + '. ' : ''}No lo he vuelto a sumar para no tenerlo repetido en el inventario.</p>
      <button class="btn secondary" id="again">Añadirlo otra vez de todas formas</button></div>`;
    else head = `<div class="card"><b>✓ ${activos.length === 1 ? 'He añadido 1 producto' : `He añadido ${activos.length} productos`} al inventario</b>${meta ? `<div class="muted small">${esc(meta)}</div>` : ''}${deCompra && t.compraQuitada?.length ? `<div class="muted small">${t.compraQuitada.length === 1 ? 'Lo he quitado' : 'Los he quitado'} de la lista de la compra.</div>` : ''}
      ${P.some((p) => p.dudoso && !p.quitado) ? '<p class="small" style="margin:6px 0 0">Revisa los marcados con <span class="cad amber">revisar</span>: no se leían bien.</p>' : ''}</div>`;
    const fila = (p, n) => `<li class="${p.quitado ? 'quitado' : ''}">
      <div class="grow">
        <div><b>${esc(p.nombre)}</b>${p.cantidad != null ? `<span class="muted small"> · ${esc(cantTicket(p))}</span>` : ''}${p.dudoso ? ' <span class="cad amber">revisar</span>' : ''}</div>
        ${p.linea && norm(p.linea) !== norm(`${p.nombre} · ${cantTicket(p)}`) ? `<div class="tk-linea">${esc(p.linea)}</div>` : ''}
        ${t.aplicado ? `<div class="tk-ctrl">${p.quitado ? `<button class="btn small secondary" data-re="${n}">Volver a añadir</button>`
          : `<select data-mv="${n}" aria-label="Dónde se guarda ${esc(p.nombre)}">${LUGARES_OK.map((k) => `<option value="${k}" ${p.lugar === k ? 'selected' : ''}>${LUGARES[k]}</option>`).join('')}</select>${cadBadge({ caduca: p.caduca })}`}</div>` : ''}
      </div>
      ${t.aplicado && !p.quitado ? `<button class="icon-btn" data-un="${n}" aria-label="Quitar ${esc(p.nombre)} del inventario">${ICON.x}</button>` : ''}
    </li>`;
    v.innerHTML = `${head}
      ${LUGARES_OK.map((k) => {
        const items = P.map((p, n) => [p, n]).filter(([p]) => p.lugar === k);
        return items.length ? `<section class="card inv-sec tk-sec"><h3>${LUGARES[k]} <span class="muted small">${items.filter(([p]) => !p.quitado).length}</span></h3><ul class="inv tk">${items.map(([p, n]) => fila(p, n)).join('')}</ul></section>` : '';
      }).join('')}
      ${t.omitidos.length ? `<p class="muted small">No he añadido (no es comida): ${esc(t.omitidos.join(', '))}.</p>` : ''}
      ${compra.length ? `<div class="card stack"><b>🛒 Esto estaba en la lista de la compra</b>
        <ul class="cambios">${compra.map((c) => `<li class="add"><label><input type="checkbox" data-cp="${c.id}" checked><span>${esc(c.texto)}</span></label></li>`).join('')}</ul>
        <button class="btn secondary" id="tachar">✓ Tachar lo comprado</button></div>` : ''}
      <div class="row" style="margin-top:12px">${t.aplicado && (activos.length || t.compraQuitada?.length) ? '<button class="btn secondary" id="undo">↩ Deshacer todo</button>' : ''}${deCompra ? '<a class="btn secondary" href="#/compra">Lista de la compra</a>' : ''}<a class="btn grow" href="#/inventario">Ver inventario</a></div>`;

    $('#again', v) && ($('#again', v).onclick = () => { ticketAplicar(t); save(); toast('Añadido al inventario'); draw(); });
    $$('[data-mv]', v).forEach((s) => s.onchange = () => { const p = P[+s.dataset.mv]; ticketMover(p, s.value); save(); toast(`${p.nombre}: ${LUGARES[p.lugar]}`); draw(); });
    $$('[data-un]', v).forEach((b) => b.onclick = () => {
      const p = P[+b.dataset.un]; ticketQuitar(p); save(); draw();
      toast(`${p.nombre} quitado del inventario`, { label: 'Deshacer', fn: () => { p.quitado = false; ticketAplicar(t); save(); draw(); } });
    });
    $$('[data-re]', v).forEach((b) => b.onclick = () => { P[+b.dataset.re].quitado = false; ticketAplicar(t); save(); draw(); });
    $('#undo', v) && ($('#undo', v).onclick = () => {
      if (!confirm(deCompra ? '¿Quitar esto del inventario y devolverlo a la lista de la compra?' : '¿Quitar del inventario todo lo de este ticket?')) return;
      [...P].reverse().forEach(ticketQuitar);
      Shared.remove('tickets', t.id);
      (t.compraQuitada || []).forEach((id) => { const c = (Shared.data.compra || []).find((x) => x.id === id); if (c) { c._del = false; Shared.upsert('compra', c); } });
      ls.del('inv_ticket');
      toast(deCompra ? 'Quitado del inventario y devuelto a la lista' : 'Ticket quitado del inventario');
      location.hash = deCompra ? '#/compra' : '#/inventario';
    });
    $('#tachar', v) && ($('#tachar', v).onclick = () => {
      const ids = $$('[data-cp]', v).filter((c) => c.checked).map((c) => c.dataset.cp);
      ids.forEach((id) => { const c = Shared.get('compra', id); if (c) { c.hecho = true; Shared.upsert('compra', c); } });
      toast(ids.length === 1 ? 'Tachado de la lista de la compra' : `${ids.length} cosas tachadas de la lista de la compra`);
      draw();
    });
  };
  draw();
}

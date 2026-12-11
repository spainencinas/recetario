'use strict';
/* =====================================================================
   Recetario — asistente por voz (pantalla principal):
   se dice (o se escribe) lo que se quiere y la IA lo convierte en
   acciones: inventario, crear o cambiar recetas, menú de la semana,
   compra, temporizadores, eventos o abrir una receta para cocinar.
   Antes de hacer nada se enseña lo que ha entendido.
   ===================================================================== */

const DIAS_ES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const VOZ = { previews: new Map() }; // vista previa de los cambios de receta (no se repite la consulta)

function vozEjemplos() {
  const rs = Store.list.filter((r) => !r._deleted);
  const a = rs[0]?.titulo, b = rs[1]?.titulo || a;
  return [
    ['📦', 'Inventario', ['He comprado un kilo de pollo y dos bolsas de espinacas', 'Se han acabado los huevos y he congelado el pan']],
    ['📖', 'Recetas', ['Crea una receta de croquetas de jamón para 6 personas', a ? `A «${a}» ponle menos sal y 5 minutos más de cocción` : 'A las lentejas ponles menos sal y 5 minutos más']],
    ['🍳', 'Cocinar', [b ? `Quiero hacer «${b}» para 12` : 'Quiero hacer lentejas para 12', 'Pon un temporizador de 12 minutos para la pasta']],
    ['📅', 'Menú', ['El jueves cenamos pizza casera', 'Haz el menú de la semana que viene con más pescado']],
    ['🛒', 'Compra', ['Añade a la compra leche, pan y dos kilos de naranjas']],
    ['🧳', 'Quién come en casa', [`Esta semana ${Shared.list('familia')[0]?.nombre || 'Pablo'} está fuera`, 'Mañana los niños comen en casa de los abuelos']],
    ['🎉', 'Eventos', [a ? `Para Nochebuena somos 20 y haremos «${a}»` : 'Para Nochebuena somos 20']],
  ];
}

/* ---------- Dictado: voz del móvil a texto, o grabación para la IA ---------- */
function dictado(mic, hint, ta, onAudio) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, listening = false, base = '', recording = false;
  const idle = SR ? 'Toca para hablar' : 'Toca para grabar';
  hint.textContent = idle;
  const stopSR = () => { listening = false; mic.classList.remove('rec'); mic.innerHTML = ICON.mic; hint.textContent = 'Toca para seguir hablando'; try { rec && rec.stop(); } catch {} };
  const startSR = () => {
    rec = new SR(); rec.lang = 'es-ES'; rec.continuous = true; rec.interimResults = true;
    base = ta.value ? ta.value.trim() + ' ' : '';
    rec.onresult = (e) => {
      let fin = '', tmp = '';
      for (let k = 0; k < e.results.length; k++) { const t = e.results[k][0].transcript; if (e.results[k].isFinal) fin += t + ' '; else tmp += t; }
      ta.value = (base + fin + tmp).trim();
    };
    rec.onerror = (e) => {
      // sin permiso, sin micrófono o sin internet: no reintentar en bucle
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopSR(); hint.textContent = 'Permite el micrófono para dictar'; }
      else if (['network', 'audio-capture', 'language-not-supported'].includes(e.error)) { stopSR(); hint.textContent = e.error === 'network' ? 'El dictado necesita internet: escríbelo aquí' : 'No puedo usar el micrófono: escríbelo aquí'; }
    };
    rec.onend = () => { if (listening && document.body.contains(mic)) { base = ta.value ? ta.value.trim() + ' ' : ''; try { rec.start(); } catch {} } };
    try { rec.start(); listening = true; mic.classList.add('rec'); mic.innerHTML = ICON.stop; hint.textContent = 'Escuchando… toca para parar'; } catch { hint.textContent = idle; }
  };
  mic.onclick = async () => {
    if (SR) { listening ? stopSR() : startSR(); return; }
    if (!recording) {
      try { await Recorder.start(); } catch { toast('Permite el micrófono para grabar'); return; }
      recording = true; mic.classList.add('rec'); mic.innerHTML = ICON.stop; hint.textContent = 'Grabando… toca para terminar';
    } else {
      recording = false; mic.classList.remove('rec'); mic.innerHTML = ICON.mic; hint.textContent = idle;
      onAudio(await Recorder.stop());
    }
  };
  const stop = () => { if (listening) stopSR(); };
  window.addEventListener('hashchange', stop, { once: true });
  return { SR: !!SR, start: () => { if (SR && !listening) startSR(); }, stop };
}

/* ---------- La IA convierte lo dicho en acciones ---------- */
Object.assign(Gemini, {
  async asistente(input) {
    const hoy = new Date();
    const diaDe = (d) => DIAS_ES[(d.getDay() + 6) % 7].toLowerCase();
    const proximos = Array.from({ length: 14 }, (_, n) => { const d = new Date(hoy); d.setDate(d.getDate() + n); return `${diaDe(d)} ${localISO(d)}${n === 0 ? ' (hoy)' : n === 1 ? ' (mañana)' : ''}`; }).join(', ');
    const semana = mondayOf(hoy);
    const menus = [semana, addDays(semana, 7)].map((s) => Shared.get('menus', 'm' + s)).filter(Boolean)
      .flatMap((m) => m.dias.map((d) => `${d.fecha}: comida ${d.comida?.titulo || '—'}; cena ${d.cena?.titulo || '—'}`)).join(' | ');
    const eventos = Shared.list('eventos').filter((e) => !e.fecha || e.fecha >= todayStr()).map((e) => ({ id: e.id, nombre: e.nombre, fecha: e.fecha || null, personas: e.invitados || null }));
    const rc = racionesCasa();
    const reglasInv = (CAMBIOS_REGLAS.split('Reglas:\n')[1] || '').trim();
    const prompt = `Eres el asistente de voz del recetario de una familia en España. La persona te dice lo que quiere hacer y tú lo conviertes en acciones de la app.
Hoy es ${diaDe(hoy)} ${todayStr()}. Próximos días: ${proximos}.
${inventarioTexto()}
Recetario (id y título): ${JSON.stringify(Store.list.map((r) => ({ id: r.id, titulo: r.titulo })))}
Menú apuntado: ${menus || 'ninguno'}.
Nivel de «saludable» del menú ahora: ${nivelActual()} sobre 5 (1 = lo que más les gusta, 5 = muy saludable).
Eventos próximos: ${JSON.stringify(eventos)}.
${rc ? `En casa se comen unas ${fmtNum(rc)} raciones por comida.` : ''}
Familia (id, nombre, edad): ${JSON.stringify(Shared.list('familia').map((p) => ({ id: p.id, nombre: p.nombre, edad: p.edad || null })))}.
Ausencias apuntadas: ${JSON.stringify(Shared.list('ausencias').filter((a) => (a.hasta || a.desde) >= todayStr()).map(ausenciaTexto))}.
Devuelve SOLO JSON:
{"dicho": "lo que ha dicho la persona, tal cual", "resumen": "frase corta con lo que vas a hacer", "acciones": [ACCION, ...]}
Cada ACCION es uno de estos objetos. Pon una acción por cada cosa que pida, en el mismo orden:
- {"tipo": "inventario", "cambios": [{"accion": "añadir|gastar|quitar|congelar|descongelar|ajustar", "nombre": "...", "cantidad": número o null, "unidad": "g|kg|ml|l|ud|paquete|bote|...", "lugar": "nevera|congelador|despensa", "caduca": "AAAA-MM-DD o null", "casero": true si es comida hecha en casa}]}: lo que ha comprado, gastado, tirado, congelado o descongelado, y la comida casera que ha hecho (natillas, flan, sopa… con el número de envases). Junta todos los cambios del inventario en una sola acción.
- {"tipo": "receta_nueva", "texto": "..."}: quiere crear una receta nueva. En "texto" copia TODO lo que cuente de la receta (ingredientes, cantidades, pasos, tiempos, raciones) sin resumir; si solo dice el plato, pon el nombre y para cuántos.
- {"tipo": "receta_cambiar", "id": "id del recetario", "cambio": "qué hay que cambiar, concreto (cantidades, tiempos, ingredientes, pasos…)"}
- {"tipo": "receta_abrir", "id": "id del recetario", "raciones": número o null, "cocinar": true o false}: ver una receta o ponerse a cocinarla (cocinar = true si quiere empezar ya), por ejemplo para más personas.
- {"tipo": "menu_plato", "fecha": "AAAA-MM-DD", "comida": "comida" o "cena", "titulo": "nombre del plato", "id": "id del recetario o null"}: poner o cambiar un plato concreto del menú.
- {"tipo": "menu_generar", "semana": "AAAA-MM-DD del lunes de esa semana", "dos_semanas": true o false, "peticiones": "lo que pida o vacío"}: hacer o rehacer el menú. Si no dice de qué semana, o pide esta y la siguiente, pon el lunes de esta semana y "dos_semanas": true; si pide una semana concreta, "dos_semanas": false.
- {"tipo": "menu_salud", "cambio": "mas" | "menos" | null, "nivel": número de 1 a 5 o null, "rehacer": true o false}: quiere que la comida de casa (el menú) sea más saludable o más a su gusto (menos saludable). "nivel" solo si dice uno concreto («un 4», «lo más sano posible» = 5, «lo que más les guste» = 1); si no, "cambio". "rehacer": true salvo que diga que es para más adelante.
- {"tipo": "ausencia", "quien": ["id de la familia", ...] o ["todos"], "desde": "AAAA-MM-DD", "hasta": "AAAA-MM-DD", "comidas": ["comida", "cena"], "nota": "motivo corto o vacío", "quitar": false}: alguien de la familia (o toda) no come o no cena en casa unos días, para que el menú, las raciones y la compra lo tengan en cuenta: «esta semana Pablo está fuera», «mañana los niños comen en casa de los abuelos», «el sábado cenamos fuera». Si dice que al final sí come en casa, "quitar": true.
- {"tipo": "compra", "productos": ["leche", "2 kg de naranjas"]}: añadir cosas a la lista de la compra.
- {"tipo": "temporizador", "segundos": número, "etiqueta": "para qué es"}
- {"tipo": "evento", "id": "id si es un evento de la lista o null", "nombre": "...", "fecha": "AAAA-MM-DD o null", "personas": número o null, "recetas": [{"id": "id del recetario", "raciones": número o null}]}: preparar una comida especial (cumpleaños, Navidad, amigos…).
- {"tipo": "respuesta", "texto": "..."}: si pregunta algo (qué hay en casa, qué podemos cenar…) o si no se puede hacer lo que pide, contéstale aquí en una o dos frases.
Reglas:
- Usa solo los id del recetario de arriba. Si nombra una receta que no está, díselo en una "respuesta" (o usa "receta_nueva" si quiere crearla).
- Las fechas, siempre desde hoy: «el jueves» es el próximo jueves (hoy si hoy es jueves); «la semana que viene» empieza el lunes siguiente.
- Si dice para cuántas personas o raciones, ponlo en "raciones" o en "personas".
- Ausencias: «los niños» son los menores de edad de la familia; «esta semana» es de hoy al domingo; «está fuera», «se va de viaje» o «de campamento» es comida y cena; «comen en casa de…» es solo la comida (salvo que diga que se quedan a cenar o a dormir); «cenamos fuera» es solo la cena de toda la familia.
- No inventes cosas que no ha pedido. Si no entiendes nada, devuelve solo una "respuesta" pidiéndole que lo repita.
Reglas del inventario:
${reglasInv}`;
    if (input.b64) return this.call([{ text: prompt + '\n\nLa petición está en el audio adjunto: escúchalo entero.' }, { inline_data: { mime_type: input.mime, data: input.b64 } }], { timeout: 90000 });
    return this.call([{ text: prompt + `\n\nLa persona dice: «${input.texto}»` }], { timeout: 60000 });
  },
});
Object.assign(RUNNERS, {
  asistente: (i) => Gemini.asistente({ texto: i.texto }),
  asistente_voz: (i) => Gemini.asistente({ b64: i.b64, mime: i.mime }),
});
{
  const abrir = (j) => { ls.set('voz_res', { id: j.id, texto: j.input.texto || j.result?.dicho || '', res: j.result }); Jobs.remove(j.id); go('#/voz/resultado'); };
  Object.assign(JOB_OPENERS, { asistente: abrir, asistente_voz: abrir });
}

function nivelActual() { return Shared.get('menus', 'm' + mondayOf(new Date()))?.nivel ?? Shared.data.salud.nivel ?? 3; }

/* ---------- Pantalla para hablar ---------- */
function viewVoice(v, [mode]) {
  if (mode === 'resultado') return viewVoiceResult(v);
  App.setTitle('¿Qué quieres hacer?', true);
  if (Jobs.list.some((j) => j.tipo.startsWith('asistente') && j.estado === 'trabajando')) {
    v.innerHTML = '<div class="center" style="padding:40px 10px"><div class="spinner"></div><p>Pensando cómo hacerlo…</p><p class="small">Puedes usar otra parte de la app; te aviso al terminar.</p></div>';
    return;
  }
  v.innerHTML = `<div class="card center stack">
      <button class="rec-btn" id="mic" aria-label="Hablar">${ICON.mic}</button>
      <p class="muted small" id="hint" style="margin-top:0"></p>
      <textarea id="txt" placeholder="…o escríbelo aquí" style="min-height:100px;text-align:left"></textarea>
      <button class="btn btn-big" id="go">Hacerlo</button>
      ${!Gemini.key() ? '<p class="muted small">Necesita la clave de Gemini (<a href="#/ajustes">Ajustes</a>).</p>' : ''}
    </div>
    <div class="section-title">Puedes pedir, por ejemplo</div>
    <div class="voz-ej">${vozEjemplos().map(([ico, t, fr]) => `<div class="card"><b>${ico} ${esc(t)}</b>${fr.map((f) => `<button class="ej" data-ej="${esc(f)}">${esc(f)}</button>`).join('')}</div>`).join('')}</div>
    <p class="muted small center">Puedes pedir varias cosas a la vez. Antes de hacer nada te enseño lo que he entendido.</p>`;
  const ta = $('#txt', v);
  const pre = ls.get('voz_prefill', '');
  if (pre) { ta.value = pre; ls.del('voz_prefill'); }
  const d = dictado($('#mic', v), $('#hint', v), ta, async (blob) => {
    if (!Gemini.key()) { location.hash = '#/ajustes'; return; }
    let b64, mime = 'audio/wav';
    try { b64 = await blobToWavBase64(blob); } catch { b64 = await blobToBase64(blob); mime = (blob.type || 'audio/webm').split(';')[0]; }
    runJobInView(v, 'asistente_voz', 'Lo que has pedido por voz', { b64, mime }, 'Escuchando lo que quieres…');
  });
  $$('[data-ej]', v).forEach((b) => b.onclick = () => { d.stop(); ta.value = b.dataset.ej; window.scrollTo(0, 0); });
  $('#go', v).onclick = () => {
    d.stop();
    const t = ta.value.trim();
    if (!t) { toast('Dime o escribe qué quieres hacer'); return; }
    if (!Gemini.key()) { location.hash = '#/ajustes'; return; }
    runJobInView(v, 'asistente', 'Por voz: ' + (t.length > 40 ? t.slice(0, 40) + '…' : t), { texto: t }, 'Pensando cómo hacerlo…');
  };
  if (d.SR && Gemini.key() && !pre) setTimeout(() => { if (document.body.contains(ta)) d.start(); }, 300); // empieza a escuchar directamente
}

/* ---------- Lo que ha entendido: revisar y hacerlo ---------- */
const fechaOk = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '');
const fechaLarga = (f) => new Date(f + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
function vozNorm(a) {
  if (!a || typeof a !== 'object') return null;
  const o = { ...a, tipo: String(a.tipo || '').toLowerCase().trim() };
  switch (o.tipo) {
    case 'inventario':
      o.cambios = (Array.isArray(a.cambios) ? a.cambios : []).filter((c) => c && c.nombre && c.accion);
      return o.cambios.length ? o : null;
    case 'receta_nueva':
      o.texto = String(a.texto || '').trim();
      return o.texto ? o : null;
    case 'receta_cambiar':
      o.r = Store.get(a.id); o.cambio = String(a.cambio || '').trim();
      if (!o.cambio) return null;
      if (!o.r) o.err = 'No encuentro esa receta en el recetario.';
      return o;
    case 'receta_abrir':
      o.r = Store.get(a.id); o.raciones = parseNum(a.raciones) || null; o.cocinar = a.cocinar === true || a.cocinar === 'true';
      if (!o.r) o.err = 'No encuentro esa receta en el recetario.';
      return o;
    case 'menu_plato':
      o.comida = /cena/i.test(a.comida || '') ? 'cena' : 'comida'; o.titulo = String(a.titulo || '').trim();
      if (!o.titulo) return null;
      o.r = a.id ? Store.get(a.id) : null;
      if (!fechaOk(a.fecha)) o.err = 'No he entendido qué día.';
      return o;
    case 'menu_generar':
      o.semana = mondayOf(fechaOk(a.semana) ? new Date(a.semana + 'T12:00:00') : new Date()); o.peticiones = String(a.peticiones || '').trim();
      o.dos = a.dos_semanas === true || a.dos_semanas === 'true';
      return o;
    case 'menu_salud': {
      const ahora = nivelActual();
      const n = parseNum(a.nivel);
      o.antes = ahora;
      o.nivel = n >= 1 && n <= 5 ? Math.round(n * 2) / 2 : Math.min(5, Math.max(1, ahora + (/menos/i.test(a.cambio || '') ? -1 : 1)));
      o.rehacer = a.rehacer !== false && a.rehacer !== 'false';
      if (o.nivel === ahora) o.err = o.nivel >= 5 ? 'Ya está en lo más saludable.' : o.nivel <= 1 ? 'Ya está en lo que más les gusta.' : 'Ya está en ese nivel.';
      return o;
    }
    case 'ausencia': {
      Object.assign(o, normAusencia(a));
      o.quitar = a.quitar === true || a.quitar === 'true';
      if (!o.todos && !o.quien.length) o.err = Shared.list('familia').length ? 'No sé de quién hablas: revisa los nombres en Planes → Familia.' : 'Primero apunta a la familia en Planes → Familia.';
      else if (o.quitar) { o.borrar = ausenciasQueCoinciden(o); if (!o.borrar.length) o.err = 'No había nada apuntado para esos días.'; }
      return o;
    }
    case 'compra':
      o.productos = (Array.isArray(a.productos) ? a.productos : []).map((x) => String(x || '').trim()).filter(Boolean);
      return o.productos.length ? o : null;
    case 'temporizador':
      o.segundos = Math.round(parseNum(a.segundos) || 0); o.etiqueta = String(a.etiqueta || '').trim();
      if (!(o.segundos > 0 && o.segundos <= 86400)) o.err = 'No he entendido cuánto tiempo.';
      return o;
    case 'evento':
      o.ev = (a.id && Shared.get('eventos', a.id)) || Shared.list('eventos').find((e) => a.nombre && norm(e.nombre) === norm(a.nombre)) || null;
      o.nombre = String(a.nombre || o.ev?.nombre || 'Evento').trim();
      o.fecha = fechaOk(a.fecha) ? a.fecha : null; o.personas = parseNum(a.personas) || null;
      o.recetas = (Array.isArray(a.recetas) ? a.recetas : []).map((x) => ({ r: Store.get(x?.id), raciones: parseNum(x?.raciones) || null })).filter((x) => x.r);
      return o;
    case 'respuesta':
      o.texto = String(a.texto || '').trim();
      return o.texto ? o : null;
    default: return null;
  }
}
function vozCard(a, n) {
  const head = (ico, titulo) => `<label class="row acc-head"><input type="checkbox" data-on="${n}" ${a.err ? 'disabled' : 'checked'}><span class="acc-ico">${ico}</span><b class="grow">${titulo}</b></label>`;
  const err = a.err ? `<p class="small" style="color:var(--danger);margin:6px 0 0">${esc(a.err)}</p>` : '';
  let h = '', body = '';
  switch (a.tipo) {
    case 'inventario':
      h = head('📦', 'Inventario');
      body = cambiosHTML(a.cambios, (k) => `${n}:${k}`);
      break;
    case 'receta_nueva':
      h = head('📖', 'Crear una receta nueva');
      body = `<p class="small" style="margin:0">${esc(a.texto.length > 260 ? a.texto.slice(0, 260) + '…' : a.texto)}</p><p class="muted small" style="margin:6px 0 0">La escribo y te la enseño para que la revises antes de guardarla.</p>`;
      break;
    case 'receta_cambiar':
      h = head('✏️', a.r ? `Cambiar «${esc(a.r.titulo)}»` : 'Cambiar una receta');
      body = `<p class="small" style="margin:0">${esc(a.cambio)}</p>${a.r ? `<div class="pv" id="pv-${n}"><div class="row small muted" style="margin-top:8px"><span class="spinner" style="width:20px;height:20px;margin:0;border-width:3px"></span> Preparando el cambio…</div></div>` : ''}`;
      break;
    case 'receta_abrir':
      h = head(a.cocinar ? '🍳' : '📖', a.r ? `${a.cocinar ? 'Cocinar' : 'Abrir'} «${esc(a.r.titulo)}»` : 'Abrir una receta');
      body = a.r ? `<p class="small" style="margin:0">${a.raciones ? `Para ${fmtNum(a.raciones)} raciones` : 'Con las raciones de siempre'}${a.cocinar ? ', y empezar a cocinar' : ''}.</p>${tandasHint(a.r, a.raciones || a.r.raciones)}` : '';
      break;
    case 'menu_plato': {
      h = head('📅', `Menú: ${a.comida === 'cena' ? 'cena' : 'comida'}${fechaOk(a.fecha) ? ' del ' + esc(fechaLarga(a.fecha)) : ''}`);
      const m = fechaOk(a.fecha) && Shared.get('menus', 'm' + mondayOf(new Date(a.fecha + 'T12:00:00')));
      const actual = m && m.dias?.find((x) => x.fecha === a.fecha)?.[a.comida]?.titulo;
      body = `<p class="small" style="margin:0"><b>${esc(a.titulo)}</b>${a.r ? ' <span class="muted">(del recetario)</span>' : ''}${actual ? `<br><span class="muted">Ahora pone: ${esc(actual)}</span>` : ''}</p>`;
      break;
    }
    case 'menu_generar': {
      const dia = (w) => new Date(w + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });
      h = head('📅', a.dos ? `Menú de dos semanas (desde el ${esc(dia(a.semana))})` : `Menú de la semana del ${esc(dia(a.semana))}`);
      const ya = [a.semana, ...(a.dos ? [addDays(a.semana, 7)] : [])].some((w) => Shared.get('menus', 'm' + w));
      body = `<p class="small" style="margin:0">${ya ? 'Rehacer' : 'Preparar'} el menú de ${a.dos ? 'esa semana y la siguiente' : 'esa semana'}${a.peticiones ? `: ${esc(a.peticiones)}` : ''}.</p><p class="muted small" style="margin:6px 0 0">Tarda un poco; te aviso al terminar.</p>`;
      break;
    }
    case 'menu_salud': {
      const mas = a.nivel > a.antes;
      h = head(mas ? '🥦' : '😋', mas ? 'Comida más saludable' : 'Comida más a su gusto');
      const hay = [mondayOf(new Date()), addDays(mondayOf(new Date()), 7)].some((w) => Shared.get('menus', 'm' + w));
      const sal = Shared.data.salud;
      body = a.err ? '' : `<p class="small" style="margin:0">Nivel ${fmtNum(a.antes)} ${stars(a.antes)} → ${fmtNum(a.nivel)} ${stars(a.nivel)}</p>
        <p class="small muted" style="margin:6px 0 0">${esc(cap(nivelTexto(a.nivel)))}</p>
        <p class="small" style="margin:6px 0 0">${a.rehacer && hay ? 'Rehago el menú desde hoy y el de la semana que viene.' : a.rehacer ? 'Preparo el menú de esta semana y la siguiente con este nivel.' : 'Lo guardo para los próximos menús.'}${!mas && sal.auto ? ' Y dejo de subir medio punto cada semana.' : ''}</p>`;
      break;
    }
    case 'ausencia': {
      const varios = !a.todos && a.quien.length > 1;
      const verbo = a.comidas.length === 2 ? (varios ? 'comen ni cenan' : 'come ni cena') : a.comidas[0] === 'cena' ? (varios ? 'cenan' : 'cena') : varios ? 'comen' : 'come';
      const quien = a.todos ? 'toda la familia' : quienesTexto(a);
      h = head(a.quitar ? '🏠' : '🧳', a.quitar ? `${esc(cap(quien))} sí ${verbo.replace(' ni ', ' y ')} en casa` : a.todos ? `Nadie ${verbo} en casa` : `${esc(quien)} no ${verbo} en casa`);
      if (a.err) break;
      if (a.quitar) { body = `<p class="small" style="margin:0">${esc(ausenciaTexto(a).replace(/^[^:]*: /, ''))}</p><p class="small muted" style="margin:6px 0 0">Cambia lo apuntado: ${a.borrar.map((x) => esc(ausenciaTexto(x))).join('; ')}</p>`; break; }
      const fam = Shared.list('familia'), quedan = fam.filter((p) => !a.quien.includes(p.id));
      const r = Math.max(1, Math.round(quedan.reduce((x, p) => x + (parseNum(p.come) || comeDefault(p)), 0) * (Shared.cfg().ajusteRaciones || 1) * 2) / 2);
      body = `<p class="small" style="margin:0">${esc(ausenciaTexto(a).replace(/^[^:]*: /, ''))}</p>
        <p class="small muted" style="margin:6px 0 0">${a.todos || !quedan.length ? 'Esa comida queda libre en el menú.' : `El menú, las raciones y la compra lo tienen en cuenta: ${fmtNum(r)} raciones en vez de ${fmtNum(racionesCasa() || r)}.`}</p>`;
      break;
    }
    case 'compra':
      h = head('🛒', 'Añadir a la compra');
      body = `<div class="tags">${a.productos.map((p) => `<span>${esc(cap(p))}</span>`).join('')}</div>`;
      break;
    case 'temporizador':
      h = head('⏱', 'Temporizador');
      body = a.err ? '' : `<p class="small" style="margin:0"><b>${esc(fmtDur(a.segundos))}</b>${a.etiqueta ? ` · ${esc(a.etiqueta)}` : ''}</p>`;
      break;
    case 'evento':
      h = head('🎉', `${a.ev ? 'Evento' : 'Evento nuevo'}: ${esc(a.nombre)}`);
      body = `<p class="small" style="margin:0">${[a.fecha && fechaLarga(a.fecha), a.personas && `${fmtNum(a.personas)} personas`].filter(Boolean).map(esc).join(' · ') || 'Sin fecha ni personas'}</p>
        ${a.recetas.length ? `<ul class="small" style="margin:6px 0 0;padding-left:18px">${a.recetas.map((x) => `<li>${esc(x.r.titulo)}${x.raciones || a.personas ? ` · ${fmtNum(x.raciones || a.personas)} raciones` : ''}${tandasHint(x.r, x.raciones || a.personas || x.r.raciones)}</li>`).join('')}</ul>` : ''}`;
      break;
    case 'respuesta':
      return `<div class="card accion resp"><p style="margin:0">💬 ${esc(a.texto)}</p></div>`;
  }
  return `<div class="card accion ${a.err ? 'off' : ''}" data-a="${n}">${h}<div class="acc-body">${body}${err}</div></div>`;
}
// Vista previa de un cambio de receta (la IA reescribe la receta y se enseñan las diferencias)
function vozPreview(key, a) {
  if (!VOZ.previews.has(key)) {
    VOZ.previews.set(key, (async () => {
      const cur = Store.get(a.r.id);
      const data = normalizeRecipe(await Gemini.apply(cur, { titulo: 'Cambio pedido por voz', detalle: a.cambio }));
      const nr = { ...cur };
      ['descripcion', 'raciones', 'tiempoTotalMin', 'ingredientes', 'pasos', 'notas'].forEach((k) => (nr[k] = data[k]));
      nr.notaCambio = 'Por voz: ' + a.cambio;
      return { nr, changes: diffRecipes(cur, nr) };
    })());
  }
  return VOZ.previews.get(key);
}
function setMenuDish(fecha, k, titulo, id) {
  const semana = mondayOf(new Date(fecha + 'T12:00:00'));
  const m = Shared.get('menus', 'm' + semana) || { id: 'm' + semana, semana, nivel: Shared.data.salud.nivel, resumen: '', dias: [] };
  m.dias = Array.from({ length: 7 }, (_, i) => m.dias?.[i] || { fecha: addDays(semana, i), dia: DIAS_ES[i], comida: null, cena: null });
  const d = m.dias.find((x) => x.fecha === fecha);
  if (!d) return false;
  d[k] = { titulo, id: id && Store.get(id) ? id : null, salud: null, gusto: null, truco: '', descongelar: '', voto: 0 };
  Shared.upsert('menus', m);
  return true;
}

function viewVoiceResult(v) {
  App.setTitle('Lo que he entendido', true);
  const st = ls.get('voz_res');
  if (!st) { location.hash = '#/voz'; return; }
  const res = st.res || {};
  const acts = (Array.isArray(res.acciones) ? res.acciones : []).map(vozNorm).filter(Boolean);
  const hacer = acts.filter((a) => a.tipo !== 'respuesta');
  const dicho = st.texto || res.dicho || '';
  v.innerHTML = `${dicho ? `<div class="card"><div class="muted small">Has dicho</div><p style="margin:4px 0 0">«${esc(dicho)}»</p>${res.resumen && hacer.length ? `<p class="small" style="margin:8px 0 0">💡 ${esc(res.resumen)}</p>` : ''}</div>` : ''}
    ${acts.map(vozCard).join('')}
    ${!acts.length ? '<div class="card accion"><p style="margin:0">No he entendido qué quieres hacer. Prueba a decirlo de otra forma.</p></div>' : ''}
    <div class="row" style="margin-top:14px"><button class="btn secondary" id="fix">✏️ Corregir</button>${hacer.length ? '<button class="btn grow btn-big" id="ok">Hacerlo</button>' : '<a class="btn grow" href="#/voz">🎤 Volver a hablar</a>'}</div>`;
  // vistas previas de los cambios de receta
  acts.forEach((a, n) => {
    if (a.tipo !== 'receta_cambiar' || !a.r) return;
    vozPreview(`${st.id}:${n}`, a).then(({ changes }) => {
      const el = $('#pv-' + n, v); if (!el) return;
      el.innerHTML = `<div class="small muted" style="margin:8px 0 4px">Así cambiaría la receta (la versión de ahora queda en el historial):</div>${diffHTML(changes)}`;
    }).catch((e) => {
      const el = $('#pv-' + n, v); if (!el) return;
      el.innerHTML = `<p class="small" style="color:var(--danger);margin:6px 0 0">No he podido preparar el cambio: ${esc(e.message)}</p>`;
      const c = $(`[data-on="${n}"]`, v); if (c) { c.checked = false; c.disabled = true; }
    });
  });
  $('#fix', v).onclick = () => { ls.set('voz_prefill', dicho); location.hash = '#/voz'; };
  $$('[data-on]', v).forEach((c) => c.onchange = () => c.closest('.accion').classList.toggle('off', !c.checked));
  const ok = $('#ok', v);
  if (!ok) return;
  ok.onclick = async () => {
    const on = (n) => $(`[data-on="${n}"]`, v)?.checked;
    const sel = acts.map((a, n) => [a, n]).filter(([a, n]) => a.tipo !== 'respuesta' && on(n));
    if (!sel.length) { toast('Marca lo que quieres que haga'); return; }
    ok.disabled = true; ok.textContent = 'Haciéndolo…';
    const hechos = [], fallos = [], links = new Map();
    let nav = null, nuevas = [];
    for (const [a, n] of sel) {
      try {
        switch (a.tipo) {
          case 'inventario': {
            const cs = a.cambios.filter((c, k) => $(`[data-c="${n}:${k}"]`, v)?.checked);
            cs.forEach(applyChange);
            if (cs.length) { hechos.push(`📦 Inventario actualizado (${cs.length} ${cs.length === 1 ? 'cambio' : 'cambios'})`); links.set('#/inventario', 'Ver inventario'); }
            break;
          }
          case 'receta_nueva': nuevas.push(a); break;
          case 'receta_cambiar': {
            ok.textContent = 'Terminando el cambio de la receta…';
            const { nr, changes } = await vozPreview(`${st.id}:${n}`, a);
            if (!changes.length) { fallos.push(`«${a.r.titulo}»: la IA no ha cambiado nada`); break; }
            await Store.save(nr);
            hechos.push(`✏️ «${a.r.titulo}» cambiada (la versión anterior queda en el historial)`); links.set('#/receta/' + a.r.id, 'Ver la receta');
            break;
          }
          case 'receta_abrir': nav = a; break;
          case 'menu_plato':
            if (setMenuDish(a.fecha, a.comida, a.titulo, a.r?.id)) { hechos.push(`📅 ${a.comida === 'cena' ? 'Cena' : 'Comida'} del ${fechaLarga(a.fecha)}: ${a.titulo}`); App.menuWeek = mondayOf(new Date(a.fecha + 'T12:00:00')); links.set('#/planes/menu', 'Ver el menú'); }
            break;
          case 'menu_generar': {
            const ya = Shared.get('menus', 'm' + a.semana);
            const lbl = (a.dos ? 'Menú de dos semanas desde el ' : 'Menú semana del ') + new Date(a.semana + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
            const niv = ya ? ya.nivel : Shared.data.salud.nivel, sal = Shared.data.salud;
            if (a.dos) Jobs.start('menu2', lbl, { jobKey: uid(), semanas: [a.semana, addDays(a.semana, 7)], niveles: [niv, sal.auto ? Math.min(sal.objetivo || 4.5, niv + 0.5) : niv], extra: a.peticiones });
            else Jobs.start('menu', lbl, { semana: a.semana, nivel: niv, extra: a.peticiones });
            hechos.push(`📅 Preparando el ${lbl.toLowerCase()}: te aviso al terminar`); App.menuWeek = a.semana; links.set('#/planes/menu', 'Ver el menú');
            break;
          }
          case 'menu_salud': {
            const sal = Shared.data.salud, mas = a.nivel > a.antes;
            sal.nivel = a.nivel;
            if (!mas) sal.auto = false; // si pide menos saludable, que no vuelva a subir solo
            Shared.data.saludMod = nowISO(); Shared.touch();
            if (a.rehacer) {
              const hoyW = mondayOf(new Date()), sube = sal.auto ? Math.min(sal.objetivo || 4.5, a.nivel + 0.5) : a.nivel;
              Jobs.start('menu2', mas ? 'Menú más saludable' : 'Menú más a su gusto', { jobKey: uid(), semanas: [hoyW, addDays(hoyW, 7)], niveles: [a.nivel, Math.max(a.nivel, sube)], extra: '' });
              App.menuWeek = hoyW; links.set('#/planes/menu', 'Ver el menú');
            }
            hechos.push(`${mas ? '🥦 Más saludable' : '😋 Más a su gusto'}: nivel ${fmtNum(a.antes)} → ${fmtNum(a.nivel)}${a.rehacer ? '; rehaciendo el menú, te aviso al terminar' : ''}`);
            break;
          }
          case 'ausencia': {
            if (a.quitar) { quitarAusencia(a); hechos.push(`🏠 Apuntado: ${quienesTexto(a)} sí ${a.comidas.length === 2 ? 'come y cena' : a.comidas[0] === 'cena' ? 'cena' : 'come'} en casa (${ausenciaTexto(a).replace(/^[^:]*: /, '').replace(/ · (comida y cena|comida|cena)$/, '')})`); }
            else { const x = guardarAusencia(a); hechos.push(`🧳 Apuntado: ${ausenciaTexto(x)}. Las raciones del menú ya cuentan con ello`); }
            links.set('#/planes/menu', 'Ver el menú');
            break;
          }
          case 'compra': {
            const k = addTextsToShopping(a.productos, 'Por voz');
            hechos.push(k ? `🛒 ${k} ${k === 1 ? 'cosa añadida' : 'cosas añadidas'} a la compra` : '🛒 Eso ya estaba en la lista de la compra'); links.set('#/compra', 'Ver la compra');
            break;
          }
          case 'temporizador':
            Timers.start(a.segundos, a.etiqueta ? cap(a.etiqueta) : 'Temporizador ' + fmtDur(a.segundos));
            hechos.push(`⏱ Temporizador de ${fmtDur(a.segundos)} en marcha`);
            break;
          case 'evento': {
            const e = a.ev || { id: uid(), nombre: a.nombre, fecha: '', invitados: '', recetas: [], notas: '' };
            if (a.nombre) e.nombre = a.nombre;
            if (a.fecha) e.fecha = a.fecha;
            if (a.personas) e.invitados = a.personas;
            for (const x of a.recetas) {
              const rac = x.raciones || a.personas || e.invitados || x.r.raciones;
              const cur = e.recetas.find((y) => y.rid === x.r.id);
              if (cur) { if (x.raciones || a.personas) cur.raciones = rac; } else e.recetas.push({ rid: x.r.id, raciones: rac });
            }
            Shared.upsert('eventos', e);
            hechos.push(`🎉 Evento «${e.nombre}» guardado`); links.set('#/evento/' + e.id, 'Ver el evento');
            break;
          }
        }
      } catch (e) { fallos.push(e.message || String(e)); }
    }
    ls.del('voz_res');
    // recetas nuevas: la IA las escribe y se abren en el editor para revisarlas
    if (nuevas.length === 1 && !nav) {
      if (hechos.length) toast(hechos.join(' · '), null, 6000);
      runJobInView(v, 'texto', 'Receta por voz', { texto: nuevas[0].texto }, 'Escribiendo la receta…');
      return;
    }
    for (const a of nuevas) {
      Jobs.start('texto', 'Receta: ' + (a.texto.length > 40 ? a.texto.slice(0, 40) + '…' : a.texto), { texto: a.texto });
      hechos.push('📖 Escribiendo la receta: te aviso cuando esté para revisarla');
    }
    if (nav) {
      const f = nav.raciones ? nav.raciones / nav.r.raciones : null;
      if (hechos.length) toast(hechos.join(' · '), null, 6000);
      if (f) App.factors[nav.r.id] = f;
      if (!nav.cocinar) { location.hash = '#/receta/' + nav.r.id; return; }
      if (Cook.start(nav.r.id, f || App.factors[nav.r.id] || (racionesPara(nav.r.id) ? racionesPara(nav.r.id) / nav.r.raciones : 1))) return;
      fallos.push(`Ya tienes ${MAX_SESSIONS} recetas en marcha: cierra una para cocinar «${nav.r.titulo}»`);
      links.set('#/receta/' + nav.r.id, 'Ver la receta');
    }
    v.innerHTML = `<div class="card stack">
      ${hechos.length ? `<b>✓ Hecho</b><ul class="hechos">${hechos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${fallos.length ? `<b style="color:var(--danger)">No se ha podido</b><ul class="hechos">${fallos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${links.size ? `<div class="row">${[...links].map(([href, t]) => `<a class="btn small secondary" href="${href}">${esc(t)}</a>`).join('')}</div>` : ''}
      <div class="row"><a class="btn grow" href="#/voz">🎤 Pedir otra cosa</a><a class="btn secondary" href="#/">Inicio</a></div></div>`;
  };
}

'use strict';
/* =====================================================================
   Recetario — funciones extra:
   categorías, eventos, lista de la compra, foto de la nevera,
   familia y menú semanal saludable, tareas en segundo plano y PDF.
   ===================================================================== */

const DEFAULT_CATS = ['Entrantes', 'Ensaladas', 'Sopas y cremas', 'Arroces', 'Pasta', 'Legumbres', 'Verduras', 'Carnes', 'Pescados y mariscos', 'Huevos', 'Postres', 'Panes y masas', 'Salsas', 'Thermomix'];
const nowISO = () => new Date().toISOString();
const localISO = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); // fecha local, no UTC
const todayStr = () => localISO(new Date());
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();

/* ---------------- Datos compartidos (se guardan en OneDrive: _datos.json) ---------------- */
const Shared = {
  data: Object.assign({ categorias: DEFAULT_CATS.slice(), catMod: '', eventos: [], compra: [], familia: [], menus: [], ausencias: [], avisos: [], consumo: [], peticiones: [], salud: { nivel: 2.5, auto: true, objetivo: 4.5 }, saludMod: '' }, ls.get('shared', {})),
  dirty: ls.get('shared_dirty', false),
  persist() { ls.set('shared', this.data); },
  touch() { this.persist(); this.dirty = true; ls.set('shared_dirty', true); Sync.soon(); },
  cats() { return this.data.categorias; },
  addCat(n) { if (!this.data.categorias.includes(n)) { this.data.categorias.push(n); this.data.catMod = nowISO(); this.touch(); } },
  list(k) { return (this.data[k] || []).filter((x) => !x._del); },
  get(k, id) { return (this.data[k] || []).find((x) => x.id === id && !x._del); },
  upsert(k, item) {
    item.mod = nowISO();
    const arr = this.data[k] = this.data[k] || [];
    const i = arr.findIndex((x) => x.id === item.id);
    if (i >= 0) arr[i] = item; else arr.push(item);
    this.touch();
    return item;
  },
  remove(k, id) { const it = (this.data[k] || []).find((x) => x.id === id); if (it) { it._del = true; it.mod = nowISO(); this.touch(); } },
  merge(remote) {
    const d = this.data;
    for (const k of ['eventos', 'compra', 'familia', 'menus', 'inventario', 'tickets', 'ausencias', 'avisos', 'consumo', 'peticiones']) {
      const map = new Map((d[k] || []).map((x) => [x.id, x]));
      for (const r of remote[k] || []) { const l = map.get(r.id); if (!l || (r.mod || '') > (l.mod || '')) map.set(r.id, r); }
      // limpiar borrados antiguos
      const limit = new Date(Date.now() - 30 * 864e5).toISOString();
      d[k] = [...map.values()].filter((x) => !(x._del && (x.mod || '') < limit));
    }
    if (typeof Consumo !== 'undefined') Consumo.podar(); // lo gastado hace más de 4 meses no vuelve del otro móvil
    if (typeof Peticiones !== 'undefined') Peticiones.podar(); // lo que pidieron los niños y ya se contestó hace tiempo
    if ((remote.catMod || '') > (d.catMod || '')) { d.categorias = remote.categorias || d.categorias; d.catMod = remote.catMod; }
    if ((remote.saludMod || '') > (d.saludMod || '')) { d.salud = remote.salud || d.salud; d.saludMod = remote.saludMod; }
    if ((remote.cfgMod || '') > (d.cfgMod || '')) { d.cfg = Object.assign({}, d.cfg, remote.cfg || {}); d.cfgMod = remote.cfgMod; }
  },
  async sync() {
    if (!Auth.connected() || !Folder.get()) return;
    let it = null;
    try { it = await gjson(`${Folder.path()}:/_datos.json`); } catch (e) { if (e.status !== 404) throw e; }
    const known = ls.get('shared_remote_' + Folder.get().id, '');
    let changed = false;
    if (it && it.lastModifiedDateTime !== known) {
      const r = await fetch(it['@microsoft.graph.downloadUrl']);
      if (r.ok) { this.merge(await r.json()); changed = true; this.persist(); }
    }
    if (this.dirty || !it) {
      const res = await OneDrive.put('_datos.json', JSON.stringify(this.data), 'application/json');
      ls.set('shared_remote_' + Folder.get().id, res.lastModifiedDateTime);
      this.dirty = false; ls.set('shared_dirty', false);
    } else if (it) ls.set('shared_remote_' + Folder.get().id, it.lastModifiedDateTime);
    if (changed) App.refresh();
  },
};

/* ---------------- Gemini: funciones nuevas ---------------- */
function recetarioResumen(max = 120) {
  return Store.list.slice(0, max).map((r) => ({ id: r.id, titulo: r.titulo, categoria: r.categoria, ingredientes: r.ingredientes.map((i) => i.nombre).slice(0, 12) }));
}
Object.assign(Gemini, {
  async fridge(imgs, prefs) {
    const prompt = `Eres un cocinero casero práctico (España). Mira las fotos de la nevera/despensa y:
1) Enumera los alimentos que ves.
2) Indica qué recetas del recetario de la familia se pueden hacer (total o casi) con lo que hay.
3) Propón 3 recetas NUEVAS (no del recetario), sencillas y apetecibles, aprovechando sobre todo lo que hay.
4) Haz una lista de la compra corta con lo que falta para esas recetas y lo básico que veas que se acaba.
Preferencias: ${prefs || 'ninguna'}.
${familiaTexto()}
Recetario de la familia: ${JSON.stringify(recetarioResumen())}
Devuelve SOLO JSON:
{"detectado": ["..."],
 "del_recetario": [{"id": "id del recetario", "titulo": "...", "faltan": ["..."]}],
 "ideas": [{"por_que": "frase corta", "faltan": ["..."], "receta": RECETA}],
 "compra": ["2 cebollas", "..."]}
Donde RECETA es un objeto con este formato y reglas:
${recipePrompt().replace(/^Eres[^\n]*\n/, '').replace(/Devuelve SOLO un objeto JSON[^\n]*\n/, '')}`;
    const parts = [{ text: prompt }, ...imgs.map((b64) => ({ inline_data: { mime_type: 'image/jpeg', data: b64 } }))];
    return this.call(parts, { timeout: 120000 });
  },
  async categorize(list) {
    const prompt = `Asigna a cada receta la categoría más adecuada de esta lista: ${Shared.cats().join(', ')}.
Recetas: ${JSON.stringify(list.map((r) => ({ id: r.id, titulo: r.titulo, ingredientes: r.ingredientes.map((i) => i.nombre).slice(0, 10) })))}
Devuelve SOLO JSON: {"asignaciones": [{"id": "...", "categoria": "..."}]}`;
    return this.call([{ text: prompt }], { timeout: 90000 });
  },
  async menu({ semana, nivel, extra }) {
    nivel = Math.min(5, Math.max(1, +nivel || 3));
    const crea = creatividad();
    const pasados = Shared.list('menus').filter((m) => m.semana < semana).sort((a, b) => b.semana.localeCompare(a.semana)).slice(0, 3);
    const opiniones = pasados.flatMap((m) => m.dias.flatMap((d) => ['comida', 'cena'].map((k) => d[k]).filter((c) => c && c.voto).map((c) => `${c.titulo}: ${c.voto === 1 ? 'les gustó' : 'no les gustó'}`)));
    const prompt = `Eres nutricionista infantil y cocinero de casa en España. Diseña el menú de comidas y cenas de 7 días (lunes a domingo, semana del ${semana}) para esta familia.
${familiaTexto()}
Nivel de "saludable" pedido: ${nivel} sobre 5 (1 = lo que más les gusta aunque sea poco sano, 5 = muy saludable aunque les guste menos).
Qué significa este nivel para los 14 platos de la semana: ${nivelTexto(nivel)}
Cúmplelo de verdad y puntúa cada plato con honestidad en "salud" (1 = comida rápida, frita o precocinada; 3 = comida casera normal; 5 = verdura, legumbre o pescado hechos de forma muy sana): la media debe quedar en ${nivel} (más o menos medio punto).
Creatividad pedida: ${crea} sobre 5 (1 = solo con lo que hay en casa, 5 = muy creativo aunque haya que comprar). Qué significa: ${CREATIVIDAD_IA[crea]}${crea <= 2 ? ' Lo primero es usar lo que hay en casa; el nivel de saludable, todo lo que permita lo que hay.' : ''}${Shared.list('inventario').length < 5 ? ' El inventario apenas está apuntado: cuenta con una despensa normal de casa (pasta, arroz, legumbres, huevos, patatas, cebolla, tomate, conservas y congelados básicos).' : ''}
En cada plato pon en "falta" lo que habría que comprar para hacerlo (vacío si se hace con lo que hay en el inventario; no cuentes sal, aceite, especias, harina ni azúcar) y en "usa" los productos del inventario que gasta, con su nombre del inventario.
El objetivo es cambiar poco a poco los hábitos del hogar hacia una dieta más sana sin que los niños lo rechacen: mezcla platos que les encantan con versiones más sanas (ej. hamburguesa casera de ternera con pan integral y ensalada en vez de comida rápida), introduce verdura, legumbre y pescado de forma gradual y escondida si hace falta, y mantén algún capricho controlado.
Usa recetas del recetario cuando encajen (indica su id) y propone otras cuando no.
${opiniones.length ? 'Opiniones de semanas anteriores: ' + opiniones.join('; ') + '.' : ''}
${extra ? 'Peticiones: ' + extra : ''}
Recetario: ${JSON.stringify(recetarioResumen())}
Para cada plato puntúa "salud" (1-5) y "gusto" de los niños (1-5) y da un "truco" corto (cómo hacerlo más sano o más atractivo para los niños).
Devuelve SOLO JSON:
{"resumen": "2 frases sobre el enfoque de esta semana y el pequeño paso hacia lo saludable",
 "dias": [{"dia": "Lunes", "comida": {"titulo": "...", "id": "id del recetario o null", "salud": 3, "gusto": 4, "truco": "...", "descongelar": "", "falta": [], "usa": []}, "cena": {...}}]}`;
    // si el menú no encaja con el nivel pedido o pide comprar demasiado, se le pide una vez que lo corrija
    const desde = Math.max(0, Math.round((new Date(todayStr() + 'T12:00:00') - new Date(semana + 'T12:00:00')) / 864e5));
    const revisar = (r) => [...revisarNivel(r, nivel, { sin: crea <= 2 ? gruposQueNoHay() : {} }), ...revisarCompra(r, crea, desde), ...(typeof Consumo !== 'undefined' ? Consumo.revisar(r, semana, desde) : [])];
    const res = await this.call([{ text: prompt }], { timeout: 120000 });
    const fallos = revisar(res);
    if (!fallos.length) return res;
    try {
      const res2 = await this.call([{ text: `${prompt}\n\nREVISIÓN: un primer menú no cumplía lo pedido: ${fallos.join('; ')}. Corrígelo cambiando los platos que haga falta y devuelve el menú completo.` }], { timeout: 120000 });
      return revisar(res2).length <= fallos.length ? res2 : res;
    } catch (e) { if (e.cancelled) throw e; return res; }
  },
  async recipeFromIdea(titulo, raciones, truco) {
    return this.fromText(`Escribe una receta casera completa de "${titulo}" para ${raciones || 4} raciones${truco ? `, teniendo en cuenta: ${truco}` : ''}. Pensada para una familia con niños.`);
  },
});

// Qué es cada nivel de «saludable» del menú, en hechos concretos de una semana (14 platos)
const NIVELES_SALUD = {
  1: 'lo que más les gusta: sus platos favoritos casi siempre; pizza, hamburguesa, nuggets, fritos o pasta con nata hasta 4-5 veces; verdura solo escondida o de acompañamiento suave; legumbre y pescado 1 vez cada uno como mucho.',
  2: 'sobre todo a su gusto: favoritos la mayoría de días y unos 3 caprichos (mejor caseros); verdura en 1 de cada 3 platos, escondida en salsas, cremas o rebozados; legumbre 1-2 veces y pescado 1-2.',
  3: 'equilibrado: legumbre 2 veces y pescado 2 en la semana, verdura en la mitad de los platos, fritos o caprichos solo 1-2 veces y caseros, cenas más ligeras que las comidas.',
  4: 'saludable: legumbre 2-3 veces, pescado 3 (alguno azul), verdura u hortaliza en casi todas las comidas y cenas, integrales cuando se pueda, fritos como mucho 1 vez y nada precocinado; los favoritos en versión sana (hamburguesa casera con ensalada, pizza casera de verduras).',
  5: 'muy saludable, mediterráneo: verdura en todas las comidas y cenas, legumbre 3 veces, pescado 3-4 (2 azul), carne roja como mucho 1 vez, nada de fritos, precocinados ni azúcar añadido, integrales siempre; horno, plancha, vapor o guiso; algún plato que les guste en versión muy sana.',
};
function nivelTexto(n) {
  const lo = Math.floor(n), hi = Math.ceil(n);
  return lo === hi ? NIVELES_SALUD[lo] : `a medio camino entre «${NIVELES_SALUD[lo]}» y «${NIVELES_SALUD[hi]}»`;
}
// Comprueba con los títulos de los platos si el menú cumple el nivel; devuelve lo que falla
const RE_LEGUMBRE = /lenteja|garbanzo|alubia|judion|fabada|potaje|hummus|\bhabas\b|soja/;
const RE_PESCADO = /pescado|merluza|bacalao|salmon|atun|sardina|boqueron|caballa|dorada|lubina|rape|gallo|lenguado|trucha|emperador|calamar|sepia|pulpo|gamba|langostino|mejillon|almeja|marisco/;
const RE_VERDURA = /verdura|ensalada|crema de|pure de|pisto|menestra|espinaca|acelga|brocoli|coliflor|calabac|berenjena|judias verdes|alcachofa|puerro|calabaza|champinon|seta|esparrago|gazpacho|salmorejo|hortaliza|wok|escalivada|ratatouille|parrillada/;
const RE_FRITO = /(?<!so)frit|rebozad|nugget|precocinad|fingers|san jacobo|empanadill|churro|kebab|perrito|alitas/;
const RE_CAPRICHO = /pizza|hamburguesa|nugget|(?<!so)frit|rebozad|perrito|kebab|lasana|canelon|carbonara|nata|bocadillo|sandwich|croqueta|empanad|tacos|nachos|alitas|san jacobo/;
function revisarNivel(res, nivel, { sin = {} } = {}) {
  const platos = (res?.dias || []).flatMap((d) => [d?.comida, d?.cena]).filter((c) => c && c.titulo).map((c) => norm(c.titulo));
  if (platos.length < 10) return [];
  const n = (re) => platos.filter((t) => re.test(t)).length;
  const leg = n(RE_LEGUMBRE), pes = n(RE_PESCADO), ver = n(RE_VERDURA), fri = n(RE_FRITO), cap = n(RE_CAPRICHO);
  const k = Math.round(nivel), mal = [];
  const min = (que, hay, m) => { if (hay < m) mal.push(`${que}: hay ${hay} y deberían ser al menos ${m}`); };
  const max = (que, hay, m) => { if (hay > m) mal.push(`${que}: hay ${hay} y deberían ser como mucho ${m}`); };
  if (k >= 3) { if (!sin.legumbre) min('platos de legumbre', leg, k >= 5 ? 3 : 2); if (!sin.pescado) min('platos de pescado', pes, k >= 4 ? 3 : 2); max('fritos o precocinados', fri, k >= 5 ? 0 : k === 4 ? 1 : 2); }
  if (k >= 4 && !sin.verdura) min('platos con verdura u hortaliza', ver, k >= 5 ? 10 : 7);
  if (k <= 2) min('caprichos que les encantan (pizza, hamburguesa, fritos, pasta con nata…)', cap, k === 1 ? 4 : 2);
  const sal = (res?.dias || []).flatMap((d) => [d?.comida, d?.cena]).map((c) => +c?.salud).filter((x) => x > 0);
  const media = sal.length ? sal.reduce((a, b) => a + b, 0) / sal.length : null;
  if (media != null && Math.abs(media - nivel) > 0.75) mal.push(`la salud media de los platos es ${media.toFixed(1)} y se pidió ${nivel}`);
  return mal;
}
// Creatividad del menú (Ajustes): 1 = solo con lo que hay en casa … 5 = muy creativo, aunque haya que comprar
const CREATIVIDAD = {
  1: 'Solo con lo que hay en casa: platos de siempre y del recetario; no pide comprar nada (como mucho pan o fruta).',
  2: 'Casi todo con lo que hay en casa: como mucho 2 o 3 cosas que comprar en la semana.',
  3: 'Parte de lo que hay en casa y añade algún plato nuevo: hasta unas 5 cosas que comprar.',
  4: 'Creativo: platos nuevos y variados; pedirá comprar algunos productos (hasta unos 8).',
  5: 'Muy creativo: recetas nuevas y de otras cocinas; pedirá comprar lo que haga falta.',
};
const CREATIVIDAD_IA = {
  1: 'haz TODOS los platos con lo que hay en el inventario (nevera, congelador y despensa). No pidas comprar nada; como mucho pan o fruta. Si hace falta, repite platos sencillos de siempre y del recetario.',
  2: 'haz casi todo con lo que hay en el inventario; en toda la semana, como mucho 3 cosas que comprar (mejor frescos sueltos). Prefiere platos de siempre y del recetario.',
  3: 'usa primero lo que hay en el inventario y añade algún plato nuevo; en la semana, como mucho unas 5 cosas que comprar.',
  4: 'sé creativo: platos nuevos y variados que aprovechen lo que hay; puedes pedir comprar unas 8 cosas en la semana.',
  5: 'sé muy creativo: recetas nuevas y de otras cocinas; aprovecha lo que caduca antes y pide comprar lo que haga falta.',
};
const LIM_COMPRA = { 1: 1, 2: 3, 3: 5, 4: 8, 5: Infinity };
const creatividad = () => Math.min(5, Math.max(1, Math.round(+Shared.cfg?.()?.creatividad || 2)));
// Lo que hay que comprar para los platos (de hoy en adelante), sin repetir ni contar lo básico
function faltaDe(res, desde = 0) {
  const vistos = new Set(), out = [];
  (res?.dias || []).forEach((d, i) => {
    if (i < desde) return;
    for (const c of [d?.comida, d?.cena]) for (const x of Array.isArray(c?.falta) ? c.falta : []) {
      const t = String(x || '').trim(), n = norm(t);
      if (!t || BASICOS.test(n) || vistos.has(n)) continue;
      vistos.add(n); out.push(t);
    }
  });
  return out;
}
function revisarCompra(res, crea, desde = 0) {
  const xs = faltaDe(res, desde), lim = LIM_COMPRA[crea] ?? 3;
  return xs.length > lim ? [`hay que comprar ${xs.length} cosas (${xs.slice(0, 10).join(', ')}) y con creatividad ${crea} deberían ser como mucho ${lim}: cambia platos para usar lo que hay en casa`] : [];
}
// Con creatividad baja no se exige lo que no hay en casa (pescado, legumbre, verdura)
const RE_VERDURA_INV = /verdura|ensalada|lechuga|tomate|zanahoria|pimiento|calabac|berenjena|espinaca|acelga|brocoli|coliflor|judia|alcachofa|puerro|calabaza|champinon|seta|esparrago|pepino|repollo|\bcol\b|guisante|menestra|pisto|gazpacho/;
function gruposQueNoHay() {
  const L = Shared.list('inventario');
  if (L.length < 5) return {}; // inventario casi sin apuntar: no se sabe qué falta
  const t = L.map((i) => norm(i.nombre)).join(' | ');
  return { legumbre: !RE_LEGUMBRE.test(t), pescado: !RE_PESCADO.test(t), verdura: !RE_VERDURA_INV.test(t) };
}
function familiaTexto() {
  const fam = Shared.list('familia');
  if (!fam.length) return '';
  return 'Familia: ' + fam.map((p) => `${p.nombre}${p.edad ? ` (${p.edad} años)` : ''}: le gusta ${p.gusta || '—'}; no le gusta ${p.noGusta || '—'}${p.alergias ? `; ALERGIAS/INTOLERANCIAS (evitar siempre): ${p.alergias}` : ''}`).join(' | ') + '.';
}

/* ---------------- Tareas en segundo plano ---------------- */
const RUNNERS = {
  url: (i) => Gemini.fromUrl(i.url),
  texto: (i) => Gemini.fromText(i.texto),
  voz: (i) => Gemini.fromAudio(i.b64, i.mime),
  idea: (i) => Gemini.recipeFromIdea(i.titulo, i.raciones, i.truco),
  nevera: (i) => Gemini.fridge(i.imgs, i.prefs),
  menu: (i) => Gemini.menu(i),
  menu2: (i) => menuVariasSemanas(i),
};
const JOB_OPENERS = {}; // tipos de tarea añadidos por otros módulos
const Jobs = {
  list: [], watching: null, waiters: new Map(),
  async init() {
    let stored = [];
    try { stored = (await DB.all('jobs')) || []; } catch {}
    const fresh = stored.filter((s) => !this.list.some((l) => l.id === s.id));
    this.list = [...fresh, ...this.list];
    fresh.filter((j) => j.estado === 'trabajando').forEach((j) => this.exec(j)); // se retoman al abrir la app
    this.badge();
  },
  save(j) { return DB.put('jobs', j).catch(() => {}); },
  start(tipo, label, input) {
    askNotify();
    const j = { id: uid(), tipo, label, input, estado: 'trabajando', creado: nowISO() };
    this.list.push(j); this.save(j); this.badge();
    const p = new Promise((res) => this.waiters.set(j.id, res));
    this.exec(j);
    return { job: j, done: p };
  },
  async exec(j) {
    try { j.result = await RUNNERS[j.tipo](j.input); j.estado = 'hecho'; }
    catch (e) {
      if (e.cancelled || j.cancelled) { this.remove(j.id); this.waiters.get(j.id)?.(j); return; }
      j.estado = 'error'; j.error = e.message;
    }
    if ((j.tipo === 'menu' || j.tipo === 'menu2') && j.estado === 'hecho') {
      if (j.tipo === 'menu') try { saveMenu(j.input, j.result); } catch (e) { j.estado = 'error'; j.error = 'El menú no vino bien: ' + e.message; }
      if (j.estado === 'hecho') {
        this.remove(j.id);
        toast(`✓ ${j.label} listo`, { label: 'Ver', fn: () => (location.hash = '#/planes/menu') }, 10000);
        notify('Recetario', `${j.label} listo`);
        if (App.route === 'planes') App.render(true);
        this.waiters.get(j.id)?.(j); this.waiters.delete(j.id);
        return;
      }
    }
    if (j.input.b64) delete j.input.b64; // no guardar audios ni fotos grandes
    if (j.input.imgs) j.input.imgs = [];
    if (j.input.fotos) j.input.fotos = [];
    this.save(j); this.badge();
    const watched = this.watching === j.id && document.getElementById('wk-' + j.id);
    if (!watched && j.estado === 'hecho') {
      toast(`✓ Listo: ${j.label}`, { label: 'Ver', fn: () => this.open(j) }, 10000);
      notify('Recetario', `Listo: ${j.label}`);
    } else if (!watched) toast(`No se pudo: ${j.label}`, { label: 'Ver', fn: () => (location.hash = '#/tareas') }, 8000);
    this.waiters.get(j.id)?.(j); this.waiters.delete(j.id);
  },
  cancel(j) { j.cancelled = true; Gemini.cancel(); this.remove(j.id); },
  remove(id) { this.list = this.list.filter((x) => x.id !== id); DB.del('jobs', id).catch(() => {}); this.badge(); },
  retry(j) { j.estado = 'trabajando'; j.error = ''; this.save(j); this.badge(); this.exec(j); },
  open(j) {
    if (JOB_OPENERS[j.tipo]) return JOB_OPENERS[j.tipo](j);
    if (['url', 'texto', 'voz', 'idea'].includes(j.tipo)) {
      const r = normalizeRecipe(j.result);
      if (j.tipo === 'url' && !r.fuente) r.fuente = j.input.url;
      r.probada = false;
      App.draft = r;
      this.remove(j.id);
      toast('Revisa la receta y pulsa Guardar');
      location.hash = '#/editar/nuevo';
    } else if (j.tipo === 'nevera') { ls.set('nevera_last', j.result); this.remove(j.id); location.hash = '#/nevera'; if (App.route === 'nevera') App.render(); }
    else if (j.tipo === 'menu') { saveMenu(j.input, j.result); this.remove(j.id); location.hash = '#/planes/menu'; if (App.route === 'planes') App.render(); }
    else if (j.tipo === 'menu2') { this.remove(j.id); App.menuWeek = j.input.semanas[0]; location.hash = '#/planes/menu'; if (App.route === 'planes') App.render(); }
  },
  badge() {
    const el = document.getElementById('jobs-ind');
    if (!el) return;
    const w = this.list.filter((j) => j.estado === 'trabajando').length, d = this.list.length - w;
    el.hidden = !this.list.length;
    el.innerHTML = w ? `<span class="mini-spin"></span>${w}` : `📥${d}`;
    el.title = w ? `${w} tareas trabajando` : `${d} tareas terminadas`;
  },
};

// Lanza una tarea y muestra la pantalla de espera; si sales de la pantalla, sigue en segundo plano
function runJobInView(v, tipo, label, input, msg) {
  // la tarea recibe una copia: al terminar borra sus fotos y audios, y aquí se guardan por si hay que reintentar
  const { job, done } = Jobs.start(tipo, label, { ...input });
  Jobs.watching = job.id;
  const t0 = Date.now();
  v.innerHTML = `<div class="center" id="wk-${job.id}" style="padding:40px 10px"><div class="spinner"></div><p id="wk-msg">${esc(msg)}</p>
    <p class="muted small"><span id="wk-t">0</span> s · suele tardar entre 10 y 40 segundos</p>
    <p class="small">Puedes salir de esta pantalla o usar otra parte de la app: seguirá trabajando y te avisaré al terminar.</p>
    <button class="btn secondary small" id="wk-x">Cancelar</button></div>`;
  $('#wk-x', v).onclick = () => { Jobs.cancel(job); App.render(); };
  const iv = setInterval(() => { const el = $('#wk-t', v); if (!el) return clearInterval(iv); el.textContent = Math.round((Date.now() - t0) / 1000); }, 1000);
  done.then((j) => {
    if (Jobs.watching === j.id) Jobs.watching = null;
    if (!document.getElementById('wk-' + j.id)) return; // el usuario se fue: ya se avisó
    if (j.estado === 'hecho') Jobs.open(j);
    else if (j.estado === 'error') {
      v.innerHTML = `<div class="card stack"><h3>No se ha podido</h3><p class="muted">${esc(j.error)}</p><div class="row"><button class="btn" id="retry">Volver a intentar</button>${['url', 'voz', 'idea'].includes(tipo) ? '<a class="btn secondary" href="#/nueva/texto">Pegar el texto</a>' : '<button class="btn secondary" id="back">Volver</button>'}</div></div>`;
      $('#back', v) && ($('#back', v).onclick = () => App.render());
      $('#retry', v).onclick = () => { Jobs.remove(j.id); runJobInView(v, tipo, label, input, msg); };
    }
  });
}

function viewJobs(v) {
  App.setTitle('Tareas', true);
  const L = Jobs.list.slice().reverse();
  v.innerHTML = `<p class="muted small">Aquí aparecen las tareas de la IA. Siguen trabajando aunque cambies de pantalla, y si cierras la app se retoman solas al abrirla.</p>
  ${L.length ? L.map((j) => `<div class="card row" style="margin-bottom:10px">
    <div class="grow"><b>${esc(j.label)}</b><div class="muted small">${j.estado === 'trabajando' ? '⏳ Trabajando…' : j.estado === 'hecho' ? '✓ Terminada' : '⚠ ' + esc(j.error || 'Error')}</div></div>
    ${j.estado === 'hecho' ? `<button class="btn small" data-open="${j.id}">Ver</button>` : ''}
 ${j.estado === 'error' && !['voz', 'nevera', 'inv_voz', 'inv_fotos', 'asistente_voz', 'inv_ticket'].includes(j.tipo) ? `<button class="btn small secondary" data-retry="${j.id}">Reintentar</button>` : ''}
    <button class="btn small danger" data-del="${j.id}">${ICON.x}</button></div>`).join('') : '<div class="empty"><p>No hay tareas.</p></div>'}`;
  const find = (id) => Jobs.list.find((j) => j.id === id);
  $$('[data-open]', v).forEach((b) => b.onclick = () => Jobs.open(find(b.dataset.open)));
  $$('[data-retry]', v).forEach((b) => b.onclick = () => { Jobs.retry(find(b.dataset.retry)); App.render(true); });
  $$('[data-del]', v).forEach((b) => b.onclick = () => { const j = find(b.dataset.del); if (j.estado === 'trabajando') Jobs.cancel(j); else Jobs.remove(j.id); App.render(true); });
}

/* ---------------- Categorías ---------------- */
function viewCategories(v) {
  App.setTitle('Categorías', true);
  const cats = Shared.cats();
  const count = (c) => Store.list.filter((r) => r.categoria === c).length;
  const sin = Store.list.filter((r) => !r.categoria);
  v.innerHTML = `<div class="card">
    ${cats.map((c, n) => `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">
      <span class="grow"><b>${esc(c)}</b> <span class="muted small">· ${count(c)} recetas</span></span>
      <button class="btn small secondary" data-ren="${n}">Renombrar</button>
      <button class="btn small danger" data-del="${n}" aria-label="Borrar">${ICON.trash}</button></div>`).join('')}
    <div class="row" style="margin-top:10px"><input id="newcat" class="grow" placeholder="Nueva categoría"><button class="btn" id="add">Añadir</button></div>
  </div>
  <div class="card stack" style="margin-top:12px">
    <b>${sin.length} recetas sin categoría</b>
    <button class="btn secondary" id="ai" ${!sin.length || !Gemini.key() ? 'disabled' : ''}>✨ Clasificarlas con la IA</button>
    ${!Gemini.key() ? '<p class="muted small">Necesita la clave de Gemini (Ajustes).</p>' : ''}
  </div>`;
  const setCats = (arr) => { Shared.data.categorias = arr; Shared.data.catMod = nowISO(); Shared.touch(); };
  $('#add', v).onclick = () => { const n = $('#newcat', v).value.trim(); if (n) { Shared.addCat(n); App.render(true); } };
  $$('[data-ren]', v).forEach((b) => b.onclick = async () => {
    const old = cats[+b.dataset.ren]; const n = (prompt('Nuevo nombre', old) || '').trim();
    if (!n || n === old) return;
    setCats(cats.map((c) => (c === old ? n : c)));
    for (const r of Store.list.filter((r) => r.categoria === old)) await Store.save({ ...r, categoria: n }, { version: false });
    App.render(true);
  });
  $$('[data-del]', v).forEach((b) => b.onclick = async () => {
    const c = cats[+b.dataset.del];
    if (!confirm(`¿Borrar la categoría "${c}"? Sus ${count(c)} recetas quedarán sin categoría (no se borran).`)) return;
    setCats(cats.filter((x) => x !== c));
    for (const r of Store.list.filter((r) => r.categoria === c)) await Store.save({ ...r, categoria: '' }, { version: false });
    App.render(true);
  });
  $('#ai', v).onclick = async () => {
    const b = $('#ai', v); b.disabled = true; b.textContent = 'Clasificando…';
    try {
      const res = await Gemini.categorize(sin);
      let n = 0;
      for (const a of res.asignaciones || []) {
        const r = Store.get(a.id);
        if (r && a.categoria) { if (!Shared.cats().includes(a.categoria)) Shared.addCat(a.categoria); await Store.save({ ...r, categoria: a.categoria }, { version: false }); n++; }
      }
      toast(`${n} recetas clasificadas`); App.render(true);
    } catch (e) { toast(e.message, null, 7000); b.disabled = false; b.textContent = '✨ Clasificarlas con la IA'; }
  };
}

/* ---------------- Planes: menú semanal, eventos y familia ---------------- */
function plansTabs(active) {
  return `<div class="seg">${[['menu', '🗓 Menú semanal'], ['eventos', '📅 Eventos'], ['familia', '👨‍👩‍👧 Familia']].map(([k, l]) => `<a href="#/planes/${k}" class="${active === k ? 'on' : ''}">${l}</a>`).join('')}</div>`;
}
function viewPlans(v, [tab]) {
  tab = tab || ls.get('plans_tab', 'menu'); ls.set('plans_tab', tab);
  if (tab === 'eventos') return viewEvents(v);
  if (tab === 'familia') return viewFamily(v);
  return viewMenu(v);
}

/* --- Familia --- */
const COME_TXT = { '0.4': 'muy poco (ración de niño pequeño)', '0.6': 'poco (ración infantil)', '0.8': 'algo menos que un adulto', '1': 'normal (ración de adulto)', '1.25': 'bastante', '1.5': 'mucho' };
function viewFamily(v) {
  App.setTitle('Planes', false);
  const fam = Shared.list('familia');
  const prox = Shared.list('ausencias').filter((a) => (a.hasta || a.desde) >= todayStr()).sort((a, b) => a.desde.localeCompare(b.desde));
  const fueraHoy = (p) => { const ks = ['comida', 'cena'].filter((k) => comensales(todayStr(), k).fuera.some((x) => x.id === p.id)); return ks.length === 2 ? 'Hoy no come ni cena en casa' : ks.length ? `Hoy no ${ks[0] === 'cena' ? 'cena' : 'come'} en casa` : ''; };
  v.innerHTML = plansTabs('familia') + `
    <p class="muted small">Cuenta qué le gusta y qué no a cada uno, y cuánto come. Con eso calculo las raciones y la IA prepara el menú, las ideas y la compra.</p>
    ${racionesCasa() ? `<div class="card small" style="margin-bottom:10px">🍽 En casa coméis unas <b>${fmtNum(racionesCasa())} raciones</b> por comida.</div>` : ''}
    <div class="card stack aus-card" style="margin-bottom:10px"><b>🧳 Quién no come en casa</b>
      ${prox.length ? prox.map((a) => `<div class="row aus-row"><span class="grow small">${esc(ausenciaTexto(a))}</span><button class="icon-btn" data-adel="${a.id}" aria-label="Quitar">${ICON.x}</button></div>`).join('') : '<p class="small muted" style="margin:0">Todos coméis en casa. Si alguien está fuera unos días o los niños comen con los abuelos, apúntalo y el menú, las raciones y la compra lo tienen en cuenta.</p>'}
      <button class="btn secondary" id="aus-add">🧳 Alguien no come en casa</button></div>
    ${fam.map((p) => `<div class="card" style="margin-bottom:10px"><div class="row"><b class="grow">${esc(p.nombre)}${p.edad ? ` <span class="muted small">· ${esc(p.edad)} años</span>` : ''}</b>
      <button class="btn small secondary" data-edit="${p.id}">Editar</button></div>
      <div class="small muted">🍽 Come ${esc(COME_TXT[String(parseNum(p.come) || comeDefault(p))] || 'normal')}</div>
      ${fueraHoy(p) ? `<div class="small">🧳 ${esc(fueraHoy(p))}</div>` : ''}
      ${p.gusta ? `<div class="small">😋 ${esc(p.gusta)}</div>` : ''}${p.noGusta ? `<div class="small">🙅 ${esc(p.noGusta)}</div>` : ''}${p.alergias ? `<div class="small" style="color:var(--danger)">⚠ ${esc(p.alergias)}</div>` : ''}</div>`).join('')}
    <div id="form"></div>
    <button class="btn" id="add" style="width:100%">+ Añadir persona</button>`;
  const form = (p) => {
    p = p || { id: uid(), nombre: '', edad: '', gusta: '', noGusta: '', alergias: '' };
    $('#form', v).innerHTML = `<div class="card stack" style="margin-bottom:10px">
      <div class="row"><label class="field grow"><span>Nombre</span><input id="fn" value="${esc(p.nombre)}"></label><label class="field" style="width:90px"><span>Edad</span><input id="fe" inputmode="numeric" value="${esc(p.edad)}"></label></div>
      <label class="field"><span>Le gusta</span><textarea id="fg" placeholder="Pasta, hamburguesas, pollo empanado, fresas…">${esc(p.gusta)}</textarea></label>
      <label class="field"><span>No le gusta</span><textarea id="fx" placeholder="Pescado con espinas, verdura cocida, cebolla…">${esc(p.noGusta)}</textarea></label>
      <label class="field"><span>Alergias o intolerancias</span><input id="fa" value="${esc(p.alergias)}" placeholder="Ninguna"></label>
      <label class="field"><span>Cuánto come</span><select id="fco">${Object.entries(COME_TXT).map(([k, l]) => `<option value="${k}" ${String(parseNum(p.come) || comeDefault(p)) === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="row"><button class="btn danger" id="fdel">${ICON.trash}</button><button class="btn secondary" id="fc">Cancelar</button><button class="btn grow" id="fs">Guardar</button></div></div>`;
    $('#add', v).hidden = true;
    $('#fc', v).onclick = () => App.render(true);
    $('#fdel', v).onclick = () => { if (Shared.get('familia', p.id) && confirm(`¿Quitar a ${p.nombre}?`)) Shared.remove('familia', p.id); App.render(true); };
    $('#fs', v).onclick = () => {
      Object.assign(p, { nombre: $('#fn', v).value.trim(), edad: $('#fe', v).value.trim(), gusta: $('#fg', v).value.trim(), noGusta: $('#fx', v).value.trim(), alergias: $('#fa', v).value.trim(), come: parseNum($('#fco', v).value) });
      if (!p.nombre) return toast('Pon un nombre');
      Shared.upsert('familia', p); App.render(true);
    };
    $('#fn', v).focus();
  };
  $('#add', v).onclick = () => form();
  $$('[data-edit]', v).forEach((b) => b.onclick = () => form({ ...Shared.get('familia', b.dataset.edit) }));
  $('#aus-add', v).onclick = () => ausenciaSheet();
  $$('[data-adel]', v).forEach((b) => b.onclick = () => {
    const a = Shared.get('ausencias', b.dataset.adel); if (!a) return;
    Shared.remove('ausencias', a.id); App.render(true);
    toast('Quitado: ' + ausenciaTexto(a), { label: 'Deshacer', fn: () => { a._del = false; Shared.upsert('ausencias', a); App.render(true); } });
  });
}

/* --- Menú semanal --- */
function mondayOf(d) { d = new Date(d); const k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return localISO(d); }
function addDays(s, n) { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return localISO(d); }
function puntos(n) { n = Math.round(n || 0); return `<span class="puntos" aria-label="${n} de 5">${'●'.repeat(n)}<span class="off">${'●'.repeat(Math.max(0, 5 - n))}</span></span>`; }
function stars(n, cls = '') { n = Math.round(n || 0); return `<span class="stars ${cls}">${'★'.repeat(n)}<span class="off">${'★'.repeat(Math.max(0, 5 - n))}</span></span>`; }
function saveMenu(input, res) {
  if (!Array.isArray(res?.dias) || !res.dias.length) throw new Error('no ha llegado ningún día');
  const prevM = Shared.get('menus', 'm' + input.semana);
  const lista = (xs, n) => (Array.isArray(xs) ? xs : []).map((x) => String(x || '').trim()).filter(Boolean).slice(0, n);
  const plato = (c) => (c && c.titulo ? { ...c, falta: lista(c.falta, 6), usa: lista(c.usa, 8) } : null);
  const m = { id: 'm' + input.semana, semana: input.semana, nivel: input.nivel, resumen: res.resumen || '', dias: res.dias.slice(0, 7).map((d, i) => ({ fecha: addDays(input.semana, i), dia: d.dia || DIAS_SEMANA[i], comida: plato(d.comida), cena: plato(d.cena) })) };
  if (input.jobKey) m.job = input.jobKey;
  if (prevM) m.dias.forEach((d, i) => ['comida', 'cena'].forEach((k) => { const o = prevM.dias[i]?.[k]; if (o && d[k] && o.titulo === d[k].titulo && o.voto) d[k].voto = o.voto; }));
  // lo que ya ha pasado esta semana se queda como estaba (o vacío si no había menú)
  m.dias.forEach((d, i) => { if (d.fecha < todayStr()) { const o = prevM?.dias?.[i]; d.comida = o?.comida || null; d.cena = o?.cena || null; } });
  if (typeof Peticiones !== 'undefined') Peticiones.aplicarEnMenu(m, prevM); // los platos que pidieron los niños y dijisteis que sí
  Shared.upsert('menus', m);
  // la preferencia de «saludable» es la de la semana en curso (la siguiente puede llevar medio punto más)
  const hoyW = mondayOf(new Date());
  if (input.semana <= hoyW || !Shared.get('menus', 'm' + hoyW)) { const s = Shared.data.salud; s.nivel = input.nivel; Shared.data.saludMod = nowISO(); }
  Shared.touch();
}
const DIAS_SEMANA = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
// Menú de varias semanas seguidas (esta y la siguiente), una detrás de otra para no repetir platos.
// Si la app se cierra a mitad, al retomarla no se rehacen las semanas que ya hizo esta misma tarea.
async function menuVariasSemanas(i) {
  for (const [n, semana] of i.semanas.entries()) {
    if (Shared.get('menus', 'm' + semana)?.job === i.jobKey) continue;
    const input = { semana, nivel: i.niveles[n], extra: i.extra, jobKey: i.jobKey };
    try { saveMenu(input, await Gemini.menu(input)); } catch (e) { if (e.cancelled) throw e; throw new Error(`El menú de la semana del ${semana} no vino bien: ${e.message}`); }
    if (App.route === 'planes') App.render(true);
  }
  return { semanas: i.semanas };
}
function viewMenu(v) {
  App.setTitle('Planes', false);
  const hoyW = mondayOf(new Date()), sigW = addDays(hoyW, 7);
  let semana = App.menuWeek || hoyW;
  const m = Shared.get('menus', 'm' + semana);
  const sal = Shared.data.salud;
  const prev = Shared.get('menus', 'm' + addDays(semana, -7));
  const sugerido = Math.min(sal.objetivo || 4.5, Math.round(((prev ? prev.nivel : sal.nivel) + (sal.auto && prev ? 0.5 : 0)) * 2) / 2);
  let nivel = App.nivelMenu?.[semana] ?? (m ? m.nivel : sugerido);
  const fmtW = (s) => new Date(s + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  const running = Jobs.list.find((j) => j.estado === 'trabajando' && ((j.tipo === 'menu' && j.input.semana === semana) || (j.tipo === 'menu2' && j.input.semanas.includes(semana))));
  // esta semana y la siguiente se preparan juntas: el botón hace las que falten
  const faltan = semana === hoyW || semana === sigW ? [hoyW, sigW].filter((w) => !Shared.get('menus', 'm' + w)) : [];
  const nombreW = (w) => (w === hoyW ? 'esta semana' : w === sigW ? 'la semana que viene' : 'esta semana');
  const genTxt = running ? '⏳ Preparando el menú…'
    : faltan.length === 2 ? '✨ Preparar el menú de esta semana y la siguiente'
    : faltan.length === 1 ? `✨ Preparar el menú de ${nombreW(faltan[0])}`
    : m ? `🔄 Rehacer el menú de ${nombreW(semana)}` : '✨ Generar menú de la semana';
  const avg = (k) => { const xs = m ? m.dias.flatMap((d) => [d.comida, d.cena]).filter((c) => c && c[k] != null).map((c) => +c[k] || 0) : []; return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; };
  const ausW = ausenciasSemana(semana);
  // lo que hay que comprar: platos de hoy en adelante que sí se comen en casa
  const futuros = m ? { dias: m.dias.map((d) => (d.fecha < todayStr() ? {} : { comida: comensales(d.fecha, 'comida').todos ? null : d.comida, cena: comensales(d.fecha, 'cena').todos ? null : d.cena })) } : null;
  const compraW = m ? faltaDe(futuros) : [];
  const conFalta = m && m.dias.some((d) => Array.isArray(d.comida?.falta) || Array.isArray(d.cena?.falta));
  v.innerHTML = plansTabs('menu') + `
    <div class="seg small-seg week-seg">${[[hoyW, 'Esta semana'], [sigW, 'La que viene']].map(([w, l]) => `<a href="javascript:void 0" data-w="${w}" class="${semana === w ? 'on' : ''}">${l}${Shared.get('menus', 'm' + w) ? ' ✓' : ''}</a>`).join('')}</div>
    <div class="row" style="margin:6px 0 10px"><button class="btn small secondary" id="pw" aria-label="Semana anterior">‹</button><b class="grow center">Semana del ${fmtW(semana)} al ${fmtW(addDays(semana, 6))}</b><button class="btn small secondary" id="nw" aria-label="Semana siguiente">›</button></div>
    ${typeof peticionesHTML === 'function' ? peticionesHTML(semana) : ''}
    ${!Shared.list('familia').length ? `<div class="card small" style="margin-bottom:10px">👨‍👩‍👧 Añade primero a la familia y sus gustos en la pestaña <a href="#/planes/familia">Familia</a> para que el menú se adapte.</div>` : ''}
    <div class="card stack">
      <div><div class="row"><b class="grow">¿Más saludable o más a su gusto?</b><span>${stars(nivel)}</span></div>
        <input type="range" id="lvl" min="1" max="5" step="0.5" value="${nivel}" style="width:100%;margin-top:6px">
        <div class="row small muted"><span class="grow">😋 Lo que más les gusta</span><span>🥦 Muy saludable</span></div>
        <p class="small muted nivel-txt" id="nivel-txt" style="margin:6px 0 0">${esc(cap(nivelTexto(nivel)))}</p>
        <div id="aplicar"></div></div>
      <label class="row small" style="gap:8px"><input type="checkbox" id="auto" ${sal.auto ? 'checked' : ''}> Subir medio punto de salud cada semana (hasta ${sal.objetivo || 4.5} ★) para cambiar el hábito poco a poco</label>
      <input id="extra" placeholder="Peticiones (opcional): poco tiempo el martes, cena ligera…">
      <a class="small" href="#/ajustes" style="color:var(--muted)">🍲 Costumbres: ${esc((Shared.cfg ? Shared.cfg().patrones : []).join(' · ') || 'ninguna')} <u>editar</u></a>
      <a class="small" href="#/ajustes" style="color:var(--muted)">🧺 Creatividad ${puntos(creatividad())}: ${esc(CREATIVIDAD[creatividad()].split(':')[0])} <u>cambiar</u></a>${typeof Consumo !== 'undefined' ? Consumo.lineaMenu() : ''}
      <button class="btn btn-big" id="gen" ${running ? 'disabled' : ''}>${genTxt}</button>
      ${!running && m && faltan.length && !faltan.includes(semana) ? `<button class="btn secondary small" id="regen">🔄 Rehacer el menú de ${nombreW(semana)}</button>` : ''}
      ${!Gemini.key() ? '<p class="muted small">Necesita la clave de Gemini (Ajustes).</p>' : ''}
    </div>
    <div class="card aus-card small" style="margin-top:12px">${ausW.length ? `<b>🧳 No comen en casa</b>${ausW.map((a) => `<div>${esc(ausenciaTexto(a))}</div>`).join('')}` : '<span class="muted">🏠 Esta semana coméis todos en casa.</span>'}
      <button class="btn small secondary" id="aus-add">🧳 Alguien no come en casa</button></div>
    ${m ? `<div class="card" style="margin-top:12px"><div class="row"><span class="grow small">Salud media ${stars(avg('salud'))}</span><span class="small">Gusto niños ${stars(avg('gusto'), 'kid')}</span></div>${m.resumen ? `<p class="small" style="margin:8px 0 0">💡 ${esc(m.resumen)}</p>` : ''}
        ${compraW.length ? `<div class="compra-menu"><span class="small">🛒 Para este menú hay que comprar: <b>${esc(compraW.join(', '))}</b></span><button class="btn small secondary" id="falta-add">Añadir a la compra</button></div>` : conFalta ? '<p class="small" style="margin:8px 0 0">🏠 Todo con lo que hay en casa.</p>' : ''}</div>
      <div class="menu-days">${m.dias.map((d, i) => `<div class="day ${d.fecha === todayStr() ? 'today' : ''}"><div class="dname">${esc(d.dia || '')} <span class="muted small">${fmtW(d.fecha)}</span>${sinCocinarDe(d.fecha) ? ' <span class="tag-sc">🍱 sin cocinar</span>' : ''}</div>
        ${['comida', 'cena'].map((k) => {
          const c = comensales(d.fecha, k);
          if (c.todos) return `<div class="meal fuera"><span class="mk">${k === 'comida' ? '☀️' : '🌙'}</span> <span class="small">🧳 Nadie ${k === 'comida' ? 'come' : 'cena'} en casa${c.nota ? ` · ${esc(c.nota)}` : ''}</span></div>`;
          const quien = c.fuera.length ? `<div class="small quien">👥 ${fmtNum(racionesDe(d.fecha, k))} raciones · sin ${esc(listaNombres(c.fuera.map((p) => p.nombre)))}${c.nota ? ` (${esc(c.nota)})` : ''}</div>` : '';
          if (!d[k]) return quien ? `<div class="meal"><span class="mk">${k === 'comida' ? '☀️' : '🌙'}</span>${quien}</div>` : '';
          return `<div class="meal">
          <div class="row"><span class="mk">${k === 'comida' ? '☀️' : '🌙'}</span><b class="grow">${d[k].id && Store.get(d[k].id) ? `<a href="#/receta/${d[k].id}">${esc(d[k].titulo)}</a>` : esc(d[k].titulo)}</b></div>
          ${quien}
          ${d[k].falta?.length ? `<div class="small falta">🛒 Falta: ${esc(d[k].falta.join(', '))}</div>` : ''}
          ${d[k].salud != null || d[k].gusto != null ? `<div class="row small"><span>🥦 ${stars(d[k].salud)}</span><span>😋 ${stars(d[k].gusto, 'kid')}</span></div>` : ''}
          ${d[k].pidio ? `<div class="small pidio">🙋 Lo pidió ${esc(d[k].pidio)}</div>` : ''}
          ${d[k].truco ? `<div class="small muted">💡 ${esc(d[k].truco)}</div>` : ''}
          ${d[k].descongelar ? `<div class="small thaw">❄️ La noche antes, saca del congelador: ${esc(d[k].descongelar)}</div>` : ''}
          <div class="row" style="margin-top:6px">
            <button class="btn small ${d[k].voto === 1 ? 'ok' : 'secondary'}" data-vote="${i}:${k}:1">👍 Les gustó</button>
            <button class="btn small ${d[k].voto === -1 ? '' : 'secondary'}" data-vote="${i}:${k}:-1">👎</button>
            ${Gemini.key() ? `<button class="btn small secondary" data-alt="${i}:${k}">🔄 Cambiar</button>` : ''}
            ${d[k].id && Store.get(d[k].id) ? '' : `<button class="btn small secondary" data-idea="${i}:${k}">📝 Crear receta</button>`}
          </div></div>`;
        }).join('')}</div>`).join('')}</div>
      <div class="row" style="margin-top:12px"><button class="btn secondary grow" id="shop">🛒 Ingredientes a la compra</button><button class="btn secondary grow" id="pdf">📤 Compartir PDF</button></div>
      ${Gemini.key() ? '<button class="btn secondary" id="rework" style="width:100%;margin-top:8px">🔄 Reajustar con lo que hay en el inventario</button>' : ''}` : ''}`;
  $$('[data-w]', v).forEach((a) => a.onclick = () => { App.menuWeek = a.dataset.w; App.render(true); });
  $('#pw', v).onclick = () => { App.menuWeek = addDays(semana, -7); App.render(true); };
  $('#nw', v).onclick = () => { App.menuWeek = addDays(semana, 7); App.render(true); };
  // al mover el control: se ve qué significa, se guarda como preferencia y se puede aplicar al menú ya hecho
  const pintaAplicar = () => {
    const box = $('#aplicar', v); if (!box) return;
    const otra = semana === hoyW ? ' y la semana que viene' : '';
    box.innerHTML = m && !running && nivel !== m.nivel ? `<button class="btn" id="aplicar-btn" style="width:100%;margin-top:8px">🔄 Aplicar el nivel ${fmtNum(nivel)} al menú: ${semana === hoyW ? 'desde hoy' : 'esta semana'}${otra}</button>` : '';
    $('#aplicar-btn', v) && ($('#aplicar-btn', v).onclick = () => {
      if (!Gemini.key()) return (location.hash = '#/ajustes');
      const ws = semana === hoyW ? [hoyW, sigW] : [semana];
      const sube = sal.auto ? Math.min(sal.objetivo || 4.5, nivel + 0.5) : nivel;
      Jobs.start('menu2', nivel > m.nivel ? 'Menú más saludable' : 'Menú más a su gusto', { jobKey: uid(), semanas: ws, niveles: ws.map((w, i) => (i ? Math.max(nivel, sube) : nivel)), extra: $('#extra', v).value.trim() });
      App.nivelMenu = { ...App.nivelMenu, [semana]: undefined };
      toast(nivel > m.nivel ? 'Rehaciendo el menú más saludable… te aviso al terminar' : 'Rehaciendo el menú más a su gusto… te aviso al terminar');
      App.render(true);
    });
  };
  $('#lvl', v).oninput = (e) => {
    nivel = +e.target.value;
    e.target.previousElementSibling.querySelector('span:last-child').innerHTML = stars(nivel);
    $('#nivel-txt', v).textContent = cap(nivelTexto(nivel));
  };
  $('#lvl', v).onchange = () => {
    App.nivelMenu = { ...App.nivelMenu, [semana]: nivel };
    sal.nivel = nivel; Shared.data.saludMod = nowISO(); Shared.touch(); // preferencia para los próximos menús
    pintaAplicar();
  };
  pintaAplicar();
  $('#auto', v).onchange = (e) => { sal.auto = e.target.checked; Shared.data.saludMod = nowISO(); Shared.touch(); };
  const genW = (w) => {
    if (!Gemini.key()) return (location.hash = '#/ajustes');
    Jobs.start('menu', 'Menú semana del ' + fmtW(w), { semana: w, nivel, extra: $('#extra', v).value.trim() });
    toast('Preparando el menú… puedes seguir usando la app');
    App.render(true);
  };
  $('#gen', v).onclick = () => {
    if (!faltan.length) return genW(semana);
    if (!Gemini.key()) return (location.hash = '#/ajustes');
    // la semana que se ve usa el nivel elegido; la otra sube medio punto si está activado
    const nivelDe = (w) => {
      if (w === semana) return nivel;
      const base = Shared.get('menus', 'm' + addDays(w, -7))?.nivel ?? (w > semana ? nivel : sal.nivel);
      return sal.auto && w > semana ? Math.min(sal.objetivo || 4.5, base + 0.5) : base;
    };
    const label = faltan.length === 2 ? 'Menú de esta semana y la siguiente' : 'Menú de ' + nombreW(faltan[0]);
    Jobs.start('menu2', label, { jobKey: uid(), semanas: faltan, niveles: faltan.map(nivelDe), extra: $('#extra', v).value.trim() });
    toast(faltan.length === 2 ? 'Preparando el menú de las dos semanas… te aviso al terminar' : 'Preparando el menú… te aviso al terminar');
    App.render(true);
  };
  $('#regen', v) && ($('#regen', v).onclick = () => genW(semana));
  $('#aus-add', v).onclick = () => ausenciaSheet();
  if (!m) return;
  $$('[data-vote]', v).forEach((b) => b.onclick = () => {
    const [i, k, val] = b.dataset.vote.split(':'); const c = m.dias[+i][k];
    c.voto = c.voto === +val ? 0 : +val; Shared.upsert('menus', m); App.render(true);
  });
  $$('[data-idea]', v).forEach((b) => b.onclick = () => {
    const [i, k] = b.dataset.idea.split(':'); const c = m.dias[+i][k];
    if (!Gemini.key()) return (location.hash = '#/ajustes');
    Jobs.start('idea', 'Receta: ' + c.titulo, { titulo: c.titulo, raciones: racionesCasa() || 4, truco: c.truco });
    toast('Escribiendo la receta… te aviso al terminar');
  });
  $('#shop', v).onclick = () => {
    const comidas = m.dias.filter((d) => d.fecha >= todayStr()).flatMap((d) => ['comida', 'cena'].map((k) => ({ c: d[k], r: racionesDe(d.fecha, k) }))).filter((x) => x.c && x.r !== 0);
    const rs = comidas.filter((x) => x.c.id && Store.get(x.c.id)).map((x) => ({ rid: x.c.id, raciones: x.r || 4 }));
    const n = addToShopping(rs, 'Menú ' + fmtW(semana));
    const sinReceta = comidas.filter((x) => !(x.c.id && Store.get(x.c.id)));
    const f = addTextsToShopping(faltaDe({ dias: sinReceta.map((x) => ({ comida: x.c })) }), 'Menú ' + fmtW(semana));
    const sinDatos = sinReceta.filter((x) => !Array.isArray(x.c.falta)).length;
    toast(`${n + f} cosas añadidas a la compra${sinDatos ? `. ${sinDatos} platos no están en el recetario: créalos con "Crear receta" para sumar sus ingredientes` : ''}`, null, 7000);
  };
  $('#falta-add', v) && ($('#falta-add', v).onclick = () => {
    const k = addTextsToShopping(compraW, 'Menú ' + fmtW(semana));
    toast(k ? `🛒 ${k} ${k === 1 ? 'cosa añadida' : 'cosas añadidas'} a la compra` : 'Ya estaba todo en la lista de la compra', { label: 'Ver', fn: () => (location.hash = '#/compra') }, 6000);
  });
  $('#pdf', v).onclick = () => Pdf.shareMenu(m);
  $('#rework', v) && ($('#rework', v).onclick = () => { reworkMenu(); App.render(true); });
  $$('[data-alt]', v).forEach((b) => b.onclick = () => { const [i, k] = b.dataset.alt.split(':'); changeDish(m, +i, k); });
}
// Cambiar un plato del menú: la IA propone alternativas
function changeDish(m, i, k) {
  const d = m.dias[i], cur = d[k];
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card"><h3>Cambiar ${k === 'comida' ? 'la comida' : 'la cena'} del ${esc(d.dia || '')}</h3>
    <p class="small muted" style="margin:0">Ahora: ${esc(cur?.titulo || '—')}</p>
    <input id="mot" placeholder="¿Por qué? (opcional): algo más rápido, sin pescado, que les guste más…">
    <button class="btn" id="find">✨ Buscar alternativas</button>
    <div id="opts"></div>
    <button class="btn secondary" id="cx">Cerrar</button></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  box.onclick = (e) => { if (e.target === box) close(); };
  $('#cx', box).onclick = close;
  $('#find', box).onclick = async () => {
    const b = $('#find', box); b.disabled = true; b.textContent = 'Pensando…';
    $('#opts', box).innerHTML = '<div class="spinner" style="width:28px;height:28px"></div>';
    try {
      const res = await Gemini.alternatives(m, i, k, $('#mot', box).value.trim());
      const ops = (res.opciones || []).filter((o) => o && o.titulo);
      $('#opts', box).innerHTML = ops.map((o, n) => `<button class="add-opt" data-op="${n}"><div class="ico">🍽</div><div><b>${esc(o.titulo)}</b><span>🥦 ${'★'.repeat(Math.round(o.salud || 0))} · 😋 ${'★'.repeat(Math.round(o.gusto || 0))}${o.truco ? ' · ' + esc(o.truco) : ''}</span></div></button>`).join('') || '<p class="muted small">No han llegado propuestas. Prueba otra vez.</p>';
      $$('[data-op]', box).forEach((x) => x.onclick = () => {
        d[k] = { ...ops[+x.dataset.op], voto: 0 };
        if (d[k].id && !Store.get(d[k].id)) d[k].id = null;
        Shared.upsert('menus', m); close(); toast('Plato cambiado'); App.render(true);
      });
    } catch (e) { $('#opts', box).innerHTML = `<p class="small" style="color:var(--danger)">${esc(e.message)}</p>`; }
    b.disabled = false; b.textContent = '✨ Buscar otras';
  };
}

/* --- Eventos --- */
function viewEvents(v) {
  App.setTitle('Planes', false);
  const evs = Shared.list('eventos').sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));
  const hoy = todayStr();
  const prox = evs.filter((e) => !e.fecha || e.fecha >= hoy), pas = evs.filter((e) => e.fecha && e.fecha < hoy).reverse();
  const card = (e) => `<a class="hist-link" href="#/evento/${e.id}"><span>🎉</span><div class="grow"><b>${esc(e.nombre)}</b><div class="muted small">${e.fecha ? new Date(e.fecha + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Sin fecha'} · ${e.recetas.length} recetas · ${e.invitados || '?'} personas</div></div><span class="muted">›</span></a>`;
  v.innerHTML = plansTabs('eventos') + `
    <div class="card stack"><b>Nuevo evento</b>
      <input id="en" placeholder="Cumpleaños de Sergio, Nochebuena…">
      <div class="row"><input id="ef" type="date" class="grow"><input id="ei" inputmode="numeric" placeholder="Personas" style="width:110px"></div>
      <button class="btn" id="add">Crear evento</button></div>
    ${prox.length ? `<div class="section-title">Próximos</div>${prox.map(card).join('')}` : ''}
    ${pas.length ? `<div class="section-title">Pasados</div>${pas.map(card).join('')}` : ''}
    ${!evs.length ? '<p class="muted small center" style="margin-top:16px">Crea un evento y guarda en él las recetas que quieras preparar. Desde cada receta también puedes pulsar "Guardar para un evento".</p>' : ''}`;
  $('#add', v).onclick = () => {
    const nombre = $('#en', v).value.trim(); if (!nombre) return toast('Ponle un nombre');
    const e = Shared.upsert('eventos', { id: uid(), nombre, fecha: $('#ef', v).value, invitados: parseNum($('#ei', v).value) || '', recetas: [], notas: '' });
    location.hash = '#/evento/' + e.id;
  };
}
function viewEvent(v, [id]) {
  const e = Shared.get('eventos', id);
  if (!e) { location.hash = '#/planes/eventos'; return; }
  App.setTitle(e.nombre, true);
  const opts = Store.list.filter((r) => !e.recetas.some((x) => x.rid === r.id));
  v.innerHTML = `<div class="card stack">
      <label class="field"><span>Nombre</span><input id="en" value="${esc(e.nombre)}"></label>
      <div class="row"><label class="field grow"><span>Fecha</span><input id="ef" type="date" value="${esc(e.fecha)}"></label><label class="field" style="width:110px"><span>Personas</span><input id="ei" inputmode="numeric" value="${esc(e.invitados)}"></label></div>
      <label class="field"><span>Notas</span><textarea id="eno" placeholder="Horario, quién trae qué…">${esc(e.notas)}</textarea></label>
    </div>
    <div class="section-title">Recetas del evento</div>
    <div class="card">
      ${e.recetas.length ? e.recetas.map((x, n) => { const r = Store.get(x.rid); return r ? `<div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">
        <a class="grow" href="#/receta/${r.id}">${esc(r.titulo)}${tandasHint(r, x.raciones)}</a><input data-rac="${n}" inputmode="decimal" value="${fmtNum(x.raciones)}" style="width:64px;text-align:center"><span class="muted small">rac.</span>
        <button class="btn small danger" data-rm="${n}">${ICON.x}</button></div>` : ''; }).join('') : '<p class="muted small">Todavía no hay recetas.</p>'}
      ${opts.length ? `<div class="row" style="margin-top:10px"><select id="sel" class="grow"><option value="">+ Añadir receta…</option>${opts.map((r) => `<option value="${r.id}">${esc(r.titulo)}</option>`).join('')}</select></div>` : ''}
    </div>
    <div class="stack" style="margin-top:14px">
      <button class="btn" id="shop" ${e.recetas.length ? '' : 'disabled'}>🛒 Añadir ingredientes a la lista de la compra</button>
      <button class="btn secondary" id="cook" ${e.recetas.length ? '' : 'disabled'}>👩‍🍳 Cocinar a la vez (hasta ${MAX_SESSIONS})</button>
      <button class="btn secondary" id="pdf" ${e.recetas.length ? '' : 'disabled'}>📤 Compartir el menú en PDF</button>
      <button class="btn danger" id="del">${ICON.trash} Borrar evento</button>
    </div>`;
  const save = () => { e.nombre = $('#en', v).value.trim() || e.nombre; e.fecha = $('#ef', v).value; e.invitados = parseNum($('#ei', v).value) || ''; e.notas = $('#eno', v).value; Shared.upsert('eventos', e); };
  ['#en', '#ef', '#ei', '#eno'].forEach((s) => ($(s, v).onchange = () => { save(); App.setTitle(e.nombre, true); }));
  $$('[data-rac]', v).forEach((i) => i.onchange = () => { e.recetas[+i.dataset.rac].raciones = parseNum(i.value) || 1; Shared.upsert('eventos', e); App.render(true); });
  $$('[data-rm]', v).forEach((b) => b.onclick = () => { e.recetas.splice(+b.dataset.rm, 1); Shared.upsert('eventos', e); App.render(true); });
  $('#sel', v) && ($('#sel', v).onchange = (ev) => { const r = Store.get(ev.target.value); if (!r) return; e.recetas.push({ rid: r.id, raciones: e.invitados || r.raciones }); Shared.upsert('eventos', e); App.render(true); });
  $('#shop', v).onclick = () => { const n = addToShopping(e.recetas, e.nombre); toast(`${n} ingredientes añadidos a la compra`, { label: 'Ver', fn: () => (location.hash = '#/compra') }); };
  $('#cook', v).onclick = () => {
    let n = 0;
    for (const x of e.recetas) {
      const r = Store.get(x.rid); if (!r || Cook.sessions.some((s) => s.rid === r.id)) continue;
      if (Cook.sessions.length >= MAX_SESSIONS) break;
      Cook.sessions.push({ rid: r.id, step: -1, factor: (x.raciones || r.raciones) / r.raciones, checked: [] }); n++;
    }
    Cook.setActive(Math.max(0, Cook.sessions.length - n)); location.hash = '#/cocina';
  };
  $('#pdf', v).onclick = () => Pdf.shareRecipes(e.recetas.map((x) => Store.get(x.rid)).filter(Boolean), e.nombre, null, e);
  $('#del', v).onclick = () => { if (confirm(`¿Borrar el evento "${e.nombre}"? Las recetas no se borran.`)) { Shared.remove('eventos', e.id); location.hash = '#/planes/eventos'; } };
}
// «4 tandas de 5 raciones en la Thermomix», si no cabe de una vez
function tandasHint(r, raciones) {
  const pl = Tandas.plan(r, raciones || r.raciones);
  return pl && pl.n > 1 ? `<div class="muted small">${pl.tipo === 'thermomix' ? '🔄' : '🍲'} ${esc(Tandas.resumen(pl))}</div>` : '';
}
function pickEvent(rid, raciones) {
  const evs = Shared.list('eventos').filter((e) => !e.fecha || e.fecha >= todayStr());
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card"><h3>Guardar para un evento</h3>
    ${evs.map((e) => `<button class="add-opt" data-ev="${e.id}"><div class="ico">🎉</div><div><b>${esc(e.nombre)}</b><span>${e.fecha || 'Sin fecha'}</span></div></button>`).join('')}
    <div class="row" style="margin-top:10px"><input id="pn" class="grow" placeholder="Nuevo evento…"><input id="pf" type="date" style="width:150px"></div>
    <div class="row" style="margin-top:10px"><button class="btn secondary" id="pc">Cancelar</button><button class="btn grow" id="pnew">Crear y guardar</button></div></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  const add = (e) => { if (!e.recetas.some((x) => x.rid === rid)) e.recetas.push({ rid, raciones: e.invitados || raciones }); Shared.upsert('eventos', e); close(); toast(`Guardada en "${e.nombre}"`, { label: 'Ver', fn: () => (location.hash = '#/evento/' + e.id) }); };
  box.onclick = (ev) => { if (ev.target === box) close(); };
  $('#pc', box).onclick = close;
  $$('[data-ev]', box).forEach((b) => b.onclick = () => add(Shared.get('eventos', b.dataset.ev)));
  $('#pnew', box).onclick = () => { const n = $('#pn', box).value.trim(); if (!n) return toast('Ponle nombre al evento'); add({ id: uid(), nombre: n, fecha: $('#pf', box).value, invitados: '', recetas: [], notas: '' }); };
}

/* La lista de la compra está en casa.js */

/* ---------------- Foto de la nevera ---------------- */
function viewFridge(v, [mode]) {
  App.setTitle('Ideas para cocinar', true);
  const last = ls.get('nevera_last');
  const running = Jobs.list.find((j) => ['nevera', 'gastar'].includes(j.tipo) && j.estado === 'trabajando');
  if (running) { v.innerHTML = '<div class="center" style="padding:40px 10px"><div class="spinner"></div><p>Pensando qué puedes cocinar…</p><p class="small">Puedes usar otra parte de la app; te aviso al terminar.</p></div>'; return; }
  if (!last || mode === 'nueva') { location.replace('#/inventario/fotos'); return; }
  fridgeResult(v, last);
}
function fridgeResult(v, res) {
  const ideas = res.ideas || [], del = (res.del_recetario || []).filter((x) => Store.get(x.id));
  v.innerHTML = `
    ${res.congelar?.length ? `<div class="card alert-card"><b>❄️ Conviene congelar ya</b>${res.congelar.map((x) => `<div class="small">${esc(x)}</div>`).join('')}</div>` : ''}
    ${res.detectado?.length && !res.inventario ? `<div class="card"><b>He visto</b><div class="tags" style="margin-top:6px">${res.detectado.map((x) => `<span>${esc(x)}</span>`).join('')}</div></div>` : ''}
    ${del.length ? `<div class="section-title">Con tu recetario</div>${del.map((x) => `<a class="hist-link" href="#/receta/${x.id}"><span>📖</span><div class="grow"><b>${esc(Store.get(x.id).titulo)}</b>${x.faltan?.length ? `<div class="muted small">Falta: ${esc(x.faltan.join(', '))}</div>` : '<div class="small" style="color:var(--ok)">Tienes todo</div>'}</div><span class="muted">›</span></a>`).join('')}` : ''}
    ${ideas.length ? `<div class="section-title">Ideas nuevas</div>${ideas.map((it, n) => { const r = normalizeRecipe(it.receta || {}); return `<div class="card tip">
      <b>${esc(r.titulo)}</b><p class="small muted" style="margin:4px 0">${esc(it.por_que || r.descripcion)}</p>
      ${it.faltan?.length ? `<p class="small" style="margin:0 0 8px">🛒 Falta: ${esc(it.faltan.join(', '))}</p>` : ''}
      <details><summary class="small" style="cursor:pointer;color:var(--accent-2)">Ver receta</summary><ul class="small">${r.ingredientes.map((i) => `<li>${esc(ingText(i, 1))}</li>`).join('')}</ul><ol class="small">${r.pasos.map((p) => `<li>${esc(stepPlain(p.texto, r, 1))}</li>`).join('')}</ol></details>
      <div class="row" style="margin-top:8px"><button class="btn small secondary" data-save="${n}">💾 Guardar en recetario</button><button class="btn small" data-cook="${n}">👩‍🍳 Cocinar</button></div></div>`; }).join('')}` : ''}
    ${res.compra?.length ? `<div class="section-title">Lista de la compra sugerida</div><div class="card"><ul class="small">${res.compra.map((c) => `<li>${esc(c)}</li>`).join('')}</ul><button class="btn secondary" id="tocart" style="width:100%">🛒 Añadir a mi lista</button></div>` : ''}
    <a class="btn secondary" href="#/inventario" style="width:100%;margin-top:14px">Ir al inventario</a>`;
  const saveIdea = async (n) => { const r = normalizeRecipe(ideas[n].receta || {}); r.id = uid(); r.probada = false; r.notaCambio = 'Idea de la foto de la nevera'; return Store.save(r); };
  $$('[data-save]', v).forEach((b) => b.onclick = async () => { await saveIdea(+b.dataset.save); b.textContent = '✓ Guardada'; b.disabled = true; });
  $$('[data-cook]', v).forEach((b) => b.onclick = async () => { const r = await saveIdea(+b.dataset.cook); Cook.start(r.id, 1); });
  $('#tocart', v) && ($('#tocart', v).onclick = () => { const n = addTextsToShopping(res.compra, 'Nevera'); toast(`${n} cosas añadidas`, { label: 'Ver', fn: () => (location.hash = '#/compra') }); });
}

/* ---------------- PDF (para compartir por WhatsApp, correo…) ---------------- */
const Pdf = {
  lib: null,
  async load() {
    if (window.jspdf) return window.jspdf.jsPDF;
    await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'; s.onload = res; s.onerror = () => rej(new Error('No se pudo cargar el generador de PDF (¿sin internet?)')); document.head.appendChild(s); });
    return window.jspdf.jsPDF;
  },
  clean(t) {
    return String(t || '').replace(/(\d)([⅓⅔])/g, '$1 $2').replace(/⅓/g, '1/3').replace(/⅔/g, '2/3').replace(/[→➜]/g, '->').replace(/[–—]/g, '-').replace(/[“”«»]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...').replace(/↺/g, '(inverso)').replace(/[^\x00-\xFF]/gu, '');
  },
  async imgData(name) {
    const u = await Fotos.url(name); if (!u) return null;
    const blob = await (await fetch(u)).blob();
    const data = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
    const size = await new Promise((r) => { const i = new Image(); i.onload = () => r([i.naturalWidth, i.naturalHeight]); i.onerror = () => r([4, 3]); i.src = data; });
    return { data, w: size[0], h: size[1] };
  },
  async build(title, sections) {
    const jsPDF = await this.load();
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const W = 210, M = 18, CW = W - 2 * M, BOT = 280;
    let y = M;
    const green = [77, 122, 52];
    const ensure = (h) => { if (y + h > BOT) { doc.addPage(); y = M; } };
    const text = (t, size = 11, style = 'normal', color = [40, 49, 38], indent = 0) => {
      doc.setFont('helvetica', style); doc.setFontSize(size); doc.setTextColor(...color);
      const lines = doc.splitTextToSize(this.clean(t), CW - indent);
      const lh = size * 0.42;
      for (const ln of lines) { ensure(lh); doc.text(ln, M + indent, y + lh * 0.8); y += lh; }
    };
    for (const sec of sections) await sec({ doc, text, ensure, get y() { return y; }, set y(v) { y = v; }, M, CW, green, newPage: () => { if (y > M) { doc.addPage(); y = M; } } });
    const pages = doc.getNumberOfPages();
    for (let p = 1; p <= pages; p++) { doc.setPage(p); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(140); doc.text(this.clean(`${title} · Recetario de casa · ${p}/${pages}`), M, 290); }
    return doc.output('blob');
  },
  recipeSection(r, factor, first) {
    return async (c) => {
      const plan = Tandas.plan(r, r.raciones * factor);
      const nT = plan && plan.n > 1 ? plan.n : 1, fT = factor / nT, pal = plan && Tandas.pal(plan);
      if (!first) c.newPage();
      c.text(r.titulo, 20, 'bold', c.green);
      c.y += 1;
      c.text([r.categoria, `${fmtNum(r.raciones * factor)} raciones`, r.tiempoTotalMin && fmtDur(r.tiempoTotalMin * 60), r.probada ? 'Probada' : 'Por probar'].filter(Boolean).join(' · '), 10, 'normal', [110, 116, 100]);
      if (nT > 1) c.text(`${plan.tipo === 'thermomix' ? 'No cabe de una vez en la Thermomix' : 'No cabe en una olla de casa'}: ${Tandas.resumen(plan)}.`, 10.5, 'bold');
      if (r.descripcion) c.text(r.descripcion, 11, 'italic');
      c.y += 3;
      if (r.fotos[0]) {
        try {
          const im = await this.imgData(r.fotos[0]);
          if (im) { const w = 90, h = Math.min(70, (w * im.h) / im.w); c.ensure(h + 4); c.doc.addImage(im.data, 'JPEG', c.M, c.y, (h * im.w) / im.h, h); c.y += h + 5; }
        } catch {}
      }
      c.text('Ingredientes', 13, 'bold', c.green); c.y += 1;
      for (const i of r.ingredientes) c.text('-  ' + ingText(i, factor) + (nT > 1 && i.escalar && i.cantidad != null ? ` (${fmtNum(ingQty(i, fT))}${i.unidad ? ' ' + i.unidad : ''} ${pal.cada})` : '') + (i.nota ? ` (${i.nota})` : ''), 11, 'normal', undefined, 2);
      c.y += 4;
      c.text('Preparación', 13, 'bold', c.green); c.y += 1;
      if (nT > 1) { c.text(`Cantidades ${pal.cadaLargo} (${fmtNum(plan.per)} raciones)${plan.tipo === 'thermomix' ? `: haz la receta ${nT} veces, vaciando el vaso entre tanda y tanda` : `, con las ${nT} ollas a la vez`}.`, 10, 'italic'); c.y += 1.5; }
      r.pasos.forEach((p, n) => {
        const extra = [p.segundos && fmtDur(p.segundos), p.thermomix?.temperatura, p.thermomix?.velocidad && 'vel. ' + p.thermomix.velocidad, p.thermomix?.inverso && 'giro inverso'].filter(Boolean).join(' · ');
        c.text(`${n + 1}.  ${stepPlain(p.texto, r, fT)}${extra ? `  [${extra}]` : ''}`, 11, 'normal', undefined, 2);
        c.y += 1.5;
      });
      if (r.notas) { c.y += 3; c.text('Notas', 13, 'bold', c.green); c.text(r.notas, 10.5); }
      if (r.fuente) { c.y += 3; c.text('Fuente: ' + r.fuente, 8.5, 'normal', [140, 140, 140]); }
    };
  },
  async share(blob, name, title) {
    const file = new File([blob], name, { type: 'application/pdf' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    toast('PDF descargado');
  },
  slug(t) { return (t || 'receta').normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^\w ]+/g, '').trim().replace(/\s+/g, ' ').slice(0, 60) || 'receta'; },
  async shareRecipes(list, title, factor, evento) {
    if (!list.length) return;
    toast('Preparando PDF…', null, 0);
    try {
      const secs = [];
      if (evento) secs.push(async (c) => {
        c.text(evento.nombre, 22, 'bold', c.green);
        c.text([evento.fecha && new Date(evento.fecha + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), evento.invitados && evento.invitados + ' personas'].filter(Boolean).join(' · '), 11);
        c.y += 4; c.text('Menú', 14, 'bold', c.green);
        evento.recetas.forEach((x) => {
          const r = Store.get(x.rid); if (!r) return;
          const pl = Tandas.plan(r, x.raciones || r.raciones);
          c.text('-  ' + r.titulo + ` (${fmtNum(x.raciones)} raciones${pl && pl.n > 1 ? ': ' + Tandas.resumen(pl) : ''})`, 12, 'normal', undefined, 2);
        });
        if (evento.notas) { c.y += 4; c.text(evento.notas, 10.5, 'italic'); }
      });
      list.forEach((r, n) => {
        const f = factor || (evento ? (evento.recetas.find((x) => x.rid === r.id)?.raciones || r.raciones) / r.raciones : 1);
        secs.push(this.recipeSection(r, f, n === 0 && !evento));
      });
      const blob = await this.build(title, secs);
      document.getElementById('toast').hidden = true;
      await this.share(blob, this.slug(title) + '.pdf', title);
    } catch (e) { toast(e.message, null, 7000); }
  },
  async shareMenu(m) {
    toast('Preparando PDF…', null, 0);
    try {
      const fmt = (s) => new Date(s + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });
      const title = 'Menú semana del ' + fmt(m.semana);
      const blob = await this.build(title, [async (c) => {
        c.text(title, 20, 'bold', c.green);
        if (m.resumen) c.text(m.resumen, 10.5, 'italic');
        const compra = faltaDe({ dias: m.dias.map((d) => (d.fecha < todayStr() ? {} : d)) });
        if (compra.length) c.text('Hay que comprar: ' + compra.join(', '), 10.5, 'normal');
        c.y += 3;
        for (const d of m.dias) {
          if (!d.comida && !d.cena) continue;
          c.ensure(22); c.text(`${d.dia || ''} ${fmt(d.fecha)}`, 13, 'bold', c.green);
          for (const k of ['comida', 'cena']) { const x = d[k]; if (comensales(d.fecha, k).todos) { c.text(`${k === 'comida' ? 'Comida' : 'Cena'}: fuera de casa`, 11, 'italic', [110, 116, 100], 2); continue; } if (!x) continue; c.text(`${k === 'comida' ? 'Comida' : 'Cena'}: ${x.titulo}${x.salud != null ? `   (salud ${x.salud}/5 · gusto ${x.gusto ?? '-'}/5)` : ''}`, 11, 'normal', undefined, 2); if (x.truco) c.text('Truco: ' + x.truco, 9.5, 'italic', [110, 116, 100], 6); }
          c.y += 2;
        }
      }]);
      document.getElementById('toast').hidden = true;
      await this.share(blob, this.slug(title) + '.pdf', title);
    } catch (e) { toast(e.message, null, 7000); }
  },
};


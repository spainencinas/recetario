'use strict';
/* =====================================================================
   Recetario — app web instalable (PWA)
   - Recetas guardadas en una carpeta de OneDrive (compartida entre los dos)
   - Paso a paso tipo Thermomix, calculadora de cantidades
   - Temporizadores con alarma y varias recetas a la vez (hasta 4)
   - Importar recetas desde una web, por voz o pegando texto (Gemini)
   ===================================================================== */

const APP_VERSION = '2.11.0';
const CLIENT_ID = '365d3c3b-c1a4-4926-888e-d4236584ea81';
const AUTHORITY = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const SCOPES = 'Files.ReadWrite.All User.Read offline_access';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const BASE_URL = new URL('./', location.href).href;
const MAX_SESSIONS = 4;
const DEFAULT_MODEL = 'gemini-flash-latest';
const FALLBACK_MODELS = ['gemini-flash-lite-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];

/* ---------------- Utilidades ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ls = {
  get(k, d = null) { try { const v = localStorage.getItem('rc_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('rc_' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('rc_' + k); } catch {} },
};

function toast(msg, action, ms = 3500) {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (action ? ` <button>${esc(action.label)}</button>` : '');
  t.hidden = false;
  if (action) t.querySelector('button').onclick = () => { t.hidden = true; action.fn(); };
  clearTimeout(toast._t);
  if (ms) toast._t = setTimeout(() => (t.hidden = true), ms);
}

function parseNum(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  let s = String(v).trim().replace(',', '.');
  const fr = { '¼': .25, '½': .5, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3 };
  let extra = 0;
  for (const [k, val] of Object.entries(fr)) if (s.includes(k)) { extra = val; s = s.replace(k, ''); }
  const m = s.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (m) return +m[1] / +m[2] + extra;
  const n = parseFloat(s || '0');
  return isFinite(n) ? n + extra : null;
}

function fmtNum(x) {
  if (x == null || x === '' || !isFinite(x)) return '';
  x = +x;
  if (x >= 100) return String(Math.round(x / 5) * 5);
  if (x >= 10) return String(Math.round(x));
  const whole = Math.floor(x), frac = x - whole;
  const fr = [[0, ''], [0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾'], [1, '']];
  for (const [v, s] of fr) {
    if (Math.abs(frac - v) < 0.04) {
      const w = v === 1 ? whole + 1 : whole;
      return (w ? String(w) : (s ? '' : '0')) + s;
    }
  }
  return String(Math.round(x * 10) / 10).replace('.', ',');
}

function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}
function fmtDur(sec) {
  if (!sec) return '';
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  if (h && m) return `${h} h ${m} min`;
  if (h) return `${h} h`;
  if (sec < 60) return `${sec} s`;
  return `${m} min`;
}

/* ---------------- Modelo de receta ---------------- */
function normalizeRecipe(r) {
  r = r || {};
  const out = {
    id: r.id || uid(),
    titulo: (r.titulo || 'Receta sin título').trim(),
    categoria: (r.categoria || '').trim(),
    descripcion: r.descripcion || '',
    raciones: parseNum(r.raciones) || 4,
    porTanda: parseNum(r.porTanda) || null, // raciones que caben de una vez (null = lo calcula la app)
    tiempoTotalMin: parseNum(r.tiempoTotalMin) || null,
    etiquetas: Array.isArray(r.etiquetas) ? r.etiquetas.filter(Boolean) : [],
    fuente: r.fuente || '',
    probada: !!r.probada,
    fotos: Array.isArray(r.fotos) ? r.fotos : [],
    notas: r.notas || '',
    ingredientes: [],
    pasos: [],
    creada: r.creada || new Date().toISOString(),
    modificada: r.modificada || new Date().toISOString(),
    autor: r.autor || '',
    notaCambio: r.notaCambio || '',
    historial: Array.isArray(r.historial) ? r.historial : [],
    valoraciones: Array.isArray(r.valoraciones) ? r.valoraciones : [],
  };
  const usedIds = new Set();
  (r.ingredientes || []).forEach((i, n) => {
    let id = (i.id || 'i' + (n + 1)).toString();
    while (usedIds.has(id)) id = id + 'x';
    usedIds.add(id);
    out.ingredientes.push({
      id,
      nombre: (i.nombre || '').trim(),
      cantidad: parseNum(i.cantidad),
      unidad: (i.unidad || '').trim(),
      escalar: i.escalar !== false,
      nota: i.nota || '',
    });
  });
  (r.pasos || []).forEach((p) => {
    if (typeof p === 'string') p = { texto: p };
    const tm = p.thermomix && (p.thermomix.temperatura || p.thermomix.velocidad || p.thermomix.inverso)
      ? { temperatura: String(p.thermomix.temperatura || ''), velocidad: String(p.thermomix.velocidad || ''), inverso: !!p.thermomix.inverso }
      : null;
    const seg = Math.round(parseNum(p.segundos) || 0);
    // avisos durante el tiempo del paso (darle la vuelta a mitad…): { en: segundos desde que empieza, texto }
    const avisos = seg && Array.isArray(p.avisos) ? p.avisos.map((a) => ({ en: Math.round(parseNum(a?.en) || 0), texto: String(a?.texto || '').trim().slice(0, 80) })).filter((a) => a.texto && a.en > 0 && a.en < seg).slice(0, 8) : [];
    out.pasos.push({ texto: (p.texto || '').trim(), segundos: seg, thermomix: tm, ...(avisos.length ? { avisos } : {}) });
  });
  // conservar marcas internas de sincronización
  for (const k of ['_sync', '_remoteMod', '_deleted']) if (r[k] !== undefined) out[k] = r[k];
  return out;
}

const COUNT_UNITS = /^(|ud|uds|unidad|unidades|diente|dientes|hoja|hojas|lata|latas|sobre|sobres|huevo|huevos|rebanada|rebanadas|rodaja|rodajas|pieza|piezas|ramita|ramitas)$/i;
function ingQty(ing, factor) {
  if (ing.cantidad == null) return null;
  if (!ing.escalar || factor === 1) return ing.cantidad;
  const q = ing.cantidad * factor;
  // piezas (berenjenas, dientes de ajo, huevos…): redondear a medias unidades, mínimo media
  if (COUNT_UNITS.test(ing.unidad || '')) return Math.max(0.5, Math.round(q * 2) / 2);
  return q;
}
function ingText(ing, factor) {
  const q = ingQty(ing, factor);
  if (q == null || q === 0) return ing.nombre;
  const unit = ing.unidad ? ing.unidad + ' de ' : '';
  return `${fmtNum(q)} ${unit}${ing.nombre}`;
}
function stepHTML(text, recipe, factor) {
  return esc(text).replace(/\{\{\s*([\w-]+)\s*\}\}/g, (m, id) => {
    const ing = recipe.ingredientes.find((i) => i.id === id);
    return ing ? `<span class="ingref">${esc(ingText(ing, factor))}</span>` : '';
  });
}
function stepPlain(text, recipe, factor) {
  return String(text).replace(/\{\{\s*([\w-]+)\s*\}\}/g, (m, id) => {
    const ing = recipe.ingredientes.find((i) => i.id === id);
    return ing ? ingText(ing, factor) : '';
  });
}
// En el editor, cada {{id}} se ve como «nombre del ingrediente»; al guardar vuelve a ser {{id}}
function pasoParaEditar(text, ings) {
  return String(text || '').replace(/\{\{\s*([\w-]+)\s*\}\}/g, (m, id) => { const i = ings.find((x) => x.id === id); return i?.nombre ? `«${i.nombre}»` : ''; });
}
// listas: primero los nombres con los que se pintó el editor y luego los actuales (por si se ha renombrado algo);
// solo se enlaza con ingredientes que siguen en la receta, si no queda el nombre como texto normal
function pasoDeEditar(text, ahora, ...listas) {
  const existe = new Set(ahora.map((i) => i.id));
  return String(text || '').replace(/«([^«»\n]+)»/g, (m, nombre) => {
    const n = norm(nombre);
    for (const ings of [...listas, ahora]) {
      const i = ings.find((x) => x.nombre && norm(x.nombre) === n && existe.has(x.id));
      if (i) return `{{${i.id}}}`;
    }
    return nombre.trim();
  });
}
function stepIngs(text, recipe) {
  const ids = [...String(text).matchAll(/\{\{\s*([\w-]+)\s*\}\}/g)].map((m) => m[1]);
  return ids.map((id) => recipe.ingredientes.find((i) => i.id === id)).filter(Boolean);
}

/* ---------------- Historial de versiones ---------------- */
const MAX_VERSIONS = 40;
const VERSION_FIELDS = ['titulo', 'categoria', 'descripcion', 'raciones', 'tiempoTotalMin', 'etiquetas', 'ingredientes', 'pasos', 'notas', 'fotos', 'fuente'];
function versionKey(r) { const o = {}; VERSION_FIELDS.forEach((k) => (o[k] = r[k])); return JSON.stringify(o); }
function recipeChanged(a, b) { return versionKey(normalizeRecipe(a)) !== versionKey(normalizeRecipe(b)); }
function snapshotOf(r) {
  const o = { fecha: r.modificada || r.creada, nota: r.notaCambio || '', autor: r.autor || '' };
  VERSION_FIELDS.forEach((k) => (o[k] = JSON.parse(JSON.stringify(r[k] ?? null))));
  return o;
}
function qtyStr(i) { return i.cantidad == null ? 'al gusto' : `${fmtNum(i.cantidad)}${i.unidad ? ' ' + i.unidad : ''}`; }
// Lista legible de lo que cambia al pasar de la versión a a la b
function diffRecipes(a, b) {
  a = normalizeRecipe(a); b = normalizeRecipe(b);
  const out = [];
  if (a.titulo !== b.titulo) out.push(['mod', `Nombre: «${a.titulo}» → «${b.titulo}»`]);
  if (a.categoria !== b.categoria) out.push(['mod', `Categoría: ${a.categoria || '—'} → ${b.categoria || '—'}`]);
  if (a.raciones !== b.raciones) out.push(['mod', `Raciones: ${fmtNum(a.raciones)} → ${fmtNum(b.raciones)}`]);
  if (a.tiempoTotalMin !== b.tiempoTotalMin) out.push(['mod', `Tiempo total: ${fmtDur((a.tiempoTotalMin || 0) * 60) || '—'} → ${fmtDur((b.tiempoTotalMin || 0) * 60) || '—'}`]);
  const A = new Map(a.ingredientes.map((i) => [i.id, i])), B = new Map(b.ingredientes.map((i) => [i.id, i]));
  for (const [id, i] of B) {
    const o = A.get(id);
    if (!o) out.push(['add', `Ingrediente nuevo: ${i.nombre} (${qtyStr(i)})`]);
    else {
      if (o.nombre !== i.nombre) out.push(['mod', `Ingrediente: ${o.nombre} → ${i.nombre}`]);
      if (o.cantidad !== i.cantidad || o.unidad !== i.unidad) out.push(['mod', `${i.nombre}: ${qtyStr(o)} → ${qtyStr(i)}`]);
      if (o.nota !== i.nota && i.nota) out.push(['mod', `${i.nombre}: nota «${i.nota}»`]);
    }
  }
  for (const [id, o] of A) if (!B.has(id)) out.push(['del', `Quitado: ${o.nombre} (${qtyStr(o)})`]);
  const n = Math.max(a.pasos.length, b.pasos.length);
  for (let k = 0; k < n; k++) {
    const pa = a.pasos[k], pb = b.pasos[k];
    if (!pa) { out.push(['add', `Paso ${k + 1} nuevo: «${stepPlain(pb.texto, b, 1)}»`]); continue; }
    if (!pb) { out.push(['del', `Paso ${k + 1} quitado: «${stepPlain(pa.texto, a, 1)}»`]); continue; }
    const ta = stepPlain(pa.texto, a, 1), tb = stepPlain(pb.texto, b, 1);
    if (ta !== tb) out.push(['mod', `Paso ${k + 1}: «${ta}» → «${tb}»`]);
    if ((pa.segundos || 0) !== (pb.segundos || 0)) out.push(['mod', `Paso ${k + 1}, tiempo: ${fmtDur(pa.segundos) || 'sin tiempo'} → ${fmtDur(pb.segundos) || 'sin tiempo'}`]);
    const tma = JSON.stringify(pa.thermomix || null), tmb = JSON.stringify(pb.thermomix || null);
    if (tma !== tmb) {
      const d = (t) => t ? [t.temperatura, t.velocidad && 'vel. ' + t.velocidad, t.inverso && 'inverso'].filter(Boolean).join(' · ') || 'Thermomix' : 'sin Thermomix';
      out.push(['mod', `Paso ${k + 1}, Thermomix: ${d(pa.thermomix)} → ${d(pb.thermomix)}`]);
    }
  }
  if (a.notas !== b.notas) out.push(['mod', 'Notas modificadas']);
  if (JSON.stringify(a.fotos) !== JSON.stringify(b.fotos)) out.push(['mod', `Fotos: ${a.fotos.length} → ${b.fotos.length}`]);
  if (JSON.stringify(a.etiquetas) !== JSON.stringify(b.etiquetas)) out.push(['mod', `Etiquetas: ${a.etiquetas.join(', ') || '—'} → ${b.etiquetas.join(', ') || '—'}`]);
  if (a.descripcion !== b.descripcion) out.push(['mod', 'Descripción modificada']);
  return out;
}
function diffHTML(list) {
  if (!list.length) return '<p class="muted small">Sin cambios en ingredientes ni pasos.</p>';
  const ico = { add: '＋', del: '－', mod: '✎' };
  return `<ul class="diff">${list.map(([t, txt]) => `<li class="${t}"><span>${ico[t]}</span>${esc(txt)}</li>`).join('')}</ul>`;
}
function fmtFecha(iso) {
  try { return new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return iso; }
}

/* ---------------- Valoraciones y consejos ---------------- */
const SENSACIONES = {
  Sabor: ['Perfecto', 'Soso', 'Salado', 'Picante', 'Dulce', 'Ácido', 'Amargo', 'Muy especiado', 'Le falta algo'],
  Textura: ['Seco', 'Duro', 'Pasado', 'Crudo', 'Grasiento', 'Aguado', 'Muy espeso', 'Apelmazado'],
  Otros: ['Para repetir', 'Mucho trabajo', 'Poca cantidad', 'Demasiada cantidad', 'Tarda mucho'],
};
const TIPS = {
  'Soso': ['Sube la sal un 15–20 % y prueba antes de servir.', 'Unas gotas de limón o vinagre al final realzan todos los sabores.', 'Cocina con caldo en vez de agua o añade un chorrito de salsa de soja.'],
  'Salado': ['Baja la sal un 25 % y sala al final, cuando esté reducido.', 'Si te has pasado: añade patata, más verdura o un poco de nata o tomate para diluir.', 'Ojo con caldos de pastilla, embutidos y quesos: ya llevan sal.'],
  'Picante': ['Reduce la guindilla o pimienta a la mitad.', 'Un poco de yogur, nata, leche de coco o azúcar suaviza el picor.'],
  'Dulce': ['Reduce el azúcar o la cebolla caramelizada.', 'Equilibra con un toque ácido (vinagre, limón) o una pizca de sal.'],
  'Ácido': ['Una pizca de azúcar o bicarbonato corrige la acidez del tomate.', 'Cocina el tomate más tiempo o añade un poco de nata o mantequilla.'],
  'Amargo': ['Evita quemar el ajo o las especias: añádelos a fuego más bajo.', 'Un poco de sal, azúcar o grasa disimula el amargor.'],
  'Muy especiado': ['Reduce las especias a dos tercios.', 'Añade más base (caldo, tomate, nata) para repartir el sabor.'],
  'Le falta algo': ['Prueba un toque ácido (limón, vinagre) y sal al final.', 'Hierbas frescas picadas al servir (perejil, cilantro, albahaca).', 'Un sofrito más lento o un poco de vino al rehogar da más fondo.'],
  'Seco': ['Reduce el tiempo de cocción o baja el fuego.', 'Añade más caldo o salsa, o tapa durante la cocción.', 'Deja reposar la carne tapada unos minutos antes de cortar.'],
  'Duro': ['Cocina más tiempo a fuego más bajo.', 'Marina antes (yogur, vino, cítricos) o corta en piezas más pequeñas.'],
  'Pasado': ['Reduce el tiempo de cocción unos minutos y vigila el último tramo.', 'Retira del fuego antes: el calor residual sigue cocinando.'],
  'Crudo': ['Aumenta el tiempo de cocción o corta piezas más pequeñas.', 'Usa un termómetro o pincha para comprobar el punto.'],
  'Grasiento': ['Reduce el aceite o la mantequilla un tercio.', 'Escurre sobre papel absorbente o retira la grasa de la superficie.'],
  'Aguado': ['Reduce el líquido un 20 % o deja reducir más tiempo destapado.', 'Espesa con un poco de maicena disuelta en agua fría.'],
  'Muy espeso': ['Añade más caldo o agua poco a poco.', 'Reduce la harina o la maicena.'],
  'Apelmazado': ['No mezcles en exceso la masa.', 'Revisa la levadura y la proporción de líquido.'],
  'Poca cantidad': ['Sube las raciones con la calculadora: se recalcula todo.'],
  'Demasiada cantidad': ['Baja las raciones con la calculadora: se recalcula todo.'],
  'Tarda mucho': ['Busca pasos que puedan hacerse a la vez y usa varios temporizadores.', 'Deja preparado el día antes lo que admita reposo.'],
  'Mucho trabajo': ['Simplifica pasos: ¿alguno se puede hacer en la Thermomix?'],
};
function localTips(sens) {
  const out = [];
  for (const s of sens) for (const t of TIPS[s] || []) out.push({ titulo: s, detalle: t });
  return out;
}

/* ---------------- Base de datos local (IndexedDB) ---------------- */
const DB = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    return new Promise((res, rej) => {
      const rq = indexedDB.open('recetario', 2);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains('recetas')) db.createObjectStore('recetas', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('fotos')) db.createObjectStore('fotos');
        if (!db.objectStoreNames.contains('jobs')) db.createObjectStore('jobs', { keyPath: 'id' });
      };
      rq.onsuccess = () => { this._db = rq.result; res(this._db); };
      rq.onerror = () => rej(rq.error);
    });
  },
  async tx(store, mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const rq = fn(s);
      t.oncomplete = () => res(rq ? rq.result : undefined);
      t.onerror = () => rej(t.error);
    });
  },
  all(store) { return this.tx(store, 'readonly', (s) => s.getAll()); },
  get(store, k) { return this.tx(store, 'readonly', (s) => s.get(k)); },
  put(store, v, k) { return this.tx(store, 'readwrite', (s) => (k === undefined ? s.put(v) : s.put(v, k))); },
  del(store, k) { return this.tx(store, 'readwrite', (s) => s.delete(k)); },
};

const Store = {
  list: [],
  async load() {
    this.list = (await DB.all('recetas')).filter((r) => !r._deleted);
    this.list.sort((a, b) => a.titulo.localeCompare(b.titulo, 'es'));
  },
  get(id) { return this.list.find((r) => r.id === id); },
  async save(r, { dirty = true, version = true } = {}) {
    r = normalizeRecipe(r);
    const old = await DB.get('recetas', r.id);
    if (old) {
      // el historial siempre se toma de lo guardado, nunca de una copia antigua
      r.historial = old.historial || [];
      if (version && recipeChanged(old, r)) {
        r.historial = [snapshotOf(old), ...r.historial].slice(0, MAX_VERSIONS);
      } else if (!version) r.notaCambio = old.notaCambio || '';
    }
    if (dirty) { r.modificada = new Date().toISOString(); r._sync = 'dirty'; }
    await DB.put('recetas', r);
    await this.load();
    if (dirty) Sync.soon();
    return r;
  },
  async remove(id) {
    const r = await DB.get('recetas', id);
    if (!r) return;
    if (r._remoteMod) { r._deleted = true; r._sync = 'dirty'; await DB.put('recetas', r); Sync.soon(); }
    else await DB.del('recetas', id);
    await this.load();
  },
};

/* ---------------- Fotos ---------------- */
const Fotos = {
  urls: new Map(),
  async addFile(file) {
    const blob = await resizeImage(file, 1600, 0.82);
    const name = uid() + '.jpg';
    await DB.put('fotos', { blob, uploaded: false }, name);
    return name;
  },
  async url(name) {
    if (this.urls.has(name)) return this.urls.get(name);
    let rec = await DB.get('fotos', name);
    if (!rec && Auth.connected() && Folder.get()) {
      try {
        const blob = await OneDrive.downloadFoto(name);
        rec = { blob, uploaded: true };
        await DB.put('fotos', rec, name);
      } catch (e) { return null; }
    }
    if (!rec) return null;
    const u = URL.createObjectURL(rec.blob);
    this.urls.set(name, u);
    return u;
  },
  // Rellena las imágenes con data-foto una vez pintada la vista
  hydrate(root = document) {
    $$('[data-foto]', root).forEach(async (el) => {
      const u = await this.url(el.dataset.foto);
      if (!u) return;
      if (el.tagName === 'IMG') el.src = u;
      else el.style.backgroundImage = `url("${u}")`;
      if (el.dataset.emoji !== undefined) el.textContent = '';
    });
  },
};

function resizeImage(file, max, quality) {
  return new Promise((res, rej) => {
    const img = new Image();
    const u = URL.createObjectURL(file);
    img.onload = () => {
      let { width: w, height: h } = img;
      const k = Math.min(1, max / Math.max(w, h));
      w = Math.round(w * k); h = Math.round(h * k);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(u);
      c.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo procesar la foto'))), 'image/jpeg', quality);
    };
    img.onerror = () => rej(new Error('No se pudo leer la foto'));
    img.src = u;
  });
}

/* ---------------- Inicio de sesión Microsoft (OAuth PKCE) ---------------- */
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function randStr(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); }

const Auth = {
  tokens() { return ls.get('ms_tokens'); },
  connected() { return !!this.tokens(); },
  async login() {
    const verifier = randStr(48);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const state = randStr(12);
    ls.set('pkce', { verifier, state, back: location.hash || '#/ajustes' });
    const p = new URLSearchParams({
      client_id: CLIENT_ID, response_type: 'code', redirect_uri: BASE_URL, response_mode: 'query',
      scope: SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256',
    });
    if (!this.tokens()) p.set('prompt', 'select_account');
    location.href = `${AUTHORITY}/authorize?${p}`;
  },
  async handleRedirect() {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return false;
    const pk = ls.get('pkce');
    ls.del('pkce');
    history.replaceState(null, '', BASE_URL + (pk?.back || '#/ajustes'));
    if (q.has('error')) { toast('Microsoft: ' + (q.get('error_description') || q.get('error')), null, 8000); return true; }
    if (!pk || pk.state !== q.get('state')) { toast('El inicio de sesión no coincide; inténtalo de nuevo.'); return true; }
    try {
      await this._token({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: BASE_URL, code_verifier: pk.verifier });
      try { const me = await gjson('/me'); ls.set('ms_user', me.mail || me.userPrincipalName || me.displayName); } catch {}
      toast('Conectado a OneDrive');
    } catch (e) { toast('No se pudo iniciar sesión: ' + e.message, null, 8000); }
    return true;
  },
  async _token(params) {
    const body = new URLSearchParams({ client_id: CLIENT_ID, scope: SCOPES, ...params });
    const r = await fetch(`${AUTHORITY}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error_description?.split('\r\n')[0] || j.error || r.status);
    const old = this.tokens() || {};
    ls.set('ms_tokens', { access: j.access_token, refresh: j.refresh_token || old.refresh, exp: Date.now() + (j.expires_in - 120) * 1000 });
    return j.access_token;
  },
  _refreshing: null,
  async getToken(force = false) {
    const t = this.tokens();
    if (!t) throw new NeedLogin();
    if (!force && t.access && Date.now() < t.exp) return t.access;
    if (!t.refresh) throw new NeedLogin();
    if (!this._refreshing) {
      this._refreshing = this._token({ grant_type: 'refresh_token', refresh_token: t.refresh })
        .catch((e) => { ls.set('ms_tokens', { ...t, access: null, exp: 0, expired: true }); throw new NeedLogin(e.message); })
        .finally(() => (this._refreshing = null));
    }
    return this._refreshing;
  },
  logout() { ls.del('ms_tokens'); ls.del('ms_user'); },
};
class NeedLogin extends Error { constructor(m) { super(m || 'Hay que volver a conectar OneDrive'); this.needLogin = true; } }

async function graph(path, opts = {}, retry = true) {
  const token = await Auth.getToken();
  const r = await fetch(path.startsWith('http') ? path : GRAPH + path, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } });
  if (r.status === 401 && retry) { await Auth.getToken(true); return graph(path, opts, false); }
  if (!r.ok) {
    let msg = r.status + '';
    try { const j = await r.json(); msg = j.error?.message || msg; } catch {}
    const e = new Error(msg); e.status = r.status; throw e;
  }
  return r;
}
const gjson = async (p, o) => (await graph(p, o)).json();

/* ---------------- Carpeta de OneDrive ---------------- */
const Folder = {
  get() { return ls.get('folder'); },
  set(f) { ls.set('folder', f); },
  path() { const f = this.get(); return `/drives/${f.driveId}/items/${f.id}`; },
  async fromLink(link) {
    const enc = 'u!' + btoa(unescape(encodeURIComponent(link.trim()))).replace(/=+$/, '').replace(/\//g, '_').replace(/\+/g, '-');
    // «redeemSharingLink»: la cuenta que abre el enlace (p. ej. la de tu pareja) se queda con acceso fijo a la carpeta
    let it;
    try { it = await gjson(`/shares/${enc}/driveItem`, { headers: { Prefer: 'redeemSharingLink' } }); }
    catch (e) { if (e.needLogin) throw e; it = await gjson(`/shares/${enc}/driveItem`); }
    const ref = it.remoteItem || it;
    const driveId = ref.parentReference?.driveId || it.parentReference?.driveId;
    if (!it.folder && !ref.folder) throw new Error('El enlace no es de una carpeta');
    const f = { driveId, id: ref.id || it.id, name: it.name, link: link.trim(), own: false };
    this.set(f);
    return f;
  },
  async createOwn() {
    // Carpeta por defecto: OneDrive / Documentos IA / Recetario (se crean si no existen)
    const ensure = async (parentPath, name) => {
      try { return await gjson(`/me/drive/root:${parentPath}/${encodeURIComponent(name)}`); }
      catch (e) {
        if (e.status !== 404) throw e;
        const url = parentPath ? `/me/drive/root:${parentPath}:/children` : '/me/drive/root/children';
        return gjson(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
        });
      }
    };
    await ensure('', 'Documentos IA');
    const it = await ensure('/' + encodeURIComponent('Documentos IA'), 'Recetario');
    const f = { driveId: it.parentReference.driveId, id: it.id, name: it.name, own: true, path: 'Documentos IA/Recetario', webUrl: it.webUrl };
    this.set(f);
    return f;
  },
  async shareLink() {
    const j = await gjson(this.path() + '/createLink', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'edit', scope: 'anonymous' }),
    });
    const f = this.get(); f.link = j.link.webUrl; this.set(f);
    return f.link;
  },
};

const OneDrive = {
  async listJson() {
    const out = [];
    let url = Folder.path() + '/children?$top=200';
    while (url) {
      const j = await gjson(url);
      for (const it of j.value) if (it.file && /^receta-.+\.json$/.test(it.name)) out.push(it);
      url = j['@odata.nextLink'] || null;
    }
    return out;
  },
  async download(it) {
    const u = it['@microsoft.graph.downloadUrl'];
    const r = u ? await fetch(u) : await graph(`/drives/${Folder.get().driveId}/items/${it.id}/content`);
    if (!r.ok) throw new Error('Descarga fallida');
    return r.json();
  },
  async put(name, body, type) {
    return gjson(`${Folder.path()}:/${encodeURIComponent(name)}:/content`, { method: 'PUT', headers: { 'Content-Type': type }, body });
  },
  async remove(name) {
    try { await graph(`${Folder.path()}:/${encodeURIComponent(name)}`, { method: 'DELETE' }); }
    catch (e) { if (e.status !== 404) throw e; }
  },
  async ensureFotos() {
    if (ls.get('fotos_ok_' + Folder.get().id)) return;
    try {
      await gjson(Folder.path() + '/children', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'fotos', folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
      });
    } catch (e) { if (e.status !== 409) throw e; }
    ls.set('fotos_ok_' + Folder.get().id, true);
  },
  async uploadFoto(name, blob) {
    await this.ensureFotos();
    return this.put('fotos/' + name, blob, 'image/jpeg');
  },
  async downloadFoto(name) {
    const it = await gjson(`${Folder.path()}:/fotos/${encodeURIComponent(name)}`);
    const r = await fetch(it['@microsoft.graph.downloadUrl']);
    if (!r.ok) throw new Error('Foto no disponible');
    return r.blob();
  },
};

/* ---------------- Sincronización ---------------- */
const Sync = {
  busy: false,
  again: false,
  state: 'off',
  setState(s, msg) {
    this.state = s;
    const d = $('#sync-dot');
    d.className = 'sync-dot ' + (s === 'ok' ? 'ok' : s === 'busy' ? 'busy' : s === 'error' ? 'error' : '');
    d.title = msg || '';
  },
  soon() { clearTimeout(this._t); this._t = setTimeout(() => this.run(), 800); },
  async run({ quiet = true } = {}) {
    if (!Auth.connected() || !Folder.get()) { this.setState('off', 'Sin OneDrive: recetas solo en este móvil'); return; }
    if (!navigator.onLine) { this.setState('off', 'Sin conexión'); return; }
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    this.setState('busy', 'Sincronizando…');
    let changed = false;
    try {
      const remote = await OneDrive.listJson();
      const byId = new Map(remote.map((it) => [it.name.slice(7, -5), it]));
      const local = await DB.all('recetas');
      const localById = new Map(local.map((r) => [r.id, r]));

      // 1) Bajar lo nuevo o cambiado en OneDrive
      for (const [id, it] of byId) {
        const l = localById.get(id);
        if (l && l._sync === 'dirty') continue;
        if (!l || l._remoteMod !== it.lastModifiedDateTime) {
          const data = normalizeRecipe(await OneDrive.download(it));
          data.id = id; data._sync = 'ok'; data._remoteMod = it.lastModifiedDateTime;
          await DB.put('recetas', data);
          changed = true;
        }
      }
      // 2) Subir cambios locales y borrar lo eliminado
      for (const r of local) {
        const it = byId.get(r.id);
        if (r._deleted) {
          await OneDrive.remove(`receta-${r.id}.json`);
          await DB.del('recetas', r.id);
          changed = true;
          continue;
        }
        if (r._sync === 'dirty') {
          for (const f of r.fotos) {
            const rec = await DB.get('fotos', f);
            if (rec && !rec.uploaded) { await OneDrive.uploadFoto(f, rec.blob); rec.uploaded = true; await DB.put('fotos', rec, f); }
          }
          const { _sync, _remoteMod, _deleted, ...clean } = r;
          const res = await OneDrive.put(`receta-${r.id}.json`, JSON.stringify(clean, null, 1), 'application/json');
          r._sync = 'ok'; r._remoteMod = res.lastModifiedDateTime;
          await DB.put('recetas', r);
        } else if (!it && r._remoteMod) {
          // borrada desde el otro móvil
          await DB.del('recetas', r.id);
          changed = true;
        }
      }
      await Shared.sync();
      ls.set('last_sync', Date.now());
      this.setState('ok', 'Sincronizado con OneDrive');
      $('#banner').hidden = true;
    } catch (e) {
      console.error(e);
      if (e.needLogin) showBanner('La sesión de OneDrive ha caducado.', 'Reconectar', () => Auth.login());
      this.setState('error', e.message);
      if (!quiet) toast('Error al sincronizar: ' + e.message, null, 6000);
    } finally {
      this.busy = false;
      if (changed) { await Store.load(); App.refresh(); }
      if (this.again) { this.again = false; this.soon(); }
    }
  },
};

// Bienvenida: el cocinero se ve 2 segundos desde que se abre la app (o hasta que la app está lista) y se va
function quitarBienvenida() {
  const s = document.getElementById('splash');
  if (!s) return;
  setTimeout(() => { s.classList.add('fuera'); setTimeout(() => s.remove(), 400); }, Math.max(0, 2000 - performance.now()));
}
function showBanner(text, btn, fn) {
  const b = $('#banner');
  b.innerHTML = `<span>${esc(text)}</span>` + (btn ? `<button class="btn small">${esc(btn)}</button>` : '');
  b.hidden = false;
  if (btn) b.querySelector('button').onclick = fn;
}

/* ---------------- Gemini (IA) ---------------- */
const RECIPE_PROMPT = `Eres un asistente de cocina. Convierte la información en una receta estructurada en español de España.
Devuelve SOLO un objeto JSON válido (sin texto adicional ni bloques de código) con esta forma:
{
 "titulo": "string",
 "descripcion": "frase corta",
 "raciones": número,
 "tiempoTotalMin": número o null,
 "categoria": "una de la lista de categorías",
 "etiquetas": ["ej. carne", "horno", "thermomix"],
 "fuente": "url si la hay",
 "ingredientes": [
   {"id": "i1", "nombre": "pimienta negra molida", "cantidad": 3, "unidad": "cucharadas", "escalar": true, "nota": ""}
 ],
 "pasos": [
   {"texto": "Añade {{i1}} y {{i2}} a la sartén y pon a calentar.", "segundos": 0, "thermomix": null},
   {"texto": "Tritura.", "segundos": 30, "thermomix": {"temperatura": "", "velocidad": "5", "inverso": false}},
   {"texto": "Hornea 40 minutos dándole la vuelta a mitad.", "segundos": 2400, "thermomix": null, "avisos": [{"en": 1200, "texto": "Dale la vuelta"}]}
 ],
 "notas": "consejos, variantes o conservación"
}
Reglas:
- Ingredientes con id i1, i2, i3… en orden de uso. "cantidad" es número (usa decimales: media = 0.5) o null si no se indica (p. ej. "sal al gusto"). Unidades cortas: g, kg, ml, l, cucharadas, cucharaditas, unidades vacías para piezas (p. ej. 3 berenjenas → cantidad 3, unidad "").
- "escalar": false solo para cosas que no deben multiplicarse (sal al gusto, una hoja de laurel decorativa…).
- Cada paso debe ser una instrucción concreta y corta que diga qué echar y qué hacer en ese momento. Cuando un paso use un ingrediente, escríbelo como {{id}} dentro del texto (se sustituirá por la cantidad calculada). Cada ingrediente debe aparecer en al menos un paso.
- "segundos": duración del paso si hay cocción, reposo, horneado, batido, etc. (hora y media = 5400). 0 si no hay tiempo.
- "avisos": si durante ese tiempo hay que hacer algo (darle la vuelta a mitad, remover cada 10 minutos, añadir algo a los 5 minutos, quitar el papel los últimos 10 minutos…), pon cada momento con "en" = segundos desde que empieza el paso y "texto" = la orden corta («Dale la vuelta», «Remueve», «Añade los guisantes»). Si no hay nada, no pongas "avisos".
- "thermomix": solo si el paso es en Thermomix o robot de cocina; temperatura como "100°C" o "Varoma", velocidad como "1", "5", "Cuchara" o "Turbo"; "inverso": true si es giro a la izquierda. Si no, null.
- Separa los reposos, enfriados o marinados en pasos propios con sus segundos.
- No inventes datos que contradigan la fuente; si falta algo razonable, pon un valor prudente.`;
function recipePrompt() {
  const cats = (typeof Shared !== 'undefined' ? Shared.cats() : []).join(', ');
  return RECIPE_PROMPT + (cats ? `\n- "categoria": elige la que mejor encaje de esta lista: ${cats}.` : '');
}

const Gemini = {
  key() { return ls.get('gemini_key', ''); },
  model() { return ls.get('gemini_model', '') || DEFAULT_MODEL; },
  ctrl: null,
  cancel() { try { this.ctrl?.abort(); } catch {} },
  async call(parts, opts = {}) {
    const custom = ls.get('gemini_model', '');
    const chain = custom ? [custom] : [ls.get('gemini_ok_model', '') || DEFAULT_MODEL, ...FALLBACK_MODELS].filter((m, i, a) => m && a.indexOf(m) === i);
    let last;
    for (const m of chain) {
      try { const res = await this.callModel(m, parts, opts); if (!custom) ls.set('gemini_ok_model', m); return res; }
      catch (e) { last = e; if (e.cancelled || !(e.timeout || e.notFound || e.overloaded)) throw e; }
    }
    throw last;
  },
  async callModel(model, parts, { tool = null, timeout = 45000, bg = false } = {}) {
    const key = this.key();
    if (!key) throw new Error('Falta la clave de Gemini. Ponla en Ajustes.');
    const body = { contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.2 } };
    if (tool === 'url') body.tools = [{ url_context: {} }];
    else if (tool === 'search') body.tools = [{ google_search: {} }];
    else body.generationConfig.responseMimeType = 'application/json';
    const ctrl = new AbortController();
    if (!bg) this.ctrl = ctrl; // las llamadas en segundo plano (bg) no se cancelan con el botón de las tareas
    let timedOut = false;
    const t = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeout);
    let r, j;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal: ctrl.signal,
      });
      j = await r.json().catch(() => ({}));
    } catch (e) {
      if (e.name === 'AbortError') { const err = new Error(timedOut ? 'Gemini ha tardado demasiado en responder.' : 'Cancelado'); err.cancelled = !timedOut; err.timeout = timedOut; throw err; }
      throw new Error('Sin conexión con Gemini. Revisa internet.');
    } finally { clearTimeout(t); if (this.ctrl === ctrl) this.ctrl = null; }
    if (!r.ok) {
      const m = j.error?.message || r.status;
      if (r.status === 429) throw new Error('Gemini: se ha alcanzado el límite gratuito por ahora. Prueba en un minuto.');
      if (r.status === 404) { const e = new Error(`Gemini: el modelo "${model}" no está disponible.`); e.notFound = true; throw e; }
      if (r.status === 503 || r.status === 500) { const e = new Error('Gemini está saturado ahora mismo. Prueba en un rato.'); e.overloaded = true; throw e; }
      if (r.status === 400 && /API key/i.test(m)) throw new Error('Gemini: la clave no es válida. Revísala en Ajustes.');
      throw new Error('Gemini: ' + m);
    }
    const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    return extractJSON(text);
  },
  async fromUrl(url, onStage) {
    const ask = recipePrompt() + `\n\nLee la receta de esta página web y conviértela: ${url}\nPon "fuente": "${url}". Si no puedes abrir la página, no inventes: devuelve {"error": "no accesible"}.`;
    const ok = (d) => d && !d.error && Array.isArray(d.ingredientes) && d.ingredientes.length;
    let first;
    try { const d = await this.call([{ text: ask }], { tool: 'url', timeout: 60000 }); if (ok(d)) return d; }
    catch (e) { if (e.cancelled) throw e; first = e; }
    onStage?.('Buscando la receta por otro camino…');
    try {
      const d = await this.call([{ text: ask + '\nUsa la búsqueda de Google para encontrar el contenido de esa página concreta.' }], { tool: 'search', timeout: 60000 });
      if (ok(d)) return d;
    } catch (e) { if (e.cancelled) throw e; }
    throw new Error('No he podido leer esa web (algunas bloquean el acceso). Copia el texto de la receta y usa "Pegar texto".' + (first && !first.timeout ? ' Detalle: ' + first.message : ''));
  },
  async fromText(text) {
    return this.call([{ text: recipePrompt() + '\n\nTexto o dictado de la receta:\n' + text }]);
  },
  async improve(r, val) {
    const prompt = `Eres un cocinero experto y práctico. Esta es una receta casera en JSON y la valoración que hizo quien la cocinó.
Receta: ${JSON.stringify(cleanForAI(r))}
Valoración: ${val.estrellas || '?'} de 5 estrellas. Sensaciones: ${(val.sensaciones || []).join(', ') || 'ninguna'}. Comentario: «${val.comentario || ''}».
Analiza qué ha podido fallar o cómo mejorarla y propone de 2 a 4 cambios concretos (con cantidades, tiempos o temperaturas cuando aplique), en español de España, breves.
Devuelve SOLO JSON: {"diagnostico": "1-2 frases", "sugerencias": [{"titulo": "corto", "detalle": "qué cambiar exactamente y por qué"}]}`;
    return this.call([{ text: prompt }]);
  },
  async apply(r, sug) {
    const prompt = recipePrompt() + `

Esta es la receta actual en JSON:
${JSON.stringify(cleanForAI(r))}

Aplica este cambio a la receta: «${sug.titulo}: ${sug.detalle}».
Devuelve la receta COMPLETA con el cambio aplicado. Conserva el mismo título, los mismos "id" de los ingredientes que siguen igual y el resto de pasos sin tocar salvo lo necesario. Los ingredientes nuevos llevan ids que no existan todavía. Explica el cambio en "notas" solo si aporta algo.`;
    return this.call([{ text: prompt }]);
  },
  async fromAudio(base64, mime) {
    return this.call([
      { text: recipePrompt() + '\n\nEl audio adjunto es una persona contando cómo prepara la receta paso a paso, quizá mientras cocina. Escúchalo entero y conviértelo en la receta.' },
      { inline_data: { mime_type: mime, data: base64 } },
    ]);
  },
};
function cleanForAI(r) {
  const { historial, valoraciones, fotos, _sync, _remoteMod, _deleted, notaCambio, ...rest } = r;
  return rest;
}
function extractJSON(text) {
  let t = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < 0) throw new Error('La IA no devolvió una receta. Prueba otra vez o pega el texto.');
  return JSON.parse(t.slice(a, b + 1));
}

/* ---------------- Grabación de voz → WAV ---------------- */
const Recorder = {
  rec: null, chunks: [], stream: null, started: 0,
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start(1000);
    this.started = Date.now();
  },
  stop() {
    return new Promise((res) => {
      this.rec.onstop = () => {
        this.stream.getTracks().forEach((t) => t.stop());
        res(new Blob(this.chunks, { type: this.rec.mimeType || 'audio/webm' }));
      };
      this.rec.stop();
    });
  },
};
async function blobToWavBase64(blob) {
  const buf = await blob.arrayBuffer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const audio = await ctx.decodeAudioData(buf);
  ctx.close();
  const rate = 16000;
  const off = new OfflineAudioContext(1, Math.ceil(audio.duration * rate), rate);
  const src = off.createBufferSource(); src.buffer = audio; src.connect(off.destination); src.start();
  const data = (await off.startRendering()).getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + data.length * 2));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + data.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  w(36, 'data'); out.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) { const s = Math.max(-1, Math.min(1, data[i])); out.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return blobToBase64(new Blob([out], { type: 'audio/wav' }));
}
function blobToBase64(blob) {
  return new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
}

/* ---------------- Temporizadores y alarma ---------------- */
const Timers = {
  list: ls.get('timers', []),
  save() { ls.set('timers', this.list); },
  left(t) { return t.paused ? t.remaining : Math.max(0, Math.ceil((t.end - Date.now()) / 1000)); },
  start(seconds, label, extra = {}) {
    Alarm.unlock();
    askNotify();
    const t = { id: uid(), label, dur: seconds, end: Date.now() + seconds * 1000, paused: false, remaining: seconds, done: false, ...extra, avisos: (extra.avisos || []).map((a) => ({ at: a.at, texto: a.texto, hecho: false })) };
    this.list.push(t); this.save(); this.render(); WakeLock.update(); Fondo.preparar(); Fondo.actualizar();
    return t;
  },
  find(rid, step, tanda = 0) { return this.list.find((t) => t.rid === rid && t.step === step && (t.tanda || 0) === tanda); },
  toggle(id) {
    const t = this.list.find((x) => x.id === id); if (!t || t.done) return;
    if (t.paused) { t.end = Date.now() + t.remaining * 1000; t.paused = false; }
    else { t.remaining = this.left(t); t.paused = true; }
    this.save(); this.render(); Fondo.actualizar();
  },
  add(id, sec) {
    const t = this.list.find((x) => x.id === id); if (!t) return;
    if (t.done) { t.done = false; t.paused = false; t.end = Date.now() + sec * 1000; }
    else if (t.paused) t.remaining += sec; else t.end += sec * 1000;
    t.dur += sec; this.save(); this.render(); Fondo.actualizar();
  },
  remove(id) { this.list = this.list.filter((x) => x.id !== id); this.save(); this.render(); WakeLock.update(); Fondo.actualizar(); },
  tick() {
    let fired = [];
    for (const t of this.list) {
      if (!t.done && !t.paused && this.left(t) <= 0) { t.done = true; fired.push(t); }
    }
    // avisos durante el tiempo (darle la vuelta a mitad…): no paran el temporizador
    const avisar = [];
    for (const t of this.list) {
      if (t.done || t.paused || !t.avisos?.length) continue;
      const pasado = t.dur - this.left(t);
      for (const a of t.avisos) if (!a.hecho && pasado >= a.at) { a.hecho = true; avisar.push([t, a]); }
    }
    if (avisar.length) { this.save(); avisar.forEach(([t, a]) => Alarm.aviso(t, a)); }
    if (fired.length) { this.save(); Alarm.fire(fired); }
    if (document.hidden) Fondo.meta();
    // actualizar relojes visibles
    $$('[data-clock]').forEach((el) => {
      const t = this.list.find((x) => x.id === el.dataset.clock);
      if (t) el.textContent = t.done ? '¡Listo!' : fmtTime(this.left(t));
    });
    if (fired.length) { this.render(); App.refresh(true); }
  },
  render() {
    const bar = $('#timerbar');
    if (!this.list.length) { bar.hidden = true; document.body.classList.remove('has-timerbar'); return; }
    bar.hidden = false; document.body.classList.add('has-timerbar');
    bar.innerHTML = this.list.map((t) => `
      <button class="tchip ${t.done ? 'done' : ''} ${t.paused ? 'paused' : ''}" data-go="${t.rid ? 'cocina' : 'temporizador'}" data-rid="${esc(t.rid || '')}">
        <span>${esc(t.label)}</span><b data-clock="${t.id}">${t.done ? '¡Listo!' : fmtTime(this.left(t))}</b>
      </button>`).join('');
    $$('.tchip', bar).forEach((b) => b.onclick = () => {
      if (b.dataset.rid) { const i = Cook.sessions.findIndex((s) => s.rid === b.dataset.rid); if (i >= 0) Cook.setActive(i); }
      location.hash = '#/' + b.dataset.go;
    });
  },
};

const Alarm = {
  ctx: null, loop: null, active: [],
  unlock() {
    try {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch {}
  },
  beep() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [0, 0.25, 0.5].forEach((d) => {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'square'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, now + d);
      g.gain.exponentialRampToValueAtTime(0.4, now + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + d + 0.2);
      o.connect(g).connect(this.ctx.destination);
      o.start(now + d); o.stop(now + d + 0.22);
    });
  },
  fire(timers) {
    this.active.push(...timers);
    const names = this.active.map((t) => t.label + (t.sub ? ' · ' + t.sub : ''));
    $('#alarm-text').textContent = names.join('\n');
    $('#alarm').hidden = false;
    this.unlock();
    clearInterval(this.loop);
    const ring = () => { this.beep(); try { navigator.vibrate?.([400, 200, 400]); } catch {} };
    ring(); this.loop = setInterval(ring, 1400);
    Fondo.sonar('alarma');
    notify('⏰ ¡Tiempo!', names.join(' · '), { actions: [{ action: 'parar', title: '⏹ Parar' }] });
  },
  // aviso a mitad de tiempo: suena un poco, se dice en voz alta y sale en las notificaciones
  aviso(t, a) {
    this.unlock();
    const n = Timers.left(t);
    if (document.hidden) Fondo.sonar('aviso');
    else { this.beep(); setTimeout(() => this.beep(), 900); try { navigator.vibrate?.([300, 150, 300]); } catch {} }
    notify(`🔔 ${a.texto}`, `${t.label}${t.sub ? ' · ' + t.sub : ''} · quedan ${fmtTime(n)}`, { tag: 'aviso-' + t.id, requireInteraction: false });
    toast(`🔔 ${a.texto} · ${t.label}`, null, 9000);
    if (!document.hidden && typeof Habla !== 'undefined' && Habla.on()) Habla.decir(a.texto);
    App.refresh(true);
  },
  stop() {
    clearInterval(this.loop); this.loop = null;
    try { navigator.vibrate?.(0); } catch {}
    $('#alarm').hidden = true;
    Fondo.parar();
    const ids = new Set(this.active.map((t) => t.id));
    this.active = [];
    Timers.list = Timers.list.filter((t) => !(ids.has(t.id) && t.done));
    Timers.save(); Timers.render(); WakeLock.update(); App.refresh(true);
  },
};

/* ---------------- Avisos durante un temporizador: «dale la vuelta a mitad», «a los 10 minutos añade…» ---------------- */
const NUM_TXT = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12, quince: 15, veinte: 20, veinticinco: 25, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, noventa: 90, media: 0.5 };
const N_RE = '(\\d+(?:[.,]\\d+)?|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|quince|veinte|veinticinco|treinta|cuarenta|cincuenta|sesenta|noventa|media)';
const U_RE = '(segundos?|seg|minutos?|min|horas?|h)';
const segDe = (n, u) => { const x = NUM_TXT[n] ?? parseFloat(String(n).replace(',', '.')); return x > 0 ? (/^h/.test(u) ? x * 3600 : /^seg/.test(u) ? x : x * 60) : 0; };
// minúsculas y sin tildes, letra a letra (para poder recortar luego el texto original en las mismas posiciones)
const plano = (t) => { let o = ''; for (const ch of t) { const b = ch.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(); o += b.length === ch.length ? b : ch; } return o; };
const ANCLAS = [
  [/\b(a|hacia|pasad[ao]s?|en)\s+(la\s+)?mitad\b|\ba media coccion\b|\bmitad del? (tiempo|coccion|horneado|asado)\b/, (m, T) => [T / 2]],
  [/\ba la media hora\b/, () => [1800]], [/\ba la hora\b/, () => [3600]],
  [new RegExp(`\\b(a los|a las|pasad[oa]s|tras|despues de|al cabo de|transcurrid[oa]s)\\s+${N_RE}\\s*${U_RE}\\b`), (m) => [segDe(m[2], m[3])]],
  [new RegExp(`\\b(los|las)\\s+ultim[oa]s\\s+${N_RE}\\s*${U_RE}\\b`), (m, T) => [T - segDe(m[2], m[3])]],
  [new RegExp(`\\b${N_RE}\\s*${U_RE}\\s+antes de (terminar|acabar|sacar|retirar|el final|que termine)\\b`), (m, T) => [T - segDe(m[1], m[2])]],
  [new RegExp(`\\bcada\\s+${N_RE}\\s*${U_RE}\\b`), (m, T) => { const n = segDe(m[1], m[2]); return n >= 30 ? Array.from({ length: 8 }, (_, k) => n * (k + 1)).filter((x) => x < T) : []; }],
  [/\bde vez en cuando\b|\bde cuando en cuando\b|\bfrecuentemente\b|\ba menudo\b/, (m, T) => { const n = Math.min(600, Math.max(120, Math.round(T / 4 / 60) * 60)); return Array.from({ length: 8 }, (_, k) => n * (k + 1)).filter((x) => x < T); }],
];
const ACCIONES = [
  [/\b(dandoles|darles|dales|voltealos|voltealas)\b/, () => 'Dales la vuelta'],
  [/\b(dandole|darle|dale|dar la vuelta|da la vuelta|dando la vuelta|volteando|voltear|voltea|voltealo|voltearlo|girandolo|giralo)\b/, () => 'Dale la vuelta'],
  [/\b(agita|agitar|agitando|sacude|sacudir|sacudiendo|mueve|mover|moviendo|menea|menear|meneando)\b/, (orig) => (/cesta/i.test(orig) ? 'Agita la cesta' : /sart[eé]n/i.test(orig) ? 'Mueve la sartén' : 'Remueve')],
  [/\b(gira|girar|girando|rota|rotar|rotando)\b.{0,15}\b(bandeja|fuente|molde|placa)\b/, () => 'Gira la bandeja'],
  [/\b(remueve|remover|removiendo|revuelve|revolver|removerlo|removerla)\b/, () => 'Remueve'],
  [/\b(riega|regar|regando|reg\w*lo|rocia|rociar|rociando|roci\w*lo|bana\w* con)\b/, () => 'Riégalo con su jugo'],
  [/\b(anade|anadir|anadiendo|anadele|agrega|agregar|incorpora|incorporar|echa|echar|echale)\b/, (orig, fin) => { const r = limpiaOrden(orig.slice(fin)); return r ? 'Añade ' + r : 'Añade lo que dice el paso'; }],
  [/\b(quita|quitar|retira|retirar|destapa|destapar|tapa|tapar|baja|bajar|sube|subir|comprueba|pincha|prueba)\b/, (orig, fin, ini) => cap(limpiaOrden(orig.slice(ini))) || 'Mira cómo va'],
];
function limpiaOrden(t) {
  const x = (' ' + t + ' ').split(''), p = plano(x.join(''));
  for (const [re] of ANCLAS) { // sin «a mitad», «a los 10 minutos», «los últimos 10 minutos»…
    const g = new RegExp(re.source, 'g');
    for (let m = g.exec(p); m; m = g.exec(p)) { for (let i = m.index; i < m.index + m[0].length; i++) x[i] = ' '; if (!m[0].length) g.lastIndex++; }
  }
  return x.join('').replace(/\s+/g, ' ').replace(/^[\s,;:y]+|[\s,;:.]+$/g, '').replace(/\s+(y|e)$/i, '').slice(0, 60).trim();
}
function avisosDePaso(texto, total) {
  if (!texto || !(total > 60)) return [];
  const orig = String(texto).replace(/\s+/g, ' ');
  const trozos = orig.split(/(?<=[.;,:])\s+|\s+y\s+(?=(?:a|al|pasad|tras|cada|de vez|los ultim|las ultim)\b)/i).filter(Boolean);
  const accion = (t) => { const p = plano(t); for (const [re, f] of ACCIONES) { const m = p.match(re); if (m) return f(t, m.index + m[0].length, m.index); } return null; };
  const out = [];
  trozos.forEach((t, i) => {
    const p = plano(t);
    for (const [re, f] of ANCLAS) {
      const m = p.match(re);
      if (!m) continue;
      const orden = accion(t) || accion(trozos[i + 1] || '') || accion(trozos[i - 1] || '') || 'Mira cómo va: ' + limpiaOrden(t).slice(0, 40);
      for (const at of f(m, total)) if (at >= 30 && at <= total - 15) out.push({ at: Math.round(at), texto: orden });
      break;
    }
  });
  const vistos = new Set();
  return out.sort((a, b) => a.at - b.at).filter((a) => !vistos.has(a.at) && vistos.add(a.at)).slice(0, 8);
}
// Los de la receta (los apunta la IA al crearla) o, si no, los que se leen en el texto del paso
function avisosDe(p, r) {
  if (!p?.segundos) return [];
  if (p.avisos?.length) return p.avisos.filter((a) => a.en > 0 && a.en < p.segundos).map((a) => ({ at: a.en, texto: a.texto }));
  return avisosDePaso(r ? stepPlain(p.texto, r) : p.texto, p.segundos);
}

/* ---------------- Que suene aunque la app esté en segundo plano ----------------
   Android duerme las apps web en segundo plano. Mientras hay un temporizador en marcha y la app no se ve,
   se reproduce un sonido inaudible: así Android la mantiene despierta (sale en las notificaciones),
   el tiempo se comprueba con ese sonido y la alarma suena a su hora. */
const Fondo = {
  el: null, urls: {}, sonando: false, ultimo: 0, metaT: 0,
  wav(seg, f, rate = 8000) {
    const n = Math.round(seg * rate), dv = new DataView(new ArrayBuffer(44 + n * 2));
    const w = (o, t) => [...t].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, f(i / rate))) * 32767, true);
    return URL.createObjectURL(new Blob([dv.buffer], { type: 'audio/wav' }));
  },
  url(tipo) {
    if (this.urls[tipo]) return this.urls[tipo];
    const tono = (t, hz) => Math.sin(2 * Math.PI * hz * t) + 0.25 * Math.sin(6 * Math.PI * hz * t);
    const env = (t, a, d) => (t < a || t > a + d ? 0 : Math.min(1, (t - a) / 0.01, (a + d - t) / 0.02));
    const f = {
      silencio: (t) => 0.0015 * Math.sin(2 * Math.PI * 50 * t), // no se oye, pero cuenta como sonido
      alarma: (t) => 0.75 * tono(t, 880) * (env(t, 0, 0.18) + env(t, 0.25, 0.18) + env(t, 0.5, 0.18)),
      aviso: (t) => 0.7 * (tono(t, 660) * (env(t, 0, 0.28) + env(t, 1, 0.28)) + tono(t, 880) * (env(t, 0.32, 0.4) + env(t, 1.32, 0.4))),
    }[tipo];
    return (this.urls[tipo] = this.wav({ silencio: 6, alarma: 1.4, aviso: 2 }[tipo], f));
  },
  audio() {
    if (this.el) return this.el;
    const a = (this.el = new Audio());
    a.preload = 'auto';
    a.addEventListener('timeupdate', () => { const now = Date.now(); if (now - this.ultimo > 240) { this.ultimo = now; Timers.tick(); } });
    a.addEventListener('ended', () => { if (a.dataset.modo === 'aviso') { a.dataset.modo = ''; this.actualizar(); } });
    return a;
  },
  poner(modo, loop) { const a = this.audio(); if (a.dataset.modo !== modo) { a.src = this.url(modo); a.loop = loop; a.dataset.modo = modo; } a.play().catch(() => {}); },
  corriendo() { return Timers.list.some((t) => !t.done && !t.paused); },
  // al tocar «Iniciar» (con el dedo) se prepara el sonido, para poder usarlo luego sin tocar la pantalla
  preparar() { const a = this.audio(); if (!a.src) { a.src = this.url('silencio'); a.dataset.modo = 'silencio'; a.loop = true; } if (a.paused) a.play().then(() => { if (!document.hidden && !this.sonando) a.pause(); }).catch(() => {}); },
  actualizar() {
    if (this.sonando) { this.meta(); return; }
    if (this.el?.dataset.modo === 'aviso' && !this.el.paused) return;
    if (this.corriendo() && document.hidden) this.poner('silencio', true);
    else if (this.el && !this.el.paused) this.el.pause();
    this.meta();
  },
  sonar(tipo) {
    if (tipo === 'alarma') { this.sonando = true; this.poner('alarma', true); }
    else if (document.hidden && !this.sonando) this.poner('aviso', false);
    this.meta(true);
  },
  parar() { this.sonando = false; this.actualizar(); },
  meta(ya) {
    if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
    const now = Date.now();
    if (!ya && now - this.metaT < 1000) return;
    this.metaT = now;
    const vivos = Timers.list.filter((t) => !t.done).sort((a, b) => Timers.left(a) - Timers.left(b)), t = vivos[0];
    if (!t && !this.sonando) { navigator.mediaSession.metadata = null; return; }
    const sig = t?.avisos?.find((a) => !a.hecho);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: this.sonando ? '⏰ ¡Tiempo!' : `⏲️ ${t.label}${t.sub ? ' · ' + t.sub : ''}`,
      artist: this.sonando ? Alarm.active.map((x) => x.label).join(' · ') : `${t.paused ? 'En pausa' : 'Quedan ' + fmtTime(Timers.left(t))}${sig ? ` · 🔔 ${sig.texto} a los ${fmtTime(sig.at)}` : ''}`,
      album: 'Recetario',
      artwork: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }],
    });
  },
};
if ('mediaSession' in navigator) {
  // los botones de la notificación de Android: con la alarma sonando, la paran; si no, pausan o siguen los temporizadores
  const pausar = () => { if (Fondo.sonando) { Alarm.stop(); return; } Timers.list.filter((t) => !t.done && !t.paused).forEach((t) => { t.pausadoFuera = true; Timers.toggle(t.id); }); };
  const seguir = () => Timers.list.filter((t) => t.pausadoFuera).forEach((t) => { delete t.pausadoFuera; Timers.toggle(t.id); });
  try { navigator.mediaSession.setActionHandler('pause', pausar); navigator.mediaSession.setActionHandler('stop', pausar); navigator.mediaSession.setActionHandler('play', seguir); } catch {}
}
document.addEventListener('visibilitychange', () => Fondo.actualizar());
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.tipo === 'parar-alarma') Alarm.stop(); });

function askNotify() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}
async function notify(title, body, extra = {}) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts = { body, tag: 'recetario-timer', renotify: true, requireInteraction: true, vibrate: [400, 200, 400, 200, 400], icon: 'icon-192.png', badge: 'icon-192.png', data: { url: './#/temporizador' }, ...extra };
    if (!reg) delete opts.actions;
    if (reg) reg.showNotification(title, opts); else new Notification(title, opts);
  } catch {}
}

const WakeLock = {
  lock: null, want: false,
  async update() {
    this.want = App.route === 'cocina' || App.route === 'temporizador' || Timers.list.some((t) => !t.done && !t.paused);
    try {
      if (this.want && !this.lock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
        this.lock = await navigator.wakeLock.request('screen');
        this.lock.addEventListener('release', () => (this.lock = null));
      } else if (!this.want && this.lock) { await this.lock.release(); this.lock = null; }
    } catch {}
  },
};

/* ---------------- Sesiones de cocina (varias recetas a la vez) ---------------- */
const Cook = {
  sessions: ls.get('sessions', []),
  active: ls.get('session_active', 0),
  save() { ls.set('sessions', this.sessions); ls.set('session_active', this.active); updateCookCount(); },
  setActive(i) { this.active = i; this.save(); },
  start(rid, factor) {
    let i = this.sessions.findIndex((s) => s.rid === rid);
    if (i < 0) {
      if (this.sessions.length >= MAX_SESSIONS) { toast(`Ya tienes ${MAX_SESSIONS} recetas en marcha. Cierra una antes.`); return false; }
      this.sessions.push({ rid, step: -1, factor, checked: [] });
      i = this.sessions.length - 1;
    } else this.sessions[i].factor = factor;
    this.setActive(i);
    location.hash = '#/cocina';
    return true;
  },
  close(i) {
    const s = this.sessions[i];
    Timers.list.filter((t) => t.rid === s.rid).forEach((t) => Timers.remove(t.id));
    this.sessions.splice(i, 1);
    if (this.active >= this.sessions.length) this.active = Math.max(0, this.sessions.length - 1);
    this.save();
  },
};
function updateCookCount() {
  const b = $('#cook-count');
  b.hidden = !Cook.sessions.length;
  b.textContent = Cook.sessions.length;
}

/* =====================================================================
   VISTAS
   ===================================================================== */
const ICON = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  print: '<svg viewBox="0 0 24 24"><path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/></svg>',
  pot: '<svg viewBox="0 0 24 24"><path d="M5 11h14v6a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3z"/><path d="M3 11h18"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  text: '<svg viewBox="0 0 24 24"><path d="M5 5h14M5 10h14M5 15h9M5 20h6"/></svg>',
  pen: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};

const App = {
  route: '', params: [], factors: {}, filter: ls.get('filter', 'todas'), cat: ls.get('cat', ''), query: '', draft: null,
  async start() {
    $('#btn-settings').onclick = () => (location.hash = '#/ajustes');
    $('#btn-timer').onclick = () => (location.hash = '#/temporizador');
    $('#btn-back').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
    $('#alarm-stop').onclick = () => Alarm.stop();
    // Recordar dónde estabas: al volver atrás, la pantalla queda en el mismo sitio
    this.curHash = location.hash || '#/'; this.hist = [this.curHash]; this.scroll = {};
    window.addEventListener('hashchange', () => {
      this.scroll[this.curHash] = window.scrollY;
      const h = location.hash || '#/';
      const back = this.hist.length > 1 && this.hist[this.hist.length - 2] === h;
      if (back) this.hist.pop(); else { this.hist.push(h); if (this.hist.length > 60) this.hist.shift(); }
      this.curHash = h;
      this.render(false, back ? this.scroll[h] || 0 : 0);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { Timers.tick(); WakeLock.update(); Sync.soon(); swCheck(); }
    });
    window.addEventListener('online', () => Sync.soon());

    await Auth.handleRedirect();
    await Store.load();
    this.handleShare();
    Timers.render(); updateCookCount();
    setInterval(() => Timers.tick(), 500);
    this.render();
    quitarBienvenida();
    if (!Auth.connected() || !Folder.get()) {
      // Sin carpeta todavía, la pantalla principal ya da la bienvenida (pegar una invitación o empezar el tuyo)
      if (!ls.get('hide_od_banner') && Folder.get()) showBanner('Conecta OneDrive para guardar y compartir las recetas.', 'Conectar', () => (location.hash = '#/ajustes'));
      Sync.setState('off', 'Sin OneDrive');
    } else Sync.run();
  },
  handleShare() {
    if (typeof ModoNinos !== 'undefined' && ModoNinos.activo()) return; // en modo niños no se añade nada
    const q = new URLSearchParams(location.search);
    // una lista (de Keep: ⋮ → Enviar → Recetario) va a la lista de la compra
    if (!q.get('url') && typeof esListaCompartida === 'function' && esListaCompartida(q.get('text'))) { history.replaceState(null, '', BASE_URL + '#/compra'); this.sharedLista = q.get('text'); return; }
    const raw = q.get('url') || q.get('text') || '';
    const m = raw.match(/https?:\/\/\S+/);
    if (m) { history.replaceState(null, '', BASE_URL + '#/nueva/url'); this.sharedUrl = m[0]; }
  },
  setTitle(t, back) { $('#title').textContent = t; $('#btn-back').hidden = !back; document.title = t === 'Recetario' ? t : t + ' · Recetario'; },
  refresh(soft) {
    // repinta la vista actual salvo si se está editando
    if (['editar', 'nueva', 'valorar', 'nevera', 'voz'].includes(this.route) || (this.route === 'inventario' && this.params[0])) return;
    if (document.querySelector('.sheet')) return; // hay una ventana abierta
    if (document.querySelector('#view [id^="wk-"]')) return; // se está esperando a la IA en esta pantalla
    const ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && $('#view').contains(ae)) return; // no interrumpir mientras se escribe
    if (soft && this.route !== 'cocina' && this.route !== 'temporizador') return;
    this.render(true);
  },
  render(keepScroll, restoreY = 0) {
    const y = window.scrollY;
    const parts = (location.hash.replace(/^#\/?/, '') || '').split('/').filter(Boolean);
    this.route = parts[0] || 'lista';
    this.params = parts.slice(1);
    // Modo niños: solo el menú, sus recetas y sus ajustes; cualquier otra pantalla lleva al menú
    if (typeof ModoNinos !== 'undefined' && ModoNinos.activo()) {
      const [r, p] = ModoNinos.ruta(this.route, this.params);
      if (r === 'ninos' && this.route !== 'ninos') { history.replaceState(null, '', '#/ninos'); this.curHash = '#/ninos'; if (this.hist?.length) this.hist[this.hist.length - 1] = '#/ninos'; }
      this.route = r; this.params = p;
    }
    const v = $('#view');
    $$('.bottomnav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === ({ receta: 'lista', editar: 'lista', nueva: 'lista', historial: 'lista', valorar: 'lista', categorias: 'lista', evento: 'planes', eventos: 'planes', nevera: 'inventario', imprimir: 'lista', voz: 'lista' }[this.route] || this.route)));
    const fn = {
      lista: viewList, receta: viewRecipe, editar: viewEditor, nueva: viewAdd, cocina: viewCook,
      temporizador: viewTimer, ajustes: viewSettings, imprimir: viewPrint, googlehome: viewGoogleHome, unirse: viewUnirse,
      historial: viewHistory, valorar: viewRate,
      planes: viewPlans, eventos: viewEvents, evento: viewEvent, compra: viewShopping, nevera: viewFridge, inventario: viewInventory, categorias: viewCategories, tareas: viewJobs, voz: viewVoice,
      ninos: viewNinos, ninosreceta: viewNinosReceta, ninosajustes: viewNinosAjustes,
    }[this.route] || viewList;
    v.innerHTML = '';
    fn(v, this.params);
    Fotos.hydrate(v);
    WakeLock.update();
    const target = keepScroll ? y : restoreY;
    window.scrollTo(0, target);
    if (target) requestAnimationFrame(() => setTimeout(() => window.scrollTo(0, target), 60)); // tras cargar fotos
    if (typeof Avisos !== 'undefined') Avisos.badge();
    if (typeof Fab !== 'undefined') Fab.update();
  },
};

/* ---------- Lista ---------- */
function viewList(v) {
  App.setTitle('Recetario', false);
  const all = Store.list;
  const cats = Shared.cats().filter((c) => all.some((r) => r.categoria === c));
  if (all.some((r) => !r.categoria)) cats.push('Sin categoría');
  v.innerHTML = `
    ${typeof bienvenidaHTML === 'function' ? bienvenidaHTML() : ''}
    ${typeof avisosHTML === 'function' ? avisosHTML() : ''}
    ${typeof peticionesHTML === 'function' ? peticionesHTML() : ''}
    <div class="row home-actions">
      <a class="btn secondary grow" href="#/nueva">+ Añadir receta</a>
      <a class="btn secondary grow" href="#/inventario/ticket">🧾 Ticket de la compra</a>
    </div>
    <div class="search">${ICON.search}<input id="q" type="search" placeholder="Buscar receta o ingrediente" value="${esc(App.query)}"></div>
    <div class="chips" id="chips">
      ${[['todas', 'Todas'], ['probadas', '✓ Probadas'], ['pendientes', 'Por probar']].map(([k, l]) => `<button class="chip ${App.filter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}
    </div>
    ${cats.length ? `<div class="chips" id="cats">
      <button class="chip cat ${!App.cat ? 'on' : ''}" data-c="">Todas las categorías</button>
      ${cats.map((c) => `<button class="chip cat ${App.cat === c ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`).join('')}
    </div>` : ''}
    <div id="results"></div>`;
  const draw = () => {
    const q = App.query.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
    const norm = (s) => s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
    let list = all.filter((r) => {
      if (App.filter === 'probadas' && !r.probada) return false;
      if (App.filter === 'pendientes' && r.probada) return false;
      if (App.cat === 'Sin categoría' ? r.categoria : App.cat && r.categoria !== App.cat) return false;
      if (!q) return true;
      return norm(r.titulo).includes(q) || r.ingredientes.some((i) => norm(i.nombre).includes(q)) || r.etiquetas.some((t) => norm(t).includes(q));
    });
    const res = $('#results', v);
    if (!all.length) {
      res.innerHTML = `<div class="empty"><img class="chef" src="chef.svg" alt="El cocinero"><p>Aún no hay recetas.</p><a class="btn" href="#/nueva">Añadir la primera</a></div>`;
      return;
    }
    if (!list.length) { res.innerHTML = `<div class="empty"><p>No hay recetas con ese filtro.</p></div>`; return; }
    res.innerHTML = `<div class="grid">${list.map((r) => `
      <a class="rcard" href="#/receta/${r.id}">
        <div class="ph" ${r.fotos[0] ? `data-foto="${esc(r.fotos[0])}" data-emoji` : ''}>🍲</div>
        <div class="body">
          <h3>${esc(r.titulo)}</h3>
          ${r.categoria ? `<div class="muted small" style="margin-bottom:4px">${esc(r.categoria)}</div>` : ''}
          <span class="badge ${r.probada ? 'ok' : 'todo'}">${r.probada ? '✓ Probada' : 'Por probar'}</span>
          ${r.tiempoTotalMin ? `<span class="muted small"> · ${fmtDur(r.tiempoTotalMin * 60)}</span>` : ''}
        </div>
      </a>`).join('')}</div>`;
    Fotos.hydrate(res);
  };
  $('#q', v).oninput = (e) => { App.query = e.target.value; draw(); };
  $$('#chips .chip', v).forEach((c) => c.onclick = () => {
    App.filter = c.dataset.f; ls.set('filter', App.filter);
    $$('#chips .chip', v).forEach((x) => x.classList.toggle('on', x === c)); draw();
  });
  $$('#cats .chip', v).forEach((c) => c.onclick = () => {
    App.cat = c.dataset.c; ls.set('cat', App.cat);
    $$('#cats .chip', v).forEach((x) => x.classList.toggle('on', x === c)); draw();
  });
  draw();
}

/* ---------- Detalle con calculadora ---------- */
function viewRecipe(v, [id]) {
  const r = Store.get(id);
  if (!r) { v.innerHTML = '<div class="empty">Receta no encontrada.</div>'; App.setTitle('Receta', true); return; }
  App.setTitle(r.titulo, true);
  // raciones de casa; si la receta está en el menú de hoy, las de esa comida (sin los que no están)
  const rc = typeof racionesPara === 'function' ? racionesPara(id) : typeof racionesCasa === 'function' ? racionesCasa() : null;
  let factor = App.factors[id] || (rc ? rc / r.raciones : 1);

  const draw = () => {
    const changed = Math.abs(factor - 1) > 0.001;
    // si no cabe de una vez: tandas en la Thermomix o varias ollas
    const plan = Tandas.plan(r, r.raciones * factor);
    const nT = plan && plan.n > 1 ? plan.n : 1;
    const fT = factor / nT, pal = plan ? Tandas.pal(plan) : null;
    v.innerHTML = `
      ${r.fotos.length ? `<div class="hero"><div class="gallery">${r.fotos.map((f) => `<img data-foto="${esc(f)}" alt="">`).join('')}</div>${r.fotos.length > 1 ? `<span class="count">${r.fotos.length} fotos</span>` : ''}</div>` : ''}
      <h2 class="rtitle">${esc(r.titulo)}</h2>
      ${r.descripcion ? `<p class="muted" style="margin:0 0 6px">${esc(r.descripcion)}</p>` : ''}
      <div class="meta">
        ${r.categoria ? `<span>📂 ${esc(r.categoria)}</span>` : ''}
        ${r.tiempoTotalMin ? `<span>⏱ ${fmtDur(r.tiempoTotalMin * 60)}</span>` : ''}
        <span>👥 ${fmtNum(r.raciones * factor)} raciones${nT > 1 ? ` · ${nT} ${pal.varios}` : ''}</span>
        <span>${r.pasos.length} pasos</span>
        ${r.fuente ? `<a href="${esc(r.fuente)}" target="_blank" rel="noopener">Ver original</a>` : ''}
      </div>
      <div class="tried ${r.probada ? 'on' : ''}" id="tried">
        <div class="box">${r.probada ? ICON.check : ''}</div>
        <div><b>${r.probada ? 'Receta probada' : 'Por probar'}</b><div class="muted small">${r.probada ? 'Ya la habéis hecho' : 'Toca para marcarla como hecha'}</div></div>
      </div>

      <div class="detail-cols"><section>
      <div class="section-title">Ingredientes</div>
      <div class="scaler">
        <span>Raciones</span><input id="rac" type="text" inputmode="decimal" value="${fmtNum(r.raciones * factor)}">
        <span class="grow muted">${rc && Math.abs(r.raciones * factor - rc) < 0.01 && !App.factors[id] ? 'Ajustado a lo que coméis en casa. ' : ''}Cambia cualquier cantidad y se recalcula todo</span>
        ${changed ? `<button class="btn small secondary" id="reset">Original</button>` : ''}
      </div>
      ${Tandas.cardHTML(r, plan)}
      <div class="card" style="margin-top:8px">
        <ul class="ing-list">
          ${r.ingredientes.map((i) => {
            const q = ingQty(i, factor);
            return `<li class="${changed && i.escalar && q != null ? 'changed' : ''}">
              ${i.cantidad != null && i.escalar
                ? `<div class="qty"><input type="text" inputmode="decimal" data-ing="${esc(i.id)}" value="${fmtNum(q)}"></div>`
                : `<div class="fixed">${q != null ? fmtNum(q) : ''}</div>`}
              ${i.unidad ? `<span class="unit">${esc(i.unidad)}</span>` : ''}
              <span class="name">${esc(i.nombre)}${i.nota ? `<span class="note">${esc(i.nota)}</span>` : ''}${!i.escalar && i.cantidad != null ? '<span class="note">no se recalcula</span>' : ''}${nT > 1 && i.escalar && q != null ? `<span class="note tanda-q">${esc(fmtNum(ingQty(i, fT)))}${i.unidad ? ' ' + esc(i.unidad) : ''} ${pal.cada}</span>` : ''}</span>
            </li>`;
          }).join('')}
        </ul>
      </div>
      </section><section>
      <div class="section-title">Paso a paso${nT > 1 ? (plan.tipo === 'thermomix' ? ' · cada tanda' : ' · cada olla') : ''}</div>
      ${nT > 1 ? `<p class="muted small" style="margin:-2px 2px 8px">Cantidades ${pal.cadaLargo} (${fmtNum(plan.per)} raciones)${plan.tipo === 'thermomix' ? `. Repite todos los pasos ${nT} veces, vaciando el vaso entre tanda y tanda` : `, con las ${nT} ollas a la vez`}.</p>` : ''}
      <div class="card"><ol class="steps">
        ${r.pasos.map((p) => `<li>${stepHTML(p.texto, r, fT)}
          ${p.thermomix || p.segundos ? `<div class="tag-tm">
            ${p.segundos ? `<span>⏱ ${fmtDur(p.segundos)}</span>` : ''}
            ${p.thermomix?.temperatura ? `<span>🌡 ${esc(p.thermomix.temperatura)}</span>` : ''}
            ${p.thermomix?.velocidad ? `<span>Vel. ${esc(p.thermomix.velocidad)}</span>` : ''}
            ${p.thermomix?.inverso ? `<span>↺ Giro inverso</span>` : ''}
          </div>` : ''}</li>`).join('')}
      </ol></div>
      </section></div>

      ${r.notas ? `<div class="section-title">Notas</div><div class="card" style="white-space:pre-wrap">${esc(r.notas)}</div>` : ''}

      <div class="section-title">Qué tal salió</div>
      <div class="card">
        ${r.valoraciones.length ? r.valoraciones.slice(0, 3).map(valHTML).join('') : '<p class="muted small" style="margin:0 0 10px">Todavía no la habéis valorado.</p>'}
        <a class="btn secondary" style="width:100%" href="#/valorar/${r.id}">⭐ Valorar y pedir consejo</a>
      </div>

      <button class="hist-link" id="to-event" style="width:100%;border:0;font:inherit;text-align:left;cursor:pointer">
        <span>📅</span><div class="grow"><b>Guardar para un evento</b><div class="muted small">Cumpleaños, Navidad, una comida con amigos…</div></div><span class="muted">›</span>
      </button>
      <a class="hist-link" href="#/historial/${r.id}">
        <span>🕘</span><div class="grow"><b>Historial de versiones</b><div class="muted small">${r.historial.length ? `${r.historial.length} ${r.historial.length === 1 ? 'versión anterior' : 'versiones anteriores'} · último cambio ${fmtFecha(r.modificada)}` : 'Aún no hay cambios guardados'}</div></div><span class="muted">›</span>
      </a>
      ${r.etiquetas.length ? `<div class="chips">${r.etiquetas.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>` : ''}

      <div class="row" style="margin-top:16px">
        <a class="btn secondary grow" href="#/editar/${r.id}">${ICON.edit} Editar</a>
        <button class="btn secondary grow" id="share-pdf">📤 Compartir PDF</button>
        <a class="btn secondary grow" href="#/imprimir/${r.id}">${ICON.print} Imprimir</a>
        <button class="btn danger" id="del" aria-label="Eliminar">${ICON.trash}</button>
      </div>
      <div class="actions-sticky"><button class="btn btn-big" id="cook">${ICON.pot} Empezar a cocinar</button></div>`;

    Fotos.hydrate(v);
    Tandas.bindCard(v, r, draw);
    $('#tried', v).onclick = async () => { r.probada = !r.probada; await Store.save(r); draw(); };
    $('#reset', v) && ($('#reset', v).onclick = () => { factor = 1; App.factors[id] = 1; draw(); });
    const apply = (f) => { if (f > 0 && isFinite(f)) { factor = f; App.factors[id] = f; draw(); } };
    $('#rac', v).onchange = (e) => { const n = parseNum(e.target.value); if (n) apply(n / r.raciones); };
    $$('[data-ing]', v).forEach((inp) => {
      inp.onfocus = () => inp.select();
      inp.onchange = () => {
        const ing = r.ingredientes.find((i) => i.id === inp.dataset.ing);
        const n = parseNum(inp.value);
        if (n && ing.cantidad) apply(n / ing.cantidad);
      };
      inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); };
    });
    $('#del', v).onclick = async () => {
      if (!confirm(`¿Eliminar "${r.titulo}"? Se borrará también para tu mujer.`)) return;
      await Store.remove(r.id); location.hash = '#/';
    };
    $('#cook', v).onclick = () => Cook.start(r.id, factor);
    $('#share-pdf', v).onclick = () => Pdf.shareRecipes([r], r.titulo, factor);
    $('#to-event', v).onclick = () => pickEvent(r.id, r.raciones * factor);
  };
  draw();
}

/* ---------- Editor ---------- */
function viewEditor(v, [id]) {
  let r;
  if (id === 'nuevo') { r = App.draft || normalizeRecipe({}); App.draft = r; }
  else { const src = Store.get(id); if (!src) { location.hash = '#/'; return; } r = JSON.parse(JSON.stringify(src)); }
  App.setTitle(id === 'nuevo' ? 'Nueva receta' : 'Editar receta', true);
  const units = ['g', 'kg', 'ml', 'l', 'cucharadas', 'cucharaditas', 'tazas', 'pizca', 'chorro', 'diente', 'dientes', 'hojas', 'lata', 'sobre', 'unidades'];

  const draw = () => {
    const tTipo = Tandas.tipo(r);
    const tAuto = tTipo ? Tandas.max({ ...r, porTanda: null }, tTipo, Tandas.estimar(r, tTipo)) : null;
    v.innerHTML = `
      <datalist id="units">${units.map((u) => `<option value="${u}">`).join('')}</datalist>
      <div class="stack">
        <label class="field"><span>Nombre de la receta</span><input id="f-titulo" value="${esc(r.titulo === 'Receta sin título' ? '' : r.titulo)}" placeholder="Berenjenas asadas al ajo"></label>
        <label class="field"><span>Descripción corta</span><input id="f-desc" value="${esc(r.descripcion)}"></label>
        <label class="field"><span>Categoría</span><select id="f-cat">
          <option value="">Sin categoría</option>
          ${[...new Set([...Shared.cats(), r.categoria].filter(Boolean))].map((c) => `<option ${c === r.categoria ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          <option value="__nueva">+ Nueva categoría…</option>
        </select></label>
        <div class="row">
          <label class="field grow"><span>Raciones</span><input id="f-rac" inputmode="decimal" value="${fmtNum(r.raciones)}"></label>
          <label class="field grow"><span>Tiempo total (min)</span><input id="f-tiempo" inputmode="numeric" value="${r.tiempoTotalMin || ''}"></label>
        </div>
        ${tTipo ? `<label class="field"><span>Raciones que caben de una vez ${tTipo === 'thermomix' ? 'en la Thermomix' : `en la olla más grande (${fmtNum(Tandas.cacharros().ollas.slice(-1)[0])} L)`} <span class="muted">· vacío = lo calcula la app</span></span><input id="f-tanda" inputmode="decimal" value="${r.porTanda ? fmtNum(r.porTanda) : ''}" placeholder="${tAuto ? 'Automático: unas ' + fmtNum(tAuto) : 'Automático'}"></label>` : ''}
        <label class="row" style="gap:10px"><input type="checkbox" id="f-probada" ${r.probada ? 'checked' : ''}> <b>Receta probada</b> <span class="muted small">(desmarcada = quiero hacerla)</span></label>
        <label class="field"><span>Etiquetas (separadas por comas)</span><input id="f-tags" value="${esc(r.etiquetas.join(', '))}" placeholder="carne, horno, thermomix"></label>
        <label class="field"><span>Web de origen</span><input id="f-fuente" type="url" value="${esc(r.fuente)}" placeholder="https://…"></label>
      </div>

      <div class="section-title">Fotos</div>
      <div class="photos" id="photos">
        ${r.fotos.map((f, n) => `<div class="ph" data-foto="${esc(f)}"><button data-delfoto="${n}" aria-label="Quitar">×</button></div>`).join('')}
        <label class="ph add">${ICON.cam}<input type="file" accept="image/*" multiple hidden id="f-foto"></label>
      </div>

      <div class="section-title">Ingredientes</div>
      <div class="card" id="ings">
        ${r.ingredientes.map((i, n) => `
          <div class="ed-ing" data-n="${n}">
            <input data-k="cantidad" inputmode="decimal" placeholder="Cant." value="${i.cantidad != null ? fmtNum(i.cantidad) : ''}">
            <input data-k="unidad" list="units" placeholder="Unidad" value="${esc(i.unidad)}">
            <input data-k="nombre" placeholder="Ingrediente" value="${esc(i.nombre)}">
            <button class="icon-btn" data-delings="${n}" aria-label="Quitar" style="color:var(--muted)">${ICON.x}</button>
            <div class="opts"><label><input type="checkbox" data-k="escalar" ${i.escalar ? 'checked' : ''}> Recalcular</label><input type="text" data-k="nota" placeholder="Nota (opcional)" value="${esc(i.nota)}"></div>
          </div>`).join('')}
        <button class="btn ghost" id="add-ing">+ Añadir ingrediente</button>
      </div>

      <div class="section-title">Paso a paso</div>
      <p class="muted small" style="margin:0 0 8px">Toca un ingrediente para meterlo en el paso: se ve entre comillas («cebolla») y en la receta saldrá con su cantidad, que se ajusta sola con la calculadora.</p>
      <div id="steps">
        ${r.pasos.map((p, n) => `
          <div class="ed-step" data-n="${n}">
            <div class="head"><b>Paso ${n + 1}</b>
              <button class="icon-btn" data-mv="${n}:-1" aria-label="Subir">${ICON.up}</button>
              <button class="icon-btn" data-mv="${n}:1" aria-label="Bajar">${ICON.down}</button>
              <button class="icon-btn" data-delstep="${n}" aria-label="Quitar">${ICON.trash}</button>
            </div>
            <textarea data-k="texto" placeholder="Qué hay que hacer y qué echar">${esc(pasoParaEditar(p.texto, r.ingredientes))}</textarea>
            <div class="ins-ing">${r.ingredientes.filter((i) => i.nombre).map((i) => `<button data-ins="${esc(i.id)}">+ ${esc(i.nombre)}</button>`).join('')}</div>
            <div class="timer-in">⏱ Tiempo <input data-k="min" inputmode="numeric" placeholder="min" value="${p.segundos ? Math.floor(p.segundos / 60) : ''}"> min
              <input data-k="seg" inputmode="numeric" placeholder="seg" value="${p.segundos % 60 || ''}"> s</div>
            <label class="row small muted" style="margin-top:8px;gap:8px"><input type="checkbox" data-k="tm" ${p.thermomix ? 'checked' : ''}> Paso en Thermomix</label>
            ${p.thermomix ? `<div class="tm">
              <input data-k="temperatura" placeholder="Temp. (100°C)" value="${esc(p.thermomix.temperatura)}">
              <input data-k="velocidad" placeholder="Velocidad" value="${esc(p.thermomix.velocidad)}">
              <label class="row small" style="gap:6px"><input type="checkbox" data-k="inverso" ${p.thermomix.inverso ? 'checked' : ''}> ↺ Inverso</label>
            </div>` : ''}
          </div>`).join('')}
      </div>
      <button class="btn ghost" id="add-step">+ Añadir paso</button>

      <div class="section-title">Notas</div>
      <textarea id="f-notas" placeholder="Trucos, variantes, cómo conservar…">${esc(r.notas)}</textarea>

      ${id !== 'nuevo' ? `<div class="section-title">¿Qué has cambiado?</div>
      <input id="f-cambio" placeholder="Ej.: menos sal, 10 min más de horno (opcional)">
      <p class="muted small" style="margin:6px 2px 0">La versión anterior queda guardada en el historial por si quieres volver atrás.</p>` : ''}

      <div class="actions-sticky">
        <button class="btn secondary" id="cancel">Cancelar</button>
        <button class="btn grow btn-big" id="save">Guardar receta</button>
      </div>`;
    bind();
    Fotos.hydrate(v);
  };

  // Lee el formulario al modelo (para no perder lo escrito al repintar)
  const read = () => {
    const pintados = r.ingredientes.map((i) => ({ id: i.id, nombre: i.nombre })); // los nombres que se ven ahora entre comillas
    r.titulo = $('#f-titulo', v).value.trim();
    r.descripcion = $('#f-desc', v).value.trim();
    r.categoria = $('#f-cat', v).value === '__nueva' ? r.categoria : $('#f-cat', v).value;
    r.raciones = parseNum($('#f-rac', v).value) || 4;
    r.tiempoTotalMin = parseNum($('#f-tiempo', v).value) || null;
    if ($('#f-tanda', v)) r.porTanda = parseNum($('#f-tanda', v).value) || null;
    r.probada = $('#f-probada', v).checked;
    r.etiquetas = $('#f-tags', v).value.split(',').map((s) => s.trim()).filter(Boolean);
    r.fuente = $('#f-fuente', v).value.trim();
    r.notas = $('#f-notas', v).value;
    $$('.ed-ing', v).forEach((row) => {
      const i = r.ingredientes[+row.dataset.n];
      const g = (k) => $(`[data-k="${k}"]`, row);
      i.cantidad = parseNum(g('cantidad').value); i.unidad = g('unidad').value.trim(); i.nombre = g('nombre').value.trim();
      i.escalar = g('escalar').checked; i.nota = g('nota').value.trim();
    });
    $$('.ed-step', v).forEach((row) => {
      const p = r.pasos[+row.dataset.n];
      const g = (k) => $(`[data-k="${k}"]`, row);
      const texto = pasoDeEditar(g('texto').value, r.ingredientes, pintados);
      if (texto !== p.texto) delete p.avisos; // si cambia el texto, los avisos se vuelven a leer de él
      p.texto = texto;
      p.segundos = (parseNum(g('min').value) || 0) * 60 + (parseNum(g('seg').value) || 0);
      if (g('tm').checked) p.thermomix = { temperatura: g('temperatura')?.value || '', velocidad: g('velocidad')?.value || '', inverso: !!g('inverso')?.checked };
      else p.thermomix = null;
    });
  };
  const nextIngId = () => { let n = 1; while (r.ingredientes.some((i) => i.id === 'i' + n)) n++; return 'i' + n; };

  const bind = () => {
    $('#add-ing', v).onclick = () => { read(); r.ingredientes.push({ id: nextIngId(), nombre: '', cantidad: null, unidad: '', escalar: true, nota: '' }); draw(); $$('.ed-ing [data-k=cantidad]', v).pop()?.focus(); };
    $('#add-step', v).onclick = () => { read(); r.pasos.push({ texto: '', segundos: 0, thermomix: null }); draw(); $$('.ed-step textarea', v).pop()?.focus(); };
    $$('[data-delings]', v).forEach((b) => b.onclick = () => {
      read();
      const [fuera] = r.ingredientes.splice(+b.dataset.delings, 1);
      if (fuera) for (const p of r.pasos) p.texto = p.texto.replace(new RegExp(`\\{\\{\\s*${fuera.id}\\s*\\}\\}`, 'g'), fuera.nombre || ''); // en los pasos queda su nombre
      draw();
    });
    $$('[data-delstep]', v).forEach((b) => b.onclick = () => { read(); r.pasos.splice(+b.dataset.delstep, 1); draw(); });
    $$('[data-mv]', v).forEach((b) => b.onclick = () => {
      read(); const [n, d] = b.dataset.mv.split(':').map(Number); const m = n + d;
      if (m < 0 || m >= r.pasos.length) return; [r.pasos[n], r.pasos[m]] = [r.pasos[m], r.pasos[n]]; draw();
    });
    $$('[data-k=tm]', v).forEach((c) => c.onchange = () => { read(); draw(); });
    $$('.ed-ing [data-k=nombre]', v).forEach((inp) => inp.onchange = () => { read(); draw(); });
    $$('[data-ins]', v).forEach((b) => b.onclick = () => {
      const ta = $('textarea', b.closest('.ed-step'));
      const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s;
      const antes = ta.value.slice(0, s), despues = ta.value.slice(e);
      // con espacios alrededor si hacen falta, para que no quede pegado a la palabra de al lado
      const tag = `${antes && !/\s$/.test(antes) ? ' ' : ''}«${r.ingredientes.find((i) => i.id === b.dataset.ins)?.nombre || ''}»${despues && !/^[\s.,;:)]/.test(despues) ? ' ' : ''}`;
      ta.value = antes + tag + despues;
      ta.focus(); ta.selectionStart = ta.selectionEnd = s + tag.length;
    });
    $$('[data-delfoto]', v).forEach((b) => b.onclick = () => { read(); r.fotos.splice(+b.dataset.delfoto, 1); draw(); });
    $('#f-foto', v).onchange = async (e) => {
      read();
      for (const f of e.target.files) { try { r.fotos.push(await Fotos.addFile(f)); } catch (err) { toast(err.message); } }
      draw();
    };
    $('#f-cat', v).onchange = (e) => {
      if (e.target.value !== '__nueva') return;
      const n = (prompt('Nombre de la nueva categoría') || '').trim();
      read();
      if (n) { Shared.addCat(n); r.categoria = n; }
      draw();
    };
    $('#cancel', v).onclick = () => { App.draft = null; history.back(); };
    $('#save', v).onclick = async () => {
      read();
      if (!r.titulo) { toast('Ponle un nombre a la receta'); $('#f-titulo', v).focus(); return; }
      r.ingredientes = r.ingredientes.filter((i) => i.nombre);
      r.pasos = r.pasos.filter((p) => p.texto.trim());
      r.notaCambio = $('#f-cambio', v)?.value.trim() || (id === 'nuevo' ? 'Receta creada' : 'Editada');
      const saved = await Store.save(r);
      App.draft = null;
      toast('Receta guardada');
      location.replace('#/receta/' + saved.id);
    };
  };
  draw();
}

/* ---------- Añadir (manual, web, voz, texto) ---------- */
function viewAdd(v, [mode]) {
  App.setTitle('Añadir receta', !!mode);
  const goEditor = (data) => {
    const r = normalizeRecipe(data);
    r.probada = false;
    App.draft = r;
    toast('Revisa la receta y pulsa Guardar');
    location.hash = '#/editar/nuevo';
  };
  const needKey = () => {
    if (Gemini.key()) return false;
    v.innerHTML = `<div class="card stack"><h3>Falta la clave de Gemini</h3><p class="muted">Para leer webs, audios o textos hace falta la clave gratuita de Google AI Studio. Pégala una vez en Ajustes.</p><a class="btn" href="#/ajustes">Ir a Ajustes</a></div>`;
    return true;
  };
  const working = (msg) => {
    const t0 = Date.now();
    v.innerHTML = `<div class="center" style="padding:40px 10px"><div class="spinner"></div><p id="wk-msg">${esc(msg)}</p><p class="muted small"><span id="wk-t">0</span> s · suele tardar entre 10 y 40 segundos</p><button class="btn secondary small" id="wk-x">Cancelar</button></div>`;
    $('#wk-x', v).onclick = () => { Gemini.cancel(); App.render(); };
    const iv = setInterval(() => { const el = $('#wk-t', v); if (!el) return clearInterval(iv); el.textContent = Math.round((Date.now() - t0) / 1000); }, 1000);
  };
  const stage = (msg) => { const el = $('#wk-msg', v); if (el) el.textContent = msg; };
  const fail = (e, retry) => {
    if (e.cancelled) return;
    v.innerHTML = `<div class="card stack"><h3>No se ha podido</h3><p class="muted">${esc(e.message)}</p><div class="row"><button class="btn" id="retry">Volver a intentar</button><a class="btn secondary" href="#/nueva/texto">Pegar el texto</a></div></div>`;
    $('#retry', v).onclick = retry;
  };

  if (!mode) {
    App.draft = null;
    v.innerHTML = `<div class="add-opts">
      <a class="add-opt" href="#/nueva/url"><div class="ico">${ICON.link}</div><div><b>Desde una web</b><span>Pega el enlace de la receta que has visto</span></div></a>
      <a class="add-opt" href="#/nueva/voz"><div class="ico">${ICON.mic}</div><div><b>Por voz</b><span>Cuenta cómo la haces y se escribe sola</span></div></a>
      <a class="add-opt" href="#/nueva/texto"><div class="ico">${ICON.text}</div><div><b>Pegar texto</b><span>De un mensaje, una nota o una foto copiada</span></div></a>
      <a class="add-opt" href="#/editar/nuevo"><div class="ico">${ICON.pen}</div><div><b>Escribirla a mano</b><span>Ingredientes, pasos, tiempos y fotos</span></div></a>
    </div>
    <p class="muted small center" style="margin-top:16px">Consejo: desde Chrome, pulsa Compartir en cualquier receta y elige "Recetario".</p>`;
    return;
  }
  if (needKey()) return;

  if (mode === 'url') {
    const pre = App.sharedUrl || ''; App.sharedUrl = '';
    v.innerHTML = `<div class="card stack">
      <label class="field"><span>Enlace de la receta</span><input id="url" type="url" placeholder="https://…" value="${esc(pre)}"></label>
      <button class="btn btn-big" id="go">Leer receta</button>
      <p class="muted small">La IA lee la página y prepara ingredientes, pasos y tiempos. Después podrás revisarla antes de guardar.</p></div>`;
    const go = async () => {
      const url = $('#url', v)?.value.trim() || pre;
      if (!/^https?:\/\//.test(url)) { toast('Pega un enlace que empiece por https://'); return; }
      let host = url; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch {}
      runJobInView(v, 'url', 'Receta de ' + host, { url }, 'Leyendo la receta de la web…');
    };
    $('#go', v).onclick = go;
    if (pre) go();
    return;
  }

  if (mode === 'texto') {
    v.innerHTML = `<div class="card stack">
      <label class="field"><span>Pega o escribe la receta</span><textarea id="txt" style="min-height:220px" placeholder="Ingredientes, pasos, tiempos… como venga"></textarea></label>
      <button class="btn btn-big" id="go">Convertir en receta</button></div>`;
    $('#go', v).onclick = async () => {
      const t = $('#txt', v).value.trim(); if (!t) return;
      runJobInView(v, 'texto', 'Receta pegada', { texto: t }, 'Ordenando la receta…');
    };
    return;
  }

  if (mode === 'voz') { history.replaceState(null, '', '#/nueva'); v.innerHTML = ''; setTimeout(() => { App.render(); VozPop.open({ tipo: 'receta_nueva' }); }, 0); return; } // el mismo micrófono de toda la app
  location.hash = '#/nueva';
}

/* ---------- Modo cocina ---------- */
// Tandas de la sesión: en la Thermomix se hacen una detrás de otra; las ollas, a la vez
function cookPlan(s, r) {
  const plan = typeof Tandas !== 'undefined' ? Tandas.plan(r, r.raciones * s.factor) : null;
  const n = plan && plan.n > 1 ? plan.n : 1;
  const seq = n > 1 && plan.tipo === 'thermomix' && r.pasos.length > 0;
  const t = seq ? Math.min(Math.max(0, s.tanda || 0), n - 1) : 0;
  return { plan, n, seq, t, fT: s.factor / n };
}
function viewCook(v) {
  App.setTitle('Cocinando', false);
  // limpiar sesiones de recetas borradas
  Cook.sessions = Cook.sessions.filter((s) => Store.get(s.rid));
  if (Cook.active >= Cook.sessions.length) Cook.active = 0;
  Cook.save();
  if (!Cook.sessions.length) {
    v.innerHTML = `<div class="empty"><img class="chef" src="chef.svg" alt="El cocinero"><p>No hay ninguna receta en marcha.</p><p class="small">Abre una receta y pulsa <b>Empezar a cocinar</b>. Puedes tener hasta ${MAX_SESSIONS} a la vez.</p><a class="btn" href="#/">Ver recetas</a></div>`;
    return;
  }
  const s = Cook.sessions[Cook.active];
  const r = Store.get(s.rid);
  const total = r.pasos.length;
  const { plan, n: nT, seq, t, fT } = cookPlan(s, r);
  s.tanda = t;
  const pct = s.step < 0 ? Math.round((t / nT) * 100)
    : s.step >= total ? 100
    : Math.min(100, Math.round((((seq ? t * total : 0) + s.step + 1) / ((seq ? nT : 1) * (total || 1))) * 100));
  const tabs = `<div class="tabs">${Cook.sessions.map((x, i) => {
    const rr = Store.get(x.rid);
    const cp = cookPlan(x, rr);
    const tm = Timers.list.find((tt) => tt.rid === x.rid);
    return `<button class="tab ${i === Cook.active ? 'on' : ''}" data-tab="${i}"><span class="t">${esc(rr.titulo)}</span><small>${x.step < 0 ? 'Ingredientes' : x.step >= rr.pasos.length ? 'Terminada' : `${cp.seq ? `Tanda ${cp.t + 1}/${cp.n} · ` : ''}Paso ${x.step + 1}/${rr.pasos.length}`}${tm ? ` · <span data-clock="${tm.id}">${tm.done ? '¡Listo!' : fmtTime(Timers.left(tm))}</span>` : ''}</small></button>`;
  }).join('')}${Cook.sessions.length < MAX_SESSIONS ? `<a class="tab" href="#/"><span class="t">+ Otra receta</span><small>hasta ${MAX_SESSIONS}</small></a>` : ''}</div>`;

  let body = '';
  if (s.step < 0) {
    const enTotal = (i) => { const q = Tandas.totalQty(i, s.factor, plan); return q == null ? '' : `${fmtNum(q)}${i.unidad ? ' ' + i.unidad : ''} en total`; };
    body = `<div class="cook-step">
      <div class="num">Antes de empezar · ${fmtNum(r.raciones * s.factor)} raciones${nT > 1 ? ` · ${Tandas.resumen(plan)}` : ''}</div>
      <div class="txt" style="font-size:20px">${nT > 1 ? `Ingredientes ${Tandas.pal(plan).cadaLargo} (${fmtNum(plan.per)} raciones)` : 'Prepara todos los ingredientes'}</div>
      ${nT > 1 ? `<p class="small muted" style="margin:-6px 0 10px">${seq ? `Haz la receta entera, vacía el vaso y repite: son ${nT} tandas. Te iré diciendo en cuál vas.` : `Pon las ${nT} ollas de ${fmtNum(plan.olla)} L a la vez y echa en cada una lo que diga cada paso.`}</p>` : ''}
      <ul class="ing-list">${r.ingredientes.map((i) => `
        <li style="cursor:pointer" data-chk="${esc(i.id)}"><input type="checkbox" ${s.checked?.includes(i.id) ? 'checked' : ''} tabindex="-1"><span class="name">${esc(ingText(i, fT))}${nT > 1 && i.escalar && i.cantidad != null ? `<span class="note">${esc(enTotal(i))}</span>` : ''}${i.nota ? `<span class="note">${esc(i.nota)}</span>` : ''}</span></li>`).join('')}
      </ul></div>
      <div class="cook-nav"><button class="btn secondary" id="close">Cerrar</button><button class="btn btn-big" id="next">${seq && t > 0 ? `Seguir con la tanda ${t + 1}` : 'Empezar paso 1'}</button></div>`;
  } else if (s.step >= total) {
    body = `<div class="cook-step done-card"><img class="chef" src="chef.svg" alt="El cocinero"><h2>¡${esc(r.titulo)} terminada!</h2>
      ${!r.probada ? `<p class="muted">¿La marcamos como probada?</p><button class="btn ok btn-big" id="mark">${ICON.check} Marcar como probada</button>` : '<p class="muted">Que aproveche.</p>'}
      <a class="btn secondary" style="width:100%;margin-top:10px" href="#/valorar/${r.id}">⭐ ¿Qué tal ha salido?</a>
      <button class="btn secondary" id="consume" style="width:100%;margin-top:10px">🧺 Descontar ingredientes del inventario</button>
      <button class="btn secondary" id="guardar-casero" style="width:100%;margin-top:10px">🏠 Guardar en el inventario lo que has hecho</button>
      <div style="margin-top:14px"><b class="small">¿Cuánta comida hubo?</b>
        <div class="row" style="justify-content:center;margin-top:6px"><button class="btn small secondary" data-cal="up">Faltó</button><button class="btn small secondary" data-cal="0">Justo</button><button class="btn small secondary" data-cal="down">Sobró</button></div></div></div>
      <div class="cook-nav"><button class="btn secondary" id="prev">Atrás</button><button class="btn btn-big" id="close">Cerrar receta</button></div>`;
  } else {
    const p = r.pasos[s.step];
    const uses = stepIngs(p.texto, r);
    const tm = Timers.find(r.id, s.step, t);
    const nextP = r.pasos[s.step + 1];
    const last = s.step === total - 1, moreT = seq && t < nT - 1;
    body = `<div class="cook-step">
      <div class="num">${seq ? `Tanda ${t + 1} de ${nT} · ` : ''}Paso ${s.step + 1} de ${total}${nT > 1 && !seq ? ` · en cada una de las ${nT} ollas` : ''}</div>
      <div class="txt">${stepHTML(p.texto, r, fT)}</div>
      ${uses.length ? `<ul class="uses">${uses.map((i) => `<li>➕ <b>${esc(fmtNum(ingQty(i, fT)))} ${esc(i.unidad)}</b> ${esc(i.nombre)}</li>`).join('')}</ul>` : ''}
      ${p.thermomix ? `<div class="tm-panel">
        <div><small>Tiempo</small><b>${p.segundos ? fmtTime(p.segundos) : '—'}</b></div>
        <div><small>Temperatura</small><b>${esc(p.thermomix.temperatura || '—')}</b></div>
        <div><small>Velocidad</small><b>${p.thermomix.inverso ? '↺ ' : ''}${esc(p.thermomix.velocidad || '—')}</b></div>
      </div>` : ''}
      ${p.segundos ? (tm ? `
        <div class="step-timer">
          <span class="clock" data-clock="${tm.id}">${tm.done ? '¡Listo!' : fmtTime(Timers.left(tm))}</span>
          <button class="btn small secondary" data-tadd="${tm.id}">+1 min</button>
          <button class="btn small secondary" data-ttog="${tm.id}" aria-label="Pausa">${tm.paused ? ICON.play : ICON.pause}</button>
          <button class="btn small danger" data-tdel="${tm.id}" aria-label="Quitar">${ICON.x}</button>
        </div>` : `<button class="btn ok" id="tstart" style="width:100%;margin-top:6px">${ICON.play} Iniciar temporizador ${fmtDur(p.segundos)}</button>`) : ''}
      ${(() => { const av = avisosDe(p, r); return av.length ? `<p class="small avisos-paso">🔔 Te avisaré: ${av.map((a) => `${tm?.avisos?.find((x) => x.at === a.at)?.hecho ? '✓ ' : ''}a los ${esc(fmtTime(a.at))}, ${esc(a.texto.charAt(0).toLowerCase() + a.texto.slice(1))}`).join(' · ')}</p>` : ''; })()}
      <button class="btn ghost small" id="adjust" style="margin-top:8px">✏️ Ajustar este paso</button>
      <div id="adjust-box"></div>
      ${nextP ? `<div class="next-peek">Después: <b>${esc(stepPlain(nextP.texto, r, fT).slice(0, 90))}${nextP.texto.length > 90 ? '…' : ''}</b></div>`
        : moreT ? `<div class="next-peek">Después: <b>vaciar el vaso y empezar la tanda ${t + 2} de ${nT}</b></div>` : ''}
    </div>
    <div class="cook-nav"><button class="btn secondary" id="prev">Atrás</button><button class="btn btn-big" id="next">${last ? (moreT ? `Empezar tanda ${t + 2}` : 'Terminar') : 'Siguiente'}</button></div>
    ${!last || moreT ? `<button class="btn ghost small" id="finish" style="width:100%;margin-top:8px">🏁 Dar por terminada ya</button>` : ''}`;
  }

  v.innerHTML = `${tabs}
    <div class="row"><h2 class="grow" style="font-size:20px">${esc(r.titulo)}</h2><button class="btn ghost small" id="ings">Ingredientes</button></div>
    <div class="progress"><div style="width:${pct}%"></div></div>
    ${body}`;

  const go = (d) => {
    if (seq && d > 0 && s.step === total - 1 && t < nT - 1) {
      // tanda terminada: a por la siguiente
      s.tanda = t + 1; s.step = 0;
      Timers.list.filter((x) => x.rid === r.id && x.done).forEach((x) => Timers.remove(x.id));
      Cook.save();
      toast(`Tanda ${t + 2} de ${nT}: vacía el vaso y empieza otra vez`, null, 5000);
      App.render(); return;
    }
    if (seq && d < 0 && s.step === 0 && t > 0) { s.tanda = t - 1; s.step = total - 1; Cook.save(); App.render(); return; }
    s.step = Math.max(-1, Math.min(total, s.step + d)); Cook.save(); App.render();
  };
  $$('[data-tab]', v).forEach((b) => b.onclick = () => { Cook.setActive(+b.dataset.tab); App.render(); });
  $('#next', v) && ($('#next', v).onclick = () => go(1));
  $('#prev', v) && ($('#prev', v).onclick = () => go(-1));
  $('#ings', v).onclick = () => { s.step = -1; Cook.save(); App.render(); };
  $('#close', v) && ($('#close', v).onclick = () => {
    if (s.step >= 0 && s.step < total && !confirm('¿Cerrar esta receta? Se perderá el punto donde vas.')) return;
    Cook.close(Cook.active); App.render();
  });
  $('#consume', v) && ($('#consume', v).onclick = () => consumeRecipe(r, s.factor));
  $('#guardar-casero', v) && ($('#guardar-casero', v).onclick = () => caseroSheet({ nombre: r.titulo, cantidad: Math.max(1, Math.round(r.raciones * s.factor)), unidad: 'raciones', rid: r.id }));
  $$('[data-cal]', v).forEach((b) => b.onclick = () => { calibrate(b.dataset.cal); $$('[data-cal]', v).forEach((x) => (x.disabled = true)); });
  $('#mark', v) && ($('#mark', v).onclick = async () => { r.probada = true; await Store.save(r); toast('Marcada como probada'); Cook.close(Cook.active); App.render(); });
  $$('[data-chk]', v).forEach((li) => li.onclick = () => {
    s.checked = s.checked || [];
    const id = li.dataset.chk;
    s.checked = s.checked.includes(id) ? s.checked.filter((x) => x !== id) : [...s.checked, id];
    $('input', li).checked = s.checked.includes(id); Cook.save();
  });
  $('#tstart', v) && ($('#tstart', v).onclick = () => {
    const p = r.pasos[s.step];
    Timers.start(p.segundos, r.titulo, { rid: r.id, step: s.step, tanda: t, sub: `${seq ? `Tanda ${t + 1} · ` : ''}Paso ${s.step + 1}`, avisos: avisosDe(p, r) });
    App.render(true);
  });
  $$('[data-tadd]', v).forEach((b) => b.onclick = () => { Timers.add(b.dataset.tadd, 60); App.render(true); });
  $$('[data-ttog]', v).forEach((b) => b.onclick = () => { Timers.toggle(b.dataset.ttog); App.render(true); });
  $$('[data-tdel]', v).forEach((b) => b.onclick = () => { Timers.remove(b.dataset.tdel); App.render(true); });
  $('#finish', v) && ($('#finish', v).onclick = () => {
    Timers.list.filter((x) => x.rid === r.id).forEach((x) => Timers.remove(x.id));
    s.step = total; Cook.save(); App.render();
  });
  $('#adjust', v) && ($('#adjust', v).onclick = () => adjustStep($('#adjust-box', v), r, s, fT));
}

/* Ajuste rápido de un paso mientras se cocina: crea una versión nueva */
function adjustStep(box, r, s, f = s.factor) {
  if (box.innerHTML) { box.innerHTML = ''; return; }
  const k = s.step, p = r.pasos[k];
  const uses = stepIngs(p.texto, r);
  const editable = p.texto.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (m, id) => { const i = r.ingredientes.find((x) => x.id === id); return i ? `«${i.nombre}»` : ''; });
  box.innerHTML = `<div class="adjust">
    <label class="field"><span>Qué hay que hacer</span><textarea id="aj-txt">${esc(editable)}</textarea></label>
    ${uses.map((i) => `<div class="row"><span class="grow">${esc(i.nombre)}</span><input class="aj-q" data-id="${esc(i.id)}" inputmode="decimal" style="width:90px;text-align:right" value="${fmtNum(ingQty(i, f))}"><span class="muted small" style="width:70px">${esc(i.unidad)}</span></div>`).join('')}
    <div class="row"><span class="grow">Tiempo</span><input id="aj-min" inputmode="numeric" style="width:70px;text-align:center" placeholder="min" value="${p.segundos ? Math.floor(p.segundos / 60) : ''}"> min <input id="aj-seg" inputmode="numeric" style="width:64px;text-align:center" placeholder="s" value="${p.segundos % 60 || ''}"> s</div>
    <input id="aj-nota" placeholder="Motivo (opcional): estaba soso, faltaba tiempo…">
    <div class="row"><button class="btn secondary" id="aj-x">Cancelar</button><button class="btn grow" id="aj-ok">Guardar cambio</button></div>
    <p class="muted small" style="margin:0">La versión anterior queda en el historial.</p>
  </div>`;
  $('#aj-x', box).onclick = () => (box.innerHTML = '');
  $('#aj-ok', box).onclick = async () => {
    const nr = JSON.parse(JSON.stringify(r));
    let txt = $('#aj-txt', box).value;
    nr.ingredientes.slice().sort((a, b) => b.nombre.length - a.nombre.length).forEach((i) => { txt = txt.split(`«${i.nombre}»`).join(`{{${i.id}}}`); });
    nr.pasos[k].texto = txt.trim() || p.texto;
    nr.pasos[k].segundos = (parseNum($('#aj-min', box).value) || 0) * 60 + (parseNum($('#aj-seg', box).value) || 0);
    $$('.aj-q', box).forEach((inp) => {
      const i = nr.ingredientes.find((x) => x.id === inp.dataset.id); const val = parseNum(inp.value);
      if (i && val != null) i.cantidad = i.escalar ? Math.round((val / f) * 1000) / 1000 : val;
    });
    nr.notaCambio = `Mientras cocinaba (paso ${k + 1})` + ($('#aj-nota', box).value.trim() ? ': ' + $('#aj-nota', box).value.trim() : '');
    if (!recipeChanged(r, nr)) { box.innerHTML = ''; return; }
    await Store.save(nr);
    toast('Cambio guardado. Puedes verlo en el historial');
    App.render(true);
  };
}

/* ---------- Historial de versiones ---------- */
function viewHistory(v, [id]) {
  const r = Store.get(id);
  if (!r) { location.hash = '#/'; return; }
  App.setTitle('Historial', true);
  // versiones de la más nueva (actual) a la más antigua
  const vers = [{ ...snapshotOf(r), actual: true }, ...r.historial];
  v.innerHTML = `<h2 class="rtitle" style="margin-top:0">${esc(r.titulo)}</h2>
    <p class="muted small">Cada vez que guardas un cambio, la versión anterior se queda aquí. Toca una para ver qué cambió y volver a ella si salía mejor.</p>
    <div class="timeline">${vers.map((ver, n) => {
      const newer = vers[n - 1];
      const older = vers[n + 1];
      const changes = older ? diffRecipes(older, ver) : null;
      return `<details class="ver ${ver.actual ? 'current' : ''}" ${n === 0 ? 'open' : ''}>
        <summary><span class="dot"></span><div class="grow"><b>${ver.actual ? 'Versión actual' : 'Versión ' + (vers.length - n)}</b> <span class="muted small">· ${esc(fmtFecha(ver.fecha))}</span>
          <div class="small">${esc(ver.nota || (older ? '' : 'Versión inicial'))}</div>
          ${changes ? `<div class="muted small">${changes.length} ${changes.length === 1 ? 'cambio' : 'cambios'} respecto a la anterior</div>` : ''}</div></summary>
        <div class="ver-body">
          ${changes ? `<div class="small muted" style="margin-bottom:4px">Qué cambió en esta versión:</div>${diffHTML(changes)}` : '<p class="muted small">Primera versión guardada.</p>'}
          ${!ver.actual ? `<div class="small muted" style="margin:10px 0 4px">Si vuelves a esta versión, la receta actual cambiaría así:</div>${diffHTML(diffRecipes(r, ver))}
            <div class="row" style="margin-top:10px"><button class="btn secondary small" data-ver="${n}">Ver receta completa</button><button class="btn small" data-restore="${n}">↩ Volver a esta versión</button></div>
            <div class="ver-full" id="full-${n}"></div>` : ''}
        </div>
      </details>`;
    }).join('')}</div>`;
  $$('[data-ver]', v).forEach((b) => b.onclick = () => {
    const n = +b.dataset.ver, ver = normalizeRecipe({ ...vers[n], id: r.id }), box = $('#full-' + n, v);
    box.innerHTML = box.innerHTML ? '' : `<div class="card" style="margin-top:10px"><b>Ingredientes (${fmtNum(ver.raciones)} raciones)</b><ul>${ver.ingredientes.map((i) => `<li>${esc(ingText(i, 1))}</li>`).join('')}</ul>
      <b>Pasos</b><ol>${ver.pasos.map((p) => `<li>${esc(stepPlain(p.texto, ver, 1))}${p.segundos ? ` <i>(${fmtDur(p.segundos)})</i>` : ''}</li>`).join('')}</ol>${ver.notas ? `<b>Notas</b><p style="white-space:pre-wrap">${esc(ver.notas)}</p>` : ''}</div>`;
  });
  $$('[data-restore]', v).forEach((b) => b.onclick = async () => {
    const ver = vers[+b.dataset.restore];
    if (!confirm(`¿Volver a la versión del ${fmtFecha(ver.fecha)}? La actual también quedará guardada en el historial.`)) return;
    const nr = { ...r };
    VERSION_FIELDS.forEach((k) => (nr[k] = JSON.parse(JSON.stringify(ver[k] ?? r[k]))));
    nr.notaCambio = `Vuelta a la versión del ${fmtFecha(ver.fecha)}`;
    await Store.save(nr);
    toast('Receta restaurada');
    App.render();
  });
}

/* ---------- Valorar y pedir consejo ---------- */
function valHTML(val) {
  return `<div class="val">
    <div class="row"><span class="stars">${'★'.repeat(val.estrellas || 0)}<span class="off">${'★'.repeat(5 - (val.estrellas || 0))}</span></span><span class="muted small grow" style="text-align:right">${esc(fmtFecha(val.fecha))}</span></div>
    ${val.sensaciones?.length ? `<div class="tags">${val.sensaciones.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
    ${val.comentario ? `<p class="small" style="margin:6px 0 0">${esc(val.comentario)}</p>` : ''}
    ${val.diagnostico ? `<p class="small muted" style="margin:6px 0 0">💡 ${esc(val.diagnostico)}</p>` : ''}
  </div>`;
}
function viewRate(v, [id]) {
  const r = Store.get(id);
  if (!r) { location.hash = '#/'; return; }
  App.setTitle('¿Qué tal ha salido?', true);
  const val = { fecha: new Date().toISOString(), estrellas: 0, sensaciones: [], comentario: '' };
  v.innerHTML = `<h2 class="rtitle" style="margin-top:0">${esc(r.titulo)}</h2>
    <div class="card stack">
      <div class="star-pick" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button data-s="${n}" aria-label="${n} estrellas">★</button>`).join('')}</div>
      ${Object.entries(SENSACIONES).map(([g, list]) => `<div><div class="small muted" style="margin-bottom:6px">${g}</div><div class="chips wrap">${list.map((x) => `<button class="chip" data-sen="${esc(x)}">${esc(x)}</button>`).join('')}</div></div>`).join('')}
      <label class="field"><span>¿Qué te ha parecido? Cuéntalo con tus palabras</span><textarea id="com" placeholder="La carne quedó algo seca y le faltaba un punto de sal…"></textarea></label>
      <div class="row"><button class="btn secondary grow" id="save-only">Solo guardar</button><button class="btn grow" id="save-tips">Guardar y dar consejos</button></div>
    </div>
    <div id="tips"></div>`;
  $$('#stars button', v).forEach((b) => b.onclick = () => {
    val.estrellas = +b.dataset.s;
    $$('#stars button', v).forEach((x) => x.classList.toggle('on', +x.dataset.s <= val.estrellas));
  });
  $$('[data-sen]', v).forEach((c) => c.onclick = () => {
    const x = c.dataset.sen;
    val.sensaciones = val.sensaciones.includes(x) ? val.sensaciones.filter((y) => y !== x) : [...val.sensaciones, x];
    c.classList.toggle('on');
  });
  const store = async () => {
    val.comentario = $('#com', v).value.trim();
    const cur = Store.get(id);
    cur.valoraciones = [val, ...cur.valoraciones.filter((x) => x.fecha !== val.fecha)];
    if (!cur.probada) cur.probada = true;
    await Store.save(cur, { version: false });
  };
  $('#save-only', v).onclick = async () => { await store(); toast('Valoración guardada'); location.replace('#/receta/' + id); };
  $('#save-tips', v).onclick = async () => {
    await store();
    const box = $('#tips', v);
    let tips, diag = '', ai = false;
    if (Gemini.key()) {
      box.innerHTML = '<div class="center" style="padding:20px"><div class="spinner"></div><p class="muted">Pensando cómo mejorarla…</p></div>';
      try { const res = await Gemini.improve(Store.get(id), val); tips = res.sugerencias || []; diag = res.diagnostico || ''; ai = true; }
      catch (e) { toast(e.message, null, 6000); }
    }
    if (!tips) tips = localTips(val.sensaciones);
    if (diag) { val.diagnostico = diag; await store(); }
    box.innerHTML = `<div class="section-title">Consejos para la próxima vez</div>
      ${diag ? `<div class="card" style="margin-bottom:10px">💡 ${esc(diag)}</div>` : ''}
      ${tips.length ? tips.map((t, n) => `<div class="card tip"><b>${esc(t.titulo)}</b><p class="small" style="margin:4px 0 8px">${esc(t.detalle)}</p>
        ${ai ? `<button class="btn small secondary" data-apply="${n}">Aplicar a la receta</button><div id="prev-${n}"></div>` : ''}</div>`).join('')
        : '<div class="card muted">Marca alguna sensación (soso, seco…) o escribe un comentario para recibir consejos.</div>'}
      ${!ai ? `<p class="muted small">${Gemini.key() ? '' : 'Con la clave de Gemini (Ajustes) los consejos se adaptan a esta receta y se pueden aplicar con un toque.'}</p>` : ''}
      <a class="btn secondary" style="width:100%;margin-top:8px" href="#/receta/${id}">Volver a la receta</a>`;
    $$('[data-apply]', box).forEach((b) => b.onclick = async () => {
      const n = +b.dataset.apply, t = tips[n], pv = $('#prev-' + n, box);
      pv.innerHTML = '<div class="spinner" style="width:24px;height:24px"></div>';
      try {
        const cur = Store.get(id);
        const data = normalizeRecipe(await Gemini.apply(cur, t));
        const nr = { ...cur };
        ['descripcion', 'raciones', 'tiempoTotalMin', 'ingredientes', 'pasos', 'notas'].forEach((k) => (nr[k] = data[k]));
        nr.notaCambio = 'Consejo aplicado: ' + t.titulo;
        const changes = diffRecipes(cur, nr);
        pv.innerHTML = `<div class="small muted" style="margin:8px 0 4px">Así cambiaría la receta:</div>${diffHTML(changes)}
          <div class="row" style="margin-top:8px"><button class="btn small secondary" data-no>Descartar</button><button class="btn small" data-yes>Guardar como nueva versión</button></div>`;
        $('[data-no]', pv).onclick = () => (pv.innerHTML = '');
        $('[data-yes]', pv).onclick = async () => { await Store.save(nr); pv.innerHTML = '<p class="small" style="color:var(--ok)">✓ Guardado. Si no te convence, vuelve atrás desde el historial.</p>'; b.remove(); };
      } catch (e) { pv.innerHTML = `<p class="small" style="color:var(--danger)">${esc(e.message)}</p>`; }
    });
    box.scrollIntoView({ behavior: 'smooth' });
  };
}

/* ---------- Temporizador libre ---------- */
function viewTimer(v) {
  App.setTitle('Temporizadores', false);
  let sel = ls.get('last_timer', 300);
  v.innerHTML = `
    <div class="card">
      <div class="big-clock" id="sel">${fmtTime(sel)}</div>
      <div class="presets">
        ${[[60, '1 min'], [180, '3 min'], [300, '5 min'], [600, '10 min'], [900, '15 min'], [1200, '20 min'], [1800, '30 min'], [3600, '1 h']].map(([s, l]) => `<button class="btn secondary" data-p="${s}">${l}</button>`).join('')}
      </div>
      <div class="row" style="margin-top:10px">
        <input id="h" inputmode="numeric" placeholder="h" style="width:64px;text-align:center"> :
        <input id="m" inputmode="numeric" placeholder="min" style="width:72px;text-align:center"> :
        <input id="s" inputmode="numeric" placeholder="seg" style="width:72px;text-align:center">
      </div>
      <label class="field" style="margin-top:10px"><span>Para qué es (opcional)</span><input id="lbl" placeholder="Horno, arroz, huevos…"></label>
      <button class="btn btn-big ok" id="start" style="margin-top:12px">${ICON.play} Iniciar</button>
    </div>
    <div class="section-title">En marcha</div>
    <div id="running">${Timers.list.length ? '' : '<p class="muted">No hay temporizadores en marcha.</p>'}
      ${Timers.list.map((t) => `
        <div class="timer-card ${t.done ? 'done' : ''}">
          <div><div class="clock" data-clock="${t.id}">${t.done ? '¡Listo!' : fmtTime(Timers.left(t))}</div><div class="lbl">${esc(t.label)}${t.sub ? ' · ' + esc(t.sub) : ''}</div></div>
          <div class="row grow end">
            <button class="btn small secondary" data-tadd="${t.id}">+1</button>
            <button class="btn small secondary" data-ttog="${t.id}">${t.paused ? ICON.play : ICON.pause}</button>
            <button class="btn small danger" data-tdel="${t.id}">${ICON.x}</button>
          </div>
        </div>`).join('')}
    </div>
    <p class="muted small">Deja la app abierta mientras cocinas: la pantalla se mantiene encendida y la alarma suena y vibra al terminar.</p>`;
  const show = () => ($('#sel', v).textContent = fmtTime(sel));
  $$('[data-p]', v).forEach((b) => b.onclick = () => { sel = +b.dataset.p; ['#h', '#m', '#s'].forEach((x) => ($(x, v).value = '')); show(); });
  ['#h', '#m', '#s'].forEach((x) => $(x, v).oninput = () => {
    sel = (parseNum($('#h', v).value) || 0) * 3600 + (parseNum($('#m', v).value) || 0) * 60 + (parseNum($('#s', v).value) || 0); show();
  });
  $('#start', v).onclick = () => {
    if (sel <= 0) return;
    ls.set('last_timer', sel);
    Timers.start(sel, $('#lbl', v).value.trim() || 'Temporizador ' + fmtDur(sel));
    App.render(true);
  };
  $$('[data-tadd]', v).forEach((b) => b.onclick = () => { Timers.add(b.dataset.tadd, 60); App.render(true); });
  $$('[data-ttog]', v).forEach((b) => b.onclick = () => { Timers.toggle(b.dataset.ttog); App.render(true); });
  $$('[data-tdel]', v).forEach((b) => b.onclick = () => { Timers.remove(b.dataset.tdel); App.render(true); });
}

/* ---------- Ajustes ---------- */
// Los ajustes están en casa.js

/* ---------- Impresión ---------- */
function viewPrint(v, [id]) {
  const list = id === 'todas' ? Store.list : [Store.get(id)].filter(Boolean);
  App.setTitle('Imprimir', true);
  v.innerHTML = `<div class="no-print card stack" style="margin-bottom:14px"><p class="small">Se abrirá el diálogo de impresión. Para guardarlo como PDF, elige <b>Guardar como PDF</b> en la impresora.</p><button class="btn" id="p">${ICON.print} Imprimir ${list.length > 1 ? `(${list.length} recetas)` : ''}</button></div>
  ${list.map((r) => `<article class="print-recipe card" style="margin-bottom:14px">
    <h2>${esc(r.titulo)}</h2>
    <p class="muted">${[r.raciones && `${fmtNum(r.raciones)} raciones`, r.tiempoTotalMin && fmtDur(r.tiempoTotalMin * 60), r.probada ? 'Probada ✓' : 'Por probar'].filter(Boolean).join(' · ')}</p>
    ${r.fotos[0] ? `<img data-foto="${esc(r.fotos[0])}" alt="">` : ''}
    <div class="cols">
      <div><h3>Ingredientes</h3><ul>${r.ingredientes.map((i) => `<li>${esc(ingText(i, 1))}${i.nota ? ` <i>(${esc(i.nota)})</i>` : ''}</li>`).join('')}</ul></div>
      <div><h3>Preparación</h3><ol>${r.pasos.map((p) => `<li>${esc(stepPlain(p.texto, r, 1))}${p.segundos || p.thermomix ? ` <b>[${[p.segundos && fmtDur(p.segundos), p.thermomix?.temperatura, p.thermomix?.velocidad && 'vel. ' + p.thermomix.velocidad, p.thermomix?.inverso && 'giro inverso'].filter(Boolean).join(' · ')}]</b>` : ''}</li>`).join('')}</ol></div>
    </div>
    ${r.notas ? `<h3>Notas</h3><p style="white-space:pre-wrap">${esc(r.notas)}</p>` : ''}
    ${r.fuente ? `<p class="small muted">Fuente: ${esc(r.fuente)}</p>` : ''}
  </article>`).join('')}`;
  $('#p', v).onclick = () => window.print();
}

/* ---------------- Service worker y actualizaciones ---------------- */
async function swCheck() { try { (await navigator.serviceWorker?.getRegistration())?.update(); } catch {} }
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const ask = (w) => toast('Hay una versión nueva de la app', { label: 'Actualizar', fn: () => w.postMessage('skipWaiting') }, 0);
    if (reg.waiting && navigator.serviceWorker.controller) ask(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) ask(w); });
    });
  }).catch(() => {});
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
}

// App.start() se llama al final de features.js

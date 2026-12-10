'use strict';
/* =====================================================================
   Recetario — tandas:
   cuando se piden muchas raciones, reparte la receta para que quepa
   en la Thermomix (tandas una detrás de otra) o en ollas de tamaño
   normal de casa (varias ollas a la vez).
   La capacidad se calcula con los ingredientes de la receta; si no
   acierta, se corrige a mano en la receta («porTanda»).
   ===================================================================== */

const TM_MODELOS = [
  [2.2, 'TM5, TM6 o TM7 (vaso de 2,2 L)'],
  [2, 'TM31 (vaso de 2 L)'],
  [0, 'No tenemos Thermomix'],
];
const OLLAS_DEF = [3, 5, 8];
const LLENADO_OLLA = 0.75; // una olla no se llena hasta arriba

// Peso aproximado de una pieza (g), del más concreto al más general
const PIEZAS = [
  [/cherry/, 15], [/codorniz/, 10], [/yema/, 20], [/clara/, 35], [/huevo/, 60],
  [/ajo/, 5], [/cebolleta|cebollino/, 80], [/chalota|escalonia/, 40], [/cebolla/, 150],
  [/patata|\bpapa/, 200], [/boniato|batata/, 250], [/zanahoria/, 80], [/tomate/, 120],
  [/guindilla|cayena/, 2], [/pimiento/, 150], [/berenjena/, 300], [/calabacin/, 250], [/pepino/, 250],
  [/puerro/, 150], [/apio/, 50], [/limon/, 100], [/lima/, 60], [/naranja/, 200], [/mandarina/, 80],
  [/manzana/, 180], [/pera\b/, 170], [/platano|banana/, 120], [/aguacate/, 200], [/melocoton|nectarina/, 150],
  [/champinon|seta/, 20], [/alcachofa/, 150], [/brocoli/, 400], [/coliflor/, 800], [/lechuga|escarola/, 400],
  [/repollo|\bcol\b|lombarda/, 1000], [/calabaza/, 1500], [/hinojo/, 250],
  [/conejo/, 1200], [/pechuga/, 250], [/contramuslo/, 100], [/muslo/, 150], [/alita/, 50], [/pollo/, 1500],
  [/salchicha/, 50], [/chorizo/, 100], [/morcilla/, 150], [/hamburguesa/, 120], [/filete|chuleta|escalope/, 150],
  [/sardina|boqueron/, 50], [/langostino/, 25], [/gamba/, 15], [/mejillon/, 15], [/almeja/, 10], [/calamar/, 150], [/sepia/, 300],
  [/dorada|lubina|trucha/, 400], [/yogur/, 125], [/quesito/, 16], [/galleta/, 8], [/magdalena/, 30],
  [/nuez|nueces/, 5], [/almendra|avellana/, 1.2], [/aceituna/, 4], [/datil/, 8],
  [/tortilla de trigo|wrap/, 40], [/barra|baguette/, 250], [/\bpan\b/, 60],
  [/laurel/, 0.2], [/hoja/, 1], [/pastilla|cubito/, 10],
];
// Peso aproximado de otras unidades (g)
const UNIDAD_G = {
  diente: 5, hoja: 1, rama: 5, ramita: 2, rebanada: 30, rodaja: 20, loncha: 20, filete: 150,
  lata: 300, bote: 400, sobre: 10, paquete: 400, pastilla: 10, cubito: 10, punado: 30, tarrina: 250,
  brik: 1000, cabeza: 500, manojo: 100, bolsa: 250, bandeja: 500, trozo: 50, taco: 50, copa: 150,
  tacita: 100, vasito: 100, cazo: 250, cacillo: 200, cucharada: 15, cucharadita: 5, taza: 240, vaso: 200,
};
// Lo que ocupa más de lo que pesa (g por ml)
const DENSIDAD = [
  [/harina|maicena|almidon|cacao en polvo|azucar glas|levadura|bicarbonato/, 0.55],
  [/pan rallado|copos|avena|cereal|coco rallado/, 0.45],
  [/macarron|espagueti|fideo|tallarin|lacito|espiral|plumas|\bpasta\b(?! de)/, 0.5],
  [/espinaca|acelga|lechuga|rucula|canonigo|kale|berza|grelo|col rizada/, 0.3],
];
// Ingredientes que no van dentro del vaso ni de la olla
const FUERA = /para (freir|rebozar|decorar|servir|acompanar|engrasar|untar|espolvorear|emplatar|pincelar|pintar|el molde|la bandeja|la fuente)|guarnicion/;
const EN_VASO = /vaso|thermomix|cestillo|mariposa/;
const OTRO_RECIPIENTE = /sarten|olla|cazuela|cazo\b|horno|bandeja|molde|fuente|plato|\bbol\b|cuenco|freidora|parrilla|plancha|barbacoa|varoma/;
const OLLA_RE = /\b(olla|cazuela|cazo|puchero|marmita|caldero|perol)\b/;
const FUERA_OLLA = /sarten|horno|bandeja|plato|fuente|molde|\bbol\b|cuenco|freidora|parrilla|plancha/;

const Tandas = {
  cacharros() {
    const c = (typeof Shared !== 'undefined' && Shared.cfg) ? Shared.cfg() : {};
    const tm = c.thermomix ?? 2.2;
    const ollas = (Array.isArray(c.ollas) && c.ollas.length ? c.ollas : OLLAS_DEF).map(Number).filter((x) => x > 0).sort((a, b) => a - b);
    return { tm, ollas: ollas.length ? ollas : OLLAS_DEF };
  },

  // 'thermomix', 'olla' o null (horno, sartén, ensaladas… no se reparten)
  tipo(r) {
    if (!r) return null;
    const { tm } = this.cacharros();
    const esTM = r.pasos.some((p) => p.thermomix) || r.etiquetas.some((t) => /thermomix|\btm ?[3567]/i.test(t)) || /thermomix/i.test(r.categoria || '');
    if (esTM && tm) return 'thermomix';
    const txt = norm(r.pasos.map((p) => p.texto).join(' \n '));
    if (OLLA_RE.test(txt)) return 'olla';
    if (/\b(hierve|hervir|cuece|cocer|cuecelo|guisa|guisar)\b/.test(txt) && !/\b(horno|sarten)\b/.test(txt)) return 'olla';
    return null;
  },

  // Volumen aproximado (ml) de un ingrediente tal como viene en la receta
  ml(i) {
    const q = i.cantidad;
    if (q == null || !(q > 0)) return 0;
    const n = norm(i.nombre);
    const b = toBase(q, i.unidad, i.nombre);
    if (!b) return 0;
    if (b.base === 'ml') return b.q;
    let g;
    if (b.base === 'g') g = b.q;
    else if (b.base === 'ud') g = b.q * this.pesoPieza(n);
    else {
      const u = b.base.slice(2).split(/\s+/)[0].replace(/s$/, '');
      let w = UNIDAD_G[u] ?? UNIDAD_G[u + 's'];
      if (u === 'cabeza' && /ajo/.test(n)) w = 50;
      if (u === 'lata' && /atun|anchoa|sardina|mejillon|berberecho/.test(n)) w = 80;
      if (u === 'brik' && /nata/.test(n)) w = 200;
      if (u === 'paquete' && /macarron|espagueti|pasta|fideo|arroz|lenteja|garbanzo|alubia/.test(n)) w = 500;
      if (u === 'paquete' && /levadura/.test(n)) w = 25;
      g = q * (w ?? this.pesoPieza(n));
    }
    const d = DENSIDAD.find(([re]) => re.test(n));
    return g / (d ? d[1] : 1);
  },
  pesoPieza(n) {
    const p = PIEZAS.find(([re]) => re.test(n));
    return p ? p[1] : 100;
  },

  // Ingredientes que acaban dentro del vaso o de la olla
  dentro(r, tipo) {
    const refs = new Map();
    r.pasos.forEach((p, k) => stepIngs(p.texto, r).forEach((i) => { if (!refs.has(i.id)) refs.set(i.id, []); refs.get(i.id).push(k); }));
    const enPaso = (k) => {
      const p = r.pasos[k], t = norm(p.texto);
      if (tipo === 'thermomix') {
        if (/varoma/.test(t) && !/vaso/.test(t)) return false;
        if (p.thermomix || EN_VASO.test(t)) return true;
        return !OTRO_RECIPIENTE.test(t) && !!r.pasos[k + 1]?.thermomix; // «añade…» justo antes de programar
      }
      return OLLA_RE.test(t) || !FUERA_OLLA.test(t);
    };
    return r.ingredientes.filter((i) => {
      if (FUERA.test(norm(i.nombre + ' ' + (i.nota || '')))) return false;
      const ks = refs.get(i.id);
      return !ks || ks.some(enPaso);
    });
  },

  // { porRacion, fijo } en ml, o null si la receta no tiene cantidades
  estimar(r, tipo) {
    let esc = 0, fijo = 0;
    for (const i of this.dentro(r, tipo)) {
      const v = this.ml(i);
      if (!v) continue;
      if (i.escalar) esc += v; else fijo += v;
    }
    if (!(esc > 0)) return null;
    return { porRacion: esc / (r.raciones || 4), fijo };
  },

  // Raciones que caben de una vez (en la Thermomix o en la olla más grande)
  max(r, tipo, est) {
    if (r.porTanda > 0) return r.porTanda;
    if (!est) return null;
    const { tm, ollas } = this.cacharros();
    const cap = tipo === 'thermomix' ? tm * 1000 : ollas[ollas.length - 1] * 1000 * LLENADO_OLLA;
    let k = Math.max(1, Math.floor((cap - est.fijo) / est.porRacion + 1e-6));
    // una receta de Thermomix tal como está escrita cabe en el vaso
    if (tipo === 'thermomix') k = Math.max(k, r.raciones);
    return k;
  },

  plan(r, total) {
    if (!r || !(total > 0)) return null;
    const tipo = this.tipo(r);
    if (!tipo) return null;
    const est = this.estimar(r, tipo);
    const max = this.max(r, tipo, est);
    if (!max) return null;
    const n = Math.max(1, Math.ceil(total / max - 1e-6));
    const per = total / n;
    const vol = est ? per * est.porRacion + est.fijo : null; // ml en cada tanda u olla
    let olla = null;
    if (tipo === 'olla') {
      const L = this.cacharros().ollas;
      olla = (vol && L.find((x) => x * 1000 * LLENADO_OLLA >= vol)) || L[L.length - 1];
    }
    return { tipo, total, n, per, max, olla, litros: vol ? (vol * n) / 1000 : null, auto: !(r.porTanda > 0) };
  },

  // Total de un ingrediente contando lo que se usa en cada tanda (las piezas se redondean por tanda)
  totalQty(i, factor, plan) {
    const q = ingQty(i, factor);
    if (!plan || plan.n < 2 || q == null) return q;
    const qt = ingQty(i, factor / plan.n);
    return qt == null ? q : Math.max(q, qt * plan.n);
  },

  pal(plan) {
    return plan.tipo === 'thermomix'
      ? { uno: 'tanda', varios: 'tandas', cada: 'por tanda', cadaLargo: 'de cada tanda' }
      : { uno: 'olla', varios: 'ollas', cada: 'por olla', cadaLargo: 'de cada olla' };
  },
  litros(l) { return l >= 3 ? String(Math.round(l)) : String(Math.round(l * 10) / 10).replace('.', ','); },
  resumen(plan) {
    return plan.tipo === 'thermomix'
      ? `${plan.n} tandas de ${fmtNum(plan.per)} raciones en la Thermomix`
      : `${plan.n} ollas de ${fmtNum(plan.olla)} L, ${fmtNum(plan.per)} raciones en cada una`;
  },

  /* ---------- Aviso en la receta ---------- */
  cardHTML(r, plan) {
    if (!plan) return '';
    const aj = (txt) => `<button class="linkbtn" id="tj-aj">${txt}</button>`;
    if (plan.n > 1) {
      const head = plan.tipo === 'thermomix'
        ? `<b>🔄 No cabe todo en la Thermomix de una vez</b>
          <p>Caben unas <b>${fmtNum(plan.max)} raciones</b> por tanda${plan.auto ? ' (calculado con los ingredientes)' : ''}. Para ${fmtNum(plan.total)} raciones, hazlo en <b>${plan.n} tandas de ${fmtNum(plan.per)} raciones</b>, una detrás de otra.</p>`
        : `<b>🍲 No cabe en una olla de casa</b>
          <p>${plan.litros ? `Salen unos ${this.litros(plan.litros)} L. ` : ''}Repártelo en <b>${plan.n} ollas de ${fmtNum(plan.olla)} L</b>, con ${fmtNum(plan.per)} raciones en cada una, y cocinadlas a la vez (o una detrás de otra).</p>`;
      return `<div class="card tandas">${head}
        <p class="muted">La lista de ingredientes es el total, para comprar y preparar. En el paso a paso verás lo que lleva ${plan.tipo === 'thermomix' ? 'cada tanda' : 'cada olla'}.</p>
        ${aj(plan.auto ? '¿Caben más o menos? Ajustar' : 'Cambiar cuántas caben')}<div id="tj-box"></div></div>`;
    }
    // cabe de una vez: solo se comenta si se han subido las raciones
    if (plan.total <= r.raciones + 1e-6) return '';
    if (plan.tipo === 'olla') return `<p class="tandas-ok">🍲 Cabe en la olla de ${fmtNum(plan.olla)} L${plan.litros ? ` (salen unos ${this.litros(plan.litros)} L)` : ''} · ${aj('Ajustar')}</p><div id="tj-box"></div>`;
    return `<p class="tandas-ok">✓ Cabe en la Thermomix de una vez (hasta unas ${fmtNum(plan.max)} raciones) · ${aj('Ajustar')}</p><div id="tj-box"></div>`;
  },
  bindCard(v, r, redraw) {
    const b = $('#tj-aj', v);
    if (!b) return;
    b.onclick = () => {
      const box = $('#tj-box', v);
      if (box.innerHTML) { box.innerHTML = ''; return; }
      const tipo = this.tipo(r);
      const auto = this.max({ ...r, porTanda: null }, tipo, this.estimar(r, tipo));
      const donde = tipo === 'thermomix' ? 'en la Thermomix' : `en la olla más grande (${fmtNum(this.cacharros().ollas.slice(-1)[0])} L)`;
      box.innerHTML = `<div class="adjust">
        <label class="row"><span class="grow small">Raciones que caben de una vez ${donde}</span>
          <input id="tj-n" inputmode="decimal" style="width:76px;text-align:center" value="${fmtNum(r.porTanda || auto || '')}"></label>
        <div class="row">${r.porTanda ? `<button class="btn small secondary" id="tj-auto">Que lo calcule la app${auto ? ` (${fmtNum(auto)})` : ''}</button>` : ''}<button class="btn small grow" id="tj-ok">Guardar</button></div>
        <p class="muted small" style="margin:0">Se guarda en la receta y vale para toda la familia.</p></div>`;
      const save = async (val) => {
        r.porTanda = val;
        await Store.save(r, { version: false });
        toast(val ? `Guardado: caben ${fmtNum(val)} raciones de una vez` : 'Lo calculará la app con los ingredientes');
        redraw();
      };
      const inp = $('#tj-n', box);
      inp.onfocus = () => inp.select();
      inp.onkeydown = (e) => { if (e.key === 'Enter') $('#tj-ok', box).click(); };
      $('#tj-ok', box).onclick = () => { const n = parseNum(inp.value); if (!(n > 0)) { toast('Pon cuántas raciones caben'); return; } save(n); };
      $('#tj-auto', box) && ($('#tj-auto', box).onclick = () => save(null));
    };
  },
};

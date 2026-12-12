'use strict';
/* =====================================================================
   Recetario — Ritmo de consumo:
   cada vez que se gasta algo (botón Gastado o ✓, «−1», «Descontar
   ingredientes» al cocinar, por voz o por Google Home) se apunta cuánto
   y cuándo. Con eso se calcula a qué ritmo gastáis cada producto y se ve
   qué no se va a gastar antes de que caduque; el menú lo reparte con
   tiempo en vez de amontonarlo los últimos días.
   ===================================================================== */

const Consumo = {
  GUARDAR_DIAS: 120,   // lo que se apunta se guarda unos 4 meses
  MIRAR_DIAS: 90,      // el ritmo se calcula con los últimos 3 meses
  NO_CUENTA: new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'sin', 'en', 'y', 'al', 'a', 'para', 'por', 'un', 'una', 'unos', 'unas',
    'hacendado', 'deliplus', 'carrefour', 'dia', 'eroski', 'lidl', 'aldi', 'alcampo', 'consum', 'mercadona', 'pascual', 'kaiku', 'danone',
    'president', 'campofrio', 'elpozo', 'pescanova', 'findus', 'ybarra', 'carbonell', 'barilla', 'nestle', 'coren', 'central', 'lechera', 'asturiana',
    'marca', 'pack', 'bolsa', 'bandeja', 'paquete', 'tarrina', 'tarro', 'bote', 'brik', 'lata', 'envase']),
  // palabras que solo describen (para saber si un plato usa el producto, cuenta «pollo», no «fileteado»)
  DESCRIBE: new Set(['natural', 'troceado', 'troceada', 'cocido', 'cocida', 'rodaja', 'fileteado', 'fileteada', 'filete', 'entero', 'entera', 'semidesnatado',
    'semidesnatada', 'desnatado', 'desnatada', 'fresco', 'fresca', 'congelado', 'congelada', 'casero', 'casera', 'grande', 'pequeno', 'pequena', 'limpio', 'limpia',
    'cortado', 'cortada', 'picado', 'picada', 'rallado', 'rallada', 'loncha', 'taco', 'dado', 'pieza', 'lactosa', 'integral', 'extra', 'fino', 'fina', 'tierno', 'tierna']),

  // «Pechugas de pollo fileteadas Hacendado» y «Pechuga de pollo» son el mismo producto: «pechuga pollo»
  palabras(nombre) {
    const sing = (w) => (w.length > 4 && /(r|l|n|d|z|j|y)es$/.test(w) ? w.slice(0, -2) : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
    return norm(nombre).replace(/[^a-z0-9ñ ]+/g, ' ').split(/\s+/).filter((w) => w && !/^\d/.test(w) && !this.NO_CUENTA.has(w)).map(sing);
  },
  clave(nombre) { return this.palabras(nombre).slice(0, 2).join(' '); },

  // Apuntar lo gastado (q en la unidad base: g, ml, ud o «u:envases»…). Devuelve el id para poder deshacerlo.
  registrar(it, q, base) {
    q = Math.round(parseNum(q) * 100) / 100;
    if (!it || !(q > 0) || !base) return null;
    const k = this.clave(it.nombre);
    if (!k) return null;
    this.podar();
    return Shared.upsert('consumo', { id: uid(), k, n: it.nombre, q, u: base, f: todayStr() }).id;
  },
  // Se ha gastado todo lo que había de ese producto
  registrarTodo(it) {
    if (!it) return null;
    const b = toBase(it.cantidad, it.unidad, it.nombre);
    if (b && b.q > 0) return this.registrar(it, b.q, b.base);
    if (parseNum(it.piezas) > 0) return this.registrar(it, parseNum(it.piezas), 'u:pieza');
    return null;
  },
  deshacer(id) { if (id) Shared.remove('consumo', id); },
  // Lo muy antiguo se borra (en todos los móviles igual: también al juntar con el otro móvil)
  limite() { return addDays(todayStr(), -this.GUARDAR_DIAS); },
  podar() { const lim = this.limite(); Shared.data.consumo = (Shared.data.consumo || []).filter((e) => (e.f || '') >= lim); },

  // Cuánto se gasta al día de un producto. Hace falta haberlo gastado al menos 2 veces en los últimos 3 meses.
  ritmo(clave, base) {
    const hoy = todayStr(), desde = addDays(hoy, -this.MIRAR_DIAS);
    let ev = Shared.list('consumo').filter((e) => e.k === clave && e.u === base && e.f >= desde);
    if (ev.length < 2 && clave.includes(' ')) { // si no hay datos de ese producto exacto, de los parecidos («yogur natural» → «yogur…»)
      const p = clave.split(' ')[0];
      ev = Shared.list('consumo').filter((e) => e.k.split(' ')[0] === p && e.u === base && e.f >= desde);
    }
    if (ev.length < 2) return null;
    ev.sort((a, b) => a.f.localeCompare(b.f));
    const dias = Math.round((new Date(hoy + 'T12:00:00') - new Date(ev[0].f + 'T12:00:00')) / 864e5);
    // lo primero que se apuntó se fue gastando antes de empezar a contar: no entra en la cuenta
    const total = ev.slice(1).reduce((a, e) => a + e.q, 0);
    return { porDia: total / Math.max(7, dias), veces: ev.length, dias };
  },

  // ¿Lo que hay se gasta antes de que caduque, a vuestro ritmo?
  prevision(it) {
    if (!it?.caduca || it.lugar === 'congelador') return null;
    const d = daysLeft(it);
    const b = toBase(it.cantidad, it.unidad, it.nombre);
    if (!b || !(b.q > 0)) return null;
    const r = this.ritmo(this.clave(it.nombre), b.base);
    if (!r) return null;
    const dd = Math.max(0, d ?? 0);
    const gasto = r.porDia * dd, sobra = b.q - gasto;
    const umbral = { g: 100, ml: 150 }[b.base] ?? 1;
    return { b, dias: dd, porDia: r.porDia, gasto, sobra, enRiesgo: dd >= 1 && sobra > Math.max(b.q * 0.15, umbral), seAcabaEn: r.porDia > 0 ? b.q / r.porDia : null };
  },
  // Cuánto es una comida para la familia (para saber en cuántas comidas hay que gastar lo que sobra)
  porComida(base) {
    const rac = (typeof racionesCasa === 'function' && racionesCasa()) || 3;
    return ({ g: 125, ml: 200 }[base] ?? 1) * rac;
  },
  // Productos que no se gastarían a tiempo: en cuántas comidas usarlos y qué días (repartidos desde mañana)
  enRiesgo() {
    const hoy = todayStr(), out = [];
    for (const it of Shared.list('inventario')) {
      const p = this.prevision(it);
      if (!p?.enRiesgo) continue;
      const usos = Math.max(1, Math.min(4, p.dias, Math.ceil(p.sobra / this.porComida(p.b.base))));
      const fechas = [...new Set(Array.from({ length: usos }, (_, i) => addDays(hoy, 1 + Math.floor((i * p.dias) / usos))))];
      out.push({ it, ...p, usos, fechas, hasta: it.caduca });
    }
    return out.sort((a, b) => a.hasta.localeCompare(b.hasta));
  },

  // ¿Este plato usa el producto? Por el título o por lo que dice que usa del inventario
  usa(plato, it) {
    if (!plato?.titulo) return false;
    const clave = this.palabras(it.nombre).filter((w) => !this.DESCRIBE.has(w) && w.length >= 3);
    if (!clave.length) return false;
    const texto = new Set(this.palabras([plato.titulo, ...(Array.isArray(plato.usa) ? plato.usa : [])].join(' ')));
    return clave.some((w) => texto.has(w));
  },
  // Usos ya puestos en otros menús guardados (para no pedirlo dos veces: esta semana y la siguiente)
  usosPlaneados(r, salvoSemana) {
    let n = 0;
    for (const m of Shared.list('menus')) {
      if (m.semana === salvoSemana) continue;
      for (const d of m.dias || []) if (d.fecha >= todayStr() && d.fecha <= r.hasta) for (const k of ['comida', 'cena']) if (this.usa(d[k], r.it)) n++;
    }
    return n;
  },
  // Lo que se le dice a la IA al preparar el menú de una semana
  pendientes(semana) {
    const fin = addDays(semana, 6);
    return this.enRiesgo().map((r) => {
      const falta = Math.max(0, r.usos - this.usosPlaneados(r, semana));
      const fechas = r.fechas.filter((f) => f >= semana && f <= fin).slice(0, falta);
      return { ...r, falta, fechasSemana: fechas };
    }).filter((r) => r.falta > 0 && r.hasta >= semana && addDays(todayStr(), 1) <= fin && r.fechasSemana.length);
  },
  cantidadTexto(q, base) { const x = fromBase(q, base); return `${fmtNum(x.cantidad)} ${x.unidad === 'pieza' ? (x.cantidad === 1 ? 'pieza' : 'piezas') : x.unidad}`; },
  textoMenu(semana) {
    const xs = this.pendientes(semana);
    const regla = 'Lo que caduca pronto, úsalo desde los primeros días y repartido: el mismo producto como mucho en 2 comidas seguidas, y nunca amontonado en los días justo antes de que caduque.';
    if (!xs.length) return regla;
    return `Para que no se estropee nada (según el ritmo al que esta familia gasta cada producto):\n${xs.map((r) =>
      `- ${r.it.nombre} (${r.it.lugar}): hay ${this.cantidadTexto(r.b.q, r.b.base)} y caduca ${diaCorto(r.hasta)}. A su ritmo gastan más o menos ${this.cantidadTexto(r.porDia, r.b.base)} al día, así que sobrarían más o menos ${this.cantidadTexto(r.sobra, r.b.base)}: ponlo en ${r.fechasSemana.length === 1 ? '1 comida' : r.fechasSemana.length + ' comidas'} de esta semana repartidas, por ejemplo ${listaNombres(r.fechasSemana.map((f) => diaCorto(f)))}, y añádelo en "usa".`).join('\n')}\n${regla}`;
  },
  // Comprueba el menú que devuelve la IA: ¿usa a tiempo lo que sobraría y lo reparte?
  revisar(res, semana, desde = 0) {
    const xs = this.pendientes(semana), mal = [];
    if (!xs.length || !Array.isArray(res?.dias)) return mal;
    for (const r of xs) {
      const comidas = []; // en orden: comida y cena de cada día, desde hoy hasta que caduca
      res.dias.slice(0, 7).forEach((d, i) => {
        const f = addDays(semana, i);
        if (i < desde || f < todayStr() || f > r.hasta) return;
        for (const k of ['comida', 'cena']) comidas.push({ f, si: this.usa(d?.[k], r.it) });
      });
      if (!comidas.length) continue;
      const usos = comidas.filter((c) => c.si);
      const nombre = `«${r.it.nombre}»`;
      if (usos.length < r.fechasSemana.length) mal.push(`${nombre} se va a estropear: úsalo en ${r.fechasSemana.length === 1 ? '1 comida' : r.fechasSemana.length + ' comidas repartidas'} antes de que caduque (${diaCorto(r.hasta)}); ahora está en ${usos.length}`);
      let seguidas = 0, max = 0;
      for (const c of comidas) { seguidas = c.si ? seguidas + 1 : 0; max = Math.max(max, seguidas); }
      if (max > 2) mal.push(`${nombre} sale en ${max} comidas seguidas: repártelo en días distintos`);
      const dias = [...new Set(comidas.map((c) => c.f))];
      if (usos.length >= 2 && dias.length >= 4) {
        const ultimos = new Set(dias.slice(-2));
        if (usos.every((c) => ultimos.has(c.f))) mal.push(`${nombre} está todo amontonado justo antes de que caduque: empieza a usarlo en los primeros días`);
      }
    }
    return mal;
  },
  // Para las ideas de «¿Qué cocino para gastarlo?»
  resumenIA() {
    const xs = this.enRiesgo();
    return xs.length ? `Según el ritmo al que gastan cada cosa, no les daría tiempo a gastar antes de que caduque: ${xs.map((r) => `${r.it.nombre} (sobrarían más o menos ${this.cantidadTexto(r.sobra, r.b.base)} el ${diaCorto(r.hasta)})`).join('; ')}.` : '';
  },
  // Para la pantalla del menú
  lineaMenu() {
    const xs = this.enRiesgo();
    if (!xs.length) return '';
    return `<p class="small muted" style="margin:4px 0 0">🔮 Pensado para que no caduque: ${esc(listaNombres(xs.slice(0, 4).map((r) => `${r.it.nombre} (antes del ${diaCorto(r.hasta)})`)))}${xs.length > 4 ? '…' : ''}</p>`;
  },
  // Para la ficha de un producto del inventario
  fichaHTML(it) {
    const b = it && toBase(it.cantidad, it.unidad, it.nombre);
    const r = b && this.ritmo(this.clave(it.nombre), b.base);
    if (!r || !(r.porDia > 0)) return '<p class="small muted" style="margin:0">📈 Ritmo de consumo: todavía no hay datos. Se aprende cuando marcáis lo que gastáis (Gastado, −1, Descontar ingredientes o por voz).</p>';
    const p = this.prevision(it);
    const dura = b.q / r.porDia;
    return `<p class="small" style="margin:0">📈 A vuestro ritmo gastáis más o menos <b>${this.cantidadTexto(r.porDia, b.base)} al día</b>; lo que hay os duraría ${dura < 1.5 ? 'un día' : `unos ${Math.round(dura)} días`}.${p?.enRiesgo ? ` <b>No se gastaría antes de que caduque</b> (sobrarían más o menos ${this.cantidadTexto(p.sobra, b.base)}): el menú lo tendrá en cuenta.` : ''}</p>`;
  },
};

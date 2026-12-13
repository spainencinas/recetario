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
    ['📦', 'Inventario', ['He comprado un kilo de pollo y dos bolsas de espinacas', 'Se han acabado los huevos y he congelado el pan', 'He sacado del congelador media lubina y 4 croquetas']],
    ['📖', 'Recetas', ['Crea una receta de croquetas de jamón para 6 personas', a ? `A «${a}» ponle menos sal y 5 minutos más de cocción` : 'A las lentejas ponles menos sal y 5 minutos más']],
    ['🍳', 'Cocinar', [b ? `Quiero hacer «${b}» para 12` : 'Quiero hacer lentejas para 12', 'Pon un temporizador de 12 minutos para la pasta']],
    ['📅', 'Menú', ['El jueves cenamos pizza casera', 'Haz el menú de la semana que viene con más pescado']],
    ['🛒', 'Compra', ['Añade a la compra leche, pan y dos kilos de naranjas']],
    ['📅', 'Días sin cocinar', ['Los miércoles no da tiempo a cocinar: descongelamos un táper']],
    ['🎓', 'Enseñar a la IA', [`A ${Shared.list('familia')[1]?.nombre || 'Pablo'} no le gusta el pescado`, 'Los viernes cenamos pizza']],
    ['🧳', 'Quién come en casa', [`Esta semana ${Shared.list('familia')[0]?.nombre || 'Pablo'} está fuera`, 'Mañana los niños comen en casa de los abuelos']],
    ['🎉', 'Eventos', [a ? `Para Nochebuena somos 20 y haremos «${a}»` : 'Para Nochebuena somos 20']],
  ];
}

/* ---------- Un solo micrófono para toda la app ---------- */
// Desde cualquier pantalla abre el mismo asistente, que sabe dónde estabas
function contextoVoz() {
  const r = App.route, p = App.params || [], rec = (id) => id && Store.get(id);
  if (['receta', 'editar', 'historial', 'valorar', 'imprimir'].includes(r) && rec(p[0])) return { tipo: 'receta', id: p[0], titulo: rec(p[0]).titulo };
  if (r === 'cocina') { const s = Cook.sessions[Cook.active], x = s && rec(s.rid); return x ? { tipo: 'cocinando', id: x.id, titulo: x.titulo } : null; }
  if (r === 'inventario' || r === 'nevera') return { tipo: 'inventario' };
  if (r === 'compra') return { tipo: 'compra' };
  if (r === 'planes') return p[0] === 'familia' ? { tipo: 'familia' } : p[0] === 'eventos' ? null : { tipo: 'menu', semana: App.menuWeek || mondayOf(new Date()) };
  if (r === 'evento') { const e = Shared.get('eventos', p[0]); return e ? { tipo: 'evento', id: e.id, nombre: e.nombre } : null; }
  if (r === 'nueva') return { tipo: 'receta_nueva' };
  return null;
}
function ctxEtiqueta(c) {
  return { receta: `📖 Sobre «${c.titulo}»`, cocinando: `🍳 Cocinando «${c.titulo}»`, inventario: '📦 En el inventario', compra: '🛒 En la lista de la compra', menu: '📅 En el menú', familia: '👨‍👩‍👧 En la familia', evento: `🎉 Sobre «${c.nombre}»`, receta_nueva: '📖 Receta nueva' }[c.tipo] || '';
}
function ctxTexto(c) {
  if (!c) return '';
  switch (c.tipo) {
    case 'receta': return `está mirando la receta «${c.titulo}» (id ${c.id}). Si dice «esta receta», «ponle…», «quítale…», «para 6», «vamos a hacerla» o enseña un truco sin decir de qué receta, se refiere a ella.`;
    case 'cocinando': return `está cocinando «${c.titulo}» (id ${c.id}). Lo que diga de la receta, o un truco para la próxima vez, es sobre ella.`;
    case 'inventario': return 'está en el inventario: si cuenta lo que ha comprado, gastado, congelado o sacado del congelador, es un cambio del inventario.';
    case 'compra': return 'está en la lista de la compra: «añade…», «apunta…» o una lista de productos es para la lista de la compra.';
    case 'menu': return `está mirando el menú de la semana del ${c.semana}.`;
    case 'familia': return 'está en la familia: lo que cuente de gustos, alergias, lo que come cada uno o quién come en casa es para la familia.';
    case 'evento': return `está mirando el evento «${c.nombre}» (id ${c.id}).`;
    case 'receta_nueva': return 'quiere dictar una receta nueva: lo que cuente es la receta (usa "receta_nueva" con todo lo que ha dicho).';
    default: return '';
  }
}
const Fab = {
  el: null,
  init() {
    const b = document.createElement('button');
    b.id = 'fab-mic'; b.className = 'fab-mic'; b.setAttribute('aria-label', 'Hablar con el Recetario'); b.innerHTML = ICON.mic;
    b.onclick = () => VozPop.open(contextoVoz());
    document.body.appendChild(b);
    this.el = b;
  },
  update() {
    if (!this.el) this.init();
    this.el.hidden = App.route === 'voz' || App.route === 'unirse' || ModoNinos.activo(); // en la invitación aún no hace falta; los niños no lo tienen
    document.body.classList.toggle('has-sticky', !!document.querySelector('#view .actions-sticky'));
  },
};

/* ---------- Dictado: voz del móvil a texto, o grabación para la IA ---------- */
// En muchos Android el dictado no da trozos nuevos sino la frase entera cada vez («hemos», «hemos hecho»,
// «hemos hecho unos»…). Si se pegan todos sale «hemos hemos hecho hemos hecho unos…»: aquí cada trozo que
// repite el anterior y añade algo lo sustituye, y una repetición más corta se descarta.
const ES_ANDROID = /android/i.test(navigator.userAgent);
function juntarDictado(trozos, android = ES_ANDROID) {
  const NUM = { un: '1', uno: '1', una: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', siete: '7', ocho: '8', nueve: '9', diez: '10', once: '11', doce: '12', trece: '13', catorce: '14', quince: '15', dieciséis: '16', diecisiete: '17', dieciocho: '18', diecinueve: '19', veinte: '20', treinta: '30', cuarenta: '40', cincuenta: '50', cien: '100' };
  // para comparar: sin mayúsculas ni signos, y «quince» igual que «15» (el dictado a veces cambia la palabra por la cifra)
  const palabras = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean).map((w) => NUM[w] || w);
  const empieza = (a, b) => b.length <= a.length && b.every((w, i) => a[i] === w); // ¿a empieza por b?
  const out = [];
  for (const t0 of trozos) {
    const t = String(t0 || '').trim(), nw = palabras(t);
    if (!nw.length) continue;
    const prev = out.length ? palabras(out[out.length - 1]) : null;
    if (prev && empieza(nw, prev)) out[out.length - 1] = t;              // repite lo anterior y añade algo
    else if (prev && empieza(prev, nw)) continue;                         // repetición más corta: ya está
    // Android: repite lo anterior corrigiendo la última palabra («hemos echo» → «hemos hecho unos», «quince» → «15»)
    else if (android && prev && prev.length >= 2 && nw.length >= prev.length && empieza(nw, prev.slice(0, -1))) out[out.length - 1] = t;
    else out.push(t);
  }
  return out.join(' ');
}
function dictado(mic, hint, ta, onAudio) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, listening = false, base = '', recording = false;
  const idle = SR ? 'Toca para hablar' : 'Toca para grabar';
  hint.textContent = idle;
  const stopSR = () => { listening = false; mic.classList.remove('rec'); mic.innerHTML = ICON.mic; hint.textContent = 'Toca para seguir hablando'; try { rec && rec.stop(); } catch {} };
  const startSR = () => {
    // En Android el modo continuo repite trozos: allí se escucha frase a frase y al acabar cada una se vuelve a escuchar sola (onend)
    rec = new SR(); rec.lang = 'es-ES'; rec.continuous = !ES_ANDROID; rec.interimResults = true;
    base = ta.value ? ta.value.trim() + ' ' : '';
    rec.onresult = (e) => {
      const trozos = [];
      for (let k = 0; k < e.results.length; k++) trozos.push(e.results[k][0].transcript);
      ta.value = (base + juntarDictado(trozos)).trim();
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
    const hoy = new Date(), ctx = ctxTexto(input.ctx);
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
Costumbres de la casa: ${JSON.stringify(Shared.cfg().patrones || [])}.
Días sin cocinar: ${JSON.stringify(Shared.cfg().sinCocinar || [])}.
${ctx ? `Dónde está: ${ctx}` : ''}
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
- {"tipo": "dia_sin_cocinar", "dia": "lunes|martes|miércoles|jueves|viernes|sábado|domingo", "comidas": ["comida", "cena"], "plan": "qué se hace ese día", "quitar": false}: algún día de la semana no viene bien cocinar («los miércoles no da tiempo a cocinar, descongelamos un táper»). "quitar": true si dice que ese día ya se puede cocinar.
- {"tipo": "aprender", "persona": "id de la familia o null", "gusta": ["..."], "noGusta": ["..."], "alergias": ["..."], "come": 0.4 | 0.6 | 0.8 | 1 | 1.25 | 1.5 | null, "costumbre": "texto o null", "receta": "id del recetario o null", "nota": "texto o null"}: quiere enseñar a la IA algo para la próxima vez: gustos, alergias o lo que come alguien de la familia («a Pablo no le gusta el pescado», «Lucía es alérgica a los frutos secos», «Ana come poco»; "come": 0.4 muy poco, 0.6 poco, 0.8 algo menos que un adulto, 1 normal, 1.25 bastante, 1.5 mucho), una costumbre de la casa («los viernes cenamos pizza», «en verano no encendemos el horno») o un truco de una receta («las lentejas, con menos sal»: va en "nota" con su "receta"). Una acción por persona, costumbre o receta. Si pide cambiar la receta ya, no solo recordarlo, usa "receta_cambiar".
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
Object.assign(Gemini, {
  // Charla para conocer a la familia: una pregunta cada vez y lo que aprende de cada respuesta
  async charla(hist, audio) {
    const hoy = new Date();
    const fam = Shared.list('familia').map((p) => ({ id: p.id, nombre: p.nombre, edad: p.edad || null, gusta: p.gusta || '', noGusta: p.noGusta || '', alergias: p.alergias || '', come: p.come || null }));
    const prompt = `Eres el asistente de cocina de una familia en España y estás charlando con ellos para conocerlos mejor y acertar con los menús. Hoy es ${DIAS_ES[(hoy.getDay() + 6) % 7].toLowerCase()} ${todayStr()}.
Familia apuntada: ${JSON.stringify(fam)}.
Costumbres de la casa: ${JSON.stringify(Shared.cfg().patrones || [])}.
Días sin cocinar: ${JSON.stringify(Shared.cfg().sinCocinar || [])}.
Conversación hasta ahora (app = tú, yo = la familia): ${JSON.stringify(hist)}.
Cómo llevar la charla:
- Haz UNA pregunta cada vez, corta y natural, como en una conversación. Tutea y habla en castellano de España.
- Ve persona por persona: qué le gusta y después qué NO le gusta; si tiene alergias o algo que no puede comer; si come poco o mucho.
- Si cuenta que hacen varias comidas distintas a la vez (algo aparte para los niños, para alguien a dieta…), pregúntale por qué y, cuando lo explique, apréndelo como costumbre de la casa.
- Pregunta si hay días de la semana en los que no viene bien cocinar y qué hacen esos días (por ejemplo, descongelar un táper de comida casera).
- Pregunta también por costumbres (los viernes pizza, legumbre los lunes, en verano no se enciende el horno…).
- En "respuesta" reconoce en una frase corta lo que te ha contado, sin repetirlo todo. Al principio saluda y di en una frase para qué es la charla.
- No preguntes lo que ya sabes. Cuando tengas una idea buena de la familia (unas 8-12 preguntas) o te diga que ya está, despídete, pon "fin": true y "pregunta": null.
Devuelve SOLO JSON: {"dicho": "${audio ? 'lo que ha dicho en el audio' : ''}", "respuesta": "...", "pregunta": "... o null", "fin": false,
 "aprendido": [solo lo nuevo de su última respuesta, con estos formatos:
  {"tipo": "aprender", "persona": "id de la familia o null", "gusta": [], "noGusta": [], "alergias": [], "come": 0.4 | 0.6 | 0.8 | 1 | 1.25 | 1.5 | null, "costumbre": "texto o null", "receta": null, "nota": null},
  {"tipo": "dia_sin_cocinar", "dia": "lunes|martes|miércoles|jueves|viernes|sábado|domingo", "comidas": ["comida", "cena"], "plan": "qué se hace ese día"}]}
Si habla de alguien que no está en la familia apuntada, apúntalo como costumbre (por ejemplo «La abuela come con nosotros los domingos»).`;
    const parts = [{ text: prompt + (audio ? '\n\nSu última respuesta está en el audio adjunto: escúchala entera y ponla en "dicho".' : '') }];
    if (audio) parts.push({ inline_data: { mime_type: audio.mime, data: audio.b64 } });
    return this.call(parts, { timeout: 45000 });
  },
});
Object.assign(RUNNERS, {
  asistente: (i) => Gemini.asistente({ texto: i.texto, ctx: i.ctx }),
  asistente_voz: (i) => Gemini.asistente({ b64: i.b64, mime: i.mime, ctx: i.ctx }),
});
{
  const abrir = (j) => { ls.set('voz_res', { id: j.id, texto: j.input.texto || j.result?.dicho || '', res: j.result }); Jobs.remove(j.id); VozPop.resultado(); };
  Object.assign(JOB_OPENERS, { asistente: abrir, asistente_voz: abrir });
}

function nivelActual() { return Shared.get('menus', 'm' + mondayOf(new Date()))?.nivel ?? Shared.data.salud.nivel ?? 3; }

/* ---------- La app habla ---------- */
const Habla = {
  voz: null,
  on() { return ls.get('voz_habla', true) !== false; },
  set(v) { ls.set('voz_habla', !!v); if (!v) this.callar(); },
  elegir() { const vs = window.speechSynthesis?.getVoices?.() || []; this.voz = vs.find((x) => /^es[-_]ES/i.test(x.lang)) || vs.find((x) => /^es/i.test(x.lang)) || null; },
  decir(texto, fin) {
    const t = String(texto || '').replace(/[«»"*_#]/g, '').trim();
    let acabado = false;
    const acaba = () => { if (acabado) return; acabado = true; fin?.(); };
    if (!this.on() || !window.speechSynthesis || !window.SpeechSynthesisUtterance || !t) { acaba(); return; }
    try {
      speechSynthesis.cancel();
      if (!this.voz) this.elegir();
      const u = new SpeechSynthesisUtterance(t);
      u.lang = 'es-ES'; if (this.voz) u.voice = this.voz;
      u.onend = acaba; u.onerror = acaba;
      speechSynthesis.speak(u);
      setTimeout(acaba, 2500 + t.length * 90); // por si el navegador no avisa al terminar
    } catch { acaba(); }
  },
  callar() { try { window.speechSynthesis?.cancel(); } catch {} },
};
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => Habla.elegir();

/* ---------- El asistente: una ventana encima de cualquier pantalla ---------- */
const TEMAS = { inventario: '📦 Inventario', receta_nueva: '📖 Recetas', receta_cambiar: '📖 Recetas', receta_abrir: '🍳 Cocinar', menu_plato: '📅 Menú', menu_generar: '📅 Menú', menu_salud: '📅 Menú',
  ausencia: '🧳 Quién come en casa', compra: '🛒 Compra', temporizador: '⏱ Temporizador', evento: '🎉 Eventos', aprender: '🎓 Lo que sé de vosotros', dia_sin_cocinar: '📅 Días sin cocinar', respuesta: '💬 Pregunta' };
const VozPop = {
  el: null, body: null, d: null, ctx: null,
  abierto() { return !!this.el; },
  open(ctx = null, { modo = 'escuchar', prefill = '' } = {}) {
    this.ctx = ctx;
    if (!this.el) {
      const el = document.createElement('div');
      el.className = 'vozpop';
      el.innerHTML = `<div class="vozpop-card" role="dialog" aria-modal="true" aria-labelledby="vp-tit">
        <div class="vozpop-head"><b class="grow" id="vp-tit"></b><button class="icon-btn" id="vp-habla"></button><button class="icon-btn" id="vp-x" aria-label="Cerrar">${ICON.x}</button></div>
        <div id="vp-body"></div></div>`;
      document.body.appendChild(el);
      el.onclick = (e) => { if (e.target === el) this.close(); };
      $('#vp-x', el).onclick = () => this.close();
      $('#vp-habla', el).onclick = () => { Habla.set(!Habla.on()); this.pintaHabla(); };
      this.el = el; this.body = $('#vp-body', el);
      document.body.classList.add('vozpop-on');
      this.pintaHabla();
    }
    if (modo === 'resultado') this.resultado();
    else if (modo === 'charla') this.charla();
    else this.escuchar(prefill);
  },
  pintaHabla() {
    const b = this.el && $('#vp-habla', this.el); if (!b) return;
    const on = Habla.on();
    b.textContent = on ? '🔈' : '🔇';
    b.setAttribute('aria-label', on ? 'Silenciar la voz de la app' : 'Que la app hable'); b.title = b.getAttribute('aria-label');
  },
  titulo(t) { if (this.el) $('#vp-tit', this.el).textContent = t; },
  parar() { try { this.d?.stop(); } catch {} this.d = null; Habla.callar(); },
  close() {
    if (!this.el) return;
    this.parar();
    this.el.remove(); this.el = null; this.body = null; this.ctx = null;
    document.body.classList.remove('vozpop-on');
  },
  // 1) escuchar lo que quieres
  escuchar(prefill = '') {
    this.parar();
    this.titulo('¿Qué quieres hacer?');
    const v = this.body, ctx = this.ctx;
    if (Jobs.list.some((j) => j.tipo.startsWith('asistente') && j.estado === 'trabajando')) {
      v.innerHTML = '<div class="center" style="padding:30px 10px"><div class="spinner"></div><p>Sigo pensando lo de antes…</p><p class="small muted">Te aviso al terminar.</p></div>';
      return;
    }
    v.innerHTML = `${ctx ? `<div class="ctx-chip"><span>${esc(ctxEtiqueta(ctx))}</span><button class="icon-btn" id="ctx-x" aria-label="Hablar de otra cosa">${ICON.x}</button></div>` : ''}
      <div class="center stack vp-escucha">
        ${ctx?.tipo === 'receta_nueva' ? '<p class="small" style="margin:0">Cuéntame la receta como se la explicarías a alguien: qué echas, cuánto, a qué fuego y cuánto tiempo.</p>' : ''}
        <button class="rec-btn" id="mic" aria-label="Hablar">${ICON.mic}</button>
        <p class="muted small" id="hint" style="margin-top:0"></p>
        <textarea id="txt" placeholder="…o escríbelo aquí" style="min-height:84px;text-align:left"></textarea>
        <button class="btn btn-big" id="go">Hacerlo</button>
        ${ctx?.tipo === 'receta_nueva' ? '<label class="btn ghost small">o sube un audio con la receta<input type="file" accept="audio/*" hidden id="audio"></label>' : ''}
        ${!Gemini.key() ? '<p class="muted small">Necesita la clave de Gemini (<a href="#/ajustes">Ajustes</a>).</p>' : ''}
        <button class="btn secondary small" id="charla">💬 Charlar para que os conozca mejor</button>
      </div>
      <details class="vp-ej"><summary class="small">Qué le puedes pedir</summary>
        <div class="voz-ej">${vozEjemplos().map(([ico, t, fr]) => `<div class="card"><b>${ico} ${esc(t)}</b>${fr.map((f) => `<button class="ej" data-ej="${esc(f)}">${esc(f)}</button>`).join('')}</div>`).join('')}</div>
        <p class="muted small center">Puedes pedir varias cosas a la vez. Antes de hacer nada te enseño lo que he entendido.</p></details>`;
    const ta = $('#txt', v);
    if (prefill) ta.value = prefill;
    const d = dictado($('#mic', v), $('#hint', v), ta, async (blob) => {
      if (!Gemini.key()) { location.hash = '#/ajustes'; return; }
      let b64, mime = 'audio/wav';
      try { b64 = await blobToWavBase64(blob); } catch { b64 = await blobToBase64(blob); mime = (blob.type || 'audio/webm').split(';')[0]; }
      this.trabajar('asistente_voz', 'Lo que has pedido por voz', { b64, mime, ctx: this.ctx }, 'Escuchando lo que quieres…');
    });
    this.d = d;
    $('#ctx-x', v) && ($('#ctx-x', v).onclick = () => { this.ctx = null; $('.ctx-chip', v).remove(); });
    $('#audio', v) && ($('#audio', v).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      if (!Gemini.key()) { location.hash = '#/ajustes'; return; }
      d.stop();
      let b64, mime = 'audio/wav';
      try { b64 = await blobToWavBase64(f); } catch { b64 = await blobToBase64(f); mime = (f.type || 'audio/mp3').split(';')[0]; }
      if (b64.length > 19e6) { toast('El audio es demasiado largo. Graba en varios trozos de menos de 8 minutos.', null, 6000); return; }
      this.trabajar('voz', 'Receta por voz', { b64, mime }, 'Escuchando el audio y escribiendo la receta…');
    });
    $('#charla', v).onclick = () => this.charla();
    $$('[data-ej]', v).forEach((b) => b.onclick = () => { d.stop(); ta.value = b.dataset.ej; ta.focus(); });
    $('#go', v).onclick = () => {
      d.stop();
      const t = ta.value.trim();
      if (!t) { toast('Dime o escribe qué quieres hacer'); return; }
      if (!Gemini.key()) { location.hash = '#/ajustes'; return; }
      this.trabajar('asistente', 'Por voz: ' + (t.length > 40 ? t.slice(0, 40) + '…' : t), { texto: t, ctx: this.ctx }, 'Pensando cómo hacerlo…');
    };
    if (d.SR && Gemini.key() && !prefill) setTimeout(() => { if (this.body === v && document.body.contains(ta)) d.start(); }, 300); // empieza a escuchar directamente
  },
  // 2) la IA trabaja (si cierras la ventana sigue y avisa al terminar)
  trabajar(tipo, label, input, msg) {
    this.parar();
    const v = this.body;
    const { job, done } = Jobs.start(tipo, label, { ...input });
    Jobs.watching = job.id;
    const t0 = Date.now();
    v.innerHTML = `<div class="center" id="wk-${job.id}" style="padding:26px 10px"><div class="spinner"></div><p>${esc(msg)}</p>
      <p class="muted small"><span id="wk-t">0</span> s</p><p class="small muted">Puedes cerrar esta ventana: seguiré trabajando y te aviso al terminar.</p>
      <button class="btn secondary small" id="wk-x">Cancelar</button></div>`;
    $('#wk-x', v).onclick = () => { Jobs.cancel(job); this.escuchar(input.texto || ''); };
    const iv = setInterval(() => { const el = $('#wk-t', v); if (!el || !document.body.contains(el)) return clearInterval(iv); el.textContent = Math.round((Date.now() - t0) / 1000); }, 1000);
    done.then((j) => {
      if (Jobs.watching === j.id) Jobs.watching = null;
      if (!document.getElementById('wk-' + j.id)) return; // se cerró la ventana: ya se avisó
      if (j.estado === 'hecho') Jobs.open(j);
      else if (j.estado === 'error') {
        v.innerHTML = `<div class="stack"><b>No se ha podido</b><p class="muted" style="margin:0">${esc(j.error)}</p><div class="row"><button class="btn" id="retry">Volver a intentar</button><button class="btn secondary" id="back">Volver</button></div></div>`;
        $('#back', v).onclick = () => this.escuchar(input.texto || '');
        $('#retry', v).onclick = () => { Jobs.remove(j.id); this.trabajar(tipo, label, input, msg); };
      }
    });
  },
  // 3) lo que ha entendido, para revisarlo y hacerlo
  resultado() {
    if (!this.el) { this.open(null, { modo: 'resultado' }); return; }
    this.parar();
    vozResultado(this.body);
  },
  // 4) charla para conocer a la familia
  charla() {
    this.parar();
    this.titulo('💬 Para conoceros mejor');
    const v = this.body;
    if (!Gemini.key()) { v.innerHTML = '<p>Para charlar hace falta la clave de Gemini (<a href="#/ajustes">Ajustes</a>).</p>'; return; }
    const hist = [], aprendido = [];
    v.innerHTML = `<div class="chat" id="chat"></div>
      <div class="chat-in">
        <div class="row"><button class="rec-btn mini" id="mic" aria-label="Hablar">${ICON.mic}</button><textarea id="txt" rows="2" placeholder="Contesta hablando o escribe aquí"></textarea></div>
        <p class="muted small" id="hint" style="margin:4px 0"></p>
        <div class="row"><button class="btn grow" id="env">Contestar</button><button class="btn secondary" id="fin">Ya está</button></div>
      </div>`;
    const chat = $('#chat', v), ta = $('#txt', v), env = $('#env', v);
    const vivo = () => this.body === v && document.body.contains(v);
    const burbuja = (quien, texto) => { const b = document.createElement('div'); b.className = 'msg ' + quien; b.textContent = texto; chat.appendChild(b); b.scrollIntoView({ block: 'end' }); return b; };
    let ocupado = false;
    const d = dictado($('#mic', v), $('#hint', v), ta, async (blob) => {
      let b64, mime = 'audio/wav';
      try { b64 = await blobToWavBase64(blob); } catch { b64 = await blobToBase64(blob); mime = (blob.type || 'audio/webm').split(';')[0]; }
      turno('', { b64, mime });
    });
    this.d = d;
    const habla = (texto) => { burbuja('app', texto); hist.push({ quien: 'app', texto }); Habla.decir(texto, () => { if (vivo() && d.SR && !ocupado) d.start(); }); };
    const terminar = () => {
      if (!vivo()) return;
      this.parar();
      if (!aprendido.length) {
        v.innerHTML = '<div class="stack"><p style="margin:0">No he apuntado nada nuevo. Cuando quieras seguimos.</p><button class="btn" id="cerrar">Cerrar</button></div>';
        $('#cerrar', v).onclick = () => this.close();
        return;
      }
      ls.set('voz_res', { id: 'charla-' + uid(), texto: '', titulo: 'Lo que he aprendido', res: { resumen: 'Esto es lo que he aprendido de la charla. Quita lo que no quieras guardar.', acciones: aprendido } });
      this.resultado();
    };
    const turno = async (texto, audio) => {
      if (ocupado) return;
      ocupado = true; d.stop(); Habla.callar(); env.disabled = true;
      const mio = texto ? burbuja('yo', texto) : burbuja('yo', '🎤 …');
      if (texto) hist.push({ quien: 'yo', texto });
      ta.value = '';
      const pensando = burbuja('app pensando', '…');
      try {
        const r = await Gemini.charla(hist, audio);
        if (!vivo()) return;
        pensando.remove();
        if (audio) { const t = String(r.dicho || '').trim() || '(no he entendido el audio)'; mio.textContent = t; hist.push({ quien: 'yo', texto: t }); }
        for (const a of Array.isArray(r.aprendido) ? r.aprendido : []) { const n = vozNorm(a); if (n && !n.err) aprendido.push(a); }
        ocupado = false; env.disabled = false;
        const sig = [r.respuesta, r.pregunta].filter(Boolean).join(' ');
        if (r.fin || !r.pregunta) {
          if (sig) { burbuja('app', sig); hist.push({ quien: 'app', texto: sig }); }
          Habla.decir(sig, () => setTimeout(terminar, Habla.on() ? 0 : 1500));
        } else habla(sig);
      } catch (e) {
        if (!vivo()) return;
        pensando.textContent = 'No he podido contestar: ' + e.message; pensando.classList.add('error');
        ocupado = false; env.disabled = false;
      }
    };
    env.onclick = () => { const t = ta.value.trim(); if (!t) { toast('Contesta hablando o escribiendo'); return; } turno(t); };
    $('#fin', v).onclick = terminar;
    (async () => { // la primera pregunta
      ocupado = true;
      const p = burbuja('app pensando', '…');
      try {
        const r = await Gemini.charla([], null);
        if (!vivo()) return;
        p.remove(); ocupado = false;
        habla([r.respuesta, r.pregunta].filter(Boolean).join(' ') || 'Quiero conoceros mejor para acertar con los menús. ¿Qué es lo que más os gusta comer en casa?');
      } catch (e) { if (!vivo()) return; p.textContent = 'No he podido empezar: ' + e.message; p.classList.add('error'); ocupado = false; }
    })();
  },
};
window.addEventListener('hashchange', () => VozPop.close());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && VozPop.abierto() && !document.querySelector('.sheet')) VozPop.close(); });

// Enlaces antiguos a #/voz: la ventana se abre encima de la pantalla de inicio
function viewVoice(v, [mode]) {
  history.replaceState(null, '', '#/');
  v.innerHTML = '';
  const ctx = App.vozCtx || null;
  App.vozCtx = null;
  setTimeout(() => { App.render(); VozPop.open(ctx, { modo: mode === 'resultado' ? 'resultado' : 'escuchar' }); }, 0);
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
    case 'dia_sin_cocinar': {
      let dn = norm(a.dia || '').trim();
      if (dn === 'sabados') dn = 'sabado'; if (dn === 'domingos') dn = 'domingo';
      const idx = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'].indexOf(dn);
      if (idx < 0) return null;
      o.dia = DIAS_ES[idx].toLowerCase();
      const cs = (Array.isArray(a.comidas) ? a.comidas : [a.comidas]).map((x) => (/cena/i.test(x || '') ? 'cena' : /comida|almuerzo/i.test(x || '') ? 'comida' : null)).filter(Boolean);
      o.comidas = cs.length ? [...new Set(cs)].sort() : ['cena', 'comida'];
      o.plan = String(a.plan || '').trim() || 'descongelar un táper de comida casera';
      o.quitar = a.quitar === true || a.quitar === 'true';
      return o;
    }
    case 'aprender': {
      const lista = (x) => (Array.isArray(x) ? x : x ? [x] : []).map((y) => String(y || '').trim()).filter(Boolean);
      o.gusta = lista(a.gusta); o.noGusta = lista(a.noGusta); o.alergias = lista(a.alergias);
      o.come = [0.4, 0.6, 0.8, 1, 1.25, 1.5].includes(+a.come) ? +a.come : null;
      o.p = a.persona ? Shared.list('familia').find((p) => p.id === a.persona || norm(p.nombre) === norm(a.persona)) || null : null;
      o.costumbre = String(a.costumbre || '').trim();
      o.r = a.receta ? Store.get(a.receta) || null : null;
      o.nota = String(a.nota || '').trim();
      if (o.nota && !o.r) { o.costumbre = o.costumbre || o.nota; o.nota = ''; } // un truco sin receta concreta: costumbre de la casa
      const dePersona = o.gusta.length || o.noGusta.length || o.alergias.length || o.come;
      if (!dePersona && !o.costumbre && !o.nota) return null;
      if (dePersona && !o.p) o.err = Shared.list('familia').length ? 'No sé de quién hablas: revisa los nombres en Planes → Familia.' : 'Primero apunta a la familia en Planes → Familia.';
      return o;
    }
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
    case 'dia_sin_cocinar': {
      const que = a.comidas.length === 2 ? '' : a.comidas[0] === 'cena' ? ' (la cena)' : ' (la comida)';
      h = head('📅', a.quitar ? `Los ${diaPlural(a.dia)} ya se puede cocinar` : `Los ${diaPlural(a.dia)} no se cocina${que}`);
      if (!a.quitar) body = `<p class="small" style="margin:0">${esc(cap(a.plan))}.</p><p class="muted small" style="margin:6px 0 0">En el menú pondré esos días un táper del congelador y te avisaré la noche antes para sacarlo.</p>`;
      break;
    }
    case 'aprender': {
      h = head('🎓', 'Aprendo para la próxima vez');
      if (a.err) break;
      const li = [];
      if (a.p) {
        if (a.gusta.length) li.push(`A ${a.p.nombre} le gusta: ${a.gusta.join(', ')}`);
        if (a.noGusta.length) li.push(`A ${a.p.nombre} no le gusta: ${a.noGusta.join(', ')}`);
        if (a.alergias.length) li.push(`${a.p.nombre} tiene alergia o intolerancia a: ${a.alergias.join(', ')}`);
        if (a.come) li.push(`${a.p.nombre} come ${COME_TXT[String(a.come)] || 'normal'}`);
      }
      if (a.costumbre) li.push(`Costumbre de la casa: ${a.costumbre}`);
      if (a.nota && a.r) li.push(`«${a.r.titulo}»: ${a.nota}`);
      body = `<ul class="small" style="margin:0;padding-left:18px">${li.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><p class="muted small" style="margin:6px 0 0">Lo tendré en cuenta en los menús, las ideas y las recetas.</p>`;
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

function vozResultado(v) {
  const st = ls.get('voz_res');
  if (!st) { VozPop.escuchar(); return; }
  VozPop.titulo(st.titulo || 'Lo que he entendido');
  const res = st.res || {};
  const acts = (Array.isArray(res.acciones) ? res.acciones : []).map(vozNorm).filter(Boolean);
  const hacer = acts.filter((a) => a.tipo !== 'respuesta');
  const dicho = st.texto || res.dicho || '';
  const temas = [...new Set(acts.map((a) => TEMAS[a.tipo]).filter(Boolean))];
  v.innerHTML = `${dicho ? `<div class="card"><div class="muted small">Has dicho</div><p style="margin:4px 0 0">«${esc(dicho)}»</p>${res.resumen && hacer.length ? `<p class="small" style="margin:8px 0 0">💡 ${esc(res.resumen)}</p>` : ''}</div>` : res.resumen ? `<p class="small" style="margin:0 0 8px">💡 ${esc(res.resumen)}</p>` : ''}
    ${temas.length ? `<div class="tema small">🧭 Tema: <b>${esc(temas.join(' · '))}</b></div>` : ''}
    ${acts.map(vozCard).join('')}
    ${!acts.length ? '<div class="card accion"><p style="margin:0">No he entendido qué quieres hacer. Prueba a decirlo de otra forma.</p></div>' : ''}
    <div class="row" style="margin-top:14px"><button class="btn secondary" id="fix">✏️ Corregir</button>${hacer.length ? '<button class="btn grow btn-big" id="ok">Hacerlo</button>' : '<button class="btn grow" id="again">🎤 Volver a hablar</button>'}</div>`;
  $('#again', v) && ($('#again', v).onclick = () => VozPop.escuchar());
  const resp = acts.filter((a) => a.tipo === 'respuesta').map((a) => a.texto).join(' ');
  Habla.decir(hacer.length ? `${res.resumen || 'Esto es lo que he entendido'}${resp ? '. ' + resp : ''}. ¿Lo hago?` : resp || 'No he entendido qué quieres hacer. Prueba a decirlo de otra forma.');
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
  $('#fix', v).onclick = () => VozPop.escuchar(dicho);
  $$('[data-on]', v).forEach((c) => c.onchange = () => c.closest('.accion').classList.toggle('off', !c.checked));
  const ok = $('#ok', v);
  if (!ok) return;
  ok.onclick = async () => {
    const on = (n) => $(`[data-on="${n}"]`, v)?.checked;
    const sel = acts.map((a, n) => [a, n]).filter(([a, n]) => a.tipo !== 'respuesta' && on(n));
    if (!sel.length) { toast('Marca lo que quieres que haga'); return; }
    ok.disabled = true; ok.textContent = 'Haciéndolo…'; Habla.callar();
    const hechos = [], fallos = [], links = new Map();
    let nav = null, nuevas = [];
    for (const [a, n] of sel) {
      try {
        switch (a.tipo) {
          case 'inventario': {
            leerCantidades(v, a.cambios, (k) => `${n}:${k}`);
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
          case 'dia_sin_cocinar': {
            const xs = (Shared.cfg().sinCocinar || []).filter((x) => x.dia !== a.dia);
            if (!a.quitar) xs.push({ dia: a.dia, comidas: a.comidas, plan: a.plan });
            Shared.setCfg({ sinCocinar: xs });
            hechos.push(a.quitar ? `📅 Los ${diaPlural(a.dia)} ya se puede cocinar` : `📅 Apuntado: los ${diaPlural(a.dia)} no se cocina (${a.plan})`);
            break;
          }
          case 'aprender': {
            const suma = (txt, xs) => { const cur = String(txt || '').split(/\s*,\s*/).filter(Boolean); xs.forEach((x) => { if (!cur.some((y) => norm(y) === norm(x))) cur.push(x); }); return cur.join(', '); };
            const hecho = [];
            const p = a.p && Shared.get('familia', a.p.id);
            if (p) {
              if (a.gusta.length) p.gusta = suma(p.gusta, a.gusta);
              if (a.noGusta.length) p.noGusta = suma(p.noGusta, a.noGusta);
              if (a.alergias.length) p.alergias = suma(p.alergias, a.alergias);
              if (a.come) p.come = String(a.come);
              Shared.upsert('familia', p); hecho.push(p.nombre); links.set('#/planes/familia', 'Ver la familia');
            }
            if (a.costumbre) {
              const pat = Shared.cfg().patrones || [];
              if (!pat.some((x) => norm(x) === norm(a.costumbre))) Shared.setCfg({ patrones: [...pat, a.costumbre] });
              hecho.push('costumbres de la casa');
            }
            if (a.nota && a.r) {
              const r = Store.get(a.r.id);
              if (r) { r.notas = (r.notas ? r.notas.trim() + '\n' : '') + '• ' + a.nota; await Store.save(r, { version: false }); hecho.push(`«${r.titulo}»`); links.set('#/receta/' + r.id, 'Ver la receta'); }
            }
            if (hecho.length) hechos.push(`🎓 Aprendido (${hecho.join(', ')})`);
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
      VozPop.trabajar('texto', 'Receta por voz', { texto: nuevas[0].texto }, 'Escribiendo la receta…');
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
      <div class="row"><button class="btn grow" id="again">🎤 Pedir otra cosa</button><button class="btn secondary" id="cerrar">Cerrar</button></div></div>`;
    $('#again', v).onclick = () => VozPop.escuchar();
    $('#cerrar', v).onclick = () => VozPop.close();
    VozPop.titulo(fallos.length && !hechos.length ? 'No se ha podido' : '✓ Hecho');
    Habla.decir(hechos.length ? `Hecho. ${hechos.map((x) => x.replace(/^\W+/, '')).join('. ')}` : 'No se ha podido hacer.');
    App.render(true); // la pantalla de detrás se actualiza
  };
}

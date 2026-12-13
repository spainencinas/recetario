'use strict';
/* =====================================================================
   Recetario — Invitar a la familia:
   un enlace (o un QR) que en otro móvil abre la app, la conecta sola al
   recetario compartido de OneDrive (y, si quieres, le pone la clave de
   la IA) y ofrece instalarla. Solo hace falta entrar con Microsoft.
   ===================================================================== */

const Invitar = {
  conectando: false,
  // La invitación va en el propio enlace: base64url de { l: enlace de la carpeta, k: clave de la IA }
  codificar(o) { return btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); },
  leer(c) {
    try {
      const s = String(c || '').trim().replace(/^[\s\S]*#\/unirse\//, '').replace(/[?#\s][\s\S]*$/, '').replace(/-/g, '+').replace(/_/g, '/');
      if (!s) return null;
      const o = JSON.parse(decodeURIComponent(escape(atob(s + '==='.slice((s.length + 3) % 4)))));
      return o && typeof o.l === 'string' && /^https:\/\//.test(o.l) ? o : null;
    } catch { return null; }
  },
  url(o) { return `${BASE_URL}#/unirse/${this.codificar(o)}`; },
  async enlaceCarpeta() {
    const f = Folder.get();
    if (!Auth.connected() || !f) throw new Error('Primero conecta OneDrive en este móvil (Ajustes → Opciones avanzadas).');
    if (f.link) return f.link;
    if (f.own) return Folder.shareLink();
    throw new Error('No encuentro el enlace de la carpeta compartida.');
  },
  cargarQR() {
    if (window.qrcode) return Promise.resolve();
    return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = 'qrcode.js'; s.onload = ok; s.onerror = () => ko(new Error('Sin QR')); document.head.appendChild(s); });
  },
};

/* ---------- Instalar la app ---------- */
// Chrome avisa de que la app se puede instalar: se guarda el aviso para los botones «Instalar»
// (sin preventDefault, para que Chrome siga ofreciendo también su propio aviso)
const pantallaConInstalar = () => ['unirse', 'ajustes'].includes(App.route);
window.addEventListener('beforeinstallprompt', (e) => { App.instalar = e; if (pantallaConInstalar()) App.refresh(); });
window.addEventListener('appinstalled', () => { App.instalar = null; toast('📲 Recetario instalado: ya lo tienes en la pantalla de inicio', null, 6000); if (pantallaConInstalar()) App.refresh(); });
const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
async function instalarApp() {
  const e = App.instalar; if (!e) return;
  App.instalar = null;
  e.prompt();
  try { await e.userChoice; } catch {}
  App.render(true);
}

/* ---------- Invitar (desde Ajustes) ---------- */
async function invitarSheet() {
  let link;
  try { toast('Preparando la invitación…', null, 0); link = await Invitar.enlaceCarpeta(); $('#toast').hidden = true; }
  catch (e) { e.needLogin ? Auth.login() : toast(e.message, null, 7000); return; }
  const key = Gemini.key();
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card stack invitar">
    <h3 style="margin:0">👩‍❤️‍👨 Invitar a alguien de la familia</h3>
    <p class="small" style="margin:0">Que abra este enlace en su móvil: se conecta sola a vuestras recetas, inventario, menús y lista de la compra, y le ofrece instalar la app. Solo tendrá que entrar con una cuenta de Microsoft (la suya o la tuya).</p>
    ${key ? '<label class="row small inv-key"><input type="checkbox" id="ik" checked> <span>Incluir la clave de la IA (para el micrófono, los menús y los tickets)</span></label>' : ''}
    <div class="qr" id="iqr"></div>
    <p class="muted small center" style="margin:0">Con los dos móviles juntos: que lo escanee con la cámara.</p>
    <div class="row"><button class="btn grow" id="isend">📤 Enviar por WhatsApp…</button><button class="btn secondary" id="icopy">Copiar</button></div>
    <p class="muted small" style="margin:0">Quien tenga el enlace puede ver y cambiar el recetario${key ? ' y usar tu clave de la IA' : ''}: mándalo solo a tu familia.</p>
    <button class="linkbtn" id="inino">👧 ¿Es para uno de los niños? Mejor su invitación en modo niños</button>
    <button class="btn secondary" id="ix">Cerrar</button></div>`;
  document.body.appendChild(box);
  const url = () => Invitar.url({ l: link, ...(key && $('#ik', box)?.checked ? { k: key } : {}) });
  const pintaQR = async () => {
    try { await Invitar.cargarQR(); const q = qrcode(0, 'M'); q.addData(url()); q.make(); $('#iqr', box).innerHTML = q.createSvgTag({ cellSize: 4, margin: 16, scalable: true, alt: 'Código QR de la invitación' }); }
    catch { $('#iqr', box).innerHTML = ''; }
  };
  if ($('#ik', box)) $('#ik', box).onchange = pintaQR;
  pintaQR();
  $('#isend', box).onclick = async () => {
    const u = url(), text = 'Te invito al Recetario de casa: abre este enlace en tu móvil y se conecta solo a nuestras recetas, inventario y menús.';
    if (navigator.share) { try { await navigator.share({ title: 'Recetario de casa', text, url: u }); } catch {} }
    else window.open('https://wa.me/?text=' + encodeURIComponent(text + ' ' + u), '_blank');
  };
  $('#icopy', box).onclick = async () => { try { await navigator.clipboard.writeText(url()); toast('Enlace copiado'); } catch { toast('No se ha podido copiar'); } };
  $('#ix', box).onclick = () => box.remove();
  $('#inino', box).onclick = () => { box.remove(); invitarNinoSheet(); };
  box.onclick = (e) => { if (e.target === box) box.remove(); };
}

/* ---------- Pegar una invitación (móvil aún sin conectar; en iPhone, dentro de la app instalada) ---------- */
function irAInvitacion(texto) {
  const inv = Invitar.leer(texto);
  if (!inv) return false;
  location.hash = '#/unirse/' + Invitar.codificar(inv);
  return true;
}
async function pegarInvitacion() {
  let t = '';
  try { t = await navigator.clipboard.readText(); } catch {}
  if (irAInvitacion(t)) return;
  // Sin permiso para leer el portapapeles (o no había nada): se pega a mano
  const box = document.createElement('div');
  box.className = 'sheet';
  box.innerHTML = `<div class="sheet-card stack">
    <h3 style="margin:0">📋 Pegar la invitación</h3>
    <p class="small" style="margin:0">Mantén pulsado el recuadro, toca <b>Pegar</b> y después <b>Usar</b>.</p>
    <textarea id="pinv" rows="3" placeholder="https://…#/unirse/…"></textarea>
    <div class="row"><button class="btn grow" id="pok">Usar la invitación</button><button class="btn secondary" id="px">Cancelar</button></div></div>`;
  document.body.appendChild(box);
  $('#pok', box).onclick = () => { if (irAInvitacion($('#pinv', box).value)) box.remove(); else toast('Eso no parece una invitación del Recetario', null, 5000); };
  $('#px', box).onclick = () => box.remove();
  box.onclick = (e) => { if (e.target === box) box.remove(); };
  setTimeout(() => $('#pinv', box)?.focus(), 50);
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-pegar-inv]')) { e.preventDefault(); pegarInvitacion(); } });

// Tarjeta de bienvenida en la pantalla principal mientras el móvil no tiene recetario compartido
function bienvenidaHTML() {
  if (Folder.get() || ls.get('hide_od_banner')) return '';
  const pend = Invitar.leer(ls.get('invitacion'));
  return `<div class="card stack bienvenida">
    <b>👋 ${pend ? 'Tienes una invitación a medias' : '¿Te han invitado al recetario de tu familia?'}</b>
    <p class="small" style="margin:0">${pend ? 'Termina de conectar este móvil al recetario compartido.' : 'Abre el enlace de invitación que te han enviado, o cópialo y tócalo aquí: el móvil se conecta solo.'}</p>
    ${pend ? `<a class="btn" href="#/unirse/${esc(Invitar.codificar(pend))}">Seguir con la invitación</a>` : '<button class="btn" data-pegar-inv>📋 Pegar la invitación</button>'}
    <div class="row small"><a class="linkbtn" href="#/ajustes">Empezar mi propio recetario</a><button class="linkbtn" id="bv-no">No, gracias</button></div></div>`;
}
document.addEventListener('click', (e) => { if (e.target.closest('#bv-no')) { ls.set('hide_od_banner', true); e.target.closest('.bienvenida')?.remove(); } });

/* ---------- Pantalla del enlace de invitación ---------- */
const nRecetas = () => { const n = Store.list.length; return `${n} receta${n === 1 ? '' : 's'}`; };
async function unirseConectar(v, inv) {
  if (Invitar.conectando) return;
  Invitar.conectando = true;
  const el = $('#ucon', v);
  if (el) el.textContent = 'Conectando…';
  try {
    await Folder.fromLink(inv.l);
    ls.del('invitacion'); ls.set('hide_od_banner', true);
    $('#banner').hidden = true;
    toast('✓ Recetario conectado: trayendo las recetas…', null, 0);
    App.refresh();
    await Sync.run({ quiet: false }); // si falla, ya avisa la sincronización
    if (Sync.state === 'ok') toast(`✓ Listo: ${nRecetas()} en este móvil`, null, 5000);
    else if (Sync.state !== 'error') $('#toast').hidden = true;
    App.refresh();
  } catch (e) {
    toast('No se ha podido conectar: ' + e.message, null, 8000);
    const el2 = $('#ucon', v);
    if (el2) {
      el2.innerHTML = `No se ha podido conectar: ${esc(e.message)}.`;
      el2.insertAdjacentHTML('afterend', e.needLogin ? '<button class="btn" id="ulogin2">Entrar con Microsoft</button>' : '<button class="btn secondary" id="uretry">Reintentar</button>');
      $('#ulogin2', v) && ($('#ulogin2', v).onclick = () => Auth.login());
      $('#uretry', v) && ($('#uretry', v).onclick = () => { $('#uretry', v).remove(); unirseConectar(v, inv); });
    }
  } finally { Invitar.conectando = false; }
}

function viewUnirse(v, [code]) {
  App.setTitle('Invitación', false);
  const inv = Invitar.leer(code);
  if (!inv) {
    v.innerHTML = '<div class="card stack"><b>Esta invitación no es válida</b><p class="small" style="margin:0">Pide que te la vuelvan a enviar desde Ajustes → Invitar a alguien de la familia.</p><a class="btn" href="#/">Ir al Recetario</a></div>';
    return;
  }
  // Invitación de un hijo: este móvil se queda en modo niños desde ya (salir pide el PIN de los padres)
  const nino = inv.n && typeof inv.n === 'object' ? { id: inv.n.i || null, nombre: String(inv.n.m || '').slice(0, 30), pin: inv.n.p || '' } : null;
  if (nino && !ModoNinos.activo()) ModoNinos.entrar(nino);
  if (inv.k && !Gemini.key() && !ModoNinos.activo()) ls.set('gemini_key', inv.k); // la clave de la IA viene en la invitación
  const f = Folder.get(), dentro = Auth.connected(), conectada = !!f && f.link === inv.l, otra = !!f && !conectada;
  if (conectada) ls.del('invitacion'); else ls.set('invitacion', code);
  const ios = esIOS(), app = instalada();
  const hola = nino ? `<div class="card stack center"><div style="font-size:44px">👋</div><h2 style="margin:0">¡Hola, ${esc(ModoNinos.get()?.nombre || nino.nombre)}! Te han invitado al menú de casa</h2>
    <p class="small" style="margin:0">Verás lo que se come cada día y sus recetas, y podrás pedir platos y decir lo que te gusta.</p></div>`
    : `<div class="card stack center"><div style="font-size:44px">👋</div><h2 style="margin:0">Te han invitado al Recetario de casa</h2>
    <p class="small" style="margin:0">Recetas, inventario, menús y lista de la compra compartidos: lo que apunta uno lo ve el otro.</p></div>`;
  // En iPhone, Safari y la app instalada no comparten datos: primero se instala y luego se pega la invitación dentro de la app
  if (ios && !app) {
    v.innerHTML = `<div class="stack">${hola}
      <div class="card stack"><b>En iPhone son tres pasos:</b>
        <p class="small" style="margin:0"><b>1.</b> Copia la invitación:</p><button class="btn" id="ucopy">📋 Copiar la invitación</button>
        <p class="small" style="margin:0"><b>2.</b> Toca <b>Compartir</b> (el cuadrado con la flecha hacia arriba) y después <b>Añadir a pantalla de inicio</b>. Si no aparece, abre este enlace en Safari.</p>
        <p class="small" style="margin:0"><b>3.</b> Abre el <b>Recetario</b> desde su icono y toca <b>Pegar la invitación</b>: entrarás con Microsoft y quedará conectado.</p>
        ${inv.k ? '<p class="muted small" style="margin:0">La clave de la IA va dentro de la invitación: no tendrás que ponerla.</p>' : ''}</div></div>`;
    $('#ucopy', v).onclick = async () => {
      try { await navigator.clipboard.writeText(BASE_URL + '#/unirse/' + code); toast('Invitación copiada: ahora el paso 2'); }
      catch { toast('No se ha podido copiar: copia el enlace desde el mensaje (mantenlo pulsado)', null, 7000); }
    };
    return;
  }
  const paso2 = conectada ? `<p class="small" style="margin:0">✓ Listo: ${nRecetas()}, el inventario y los menús ya están en este móvil.</p>`
    : otra ? `<p class="small" id="ucon" style="margin:0">Este móvil ya usa otra carpeta (${esc(f.name || f.path || 'OneDrive')}). ¿Cambiar a la del recetario compartido?</p><button class="btn" id="ucambia">Cambiar al recetario compartido</button>`
    : `<p class="small" id="ucon" style="margin:0">${dentro ? 'Conectando…' : 'Se hace solo en cuanto entres.'}</p>`;
  v.innerHTML = `<div class="stack">${hola}
    <div class="card stack paso ${dentro ? 'ok' : ''}"><b>1. Entra con tu cuenta de Microsoft</b>
      ${dentro ? `<p class="small" style="margin:0">✓ Has entrado${ls.get('ms_user') ? ' como ' + esc(ls.get('ms_user')) : ''}.</p>`
        : `<p class="small muted" style="margin:0">${nino ? 'Mejor con tu propia cuenta de Outlook o Hotmail; si no tienes, se puede crear gratis al entrar (pide ayuda a tus padres).' : 'Vale una cuenta de Outlook o Hotmail (la tuya o la de quien te invita); si no tienes, puedes crearla gratis al entrar.'}</p><button class="btn" id="ulogin">Entrar con Microsoft</button>`}</div>
    <div class="card stack paso ${conectada ? 'ok' : ''}"><b>2. Conectar con vuestro recetario</b>${paso2}</div>
    <div class="card stack paso ${app ? 'ok' : ''}"><b>3. Tener la app en el móvil</b>
      ${app ? '<p class="small" style="margin:0">✓ Ya la tienes instalada.</p>'
        : App.instalar ? '<button class="btn" id="uinst">📲 Instalar el Recetario</button>'
        : '<p class="small" style="margin:0">En el menú del navegador (⋮) toca <b>Instalar aplicación</b> o <b>Añadir a pantalla de inicio</b>. Si no aparece, toca antes <b>Abrir en Chrome</b>.</p>'}
      ${inv.k ? '<p class="muted small" style="margin:0">✓ La clave de la IA ya está puesta.</p>' : ''}</div>
    <a class="btn btn-big ${conectada ? '' : 'secondary'}" href="#/">${conectada ? 'Empezar' : 'Ir al Recetario'}</a></div>`;
  $('#ulogin', v) && ($('#ulogin', v).onclick = () => Auth.login()); // al volver de Microsoft se abre otra vez esta pantalla
  $('#uinst', v) && ($('#uinst', v).onclick = instalarApp);
  $('#ucambia', v) && ($('#ucambia', v).onclick = () => { $('#ucambia', v).remove(); unirseConectar(v, inv); });
  if (dentro && !f) unirseConectar(v, inv);
}

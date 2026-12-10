/* SOSpk — interfaz */
(function () {
  'use strict';

  // No se permite abrir la app incrustada dentro de otra web (evita engaños tipo "clickjacking")
  if (window.top !== window.self) {
    document.body.textContent = 'Abre SOSpk directamente en el navegador.';
    return;
  }

  var CFG = window.KM_CONFIG, K = window.KMCore, KC = window.KMCoords, S = window.KMStore;
  var $ = function (id) { return document.getElementById(id); };

  var ua = navigator.userAgent || '';
  var IS_IOS = /iP(hone|ad|od)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  var IS_APPLE = IS_IOS || /Macintosh/.test(ua);
  var IS_NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

  // ---------- Utilidades DOM (nunca innerHTML con datos) ----------
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k.indexOf('on') === 0) n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  var toastTimer;
  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, ms || 2400);
  }
  function fmtLL(lat, lon, d) { return lat.toFixed(d || 5) + ', ' + lon.toFixed(d || 5); }

  // ---------- Estado ----------
  var index = null, borders = null, C = null;
  var provData = {};      // provincias cargadas
  var provState = {};     // code -> 'ok' | 'loading' | 'error'
  var selected = [];      // provincias elegidas por el usuario
  var provByCode = {};

  function saveSelected() { S.writeJSON('provs', selected); }
  function readSelected() {
    var v = S.readJSON('provs', null);
    if (!Array.isArray(v)) v = CFG.defaultProvinces.slice();
    return v.filter(function (c, i) { return typeof c === 'string' && provByCode[c] && v.indexOf(c) === i; });
  }

  // ---------- PRO (marco preparado; apagado hasta que estén las compras de Google Play) ----------
  // Con PRE.enforced = false y sin modo de pruebas, la app se comporta como siempre: nada bloqueado y sin botón «Capas».
  // El modo de pruebas (siete toques en la versión, en Configuración) activa el marco para poder probar lo gratis y lo
  // PRO. Cuando haya compras reales, simPremium se sustituye por el estado de la suscripción y se quita el modo de pruebas.
  var PRE = CFG.premium;
  var TESTERS = PRE.testers === true; // versión para probadores: casilla visible para probar PRO
  var DEV_TAP = PRE.devTap === true;   // los siete toques solo funcionan en compilaciones de prueba (devTap en config.js)
  var devMode = TESTERS || (DEV_TAP && S.readJSON('dev', false) === true);
  var simPremium = devMode && S.readJSON('prem', false) === true;   // sin modo de pruebas, «prem» en localStorage no cuenta
  function framework() { return !!(PRE.enforced || devMode); }
  // Licencia firmada (Stripe / APK / web): se comprueba aquí, sin conexión, con la clave pública de config.js. Ver docs/premium/COBROS-Y-LICENCIAS.md.
  var licInfo = null; // resultado de KMLic.verify cuando hay una licencia válida
  // Fecha de referencia: la mayor entre el reloj y la mayor fecha vista antes (atrasar el reloj del móvil no revive una licencia caducada)
  function licNow() {
    var now = Math.floor(Date.now() / 1000), seen = +S.readJSON('lict', 0) || 0;
    if (seen > now + 400 * 86400) seen = now;   // valor guardado absurdo: se ignora
    if (now > seen) S.writeJSON('lict', now);
    return Math.max(now, seen);
  }
  function licCheck() {
    var t = S.readJSON('lic', ''), rev = S.readJSON('licrev', []);
    licInfo = null;
    if (!t || !PRE.licenciaPublica || !window.KMLic) return { ok: false, reason: t ? 'sinclave' : 'vacia' };
    var r = window.KMLic.verify(t, PRE.licenciaPublica, licNow(), Array.isArray(rev) ? rev : []);
    if (r.ok) licInfo = r;
    return r;
  }
  function isPremium() { return !framework() || (devMode && simPremium) || !!licInfo; }
  licCheck();
  var premiumReason = '';
  function showPremium(reason) {
    premiumReason = reason || '';
    closeBigPanels('');
    renderPremium();
    $('premiumPanel').hidden = false;
  }
  function renderPremium() {
    var r = $('premReason');
    r.textContent = premiumReason;
    r.hidden = !premiumReason;
    var on = isPremium();
    $('premiumGo').textContent = on ? (devMode ? 'PRO de prueba activo: desactivar' : 'Ya eres PRO') : devMode ? 'Activar PRO de prueba' : 'Probar ' + PRE.trialDays + ' días gratis';
    $('premiumGo').classList.toggle('on', on);
    $('premPrice').textContent = PRE.priceMonth + ' al mes · o ' + PRE.priceYear + ' al año · ' + PRE.trialDays + ' días de prueba gratis';
    $('licBox').hidden = !PRE.licenciaPublica;
    if (licInfo) {
      $('licMsg').hidden = false;
      $('licMsg').textContent = 'Licencia ' + (licInfo.plan === 'org' ? 'de organización' : licInfo.plan === 'mes' ? 'mensual' : 'anual') + ' activa: quedan ' + licInfo.daysLeft + ' días.';
    }
  }
  var LIC_MSG = {
    formato: 'Eso no parece una licencia de SOSpk: cópiala entera, empieza por SOSPK1.',
    firma: 'Esta licencia no es válida.',
    version: 'Esta licencia es de una versión más nueva: actualiza la app.',
    caducada: 'Esta licencia ha caducado.',
    revocada: 'Esta licencia se ha cancelado.',
    reloj: 'Revisa la fecha y la hora del móvil.',
    sinclave: 'La app todavía no puede comprobar licencias.'
  };
  // Activa una licencia pegada o recibida por enlace. Devuelve true si es válida; si no, enseña el motivo (salvo en modo silencioso).
  function licActivate(text, quiet) {
    var rev = S.readJSON('licrev', []);
    var r = window.KMLic ? window.KMLic.verify(text, PRE.licenciaPublica, licNow(), Array.isArray(rev) ? rev : []) : { ok: false, reason: 'sinclave' };
    // B2: una licencia que llega por enlace no sustituye a otra válida que dure más (evita que una web o app ajena la cambie)
    if (r.ok && licInfo && r.id !== licInfo.id && r.exp <= licInfo.exp) { if (!quiet) toast('Ya tienes una licencia activa que dura más'); return false; }
    if (r.ok) { S.writeJSON('lic', r.token); licCheck(); premiumChanged(); renderPremium(); toast('Licencia activada'); return true; }
    if (!quiet) { $('licMsg').hidden = false; $('licMsg').textContent = LIC_MSG[r.reason] || LIC_MSG.formato; }
    return false;
  }
  $('licGo').addEventListener('click', function () { licActivate($('licText').value, false); if (licInfo) $('licText').value = ''; });
  // Con conexión y cada pocos días: se baja la lista de licencias canceladas y se renueva la licencia si la suscripción sigue activa.
  // Sin licenciaApi (hoy) no hace nada. Los errores de red se ignoran: la licencia sigue valiendo hasta su caducidad.
  function licRefresh() {
    if (!PRE.licenciaApi || !window.fetch || !S.readJSON('lic', '')) return;
    if (Date.now() - (S.readJSON('licchk', 0) || 0) < 3 * 86400000) return;
    var o = { credentials: 'omit', cache: 'no-store' };
    fetch(PRE.licenciaApi + 'api/revocadas.php', o).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (j && Array.isArray(j.ids)) S.writeJSON('licrev', j.ids);
      var cur = licCheck();
      if (!cur.id || cur.reason === 'revocada') { premiumChanged(); return null; }
      return fetch(PRE.licenciaApi + 'api/licencia.php?id=' + encodeURIComponent(cur.id), o).then(function (r) { return r.ok ? r.json() : null; }).then(function (n) {
        if (n && n.licencia) licActivate(n.licencia, true); else premiumChanged();
      });
    }).then(function () { S.writeJSON('licchk', Date.now()); })['catch'](function () {});
  }
  // Enlace de activación: sospk.app/#licencia=SOSPK1.… (lo ofrece la página de gracias tras pagar)
  setTimeout(function () {
    var m = /[#&]licencia=([^&]+)/.exec(location.hash || '');
    if (m && PRE.licenciaPublica) {
      var ok = licActivate(decodeURIComponent(m[1]), true);
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      if (!ok) toast('La licencia del enlace no es válida');
    }
    // App de Android: enlace verificado https://sospk.app/activar#licencia=… (App Link: Android solo lo abre con esta app, firmada por nosotros)
    // y, por compatibilidad, el antiguo sospk://licencia/<licencia>
    var capApp = IS_NATIVE && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (capApp && PRE.licenciaPublica) {
      var deep = function (u) {
        if (typeof u !== 'string' || !(u.indexOf('sospk://') === 0 || /^https:\/\/sospk\.app\/activar\/?(\?[^#]*)?#/.test(u))) return;
        if (!licActivate(u, true)) toast('La licencia del enlace no es válida');
      };
      capApp.addListener('appUrlOpen', function (e) { deep(e && e.url); });
      capApp.getLaunchUrl().then(function (r) { if (r) deep(r.url); })['catch'](function () {});
    }
    licRefresh();
  }, 0);
  $('premiumGo').addEventListener('click', function () {
    if (licInfo && !devMode) { toast('Ya eres PRO: quedan ' + licInfo.daysLeft + ' días de licencia'); return; }
    if (devMode) { simPremium = !simPremium; S.writeJSON('prem', simPremium); premiumChanged(); renderPremium(); toast(simPremium ? 'PRO de prueba activado' : 'PRO de prueba desactivado'); return; }
    // En la web (no en la app instalada) el pago va por Stripe: sospk.app/api/checkout.php. En la app de Play irá Google Play Billing.
    if (PRE.checkoutUrl && !IS_NATIVE) { openLink(PRE.checkoutUrl); return; }
    toast('La suscripción estará disponible en Google Play');
  });
  $('testPrem').addEventListener('change', function () { simPremium = $('testPrem').checked; S.writeJSON('prem', simPremium); premiumChanged(); renderPremium(); toast(simPremium ? 'PRO de prueba activado' : 'PRO de prueba desactivado'); });
  $('whatGo').addEventListener('click', function () { $('settings').hidden = true; showPremium(''); });
  $('premiumClose').addEventListener('click', function () { $('premiumPanel').hidden = true; });
  // Al cambiar de plan se vuelve a pintar lo que depende de él
  function premiumChanged() {
    applyPremiumUi();
    renderSettingsList();
    renderFavMarkers();
    if (!$('favEdit').hidden && editing) editFav(editing); // el editor de favoritos abierto muestra lo nuevo
    if (isPremium()) selected.forEach(function (c) { if (provData[c]) loadProvincePlaces(c); });
    renderZonas(); applyLayers(); renderLayers();
    if (document.activeElement === roadInput) renderSuggest();
  }
  function applyPremiumUi() {
    var fw = framework();
    $('btnLayers').hidden = !fw;
    $('btnZoneAdd').hidden = !fw;
    $('btnTracks').hidden = !fw;
    $('whatPrem').hidden = !fw;
    $('legendPrem').hidden = !fw;
    $('creditsPrem').hidden = !fw;
    $('optPkgRow').hidden = !fw;
    $('secSectores').hidden = !fw;
    if ($('secTracks')) $('secTracks').hidden = !fw;
    if (typeof mapOpt !== 'undefined' && mapOpt) renderMapasList();
    if ($('planName')) $('planName').textContent = isPremium() ? 'PRO' : 'Básica';
    if ($('whatPrice')) $('whatPrice').textContent = PRE.priceMonth + ' al mes o ' + PRE.priceYear + ' al año, con ' + PRE.trialDays + ' días de prueba gratis';
    $('devRow').hidden = !devMode || TESTERS;
    $('testRow').hidden = !TESTERS;
    $('testPrem').checked = simPremium;
    if (!fw) $('layersPop').hidden = true;
    if (typeof applyPos === 'function' && DESK) applyPos();   // cambian los botones visibles: se recoloca todo
  }
  // Al final de cada desplegable de Configuración, un botón para replegarlo sin volver arriba
  Array.prototype.forEach.call(document.querySelectorAll('#settings details.sec'), function (d) {
    d.appendChild(el('button', { type: 'button', class: 'sec-up', 'aria-label': 'Replegar', title: 'Replegar', onclick: function () { d.open = false; d.querySelector('summary').scrollIntoView({ block: 'nearest' }); } }));
    // Solo un desplegable abierto a la vez: al abrir uno se pliegan los demás y el abierto queda a la vista
    d.addEventListener('toggle', function () {
      if (!d.open) return;
      Array.prototype.forEach.call(d.parentNode.children, function (o) { if (o !== d && o.tagName === 'DETAILS' && o.open) o.open = false; });
      var s = d.querySelector('summary'); if (s && s.scrollIntoView) s.scrollIntoView({ block: 'start' });
    });
  });
  // Solo una caja grande abierta a la vez (Configuración, Capas, Favoritos): al abrir una se cierran las otras
  function closeBigPanels(keep) {
    ['settings', 'layersPop', 'favPanel'].forEach(function (id) { if (id !== keep && $(id)) $(id).hidden = true; });
  }
  // Lo que solo existe en la app Android no se muestra en la web
  if (!IS_NATIVE) Array.prototype.forEach.call(document.querySelectorAll('.app-only'), function (n) { n.hidden = true; });
  // Icono de información: solo en la web de sospk.app (abre la presentación, el soporte y los textos legales en otra pestaña)
  (function () {
    var btn = $('btnInfo'); if (!btn) return;
    var site = /(^|.)sospk.app$/.test(location.hostname);
    btn.hidden = false;   // visible en la web, en la PWA y en la app
    btn.addEventListener('click', function () {
      if (IS_NATIVE) { if (navigator.onLine === false) { toast('Necesitas conexión para abrir la información'); return; } openLink('https://sospk.app/info/'); return; }
      window.open(site ? '/info/' : 'https://sospk.app/info/', '_blank', 'noopener');
    });
  })();
  // Información y ayuda en la web de SOSpk, también desde la app instalada (Configuración › Créditos). Solo con CFG.infoUrl rellena
  (function () {
    var b = $('infoOpen'); if (!b) return;
    var url = (typeof CFG.infoUrl === 'string' && /^https:\/\//.test(CFG.infoUrl)) ? CFG.infoUrl : 'https://sospk.app/info/';
    b.hidden = false;
    b.addEventListener('click', function () {
      if (navigator.onLine === false) { toast('Necesitas conexión para abrir la información'); return; }
      if (IS_NATIVE) openLink(url); else window.open(url, '_blank', 'noopener');
    });
  })();
  // Gestionar la suscripción (cancelar, facturas, tarjeta): enlace al portal del cliente. Solo con CFG.premium.portalUrl rellena (https)
  (function () {
    var b = $('manageSub'), u = CFG.premium && CFG.premium.portalUrl; if (!b) return;
    b.hidden = !(typeof u === 'string' && /^https:\/\//.test(u));
    b.addEventListener('click', function () {
      if (navigator.onLine === false) { toast('Necesitas conexión para gestionar la suscripción'); return; }
      openLink(u);
    });
  })();
  // Los iconos Sectores y Tracks abren, en la ventana central, solo ese apartado (con su «+ Nuevo sector» / «Importar tracks»)
  function openSection(id, title) {
    var s = $('settings');
    closeBigPanels('settings');
    s.classList.add('solo');
    $('settingsTitle').textContent = title;
    Array.prototype.forEach.call(s.querySelectorAll('.set-scroll > details.sec'), function (d) { d.classList.toggle('pick', d.id === id); });
    $(id).open = true;
    s.hidden = false;
    s.querySelector('.set-scroll').scrollTop = 0;
    renderZonasList(); renderTracksList();
  }
  $('btnZoneAdd').addEventListener('click', function () { if ($('settings').classList.contains('solo') && !$('settings').hidden && $('secSectores').classList.contains('pick')) { $('settings').hidden = true; return; } openSection('secSectores', 'Sectores'); });
  $('btnTracks').addEventListener('click', function () { if ($('settings').classList.contains('solo') && !$('settings').hidden && $('secTracks').classList.contains('pick')) { $('settings').hidden = true; return; } openSection('secTracks', 'Tracks'); });
  $('btnLayers').addEventListener('click', function () {
    var pop = $('layersPop');
    if (!pop.hidden) { pop.hidden = true; return; }
    closeBigPanels('layersPop');
    renderLayers();
    pop.hidden = false;
  });
  $('layersClose').addEventListener('click', function () { $('layersPop').hidden = true; });
  if ($('planBtn')) $('planBtn').addEventListener('click', function () { $('settings').hidden = true; showPremium(''); });
  $('devOff').addEventListener('click', function () { devMode = false; S.writeJSON('dev', false); simPremium = false; S.writeJSON('prem', false); premiumChanged(); toast('Modo de pruebas desactivado'); });
  // Siete toques seguidos en la versión: modo de pruebas
  (function () {
    var taps = 0, timer = null;
    $('appVersion').addEventListener('click', function () {
      taps++;
      clearTimeout(timer);
      timer = setTimeout(function () { taps = 0; }, 3000);
      if (taps >= 7 && !TESTERS && DEV_TAP) { taps = 0; devMode = !devMode; S.writeJSON('dev', devMode); if (!devMode) { simPremium = false; S.writeJSON('prem', false); } premiumChanged(); toast(devMode ? 'Modo de pruebas activado' : 'Modo de pruebas desactivado'); }
    });
  })();

  // ---------- Mapa ----------
  var map = L.map('map', { zoomControl: false, minZoom: 5, maxZoom: 19, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 90,
    maxBounds: [[25, -22], [46, 8]] });
  map.attributionControl.setPrefix(false); // sin la bandera ni «Leaflet»; se mantiene la atribución de los datos
  var WMTS = 'https://www.ign.es/wmts/{svc}?service=WMTS&request=GetTile&version=1.0.0&layer={layer}&style=default&tilematrixset=GoogleMapsCompatible&format={fmt}&tilematrix={z}&tilerow={y}&tilecol={x}';
  var ATTR = '© <a href="https://www.ign.es" target="_blank" rel="noopener noreferrer">IGN</a> · PK: IGN, CartoCiudad · trazado © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OSM</a>';
  // Teselas: primero las guardadas en el móvil (mapas sin conexión); si no están, internet
  var TILE_CACHE = 'kmes-tiles', hasTileCache = typeof caches !== 'undefined';
  var tilesAny = (function () { var m = S.readJSON('mapas', null); return !!m && typeof m === 'object' && Object.keys(m).length > 0; })();
  function tileBlobUrl(url) {
    if (!tilesAny || !hasTileCache) return Promise.resolve(null);
    return caches.open(TILE_CACHE).then(function (c) { return c.match(url); }).then(function (r) { return r ? r.blob() : null; })
      .then(function (b) { return b ? URL.createObjectURL(b) : null; }).catch(function () { return null; });
  }
  // Recorta y amplía la parte que corresponde de una tesela guardada de un nivel inferior (hasta 4 niveles: ×16)
  function cropTile(blob, d, ox, oy) {
    return new Promise(function (res) {
      var img = new Image(), u = URL.createObjectURL(blob);
      img.onload = function () {
        var cv = document.createElement('canvas'), sz = 256 / (1 << d);
        cv.width = cv.height = 256;
        cv.getContext('2d').drawImage(img, ox * sz, oy * sz, sz, sz, 0, 0, 256, 256);
        URL.revokeObjectURL(u);
        cv.toBlob(function (b) { res(b ? URL.createObjectURL(b) : null); });
      };
      img.onerror = function () { URL.revokeObjectURL(u); res(null); };
      img.src = u;
    });
  }
  function fallbackTile(layer, coords) {
    if (!tilesAny || !hasTileCache) return Promise.resolve(null);
    return caches.open(TILE_CACHE).then(function (c) {
      var d = 1;
      function next() {
        if (d > 4 || coords.z - d < 6) return null;
        var ax = coords.x >> d, ay = coords.y >> d;
        var aurl = L.Util.template(layer._url, L.extend({ x: ax, y: ay, z: coords.z - d }, layer.options));
        return c.match(aurl).then(function (r) {
          if (!r) { d++; return next(); }
          return r.blob().then(function (b) { return cropTile(b, d, coords.x - (ax << d), coords.y - (ay << d)); });
        });
      }
      return next();
    }).catch(function () { return null; });
  }
  var OfflineTiles = L.TileLayer.extend({
    createTile: function (coords, done) {
      var self = this, tile = document.createElement('img'), url = this.getTileUrl(coords), tried = false;
      L.DomEvent.on(tile, 'load', L.Util.bind(this._tileOnLoad, this, done, tile));
      L.DomEvent.on(tile, 'error', function (e) {
        if (tried || !tilesAny) { self._tileOnError(done, tile, e); return; }
        tried = true;
        fallbackTile(self, coords).then(function (b) {
          if (!b) { self._tileOnError(done, tile, e); return; }
          L.DomEvent.on(tile, 'load', function () { URL.revokeObjectURL(b); });
          tile.src = b;
        });
      });
      tile.alt = '';
      tile.setAttribute('role', 'presentation');
      if (!tilesAny) { tile.src = url; return tile; }
      tileBlobUrl(url).then(function (b) {
        if (b) L.DomEvent.on(tile, 'load', function () { URL.revokeObjectURL(b); });
        tile.src = b || url;
      });
      return tile;
    },
  });
  var baseMap = new OfflineTiles(WMTS, { svc: 'ign-base', layer: 'IGNBaseTodo', fmt: 'image/png', maxNativeZoom: 17, maxZoom: 19, attribution: ATTR });
  var ortho = L.layerGroup([
    new OfflineTiles(WMTS, { svc: 'pnoa-ma', layer: 'OI.OrthoimageCoverage', fmt: 'image/jpeg', maxNativeZoom: 19, maxZoom: 19, attribution: ATTR + ' · PNOA' }),
    new OfflineTiles(WMTS, { svc: 'ign-base', layer: 'IGNBaseOrto', fmt: 'image/png', maxNativeZoom: 17, maxZoom: 19 }),
  ]);
  var satellite = S.readJSON('sat', false) === true;
  function applyLayer() {
    if (satellite) { map.removeLayer(baseMap); ortho.addTo(map); } else { map.removeLayer(ortho); baseMap.addTo(map); }
    $('btnLayer').classList.toggle('on', satellite);
  }
  applyLayer();
  L.control.zoom({ position: 'topright' }).addTo(map); // en pantalla estrecha (móvil en vertical) la oculta el CSS; así reaparece al girar
  map.setView([40.2, -3.7], 6, { animate: false });

  // La tarjeta (buscador + ficha) puede estar arriba o, en el móvil, movida abajo: el mapa útil es el espacio libre
  function lowCard() { return !window.matchMedia('(min-width: 760px)').matches && document.querySelector('.top').getBoundingClientRect().top > window.innerHeight / 2; }
  function topOffset() { return lowCard() ? 0 : document.querySelector('.top').getBoundingClientRect().bottom; }
  // Altura real de la cabecera (cambia con la línea de tramos, sugerencias o avisos): coloca avisos, paneles y zoom
  // Bandas de seguridad (botones del sistema del móvil, muesca de la cámara): nada se coloca debajo
  var insetProbe = document.createElement('div');
  insetProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  document.body.appendChild(insetProbe);
  function sideInsets() { var cs = getComputedStyle(insetProbe); return { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 }; }
  // Colocación de lo que flota en la banda derecha: la columna de botones del mapa, el zoom (con los avisos) y la caja, que se puede llevar allí.
  // Nada se pisa: la caja deja huecos verticales libres; la columna ocupa el hueco de más abajo que le cabe (si no cabe a lo alto, se parte en dos o más
  // columnas) y el zoom el de más arriba (si comparte hueco con la columna y no caben apilados, va a su izquierda).
  // Pone las variables CSS --ctrl-b (a qué altura queda la columna), --ctrl-h y --ctrl-w (si se parte en varias), --zoom-dy, --zoom-r y --chips-top-d.
  function blocks() {
    var st = document.documentElement.style, W = window.innerWidth, H = window.innerHeight, si = sideInsets(), desk = window.matchMedia('(min-width: 760px)').matches;
    var node = document.querySelector('.top'), r = node.getBoundingClientRect(), ctrls = document.querySelector('.map-ctrls');
    var btns = Array.prototype.filter.call(ctrls.querySelectorAll('.icon-btn'), function (b) { return !b.hidden; });
    var n = Math.max(1, btns.length), s = (btns[0] && btns[0].offsetWidth) || 44, g = parseFloat(getComputedStyle(ctrls).rowGap) || 4;
    var small = !!ctrls.closest('.fs-s'), baseB = si.b + (small ? 6 : 18), bot = H - baseB, top0 = si.t + 4;
    var zel = document.querySelector('.leaflet-control-zoom'), zc = document.querySelector('.leaflet-top.leaflet-right');
    var zoomOn = desk && !!zel, zH = (zel && zel.offsetHeight) || 64, zW = (zel && zel.offsetWidth) || 30;
    // Borde de arriba del contenedor del zoom (sin su margen, que es lo que se ajusta)
    var zt = (zc && zel) ? zel.getBoundingClientRect().top - (parseFloat(getComputedStyle(zel).marginTop) || 0) : 4;
    var ch = document.querySelector('.chips'), chH = ch ? ch.offsetHeight : 0;
    var best = null;
    for (var k = 1; k <= n && !best; k++) {
      var rows = Math.ceil(n / k), colH = rows * s + (rows - 1) * g, colW = k * s + (k - 1) * g, bandLeft = W - si.r - 4 - colW - 6;
      var inBand = r.right > bandLeft;                                // ¿la caja llega a la franja de la derecha? (en el móvil en vertical ocupa todo el ancho)
      var gaps = [], a0 = top0, a1 = bot;
      if (!inBand) gaps.push([a0, a1]);
      else { if (r.top - 8 - a0 > 0) gaps.push([a0, Math.min(a1, r.top - 8)]); if (a1 - (r.bottom + 8) > 0) gaps.push([Math.max(a0, r.bottom + 8), a1]); }
      var cg = null; for (var i = gaps.length - 1; i >= 0; i--) if (gaps[i][1] - gaps[i][0] >= colH) { cg = gaps[i]; break; }
      if (!cg) continue;
      var cand = { k: k, colH: colH, colW: colW, colBottom: cg[1], zoomTop: null, beside: false };
      if (zoomOn) {
        var zg = gaps[0], zTop = zg[0] <= top0 + 10 ? si.t + 14 : zg[0];
        if (zg !== cg) { if (zg[1] - zTop >= zH) cand.zoomTop = zTop; }
        else if (cg[1] - colH - zTop >= zH + 8) cand.zoomTop = zTop;
        if (cand.zoomTop == null) {
          // A su izquierda: solo si la caja no estorba (en su franja vertical, la caja queda a la izquierda del zoom)
          var zl = bandLeft - 8 - zW, zr = zl + zW;
          if (!(r.right > zl - 4 && r.left < zr + 4 && r.bottom + 4 > zTop && r.top - 4 < zTop + zH)) { cand.zoomTop = zTop; cand.beside = true; }
        }
        if (cand.zoomTop == null) continue;
      }
      best = cand;
    }
    var set = function (k2, v) { if (v == null) st.removeProperty(k2); else st.setProperty(k2, Math.round(v) + 'px'); };
    if (!best) { set('--ctrl-h', null); set('--ctrl-w', null); set('--zoom-dy', null); set('--zoom-r', null); set('--chips-top-d', null); return 0; }
    set('--ctrl-h', best.k > 1 ? best.colH : null); set('--ctrl-w', best.k > 1 ? best.colW : null);
    if (zoomOn) {
      set('--zoom-dy', best.zoomTop - zt);
      set('--zoom-r', best.beside ? si.r + best.colW + 8 : null);
      var ct = best.zoomTop - 6;
      // Los avisos van a la izquierda del zoom; si la caja (fuera de la banda) les llega, bajan por debajo de ella
      var chR = ch ? ch.getBoundingClientRect() : null;
      if (chR && chR.width && r.left < chR.right && r.right > chR.left && r.top < ct + chH + 6 && r.bottom > ct) ct = r.bottom + 6;
      set('--chips-top-d', Math.abs(ct - 8) < 1 ? null : ct);
    } else { set('--zoom-dy', null); set('--zoom-r', null); set('--chips-top-d', null); }
    return Math.round(H - best.colBottom);                           // distancia de la columna al borde de abajo
  }
  function syncTop() { var st = document.documentElement.style; st.setProperty('--top-h', Math.round(topOffset()) + 'px'); var lift = blocks(), si = sideInsets(), base = si.b + (document.querySelector('.map-ctrls').closest('.fs-s') ? 6 : 18); if (lift && Math.abs(lift - base) > 0.5) st.setProperty('--ctrl-b', lift + 'px'); else st.removeProperty('--ctrl-b');
    st.setProperty('--chips-top', lowCard() ? 'calc(var(--safe-t) + 6px)' : Math.round(topOffset()) + 6 + 'px'); }
  if (window.ResizeObserver) new ResizeObserver(function () { applyPos(); }).observe(document.querySelector('.top'));
  syncTop();
  function bottomOffset() { return lowCard() ? window.innerHeight - document.querySelector('.top').getBoundingClientRect().top : 0; }
  // En tablet y PC los paneles flotan a la izquierda, uno debajo del otro: el mapa útil queda a su derecha
  var DESK = window.matchMedia('(min-width: 760px)');
  function panelRight() {
    if (!DESK.matches) return 0;
    var r = document.querySelector('.top').getBoundingClientRect();
    return r.left + r.width / 2 < window.innerWidth / 2 ? r.right : 0; // si se ha llevado a la derecha, no se compensa
  }

  // ---------- Tarjeta flotante: una sola caja (buscador + ficha) que se mueve ----------
  // Se mueve manteniendo pulsada una parte negra de la caja y arrastrando (ratón: pulsar y arrastrar; táctil: mantener
  // medio segundo). En el móvil en vertical queda fija arriba; en el móvil en horizontal sube hasta el borde de la pantalla
  // (su banda vacía llega al marco superior) y baja; en tablet y PC se coloca donde quieras. Recuerda su sitio.
  // Doble clic en una parte negra: vuelve a su sitio.
  var PORT = window.matchMedia('(orientation: portrait)');
  function fixedTop() { return !window.matchMedia('(min-width: 760px)').matches && PORT.matches; }
  // Móvil apaisado (pantalla baja en horizontal): la caja se queda a la izquierda y solo sube y baja; los iconos y los datos de la derecha no se mueven
  function isLand() { return window.matchMedia('(orientation: landscape) and (max-height: 500px)').matches; }
  var pos = S.readJSON('card', {});
  if (!pos || typeof pos !== 'object') pos = {};
  function validPos(p) { return Array.isArray(p) && p.length === 2 && isFinite(p[0]) && isFinite(p[1]); }
  function clampX(x, n) { var si = sideInsets(); return Math.round(Math.max(si.l, Math.min(window.innerWidth - si.r - (n.offsetWidth || 400), x))); }
  // Alto de la caja sin las bandas de seguridad (barra de estado arriba / botones del móvil abajo)
  function baseH(n) { var cs = getComputedStyle(n); return (n.offsetHeight || 60) - (n.classList.contains('atbottom') ? parseFloat(cs.paddingBottom) || 0 : 0); }
  // Arriba llega hasta el borde de la pantalla (0): la banda vacía de la caja queda bajo la barra de estado del móvil
  function clampY(y, n) { var bb = DESK.matches ? sideInsets().b : 0; return Math.round(Math.max(0, Math.min(window.innerHeight - baseH(n) - bb, y))); }
  function applyPos() {
    var land = isLand(), top = document.querySelector('.top'), p = (DESK.matches && !land) ? pos.d : pos.m;
    if (DESK.matches && !land && validPos(p)) { top.style.left = clampX(p[0], top) + 'px'; top.style.top = clampY(p[1], top) + 'px'; }
    else if ((!DESK.matches || land) && !fixedTop() && typeof p === 'number' && isFinite(p)) {
      // Movida del sitio de origen: sin banda arriba; pegada abajo, con banda abajo para no pisar los botones del móvil
      var y = clampY(p, top), fl = y > 0;
      top.classList.toggle('float', fl);
      top.classList.toggle('atbottom', fl && y + baseH(top) >= window.innerHeight - 24);
      top.style.left = ''; top.style.top = (top.classList.contains('atbottom') ? Math.max(0, window.innerHeight - Math.round(top.getBoundingClientRect().height)) : y) + 'px';
    }
    else { top.classList.remove('float', 'atbottom'); top.style.left = top.style.top = ''; }
    if (DESK.matches) top.classList.remove('float', 'atbottom');
    document.documentElement.style.setProperty('--top-x', (DESK.matches ? Math.round(top.getBoundingClientRect().left) : 0) + 'px');
    syncTop();
  }
  (function () {
    var node = document.querySelector('.top'), start = null, timer = null, active = false, armed = false;
    var SKIP = 'button, input, a, select, textarea, label, .chip, .nl';
    function ok(e) { return !fixedTop() && !(e.target.closest && e.target.closest(SKIP)); } // en el móvil en vertical no se mueve
    function cancel() { clearTimeout(timer); timer = null; }
    function move(cx, cy) {
      var y = clampY(cy - start[1], node);
      if (DESK.matches && !isLand()) { pos.d = [clampX(cx - start[0], node), y]; } else { pos.m = y; }
      applyPos();
    }
    function begin(cx, cy) {
      var r = node.getBoundingClientRect();
      start = [cx - r.left, cy - r.top];
      active = true;
      node.classList.add('dragging');
    }
    function end() {
      cancel();
      node.classList.remove('armed');
      if (active) { active = false; node.classList.remove('dragging'); S.writeJSON('card', pos); renderMarkers(); }
      armed = false; start = null;
    }
    // Ratón
    node.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || !ok(e)) return;
      var r = node.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
      start = [x0 - r.left, y0 - r.top]; armed = true;
      function mm(ev) {
        if (!active && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > 4) begin(x0, y0);
        if (active) { move(ev.clientX, ev.clientY); ev.preventDefault(); }
      }
      function mu() { document.removeEventListener('mousemove', mm); document.removeEventListener('mouseup', mu); end(); }
      document.addEventListener('mousemove', mm);
      document.addEventListener('mouseup', mu);
    });
    // Táctil: mantener pulsado medio segundo sin mover el dedo y luego arrastrar
    node.addEventListener('touchstart', function (e) {
      cancel();
      if (e.touches.length !== 1 || !ok(e)) return;
      var t = e.touches[0], x0 = t.clientX, y0 = t.clientY;
      timer = setTimeout(function () {
        armed = true; begin(x0, y0); node.classList.add('armed');
      }, 450);
      node._t0 = [x0, y0];
    }, { passive: true });
    node.addEventListener('touchmove', function (e) {
      var t = e.touches[0];
      if (!active) {
        if (node._t0 && t && Math.abs(t.clientX - node._t0[0]) + Math.abs(t.clientY - node._t0[1]) > 8) cancel();
        return;
      }
      move(t.clientX, t.clientY);
      e.preventDefault();
    }, { passive: false });
    node.addEventListener('touchend', end, { passive: true });
    node.addEventListener('touchcancel', end, { passive: true });
    node.addEventListener('dblclick', function (e) {
      if (!ok(e)) return;
      delete pos.d; delete pos.m; S.writeJSON('card', pos); applyPos(); renderMarkers();
    });
  })();
  if (DESK.addEventListener) DESK.addEventListener('change', applyPos); else if (DESK.addListener) DESK.addListener(applyPos);
  if (PORT.addEventListener) PORT.addEventListener('change', applyPos); else if (PORT.addListener) PORT.addListener(applyPos);
  window.addEventListener('resize', applyPos);
  applyPos();
  function fitBounds(b) {
    if (!b) return;
    map.invalidateSize();
    map.fitBounds(b, { paddingTopLeft: [8 + panelRight(), DESK.matches ? 8 : topOffset() + 8], paddingBottomRight: [8, 8 + (DESK.matches ? 0 : bottomOffset())], animate: false, maxZoom: 13 });
  }
  function focusPoint(lat, lon, zoom) {
    var z = zoom == null ? Math.max(map.getZoom(), 15) : zoom;
    var size = map.getSize();
    var shift = DESK.matches ? [-panelRight() / 2, 0] : [0, size.y / 2 - (topOffset() + size.y - bottomOffset()) / 2];
    var pt = map.project([lat, lon], z).add(shift);
    map.setView(map.unproject(pt, z), z, { animate: true });
  }

  // Contorno lima de las provincias cargadas (unidas si son contiguas) y oscurecido exterior
  var outlineLayer = L.layerGroup().addTo(map);
  var accent = '#C6F400'; // color de la app (Apariencia): contorno de las provincias
  function drawOutline() {
    outlineLayer.clearLayers();
    var codes = Object.keys(provData);
    if (!borders || !codes.length) return;
    var o = borders.outline(codes);
    if (o.rings.length) {
      L.polygon([[[85, -180], [85, 180], [-85, 180], [-85, -180]]].concat(o.rings), {
        stroke: false, fillColor: '#0B0B0B', fillOpacity: 0.26, interactive: false,
      }).addTo(outlineLayer);
    }
    // Límite entre provincias contiguas descargadas: línea fina; el contorno exterior común, grueso
    // (la misma línea que el contorno, más fina, con su trazo oscuro debajo para que se vea sobre cualquier mapa)
    if (o.inner.length) {
      L.polyline(o.inner, { color: '#0B0B0B', weight: 3.5, opacity: 0.45, interactive: false }).addTo(outlineLayer);
      L.polyline(o.inner, { color: accent, weight: 1.5, opacity: 1, interactive: false }).addTo(outlineLayer);
    }
    L.polyline(o.lines, { color: '#0B0B0B', weight: 6, opacity: 0.45, interactive: false }).addTo(outlineLayer);
    L.polyline(o.lines, { color: accent, weight: 3, opacity: 1, interactive: false }).addTo(outlineLayer);
  }
  function loadedBounds() {
    var b = null;
    Object.keys(provData).forEach(function (c) {
      var bb = borders && borders.bbox(c);
      if (!bb) return;
      var lb = L.latLngBounds([bb[0], bb[1]], [bb[2], bb[3]]);
      b = b ? b.extend(lb) : lb;
    });
    return b;
  }

  // ---------- PK sobre el mapa ----------
  // Se eligen por prioridad y se pintan solo los que caben sin taparse (rejilla de huecos ocupados en pantalla):
  // carretera elegida > entrada/salida de autovías y nacionales > sus km intermedios > entrada/salida de
  // autonómicas > sus intermedios > entrada/salida de provinciales/locales > sus intermedios. Al acercar caben más.
  var pkLayer = L.layerGroup().addTo(map);
  var markerCache = {}, mGrid = {}, allMarkers = [], farList = [], byRoadIdx = {}, roadWeight = {};
  var hlRoad = null;
  var MCELL = 0.05, MAX_PK = 350;
  function dropMarkers() {
    Object.keys(markerCache).forEach(function (i) { pkLayer.removeLayer(markerCache[i].mk); });
    markerCache = {};
  }
  function indexMarkers() {
    dropMarkers();
    mGrid = {}; farList = []; byRoadIdx = {}; roadWeight = {};
    allMarkers = C ? C.markers() : [];
    allMarkers.forEach(function (m, i) {
      var k = Math.floor(m.lat / MCELL) + ':' + Math.floor(m.lon / MCELL);
      (mGrid[k] || (mGrid[k] = [])).push(i);
      (byRoadIdx[m.road] || (byRoadIdx[m.road] = [])).push(i);
      // De lejos solo pueden salir entradas/salidas y km redondos de autovías y nacionales
      if (m.end || ((m.type === 'A' || m.type === 'N') && m.km % 10 === 0)) farList.push(i);
    });
    // A igual prioridad, antes autovías que nacionales y las carreteras más largas en tus provincias
    Object.keys(byRoadIdx).forEach(function (n) {
      var inf = C.roadInfo(n), km = 0;
      if (inf) inf.mine.forEach(function (p) { p.ranges.forEach(function (r) { km += r[1] - r[0]; }); });
      roadWeight[n] = (inf && inf.type === 'A' ? 0 : inf && inf.type === 'N' ? 1 : 2) * 100000 - km;
    });
  }
  // Cada cuántos km se ven los intermedios según el zoom (0: ninguno)
  function stepMain(z) { return z >= 12 ? 1 : z >= 10.5 ? 5 : z >= 9 ? 10 : z >= 8 ? 20 : 50; }
  function stepOther(z) { return z >= 13 ? 1 : z >= 11.5 ? 5 : z >= 10.5 ? 10 : 0; }
  function stepSel(z) { return z >= 12 ? 1 : z >= 10.5 ? 5 : z >= 9 ? 10 : z >= 7.5 ? 20 : 50; }
  function every(km, st) { return st > 0 && km % st === 0; }
  // Menor = más importante; -1 = no toca a este zoom
  function priority(m, z) {
    if (m.road === hlRoad) return m.end || every(m.km, stepSel(z)) ? 0 : -1;
    if (m.type === 'A' || m.type === 'N') return m.end ? 1 : every(m.km, stepMain(z)) ? 2 : -1;
    if (m.type === 'R') return m.end ? (z >= 8.5 ? 3 : -1) : every(m.km, stepOther(z)) ? 4 : -1;
    return m.end ? (z >= 9.5 ? 5 : -1) : every(m.km, stepOther(z)) ? 6 : -1;
  }
  function roundness(km) { return km % 50 === 0 ? 0 : km % 20 === 0 ? 1 : km % 10 === 0 ? 2 : km % 5 === 0 ? 3 : 4; }
  // Cartel grande con el nombre solo al principio y al final de autovías, autopistas y nacionales; el resto, solo el km
  function bigSign(m) { return m.end && (m.type === 'A' || m.type === 'N'); }
  function labelOf(m) { return bigSign(m) ? m.road + '·' + K.formatKm(m.km) : K.formatKm(m.km); }
  function screenRect(sel) {
    var n = document.querySelector(sel);
    if (!n || n.hidden) return null;
    var r = n.getBoundingClientRect();
    return [r.left, r.top, r.right, r.bottom];
  }
  function overlaps(a, b) { return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]; }

  function renderMarkers() {
    if (!C) return;
    var z = map.getZoom(), size = map.getSize(), b = map.getBounds().pad(0.1);
    var cand = [], seen = {};
    function consider(i) {
      if (seen[i]) return;
      seen[i] = 1;
      var m = allMarkers[i];
      if (!b.contains([m.lat, m.lon])) return;
      var p = priority(m, z);
      if (p >= 0) cand.push([p, roadWeight[m.road] || 0, roundness(m.km), i]);
    }
    var la0 = Math.floor(b.getSouth() / MCELL), la1 = Math.floor(b.getNorth() / MCELL);
    var lo0 = Math.floor(b.getWest() / MCELL), lo1 = Math.floor(b.getEast() / MCELL);
    if (z >= 10.5 && (la1 - la0 + 1) * (lo1 - lo0 + 1) < 8000) {
      for (var a = la0; a <= la1; a++) for (var c = lo0; c <= lo1; c++) (mGrid[a + ':' + c] || []).forEach(consider);
    } else {
      farList.forEach(consider);
      if (hlRoad) (byRoadIdx[hlRoad] || []).forEach(consider);
    }
    cand.sort(function (x, y) { return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });

    // Antisolape: huecos ocupados en una rejilla de pantalla; la cabecera y la ficha tapan el mapa
    var CPX = 32, occ = {}, want = {}, n = 0;
    var blocked = [screenRect('.top'), screenRect('#sheet'), screenRect('.map-ctrls')].filter(Boolean);
    (favSpots || []).forEach(function (p) { // las estrellas de favoritos no se tapan
      var q = map.latLngToContainerPoint(p);
      blocked.push([q.x - 14, q.y - 14, q.x + 14, q.y + 14]);
    });
    function free(r) {
      for (var x = Math.floor(r[0] / CPX); x <= Math.floor(r[2] / CPX); x++) for (var y = Math.floor(r[1] / CPX); y <= Math.floor(r[3] / CPX); y++) {
        var list = occ[x + ':' + y];
        if (list) for (var k = 0; k < list.length; k++) if (overlaps(r, list[k])) return false;
      }
      return true;
    }
    function take(r) {
      for (var x = Math.floor(r[0] / CPX); x <= Math.floor(r[2] / CPX); x++) for (var y = Math.floor(r[1] / CPX); y <= Math.floor(r[3] / CPX); y++) {
        (occ[x + ':' + y] || (occ[x + ':' + y] = [])).push(r);
      }
    }
    // Al acercar se pierde de qué carretera es cada número: desde zoom 11 cada carretera visible lleva su nombre en
    // al menos un PK (el más importante que quepa), cada 10 km desde zoom 12,5 y en todos desde zoom 14.
    var named = {};
    function place(m, label, big) {
      var pt = map.latLngToContainerPoint([m.lat, m.lon]);
      var w = label.length * (big ? 7.4 : 6.6) + (m.type === 'R' ? 16 : 10), h = m.type === 'A' ? (big ? 27 : 23) : (big ? 22 : 19);
      var pd = dm(), r = [pt.x - w / 2 - 6 * pd, pt.y - h / 2 - 5 * pd, pt.x + w / 2 + 6 * pd, pt.y + h / 2 + 5 * pd];
      if (r[0] < 0 || r[2] > size.x || r[1] < 0 || r[3] > size.y) return false; // solo etiquetas enteras
      if (blocked.some(function (br) { return overlaps(r, br); }) || !free(r)) return false;
      take(r);
      return true;
    }
    for (var j = 0, maxPk = Math.round(MAX_PK / dm()); j < cand.length && n < maxPk; j++) {
      var m = allMarkers[cand[j][3]], big = bigSign(m), label = labelOf(m), full = m.road + '·' + K.formatKm(m.km);
      var wantName = !big && z >= 11 && (!named[m.road] || z >= 14 || (z >= 12.5 && m.km % 10 === 0));
      if (wantName && place(m, full, false)) label = full;
      else if (!place(m, label, big)) continue;
      if (label === full) named[m.road] = true;
      want[cand[j][3]] = { label: label, prio: cand[j][0] };
      n++;
    }

    Object.keys(markerCache).forEach(function (i) {
      var mc = markerCache[i];
      if (!want[i] || want[i].label !== mc.label || mc.hl !== (allMarkers[i].road === hlRoad)) { pkLayer.removeLayer(mc.mk); delete markerCache[i]; }
    });
    Object.keys(want).forEach(function (i) {
      if (markerCache[i]) return;
      var m = allMarkers[i], hl = m.road === hlRoad;
      var outer = document.createElement('span'), shape = document.createElement('span');
      outer.className = 'pk pk-' + m.type + (bigSign(m) ? ' big' : '') + (hl ? ' hl' : '');
      outer.title = m.road + ' km ' + K.formatKm(m.km);
      shape.className = 'pk-s';
      shape.textContent = want[i].label;
      outer.appendChild(shape);
      var mk = L.marker([m.lat, m.lon], { icon: L.divIcon({ className: 'pk-icon', html: outer, iconSize: null }), keyboard: false,
        riseOnHover: true, zIndexOffset: (7 - want[i].prio) * 100 });
      mk.on('click', function () {
        var d = m.road === selectedRoad ? dir : 0;
        var res = C.locate(m.road, m.km, d).sort(function (x, y) {
          return K.distance([x.lat, x.lon], [m.lat, m.lon]) - K.distance([y.lat, y.lon], [m.lat, m.lon]);
        });
        if (res.length) showResult(res, true);
      });
      markerCache[i] = { mk: mk.addTo(pkLayer), label: want[i].label, hl: hl };
    });
  }
  map.on('moveend', renderMarkers);

  // La carretera marcada se pinta con el color de sus PK (el lima queda solo para los límites de provincia)
  var TYPE_COLOR = { A: '#2F6BFF', N: '#FF4B3E', R: '#17A04A', P: '#F2D600' };
  var roadLine = L.layerGroup().addTo(map);
  function highlightRoad(name) {
    hlRoad = name;
    roadLine.clearLayers();
    if (name && C) {
      C.lines(name).forEach(function (pts) {
        L.polyline(pts, { color: '#0B0B0B', weight: 8, opacity: 0.5, interactive: false }).addTo(roadLine);
        L.polyline(pts, { color: TYPE_COLOR[C.typeOf(name)] || '#8F8F8F', weight: 4, opacity: 0.95, interactive: false }).addTo(roadLine);
      });
    }
    dropMarkers();
    renderMarkers();
  }

  var targetMarker = null;
  function setTarget(lat, lon) {
    if (targetMarker) map.removeLayer(targetMarker);
    targetMarker = L.marker([lat, lon], {
      icon: L.divIcon({ className: 'pk-icon', html: '<span class="target"></span>', iconSize: [30, 30], iconAnchor: [15, 34] }),
      interactive: false, zIndexOffset: 1000, keyboard: false,
    }).addTo(map);
  }

  // ---------- Carga de provincias ----------
  function rebuild() {
    C = K.create(index, provData);
    infoCacheReset();
    indexMarkers();
    drawOutline();
    renderFavMarkers();
    if (selectedRoad) highlightRoad(selectedRoad); else renderMarkers();
    renderSettingsList();
  }
  function infoCacheReset() { /* C nuevo => cachés nuevas */ }

  function loadProvince(code, quiet) {
    if (provData[code]) return Promise.resolve(true);
    provState[code] = 'loading';
    renderSettingsList();
    return S.getProvince(code, index.v).then(function (d) {
      provData[code] = d;
      provState[code] = 'ok';
      loadProvincePlaces(code);
      return true;
    }).catch(function () {
      provState[code] = 'error';
      if (!quiet) toast('No se pudo descargar ' + provByCode[code].name + (navigator.onLine ? '' : ' (sin conexión)'), 3500);
      renderSettingsList();
      return false;
    });
  }
  function addProvince(code, opts) {
    opts = opts || {};
    if (selected.indexOf(code) < 0) { selected.push(code); saveSelected(); }
    if (!opts.quiet) toast('Descargando ' + provByCode[code].name + '…', 8000);
    return loadProvince(code).then(function (ok) {
      if (ok) {
        rebuild();
        if (!opts.quiet) toast(provByCode[code].name + ' lista' + (opts.suffix || ''));
      }
      return ok;
    });
  }
  function removeProvince(code) {
    selected = selected.filter(function (c) { return c !== code; });
    saveSelected();
    delete provData[code];
    delete provState[code];
    S.removeProvince(code);
    dropProvincePlaces(code);
    rebuild();
  }
  function downloadButton(code, then) {
    return el('button', {
      type: 'button', class: 'dl', text: 'Descargar ' + provByCode[code].name,
      onclick: function () { addProvince(code).then(function (ok) { if (ok && then) then(); }); },
    });
  }

  // ---------- Topónimos: municipios, pueblos y parajes (Nomenclátor Geográfico Básico del IGN) ----------
  // Los municipios de toda España se cargan al empezar a escribir; los pueblos de cada provincia se descargan con
  // ella; los parajes son una descarga opcional por provincia (Configuración › Provincias).
  var placesMeta = null, placesMetaP = null, placeLists = {};
  var parajesOn = (function () {
    var v = S.readJSON('parajes', []);
    return Array.isArray(v) ? v.filter(function (c, i) { return typeof c === 'string' && /^[A-Z]{1,2}$/.test(c) && v.indexOf(c) === i; }) : [];
  })();
  function metaOk(m) { return !!m && /^\d{8,12}$/.test(String(m.v)) && !!m.sizes && typeof m.sizes === 'object' ? m : null; }
  function loadPlacesMeta() {
    if (placesMetaP) return placesMetaP;
    var local = S.loadJSON('data/lugares.json').then(metaOk, function () { return null; });
    // APK: la web puede tener topónimos más nuevos que los incluidos en la app
    var remote = IS_NATIVE ? S.loadJSON(CFG.remoteBase + 'data/lugares.json').then(metaOk, function () { return null; }) : Promise.resolve(null);
    placesMetaP = Promise.all([local, remote]).then(function (r) {
      placesMeta = r[1] && (!r[0] || r[1].v > r[0].v) ? r[1] : r[0];
      return placesMeta;
    });
    placesMetaP.then(function (m) { if (!m) placesMetaP = null; }); // sin conexión: se reintenta más tarde
    return placesMetaP;
  }
  var placePending = {};
  function loadPlaces(kind, code) {
    var id = kind + ':' + (code || '');
    if (placeLists[id]) return Promise.resolve(placeLists[id]);
    if (placePending[id]) return placePending[id];
    var p = placePending[id] = loadPlacesMeta().then(function (m) {
      if (m && kind !== 'municipios' && !m.sizes[code]) throw new Error('sin datos');
      return S.getPlaces(kind, code, m && m.v);
    }).then(function (d) {
      placeLists[id] = K.placeEntries(d, kind);
      return placeLists[id];
    });
    p.then(function () { delete placePending[id]; }, function () { delete placePending[id]; });
    return p;
  }
  // Pueblos de las provincias elegidas y sus parajes (si se pidieron); sin aviso si falla (no es imprescindible)
  function loadProvincePlaces(code) {
    if (!isPremium()) return Promise.resolve(); // municipios, pueblos y parajes son PRO: en gratis ni se descargan
    var jobs = [loadPlaces('lugares', code).catch(function () { return null; })];
    if (parajesOn.indexOf(code) >= 0) jobs.push(loadPlaces('parajes', code).catch(function () { return null; }));
    else if (autoPkgOn()) jobs.push(autoPackage(code)); // con PRO, la provincia trae todo: municipios, parajes y cámaras
    return Promise.all(jobs).then(function () { if (document.activeElement === roadInput) renderSuggest(); });
  }
  function dropProvincePlaces(code) {
    delete placeLists['lugares:' + code];
    delete placeLists['parajes:' + code];
    S.removePlaces('lugares', code);
    S.removePlaces('parajes', code);
    setParajes(code, false);
  }
  function setParajes(code, on) {
    parajesOn = parajesOn.filter(function (c) { return c !== code; });
    if (on) parajesOn.push(code);
    S.writeJSON('parajes', parajesOn);
    if (typeof syncPackage === 'function') { syncPackage(); renderCams(); loadAvisos(false); }
  }
  var parajesState = {}; // code -> 'loading' | 'error'
  // Con el marco PRO el «paquete» de una provincia (parajes + cámaras) se baja solo con ella; en Opciones se puede apagar
  var pkgAuto = S.readJSON('pkgauto', true) !== false;
  function autoPkgOn() { return framework() && isPremium() && pkgAuto; }
  function pkgSize(code) {
    return (placesMeta && placesMeta.sizes[code] ? placesMeta.sizes[code][1] : 0) + (camMeta && camMeta.sizes[code] ? camMeta.sizes[code][1] : 0) + (aguaMeta && aguaMeta.sizes[code] ? aguaMeta.sizes[code][1] : 0);
  }
  function autoPackage(code) {
    if (parajesState[code] === 'loading' || parajesOn.indexOf(code) >= 0) return Promise.resolve();
    parajesState[code] = 'loading';
    renderSettingsList();
    return Promise.all([
      loadPlacesMeta().then(function (m) { return m && m.sizes[code] ? loadPlaces('parajes', code) : null; }),
      loadCams(code).catch(function () { return null; }),
      loadAgua(code).catch(function () { return null; }),
    ]).then(function () {
      delete parajesState[code];
      setParajes(code, true);
      renderSettingsList();
      if (document.activeElement === roadInput) renderSuggest();
    }, function () {
      parajesState[code] = 'error';
      renderSettingsList();
    });
  }
  function toggleParajes(code) {
    if (!isPremium()) { showPremium('Los parajes son una función PRO.'); return; }
    if (parajesOn.indexOf(code) >= 0) {
      setParajes(code, false);
      delete placeLists['parajes:' + code];
      S.removePlaces('parajes', code);
      toast('Parajes de ' + provByCode[code].name + ' borrados');
      renderSettingsList();
      return;
    }
    parajesState[code] = 'loading';
    renderSettingsList();
    loadPlaces('parajes', code).then(function (list) {
      delete parajesState[code];
      setParajes(code, true);
      toast(list.length.toLocaleString('es-ES') + ' parajes de ' + provByCode[code].name + ' listos para buscar');
      renderSettingsList();
    }, function () {
      parajesState[code] = 'error';
      toast('No se pudieron descargar los parajes' + (navigator.onLine ? '' : ' (sin conexión)'));
      renderSettingsList();
    });
  }
  // Sugerencias solo de las provincias descargadas (los municipios de fuera solo se usan para avisar)
  function placeHits(q) {
    if (!isPremium()) return [];
    var lists = Object.keys(placeLists).map(function (k) {
      return k === 'municipios:' ? placeLists[k].filter(function (e) { return provData[e.prov]; }) : placeLists[k];
    });
    // Nombres repetidos (varios «Camino de…»): como mucho dos de cada tipo
    var seenN = {};
    return K.searchPlaces(lists, q, 40).filter(function (p) {
      var k = p.n + '|' + p.t;
      seenN[k] = (seenN[k] || 0) + 1;
      return seenN[k] <= 2;
    }).slice(0, 8);
  }
  // Nombre completo de un municipio de una provincia no descargada: se avisa y se ofrece descargarla (como con los PK)
  function outsidePlace(q) {
    var k = K.key(q);
    if (k.length < 3 || !placeLists['municipios:'] || placeHits(q).some(function (p) { return K.key(p.n) === k; })) return null;
    return K.searchPlaces([placeLists['municipios:']], q, 8).filter(function (p) { return !provData[p.prov] && provByCode[p.prov] && K.key(p.n) === k; })[0] || null;
  }
  function warnOutside(p) {
    setInfo([
      el('span', null, [el('b', { text: p.n }), ' está en ', el('b', { text: provByCode[p.prov].name }), ', una zona que no tienes descargada.']),
      downloadButton(p.prov, function () { pickPlace(p); }),
    ], true);
  }
  function placeSub(p) {
    var prov = provByCode[p.prov] ? provByCode[p.prov].name : '';
    return p.rank === 2 ? p.t : p.rank === 0 ? prov : p.t === 'Entidad singular' || p.t === 'Núcleos de población' ? 'Pueblo · ' + prov : p.t + ' · ' + prov;
  }
  function placeChip(p) {
    return el('button', { type: 'button', class: 'chip place' + (p.rank === 2 ? ' paraje' : ''), role: 'option', onclick: function () { pickPlace(p); } }, [
      el('span', { class: 'pin', text: p.rank === 2 ? '⛰️' : '📍' }),
      el('span', { text: p.n }),
      el('small', { text: placeSub(p) }),
    ]);
  }
  function pickPlace(p) {
    roadInput.value = p.n;
    kmInput.value = '';
    selectedRoad = null; dir = 0;
    renderDir(); highlightRoad(null);
    suggestBox.hidden = true;
    $('clearRoad').hidden = false;
    roadInput.blur();
    setInfo(null);
    showCoord(p.lat, p.lon, p.rank === 0 ? joinDot(['Municipio', placeSub(p)]) : placeSub(p) || p.t, false, p.n);
  }

  // ---------- Buscador ----------
  var roadInput = $('road'), kmInput = $('km'), suggestBox = $('suggest'), info = $('info'), dirBtn = $('dirBtn');
  var selectedRoad = null, dir = 0;

  function setInfo(nodes, isErr) {
    clear(info);
    if (!nodes) { info.hidden = true; return; }
    // El texto va junto en un bloque; los botones de descarga, aparte
    var msg = null;
    (Array.isArray(nodes) ? nodes : [nodes]).forEach(function (n) {
      if (n == null) return;
      if (n.nodeType === 1 && (n.tagName === 'BUTTON' || n.classList.contains('seg'))) { info.appendChild(n); msg = null; return; }
      if (!msg) { msg = el('span'); info.appendChild(msg); }
      msg.appendChild(typeof n === 'string' ? document.createTextNode(n) : n);
    });
    info.classList.toggle('err', !!isErr);
    info.hidden = false;
  }
  function rangeText(rs) { return rs.map(function (r) { return r[0] === r[1] ? String(r[0]) : r[0] + '–' + r[1]; }).join(', '); }
  // Solo los tramos de las provincias descargadas (de las demás solo se avisa al buscar un km concreto)
  function roadInfoLine(name) {
    var inf = C.roadInfo(name);
    if (!inf) return null;
    if (!inf.mine.length) return [el('span', null, ['La ', el('b', { text: name }), ' no pasa por tus provincias. Escribe un km para saber dónde está.'])];
    var list = inf.mine.slice(0, 5);
    var out = list.map(function (p) {
      return el('span', { class: 'seg' }, [el('b', { text: p.name }), ' km ' + rangeText(p.ranges)]);
    });
    if (inf.mine.length > list.length) out.push(el('span', { class: 'seg off', text: '+ ' + (inf.mine.length - list.length) + ' de tus provincias' }));
    return out;
  }

  function chip(name) {
    var inf = C.roadInfo(name);
    return el('button', {
      type: 'button', class: 'chip' + (inf.loaded ? '' : ' off'), role: 'option',
      onclick: function () { pickRoad(name, true); },
    }, [
      el('span', { class: 'dot ty-' + inf.type }),
      el('span', { text: name }),
      el('small', { text: inf.min === inf.max ? 'km ' + inf.min : 'km ' + inf.min + '–' + inf.max }),
    ]);
  }

  function renderSuggest() {
    var val = roadInput.value;
    $('clearRoad').hidden = !val;
    clear(suggestBox);
    if (!C || looksLikeCoords(val)) { suggestBox.hidden = true; return; }
    var list = C.suggest(val, 20);
    if (selectedRoad && C.resolveRoad(val) === selectedRoad) list = list.filter(function (n) { return n !== selectedRoad; }).slice(0, 8);
    // Municipios, pueblos y parajes en la misma casilla: con letras solas van primero; con números, las carreteras
    var allowed = isPremium();
    var places = allowed && /[A-Za-zÀ-ÿ]{2}/.test(val) && !selectedRoad ? placeHits(val) : [];
    if (allowed && /[A-Za-zÀ-ÿ]{2}/.test(val) && !placeLists['municipios:']) loadPlaces('municipios').then(function () { roadInput.dispatchEvent(new Event('input')); }, function () { /* sin conexión */ });
    var chips = list.map(chip), pchips = places.map(placeChip);
    (/\d/.test(val) ? chips.concat(pchips) : pchips.concat(chips)).forEach(function (n) { suggestBox.appendChild(n); });
    // En gratis, una sola sugerencia con candado cuando no hay carreteras que coincidan
    if (!allowed && !selectedRoad && !list.length && /[A-Za-zÀ-ÿ]{3}/.test(val)) {
      suggestBox.appendChild(el('button', { type: 'button', class: 'chip lockchip', role: 'option', onclick: function () { showPremium('Buscar municipios, pueblos y parajes es una función PRO.'); } }, [
        el('span', { class: 'pin', text: '🔒' }), el('span', { text: 'Municipios y parajes' }), el('small', { text: 'PRO' }),
      ]));
    }
    suggestBox.hidden = !suggestBox.firstChild || document.activeElement !== roadInput;
  }
  function looksLikeCoords(v) { return /^\s*(https?:|geo:|[NSEWO]?\s*-?\d{1,3}[.,°º ]\d)/i.test(v) && !C.resolveRoad(v) && !C.parseQuery(v).road; }

  function renderDir() {
    var inf = selectedRoad && C && C.roadInfo(selectedRoad);
    var show = !!(inf && inf.dual);
    dirBtn.hidden = !show;
    if (!show) { dir = 0; return; }
    var up = K.cardinal(inf.heading), down = K.cardinal(inf.heading + 180);
    dirBtn.textContent = dir === 1 ? '↑ ' + up : dir === -1 ? '↓ ' + down : '⇅';
    dirBtn.classList.toggle('set', dir !== 0);
    dirBtn.setAttribute('aria-label', dir === 1 ? 'Sentido km creciente, hacia ' + up : dir === -1 ? 'Sentido km decreciente, hacia ' + down : 'Ambos sentidos');
  }

  function pickRoad(name, focusKm) {
    selectedRoad = name;
    roadInput.value = name;
    dir = 0;
    renderDir();
    highlightRoad(name);
    suggestBox.hidden = true;
    $('clearRoad').hidden = false;
    setInfo(roadInfoLine(name));
    if (focusKm) kmInput.focus();
  }

  roadInput.addEventListener('input', function () {
    if (!C) return;
    var r = C.resolveRoad(roadInput.value) || C.parseQuery(roadInput.value).road;
    if (r !== selectedRoad) { selectedRoad = r; dir = 0; renderDir(); highlightRoad(r); }
    renderSuggest();
    var out = !selectedRoad && !/\d/.test(roadInput.value) && outsidePlace(roadInput.value);
    if (selectedRoad) setInfo(roadInfoLine(selectedRoad));
    else if (out) warnOutside(out);
    else setInfo(null);
  });
  // Nombres largos (municipios, parajes): la letra de la casilla se reduce poco a poco hasta 14 px; a partir de ahí el
  // texto se desplaza como siempre. En iPhone, mientras se escribe, nunca baja de 16 px (por debajo, Safari hace zoom).
  var fitCtx = document.createElement('canvas').getContext('2d');
  function fitRoad() {
    var cs = getComputedStyle(roadInput), text = roadInput.value.toUpperCase();
    var max = 18, min = IS_IOS && document.activeElement === roadInput ? 16 : 14, size = max;
    var avail = roadInput.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 4;
    if (text && avail > 0) {
      fitCtx.font = '700 ' + max + 'px ' + cs.fontFamily;
      var w = fitCtx.measureText(text).width + text.length * 0.5;
      if (w > avail) size = Math.max(min, Math.floor((max * avail / w) * 2) / 2);
    }
    roadInput.style.fontSize = size === max ? '' : size + 'px';
  }
  // También cuando la app cambia el texto (al elegir un lugar, un favorito, un PK del mapa…)
  (function () {
    var desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (!desc || !desc.set) return;
    Object.defineProperty(roadInput, 'value', { configurable: true,
      get: function () { return desc.get.call(this); },
      set: function (v) { desc.set.call(this, v); fitRoad(); } });
  })();
  roadInput.addEventListener('input', fitRoad);
  // Antes de que el iPhone decida si hace zoom al tocar la casilla
  roadInput.addEventListener('pointerdown', function () { if (IS_IOS && parseFloat(roadInput.style.fontSize) < 16) roadInput.style.fontSize = '16px'; });
  roadInput.addEventListener('blur', function () { setTimeout(fitRoad, 0); });
  window.addEventListener('resize', fitRoad);
  roadInput.addEventListener('focus', function () {
    fitRoad();
    renderSuggest();
  });
  roadInput.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== roadInput) suggestBox.hidden = true; }, 200); });
  roadInput.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    var q = C.parseQuery(roadInput.value);
    if (q.road && isFinite(q.km)) { pickRoad(q.road, false); kmInput.value = K.formatKm(q.km); search(); return; }
    if (q.road) { pickRoad(q.road, true); return; }
    if (KC.parse(roadInput.value)) { search(); return; }
    var first = C.suggest(roadInput.value, 1)[0];
    var place = /\d/.test(roadInput.value) ? null : placeHits(roadInput.value)[0];
    var out = place || first ? null : outsidePlace(roadInput.value);
    if (out) warnOutside(out);
    else if (place && (!first || C.resolveRoad(roadInput.value) !== first)) pickPlace(place);
    else if (first) pickRoad(first, true);
  });
  $('clearRoad').addEventListener('click', function () {
    roadInput.value = ''; kmInput.value = ''; selectedRoad = null; dir = 0;
    renderDir(); highlightRoad(null); setInfo(null); closeSheet();
    roadInput.focus();
  });
  dirBtn.addEventListener('click', function () {
    dir = dir === 0 ? 1 : dir === 1 ? -1 : 0;
    renderDir();
    if (current && current.road === selectedRoad && kmInput.value.trim()) search();
  });
  $('searchForm').addEventListener('submit', function (e) { e.preventDefault(); search(); });

  function search() {
    if (!C) return;
    var raw = roadInput.value.trim();
    var q = C.parseQuery(raw);
    var road = selectedRoad || q.road;
    // ¿Coordenadas o enlace?
    if (!road) {
      var co = KC.parse(raw);
      if (co) { searchCoords(co); return; }
      road = C.suggest(raw, 1)[0];
      var place = /\d/.test(raw) ? null : placeHits(raw)[0];
      if (place && !C.resolveRoad(raw)) { pickPlace(place); return; }
      var out = !road && !/\d/.test(raw) ? outsidePlace(raw) : null;
      if (out) { warnOutside(out); return; }
    }
    var km = K.parseKm(kmInput.value);
    if (!isFinite(km) && q.road && isFinite(q.km)) { km = q.km; road = q.road; }
    if (!road) { setInfo('No encuentro esa carretera, lugar ni coordenadas.', true); roadInput.focus(); return; }
    if (road !== selectedRoad) pickRoad(road, false);
    var inf = C.roadInfo(road);
    if (!kmInput.value.trim()) {
      setInfo(roadInfoLine(road));
      kmInput.focus();
      var ls = C.lines(road);
      if (ls.length) fitBounds(L.latLngBounds([].concat.apply([], ls)));
      return;
    }
    if (!isFinite(km)) { setInfo('Km no válido. Ejemplos: 44 · 44,3 · 44+300', true); kmInput.focus(); return; }
    var res = C.locate(road, km, dir);
    if (!res.length) {
      var where = C.provincesForKm(road, km);
      var missing = where.filter(function (p) { return !p.loaded; });
      if (missing.length) {
        setInfo([
          el('span', null, ['La ', el('b', { text: road }), ' km ' + K.formatKm(km) + ' está en ', el('b', { text: missing.map(function (p) { return p.name; }).join(' / ') }), ', fuera de tus provincias.']),
          downloadButton(missing[0].prov, search),
        ], true);
      } else {
        var mineHere = where.filter(function (p) { return p.loaded; });
        var tramos = inf.mine.length ? ' Tramos en tus provincias: ' + inf.mine.map(function (p) { return p.name + ' ' + rangeText(p.ranges); }).join(' · ') : '';
        setInfo([el('span', null, mineHere.length ?
          ['No hay hitos cerca del km ' + K.formatKm(km) + ' de la ', el('b', { text: road }), ' en ' + mineHere.map(function (p) { return p.name; }).join(' / ') + '.' + tramos] :
          ['El km ' + K.formatKm(km) + ' de la ', el('b', { text: road }), ' no existe.' + tramos])], true);
      }
      return;
    }
    setInfo(roadInfoLine(road));
    roadInput.blur(); kmInput.blur();
    showResult(res, false);
  }

  function searchCoords(co) {
    if (co.short) { resolveShortLink(roadInput.value.trim()); return; }
    roadInput.blur();
    showCoord(co.lat, co.lon, co.format);
  }

  // Enlaces cortos de Google (maps.app.goo.gl): no llevan coordenadas. En la app Android se resuelven
  // con una petición nativa solo a ese dominio; en la web se pide el enlace completo.
  function resolveShortLink(url) {
    var http = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
    if (!IS_NATIVE || !http || !/^https:\/\/maps\.app\.goo\.gl\/[A-Za-z0-9_-]{4,40}$/.test(url)) {
      setInfo('Los enlaces cortos de Google Maps no incluyen las coordenadas. Ábrelo, pulsa «Compartir → Copiar» en el punto o copia las coordenadas y pégalas aquí.', true);
      return;
    }
    toast('Leyendo el enlace…');
    http.get({ url: url, responseType: 'text', connectTimeout: 8000, readTimeout: 8000 }).then(function (r) {
      var finalUrl = String(r && r.url || '');
      var host = '';
      try { host = new URL(finalUrl).hostname; } catch (e) { /* */ }
      var co = /(^|\.)google\.[a-z.]+$|(^|\.)goo\.gl$/.test(host) ? KC.parse(finalUrl) : null;
      if (co && !co.short) showCoord(co.lat, co.lon, 'Google Maps');
      else setInfo('No he podido leer las coordenadas de ese enlace. Copia las coordenadas y pégalas aquí.', true);
    }).catch(function () { setInfo('Sin conexión para leer el enlace corto. Pega las coordenadas directamente.', true); });
  }

  // ---------- Ficha de resultado ----------
  var current = null, alternatives = [], altIdx = 0;

  function navLinks(lat, lon) {
    var ll = lat.toFixed(6) + ',' + lon.toFixed(6);
    return {
      google: 'https://www.google.com/maps/dir/?api=1&destination=' + ll + '&travelmode=driving',
      apple: 'https://maps.apple.com/?daddr=' + ll + '&dirflg=d',
      view: 'https://www.google.com/maps/search/?api=1&query=' + ll,
    };
  }
  function dirLabel(r) {
    if (!r.dir) return '';
    var inf = C.roadInfo(r.road);
    return (r.dir === 1 ? '↑ ' + K.cardinal(inf.heading) : '↓ ' + K.cardinal(inf.heading + 180));
  }
  function label(r) {
    if (r.me && r.near[0]) return r.near[0].road + ' km ' + K.formatKm(round1(r.near[0].km)) + ' ≈ (mi ubicación)';
    if (r.place) return r.place + ' · ' + fmtLL(r.lat, r.lon);
    if (r.coord) return fmtLL(r.lat, r.lon);
    return r.road + ' km ' + K.formatKm(r.km) + (r.exact ? '' : ' ≈') + (r.dir ? ' (' + dirLabel(r) + ')' : '');
  }

  function showResult(list, fromMap) {
    if (!list || !list.length) return;
    alternatives = list; altIdx = 0;
    if (fromMap && list[0].road !== selectedRoad) {
      selectedRoad = list[0].road; roadInput.value = selectedRoad; dir = list[0].dir || 0;
      renderDir(); highlightRoad(selectedRoad); setInfo(roadInfoLine(selectedRoad)); suggestBox.hidden = true;
      $('clearRoad').hidden = false;
    }
    if (fromMap) kmInput.value = K.formatKm(list[0].km);
    renderResult();
    addRecent(current);
    // El mismo km en varios sitios: se ven todos en el mapa (con su número) para elegir el que se busca
    if (list.length > 1 && !fromMap) {
      fitBounds(L.latLngBounds(list.map(function (a) { return [a.lat, a.lon]; })).pad(0.3));
      toast('Este km aparece en ' + list.length + ' sitios: pulsa en el mapa el que buscas', 4000);
    }
  }

  // Un punto (pulsado en el mapa, coordenadas, favorito o mi ubicación): sus 3 PK más cercanos van en la misma ficha
  function coordResult(lat, lon, format, isMe, acc) {
    return { coord: true, me: !!isMe, lat: lat, lon: lon, format: format, acc: acc, near: C ? C.nearest(lat, lon, 3000, 3) : [] };
  }
  // place: nombre del municipio, pueblo, paraje o favorito (se muestra en grande en lugar de las coordenadas)
  function showCoord(lat, lon, format, fromTap, place) {
    alternatives = [coordResult(lat, lon, format)]; altIdx = 0;
    if (place) alternatives[0].place = place;
    if (!fromTap) setInfo(null);
    renderResult(fromTap);
    if (!fromTap) addRecent(current); // al pulsar el mapa no se llena «Recientes» ni se mueve el mapa
  }
  // Tras descargar la provincia del punto, se recalculan sus PK cercanos
  function refreshCoord() {
    if (!current || !current.coord) return;
    current.near = C.nearest(current.lat, current.lon, 3000, 3);
    renderResult(true);
  }

  // Distancia en línea recta y rumbo desde mi última posición (si es de hace menos de 10 minutos)
  var me = null, locked = false, lockedAt = 0;
  function fromMe(lat, lon) {
    if (!me || Date.now() - me.t > 600000) return '';
    var d = K.distance([me.lat, me.lon], [lat, lon]);
    return d < 30 ? '' : 'a ' + K.formatDist(d) + ' de ti (' + K.cardinal(K.bearing([me.lat, me.lon], [lat, lon])) + ')';
  }
  function round1(km) { return Math.round(km * 10) / 10; }
  function hhmm(t) { var d = new Date(t); return d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); }
  function joinDot(parts) { return parts.filter(Boolean).join(' · '); }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

  function openNear(n) {
    var km = round1(n.km), loc = C.locate(n.road, km, 0);
    showResult(loc.length ? loc : [{ road: n.road, km: km, dir: 0, lat: n.lat, lon: n.lon, exact: false }], true);
  }
  function renderNear(r) {
    var box = $('nearList'), msg = $('sheetMsg');
    clear(box); clear(msg);
    box.hidden = msg.hidden = true;
    if (!r.coord) return;
    var list = r.me && r.near.length ? r.near.slice(1) : r.near, seenR = {}, two = [];
    list.forEach(function (n) { if (!seenR[n.road] && two.length < 2) { seenR[n.road] = 1; two.push(n); } }); // solo dos carreteras distintas
    if (r.me && r.near.length) box.appendChild(el('div', { class: 'nl-ll', text: '📍 ' + fmtLL(r.lat, r.lon) }));
    two.forEach(function (n) {
      box.appendChild(el('button', { type: 'button', class: 'nl', title: 'Ver este PK', onclick: function () { openNear(n); } }, [
        el('span', { class: 'dot ty-' + C.typeOf(n.road) }), el('span', { class: 'nl-p' }, [el('b', { text: n.road }), '/' + K.formatKm(round1(n.km)) + ' ≈']),
        el('span', { class: 'nl-d', text: K.formatDist(n.d) }),
      ]));
    });
    var cc = camChip(r.lat, r.lon);
    if (cc) box.appendChild(cc);
    box.hidden = !box.firstChild;
    var prov = borders && borders.provinceAt(r.lat, r.lon);
    if (prov && !provData[prov]) {
      msg.appendChild(el('span', { text: (r.me ? 'Estás en ' : 'Este punto está en ') + provByCode[prov].name + ', que no está descargada.' }));
      msg.appendChild(downloadButton(prov, refreshCoord));
    } else if (!prov) msg.textContent = 'Fuera de España: no hay PK, pero puedes ir hasta allí.';
    else if (!r.near.length) msg.textContent = 'No hay ninguna carretera con PK a menos de 3 km.';
    msg.hidden = !msg.firstChild;
  }

  function renderResult(keepView) {
    var r = current = alternatives[altIdx];
    var rr = $('resRoad'), km = $('resKm'), sub = $('resSub'), n0 = r.coord && r.near[0];
    clear(km); clear(sub);
    var bigMe = !!(r.me && n0);
    km.classList.toggle('is-coord', !!r.coord && !bigMe && !r.place);
    $('resLock').hidden = !bigMe;
    $('resLock').classList.toggle('on', bigMe && locked);
    $('resLock').setAttribute('aria-pressed', bigMe && locked ? 'true' : 'false');
    $('sheet').classList.toggle('locked', bigMe && locked);
    if (bigMe) {
      // Mi ubicación: el PK más cercano en grande (con «Bloquear» queda fijo para dar el aviso circulando)
      rr.textContent = n0.road;
      rr.className = 'res-road ty-' + C.typeOf(n0.road);
      km.appendChild(document.createTextNode('km ' + K.formatKm(round1(n0.km))));
      km.appendChild(el('span', { class: 'approx', text: '≈' }));
      sub.textContent = joinDot([locked ? '🔒 Bloqueado a las ' + hhmm(lockedAt) : 'Tu ubicación', 'a ' + K.formatDist(n0.d), r.acc ? 'GPS ±' + Math.round(r.acc) + ' m' : '']);
    } else if (r.place) {
      rr.textContent = '📍';
      rr.className = 'res-road coord';
      km.textContent = r.place;
      sub.textContent = joinDot([r.format, fmtLL(r.lat, r.lon), fromMe(r.lat, r.lon)]);
    } else if (r.coord) {
      rr.textContent = r.me ? '🧭' : '📍';
      rr.className = 'res-road coord';
      km.textContent = fmtLL(r.lat, r.lon);
      sub.textContent = joinDot([cap(r.me ? 'tu ubicación' : r.format), r.me && r.acc ? 'GPS ±' + Math.round(r.acc) + ' m' : '', r.me ? '' : fromMe(r.lat, r.lon)]);
    } else {
      rr.textContent = r.road;
      rr.className = 'res-road ty-' + C.typeOf(r.road);
      km.appendChild(document.createTextNode('km ' + K.formatKm(r.km)));
      if (!r.exact) km.appendChild(el('span', { class: 'approx', text: '≈', title: 'Posición calculada entre hitos' }));
      sub.textContent = joinDot([fmtLL(r.lat, r.lon), r.dir ? dirLabel(r) : '', fromMe(r.lat, r.lon)]);
    }
    renderNear(r);
    var alt = $('altBtn');
    alt.hidden = alternatives.length < 2;
    if (alternatives.length > 1) alt.textContent = 'Este km aparece en ' + alternatives.length + ' sitios · ver otro (' + (altIdx + 1) + '/' + alternatives.length + ')';

    var links = navLinks(r.lat, r.lon);
    $('navGoogle').href = links.google;
    $('navApple').href = links.apple;
    $('navApple').hidden = !IS_APPLE;
    $('acts').classList.toggle('no-apple', !IS_APPLE);
    $('actWhats').href = 'https://wa.me/?text=' + encodeURIComponent(label(r) + '\n' + links.view);
    renderFav();

    var sheet = $('sheet');
    sheet.hidden = false;
    document.body.classList.add('sheet-open');
    if (r.me) { if (targetMarker) { map.removeLayer(targetMarker); targetMarker = null; } } else setTarget(r.lat, r.lon);
    drawAlternatives();
    if (!keepView) focusPoint(r.lat, r.lon, Math.max(map.getZoom(), 16));
    if (!r.me) try {
      history.replaceState(null, '', '#' + (r.coord ? '@' + r.lat.toFixed(6) + ',' + r.lon.toFixed(6) : encodeURIComponent(r.road) + '/' + r.km + (r.dir ? '/' + r.dir : '')));
    } catch (e) { /* */ }
  }
  $('altBtn').addEventListener('click', function () { altIdx = (altIdx + 1) % alternatives.length; renderResult(); });

  var altLayer = L.layerGroup().addTo(map);
  function drawAlternatives() {
    altLayer.clearLayers();
    if (alternatives.length < 2) return;
    alternatives.forEach(function (a, i) {
      if (i === altIdx) return;
      var pin = el('span', { class: 'altpin', text: String(i + 1), title: 'Otro sitio con este km (' + (i + 1) + '/' + alternatives.length + ')' });
      L.marker([a.lat, a.lon], { icon: L.divIcon({ className: 'pk-icon', html: pin, iconSize: null }), keyboard: false, zIndexOffset: 1500 })
        .on('click', function () { altIdx = i; renderResult(); }).addTo(altLayer);
    });
  }
  function closeSheet() {
    $('sheet').hidden = true;
    document.body.classList.remove('sheet-open');
    if (targetMarker) { map.removeLayer(targetMarker); targetMarker = null; }
    altLayer.clearLayers();
    current = null; locked = false;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* */ }
    renderMarkers(); // donde estaba la ficha vuelven a caber PK
  }
  $('sheetClose').addEventListener('click', closeSheet);

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    return legacyCopy(text);
  }
  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = el('textarea', { readonly: '' });
      ta.style.position = 'fixed'; ta.style.top = '-100px'; ta.style.opacity = '0';
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy') ? resolve() : reject(); } catch (e) { reject(e); }
      document.body.removeChild(ta);
    });
  }
  $('actCopy').addEventListener('click', function () {
    if (!current) return;
    var text = KC.forMaps(current.lat, current.lon); // se pega tal cual en Google Maps
    copyText(text).then(function () { toast('Coordenadas copiadas: ' + text); }, function () { toast('No se pudo copiar'); });
  });

  // ---------- Favoritos y recientes ----------
  // Los favoritos pueden llevar nombre (n), color (col) e icono (ic); se guardan solo en este dispositivo
  // Los 5 primeros son los de la versión básica: lima de la app, rojo, blanco, verde y azul
  var FAV_COLORS = ['#C6F400', '#FF4B3E', '#F2F2F2', '#17A04A', '#2F6BFF', '#FF9F1C', '#F2D600', '#A259FF', '#FF5FA2', '#00C2D1', '#B5651D', '#9AA0A6', '#FFD6A5', '#7CFFB2'];
  var ACC_COLORS = ['#C6F400', '#FF4B3E', '#FF9F1C', '#F2D600', '#17A04A', '#2F6BFF', '#A259FF', '#F2F2F2']; // colores de la app
  // La estrella es el icono por defecto; con ella, los 5 primeros son los de la versión básica (bomberos, coche, montaña, casa)
  var FAV_ICONS = [['🚒', 'Bomberos'], ['🚗', 'Coche'], ['⛰️', 'Montaña'], ['🏠', 'Casa'],
    ['🚑', 'Ambulancia'], ['🚓', 'Policía'], ['🚁', 'Helicóptero'], ['🚚', 'Camión'], ['🚜', 'Tractor'], ['🏍️', 'Moto'], ['🚧', 'Obras'], ['⚠️', 'Peligro'],
    ['🔥', 'Fuego'], ['🧯', 'Extintor'], ['💧', 'Fuente'], ['🌲', 'Bosque'], ['🏕️', 'Campamento'], ['🌾', 'Campo'], ['🐾', 'Fauna'], ['🌉', 'Puente'],
    ['🏭', 'Nave o fábrica'], ['⛪', 'Iglesia o ermita'], ['🏰', 'Castillo'], ['⛽', 'Gasolinera'], ['🏥', 'Hospital'], ['🅿️', 'Aparcamiento'],
    ['🍽️', 'Restaurante'], ['🛏️', 'Alojamiento'], ['🔧', 'Taller'], ['🚩', 'Bandera'], ['⛔', 'Prohibido'], ['📍', 'Punto']];
  var ICON_OK = FAV_ICONS.map(function (x) { return x[0]; });
  function compact(r) {
    if (!r.coord) return { road: r.road, km: r.km, dir: r.dir || 0 };
    var o = { c: 1, lat: +r.lat.toFixed(6), lon: +r.lon.toFixed(6) };
    if (r.place) o.n = r.place.slice(0, 40);
    return o;
  }
  function validItem(x) {
    if (!x || typeof x !== 'object') return false;
    if (x.c === 1) return typeof x.lat === 'number' && typeof x.lon === 'number' && Math.abs(x.lat) <= 90 && Math.abs(x.lon) <= 180;
    return typeof x.road === 'string' && /^[A-Z0-9-]{3,16}$/.test(x.road) && typeof x.km === 'number' && isFinite(x.km) && x.km >= 0 && x.km <= 2000 && (x.dir === 0 || x.dir === 1 || x.dir === -1);
  }
  // Solo se conservan campos conocidos con valores permitidos (lo guardado podría estar manipulado)
  function cleanItem(x) {
    var o = x.c === 1 ? { c: 1, lat: x.lat, lon: x.lon } : { road: x.road, km: x.km, dir: x.dir };
    if (typeof x.n === 'string' && x.n.trim()) o.n = x.n.trim().slice(0, 40);
    if (FAV_COLORS.indexOf(x.col) >= 0) o.col = x.col;
    if (ICON_OK.indexOf(x.ic) >= 0) o.ic = x.ic;
    if (typeof x.u === 'string' && x.u.trim()) o.u = x.u.trim().slice(0, 300);
    if (x.im === 1) o.im = 1;
    return o;
  }
  // Enlace o texto de un favorito (PRO): si parece un enlace web se abre; si no, se muestra como nota
  function favUrl(s) {
    s = String(s || '').trim();
    if (/^www\./i.test(s)) s = 'https://' + s;
    return /^https?:\/\/[^\s]+$/i.test(s) ? s : null;
  }
  function urlHost(u) { var m = /^https?:\/\/([^\/?#]+)/i.exec(u); return m ? m[1].replace(/^www\./i, '') : u; }
  // Las imágenes de los favoritos se guardan reducidas, solo en este dispositivo (nunca se envían a ningún sitio)
  var IMG_CACHE = 'kmes-favimg';
  var hasCaches = typeof caches !== 'undefined';
  function imgKey(key) { return new URL('kmes-favimg/' + encodeURIComponent(key), location.href).href; }
  function putFavImg(key, dataUrl) {
    miniDrop(key);
    if (!hasCaches) return Promise.resolve();
    return caches.open(IMG_CACHE).then(function (c) { return c.put(imgKey(key), new Response(dataUrl, { headers: { 'Content-Type': 'text/plain' } })); }).catch(function () { toast('No hay espacio para guardar la imagen'); });
  }
  function getFavImg(key) {
    if (!hasCaches) return Promise.resolve(null);
    return caches.open(IMG_CACHE).then(function (c) { return c.match(imgKey(key)); }).then(function (r) { return r ? r.text() : null; })
      .then(function (t) { return t && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(t) ? t : null; }).catch(function () { return null; });
  }
  function delFavImg(key) {
    miniDrop(key);
    if (!hasCaches) return Promise.resolve();
    return caches.open(IMG_CACHE).then(function (c) { return c.delete(imgKey(key)); }).catch(function () { /* */ });
  }
  // Miniatura (hasta 120 px) para los carteles que acompañan a un nombre: se calcula una vez y se guarda en memoria
  var miniCache = {}, miniN = 0;
  function miniDrop(key) { if (miniCache[key]) { delete miniCache[key]; miniN--; } }
  function miniImg(key) {
    if (miniCache[key]) return miniCache[key];
    var p = getFavImg(key).then(function (d) {
      if (!d) return null;
      return new Promise(function (res) {
        var im = new Image();
        im.onload = function () {
          var s = Math.min(1, 120 / Math.max(im.width, im.height)), cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(im.width * s)); cv.height = Math.max(1, Math.round(im.height * s));
          cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
          res(cv.toDataURL('image/jpeg', 0.7));
        };
        im.onerror = function () { res(null); };
        im.src = d;
      });
    });
    if (miniN >= 40) { miniCache = {}; miniN = 0; }
    miniCache[key] = p; miniN++;
    return p;
  }
  // Las fotos son una función PRO: solo se ven con el plan activo
  function picOk() { return framework() && isPremium(); }
  // Pone la miniatura delante del nombre dentro de un cartel de Leaflet (sin tocar el resto del cartel)
  function showMini(box, key, tt) {
    if (box.querySelector('.pic-mini')) return;
    miniImg(key).then(function (d) {
      if (!d || box.querySelector('.pic-mini')) return;
      var im = el('img', { class: 'pic-mini', alt: '' });
      im.src = d;
      box.insertBefore(im, box.firstChild);
      if (tt && tt.update) tt.update();
    });
  }
  function hideMini(box, tt) {
    var im = box.querySelector('.pic-mini');
    if (im) { box.removeChild(im); if (tt && tt.update) tt.update(); }
  }
  // Cartel con nombre que, si hay foto, la enseña en pequeño al pasar el cursor o al pulsar
  function bindPicTip(layer, text, key, has, opts) {
    var box = el('span', { class: 'pic-tip' }, [el('span', { class: 'pic-nm', text: text })]);
    layer.bindTooltip(box, opts);
    if (has && picOk()) layer.on('tooltipopen', function (e) { showMini(box, key, e.tooltip); });
  }
  // Foto elegida -> JPEG de hasta 900 px
  function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type) || file.size > 25 * 1048576) { reject(new Error('imagen no válida')); return; }
      var rd = new FileReader();
      rd.onerror = function () { reject(new Error('lectura')); };
      rd.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('imagen no válida')); };
        img.onload = function () {
          var s = Math.min(1, 900 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(img.width * s)); cv.height = Math.max(1, Math.round(img.height * s));
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          var out = cv.toDataURL('image/jpeg', 0.72);
          if (out.length > 600000) out = cv.toDataURL('image/jpeg', 0.5);
          resolve(out);
        };
        img.src = rd.result;
      };
      rd.readAsDataURL(file);
    });
  }
  function itemKey(x) { return x.c ? 'c|' + x.lat + '|' + x.lon : x.road + '|' + x.km + '|' + x.dir; }
  function readList(k) { var v = S.readJSON(k, []); return Array.isArray(v) ? v.filter(validItem).slice(0, 50).map(cleanItem) : []; }
  function addRecent(r) {
    var item = compact(r);
    var list = readList('rec').filter(function (x) { return itemKey(x) !== itemKey(item); });
    list.unshift(item);
    S.writeJSON('rec', list.slice(0, 20));
  }
  function favOf(item) { var k = itemKey(item); return readList('fav').filter(function (x) { return itemKey(x) === k; })[0] || null; }
  function isFavItem(item) { return !!favOf(item); }
  function isFav(r) { return isFavItem(compact(r)); }
  function itemTitle(x) { return x.c ? fmtLL(x.lat, x.lon) : x.road + ' km ' + K.formatKm(x.km); }
  function renderFav() {
    var f = current && favOf(compact(current));
    $('resFav').classList.toggle('on', !!f);
    $('resFav').setAttribute('aria-pressed', f ? 'true' : 'false');
    $('resFav').setAttribute('aria-label', f ? 'Editar favorito' : 'Añadir a favoritos');
    var sub = $('resSub'), old = sub.querySelector('.fav-n');
    if (old) sub.removeChild(old);
    if (f && f.n && f.n !== current.place) sub.insertBefore(el('b', { class: 'fav-n', text: (f.ic || '★') + ' ' + f.n + ' · ' }), sub.firstChild);
    renderFavInfo(f);
  }
  function renderFavInfo(f) {
    var box = $('favInfo');
    clear(box);
    box.hidden = true;
    if (!f || !isPremium() || !framework() || (!f.u && !f.im)) return;
    var link = f.u ? favUrl(f.u) : null;
    if (f.u) {
      box.appendChild(link
        ? el('a', { class: 'fav-link', href: link, target: '_blank', rel: 'noopener noreferrer', text: '🔗 ' + urlHost(link) })
        : el('div', { class: 'fav-note', text: f.u }));
      box.hidden = false;
    }
    if (f.im) {
      var key = itemKey(f);
      getFavImg(key).then(function (d) {
        if (!d || !current || itemKey(compact(current)) !== key) return;
        var img = el('img', { class: 'fav-img', alt: 'Imagen del favorito' });
        img.src = d;
        img.addEventListener('click', function () { $('imgViewImg').src = d; $('imgView').hidden = false; });
        box.appendChild(img);
        box.hidden = false;
      });
    }
  }
  // Foto de un sector o de un track: se reduce y se guarda solo en este dispositivo. st.v: undefined = sin cambios, null = quitar, texto = nueva
  function picField(box, key, has, premMsg) {
    var prem = isPremium(), st = { v: undefined };
    box.appendChild(el('div', { class: 'fe-t', text: prem ? 'Foto' : '🔒 Foto · PRO' }));
    var pic = el('div', { class: 'fe-pic' + (prem ? '' : ' lock') });
    var thumb = el('img', { class: 'fe-thumb', alt: 'Foto' }), pbtn = el('button', { type: 'button', class: 'pp-b', text: '📷 Añadir foto' }), prm = el('button', { type: 'button', class: 'pp-b del', text: 'Quitar' });
    var file = el('input', { type: 'file', accept: 'image/*', class: 'fe-file', 'aria-label': 'Elegir foto' });
    thumb.hidden = true; prm.hidden = true;
    function show(d) { thumb.hidden = !d; prm.hidden = !d; if (d) thumb.src = d; else thumb.removeAttribute('src'); pbtn.textContent = d ? '📷 Cambiar' : '📷 Añadir foto'; }
    if (has) getFavImg(key).then(function (d) { if (st.v === undefined) show(d); });
    thumb.addEventListener('click', function () { if (thumb.src) { $('imgViewImg').src = thumb.src; $('imgView').hidden = false; } });
    pbtn.addEventListener('click', function () { if (!prem) { showPremium(premMsg); return; } file.click(); });
    prm.addEventListener('click', function () { st.v = null; show(null); });
    file.addEventListener('change', function () {
      var fl = file.files && file.files[0];
      if (!fl) return;
      shrinkImage(fl).then(function (d) { st.v = d; show(d); }, function () { toast('No se pudo usar esa imagen'); });
      file.value = '';
    });
    pic.appendChild(thumb); pic.appendChild(pbtn); pic.appendChild(prm); pic.appendChild(file);
    box.appendChild(pic);
    return st;
  }
  $('imgView').addEventListener('click', function () { $('imgView').hidden = true; $('imgViewImg').removeAttribute('src'); });
  function favsChanged() {
    if (current) renderFav();
    renderFavMarkers();
    renderMarkers();
    if (!$('favPanel').hidden) renderList();
  }
  function saveFav(item) {
    var k = itemKey(item), list = readList('fav'), i = -1;
    list.forEach(function (x, j) { if (itemKey(x) === k) i = j; });
    if (i >= 0) list[i] = cleanItem(item); else list.unshift(cleanItem(item));
    S.writeJSON('fav', list.slice(0, 50));
    favsChanged();
  }
  function removeFav(item) {
    var k = itemKey(item);
    delFavImg(k);
    S.writeJSON('fav', readList('fav').filter(function (x) { return itemKey(x) !== k; }));
    favsChanged();
  }
  // La estrella guarda el favorito y abre su edición (nombre, color, icono); si ya lo es, abre la edición
  function toggleFav(item) {
    var f = favOf(item);
    if (!f) {
      var nFav = readList('fav').length;
      if (!isPremium() && nFav >= PRE.freeFavs) { showPremium('Con la versión Básica puedes guardar ' + PRE.freeFavs + ' favoritos.'); return; }
      if (nFav >= PRE.maxFavs) { toast('Máximo ' + PRE.maxFavs + ' favoritos'); return; }
      saveFav(item); toast('Guardado en favoritos'); f = favOf(item);
      editFav(f, true);
      return;
    }
    editFav(f, false);
  }
  $('resFav').addEventListener('click', function () { if (current) toggleFav(compact(current)); });

  // Editor de favorito
  var editing = null, editingNew = false, editingImg;
  function editFav(x, isNew) {
    if (isNew !== undefined) editingNew = isNew;
    $('favEditTitle').textContent = editingNew ? 'Añadir favorito' : 'Editar favorito';
    editing = cleanItem(x);
    var box = $('favEditBody');
    clear(box);
    box.appendChild(el('div', { class: 'fe-where', text: itemTitle(editing) }));
    var name = el('input', { class: 'fe-name', id: 'favName', type: 'text', maxlength: '40', placeholder: 'Nombre (opcional)', 'aria-label': 'Nombre del favorito', spellcheck: 'false', enterkeyhint: 'done' });
    name.value = editing.n || '';
    name.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('favSave').click(); } });
    box.appendChild(name);
    box.appendChild(el('div', { class: 'fe-t', text: 'Color' }));
    var cols = el('div', { class: 'fe-cols', role: 'radiogroup', 'aria-label': 'Color' });
    FAV_COLORS.forEach(function (c, i) {
      var lock = !isPremium() && i >= PRE.freeColors;
      var b = el('button', { type: 'button', class: 'fe-col' + (lock ? ' lock' : ''), role: 'radio', 'aria-label': 'Color ' + (i + 1) + (lock ? ' (PRO)' : ''),
        onclick: function () { if (lock) { showPremium('Más colores es una función PRO.'); return; } editing.col = c; mark(); } });
      b.style.background = c;
      b.dataset.v = c;
      cols.appendChild(b);
    });
    box.appendChild(cols);
    box.appendChild(el('div', { class: 'fe-t', text: 'Icono' }));
    var ics = el('div', { class: 'fe-ics', role: 'radiogroup', 'aria-label': 'Icono' });
    [['', 'Estrella']].concat(FAV_ICONS).forEach(function (ic, i) {
      var lock = !isPremium() && i >= PRE.freeIcons;
      var b = el('button', { type: 'button', class: 'fe-ic' + (lock ? ' lock' : ''), role: 'radio', title: ic[1], 'aria-label': ic[1] + (lock ? ' (PRO)' : ''), text: ic[0] || '★',
        onclick: function () { if (lock) { showPremium('Más iconos es una función PRO.'); return; } if (ic[0]) editing.ic = ic[0]; else delete editing.ic; mark(); } });
      b.dataset.v = ic[0];
      ics.appendChild(b);
    });
    box.appendChild(ics);
    // Enlace o texto e imagen: PRO
    var prem = isPremium();
    box.appendChild(el('div', { class: 'fe-t', text: prem ? 'Texto / enlace URL' : '🔒 Texto / enlace URL · PRO' }));
    var lnk = el('input', { class: 'fe-name' + (prem ? '' : ' lock'), id: 'favLink', type: 'text', maxlength: '300', placeholder: prem ? 'Una nota o un enlace (https://…)' : 'Función PRO', 'aria-label': 'Texto o enlace del favorito', spellcheck: 'false', autocapitalize: 'none' });
    lnk.value = editing.u || '';
    if (!prem) { lnk.readOnly = true; lnk.addEventListener('click', function () { showPremium('El enlace y la imagen de un favorito son PRO.'); }); }
    box.appendChild(lnk);
    box.appendChild(el('div', { class: 'fe-t', text: prem ? 'Imagen' : '🔒 Imagen · PRO' }));
    editingImg = undefined;
    var pic = el('div', { class: 'fe-pic' + (prem ? '' : ' lock') });
    var thumb = el('img', { class: 'fe-thumb', alt: '' }), pbtn = el('button', { type: 'button', class: 'pp-b', text: '📷 Elegir imagen' }), prm = el('button', { type: 'button', class: 'pp-b del', text: 'Quitar' });
    var file = el('input', { type: 'file', accept: 'image/*', class: 'fe-file', 'aria-label': 'Elegir imagen' });
    thumb.hidden = true; prm.hidden = true;
    function showPic(d) { thumb.hidden = !d; prm.hidden = !d; if (d) thumb.src = d; else thumb.removeAttribute('src'); pbtn.textContent = d ? '📷 Cambiar' : '📷 Elegir imagen'; }
    if (editing.im) getFavImg(itemKey(editing)).then(function (d) { if (editingImg === undefined) showPic(d); });
    pbtn.addEventListener('click', function () { if (!prem) { showPremium('El enlace y la imagen de un favorito son PRO.'); return; } file.click(); });
    prm.addEventListener('click', function () { editingImg = null; showPic(null); });
    file.addEventListener('change', function () {
      var fl = file.files && file.files[0];
      if (!fl) return;
      shrinkImage(fl).then(function (d) { editingImg = d; showPic(d); }, function () { toast('No se pudo usar esa imagen'); });
      file.value = '';
    });
    pic.appendChild(thumb); pic.appendChild(pbtn); pic.appendChild(prm); pic.appendChild(file);
    box.appendChild(pic);
    function mark() {
      var col = editing.col || FAV_COLORS[0];
      Array.prototype.forEach.call(cols.children, function (b) { var on = b.dataset.v === col; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
      Array.prototype.forEach.call(ics.children, function (b) {
        var on = b.dataset.v === (editing.ic || '');
        b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.style.borderColor = on ? col : '';
      });
    }
    mark();
    $('favEdit').hidden = false;
  }
  function closeEdit() { $('favEdit').hidden = true; editing = null; }
  $('favEditClose').addEventListener('click', closeEdit);
  $('favSave').addEventListener('click', function () {
    if (!editing) return;
    var n = $('favName').value.trim();
    if (n) editing.n = n; else delete editing.n;
    var job = Promise.resolve();
    if (isPremium()) {
      var u = $('favLink').value.trim().slice(0, 300);
      if (u) editing.u = u; else delete editing.u;
      var k = itemKey(editing);
      if (editingImg) { editing.im = 1; job = putFavImg(k, editingImg); }
      else if (editingImg === null) { delete editing.im; job = delFavImg(k); }
    }
    var item = editing;
    closeEdit();
    job.then(function () { saveFav(item); toast('Favorito guardado'); });
  });
  $('favDel').addEventListener('click', function () {
    if (!editing) return;
    removeFav(editing);
    closeEdit();
    toast('Quitado de favoritos');
  });

  // Favoritos fijos en el mapa (con su icono y color): siempre a la vista como referencia; al pulsarlos se abren
  var favLayer = L.layerGroup().addTo(map), favSpots = [];
  function favPosition(x) {
    if (x.c) return [x.lat, x.lon];
    var r = C && C.locate(x.road, x.km, x.dir || 0)[0];
    return r ? [r.lat, r.lon] : null;
  }
  function favPin(x) {
    var col = x.col || FAV_COLORS[0];
    var pin = el('span', { class: x.ic ? 'favpin ic' : 'favpin', text: x.ic || '★' });
    if (x.ic) pin.style.borderColor = col; else pin.style.color = col;
    pin.title = (x.n ? x.n + ' · ' : 'Favorito · ') + itemTitle(x);
    return pin;
  }
  function renderFavMarkers() {
    favLayer.clearLayers();
    favSpots = [];
    readList('fav').forEach(function (x) {
      var p = favPosition(x);
      if (!p) return;
      var pin = favPin(x);
      pin.removeAttribute('title'); // lo sustituye el cartel con nombre (y foto, si la hay)
      var mk = L.marker(p, { icon: L.divIcon({ className: 'pk-icon', html: pin, iconSize: null }), keyboard: false, zIndexOffset: 2000 });
      bindPicTip(mk, (x.n ? x.n + ' · ' : 'Favorito · ') + itemTitle(x), itemKey(x), !!x.im, { direction: 'top', offset: [0, -16], className: 'pic-tt' });
      mk.on('click', function () { openItem(x); });
      mk.addTo(favLayer);
      favSpots.push(p);
    });
  }

  var tab = 'fav';
  function renderList() {
    var list = readList(tab), ul = $('list');
    clear(ul);
    if (!list.length) {
      ul.appendChild(el('li', { class: 'empty', text: tab === 'fav' ? 'Aún no tienes favoritos. Pulsa la estrella de un resultado o de cualquier punto del mapa: puedes ponerle nombre, color e icono, y queda fijo en el mapa.' : 'Aquí aparecerán tus últimas búsquedas.' }));
      return;
    }
    list.forEach(function (x) {
      var lead = tab === 'fav' ? favPin(x) : x.c ? null : el('span', { class: 'dot ty-' + (C ? C.typeOf(x.road) : K.roadType(x.road)) });
      if (tab === 'fav') lead.className += ' in-list';
      ul.appendChild(el('li', null, [
        el('button', { type: 'button', class: 'open', onclick: function () { openItem(x); } }, [
          lead,
          el('span', { class: 'open-t' }, [
            el('b', { text: x.n || (x.c ? '📍 ' : '') + itemTitle(x) }),
            x.n ? el('span', { text: itemTitle(x) }) : x.dir ? el('span', { text: x.dir === 1 ? 'km ↑' : 'km ↓' }) : null,
          ]),
        ]),
        tab === 'fav' ? el('button', { type: 'button', class: 'del', 'aria-label': 'Editar', title: 'Editar', text: '✎', onclick: function () { editFav(x); } }) : null,
        el('button', { type: 'button', class: 'del', 'aria-label': 'Quitar', title: 'Quitar', text: '×', onclick: function () {
          S.writeJSON(tab, readList(tab).filter(function (y) { return itemKey(y) !== itemKey(x); }));
          renderList(); if (current) renderFav();
          if (tab === 'fav') { renderFavMarkers(); renderMarkers(); }
        } }),
      ]));
    });
  }
  function openItem(x) {
    $('favPanel').hidden = true;
    if (x.c) {
      roadInput.value = x.n || fmtLL(x.lat, x.lon, 6); kmInput.value = ''; selectedRoad = null; renderDir(); highlightRoad(null);
      showCoord(x.lat, x.lon, tab === 'fav' && isFavItem(x) ? 'favorito' : 'búsqueda reciente', false, x.n);
      return;
    }
    pickRoad(x.road, false);
    dir = C.roadInfo(x.road) && C.roadInfo(x.road).dual ? x.dir : 0; renderDir();
    kmInput.value = K.formatKm(x.km);
    search();
  }
  $('btnFav').addEventListener('click', function () {
    var p = $('favPanel'); if (p.hidden) closeBigPanels('favPanel');
    p.hidden = !p.hidden; if (!p.hidden) renderList();
  });
  $('favClose').addEventListener('click', function () { $('favPanel').hidden = true; });
  Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
    b.addEventListener('click', function () {
      tab = b.dataset.tab;
      Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (o) { o.classList.toggle('active', o === b); });
      renderList();
    });
  });

  // ---------- Configuración ----------
  var stored = [];
  function fmtSize(b) { return b > 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  var pinnedProvs = [];
  // Una sola línea por provincia: lo que trae el paquete de parajes
  function parTxt(code) {
    if (!framework()) return '⛰️ Parajes, cerros, fuentes, ermitas…';
    var n = camCount(code);
    return '⛰️ Parajes · 📷 Cámaras' + (n ? ' (' + n + ')' : '') + ' · 💧 Agua · ⛈️ Meteo · 🔥 Incendios';
  }
  // Comunidades enteras: se bajan una a una (sin avisos por provincia) y se avisa al final
  var commBusy = {}, commAsk = {};
  function communityProvs(name) { return index.provs.filter(function (p) { return p.community === name; }); }
  function downloadCommunity(name) {
    var list = communityProvs(name).filter(function (p) { return selected.indexOf(p.code) < 0; });
    if (!list.length || commBusy[name]) return;
    if (navigator.onLine === false) { toast('Sin conexión: no se puede descargar'); return; }
    commBusy[name] = true;
    renderSettingsList();
    var i = 0, ok = 0;
    (function next() {
      if (i >= list.length) { delete commBusy[name]; rebuild(); renderSettingsList(); toast(name + ': ' + ok + (ok === 1 ? ' provincia lista' : ' provincias listas')); return; }
      var p = list[i++];
      toast('Descargando ' + p.name + ' (' + i + '/' + list.length + ')…', 20000);
      addProvince(p.code, { quiet: true }).then(function (good) { if (good) ok++; next(); });
    })();
  }
  function removeCommunity(name) {
    if (!commAsk[name]) { commAsk[name] = setTimeout(function () { delete commAsk[name]; renderSettingsList(); }, 4000); renderSettingsList(); return; }
    clearTimeout(commAsk[name]); delete commAsk[name];
    communityProvs(name).forEach(function (p) { if (selected.indexOf(p.code) >= 0) removeProvince(p.code); });
    renderSettingsList();
    toast(name + ' borrada del dispositivo');
  }
  function commHeader(name) {
    var kids = [el('span', { text: name })];
    var all = communityProvs(name), miss = all.filter(function (p) { return selected.indexOf(p.code) < 0; });
    if (all.length > 1) {
      if (commBusy[name]) kids.push(el('span', { class: 'comm-b busy', text: 'Descargando…' }));
      else if (miss.length) kids.push(el('button', { type: 'button', class: 'comm-b', onclick: function () { downloadCommunity(name); },
        text: 'Descargar todas · ' + fmtSize(miss.reduce(function (s, p) { return s + p.size; }, 0)) }));
      else kids.push(el('button', { type: 'button', class: 'comm-b del' + (commAsk[name] ? ' ask' : ''), onclick: function () { removeCommunity(name); }, text: commAsk[name] ? '¿Seguro? Pulsa otra vez' : 'Quitar todas' }));
    }
    return el('div', { class: 'comm' }, kids);
  }
  function renderSettingsList() {
    if (!index || $('settings').hidden) return;
    var boxM = $('provMine'), boxR = $('provList'), f = K.key($('provFilter').value);
    var sc = boxR.closest('.set-scroll'), top = sc ? sc.scrollTop : 0; // al marcar una provincia la lista no debe volver arriba
    clear(boxM); clear(boxR);
    // Tus provincias, fijas arriba para marcarlas o desmarcarlas sin buscarlas (al desmarcar no se mueven hasta
    // que se vuelve a abrir la configuración); debajo, el buscador y el resto por comunidades
    var mine = index.provs.filter(function (p) { return pinnedProvs.indexOf(p.code) >= 0; });
    var rest = index.provs.filter(function (p) { return pinnedProvs.indexOf(p.code) < 0; });
    var lastComm = null;
    mine.map(function (p) { return [p, 'Tus provincias']; }).concat(rest.map(function (p) { return [p, p.community]; })).forEach(function (pair) {
      var p = pair[0], isMine = pair[1] === 'Tus provincias', box = isMine ? boxM : boxR;
      if (f && K.key(p.name + ' ' + p.community).indexOf(f) < 0) return;
      if (pair[1] !== lastComm) { lastComm = pair[1]; box.appendChild(isMine ? el('div', { class: 'comm mine', text: pair[1] }) : commHeader(pair[1])); }
      var on = selected.indexOf(p.code) >= 0;
      var st = provState[p.code];
      var status = st === 'loading' ? ['Descargando…', ''] : st === 'error' ? ['Error · reintentar', 'err'] :
        provData[p.code] ? ['✓ ' + fmtSize(p.size + (framework() && parajesOn.indexOf(p.code) >= 0 ? pkgSize(p.code) : 0)), 'ok'] : [fmtSize(p.size), ''];
      var cb = el('input', { type: 'checkbox', 'aria-label': p.name });
      cb.checked = on;
      cb.addEventListener('change', function () {
        if (cb.checked) addProvince(p.code);
        else removeProvince(p.code);
      });
      box.appendChild(el('label', { class: 'prov' }, [cb, el('span', { class: 'pn', text: p.name }), el('span', { class: 'ps ' + status[1], text: status[0] })]));
      if (!on) return;
      if (framework()) {
        // Una sola línea con lo que incluye la provincia; con PRO se baja sola
        var inst = parajesOn.indexOf(p.code) >= 0, pst = parajesState[p.code], sz = pkgSize(p.code), tail;
        if (!isPremium()) tail = el('button', { type: 'button', class: 'pp-b pp-lock', text: '🔒 PRO', onclick: function () { showPremium('Los municipios, parajes, cámaras y avisos son PRO.'); } });
        else if (pst === 'loading') tail = el('span', { class: 'pp-s', text: 'Descargando…' });
        else if (inst) tail = null; // ya incluido: el tamaño total va en la línea de la provincia
        else tail = el('button', { type: 'button', class: 'pp-b pp-par' + (pst === 'error' ? ' err' : ''), 'aria-label': 'Descargar el paquete de ' + p.name,
          text: (pst === 'error' ? 'Reintentar ' : 'Descargar ') + fmtSize(sz), onclick: function () { if (pst === 'error') delete parajesState[p.code]; autoPackage(p.code); } });
        box.appendChild(el('div', { class: 'prov-par' + (isPremium() ? '' : ' locked') + (inst && isPremium() ? ' inst' : '') }, [el('span', { class: 'pp-t', text: parTxt(p.code) }), tail]));
        return;
      }
      // Sin marco PRO (versión pública actual): los parajes son una descarga opcional
      var psize = placesMeta && placesMeta.sizes[p.code] && placesMeta.sizes[p.code][1];
      if (psize) {
        var pon = parajesOn.indexOf(p.code) >= 0, pst2 = parajesState[p.code];
        box.appendChild(el('div', { class: 'prov-par' }, [
          el('span', { class: 'pp-t', text: parTxt(p.code) }),
          el('button', { type: 'button', class: 'pp-b pp-par' + (pon ? ' on' : '') + (pst2 === 'error' ? ' err' : ''), 'aria-label': (pon ? 'Borrar' : 'Descargar') + ' parajes de ' + p.name,
            text: pst2 === 'loading' ? 'Descargando…' : pon ? '✓ ' + fmtSize(psize) + ' · Borrar' : (pst2 === 'error' ? 'Reintentar ' : 'Descargar ') + fmtSize(psize),
            onclick: function () { toggleParajes(p.code); } }),
        ]));
      }
    });
    var total = selected.reduce(function (s, c) { return s + (provByCode[c] ? provByCode[c].size : 0); }, 0);
    $('provCount').textContent = selected.length + ' elegidas · ' + fmtSize(total) +
      (selected.length ? ' · ' + selected.map(function (c) { return provByCode[c].name; }).join(', ') : '');
    renderZonasList();
    if (typeof mapOpt !== 'undefined' && mapOpt) renderMapasList();
    if (sc) sc.scrollTop = top;
  }
  function renderConn() {
    var on = navigator.onLine !== false;
    $('conn').textContent = on ? 'Con conexión: puedes descargar provincias.' : 'Sin conexión: puedes usar las provincias ya descargadas.';
    $('conn').classList.toggle('off', !on);
  }
  window.addEventListener('online', renderConn);
  window.addEventListener('offline', renderConn);
  $('btnSettings').addEventListener('click', function () {
    var p = $('settings'); if (p.hidden) closeBigPanels('settings');
    // Configuración entera (no solo un apartado)
    p.classList.remove('solo'); $('settingsTitle').textContent = 'Configuración';
    p.hidden = !p.hidden;
    if (!p.hidden) { pinnedProvs = selected.slice(); renderConn(); renderSettingsList(); loadPlacesMeta().then(renderSettingsList); }
  });
  $('settingsClose').addEventListener('click', function () { $('settings').hidden = true; });
  $('provFilter').addEventListener('input', renderSettingsList);
  var autoProv = S.readJSON('auto', true) !== false;
  $('optPkg').checked = pkgAuto;
  $('optPkg').addEventListener('change', function () {
    pkgAuto = $('optPkg').checked; S.writeJSON('pkgauto', pkgAuto);
    if (pkgAuto) selected.forEach(function (c) { if (provData[c]) loadProvincePlaces(c); });
    renderSettingsList();
  });
  $('optAuto').checked = autoProv;
  $('optAuto').addEventListener('change', function () { autoProv = $('optAuto').checked; S.writeJSON('auto', autoProv); });
  // Pantalla completa: icono siempre visible en la web (navegador). No sale en la app ni en la web instalada, que ya van a pantalla completa.
  // Safari antiguo y el iPad usan el prefijo webkit; el iPhone no permite pantalla completa en una página web y se le explica cómo conseguirla.
  (function () {
    var b = $('btnFull'), ic = $('fullIcon'), de = document.documentElement;
    var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    if (!b || IS_NATIVE || standalone) return;
    b.hidden = false;
    function req() { return de.requestFullscreen ? de.requestFullscreen() : de.webkitRequestFullscreen ? de.webkitRequestFullscreen() : null; }
    function cur() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
    function can() { return !!(de.requestFullscreen || de.webkitRequestFullscreen) && document.fullscreenEnabled !== false && document.webkitFullscreenEnabled !== false; }
    function paint() {
      var on = !!cur(), t = on ? 'Salir de pantalla completa' : 'Pantalla completa';
      b.setAttribute('aria-label', t); b.title = t;
      // Entrar: esquinas hacia fuera; salir: esquinas hacia dentro
      ic.setAttribute('d', on ? 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5' : 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5');
    }
    b.addEventListener('click', function () {
      if (cur()) { (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document); return; }
      if (!can()) { toast(IS_IOS ? 'En el iPhone: toca Compartir y «Añadir a pantalla de inicio» para verla a pantalla completa' : 'Tu navegador no permite la pantalla completa'); return; }
      try { var r = req(); if (r && r.catch) r.catch(function () { toast('No se pudo activar la pantalla completa'); }); } catch (e) { toast('No se pudo activar la pantalla completa'); }
    });
    function changed() { paint(); setTimeout(function () { map.invalidateSize(); }, 150); }
    document.addEventListener('fullscreenchange', changed);
    document.addEventListener('webkitfullscreenchange', changed);
    paint();
  })();
  $('appVersion').textContent = 'versión ' + CFG.version;
  applyPremiumUi();
  // En el APK el enlace de descarga no existe (lo quita tools/prepare-android.mjs)
  if ($('apkLink')) $('apkLink').hidden = IS_NATIVE || IS_IOS;
  if ($('iosLink')) $('iosLink').hidden = IS_NATIVE; // el enlace a la App Store se pondrá cuando exista la app para iOS
  // iPhone/iPad: la web se instala desde Safari (Compartir → Añadir a pantalla de inicio); se avisa una sola vez
  var iosStandalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  if ($('iosHint')) $('iosHint').hidden = !IS_IOS || iosStandalone;
  if (IS_IOS && !iosStandalone && !S.readJSON('iosTip', false)) setTimeout(function () { S.writeJSON('iosTip', true); toast('Instálala: toca Compartir y «Añadir a pantalla de inicio»', 7000); }, 5000);

  // ---------- Apariencia: tamaño de las cajas, tamaño de letra y color de la app (los 8 de los favoritos) ----------
  var LOOK_SIZES = [['s', 'Pequeño', 0.9], ['m', 'Normal', 1], ['l', 'Grande', 1.15]];
  var FONT_SIZES = [['s', 'Pequeña', 0.9], ['m', 'Grande', 1], ['xl', 'Muy grande', 1.3]];
  var DENS = [['h', 'Alta', 1], ['m', 'Media', 1.8], ['l', 'Baja', 2.8]];
  var look = S.readJSON('look', {});
  if (!look || typeof look !== 'object') look = {};
  if (look.font === 'l') look.font = 'm';
  function lookVal(list, k) { return (list.filter(function (x) { return x[0] === k; })[0] || list[1])[2]; }
  function dim(hex) { // el mismo color algo más oscuro (botones pulsados)
    var n = parseInt(hex.slice(1), 16);
    return '#' + [16, 8, 0].map(function (s) { return ('0' + Math.round(((n >> s) & 255) * 0.82).toString(16)).slice(-2); }).join('');
  }
  function applyLook() {
    var acc = ACC_COLORS.indexOf(look.acc) >= 0 ? look.acc : ACC_COLORS[0], st = document.documentElement.style;
    accent = acc;
    st.setProperty('--lime', acc);
    st.setProperty('--lime-dim', dim(acc));
    st.setProperty('--box', String(lookVal(LOOK_SIZES, look.box)));
    st.setProperty('--fs', String(lookVal(FONT_SIZES, look.font)));
    document.documentElement.classList.toggle('fs-s', look.font === 's');
    drawOutline();
    syncTop();
    fitRoad();
    renderLook();
    if (densReady && densSeen !== look.dens) { densSeen = look.dens; redrawData(); }
  }
  // Cantidad de datos en pantalla: cuánto se separan los PK y los iconos (alta = como siempre; media y baja despejan el mapa)
  var densReady = false, densSeen = look.dens;
  function dm() { return lookVal(DENS, look.dens || 'h'); }
  function redrawData() { renderMarkers(); renderCams(); renderLive(); renderAgua(); renderHot(); renderWind(); }
  function segs(box, list, key) {
    clear(box);
    list.forEach(function (x) {
      var on = (look[key] || (key === 'dens' ? 'h' : 'm')) === x[0];
      box.appendChild(el('button', { type: 'button', class: 'segbtn' + (on ? ' on' : ''), role: 'radio', 'aria-checked': on ? 'true' : 'false', text: x[1],
        onclick: function () { look[key] = x[0]; S.writeJSON('look', look); applyLook(); } }));
    });
  }
  function renderLook() {
    segs($('lookDens'), DENS, 'dens');
    segs($('lookBox'), LOOK_SIZES, 'box');
    segs($('lookFont'), FONT_SIZES, 'font');
    var box = $('lookColor');
    clear(box);
    ACC_COLORS.forEach(function (c, i) {
      var on = accent === c;
      var b = el('button', { type: 'button', class: 'fe-col' + (on ? ' on' : ''), role: 'radio', 'aria-checked': on ? 'true' : 'false', 'aria-label': 'Color ' + (i + 1),
        onclick: function () { look.acc = c; S.writeJSON('look', look); applyLook(); } });
      b.style.background = c;
      box.appendChild(b);
    });
  }
  applyLook();

  // ---------- Capas PRO: cámaras, avisos meteorológicos, incendios activos y zonas ----------
  // SOSpk solo facilita el buscador y el enlace: no copia ni muestra imágenes ni datos ajenos. Todo viene en el «paquete» de la provincia
  // (el mismo que los parajes): solo las provincias con parajes descargados tienen cámaras, avisos e incendios.
  var layerOn = S.readJSON('capas', null);
  if (!layerOn || typeof layerOn !== 'object') layerOn = { cam: true, avi: true, inc: true, zon: true }; // con PRO, todo activado hasta que lo apagues
  var OFF_DEFAULT = { vie: true }; // el viento hace consultas a internet al mover el mapa: empieza apagado
  // Versión Básica: un sector y un track para probarlos (PRO: hasta 30 sectores y 500 tracks). Lo que ya se tenía se conserva y se ve, aunque se baje de PRO.
  function layerFree(k) { return k === 'zon' || k === 'trk'; }
  function freeLimit(k) { var n = k === 'zon' ? PRE.freeZones : PRE.freeTracks; return typeof n === 'number' && n >= 0 ? n : 0; }
  function canAddZona(say) {
    if (isPremium() || readZonas().length < freeLimit('zon')) return true;
    if (say) showPremium('Con la versión Básica puedes tener ' + freeLimit('zon') + (freeLimit('zon') === 1 ? ' sector' : ' sectores') + '. Hazte PRO para dibujar más.');
    return false;
  }
  function canAddTrack(say) {
    if (isPremium() || !TR || TR.count() < freeLimit('trk')) return true;
    if (say) showPremium('Con la versión Básica puedes tener ' + freeLimit('trk') + (freeLimit('trk') === 1 ? ' track' : ' tracks') + '. Hazte PRO para importar hasta 500.');
    return false;
  }
  function lyrOn(k) { return (isPremium() || layerFree(k)) && (OFF_DEFAULT[k] ? layerOn[k] === true : layerOn[k] !== false); }
  function pkgProvs() { return selected.filter(function (c) { return parajesOn.indexOf(c) >= 0; }); }
  function provName(c) { return provByCode[c] ? provByCode[c].name : c; }
  // Solo se abren enlaces https (y http de dos webs oficiales de cámaras que aún no tienen https): nunca javascript:, data:, etc.
  var HTTP_OK = /^http:\/\/(mct\.gencat\.cat|www\.bcn\.cat)\//i;
  // Cámaras: solo de los organismos que las publican (si alguien manipulara los datos, no podría meter un enlace a otra web)
  var CAM_OK = /^https?:\/\/([a-z0-9-]+\.)*(dgt\.es|gencat\.cat|bcn\.cat|valencia\.es|malaga\.eu|terrassa\.cat|madrid\.es|bizkaimove\.com|vitoria-gasteiz\.org|vigo\.org)\//i;
  function camLink(url) {
    if (typeof url !== 'string' || !CAM_OK.test(url)) { toast('Enlace de cámara no válido'); return; }
    // Vigo sirve el JPEG sin Content-Type: abierto en el navegador sale como texto. Se enseña en un visor propio (solo se enlaza, no se copia)
    if (url.indexOf('https://camaras.vigo.org/') === 0) camView(url, 'Concello de Vigo'); else openLink(url);
  }
  function camView(url, fuente) {
    var o = document.createElement('div'), s = o.style;
    o.setAttribute('role', 'dialog'); o.setAttribute('aria-label', 'Imagen de la cámara');
    s.position = 'fixed'; s.left = s.top = s.right = s.bottom = '0'; s.zIndex = '99999'; s.background = 'rgba(0,0,0,.88)';
    s.display = 'flex'; s.flexDirection = 'column'; s.alignItems = 'center'; s.justifyContent = 'center'; s.padding = '16px'; s.cursor = 'pointer';
    var img = new Image(), p = document.createElement('p');
    img.alt = 'Imagen de la cámara'; img.referrerPolicy = 'no-referrer';
    img.style.maxWidth = '100%'; img.style.maxHeight = '80vh'; img.style.borderRadius = '8px';
    p.style.color = '#fff'; p.style.margin = '12px 0 0'; p.style.textAlign = 'center'; p.style.font = '500 15px Oswald, sans-serif';
    p.textContent = 'Cargando la cámara…';
    img.onload = function () { p.textContent = 'Fuente: ' + fuente + ' · Toca para cerrar'; };
    img.onerror = function () { p.textContent = 'No se ha podido cargar la imagen de la cámara. Toca para cerrar'; };
    img.src = url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now();
    o.appendChild(img); o.appendChild(p);
    function cerrar() { if (o.parentNode) o.parentNode.removeChild(o); document.removeEventListener('keydown', tecla); }
    function tecla(e) { if (e.key === 'Escape') cerrar(); }
    o.addEventListener('click', cerrar); document.addEventListener('keydown', tecla);
    document.body.appendChild(o);
  }
  function openLink(url) {
    url = String(url || '');
    if (!/^https:\/\//i.test(url) &&!HTTP_OK.test(url) && !/^(mailto:|whatsapp:|geo:|maps:)/i.test(url)) return;
    var a = el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' });
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
  function two(n) { return ('0' + n).slice(-2); }
  function fmtWhen(t) { var d = new Date(t); return two(d.getDate()) + '/' + two(d.getMonth() + 1) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()); }

  // --- Cámaras de tráfico: un icono que abre el enlace de la cámara ---
  var camMeta = null, camMetaP = null, camLists = {}, camPending = {};
  var camLayer = L.layerGroup().addTo(map);
  function loadCamMeta() {
    if (camMetaP) return camMetaP;
    var ok = function (m) { return m && /^\d{8,12}$/.test(String(m.v)) && m.sizes && typeof m.sizes === 'object' ? m : null; };
    var local = S.loadJSON('data/camaras.json').then(ok, function () { return null; });
    var remote = IS_NATIVE ? S.loadJSON(CFG.remoteBase + 'data/camaras.json').then(ok, function () { return null; }) : Promise.resolve(null);
    camMetaP = Promise.all([local, remote]).then(function (r) { camMeta = r[1] && (!r[0] || r[1].v > r[0].v) ? r[1] : r[0]; return camMeta; });
    camMetaP.then(function (m) { if (!m) camMetaP = null; });
    return camMetaP;
  }
  function camCount(code) { return camMeta && camMeta.sizes[code] ? camMeta.sizes[code][0] : 0; }
  function loadCams(code) {
    if (camLists[code]) return Promise.resolve(camLists[code]);
    if (camPending[code]) return camPending[code];
    var p = camPending[code] = loadCamMeta().then(function (m) {
      if (m && !m.sizes[code]) throw new Error('sin cámaras');
      return S.getPlaces('camaras', code, m && m.v);
    }).then(function (d) { camLists[code] = K.camaraEntries(d); return camLists[code]; });
    p.then(function () { delete camPending[code]; renderCams(); }, function () { delete camPending[code]; });
    return p;
  }
  function dropCams(code) { delete camLists[code]; S.removePlaces('camaras', code); renderCams(); }
  function allCams() {
    var out = [];
    pkgProvs().forEach(function (c) { (camLists[c] || []).forEach(function (x) { out.push(x); }); });
    return out;
  }
  var camHint = false;
  var pkgKey = '';
  function syncPackage() {
    var k = pkgProvs().join(',') + '|' + isPremium();
    if (k === pkgKey) return;
    pkgKey = k;
    Object.keys(camLists).forEach(function (c) { if (pkgProvs().indexOf(c) < 0) dropCams(c); });
    Object.keys(aguaLists).forEach(function (c) { if (pkgProvs().indexOf(c) < 0) dropAgua(c); });
    applyFire();
    renderAlert();
    renderLive();
    renderAgua();
  }
  function renderCams() {
    camLayer.clearLayers();
    syncPackage();
    if (!lyrOn('cam')) return;
    pkgProvs().forEach(function (c) { if (!camLists[c]) loadCams(c); });
    var z = map.getZoom();
    if (z < 9) { if (!camHint && allCams().length) { camHint = true; toast('Acerca el mapa para ver las cámaras'); } return; }
    var b = map.getBounds().pad(0.1), ctr = map.getCenter(), vis = [];
    allCams().forEach(function (c) { if (b.contains([c.lat, c.lon])) vis.push(c); });
    vis.sort(function (x, y) { return K.distance([ctr.lat, ctr.lng], [x.lat, x.lon]) - K.distance([ctr.lat, ctr.lng], [y.lat, y.lon]); });
    var grid = {}, n = 0;
    for (var i = 0; i < vis.length && n < 400; i++) {
      var c = vis[i], pt = map.latLngToContainerPoint([c.lat, c.lon]), k = Math.floor(pt.x / (32 * dm())) + ':' + Math.floor(pt.y / (32 * dm()));
      if (grid[k]) continue;
      grid[k] = 1;
      addCamMarker(c);
      n++;
    }
  }
  function addCamMarker(c) {
    var pin = el('span', { class: 'campin', text: '📷', title: 'Abrir la cámara: ' + c.name });
    L.marker([c.lat, c.lon], { icon: L.divIcon({ className: 'pk-icon', html: pin, iconSize: null }), keyboard: false, zIndexOffset: 600 })
      .on('click', function () { camLink(c.url); }).addTo(camLayer);
  }
  map.on('moveend', renderCams);
  // Cámara más cercana a un punto, para la ficha
  function camChip(lat, lon) {
    if (!isPremium() || !framework()) return null;
    var best = K.nearestCamara(allCams(), lat, lon, 5000);
    if (!best) return null;
    return el('button', { type: 'button', class: 'nl cam', title: 'Abrir la cámara: ' + best.cam.name, onclick: function () { camLink(best.cam.url); } }, [
      el('span', { text: '📷' }), el('b', { text: 'Cámara' }), el('span', { class: 'nl-d', text: K.formatDist(best.d) }),
    ]);
  }

  // --- Incendios activos: focos de calor de las últimas 24 h detectados por satélite (NASA FIRMS: VIIRS y MODIS), solo sobre las provincias con paquete ---
  // En la app Android se leen directamente de la NASA; en la web, de una copia que se actualiza sola cada pocos minutos. Si falla, se usa el mapa de EFFIS (Copernicus).
  var fireLayer = null, hotLayer = L.layerGroup().addTo(map);
  var FIRMS_BASE = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/';
  var FIRMS_URLS = [FIRMS_BASE + 'noaa-20-viirs-c2/csv/J1_VIIRS_C2_Europe_24h.csv', FIRMS_BASE + 'noaa-21-viirs-c2/csv/J2_VIIRS_C2_Europe_24h.csv', FIRMS_BASE + 'suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Europe_24h.csv', FIRMS_BASE + 'modis-c6.1/csv/MODIS_C6_1_Europe_24h.csv'];
  var FIRMS_WEB = 'https://raw.githubusercontent.com/Cilantro-Corporation/SOSpk/live/firms.csv';
  var hot = [], hotState = 'idle', hotAt = 0;
  // Superficie quemada de los últimos 7 días (EFFIS, Copernicus; se actualiza a diario): el área afectada, dibujada como en un mapa de incendios
  var BURN_URL = 'https://maps.effis.emergency.copernicus.eu/effis?service=WFS&version=2.0.0&request=GetFeature&typeNames=ms:modis.ba.poly.week&outputFormat=' + encodeURIComponent('application/json; subtype=geojson') + '&srsName=EPSG:4326';
  var burn = [], burnState = 'idle', burnAt = 0, burnLayer = L.layerGroup().addTo(map);
  function loadBurn() {
    if (!lyrOn('inc') || burnState === 'loading' || (burnState === 'ok' && Date.now() - burnAt < 1800000)) return;
    burnState = 'loading';
    // Respuesta de un tercero: tope de tamaño (8 MB) y de número de áreas, y solo polígonos con coordenadas numéricas
    fetch(BURN_URL, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (t) {
      if (t.length > 8 * 1048576) throw new Error('demasiado grande');
      var j = JSON.parse(t), fs = j && Array.isArray(j.features) ? j.features.slice(0, 5000) : [];
      burn = fs.filter(function (f) {
        var g = f && f.geometry, c = g && g.coordinates;
        if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon') || !Array.isArray(c)) return false;
        var p = g.type === 'Polygon' ? c[0] && c[0][0] : c[0] && c[0][0] && c[0][0][0];
        return Array.isArray(p) && isFinite(p[0]) && isFinite(p[1]);
      });
      burnState = 'ok'; burnAt = Date.now(); renderBurn();
    }).catch(function () { burnState = 'error'; });
  }
  function renderBurn() {
    burnLayer.clearLayers();
    if (!lyrOn('inc') || burnState !== 'ok' || !borders) return;
    var mine = pkgProvs();
    burn.forEach(function (f) {
      var g = f.geometry, p = f.properties || {}, c = g && g.coordinates && (g.type === 'Polygon' ? g.coordinates[0] && g.coordinates[0][0] : g.coordinates[0] && g.coordinates[0][0] && g.coordinates[0][0][0]);
      if (!c) return;
      if (f.pc === undefined) f.pc = borders.provinceAt(c[1], c[0]) || null;
      if (!f.pc || mine.indexOf(f.pc) < 0) return;
      var ha = Math.round(+p.AREA_HA) || 0;
      // Un área mal formada no corta el pintado de las demás
      try {
        L.geoJSON(f, { style: { color: '#FF4B3E', weight: 2, fillColor: '#FF4B3E', fillOpacity: 0.28 } })
          .on('click', function (e) { L.DomEvent.stopPropagation(e); openBurn(f); })
          .addTo(burnLayer);
      } catch (err) { /* se ignora esa área */ }
    });
  }
  function pkgBounds() {
    var b = null;
    pkgProvs().forEach(function (c) {
      var bb = borders && borders.bbox(c);
      if (!bb) return;
      var lb = L.latLngBounds([bb[0], bb[1]], [bb[2], bb[3]]);
      b = b ? b.extend(lb) : lb;
    });
    return b;
  }
  function loadHot(force) {
    if (!lyrOn('inc')) { hotState = 'idle'; return; }
    if (!force && hotState === 'ok' && Date.now() - hotAt < 240000) return;
    if (hotState === 'loading') return;
    hotState = 'loading';
    var direct = IS_NATIVE || /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    Promise.all((direct ? FIRMS_URLS : [FIRMS_WEB]).map(function (u) { return liveFetch(u); })).then(function (parts) {
      hot = K.parseFirms(parts.join('\n'), Date.now(), window.KMES_CALOR_FIJO);
      hotState = 'ok'; hotAt = Date.now();
      applyFire(); renderLayers();
    }).catch(function () { hotState = 'error'; applyFire(); renderLayers(); });
  }
  function mineHot() {
    var mine = pkgProvs();
    if (!mine.length || !borders) return [];
    return hot.filter(function (h) {
      if (h.pc === undefined) h.pc = borders.provinceAt(h.lat, h.lon) || null;
      return h.pc && mine.indexOf(h.pc) >= 0;
    });
  }
  // Manchas de fuego: los focos VIIRS (píxeles de ~375 m) vecinos forman una mancha (K.fireClusters). Se calculan una vez por descarga y por conjunto de provincias.
  var clKey = '', clVal = [];
  function mineClusters() {
    var key = hotAt + ':' + pkgProvs().join(',') + ':' + hot.length;
    if (key !== clKey) { clVal = K.fireClusters(mineHot()); clKey = key; }
    return clVal;
  }
  // Extensión aproximada: cada píxel se dibuja con su tamaño real, coloreado por antigüedad y con contorno. Los dos dibujos (contorno debajo, relleno encima)
  // van en un panel con una sola opacidad, así al solaparse los píxeles no se oscurecen y solo se ve el borde exterior de la mancha.
  var fpGroup = L.layerGroup().addTo(map), fpOut = null, fpFill = null;
  function fpInit() {
    if (fpOut) return;
    var pane = map.createPane('fireArea');
    pane.style.zIndex = 350; pane.style.opacity = '0.6';
    fpOut = L.svg({ pane: 'fireArea', padding: 0.2 }); fpFill = L.svg({ pane: 'fireArea', padding: 0.2 });
    map.addLayer(fpOut); map.addLayer(fpFill);
  }
  var FIRE_COL = ['#FF4B3E', '#FF9F1C', '#F2D600'];
  function fireAge(t) { var age = Date.now() - t; return age < 10800000 ? 0 : age < 43200000 ? 1 : 2; }
  function renderFootprints() {
    fpGroup.clearLayers();
    if (!lyrOn('inc') || hotState !== 'ok') return;
    fpInit();
    var bnd = map.getBounds().pad(0.1), vis = [];
    mineClusters().forEach(function (c) {
      if (!c.ha || !bnd.intersects([[c.bb[0], c.bb[1]], [c.bb[2], c.bb[3]]])) return;
      c.pts.forEach(function (p) { if (p.w && bnd.contains([p.lat, p.lon])) vis.push({ p: p, c: c }); });
    });
    // Incendios enormes (miles de píxeles a la vista): se dibuja una celda de f × f píxeles en lugar de cada píxel, con la hora del más reciente
    var f = vis.length > 1200 ? Math.ceil(Math.sqrt(vis.length / 1200)) : 1, cells = [];
    if (f === 1) cells = vis.map(function (v) { var p = v.p, dy = p.h / 2 / 110.57, dx = p.w / 2 / (111.32 * Math.cos(p.lat * Math.PI / 180)); return { b: [[p.lat - dy, p.lon - dx], [p.lat + dy, p.lon + dx]], t: p.t, c: v.c }; });
    else {
      var bins = {};
      vis.forEach(function (v) {
        var sy = 0.4 * f / 110.57, sx = 0.4 * f / (111.32 * Math.cos(v.p.lat * Math.PI / 180)), i = Math.floor(v.p.lat / sy), j = Math.floor(v.p.lon / sx), k = i + ':' + j;
        if (!bins[k] || bins[k].t < v.p.t) bins[k] = { b: [[i * sy, j * sx], [(i + 1) * sy, (j + 1) * sx]], t: v.p.t, c: v.c };
      });
      cells = Object.keys(bins).map(function (k) { return bins[k]; });
    }
    cells.slice(0, 1500).forEach(function (q) {
      L.rectangle(q.b, { renderer: fpOut, interactive: false, stroke: true, color: '#8E1B14', weight: 3, lineJoin: 'miter', fill: true, fillColor: '#8E1B14', fillOpacity: 1 }).addTo(fpGroup);
      var col = FIRE_COL[fireAge(q.t)]; // el borde del mismo color tapa las juntas entre píxeles
      L.rectangle(q.b, { renderer: fpFill, stroke: true, color: col, weight: 1.5, opacity: 1, fill: true, fillColor: col, fillOpacity: 1 })
        .on('click', function (e) { L.DomEvent.stopPropagation(e); openFire(q.c, fireAge(q.c.t1)); }).addTo(fpGroup);
    });
  }
  function applyFire() {
    if (fireLayer) { map.removeLayer(fireLayer); fireLayer = null; }
    hotLayer.clearLayers();
    fpGroup.clearLayers();
    burnLayer.clearLayers();
    if (!lyrOn('inc')) return;
    loadBurn(); renderBurn();
    var b = pkgBounds();
    if (!b) return;
    if (hotState === 'idle') { loadHot(false); return; }
    if (hotState === 'loading') return;
    if (hotState === 'error') {
      fireLayer = L.tileLayer.wms('https://maps.effis.emergency.copernicus.eu/gwis?', { layers: 'all.hs.today', format: 'image/png', transparent: true, version: '1.1.1',
        bounds: b.pad(0.05), opacity: 0.95, zIndex: 320, attribution: 'Incendios: EFFIS (Copernicus)' }).addTo(map);
      return;
    }
    renderHot();
  }
  function renderHot() {
    hotLayer.clearLayers();
    if (!lyrOn('inc') || hotState !== 'ok') { fpGroup.clearLayers(); return; }
    renderFootprints();
    // Una chincheta por mancha (en su centro); con muchos píxeles juntos ya no hay una por foco
    var bnd = map.getBounds().pad(0.1), grid = {}, n = 0, z = map.getZoom();
    mineClusters().filter(function (c) { return bnd.contains([c.lat, c.lon]); }).sort(function (x, y) { return y.frp - x.frp; }).forEach(function (c) {
      if (n >= 600) return;
      var pt = map.latLngToContainerPoint([c.lat, c.lon]), cell = (z < 9 ? 22 : 12) * dm(), k = Math.floor(pt.x / cell) + ':' + Math.floor(pt.y / cell);
      if (grid[k]) return;
      grid[k] = 1; n++;
      var cls = fireAge(c.t1);
      var pin = el('span', { class: 'hotpin hp' + cls, text: '🔥', title: (c.n > 1 ? 'Zona con fuego (' + c.n + ' focos) ' : 'Foco de calor ') + ago(c.t1) });
      L.marker([c.lat, c.lon], { icon: L.divIcon({ className: 'pk-icon', html: pin, iconSize: null }), keyboard: false, zIndexOffset: 700 + Math.round(c.frp) })
        .on('click', function () { openFire(c, cls); }).addTo(hotLayer);
    });
  }
  function fireHa(ha) { return ha < 10 ? ha.toFixed(1).replace('.', ',') : String(Math.round(ha)); }
  // --- Ficha de incendio por bloques: tiempo, superficie (con sus fuentes), perímetro, qué ardió, viento y lo que hay cerca ---
  function fcBlock(title, kids) { return el('div', { class: 'fc-b' }, [el('div', { class: 'fc-h', text: title })].concat(kids.filter(Boolean))); }
  function fcRow(k, v) { return el('div', { class: 'fc-r' }, [el('span', { class: 'fc-k', text: k }), el('span', { class: 'fc-v', text: v })]); }
  function fcP(t) { return el('p', { class: 'fc-p', text: t }); }
  function fcBtn(text, fn) { return el('button', { type: 'button', class: 'pp-b', text: text, onclick: fn }); }
  function openCard(title, kids, note) {
    $('liveTitle').textContent = title;
    var box = $('liveList'); clear(box);
    kids.filter(Boolean).forEach(function (k) { box.appendChild(k); });
    $('liveNote').textContent = note || '';
    $('livePanel').hidden = false;
    $('livePanel').querySelector('.set-scroll').scrollTop = 0;
  }
  // Polígonos de EFFIS: pertenencia de un punto (anillo exterior sin huecos) y caja
  function polysOf(g) { return !g || !g.coordinates ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }
  function inRing(lat, lon, ring) {
    var ins = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) ins = !ins;
    }
    return ins;
  }
  function inBurn(f, lat, lon) {
    var ps = polysOf(f.geometry);
    for (var k = 0; k < ps.length; k++) {
      if (!ps[k][0] || !inRing(lat, lon, ps[k][0])) continue;
      var hole = false;
      for (var h = 1; h < ps[k].length; h++) if (inRing(lat, lon, ps[k][h])) { hole = true; break; }
      if (!hole) return true;
    }
    return false;
  }
  function burnBox(f) { // [sur, oeste, norte, este]
    if (f.bb) return f.bb;
    var b = [90, 180, -90, -180];
    polysOf(f.geometry).forEach(function (p) { (p[0] || []).forEach(function (q) { b[0] = Math.min(b[0], q[1]); b[1] = Math.min(b[1], q[0]); b[2] = Math.max(b[2], q[1]); b[3] = Math.max(b[3], q[0]); }); });
    return (f.bb = b);
  }
  function burnFor(c) { // el polígono de EFFIS que contiene algún foco de la mancha (el mayor, si son varios)
    if (burnState !== 'ok') return null;
    var best = null;
    burn.forEach(function (f) {
      var b = burnBox(f);
      if (c.lat < b[0] - 0.02 || c.lat > b[2] + 0.02 || c.lon < b[1] - 0.03 || c.lon > b[3] + 0.03) return;
      var hit = inBurn(f, c.lat, c.lon) || c.pts.some(function (p) { return inBurn(f, p.lat, p.lon); });
      if (hit && (!best || (+f.properties.AREA_HA || 0) > (+best.properties.AREA_HA || 0))) best = f;
    });
    return best;
  }
  function effisWhen(s) { // «2026-11-02 13:03:00» (UTC) → fecha y hora locales; sin hora, solo la fecha
    s = String(s || '');
    if (!s) return '';
    if (/ 00:00:00$/.test(s)) return s.slice(0, 10).split('-').reverse().join('/');
    var t = Date.parse(s.replace(' ', 'T').slice(0, 19) + 'Z');
    return isFinite(t) ? fmtWhen(t) : s.slice(0, 16);
  }
  var VEG = [['BROADLEA', 'frondosas'], ['CONIFER', 'coníferas'], ['MIXED', 'bosque mixto'], ['SCLEROPH', 'vegetación esclerófila'], ['TRANSIT', 'transición bosque-matorral'], ['OTHERNATLC', 'matorral, pastos y otras zonas naturales'], ['AGRIAREAS', 'cultivos'], ['ARTIFSURF', 'superficies artificiales'], ['OTHERLC', 'otros']];
  function fcVeg(p) { // reparto de lo quemado (CORINE Land Cover 2018) y % en Red Natura 2000: vienen en el propio polígono de EFFIS
    var parts = VEG.map(function (v) { return [Math.round(+p[v[0]] || 0), v[1]]; }).filter(function (v) { return v[0] >= 3; }).sort(function (a, b) { return b[0] - a[0]; }).slice(0, 4);
    var n2k = Math.round(+p.PERCNA2K || 0);
    if (!parts.length && !n2k) return null;
    return fcBlock('Qué se ha quemado', parts.map(function (v) { return fcRow(v[1].charAt(0).toUpperCase() + v[1].slice(1), v[0] + ' %'); }).concat([
      fcRow('Dentro de Red Natura 2000', n2k + ' %'),
      fcP('Cruce del perímetro con el mapa europeo de usos del suelo de 2018 (CORINE, recintos de 25 ha como mínimo): describe el paisaje que había, no un inventario de lo que ardió. En un incendio pequeño es solo orientativo.'),
    ]));
  }
  // Lo que hay cerca (PK, cámaras, agua, tráfico): lo que las demás webs de incendios no enseñan
  function fcNear(lat, lon) {
    var rows = [], seen = {}, near = C ? C.nearest(lat, lon, 8000, 6) : [];
    near.forEach(function (n) {
      if (seen[n.road] || Object.keys(seen).length >= 2) return;
      seen[n.road] = 1;
      rows.push(el('button', { type: 'button', class: 'nl', title: 'Ver este PK', onclick: function () { $('livePanel').hidden = true; openNear(n); } }, [
        el('span', { class: 'dot ty-' + C.typeOf(n.road) }), el('span', { class: 'nl-p' }, [el('b', { text: n.road }), '/' + K.formatKm(round1(n.km)) + ' ≈']), el('span', { class: 'nl-d', text: 'a ' + K.formatDist(n.d) }),
      ]));
    });
    var cams = 0, cbest = null;
    allCams().forEach(function (c) { var d = K.distance([lat, lon], [c.lat, c.lon]); if (d <= 10000) { cams++; if (!cbest || d < cbest.d) cbest = { cam: c, d: d }; } });
    if (cbest) rows.push(el('button', { type: 'button', class: 'nl cam', title: 'Abrir la cámara: ' + cbest.cam.name, onclick: function () { camLink(cbest.cam.url); } }, [el('span', { text: '📷' }), el('b', { text: 'Cámara' }), el('span', { class: 'nl-d', text: 'a ' + K.formatDist(cbest.d) + (cams > 1 ? ' · ' + cams + ' a menos de 10 km' : '') })]));
    var water = 0, wbest = null;
    allAgua().forEach(function (a) { var d = K.distance([lat, lon], [a.lat, a.lon]); if (d <= 5000) { water++; if (!wbest || d < wbest) wbest = d; } });
    var traf = mySits('v16').concat(mySits()).filter(function (s) { return K.distance([lat, lon], [s.lat, s.lon]) <= 10000; }).length;
    var lines = [];
    if (water) lines.push(fcRow('💧 Puntos de agua (a menos de 5 km)', water + ' · el más cercano a ' + K.formatDist(wbest)));
    if (traf) lines.push(fcRow('🚧 Balizas e incidencias de tráfico (10 km)', String(traf)));
    return rows.length || lines.length ? fcBlock('Cerca del incendio', rows.concat(lines)) : null;
  }
  function fcActions(lat, lon, bounds, what) {
    var body = 'Incendio en ' + fmtLL(lat, lon) + ' (' + what + '), SOSpk ' + CFG.version + '.\n\nDescribe el error o lo que falta: ';
    return el('div', { class: 'live-acts' }, [
      fcBtn('Ver en el mapa', function () { $('livePanel').hidden = true; if (bounds) map.fitBounds(bounds, { animate: false, maxZoom: 15, padding: [30, 30] }); else map.setView([lat, lon], Math.max(map.getZoom(), 14), { animate: false }); }),
      el('a', { class: 'pp-b', href: mapsLink(lat, lon), target: '_blank', rel: 'noopener noreferrer', text: 'Ir con Google Maps' }),
      el('a', { class: 'pp-b ask', href: 'mailto:info@sospk.app?subject=' + encodeURIComponent('Error en un incendio') + '&body=' + encodeURIComponent(body), text: 'Reportar un error' }),
    ]);
  }
  function fcHow(parts) {
    return el('details', { class: 'fc-how' }, [el('summary', { text: 'Cómo leemos estos datos' })].concat(parts.map(function (t) { return fcP(t); })));
  }
  var FC_NOTE = 'SOSpk no es un servicio oficial ni sustituye al 112. Ante un incendio, avisa siempre al 112.';
  function openFire(c, cls) {
    var viirs = c.ha > 0, ef = burnFor(c), prov = borders && borders.provinceAt(c.lat, c.lon), pname = prov && provByCode[prov] ? provByCode[prov].name : '';
    var show = function (w) {
      var ep = ef && ef.properties || {}, eha = ef ? Math.round(+ep.AREA_HA) || 0 : 0;
      var first = c.t1 - c.t0 >= 1800000 ? ago(c.t0) : '';
      var pill = el('span', { class: 'al-pill', text: '🔥' }); pill.style.background = FIRE_COL[cls];
      var bounds = c.bb ? L.latLngBounds([c.bb[0], c.bb[1]], [c.bb[2], c.bb[3]]).pad(0.5) : null;
      openCard(c.n > 1 ? 'Zona con fuego' : 'Foco de calor', [
        el('div', { class: 'fc-b' }, [
          el('div', { class: 'al-row' }, [pill, el('b', { text: (c.n > 1 ? 'Zona con fuego · ' + c.n + ' focos' : 'Foco de calor') + (pname ? ' · ' + pname : '') })]),
          el('div', { class: 'fc-chips' }, [el('span', { class: 'fc-chip sat', text: '🛰 Detectado por satélite' }), el('span', { class: 'fc-chip', text: 'Último foco ' + ago(c.t1) }), ef ? el('span', { class: 'fc-chip sat', text: 'Con contorno EFFIS' }) : null].filter(Boolean)),
        ]),
        fcBlock('Tiempo', [
          fcRow('Último foco', ago(c.t1)), first ? fcRow('Primer foco (24 h)', first) : null,
          fcRow('Focos', String(c.n) + (viirs ? ' (VIIRS, píxeles de 375 m)' : ' (MODIS, 1 km)')),
          c.frp ? fcRow('Potencia radiativa', c.frp.toFixed(1).replace('.', ',') + ' MW' + (c.n > 1 ? ' (suma)' : '')) : null,
        ]),
        fcBlock('Superficie: cada fuente mide algo distinto', [
          fcRow('Por focos de satélite', viirs ? '≈ ' + fireHa(c.ha) + ' ha (provisional)' : 'no calculable (solo MODIS)'),
          fcRow('Contorno EFFIS', ef ? eha + ' ha' + (ep.COMMUNE && ep.COMMUNE !== 'N.A.' ? ' · ' + ep.COMMUNE : '') : 'aún no hay'),
          fcRow('Parte oficial', 'SOSpk aún no la incluye'),
          fcP(ef ? 'EFFIS mide el área quemada completa sobre imágenes de Sentinel-2 (unos 20 m de detalle); por eso suele ser mayor que el parte oficial y que la estimación por focos. Ninguna de las cifras invalida a las otras.' :
            'EFFIS dibuja el contorno sobre imágenes de satélite y suele tardar entre 12 y 24 h (más con nubes o humo); no todos los fuegos pequeños llegan a tener uno. La cifra por focos es provisional: no todo el píxel de 375 m arde.'),
        ]),
        fcBlock('Perímetro y actividad térmica', [
          el('div', { class: 'fc-leg' }, FIRE_COL.map(function (col, i) { var s = el('span', { class: 'fc-sw' }); s.style.background = col; return el('span', {}, [s, ['menos de 3 h', 'menos de 12 h', 'más de 12 h'][i]]); })),
          ef ? fcRow('Contorno EFFIS', 'detectado ' + effisWhen(ep.FIREDATE) + (ep.LASTUPDATE ? ' · actualizado ' + effisWhen(String(ep.LASTUPDATE).slice(0, 19)) : '')) : fcP('Todavía no hay contorno de EFFIS: lo que ves en el mapa es la extensión estimada con los focos de satélite.'),
          ef ? el('div', { class: 'live-acts' }, [fcBtn('Ver el contorno EFFIS', function () { var b = burnBox(ef); $('livePanel').hidden = true; map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { animate: false, maxZoom: 15, padding: [30, 30] }); })]) : null,
        ]),
        ef ? fcVeg(ep) : null,
        w ? fcBlock('Viento', [fcRow('Sopla', windText(w)), fcRow('Empuja hacia el', COMPASS[(Math.round(w.dir / 22.5) + 8) % 16])]) : null,
        fcNear(c.lat, c.lon),
        fcActions(c.lat, c.lon, bounds, viirs ? 'zona con fuego' : 'foco de calor'),
        fcHow(['Los focos son detecciones térmicas de los satélites NASA FIRMS (VIIRS de NOAA-20, NOAA-21 y Suomi NPP, y MODIS). Pasan por España unas pocas veces al día, así que aparecen por oleadas. Un foco suelto no es un incendio confirmado: puede ser una quema controlada, calor industrial o un error; se ocultan las fuentes fijas de calor conocidas.',
          'La superficie por focos la calcula SOSpk sumando los píxeles detectados en las últimas 24 h. El contorno y el reparto de terreno vienen de EFFIS (Copernicus, CC BY 4.0), solo para las provincias que tienes descargadas. No se mezcla con partes oficiales ni con prensa.',
          'Un incendio sin focos recientes no quiere decir que esté apagado: el humo o las nubes pueden tapar la detección.']),
      ], FC_NOTE);
    };
    windAt(c.lat, c.lon).then(show, function () { show(null); });
  }
  // Pulsar un contorno de EFFIS (sin focos recientes encima): misma ficha, con lo que da EFFIS
  function openBurn(f) {
    var p = f.properties || {}, ha = Math.round(+p.AREA_HA) || 0, b = burnBox(f), lat = (b[0] + b[2]) / 2, lon = (b[1] + b[3]) / 2;
    var pill = el('span', { class: 'al-pill', text: '🟥' }); pill.style.background = '#FF4B3E';
    openCard('Área quemada', [
      el('div', { class: 'fc-b' }, [el('div', { class: 'al-row' }, [pill, el('b', { text: 'Área quemada' + (p.COMMUNE && p.COMMUNE !== 'N.A.' ? ' · ' + p.COMMUNE : '') + (p.PROVINCE ? ' (' + p.PROVINCE + ')' : '') })]),
        el('div', { class: 'fc-chips' }, [el('span', { class: 'fc-chip sat', text: '🛰 Contorno por satélite (EFFIS)' })])]),
      fcBlock('Superficie', [fcRow('Contorno EFFIS', ha + ' ha'), fcRow('Parte oficial', 'SOSpk aún no la incluye'),
        fcP('Es el área quemada medida sobre imágenes de Sentinel-2 (unos 20 m de detalle). Suele ser mayor que la cifra oficial, porque mide el contorno completo y no una categoría de terreno.')]),
      fcBlock('Tiempo', [fcRow('Detectado', effisWhen(p.FIREDATE)), p.LASTUPDATE ? fcRow('Contorno actualizado', effisWhen(String(p.LASTUPDATE).slice(0, 19))) : null]),
      fcVeg(p), fcNear(lat, lon),
      fcActions(lat, lon, L.latLngBounds([b[0], b[1]], [b[2], b[3]]), 'área quemada EFFIS'),
      fcHow(['El contorno viene de EFFIS (Copernicus, CC BY 4.0), recortado a las provincias que tienes descargadas; se actualiza a diario y solo se muestran los de los últimos 7 días. Tarda entre 12 y 24 h en aparecer y no todos los fuegos pequeños llegan a tener uno.']),
    ], FC_NOTE);
  }
  setInterval(function () { if (document.visibilityState === 'visible' && lyrOn('inc')) loadHot(true); }, 300000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && lyrOn('inc')) loadHot(false); });
  map.on('moveend', renderHot);

  // --- Viento (MET Norway, CC BY 4.0, uso comercial permitido): flechas hacia donde sopla, con la velocidad en km/h ---
  var WIND_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
  var windCache = {}, windState = 'idle', windTimer = 0, windLayer = L.layerGroup().addTo(map);
  var COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
  function windText(w) { return Math.round(w.v) + ' km/h del ' + COMPASS[Math.round(w.dir / 22.5) % 16] + (w.g > w.v + 5 ? ' (rachas de ' + Math.round(w.g) + ')' : ''); }
  function windSnap(x) { return Math.round(x * 10) / 10; }
  function windParse(j) { // MET Norway da m/s: se pasa a km/h; esta fuente no da rachas
    var d0 = j && j.properties && j.properties.timeseries && j.properties.timeseries[0], c = d0 && d0.data && d0.data.instant && d0.data.instant.details;
    var v = c && +c.wind_speed * 3.6, d = c && +c.wind_from_direction;
    return isFinite(v) && isFinite(d) && v >= 0 && v < 400 ? { v: v, dir: ((d % 360) + 360) % 360, g: v, t: Date.now() } : null;
  }
  function windFetch(pts) { // [[lat, lon], ...] ya ajustados a la rejilla; una consulta por punto (máx. 6 a la vez); guarda en la caché
    var queue = pts.slice(), fails = 0, total = pts.length;
    function one() {
      var p = queue.shift();
      if (!p) return Promise.resolve();
      return fetch(WIND_URL + '?lat=' + p[0] + '&lon=' + p[1], { credentials: 'omit' })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) { var w = windParse(j); if (w) windCache[p[0] + ',' + p[1]] = w; else fails++; }, function () { fails++; })
        .then(one);
    }
    var workers = []; for (var i = 0; i < Math.min(6, total); i++) workers.push(one());
    return Promise.all(workers).then(function () { if (total && fails >= total) throw new Error('sin datos'); });
  }
  function windAt(lat, lon) {
    var p = [windSnap(lat), windSnap(lon)], k = p[0] + ',' + p[1], c = windCache[k];
    if (c && Date.now() - c.t < 900000) return Promise.resolve(c);
    return windFetch([p]).then(function () { if (!windCache[k]) throw new Error('sin datos'); return windCache[k]; });
  }
  function windKeys() {
    var size = map.getSize(), cell = 120 * dm(), pts = [], seen = {}, mine = pkgProvs();
    var c = map.getCenter(), mid = [windSnap(c.lat), windSnap(c.lng)];
    if (map.getZoom() < 7 || !borders || !mine.length) return [mid]; // muy alejado o sin provincias: una flecha en el centro
    for (var x = cell / 2; x < size.x; x += cell) for (var y = cell / 2 + 70; y < size.y - 40; y += cell) {
      var ll = map.containerPointToLatLng([x, y]), p = [windSnap(ll.lat), windSnap(ll.lng)], k = p[0] + ',' + p[1], pc = borders.provinceAt(p[0], p[1]);
      if (seen[k] || !pc || mine.indexOf(pc) < 0) continue;
      seen[k] = 1; pts.push(p);
    }
    return pts.length ? pts.slice(0, 60) : [mid];
  }
  function renderWind() {
    clearTimeout(windTimer);
    windLayer.clearLayers();
    if (!lyrOn('vie')) { windState = 'idle'; return; }
    windTimer = setTimeout(drawWind, 500);
  }
  function drawWind() {
    windLayer.clearLayers();
    if (!lyrOn('vie')) return;
    var pts = windKeys(), need = pts.filter(function (p) { var c = windCache[p[0] + ',' + p[1]]; return !c || Date.now() - c.t > 900000; });
    var paint = function () {
      windLayer.clearLayers();
      windKeys().forEach(function (p) {
        var w = windCache[p[0] + ',' + p[1]];
        if (!w) return;
        var pin = el('span', { class: 'windpin' + (w.v >= 40 ? ' hi' : w.v >= 20 ? ' mid' : ''), title: 'Viento ' + windText(w) }, [el('span', { class: 'wp-a', text: '➤' }), el('span', { class: 'wp-v', text: String(Math.round(w.v)) })]);
        pin.firstChild.style.transform = 'rotate(' + Math.round(w.dir + 90) + 'deg)'; // la flecha ➤ apunta al este: hacia donde sopla = dirección + 180°
        L.marker(p, { icon: L.divIcon({ className: 'pk-icon', html: pin, iconSize: null }), keyboard: false, zIndexOffset: -1000 })
          .on('click', function () { toast('Viento ' + windText(w), 4000); }).addTo(windLayer);
      });
    };
    paint();
    if (!need.length) { if (windState !== 'ok') { windState = 'ok'; renderLayers(); } return; }
    windFetch(need).then(function () { windState = 'ok'; paint(); renderLayers(); }).catch(function () { windState = 'error'; renderLayers(); });
  }
  map.on('moveend', renderWind);
  setInterval(function () { if (document.visibilityState === 'visible' && lyrOn('vie')) drawWind(); }, 900000);

  // --- Avisos meteorológicos vigentes (AEMET vía Meteoalarm): icono de alerta con el tipo y el enlace a la fuente ---
  var AVISOS_URL = 'https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-spain';
  var AVISOS_WEB = 'https://raw.githubusercontent.com/Cilantro-Corporation/SOSpk/live/avisos.xml'; // copia que se actualiza sola (la web no puede leer el servicio directamente)
  var avisos = [], avisosState = 'idle', avisosAt = 0;
  function liveFetch(url) {
    var http = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
    if (IS_NATIVE && http) return http.get({ url: url, responseType: 'text', connectTimeout: 10000, readTimeout: 20000 }).then(function (r) { return typeof r.data === 'string' ? r.data : String(r.data); });
    // En local (pruebas) el servidor de pruebas hace de intermediario; en la web real no hay (el servicio no admite lecturas desde páginas)
    var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    return fetch(local ? '/__proxy?u=' + encodeURIComponent(url) : url, { credentials: 'omit', cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); });
  }
  function myAvisos() {
    var mine = pkgProvs();
    return avisos.filter(function (a) { return a.prov && mine.indexOf(a.prov) >= 0; }).sort(function (x, y) { return y.rank - x.rank || x.onset - y.onset; });
  }
  function loadAvisos(force) {
    if (!lyrOn('avi')) { renderAlert(); return; }
    if (!force && avisosState === 'ok' && Date.now() - avisosAt < 600000) { renderAlert(); return; }
    if (avisosState === 'loading') return;
    avisosState = 'loading';
    renderAlert();
    liveFetch(IS_NATIVE || /^(localhost|127.0.0.1)$/.test(location.hostname) ? AVISOS_URL : AVISOS_WEB).then(function (t) { avisos = K.parseAvisos(t, Date.now()); avisosState = 'ok'; avisosAt = Date.now(); renderAlert(); renderLayers(); })
      .catch(function () { avisosState = 'error'; renderAlert(); renderLayers(); });
  }
  var LVCOL = { yellow: '#F2D600', orange: '#FF9F1C', red: '#FF4B3E' };
  function renderAlert() {
    var chip = $('alertChip');
    clear(chip);
    if (!lyrOn('avi') || avisosState === 'idle' || avisosState === 'loading') { chip.hidden = true; return; }
    if (avisosState === 'error') {
      chip.hidden = false; chip.className = 'alertchip off';
      chip.appendChild(el('span', { class: 'al-i', text: '⚠️' }));
      chip.appendChild(el('span', { class: 'al-t', text: navigator.onLine === false ? 'Sin conexión: avisos no disponibles' : 'Avisos no disponibles ahora' }));
      return;
    }
    var list = myAvisos();
    if (!list.length) { chip.hidden = true; return; }
    var top = list[0], types = [];
    list.forEach(function (a) { if (types.indexOf(a.tipo) < 0) types.push(a.tipo); });
    chip.hidden = false; chip.className = 'alertchip';
    chip.style.setProperty('--al', LVCOL[top.level]);
    chip.appendChild(el('span', { class: 'al-i', text: '⚠️' }));
    chip.appendChild(el('span', { class: 'al-t' }, [el('b', { text: 'Aviso ' + top.nivel.toLowerCase() }), ' · ' + types.slice(0, 2).join(', ') + (types.length > 2 ? '…' : '') + (list.length > 1 ? ' (' + list.length + ')' : '')]));
  }
  $('alertChip').addEventListener('click', function () { if (avisosState === 'error') { loadAvisos(true); return; } renderAlertList(); $('alertPanel').hidden = false; });
  $('alertClose').addEventListener('click', function () { $('alertPanel').hidden = true; });
  function renderAlertList() {
    var box = $('alertList');
    clear(box);
    var list = myAvisos();
    if (!list.length) box.appendChild(el('p', { class: 'set-help', text: 'No hay avisos vigentes en tus provincias.' }));
    list.forEach(function (a) {
      var pill = el('span', { class: 'al-pill', text: a.nivel });
      pill.style.background = LVCOL[a.level];
      box.appendChild(el('div', { class: 'al-item' }, [
        el('div', { class: 'al-row' }, [pill, el('b', { text: a.tipo })]),
        el('div', { class: 'al-sub', text: (a.zone || '') + ' · ' + provName(a.prov) }),
        el('div', { class: 'al-sub', text: 'Vigente hasta el ' + fmtWhen(a.expires) }),
        el('a', { class: 'al-link', href: a.link, target: '_blank', rel: 'noopener noreferrer', text: 'Ver el aviso en la fuente' }),
      ]));
    });
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && lyrOn('avi')) loadAvisos(false); });
  setInterval(function () { if (lyrOn('avi') && document.visibilityState === 'visible') loadAvisos(true); }, 600000);

  // --- Datos en directo de la DGT: balizas V16 activas e incidencias (accidentes, cortes, obras, obstáculos) ---
  // En la app Android se leen directamente del Punto de Acceso Nacional; en la web, de una copia que se actualiza sola cada pocos minutos.
  var SIT_URL = 'https://nap.dgt.es/datex2/v3/dgt/SituationPublication/datex2_v37.xml';
  var SIT_WEB = 'https://raw.githubusercontent.com/Cilantro-Corporation/SOSpk/live/situation.xml';
  var sits = [], sitState = 'idle', sitAt = 0, sitPub = 0;
  var SIT_KINDS = { v16: ['V16', 'Baliza V16'], acc: ['🚨', 'Accidente'], cor: ['⛔', 'Corte'], obs: ['⚠️', 'Obstáculo'], obr: ['🚧', 'Obras'] };
  var SIT_COL = { v16: '#FFB000', acc: '#FF4B3E', cor: '#FF4B3E', obs: '#FF9F1C', obr: '#FF7A00' }; // obras en naranja: el amarillo es el de las carreteras provinciales
  var trfOn = S.readJSON('trfk', null);
  if (!trfOn || typeof trfOn !== 'object') trfOn = { acc: true, cor: true, obs: true, obr: true };
  var liveLayer = L.layerGroup().addTo(map);
  function sitSource() {
    var local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    return IS_NATIVE || local ? SIT_URL : SIT_WEB;
  }
  function loadSits(force) {
    if (!lyrOn('v16') && !lyrOn('trf')) { sitState = 'idle'; renderLive(); return; }
    if (!force && sitState === 'ok' && Date.now() - sitAt < 90000) { renderLive(); return; }
    if (sitState === 'loading') return;
    sitState = 'loading';
    renderLive();
    liveFetch(sitSource()).then(function (t) {
      var pub = /<com:publicationTime>([^<]+)</.exec(t);
      sitPub = pub ? Date.parse(pub[1]) : Date.now();
      sits = K.parseSituations(t, Date.now());
      sitState = 'ok'; sitAt = Date.now();
      renderLive(); renderLayers();
    }).catch(function () { sitState = 'error'; renderLive(); renderLayers(); });
  }
  // Solo lo que cae en las provincias con paquete (como cámaras y avisos)
  function mySits(kind) {
    var mine = pkgProvs();
    if (!mine.length || !borders) return [];
    return sits.filter(function (s) {
      if (kind ? s.kind !== kind : s.kind === 'v16' || !trfOn[s.kind]) return false;
      if (s.pc === undefined) s.pc = borders.provinceAt(s.lat, s.lon) || null;
      return s.pc && mine.indexOf(s.pc) >= 0;
    });
  }
  var DIRS = { northBound: 'norte', southBound: 'sur', eastBound: 'este', westBound: 'oeste', northEastBound: 'noreste', northWestBound: 'noroeste', southEastBound: 'sureste', southWestBound: 'suroeste', inboundTowardsTown: 'hacia la ciudad', outboundFromTown: 'saliendo de la ciudad' };
  function ago(t) {
    var m = Math.max(0, Math.round((Date.now() - t) / 60000));
    return m < 1 ? 'ahora mismo' : m < 60 ? 'hace ' + m + ' min' : m < 1440 ? 'hace ' + Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : 'desde el ' + fmtWhen(t);
  }
  function mapsLink(lat, lon) { return 'https://www.google.com/maps/search/?api=1&query=' + lat.toFixed(6) + ',' + lon.toFixed(6); }
  function sitItem(s) {
    var k = SIT_KINDS[s.kind];
    return { badge: k[0], col: SIT_COL[s.kind], title: s.sub, lat: s.lat, lon: s.lon,
      lines: [(s.road || 'Carretera') + (s.km != null ? ' · km ' + K.formatKm(s.km) : '') + (DIRS[s.dir] ? ' · sentido ' + DIRS[s.dir] : ''), (s.mun || '') + (s.prov && s.prov !== s.mun ? ' (' + s.prov + ')' : ''),
        s.start ? (s.kind === 'v16' ? 'Activa ' + ago(s.start) : 'Desde ' + (Date.now() - s.start < 86400000 ? ago(s.start) : fmtWhen(s.start))) : ''] };
  }
  // Panel genérico de elementos en directo (balizas, incidencias, puntos de agua)
  function openItems(title, items, note) {
    $('liveTitle').textContent = title;
    var box = $('liveList');
    clear(box);
    if (!items.length) box.appendChild(el('p', { class: 'set-help', text: 'No hay nada que mostrar ahora en tus provincias.' }));
    items.slice(0, 60).forEach(function (it) {
      var pill = el('span', { class: 'al-pill', text: it.badge });
      pill.style.background = it.col;
      var lines = it.lines.filter(Boolean).map(function (t) { return el('div', { class: 'al-sub', text: t }); });
      box.appendChild(el('div', { class: 'al-item' }, [el('div', { class: 'al-row' }, [pill, el('b', { text: it.title })])].concat(lines, [
        el('div', { class: 'live-acts' }, [
          el('button', { type: 'button', class: 'pp-b', text: 'Ver en el mapa', onclick: function () { $('livePanel').hidden = true; map.setView([it.lat, it.lon], Math.max(map.getZoom(), 15), { animate: false }); } }),
          el('a', { class: 'pp-b', href: mapsLink(it.lat, it.lon), target: '_blank', rel: 'noopener noreferrer', text: 'Ir con Google Maps' }),
        ]),
      ])));
    });
    $('liveNote').textContent = note || '';
    $('livePanel').hidden = false;
  }
  $('liveClose').addEventListener('click', function () { $('livePanel').hidden = true; });
  function sitNote() {
    var age = sitPub ? Math.round((Date.now() - sitPub) / 60000) : 0;
    return 'Fuente: DGT (Punto de Acceso Nacional, «Powered by MITRAMS»).' + (age > 8 ? ' Datos de ' + ago(sitPub) + '.' : '') + ' Son orientativos: SOSpk no es un servicio oficial ni llama a emergencias.';
  }
  function sitIcon(s) {
    var k = SIT_KINDS[s.kind], pin = el('span', { class: 'livepin lp-' + s.kind, text: k[0], title: s.sub + (s.road ? ' · ' + s.road : '') });
    if (s.kind !== 'v16') pin.style.borderColor = SIT_COL[s.kind];
    return L.divIcon({ className: 'pk-icon', html: pin, iconSize: null });
  }
  // La DGT da el inicio y el fin de la incidencia; unidos en recta cortan las curvas. Se recorta el tramo de la propia
  // carretera entre esos dos puntos y el icono va a su mitad, sobre la carretera. Si no encaja, no se pinta tramo
  // (una recta larga sería falsa) y el icono va al punto de inicio que da la DGT.
  function sitPath(s) {
    if (s.geo !== undefined && s.geoC === C) return s.geo;
    s.geoC = C; s.geo = null;
    if (!s.lat0) { s.lat0 = s.lat; s.lon0 = s.lon; }
    s.lat = s.lat0; s.lon = s.lon0;
    if (s.pts.length < 2) return null;
    if (C && C.roadPath && s.road) {
      var name = String(s.road).toUpperCase().replace(/\s+/g, ''), alt = name.replace(/-([A-Z])$/, '$1'), r = null;
      [name, alt].forEach(function (n) { if (!r) r = C.roadPath(n, s.pts[0], s.pts[s.pts.length - 1]); });
      if (r && r.pts.length > 1) { s.geo = r; s.lat = r.mid[0]; s.lon = r.mid[1]; return s.geo; }
    }
    // Sin encaje: un tramo corto se deja tal cual; uno largo no se pinta y el icono va al inicio
    var p0 = s.pts[0], p1 = s.pts[s.pts.length - 1], dLat = (p1[0] - p0[0]) * 111320, dLon = (p1[1] - p0[1]) * 111320 * Math.cos(p0[0] * Math.PI / 180);
    if (Math.sqrt(dLat * dLat + dLon * dLon) <= 300) s.geo = { pts: s.pts, mid: [s.lat, s.lon] };
    else { s.lat = p0[0]; s.lon = p0[1]; }
    return s.geo;
  }
  function renderLive() {
    liveLayer.clearLayers();
    var chip = $('v16Chip');
    clear(chip);
    var v = lyrOn('v16') ? mySits('v16') : [];
    chip.hidden = !(lyrOn('v16') && ((sitState === 'ok' && v.length) || sitState === 'error'));
    if (!chip.hidden) {
      chip.className = 'alertchip v16' + (sitState === 'error' ? ' off' : '');
      chip.appendChild(el('span', { class: 'al-i', text: sitState === 'error' ? '⚠️' : '🆘' }));
      chip.appendChild(el('span', { class: 'al-t', text: sitState === 'error' ? (navigator.onLine === false ? 'Sin conexión: balizas V16 no disponibles' : 'Balizas V16 no disponibles ahora') : v.length + (v.length === 1 ? ' baliza V16 activa' : ' balizas V16 activas') }));
    }
    if (sitState !== 'ok') return;
    var z = map.getZoom(), b = map.getBounds().pad(0.15), items = [];
    if (lyrOn('v16')) v.forEach(function (s) { items.push(s); });
    if (lyrOn('trf')) mySits().forEach(function (s) { items.push(s); });
    var grid = {}, order = { v16: 0, acc: 1, cor: 2, obs: 3, obr: 4 }, n = 0;
    items.filter(function (s) { if (s.kind !== 'v16') sitPath(s); return b.contains([s.lat, s.lon]); }).sort(function (x, y) { return order[x.kind] - order[y.kind]; }).forEach(function (s) {
      if (n >= 500) return;
      if (s.kind !== 'v16' && s.kind !== 'acc') {
        if (z < 8) return;
        var pt = map.latLngToContainerPoint([s.lat, s.lon]), k = Math.floor(pt.x / (30 * dm())) + ':' + Math.floor(pt.y / (30 * dm()));
        if (grid[k]) return;
        grid[k] = 1;
      }
      n++;
      var g = s.kind !== 'v16' ? sitPath(s) : null;
      if (g && z >= 11) {
        // Tramo afectado como cinta de balizamiento (borde oscuro y franjas de color y blanco): no se confunde con ninguna carretera
        var col = gris ? '#888888' : SIT_COL[s.kind], op = gris ? 0.55 : 1;
        L.polyline(g.pts, { color: '#111111', weight: 11, opacity: 0.75 * op, lineCap: 'butt', interactive: false }).addTo(liveLayer);
        L.polyline(g.pts, { color: '#FFFFFF', weight: 7, opacity: op, lineCap: 'butt', interactive: false }).addTo(liveLayer);
        L.polyline(g.pts, { color: col, weight: 7, opacity: op, dashArray: '12 10', lineCap: 'butt', interactive: false }).addTo(liveLayer);
      }
      L.marker([s.lat, s.lon], { icon: sitIcon(s), keyboard: false, zIndexOffset: s.kind === 'v16' ? 900 : s.kind === 'acc' ? 800 : 400 })
        .on('click', function () { openItems(SIT_KINDS[s.kind][1], [sitItem(s)], sitNote()); }).addTo(liveLayer);
    });
  }
  $('v16Chip').addEventListener('click', function () {
    if (sitState === 'error') { loadSits(true); return; }
    openItems('Balizas V16 activas', mySits('v16').sort(function (a, b) { return (b.start || 0) - (a.start || 0); }).map(sitItem), sitNote());
  });
  map.on('moveend', renderLive);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') loadSits(false); });
  setInterval(function () { if (document.visibilityState === 'visible' && (lyrOn('v16') || lyrOn('trf'))) loadSits(true); }, 120000);

  // --- Puntos de agua para emergencias: hidrantes, tomas, depósitos y balsas (OpenStreetMap, con el paquete de la provincia) ---
  var aguaMeta = null, aguaMetaP = null, aguaLists = {}, aguaPending = {};
  var aguaLayer = L.layerGroup().addTo(map);
  var AGUA_T = [['Hidrante', '#FF4B3E'], ['Toma de aspiración', '#FF9F1C'], ['Depósito de agua', '#2F6BFF'], ['Charca contraincendios', '#00C2D1'], ['Balsa o embalse pequeño', '#00C2D1']];
  function loadAguaMeta() {
    if (aguaMetaP) return aguaMetaP;
    var ok = function (m) { return m && /^\d{8,12}$/.test(String(m.v)) && m.sizes && typeof m.sizes === 'object' ? m : null; };
    var local = S.loadJSON('data/agua.json').then(ok, function () { return null; });
    var remote = IS_NATIVE ? S.loadJSON(CFG.remoteBase + 'data/agua.json').then(ok, function () { return null; }) : Promise.resolve(null);
    aguaMetaP = Promise.all([local, remote]).then(function (r) { aguaMeta = r[1] && (!r[0] || r[1].v > r[0].v) ? r[1] : r[0]; return aguaMeta; });
    aguaMetaP.then(function (m) { if (!m) aguaMetaP = null; });
    return aguaMetaP;
  }
  function aguaCount(code) { return aguaMeta && aguaMeta.sizes[code] ? aguaMeta.sizes[code][0] : 0; }
  function loadAgua(code) {
    if (aguaLists[code]) return Promise.resolve(aguaLists[code]);
    if (aguaPending[code]) return aguaPending[code];
    var p = aguaPending[code] = loadAguaMeta().then(function (m) {
      if (m && !m.sizes[code]) throw new Error('sin datos');
      return S.getPlaces('agua', code, m && m.v);
    }).then(function (d) { aguaLists[code] = K.aguaEntries(d); return aguaLists[code]; });
    p.then(function () { delete aguaPending[code]; renderAgua(); }, function () { delete aguaPending[code]; });
    return p;
  }
  function dropAgua(code) { delete aguaLists[code]; S.removePlaces('agua', code); renderAgua(); }
  function allAgua() {
    var out = [];
    pkgProvs().forEach(function (c) { (aguaLists[c] || []).forEach(function (x) { out.push(x); }); });
    return out;
  }
  function renderAgua() {
    aguaLayer.clearLayers();
    if (!lyrOn('agu')) return;
    pkgProvs().forEach(function (c) { if (!aguaLists[c]) loadAgua(c).catch(function () { /* esa provincia no tiene */ }); });
    if (map.getZoom() < 12) return;
    var b = map.getBounds().pad(0.1), ctr = map.getCenter(), vis = [];
    allAgua().forEach(function (a) { if (b.contains([a.lat, a.lon])) vis.push(a); });
    vis.sort(function (x, y) { return K.distance([ctr.lat, ctr.lng], [x.lat, x.lon]) - K.distance([ctr.lat, ctr.lng], [y.lat, y.lon]); });
    var grid = {}, n = 0;
    for (var i = 0; i < vis.length && n < 500; i++) {
      var a = vis[i], pt = map.latLngToContainerPoint([a.lat, a.lon]), k = Math.floor(pt.x / (24 * dm())) + ':' + Math.floor(pt.y / (24 * dm()));
      if (grid[k]) continue;
      grid[k] = 1; n++;
      addAguaMarker(a);
    }
  }
  function addAguaMarker(a) {
    var t = AGUA_T[a.t] || AGUA_T[0], pin = el('span', { class: 'aguapin', text: '💧', title: t[0] + (a.n ? ' · ' + a.n : '') });
    pin.style.borderColor = t[1];
    L.marker([a.lat, a.lon], { icon: L.divIcon({ className: 'pk-icon', html: pin, iconSize: null }), keyboard: false, zIndexOffset: 300 })
      .on('click', function () { openItems(t[0], [{ badge: '💧', col: t[1], title: a.n || t[0], lat: a.lat, lon: a.lon, lines: [t[0], fmtLL(a.lat, a.lon)] }], 'Datos: © colaboradores de OpenStreetMap (ODbL). Pueden estar incompletos o desactualizados: compruébalo sobre el terreno.'); }).addTo(aguaLayer);
  }
  map.on('moveend', renderAgua);

  // --- Zonas y sectores: dibujar punto a punto; si se cierra es un sector (perímetro y área), si no, una ruta ---
  var ZMAX = 30;
  var ZPTS = 1000;   // puntos por sector o ruta; el dibujo se detiene aquí para que lo guardado siempre se pueda volver a leer
  function validZona(z) {
    if (!z || typeof z !== 'object' || typeof z.id !== 'string' || z.id.length > 24 || !Array.isArray(z.pts) || z.pts.length < 2 || z.pts.length > ZPTS) return false;
    for (var i = 0; i < z.pts.length; i++) { var p = z.pts[i]; if (!Array.isArray(p) || !isFinite(p[0]) || !isFinite(p[1]) || Math.abs(p[0]) > 90 || Math.abs(p[1]) > 180) return false; }
    return true;
  }
  function cleanZona(z) {
    return { id: z.id, im: z.im === 1 ? 1 : 0, n: typeof z.n === 'string' ? z.n.trim().slice(0, 40) : '', closed: z.closed === true && z.pts.length >= 3, pts: z.pts.map(function (p) { return [+(+p[0]).toFixed(6), +(+p[1]).toFixed(6)]; }),
      col: FAV_COLORS.indexOf(z.col) >= 0 ? z.col : FAV_COLORS[0], fil: FAV_COLORS.indexOf(z.fil) >= 0 ? z.fil : FAV_COLORS[0] };
  }
  function readZonas() { var v = S.readJSON('zonas', []); return Array.isArray(v) ? v.filter(validZona).slice(0, ZMAX).map(cleanZona) : []; }
  function writeZonas(list) { S.writeJSON('zonas', list.slice(0, ZMAX)); }
  var zonesLayer = L.layerGroup().addTo(map);
  // Tracks GPX del propio usuario (PRO): todo local, ver js/tracks.js
  var TR = window.KMTracks ? window.KMTracks.create({ map: map, L: L, toast: toast, onChange: function () { renderLayers(); renderTracksList(); },
    // Básica: 1 track; PRO: hasta 500. canAdd enseña el aviso de PRO cuando se llega al tope
    cap: function () { return isPremium() ? 500 : freeLimit('trk'); },
    capText: function () { return isPremium() ? '500' : freeLimit('trk') + ' en la versión Básica'; },
    canAdd: function () { return canAddTrack(true); },
    onRemove: function (id) { delFavImg('t|' + id); }, onManage: function () { openTracksSection(); },
    tip: function (layer, text, r) { bindPicTip(layer, text, 't|' + r.id, !!r.im, { direction: 'top', className: 'pic-tt' }); } }) : null;
  function zonaInfo(z) {
    var per = K.pathLength(z.pts, z.closed);
    return z.closed ? 'Perímetro ' + K.formatLength(per) + ' · Área ' + K.formatArea(K.polygonArea(z.pts)) : 'Longitud ' + K.formatLength(per);
  }
  function renderZonas() {
    zonesLayer.clearLayers();
    if (layerOn.zon === false) return;
    readZonas().forEach(function (z) {
      var shape = z.closed
        ? L.polygon(z.pts, { color: z.col, weight: 2.5, opacity: 0.95, fillColor: z.fil, fillOpacity: 0.1, interactive: false })
        : L.polyline(z.pts, { color: z.col, weight: 3.5, opacity: 0.95, interactive: false });
      shape.addTo(zonesLayer);
      if (z.n) {
        // Con foto, el nombre responde al cursor y al toque: junto al nombre aparece la foto en pequeño
        var pic = z.im === 1 && picOk(), zb = el('span', { class: 'pic-tip' }, [el('span', { class: 'pic-nm', text: z.n })]);
        // El evento se escucha antes de crear el cartel: uno permanente se abre en el mismo momento de crearlo
        if (pic) shape.on('tooltipopen', function (e) {
          var tt = e.tooltip, c = tt.getElement(), key = 'z|' + z.id;
          if (!c || c._picOn) return;
          c._picOn = true;
          var seen = 0;
          // «mouseenter/mouseleave» y no «mouseover/out»: no se repiten al cambiar el tamaño del cartel bajo el cursor
          L.DomEvent.on(c, 'mouseenter', function () { seen = Date.now(); showMini(zb, key, tt); });
          L.DomEvent.on(c, 'mouseleave', function () { hideMini(zb, tt); });
          // En el móvil el toque lanza antes un «mouseenter»: el segundo toque es el que la oculta
          L.DomEvent.on(c, 'click', function (ev) { L.DomEvent.stop(ev); if (Date.now() - seen < 700) return; if (zb.querySelector('.pic-mini')) hideMini(zb, tt); else showMini(zb, key, tt); });
        });
        shape.bindTooltip(zb, { permanent: true, direction: 'center', className: 'zone-label' + (pic ? ' has-pic' : ''), interactive: pic });
      }
    });
  }
  var drawing = null, drawLayer = L.layerGroup().addTo(map);
  function startDraw() {
    $('settings').hidden = true;
    closeSheet();
    drawing = { pts: [] };
    $('drawBar').hidden = false;
    document.body.classList.add('drawing');
    renderDraw();
  }
  function endDraw() {
    drawing = null;
    drawLayer.clearLayers();
    $('drawBar').hidden = true;
    document.body.classList.remove('drawing');
  }
  function renderDraw() {
    drawLayer.clearLayers();
    var pts = drawing.pts, n = pts.length;
    if (n > 1) L.polyline(pts, { color: '#C6F400', weight: 3, dashArray: '6 6', interactive: false }).addTo(drawLayer);
    if (n > 2) L.polygon(pts, { color: '#C6F400', weight: 0, fillColor: '#C6F400', fillOpacity: 0.1, interactive: false }).addTo(drawLayer);
    pts.forEach(function (p, i) { L.circleMarker(p, { radius: i === 0 ? 7 : 5, color: '#0B0B0B', weight: 2, fillColor: '#C6F400', fillOpacity: 1, interactive: false }).addTo(drawLayer); });
    var info = n ? n + (n === 1 ? ' punto' : ' puntos') + (n > 1 ? ' · ' + K.formatLength(K.pathLength(pts, false)) : '') + (n > 2 ? ' · cerrada: ' + K.formatLength(K.pathLength(pts, true)) + ', ' + K.formatArea(K.polygonArea(pts)) : '') : 'Toca el mapa para añadir puntos';
    $('drawInfo').textContent = info;
    $('drawClose').disabled = n < 3;
    $('drawRoute').disabled = n < 2;
    $('drawUndo').disabled = n < 1;
  }
  function addDrawPoint(ll) { if (drawing.pts.length >= ZPTS) { toast('Máximo ' + ZPTS + ' puntos por sector: ciérralo o guárdalo'); return; } drawing.pts.push([+ll.lat.toFixed(6), +ll.lng.toFixed(6)]); renderDraw(); }
  $('drawUndo').addEventListener('click', function () { if (drawing && drawing.pts.length) { drawing.pts.pop(); renderDraw(); } });
  $('drawCancel').addEventListener('click', endDraw);
  function finishDraw(closed) {
    if (!drawing) return;
    var list = readZonas();
    if (list.length >= ZMAX) { toast('Máximo ' + ZMAX + ' sectores: borra alguno'); return; }
    if (!isPremium() && list.length >= freeLimit('zon')) { endDraw(); canAddZona(true); return; }
    var z = cleanZona({ id: Date.now().toString(36), n: '', closed: closed, pts: drawing.pts, col: FAV_COLORS[0], fil: FAV_COLORS[0] });
    z.n = (closed ? 'Sector ' : 'Ruta ') + (list.length + 1);
    list.push(z);
    writeZonas(list);
    endDraw();
    renderZonas(); renderZonasList();
    editZona(z.id);
  }
  $('drawClose').addEventListener('click', function () { finishDraw(true); });
  $('drawRoute').addEventListener('click', function () { finishDraw(false); });
  // Lista de sectores (en Configuración)
  function renderZonasList() {
    var box = $('zonesList'), list = readZonas();
    clear(box);
    $('secSectores').hidden = !framework();
    $('zonesNew').classList.toggle('lock', !canAddZona(false));
    if (!list.length) box.appendChild(el('p', { class: 'set-help', text: 'Aún no tienes sectores. Pulsa «Nuevo sector» y toca el mapa punto a punto.' }));
    if (!isPremium()) box.appendChild(el('p', { class: 'set-help', text: 'Con la versión Básica puedes tener ' + freeLimit('zon') + (freeLimit('zon') === 1 ? ' sector' : ' sectores') + ' para probarlos. Con PRO, hasta ' + ZMAX + ', con nombre, color y foto.' }));
    list.forEach(function (z) {
      var dot = el('span', { class: 'zl-dot' });
      dot.style.background = z.closed ? z.fil : z.col; dot.style.borderColor = z.col;
      box.appendChild(el('div', { class: 'zl' }, [
        el('button', { type: 'button', class: 'zl-open', onclick: function () { $('settings').hidden = true; map.fitBounds(L.latLngBounds(z.pts).pad(0.3), { animate: false, maxZoom: 16 }); } }, [
          dot, el('span', { class: 'zl-t' }, [el('b', { text: (z.im ? '📷 ' : '') + (z.n || (z.closed ? 'Sector' : 'Ruta')) }), el('small', { text: zonaInfo(z) })]),
        ]),
        el('button', { type: 'button', class: 'zl-edit', 'aria-label': 'Editar nombre, color y foto', title: 'Editar nombre, color y foto', text: '✎ Editar', onclick: function () { $('settings').hidden = true; editZona(z.id); } }),
      ]));
    });
  }
  $('zonesNew').addEventListener('click', function () { if (!canAddZona(true)) return; startDraw(); });
  // Editor de zona: nombre, color del contorno y sombra interior
  var editingZ = null, zPic = null;
  function editZona(id) {
    var z = readZonas().filter(function (x) { return x.id === id; })[0];
    if (!z) return;
    editingZ = z;
    var box = $('zoneEditBody');
    clear(box);
    box.appendChild(el('div', { class: 'fe-where', text: zonaInfo(z) }));
    var name = el('input', { class: 'fe-name', id: 'zoneName', type: 'text', maxlength: '40', placeholder: 'Nombre', 'aria-label': 'Nombre de la zona', spellcheck: 'false' });
    name.value = z.n;
    name.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('zoneSave').click(); } });
    box.appendChild(name);
    function swatches(title, key) {
      box.appendChild(el('div', { class: 'fe-t', text: title }));
      var row = el('div', { class: 'fe-cols', role: 'radiogroup', 'aria-label': title });
      FAV_COLORS.forEach(function (c, i) {
        var b = el('button', { type: 'button', class: 'fe-col', role: 'radio', 'aria-label': 'Color ' + (i + 1), onclick: function () { editingZ[key] = c; mark(); } });
        b.style.background = c; b.dataset.v = c;
        row.appendChild(b);
      });
      box.appendChild(row);
      return row;
    }
    var r1 = z.closed || true ? swatches('Color del contorno', 'col') : null;
    var r2 = z.closed ? swatches('Sombra interior', 'fil') : null;
    zPic = picField(box, 'z|' + z.id, z.im === 1, 'La foto de un sector es una función PRO.');
    function mark() {
      [[r1, 'col'], [r2, 'fil']].forEach(function (pair) {
        if (!pair[0]) return;
        Array.prototype.forEach.call(pair[0].children, function (b) { var on = b.dataset.v === editingZ[pair[1]]; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
      });
    }
    mark();
    $('zoneEdit').hidden = false;
    if (z.pts.length) map.fitBounds(L.latLngBounds(z.pts).pad(0.5), { animate: false, maxZoom: 16, paddingBottomRight: [0, 280] });
  }
  function closeZoneEdit() { $('zoneEdit').hidden = true; editingZ = null; }
  $('zoneEditClose').addEventListener('click', closeZoneEdit);
  $('zoneSave').addEventListener('click', function () {
    if (!editingZ) return;
    var list = readZonas();
    var job = Promise.resolve(), k = 'z|' + editingZ.id;
    if (isPremium() && zPic) {
      if (zPic.v) { editingZ.im = 1; job = putFavImg(k, zPic.v); } else if (zPic.v === null) { editingZ.im = 0; job = delFavImg(k); }
    }
    list.forEach(function (z, i) { if (z.id === editingZ.id) { editingZ.n = $('zoneName').value.trim().slice(0, 40); list[i] = cleanZona(editingZ); } });
    writeZonas(list);
    closeZoneEdit();
    renderZonas(); renderZonasList();
    job.then(function () { toast('Sector guardado'); });
  });
  $('zoneDel').addEventListener('click', function () {
    if (!editingZ) return;
    var id = editingZ.id;
    delFavImg('z|' + id);
    writeZonas(readZonas().filter(function (z) { return z.id !== id; }));
    closeZoneEdit();
    renderZonas(); renderZonasList();
    toast('Sector borrado');
  });

  // Tracks GPX en Configuración: lista con filtro (puede haber cientos), y edición de nombre, color y foto
  var TRK_PAGE = 40, trkShow = TRK_PAGE, editingT = null, tPic = null;
  function fmtKm(m) { return m >= 1000 ? (m / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 }) + ' km' : Math.round(m) + ' m'; }
  function openTracksSection() { openSection('secTracks', 'Tracks'); }
  function renderTracksList() {
    var box = $('tracksList');
    if (!box) return;
    var sc = box.closest('.set-scroll'), keep = sc ? sc.scrollTop : 0;
    clear(box);
    $('secTracks').hidden = !framework() || !TR;
    if (!framework() || !TR) return;
    var prem = isPremium();
    $('tracksImport').classList.toggle('lock', !canAddTrack(false));
    $('tracksTools').hidden = !TR.count();
    $('tracksFilter').hidden = TR.count() < 6;
    var all = TR.list(), q = $('tracksFilter').value.trim().toLowerCase(), list = q ? all.filter(function (t) { return t.n.toLowerCase().indexOf(q) >= 0; }) : all;
    if (!all.length) box.appendChild(el('p', { class: 'set-help', text: prem ? 'Aún no tienes tracks. Pulsa «Importar tracks» y elige uno o varios archivos de tu móvil (GPX, KML, KMZ, TCX o GeoJSON).' : 'Aún no tienes tracks. Pulsa «Importar tracks» y elige un archivo de tu móvil (GPX, KML, KMZ, TCX o GeoJSON).' }));
    if (!prem) box.appendChild(el('p', { class: 'set-help', text: 'Con la versión Básica puedes tener ' + freeLimit('trk') + (freeLimit('trk') === 1 ? ' track' : ' tracks') + ' para probarlos. Con PRO, hasta 500, con nombre, color y foto.' }));
    else box.appendChild(el('p', { class: 'set-help', text: all.length + (all.length === 1 ? ' track' : ' tracks') + (q ? ' · ' + list.length + ' coinciden' : '') + (TR.persisted() ? '' : ' · no se guardarán al cerrar la app') }));
    list.slice(0, trkShow).forEach(function (t) {
      var dot = el('span', { class: 'zl-dot' });
      dot.style.background = t.col; dot.style.borderColor = t.col;
      box.appendChild(el('div', { class: 'zl' + (t.vis ? '' : ' off') }, [
        el('button', { type: 'button', class: 'zl-open', onclick: function () { $('settings').hidden = true; TR.update(t.id, { vis: true }); TR.goTo(t.id); } }, [
          dot, el('span', { class: 'zl-t' }, [el('b', { text: (t.im ? '📷 ' : '') + t.n }), el('small', { text: (t.len ? fmtKm(t.len) + ' · ' : '') + t.np.toLocaleString('es-ES') + ' puntos' + (t.wp ? ' · ' + t.wp + ' marcas' : '') + (t.vis ? '' : ' · oculto') })]),
        ]),
        el('button', { type: 'button', class: 'zl-edit', 'aria-label': 'Editar nombre, color y foto', title: 'Editar nombre, color y foto', text: '✎ Editar', onclick: function () { $('settings').hidden = true; editTrack(t.id); } }),
      ]));
    });
    if (list.length > trkShow) box.appendChild(el('button', { type: 'button', class: 'pp-b', text: 'Mostrar ' + Math.min(TRK_PAGE, list.length - trkShow) + ' más (' + (list.length - trkShow) + ' sin ver)', onclick: function () { trkShow += TRK_PAGE; renderTracksList(); } }));
    if (sc) sc.scrollTop = keep;
  }
  $('tracksFilter').addEventListener('input', function () { trkShow = TRK_PAGE; renderTracksList(); });
  $('tracksImport').addEventListener('click', function () { if (TR) TR.pick(); }); // pick() ya avisa de PRO si la versión Básica llegó a su tope
  $('tracksShowAll').addEventListener('click', function () { if (TR) TR.setAllVisible(true); });
  $('tracksHideAll').addEventListener('click', function () { if (TR) TR.setAllVisible(false); });
  $('tracksDelAll').addEventListener('click', function () {
    var b = $('tracksDelAll');
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Toca otra vez: borrar todos'; setTimeout(function () { b.dataset.sure = ''; b.textContent = 'Borrar todos'; }, 3500); return; }
    b.dataset.sure = ''; b.textContent = 'Borrar todos';
    if (TR) { TR.removeAll(); toast('Tracks borrados'); }
  });
  function editTrack(id) {
    var t = TR && TR.list().filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    editingT = { id: id, col: t.col };
    var box = $('trackEditBody');
    clear(box);
    box.appendChild(el('div', { class: 'fe-where', text: (t.len ? fmtKm(t.len) + ' · ' : '') + t.np.toLocaleString('es-ES') + ' puntos' + (t.wp ? ' · ' + t.wp + ' marcas' : '') }));
    var name = el('input', { class: 'fe-name', id: 'trackName', type: 'text', maxlength: '60', placeholder: 'Nombre', 'aria-label': 'Nombre del track', spellcheck: 'false' });
    name.value = t.n;
    name.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('trackSave').click(); } });
    box.appendChild(name);
    box.appendChild(el('div', { class: 'fe-t', text: 'Color' }));
    var row = el('div', { class: 'fe-cols', role: 'radiogroup', 'aria-label': 'Color del track' });
    function mark() { Array.prototype.forEach.call(row.children, function (b) { var on = b.dataset.v === editingT.col; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); }); }
    FAV_COLORS.forEach(function (c, i) {
      var b = el('button', { type: 'button', class: 'fe-col', role: 'radio', 'aria-label': 'Color ' + (i + 1), onclick: function () { editingT.col = c; mark(); } });
      b.style.background = c; b.dataset.v = c;
      row.appendChild(b);
    });
    box.appendChild(row);
    mark();
    tPic = picField(box, 't|' + id, t.im === 1, 'La foto de un track es una función PRO.');
    $('trackEdit').hidden = false;
  }
  function closeTrackEdit() { $('trackEdit').hidden = true; editingT = null; }
  $('trackEditClose').addEventListener('click', closeTrackEdit);
  $('trackSave').addEventListener('click', function () {
    if (!editingT || !TR) return;
    var id = editingT.id, patch = { n: $('trackName').value, col: editingT.col }, job = Promise.resolve();
    if (isPremium() && tPic) {
      if (tPic.v) { patch.im = 1; job = putFavImg('t|' + id, tPic.v); } else if (tPic.v === null) { patch.im = 0; job = delFavImg('t|' + id); }
    }
    closeTrackEdit();
    job.then(function () { TR.update(id, patch); toast('Track guardado'); });
  });
  $('trackGo').addEventListener('click', function () { if (!editingT || !TR) return; var id = editingT.id; closeTrackEdit(); TR.update(id, { vis: true }); TR.goTo(id); });
  $('trackDel').addEventListener('click', function () {
    if (!editingT || !TR) return;
    var id = editingT.id; closeTrackEdit(); TR.remove(id); toast('Track borrado');
  });

  // --- Panel «Capas» ---
  var LAYERS = [['cam', '📷', 'Cámaras de tráfico'], ['v16', '🆘', 'Balizas V16 activas'], ['trf', '🚧', 'Accidentes, cortes y obras'], ['avi', '⛈️', 'Avisos meteorológicos'], ['inc', '🔥', 'Incendios activos'], ['vie', '🌬️', 'Viento'],
    ['agu', '💧', 'Hidrantes y puntos de agua'], ['zon', '⬡', 'Sectores'], ['trk', '🥾', 'Tracks']];
  function layerErr() { return navigator.onLine === false ? 'Sin conexión' : 'No disponible ahora'; }
  function layerNote(k) {
    if (k === 'trk') return !TR ? '' : layerOn.trk === false ? 'Ocultos' : TR.note();
    if (k === 'zon') return layerOn.zon === false ? 'Ocultos' : readZonas().length + (readZonas().length === 1 ? ' sector' : ' sectores');
    if (!pkgProvs().length) return 'Descarga una provincia';
    if (!lyrOn(k)) return 'Apagada';
    if (k === 'cam') return allCams().length + ' cámaras';
    if (k === 'agu') return allAgua().length.toLocaleString('es-ES') + ' puntos';
    if (k === 'v16' || k === 'trf') return sitState === 'error' ? layerErr() : sitState === 'loading' ? 'Consultando…' : sitState === 'ok' ? (k === 'v16' ? mySits('v16').length + ' activas' : mySits().length + ' incidencias') : '';
    if (k === 'avi') return avisosState === 'error' ? layerErr() : avisosState === 'loading' ? 'Consultando…' : avisosState === 'ok' ? (myAvisos().length ? myAvisos().length + ' vigentes' : 'Sin avisos vigentes') : '';
    if (k === 'vie') return windState === 'error' ? layerErr() : 'Flechas de viento';
    return hotState === 'ok' ? mineHot().length + ' focos de hoy' : hotState === 'error' ? 'Mapa de EFFIS' : hotState === 'loading' ? 'Consultando…' : 'Focos de hoy';
  }
  function renderLayers() {
    var box = $('layersList'), pop = $('layersPop'), keep = pop ? pop.scrollTop : 0;
    if (!box) return;
    renderLayersInner(box);
    if (pop && keep) pop.scrollTop = keep;
  }
  function renderLayersInner(box) {
    clear(box);
    LAYERS.forEach(function (l) {
      var prem = isPremium() || layerFree(l[0]), on = prem && lyrOn(l[0]);
      box.appendChild(el('button', { type: 'button', class: 'lyr' + (prem ? (on ? ' on' : '') : ' lock'), 'aria-label': l[2] + (prem ? (on ? ' (activada)' : ' (apagada)') : ' (PRO)'),
        onclick: function () { toggleLayer(l[0], l[2]); } }, [
        el('span', { class: 'lyr-i', text: l[1] }), el('span', { class: 'lyr-t', text: l[2] }),
        el('span', { class: 'lyr-s', text: prem ? layerNote(l[0]) : '🔒' }),
      ]));
      if (l[0] === 'trk' && on && TR) box.appendChild(TR.panel());
      if (l[0] === 'trf' && on) {
        var sub = el('div', { class: 'lyr-sub' });
        [['acc', 'Accidentes'], ['cor', 'Cortes'], ['obs', 'Obstáculos'], ['obr', 'Obras']].forEach(function (c) {
          sub.appendChild(el('button', { type: 'button', class: 'subchip' + (trfOn[c[0]] ? ' on' : ''), text: c[1], 'aria-pressed': trfOn[c[0]] ? 'true' : 'false',
            onclick: function () { trfOn[c[0]] = !trfOn[c[0]]; S.writeJSON('trfk', trfOn); renderLive(); renderLayers(); } }));
        });
        box.appendChild(sub);
      }
    });
  }
  function toggleLayer(k, title) {
    if (!isPremium() && !layerFree(k)) { showPremium(title + ' es una función PRO.'); return; }
    if (k !== 'zon' && k !== 'trk' && !pkgProvs().length && !lyrOn(k)) toast('Descarga una provincia en Configuración para ver esta capa');
    layerOn[k] = !lyrOn(k);
    S.writeJSON('capas', layerOn);
    applyLayers();
    renderLayers();
  }
  function applyLayers() {
    renderZonas();
    if (TR) TR.render(lyrOn('trk'));
    renderTracksList();
    renderCams();
    applyFire();
    loadAvisos(false);
    renderAlert();
    loadSits(false);
    renderLive();
    renderAgua();
    renderWind();
  }

  map.on('moveend', function () { syncPackage(); });
  renderZonas();
  loadCamMeta().then(function () { renderSettingsList(); });
  applyLayers();
  densReady = true;

  // ---------- Mapas sin conexión (app Android): el fondo del mapa de tus provincias guardado en el móvil ----------
  // Las teselas del IGN se guardan en el almacén del dispositivo; el mapa las usa primero y solo pide a internet las que faltan.
  var MAP_LAYERS = {
    base: { name: 'Mapa', defs: [{ svc: 'ign-base', layer: 'IGNBaseTodo', fmt: 'image/png', kb: 45 }] },
    sat: { name: 'Satélite', defs: [{ svc: 'pnoa-ma', layer: 'OI.OrthoimageCoverage', fmt: 'image/jpeg', kb: 15 }, { svc: 'ign-base', layer: 'IGNBaseOrto', fmt: 'image/png', kb: 10 }] },
  };
  var MAP_ZOOMS = [[13, 'Medio', 'calles principales'], [14, 'Alto', 'calles y caminos']];
  // Muy alto (zoom 15): hecho, solo PRO y con aviso de peso, pero apagado hasta que el CNIG autorice (CFG.mapMuyAlto). Máximo (16) sigue aplazado (ver docs/premium/TRACKS-Y-MAPAS.md)
  if (CFG.mapMuyAlto === true) MAP_ZOOMS.push([15, 'Muy alto', 'calles, caminos y pistas']);
  var mapOpt = S.readJSON('mapopt', null);
  if (!mapOpt || !MAP_LAYERS[mapOpt.layer] || MAP_ZOOMS.every(function (z) { return z[0] !== mapOpt.z; })) mapOpt = { layer: mapOpt && MAP_LAYERS[mapOpt.layer] ? mapOpt.layer : 'base', z: 13 };
  var mapStore = S.readJSON('mapas', {});
  if (!mapStore || typeof mapStore !== 'object' || Array.isArray(mapStore)) mapStore = {};
  var mapJob = null, mapAsk = null, estMemo = {};
  function tileUrl(d, z, x, y) { return L.Util.template(WMTS, { svc: d.svc, layer: d.layer, fmt: d.fmt, z: z, x: x, y: y }); }
  function lon2x(lon, z) { return Math.floor((lon + 180) / 360 * Math.pow(2, z)); }
  function lat2y(lat, z) { var r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z)); }
  function x2lon(x, z) { return x / Math.pow(2, z) * 360 - 180; }
  function y2lat(y, z) { var n = Math.PI - 2 * Math.PI * y / Math.pow(2, z); return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); }
  // Teselas de una provincia, una a una (sin guardar la lista entera): las que tocan la provincia
  function tileIter(code, minZ, maxZ) {
    var bb = borders && borders.bbox(code), z = minZ, x, y, x0, x1, y0, y1;
    function setZ() {
      x0 = lon2x(bb[1], z); x1 = lon2x(bb[3], z); y0 = lat2y(bb[2], z); y1 = lat2y(bb[0], z); x = x0; y = y0;
    }
    // Una tesela cuenta si algún punto de una rejilla de 4×4 dentro de ella cae en la provincia; si el rango es pequeño, entran todas
    function inside(zz, xx, yy) {
      if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 6) return true;
      var w = x2lon(xx, zz), e = x2lon(xx + 1, zz), n = y2lat(yy, zz), s = y2lat(yy + 1, zz);
      for (var i = 0; i < 4; i++) for (var k = 0; k < 4; k++) {
        if (borders.provinceAt(n + (s - n) * (i + 0.5) / 4, w + (e - w) * (k + 0.5) / 4) === code) return true;
      }
      return false;
    }
    if (bb) setZ();
    return { next: function () {
      if (!bb) return null;
      for (;;) {
        if (y > y1) { z++; if (z > maxZ) return null; setZ(); }
        var tx = x, ty = y;
        x++; if (x > x1) { x = x0; y++; }
        if (inside(z, tx, ty)) return [z, tx, ty];
      }
    } };
  }
  // Nº de teselas de una provincia hasta un zoom: exacto hasta el 12 y, por encima, 4 veces más en cada nivel
  function tileCount(code, maxZ) {
    var k = code + '|' + maxZ;
    if (estMemo[k]) return estMemo[k];
    var it = tileIter(code, 6, Math.min(maxZ, 12)), n = 0, t, byZ = {};
    while ((t = it.next())) { n++; byZ[t[0]] = (byZ[t[0]] || 0) + 1; }
    for (var z = 13; z <= maxZ; z++) n += (byZ[12] || 0) * Math.pow(4, z - 12);
    return (estMemo[k] = n);
  }
  function mapMB(code, layerKey, z) {
    var kb = MAP_LAYERS[layerKey].defs.reduce(function (s, d) { return s + d.kb; }, 0);
    return tileCount(code, z) * kb / 1024;
  }
  function fmtMB(mb) { return mb < 1 ? '<1 MB' : mb < 10 ? mb.toFixed(1).replace('.', ',') + ' MB' : mb < 1000 ? Math.round(mb) + ' MB' : (mb / 1024).toFixed(1).replace('.', ',') + ' GB'; }
  function b64bytes(s) {
    var bin = atob(s), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  function httpTile(url) {
    var http = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
    if (!http) return Promise.reject(new Error('solo en la app'));
    return http.get({ url: url, responseType: 'blob', connectTimeout: 10000, readTimeout: 20000 }).then(function (r) {
      if (r.status !== 200 || typeof r.data !== 'string') throw new Error('HTTP ' + r.status);
      var arr = b64bytes(r.data), ct = (r.headers && (r.headers['Content-Type'] || r.headers['content-type'])) || 'image/png';
      if (!/^image\/(png|jpeg)\b/i.test(ct)) throw new Error('no es una imagen');   // solo PNG y JPEG (nunca SVG ni HTML)
      return { resp: new Response(new Blob([arr], { type: ct }), { headers: { 'Content-Type': ct } }), size: arr.length };
    });
  }
  var mapSaved = 0;
  function saveMapStore() { S.writeJSON('mapas', mapStore); tilesAny = Object.keys(mapStore).length > 0; }
  function startMapDownload(code, layerKey, maxZ) {
    if (mapJob) { toast('Ya hay una descarga en curso'); return; }
    if (!IS_NATIVE || !hasTileCache) { toast('Los mapas sin conexión están en la app Android'); return; }
    if (maxZ > 13 && !isPremium()) { showPremium('El detalle alto de los mapas sin conexión es una función PRO.'); return; }
    var defs = MAP_LAYERS[layerKey].defs, it = tileIter(code, 6, maxZ), est = Math.max(1, tileCount(code, maxZ) * defs.length), n = 0, fails = 0, bytes = 0, key = code + '|' + layerKey;
    var job = mapJob = { key: key, cancel: false, pct: 0 };
    tilesAny = true;
    renderMapasList();
    var last = 0;
    function tick() { job.pct = Math.min(99, Math.round(n / est * 100)); if (Date.now() - last > 700) { last = Date.now(); renderMapasList(); } }
    caches.open(TILE_CACHE).then(function (cache) {
      function worker() {
        return new Promise(function (resolve) {
          (function loop() {
            if (job.cancel || fails >= 60) { resolve(); return; }
            var t = it.next();
            if (!t) { resolve(); return; }
            Promise.all(defs.map(function (d) {
              var url = tileUrl(d, t[0], t[1], t[2]);
              return cache.match(url).then(function (hit) {
                if (hit) { n++; return; }
                return httpTile(url).then(function (r) { bytes += r.size; return cache.put(url, r.resp); }).then(function () { n++; fails = 0; }, function () { n++; fails++; });
              });
            })).then(function () { tick(); loop(); }, function () { fails++; loop(); });
          })();
        });
      }
      return Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
    }).then(function () {
      var ok = !job.cancel && fails < 60;
      if (ok) { mapStore[key] = { z: maxZ, mb: Math.round(est * defs.reduce(function (s, d) { return s + d.kb; }, 0) / defs.length / 1024) }; saveMapStore(); }
      mapJob = null;
      toast(job.cancel ? 'Descarga cancelada: lo ya guardado se conserva' : ok ? provName(code) + ': mapa ' + MAP_LAYERS[layerKey].name.toLowerCase() + ' guardado' : 'La descarga se interrumpió: comprueba la conexión y vuelve a pulsar para seguir', 4000);
      renderMapasList();
    }, function () { mapJob = null; toast('No se pudo guardar el mapa (¿poco espacio?)'); renderMapasList(); });
  }
  function deleteMap(code, layerKey) {
    var rec = mapStore[code + '|' + layerKey];
    if (!rec || mapJob) return;
    var defs = MAP_LAYERS[layerKey].defs, it = tileIter(code, 6, rec.z);
    caches.open(TILE_CACHE).then(function (cache) {
      return new Promise(function (resolve) {
        (function loop(i) {
          var t, jobs = [];
          for (var k = 0; k < 200 && (t = it.next()); k++) defs.forEach(function (d) { jobs.push(cache.delete(tileUrl(d, t[0], t[1], t[2]))); });
          if (!jobs.length) { resolve(); return; }
          Promise.all(jobs).then(function () { setTimeout(function () { loop(i + 1); }, 0); });
        })(0);
      });
    }).then(function () {
      delete mapStore[code + '|' + layerKey];
      saveMapStore();
      toast('Mapa de ' + provName(code) + ' borrado del móvil');
      renderMapasList();
    });
  }
  function segBtns(items, cur, onPick, label) {
    var row = el('div', { class: 'segs', role: 'radiogroup', 'aria-label': label });
    items.forEach(function (it) {
      row.appendChild(el('button', { type: 'button', class: 'segbtn' + (it[0] === cur ? ' on' : ''), role: 'radio', 'aria-checked': it[0] === cur ? 'true' : 'false', text: it[1], onclick: function () { onPick(it[0]); } }));
    });
    return row;
  }
  function renderMapasList() {
    var sc = $('mapasBody') && $('mapasBody').closest('.set-scroll'), top = sc ? sc.scrollTop : 0;
    renderMapasInner();
    if (sc) sc.scrollTop = top;
  }
  function renderMapasInner() {
    var box = $('mapasBody');
    if (!box) return;
    $('secMapas').hidden = !framework() || !IS_NATIVE;
    clear(box);
    if (!framework()) return;
    if (!IS_NATIVE) { box.appendChild(el('p', { class: 'set-help', text: 'Los mapas sin conexión están disponibles en la app Android.' })); return; }
    box.appendChild(el('p', { class: 'set-help', text: 'Guarda en el móvil el fondo del mapa de tus provincias para verlo sin cobertura. Los PK, las carreteras y los pueblos ya funcionan sin conexión; esto añade el mapa de fondo. Cuanto más detalle, más espacio.' }));
    if (!isPremium() && mapOpt.z > 13) { mapOpt.z = 13; S.writeJSON('mapopt', mapOpt); }
    var tl = segBtns([['base', 'Topográfico'], ['sat', 'Satélite']], mapOpt.layer, function (v) { mapOpt.layer = v; S.writeJSON('mapopt', mapOpt); mapAsk = null; renderMapasList(); }, 'Tipo de mapa');
    box.appendChild(el('div', { class: 'map-line' }, [el('span', { class: 'map-lbl', text: 'Tipo de mapa' }), tl]));
    var dsegs = el('div', { class: 'segs', role: 'radiogroup', 'aria-label': 'Nivel de detalle' });
    MAP_ZOOMS.forEach(function (z) {
      var sum = 0, lock = z[0] > 13 && !isPremium();
      selected.forEach(function (c) { sum += mapMB(c, mapOpt.layer, z[0]); });
      dsegs.appendChild(el('button', { type: 'button', class: 'segbtn' + (z[0] === mapOpt.z ? ' on' : '') + (lock ? ' lock' : ''), role: 'radio', 'aria-checked': z[0] === mapOpt.z ? 'true' : 'false', text: (lock ? '🔒 ' : '') + z[1] + (selected.length ? ' · ' + fmtMB(sum) : ''),
        onclick: function () { if (lock) { showPremium('El detalle alto de los mapas sin conexión es una función PRO.'); return; } mapOpt.z = z[0]; S.writeJSON('mapopt', mapOpt); mapAsk = null; renderMapasList(); } }));
    });
    box.appendChild(el('div', { class: 'map-line' }, [el('span', { class: 'map-lbl', text: 'Detalle' }), dsegs]));
    var zd = MAP_ZOOMS.filter(function (z) { return z[0] === mapOpt.z; })[0];
    box.appendChild(el('p', { class: 'set-help', text: zd ? zd[1] + ': ' + zd[2] + '.' : '' }));
    if (mapOpt.z >= 15) box.appendChild(el('p', { class: 'set-help warn', text: '⚠️ El detalle muy alto ocupa mucho: una provincia grande puede pasar de 1 GB. Mira el peso de cada provincia en su botón, usa wifi y comprueba que te queda espacio. Al pulsar «Descargar» te pedirá confirmar antes de empezar. Se baja provincia a provincia: puedes cancelar y lo ya guardado se conserva. Sin cobertura, al acercar más allá de lo guardado se estira la imagen.' }));
    if (!selected.length) box.appendChild(el('p', { class: 'set-help', text: 'Marca antes alguna provincia en «Provincias».' }));
    var total = 0;
    Object.keys(mapStore).forEach(function (k) { total += mapStore[k].mb || 0; });
    selected.forEach(function (code) {
      var key = code + '|' + mapOpt.layer, rec = mapStore[key], job = mapJob && mapJob.key === key, mb = mapMB(code, mapOpt.layer, mapOpt.z), tail;
      if (job) tail = [el('span', { class: 'pp-s', text: mapJob.pct + ' %' }), el('button', { type: 'button', class: 'pp-b del', text: 'Cancelar', onclick: function () { mapJob.cancel = true; } })];
      else if (rec && rec.z >= mapOpt.z) tail = [el('span', { class: 'pp-s ok', text: '✓ ' + fmtMB(rec.mb) + ' · zoom ' + rec.z }), el('button', { type: 'button', class: 'pp-b del', text: 'Borrar', onclick: function () { deleteMap(code, mapOpt.layer); } })];
      else tail = [el('button', { type: 'button', class: 'pp-b pp-par' + (mapAsk === key ? ' ask' : ''), text: mapAsk === key ? 'Confirmar ' + fmtMB(mb) : (rec ? 'Ampliar ' : 'Descargar ') + '≈ ' + fmtMB(mb), onclick: function () {
        if (mb > 120 && mapAsk !== key) { mapAsk = key; renderMapasList(); return; }
        mapAsk = null;
        var go = function () { startMapDownload(code, mapOpt.layer, mapOpt.z); };
        if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(function (e) {
          if (e && e.quota && e.quota - e.usage < mb * 1.1 * 1048576) toast('No hay espacio suficiente: necesitas unos ' + fmtMB(mb * 1.1) + ' libres y quedan ' + fmtMB(Math.max(0, (e.quota - e.usage) / 1048576)), 5000);
          else go();
        }, go); else go();
      } })];
      box.appendChild(el('div', { class: 'prov-par map-row' }, [el('span', { class: 'pp-t', text: provName(code) })].concat(tail)));
    });
    if (total) box.appendChild(el('p', { class: 'set-help', text: 'Guardado en el móvil: unos ' + fmtMB(total) + '.' }));
  }

  // ---------- Ubicación y PK más cercano (en la misma ficha que cualquier punto) ----------
  var watchId = null, meMarker = null, accCircle = null, firstFix = false, autoAsked = {};
  function showMe() {
    if (!me) return;
    alternatives = [coordResult(me.lat, me.lon, 'tu ubicación', true, me.acc)]; altIdx = 0;
    renderResult(true);
  }
  function stopLocate() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    if (meMarker) { map.removeLayer(meMarker); map.removeLayer(accCircle); meMarker = accCircle = null; }
    $('btnLocate').classList.remove('on');
    if (current && current.me) closeSheet();
    locked = false;
  }
  $('btnLocate').addEventListener('click', function () {
    if (watchId != null) { stopLocate(); return; }
    if (!('geolocation' in navigator)) { toast('Este dispositivo no permite obtener la ubicación'); return; }
    $('btnLocate').classList.add('on');
    firstFix = true;
    toast('Buscando tu ubicación…');
    watchId = navigator.geolocation.watchPosition(function (pos) {
      var lat = pos.coords.latitude, lon = pos.coords.longitude, acc = pos.coords.accuracy;
      me = { lat: lat, lon: lon, acc: acc, t: Date.now() };
      if (!meMarker) {
        accCircle = L.circle([lat, lon], { radius: acc, color: '#1A73E8', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(map);
        meMarker = L.marker([lat, lon], { icon: L.divIcon({ className: 'pk-icon', html: '<span class="me"></span>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, keyboard: false, zIndexOffset: 100000 }).addTo(map);
      } else { meMarker.setLatLng([lat, lon]); accCircle.setLatLng([lat, lon]).setRadius(acc); }
      // Con el PK bloqueado la ficha no cambia; si se está viendo otro resultado, solo se actualiza su distancia
      if (!locked) {
        if (firstFix || (current && current.me)) showMe();
        else if (current) renderResult(true);
      }
      var prov = borders && borders.provinceAt(lat, lon);
      if (prov && !provData[prov] && autoProv && !autoAsked[prov] && provState[prov] !== 'loading') {
        autoAsked[prov] = true;
        addProvince(prov, { suffix: ' (tu ubicación)' }).then(function () { if (current && current.me && !locked) showMe(); });
      }
      if (firstFix) { firstFix = false; focusPoint(lat, lon, 15); }
    }, function (err) {
      stopLocate();
      toast(err.code === 1 ? 'Permiso de ubicación denegado. Actívalo en los ajustes.' : 'No se pudo obtener la ubicación');
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  });
  // Bloquear PK: el PK más cercano queda fijo en grande (para dar el aviso aunque se siga circulando)
  $('resLock').addEventListener('click', function () {
    locked = !locked;
    lockedAt = Date.now();
    if (!locked && me) showMe(); else renderResult(true);
    toast(locked ? 'PK bloqueado: no cambiará hasta que lo desbloquees' : 'PK desbloqueado');
  });

  // Mantener pulsado (o clic derecho) igual que pulsar: la ficha del punto (iOS no lanza contextmenu: se detecta a mano)
  var lastPress = 0;
  function pressAt(ll) {
    if (drawing || Date.now() - lastPress < 800 || !C) return;
    lastPress = Date.now();
    showCoord(ll.lat, ll.lng, 'punto marcado', true);
  }
  map.on('contextmenu', function (e) { pressAt(e.latlng); });
  // Pulsar un sitio del mapa: su ficha como si fuera un PK (coordenadas, PK más cercanos, ir con Maps, copiar, favorito)
  map.on('click', function (e) {
    if (drawing) { addDrawPoint(e.latlng); return; }
    if (!C || Date.now() - lastPress < 800) return;
    showCoord(e.latlng.lat, e.latlng.lng, 'punto del mapa', true);
  });
  (function () {
    var timer = null, start = null, box = map.getContainer();
    function cancel() { clearTimeout(timer); timer = null; }
    box.addEventListener('touchstart', function (e) {
      cancel();
      if (e.touches.length !== 1) return;
      start = [e.touches[0].clientX, e.touches[0].clientY];
      timer = setTimeout(function () { var r = box.getBoundingClientRect(); pressAt(map.containerPointToLatLng([start[0] - r.left, start[1] - r.top])); }, 600);
    }, { passive: true });
    box.addEventListener('touchmove', function (e) {
      var t = e.touches[0];
      if (!start || !t || Math.abs(t.clientX - start[0]) > 10 || Math.abs(t.clientY - start[1]) > 10) cancel();
    }, { passive: true });
    box.addEventListener('touchend', cancel, { passive: true });
    box.addEventListener('touchcancel', cancel, { passive: true });
  })();

  $('btnLayer').addEventListener('click', function () { satellite = !satellite; S.writeJSON('sat', satellite); applyLayer(); });

  // ---------- Enlace directo: #A-2/44.3/1  o  #@40.62,-3.15 ----------
  function fromHash() {
    var h = (location.hash || '').slice(1);
    if (!h || h.length > 80) return false;
    var parts;
    try { parts = decodeURIComponent(h).split('/'); } catch (e) { return false; }
    if (parts[0].charAt(0) === '@') {
      var co = KC.parse(parts[0].slice(1));
      if (co && !co.short) { roadInput.value = fmtLL(co.lat, co.lon, 6); showCoord(co.lat, co.lon, 'enlace'); return true; }
      return false;
    }
    var road = C.resolveRoad(parts[0]);
    if (!road) return false;
    pickRoad(road, false);
    var km = K.parseKm(parts[1]);
    if (!isFinite(km)) return true;
    var d = parts[2] === '1' ? 1 : parts[2] === '-1' ? -1 : 0;
    dir = C.roadInfo(road).dual ? d : 0; renderDir();
    kmInput.value = K.formatKm(km);
    search();
    return true;
  }

  // ---------- Arranque ----------
  function validData(d) { return !!d && K.validIndex(d.index) && K.validBorders(d.borders) && d.index.v === d.borders.v; }
  function setIndex(idx, bor) {
    index = idx;
    borders = K.createBorders(bor);
    provByCode = {};
    index.provs.forEach(function (p) { provByCode[p.code] = p; });
    $('dataDate').textContent = 'Datos: ' + String(index.v).replace(/^(\d{4})(\d{2})(\d{2})\d*$/, '$3/$2/$1') + '.';
  }
  // Índice y límites: los de la app o, en el APK, unos más nuevos descargados antes de la web
  function loadBase() {
    var bundled = Promise.all([S.loadJSON('data/index.json'), S.loadJSON('data/borders.json')]).then(function (r) { return { index: r[0], borders: r[1] }; });
    if (!IS_NATIVE) return bundled;
    return Promise.all([bundled, S.storedData()]).then(function (r) {
      return validData(r[1]) && r[1].index.v > r[0].index.v ? r[1] : r[0];
    });
  }
  // Indicador de carga (anillo lima): se ve mientras arranca y mientras se reintenta una descarga que falla
  function showLoading(t) { var b = $('loading'); if (!b) return; $('loadingText').textContent = t || 'Cargando datos…'; b.hidden = false; }
  function hideLoading() { var b = $('loading'); if (b) b.hidden = true; }
  // Un fallo momentáneo (red lenta, la web justo después de publicarse una versión) no debe dar error: se reintenta tres veces, esperando cada vez más
  var RETRY_MS = [1500, 3500, 7000];
  function loadBaseRetry(n) {
    return loadBase().catch(function (e) {
      if (n >= RETRY_MS.length) throw e;
      showLoading('Reintentando…');
      return new Promise(function (r) { setTimeout(r, RETRY_MS[n]); }).then(function () { return loadBaseRetry(n + 1); });
    });
  }
  function init() {
    showLoading('Cargando datos…');
    loadBaseRetry(0).then(function (d) {
      if (!d.index || !Array.isArray(d.index.provs) || !d.index.roads) throw new Error('índice no válido');
      setIndex(d.index, d.borders);
      selected = readSelected();
      C = K.create(index, {});
      return Promise.all(selected.map(function (c) { return loadProvince(c, true); }));
    }).then(function (oks) {
      rebuild();
      hideLoading();
      var failed = selected.filter(function (c, i) { return !oks[i]; });
      if (failed.length) toast('Sin conexión: no se pudo cargar ' + failed.map(function (c) { return provByCode[c].name; }).join(', '), 4000);
      else announceUpdates();
      if (!fromHash()) fitBounds(loadedBounds());
      checkUpdates();
    }).catch(function () {
      hideLoading();
      toast('No se pudieron cargar los datos de la app. Comprueba la conexión; se reintentará sola al volver la red.', 8000);
      // Si la red vuelve, se carga sin tener que recargar la página
      window.addEventListener('online', function once() { window.removeEventListener('online', once); location.reload(); });
    });
  }

  // ---------- Actualizaciones (todo lo posible, automático) ----------
  // Tras actualizarse la app o los datos, un aviso breve al abrirla
  function announceUpdates() {
    var prevApp = S.readJSON('ver', null), prevData = S.readJSON('datav', null);
    var known = prevApp || S.readJSON('provs', null); // quien ya usaba la 1.0 no tenía guardada la versión
    if (known && prevApp !== CFG.version) toast('Actualizada a la versión ' + CFG.version);
    else if (prevData && prevData !== index.v && selected.length) toast('Datos actualizados');
    S.writeJSON('ver', CFG.version);
    S.writeJSON('datav', index.v);
  }
  // APK: Android no deja instalar un APK sin que la persona lo confirme; se avisa con un toque para descargarlo
  function showUpdate(version) {
    $('updateText').textContent = 'Nueva versión ' + version;
    $('update').hidden = false;
  }
  $('updateClose').addEventListener('click', function () { $('update').hidden = true; });

  // Comprueba version.json (pequeño) al abrir y al volver a la app: app nueva y/o datos nuevos
  var lastCheck = 0, swReg = null;
  function checkUpdates() {
    if (navigator.onLine === false || Date.now() - lastCheck < 10 * 60 * 1000) return;
    lastCheck = Date.now();
    var base = IS_NATIVE ? CFG.remoteBase : '';
    S.loadJSON(base + 'version.json').then(function (v) {
      if (!v || typeof v !== 'object') return null;
      if (typeof v.app === 'string' && /^\d{1,3}(\.\d{1,3}){0,3}$/.test(v.app) && K.newerVersion(v.app, CFG.version)) {
        if (IS_NATIVE) showUpdate(v.app);
        else if (swReg) swReg.update().catch(function () { /* */ });
      }
      if (typeof v.data === 'string' && /^\d{8,12}$/.test(v.data) && v.data > index.v) return refreshData(base);
      return null;
    }).catch(function () { /* sin conexión: se sigue con lo que hay */ });
  }
  // Datos más nuevos en la web: se validan, se usan y las provincias elegidas se renuevan en segundo plano
  function refreshData(base) {
    return S.loadJSON(base + 'data/index.json').then(function (idx) {
      if (!K.validIndex(idx) || !(idx.v > index.v)) return null;
      return S.loadJSON(base + 'data/borders.json').then(function (bor) {
        if (!validData({ index: idx, borders: bor })) return null;
        if (IS_NATIVE) S.storeData(idx, bor);
        var codes = selected.filter(function (c) { return idx.provs.some(function (p) { return p.code === c; }); });
        var next = {};
        return Promise.all(codes.map(function (c) {
          return S.getProvince(c, idx.v).then(function (d) { next[c] = d; }, function () { /* se queda la anterior */ });
        })).then(function () {
          codes.forEach(function (c) { if (!next[c] && provData[c]) next[c] = provData[c]; });
          setIndex(idx, bor);
          provData = next;
          provState = {};
          codes.forEach(function (c) { if (next[c]) provState[c] = 'ok'; });
          if (codes.length !== selected.length) { selected = codes; saveSelected(); }
          rebuild();
          S.writeJSON('datav', index.v);
          toast('Datos actualizados');
        });
      });
    });
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') checkUpdates();
  });

  init();

  // ---------- PWA ----------
  // La versión nueva del service worker se activa sola; la página se recarga en un momento seguro: al salir de
  // la app o al volver a ella, nunca con una búsqueda a medias, la ficha abierta o la ubicación activa.
  // (en local solo con 127.0.0.1, para poder probarlo; con "localhost" no se instala y no hay caché)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1') && location.hostname !== 'localhost' && !IS_NATIVE) {
    var hadController = !!navigator.serviceWorker.controller, updateReady = false;
    var safeToReload = function () {
      return $('sheet').hidden && $('settings').hidden && $('favPanel').hidden && $('favEdit').hidden && watchId == null &&
        !roadInput.value.trim() && !kmInput.value.trim() && !Object.keys(provState).some(function (c) { return provState[c] === 'loading'; });
    };
    var reloadIfSafe = function () { if (updateReady && safeToReload()) { updateReady = false; location.reload(); } };
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController) { hadController = true; return; } // primera instalación: no hay nada que recargar
      updateReady = true;
      if (document.visibilityState === 'hidden') reloadIfSafe();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && swReg) swReg.update().catch(function () { /* */ });
      reloadIfSafe();
    });
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').then(function (reg) { swReg = reg; }).catch(function () { /* */ });
    });
  }
})();

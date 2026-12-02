/* ==========================================================================
   ALERTA MESH — PUESTO DE MANDO C2 · app.js
   Interactividad de UI únicamente (pestañas, relojes, filtros, chat local,
   sirena de prueba). Los datos de abajo son DEMO: el backend/radio los
   reemplaza usando la API pública `window.AlertaMeshUI` (al final del archivo).
   Sin dependencias externas.
   ========================================================================== */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var ico = function (name, cls) {
    return '<svg class="ico' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  };

  /* ------------------------------------------------------------------------
     Estado inicial (se hidrata en vivo desde el simulador backend vía WS)
     ------------------------------------------------------------------------ */
  var MAP = { lat: -35.5500, lon: -71.5800, dLat: 0.40, dLon: 0.30 };
  var BASE = { x: 46, y: 56 };

  var nodes = [];
  var messages = [];

  /* ------------------------------------------------------------------------
     Estado de UI
     ------------------------------------------------------------------------ */
  var state = { filter: 'all', query: '', selected: null, muted: false, trails: false, layer: 'tactical' };

  /* ------------------------------------------------------------------------
     Utilidades de geo (mapa simulado)
     ------------------------------------------------------------------------ */
  function toLat(y) { return MAP.lat - (y - 50) / 100 * MAP.dLat; }
  function toLon(x) { return MAP.lon + (x - 50) / 100 * MAP.dLon; }
  function fmtCoord(v) { return v.toFixed(5); }
  function nodeCoords(n) {
    var lat = (typeof n.lat === 'number') ? n.lat : toLat(n.y);
    var lon = (typeof n.lon === 'number') ? n.lon : toLon(n.x);
    return { lat: lat, lon: lon };
  }
  function nowLocal() { var d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }

  /* ------------------------------------------------------------------------
     Toast
     ------------------------------------------------------------------------ */
  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2200);
  }

  /* ------------------------------------------------------------------------
     Relojes (local y UTC)
     ------------------------------------------------------------------------ */
  function tickClocks() {
    var d = new Date();
    var local = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    var utc = pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':' + pad(d.getUTCSeconds());
    $$('[data-clock="local"]').forEach(function (el) { el.textContent = local; });
    $$('[data-clock="utc"]').forEach(function (el) { el.textContent = utc; });
  }

  /* ------------------------------------------------------------------------
     Pestañas (móvil / tablet vertical). En escritorio todos los paneles son visibles.
     ------------------------------------------------------------------------ */
  function setTab(name) {
    document.body.setAttribute('data-tab', name);
    $$('.tab').forEach(function (t) {
      var on = t.getAttribute('data-tab') === name;
      t.classList.toggle('is-active', on);
      if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    // Leaflet: al volver a mostrar el mapa llame a map.invalidateSize()
    window.dispatchEvent(new CustomEvent('alertamesh:tabchange', { detail: { tab: name } }));
    if (name === 'radio') { var c = $('#chat'); if (c) c.scrollTop = c.scrollHeight; }
  }

  /* ------------------------------------------------------------------------
     Flota
     ------------------------------------------------------------------------ */
  var STATUS_LABEL = { online: 'Online', idle: 'Inactivo', sos: 'SOS' };
  var STATUS_ORDER = { sos: 0, online: 1, idle: 2 };

  function battLevel(p) { return p > 50 ? 'ok' : (p >= 20 ? 'mid' : 'low'); }

  function formatSeen(ts) {
    if (!ts) return '—';
    var diff = Math.max(0, Math.floor(Date.now() / 1000 - ts));
    if (diff < 60) return 'hace ' + diff + ' s';
    if (diff < 3600) return 'hace ' + Math.floor(diff / 60) + ' min';
    return 'hace ' + Math.floor(diff / 3600) + ' h';
  }

  function nodeRow(n) {
    var c = nodeCoords(n);
    var rfParts = [];
    if (typeof n.rssi === 'number') rfParts.push(n.rssi + ' dBm');
    if (typeof n.snr === 'number') rfParts.push('SNR ' + (n.snr >= 0 ? '+' : '') + n.snr.toFixed(1) + ' dB');
    var rfHtml = rfParts.length ? '<span class="node__rf mono">' + esc(rfParts.join(' · ')) + '</span>' : '';
    var subLabel = n.hw_model ? n.hw_model : n.name;
    var seenText = n.last_heard ? formatSeen(n.last_heard) : (n.seen || '');
    return '' +
      '<article class="node' + (state.selected === n.id ? ' is-selected' : '') + '" role="listitem" tabindex="0" data-id="' + esc(n.id) + '" data-status="' + n.status + '">' +
        '<div class="node__top">' +
          '<div class="node__id">' +
            '<div class="node__call">' + esc(n.call) + '</div>' +
            '<div class="node__name">' + esc(subLabel) + ' · <span class="mono">' + esc(n.id) + '</span></div>' +
          '</div>' +
          '<span class="pill pill--' + n.status + '">' + STATUS_LABEL[n.status] + '</span>' +
          '<button type="button" class="icon-btn" data-msg="' + esc(n.id) + '" aria-label="Enviar mensaje a ' + esc(n.call) + '" title="Enviar mensaje">' + ico('message') + '</button>' +
        '</div>' +
        '<div class="node__meta">' +
          '<div class="batt" data-level="' + battLevel(n.batt) + '" title="Batería / Voltaje">' +
            '<span class="batt__bar"><i style="width:' + Math.max(4, Math.min(100, n.batt)) + '%"></i></span>' +
            '<span class="mono">' + n.batt + '% · ' + n.volt.toFixed(2) + 'V</span>' +
          '</div>' +
          '<div class="sig" data-level="' + n.sig + '" role="img" aria-label="Señal LoRa ' + n.sig + ' de 4"><i></i><i></i><i></i><i></i></div>' +
          rfHtml +
          '<span class="node__seen mono" data-seen-for="' + esc(n.id) + '">' + esc(seenText) + '</span>' +
          '<div class="node__coords mono">' + ico('pin') + fmtCoord(c.lat) + ', ' + fmtCoord(c.lon) + '</div>' +
        '</div>' +
      '</article>';
  }

  function visibleNodes() {
    var q = state.query.trim().toLowerCase();
    return nodes.filter(function (n) {
      if (state.filter !== 'all' && n.status !== state.filter) return false;
      if (!q) return true;
      return (n.call + ' ' + n.name + ' ' + n.id).toLowerCase().indexOf(q) !== -1;
    }).sort(function (a, b) {
      return (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) || a.call.localeCompare(b.call);
    });
  }

  function renderFleet() {
    var list = $('#fleet-list');
    if (!list) return;
    var vis = visibleNodes();
    list.innerHTML = vis.length
      ? vis.map(nodeRow).join('')
      : '<div class="fleet__empty">Sin resultados para la búsqueda actual.</div>';
    var count = $('#fleet-count');
    if (count) count.textContent = vis.length + '/' + nodes.length;
    updateCounts();
  }

  function updateCounts() {
    var c = { all: nodes.length, online: 0, idle: 0, sos: 0 };
    nodes.forEach(function (n) { if (n.status === 'idle') c.idle++; else c.online++; if (n.status === 'sos') c.sos++; });
    // "Online" incluye nodos en SOS (siguen conectados a la malla)
    Object.keys(c).forEach(function (k) {
      $$('[data-chip="' + k + '"]').forEach(function (el) { el.textContent = c[k]; });
    });
    $$('[data-metric="online"]').forEach(function (el) { el.textContent = c.online; });
    $$('[data-metric="total"]').forEach(function (el) { el.textContent = c.all; });
    $$('[data-metric="sos"]').forEach(function (el) { el.textContent = c.sos; });
    $$('[data-sos-count]').forEach(function (el) { el.textContent = c.sos; el.hidden = c.sos === 0; });
  }

  /* ------------------------------------------------------------------------
     Mapa simulado: marcadores y rastros
     ------------------------------------------------------------------------ */
  function renderMarkers() {
    var box = $('#markers');
    if (!box) return;
    var html = '' +
      '<div class="mk mk--base" style="left:' + BASE.x + '%;top:' + BASE.y + '%">' +
        '<span class="ring ring--mid" style="--d:300px"></span>' +
        '<span class="ring" style="--d:180px"></span>' +
        '<span class="ring" style="--d:420px"></span>' +
        '<span class="mk__hex">' + ico('radio') + '</span>' +
        '<span class="mk__badge mono">BASE C2</span>' +
      '</div>';
    nodes.forEach(function (n) {
      var c = nodeCoords(n);
      html += '' +
        '<button type="button" class="mk mk--' + n.status + (state.selected === n.id ? ' is-selected' : '') + '" data-id="' + esc(n.id) + '"' +
        ' style="left:' + n.x + '%;top:' + n.y + '%" title="' + esc(n.call) + ' · ' + fmtCoord(c.lat) + ', ' + fmtCoord(c.lon) + '"' +
        ' aria-label="' + esc(n.call) + ', ' + STATUS_LABEL[n.status] + '">' +
          '<span class="mk__pulse"></span><span class="mk__dot"></span>' +
          '<span class="mk__badge mono">' + esc(n.call) + '</span>' +
        '</button>';
    });
    box.innerHTML = html;
  }

  function renderTrails() {
    var svg = $('#trails');
    if (!svg) return;
    svg.innerHTML = nodes.map(function (n, i) {
      // Rastro simulado y determinista: base -> nodo con leve ondulación
      var d = 'M' + BASE.x + ' ' + BASE.y;
      var steps = 6;
      var dx = n.x - BASE.x, dy = n.y - BASE.y;
      var len = Math.sqrt(dx * dx + dy * dy) || 1;
      var px = -dy / len, py = dx / len;
      for (var s = 1; s <= steps; s++) {
        var t = s / steps;
        var w = Math.sin(t * Math.PI * (2 + (i % 3)) + i) * 2.2 * (1 - t * 0.4);
        d += ' L' + (BASE.x + dx * t + px * w).toFixed(2) + ' ' + (BASE.y + dy * t + py * w).toFixed(2);
      }
      return '<path class="' + (n.status === 'sos' ? 'is-sos' : n.status === 'idle' ? 'is-idle' : '') + '" d="' + d + '"/>';
    }).join('');
  }

  function selectNode(id, opts) {
    state.selected = id;
    $$('.node').forEach(function (el) { el.classList.toggle('is-selected', el.getAttribute('data-id') === id); });
    $$('.mk[data-id]').forEach(function (el) { el.classList.toggle('is-selected', el.getAttribute('data-id') === id); });
    if (opts && opts.scroll) {
      var row = $('.node[data-id="' + id + '"]');
      if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  /* ------------------------------------------------------------------------
     Retícula de coordenadas en vivo
     ------------------------------------------------------------------------ */
  function setupReticle() {
    var wrap = $('#map-wrap'), ret = $('#reticle');
    var latEl = $('#ret-lat'), lonEl = $('#ret-lon');
    if (!wrap) return;
    latEl.textContent = fmtCoord(MAP.lat);
    lonEl.textContent = fmtCoord(MAP.lon);
    function move(e) {
      var r = wrap.getBoundingClientRect();
      var px = Math.max(0, Math.min(r.width, e.clientX - r.left));
      var py = Math.max(0, Math.min(r.height, e.clientY - r.top));
      ret.style.setProperty('--rx', px + 'px');
      ret.style.setProperty('--ry', py + 'px');
      ret.classList.add('is-on');
      latEl.textContent = fmtCoord(toLat(py / r.height * 100));
      lonEl.textContent = fmtCoord(toLon(px / r.width * 100));
    }
    wrap.addEventListener('pointermove', move);
    wrap.addEventListener('pointerdown', move);
    wrap.addEventListener('pointerleave', function () { ret.classList.remove('is-on'); });
    wrap.addEventListener('pointerup', function (e) { if (e.pointerType !== 'mouse') ret.classList.remove('is-on'); });
  }

  /* ------------------------------------------------------------------------
     Capas del mapa
     ------------------------------------------------------------------------ */
  function setLayer(name) {
    state.layer = name;
    var map = $('#map');
    map.classList.remove('map--tactical', 'map--sat', 'map--streets');
    map.classList.add('map--' + name);
    $$('.seg').forEach(function (b) {
      var on = b.getAttribute('data-layer') === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    window.dispatchEvent(new CustomEvent('alertamesh:layerchange', { detail: { layer: name } }));
  }

  /* ------------------------------------------------------------------------
     Audio: sirena de prueba con WebAudio (sin archivos externos)
     ------------------------------------------------------------------------ */
  var audio = { ctx: null, nodes: null, timer: null };

  function startSiren(ms) {
    if (state.muted) { toast('Audio silenciado'); return; }
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) { toast('Audio no disponible'); return; }
    stopSiren(true);
    audio.ctx = audio.ctx || new Ctx();
    if (audio.ctx.state === 'suspended') audio.ctx.resume();
    var c = audio.ctx, t = c.currentTime;
    var osc = c.createOscillator(), lfo = c.createOscillator(), lfoGain = c.createGain(), gain = c.createGain();
    osc.type = 'sawtooth'; osc.frequency.value = 760;
    lfo.type = 'triangle'; lfo.frequency.value = 1.2;
    lfoGain.gain.value = 240;
    lfo.connect(lfoGain); lfoGain.connect(osc.frequency);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.1, t + 0.15);
    osc.connect(gain); gain.connect(c.destination);
    osc.start(); lfo.start();
    audio.nodes = { osc: osc, lfo: lfo, gain: gain };
    document.body.classList.add('is-siren');
    audio.timer = setTimeout(function () { stopSiren(); }, ms || 2500);
  }

  function stopSiren(silent) {
    clearTimeout(audio.timer);
    var n = audio.nodes;
    if (n && audio.ctx) {
      var t = audio.ctx.currentTime;
      try {
        n.gain.gain.cancelScheduledValues(t);
        n.gain.gain.setValueAtTime(Math.max(n.gain.gain.value, 0.0001), t);
        n.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
        n.osc.stop(t + 0.12); n.lfo.stop(t + 0.12);
      } catch (e) { /* ya detenido */ }
    }
    audio.nodes = null;
    document.body.classList.remove('is-siren');
  }

  function setMuted(m) {
    state.muted = m;
    $$('[data-action="toggle-mute"]').forEach(function (b) {
      b.setAttribute('aria-pressed', m ? 'true' : 'false');
      var use = $('use', b);
      if (use) use.setAttribute('href', m ? '#i-volume-off' : '#i-volume');
      if (b.classList.contains('icon-btn')) {
        b.setAttribute('aria-label', m ? 'Activar audio' : 'Silenciar audio');
        b.title = m ? 'Audio silenciado' : 'Audio activo';
      }
      var lbl = $('[data-mute-label]', b);
      if (lbl) lbl.textContent = m ? 'Audio silenciado' : 'Audio activo';
    });
    if (m) stopSiren();
    toast(m ? 'Audio silenciado' : 'Audio activo');
  }

  /* ------------------------------------------------------------------------
     Banner SOS
     ------------------------------------------------------------------------ */
  var sosNodeId = null;

  function showSOS(n, text, time) {
    sosNodeId = n.id;
    var c = nodeCoords(n);
    $('#sos-call').textContent = n.call;
    $('#sos-id').textContent = n.id;
    $('#sos-coords').textContent = fmtCoord(c.lat) + ', ' + fmtCoord(c.lon);
    $('#sos-text').textContent = text ? '"' + text + '"' : '';
    $('#sos-time').textContent = (time || (function () { var d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); })()) + ' L';
    $('#sos').classList.add('is-active');
  }
  function hideSOS() { $('#sos').classList.remove('is-active'); sosNodeId = null; }

  /* ------------------------------------------------------------------------
     Radio: destinatarios y chat
     ------------------------------------------------------------------------ */
  function renderTargets() {
    var sel = $('#radio-target');
    var prev = sel.value || '*';
    sel.innerHTML = '<option value="*">Toda la Malla (Broadcast)</option>' +
      nodes.slice().sort(function (a, b) { return a.call.localeCompare(b.call); }).map(function (n) {
        return '<option value="' + esc(n.id) + '">' + esc(n.call) + ' — ' + esc(n.id) + '</option>';
      }).join('');
    sel.value = prev;
    if (sel.value !== prev) sel.value = '*';
  }

  var msgSeq = 0;
  function messageHtml(m, id) {
    if (m.kind === 'system') {
      return '<div class="msg msg--system"><div class="msg__bubble">' + esc(m.time) + ' · ' + esc(m.text) + '</div></div>';
    }
    var status = '';
    if (m.kind === 'base' && m.status) {
      var label = m.status === 'tx'
        ? 'Transmitiendo…'
        : (m.status === 'ack' ? ('ACK recibido' + (m.ackBy ? ' · ' + esc(m.ackBy) : '')) : 'Enviado');
      status = '<div class="msg__status is-' + m.status + '" data-status-for="' + id + '">' + label + '</div>';
    }
    var tags = '';
    if (m.packetId) {
      tags += '<span class="msg__tag">#' + esc(m.packetId) + '</span>';
    }
    if (typeof m.hops === 'number') {
      tags += '<span class="msg__tag">' + (m.hops === 0 ? 'Directo' : (m.hops + (m.hops === 1 ? ' salto' : ' saltos'))) + '</span>';
    }
    if (typeof m.rssi === 'number') {
      var snrTxt = (typeof m.snr === 'number') ? (' · SNR ' + (m.snr >= 0 ? '+' : '') + m.snr.toFixed(1) + 'dB') : '';
      tags += '<span class="msg__tag">' + esc(m.rssi + ' dBm' + snrTxt) + '</span>';
    }
    var routeHtml = m.routePath ? '<div class="msg__route">Ruta: ' + esc(m.routePath) + '</div>' : '';
    var backendAttr = m.backendId ? (' data-backend-id="' + esc(m.backendId) + '"') : '';
    return '<div class="msg msg--' + m.kind + '" data-mid="' + id + '"' + backendAttr + '>' +
      '<div class="msg__meta"><span class="msg__from">' + esc(m.from) + '</span>' +
      (m.to ? '<span>→ ' + esc(m.to) + '</span>' : '') + '<span>' + esc(m.time) + '</span>' + tags + routeHtml + '</div>' +
      '<div class="msg__bubble">' + esc(m.text) + '</div>' + status + '</div>';
  }

  function addMessage(m) {
    var chat = $('#chat');
    var id = 'm' + (++msgSeq);
    chat.insertAdjacentHTML('beforeend', messageHtml(m, id));
    chat.scrollTop = chat.scrollHeight;
    return id;
  }

  function updateCounter() {
    var input = $('#radio-input'), out = $('#char-count');
    var n = input.value.length, max = parseInt(input.getAttribute('maxlength'), 10) || 200;
    out.textContent = n + '/' + max;
    out.classList.toggle('is-warn', n >= max * 0.85 && n < max);
    out.classList.toggle('is-max', n >= max);
  }

  function setStatus(id, status, ackBy) {
    var el = $('[data-status-for="' + id + '"]');
    if (!el) return;
    el.className = 'msg__status is-' + status;
    el.textContent = status === 'ack' ? ('ACK recibido' + (ackBy ? ' · ' + ackBy : '')) : 'Enviado';
  }

  function setupComposer() {
    var form = $('#composer'), input = $('#radio-input');

    input.addEventListener('input', updateCounter);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true })); }
    });

    $$('.quick__btn').forEach(function (b) {
      b.addEventListener('click', function () {
        input.value = b.getAttribute('data-template');
        updateCounter();
        form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true }));
      });
    });
  }

  /* ------------------------------------------------------------------------
     Eventos globales
     ------------------------------------------------------------------------ */
  function bind() {
    // Pestañas
    $$('.tab').forEach(function (t) { t.addEventListener('click', function () { setTab(t.getAttribute('data-tab')); }); });

    // Capas
    $$('.seg').forEach(function (b) { b.addEventListener('click', function () { setLayer(b.getAttribute('data-layer')); }); });

    // Filtros de flota
    $$('.chip').forEach(function (c) {
      c.addEventListener('click', function () {
        state.filter = c.getAttribute('data-filter');
        $$('.chip').forEach(function (x) {
          var on = x === c; x.classList.toggle('is-active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        renderFleet();
      });
    });
    $('#fleet-search').addEventListener('input', function (e) { state.query = e.target.value; renderFleet(); });

    // Lista de flota (delegación)
    $('#fleet-list').addEventListener('click', function (e) {
      var msgBtn = e.target.closest('[data-msg]');
      if (msgBtn) {
        e.stopPropagation();
        $('#radio-target').value = msgBtn.getAttribute('data-msg');
        setTab('radio');
        $('#radio-input').focus();
        return;
      }
      var row = e.target.closest('.node');
      if (row) {
        var nid = row.getAttribute('data-id');
        selectNode(nid);
        window.dispatchEvent(new CustomEvent('alertamesh:nodeselect', { detail: { id: nid } }));
      }
    });
    $('#fleet-list').addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('node')) {
        e.preventDefault(); selectNode(e.target.getAttribute('data-id'));
      }
    });

    // Marcadores
    $('#markers').addEventListener('click', function (e) {
      var mk = e.target.closest('.mk[data-id]');
      if (mk) { selectNode(mk.getAttribute('data-id'), { scroll: true }); }
    });

    // Acciones por data-action
    document.addEventListener('click', function (e) {
      var a = e.target.closest('[data-action]');
      if (!a) return;
      switch (a.getAttribute('data-action')) {
        case 'toggle-mute': setMuted(!state.muted); break;
        case 'test-siren': startSiren(2500); if (!state.muted) toast('Prueba de sirena'); break;
        case 'sos-silence': stopSiren(); toast('Sirena silenciada'); break;
        case 'sos-view-map':
          setTab('map');
          if (sosNodeId) {
            selectNode(sosNodeId, { scroll: true });
            var mk = $('.mk[data-id="' + sosNodeId + '"]');
            if (mk) { mk.classList.add('is-flash'); setTimeout(function () { mk.classList.remove('is-flash'); }, 2000); }
          }
          break;
        case 'center-mesh':
          selectNode(null);
          $$('.mk[data-id]').forEach(function (m) { m.classList.add('is-flash'); setTimeout(function () { m.classList.remove('is-flash'); }, 1900); });
          toast('Malla centrada · ' + nodes.length + ' nodos');
          window.dispatchEvent(new CustomEvent('alertamesh:centermesh'));
          break;
        case 'toggle-trails':
          state.trails = !state.trails;
          a.setAttribute('aria-pressed', state.trails ? 'true' : 'false');
          $('#map').classList.toggle('trails-on', state.trails);
          toast(state.trails ? 'Rastros GPS activados' : 'Rastros GPS ocultos');
          window.dispatchEvent(new CustomEvent('alertamesh:trails', { detail: { on: state.trails } }));
          break;
      }
    });
  }

  /* ------------------------------------------------------------------------
     Inicio
     ------------------------------------------------------------------------ */
  function renderAll() {
    renderFleet(); renderMarkers(); renderTrails(); renderTargets();
  }

  function init() {
    bind();
    setupReticle();
    setupComposer();
    renderAll();
    messages.forEach(addMessage);
    updateCounter();
    tickClocks();
    setInterval(tickClocks, 1000);
    setInterval(function () {
      nodes.forEach(function (n) {
        if (!n.last_heard) return;
        var seenText = formatSeen(n.last_heard);
        n.seen = seenText;
        var el = $('[data-seen-for="' + n.id + '"]');
        if (el) el.textContent = seenText;
      });
    }, 5000);
  }

  /* ------------------------------------------------------------------------
     API pública para el integrador (backend / Leaflet / radio)
     ------------------------------------------------------------------------ */
  window.AlertaMeshUI = {
    /** Reemplaza la lista de nodos. Cada nodo: {id, call, name, status, batt, volt, sig, lat, lon, seen} */
    setNodes: function (list) { nodes = list || []; renderAll(); },
    /** Actualiza o inserta un nodo individual en memoria sin reconstruir todo el estado */
    upsertNode: function (updated) {
      if (!updated || !updated.id) return;
      var found = false;
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].id === updated.id) {
          for (var k in updated) {
            if (updated[k] !== undefined && updated[k] !== null) {
              nodes[i][k] = updated[k];
            }
          }
          found = true;
          break;
        }
      }
      if (!found) {
        nodes.push(updated);
      }
      renderFleet();
      renderTargets();
    },
    getNodes: function () { return nodes; },
    /** Agrega un mensaje: {kind:'base'|'rescuer'|'sos'|'system', from, to, time, text, status} */
    addMessage: addMessage,
    markMessageAcked: function (backendId, ackBy) {
      var msgEl = $('[data-backend-id="' + backendId + '"]');
      if (!msgEl) return;
      var domId = msgEl.getAttribute('data-mid');
      if (domId) setStatus(domId, 'ack', ackBy);
    },
    showSOS: function (nodeId, text) {
      var n = nodes.filter(function (x) { return x.id === nodeId; })[0];
      if (n) showSOS(n, text);
    },
    hideSOS: hideSOS,
    startSiren: startSiren,
    stopSiren: stopSiren,
    toast: toast,
    /** Quita el mapa simulado para montar Leaflet en #map */
    removeMock: function () { var m = $('#map-mock'); if (m && m.parentNode) m.parentNode.removeChild(m); },
    setTab: setTab
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

/* ==========================================================================
   ALERTA MESH C2 — ADAPTADOR EN VIVO (WEBSOCKET, RADIO WISBLOCK & LEAFLET)
   ========================================================================== */
(function initLiveBackend() {
  var ws = null;
  var leafletMap = null;
  var currentTileLayer = null;
  var leafletMarkers = {};
  var leafletPolylines = {};
  var showTrails = false;
  var activeAlertId = null;
  var initialCentered = false;

  function escHtml(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // 1. Inicializar Leaflet Real
  function setupLeaflet() {
    if (typeof L === 'undefined') {
      setTimeout(setupLeaflet, 100);
      return;
    }

    // Quitar el mapa SVG simulado
    if (window.AlertaMeshUI && window.AlertaMeshUI.removeMock) {
      window.AlertaMeshUI.removeMock();
    }

    var mapEl = document.getElementById('map');
    if (!mapEl) return;

    leafletMap = L.map('map', {
      zoomControl: false,
      attributionControl: false
    }).setView([-35.5500, -71.5800], 11); // Región del Maule (Talca - San Clemente - Linares)

    L.control.zoom({ position: 'bottomright' }).addTo(leafletMap);

    setLeafletLayer('tactical');

    // Actualizar retícula en vivo cuando el cursor se mueve por el mapa
    leafletMap.on('mousemove', function (e) {
      var latEl = document.getElementById('ret-lat');
      var lonEl = document.getElementById('ret-lon');
      if (latEl) latEl.textContent = e.latlng.lat.toFixed(5);
      if (lonEl) lonEl.textContent = e.latlng.lng.toFixed(5);
    });

    // Escuchar eventos emitidos por la UI de Gemini Argon
    window.addEventListener('alertamesh:layerchange', function (e) {
      setLeafletLayer(e.detail.layer);
    });

    window.addEventListener('alertamesh:centermesh', function () {
      centerMeshOnMap();
    });

    window.addEventListener('alertamesh:trails', function (e) {
      showTrails = Boolean(e.detail.on);
      updateLeafletTrails();
    });

    window.addEventListener('alertamesh:tabchange', function (e) {
      if (e.detail.tab === 'map' && leafletMap) {
        setTimeout(function () { leafletMap.invalidateSize(); }, 150);
      }
    });

    window.addEventListener('alertamesh:nodeselect', function (e) {
      if (!e.detail || !e.detail.id || !window.AlertaMeshUI) return;
      var list = window.AlertaMeshUI.getNodes();
      var found = list.filter(function (x) { return x.id === e.detail.id; })[0];
      if (found) flyToNode(found);
    });
  }

  function setLeafletLayer(layerName) {
    if (!leafletMap) return;
    if (currentTileLayer) {
      leafletMap.removeLayer(currentTileLayer);
    }

    var tileUrl = '';
    var className = '';

    if (layerName === 'sat') {
      tileUrl = '/api/tiles/sat/{z}/{x}/{y}.png';
    } else if (layerName === 'streets') {
      tileUrl = '/api/tiles/street/{z}/{x}/{y}.png';
    } else {
      // Táctico Nocturno: Inversión de calles
      tileUrl = '/api/tiles/street/{z}/{x}/{y}.png';
      className = 'leaflet-tile-tactical';
    }

    currentTileLayer = L.tileLayer(tileUrl, {
      maxZoom: 18,
      minZoom: 3,
      className: className
    }).addTo(leafletMap);
  }

  function updateLeafletMarkers(nodeList) {
    if (!leafletMap) return;

    nodeList.forEach(function (n) {
      if (!n.lat || !n.lon || (n.lat === 0 && n.lon === 0)) return;

      var latlng = [n.lat, n.lon];
      var isSos = n.status === 'sos';
      var isIdle = n.status === 'idle';
      var isBase = n.role === 'base';

      var innerHtml = isBase
        ? '<div class="mk mk--base" data-id="' + escHtml(n.id) + '">' +
            '<span class="mk__hex"><svg class="ico" aria-hidden="true"><use href="#i-radio"/></svg></span>' +
            '<span class="mk__badge mono">' + escHtml(n.call || n.id) + '</span>' +
          '</div>'
        : '<div class="mk mk--pin' + (isSos ? ' is-sos' : (isIdle ? ' is-idle' : '')) + '" data-id="' + escHtml(n.id) + '">' +
            '<span class="mk__ring"></span>' +
            '<span class="mk__dot"></span>' +
            '<span class="mk__tag mono">' + escHtml(n.call || n.id) + '</span>' +
          '</div>';

      var customIcon = L.divIcon({
        className: 'custom-tactical-pin',
        html: innerHtml,
        iconSize: [60, 60],
        iconAnchor: [30, 30]
      });

      var popupHtml = '<div class="mono" style="font-size:11px;line-height:1.45">' +
        '<strong>' + escHtml(n.call) + '</strong> (' + escHtml(n.id) + ')<br>' +
        (n.hw_model ? escHtml(n.hw_model) + '<br>' : '') +
        'Bat: ' + n.batt + '% · ' + n.volt.toFixed(2) + 'V<br>' +
        (typeof n.rssi === 'number' ? 'RSSI: ' + n.rssi + ' dBm · ' : '') +
        (typeof n.snr === 'number' ? 'SNR: ' + (n.snr >= 0 ? '+' : '') + n.snr.toFixed(1) + ' dB<br>' : '') +
        'GPS: ' + n.lat.toFixed(5) + ', ' + n.lon.toFixed(5) +
        '</div>';

      if (!leafletMarkers[n.id]) {
        var m = L.marker(latlng, { icon: customIcon }).addTo(leafletMap);
        m.bindPopup(popupHtml);
        m.on('click', function () {
          flyToNode(n);
        });
        leafletMarkers[n.id] = m;
      } else {
        leafletMarkers[n.id].setLatLng(latlng);
        leafletMarkers[n.id].setIcon(customIcon);
        leafletMarkers[n.id].setPopupContent(popupHtml);
      }
    });
  }

  function flyToNode(n) {
    if (!leafletMap || !n.lat || !n.lon) return;
    leafletMap.flyTo([n.lat, n.lon], 16, { duration: 1.2 });
  }

  function centerMeshOnMap() {
    if (!leafletMap) return;
    var activeMarkers = Object.values(leafletMarkers);
    if (activeMarkers.length > 0) {
      var group = new L.featureGroup(activeMarkers);
      leafletMap.fitBounds(group.getBounds().pad(0.2));
    }
  }

  function updateLeafletTrails() {
    if (!leafletMap) return;
    Object.values(leafletPolylines).forEach(function (poly) {
      leafletMap.removeLayer(poly);
    });
    leafletPolylines = {};
    if (!showTrails || !window.AlertaMeshUI) return;

    var byId = {};
    window.AlertaMeshUI.getNodes().forEach(function (n) {
      if (n.lat && n.lon) byId[n.id] = n;
    });

    var links = [
      ['!10100001', '!20100001', '#38bdf8'],
      ['!10100001', '!20100002', '#38bdf8'],
      ['!20100001', '!20100003', '#38bdf8'],
      ['!20100002', '!20100003', '#38bdf8'],
      ['!20100002', '!30100001', '#10b981'],
      ['!20100003', '!30100002', '#10b981']
    ];

    links.forEach(function (pair, idx) {
      var a = byId[pair[0]], b = byId[pair[1]];
      if (!a || !b) return;
      var color = (a.status === 'sos' || b.status === 'sos') ? '#ef4444' : pair[2];
      leafletPolylines['l' + idx] = L.polyline([[a.lat, a.lon], [b.lat, b.lon]], {
        color: color,
        weight: 2,
        opacity: 0.75,
        dashArray: '6 5'
      }).addTo(leafletMap);
    });
  }

  // 2. Conectar WebSocket con el Backend Python / WisBlock LoRa
  var pingInterval = null;

  function updateRadioStatusUI(radioInfo) {
    var stateEl = document.querySelector('.radio-chip__state');
    var dot = document.querySelector('.radio-chip .live-dot');
    if (!stateEl || !dot) return;

    if (radioInfo && radioInfo.is_connected) {
      stateEl.textContent = 'BASE ACTIVA';
      dot.style.background = 'var(--green, #10b981)';
      dot.classList.remove('is-error');
    } else {
      stateEl.textContent = 'RADIO DESCONECTADA';
      dot.style.background = 'var(--red, #ef4444)';
      dot.classList.add('is-error');
    }
  }

  function connectLiveWS() {
    var proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    var wsUrl = proto + '//' + window.location.host + '/ws';
    ws = new WebSocket(wsUrl);

    ws.onopen = function () {
      console.log('[AlertaMesh C2] WebSocket conectado al simulador LoRa Mesh.');
      clearInterval(pingInterval);
      pingInterval = setInterval(function () {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ action: 'ping' }));
        }
      }, 15000);
    };

    ws.onclose = function () {
      clearInterval(pingInterval);
      console.warn('[AlertaMesh C2] WebSocket desconectado. Reintentando...');
      var stateEl = document.querySelector('.radio-chip__state');
      if (stateEl) stateEl.textContent = 'RECONECTANDO';
      var dot = document.querySelector('.radio-chip .live-dot');
      if (dot) dot.style.background = 'var(--amber, #f59e0b)';
      setTimeout(connectLiveWS, 3000);
    };

    ws.onmessage = function (e) {
      try {
        var payload = JSON.parse(e.data);
        handleLiveEvent(payload);
      } catch (err) {
        console.error('[AlertaMesh C2] Error en evento WS:', err);
      }
    };
  }

  function handleLiveEvent(evt) {
    if (evt.type === 'init') {
      var data = evt.data;
      if (data.radio) {
        updateRadioStatusUI(data.radio);
      }
      if (data.nodes) {
        var mappedNodes = data.nodes.map(transformBackendNode);
        if (window.AlertaMeshUI && window.AlertaMeshUI.setNodes) {
          window.AlertaMeshUI.setNodes(mappedNodes);
        }
        updateLeafletMarkers(mappedNodes);
        updateMetricsUI(mappedNodes);
        if (!initialCentered && mappedNodes.length > 0) {
          initialCentered = true;
          centerMeshOnMap();
        }
      }
      if (data.messages) {
        var chatBox = document.getElementById('chat');
        if (chatBox) chatBox.innerHTML = '';
        data.messages.forEach(function (m) {
          var mappedMsg = transformBackendMessage(m);
          if (window.AlertaMeshUI && window.AlertaMeshUI.addMessage) {
            window.AlertaMeshUI.addMessage(mappedMsg);
          }
        });
      }
      if (data.alerts && data.alerts.length > 0) {
        var firstAlert = data.alerts[0];
        activeAlertId = firstAlert.id;
        if (window.AlertaMeshUI && window.AlertaMeshUI.showSOS) {
          window.AlertaMeshUI.showSOS(firstAlert.from_id || '!sos', firstAlert.message);
        }
      } else {
        activeAlertId = null;
        if (window.AlertaMeshUI && window.AlertaMeshUI.hideSOS) {
          window.AlertaMeshUI.hideSOS();
        }
      }
    } else if (evt.type === 'radio_status') {
      if (evt.data) updateRadioStatusUI(evt.data);
    } else if (evt.type === 'node_update') {
      // Actualización en caliente en memoria sin sobrecargar peticiones HTTP
      var mappedNode = transformBackendNode(evt.data);
      if (window.AlertaMeshUI && window.AlertaMeshUI.upsertNode) {
        window.AlertaMeshUI.upsertNode(mappedNode);
      }
      updateLeafletMarkers([mappedNode]);
      if (window.AlertaMeshUI && window.AlertaMeshUI.getNodes) {
        updateMetricsUI(window.AlertaMeshUI.getNodes());
      }
    } else if (evt.type === 'message') {
      var msgObj = transformBackendMessage(evt.data);
      if (window.AlertaMeshUI && window.AlertaMeshUI.addMessage) {
        window.AlertaMeshUI.addMessage(msgObj);
      }
      if (evt.data.is_emergency && !evt.data.is_local_send) {
        activeAlertId = evt.data.alert_id || evt.data.id;
        if (window.AlertaMeshUI && window.AlertaMeshUI.showSOS) {
          window.AlertaMeshUI.showSOS(evt.data.from_id || '!sos', evt.data.text);
        }
        if (window.AlertaMeshUI && window.AlertaMeshUI.startSiren) {
          window.AlertaMeshUI.startSiren(4000);
        }
        if (evt.data.route_path && window.AlertaMeshUI && window.AlertaMeshUI.toast) {
          window.AlertaMeshUI.toast('SOS vía ' + evt.data.route_path);
        }
      }
    } else if (evt.type === 'message_ack') {
      if (evt.data && evt.data.id && window.AlertaMeshUI && window.AlertaMeshUI.markMessageAcked) {
        window.AlertaMeshUI.markMessageAcked(evt.data.id, evt.data.ack_by);
      }
    } else if (evt.type === 'alert_ack') {
      activeAlertId = null;
      if (window.AlertaMeshUI && window.AlertaMeshUI.hideSOS) {
        window.AlertaMeshUI.hideSOS();
      }
    } else if (evt.type === 'error') {
      if (window.AlertaMeshUI && window.AlertaMeshUI.toast) {
        window.AlertaMeshUI.toast(evt.data && evt.data.message ? evt.data.message : 'Error en transmisión');
      }
    } else if (evt.type === 'pong') {
      // Heartbeat verificado
    }
  }

  function transformBackendNode(bn) {
    var status = 'online';
    if (bn.is_emergency) status = 'sos';
    else if (bn.is_online === false) status = 'idle';

    var snr = typeof bn.snr === 'number' ? bn.snr : 0;
    var sig = 1;
    if (snr > 6) sig = 4;
    else if (snr > 0) sig = 3;
    else if (snr > -6) sig = 2;

    var diff = bn.last_heard ? Math.max(0, Math.floor(Date.now() / 1000 - bn.last_heard)) : 99999;
    var seen = 'hace ' + diff + ' s';
    if (diff >= 60) seen = 'hace ' + Math.floor(diff / 60) + ' min';

    return {
      id: bn.node_id || ('!' + bn.node_num.toString(16)),
      call: bn.long_name || bn.short_name || bn.node_id,
      name: bn.short_name || bn.long_name || 'Rescatista',
      hw_model: bn.hw_model || '',
      role: bn.role || 'field',
      status: status,
      batt: bn.battery_level !== null && bn.battery_level !== undefined ? bn.battery_level : 0,
      volt: bn.voltage || 0.0,
      snr: typeof bn.snr === 'number' ? bn.snr : null,
      rssi: typeof bn.rssi === 'number' ? bn.rssi : null,
      last_heard: bn.last_heard || Math.floor(Date.now() / 1000),
      sig: sig,
      lat: bn.latitude || 0,
      lon: bn.longitude || 0,
      x: 50, y: 50,
      seen: seen
    };
  }

  function transformBackendMessage(bm) {
    var kind = bm.is_local_send ? 'base' : (bm.is_emergency ? 'sos' : 'rescuer');
    var timeStr = bm.timestamp ? new Date(bm.timestamp * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    var toLabel = 'BROADCAST';
    if (bm.to_num && bm.to_num !== 0xFFFFFFFF) {
      toLabel = bm.to_num === 0x10100001 ? 'I01 - Base Central' : 'PRIVADO';
    }
    return {
      backendId: bm.id,
      packetId: bm.packet_id,
      kind: kind,
      from: bm.sender_name || (bm.is_local_send ? 'I01 - Base Central' : (bm.from_id || 'RESCATISTA')),
      to: toLabel,
      time: timeStr,
      text: bm.text || '',
      hops: typeof bm.hops === 'number' ? bm.hops : undefined,
      rssi: typeof bm.rx_rssi === 'number' ? bm.rx_rssi : undefined,
      snr: typeof bm.rx_snr === 'number' ? bm.rx_snr : undefined,
      routePath: bm.route_path || undefined,
      ackBy: bm.ack_by || undefined,
      status: bm.is_local_send ? (bm.ack_received ? 'ack' : 'sent') : undefined
    };
  }

  function updateMetricsUI(nList) {
    var total = nList.length;
    var online = nList.filter(function (n) { return n.status === 'online' || n.status === 'sos'; }).length;
    var sos = nList.filter(function (n) { return n.status === 'sos'; }).length;

    document.querySelectorAll('[data-metric="online"]').forEach(function (el) { el.textContent = online; });
    document.querySelectorAll('[data-metric="total"]').forEach(function (el) { el.textContent = total; });
    document.querySelectorAll('[data-metric="sos"]').forEach(function (el) { el.textContent = sos; });
    document.querySelectorAll('[data-sos-count]').forEach(function (el) { el.textContent = sos; el.hidden = sos === 0; });
  }

  // 3. Interceptar Transmisión de Mensajes LoRa
  function setupCommsTransmit() {
    var form = document.getElementById('composer');
    var input = document.getElementById('radio-input');
    var sel = document.getElementById('radio-target');
    if (!form || !input) return;

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text) { input.focus(); return; }
      var targetId = sel ? sel.value : '*';
      var dest = (targetId === '*' ? null : targetId);

      // Limpiar input y reiniciar contador
      input.value = '';
      var counterEl = document.getElementById('char-count');
      if (counterEl) counterEl.textContent = '0/200';

      // Transmitir vía WebSocket
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          action: 'send_message',
          text: text,
          to: dest
        }));
      } else {
        // Fallback REST
        fetch('/api/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: text, destination_id: dest })
        }).then(function (res) {
          if (!res.ok) {
            return res.json().then(function (err) {
              if (window.AlertaMeshUI && window.AlertaMeshUI.toast) {
                window.AlertaMeshUI.toast('Error: ' + (err.detail || 'Fallo de transmisión LoRa'));
              }
            });
          }
        }).catch(function () {
          if (window.AlertaMeshUI && window.AlertaMeshUI.toast) {
            window.AlertaMeshUI.toast('Error de red al transmitir');
          }
        });
      }

      // Vibración háptica en móvil
      if (navigator.vibrate) navigator.vibrate(20);
    });
  }

  // Silenciar alerta en el servidor y simular alerta entrante en Modo Demo
  document.addEventListener('click', function (e) {
    var silenceBtn = e.target.closest('[data-action="sos-silence"]');
    if (silenceBtn && activeAlertId) {
      fetch('/api/alerts/' + activeAlertId + '/ack', { method: 'POST' });
      activeAlertId = null;
      return;
    }

    var simBtn = e.target.closest('[data-action="simulate-alert"]');
    if (simBtn && !simBtn.classList.contains('is-busy')) {
      simBtn.classList.add('is-busy');
      fetch('/api/demo/simulate-alert', { method: 'POST' })
        .then(function (res) {
          if (!res.ok) throw new Error('Error simulando alerta');
          return res.json();
        })
        .catch(function () {
          if (window.AlertaMeshUI && window.AlertaMeshUI.toast) {
            window.AlertaMeshUI.toast('No se pudo simular la alerta entrante');
          }
        })
        .finally(function () {
          setTimeout(function () { simBtn.classList.remove('is-busy'); }, 600);
        });
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      setupLeaflet();
      connectLiveWS();
      setupCommsTransmit();
    });
  } else {
    setupLeaflet();
    connectLiveWS();
    setupCommsTransmit();
  }
})();

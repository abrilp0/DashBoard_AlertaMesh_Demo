/**
 * ALERTA MESH C2 — MAIN APPLICATION ENTRYPOINT (ES6 MODULES · MODO DEMO)
 */

import { initTheme } from './core/theme.js?v=2026120202';
import { connectWebSocket, sendMessage, ackAllAlerts, simulateIncomingAlert } from './core/api.js?v=2026120202';
import { initChat, appendMessage, renderTargets, clearChat, markMessageAcked } from './modules/chat.js?v=2026120202';
import { initFleet, updateFleetList } from './modules/fleet.js?v=2026120202';
import { initMap, updateMapMarkers, resizeMap, focusNode, centerMesh } from './modules/map.js?v=2026120203';
import { initConsole, appendRfPacket, loadRfHistory } from './modules/console.js?v=2026120202';

const liveNodesMap = new Map();
let activeAlerts = [];
let latestSosNodeId = '!30100001';
let latestRfInfo = { snr: 7.5, rssi: -74, from: 'R01 - Cerro Maule' };
let latestMessageId = 0;
let initialCentered = false;

/* ---------- Toast ---------- */
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ---------- Audio / Sirena WebAudio ---------- */
const audio = { ctx: null, nodes: null, timer: null, muted: false };

function startSiren(ms = 3200) {
  if (audio.muted) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  stopSiren();
  audio.ctx = audio.ctx || new Ctx();
  if (audio.ctx.state === 'suspended') audio.ctx.resume();
  const c = audio.ctx;
  const t = c.currentTime;
  const osc = c.createOscillator();
  const lfo = c.createOscillator();
  const lfoGain = c.createGain();
  const gain = c.createGain();
  osc.type = 'sawtooth';
  osc.frequency.value = 760;
  lfo.type = 'triangle';
  lfo.frequency.value = 1.2;
  lfoGain.gain.value = 240;
  lfo.connect(lfoGain);
  lfoGain.connect(osc.frequency);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.08, t + 0.15);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start();
  lfo.start();
  audio.nodes = { osc, lfo, gain };
  document.body.classList.add('is-siren');
  audio.timer = setTimeout(stopSiren, ms);
}

function stopSiren() {
  clearTimeout(audio.timer);
  const n = audio.nodes;
  if (n && audio.ctx) {
    const t = audio.ctx.currentTime;
    try {
      n.gain.gain.cancelScheduledValues(t);
      n.gain.gain.setValueAtTime(Math.max(n.gain.gain.value, 0.0001), t);
      n.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
      n.osc.stop(t + 0.12);
      n.lfo.stop(t + 0.12);
    } catch (_) {}
  }
  audio.nodes = null;
  document.body.classList.remove('is-siren');
}

function setMuted(m) {
  audio.muted = m;
  document.querySelectorAll('[data-action="toggle-mute"]').forEach(b => {
    b.setAttribute('aria-pressed', m ? 'true' : 'false');
    const use = b.querySelector('use');
    if (use) use.setAttribute('href', m ? '#i-volume-off' : '#i-volume');
    if (b.classList.contains('icon-btn')) {
      b.setAttribute('aria-label', m ? 'Activar audio' : 'Silenciar audio');
      b.title = m ? 'Audio silenciado' : 'Audio activo';
    }
    const lbl = b.querySelector('[data-mute-label]');
    if (lbl) lbl.textContent = m ? 'Audio silenciado' : 'Audio activo';
  });
  if (m) stopSiren();
  showToast(m ? 'Audio silenciado' : 'Audio activo');
}

/* ---------- Transformadores Backend -> UI ---------- */
function transformBackendNode(bn) {
  if (!bn) return null;
  const rawId = bn.node_id || (bn.node_num ? '!' + (bn.node_num >>> 0).toString(16) : '');
  const nodeHex = rawId.toLowerCase();

  let status = 'online';
  if (bn.is_emergency) status = 'sos';
  else if (bn.is_online === false) status = 'idle';

  const snr = typeof bn.snr === 'number' ? bn.snr : 0;
  let sig = 1;
  if (snr > 6) sig = 4;
  else if (snr > 0) sig = 3;
  else if (snr > -6) sig = 2;

  const nowSec = Math.floor(Date.now() / 1000);
  const diff = bn.last_heard ? Math.max(0, Math.floor(nowSec - bn.last_heard)) : 0;
  let seen = `hace ${diff}s`;
  if (diff >= 60) seen = `hace ${Math.floor(diff / 60)}m`;
  if (diff >= 3600) seen = `hace ${Math.floor(diff / 3600)}h`;

  const lat = bn.latitude !== undefined && bn.latitude !== null ? bn.latitude : (bn.lat || 0);
  const lon = bn.longitude !== undefined && bn.longitude !== null ? bn.longitude : (bn.lon || 0);
  const volt = bn.voltage || bn.volt || 3.74;
  let batt = bn.battery_level !== null && bn.battery_level !== undefined ? bn.battery_level : (bn.batt || 80);
  if (batt > 100) batt = 100;

  return {
    id: nodeHex,
    call: bn.long_name || bn.short_name || nodeHex,
    name: bn.short_name || bn.long_name || 'Nodo',
    hw_model: bn.hw_model || '',
    role: bn.role || 'field',
    status: status,
    batt: batt,
    volt: volt,
    snr: typeof bn.snr === 'number' ? bn.snr : null,
    rssi: typeof bn.rssi === 'number' ? bn.rssi : null,
    last_heard: bn.last_heard || nowSec,
    sig: sig,
    lat: lat,
    lon: lon,
    seen: seen
  };
}

function transformBackendMessage(bm) {
  if (bm.kind) return bm;

  const isLocal = Boolean(bm.is_local_send);
  const isSos = Boolean(bm.is_emergency);
  const kind = isLocal ? 'base' : (isSos ? 'sos' : 'rescuer');
  const d = bm.timestamp ? new Date(bm.timestamp * 1000) : new Date();
  const pad = n => String(n).padStart(2, '0');
  const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

  let toLabel = 'BROADCAST';
  if (bm.to_num && bm.to_num !== 0xFFFFFFFF) {
    const targetHex = bm.to_id || `!${(bm.to_num >>> 0).toString(16)}`;
    const targetNode = liveNodesMap.get(targetHex.toLowerCase());
    toLabel = targetNode ? (targetNode.call || targetNode.name) : targetHex;
  } else if (bm.to && bm.to !== '*' && bm.to !== '^all') {
    const targetNode = liveNodesMap.get(bm.to.toLowerCase());
    toLabel = targetNode ? (targetNode.call || targetNode.name) : bm.to;
  }

  return {
    id: bm.id,
    packetId: bm.packet_id,
    kind: kind,
    from: bm.sender_name || (isLocal ? 'I01 - Base Central' : (bm.from_id || 'RESCATISTA')),
    to: toLabel,
    time: timeStr,
    text: bm.text || '',
    hops: typeof bm.hops === 'number' ? bm.hops : undefined,
    rssi: typeof bm.rx_rssi === 'number' ? bm.rx_rssi : undefined,
    snr: typeof bm.rx_snr === 'number' ? bm.rx_snr : undefined,
    routePath: bm.route_path || undefined,
    ackBy: bm.ack_by || undefined,
    status: isLocal ? (bm.ack_received ? 'ack' : 'sent') : undefined
  };
}

/* ---------- Relojes & KPIs ---------- */
function initClocks() {
  function tick() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const local = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const utc = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;

    document.querySelectorAll('[data-clock="local"]').forEach(el => el.textContent = local);
    document.querySelectorAll('[data-clock="utc"]').forEach(el => el.textContent = utc);
  }
  tick();
  setInterval(tick, 1000);
}

function updateMetricsUI() {
  const currentList = Array.from(liveNodesMap.values());
  const total = currentList.length;
  const online = currentList.filter(n => n.status === 'online' || n.status === 'sos').length;

  document.querySelectorAll('[data-metric="online"]').forEach(el => el.textContent = online);
  document.querySelectorAll('[data-metric="total"]').forEach(el => el.textContent = total);

  const onlineDesc = document.getElementById('kpi-online-desc');
  if (onlineDesc) {
    if (total === 0) onlineDesc.textContent = 'Buscando nodos en la malla...';
    else if (online === total) onlineDesc.textContent = `${online} de ${total} nodos activos · Malla Maule 100% operativa`;
    else onlineDesc.textContent = `${online} de ${total} nodos activos en enlace`;
  }

  // Energía Base Madre (I01 - Base Central)
  const baseNode = currentList.find(n => n.role === 'base' || n.id === '!10100001');
  const battEl = document.getElementById('kpi-base-batt');
  const voltEl = document.getElementById('kpi-base-volt');
  const baseDesc = document.getElementById('kpi-base-desc');
  if (battEl) battEl.textContent = `${(baseNode && baseNode.batt) ? baseNode.batt : 100}%`;
  if (voltEl) voltEl.textContent = `${((baseNode && baseNode.volt) ? baseNode.volt : 5.02).toFixed(2)}V`;
  if (baseDesc) {
    const b = (baseNode && baseNode.batt) ? baseNode.batt : 100;
    baseDesc.textContent = b >= 95 ? 'Alimentación Externa OK · I01 Base Central' : 'Batería en Descarga · Respaldo';
  }

  // Calidad de Enlace RF
  const snrEl = document.getElementById('kpi-rf-snr');
  const rfDesc = document.getElementById('kpi-rf-desc');
  const rfDot = document.getElementById('kpi-rf-dot');
  if (snrEl) snrEl.textContent = `${latestRfInfo.snr >= 0 ? '+' : ''}${Number(latestRfInfo.snr).toFixed(1)} dB`;
  if (rfDesc) {
    const qual = latestRfInfo.snr >= 5 ? 'Enlace Óptimo' : (latestRfInfo.snr >= 0 ? 'Enlace Bueno' : 'Enlace Marginal');
    rfDesc.textContent = `${qual} · ${latestRfInfo.from} (${latestRfInfo.rssi || -74} dBm)`;
  }
  if (rfDot) {
    rfDot.className = latestRfInfo.snr >= 0 ? 'badge-dot badge-dot--online' : 'badge-dot badge-dot--idle';
  }
}

function updateSosUI(alerts = []) {
  activeAlerts = alerts;
  const sosEl = document.getElementById('sos');
  const kpiSosCard = document.getElementById('kpi-sos-card');
  const kpiSosDenom = document.getElementById('kpi-sos-denom');
  const kpiSosDesc = document.getElementById('kpi-sos-desc');
  const kpiSosDot = document.getElementById('kpi-sos-dot');
  const sosCount = alerts.length;

  document.querySelectorAll('[data-metric="sos"]').forEach(el => el.textContent = sosCount);

  if (sosCount > 0) {
    const a = alerts[0];
    latestSosNodeId = (a.from_id || a.node_id || (a.node_num ? '!' + (a.node_num >>> 0).toString(16) : '!30100001')).toLowerCase();

    if (sosEl) {
      sosEl.style.display = 'flex';
      sosEl.classList.add('is-active');

      const callEl = document.getElementById('sos-call');
      const idEl = document.getElementById('sos-id');
      const coordsEl = document.getElementById('sos-coords');
      const textEl = document.getElementById('sos-text');
      const timeEl = document.getElementById('sos-time');

      if (callEl) callEl.textContent = a.sender_name || 'NODO EN EMERGENCIA';
      if (idEl) idEl.textContent = latestSosNodeId;
      if (textEl) textEl.textContent = `"${a.message || 'Alerta de auxilio emitida'}"`;

      const d = a.timestamp ? new Date(a.timestamp * 1000) : new Date();
      const pad = n => String(n).padStart(2, '0');
      if (timeEl) timeEl.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} L`;

      if (coordsEl) {
        if (a.latitude && a.longitude) {
          coordsEl.textContent = `${Number(a.latitude).toFixed(5)}, ${Number(a.longitude).toFixed(5)}`;
        } else {
          const matched = liveNodesMap.get(latestSosNodeId);
          coordsEl.textContent = (matched && matched.lat && matched.lon)
            ? `${matched.lat.toFixed(5)}, ${matched.lon.toFixed(5)}`
            : '-35.51200, -71.56100';
        }
      }
    }

    if (kpiSosCard) kpiSosCard.classList.add('kpi-card--alert');
    if (kpiSosDenom) kpiSosDenom.textContent = sosCount === 1 ? 'Crítica' : 'Críticas';
    if (kpiSosDesc) kpiSosDesc.textContent = `${a.sender_name || 'Nodo'} · Auxilio en curso`;
    if (kpiSosDot) kpiSosDot.className = 'badge-dot badge-dot--sos';
  } else {
    if (sosEl) {
      sosEl.style.display = 'none';
      sosEl.classList.remove('is-active');
    }
    if (kpiSosCard) kpiSosCard.classList.remove('kpi-card--alert');
    if (kpiSosDenom) kpiSosDenom.textContent = 'Sin Incidentes';
    if (kpiSosDesc) kpiSosDesc.textContent = 'Red protegida · Sin alertas activas';
    if (kpiSosDot) kpiSosDot.className = 'badge-dot badge-dot--online';
    stopSiren();
  }
}

export function setTab(tabName) {
  if (tabName === 'radio') tabName = 'chat';

  document.body.setAttribute('data-tab', tabName);

  document.querySelectorAll('.tab').forEach(t => {
    const target = t.getAttribute('data-tab');
    const on = target === tabName;
    t.classList.toggle('is-active', on);
  });

  document.querySelectorAll('.sidebar__link').forEach(s => {
    const target = s.getAttribute('data-tab');
    const on = target === tabName;
    s.classList.toggle('is-active', on);
  });

  if (tabName === 'chat') {
    const chat = document.getElementById('chat');
    if (chat) chat.scrollTop = chat.scrollHeight;
  } else if (tabName === 'console') {
    const term = document.getElementById('rf-terminal');
    if (term) term.scrollTop = term.scrollHeight;
  } else if (tabName === 'map') {
    resizeMap();
    setTimeout(resizeMap, 120);
  }
}

function initNavigation() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const hamburger = document.getElementById('btn-hamburger');
  const sidebarClose = document.getElementById('sidebar-close');

  const openSidebar = () => {
    if (sidebar) sidebar.classList.add('is-open');
    if (backdrop) backdrop.classList.add('is-active');
  };
  const closeSidebar = () => {
    if (sidebar) sidebar.classList.remove('is-open');
    if (backdrop) backdrop.classList.remove('is-active');
  };

  if (hamburger) hamburger.addEventListener('click', openSidebar);
  if (sidebarClose) sidebarClose.addEventListener('click', closeSidebar);
  if (backdrop) backdrop.addEventListener('click', closeSidebar);

  document.querySelectorAll('.tab').forEach(t => {
    t.addEventListener('click', () => setTab(t.getAttribute('data-tab')));
  });
  document.querySelectorAll('.sidebar__link').forEach(s => {
    s.addEventListener('click', () => {
      setTab(s.getAttribute('data-tab'));
      closeSidebar();
    });
  });

  const btnSosMap = document.getElementById('sos-btn-map');
  if (btnSosMap) {
    btnSosMap.addEventListener('click', () => {
      setTab('map');
      if (latestSosNodeId) focusNode(latestSosNodeId, 14);
    });
  }

  const btnSosAck = document.getElementById('sos-btn-ack');
  if (btnSosAck) {
    btnSosAck.addEventListener('click', async () => {
      try {
        await ackAllAlerts();
      } catch (err) {
        console.warn('Error acknowledging alerts:', err);
      }
      updateSosUI([]);
      showToast('Alerta SOS reconocida');
    });
  }

  // Audio y Simulador Demo
  document.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-action]');
    if (!act) return;
    const action = act.getAttribute('data-action');

    if (action === 'toggle-mute') {
      setMuted(!audio.muted);
    } else if (action === 'test-siren') {
      if (audio.muted) showToast('Audio silenciado');
      else {
        startSiren(2500);
        showToast('Prueba de sirena');
      }
    } else if (action === 'simulate-alert') {
      if (act.classList.contains('is-busy')) return;
      act.classList.add('is-busy');
      try {
        await simulateIncomingAlert();
      } catch (err) {
        showToast('Error al simular alerta entrante');
      } finally {
        setTimeout(() => act.classList.remove('is-busy'), 600);
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  console.log('[AlertaMesh C2] Inicializando arquitectura modular ES6 (Modo Demo)...');

  initTheme();
  initClocks();
  initNavigation();

  initChat((text, destinationId) => {
    sendMessage(text, destinationId);
  });

  initFleet(
    (nodeId) => {
      setTab('map');
      focusNode(nodeId, 14);
    },
    (nodeId) => {
      const sel = document.getElementById('radio-target');
      if (sel) sel.value = nodeId;
      setTab('chat');
      const input = document.getElementById('radio-input');
      if (input) input.focus();
    }
  );

  initMap();
  initConsole();

  setTimeout(resizeMap, 150);
  setTimeout(resizeMap, 500);

  connectWebSocket((event) => {
    if (!event || !event.type) return;

    if (event.type === 'init') {
      const data = event.data || {};
      const rawNodes = data.nodes || [];
      const rawMessages = data.messages || [];
      const rawAlerts = data.alerts || [];
      const rfHistory = data.rf_history || [];

      if (rawNodes.length > 0) {
        liveNodesMap.clear();
        rawNodes.forEach(rn => {
          const t = transformBackendNode(rn);
          if (t) liveNodesMap.set(t.id, t);
        });
        const currentList = Array.from(liveNodesMap.values());
        updateFleetList(currentList);
        renderTargets(currentList);
        updateMapMarkers(currentList);
        updateMetricsUI();
        if (!initialCentered) {
          initialCentered = true;
          setTimeout(centerMesh, 200);
        }
      }

      if (rawMessages.length > 0) {
        const chatEl = document.getElementById('chat');
        if (chatEl) chatEl.innerHTML = '';
        rawMessages.forEach(rm => {
          if (rm.id && rm.id > latestMessageId) latestMessageId = rm.id;
          appendMessage(transformBackendMessage(rm));
        });
      }

      updateSosUI(rawAlerts);

      if (rfHistory.length > 0) {
        loadRfHistory(rfHistory);
      }

      if (data.radio) {
        const radioStateEl = document.querySelector('.radio-chip__state');
        if (radioStateEl) {
          radioStateEl.textContent = data.radio.is_connected ? 'BASE ACTIVA' : 'DESCONECTADA';
        }
      }
    } else if (event.type === 'node_update') {
      const t = transformBackendNode(event.data);
      if (t) {
        liveNodesMap.set(t.id, t);
        const currentList = Array.from(liveNodesMap.values());
        updateFleetList(currentList);
        renderTargets(currentList);
        updateMapMarkers(currentList);
        if (typeof t.snr === 'number') {
          latestRfInfo = {
            snr: t.snr,
            rssi: typeof t.rssi === 'number' ? t.rssi : -78,
            from: t.call || t.name
          };
        }
        updateMetricsUI();
      }
    } else if (event.type === 'message') {
      if (event.data && event.data.id && event.data.id > latestMessageId) {
        latestMessageId = event.data.id;
      }
      appendMessage(transformBackendMessage(event.data));
      if (event.data && event.data.is_emergency && !event.data.is_local_send) {
        const alertObj = {
          id: event.data.alert_id || event.data.id,
          node_num: event.data.from_num,
          from_id: event.data.from_id,
          sender_name: event.data.sender_name,
          message: event.data.text,
          timestamp: event.data.timestamp
        };
        activeAlerts.unshift(alertObj);
        updateSosUI(activeAlerts);
        startSiren(3500);
        if (event.data.route_path) {
          showToast(`SOS vía ${event.data.route_path}`);
        }
      }
    } else if (event.type === 'message_ack') {
      if (event.data && event.data.id) {
        markMessageAcked(event.data.id, event.data.ack_by);
      }
    } else if (event.type === 'rf_packet') {
      appendRfPacket(event.data);
      if (event.data && event.data.snr !== null && event.data.snr !== undefined) {
        latestRfInfo = {
          snr: Number(event.data.snr),
          rssi: event.data.rssi !== null && event.data.rssi !== undefined ? event.data.rssi : -78,
          from: event.data.sender_name || event.data.from_id || 'Malla Maule'
        };
        updateMetricsUI();
      }
    } else if (event.type === 'alert') {
      activeAlerts.unshift(event.data);
      updateSosUI(activeAlerts);
      startSiren(3500);
    } else if (event.type === 'alert_ack' || event.type === 'alert_ack_all') {
      updateSosUI([]);
    } else if (event.type === 'messages_cleared') {
      latestMessageId = 0;
      clearChat();
    } else if (event.type === 'nodes') {
      (event.data || []).forEach(rn => {
        const t = transformBackendNode(rn);
        if (t) liveNodesMap.set(t.id, t);
      });
      const currentList = Array.from(liveNodesMap.values());
      updateFleetList(currentList);
      renderTargets(currentList);
      updateMapMarkers(currentList);
      updateMetricsUI();
    }
  });

  // Sincronizador delta de respaldo (cada 2.5s)
  setInterval(async () => {
    try {
      const res = await fetch(`/api/messages?since_id=${latestMessageId}`);
      if (!res.ok) return;
      const newMsgs = await res.json();
      if (Array.isArray(newMsgs) && newMsgs.length > 0) {
        newMsgs.forEach(msg => {
          if (msg.id > latestMessageId) latestMessageId = msg.id;
          appendMessage(transformBackendMessage(msg));
        });
      }
    } catch (_) {}
  }, 2500);
});

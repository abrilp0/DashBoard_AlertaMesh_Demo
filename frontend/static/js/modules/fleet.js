/**
 * MÓDULO: MONITOR DE FLOTA Y GESTIÓN DE NODOS TÁCTICOS
 */

let allNodes = [];
let currentFilter = 'all';
let searchQuery = '';
let selectedNodeId = null;

const STATUS_LABEL = { online: 'Online', idle: 'Inactivo', sos: 'SOS' };

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function battLevel(p) {
  return p > 50 ? 'ok' : (p >= 20 ? 'mid' : 'low');
}

function formatSeen(ts) {
  if (!ts) return 'en línea';
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (diff < 60) return `hace ${diff}s`;
  if (diff < 3600) return `hace ${Math.floor(diff / 60)}m`;
  return `hace ${Math.floor(diff / 3600)}h`;
}

export function nodeRow(n) {
  const isSelected = selectedNodeId === n.id;
  const lat = n.lat !== undefined ? n.lat.toFixed(5) : '-35.42640';
  const lon = n.lon !== undefined ? n.lon.toFixed(5) : '-71.65540';
  const subTitle = n.hw_model ? `${n.hw_model}` : (n.name || 'Nodo LoRa');
  const rfTokens = [];
  if (typeof n.rssi === 'number') rfTokens.push(`${n.rssi} dBm`);
  if (typeof n.snr === 'number') rfTokens.push(`SNR ${n.snr >= 0 ? '+' : ''}${n.snr.toFixed(1)}dB`);
  const rfHtml = rfTokens.length ? `<span class="node__rf mono">${esc(rfTokens.join(' · '))}</span>` : '';
  const seenText = n.last_heard ? formatSeen(n.last_heard) : (n.seen || 'en línea');

  return `
    <article class="node${isSelected ? ' is-selected' : ''}" role="listitem" tabindex="0" data-id="${esc(n.id)}" data-status="${n.status}">
      <div class="node__top">
        <div class="node__id">
          <div class="node__call">
            <span class="status-led status-led--${n.status}" aria-hidden="true" title="${STATUS_LABEL[n.status] || n.status}"></span>
            <span>${esc(n.call || n.id)}</span>
          </div>
          <div class="node__name">${esc(subTitle)} · <span class="mono">${esc(n.id)}</span></div>
        </div>
        <button type="button" class="icon-btn" data-msg="${esc(n.id)}" aria-label="Enviar mensaje a ${esc(n.call)}" title="Enviar mensaje">
          <svg class="ico"><use href="#i-message"/></svg>
        </button>
      </div>
      <div class="node__meta">
        <div class="batt" data-level="${battLevel(n.batt || 0)}" title="Batería / Voltaje">
          <span class="batt__bar"><i style="width:${Math.max(4, Math.min(100, n.batt || 0))}%"></i></span>
          <span class="mono">${n.batt || 0}% · ${(n.volt || 3.7).toFixed(2)}V</span>
        </div>
        <div class="sig" data-level="${n.sig || 3}" role="img" aria-label="Señal LoRa ${n.sig || 3} de 4">
          <i></i><i></i><i></i><i></i>
        </div>
        ${rfHtml}
        <span class="node__seen mono" data-seen-for="${esc(n.id)}">${esc(seenText)}</span>
        <div class="node__coords mono">
          <svg class="ico ico--sm"><use href="#i-pin"/></svg>${lat}, ${lon}
        </div>
      </div>
    </article>`;
}

export function renderFleet() {
  const list = document.getElementById('fleet-list');
  if (!list) return;

  const q = searchQuery.trim().toLowerCase();
  const filtered = allNodes.filter(n => {
    if (currentFilter !== 'all' && n.status !== currentFilter) return false;
    if (!q) return true;
    return `${n.call} ${n.name} ${n.hw_model || ''} ${n.id}`.toLowerCase().includes(q);
  });

  list.innerHTML = filtered.length
    ? filtered.map(nodeRow).join('')
    : '<div class="fleet__empty">No se encontraron nodos en la malla</div>';

  updateFleetMetrics();
}

function updateFleetMetrics() {
  const total = allNodes.length;
  const online = allNodes.filter(n => n.status === 'online' || n.status === 'sos').length;
  const idle = allNodes.filter(n => n.status === 'idle').length;
  const sos = allNodes.filter(n => n.status === 'sos').length;

  document.querySelectorAll('[data-metric="online"]').forEach(el => el.textContent = online);
  document.querySelectorAll('[data-metric="total"]').forEach(el => el.textContent = total);
  document.querySelectorAll('[data-chip="all"]').forEach(el => el.textContent = total);
  document.querySelectorAll('[data-chip="online"]').forEach(el => el.textContent = online);
  document.querySelectorAll('[data-chip="idle"]').forEach(el => el.textContent = idle);
  document.querySelectorAll('[data-chip="sos"]').forEach(el => el.textContent = sos);

  const fleetCount = document.getElementById('fleet-count');
  if (fleetCount) fleetCount.textContent = `${online}/${total}`;
}

export function updateFleetList(nodes) {
  allNodes = nodes || [];
  renderFleet();
}

export function initFleet(onSelectNodeCallback, onMessageNodeCallback) {
  const searchInput = document.getElementById('fleet-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderFleet();
    });
  }

  document.querySelectorAll('.chip').forEach(c => {
    c.addEventListener('click', () => {
      currentFilter = c.getAttribute('data-filter') || 'all';
      document.querySelectorAll('.chip').forEach(x => {
        const on = x === c;
        x.classList.toggle('is-active', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      renderFleet();
    });
  });

  const list = document.getElementById('fleet-list');
  if (list) {
    list.addEventListener('click', (e) => {
      const msgBtn = e.target.closest('[data-msg]');
      if (msgBtn) {
        e.stopPropagation();
        if (onMessageNodeCallback) onMessageNodeCallback(msgBtn.getAttribute('data-msg'));
        return;
      }

      const nodeEl = e.target.closest('.node[data-id]');
      if (!nodeEl) return;

      const id = nodeEl.getAttribute('data-id');
      selectedNodeId = id;
      document.querySelectorAll('.node').forEach(el => {
        el.classList.toggle('is-selected', el.getAttribute('data-id') === id);
      });

      if (onSelectNodeCallback) {
        onSelectNodeCallback(id);
      }
    });
  }

  // Refrescar etiquetas relativas de última conexión cada 5 segundos
  setInterval(() => {
    allNodes.forEach(n => {
      if (!n.last_heard) return;
      const el = document.querySelector(`[data-seen-for="${n.id}"]`);
      if (el) el.textContent = formatSeen(n.last_heard);
    });
  }, 5000);
}

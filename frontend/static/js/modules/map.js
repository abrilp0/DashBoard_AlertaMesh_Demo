/**
 * MÓDULO: MAPA TÁCTICO C2 (LEAFLET & RETÍCULA HUD)
 */

let leafletMap = null;
let currentTileLayer = null;
let markersMap = {};
let trailsLayers = [];
let showTrails = false;
let latestNodes = [];

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initMap() {
  if (typeof L === 'undefined') {
    console.warn('[Map Module] Leaflet no cargado aún. Reintentando...');
    setTimeout(initMap, 200);
    return;
  }

  const mock = document.getElementById('map-mock');
  if (mock && mock.parentNode) {
    mock.parentNode.removeChild(mock);
  }

  const mapEl = document.getElementById('map');
  if (!mapEl || leafletMap) return;

  leafletMap = L.map('map', {
    zoomControl: false,
    attributionControl: false
  }).setView([-35.5600, -71.5900], 11); // Región del Maule (Talca - San Clemente - Linares)

  L.control.zoom({ position: 'bottomright' }).addTo(leafletMap);
  setMapLayer('tactical');

  leafletMap.on('mousemove', (e) => {
    const latEl = document.getElementById('ret-lat');
    const lonEl = document.getElementById('ret-lon');
    if (latEl) latEl.textContent = e.latlng.lat.toFixed(5);
    if (lonEl) lonEl.textContent = e.latlng.lng.toFixed(5);
  });

  document.querySelectorAll('.seg[data-layer]').forEach(btn => {
    btn.addEventListener('click', () => {
      const layer = btn.getAttribute('data-layer');
      setMapLayer(layer);
      document.querySelectorAll('.seg[data-layer]').forEach(b => {
        b.classList.toggle('is-active', b === btn);
        b.setAttribute('aria-checked', b === btn ? 'true' : 'false');
      });
    });
  });

  const centerBtn = document.querySelector('[data-action="center-mesh"]');
  if (centerBtn) {
    centerBtn.addEventListener('click', centerMesh);
  }

  const trailsBtn = document.querySelector('[data-action="toggle-trails"]');
  if (trailsBtn) {
    trailsBtn.addEventListener('click', () => {
      showTrails = !showTrails;
      trailsBtn.setAttribute('aria-pressed', showTrails ? 'true' : 'false');
      renderMeshTrails();
    });
  }
}

export function setMapLayer(layerName) {
  if (!leafletMap) return;
  if (currentTileLayer) leafletMap.removeLayer(currentTileLayer);

  let tileUrl = '/api/tiles/street/{z}/{x}/{y}.png';
  let className = '';

  if (layerName === 'sat') {
    tileUrl = '/api/tiles/sat/{z}/{x}/{y}.png';
  } else if (layerName === 'tactical') {
    className = 'leaflet-tile-tactical';
  }

  currentTileLayer = L.tileLayer(tileUrl, {
    maxZoom: 18,
    minZoom: 3,
    className: className
  }).addTo(leafletMap);
}

function renderMeshTrails() {
  if (!leafletMap) return;
  trailsLayers.forEach(p => leafletMap.removeLayer(p));
  trailsLayers = [];
  if (!showTrails || latestNodes.length === 0) return;

  const byId = {};
  latestNodes.forEach(n => {
    if (n.lat && n.lon) byId[n.id] = n;
  });

  const links = [
    ['!10100001', '!20100001', '#1F74BF'],
    ['!10100001', '!20100002', '#1F74BF'],
    ['!20100001', '!20100003', '#1F74BF'],
    ['!20100002', '!20100003', '#1F74BF'],
    ['!20100002', '!30100001', '#10B981'],
    ['!20100003', '!30100002', '#10B981']
  ];

  links.forEach(([aId, bId, defaultColor]) => {
    const a = byId[aId];
    const b = byId[bId];
    if (!a || !b) return;
    const color = (a.status === 'sos' || b.status === 'sos') ? '#D32F2F' : defaultColor;
    const line = L.polyline([[a.lat, a.lon], [b.lat, b.lon]], {
      color,
      weight: 2.2,
      opacity: 0.78,
      dashArray: '6 5'
    }).addTo(leafletMap);
    trailsLayers.push(line);
  });
}

export function updateMapMarkers(nodeList = []) {
  if (!leafletMap) return;
  latestNodes = nodeList;

  const validIds = new Set(nodeList.map(n => n.id));
  for (const [id, marker] of Object.entries(markersMap)) {
    if (!validIds.has(id)) {
      leafletMap.removeLayer(marker);
      delete markersMap[id];
    }
  }

  nodeList.forEach(n => {
    if (!n.lat || !n.lon) return;

    const latlng = [n.lat, n.lon];
    const isBase = n.role === 'base' || n.id === '!10100001';
    const isSos = n.status === 'sos';
    const isIdle = n.status === 'idle';

    let html = '';
    if (isBase) {
      html = `
        <div class="mk mk--base" data-id="${esc(n.id)}">
          <span class="mk__pulse" style="border-color:#3B82F6;"></span>
          <div class="mk__hex" style="background:#183B59; border:2px solid #48B0D9; width:30px; height:30px; border-radius:8px; display:flex; align-items:center; justify-content:center; color:#fff; box-shadow:0 2px 10px rgba(24,59,89,0.45);">
            <svg class="ico ico--sm" aria-hidden="true"><use href="#i-radio"/></svg>
          </div>
          <span class="mk__badge mono" style="background:#183B59; color:#FFFFFF; font-weight:700; border:1px solid #48B0D9;">${esc(n.call || 'I01 - BASE')}</span>
        </div>`;
    } else {
      html = `
        <div class="mk mk--pin${isSos ? ' is-sos' : (isIdle ? ' is-idle' : '')}" data-id="${esc(n.id)}">
          <span class="mk__pulse"></span>
          <span class="mk__dot"></span>
          <span class="mk__badge mono">${esc(n.call || n.id)}</span>
        </div>`;
    }

    const popupHtml = `
      <div class="mono" style="font-size:11px;line-height:1.45">
        <strong>${esc(n.call)}</strong> (${esc(n.id)})<br>
        ${n.hw_model ? esc(n.hw_model) + '<br>' : ''}
        Bat: ${n.batt}% · ${(n.volt || 3.7).toFixed(2)}V<br>
        ${typeof n.rssi === 'number' ? `RSSI: ${n.rssi} dBm · ` : ''}${typeof n.snr === 'number' ? `SNR: ${n.snr >= 0 ? '+' : ''}${n.snr.toFixed(1)} dB<br>` : ''}
        GPS: ${n.lat.toFixed(5)}, ${n.lon.toFixed(5)}
      </div>`;

    const customIcon = L.divIcon({
      className: 'custom-tactical-pin',
      html: html,
      iconSize: [60, 60],
      iconAnchor: [30, 30]
    });

    if (!markersMap[n.id]) {
      const m = L.marker(latlng, { icon: customIcon }).addTo(leafletMap);
      m.bindPopup(popupHtml);
      m.on('click', () => {
        leafletMap.flyTo(latlng, 14, { duration: 1.0 });
      });
      markersMap[n.id] = m;
    } else {
      markersMap[n.id].setLatLng(latlng);
      markersMap[n.id].setIcon(customIcon);
      markersMap[n.id].setPopupContent(popupHtml);
    }
  });

  if (showTrails) renderMeshTrails();
}

export function resizeMap() {
  if (leafletMap) {
    setTimeout(() => leafletMap.invalidateSize(), 50);
  }
}

export function centerMesh() {
  if (!leafletMap) return;
  const activeMarkers = Object.values(markersMap);
  if (activeMarkers.length > 0) {
    const group = new L.featureGroup(activeMarkers);
    leafletMap.fitBounds(group.getBounds().pad(0.2));
  }
}

export function focusNode(nodeId, zoom = 14) {
  if (!leafletMap) return;
  const m = markersMap[nodeId];
  if (m) {
    const latlng = m.getLatLng();
    leafletMap.flyTo(latlng, zoom, { duration: 1.1 });
    m.openPopup();
  }
}

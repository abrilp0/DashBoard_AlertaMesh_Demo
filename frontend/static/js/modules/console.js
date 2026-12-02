/**
 * MÓDULO: CONSOLA DE RADIO RF EN TIEMPO REAL (TERMINAL DE ANTENA LORA)
 */

let autoscroll = true;
let rxCount = 0;
let txCount = 0;

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(timestamp) {
  const d = timestamp ? new Date(timestamp * 1000) : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${ms}`;
}

function getPortClass(portnum) {
  const p = String(portnum || '').toUpperCase();
  if (p.includes('TEXT') || p === '1') return 'rf-port--msg';
  if (p.includes('POS') || p === '3' || p === '256' || p.includes('PRIVATE')) return 'rf-port--gps';
  if (p.includes('TELEM') || p === '67') return 'rf-port--telem';
  if (p.includes('NODE') || p === '4') return 'rf-port--node';
  return 'rf-port--other';
}

function getPortLabel(portnum) {
  const p = String(portnum || '').toUpperCase();
  if (p.includes('TEXT') || p === '1') return 'TEXT_MSG';
  if (p.includes('POS') || p === '3' || p === '256' || p.includes('PRIVATE')) return 'GPS_POS';
  if (p.includes('TELEM') || p === '67') return 'TELEMETRY';
  if (p.includes('NODE') || p === '4') return 'NODE_INFO';
  return p || 'RAW_PKT';
}

export function appendRfPacket(pkt) {
  const terminal = document.getElementById('rf-terminal');
  if (!terminal) return;

  const emptyNotice = terminal.querySelector('.rf-empty');
  if (emptyNotice) emptyNotice.remove();

  const isTx = pkt.direction === 'TX';
  if (isTx) txCount++;
  else rxCount++;

  updateCountersUI();

  if (pkt.snr !== undefined && pkt.snr !== null) {
    const snrEl = document.getElementById('rf-last-snr');
    if (snrEl) snrEl.textContent = `${Number(pkt.snr) >= 0 ? '+' : ''}${Number(pkt.snr).toFixed(1)} dB`;
  }
  if (pkt.rssi !== undefined && pkt.rssi !== null) {
    const rssiEl = document.getElementById('rf-last-rssi');
    if (rssiEl) rssiEl.textContent = `${pkt.rssi} dBm`;
  }

  const timeStr = formatTime(pkt.timestamp);
  const dirBadge = isTx
    ? '<span class="rf-badge rf-badge--tx">TX ⯈</span>'
    : '<span class="rf-badge rf-badge--rx">⯇ RX</span>';

  const portClass = getPortClass(pkt.portnum);
  const portLabel = getPortLabel(pkt.portnum);

  const snrStr = pkt.snr !== null && pkt.snr !== undefined ? `SNR: <span class="mono text-cyan">${Number(pkt.snr).toFixed(1)}dB</span>` : '';
  const rssiStr = pkt.rssi !== null && pkt.rssi !== undefined ? `RSSI: <span class="mono text-cyan">${pkt.rssi}dBm</span>` : '';
  const hopStr = pkt.hop_limit !== null && pkt.hop_limit !== undefined ? `HOPS: <span class="mono">${pkt.hop_limit}</span>` : '';
  const metaTokens = [snrStr, rssiStr, hopStr].filter(Boolean).join(' · ');

  const row = document.createElement('div');
  row.className = `rf-row ${isTx ? 'rf-row--tx' : 'rf-row--rx'}`;
  row.innerHTML = `
    <div class="rf-row__meta mono">
      <span class="rf-time">${timeStr}</span>
      ${dirBadge}
      <span class="rf-port ${portClass}">${portLabel}</span>
      <span class="rf-sender"><b>${esc(pkt.sender_name || pkt.from_id)}</b> <span class="rf-id">${esc(pkt.from_id)}</span></span>
      ${pkt.to_num ? `<span class="rf-dest">→ ${pkt.to_num === 0xFFFFFFFF || pkt.to_num === '^all' ? 'BROADCAST' : esc(pkt.to_num)}</span>` : ''}
      ${metaTokens ? `<span class="rf-signal">${metaTokens}</span>` : ''}
    </div>
    <div class="rf-row__detail mono">${esc(pkt.detail || '')}</div>
  `;

  terminal.appendChild(row);

  while (terminal.children.length > 200) {
    terminal.removeChild(terminal.firstChild);
  }

  if (autoscroll) {
    terminal.scrollTop = terminal.scrollHeight;
  }
}

export function loadRfHistory(packets = []) {
  const terminal = document.getElementById('rf-terminal');
  if (!terminal) return;
  terminal.innerHTML = '';
  rxCount = 0;
  txCount = 0;
  packets.forEach(appendRfPacket);
}

function updateCountersUI() {
  const rxEl = document.getElementById('rf-rx-count');
  const txEl = document.getElementById('rf-tx-count');
  if (rxEl) rxEl.textContent = rxCount;
  if (txEl) txEl.textContent = txCount;
}

export function initConsole() {
  const terminal = document.getElementById('rf-terminal');
  const btnScroll = document.getElementById('btn-rf-autoscroll');
  const btnClear = document.getElementById('btn-rf-clear');

  if (btnScroll) {
    btnScroll.addEventListener('click', () => {
      autoscroll = !autoscroll;
      btnScroll.classList.toggle('is-active', autoscroll);
      btnScroll.setAttribute('aria-pressed', autoscroll ? 'true' : 'false');
      btnScroll.textContent = autoscroll ? 'Autoscroll: ON' : 'Autoscroll: OFF';
      if (autoscroll && terminal) terminal.scrollTop = terminal.scrollHeight;
    });
  }

  if (btnClear) {
    btnClear.addEventListener('click', () => {
      if (terminal) terminal.innerHTML = '<div class="rf-empty mono">// Terminal RF limpio. Esperando paquetes simulados...</div>';
      rxCount = 0;
      txCount = 0;
      updateCountersUI();
    });
  }
}

/**
 * MÓDULO: CHAT TÁCTICO Y COMUNICACIONES LORA
 */

let msgSeq = 0;

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatStatusLabel(st, ackBy) {
  if (st === 'tx') return 'Transmitiendo…';
  if (st === 'ack') return ackBy ? `ACK recibido · ${esc(ackBy)}` : 'ACK recibido';
  return 'Enviado';
}

export function messageHtml(m, id) {
  if (m.kind === 'system') {
    return `
      <div class="msg msg--system" data-mid="${id}">
        <div class="msg__meta mono">${esc(m.time)} · ${esc(m.text)}</div>
      </div>`;
  }

  let status = '';
  if (m.kind === 'base') {
    const st = m.status || 'sent';
    status = ` · <span class="msg__status is-${st}" data-status-for="${id}">${formatStatusLabel(st, m.ackBy)}</span>`;
  }

  let tags = '';
  if (m.packetId) {
    tags += `<span class="msg__tag">#${esc(m.packetId)}</span>`;
  }
  if (typeof m.hops === 'number') {
    const hopTxt = m.hops === 0 ? 'Directo' : `${m.hops} ${m.hops === 1 ? 'salto' : 'saltos'}`;
    tags += `<span class="msg__tag">${hopTxt}</span>`;
  }
  if (typeof m.rssi === 'number') {
    const snrTxt = typeof m.snr === 'number' ? ` · SNR ${m.snr >= 0 ? '+' : ''}${m.snr.toFixed(1)}dB` : '';
    tags += `<span class="msg__tag">${esc(`${m.rssi} dBm${snrTxt}`)}</span>`;
  }

  const routeHtml = m.routePath ? `<div class="msg__route">Ruta: ${esc(m.routePath)}</div>` : '';
  const pendingAttr = m.status === 'tx' ? ' data-pending="true"' : '';

  return `
    <div class="msg msg--${m.kind || 'rescuer'}" data-mid="${id}"${pendingAttr}>
      <div class="msg__meta mono">
        <span>${esc(m.time || '')} · ${esc(m.from || 'BASE')} ${m.to ? '→ ' + esc(m.to) : ''}</span>
        ${tags}
        ${status}
        ${routeHtml}
      </div>
      <div class="msg__bubble">${esc(m.text)}</div>
    </div>`;
}

export function clearChat() {
  const chat = document.getElementById('chat');
  if (chat) {
    chat.innerHTML = '<div class="chat-empty mono">// Historial de chat limpio. Listo para transmitir.</div>';
  }
}

export function markMessageAcked(backendId, ackBy = '') {
  const msgEl = document.querySelector(`.msg[data-mid="db-${backendId}"]`);
  if (!msgEl) return;
  msgEl.removeAttribute('data-pending');
  const st = msgEl.querySelector('.msg__status');
  if (st) {
    st.className = 'msg__status is-ack';
    st.textContent = ackBy ? `ACK recibido · ${ackBy}` : 'ACK recibido';
  }
}

export function appendMessage(m) {
  const chat = document.getElementById('chat');
  if (!chat) return null;

  const emptyNotice = chat.querySelector('.chat-empty');
  if (emptyNotice) {
    emptyNotice.remove();
  }

  // 1. Evitar duplicados si el mensaje ya está renderizado por ID de backend
  if (m.id) {
    const existingById = chat.querySelector(`.msg[data-mid="db-${m.id}"]`);
    if (existingById) return `db-${m.id}`;
  }

  // 2. Conciliar mensaje optimista pendiente ('Transmitiendo…')
  if (m.kind === 'base' && (m.status === 'sent' || m.status === 'ack' || !m.status)) {
    const pendingList = chat.querySelectorAll('.msg[data-pending="true"]');
    for (const pendingMsg of pendingList) {
      const bubble = pendingMsg.querySelector('.msg__bubble');
      if (bubble && bubble.textContent.trim() === (m.text || '').trim()) {
        pendingMsg.removeAttribute('data-pending');
        if (m.id) {
          pendingMsg.setAttribute('data-mid', `db-${m.id}`);
        }
        const metaEl = pendingMsg.querySelector('.msg__meta');
        if (metaEl && m.packetId) {
          const idTag = document.createElement('span');
          idTag.className = 'msg__tag';
          idTag.textContent = `#${m.packetId}`;
          const statusSpan = metaEl.querySelector('.msg__status');
          if (statusSpan) {
            metaEl.insertBefore(idTag, statusSpan);
          } else {
            metaEl.appendChild(idTag);
          }
        }
        const statusSpan = pendingMsg.querySelector('.msg__status');
        if (statusSpan) {
          const st = m.status === 'ack' ? 'ack' : 'sent';
          statusSpan.className = `msg__status is-${st}`;
          statusSpan.textContent = st === 'ack'
            ? (m.ackBy ? `ACK recibido · ${m.ackBy}` : 'ACK recibido')
            : 'Enviado';
        }
        return pendingMsg.getAttribute('data-mid');
      }
    }
  }

  const id = m.id ? `db-${m.id}` : ('m' + (++msgSeq));
  chat.insertAdjacentHTML('beforeend', messageHtml(m, id));
  chat.scrollTop = chat.scrollHeight;
  return id;
}

export function renderTargets(nodes = []) {
  const sel = document.getElementById('radio-target');
  if (!sel) return;

  const prev = sel.value || '*';
  let html = '<option value="*">Toda la Malla (Broadcast)</option>';

  nodes
    .filter(n => n.role !== 'base' && n.id !== '!10100001')
    .forEach(n => {
      html += `<option value="${esc(n.id)}">${esc(n.call || n.name)} — ${esc(n.id)}</option>`;
    });

  sel.innerHTML = html;
  sel.value = prev;
  if (sel.value !== prev) sel.value = '*';
}

export function initChat(onSendCallback) {
  const form = document.getElementById('composer');
  const input = document.getElementById('radio-input');
  const counter = document.getElementById('char-count');
  const sel = document.getElementById('radio-target');

  function updateCounter() {
    if (!input || !counter) return;
    const len = input.value.length;
    counter.textContent = `${len}/200`;
    counter.classList.toggle('is-warn', len >= 170 && len < 200);
    counter.classList.toggle('is-max', len >= 200);
  }

  if (input) {
    input.addEventListener('input', updateCounter);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });
  }

  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) {
        input.focus();
        return;
      }

      const targetId = sel ? sel.value : '*';
      const dest = targetId === '*' ? null : targetId;
      const targetOption = sel && sel.selectedOptions ? sel.selectedOptions[0] : null;
      let targetLabel = 'BROADCAST';
      if (dest && targetOption) {
        targetLabel = targetOption.textContent.split('—')[0].trim();
      }

      const now = new Date();
      const pad = n => String(n).padStart(2, '0');
      const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

      // Inyección optimista local
      const pendingId = appendMessage({
        kind: 'base',
        from: 'I01 - Base Central',
        to: targetLabel,
        time: timeStr,
        text: text,
        status: 'tx'
      });

      setTimeout(() => {
        const el = document.querySelector(`.msg[data-mid="${pendingId}"][data-pending="true"]`);
        if (el) {
          el.removeAttribute('data-pending');
          const st = el.querySelector('.msg__status');
          if (st) {
            st.className = 'msg__status is-sent';
            st.textContent = 'Enviado';
          }
        }
      }, 10000);

      if (onSendCallback) {
        onSendCallback(text, dest);
      }

      input.value = '';
      updateCounter();
      if (navigator.vibrate) navigator.vibrate(20);
    });
  }

  // Botones tácticos rápidos: envían inmediatamente y esperan ACK simulado
  document.querySelectorAll('.quick__btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!input || !form) return;
      input.value = btn.getAttribute('data-template') || '';
      updateCounter();
      form.dispatchEvent(new Event('submit', { cancelable: true }));
    });
  });

  // Botón Limpiar Chat
  const clearBtn = document.getElementById('btn-clear-chat');
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      clearChat();
      try {
        await fetch('/api/messages', { method: 'DELETE' });
      } catch (err) {
        console.warn('Error borrando mensajes en backend:', err);
      }
    });
  }
}

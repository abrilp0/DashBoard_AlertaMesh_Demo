/**
 * MÓDULO CORE: API CLIENT (WEBSOCKET & REST BACKEND)
 */

let socket = null;
let pingTimer = null;

export function connectWebSocket(onEvent) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.host || '127.0.0.1:8000';
  const url = `${protocol}//${host}/ws/live`;

  socket = new WebSocket(url);

  socket.onopen = () => {
    console.log('[AlertaMesh API] Enlace WebSocket C2 (Modo Demo) establecido.');
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ action: 'ping' }));
      }
    }, 15000);
  };

  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (onEvent) onEvent(data);
    } catch (err) {
      console.error('[AlertaMesh API] Error al parsear paquete WS:', err);
    }
  };

  socket.onclose = () => {
    clearInterval(pingTimer);
    console.warn('[AlertaMesh API] WebSocket cerrado. Reintentando en 3s...');
    setTimeout(() => connectWebSocket(onEvent), 3000);
  };

  socket.onerror = (err) => {
    console.error('[AlertaMesh API] Error en WebSocket:', err);
  };
}

export async function sendMessage(text, destinationId = null) {
  const payload = {
    action: 'send_message',
    text: text,
    to: destinationId
  };

  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
    return { ok: true, channel: 'ws' };
  }

  const res = await fetch('/api/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, destination_id: destinationId })
  });
  return res.json();
}

export async function ackAlert(alertId) {
  return fetch(`/api/alerts/${alertId}/ack`, { method: 'POST' });
}

export async function ackAllAlerts() {
  return fetch('/api/alerts/ack_all', { method: 'POST' });
}

export async function simulateIncomingAlert() {
  const res = await fetch('/api/demo/simulate-alert', { method: 'POST' });
  if (!res.ok) throw new Error('Error al simular alerta entrante');
  return res.json();
}

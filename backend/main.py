import asyncio
import json
import logging
import os
import random
import time
import urllib.request
from typing import Optional, Set

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import database
from .radio_manager import RadioManager

logger = logging.getLogger("alertamesh.main")
logging.basicConfig(level=logging.INFO)

# Rutas base portables (cloud / local)
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")
STATIC_DIR = os.path.join(FRONTEND_DIR, "static")
TILES_CACHE_DIR = os.environ.get("ALERTAMESH_TILES_DIR", os.path.join(BASE_DIR, "data", "tiles"))

os.makedirs(os.path.join(TILES_CACHE_DIR, "osm"), exist_ok=True)
os.makedirs(os.path.join(TILES_CACHE_DIR, "sat"), exist_ok=True)
os.makedirs(os.path.join(TILES_CACHE_DIR, "street"), exist_ok=True)
database.init_db()

app = FastAPI(title="Alerta Mesh - Puesto de Mando y Gateway Central (Demo)")

# Montar estáticos
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


# Gestor de conexiones WebSocket
class ConnectionManager:
    def __init__(self):
        self.active_connections: Set[WebSocket] = set()

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.add(websocket)
        logger.info(f"Cliente WebSocket conectado ({len(self.active_connections)} activos)")

    def disconnect(self, websocket: WebSocket):
        self.active_connections.discard(websocket)
        logger.info(f"Cliente WebSocket desconectado ({len(self.active_connections)} activos)")

    async def broadcast(self, message: dict):
        if not self.active_connections:
            return
        payload = json.dumps(message)
        dead = []
        for connection in list(self.active_connections):
            try:
                await connection.send_text(payload)
            except Exception:
                dead.append(connection)
        for d in dead:
            self.active_connections.discard(d)


ws_manager = ConnectionManager()

# Callback síncrono del Simulador que delega al loop de asyncio
loop: Optional[asyncio.AbstractEventLoop] = None


def radio_packet_callback(event: dict):
    if loop and loop.is_running():
        asyncio.run_coroutine_threadsafe(ws_manager.broadcast(event), loop)


radio = RadioManager(on_packet_callback=radio_packet_callback)


@app.on_event("startup")
async def startup_event():
    global loop
    loop = asyncio.get_running_loop()
    radio.start()
    logger.info("Servidor Alerta Mesh (Modo Demo Cloud) iniciado.")


@app.on_event("shutdown")
def shutdown_event():
    radio.stop()
    logger.info("Servidor Alerta Mesh detenido.")


# Modelos Pydantic
class SendMessageRequest(BaseModel):
    text: str
    destination_id: Optional[str] = None
    channel_index: Optional[int] = 0


def resolve_target_num(destination_id: Optional[str]) -> int:
    if not destination_id or destination_id in ("*", "^all"):
        return 0xFFFFFFFF
    clean_id = destination_id.lstrip("!")
    try:
        return int(clean_id, 16)
    except Exception:
        try:
            return int(destination_id)
        except Exception:
            return 0xFFFFFFFF


async def _dispatch_base_message(text: str, destination_id: Optional[str], channel_index: int = 0) -> dict:
    tx_info = radio.send_text(text, destination_id, channel_index=channel_index)
    target_num = resolve_target_num(destination_id)
    now = int(time.time())

    msg_id = database.save_message(
        from_num=radio.my_node_num,
        to_num=target_num,
        sender_name="I01 - Base Central",
        text=text,
        packet_id=tx_info["packet_id"],
        is_emergency=False,
        hops=tx_info["hops"],
        rx_snr=tx_info["rx_snr"],
        rx_rssi=tx_info["rx_rssi"],
        is_local_send=True,
        ack_received=False,
        route_path=f"I01 → {tx_info['ack_by']}",
        timestamp=now,
        create_alert=False,
    )

    payload = {
        "id": msg_id,
        "packet_id": tx_info["packet_id"],
        "from_num": radio.my_node_num,
        "to_num": target_num,
        "from_id": radio.my_node_id,
        "sender_name": "I01 - Base Central",
        "text": text,
        "timestamp": now,
        "is_emergency": False,
        "is_local_send": True,
        "ack_received": False,
        "status": "sent",
        "hops": tx_info["hops"],
        "rx_snr": tx_info["rx_snr"],
        "rx_rssi": tx_info["rx_rssi"],
    }

    await ws_manager.broadcast({"type": "message", "data": payload})

    # Programar ACK simulado de la red LoRa entre 1.2 y 1.8 segundos después
    radio.schedule_ack(
        msg_id=msg_id,
        packet_id=tx_info["packet_id"],
        ack_by=tx_info["ack_by"],
        hops=tx_info["hops"],
        delay_seconds=round(random.uniform(1.2, 1.8), 2),
    )

    return {"status": "ok", "transmitted_lora": True, "id": msg_id, "packet_id": tx_info["packet_id"]}


# Endpoints de Detección de Conectividad
@app.get("/generate_204")
@app.get("/gen_204")
async def captive_portal_android():
    return Response(status_code=204)


@app.get("/hotspot-detect.html")
async def captive_portal_apple():
    return Response(content="<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>", media_type="text/html")


@app.get("/ncsi.txt")
async def captive_portal_windows():
    return Response(content="Microsoft NCSI", media_type="text/plain")


# Rutas API
@app.get("/", response_class=HTMLResponse)
async def serve_dashboard():
    index_path = os.path.join(FRONTEND_DIR, "index.html")
    if os.path.exists(index_path):
        with open(index_path, "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    return HTMLResponse("<h1>Alerta Mesh Dashboard no encontrado</h1>", status_code=404)


@app.get("/api/status")
async def get_status():
    nodes = database.get_all_nodes()
    online_count = sum(1 for n in nodes if n["is_online"])
    alerts = database.get_active_alerts()
    radio_status = radio.get_status()

    return {
        "status": "online",
        "demo_mode": True,
        "radio": radio_status,
        "nodes_total": len(nodes),
        "nodes_online": online_count,
        "active_alerts": len(alerts),
        "timestamp": int(time.time()),
    }


@app.get("/api/nodes")
async def get_nodes():
    return database.get_all_nodes()


@app.get("/api/nodes/{node_num}/path")
async def get_node_path(node_num: int):
    return database.get_node_path(node_num)


@app.get("/api/messages")
async def get_messages(limit: int = 50, since_id: int = 0):
    return database.get_recent_messages(limit, since_id=since_id)


@app.delete("/api/messages")
async def clear_messages():
    database.clear_all_messages()
    await ws_manager.broadcast({
        "type": "messages_cleared",
        "data": {},
    })
    return {"status": "ok"}


@app.post("/api/messages")
async def send_message(req: SendMessageRequest):
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="El mensaje no puede estar vacío")

    channel_idx = req.channel_index if req.channel_index is not None else 0
    return await _dispatch_base_message(req.text.strip(), req.destination_id, channel_index=channel_idx)


@app.get("/api/alerts")
async def get_alerts():
    return database.get_active_alerts()


@app.post("/api/alerts/ack_all")
async def acknowledge_all_alerts():
    affected_nodes = database.acknowledge_all_alerts()
    await ws_manager.broadcast({
        "type": "alert_ack_all",
        "data": {},
    })
    nodes = {n["node_num"]: n for n in database.get_all_nodes()}
    for n_num in affected_nodes:
        if n_num in nodes:
            await ws_manager.broadcast({
                "type": "node_update",
                "data": nodes[n_num],
            })
    return {"status": "ok", "acknowledged": len(affected_nodes)}


@app.get("/api/radio/packets")
async def get_radio_packets():
    status = radio.get_status()
    return {
        "packets": list(radio.rf_history),
        "rx_count": status.get("rx_count", 0),
        "tx_count": status.get("tx_count", 0),
        "last_snr": status.get("last_snr", 0.0),
        "last_rssi": status.get("last_rssi", 0),
        "is_connected": status.get("is_connected", True),
    }


@app.post("/api/alerts/{alert_id}/ack")
async def acknowledge_alert(alert_id: int):
    node_num = database.acknowledge_alert(alert_id)
    await ws_manager.broadcast({
        "type": "alert_ack",
        "data": {"alert_id": alert_id},
    })
    if node_num is not None:
        nodes = {n["node_num"]: n for n in database.get_all_nodes()}
        if node_num in nodes:
            await ws_manager.broadcast({
                "type": "node_update",
                "data": nodes[node_num],
            })
    return {"status": "ok", "alert_id": alert_id}


@app.post("/api/demo/simulate-alert")
async def simulate_incoming_alert():
    """Inyecta una alerta SOS ficticia en tiempo real desde un nodo móvil en terreno."""
    return radio.simulate_incoming_alert()


# Manejador de teselas de mapa con caché local permanente
async def handle_tile_fetch(layer: str, z: int, x: int, y: int):
    layer_norm = layer.lower()
    is_sat = layer_norm in ("sat", "satellite")
    folder = "sat" if is_sat else "street"

    tile_jpg = os.path.join(TILES_CACHE_DIR, folder, f"{z}/{x}/{y}.jpg")
    tile_png = os.path.join(TILES_CACHE_DIR, folder, f"{z}/{x}/{y}.png")

    if os.path.exists(tile_jpg):
        return FileResponse(tile_jpg, media_type="image/jpeg")
    if os.path.exists(tile_png):
        return FileResponse(tile_png, media_type="image/png")

    def _download_tile():
        try:
            os.makedirs(os.path.join(TILES_CACHE_DIR, folder, str(z), str(x)), exist_ok=True)
            if is_sat:
                url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            else:
                url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"

            headers = {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
            }
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=1.5) as response:
                if response.status == 200:
                    content = response.read()
                    if len(content) > 500 and not content.startswith(b"<!DOCTYPE"):
                        with open(tile_jpg, "wb") as f:
                            f.write(content)
                        return content
        except Exception:
            return None
        return None

    remote_content = await asyncio.to_thread(_download_tile)
    if remote_content:
        return Response(content=remote_content, media_type="image/jpeg")

    svg_grid = f"""<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
        <rect width="256" height="256" fill="#0B132B"/>
        <line x1="0" y1="0" x2="256" y2="0" stroke="#1E293B" stroke-width="1"/>
        <line x1="0" y1="0" x2="0" y2="256" stroke="#1E293B" stroke-width="1"/>
        <line x1="128" y1="120" x2="128" y2="136" stroke="#2563EB" stroke-width="1.5" opacity="0.4"/>
        <line x1="120" y1="128" x2="136" y2="128" stroke="#2563EB" stroke-width="1.5" opacity="0.4"/>
        <circle cx="128" cy="128" r="8" fill="none" stroke="#2563EB" stroke-width="0.8" opacity="0.25"/>
        <text x="10" y="24" fill="#334155" font-family="monospace" font-size="10" font-weight="bold">Z{z} X{x} Y{y}</text>
    </svg>"""
    return Response(content=svg_grid, media_type="image/svg+xml")


@app.get("/api/tiles/{z}/{x}/{y}.png")
@app.get("/api/tiles/{z}/{x}/{y}.jpg")
async def get_map_tile_default(z: int, x: int, y: int):
    return await handle_tile_fetch("street", z, x, y)


@app.get("/api/tiles/{layer}/{z}/{x}/{y}.png")
@app.get("/api/tiles/{layer}/{z}/{x}/{y}.jpg")
async def get_map_tile_layer(layer: str, z: int, x: int, y: int):
    return await handle_tile_fetch(layer, z, x, y)


# WebSocket para transmisión en tiempo real
@app.websocket("/ws")
@app.websocket("/ws/live")
async def websocket_endpoint(websocket: WebSocket):
    await ws_manager.connect(websocket)
    try:
        nodes = database.get_all_nodes()
        messages = database.get_recent_messages(50)
        alerts = database.get_active_alerts()

        await websocket.send_text(json.dumps({
            "type": "init",
            "data": {
                "radio": radio.get_status(),
                "nodes": nodes,
                "messages": messages,
                "alerts": alerts,
                "rf_history": list(radio.rf_history),
                "timestamp": int(time.time()),
            },
        }))

        while True:
            data = await websocket.receive_text()
            try:
                cmd = json.loads(data)
                action = cmd.get("action")
                if action == "ping":
                    await websocket.send_text(json.dumps({"type": "pong", "timestamp": int(time.time())}))
                elif action == "send_message":
                    text = cmd.get("text", "").strip()
                    dest = cmd.get("to", None)
                    channel_idx = cmd.get("channel_index", 0)
                    if text:
                        await _dispatch_base_message(text, dest, channel_index=channel_idx)
                elif action == "simulate_alert":
                    radio.simulate_incoming_alert()
            except Exception as e:
                logger.error(f"Error procesando comando de websocket: {e}")
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception as e:
        logger.error(f"Error en websocket_endpoint: {e}")
        ws_manager.disconnect(websocket)


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", "8000"))
    uvicorn.run("backend.main:app", host="0.0.0.0", port=port)

import os
import threading
import time
from typing import Any, Dict, List, Optional

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.environ.get("ALERTAMESH_DB_PATH", os.path.join(BASE_DIR, "data", "alertamesh.db"))

_lock = threading.RLock()
_nodes: Dict[int, Dict[str, Any]] = {}
_messages: List[Dict[str, Any]] = []
_alerts: List[Dict[str, Any]] = []
_position_history: Dict[int, List[Dict[str, Any]]] = {}
_next_msg_id = 1
_next_alert_id = 1


def init_db(db_path: str = DB_PATH):
    """Inicializa el almacén en memoria del simulador LoRa Mesh."""
    with _lock:
        # El modo demo opera 100% en memoria para arrancar limpio en cualquier entorno cloud.
        return True


def reset_store():
    """Reinicia el estado en memoria (útil para pruebas o re-seed)."""
    global _next_msg_id, _next_alert_id
    with _lock:
        _nodes.clear()
        _messages.clear()
        _alerts.clear()
        _position_history.clear()
        _next_msg_id = 1
        _next_alert_id = 1


def upsert_node(
    node_num: int,
    node_id: str,
    long_name: Optional[str] = None,
    short_name: Optional[str] = None,
    hw_model: Optional[str] = None,
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
    altitude: Optional[int] = None,
    battery_level: Optional[int] = None,
    voltage: Optional[float] = None,
    snr: Optional[float] = None,
    rssi: Optional[int] = None,
    role: Optional[str] = None,
    is_emergency: Optional[bool] = None,
    last_heard: Optional[int] = None,
    db_path: str = DB_PATH,
) -> Dict[str, Any]:
    now = last_heard if last_heard is not None else int(time.time())
    with _lock:
        existing = _nodes.get(node_num)
        if existing:
            if long_name and long_name.strip():
                existing["long_name"] = long_name
            if short_name and short_name.strip():
                existing["short_name"] = short_name
            if hw_model:
                existing["hw_model"] = hw_model
            if role:
                existing["role"] = role
            if latitude is not None:
                existing["latitude"] = latitude
            if longitude is not None:
                existing["longitude"] = longitude
            if altitude is not None:
                existing["altitude"] = altitude
            if battery_level is not None:
                existing["battery_level"] = battery_level
            if voltage is not None:
                existing["voltage"] = voltage
            if snr is not None:
                existing["snr"] = snr
            if rssi is not None:
                existing["rssi"] = rssi
            if is_emergency is not None:
                existing["is_emergency"] = bool(is_emergency)
            existing["last_heard"] = now
            existing["is_online"] = True
            node_record = dict(existing)
        else:
            node_record = {
                "node_num": node_num,
                "node_id": node_id,
                "long_name": long_name or f"Nodo {node_id}",
                "short_name": short_name or node_id[-4:],
                "hw_model": hw_model or "D5L Heltec ESP32 V3",
                "role": role or "field",
                "latitude": latitude,
                "longitude": longitude,
                "altitude": altitude,
                "battery_level": battery_level,
                "voltage": voltage,
                "snr": snr,
                "rssi": rssi,
                "last_heard": now,
                "is_online": True,
                "is_emergency": bool(is_emergency) if is_emergency is not None else False,
            }
            _nodes[node_num] = node_record

        if latitude is not None and longitude is not None and latitude != 0 and longitude != 0:
            hist = _position_history.setdefault(node_num, [])
            hist.append({
                "latitude": latitude,
                "longitude": longitude,
                "altitude": altitude,
                "timestamp": now,
            })
            if len(hist) > 100:
                del hist[0 : len(hist) - 100]

        return dict(_nodes[node_num])


def set_node_emergency(node_num: int, is_emergency: bool) -> Optional[Dict[str, Any]]:
    with _lock:
        node = _nodes.get(node_num)
        if not node:
            return None
        node["is_emergency"] = bool(is_emergency)
        node["last_heard"] = int(time.time())
        node["is_online"] = True
        return dict(node)


def save_message(
    from_num: int,
    to_num: int,
    sender_name: str,
    text: str,
    packet_id: Optional[int] = None,
    is_emergency: bool = False,
    hop_limit: int = 3,
    hops: Optional[int] = None,
    rx_snr: Optional[float] = None,
    rx_rssi: Optional[int] = None,
    is_local_send: bool = False,
    ack_received: bool = False,
    ack_by: Optional[str] = None,
    route_path: Optional[str] = None,
    timestamp: Optional[int] = None,
    create_alert: Optional[bool] = None,
    alert_acknowledged: bool = False,
    db_path: str = DB_PATH,
) -> int:
    global _next_msg_id, _next_alert_id
    now = timestamp if timestamp is not None else int(time.time())

    with _lock:
        msg_id = _next_msg_id
        _next_msg_id += 1

        node = _nodes.get(from_num)
        from_id = node["node_id"] if node else (f"!{from_num:08x}" if from_num else "!00000000")

        should_alert = create_alert if create_alert is not None else (bool(is_emergency) and not is_local_send)

        msg = {
            "id": msg_id,
            "packet_id": packet_id or (104800 + msg_id),
            "from_num": from_num,
            "from_id": from_id,
            "to_num": to_num,
            "sender_name": sender_name,
            "text": text,
            "timestamp": now,
            "is_emergency": 1 if is_emergency else 0,
            "hop_limit": hop_limit,
            "hops": hops if hops is not None else max(0, 3 - hop_limit),
            "rx_snr": rx_snr,
            "rx_rssi": rx_rssi,
            "is_local_send": bool(is_local_send),
            "ack_received": bool(ack_received),
            "ack_by": ack_by,
            "route_path": route_path,
        }
        _messages.append(msg)
        if len(_messages) > 200:
            del _messages[0 : len(_messages) - 200]

        if should_alert:
            lat = node["latitude"] if node else None
            lon = node["longitude"] if node else None
            alert_id = _next_alert_id
            _next_alert_id += 1
            _alerts.append({
                "id": alert_id,
                "node_num": from_num,
                "from_id": from_id,
                "sender_name": sender_name,
                "alert_type": "SOS",
                "message": text,
                "latitude": lat,
                "longitude": lon,
                "timestamp": now,
                "acknowledged": 1 if alert_acknowledged else 0,
            })
            if not alert_acknowledged and node:
                node["is_emergency"] = True

        return msg_id


def get_message_by_id(msg_id: int) -> Optional[Dict[str, Any]]:
    with _lock:
        for m in _messages:
            if m["id"] == msg_id:
                return dict(m)
        return None


def mark_message_acked(msg_id: int, ack_by: str = "R01 - Repetidor Cerro Maule", hops: int = 1) -> Optional[Dict[str, Any]]:
    with _lock:
        for m in _messages:
            if m["id"] == msg_id:
                m["ack_received"] = True
                m["ack_by"] = ack_by
                if m.get("hops") is None:
                    m["hops"] = hops
                return dict(m)
        return None


def get_all_nodes(db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    now = int(time.time())
    with _lock:
        active_sos_nums = {a["node_num"] for a in _alerts if not a["acknowledged"]}
        result = []
        for n in sorted(_nodes.values(), key=lambda x: x.get("last_heard") or 0, reverse=True):
            d = dict(n)
            d["is_online"] = bool(now - (d.get("last_heard") or 0) < 900)
            d["is_emergency"] = bool(d.get("is_emergency") or d["node_num"] in active_sos_nums)
            result.append(d)
        return result


def get_recent_messages(limit: int = 50, since_id: int = 0, db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    with _lock:
        if since_id > 0:
            filtered = [dict(m) for m in _messages if m["id"] > since_id]
            return filtered[-limit:]
        return [dict(m) for m in _messages[-limit:]]


def clear_all_messages(db_path: str = DB_PATH) -> bool:
    with _lock:
        _messages.clear()
        return True


def get_node_path(node_num: int, limit: int = 100, db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    with _lock:
        return [dict(p) for p in _position_history.get(node_num, [])[-limit:]]


def get_active_alerts(db_path: str = DB_PATH) -> List[Dict[str, Any]]:
    with _lock:
        active = [dict(a) for a in _alerts if not a["acknowledged"]]
        active.sort(key=lambda x: x["timestamp"], reverse=True)
        return active


def acknowledge_alert(alert_id: int, db_path: str = DB_PATH) -> Optional[int]:
    with _lock:
        node_num = None
        for a in _alerts:
            if a["id"] == alert_id:
                a["acknowledged"] = 1
                node_num = a["node_num"]
                break
        if node_num is not None:
            still_active = any(not a["acknowledged"] and a["node_num"] == node_num for a in _alerts)
            if not still_active and node_num in _nodes:
                _nodes[node_num]["is_emergency"] = False
        return node_num


def acknowledge_all_alerts(db_path: str = DB_PATH) -> List[int]:
    with _lock:
        affected: List[int] = []
        for a in _alerts:
            if not a["acknowledged"]:
                a["acknowledged"] = 1
                n_num = a["node_num"]
                if n_num in _nodes:
                    _nodes[n_num]["is_emergency"] = False
                if n_num not in affected:
                    affected.append(n_num)
        return affected

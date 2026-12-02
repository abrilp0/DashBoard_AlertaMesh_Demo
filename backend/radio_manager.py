import logging
import random
import threading
import time
from typing import Any, Callable, Dict, List, Optional

from . import database

logger = logging.getLogger("alertamesh.radio")
logging.basicConfig(level=logging.INFO)


DEMO_TOPOLOGY: List[Dict[str, Any]] = [
    {
        "node_num": 0x10100001,
        "node_id": "!10100001",
        "long_name": "I01 - Base Central",
        "short_name": "I01",
        "hw_model": "WisBlock RAK4630 · Base C2",
        "role": "base",
        "latitude": -35.4264,
        "longitude": -71.6554,
        "altitude": 105,
        "battery_level": 100,
        "voltage": 5.02,
        "snr": 11.5,
        "rssi": -48,
    },
    {
        "node_num": 0x20100001,
        "node_id": "!20100001",
        "long_name": "R01 - Repetidor Cerro Maule",
        "short_name": "R01",
        "hw_model": "D5L Heltec ESP32 V3",
        "role": "repeater",
        "latitude": -35.4785,
        "longitude": -71.7120,
        "altitude": 410,
        "battery_level": 84,
        "voltage": 3.78,
        "snr": 7.5,
        "rssi": -74,
    },
    {
        "node_num": 0x20100002,
        "node_id": "!20100002",
        "long_name": "R02 - Repetidor San Clemente",
        "short_name": "R02",
        "hw_model": "D5L Heltec ESP32 V3",
        "role": "repeater",
        "latitude": -35.5360,
        "longitude": -71.4870,
        "altitude": 365,
        "battery_level": 79,
        "voltage": 3.74,
        "snr": 5.2,
        "rssi": -81,
    },
    {
        "node_num": 0x20100003,
        "node_id": "!20100003",
        "long_name": "R03 - Repetidor Precordillera",
        "short_name": "R03",
        "hw_model": "D5L Heltec ESP32 V3",
        "role": "repeater",
        "latitude": -35.7240,
        "longitude": -71.5680,
        "altitude": 520,
        "battery_level": 72,
        "voltage": 3.69,
        "snr": 3.8,
        "rssi": -88,
    },
    {
        "node_num": 0x30100001,
        "node_id": "!30100001",
        "long_name": "C01 - Unidad Terreno Norte",
        "short_name": "C01",
        "hw_model": "App Móvil LoRa",
        "role": "mobile",
        "latitude": -35.5120,
        "longitude": -71.5610,
        "altitude": 182,
        "battery_level": 86,
        "voltage": 4.05,
        "snr": 4.5,
        "rssi": -83,
    },
    {
        "node_num": 0x30100002,
        "node_id": "!30100002",
        "long_name": "C02 - Patrulla Rural Sur",
        "short_name": "C02",
        "hw_model": "App Móvil LoRa",
        "role": "mobile",
        "latitude": -35.7860,
        "longitude": -71.5940,
        "altitude": 165,
        "battery_level": 64,
        "voltage": 3.85,
        "snr": 1.8,
        "rssi": -92,
    },
]

DEMO_ALERT_SCENARIOS: List[Dict[str, Any]] = [
    {
        "node_num": 0x30100001,
        "text": "ALERTA SOS — Extravío en sendero rural sector Corinto / San Clemente. Batería baja, solicito apoyo.",
        "hops": 2,
        "route_path": "C01 → R02 → R01 → I01",
        "rx_rssi": -86,
        "rx_snr": 3.4,
    },
    {
        "node_num": 0x30100002,
        "text": "ALERTA SOS — Camino cortado por deslizamiento en precordillera Linares / Yerbas Buenas. Requiere asistencia.",
        "hops": 3,
        "route_path": "C02 → R03 → R02 → R01 → I01",
        "rx_rssi": -91,
        "rx_snr": 1.9,
    },
]


class RadioManager:
    """Simulador de Red LoRa Mesh en memoria (Modo Demo sin hardware físico)."""

    def __init__(self, port: Optional[str] = None, on_packet_callback: Optional[Callable[[Dict[str, Any]], None]] = None):
        self.port = "SIMULADOR-MESH-CLOUD"
        self.on_packet_callback = on_packet_callback
        self.running = False
        self.thread: Optional[threading.Thread] = None
        self.is_connected = True
        self.my_node_num = 0x10100001
        self.my_node_id = "!10100001"
        self._packet_seq = 104804
        self._alert_cursor = 0
        self._lock = threading.Lock()
        self.rf_history: List[Dict[str, Any]] = []
        self.rx_count = 0
        self.tx_count = 0
        self.last_snr = 7.5
        self.last_rssi = -74

    def start(self):
        if self.running:
            return
        self._seed_demo_state()
        self.running = True
        self.is_connected = True
        self.thread = threading.Thread(target=self._telemetry_loop, daemon=True)
        self.thread.start()
        logger.info("Simulador LoRa Mesh en memoria iniciado (I01 - Base Central).")

    def stop(self):
        self.running = False
        logger.info("Simulador LoRa Mesh detenido.")

    def _next_packet_id(self) -> int:
        with self._lock:
            self._packet_seq += 1
            return self._packet_seq

    def _seed_demo_state(self):
        database.reset_store()
        now = int(time.time())

        # Precargar los 6 nodos de la topología Región del Maule
        stagger = [1, 4, 7, 11, 14, 19]
        for idx, spec in enumerate(DEMO_TOPOLOGY):
            database.upsert_node(
                node_num=spec["node_num"],
                node_id=spec["node_id"],
                long_name=spec["long_name"],
                short_name=spec["short_name"],
                hw_model=spec["hw_model"],
                role=spec["role"],
                latitude=spec["latitude"],
                longitude=spec["longitude"],
                altitude=spec["altitude"],
                battery_level=spec["battery_level"],
                voltage=spec["voltage"],
                snr=spec["snr"],
                rssi=spec["rssi"],
                is_emergency=False,
                last_heard=now - stagger[idx],
            )

        # Historial inicial realista en la consola de radio (4 mensajes con IDs únicos, hora, saltos y señal)
        database.save_message(
            from_num=0x10100001,
            to_num=0xFFFFFFFF,
            sender_name="I01 - Base Central",
            text="BASE OK — Puesto de mando operativo. Malla Maule estable con repetidores R01, R02 y R03.",
            packet_id=104801,
            is_emergency=False,
            hop_limit=3,
            hops=0,
            rx_snr=11.5,
            rx_rssi=-48,
            is_local_send=True,
            ack_received=True,
            ack_by="Malla R01–R03",
            route_path="I01 → Broadcast",
            timestamp=now - 1380,
            create_alert=False,
        )

        database.save_message(
            from_num=0x30100001,
            to_num=0x10100001,
            sender_name="C01 - Unidad Terreno Norte",
            text="SITREP — Patrulla en sector rural San Clemente sin novedad. Enlace solar vía R02 estable (86% bat).",
            packet_id=104802,
            is_emergency=False,
            hop_limit=2,
            hops=1,
            rx_snr=4.5,
            rx_rssi=-83,
            is_local_send=False,
            route_path="C01 → R02 → I01",
            timestamp=now - 960,
            create_alert=False,
        )

        database.save_message(
            from_num=0x30100002,
            to_num=0x10100001,
            sender_name="C02 - Patrulla Rural Sur",
            text="ALERTA SOS (Atendida) — Vehículo empantanado en camino rural Yerbas Buenas km 14, sin lesionados.",
            packet_id=104803,
            is_emergency=True,
            hop_limit=1,
            hops=2,
            rx_snr=1.8,
            rx_rssi=-92,
            is_local_send=False,
            route_path="C02 → R03 → R01 → I01",
            timestamp=now - 540,
            create_alert=True,
            alert_acknowledged=True,
        )

        database.save_message(
            from_num=0x10100001,
            to_num=0x30100002,
            sender_name="I01 - Base Central",
            text="Base confirma recepción SOS de C02. Apoyo logístico despachado desde Linares.",
            packet_id=104804,
            is_emergency=False,
            hop_limit=2,
            hops=2,
            rx_snr=7.5,
            rx_rssi=-74,
            is_local_send=True,
            ack_received=True,
            ack_by="C02 (vía R03)",
            route_path="I01 → R01 → R03 → C02",
            timestamp=now - 480,
            create_alert=False,
        )

        # Historial RF inicial para Consola de Radio (RF Live)
        self.rf_history.clear()
        self.rx_count = 0
        self.tx_count = 0
        self._record_rf_packet(
            direction="TX",
            portnum="TEXT_MESSAGE_APP",
            from_id="!10100001",
            sender_name="I01 - Base Central",
            to_num=0xFFFFFFFF,
            snr=11.5,
            rssi=-48,
            hop_limit=3,
            detail="BASE OK — Malla Maule operativa (R01–R03)",
            timestamp=now - 1380,
            emit=False,
        )
        self._record_rf_packet(
            direction="RX",
            portnum="TELEMETRY_APP",
            from_id="!20100001",
            sender_name="R01 - Repetidor Cerro Maule",
            to_num=0xFFFFFFFF,
            snr=7.5,
            rssi=-74,
            hop_limit=0,
            detail="Solar 84% · 3.78V · D5L Heltec ESP32 V3",
            timestamp=now - 1100,
            emit=False,
        )
        self._record_rf_packet(
            direction="RX",
            portnum="TEXT_MESSAGE_APP",
            from_id="!30100001",
            sender_name="C01 - Unidad Terreno Norte",
            to_num=0x10100001,
            snr=4.5,
            rssi=-83,
            hop_limit=1,
            detail="SITREP sector rural San Clemente (C01 → R02 → I01)",
            timestamp=now - 960,
            emit=False,
        )
        self._record_rf_packet(
            direction="RX",
            portnum="POSITION_APP",
            from_id="!20100002",
            sender_name="R02 - Repetidor San Clemente",
            to_num=0xFFFFFFFF,
            snr=5.2,
            rssi=-81,
            hop_limit=0,
            detail="Lat -35.53600, Lon -71.48700, Alt 365m",
            timestamp=now - 720,
            emit=False,
        )
        self._record_rf_packet(
            direction="RX",
            portnum="TEXT_MESSAGE_APP",
            from_id="!30100002",
            sender_name="C02 - Patrulla Rural Sur",
            to_num=0x10100001,
            snr=1.8,
            rssi=-92,
            hop_limit=2,
            detail="SOS atendido · Ruta C02 → R03 → R01 → I01",
            timestamp=now - 540,
            emit=False,
        )

    def _record_rf_packet(
        self,
        direction: str,
        portnum: str,
        from_id: str,
        sender_name: str,
        to_num: Any = 0xFFFFFFFF,
        snr: Optional[float] = None,
        rssi: Optional[int] = None,
        hop_limit: int = 0,
        detail: str = "",
        timestamp: Optional[int] = None,
        emit: bool = True,
    ):
        pkt = {
            "timestamp": timestamp if timestamp is not None else int(time.time()),
            "direction": direction,
            "portnum": portnum,
            "from_id": from_id,
            "sender_name": sender_name,
            "to_num": to_num,
            "snr": snr,
            "rssi": rssi,
            "hop_limit": hop_limit,
            "detail": detail,
        }
        with self._lock:
            if direction == "TX":
                self.tx_count += 1
            else:
                self.rx_count += 1
            if snr is not None:
                self.last_snr = snr
            if rssi is not None:
                self.last_rssi = rssi
            self.rf_history.append(pkt)
            if len(self.rf_history) > 150:
                del self.rf_history[0 : len(self.rf_history) - 150]

        if emit and self.on_packet_callback:
            self.on_packet_callback({"type": "rf_packet", "data": pkt})

    def _telemetry_loop(self):
        """Actualiza levemente RSSI, SNR, voltaje solar y última conexión cada 16–22 segundos."""
        while self.running:
            sleep_s = random.randint(16, 22)
            for _ in range(sleep_s):
                if not self.running:
                    return
                time.sleep(1)

            try:
                nodes = database.get_all_nodes()
                if not nodes:
                    continue
                # Actualizar un subconjunto de nodos en cada ciclo para simular tráfico orgánico de telemetría
                sample_size = min(3, len(nodes))
                chosen = random.sample(nodes, sample_size)
                for n in chosen:
                    if n["node_num"] == self.my_node_num:
                        new_rssi = max(-54, min(-44, (n.get("rssi") or -48) + random.choice([-1, 0, 1])))
                        new_snr = round(max(10.0, min(12.5, (n.get("snr") or 11.5) + random.uniform(-0.3, 0.3))), 1)
                        new_volt = n.get("voltage") or 5.02
                        new_batt = n.get("battery_level") or 100
                    else:
                        base_rssi = n.get("rssi") if n.get("rssi") is not None else -82
                        base_snr = n.get("snr") if n.get("snr") is not None else 4.0
                        new_rssi = max(-102, min(-66, base_rssi + random.randint(-2, 2)))
                        new_snr = round(max(-2.5, min(10.5, base_snr + random.uniform(-0.6, 0.6))), 1)
                        base_volt = n.get("voltage") if n.get("voltage") is not None else 3.74
                        if n.get("role") == "repeater":
                            new_volt = round(max(3.62, min(3.86, base_volt + random.uniform(-0.02, 0.02))), 2)
                        else:
                            new_volt = round(max(3.55, min(4.15, base_volt + random.uniform(-0.01, 0.01))), 2)
                        new_batt = n.get("battery_level")

                    updated = database.upsert_node(
                        node_num=n["node_num"],
                        node_id=n["node_id"],
                        rssi=new_rssi,
                        snr=new_snr,
                        voltage=new_volt,
                        battery_level=new_batt,
                    )
                    if self.on_packet_callback:
                        self.on_packet_callback({"type": "node_update", "data": updated})
                    self._record_rf_packet(
                        direction="RX",
                        portnum="TELEMETRY_APP",
                        from_id=n["node_id"],
                        sender_name=n["long_name"],
                        to_num=0xFFFFFFFF,
                        snr=new_snr,
                        rssi=new_rssi,
                        hop_limit=1 if n.get("role") != "base" else 0,
                        detail=f"Bat {new_batt}% · {new_volt:.2f}V · {n.get('hw_model', 'LoRa')}",
                    )
            except Exception as e:
                logger.warning(f"Error en ciclo de telemetría simulada: {e}")

    def send_text(self, text: str, destination_id: Optional[str] = None, channel_index: int = 0) -> Dict[str, Any]:
        dest = destination_id if (destination_id and destination_id != "*") else "^all"
        packet_id = self._next_packet_id()

        # Simular métricas de transmisión LoRa desde I01 - Base Central
        if dest == "^all":
            hops = 1
            rx_rssi = -74
            rx_snr = 7.5
            ack_by = "R01 · Malla Maule"
        else:
            hops = 1 if dest in ("!20100001", "!20100002", "!30100001") else 2
            rx_rssi = -78 if hops == 1 else -87
            rx_snr = 6.2 if hops == 1 else 3.1
            target_short = self._resolve_short_name(dest)
            ack_by = f"{target_short} ({hops} {'salto' if hops == 1 else 'saltos'})"

        logger.info(f"[DEMO TX] Packet #{packet_id} -> '{dest}' (CH {channel_index}): {text}")
        self._record_rf_packet(
            direction="TX",
            portnum="TEXT_MESSAGE_APP",
            from_id=self.my_node_id,
            sender_name="I01 - Base Central",
            to_num=0xFFFFFFFF if dest == "^all" else dest,
            snr=rx_snr,
            rssi=rx_rssi,
            hop_limit=hops,
            detail=f"#{packet_id} · {text}",
        )
        return {
            "ok": True,
            "packet_id": packet_id,
            "hops": hops,
            "rx_rssi": rx_rssi,
            "rx_snr": rx_snr,
            "ack_by": ack_by,
        }

    def _resolve_short_name(self, destination_id: str) -> str:
        for n in database.get_all_nodes():
            if n.get("node_id") == destination_id:
                return n.get("short_name") or destination_id
        return destination_id

    def schedule_ack(self, msg_id: int, packet_id: int, ack_by: str, hops: int = 1, delay_seconds: float = 1.4):
        def _deliver_ack():
            if not self.running:
                return
            updated_msg = database.mark_message_acked(msg_id, ack_by=ack_by, hops=hops)
            if updated_msg and self.on_packet_callback:
                self.on_packet_callback({
                    "type": "message_ack",
                    "data": {
                        "id": msg_id,
                        "packet_id": packet_id,
                        "status": "ack",
                        "ack_by": ack_by,
                        "hops": hops,
                        "timestamp": int(time.time()),
                    },
                })
                self._record_rf_packet(
                    direction="RX",
                    portnum="ROUTING_APP",
                    from_id="!20100001",
                    sender_name=ack_by,
                    to_num=self.my_node_num,
                    snr=7.2,
                    rssi=-75,
                    hop_limit=hops,
                    detail=f"ACK recibido para paquete #{packet_id}",
                )
                logger.info(f"[DEMO ACK] Packet #{packet_id} confirmado por {ack_by}")

        timer = threading.Timer(delay_seconds, _deliver_ack)
        timer.daemon = True
        timer.start()

    def simulate_incoming_alert(self) -> Dict[str, Any]:
        """Inyecta una solicitud de auxilio ficticia desde uno de los nodos móviles con saltos por repetidores."""
        with self._lock:
            scenario = DEMO_ALERT_SCENARIOS[self._alert_cursor % len(DEMO_ALERT_SCENARIOS)]
            self._alert_cursor += 1

        node_num = scenario["node_num"]
        nodes = {n["node_num"]: n for n in database.get_all_nodes()}
        node = nodes.get(node_num)
        if not node:
            raise RuntimeError("Nodo móvil no encontrado en la topología demo.")

        packet_id = self._next_packet_id()
        now = int(time.time())

        # Actualizar estado de emergencia y telemetría fresca del nodo emisor
        updated_node = database.upsert_node(
            node_num=node_num,
            node_id=node["node_id"],
            rssi=scenario["rx_rssi"],
            snr=scenario["rx_snr"],
            is_emergency=True,
            last_heard=now,
        )

        # Registrar mensaje SOS y alerta activa en el almacén en memoria
        msg_id = database.save_message(
            from_num=node_num,
            to_num=self.my_node_num,
            sender_name=node["long_name"],
            text=scenario["text"],
            packet_id=packet_id,
            is_emergency=True,
            hop_limit=max(0, 3 - scenario["hops"]),
            hops=scenario["hops"],
            rx_snr=scenario["rx_snr"],
            rx_rssi=scenario["rx_rssi"],
            is_local_send=False,
            route_path=scenario["route_path"],
            timestamp=now,
            create_alert=True,
            alert_acknowledged=False,
        )

        alerts = database.get_active_alerts()
        latest_alert_id = alerts[0]["id"] if alerts else msg_id

        if self.on_packet_callback:
            self.on_packet_callback({"type": "node_update", "data": updated_node})
            self._record_rf_packet(
                direction="RX",
                portnum="TEXT_MESSAGE_APP",
                from_id=node["node_id"],
                sender_name=node["long_name"],
                to_num=self.my_node_num,
                snr=scenario["rx_snr"],
                rssi=scenario["rx_rssi"],
                hop_limit=scenario["hops"],
                detail=f"🚨 #{packet_id} · Ruta: {scenario['route_path']} · {scenario['text']}",
                timestamp=now,
            )
            self.on_packet_callback({
                "type": "message",
                "data": {
                    "id": msg_id,
                    "alert_id": latest_alert_id,
                    "packet_id": packet_id,
                    "from_num": node_num,
                    "to_num": self.my_node_num,
                    "from_id": node["node_id"],
                    "sender_name": node["long_name"],
                    "text": scenario["text"],
                    "timestamp": now,
                    "is_emergency": True,
                    "is_local_send": False,
                    "hops": scenario["hops"],
                    "route_path": scenario["route_path"],
                    "rx_snr": scenario["rx_snr"],
                    "rx_rssi": scenario["rx_rssi"],
                },
            })

        logger.warning(f"[DEMO SOS] Alerta entrante #{packet_id} desde {node['long_name']} ({scenario['route_path']})")
        return {
            "status": "ok",
            "alert_id": latest_alert_id,
            "message_id": msg_id,
            "packet_id": packet_id,
            "from_id": node["node_id"],
            "sender_name": node["long_name"],
            "route_path": scenario["route_path"],
            "hops": scenario["hops"],
        }

    def get_status(self) -> Dict[str, Any]:
        return {
            "is_connected": self.is_connected,
            "demo_mode": True,
            "mode": "DEMO_SIMULATOR",
            "port": self.port,
            "my_node_num": self.my_node_num,
            "my_node_id": self.my_node_id,
            "rx_count": self.rx_count,
            "tx_count": self.tx_count,
            "last_snr": self.last_snr,
            "last_rssi": self.last_rssi,
        }

#!/usr/bin/env python3
"""
ALERTA MESH — Pre-descarga de Cartografía Táctica Offline
Descarga y almacena en caché local las teselas de ESRI Street y Satélite
para operación 100% autónoma en terreno sin conexión a Internet.
"""

import math
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

def deg2num(lat_deg, lon_deg, zoom):
    lat_rad = math.radians(lat_deg)
    n = 2.0 ** zoom
    xtile = int((lon_deg + 180.0) / 360.0 * n)
    ytile = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return (xtile, ytile)

def download_tile(layer, z, x, y, base_dir):
    is_sat = layer == "sat"
    folder = "sat" if is_sat else "street"
    endpoint = "World_Imagery" if is_sat else "World_Street_Map"
    
    tile_path = os.path.join(base_dir, folder, str(z), str(x), f"{y}.jpg")
    if os.path.exists(tile_path) and os.path.getsize(tile_path) > 1000:
        return 0 # Ya existe

    os.makedirs(os.path.dirname(tile_path), exist_ok=True)
    url = f"https://server.arcgisonline.com/ArcGIS/rest/services/{endpoint}/MapServer/tile/{z}/{y}/{x}"
    
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
    }

    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            if resp.status == 200:
                content = resp.read()
                if len(content) > 500 and not content.startswith(b"<!DOCTYPE"):
                    with open(tile_path, "wb") as f:
                        f.write(content)
                    return 1
    except Exception:
        pass
    return 0

def precache_all(base_dir):
    configs = [
        # 1. Escala Regional (Chile Central: Zooms 6 a 9)
        (6, 9, -36.5, -34.5, -72.5, -70.5),
        # 2. Escala Provincial (Maule / Talca / Linares: Zooms 10 a 13)
        (10, 13, -35.7, -35.1, -72.0, -71.2),
        # 3. Escala Táctica Operativa Urbana (Talca y Cobertura LoRa: Zooms 14 a 16)
        (14, 16, -35.48, -35.37, -71.72, -71.56)
    ]

    tasks = []
    for layer in ["street", "sat"]:
        for z_min, z_max, min_lat, max_lat, min_lon, max_lon in configs:
            for z in range(z_min, z_max + 1):
                x1, y1 = deg2num(max_lat, min_lon, z)
                x2, y2 = deg2num(min_lat, max_lon, z)
                
                min_x, max_x = min(x1, x2), max(x1, x2)
                min_y, max_y = min(y1, y2), max(y1, y2)
                
                for x in range(min_x, max_x + 1):
                    for y in range(min_y, max_y + 1):
                        tasks.append((layer, z, x, y))

    total = len(tasks)
    print(f"[*] Iniciando pre-descarga de {total} teselas cartográficas (Street + Sat)...")
    print(f"[*] Destino: {base_dir}")

    downloaded = 0
    start_time = time.time()

    with ThreadPoolExecutor(max_workers=10) as executor:
        futures = {executor.submit(download_tile, layer, z, x, y, base_dir): (layer, z, x, y) for layer, z, x, y in tasks}
        
        done_count = 0
        for future in as_completed(futures):
            res = future.result()
            downloaded += res
            done_count += 1
            if done_count % 150 == 0 or done_count == total:
                pct = (done_count / total) * 100
                sys.stdout.write(f"\r[+] Progreso: {done_count}/{total} ({pct:.1f}%) | Nuevas descargadas: {downloaded}")
                sys.stdout.flush()

    elapsed = time.time() - start_time
    print(f"\n[✓] ¡Completado en {elapsed:.1f}s! Total teselas nuevas descargadas: {downloaded}")

if __name__ == "__main__":
    target_dir = sys.argv[1] if len(sys.argv) > 1 else "/opt/alertamesh/data/tiles"
    precache_all(target_dir)

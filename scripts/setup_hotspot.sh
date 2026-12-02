#!/usr/bin/env bash
set -e

echo "=== Configurando Punto de Acceso Wi-Fi Alerta Mesh (wlan0) ==="

# Eliminar conexiones previas si existían
nmcli connection delete "AlertaMesh-Hotspot" 2>/dev/null || true
nmcli connection delete "Hotspot" 2>/dev/null || true

# Crear nueva conexión Hotspot
nmcli connection add type wifi ifname wlan0 con-name "AlertaMesh-Hotspot" autoconnect yes ssid "AlertaMesh-BaseCentral"

# Configurar modo AP y seguridad WPA2
nmcli connection modify "AlertaMesh-Hotspot" 802-11-wireless.mode ap
nmcli connection modify "AlertaMesh-Hotspot" 802-11-wireless.band bg
nmcli connection modify "AlertaMesh-Hotspot" wifi-sec.key-mgmt wpa-psk
nmcli connection modify "AlertaMesh-Hotspot" wifi-sec.psk "AlertaMesh2026"

# Configurar IP estática 192.168.4.1 y servidor DHCP automático
nmcli connection modify "AlertaMesh-Hotspot" ipv4.method shared ipv4.addresses 192.168.4.1/24
nmcli connection modify "AlertaMesh-Hotspot" ipv6.method disabled

# Levantar la conexión Hotspot
nmcli connection up "AlertaMesh-Hotspot"

# Asegurar que Avahi esté activo para alertamesh.local
systemctl enable avahi-daemon
systemctl restart avahi-daemon

echo "=== Hotspot Wi-Fi 'AlertaMesh-BaseCentral' activo en 192.168.4.1 ==="
ip -br a show wlan0

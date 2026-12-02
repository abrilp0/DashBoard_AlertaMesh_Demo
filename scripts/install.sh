#!/usr/bin/env bash
set -e

echo "=========================================================="
echo "  INSTALACIÓN DEL NODO MADRE Y PUESTO DE MANDO ALERTA MESH"
echo "=========================================================="

APP_DIR="/opt/alertamesh"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "1. Creando directorios en ${APP_DIR}..."
sudo mkdir -p "${APP_DIR}/data/tiles"
sudo mkdir -p "${APP_DIR}/backend"
sudo mkdir -p "${APP_DIR}/frontend/static/css"
sudo mkdir -p "${APP_DIR}/frontend/static/js"
sudo mkdir -p "${APP_DIR}/frontend/static/images"

echo "2. Copiando archivos de la aplicación..."
sudo cp -r "${SRC_DIR}/backend/"* "${APP_DIR}/backend/"
sudo cp -r "${SRC_DIR}/frontend/"* "${APP_DIR}/frontend/"
sudo chown -R pc:pc "${APP_DIR}"

echo "3. Configurando entorno virtual Python..."
if [ ! -d "${APP_DIR}/venv" ]; then
    python3 -m venv "${APP_DIR}/venv"
fi

echo "4. Instalando dependencias de Python..."
"${APP_DIR}/venv/bin/pip" install --upgrade pip
"${APP_DIR}/venv/bin/pip" install -r "${APP_DIR}/backend/requirements.txt"

echo "4b. Configurando permisos seriales (dialout) y liberando puerto LoRa..."
sudo usermod -a -G dialout pc || true
if systemctl is-active --quiet ModemManager 2>/dev/null; then
    echo "Desactivando ModemManager para evitar bloqueo de puerto /dev/ttyACM0..."
    sudo systemctl stop ModemManager || true
    sudo systemctl disable ModemManager || true
fi

echo "5. Configurando Punto de Acceso Wi-Fi Autónomo (AlertaMesh-BaseCentral)..."
sudo bash "${SRC_DIR}/scripts/setup_hotspot.sh"

echo "6. Instalando y habilitando servicio systemd..."
sudo cp "${SRC_DIR}/service/alertamesh.service" /etc/systemd/system/alertamesh.service
sudo systemctl daemon-reload
sudo systemctl enable alertamesh.service
sudo systemctl restart alertamesh.service

echo "=========================================================="
echo "  ¡INSTALACIÓN COMPLETADA! VERIFICANDO SERVICIO..."
echo "=========================================================="
sleep 3
sudo systemctl status alertamesh.service --no-pager

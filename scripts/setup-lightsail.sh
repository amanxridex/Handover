#!/usr/bin/env bash
set -euo pipefail

# Setup script for AWS Lightsail Ubuntu 24.04 LTS (2 GB RAM / 2 vCPU)
echo "[1/5] Installing Docker, Compose plugin, and Certbot..."
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl gnupg certbot ufw

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
fi

echo "[2/5] Configuring optional 2 GB emergency swap (swappiness=10)..."
if [ ! -f /swapfile ]; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-handover-swap.conf >/dev/null
  sudo sysctl -p /etc/sysctl.d/99-handover-swap.conf
fi

echo "[3/5] Configuring Ubuntu UFW firewall rules..."
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp comment 'SSH'
sudo ufw allow 80/tcp comment 'HTTP / ACME'
sudo ufw allow 443/tcp comment 'HTTPS / WSS'
sudo ufw allow 3478/udp comment 'coturn STUN/TURN UDP'
sudo ufw allow 3478/tcp comment 'coturn TURN TCP'
sudo ufw allow 5349/tcp comment 'coturn TURNS TLS'
sudo ufw allow 40000:40100/udp comment 'mediasoup RTC UDP'
sudo ufw allow 40000:40100/tcp comment 'mediasoup RTC TCP'
sudo ufw allow 49152:49351/udp comment 'coturn relay UDP'
sudo ufw --force enable

echo "[4/5] Preparing certbot webroot..."
sudo mkdir -p /var/www/certbot

echo "[5/5] Setup complete. Re-login if Docker group was just added, then issue TLS certs and run deploy-lightsail.sh."

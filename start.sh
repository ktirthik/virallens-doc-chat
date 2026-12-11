#!/usr/bin/env bash
set -euo pipefail

# ── 1. Generate .env if missing ──────────────────────────────────────────────
if [ ! -f .env ]; then
  echo "Creating .env..."
  cat > .env <<EOF
JWT_SECRET=$(openssl rand -hex 32)
EOF
  echo ".env created."
fi

# ── 2. Build & start all services ────────────────────────────────────────────
echo ""
echo "Starting DocChat..."
docker compose up --build -d

# ── 3. Wait for backend health ───────────────────────────────────────────────
echo ""
echo "Waiting for services (model download may take 5–10 min on first run)..."
echo "  Follow model pull progress with: docker compose logs -f ollama-init"
echo ""

ATTEMPTS=0
MAX=120  # 10 minutes

until curl -sf http://localhost:4000/health > /dev/null 2>&1; do
  ATTEMPTS=$((ATTEMPTS + 1))
  if [ $ATTEMPTS -ge $MAX ]; then
    echo "Timed out waiting for backend. Check logs:"
    echo "  docker compose logs backend"
    echo "  docker compose logs ollama-init"
    exit 1
  fi
  printf "\r  Waiting... %ds elapsed" $((ATTEMPTS * 5))
  sleep 5
done

# ── 4. Done ──────────────────────────────────────────────────────────────────
echo ""
echo ""
echo "  DocChat is running at http://localhost:3000"
echo ""

# Open browser if possible
if command -v open &>/dev/null; then
  open http://localhost:3000
elif command -v xdg-open &>/dev/null; then
  xdg-open http://localhost:3000
fi

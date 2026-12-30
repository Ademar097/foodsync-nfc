#!/usr/bin/env bash

# ========================================================
# FOODSYNC 餐飲與酒吧庫存管理系統 (Web 後台 + 手機 App 全同步) - 一鍵啟動腳本
# 支援：自動打包極速 Gzip 正式版 dist/ + Cloudflare DNS 自動驗證 + Pinggy 高速自動備援
# ========================================================

export PATH="$HOME/.local/bin:$HOME/.local/node/bin:$HOME/.local/android-sdk/platform-tools:$PATH"

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

echo "========================================================"
echo "  🚀 正在啟動 FOODSYNC 系統 (極速 Gzip 正式版 Web + API + 外網穿透)..."
echo "========================================================"

# 清理可能殘留佔用 3001 / 5173 Port 或舊通道的程序
fuser -k 3001/tcp 2>/dev/null || true
fuser -k 5173/tcp 2>/dev/null || true
pkill -f "cloudflared tunnel.*localhost:" 2>/dev/null || true
pkill -f "a\.pinggy\.io" 2>/dev/null || true
pkill -f "free\.pinggy\.io" 2>/dev/null || true
pkill -f "nokey@localhost\.run" 2>/dev/null || true
sleep 0.5

rm -f .tunnel.log server/tunnel_url.txt

cleanup() {
  echo ""
  echo "🛑 正在安全停止所有服務 (Frontend, Backend, Tunnel)..."
  if [ -n "$CF_PID" ]; then kill "$CF_PID" 2>/dev/null; fi
  if [ -n "$FRONTEND_PID" ]; then kill "$FRONTEND_PID" 2>/dev/null; fi
  if [ -n "$BACKEND_PID" ]; then kill "$BACKEND_PID" 2>/dev/null; fi
  if [ -n "$WATCHER_PID" ]; then kill "$WATCHER_PID" 2>/dev/null; fi

  pkill -P $$ 2>/dev/null || true
  sleep 1
  echo "✅ 所有服務已完全停止。"
  exit 0
}

trap cleanup SIGINT SIGTERM EXIT

# 0. 若尚未建置 dist/ 或 src/ 有修改，自動打包極速正式版
NEED_BUILD=0
if [ ! -f "dist/index.html" ]; then
  NEED_BUILD=1
elif [ -n "$(find src index.html -type f -newer dist/index.html 2>/dev/null | head -n 1)" ]; then
  NEED_BUILD=1
fi
if [ "$NEED_BUILD" -eq 1 ]; then
  echo "🔨 [0/3] 偵測到前端更新，正在打包正式版 Web (dist/)..."
  npm run build || exit 1
fi

# 1. 啟動後端 Express 服務 (Port 3001：同時提供 /api 與極速 Gzip 正式版 Web dist/)
echo "📦 [1/3] 啟動後端 API 與正式版 Web 服務 (Express @ Port 3001)..."
node server/index.js &
BACKEND_PID=$!

# 2. 啟動相容通道 Port 5173 (vite preview)
echo "⚡ [2/3] 啟動相容埠前端服務 (Vite Preview @ Port 5173)..."
if [ -f "./node_modules/.bin/vite" ]; then
  ./node_modules/.bin/vite preview --host 0.0.0.0 --port 5173 --strictPort &
else
  npx vite preview --host 0.0.0.0 --port 5173 --strictPort &
fi
FRONTEND_PID=$!

echo "⏳ 等待前後端服務就緒..."
for i in {1..20}; do
  if curl -s http://localhost:3001/api/status > /dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

# 驗證通道網址是否真的能透過外網連通並高速載入 API
verify_tunnel_url() {
  local url="$1"
  local max_wait="${2:-10}"
  local elapsed=0
  while [ "$elapsed" -lt "$max_wait" ]; do
    if curl -s --max-time 4 -A "Dalvik/2.1.0" "$url/api/status" 2>/dev/null | grep -q '"status":"ok"'; then
      return 0
    fi
    sleep 2
    elapsed=$((elapsed + 2))
  done
  return 1
}

TUNNEL_URL=""
TUNNEL_PROVIDER=""

# 3a. 優先嘗試 Cloudflare Quick Tunnel 直連 :3001，並實測 DNS/HTTPS 是否真的能連上
echo "🌐 [3/3] 建立外網通道 (優先 Cloudflare，DNS 異常自動切換高速備援 Pinggy)..."
if command -v cloudflared >/dev/null 2>&1; then
  cloudflared tunnel --protocol http2 --url http://localhost:3001 > .tunnel.log 2>&1 &
  CF_PID=$!
else
  npx cloudflared tunnel --protocol http2 --url http://localhost:3001 > .tunnel.log 2>&1 &
  CF_PID=$!
fi

echo -n "⏳ 取得 Cloudflare 網址並驗證 DNS 連通性"
CF_URL=""
for i in $(seq 1 14); do
  if [ -f .tunnel.log ]; then
    CF_URL=$(grep -oE 'https://[-a-zA-Z0-9]+\.trycloudflare\.com' .tunnel.log | head -n 1)
    if [ -n "$CF_URL" ]; then
      break
    fi
  fi
  sleep 1
  echo -n "."
done
echo ""

if [ -n "$CF_URL" ]; then
  echo "🔍 測試 Cloudflare 通道連通性 ($CF_URL)..."
  if verify_tunnel_url "$CF_URL" 8; then
    TUNNEL_URL="$CF_URL"
    TUNNEL_PROVIDER="Cloudflare Quick Tunnel"
  else
    echo "⚠️ Cloudflare DNS 目前無法解析 (NXDOMAIN)，自動切換至高速備援通道 Pinggy..."
    kill "$CF_PID" 2>/dev/null || true
    CF_PID=""
  fi
else
  echo "⚠️ 未取得 Cloudflare 網址，自動切換至高速備援通道 Pinggy..."
  kill "$CF_PID" 2>/dev/null || true
  CF_PID=""
fi

# 3b. 高速備援通道：Pinggy HTTPS (不限速、1 秒內載入完整頁面，Android App 免確認頁直接同步！)
if [ -z "$TUNNEL_URL" ] && command -v ssh >/dev/null 2>&1; then
  rm -f .tunnel.log
  ssh -p 443 -o BatchMode=yes -o StrictHostKeyChecking=no -o ServerAliveInterval=30 -o ConnectTimeout=10 \
    -R0:localhost:3001 a.pinggy.io </dev/null > .tunnel.log 2>&1 &
  CF_PID=$!
  echo -n "⏳ 正在建立 Pinggy 高速外網通道"
  PINGGY_URL=""
  for i in $(seq 1 16); do
    if [ -f .tunnel.log ]; then
      PINGGY_URL=$(grep -oE 'https://[a-zA-Z0-9.-]+\.(free\.pinggy\.link|free\.pinggy\.net|pinggy-free\.link)' .tunnel.log | head -n 1)
      if [ -n "$PINGGY_URL" ]; then
        break
      fi
    fi
    sleep 1
    echo -n "."
  done
  echo ""
  if [ -n "$PINGGY_URL" ] && verify_tunnel_url "$PINGGY_URL" 10; then
    TUNNEL_URL="$PINGGY_URL"
    TUNNEL_PROVIDER="Pinggy 高速備援通道 (首次開瀏覽器點一下 Enter Website 即可)"
  fi
fi

LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}')

if [ -n "$TUNNEL_URL" ]; then
  echo "$TUNNEL_URL" > server/tunnel_url.txt
  curl -s -X POST -H "Content-Type: application/json" -d "{\"url\":\"$TUNNEL_URL\"}" http://localhost:3001/api/tunnel-url > /dev/null 2>&1 || true

  # 若有透過 USB / ADB 連接 Android 手機，自動打通本機 5173 通道並將最新網址推播給 App
  if command -v adb >/dev/null 2>&1 && adb get-state >/dev/null 2>&1; then
    echo "📲 偵測到已連接的 Android 手機，自動設定 ADB Reverse 並推播最新伺服器網址..."
    adb reverse tcp:5173 tcp:5173 >/dev/null 2>&1 || true
    adb shell am start -n com.example.myfirstapp.debug/com.example.myfirstapp.ui.MainActivity --es server_url "$TUNNEL_URL" >/dev/null 2>&1 || \
    adb shell am start -n com.example.myfirstapp/com.example.myfirstapp.ui.MainActivity --es server_url "$TUNNEL_URL" >/dev/null 2>&1 || true
  fi

  echo ""
  echo "========================================================"
  echo "  🎉 FOODSYNC 系統啟動成功！(極速 Gzip 正式版 · 外網實測通過)"
  echo "========================================================"
  echo "  🌐 通道類型:          $TUNNEL_PROVIDER"
  echo "  📱 外網伺服器網址:    $TUNNEL_URL"
  echo "  🏠 本機 Web 後台:     http://localhost:3001  (或 http://localhost:5173)"
  if [ -n "$LAN_IP" ]; then
    echo "  📶 同 Wi-Fi 直連:     http://$LAN_IP:3001"
  fi
  echo "  📲 下載 Android APK:  $TUNNEL_URL/api/app/download-apk"
  echo "--------------------------------------------------------"
  echo "  💡 貼紙皆採永久代碼 (FS:T001 / FS:c1)，換網址免重貼！"
  echo "  💡 App 點右上「掃碼」掃後台配對 QR 即可 1 秒連線同步"
  echo "  💡 按下 [Ctrl + C] 即可乾淨關閉所有背景程序"
  echo "========================================================"
else
  echo "⚠️ 外網通道建立失敗，本機與同 Wi-Fi 仍可正常使用："
  echo "  🏠 本機 Web 後台:     http://localhost:3001"
  if [ -n "$LAN_IP" ]; then
    echo "  📶 同 Wi-Fi 直連:     http://$LAN_IP:3001"
  fi
fi

# 背景監控已驗證通過的通道 URL
(
  while true; do
    sleep 10
    if [ -s server/tunnel_url.txt ]; then
      SAVED=$(cat server/tunnel_url.txt | tr -d '\r\n')
      if [ -n "$SAVED" ] && [ "$SAVED" != "$TUNNEL_URL" ]; then
        TUNNEL_URL="$SAVED"
        curl -s -X POST -H "Content-Type: application/json" -d "{\"url\":\"$TUNNEL_URL\"}" http://localhost:3001/api/tunnel-url > /dev/null 2>&1 || true
      fi
    fi
  done
) &
WATCHER_PID=$!

wait $FRONTEND_PID $BACKEND_PID

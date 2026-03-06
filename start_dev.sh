#!/bin/bash

# Terraviz Web 项目一键启动脚本
# 启动后端服务 (Docker) 和前端开发服务器 (Vite)

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"

# 终止函数
cleanup() {
    echo ""
    echo "Stopping services..."
    docker stop vicrepo-lite-dev &> /dev/null || true
    exit
}

trap cleanup SIGINT SIGTERM

echo "========================================"
echo "Step 1: Starting Backend Service..."
echo "========================================"

# 先停止旧容器
docker stop vicrepo-lite-dev &> /dev/null || true
docker rm vicrepo-lite-dev &> /dev/null || true

# 启动后端服务
# 假设数据挂载在 /wksp/data (对应 host 的项目根目录下的 data 文件夹，或者根据实际环境调整)
# 这里暂定挂载整个 wksp 根
docker run -d \
    --name vicrepo-lite-dev \
    -v "$SCRIPT_DIR/../../..:/wksp" \
    -w "/wksp/workspace_new/terraviz/service" \
    --network host \
    qt-dev-env \
    ./build/vicrepo-lite

echo "Backend service is running in background (vicrepo-lite-dev)."
echo "Health check: http://localhost:8080/health"

echo ""
echo "========================================"
echo "Step 2: Starting Frontend Dev Server..."
echo "========================================"

cd "$SCRIPT_DIR/frontend"
if command -v npm &> /dev/null; then
    npm run dev
else
    echo "[Warning] npm not found. Starting frontend via Docker..."
    docker run --rm -it \
        -v "$(pwd):/app" \
        -w /app \
        --network host \
        terraviz-wasm:latest \
        npm run dev
fi

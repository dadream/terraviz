#!/bin/bash
set -e

# Terraviz Web 项目一键编译脚本
# 运行环境要求: Docker, Node.js

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"

echo "========================================"
echo "Step 1: Building Wasm Core..."
echo "========================================"
cd "$SCRIPT_DIR/wasm"
./build_wasm.sh

echo ""
echo "========================================"
echo "Step 2: Building Backend Service..."
echo "========================================"
cd "$SCRIPT_DIR/service"
./build_service.sh

echo ""
echo "========================================"
echo "Step 3: Installing Frontend Dependencies..."
echo "========================================"
cd "$SCRIPT_DIR/frontend"
# 如果本地有 node 环境则本地安装，否则可以使用 Docker
if command -v npm &> /dev/null; then
    npm install
else
    echo "[Warning] npm not found. Falling back to Docker..."
    docker run --rm -v "$(pwd):/app" -w /app terraviz-wasm:latest npm install
fi

echo ""
echo "========================================"
echo "Build All Complete!"
echo "========================================"

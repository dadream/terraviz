#!/bin/bash
set -e

# 使用 Docker 运行 Node.js 环境
# 挂载 frontend 目录
# 假设 terraviz-wasm 镜像有 node (它确实有)

echo "[Host] Installing dependencies..."
docker run --rm \
    -v "$(pwd)/frontend:/app" \
    -w /app \
    terraviz-wasm \
    bash -c "npm install && npm install wgpu-matrix"

echo "[Host] Running Tests..."
docker run --rm \
    -v "$(pwd)/frontend:/app" \
    -w /app \
    terraviz-wasm \
    npm test

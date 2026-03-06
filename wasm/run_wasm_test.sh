#!/bin/bash
set -e

IMAGE_NAME="terraviz-wasm"

# 检查 test_tile.bin 是否存在
if [ ! -f "test_tile.bin" ]; then
    echo "test_tile.bin not found. Please run PoC 0.1 first."
    exit 1
fi

echo "[Host] Running Wasm test in Docker..."
docker run --rm \
    -v "$(pwd):/workspace" \
    $IMAGE_NAME \
    node /workspace/test_decoder.js

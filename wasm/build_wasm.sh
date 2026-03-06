#!/bin/bash
set -e

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"
PROJECT_ROOT="$( cd "$SCRIPT_DIR/../../.." &> /dev/null && pwd )"

echo "DEBUG: SCRIPT_DIR=$SCRIPT_DIR"
echo "DEBUG: PROJECT_ROOT=$PROJECT_ROOT"

# Ensure build directory exists
mkdir -p "$SCRIPT_DIR/build_wasm"

# Use Docker to build Wasm
# Note: We mount the whole project root to ensure includes are reachable
docker run --rm -v "$PROJECT_ROOT:/workspace" -w /workspace/workspace_new/terraviz/wasm/build_wasm \
    terraviz-wasm:latest \
    bash -c "emcmake cmake .. -DCMAKE_TOOLCHAIN_FILE=/emsdk/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake && emmake make -j$(nproc)"

# Copy artifacts to public for frontend
mkdir -p "$SCRIPT_DIR/../frontend/public"
cp "$SCRIPT_DIR/build_wasm/terraviz_core.js" "$SCRIPT_DIR/../frontend/public/"
cp "$SCRIPT_DIR/build_wasm/terraviz_core.wasm" "$SCRIPT_DIR/../frontend/public/"

echo "Wasm build complete."

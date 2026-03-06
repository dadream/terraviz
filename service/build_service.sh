#!/bin/bash
set -e

# Use the legacy qt dev environment which has the Berkeley DB and C++ compiler
IMAGE_NAME="qt-dev-env" 

echo "[Host] Building Service..."
# Mount the root directory of the whole workspaces so it can access vic libraries if needed
# and execute in the service directory
docker run --rm \
    -v "$(pwd)/../../..:/wksp" \
    -w "/wksp/workspace_new/terraviz/service" \
    $IMAGE_NAME \
    bash -c "mkdir -p build && cd build && cmake .. && make"

echo "[Host] Running Tests..."
docker run --rm \
    -v "$(pwd)/../../..:/wksp" \
    -w "/wksp/workspace_new/terraviz/service" \
    --network host \
    $IMAGE_NAME \
    bash -c "cd build && cp ../test_server.sh . && chmod +x test_server.sh && ./test_server.sh"

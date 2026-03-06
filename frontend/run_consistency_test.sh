#!/bin/bash
set -e

# Ensure image exists (optional, or assume pre-built)
# docker build -t terraviz-wasm ../poc/02_wasm_core

# Run test
docker run --rm \
    -v "$(pwd)/..:/workspace" \
    -w /workspace/frontend \
    terraviz-wasm \
    /bin/bash -c "npm install && npx vitest run src/tests/consistency.test.ts"

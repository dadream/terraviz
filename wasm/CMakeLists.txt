cmake_minimum_required(VERSION 3.10)
project(terraviz_core)

set(CMAKE_CXX_STANDARD 17)

# Emscripten specific flags
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -O3 -msimd128 -D_ISOC9X_SOURCE=1 -D_ISOC99_SOURCE=1 -D__USE_ISOC9X=1 -D__USE_ISOC99=1 -DNDEBUG -include /workspace/workspace_new/terraviz/wasm/compat_std.hpp")

include_directories(
    .
    ../../../workspace_old/src/spacelib/src
    ../../../workspace_old/src/ratman/ratman/src
)

# Core sources for Wasm
set(SOURCES
    wasm_bridge.cpp
    ../../../workspace_old/src/spacelib/src/sl/arithmetic_codec.cpp
    ../../../workspace_old/src/spacelib/src/sl/hidwt_array_codec.cpp
    ../../../workspace_old/src/spacelib/src/sl/quantized_array_codec.cpp
    ../../../workspace_old/src/spacelib/src/sl/assert.cpp
    ../../../workspace_old/src/spacelib/src/sl/utility.cpp
)

add_executable(terraviz_core ${SOURCES})

# Use Modularize approach (UMD-like) with production-ready flags
set_target_properties(terraviz_core PROPERTIES LINK_FLAGS 
    "--bind -s ALLOW_MEMORY_GROWTH=1 -s MODULARIZE=1 -s EXPORT_NAME='createTerravizModule' -s ASSERTIONS=1 -s ENVIRONMENT='web,node' -s EXPORTED_FUNCTIONS='[\"_malloc\", \"_free\"]' -s EXPORTED_RUNTIME_METHODS='[\"HEAPU8\", \"HEAP32\"]'")

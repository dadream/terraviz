cmake_minimum_required(VERSION 3.10)
project(vicrepo_lite)

set(CMAKE_CXX_STANDARD 11)

# 复用之前的路径
include_directories(
    ${CMAKE_SOURCE_DIR}/../../../workspace_old/src/spacelib/src
    ${CMAKE_SOURCE_DIR}/../../../workspace_old/src/ratman/ratman/src
    ${CMAKE_SOURCE_DIR}/../../../workspace_old/src/ratman/base/src
)

# 查找库
find_package(PkgConfig REQUIRED)
set(DB_LIBS db_cxx)

# 源文件
set(SOURCES
    main.cpp
    # 包含 repository 实现
    ../../../workspace_old/src/ratman/ratman/src/vic/vfs/repository_using_db.cpp
    ../../../workspace_old/src/ratman/ratman/src/vic/vfs/db_repository.cpp
    # spacelib 核心 (断言等)
    ../../../workspace_old/src/spacelib/src/sl/assert.cpp
    ../../../workspace_old/src/spacelib/src/sl/hash.cpp
    ../../../workspace_old/src/spacelib/src/sl/cstdint.cpp
    ../../../workspace_old/src/spacelib/src/sl/utility.cpp
)

add_executable(vicrepo-lite ${SOURCES})

target_link_libraries(vicrepo-lite 
    ${DB_LIBS} 
    z
    pthread
    dl
)

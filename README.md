# Terraviz Web (workspace_new)

本项目是 Legacy `vic/terraviz` 地形可视化系统的现代化迁移版本。
采用 WebGPU 进行高性能渲染，WebAssembly 进行高程数据解码，C++ 编写后端数据服务。

## 项目结构

- `frontend/`: 基于 React + Vite + WebGPU 的前端应用。
- `wasm/`: C++ 编写的高程解码核心，编译为 WebAssembly 供前端使用。
- `service/`: C++ 编写的轻量级后端，提供基于 Berkeley DB 的地形数据 API。

## 环境要求

- **Docker**: 用于编译 Wasm 和运行后端（依赖 Legacy 库环境）。
- **Node.js**: (可选) 用于前端开发。如果本地没有，脚本会尝试通过 Docker 运行。
- **Browser**: 支持 WebGPU 的现代浏览器 (如 Chrome/Edge 113+)。

## 快速上手

### 1. 一键编译

在项目根目录下执行：
```bash
chmod +x build_all.sh
./build_all.sh
```
该脚本会自动完成 Wasm 核心编译、后端编译以及前端依赖安装。

### 2. 启动开发环境

执行以下指令启动后端服务和前端开发服务器：
```bash
chmod +x start_dev.sh
./start_dev.sh
```
- **后端地址**: [http://localhost:8080](http://localhost:8080)
- **后端健康检查**: [http://localhost:8080/health](http://localhost:8080/health)
- **前端地址**: (见 Vite 输出，通常为 [http://localhost:5173](http://localhost:5173))

## 开发注意事项

- **数据路径**: 后端服务默认以项目根目录下的数据为准。
- **Wasm 同步**: 每次修改 `wasm/` 目录的代码后，需重新运行 `build_all.sh` (或 `wasm/build_wasm.sh`) 以更新前端 `public/` 下的 `.wasm` 和 `.js` 产物。

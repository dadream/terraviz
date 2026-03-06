# Terraviz Data Service API Specification

本规范定义了前端程序如何向 Backend (`workspace_new/terraviz/service`) 提取不同地形集的地形与纹理数据及其元数据。

## Base URL
建议前缀：`/api/v1`

## 路径参数
- `:datasetId`: 目标数据集名称（例如 `ps`代表平面测试数据, `globe`代表球面测试数据）。

## 1. 获取地形元数据
提取等高图与地形 LOD 相关的高频信息 (地形同名 `xml`)，默认由后端解析后流式返回，或以 JSON 返回。

- **Endpoint**: `GET /api/v1/dataset/:datasetId/terrain-meta`
- **Response Type**: `application/xml` (或者如果后端做了解析，返回 `application/json`)
- **内容**: 描述其边界、节点划分等级等信息。

## 2. 获取地形瓦片 Blob
请求 `spacelib` 使用的块数据解码包结构。

- **Endpoint**: `GET /api/v1/dataset/:datasetId/terrain/:level/:x/:y`
- **Response Type**: `application/octet-stream`
- **内容**: 经 wavelet / hidwt 编码的高程压缩数据。

## 3. 获取纹理元数据
对应读取 `victms.xml` 中的影像格式与层级信息。

- **Endpoint**: `GET /api/v1/dataset/:datasetId/texture-meta`
- **Response Type**: `application/xml` (或者 JSON)
- **内容**: 包含该贴图集的分辨率及切片层级结构定义。

## 4. 获取纹理瓦片
- **Endpoint**: `GET /api/v1/dataset/:datasetId/texture/:level/:x/:y`
- **Response Type**: `image/jpeg` 或 `image/png` (依据具体数据源定)
- **内容**: 提供物理影像，将被前端 WebGPU 加载并采用 Sampler 进行混合。

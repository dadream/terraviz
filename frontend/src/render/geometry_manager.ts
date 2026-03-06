import { GPUDeviceManager } from './device';
import { DiamondState } from '../scene/scheduler';
import { GridDiamond, GridPoint } from '../scene/diamond';
import { CoordinateTransform } from '../scene/coordinate';
import { Vec3, vec3 } from 'wgpu-matrix';
import { WasmSynthesizer } from '../core/WasmSynthesizer';

export class SharedGeometry {
    public static indexBufferNW: GPUBuffer | null = null;
    public static indexCountNW: number = 0;
    public static indexBufferSE: GPUBuffer | null = null;
    public static indexCountSE: number = 0;
    public static patchDim: number = 64;

    static init(patchDim: number = 64) {
        console.log(`[SharedGeometry] Initializing indices for patchDim=${patchDim}`);
        this.patchDim = patchDim;
        const indicesNW: number[] = [];
        const indicesSE: number[] = [];
        const N = patchDim;

        for (let y = 0; y < N; y++) {
            for (let x = 0; x < N; x++) {
                const p0 = y * (N + 1) + x;
                const p1 = p0 + 1;
                const p2 = (y + 1) * (N + 1) + x;
                const p3 = p2 + 1;

                // Triangle A: (x,y), (x,y+1), (x+1,y) -> p0, p2, p1
                // Winding: CCW
                if (x + y + 1 <= N) {
                    indicesNW.push(p0, p2, p1);
                } else {
                    indicesSE.push(p0, p2, p1);
                }

                // Triangle B: (x+1,y), (x,y+1), (x+1,y+1) -> p1, p2, p3
                if (x + y + 1 < N) {
                    indicesNW.push(p1, p2, p3);
                } else {
                    indicesSE.push(p1, p2, p3);
                }
            }
        }

        console.log(`[SharedGeometry] Generated Indices: NW=${indicesNW.length}, SE=${indicesSE.length}`);
        this.indexCountNW = indicesNW.length;
        this.indexCountSE = indicesSE.length;

        const device = GPUDeviceManager.device;

        const sizeNW = (indicesNW.length * 2 + 3) & ~3; // Align to 4 bytes
        this.indexBufferNW = device.createBuffer({
            size: sizeNW,
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
            mappedAtCreation: true
        });
        new Uint16Array(this.indexBufferNW.getMappedRange()).set(indicesNW);
        this.indexBufferNW.unmap();

        const sizeSE = (indicesSE.length * 2 + 3) & ~3; // Align to 4 bytes
        this.indexBufferSE = device.createBuffer({
            size: sizeSE,
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
            mappedAtCreation: true
        });
        new Uint16Array(this.indexBufferSE.getMappedRange()).set(indicesSE);
        this.indexBufferSE.unmap();
    }
}

export interface RenderableNode {
    vertexBuffer: GPUBuffer;
    texture0?: GPUTexture;
    texture1?: GPUTexture;
    textureBindGroup0?: GPUBindGroup;
    textureBindGroup1?: GPUBindGroup;
    hasNW: boolean;
    hasSE: boolean;
    diamond: GridDiamond;
    center: number[];
}

export class GeometryManager {
    private vertexBuffers: Map<string, GPUBuffer> = new Map();
    private textures0: Map<string, GPUTexture> = new Map();
    private textures1: Map<string, GPUTexture> = new Map();
    private textureBindGroups0: Map<string, GPUBindGroup> = new Map();
    private textureBindGroups1: Map<string, GPUBindGroup> = new Map();
    private lastDataId: Map<string, string> = new Map();
    private centers: Map<string, number[]> = new Map();

    private interpolateGridNW(d: GridDiamond, x: number, y: number, N: number): GridPoint {
        const gp0 = d.corners[1]; // North
        const gp1 = d.corners[2]; // East
        const gp2 = d.corners[0]; // West
        const dx1 = gp1[0] - gp0[0];
        const dy1 = gp1[1] - gp0[1];
        const dz1 = gp1[2] - gp0[2];
        const dx2 = gp2[0] - gp0[0];
        const dy2 = gp2[1] - gp0[1];
        const dz2 = gp2[2] - gp0[2];

        const gx = gp0[0] + (dx1 * x) / N + (dx2 * y) / N;
        const gy = gp0[1] + (dy1 * x) / N + (dy2 * y) / N;
        const gz = gp0[2] + (dz1 * x) / N + (dz2 * y) / N;
        return [Math.round(gx), Math.round(gy), Math.round(gz)];
    }

    private interpolateGridSE(d: GridDiamond, x_se: number, y_se: number, N: number): GridPoint {
        const gp0 = d.corners[3]; // South
        const gp1 = d.corners[0]; // West
        const gp2 = d.corners[2]; // East
        const dx1 = gp1[0] - gp0[0];
        const dy1 = gp1[1] - gp0[1];
        const dz1 = gp1[2] - gp0[2];
        const dx2 = gp2[0] - gp0[0];
        const dy2 = gp2[1] - gp0[1];
        const dz2 = gp2[2] - gp0[2];

        const gx = gp0[0] + (dx1 * x_se) / N + (dx2 * y_se) / N;
        const gy = gp0[1] + (dy1 * x_se) / N + (dy2 * y_se) / N;
        const gz = gp0[2] + (dz1 * x_se) / N + (dz2 * y_se) / N;
        return [Math.round(gx), Math.round(gy), Math.round(gz)];
    }

    private generateMesh(state: DiamondState, nw: Int32Array | null, se: Int32Array | null, transform: CoordinateTransform, heightScale: number): Float32Array {
        const diamond = state.diamond;
        const N = SharedGeometry.patchDim;
        const numVerts = (N + 1) * (N + 1);
        const stride = 8; // Position(3) + Normal(3) + UV(2) = 8 floats
        const vertices = new Float32Array(numVerts * stride);
        const positions: Vec3[] = new Array(numVerts);
        const uvs: [number, number][] = new Array(numVerts);

        const fullStride = N + 1;

        // RTC Origin in Float64
        const center = transform.gridToLocalF64(diamond.center);
        this.centers.set(diamond.id.toString(), center);

        // Generate Positions
        for (let y = 0; y <= N; y++) {
            for (let x = 0; x <= N; x++) {
                const idx = y * (N + 1) + x;

                // Ratman generates NW from North(x=0,y=0) and SE from South(x_se=0,y_se=0)
                // For our loop y=0..N, x=0..N, the SE coordinates are inverted: x_se = N-x, y_se = N-y
                let gp: GridPoint;
                if (x + y <= N) {
                    gp = this.interpolateGridNW(diamond, x, y, N);
                } else {
                    gp = this.interpolateGridSE(diamond, N - x, N - y, N);
                }

                let h = 0;

                // NW check (x+y <= N)
                if (x + y <= N && nw) {
                    const nwIdx = y * (N + 1) - (y * (y - 1)) / 2 + x;
                    h = nw[nwIdx];
                }
                // SE check (x+y >= N)
                else if (x + y >= N && se) {
                    const sy = N - y;
                    const sx = N - x;
                    const seIdx = (N + 1) * sy - (sy * (sy - 1)) / 2 + sx;
                    h = se[seIdx];
                }
                // Mirror Fallbacks (for normal calculation at boundaries)
                else if (x + y > N && nw) { // se missing, mirror nw
                    const sy = N - x;
                    const sx = N - y;
                    if (sx >= 0 && sy >= 0 && sx + sy <= N) {
                        const nwIdx = sy * (N + 1) - (sy * (sy - 1)) / 2 + sx;
                        h = nw[nwIdx];
                    }
                }
                else if (x + y < N && se) { // nw missing, mirror se
                    const sy = x;
                    const sx = y;
                    if (sx >= 0 && sy >= 0 && sx + sy <= N) {
                        const seIdx = (N + 1) * sy - (sy * (sy - 1)) / 2 + sx;
                        h = se[seIdx];
                    }
                }

                // 相对坐标（RTC）：计算绝对坐标并减去中心，保留最高精度存入 Float32
                const absPos = transform.gridToLocalWithHeightF64(gp, h * heightScale);
                positions[idx] = [absPos[0] - center[0], absPos[1] - center[1], absPos[2] - center[2]] as any;

                // 原始局部坐标 u_opengl, v_opengl 与 Ratman 的 VBO 坐标一致
                let u_raw: number, v_raw: number;
                let patch_id = 0;
                if (x + y <= N) { // NW patch
                    u_raw = x / N;
                    v_raw = 1.0 - y / N;
                    patch_id = 0;
                } else { // SE patch
                    const x_se = N - x;
                    const y_se = N - y;
                    u_raw = 1.0 - x_se / N;
                    v_raw = y_se / N;
                    patch_id = 1;
                }

                let m = patch_id === 0 ? state.textureMatrixPatch0 : state.textureMatrixPatch1;
                let u = u_raw;
                let v = v_raw;
                if (m && m.length >= 10) {
                    // wgpu-matrix format: column major with 4 elements per column
                    u = m[0] * u_raw + m[4] * v_raw + m[8];
                    v = m[1] * u_raw + m[5] * v_raw + m[9];
                }

                // 强制完成 WebGPU 的 V 轴翻转，以对齐图像！
                uvs[idx] = [u, 1.0 - v];
            }
        }

        // Generate Normals using Wasm
        const rawPositions = new Float32Array(numVerts * 3);
        for (let i = 0; i < numVerts; i++) {
            rawPositions[i * 3 + 0] = positions[i][0];
            rawPositions[i * 3 + 1] = positions[i][1];
            rawPositions[i * 3 + 2] = positions[i][2];
        }

        const synthesizer = (window as any).wasmSynthesizer as WasmSynthesizer;
        let normals: Float32Array | null = null;
        if (synthesizer) {
            normals = synthesizer.computeNormals(rawPositions, N + 1);
        }

        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;

        for (let i = 0; i < numVerts; i++) {
            vertices[i * stride + 0] = positions[i][0];
            vertices[i * stride + 1] = positions[i][1];
            vertices[i * stride + 2] = positions[i][2];

            if (normals) {
                vertices[i * stride + 3] = normals[i * 3 + 0];
                vertices[i * stride + 4] = normals[i * 3 + 1];
                vertices[i * stride + 5] = normals[i * 3 + 2];
            } else {
                vertices[i * stride + 3] = 0;
                vertices[i * stride + 4] = 0;
                vertices[i * stride + 5] = 1;
            }

            // 矩阵计算已经完全应用到 UV 中，不需要进一步偏移
            vertices[i * stride + 6] = uvs[i][0];
            vertices[i * stride + 7] = uvs[i][1];

            if (uvs[i][0] < minU) minU = uvs[i][0];
            if (uvs[i][0] > maxU) maxU = uvs[i][0];
            if (uvs[i][1] < minV) minV = uvs[i][1];
            if (uvs[i][1] > maxV) maxV = uvs[i][1];
        }

        console.log(`[Geometry] UV Bounds [patch] => U: [${minU.toFixed(3)}, ${maxU.toFixed(3)}], V: [${minV.toFixed(3)}, ${maxV.toFixed(3)}]`);

        return vertices;
    }

    update(activeNodes: DiamondState[], transform: CoordinateTransform, heightScale: number = 1.0) {
        const device = GPUDeviceManager.device;
        if (!SharedGeometry.indexBufferNW) {
            SharedGeometry.init();
        }

        for (const node of activeNodes) {
            const id = node.diamond.id.toString();
            const sig = (node.data[0] ? "1" : "0") + (node.data[1] ? "1" : "0") +
                (node.textureMatrixPatch0 ? "M0" : "_") + (node.textureMatrixPatch1 ? "M1" : "_");

            if (this.lastDataId.get(id) !== sig) {
                const vertexData = this.generateMesh(node, node.hasFragment[0] ? node.data[0] : null, node.hasFragment[1] ? node.data[1] : null, transform, heightScale);

                const buffer = device.createBuffer({
                    size: vertexData.byteLength,
                    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
                    mappedAtCreation: true
                });
                new Float32Array(buffer.getMappedRange()).set(vertexData);
                buffer.unmap();

                this.vertexBuffers.set(id, buffer);
                this.lastDataId.set(id, sig);
            } else if (!this.centers.has(id)) {
                this.centers.set(id, transform.gridToLocalF64(node.diamond.center));
            }

            // Link node textures
            if (node.textureBitmap0 && !this.textures0.has(id)) {
                const bmp = node.textureBitmap0;
                const texture = device.createTexture({
                    size: [bmp.width, bmp.height, 1],
                    format: 'rgba8unorm',
                    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
                });
                device.queue.copyExternalImageToTexture({ source: bmp }, { texture }, [bmp.width, bmp.height]);
                this.textures0.set(id, texture);
            }
            if (node.textureBitmap1 && !this.textures1.has(id)) {
                const bmp = node.textureBitmap1;
                const texture = device.createTexture({
                    size: [bmp.width, bmp.height, 1],
                    format: 'rgba8unorm',
                    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
                });
                device.queue.copyExternalImageToTexture({ source: bmp }, { texture }, [bmp.width, bmp.height]);
                this.textures1.set(id, texture);
            }
        }
    }
    getRenderables(activeNodes: DiamondState[], pipeline?: any): RenderableNode[] {
        const renderables: RenderableNode[] = [];
        const device = GPUDeviceManager.device;

        for (const node of activeNodes) {
            const id = node.diamond.id.toString();
            const buffer = this.vertexBuffers.get(id);
            const center = this.centers.get(id);
            const texture0 = this.textures0.get(id);
            const texture1 = this.textures1.get(id);

            let bindGroup0 = this.textureBindGroups0.get(id);
            if (pipeline && texture0 && !bindGroup0) {
                bindGroup0 = device.createBindGroup({
                    layout: pipeline.bindGroupLayoutTexture,
                    entries: [
                        { binding: 0, resource: pipeline.sampler },
                        { binding: 1, resource: texture0.createView() }
                    ]
                });
                this.textureBindGroups0.set(id, bindGroup0);
            }

            let bindGroup1 = this.textureBindGroups1.get(id);
            if (pipeline && texture1 && !bindGroup1) {
                bindGroup1 = device.createBindGroup({
                    layout: pipeline.bindGroupLayoutTexture,
                    entries: [
                        { binding: 0, resource: pipeline.sampler },
                        { binding: 1, resource: texture1.createView() }
                    ]
                });
                this.textureBindGroups1.set(id, bindGroup1);
            }

            if (buffer && center) {
                renderables.push({
                    vertexBuffer: buffer,
                    texture0: texture0,
                    texture1: texture1,
                    textureBindGroup0: bindGroup0,
                    textureBindGroup1: bindGroup1,
                    diamond: node.diamond,
                    hasNW: node.hasFragment[0],
                    hasSE: node.hasFragment[1],
                    center: center
                });
            }
        }
        return renderables;
    }
}
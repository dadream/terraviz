import { GridDiamond, GridPoint, isEqual, levelXyFromDiamond } from './diamond';
import { LodStrategy } from './lod';
import { Vec3, vec3, Mat4, mat4, mat3 } from 'wgpu-matrix';
import { CoordinateTransform } from './coordinate';
import { WasmSynthesizer } from '../core/WasmSynthesizer';
import { StaticFileDataSource } from '../data/data_source';
import { SharedGeometry } from '../render/geometry_manager';
import { Frustum } from './culling';

export interface DiamondState {
    diamond: GridDiamond;
    isLeaf: boolean;
    hasFragment: [boolean, boolean];
    // data stores compact triangles of size (N+1)(N+2)/2
    data: [Int32Array | null, Int32Array | null];
    level: number;
    failed: boolean;
    processing: boolean;
    visible?: boolean;
    textureBitmap0?: ImageBitmap | null;
    textureBitmap1?: ImageBitmap | null;
    textureMatrixPatch0?: number[];
    textureMatrixPatch1?: number[];
}

// Utility to split full square data into Ratman-style triangles
function extractTriangles(fullData: Int32Array, N: number): [Int32Array, Int32Array] {
    const triSize = ((N + 1) * (N + 2)) / 2;
    const nw = new Int32Array(triSize);
    const se = new Int32Array(triSize);
    const stride = N + 1;

    let nwCount = 0;
    for (let y = 0; y <= N; y++) {
        for (let x = 0; x <= N - y; x++) {
            nw[nwCount++] = fullData[y * stride + x];
        }
    }

    let seCount = 0;
    for (let y = N; y >= 0; y--) {
        for (let x = N; x >= N - y; x--) {
            se[seCount++] = fullData[y * stride + x];
        }
    }
    return [nw, se];
}

export class TerrainScheduler {
    private diamondMapByLevel: Map<string, DiamondState>[] = [];
    private strategy: LodStrategy;
    public readonly transform: CoordinateTransform;
    private maxLevel: number = 15;
    private dataSource: any;
    private H = 268435456;
    private patchDim = 64;
    private synthesizer: WasmSynthesizer | null = null;

    public onLoadRequest: (level: number, id: GridPoint, idx: number, layer?: string) => Promise<Int32Array | null>;

    constructor(strategy: LodStrategy, transform: CoordinateTransform, dataSource?: any) {
        this.strategy = strategy;
        this.transform = transform;
        this.dataSource = dataSource || new StaticFileDataSource();
        for (let i = 0; i <= this.maxLevel; i++) {
            this.diamondMapByLevel[i] = new Map();
        }

        this.onLoadRequest = async (level, id, fragmentIdx, layer) => {
            if (!this.synthesizer) {
                this.synthesizer = await WasmSynthesizer.getInstance();
            }
            const raw = await this.dataSource.fetchTile(level, id, fragmentIdx, layer);
            if (!raw || raw.length === 0) return null;
            const decoded = this.synthesizer.decode(raw);

            // 校验数据长度。对于 64 的 patchDim，完整正方形为 4225 (65x65)。
            // 单个合法的 Patch 至少有 (65*66)/2 = 2145 大小。
            // 越界导致的残缺 Patch 或者不同打包格式可能有其他合理大小。
            if (decoded && decoded.length > 1000) {
                return decoded;
            }
            if (decoded) {
                console.warn(`[Scheduler] Unexpected short decoded size: ${decoded.length} for ${layer}@${level}`);
            }
            return null;
        };
    }

    initPlanarRoot() {
        console.log(`[Scheduler] initPlanarRoot`);
        const H = this.H;
        const c0: GridPoint = [-H, -H, H];
        const c1: GridPoint = [-H, H, H];
        const c2: GridPoint = [H, H, H];
        const c3: GridPoint = [H, -H, H];
        const root = new GridDiamond(c0, c1, c2, c3);
        const state: DiamondState = {
            diamond: root,
            isLeaf: true,
            hasFragment: [true, true],
            data: [null, null],
            level: 0,
            failed: false,
            processing: false,
            visible: false
        };
        this.diamondMapByLevel[0].set(root.id.toString(), state);

        state.processing = true;
        this.onLoadRequest(0, root.id, 0, 'root').then(async d => {
            state.processing = false;

            // Texture loading on Root (level=0: UV [0,1] 直接覆盖整张瓦片，无需偏移)
            if (this.dataSource.fetchTexture) {
                const t_lxy = levelXyFromDiamond(0, root.id);
                const tex = await this.dataSource.fetchTexture(t_lxy[0], t_lxy[1], t_lxy[2], 'data');
                if (tex) {
                    state.textureBitmap0 = tex;
                    state.textureBitmap1 = tex;
                    state.textureMatrixPatch0 = getTextureMatrix(false, t_lxy, t_lxy, root.corners[0], root.corners[2], 0);
                    state.textureMatrixPatch1 = getTextureMatrix(false, t_lxy, t_lxy, root.corners[0], root.corners[2], 1);
                }
            }

            if (d && d.length > 0) {
                const side = Math.sqrt(d.length);
                if (Number.isInteger(side)) {
                    const detectedN = side - 1;
                    console.log(`[Scheduler] Detected patchDim=${detectedN} from root data.`);
                    this.patchDim = detectedN;
                    SharedGeometry.init(this.patchDim);
                    const [nw, se] = extractTriangles(d, this.patchDim);
                    state.hasFragment[0] = root.isValidFragment(0);
                    state.data[0] = state.hasFragment[0] ? nw : null;
                    state.hasFragment[1] = root.isValidFragment(1);
                    state.data[1] = state.hasFragment[1] ? se : null;
                } else {
                    console.error(`[Scheduler] Root data not square: ${d.length}`);
                    state.failed = true;
                }
            } else {
                console.error(`[Scheduler] Root data load FAILED or invalid`);
                state.failed = true;
            }
            this.needsUpdate = true;
        });
    }

    initSphericalRoots() {
        console.log(`[Scheduler] initSphericalRoots`);

        const L = -this.H;
        const H = this.H;

        // C++ canonical root indexing logic for 6 cube faces
        const i0 = [0, 2, 2, 7, 5, 7];
        const i1 = [1, 6, 1, 6, 1, 4];
        const i2 = [2, 7, 5, 5, 0, 0];
        const i3 = [3, 3, 6, 4, 4, 3];

        // All 8 corners of the canonical bounding box
        const pts: GridPoint[] = [
            [L, L, H], [L, H, H], [H, H, H], [H, L, H], // 0, 1, 2, 3 (z=+H)
            [L, L, L], [L, H, L], [H, H, L], [H, L, L]  // 4, 5, 6, 7 (z=-H)
        ];

        for (let i = 0; i < 6; i++) {
            const root = new GridDiamond(pts[i0[i]], pts[i1[i]], pts[i2[i]], pts[i3[i]]);
            const state: DiamondState = {
                diamond: root,
                isLeaf: true,
                hasFragment: [true, true],
                data: [null, null],
                level: 0,
                failed: false,
                processing: false,
                visible: false
            };
            this.diamondMapByLevel[0].set(root.id.toString(), state);

            state.processing = true;
            this.onLoadRequest(0, root.id, 0, 'root').then(async d => {
                state.processing = false;

                // Texture loading on Root
                if (this.dataSource.fetchTexture) {
                    // Just fallback to empty, cylindrical texture is omitted until strictly supported
                }

                if (d && d.length > 0) {
                    const side = Math.sqrt(d.length);
                    if (Number.isInteger(side)) {
                        const detectedN = side - 1;
                        if (i === 0) {
                            console.log(`[Scheduler] Detected patchDim=${detectedN} from first spherical root.`);
                            this.patchDim = detectedN;
                            SharedGeometry.init(this.patchDim);
                        }
                        const [nw, se] = extractTriangles(d, this.patchDim);
                        state.data[0] = nw;
                        state.data[1] = se;
                        state.hasFragment[0] = true;
                        state.hasFragment[1] = true;
                    } else {
                        console.error(`[Scheduler] Root data not square: ${d.length}`);
                        state.failed = true;
                    }
                } else {
                    console.error(`[Scheduler] Root data load FAILED or invalid`);
                    state.failed = true;
                }
                this.needsUpdate = true;
            });
        }
    }

    initCylindricalRoots() {
        console.log(`[Scheduler] initCylindricalRoots`);

        const Ly = -this.H;
        const Hy = this.H;
        const L = Ly / 2;
        const H = Hy / 2;

        const i0 = [2, 9, 9, 2, 2, 9, 9, 2];
        const i1 = [4, 3, 11, 8, 3, 7, 8, 0];
        const i2 = [5, 5, 10, 10, 1, 1, 6, 6];
        const i3 = [3, 11, 8, 4, 0, 3, 7, 8];

        // C++ grid_cylindrical_canonical_point
        const pts: GridPoint[] = [
            [L, Ly, H], [H, Ly, H], [L, 0, H], [H, 0, H],  // 0, 1, 2, 3
            [L, Hy, H], [H, Hy, H], [L, Ly, L], [H, Ly, L], // 4, 5, 6, 7
            [L, 0, L], [H, 0, L], [L, Hy, L], [H, Hy, L]   // 8, 9, 10, 11
        ];

        for (let i = 0; i < 8; i++) {
            const root = new GridDiamond(pts[i0[i]], pts[i1[i]], pts[i2[i]], pts[i3[i]]);
            const state: DiamondState = {
                diamond: root,
                isLeaf: true,
                hasFragment: [true, true],
                data: [null, null],
                level: 0,
                failed: false,
                processing: false,
                visible: false
            };
            this.diamondMapByLevel[0].set(root.id.toString(), state);

            state.processing = true;
            this.onLoadRequest(0, root.id, 0, 'root').then(async d => {
                state.processing = false;

                // Texture loading on Root
                if (this.dataSource.fetchTexture) {
                    // Just fallback to empty, cylindrical texture is omitted until strictly supported
                }

                if (d && d.length > 0) {
                    const side = Math.sqrt(d.length);
                    if (Number.isInteger(side)) {
                        const detectedN = side - 1;
                        if (i === 0) {
                            console.log(`[Scheduler] Detected patchDim=${detectedN} from first cylindrical root.`);
                            this.patchDim = detectedN;
                            SharedGeometry.init(this.patchDim);
                        }
                        const [nw, se] = extractTriangles(d, this.patchDim);
                        state.data[0] = nw;
                        state.data[1] = se;
                        state.hasFragment[0] = true;
                        state.hasFragment[1] = true;
                    } else {
                        console.error(`[Scheduler] Root data not square: ${d.length}`);
                        state.failed = true;
                    }
                } else {
                    console.error(`[Scheduler] Root data load FAILED or invalid`);
                    state.failed = true;
                }
                this.needsUpdate = true;
            });
        }
    }

    private getFullParentData(state: DiamondState): Int32Array {
        const N = this.patchDim;
        const stride = N + 1;
        const full = new Int32Array(stride * stride);
        const nw = state.data[0];
        const se = state.data[1];

        if (nw) {
            let count = 0;
            for (let y = 0; y <= N; y++) {
                for (let x = 0; x <= N - y; x++) {
                    full[y * stride + x] = nw[count++];
                }
            }
        }
        if (se) {
            let count = 0;
            for (let y = N; y >= 0; y--) {
                for (let x = N; x >= N - y; x--) {
                    full[y * stride + x] = se[count++];
                }
            }
        }
        return full;
    }

    private async refineNode(state: DiamondState) {
        if (state.processing || state.failed || state.level >= this.maxLevel) return;
        state.processing = true;

        try {
            // 获取该节点下一级的残差数据来进行 IDWT 细分
            const residual = await this.onLoadRequest(state.level, state.diamond.id, 0, 'data');
            if (!residual || residual.length === 0) {
                state.processing = false;
                return;
            }

            if (!this.synthesizer) this.synthesizer = await WasmSynthesizer.getInstance();

            // 菱形图中，子节点可能只有 d0(NW) 或 d1(SE)
            // Wasm 的 synthesize 能够处理任一为 null 的镜像情况
            const d0 = state.data[0];
            const d1 = state.data[1];
            if (!d0 && !d1) {
                state.processing = false;
                return;
            }

            const childrenTriangles = this.synthesizer.synthesize(d0, d1, residual, this.patchDim, 0);

            if (!childrenTriangles) {
                state.failed = true;
                state.processing = false;
                return;
            }

            let synthIdx = 0;
            // Wasm 返回顺序：0:W, 1:N, 2:S, 3:E (对应各孩子的 Patch)
            for (let i = 0; i < 2; i++) {
                // i=0 对应的孩子(00, 01)其有效数据派生自父节点的 data[0] (NW)
                // i=1 对应的孩子(10, 11)其有效数据派生自父节点的 data[1] (SE)
                const parentFragValid = state.hasFragment[i];

                for (let j = 0; j < 2; j++) {
                    const isCylindrical = Object.getPrototypeOf(this.transform).constructor.name === 'CylindricalTransform';
                    const child = isCylindrical
                        ? state.diamond.canonicalCylindricalChildDiamond(i, j)
                        : state.diamond.canonicalPlanarChildDiamond(i, j);

                    const cidStr = child.id.toString();

                    const childData = childrenTriangles[synthIdx++];

                    let cState = this.diamondMapByLevel[state.level + 1].get(cidStr);
                    if (!cState) {
                        cState = {
                            diamond: child,
                            isLeaf: true,
                            hasFragment: [false, false],
                            data: [null, null],
                            level: state.level + 1,
                            failed: false,
                            processing: false,
                            visible: false
                        };
                        this.diamondMapByLevel[state.level + 1].set(cidStr, cState);
                    }

                    if (parentFragValid && childData && childData.length > 0) {
                        // 子节点接收的 Patch 可能是其 NW (0) 或 SE (1) 三角形
                        // 必须根据子节点与父节点的位置对应关系放入正确的 fragment，并且检查物理合法性
                        const fragIdx = child.fragmentIdDerivingFromParent(state.diamond.id);
                        if (child.isValidFragment(fragIdx)) {
                            cState.data[fragIdx] = childData;
                            cState.hasFragment[fragIdx] = true;
                        } else {
                            cState.data[fragIdx] = null;
                            cState.hasFragment[fragIdx] = false;
                        }

                        // Load texture for this child if available and not already loaded
                        if (this.dataSource.fetchTexture && cState.textureBitmap0 === undefined && cState.textureBitmap1 === undefined && !cState.processing) {
                            const childLevel = state.level + 1;
                            const odd = (childLevel % 2) !== 0;
                            const qLevel = Math.floor(childLevel / 2);

                            // 奇数层可能跨越两个四叉树纹理象限！
                            // Patch 0 -> 从 corners[1] 继承
                            // Patch 1 -> 从 corners[3] 继承
                            const targetId0 = odd ? child.corners[1] : child.id;
                            const targetId1 = odd ? child.corners[3] : child.id;

                            const t_lxy0 = levelXyFromDiamond(qLevel, targetId0);
                            const t_lxy1 = levelXyFromDiamond(qLevel, targetId1);

                            // 分别请求每个片段的贴图
                            const texPromise0 = child.isValidFragment(0) ? this.dataSource.fetchTexture(t_lxy0[0], t_lxy0[1], t_lxy0[2], 'data') : Promise.resolve(null);
                            const texPromise1 = child.isValidFragment(1) ? this.dataSource.fetchTexture(t_lxy1[0], t_lxy1[1], t_lxy1[2], 'data') : Promise.resolve(null);

                            Promise.all([texPromise0, texPromise1]).then(([tex0, tex1]) => {
                                cState!.textureBitmap0 = tex0;
                                cState!.textureBitmap1 = tex1;
                                if (tex0) cState!.textureMatrixPatch0 = getTextureMatrix(odd, t_lxy0, t_lxy0, child.corners[0], child.corners[2], 0);
                                if (tex1) cState!.textureMatrixPatch1 = getTextureMatrix(odd, t_lxy1, t_lxy1, child.corners[0], child.corners[2], 1);
                                this.needsUpdate = true;
                            });
                        }

                    }
                }
            }
            state.isLeaf = false;
            state.processing = false;
            this.needsUpdate = true;
        } catch (e) {
            console.error("[Scheduler] Refine failed:", e);
            state.failed = true;
            state.processing = false;
            this.needsUpdate = true;
        }
    }

    private coarsenNode(state: DiamondState) {
        if (state.isLeaf || state.processing) return;
        state.isLeaf = true;
    }

    private needsUpdate = true;
    private lastCameraPos: Vec3 = vec3.create();
    private lastVpMatrix: Mat4 = mat4.create();

    update(cameraPos: Vec3, vpMatrix: Mat4) {
        let cameraMoved = false;
        if (vec3.distSq(cameraPos, this.lastCameraPos) > 1e-4) cameraMoved = true;
        if (!cameraMoved) {
            for (let i = 0; i < 16; i++) {
                if (Math.abs(vpMatrix[i] - this.lastVpMatrix[i]) > 1e-6) {
                    cameraMoved = true;
                    break;
                }
            }
        }
        if (cameraMoved) {
            vec3.copy(cameraPos, this.lastCameraPos);
            mat4.copy(vpMatrix, this.lastVpMatrix);
            this.needsUpdate = true;
        }

        // Trigger update if camera moved or an async task completed
        if (!this.needsUpdate) return;
        this.needsUpdate = false;

        const frustum = new Frustum(vpMatrix);
        for (let l = 0; l <= this.maxLevel; l++) {
            for (const s of this.diamondMapByLevel[l].values()) {
                s.visible = false;
            }
        }
        const rootIdList = Array.from(this.diamondMapByLevel[0].keys());
        if (rootIdList.length === 0) return;

        for (const rootId of rootIdList) {
            const rootState = this.diamondMapByLevel[0].get(rootId);
            if (rootState) {
                this.traverse(rootState, cameraPos, frustum);
            }
        }
    }

    private traverse(state: DiamondState, cameraPos: Vec3, frustum: Frustum) {
        const center = this.transform.gridToLocal(state.diamond.center);
        const p0 = this.transform.gridToLocal(state.diamond.corners[0]);
        const size = vec3.dist(center, p0);

        // Frustum Culling - for Spherical maps, volume spans all axes
        const safeSize = size * 1.5 + 20000; // Account for arc curvature and max terrain height (e.g. 20km)
        const min = vec3.create(center[0] - safeSize, center[1] - safeSize, center[2] - safeSize);
        const max = vec3.create(center[0] + safeSize, center[1] + safeSize, center[2] + safeSize);
        if (!frustum.intersectsBox(min, max)) return;

        if (state.isLeaf) {
            state.visible = true;
            if (this.strategy.shouldSplit(center, size, cameraPos, state)) {
                this.refineNode(state);
            }
        } else {
            if (this.strategy.shouldMerge(center, size, cameraPos, state)) {
                this.coarsenNode(state);
                state.visible = true;
            } else {
                const children = this.getChildren(state);
                if (children.length > 0) {
                    for (const child of children) this.traverse(child, cameraPos, frustum);
                    // 菱形图中，节点可能只有2个有效子节点（另2个来自另一个父节点）
                    // 如果子节点不全，仍需渲染父节点来填补缺失区域
                    if (children.length < 4) {
                        state.visible = true;
                    }
                } else {
                    state.visible = true;
                }
            }
        }
    }

    private getChildren(state: DiamondState): DiamondState[] {
        const list: DiamondState[] = [];
        const level = state.level + 1;
        if (level > this.maxLevel) return [];
        for (let i = 0; i < 2; i++) {
            for (let j = 0; j < 2; j++) {
                const cid = state.diamond.childId(i, j).toString();
                const child = this.diamondMapByLevel[level].get(cid);
                // 菱形图的子节点可能只有一半数据（另一半来自另一个父节点）
                // 只要有至少一个 fragment 就允许遍历
                if (child && (child.data[0] !== null || child.data[1] !== null)) {
                    list.push(child);
                }
            }
        }
        return list;
    }

    getVisibleNodes(): DiamondState[] {
        const list: DiamondState[] = [];
        for (let l = 0; l <= this.maxLevel; l++) {
            for (const s of this.diamondMapByLevel[l].values()) {
                if (s.visible && !s.failed) {
                    if (s.data[0] || s.data[1]) list.push(s);
                }
            }
        }
        return list;
    }
}

export function getTextureMatrix(odd: boolean, d_level_xy: number[], stack_level_xy: number[], dc0: number[], dc1: number[], patch_id: number): number[] {
    // In our TypeScript implementation, d_level_xy[0] and stack_level_xy[0] are ALREADY the quadtree levels (e.g. qLevel).
    // Ratman originally stored the geometry level here and did / 2, but we don't need to.
    const half_diamond_level = d_level_xy[0];
    const delta_level = half_diamond_level - stack_level_xy[0];
    const zoom_factor = 1 << delta_level;
    const scale = 1.0 / zoom_factor;

    const x0 = dc0[0]; const y0 = dc0[1];
    const x1 = dc1[0]; const y1 = dc1[1];

    let K = 0;
    if (odd) {
        let t_back_x = 0; let t_back_y = 0;
        if (x0 === x1) {
            if (y0 < y1) { K = 0; t_back_x = patch_id === 0 ? 1.0 : 0.0; t_back_y = 0.5; }
            else { K = 2; t_back_x = patch_id === 0 ? 0.0 : 1.0; t_back_y = 0.5; }
        } else {
            if (x0 < x1) { K = 1; t_back_x = 0.5; t_back_y = patch_id === 0 ? 0.0 : 1.0; }
            else { K = 3; t_back_x = 0.5; t_back_y = patch_id === 0 ? 1.0 : 0.0; }
        }

        const tr_x = d_level_xy[1] * scale - stack_level_xy[1];
        const tr_y = d_level_xy[2] * scale - stack_level_xy[2];
        const invsqrt2 = 1.0 / Math.sqrt(2.0);

        let m = mat3.identity();
        mat3.translate(m, [tr_x, tr_y], m);
        mat3.scale(m, [scale, scale], m);
        mat3.translate(m, [t_back_x, t_back_y], m);
        mat3.scale(m, [invsqrt2, invsqrt2], m);
        mat3.rotate(m, 0.785398163 - K * 1.570796327, m);
        mat3.translate(m, [-0.5, -0.5], m);
        return [...m];
    } else {
        if (x0 < x1) {
            if (y0 < y1) { K = 0; } else { K = 3; }
        } else {
            if (y0 < y1) { K = 1; } else { K = 2; }
        }

        const tr_x = d_level_xy[1] * scale - stack_level_xy[1];
        const tr_y = d_level_xy[2] * scale - stack_level_xy[2];

        let m = mat3.identity();
        mat3.translate(m, [tr_x, tr_y], m);
        mat3.scale(m, [scale, scale], m);
        mat3.translate(m, [0.5, 0.5], m);
        mat3.rotate(m, K * 1.570796327, m);
        mat3.translate(m, [-0.5, -0.5], m);
        return [...m];
    }
}

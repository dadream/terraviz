import { initWasm, getWasm } from './wasm_loader';

/**
 * WasmSynthesizer 封装了与 Terraviz Wasm 核心的交互逻辑。
 * 终极稳定版：解决算术解码器 runaway 预读和内存视图失效。
 */
export class WasmSynthesizer {
    private static instance: WasmSynthesizer | null = null;

    private constructor() { }

    public static async getInstance(): Promise<WasmSynthesizer> {
        if (!WasmSynthesizer.instance) {
            await initWasm();
            WasmSynthesizer.instance = new WasmSynthesizer();
        }
        return WasmSynthesizer.instance;
    }

    public decode(data: Uint8Array): Int32Array | null {
        const mod = getWasm();

        // 1. 分配巨大的 Padding (2KB)
        // 算术解码器在寻找流终止符时可能会过度读取 10-100 字节
        const padding = 2048;
        const totalSize = data.length + padding;

        // 分配内存。注意：_malloc 可能触发堆增长
        const ptr = mod._malloc(totalSize);
        if (!ptr) return null;

        try {
            // 2. 核心：必须重新获取 HEAPU8 视图，因为 malloc 可能导致 buffer 扩容失效
            const heap = new Uint8Array(mod.HEAPU8.buffer);

            // 3. 防御性清零 Padding 区并写入数据
            heap.fill(0, ptr, ptr + totalSize);
            heap.set(data, ptr);

            // 4. 调用 Wasm 解码。Wasm 内部已知 padding 存在
            const resultJS = (mod as any).decode_height_tile(ptr, totalSize);

            if (!resultJS || resultJS.length === 0) {
                return null;
            }

            // 5. 包装结果。resultJS 已经是深拷贝后的普通 JS Array
            return new Int32Array(resultJS);
        } catch (e) {
            console.error("[WasmSynthesizer] Fatal Decode Exception:", e);
            return null;
        } finally {
            mod._free(ptr);
        }
    }

    public synthesize(
        d0: Int32Array | null,
        d1: Int32Array | null,
        residualData: Int32Array,
        patchDim: number = 64,
        mode: number = 0
    ): [Int32Array, Int32Array, Int32Array, Int32Array] | null {
        const mod = getWasm();

        try {
            const resultArrays = (mod as any).synthesize_children_v3(
                d0 ? Array.from(d0) : null,
                d1 ? Array.from(d1) : null,
                Array.from(residualData),
                patchDim,
                mode
            );

            if (!resultArrays || resultArrays.length !== 4) return null;

            return [
                new Int32Array(resultArrays[0]),
                new Int32Array(resultArrays[1]),
                new Int32Array(resultArrays[2]),
                new Int32Array(resultArrays[3])
            ];
        } catch (e) {
            console.error("[WasmSynthesizer] Synthesis failed:", e);
            return null;
        }
    }

    public computeNormals(vertices: Float32Array, width: number): Float32Array | null {
        const mod = getWasm();
        try {
            // 注意：Wasm 接口接收普通 JS 数组
            const resultJS = (mod as any).compute_normals_only(Array.from(vertices), width);
            if (!resultJS) return null;
            return new Float32Array(resultJS);
        } catch (e) {
            console.error("[WasmSynthesizer] Normal calculation failed:", e);
            return null;
        }
    }
}

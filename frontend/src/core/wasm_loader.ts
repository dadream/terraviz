// Wasm 模块的类型定义
interface TerravizModule {
    _malloc(size: number): number;
    _free(ptr: number): void;
    HEAPU8: Uint8Array;
    HEAP32: Int32Array;
    decode_height_tile(ptr: number, size: number): any;
    synthesize_children(parentData: any, residualData: any, patchDim: number): any;
}

declare global {
    interface Window {
        createTerravizModule: (options?: any) => Promise<TerravizModule>;
    }
}

let wasmInstance: TerravizModule | null = null;
let scriptLoadingPromise: Promise<void> | null = null;

/**
 * 确保 Wasm 脚本被加载且全局 factory 函数可用。
 */
async function ensureScriptLoaded(): Promise<void> {
    if (typeof window.createTerravizModule === 'function') return;
    if (scriptLoadingPromise) return scriptLoadingPromise;

    scriptLoadingPromise = new Promise((resolve, reject) => {
        console.log("[WasmLoader] Injecting script tag for /terraviz_core.js");
        const script = document.createElement('script');
        // 增加时间戳避免浏览器缓存或 Vite 500 错误引发的持久故障
        script.src = `/terraviz_core.js?t=${Date.now()}`;
        script.async = true;
        
        script.onload = () => {
            if (typeof window.createTerravizModule === 'function') {
                console.log("[WasmLoader] Script loaded successfully");
                resolve();
            } else {
                reject(new Error("Script loaded but window.createTerravizModule is missing"));
            }
        };
        
        script.onerror = () => {
            scriptLoadingPromise = null; // 允许重试
            reject(new Error("Failed to load Wasm JS from server"));
        };
        
        document.head.appendChild(script);
    });

    return scriptLoadingPromise;
}

export async function initWasm(): Promise<TerravizModule> {
    if (wasmInstance) return wasmInstance;

    try {
        await ensureScriptLoaded();
        
        // 调用 factory 函数
        // 由于开启了 MODULARIZE，它返回一个 Promise
        wasmInstance = await window.createTerravizModule({
            // 指定 wasm 文件路径，防止加载器在子目录下寻找
            locateFile: (path: string) => {
                if (path.endsWith('.wasm')) return '/terraviz_core.wasm';
                return path;
            }
        });
        
        console.log("Wasm Initialized via UMD factory");
        return wasmInstance!;
    } catch (e) {
        console.error("Failed to initialize Wasm:", e);
        throw e;
    }
}

export function getWasm(): TerravizModule {
    if (!wasmInstance) throw new Error("Wasm not initialized. Call initWasm() first.");
    return wasmInstance;
}

export function decodeDiamond(data: Uint8Array): Int32Array | null {
    const mod = getWasm();
    const ptr = mod._malloc(data.length);
    if (!ptr) return null;

    try {
        mod.HEAPU8.set(data, ptr);
        const resultJS = (mod as any).decode_height_tile(ptr, data.length);
        if (!resultJS) return null;
        return new Int32Array(resultJS);
    } catch (e) {
        console.error("Decode failed:", e);
        return null;
    } finally {
        mod._free(ptr);
    }
}

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
// 直接引入 Emscripten 生成的 JS 模块
import createModule from '../../public/terraviz_core.js';

describe('Wasm Core', () => {
    let wasm: any;

    beforeAll(async () => {
        // 在 Vitest (Node) 环境下，手动读取 wasm 文件并传递
        const wasmPath = path.resolve(__dirname, '../../public/terraviz_core.wasm');
        const wasmBinary = fs.readFileSync(wasmPath);
        wasm = await createModule({ wasmBinary });
        console.log("Wasm Object Type:", typeof wasm);
        console.log("Wasm Module Keys:", Object.keys(wasm));
        for (const key in wasm) {
            if (key.includes('decode') || key.includes('synthesize') || key.includes('malloc') || key.includes('test')) {
                console.log(`Found relevant key: ${key}`);
            }
        }
    });

    it('should initialize successfully', () => {
        expect(wasm).toBeDefined();
        expect(wasm._malloc).toBeDefined();
        expect(wasm.decode_height_tile).toBeDefined();
    });

    it('should handle memory allocation', () => {
        const size = 1024;
        const ptr = wasm._malloc(size);
        expect(ptr).toBeGreaterThan(0);
        
        // 写入数据
        wasm.HEAPU8[ptr] = 123;
        expect(wasm.HEAPU8[ptr]).toBe(123);
        
        wasm._free(ptr);
    });
});

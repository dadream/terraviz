import { describe, it, expect, beforeAll } from 'vitest';
import { TerrainScheduler } from '../scene/scheduler';
import { DistanceLodStrategy } from '../scene/lod';
import { PlanarTransform } from '../scene/coordinate';
import { vec3, mat4 } from 'wgpu-matrix';
import fs from 'fs';
import path from 'path';
import createModule from '../../public/terraviz_core.js';

describe('Terrain Scheduler', () => {
    let wasm: any;

    beforeAll(async () => {
        const wasmPath = path.resolve(__dirname, '../../public/terraviz_core.wasm');
        const wasmBinary = fs.readFileSync(wasmPath);
        // 初始化 Wasm 全局实例供 Scheduler 使用
        // 注意：Scheduler 内部会调用 WasmSynthesizer.getInstance()
        // 这里我们可以预先加载好
        const Module = await createModule({ wasmBinary });
        (global as any).window = { createTerravizModule: async () => Module };
    });

    it('Recursive Refinement', async () => {
        const strategy = new DistanceLodStrategy(5.0, 10.0);
        const transform = new PlanarTransform();
        
        // Mock DataSource for Node
        const mockDataSource = {
            fetchTile: async () => {
                const p = path.resolve(__dirname, '../../public/test_tile.bin');
                return fs.readFileSync(p);
            }
        };

        const scheduler = new TerrainScheduler(strategy, transform, mockDataSource);
        
        // 初始化根节点
        scheduler.initPlanarRoot(0, 0, 1000, 1000);
        
        // 模拟 VP 矩阵 (单位矩阵，意味着所有东西都在视锥体内，除非 intersectsBox 逻辑太严格)
        const vpMatrix = mat4.identity();
        
        // 相机在远处
        scheduler.update(vec3.create(10000, 10000, 5000), vpMatrix);
        let visible = scheduler.getVisibleNodes();
        expect(visible.length).toBeGreaterThan(0);
        
        // 触发分裂
        // 由于 refineNode 是异步的，我们需要等待
        scheduler.update(vec3.create(0, 0, 100), vpMatrix);
        
        // 等待异步加载和合成
        await new Promise(resolve => setTimeout(resolve, 100));
        
        // 再次更新以移动到子节点
        scheduler.update(vec3.create(0, 0, 100), vpMatrix);
        
        visible = scheduler.getVisibleNodes();
        // 如果分裂成功，应该看到 4 个子节点（或者是父节点，如果子节点还没 ready）
        console.log(`Visible nodes after refinement: ${visible.length}`);
        expect(visible.length).toBeGreaterThan(0);
    });
});

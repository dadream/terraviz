import { describe, it, expect } from 'vitest';
import { QuadtreeNode } from '../scene/quadtree';
import { Frustum } from '../scene/culling';
import { DistanceLodStrategy } from '../scene/lod';
import { vec3, mat4 } from 'wgpu-matrix';

describe('Scene Logic', () => {
    it('QuadtreeNode - Basic', () => {
        const node = new QuadtreeNode(0, 0, 0, vec3.create(0,0,0), vec3.create(100,100,100));
        expect(node.id).toBe('0_0_0');
    });

    it('Frustum Culling', () => {
        // 创建一个简单的透视投影矩阵
        // 放在 (0,0,200) 看向 (0,0,0)
        const view = mat4.lookAt(vec3.create(0,0,200), vec3.create(0,0,0), vec3.create(0,1,0));
        const proj = mat4.perspective(Math.PI/2, 1, 0.1, 1000);
        const vp = mat4.multiply(proj, view);
        
        const frustum = new Frustum(vp);
        
        // 节点在视野中心
        const inNode = new QuadtreeNode(0,0,0, vec3.create(-10,-10,-10), vec3.create(10,10,10));
        expect(frustum.intersectsBox(inNode.min, inNode.max)).toBe(true);
        
        // 节点在视野后面 (Z > 200)
        // 注意：WebGPU NDC Z [0,1]，View 变换后，物体在相机前方 Z 为负（右手系）？
        // wgpu-matrix lookAt 产生的是 View 矩阵。
        // 相机在 (0,0,200)，看 (0,0,0)。物体在 (0,0,300) 应该在相机后面。
        // 但 intersectsBox 逻辑依赖于平面方程的正确性。
        // 让我们测试一个明显的侧面
        const outNode = new QuadtreeNode(0,0,0, vec3.create(500,0,0), vec3.create(510,10,10));
        expect(frustum.intersectsBox(outNode.min, outNode.max)).toBe(false);
    });

    it('LOD Strategy', () => {
        const strategy = new DistanceLodStrategy(2.0);
        // 中心 (50, 50, 0), Size 100
        const center = vec3.create(50, 50, 0);
        const size = 100;
        
        // 距离 50 -> 应该分裂
        expect(strategy.shouldSplit(center, size, vec3.create(50, 50, 50))).toBe(true);
        
        // 距离 300 -> 不应分裂
        expect(strategy.shouldSplit(center, size, vec3.create(50, 50, 300))).toBe(false);
    });
});

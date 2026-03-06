import { Mat4, Vec3, vec3, vec4 } from 'wgpu-matrix';
import { QuadtreeNode } from './quadtree';

// 视锥体包含 6 个平面
export class Frustum {
    planes: Float32Array[] = []; // 6 个 vec4 (a, b, c, d) -> ax + by + cz + d = 0

    constructor(vpMatrix: Mat4) {
        this.update(vpMatrix);
    }

    update(m: Mat4) {
        // 提取平面方程，参考 Gribb/Hartmann 方法
        // Left:   m.row4 + m.row1
        // Right:  m.row4 - m.row1
        // Bottom: m.row4 + m.row2
        // Top:    m.row4 - m.row2
        // Near:   m.row4 + m.row3
        // Far:    m.row4 - m.row3
        
        // 注意：WebGPU 的 NDC 是 [0, 1] for Z，这与 OpenGL [-1, 1] 不同。
        // wgpu-matrix 可能处理了这点，但手动提取平面时需小心。
        // 假设 wgpu-matrix 的 projection 生成的是 WebGPU 兼容的矩阵。
        // 那么 Near 平面应该是 row3 (z) 而不是 row4 + row3?
        // 让我们查阅一下标准 WebGPU 视锥体提取。
        // WebGPU Z range [0, 1].
        // Near: z >= 0 -> row3 >= 0
        // Far:  z <= w -> row3 <= row4 -> row4 - row3 >= 0
        
        // 简化起见，我们先实现通用的提取逻辑
        const planes = [
            // Left (w + x)
            vec4.create(m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]),
            // Right (w - x)
            vec4.create(m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]),
            // Bottom (w + y)
            vec4.create(m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]),
            // Top (w - y)
            vec4.create(m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]),
            // Near (z) -> WebGPU: z >= 0
            vec4.create(m[2], m[6], m[10], m[14]),
            // Far (w - z) -> WebGPU: z <= w
            vec4.create(m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]),
        ];

        // 归一化平面
        this.planes = planes.map(p => {
            const len = Math.sqrt(p[0]*p[0] + p[1]*p[1] + p[2]*p[2]);
            return vec4.create(p[0]/len, p[1]/len, p[2]/len, p[3]/len);
        });
    }

    // 测试 AABB 是否在视锥体内
    // 返回 true 如果相交或包含
    intersectsBox(min: Vec3, max: Vec3): boolean {
        for (let i = 0; i < 6; i++) {
            const p = this.planes[i];
            
            // 找到 AABB 上距离平面法线最远的点 (p-vertex)
            // 如果这个点都在平面后面（负半空间），则 AABB 完全在外部
            const px = p[0] > 0 ? max[0] : min[0];
            const py = p[1] > 0 ? max[1] : min[1];
            const pz = p[2] > 0 ? max[2] : min[2];

            const dist = p[0]*px + p[1]*py + p[2]*pz + p[3];
            
            if (dist < 0) {
                return false; // Outside
            }
        }
        return true;
    }
}

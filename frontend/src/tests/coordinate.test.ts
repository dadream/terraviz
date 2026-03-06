import { describe, it, expect } from 'vitest';
import { SphericalTransform } from '../scene/coordinate';
import { vec3 } from 'wgpu-matrix';

describe('Spherical Transform', () => {
    it('Round Trip', () => {
        const transform = new SphericalTransform();
        const radius = (transform as any).radius;
        const max = 1 << 28; // GRID_COORD_MAX

        // 测试点：北极 (0, 0, MAX)
        // 归一化 -> (0, 0, 1)
        // XYZ -> (0, 0, radius)
        const northPoleGrid: [number, number, number] = [0, 0, max];
        const northPoleXYZ = transform.gridToLocal(northPoleGrid);
        
        expect(northPoleXYZ[0]).toBeCloseTo(0);
        expect(northPoleXYZ[1]).toBeCloseTo(0);
        expect(northPoleXYZ[2]).toBeCloseTo(radius);
        
        const backToGrid = transform.localToGrid(northPoleXYZ);
        expect(backToGrid[0]).toBe(0);
        expect(backToGrid[1]).toBe(0);
        // JS 浮点精度可能导致最后一位有微小差异，但整数舍入后应一致
        expect(backToGrid[2]).toBe(max);
    });

    it('Equator Point', () => {
        const transform = new SphericalTransform();
        const max = 1 << 28;
        
        // 赤道某点 (MAX, 0, 0)
        const pGrid: [number, number, number] = [max, 0, 0];
        const pXYZ = transform.gridToLocal(pGrid);
        
        expect(pXYZ[0]).toBeCloseTo(6378137.0);
        expect(pXYZ[1]).toBeCloseTo(0);
        expect(pXYZ[2]).toBeCloseTo(0);
    });
});

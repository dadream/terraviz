import { describe, it, expect } from 'vitest';
import { GridDiamond, createGridPoint, isEqual } from '../scene/diamond';

describe('Diamond Logic', () => {
    it('Midpoint', () => {
        // 0,0,0 和 10,10,10 的中点 -> 5,5,5
        const d = new GridDiamond(
            createGridPoint(0,0,0), 
            createGridPoint(10,0,0), 
            createGridPoint(10,10,0), 
            createGridPoint(0,10,0)
        );
        const id = d.id;
        expect(id).toEqual([5, 5, 0]);
    });

    it('Child Generation (Planar)', () => {
        // 一个正方形 (0,0) - (100,100)
        // Diamond 的四个角点应该是正方形的四边中点？
        // 不，Diamond 的 corners[0] 和 [2] 是长轴。
        // 假设是一个覆盖整个正方形的 Diamond。
        // c0=(0,0), c2=(100,100), c1=(100,0), c3=(0,100)
        // 中心 id = (50, 50)
        
        const c0 = createGridPoint(0, 0, 0);
        const c1 = createGridPoint(100, 0, 0);
        const c2 = createGridPoint(100, 100, 0);
        const c3 = createGridPoint(0, 100, 0);
        
        const d = new GridDiamond(c0, c1, c2, c3);
        
        // Child(0, 0)
        // Child Center = Mid(c0, c1) = (50, 0)
        const child00 = d.canonicalPlanarChildDiamond(0, 0);
        expect(child00.id).toEqual([50, 0, 0]);
        
        // 验证 Child 的 corners
        // Child 0: corners 1, id, 0, other
        // c1=(100,0), id=(50,50), c0=(0,0)
        // other = childCenter + (childCenter - center)
        // childCenter=(50,0), center=(50,50) -> diff=(0, -50)
        // other = (50,0) + (0,-50) = (50, -50)
        
        expect(child00.corners[0]).toEqual(c1);
        expect(child00.corners[1]).toEqual(d.id);
        expect(child00.corners[2]).toEqual(c0);
        expect(child00.corners[3]).toEqual([50, -50, 0]);
    });
});

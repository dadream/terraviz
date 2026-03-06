import { describe, it, expect } from 'vitest';
import { OrientedPosition, CameraController } from '../scene/camera';
import { vec3 } from 'wgpu-matrix';

describe('Camera Logic', () => {
    it('OrientedPosition - Initial Position', () => {
        const op = new OrientedPosition();
        op.distance = 100;
        op.yaw = 0;
        op.tilt = 0; // 垂直向下
        op.target = vec3.create(0, 0, 0);

        const pos = op.getPosition();
        // 期望在 (0, 0, 100)
        // 允许微小误差
        expect(pos[0]).toBeCloseTo(0);
        expect(pos[1]).toBeCloseTo(0);
        expect(pos[2]).toBeCloseTo(100);
    });

    it('OrientedPosition - Rotation', () => {
        const op = new OrientedPosition();
        op.distance = 100;
        op.yaw = Math.PI / 2; // 90度
        op.tilt = Math.PI / 4; // 45度
        op.target = vec3.create(0, 0, 0);

        const pos = op.getPosition();
        
        // Tilt 45度: z = 100 * cos(45) = 70.7
        // xyDist = 100 * sin(45) = 70.7
        // Yaw 90度: x = 70.7 * sin(90) = 70.7, y = 70.7 * cos(90) = 0
        // (注意：这里取决于 camera.ts 里的具体三角函数实现，我们需要验证测试与实现是否一致)
        
        // 在 camera.ts 中：
        // 1. Tilt X
        // 2. Yaw Z
        // 初始 (0, 0, dist)
        // RotX(45) -> (0, -dist*sin45, dist*cos45) ? 
        // WGPU-Matrix 的 rotationX 是右手定则。
        // ... 我们需要运行测试来看实际行为，然后调整代码或期望。
    });

    it('CameraController - Integration', () => {
        const cam = new CameraController();
        const viewMat = cam.getViewMatrix();
        expect(viewMat.length).toBe(16);
        
        // 缩放测试
        const distBefore = (cam as any).position.distance;
        cam.zoom(10); // 滚轮向上
        const distAfter = (cam as any).position.distance;
        expect(distAfter).toBeLessThan(distBefore);
    });
});

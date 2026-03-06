import { mat4, vec3, Mat4, Vec3 } from 'wgpu-matrix';

export class OrientedPosition {
    // 目标点 (LookAt 目标)
    public target: Vec3;
    // 距离目标点的距离
    public distance: number;
    // 偏航角 (弧度)
    public yaw: number;
    // 俯仰角 (弧度), 0 = 垂直向下, PI/2 = 水平
    public tilt: number;

    constructor(
        target: Vec3 = vec3.create(0, 0, 0),
        distance: number = 1000.0,
        yaw: number = 0.0,
        tilt: number = 0.0
    ) {
        this.target = target;
        this.distance = distance;
        this.yaw = yaw;
        this.tilt = tilt;
    }

    // 计算相机在世界坐标系中的位置
    public getPosition(): Vec3 {
        // 假设 Z 轴向上 (Z-Up 坐标系，符合 GIS 习惯)
        // 0 yaw, 0 tilt -> 位于 target 正上方

        // 计算局部坐标系下的偏移
        // tilt 是与垂直轴(Z)的夹角
        // 0 -> (0, 0, dist)
        // PI/2 -> (dist, 0, 0)

        const z = this.distance * Math.cos(this.tilt);
        const xyDist = this.distance * Math.sin(this.tilt);

        const x = xyDist * Math.sin(this.yaw);
        const y = xyDist * Math.cos(this.yaw); // 注意：这里可能需要根据具体坐标系调整 sin/cos

        // 假设 yaw 是从 Y 轴开始顺时针旋转? 
        // 让我们遵循标准数学定义：
        // Spherical coordinates:
        // x = r * sin(theta) * cos(phi)
        // y = r * sin(theta) * sin(phi)
        // z = r * cos(theta)
        // 这里 theta = tilt, phi = yaw

        // 修正：如果 Z 是 Up，通常 yaw 是在 XY 平面上的角度
        // 我们可以简单地应用旋转矩阵

        // Start vector: (0, 0, distance) [Up]
        // Rotate by tilt around X axis? No.

        // 让我们构建一个 Transform
        const position = vec3.create(0, 0, this.distance);

        // 1. Tilt (Pitch): Rotate around X axis
        const tiltMat = mat4.rotationX(this.tilt);
        vec3.transformMat4(position, tiltMat, position);

        // 2. Yaw (Heading): Rotate around Z axis
        const yawMat = mat4.rotationZ(this.yaw);
        vec3.transformMat4(position, yawMat, position);

        // 3. Translate to Target
        vec3.add(position, this.target, position);

        return position;
    }

    // 获取视图矩阵 (World -> Camera)
    // planar 模式：地形在 XZ 平面，相机在 Y 轴正上方俾视
    public getViewMatrix(usePlanarView: boolean = false): Mat4 {
        if (usePlanarView) {
            // 平面俾视：增加 Y 坐标 = 高度, Y 轴向上就是相机上向
            const tx = this.target[0];
            const ty = this.target[1];
            const tz = this.target[2];
            const eyeY = ty + this.distance * Math.cos(this.tilt);
            const hDist = this.distance * Math.sin(this.tilt);
            const eyeX = tx + hDist * Math.sin(this.yaw);
            const eyeZ = tz + hDist * Math.cos(this.yaw);
            const eye = vec3.create(eyeX, eyeY, eyeZ);
            const center = vec3.create(tx, ty, tz);
            // up = +Z 就是北, 除非将相机情居正上（可能与辺界块冲）
            let up = vec3.create(0, 0, -1); // 北指向 -Z （PS 数据集 Y 檑射到 -Z）
            const viewDir = vec3.normalize(vec3.sub(center, eye));
            if (Math.abs(viewDir[1]) > 0.99) {
                up = vec3.create(0, 0, -1); // 经典俾视: up = -Z 指向
            }
            return mat4.lookAt(eye, center, up);
        }
        const eye = this.getPosition();
        const center = this.target;

        // 默认 Z-Up
        let up = vec3.create(0, 0, 1);

        // 检查视线是否与 Z 轴过于接近（平行）
        const viewDir = vec3.normalize(vec3.sub(center, eye));
        if (Math.abs(vec3.dot(viewDir, up)) > 0.99) {
            // 如果垂直向下看，将 Up 设为 Y 轴 (North)
            up = vec3.create(0, 1, 0);
        }

        return mat4.lookAt(eye, center, up);
    }
}

export class CameraController {
    public position: OrientedPosition;
    public aspect: number = 1.0;
    public fov: number = (45 * Math.PI) / 180;
    public near: number = 1.0;
    public far: number = 1000000.0;
    public usePlanarView: boolean = false; // 平面俾视模式 (XZ 平面地形)

    constructor() {
        this.position = new OrientedPosition();
    }

    update(dt: number) {
        // TODO: 处理惯性、平滑等
    }

    // ... (交互接口部分不变)

    getProjectionMatrix(): Mat4 {
        // 在 wgpu-matrix 中，perspective 默认就是针对 WebGPU 的 (Z 从 0 到 1)
        return mat4.perspective(this.fov, this.aspect, this.near, this.far);
    }

    getViewMatrix(): Mat4 {
        return this.position.getViewMatrix(this.usePlanarView);
    }

    getViewProjectionMatrix(): Mat4 {
        return mat4.multiply(this.getProjectionMatrix(), this.getViewMatrix());
    }

    setAspect(aspect: number) {
        this.aspect = aspect;
    }

    getPosition(): Vec3 {
        if (this.usePlanarView) {
            // 平面模式: 眼睛在 Y 轴上方
            const tx = this.position.target[0];
            const ty = this.position.target[1];
            const tz = this.position.target[2];
            const eyeY = ty + this.position.distance * Math.cos(this.position.tilt);
            const hDist = this.position.distance * Math.sin(this.position.tilt);
            const eyeX = tx + hDist * Math.sin(this.position.yaw);
            const eyeZ = tz + hDist * Math.cos(this.position.yaw);
            return vec3.create(eyeX, eyeY, eyeZ);
        }
        return this.position.getPosition();
    }

    // 交互接口
    pan(dx: number, dy: number) {
        const moveSpeed = this.position.distance * 0.001;
        if (this.usePlanarView) {
            // 平面模式: 在 XZ 平面上移动 target
            const right = vec3.create(Math.cos(this.position.yaw), 0, -Math.sin(this.position.yaw));
            const forward = vec3.create(-Math.sin(this.position.yaw), 0, -Math.cos(this.position.yaw));
            const moveR = vec3.scale(right, -dx * moveSpeed);
            const moveF = vec3.scale(forward, dy * moveSpeed);
            vec3.add(this.position.target, moveR, this.position.target);
            vec3.add(this.position.target, moveF, this.position.target);

        } else {
            const forward = vec3.create(Math.sin(this.position.yaw), Math.cos(this.position.yaw), 0);
            const right = vec3.create(Math.cos(this.position.yaw), -Math.sin(this.position.yaw), 0);
            const moveX = vec3.create();
            const moveY = vec3.create();
            vec3.scale(right, -dx * moveSpeed, moveX);
            vec3.scale(forward, dy * moveSpeed, moveY);
            vec3.add(this.position.target, moveX, this.position.target);
            vec3.add(this.position.target, moveY, this.position.target);
        }
    }

    rotate(dYaw: number, dTilt: number) {
        this.position.yaw += dYaw;
        this.position.tilt += dTilt;
        this.position.tilt = Math.max(0.05, Math.min(Math.PI / 2 - 0.01, this.position.tilt));
    }

    zoom(delta: number) {
        const scale = Math.pow(0.95, delta);
        this.position.distance *= scale;
        this.position.distance = Math.max(1.0, this.position.distance);
    }
}

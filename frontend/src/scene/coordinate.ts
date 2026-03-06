import { Vec3, vec3 } from 'wgpu-matrix';
import { GridPoint } from './diamond';

const GRID_SUB_MAX = 28;
const GRID_COORD_MAX = 1 << GRID_SUB_MAX;

export interface CoordinateTransform {
    gridToLocal(gp: GridPoint): Vec3;
    gridToLocalWithHeight(gp: GridPoint, height: number): Vec3;
    gridToLocalF64(gp: GridPoint): number[];
    gridToLocalWithHeightF64(gp: GridPoint, height: number): number[];
    localToGrid(xyz: Vec3): GridPoint;
    localToWorld(xyz: Vec3): Vec3;
    gridToUV(gp: GridPoint): [number, number];
}

export class PlanarTransform implements CoordinateTransform {
    private scale: Vec3;
    private offset: Vec3;

    constructor(scale: Vec3 = vec3.create(1, 1, 1), offset: Vec3 = vec3.create(0, 0, 0)) {
        this.scale = scale;
        this.offset = offset;
    }

    gridToLocal(gp: GridPoint): Vec3 {
        // Flat mode maps native X and Y coordinates to the horizontal XZ ground plane.
        // Y represents elevation, initialized to 0.0.
        return vec3.create(
            gp[0] * this.scale[0] + this.offset[0],
            0.0,
            -(gp[1] * this.scale[1] + this.offset[1]) // map North to -Z for CCW winding
        );
    }

    gridToLocalWithHeight(gp: GridPoint, height: number): Vec3 {
        const p = this.gridToLocal(gp);
        p[1] += height; // Elevation is Y-up
        return p;
    }

    gridToLocalF64(gp: GridPoint): number[] {
        return [
            gp[0] * this.scale[0] + this.offset[0],
            0.0,
            -(gp[1] * this.scale[1] + this.offset[1])
        ];
    }

    gridToLocalWithHeightF64(gp: GridPoint, height: number): number[] {
        const p = this.gridToLocalF64(gp);
        p[1] += height;
        return p;
    }

    localToGrid(xyz: Vec3): GridPoint {
        const H = 1 << 28; // 恢复逻辑标识符
        return [
            Math.round((xyz[0] - this.offset[0]) / this.scale[0]),
            Math.round((xyz[1] - this.offset[1]) / this.scale[1]),
            H
        ];
    }

    localToWorld(xyz: Vec3): Vec3 {
        return xyz;
    }

    gridToUV(gp: GridPoint): [number, number] {
        // Flat map fraction estimation
        const rootW = GRID_COORD_MAX;
        const u = (gp[0] + rootW) / (2 * rootW);
        const v = (gp[1] + rootW) / (2 * rootW);
        return [u, v];
    }
}

export class SphericalTransform implements CoordinateTransform {
    private radius: number;

    constructor(radius: number = 6378137.0) {
        this.radius = radius;
    }

    gridToLocal(gp: GridPoint): Vec3 {
        // 球面模式下需要保留三维信息进行投影，但 gp[2] 的大数值会被 normalize 消除
        const v = vec3.create(gp[0], gp[1], gp[2]);
        const up = vec3.normalize(v);
        return vec3.scale(up, this.radius);
    }

    gridToLocalWithHeight(gp: GridPoint, height: number): Vec3 {
        const v = vec3.create(gp[0], gp[1], gp[2]);
        const up = vec3.normalize(v);
        return vec3.scale(up, this.radius + height);
    }

    gridToLocalF64(gp: GridPoint): number[] {
        const length = Math.sqrt(gp[0] * gp[0] + gp[1] * gp[1] + gp[2] * gp[2]);
        if (length === 0) return [0, 0, 0];
        const s = this.radius / length;
        return [gp[0] * s, gp[1] * s, gp[2] * s];
    }

    gridToLocalWithHeightF64(gp: GridPoint, height: number): number[] {
        const length = Math.sqrt(gp[0] * gp[0] + gp[1] * gp[1] + gp[2] * gp[2]);
        if (length === 0) return [0, 0, 0];
        const s = (this.radius + height) / length;
        return [gp[0] * s, gp[1] * s, gp[2] * s];
    }

    localToGrid(xyz: Vec3): GridPoint {
        const up = vec3.normalize(xyz);
        const ax = Math.abs(up[0]), ay = Math.abs(up[1]), az = Math.abs(up[2]);
        let s = 1.0 / Math.max(ax, ay, az);
        return [
            Math.round(up[0] * s * GRID_COORD_MAX),
            Math.round(up[1] * s * GRID_COORD_MAX),
            Math.round(up[2] * s * GRID_COORD_MAX)
        ];
    }

    localToWorld(xyz: Vec3): Vec3 { return xyz; }

    gridToUV(gp: GridPoint): [number, number] {
        return [0, 0];
    }
}

export class CylindricalTransform implements CoordinateTransform {
    private radius: number;

    constructor(radius: number = 6378137.0) {
        this.radius = radius;
    }

    private getUp(gp: GridPoint): Vec3 {
        // Mirror of Ratman cylindrical_coordinate_transform::uv_from_grid
        // 圆柱体展开为 4 个垂直面: +Z, +X, -Z, -X
        // 在 XZ 平面内，通过主导轴判断所在面
        const rootW = GRID_COORD_MAX;
        const halfRootW = rootW / 2;
        const gridToDeg = 90.0 / rootW;

        // 纬度由 gp[1] 直接映射
        const latDeg = gp[1] * gridToDeg;

        // 面检测：哪个轴 (|gp[0]| vs |gp[2]|) 在 XZ 面主导
        // 使用幅值比较而不是严格相等，确保插值中间点也能正确分配到面
        const absX = Math.abs(gp[0]);
        const absZ = Math.abs(gp[2]);

        let lonGridUnits: number;
        if (absZ >= absX) {
            if (gp[2] >= 0) {
                // +Z 面: lon in [-180, -90]
                lonGridUnits = -2 * rootW + (gp[0] + halfRootW);
            } else {
                // -Z 面: lon in [0, 90]
                lonGridUnits = 0 * rootW + (-gp[0] + halfRootW);
            }
        } else {
            if (gp[0] >= 0) {
                // +X 面: lon in [-90, 0]
                lonGridUnits = -1 * rootW + (-gp[2] + halfRootW);
            } else {
                // -X 面: lon in [90, 180]
                lonGridUnits = 1 * rootW + (gp[2] + halfRootW);
            }
        }

        const lonDeg = lonGridUnits * gridToDeg;

        const deg2rad = Math.PI / 180.0;
        const lon = lonDeg * deg2rad;
        const lat = latDeg * deg2rad;
        const cosLat = Math.cos(lat);

        // Y-up 坐标系的单位法向量
        return vec3.create(
            Math.sin(lon) * cosLat,
            Math.sin(lat),
            Math.cos(lon) * cosLat
        );
    }

    gridToLocal(gp: GridPoint): Vec3 {
        return vec3.scale(this.getUp(gp), this.radius);
    }

    gridToLocalWithHeight(gp: GridPoint, height: number): Vec3 {
        return vec3.scale(this.getUp(gp), this.radius + height);
    }

    gridToLocalF64(gp: GridPoint): number[] {
        const up = this.getUp(gp);
        return [up[0] * this.radius, up[1] * this.radius, up[2] * this.radius];
    }

    gridToLocalWithHeightF64(gp: GridPoint, height: number): number[] {
        const up = this.getUp(gp);
        const r = this.radius + height;
        return [up[0] * r, up[1] * r, up[2] * r];
    }

    localToGrid(xyz: Vec3): GridPoint {
        return [0, 0, 0]; // Stub，仅用于解码流向，不参与碰撞检测
    }

    localToWorld(xyz: Vec3): Vec3 { return xyz; }

    gridToUV(gp: GridPoint): [number, number] {
        // Cylindrical maps exactly via Lat/Lon!
        const rootW = GRID_COORD_MAX;
        const halfRootW = rootW / 2;
        const gridToDeg = 90.0 / rootW;

        const latDeg = gp[1] * gridToDeg;
        const absX = Math.abs(gp[0]);
        const absZ = Math.abs(gp[2]);

        let lonGridUnits: number;
        if (absZ >= absX) {
            if (gp[2] >= 0) {
                lonGridUnits = -2 * rootW + (gp[0] + halfRootW);
            } else {
                lonGridUnits = 0 * rootW + (-gp[0] + halfRootW);
            }
        } else {
            if (gp[0] >= 0) {
                lonGridUnits = -1 * rootW + (-gp[2] + halfRootW);
            } else {
                lonGridUnits = 1 * rootW + (gp[2] + halfRootW);
            }
        }

        const lonDeg = lonGridUnits * gridToDeg;

        // Texture ranges Longitude (-180, 180) to U (0, 1) and Latitude (-90, 90) to V (1, 0)
        let u = (lonDeg + 180.0) / 360.0;
        let v = (90.0 - latDeg) / 180.0; // Inverted for Y-down texture sampling

        // Clamp just in case
        u = Math.max(0.0, Math.min(1.0, u));
        v = Math.max(0.0, Math.min(1.0, v));

        return [u, v];
    }
}
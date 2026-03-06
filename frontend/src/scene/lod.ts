import { Vec3, vec3 } from 'wgpu-matrix';
import { DiamondState } from './scheduler';

export interface LodStrategy {
    shouldSplit(center: Vec3, size: number, cameraPos: Vec3, state?: DiamondState): boolean;
    shouldMerge(center: Vec3, size: number, cameraPos: Vec3, state?: DiamondState): boolean;
}

export class DistanceLodStrategy implements LodStrategy {
    // 分裂阈值因子 (factor * size)
    private splitFactor: number;
    private mergeFactor: number;

    constructor(splitFactor: number = 2.0, mergeFactor: number = 3.0) {
        this.splitFactor = splitFactor;
        this.mergeFactor = mergeFactor;
    }

    shouldSplit(center: Vec3, size: number, cameraPos: Vec3): boolean {
        const dist = vec3.dist(center, cameraPos);
        return dist < size * this.splitFactor;
    }

    shouldMerge(center: Vec3, size: number, cameraPos: Vec3): boolean {
        const dist = vec3.dist(center, cameraPos);
        return dist > size * this.mergeFactor;
    }
}

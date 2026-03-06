import { Vec3, vec3 } from 'wgpu-matrix';

export enum NodeState {
    Unloaded,
    Loading,
    Loaded,
    Failed
}

export class QuadtreeNode {
    public x: number;
    public y: number;
    public level: number;
    public state: NodeState = NodeState.Unloaded;
    
    public children: QuadtreeNode[] | null = null;
    public parent: QuadtreeNode | null = null;
    
    // 包围盒 (Axis Aligned Bounding Box)
    public min: Vec3;
    public max: Vec3;
    
    // 数据引用 (指向 Wasm 解码后的数据，或 GPU Buffer)
    // 暂时用 any 占位
    public data: any = null;

    constructor(x: number, y: number, level: number, min: Vec3, max: Vec3, parent: QuadtreeNode | null = null) {
        this.x = x;
        this.y = y;
        this.level = level;
        this.min = min;
        this.max = max;
        this.parent = parent;
    }

    // 唯一 ID，用于缓存 Key
    get id(): string {
        return `${this.level}_${this.x}_${this.y}`;
    }
}

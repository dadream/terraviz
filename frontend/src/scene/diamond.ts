export type GridPoint = [number, number, number];

export const GRID_SUB_MAX = 28;
export const GRID_COORD_MAX = 1 << GRID_SUB_MAX;
export const min_grid_coord = -GRID_COORD_MAX;
export const max_grid_coord = GRID_COORD_MAX;

export const GRID_MIN = -GRID_COORD_MAX;
export const GRID_MAX = GRID_COORD_MAX;

export function createGridPoint(x: number, y: number, z: number): GridPoint {
    return [x | 0, y | 0, z | 0]; // 强制整数
}

export function midpoint(a: GridPoint, b: GridPoint): GridPoint {
    return [
        ((a[0] + b[0]) / 2) | 0,
        ((a[1] + b[1]) / 2) | 0,
        ((a[2] + b[2]) / 2) | 0
    ];
}

export function addPoints(a: GridPoint, b: GridPoint): GridPoint {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function subPoints(a: GridPoint, b: GridPoint): GridPoint {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function isEqual(a: GridPoint, b: GridPoint): boolean {
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export class GridDiamond {
    public corners: GridPoint[];

    constructor(c0: GridPoint, c1: GridPoint, c2: GridPoint, c3: GridPoint) {
        this.corners = [c0, c1, c2, c3];
    }

    get id(): GridPoint {
        return midpoint(this.corners[0], this.corners[2]);
    }

    get center(): GridPoint {
        return this.id;
    }

    // 获取子节点的 ID (即子 Diamond 的中心点)
    // i, j 取值 0 或 1
    childId(i: number, j: number): GridPoint {
        const idx = 2 * i + j;
        // 逻辑：获取从 corner[idx] 到 corner[idx+1] 的边的中点
        // (idx+1)%4
        const cA = this.corners[idx];
        const cB = this.corners[(idx + 1) % 4];
        return midpoint(cA, cB);
    }

    // 生成子 Diamond
    // otherCorner 是来自相邻 Diamond 的外部点，用于构成子 Diamond 的新角点
    childDiamond(i: number, j: number, otherCorner: GridPoint): GridDiamond {
        const id = this.id;
        const c0 = this.corners[0];
        const c1 = this.corners[1];
        const c2 = this.corners[2];
        const c3 = this.corners[3];

        if (i === 0) {
            if (j === 0) {
                // Child 0: corners 1, id, 0, other
                return new GridDiamond(c1, id, c0, otherCorner);
            } else {
                // Child 1: corners 1, other, 2, id
                return new GridDiamond(c1, otherCorner, c2, id);
            }
        } else {
            if (j === 0) {
                // Child 2: corners 3, id, 2, other
                return new GridDiamond(c3, id, c2, otherCorner);
            } else {
                // Child 3: corners 3, other, 0, id
                return new GridDiamond(c3, otherCorner, c0, id);
            }
        }
    }

    // Which is the fragment idx of this diamond, which derives from parentId? 0 (NW) or 1 (SE)
    fragmentIdDerivingFromParent(parentId: GridPoint): number {
        if (isEqual(parentId, this.corners[1])) {
            return 0;
        } else if (isEqual(parentId, this.corners[3])) {
            return 1;
        } else {
            // Should not happen in a valid Diamond Graph refinement
            console.warn("parentId is not a parent of this diamond", parentId, this.id);
            return 0;
        }
    }

    isValidFragment(i: number): boolean {
        const c = this.corners[2 * i + 1];
        return (
            c[0] >= GRID_MIN && c[0] <= GRID_MAX &&
            c[1] >= GRID_MIN && c[1] <= GRID_MAX &&
            c[2] >= GRID_MIN && c[2] <= GRID_MAX
        );
    }


    // 平面模式下的 Canonical Child
    // 假设是规则网格，可以通过简单的向量计算得出 otherCorner
    canonicalPlanarChildDiamond(i: number, j: number): GridDiamond {
        const center = this.id;
        const childCenter = this.childId(i, j);
        // otherCorner = childCenter + (childCenter - center)
        // 向量：中心 -> 子中心， 延伸一倍就是对角点
        const diff = subPoints(childCenter, center);
        const otherCorner = addPoints(childCenter, diff);

        return this.childDiamond(i, j, otherCorner);
    }

    // 球面模式下的 Canonical Child (边缘折叠与包裹处理)
    canonicalSphericalChildDiamond(i: number, j: number): GridDiamond {
        // 先按平面方式延伸
        const d = this.canonicalPlanarChildDiamond(i, j);

        // 检查两个外围顶点 (1 和 3 号角点) 是否超出魔方边界
        const cToExchange: GridPoint[] = [
            [d.corners[1][0], d.corners[1][1], d.corners[1][2]],
            [d.corners[3][0], d.corners[3][1], d.corners[3][2]]
        ];

        let somethingHasChanged = false;

        for (let idx = 0; idx < 2; ++idx) {
            const c = cToExchange[idx];
            let insideBounds = true;
            let delta = 0;
            let iOut = 0;

            for (iOut = 0; iOut < 3 && insideBounds; ++iOut) {
                if (c[iOut] < GRID_MIN) {
                    delta = GRID_MIN - c[iOut];
                    c[iOut] = GRID_MIN;
                    insideBounds = false;
                } else if (c[iOut] > GRID_MAX) {
                    delta = c[iOut] - GRID_MAX;
                    c[iOut] = GRID_MAX;
                    insideBounds = false;
                }
            }

            if (!insideBounds) {
                // ... logic

                somethingHasChanged = true;
                iOut -= 1; // 回退 iOut 的索引，获取出界的那个维度

                let found = false;
                let i1 = (iOut + 1) % 3;
                while (i1 !== iOut && !found) {
                    if (c[i1] === GRID_MAX) {
                        c[i1] -= delta;
                        found = true;
                    } else if (c[i1] === GRID_MIN) {
                        c[i1] += delta;
                        found = true;
                    } else {
                        i1 = (i1 + 1) % 3;
                    }
                }
            }
        }

        if (somethingHasChanged) {
            return new GridDiamond(d.corners[0], cToExchange[0], d.corners[2], cToExchange[1]);
        } else {
            return d;
        }
    }

    // 圆柱形模式下的 Canonical Child (边缘折叠与包裹处理 - 仅 X与Z方向)
    canonicalCylindricalChildDiamond(i: number, j: number): GridDiamond {
        const gridmin = GRID_MIN / 2;
        const gridmax = GRID_MAX / 2;

        const d = this.canonicalPlanarChildDiamond(i, j);

        const cToExchange: GridPoint[] = [
            [d.corners[1][0], d.corners[1][1], d.corners[1][2]],
            [d.corners[3][0], d.corners[3][1], d.corners[3][2]]
        ];

        let somethingHasChanged = false;

        for (let idx = 0; idx < 2; ++idx) {
            const c = cToExchange[idx];
            let insideBounds = true;
            let delta = 0;
            let iOut = 0;

            // 圆柱下只需要处理 0 (X) 和 2 (Z)
            for (iOut = 0; iOut < 3 && insideBounds; iOut += 2) {
                if (c[iOut] < gridmin) {
                    delta = gridmin - c[iOut];
                    c[iOut] = gridmin;
                    insideBounds = false;
                } else if (c[iOut] > gridmax) {
                    delta = c[iOut] - gridmax;
                    c[iOut] = gridmax;
                    insideBounds = false;
                }
            }

            if (!insideBounds) {
                iOut -= 2;
                const otherIdx = (iOut + 2) % 4; // 0 或 2
                if (c[otherIdx] === gridmax) {
                    c[otherIdx] -= delta;
                } else if (c[otherIdx] === gridmin) {
                    c[otherIdx] += delta;
                } else {
                    console.warn("not found second component to move", c);
                }
                cToExchange[idx] = c;
                somethingHasChanged = true;
            }
        }

        if (somethingHasChanged) {
            return new GridDiamond(d.corners[0], cToExchange[0], d.corners[2], cToExchange[1]);
        } else {
            return d;
        }
    }
}

export function levelXyFromDiamond(quadLevel: number, diamondId: GridPoint): [number, number, number] {
    const root_size = (max_grid_coord - min_grid_coord);
    const id_x = diamondId[0] + max_grid_coord;
    const id_y = diamondId[1] + max_grid_coord;

    // level_tile_width = root_size >> level
    const level_tile_width = root_size >> quadLevel;

    let tile_x = 0;
    let tile_y = 0;
    if (level_tile_width > 0) {
        tile_x = Math.floor(id_x / level_tile_width);
        tile_y = Math.floor(id_y / level_tile_width);
    }
    return [quadLevel, tile_x, tile_y];
}

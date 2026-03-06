import { GridPoint } from '../scene/diamond';

export interface DataSource {
    fetchTile(level: number, id: GridPoint, fragmentIdx: number, layer?: string): Promise<Uint8Array | null>;
    fetchTexture?(z: number, x: number, y: number, layer?: string): Promise<ImageBitmap | null>;
}

export class MockDataSource implements DataSource {
    async fetchTile(level: number, id: GridPoint, fragmentIdx: number): Promise<Uint8Array | null> {
        // Return dummy data (all zeros) for testing structure
        const size = 17 * 17 * 4; // Arbitrary size
        return new Uint8Array(size);
    }
}

export class StaticFileDataSource implements DataSource {
    private url: string;

    constructor(url: string = '/test_tile.bin') {
        this.url = url;
    }

    async fetchTile(level: number, id: GridPoint, fragmentIdx: number, layer?: string): Promise<Uint8Array | null> {
        try {
            // In a real scenario, the URL would depend on level/id.
            // For now, we serve the same test tile for ALL requests to prove the pipeline.
            const response = await fetch(this.url);
            if (!response.ok) {
                console.warn(`Failed to fetch tile: ${response.statusText}`);
                return null;
            }
            const buffer = await response.arrayBuffer();
            return new Uint8Array(buffer);
        } catch (e) {
            console.error("Fetch error:", e);
            return null;
        }
    }
}

export class RestApiDataSource implements DataSource {
    private datasetId: string;
    private baseUrl: string;

    constructor(datasetId: string, baseUrl: string = '/api/v1/dataset') {
        this.datasetId = datasetId;
        this.baseUrl = baseUrl;
    }

    async fetchTexture(z: number, x: number, y: number, layerOverride?: string): Promise<ImageBitmap | null> {
        let layer = layerOverride || 'data';

        const url = `${this.baseUrl}/${this.datasetId}/texture/blob?z=${z}&x=${x}&y=${y}`;
        try {
            const response = await fetch(url);
            if (response.status === 404 || !response.ok) {
                return null;
            }
            const blob = await response.blob();
            // Need ImageBitmap support for WebGPU compatibility without creating <img> dom nodes
            return await createImageBitmap(blob, { colorSpaceConversion: "none" });
        } catch (e) {
            console.warn(`[DataSource] Texture fetch failed for ${url}:`, e);
            return null;
        }
    }

    async fetchTile(level: number, id: GridPoint, fragmentIdx: number, layerOverride?: string): Promise<Uint8Array | null> {
        let layer = layerOverride || 'data';
        // Special handling for Root Diamond (0, 0, 2^28) if layer not specified
        if (!layerOverride && id[0] === 0 && id[1] === 0 && id[2] === 268435456) {
            // Default to root layer for initial load, but allow override for refinement
            // Wait, if we use this for refinement, we want 'data'.
            // If we use this for init, we want 'root'.
            // So we should rely on the caller to specify.
            // But for backward compatibility/simplicity:
            layer = 'data';
        }

        // /api/v1/dataset/{dataset}/terrain/blob?i={i}&j={j}&k={k}&layer={layer}
        const url = `${this.baseUrl}/${this.datasetId}/terrain/blob?i=${id[0]}&j=${id[1]}&k=${id[2]}&layer=${layer}`;

        try {
            console.log(`[DataSource] Fetching: ${url}`);
            const response = await fetch(url);
            if (response.status === 404) {
                // It is normal for some tiles to be missing (not refined yet or boundary)
                console.warn(`[DataSource] Tile not found: ${url}`);
                return null;
            }
            if (!response.ok) {
                console.warn(`[DataSource] Failed to fetch tile ${url}: ${response.status} ${response.statusText}`);
                return null;
            }
            const buffer = await response.arrayBuffer();
            console.log(`[DataSource] Fetched tile size: ${buffer.byteLength}`);
            return new Uint8Array(buffer);
        } catch (e) {
            console.error(`Fetch error for ${url}:`, e);
            return null;
        }
    }
}
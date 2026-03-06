// 单例模式管理 GPU Device
export class GPUDeviceManager {
    private static _device: GPUDevice | null = null;
    private static _adapter: GPUAdapter | null = null;
    private static _canvasContext: GPUCanvasContext | null = null;
    private static _format: GPUTextureFormat;

    static async init(canvas: HTMLCanvasElement): Promise<GPUDevice> {
        if (this._device) return this._device;

        if (!navigator.gpu) {
            throw new Error("WebGPU not supported on this browser.");
        }

        const adapter = await navigator.gpu.requestAdapter({
            powerPreference: 'high-performance'
        });

        if (!adapter) {
            throw new Error("No appropriate GPUAdapter found.");
        }
        this._adapter = adapter;

        const device = await adapter.requestDevice();
        this._device = device;

        const context = canvas.getContext('webgpu');
        if (!context) {
            throw new Error("Failed to get WebGPU context.");
        }
        this._canvasContext = context;

        this._format = navigator.gpu.getPreferredCanvasFormat();
        context.configure({
            device: device,
            format: this._format,
            alphaMode: 'opaque'
        });
        
        device.addEventListener('uncapturederror', (event) => {
            console.error('WebGPU Uncaptured Error:', event.error.message);
        });

        return device;
    }

    static get device(): GPUDevice {
        if (!this._device) throw new Error("Device not initialized");
        return this._device;
    }

    static get context(): GPUCanvasContext {
        if (!this._canvasContext) throw new Error("Context not initialized");
        return this._canvasContext;
    }

    static get format(): GPUTextureFormat {
        return this._format;
    }
}

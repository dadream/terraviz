import terrainShader from './shaders/terrain.wgsl?raw';
import { GPUDeviceManager } from './device';

export class TerrainPipeline {
    public pipeline: GPURenderPipeline;
    public bindGroupLayoutUniform: GPUBindGroupLayout;
    public bindGroupLayoutTexture: GPUBindGroupLayout;
    public sampler: GPUSampler;

    constructor(pipeline: GPURenderPipeline, bindGroupLayoutUniform: GPUBindGroupLayout, bindGroupLayoutTexture: GPUBindGroupLayout, sampler: GPUSampler) {
        this.pipeline = pipeline;
        this.bindGroupLayoutUniform = bindGroupLayoutUniform;
        this.bindGroupLayoutTexture = bindGroupLayoutTexture;
        this.sampler = sampler;
    }

    static async create(): Promise<TerrainPipeline> {
        const device = GPUDeviceManager.device;
        const format = GPUDeviceManager.format;

        // 1. Shader Module
        const shaderModule = device.createShaderModule({
            label: 'Terrain Shader',
            code: terrainShader
        });

        // 2. Bind Group Layout
        // Binding 0: Uniforms (ViewProj + Model + Light)
        const bindGroupLayoutUniform = device.createBindGroupLayout({
            entries: [{
                binding: 0,
                visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                buffer: { type: 'uniform', hasDynamicOffset: true }
            }]
        });

        // Binding 1: Texture & Sampler
        const bindGroupLayoutTexture = device.createBindGroupLayout({
            entries: [
                {
                    binding: 0,
                    visibility: GPUShaderStage.FRAGMENT,
                    sampler: { type: 'filtering' }
                },
                {
                    binding: 1,
                    visibility: GPUShaderStage.FRAGMENT,
                    texture: { sampleType: 'float' }
                }
            ]
        });

        // 3. Pipeline Layout
        const pipelineLayout = device.createPipelineLayout({
            bindGroupLayouts: [bindGroupLayoutUniform, bindGroupLayoutTexture]
        });

        // Sampler
        const sampler = device.createSampler({
            magFilter: 'linear',
            minFilter: 'linear',
            mipmapFilter: 'linear',
            addressModeU: 'clamp-to-edge',
            addressModeV: 'clamp-to-edge'
        });

        // 4. Pipeline
        const pipeline = await device.createRenderPipelineAsync({
            layout: pipelineLayout,
            vertex: {
                module: shaderModule,
                entryPoint: 'vs_main',
                buffers: [{
                    // Vertex Buffer 布局: Position(12) + Normal(12) + UV(8) = 32 bytes
                    arrayStride: 32,
                    attributes: [
                        { // Position
                            shaderLocation: 0,
                            offset: 0,
                            format: 'float32x3'
                        },
                        { // Normal
                            shaderLocation: 1,
                            offset: 12,
                            format: 'float32x3'
                        },
                        { // UV
                            shaderLocation: 2,
                            offset: 24,
                            format: 'float32x2'
                        }
                    ]
                }]
            },
            fragment: {
                module: shaderModule,
                entryPoint: 'fs_main',
                targets: [{
                    format: format
                }]
            },
            primitive: {
                topology: 'triangle-list',
                cullMode: 'none'
            },
            depthStencil: {
                depthWriteEnabled: true,
                depthCompare: 'less-equal',
                format: 'depth24plus'
            }
        });

        return new TerrainPipeline(pipeline, bindGroupLayoutUniform, bindGroupLayoutTexture, sampler);
    }
}

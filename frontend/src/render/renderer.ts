import { GPUDeviceManager } from './device';
import { TerrainPipeline } from './pipeline';
import { CameraController } from '../scene/camera';
import { Mat4, mat4, vec3 } from 'wgpu-matrix';
import { RenderableNode, SharedGeometry } from './geometry_manager';

export class TerrainRenderer {
    public pipeline: TerrainPipeline | null = null;
    public uniformBuffer: GPUBuffer | null = null;
    private bindGroup: GPUBindGroup | null = null;
    private depthTexture: GPUTexture | null = null;
    public defaultTextureBindGroup: GPUBindGroup | null = null;

    async init(canvas: HTMLCanvasElement) {
        await GPUDeviceManager.init(canvas);
        this.pipeline = await TerrainPipeline.create();

        // Create 1x1 white fallback texture
        const device = GPUDeviceManager.device;
        const fallbackTexture = device.createTexture({
            size: [1, 1, 1],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
        });
        device.queue.writeTexture(
            { texture: fallbackTexture },
            new Uint8Array([255, 255, 255, 255]),
            { bytesPerRow: 4, rowsPerImage: 1 },
            [1, 1, 1]
        );
        this.defaultTextureBindGroup = device.createBindGroup({
            layout: this.pipeline.bindGroupLayoutTexture,
            entries: [
                { binding: 0, resource: this.pipeline.sampler },
                { binding: 1, resource: fallbackTexture.createView() }
            ]
        });

        this.resize(canvas.width, canvas.height);
    }

    resize(width: number, height: number) {
        const device = GPUDeviceManager.device;
        if (this.depthTexture) this.depthTexture.destroy();
        this.depthTexture = device.createTexture({ size: [width, height], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    }

    render(camera: CameraController, geometryManager: any, nodes: any[]) {
        if (!this.pipeline || !this.depthTexture) return;
        const device = GPUDeviceManager.device;
        const context = GPUDeviceManager.context;

        // Retrieve renderables with the fully constructed pipeline
        const renderables = geometryManager.getRenderables(nodes, this.pipeline);

        // Resize uniform buffer if needed
        const alignedSize = 256;
        const requiredSize = Math.max(renderables.length * alignedSize, 256);

        if (!this.uniformBuffer || this.uniformBuffer.size < requiredSize) {
            if (this.uniformBuffer) this.uniformBuffer.destroy();
            this.uniformBuffer = device.createBuffer({
                size: requiredSize,
                usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
            });
            this.bindGroup = device.createBindGroup({
                layout: this.pipeline.bindGroupLayoutUniform,
                entries: [{
                    binding: 0,
                    resource: {
                        buffer: this.uniformBuffer,
                        offset: 0,
                        size: 256
                    }
                }]
            });
        }

        const proj = camera.getProjectionMatrix();
        const view = camera.getViewMatrix();

        // Remove translation from View Matrix for Camera-Relative Rendering (CRR)
        const viewNoTrans = mat4.copy(view);
        viewNoTrans[12] = 0; viewNoTrans[13] = 0; viewNoTrans[14] = 0;
        const vp = mat4.multiply(proj, viewNoTrans);

        const cameraPos = camera.getPosition();
        const lightDir = new Float32Array([1.0, 1.0, 1.0, 0.0]);
        const tempMat = mat4.create();

        // Write ViewProj (0..15), Model (16..31), Light (32..35), EyePos (36..39)
        const floatCount = alignedSize / 4;
        const uniformData = new Float32Array(renderables.length * floatCount);

        for (let i = 0; i < renderables.length; i++) {
            const node = renderables[i];
            const offset = i * floatCount;

            // ViewProj
            uniformData.set(vp as Float32Array, offset + 0);

            // 模型矩阵：使用摄像机相对绝对坐标（Camera-Relative Center）
            // 在 JS 中使用 Float64 计算相对差值，避免 2.6e8 绝对坐标存入 Float32 产生的 16m 截断误差（导致碎裂）
            const cr_center = [
                node.center[0] - cameraPos[0],
                node.center[1] - cameraPos[1],
                node.center[2] - cameraPos[2]
            ];
            mat4.translation(cr_center, tempMat);
            uniformData.set(tempMat as Float32Array, offset + 16);

            // Light
            uniformData.set(lightDir, offset + 32);

            // EyePos (RTC)
            const rtcEyePos = vec3.sub(cameraPos, node.center);
            uniformData.set(rtcEyePos as Float32Array, offset + 36);
        }

        if (renderables.length > 0) {
            device.queue.writeBuffer(this.uniformBuffer, 0, uniformData);
        }

        const commandEncoder = device.createCommandEncoder();
        const texture = context.getCurrentTexture();
        const textureView = texture.createView();

        const passEncoder = commandEncoder.beginRenderPass({
            colorAttachments: [{ view: textureView, clearValue: { r: 0.53, g: 0.81, b: 0.92, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
            depthStencilAttachment: { view: this.depthTexture.createView(), depthClearValue: 1.0, depthLoadOp: 'clear', depthStoreOp: 'store' }
        });
        passEncoder.setPipeline(this.pipeline.pipeline);

        for (let i = 0; i < renderables.length; i++) {
            const node = renderables[i];
            // Set BindGroup WITH dynamic offset
            passEncoder.setBindGroup(0, this.bindGroup, [i * alignedSize]);
            passEncoder.setVertexBuffer(0, node.vertexBuffer);

            // Render NW
            if (node.hasNW && SharedGeometry.indexBufferNW) {
                if (node.textureBindGroup0) {
                    passEncoder.setBindGroup(1, node.textureBindGroup0);
                } else if (this.defaultTextureBindGroup) {
                    passEncoder.setBindGroup(1, this.defaultTextureBindGroup);
                }
                passEncoder.setIndexBuffer(SharedGeometry.indexBufferNW, 'uint16');
                passEncoder.drawIndexed(SharedGeometry.indexCountNW);
            }

            // Render SE
            if (node.hasSE && SharedGeometry.indexBufferSE) {
                if (node.textureBindGroup1) {
                    passEncoder.setBindGroup(1, node.textureBindGroup1);
                } else if (this.defaultTextureBindGroup) {
                    passEncoder.setBindGroup(1, this.defaultTextureBindGroup);
                }
                passEncoder.setIndexBuffer(SharedGeometry.indexBufferSE, 'uint16');
                passEncoder.drawIndexed(SharedGeometry.indexCountSE);
            }
        }
        passEncoder.end();
        device.queue.submit([commandEncoder.finish()]);
    }
}

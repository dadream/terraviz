struct Uniforms {
    viewProj: mat4x4<f32>,
    model: mat4x4<f32>,
    lightDir: vec3<f32>, 
    eyePos: vec3<f32>,    // Added for specular calculation
};

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

struct VertexInput {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
};

struct VertexOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
};

@vertex
fn vs_main(input: VertexInput) -> VertexOutput {
    var out: VertexOutput;
    let world_p = uniforms.model * vec4<f32>(input.position, 1.0);
    out.clip_position = uniforms.viewProj * world_p;
    out.world_pos = world_p.xyz;
    out.normal = input.normal;
    out.uv = input.uv;
    return out;
}

@group(1) @binding(0) var s_filter: sampler;
@group(1) @binding(1) var t_color: texture_2d<f32>;

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let light_dir = normalize(uniforms.lightDir);
    let normal = normalize(in.normal);
    let view_dir = normalize(uniforms.eyePos - in.world_pos);
    let half_dir = normalize(light_dir + view_dir);
    
    // Ambient
    let ambient_strength = 0.3;
    let ambient = ambient_strength * vec3<f32>(1.0);
    
    // Diffuse (Lambertian)
    let diffuse_strength = 0.7;
    let diffuse = max(dot(normal, light_dir), 0.0) * diffuse_strength * vec3<f32>(1.0);
    
    // Specular (Blinn-Phong)
    let shininess = 32.0;
    let specular_strength = 0.2;
    let specular = pow(max(dot(normal, half_dir), 0.0), shininess) * specular_strength * vec3<f32>(1.0);
    
    // 纹理采样: V 轴已在 geometry_manager.ts 中翻转（图像 Y 下 → 网格 Y 上），此处直接使用
    let tex_color = textureSample(t_color, s_filter, in.uv);
    let base_color = tex_color.xyz;
    
    let result = (ambient + diffuse + specular) * base_color;
    
    // Simple Gamma Correction
    let gamma = 2.2;
    let corrected = pow(result, vec3<f32>(1.0 / gamma));
    
    return vec4<f32>(corrected, 1.0);
}

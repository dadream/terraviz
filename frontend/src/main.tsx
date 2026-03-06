import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { TerrainRenderer } from './render/renderer';
import { GeometryManager } from './render/geometry_manager';
import { CameraController } from './scene/camera';
import { initWasm } from './core/wasm_loader';
import { WasmSynthesizer } from './core/WasmSynthesizer';
import { TerrainScheduler } from './scene/scheduler';
import { SharedGeometry } from './render/geometry_manager';
import { DistanceLodStrategy } from './scene/lod';
import { PlanarTransform, CylindricalTransform } from './scene/coordinate';
import { StaticFileDataSource, RestApiDataSource } from './data/data_source';
import { vec3, mat4, vec4 } from 'wgpu-matrix';

const App = () => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [error, setError] = useState<string | null>(null);
    const initialized = useRef(false);

    const cameraRef = useRef<CameraController>(new CameraController());
    const schedulerRef = useRef<TerrainScheduler | null>(null);
    const rendererRef = useRef<TerrainRenderer>(new TerrainRenderer());
    const geometryManagerRef = useRef<GeometryManager>(new GeometryManager());
    const isMouseDown = useRef(false);
    const lastMousePos = useRef({ x: 0, y: 0 });

    useEffect(() => {
        if (initialized.current) return;
        initialized.current = true;

        const init = async () => {
            if (!canvasRef.current) return;
            const canvas = canvasRef.current;

            try {
                await initWasm();
                await rendererRef.current.init(canvas);

                // Config for Real Data (High Precision Grid)
                const H = 268435456; // 2^28
                const WORLD_SIZE = 16385;
                const scale = WORLD_SIZE / (2 * H);
                const offset = WORLD_SIZE / 2;

                const HEIGHT_SCALE = 0.0015625; // From height_tol0.xml
                const EXAGGERATION = 1.0;

                // Coordinate Transform Strategy (Planar for testing 'ps' dataset)
                const halfWorldX = 536870912.0;
                const transformScale = 16385.0 / (2.0 * halfWorldX);
                const transform = new PlanarTransform(vec3.create(transformScale, transformScale, 1.0), vec3.create(0.0, 0.0, 0.0));

                const camera = cameraRef.current;
                camera.setAspect(canvas.width / canvas.height);
                camera.fov = 60 * Math.PI / 180; // 60° FOV 平面俧视
                camera.near = 1.0;                // 近裁剪面 – 地形在 Y=0 层
                camera.far = 1000000.0;
                // 平面俯视模式：地形在 XZ 平面，相机在 Y 轴上方俯视
                camera.usePlanarView = true;
                (camera as any).position.target = [0, 0, 0];
                (camera as any).position.distance = 10000.0;  // 地形幅度 ~8192，从 Y=10000 俯视
                (camera as any).position.tilt = 0.1;           // ~6° 俯视角 (tilt=0 = 正顶视图)
                (camera as any).position.yaw = 0;

                const strategy = new DistanceLodStrategy(2.0);
                const dataSource = new RestApiDataSource('ps', '/api/v1/dataset');
                const scheduler = new TerrainScheduler(strategy, transform, dataSource);

                const synth = await WasmSynthesizer.getInstance();
                (window as any).wasmSynthesizer = synth;

                scheduler.onLoadRequest = async (level, id, fragmentIdx, layer) => {
                    const raw = await dataSource.fetchTile(level, id, fragmentIdx, layer);
                    if (!raw) return null;
                    return synth.decode(raw);
                };

                // Initialize Geometry Manager (Shared Indices)
                SharedGeometry.init(64);

                // Initialize Root with High Precision Coords globally for a cylindrical spherical mapping
                scheduler.initPlanarRoot();
                schedulerRef.current = scheduler;


                // Event Listeners
                const onMouseDown = (e: MouseEvent) => { isMouseDown.current = true; lastMousePos.current = { x: e.clientX, y: e.clientY }; };
                const onMouseUp = () => isMouseDown.current = false;
                const onMouseMove = (e: MouseEvent) => {
                    if (!isMouseDown.current) return;
                    const dx = e.clientX - lastMousePos.current.x;
                    const dy = e.clientY - lastMousePos.current.y;
                    lastMousePos.current = { x: e.clientX, y: e.clientY };
                    if (e.shiftKey || e.button === 2 || e.ctrlKey) camera.rotate(-dx * 0.01, -dy * 0.01);
                    else camera.pan(dx * 50, dy * 50);
                };
                const onWheel = (e: WheelEvent) => { camera.zoom(e.deltaY * 0.01); e.preventDefault(); };

                canvas.addEventListener('mousedown', onMouseDown);
                window.addEventListener('mouseup', onMouseUp);
                window.addEventListener('mousemove', onMouseMove);
                canvas.addEventListener('wheel', onWheel, { passive: false });
                canvas.oncontextmenu = (e) => e.preventDefault();

                // Render Loop
                const frame = () => {
                    const cam = cameraRef.current;
                    const sch = schedulerRef.current;
                    const geo = geometryManagerRef.current;
                    const ren = rendererRef.current;

                    if (!cam || !sch || !geo || !ren) return;

                    try {
                        const vpMatrix = cam.getViewProjectionMatrix();
                        sch.update(cam.getPosition(), vpMatrix);
                        const visibleNodes = sch.getVisibleNodes();
                        geo.update(visibleNodes, sch.transform, HEIGHT_SCALE * EXAGGERATION);
                        ren.render(cam, geo, visibleNodes);
                    } catch (e) {
                        console.error("Render Loop Error:", e);
                    }

                    requestAnimationFrame(frame);
                };
                requestAnimationFrame(frame);

            } catch (err: any) { console.error(err); setError(err.message); }
        };
        init();
    }, []);

    if (error) return <div style={{ color: 'red', padding: 20 }}><h1>Error</h1><p>{error}</p></div>;
    return (
        <div style={{ width: '100vw', height: '100vh', position: 'relative', background: '#000' }}>
            <canvas ref={canvasRef} width={window.innerWidth} height={window.innerHeight} style={{ display: 'block' }} />
            <div style={{ position: 'absolute', top: 10, left: 10, background: 'rgba(0,0,0,0.5)', color: '#fff', padding: 10, pointerEvents: 'none' }}>
                <b>Terraviz Web Native</b><br />
                Drag: Pan | Ctrl+Drag: Rotate | Wheel: Zoom
            </div>
        </div>
    );
};

ReactDOM.createRoot(document.getElementById('root')!).render(<App />);

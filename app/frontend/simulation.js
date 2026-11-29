import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js";

(() => {
    "use strict";

    // ==========================================
    // ARES 3D PLANETARY SIMULATION
    // ==========================================

    const viewport = document.getElementById("ares-sim-viewport");
    const canvas = document.getElementById("ares-sim-canvas");

    if (!viewport || !canvas) {
        console.error("ARES Simulation: Required HTML elements not found.");
        return;
    }

    const elements = {
        status: document.getElementById("ares-sim-status"),
        loading: document.getElementById("ares-sim-loading"),
        renderStatus: document.getElementById("ares-sim-render-status"),
        position: document.getElementById("ares-sim-position"),
        cameraMode: document.getElementById("ares-sim-camera-mode"),
        speed: document.getElementById("ares-sim-speed-reading"),
        heading: document.getElementById("ares-sim-heading"),
        distance: document.getElementById("ares-sim-distance"),
        battery: document.getElementById("ares-sim-battery"),
        roverStatus: document.getElementById("ares-sim-rover-status"),
        clock: document.getElementById("ares-sim-clock"),
        speedSlider: document.getElementById("ares-sim-speed"),
        speedValue: document.getElementById("ares-sim-speed-value"),
        start: document.getElementById("ares-sim-start"),
        pause: document.getElementById("ares-sim-pause"),
        reset: document.getElementById("ares-sim-reset"),
        follow: document.getElementById("ares-sim-follow"),
        orbit: document.getElementById("ares-sim-orbit")
    };

    const CONFIG = {
        terrainSize: 220,
        terrainSegments: 220,
        maxSpeed: 5.5,
        acceleration: 3,
        braking: 7,
        steeringSpeed: 1.65,
        cameraFollowDistance: 14,
        cameraFollowHeight: 5.4,
        wheelRadius: 0.5,
        roverRadius: 1.42,
        roverStartX: 0,
        roverStartZ: 0,
        cameraWidth: 480,
        cameraHeight: 270,
        cameraCaptureInterval: 1400,
        routeWorldSpan: 150,
        apiBase: window.ARES_API_BASE || "http://127.0.0.1:8000",
        inferenceTimeoutMs: 20000
    };

    // Single source of truth for terrain class colours.
    // These match the segmentation model's own mask palette
    // (soil/bedrock/sand/big rock) used by the backend renderer.
    const TERRAIN_CLASSES = [
        { key: "soil", label: "SOIL", color: "#c8874a" },
        { key: "bedrock", label: "BEDROCK", color: "#6b6b8a" },
        { key: "sand", label: "SAND", color: "#f2d16b" },
        { key: "big rock", label: "BIG ROCK", color: "#b03a2e" }
    ];

    // ==========================================
    // RANDOM GENERATOR AND TERRAIN
    // ==========================================

    function createRandom(seed) {
        let value = seed;

        return () => {
            value = (value * 16807) % 2147483647;
            return (value - 1) / 2147483646;
        };
    }

    const random = createRandom(4812);
    const craters = [];

    function hash2D(ix, iz) {
        const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
        return n - Math.floor(n);
    }

    function valueNoise2D(x, z) {
        const ix = Math.floor(x);
        const iz = Math.floor(z);
        const fx = x - ix;
        const fz = z - iz;
        const ux = fx * fx * (3 - 2 * fx);
        const uz = fz * fz * (3 - 2 * fz);

        const a = hash2D(ix, iz);
        const b = hash2D(ix + 1, iz);
        const c = hash2D(ix, iz + 1);
        const d = hash2D(ix + 1, iz + 1);

        return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
    }

    function fbm2D(x, z, octaves = 4) {
        let value = 0;
        let amplitude = 0.5;
        let frequency = 1;

        for (let i = 0; i < octaves; i++) {
            value += amplitude * (valueNoise2D(x * frequency, z * frequency) * 2 - 1);
            frequency *= 2.03;
            amplitude *= 0.5;
        }

        return value;
    }

    function generateCraters() {
        const rand = createRandom(92741);

        for (let i = 0; i < 42; i++) {
            let x = (rand() - 0.5) * 190;
            let z = (rand() - 0.5) * 190;

            if (Math.hypot(x, z) < 17) {
                x += x >= 0 ? 20 : -20;
                z += z >= 0 ? 15 : -15;
            }

            craters.push({
                x,
                z,
                radius: 3 + rand() * 9,
                depth: 0.7 + rand() * 2.5,
                rimHeight: 0.3 + rand() * 0.8
            });
        }
    }

    generateCraters();

    function terrainHeight(x, z) {
        const broad = fbm2D(x * 0.016, z * 0.016, 3) * 4.2;
        const rolling = fbm2D(x * 0.048 + 11.3, z * 0.048 - 7.1, 3) * 1.45;
        const duneRipples =
            Math.sin(x * 0.28 + z * 0.14 + fbm2D(x * 0.08, z * 0.08, 2) * 2.2) *
            0.14;
        const micro = fbm2D(x * 0.19 - 4.7, z * 0.19 + 9.2, 2) * 0.22;

        let height = broad + rolling + duneRipples + micro;

        for (const crater of craters) {
            const dx = x - crater.x;
            const dz = z - crater.z;
            const normalized = Math.hypot(dx, dz) / crater.radius;

            if (normalized < 1.7) {
                if (normalized < 1) {
                    const bowl = 1 - normalized * normalized;
                    height -= crater.depth * bowl * bowl;
                }

                const rimDistance = (normalized - 1) / 0.22;

                height +=
                    Math.exp(-(rimDistance * rimDistance)) *
                    crater.rimHeight;
            }
        }

        return height;
    }

    function createTerrainTextures() {
        const size = 512;
        const albedoCanvas = document.createElement("canvas");
        albedoCanvas.width = size;
        albedoCanvas.height = size;

        const bumpCanvas = document.createElement("canvas");
        bumpCanvas.width = size;
        bumpCanvas.height = size;

        const albedoCtx = albedoCanvas.getContext("2d");
        const bumpCtx = bumpCanvas.getContext("2d");
        const albedoImg = albedoCtx.createImageData(size, size);
        const bumpImg = bumpCtx.createImageData(size, size);
        const rand = createRandom(31847);

        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const u = x / size;
                const v = y / size;

                // Seamless-friendly wind-rippled Martian sand + mineral grit
                const ripple =
                    Math.sin(u * Math.PI * 24 + Math.sin(v * Math.PI * 4) * 1.4) * 0.5 + 0.5;
                const strata =
                    Math.sin((u + v) * Math.PI * 8) * Math.cos((u - v) * Math.PI * 6) * 0.5 + 0.5;
                const grit = rand();
                const pebble = grit > 0.985 ? -42 : grit < 0.015 ? 28 : 0;

                const lum = THREE.MathUtils.clamp(
                    188 + ripple * 28 + strata * 16 + (grit - 0.5) * 30 + pebble,
                    110,
                    250
                );
                const bumpVal = THREE.MathUtils.clamp(
                    118 + ripple * 62 + (grit - 0.5) * 54 + pebble,
                    0,
                    255
                );

                const index = (y * size + x) * 4;

                // Slight warm-neutral tint so vertexColors carry the iron-oxide palette
                albedoImg.data[index] = lum;
                albedoImg.data[index + 1] = Math.round(lum * 0.96);
                albedoImg.data[index + 2] = Math.round(lum * 0.92);
                albedoImg.data[index + 3] = 255;

                bumpImg.data[index] = bumpVal;
                bumpImg.data[index + 1] = bumpVal;
                bumpImg.data[index + 2] = bumpVal;
                bumpImg.data[index + 3] = 255;
            }
        }

        albedoCtx.putImageData(albedoImg, 0, 0);
        bumpCtx.putImageData(bumpImg, 0, 0);

        const map = new THREE.CanvasTexture(albedoCanvas);
        map.wrapS = THREE.RepeatWrapping;
        map.wrapT = THREE.RepeatWrapping;
        map.repeat.set(36, 36);
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 8;

        const bumpMap = new THREE.CanvasTexture(bumpCanvas);
        bumpMap.wrapS = THREE.RepeatWrapping;
        bumpMap.wrapT = THREE.RepeatWrapping;
        bumpMap.repeat.set(36, 36);
        bumpMap.colorSpace = THREE.NoColorSpace;
        bumpMap.anisotropy = 8;

        return { map, bumpMap };
    }

    function getRoverCollisionCircles(x, z, heading = state.heading) {
        const forwardX = -Math.sin(heading);
        const forwardZ = -Math.cos(heading);

        return [
            { x: x + forwardX * 1.08, z: z + forwardZ * 1.08, r: 1.02 },
            { x, z, r: 1.18 },
            { x: x - forwardX * 1.08, z: z - forwardZ * 1.08, r: 1.02 }
        ];
    }

    function hitsObstacle(x, z, padding = 0) {
        const circles = getRoverCollisionCircles(x, z);

        for (let i = 0; i < obstacles.length; i++) {
            const obstacle = obstacles[i];

            for (let c = 0; c < circles.length; c++) {
                const circle = circles[c];
                const dx = circle.x - obstacle.x;
                const dz = circle.z - obstacle.z;
                const limit = circle.r + padding + obstacle.radius;

                if (dx * dx + dz * dz < limit * limit) {
                    return obstacle;
                }
            }
        }

        return null;
    }

    function resolveRoverPosition(x, z) {
        let px = x;
        let pz = z;
        let hit = false;
        let steer = 0;
        const limit = CONFIG.terrainSize * 0.45;
        const forwardX = -Math.sin(state.heading);
        const forwardZ = -Math.cos(state.heading);
        const offsets = [1.08, 0, -1.08];
        const radii = [1.02, 1.18, 1.02];

        for (let pass = 0; pass < 3; pass++) {
            for (let i = 0; i < obstacles.length; i++) {
                const obstacle = obstacles[i];

                for (let c = 0; c < offsets.length; c++) {
                    const cx = px + forwardX * offsets[c];
                    const cz = pz + forwardZ * offsets[c];
                    const dx = cx - obstacle.x;
                    const dz = cz - obstacle.z;
                    const distance = Math.hypot(dx, dz) || 0.0001;
                    const minimum = radii[c] + obstacle.radius;

                    if (distance < minimum) {
                        const push = (minimum - distance) / distance;
                        px += dx * push;
                        pz += dz * push;
                        hit = true;
                        steer += forwardX * dz - forwardZ * dx;
                    }
                }
            }
        }

        const clampedX = THREE.MathUtils.clamp(px, -limit, limit);
        const clampedZ = THREE.MathUtils.clamp(pz, -limit, limit);

        if (clampedX !== px || clampedZ !== pz) {
            hit = true;
        }

        return {
            x: clampedX,
            z: clampedZ,
            hit,
            steer: steer === 0 ? 1 : Math.sign(steer)
        };
    }

    function slopeBlocks(x, z, fromX, fromZ) {
        const distance = Math.hypot(x - fromX, z - fromZ) || 0.001;
        const rise = terrainHeight(x, z) - terrainHeight(fromX, fromZ);

        // Block both sheer uphill walls and steep crater drop-offs
        if (Math.abs(rise) / distance > 0.58) {
            return true;
        }

        // Check front bumper terrain step
        const forwardX = -Math.sin(state.heading);
        const forwardZ = -Math.cos(state.heading);
        const frontRise =
            terrainHeight(x + forwardX * 1.15, z + forwardZ * 1.15) -
            terrainHeight(x, z);

        return Math.abs(frontRise) / 1.15 > 0.62;
    }

    function preferredSteer() {
        const samples = [-1, -0.55, -0.2, 0, 0.2, 0.55, 1];
        const originX = rover.position.x;
        const originZ = rover.position.z;
        let best = 0;
        let bestScore = -Infinity;

        for (let index = 0; index < samples.length; index++) {
            const steer = samples[index];
            const heading = state.heading + steer * 0.9;
            const forwardX = -Math.sin(heading);
            const forwardZ = -Math.cos(heading);
            let score = 2.4 - Math.abs(steer) * 0.85;

            for (let step = 1; step <= 5; step++) {
                const distance = step * 1.85;
                const x = originX + forwardX * distance;
                const z = originZ + forwardZ * distance;

                if (hitsObstacle(x, z, 0.35)) {
                    score -= 7 + (6 - step);
                    break;
                }

                if (slopeBlocks(x, z, originX, originZ)) {
                    score -= 5;
                    break;
                }

                score += 0.85;
            }

            if (score > bestScore) {
                bestScore = score;
                best = steer;
            }
        }

        return {
            steer: best,
            blocked: bestScore < 1.2
        };
    }

    function applyRoverPose(delta) {
        const heading = state.heading;
        const x = rover.position.x;
        const z = rover.position.z;
        const forwardX = -Math.sin(heading);
        const forwardZ = -Math.cos(heading);
        const rightX = Math.cos(heading);
        const rightZ = -Math.sin(heading);
        const reach = 1.25;
        const track = 1.2;

        const fl = terrainHeight(x + forwardX * reach - rightX * track, z + forwardZ * reach - rightZ * track);
        const fr = terrainHeight(x + forwardX * reach + rightX * track, z + forwardZ * reach + rightZ * track);
        const rl = terrainHeight(x - forwardX * reach - rightX * track, z - forwardZ * reach - rightZ * track);
        const rr = terrainHeight(x - forwardX * reach + rightX * track, z - forwardZ * reach + rightZ * track);
        const center = terrainHeight(x, z);

        const front = (fl + fr) * 0.5;
        const rear = (rl + rr) * 0.5;
        const left = (fl + rl) * 0.5;
        const right = (fr + rr) * 0.5;

        const pitch = Math.atan2(rear - front, reach * 2);
        const roll = Math.atan2(left - right, track * 2);
        const height = Math.max(center, (fl + fr + rl + rr) * 0.25);

        rover.rotation.order = "YXZ";
        rover.rotation.y = heading;
        rover.rotation.x = THREE.MathUtils.damp(
            rover.rotation.x,
            THREE.MathUtils.clamp(pitch, -0.45, 0.45),
            8,
            delta
        );
        rover.rotation.z = THREE.MathUtils.damp(
            rover.rotation.z,
            THREE.MathUtils.clamp(roll, -0.42, 0.42),
            8,
            delta
        );
        rover.position.y = THREE.MathUtils.damp(
            rover.position.y,
            height,
            12,
            delta
        );
    }

    // ==========================================
    // SIMULATION STATE
    // ==========================================

    const state = {
        running: false,
        speed: 0,
        heading: 0,
        distance: 0,
        battery: 100,
        elapsed: 0,

        cameraMode: "FOLLOW",
        orbitAngle: 0,
        orbitHeight: 4.2,
        orbitDistance: 13,
        explore: true,

        pointerDown: false,
        lastPointerX: 0,
        lastPointerY: 0,

        aiBusy: false,
        frameCount: 0,
        lastCameraCapture: 0,

        // Autonomous mission
        autonomous: false,
        autonomousPaused: false,
        autonomousProgress: 0,
        autonomousPath: [],
        autonomousPathLengths: [],
        autonomousTotalLength: 0,
        autonomousTravelled: 0,
        autonomousSpeed: 0,
        autonomousLastPosition: null,
        autonomousMissionId: null,
        autonomousLastUpdate: 0,
        autonomousWorldSpeed: 0,

        // Mission-linked camera recording
        autonomousFrameNumber: 0,
        autonomousStartedAt: 0,
        autonomousPausedAt: 0,
        autonomousPausedDuration: 0,

        // Live perception synchronisation
        framesCaptured: 0,
        framesProcessed: 0,
        lastProcessedFrameNumber: 0,
        lastInferenceLatencyMs: null,
        backendOnline: null
    };

    const keys = {
        forward: false,
        backward: false,
        left: false,
        right: false,
        brake: false
    };

    let scene;
    let camera;
    let roverCamera;
    let renderer;
    let clock;
    let cameraRenderTarget;
    let cameraPixelBuffer;
    let cameraFeedCanvas;
    let aiFeedCanvas;
    let cameraFeedContext;
    let aiFeedContext;
    let cameraPanelElements;

    let rover;
    let roverWheels = [];
    let wheelSteering = [];
    let sunLight;
    let sunTarget;
    let dustParticles;
    let pipCameraContext;
    let pipSegmentContext;
    let liveCameraCanvas;
    let liveCameraContext;
    const obstacles = [];

    let animationFrame = null;
    let lastTelemetryUpdate = 0;
    let lastCameraPreview = 0;

    // ==========================================
    // INITIALIZATION
    // ==========================================

    function initialize() {
        try {
            createRenderer();
            createScene();
            createLighting();
            createTerrain();
            createEnvironment();
            createRover();
            createCamera();
            createRoverCamera();
            createCameraAnalysisPanel();
            bindControls();
            resizeRenderer();

            clock = new THREE.Clock();

            updateTelemetry();
            updateControlInterface();

            elements.loading.style.display = "none";
            elements.renderStatus.textContent = "ONLINE";

            setStatus("AUTONOMOUS DRIVE ACTIVE", "AUTONOMOUS");
            startSimulation();

            animate();

            window.addEventListener("resize", resizeRenderer);
            window.addEventListener("beforeunload", disposeCameraResources);

            console.log("ARES 3D simulation initialized.");

        } catch (error) {
            console.error("ARES Simulation initialization failed:", error);

            elements.loading.innerHTML = `
                <strong>SIMULATION INITIALIZATION FAILED</strong>
                <span>Check the browser console for details.</span>
            `;

            setStatus("INITIALIZATION FAILED", "ERROR");
        }
    }

    // ==========================================
    // RENDERER AND SCENE
    // ==========================================

    function createRenderer() {
        renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: true,
            powerPreference: "high-performance"
        });

        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.15;
    }

    function createScene() {
        scene = new THREE.Scene();
        scene.background = new THREE.Color(0xc88461);
        scene.fog = new THREE.FogExp2(0xd29572, 0.0042);

        const skyCanvas = document.createElement("canvas");
        skyCanvas.width = 512;
        skyCanvas.height = 256;

        const skyContext = skyCanvas.getContext("2d");
        const skyGradient = skyContext.createLinearGradient(0, 0, 0, 256);
        skyGradient.addColorStop(0, "#7b493b");
        skyGradient.addColorStop(0.28, "#b77157");
        skyGradient.addColorStop(0.48, "#dfa17c");
        skyGradient.addColorStop(0.56, "#f2c19c");
        skyGradient.addColorStop(0.68, "#c27b59");
        skyGradient.addColorStop(1, "#6f3c2c");
        skyContext.fillStyle = skyGradient;
        skyContext.fillRect(0, 0, 512, 256);

        // Subtle Martian atmospheric dust band near the horizon
        const dustBand = skyContext.createLinearGradient(0, 118, 0, 158);
        dustBand.addColorStop(0, "rgba(244, 198, 162, 0)");
        dustBand.addColorStop(0.5, "rgba(244, 198, 162, 0.35)");
        dustBand.addColorStop(1, "rgba(194, 123, 89, 0)");
        skyContext.fillStyle = dustBand;
        skyContext.fillRect(0, 118, 512, 40);

        // Soft Martian solar disc and Mie scattering halo
        const sunX = 148;
        const sunY = 92;
        const sunHalo = skyContext.createRadialGradient(sunX, sunY, 2, sunX, sunY, 72);
        sunHalo.addColorStop(0, "rgba(255, 246, 232, 0.95)");
        sunHalo.addColorStop(0.08, "rgba(255, 224, 186, 0.7)");
        sunHalo.addColorStop(0.32, "rgba(243, 178, 134, 0.25)");
        sunHalo.addColorStop(1, "rgba(243, 178, 134, 0)");
        skyContext.fillStyle = sunHalo;
        skyContext.fillRect(sunX - 74, sunY - 74, 148, 148);

        const skyTexture = new THREE.CanvasTexture(skyCanvas);
        skyTexture.colorSpace = THREE.SRGBColorSpace;
        skyTexture.mapping = THREE.EquirectangularReflectionMapping;

        const sky = new THREE.Mesh(
            new THREE.SphereGeometry(460, 48, 24),
            new THREE.MeshBasicMaterial({
                map: skyTexture,
                side: THREE.BackSide,
                depthWrite: false,
                fog: false
            })
        );

        scene.add(sky);

        // Generate realistic PBR environment reflections from the Martian sky
        const pmrem = new THREE.PMREMGenerator(renderer);
        pmrem.compileEquirectangularShader();
        const envRenderTarget = pmrem.fromEquirectangular(skyTexture);
        scene.environment = envRenderTarget.texture;
        pmrem.dispose();
    }

    function createLighting() {
        scene.add(new THREE.HemisphereLight(0xf3c7a4, 0x6a3a2c, 1.15));

        sunTarget = new THREE.Object3D();
        scene.add(sunTarget);

        sunLight = new THREE.DirectionalLight(0xffcca0, 3.2);
        sunLight.position.set(-42, 48, 22);
        sunLight.castShadow = true;
        sunLight.shadow.mapSize.set(2048, 2048);
        sunLight.shadow.camera.near = 1;
        sunLight.shadow.camera.far = 140;
        sunLight.shadow.camera.left = -28;
        sunLight.shadow.camera.right = 28;
        sunLight.shadow.camera.top = 28;
        sunLight.shadow.camera.bottom = -28;
        sunLight.shadow.bias = -0.00025;
        sunLight.shadow.normalBias = 0.04;
        sunLight.target = sunTarget;

        scene.add(sunLight);

        const fill = new THREE.DirectionalLight(0xc47a62, 0.42);
        fill.position.set(30, 18, -20);
        scene.add(fill);
    }

    // ==========================================
    // TERRAIN MESH
    // ==========================================

    function createTerrain() {
        const geometry = new THREE.PlaneGeometry(
            CONFIG.terrainSize,
            CONFIG.terrainSize,
            CONFIG.terrainSegments,
            CONFIG.terrainSegments
        );

        const positions = geometry.attributes.position;
        const colors = [];

        const basin = new THREE.Color(0x7c402e);
        const soil = new THREE.Color(0xb86d4b);
        const dust = new THREE.Color(0xdca880);
        const bedrock = new THREE.Color(0x5a3a32);
        const pale = new THREE.Color(0xcf946c);

        for (let i = 0; i < positions.count; i++) {
            const x = positions.getX(i);
            const z = -positions.getY(i);
            const height = terrainHeight(x, z);

            positions.setZ(i, height);

            const slope = Math.abs(
                terrainHeight(x + 0.8, z) - terrainHeight(x - 0.8, z)
            ) + Math.abs(
                terrainHeight(x, z + 0.8) - terrainHeight(x, z - 0.8)
            );

            const color = new THREE.Color();

            if (height < -1.4) color.copy(basin);
            else if (height < 1.5) color.copy(soil);
            else color.copy(pale);

            const dunes =
                Math.sin(x * 0.21 + z * 0.05) *
                Math.cos(z * 0.16 - x * 0.04);

            color.lerp(dust, 0.16 + Math.max(dunes, 0) * 0.26);
            color.lerp(bedrock, THREE.MathUtils.clamp(slope * 0.58, 0, 0.68));

            const speck =
                Math.sin(x * 0.47 + z * 0.31) *
                Math.cos(z * 0.53 - x * 0.19);

            color.multiplyScalar(0.9 + (speck + 1) * 0.065);

            colors.push(color.r, color.g, color.b);
        }

        geometry.setAttribute(
            "color",
            new THREE.Float32BufferAttribute(colors, 3)
        );

        geometry.computeVertexNormals();
        geometry.rotateX(-Math.PI / 2);

        const { map, bumpMap } = createTerrainTextures();

        const material = new THREE.MeshStandardMaterial({
            vertexColors: true,
            map,
            bumpMap,
            bumpScale: 0.26,
            roughness: 0.94,
            metalness: 0.02,
            envMapIntensity: 0.35
        });

        const terrain = new THREE.Mesh(geometry, material);
        terrain.receiveShadow = true;

        scene.add(terrain);

        createTerrainRocks();
    }

    // ==========================================
    // ROCK FORMATIONS
    // ==========================================

    function createRockTexture() {
        const size = 256;
        const texCanvas = document.createElement("canvas");
        texCanvas.width = size;
        texCanvas.height = size;
        const ctx = texCanvas.getContext("2d");
        const img = ctx.createImageData(size, size);
        const rand = createRandom(77123);

        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const strata = Math.sin(y * 0.18 + Math.sin(x * 0.08) * 2.2) * 18;
                const pit = (rand() - 0.5) * 44;
                const v = THREE.MathUtils.clamp(178 + strata + pit, 90, 240);
                const idx = (y * size + x) * 4;
                img.data[idx] = v;
                img.data[idx + 1] = Math.round(v * 0.95);
                img.data[idx + 2] = Math.round(v * 0.9);
                img.data[idx + 3] = 255;
            }
        }

        ctx.putImageData(img, 0, 0);
        const tex = new THREE.CanvasTexture(texCanvas);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = THREE.NoColorSpace;
        return tex;
    }

    function createRockGeometries() {
        const geometries = [];

        for (let index = 0; index < 8; index++) {
            const geometry = new THREE.IcosahedronGeometry(1, 2);
            const positions = geometry.attributes.position;
            const rand = createRandom(1400 + index * 131);

            const planeA = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
            const planeB = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
            const offset = rand() * 50;

            for (let vertex = 0; vertex < positions.count; vertex++) {
                const point = new THREE.Vector3().fromBufferAttribute(
                    positions,
                    vertex
                );
                const dir = point.clone().normalize();

                // Angular sedimentary/basaltic fracture + multi-scale weathering
                const n1 = fbm2D(dir.x * 2.4 + offset, dir.z * 2.4 - offset, 3);
                const cutA = Math.max(0, dir.dot(planeA) - 0.25) * 0.42;
                const cutB = Math.max(0, dir.dot(planeB) - 0.3) * 0.38;
                const wear = 0.78 + n1 * 0.28 - cutA - cutB;

                point.copy(dir).multiplyScalar(Math.max(0.45, wear));
                point.y *= 0.52 + rand() * 0.16;

                // Slightly flatten underside so rocks sit naturally in soil
                if (point.y < -0.22) {
                    point.y = -0.22 + (point.y + 0.22) * 0.35;
                }

                positions.setXYZ(vertex, point.x, point.y, point.z);
            }

            geometry.computeVertexNormals();
            geometries.push(geometry);
        }

        return geometries;
    }

    function createTerrainRocks() {
        const geometries = createRockGeometries();
        const rockBump = createRockTexture();

        const materials = [
            new THREE.MeshStandardMaterial({ color: 0x56362e, bumpMap: rockBump, bumpScale: 0.08, roughness: 0.94, metalness: 0.03, envMapIntensity: 0.35 }),
            new THREE.MeshStandardMaterial({ color: 0x734638, bumpMap: rockBump, bumpScale: 0.08, roughness: 0.9, metalness: 0.03, envMapIntensity: 0.35 }),
            new THREE.MeshStandardMaterial({ color: 0x8a5e48, bumpMap: rockBump, bumpScale: 0.07, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.35 }),
            new THREE.MeshStandardMaterial({ color: 0x3c2e2a, bumpMap: rockBump, bumpScale: 0.09, roughness: 0.96, metalness: 0.02, envMapIntensity: 0.3 }),
            new THREE.MeshStandardMaterial({ color: 0x9e694e, bumpMap: rockBump, bumpScale: 0.07, roughness: 0.87, metalness: 0.03, envMapIntensity: 0.35 })
        ];

        const clusters = [];

        for (let i = 0; i < 14; i++) {
            clusters.push({
                x: (random() - 0.5) * 170,
                z: (random() - 0.5) * 170,
                radius: 6 + random() * 14
            });
        }

        function placeRock(x, z, size, solid) {
            if (Math.hypot(x, z) < 16) return;

            const ground = terrainHeight(x, z);
            const geometry = geometries[
                Math.floor(random() * geometries.length)
            ];
            const rock = new THREE.Mesh(
                geometry,
                materials[Math.floor(random() * materials.length)]
            );
            const scaleX = size * (0.72 + random() * 0.7);
            const scaleY = size * (0.44 + random() * 0.46);
            const scaleZ = size * (0.72 + random() * 0.75);

            rock.position.set(x, ground + scaleY * 0.16, z);
            rock.scale.set(scaleX, scaleY, scaleZ);
            rock.rotation.set(
                (random() - 0.5) * 0.35,
                random() * Math.PI * 2,
                (random() - 0.5) * 0.35
            );
            rock.castShadow = true;
            rock.receiveShadow = true;
            scene.add(rock);

            if (solid && Math.max(scaleX, scaleZ) > 0.42) {
                obstacles.push({
                    x,
                    z,
                    radius: Math.max(scaleX, scaleZ) * 0.78,
                    height: scaleY
                });
            }
        }

        for (let i = 0; i < 18; i++) {
            const angle = random() * Math.PI * 2;
            const radius = 22 + random() * 70;

            placeRock(
                Math.cos(angle) * radius,
                Math.sin(angle) * radius,
                1.7 + random() * 1.8,
                true
            );
        }

        for (let i = 0; i < 280; i++) {
            let x;
            let z;

            if (random() < 0.74) {
                const cluster = clusters[
                    Math.floor(random() * clusters.length)
                ];

                x = cluster.x + (random() - 0.5) * cluster.radius * 2;
                z = cluster.z + (random() - 0.5) * cluster.radius * 2;
            } else {
                x = (random() - 0.5) * 190;
                z = (random() - 0.5) * 190;
            }

            const size = 0.18 + Math.pow(random(), 1.7) * 1.35;
            placeRock(x, z, size, size > 0.45);
        }

        // Instanced surface pebbles & cobbles for close-range ground realism
        const pebbleCount = 900;
        const pebbleGeo = geometries[0];
        const pebbleMat = new THREE.MeshStandardMaterial({
            color: 0x6b4538,
            roughness: 0.94,
            metalness: 0.02,
            envMapIntensity: 0.25
        });
        const pebbles = new THREE.InstancedMesh(pebbleGeo, pebbleMat, pebbleCount);
        pebbles.receiveShadow = true;
        pebbles.castShadow = false;

        const dummy = new THREE.Object3D();
        for (let i = 0; i < pebbleCount; i++) {
            const px = (random() - 0.5) * 185;
            const pz = (random() - 0.5) * 185;
            const py = terrainHeight(px, pz);
            const s = 0.05 + random() * 0.14;

            dummy.position.set(px, py + s * 0.15, pz);
            dummy.scale.set(s * (0.8 + random() * 0.6), s * 0.55, s * (0.8 + random() * 0.6));
            dummy.rotation.set(random() * 0.4, random() * Math.PI * 2, random() * 0.4);
            dummy.updateMatrix();
            pebbles.setMatrixAt(i, dummy.matrix);
        }

        pebbles.instanceMatrix.needsUpdate = true;
        scene.add(pebbles);
    }

    // ==========================================
    // DISTANT LANDSCAPE & ATMOSPHERE
    // ==========================================

    function createEnvironment() {
        // Sculpted distant Martian crater rim & mountain range (replaces box placeholders)
        const ridgeGeo = new THREE.PlaneGeometry(1, 1, 160, 12);
        const ridgePos = ridgeGeo.attributes.position;
        const ridgeColors = [];

        const baseColor = new THREE.Color(0x6d3f33);
        const midColor = new THREE.Color(0x9a5943);
        const capColor = new THREE.Color(0xc58262);

        for (let i = 0; i < ridgePos.count; i++) {
            const u = ridgePos.getX(i) + 0.5;
            const v = ridgePos.getY(i) + 0.5;
            const angle = u * Math.PI * 2;
            const radialOffset = v * 46;
            const radius = 122 + radialOffset;

            const envelope = Math.sin(v * Math.PI);
            const peak =
                (fbm2D(Math.cos(angle) * 3.2, Math.sin(angle) * 3.2, 4) * 0.5 + 0.5) *
                32 *
                envelope;
            const crags = Math.abs(fbm2D(Math.cos(angle) * 9.5, Math.sin(angle) * 9.5, 3)) * 10 * envelope;
            const y = -5 + peak + crags;

            ridgePos.setXYZ(i, Math.cos(angle) * radius, y, Math.sin(angle) * radius);

            const c = baseColor.clone();
            const hNorm = THREE.MathUtils.clamp((y + 4) / 34, 0, 1);
            if (hNorm < 0.55) {
                c.lerp(midColor, hNorm / 0.55);
            } else {
                c.copy(midColor).lerp(capColor, (hNorm - 0.55) / 0.45);
            }
            ridgeColors.push(c.r, c.g, c.b);
        }

        ridgeGeo.setAttribute("color", new THREE.Float32BufferAttribute(ridgeColors, 3));
        ridgeGeo.computeVertexNormals();

        const ridgeMesh = new THREE.Mesh(
            ridgeGeo,
            new THREE.MeshStandardMaterial({
                vertexColors: true,
                roughness: 0.98,
                metalness: 0,
                side: THREE.DoubleSide,
                envMapIntensity: 0.2
            })
        );
        scene.add(ridgeMesh);

        // Sculpted stratified Martian buttes/mesas on the outer plain
        for (let i = 0; i < 14; i++) {
            const height = 14 + random() * 22;
            const topRadius = 5 + random() * 9;
            const bottomRadius = topRadius * (1.55 + random() * 0.55);
            const butteGeo = new THREE.CylinderGeometry(topRadius, bottomRadius, height, 24, 6);
            const pos = butteGeo.attributes.position;
            const colors = [];
            const seed = i * 19.7;

            for (let v = 0; v < pos.count; v++) {
                const vx = pos.getX(v);
                const vy = pos.getY(v);
                const vz = pos.getZ(v);
                const normY = (vy + height * 0.5) / height;

                const gully = fbm2D(vx * 0.14 + seed, vz * 0.14 - seed, 3) * (1 - normY * 0.55) * 3.4;
                const ledge = Math.sin(normY * Math.PI * 5) * 0.45;
                const r = Math.hypot(vx, vz) || 1;
                const scale = (r + gully + ledge) / r;

                pos.setXYZ(v, vx * scale, vy, vz * scale);

                const col = baseColor.clone().lerp(midColor, normY);
                if (normY > 0.72) {
                    col.lerp(capColor, (normY - 0.72) / 0.28);
                }
                colors.push(col.r, col.g, col.b);
            }

            butteGeo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
            butteGeo.computeVertexNormals();

            const butte = new THREE.Mesh(
                butteGeo,
                new THREE.MeshStandardMaterial({
                    vertexColors: true,
                    roughness: 0.97,
                    metalness: 0,
                    envMapIntensity: 0.2
                })
            );

            const angle = (i / 14) * Math.PI * 2 + random() * 0.28;
            const dist = 128 + random() * 20;
            butte.position.set(
                Math.cos(angle) * dist,
                height * 0.35 - 5,
                Math.sin(angle) * dist
            );
            butte.rotation.y = random() * Math.PI * 2;
            scene.add(butte);
        }

        // Drifting Martian atmospheric dust motes
        const dustCount = 320;
        const dustPositions = new Float32Array(dustCount * 3);
        for (let i = 0; i < dustCount; i++) {
            dustPositions[i * 3] = (random() - 0.5) * 70;
            dustPositions[i * 3 + 1] = random() * 14;
            dustPositions[i * 3 + 2] = (random() - 0.5) * 70;
        }
        const dustGeo = new THREE.BufferGeometry();
        dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
        dustParticles = new THREE.Points(
            dustGeo,
            new THREE.PointsMaterial({
                color: 0xf0c19b,
                size: 0.14,
                transparent: true,
                opacity: 0.42,
                depthWrite: false
            })
        );
        scene.add(dustParticles);
    }

    function updateDustParticles(delta) {
        if (!dustParticles || !rover) return;

        const positions = dustParticles.geometry.attributes.position.array;
        for (let i = 0; i < positions.length; i += 3) {
            positions[i] += delta * 1.1;
            positions[i + 1] += Math.sin(state.elapsed * 0.8 + i) * delta * 0.12;
            positions[i + 2] += delta * 0.35;

            if (positions[i] - rover.position.x > 35) positions[i] -= 70;
            if (positions[i] - rover.position.x < -35) positions[i] += 70;
            if (positions[i + 2] - rover.position.z > 35) positions[i + 2] -= 70;
            if (positions[i + 2] - rover.position.z < -35) positions[i + 2] += 70;
        }
        dustParticles.geometry.attributes.position.needsUpdate = true;
    }

    // ==========================================
    // ROVER MODEL
    // ==========================================

    function createRover() {
        rover = new THREE.Group();

        const thermalWhiteMat = new THREE.MeshStandardMaterial({
            color: 0xe4ddd2,
            metalness: 0.22,
            roughness: 0.46,
            envMapIntensity: 0.75
        });

        const kaptonGoldMat = new THREE.MeshStandardMaterial({
            color: 0xd49b35,
            metalness: 0.86,
            roughness: 0.26,
            envMapIntensity: 1.1
        });

        const darkChassisMat = new THREE.MeshStandardMaterial({
            color: 0x23262a,
            metalness: 0.42,
            roughness: 0.62,
            envMapIntensity: 0.65
        });

        const titaniumMat = new THREE.MeshStandardMaterial({
            color: 0xbabcb6,
            metalness: 0.82,
            roughness: 0.26,
            envMapIntensity: 1.0
        });

        const opticGlassMat = new THREE.MeshStandardMaterial({
            color: 0x164258,
            metalness: 0.75,
            roughness: 0.12,
            envMapIntensity: 1.4
        });

        const solarPanelMat = new THREE.MeshStandardMaterial({
            color: 0x1a2e42,
            metalness: 0.75,
            roughness: 0.2,
            envMapIntensity: 1.1
        });

        function addBox(w, h, d, material, pos, rot = [0, 0, 0]) {
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
            mesh.position.set(...pos);
            mesh.rotation.set(...rot);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            rover.add(mesh);
            return mesh;
        }

        function addStrut(start, end, radius, material) {
            const a = new THREE.Vector3(...start);
            const b = new THREE.Vector3(...end);
            const diff = b.clone().sub(a);
            const len = diff.length();
            const mesh = new THREE.Mesh(
                new THREE.CylinderGeometry(radius, radius, len, 10),
                material
            );
            mesh.position.copy(a).addScaledVector(diff, 0.5);
            mesh.quaternion.setFromUnitVectors(
                new THREE.Vector3(0, 1, 0),
                diff.normalize()
            );
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            rover.add(mesh);
            return mesh;
        }

        // Main Warm Electronics Box (WEB) chassis
        addBox(1.56, 0.58, 2.38, thermalWhiteMat, [0, 1.14, 0.05]);
        // Gold Kapton MLI thermal foil side blankets
        addBox(1.62, 0.42, 1.92, kaptonGoldMat, [0, 1.12, 0.05]);
        // Upper avionics & equipment deck
        addBox(1.74, 0.14, 2.18, thermalWhiteMat, [0, 1.49, 0.02]);
        // Top thermal radiator / solar deck
        addBox(1.52, 0.05, 1.48, solarPanelMat, [0, 1.59, 0.16]);
        // Front Hazcam bumper & sensor bar
        addBox(1.38, 0.16, 0.24, darkChassisMat, [0, 1.04, -1.16]);

        // Front Hazcam stereo optics
        [-0.36, -0.22, 0.22, 0.36].forEach(xOff => {
            const haz = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.06, 12), opticGlassMat);
            haz.rotation.x = Math.PI / 2;
            haz.position.set(xOff, 1.04, -1.29);
            rover.add(haz);
        });

        // MMRTG Nuclear Power Source (angled rear cylinder + 8 radial cooling fins)
        const rtgGroup = new THREE.Group();
        rtgGroup.position.set(0, 1.36, 1.38);
        rtgGroup.rotation.x = -0.38;

        const rtgCore = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.92, 18), darkChassisMat);
        rtgCore.rotation.x = Math.PI / 2;
        rtgCore.castShadow = true;
        rtgGroup.add(rtgCore);

        for (let f = 0; f < 8; f++) {
            const angle = (f / 8) * Math.PI * 2;
            const fin = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.86), titaniumMat);
            fin.position.set(Math.cos(angle) * 0.26, Math.sin(angle) * 0.26, 0);
            fin.rotation.z = angle + Math.PI / 2;
            fin.castShadow = true;
            rtgGroup.add(fin);
        }
        rover.add(rtgGroup);
        addStrut([-0.32, 1.24, 1.15], [-0.18, 1.34, 1.36], 0.04, titaniumMat);
        addStrut([0.32, 1.24, 1.15], [0.18, 1.34, 1.36], 0.04, titaniumMat);

        // Remote Sensing Mast (Mastcam-Z + SuperCam)
        addBox(0.14, 1.12, 0.14, titaniumMat, [-0.42, 2.08, -0.78]);
        addBox(0.18, 0.08, 0.18, darkChassisMat, [-0.42, 1.62, -0.78]);
        // Mastcam-Z pan-tilt head
        addBox(0.56, 0.24, 0.34, thermalWhiteMat, [-0.42, 2.66, -0.82]);
        addBox(0.48, 0.16, 0.12, darkChassisMat, [-0.42, 2.66, -0.96]);

        // SuperCam cyclops laser eye + dual Mastcam-Z lenses
        const superCamRing = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 16), titaniumMat);
        superCamRing.rotation.x = Math.PI / 2;
        superCamRing.position.set(-0.42, 2.68, -1.02);
        rover.add(superCamRing);

        const superCamLens = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 14), opticGlassMat);
        superCamLens.position.set(-0.42, 2.68, -1.04);
        rover.add(superCamLens);

        [-0.58, -0.26].forEach(xOff => {
            const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.1, 14), darkChassisMat);
            barrel.rotation.x = Math.PI / 2;
            barrel.position.set(xOff, 2.62, -1.02);
            rover.add(barrel);

            const lens = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 12), opticGlassMat);
            lens.position.set(xOff, 2.62, -1.06);
            rover.add(lens);
        });

        // High-Gain Parabolic Antenna (HGA) + Feed Horn
        const dishGroup = new THREE.Group();
        dishGroup.position.set(0.52, 1.98, 0.48);
        dishGroup.rotation.set(0.35, 0, -0.28);

        const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.14, 0.12, 24), thermalWhiteMat);
        dish.castShadow = true;
        dishGroup.add(dish);
        const feedHorn = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.04, 0.28, 10), titaniumMat);
        feedHorn.position.set(0, 0.16, 0);
        dishGroup.add(feedHorn);
        rover.add(dishGroup);
        addStrut([0.48, 1.56, 0.45], [0.52, 1.94, 0.48], 0.035, titaniumMat);

        // UHF Whip Antenna
        addStrut([-0.58, 1.56, 0.72], [-0.58, 2.38, 0.72], 0.02, titaniumMat);

        // Stowed Front Robotic Arm & Coring Turret
        addStrut([0.48, 1.18, -1.16], [0.18, 1.12, -1.52], 0.048, titaniumMat);
        addStrut([0.18, 1.12, -1.52], [-0.24, 1.24, -1.46], 0.044, titaniumMat);
        const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.22, 14), darkChassisMat);
        turret.rotation.z = Math.PI / 2;
        turret.position.set(-0.28, 1.24, -1.46);
        turret.castShadow = true;
        rover.add(turret);

        // Rocker-Bogie Suspension System + Differential Pivot Bar
        addBox(1.88, 0.08, 0.08, titaniumMat, [0, 1.62, -0.15]);
        [-0.94, 0.94].forEach(sideX => {
            // Differential link to rocker pivot
            addStrut([sideX, 1.62, -0.15], [sideX, 1.12, -0.15], 0.04, titaniumMat);
            // Main rocker arm (pivot to front wheel + rear bogie pivot)
            addStrut([sideX, 1.12, -0.15], [sideX * 1.18, 0.88, -1.18], 0.045, titaniumMat);
            addStrut([sideX, 1.12, -0.15], [sideX * 1.1, 0.92, 0.56], 0.045, titaniumMat);
            // Bogie arm (middle wheel to rear wheel)
            addStrut([sideX * 1.1, 0.92, 0.56], [sideX * 1.18, 0.82, 0], 0.04, titaniumMat);
            addStrut([sideX * 1.1, 0.92, 0.56], [sideX * 1.18, 0.82, 1.18], 0.04, titaniumMat);
        });

        // 6 Machined Titanium Mars Wheels with Chevron Grouser Treads
        const wheelPositions = [
            [-1.16, CONFIG.wheelRadius, -1.18],
            [-1.16, CONFIG.wheelRadius, 0],
            [-1.16, CONFIG.wheelRadius, 1.18],
            [1.16, CONFIG.wheelRadius, -1.18],
            [1.16, CONFIG.wheelRadius, 0],
            [1.16, CONFIG.wheelRadius, 1.18]
        ];

        roverWheels = [];
        wheelSteering = [];

        wheelPositions.forEach((position, index) => {
            // Vertical steering knuckle connecting rocker-bogie to wheel hub
            addStrut(
                [position[0], 0.84, position[2]],
                [position[0], CONFIG.wheelRadius, position[2]],
                0.038,
                titaniumMat
            );

            const group = new THREE.Group();
            group.position.set(...position);

            const tire = new THREE.Mesh(
                new THREE.CylinderGeometry(CONFIG.wheelRadius, CONFIG.wheelRadius, 0.4, 24),
                darkChassisMat
            );
            tire.rotation.z = Math.PI / 2;
            tire.castShadow = true;
            tire.receiveShadow = true;
            group.add(tire);

            const rim = new THREE.Mesh(
                new THREE.CylinderGeometry(CONFIG.wheelRadius * 0.68, CONFIG.wheelRadius * 0.68, 0.41, 18),
                titaniumMat
            );
            rim.rotation.z = Math.PI / 2;
            group.add(rim);

            const hub = new THREE.Mesh(
                new THREE.CylinderGeometry(0.15, 0.15, 0.44, 14),
                kaptonGoldMat
            );
            hub.rotation.z = Math.PI / 2;
            group.add(hub);

            for (let t = 0; t < 14; t++) {
                const tread = new THREE.Mesh(
                    new THREE.BoxGeometry(0.42, 0.045, 0.08),
                    titaniumMat
                );
                const angle = (t / 14) * Math.PI * 2;
                tread.position.set(
                    0,
                    Math.sin(angle) * (CONFIG.wheelRadius + 0.015),
                    Math.cos(angle) * (CONFIG.wheelRadius + 0.015)
                );
                tread.rotation.x = angle;
                group.add(tread);
            }

            rover.add(group);
            roverWheels.push(group);

            wheelSteering.push(index === 0 || index === 2 || index === 3 || index === 5);
        });

        // Front Navcam Headlights
        for (let i = -1; i <= 1; i += 2) {
            const headlight = new THREE.Mesh(
                new THREE.SphereGeometry(0.065, 12, 12),
                new THREE.MeshBasicMaterial({ color: 0xffe4b8 })
            );
            headlight.position.set(i * 0.64, 1.46, -1.08);
            rover.add(headlight);
        }

        rover.position.set(
            CONFIG.roverStartX,
            terrainHeight(CONFIG.roverStartX, CONFIG.roverStartZ),
            CONFIG.roverStartZ
        );

        scene.add(rover);
    }

    // ==========================================
    // EXTERNAL CAMERA
    // ==========================================

    function createCamera() {
        camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
        camera.position.set(0, 8, 13);

        updateFollowCamera(1);
    }

    function updateFollowCamera(delta) {
        if (state.cameraMode !== "FOLLOW") return;

        const distance = CONFIG.cameraFollowDistance;
        const height = CONFIG.cameraFollowHeight;

        const targetPosition = new THREE.Vector3(
            rover.position.x + Math.sin(state.heading) * distance,
            rover.position.y + height,
            rover.position.z + Math.cos(state.heading) * distance
        );

        camera.position.lerp(
            targetPosition,
            1 - Math.exp(-4 * delta)
        );

        camera.lookAt(
            rover.position.x,
            rover.position.y + 1.5,
            rover.position.z
        );
    }

    function updateOrbitCamera() {
        if (state.cameraMode !== "ORBIT") return;

        const target = new THREE.Vector3(
            rover.position.x,
            rover.position.y + 1.5,
            rover.position.z
        );

        camera.position.set(
            target.x + Math.sin(state.orbitAngle) * state.orbitDistance,
            target.y + state.orbitHeight,
            target.z + Math.cos(state.orbitAngle) * state.orbitDistance
        );

        camera.lookAt(target);
    }

    // ==========================================
    // ROVER-MOUNTED CAMERA
    // ==========================================

    function createRoverCamera() {
        roverCamera = new THREE.PerspectiveCamera(
            68,
            CONFIG.cameraWidth / CONFIG.cameraHeight,
            0.1,
            180
        );

        roverCamera.position.set(-0.42, 2.62, -1.08);
        roverCamera.rotation.set(0.24, 0, 0);

        rover.add(roverCamera);

        cameraRenderTarget = new THREE.WebGLRenderTarget(
            CONFIG.cameraWidth,
            CONFIG.cameraHeight,
            {
                format: THREE.RGBAFormat,
                type: THREE.UnsignedByteType,
                depthBuffer: true
            }
        );
        cameraRenderTarget.texture.colorSpace = THREE.SRGBColorSpace;

        cameraPixelBuffer = new Uint8Array(
            CONFIG.cameraWidth * CONFIG.cameraHeight * 4
        );

        // Offscreen surface holding the current live rover-camera render.
        // The perception dashboard copies a frozen snapshot of this surface
        // so its displayed image and segmentation mask always describe the
        // exact same captured frame.
        liveCameraCanvas = document.createElement("canvas");
        liveCameraCanvas.width = CONFIG.cameraWidth;
        liveCameraCanvas.height = CONFIG.cameraHeight;
        liveCameraContext = liveCameraCanvas.getContext("2d");
    }

    // ==========================================
    // LIVE AI DISPLAY
    // ==========================================

    function createCameraAnalysisPanel() {
        const consoleElement = viewport.closest(".ares-sim-console");

        if (!consoleElement) {
            throw new Error("ARES simulation console not found.");
        }

        document.getElementById("ares-sim-ai-panel")?.remove();
        document.getElementById("ares-sim-pip")?.remove();

        viewport.insertAdjacentHTML("beforeend", `
            <div class="ares-sim-pip" id="ares-sim-pip">
                <div class="ares-sim-pip-card">
                    <span>ROVER CAMERA</span>
                    <canvas id="ares-sim-pip-camera" width="480" height="270"></canvas>
                </div>
                <div class="ares-sim-pip-card">
                    <span>SEGMENTATION</span>
                    <canvas id="ares-sim-pip-seg" width="480" height="270"></canvas>
                </div>
            </div>
        `);

        pipCameraContext = document
            .getElementById("ares-sim-pip-camera")
            .getContext("2d");
        pipSegmentContext = document
            .getElementById("ares-sim-pip-seg")
            .getContext("2d");

        consoleElement.insertAdjacentHTML("afterend", `
            <section class="ares-sim-ai-panel" id="ares-sim-ai-panel">
                <div class="ares-sim-ai-heading">
                    <div>
                        <span class="ares-sim-ai-eyebrow">ONBOARD PERCEPTION SYSTEM</span>
                        <h3>LIVE ROVER VISION</h3>
                    </div>
                    <div class="ares-sim-ai-state">
                        <span class="ares-sim-ai-dot"></span>
                        <strong id="ares-sim-ai-status">WAITING FOR MISSION</strong>
                    </div>
                </div>

                <div class="ares-sim-ai-feeds">
                    <article class="ares-sim-ai-feed-card">
                        <div class="ares-sim-ai-feed-title">
                            <span>01 / ROVER CAMERA</span>
                            <strong id="ares-sim-camera-feed-status">STANDBY</strong>
                        </div>
                        <div class="ares-sim-ai-image-wrap">
                            <canvas id="ares-sim-camera-feed" width="480" height="270"></canvas>
                            <span class="ares-sim-ai-image-tag">RAW CAMERA FRAME</span>
                        </div>
                        <div class="ares-sim-ai-feed-meta">
                            <span>FRAME <strong id="ares-sim-camera-frame">--</strong></span>
                            <span id="ares-sim-camera-time">--:--:--</span>
                        </div>
                        <p>Live view from the camera physically mounted on the rover mast.</p>
                    </article>

                    <article class="ares-sim-ai-feed-card">
                        <div class="ares-sim-ai-feed-title">
                            <span>02 / U-NET SEGMENTATION</span>
                            <strong id="ares-sim-ai-model-status">WAITING</strong>
                        </div>
                        <div class="ares-sim-ai-image-wrap">
                            <canvas id="ares-sim-ai-feed" width="480" height="270"></canvas>
                            <span class="ares-sim-ai-image-tag">AI OVERLAY</span>
                        </div>
                        <div class="ares-sim-ai-feed-meta">
                            <span>FRAME <strong id="ares-sim-ai-frame">--</strong></span>
                            <span id="ares-sim-ai-time">--:--:--</span>
                        </div>
                        <p>Predicted mask for the exact same captured frame shown alongside.</p>
                    </article>
                </div>

                <div class="ares-sim-ai-results">
                    <div class="ares-sim-ai-result-topline">
                        <span>DETECTED TERRAIN DISTRIBUTION</span>
                        <span id="ares-sim-ai-frame-count">NO PREDICTION YET</span>
                    </div>

                    <div class="ares-sim-ai-terrain-grid" id="ares-sim-ai-terrain-grid">
                        <div class="ares-sim-ai-terrain-item"><span>SOIL</span><strong>--</strong></div>
                        <div class="ares-sim-ai-terrain-item"><span>BEDROCK</span><strong>--</strong></div>
                        <div class="ares-sim-ai-terrain-item"><span>SAND</span><strong>--</strong></div>
                        <div class="ares-sim-ai-terrain-item"><span>BIG ROCK</span><strong>--</strong></div>
                    </div>

                    <div class="ares-sim-ai-footer">
                        <span id="ares-sim-ai-latency">ROUND TRIP: --</span>
                        <span id="ares-sim-ai-pixels">CLASSIFIED PIXELS: --</span>
                        <span id="ares-sim-ai-source">SOURCE: SIMULATED ROVER CAMERA</span>
                    </div>
                </div>
            </section>
        `);

        cameraFeedCanvas = document.getElementById("ares-sim-camera-feed");
        aiFeedCanvas = document.getElementById("ares-sim-ai-feed");

        cameraFeedContext = cameraFeedCanvas.getContext("2d");
        aiFeedContext = aiFeedCanvas.getContext("2d");

        cameraPanelElements = {
            status: document.getElementById("ares-sim-ai-status"),
            cameraStatus: document.getElementById("ares-sim-camera-feed-status"),
            modelStatus: document.getElementById("ares-sim-ai-model-status"),
            frameCount: document.getElementById("ares-sim-ai-frame-count"),
            terrainGrid: document.getElementById("ares-sim-ai-terrain-grid"),
            latency: document.getElementById("ares-sim-ai-latency"),
            pixels: document.getElementById("ares-sim-ai-pixels"),
            cameraFrame: document.getElementById("ares-sim-camera-frame"),
            cameraTime: document.getElementById("ares-sim-camera-time"),
            aiFrame: document.getElementById("ares-sim-ai-frame"),
            aiTime: document.getElementById("ares-sim-ai-time")
        };

        renderTerrainLegend();

        [
            cameraFeedContext,
            aiFeedContext,
            pipCameraContext,
            pipSegmentContext,
            liveCameraContext
        ].forEach(context => {
            context.fillStyle = "#171b20";
            context.fillRect(0, 0, CONFIG.cameraWidth, CONFIG.cameraHeight);
            context.fillStyle = "#aaa39d";
            context.font = "12px sans-serif";
            context.textAlign = "center";
            context.fillText(
                "WAITING FOR CAMERA FRAME",
                CONFIG.cameraWidth / 2,
                CONFIG.cameraHeight / 2
            );
        });
    }

    // ==========================================
    // CAMERA FRAME CAPTURE
    // ==========================================

    function renderRoverCameraFrame() {
        const previousTarget = renderer.getRenderTarget();
        const previousXr = renderer.xr.enabled;

        try {
            renderer.xr.enabled = false;
            renderer.setRenderTarget(cameraRenderTarget);
            renderer.clear();
            renderer.render(scene, roverCamera);

            renderer.readRenderTargetPixels(
                cameraRenderTarget,
                0,
                0,
                CONFIG.cameraWidth,
                CONFIG.cameraHeight,
                cameraPixelBuffer
            );

        } finally {
            renderer.setRenderTarget(previousTarget);
            renderer.xr.enabled = previousXr;
        }

        const imageData = liveCameraContext.createImageData(
            CONFIG.cameraWidth,
            CONFIG.cameraHeight
        );

        const rowLength = CONFIG.cameraWidth * 4;

        for (let y = 0; y < CONFIG.cameraHeight; y++) {
            const sourceStart = (CONFIG.cameraHeight - 1 - y) * rowLength;
            const destinationStart = y * rowLength;

            imageData.data.set(
                cameraPixelBuffer.subarray(
                    sourceStart,
                    sourceStart + rowLength
                ),
                destinationStart
            );
        }

        liveCameraContext.putImageData(imageData, 0, 0);

        // Subtle optical vignette so the frame reads as a real camera capture.
        applyCameraVignette(liveCameraContext);

        // Live picture-in-picture preview tracks every rendered frame.
        // The dashboard panel is NOT touched here: it is only refreshed with
        // the frozen frame that was actually sent for inference.
        pipCameraContext.drawImage(
            liveCameraCanvas,
            0,
            0,
            CONFIG.cameraWidth,
            CONFIG.cameraHeight
        );
    }

    function applyCameraVignette(context) {
        const width = CONFIG.cameraWidth;
        const height = CONFIG.cameraHeight;

        const gradient = context.createRadialGradient(
            width * 0.5,
            height * 0.5,
            Math.min(width, height) * 0.34,
            width * 0.5,
            height * 0.5,
            Math.max(width, height) * 0.74
        );

        gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
        gradient.addColorStop(1, "rgba(12, 5, 2, 0.32)");

        context.fillStyle = gradient;
        context.fillRect(0, 0, width, height);
    }

    // ==========================================
    // MISSION TELEMETRY SNAPSHOT
    // ==========================================

    function getMissionElapsedSeconds() {
        if (!state.autonomousStartedAt) {
            return 0;
        }

        const now = state.autonomousPaused && state.autonomousPausedAt
            ? state.autonomousPausedAt
            : performance.now();

        const elapsedMilliseconds =
            now -
            state.autonomousStartedAt -
            state.autonomousPausedDuration;

        return Math.max(0, elapsedMilliseconds / 1000);
    }

    function getCameraTelemetrySnapshot(frameNumber) {
        const missionId = state.autonomousMissionId;

        return {
            missionId,
            frameNumber,

            roverX: Number(rover.position.x.toFixed(4)),
            roverY: Number(rover.position.y.toFixed(4)),
            roverZ: Number(rover.position.z.toFixed(4)),

            roverHeading: Number(state.heading.toFixed(5)),
            roverSpeed: Number(state.speed.toFixed(5)),

            roverDistance: Number(
                (state.autonomous
                    ? state.autonomousTravelled
                    : state.distance
                ).toFixed(4)
            ),

            missionElapsed: Number(
                (missionId
                    ? getMissionElapsedSeconds()
                    : state.elapsed
                ).toFixed(3)
            )
        };
    }

    // ==========================================
    // SEND CAMERA FRAME TO U-NET
    // ==========================================

    function formatCaptureClock(date) {
        return date.toLocaleTimeString("en-GB", { hour12: false });
    }

    function setFrameIdentity(frameNumber, capturedAt) {
        const clock = formatCaptureClock(capturedAt);

        cameraPanelElements.cameraFrame.textContent = `#${frameNumber}`;
        cameraPanelElements.cameraTime.textContent = clock;

        cameraPanelElements.aiFrame.textContent = `#${frameNumber}`;
        cameraPanelElements.aiTime.textContent = clock;
    }

    function dataUrlToBlob(dataUrl) {
        const separator = dataUrl.indexOf(",");
        const header = dataUrl.slice(0, separator);
        const encoded = dataUrl.slice(separator + 1);

        const mimeStart = header.indexOf(":") + 1;
        const mimeEnd = header.indexOf(";");
        const mime = header.slice(
            mimeStart,
            mimeEnd > mimeStart ? mimeEnd : header.length
        );

        const binary = atob(encoded);
        const bytes = new Uint8Array(binary.length);

        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }

        return new Blob([bytes], { type: mime || "image/jpeg" });
    }

    function terrainClassMarkup(terrainClass, valueMarkup) {
        return `
            <div class="ares-sim-ai-terrain-item" style="--class-color: ${terrainClass.color}">
                <span class="ares-sim-ai-terrain-label">
                    <i style="background: ${terrainClass.color}"></i>${terrainClass.label}
                </span>
                <strong>${valueMarkup}</strong>
            </div>
        `;
    }

    function renderTerrainLegend() {
        cameraPanelElements.terrainGrid.innerHTML = TERRAIN_CLASSES
            .map(terrainClass => terrainClassMarkup(terrainClass, "--"))
            .join("");
    }

    function markTerrainStale(isStale) {
        cameraPanelElements.terrainGrid.classList.toggle("is-stale", isStale);
    }

    function drawSegmentationErrorState(message) {
        const lines = String(message).split("\n");

        [aiFeedContext, pipSegmentContext].forEach(context => {
            context.clearRect(0, 0, CONFIG.cameraWidth, CONFIG.cameraHeight);

            context.fillStyle = "#160d0b";
            context.fillRect(0, 0, CONFIG.cameraWidth, CONFIG.cameraHeight);

            context.strokeStyle = "rgba(228, 94, 80, 0.55)";
            context.lineWidth = 2;
            context.strokeRect(
                6,
                6,
                CONFIG.cameraWidth - 12,
                CONFIG.cameraHeight - 12
            );

            context.fillStyle = "#e4837a";
            context.font = "bold 15px 'Space Grotesk', sans-serif";
            context.textAlign = "center";
            context.textBaseline = "middle";

            const lineHeight = 24;
            const startY =
                CONFIG.cameraHeight / 2 - ((lines.length - 1) * lineHeight) / 2;

            lines.forEach((line, index) => {
                context.fillText(
                    line,
                    CONFIG.cameraWidth / 2,
                    startY + index * lineHeight
                );
            });
        });
    }

    function drawSegmentationOverlay(base64Png) {
        return new Promise((resolve, reject) => {
            const overlayImage = new Image();

            overlayImage.onload = () => {
                [
                    [aiFeedContext, "clear"],
                    [pipSegmentContext, "clear"]
                ].forEach(([context]) => {
                    context.clearRect(
                        0,
                        0,
                        CONFIG.cameraWidth,
                        CONFIG.cameraHeight
                    );
                    context.drawImage(
                        overlayImage,
                        0,
                        0,
                        CONFIG.cameraWidth,
                        CONFIG.cameraHeight
                    );
                });

                resolve();
            };

            overlayImage.onerror = () => reject(
                new Error("Could not decode the segmentation mask.")
            );

            overlayImage.src = `data:image/png;base64,${base64Png}`;
        });
    }

    function updateTerrainDistribution(percentages, imageSize) {
        cameraPanelElements.terrainGrid.innerHTML = TERRAIN_CLASSES
            .map(terrainClass => {
                const matchedKey = Object.keys(percentages).find(
                    candidate =>
                        candidate.toLowerCase() === terrainClass.key
                );

                const rawValue = matchedKey
                    ? Number(percentages[matchedKey])
                    : 0;

                const value = Number.isFinite(rawValue) ? rawValue : 0;

                return terrainClassMarkup(terrainClass, `${value.toFixed(1)}%`);
            })
            .join("");

        const size = Number(imageSize) || 256;
        const totalPixels = size * size;

        cameraPanelElements.pixels.textContent =
            `CLASSIFIED PIXELS: ${totalPixels.toLocaleString("en-US")}`;
    }

    // ==========================================
    // SEND CAMERA FRAME TO U-NET
    // ==========================================

    async function captureAndAnalyzeFrame() {
        if (state.aiBusy || !state.running) return;

        state.aiBusy = true;

        // Capture the frame identity and rover telemetry BEFORE any
        // asynchronous work so each prediction is tied to the exact frame.
        const frameNumber = state.autonomousMissionId
            ? ++state.autonomousFrameNumber
            : state.frameCount + 1;

        const telemetry = getCameraTelemetrySnapshot(frameNumber);
        const capturedAt = new Date();

        state.framesCaptured++;

        cameraPanelElements.status.textContent = "CAPTURING FRAME";
        cameraPanelElements.cameraStatus.textContent = "CAPTURING";
        cameraPanelElements.modelStatus.textContent = "PROCESSING";

        let startedAt = 0;
        let timedOut = false;

        try {
            renderRoverCameraFrame();

            // Freeze the exact frame that will be sent for inference. The
            // dashboard camera panel is written ONLY here, so the displayed
            // image and the returned mask always belong to the same frame.
            cameraFeedContext.clearRect(
                0,
                0,
                CONFIG.cameraWidth,
                CONFIG.cameraHeight
            );
            cameraFeedContext.drawImage(
                liveCameraCanvas,
                0,
                0,
                CONFIG.cameraWidth,
                CONFIG.cameraHeight
            );

            setFrameIdentity(frameNumber, capturedAt);

            // Synchronous snapshot: the encoded JPEG cannot be changed by the
            // live preview loop while the request is in flight.
            const blob = dataUrlToBlob(
                liveCameraCanvas.toDataURL("image/jpeg", 0.88)
            );

            const formData = new FormData();

            formData.append(
                "file",
                blob,
                `ares_rover_frame_${frameNumber}.jpg`
            );

            formData.append("source", "simulation");

            // Frame number and rover telemetry.
            formData.append("frame_number", String(telemetry.frameNumber));

            formData.append("rover_x", String(telemetry.roverX));
            formData.append("rover_y", String(telemetry.roverY));
            formData.append("rover_z", String(telemetry.roverZ));

            formData.append("rover_heading", String(telemetry.roverHeading));
            formData.append("rover_speed", String(telemetry.roverSpeed));

            formData.append(
                "rover_distance",
                String(telemetry.roverDistance)
            );

            formData.append(
                "mission_elapsed",
                String(telemetry.missionElapsed)
            );

            // Preserve the mission ID captured with this frame.
            if (telemetry.missionId !== null && telemetry.missionId !== undefined) {
                formData.append(
                    "mission_id",
                    String(telemetry.missionId)
                );
            }

            cameraPanelElements.cameraStatus.textContent = "FRAME CAPTURED";
            cameraPanelElements.status.textContent = "SENDING TO U-NET";

            const controller = new AbortController();

            const timeoutHandle = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, CONFIG.inferenceTimeoutMs);

            startedAt = performance.now();

            let response;
            let result;

            try {
                response = await fetch(`${CONFIG.apiBase}/api/segment`, {
                    method: "POST",
                    body: formData,
                    signal: controller.signal
                });

                result = await response.json();
            } finally {
                clearTimeout(timeoutHandle);
            }

            if (!response.ok) {
                throw new Error(
                    (result && result.detail) ||
                    `Backend returned HTTP ${response.status}`
                );
            }

            if (!result || typeof result !== "object") {
                throw new Error("Backend returned an invalid response.");
            }

            const overlay = result.overlay || result.segmentation_mask;

            if (!overlay) {
                throw new Error(
                    "Backend response contained no segmentation mask."
                );
            }

            const processingTime = performance.now() - startedAt;

            // Draw the mask produced from this exact captured frame.
            await drawSegmentationOverlay(overlay);

            updateTerrainDistribution(
                result.terrain_percentages || {},
                result.image_size
            );

            markTerrainStale(false);

            state.frameCount++;
            state.framesProcessed++;
            state.lastProcessedFrameNumber = telemetry.frameNumber;
            state.lastInferenceLatencyMs = processingTime;
            state.backendOnline = true;

            cameraPanelElements.frameCount.textContent =
                `FRAME #${telemetry.frameNumber} · PROCESSED: ${state.framesProcessed}`;

            cameraPanelElements.latency.textContent =
                `ROUND TRIP: ${(processingTime / 1000).toFixed(2)} SEC`;

            cameraPanelElements.modelStatus.textContent =
                `U-NET / ${String(result.device || "DEVICE").toUpperCase()}`;

            cameraPanelElements.aiTime.textContent =
                formatCaptureClock(new Date());

            cameraPanelElements.status.textContent = "AI FRAME PROCESSED";

            // Publish the real inference outcome (and only the real one) for
            // the live analytics graphs.
            emitFrameEvent({
                type: "result",
                frameNumber: telemetry.frameNumber,
                capturedAt: capturedAt.toISOString(),
                percentages: result.terrain_percentages || {},
                imageSize: Number(result.image_size) || 256,
                device: result.device || null,
                latencyMs: Math.round(processingTime),
                recorded: Boolean(result.recorded),
                missionId: result.mission_id ?? telemetry.missionId,
                rover: {
                    x: telemetry.roverX,
                    y: telemetry.roverY,
                    z: telemetry.roverZ,
                    heading: telemetry.roverHeading,
                    speed: telemetry.roverSpeed,
                    distance: telemetry.roverDistance
                },
                missionElapsed: telemetry.missionElapsed
            });

            console.log("ARES camera frame processed:", {
                frame: telemetry.frameNumber,
                missionId: telemetry.missionId,
                recorded: result.recorded,
                databaseMissionId: result.mission_id,
                latencyMs: Math.round(processingTime),
                roverPosition: {
                    x: telemetry.roverX,
                    y: telemetry.roverY,
                    z: telemetry.roverZ
                },
                roverHeading: telemetry.roverHeading,
                roverSpeed: telemetry.roverSpeed,
                roverDistance: telemetry.roverDistance,
                missionElapsed: telemetry.missionElapsed
            });

        } catch (error) {
            handleInferenceFailure(error, frameNumber, capturedAt, timedOut);
        } finally {
            state.aiBusy = false;
        }
    }

    // Shown when the backend cannot be reached or does not answer in time.
    // Deliberately does NOT synthesise a mask or terrain percentages: the
    // dashboard reports the failure instead of inventing a prediction.
    function handleInferenceFailure(error, frameNumber, capturedAt, timedOut) {
        const aborted = timedOut || (error && error.name === "AbortError");

        state.backendOnline = aborted ? null : false;

        console.warn(
            "ARES segmentation request failed (no result is fabricated):",
            (error && error.message) || error
        );

        drawSegmentationErrorState(
            aborted
                ? "INFERENCE TIMED OUT\nBACKEND DID NOT RESPOND"
                : "SEGMENTATION UNAVAILABLE\nBACKEND NOT REACHABLE"
        );

        markTerrainStale(true);
        setFrameIdentity(frameNumber, capturedAt);

        cameraPanelElements.status.textContent = aborted
            ? "INFERENCE TIMEOUT"
            : "BACKEND UNAVAILABLE";

        cameraPanelElements.cameraStatus.textContent = "FRAME CAPTURED";

        cameraPanelElements.modelStatus.textContent = aborted
            ? "TIMEOUT — NO RESULT"
            : "OFFLINE — NO INFERENCE";

        cameraPanelElements.latency.textContent = "ROUND TRIP: --";

        cameraPanelElements.frameCount.textContent =
            state.framesProcessed > 0
                ? `FRAME #${frameNumber} FAILED · LAST GOOD: #${state.lastProcessedFrameNumber}`
                : `FRAME #${frameNumber} FAILED · NO PREDICTION YET`;

        // Report the failure honestly - no mask or percentages are invented.
        emitFrameEvent({
            type: "error",
            frameNumber,
            capturedAt: capturedAt.toISOString(),
            reason: aborted ? "timeout" : "backend_unavailable",
            missionId: state.autonomousMissionId
        });
    }

    // ==========================================
    // TERRAIN GRID EXPORT
    // ==========================================

    // Samples the SAME procedural terrain that the 3D scene renders into a
    // regular grid. The 2D planning map, the A* planner and the 3D rover all
    // therefore operate on one identical terrain representation, and the grid
    // coordinates map linearly onto the Three.js world (see
    // convertGridPointToWorld below).
    function sampleTerrainGrid(size = 64) {
        const n = Math.max(16, Math.min(128, Math.round(Number(size) || 64)));
        const span = CONFIG.routeWorldSpan;
        const cellSpan = span / n;
        const count = n * n;

        const grid = {
            size: n,
            worldSpan: span,
            cellWorldSpan: cellSpan,
            elevation: new Float32Array(count),
            slope: new Float32Array(count),
            risk: new Float32Array(count),
            blocked: new Uint8Array(count),
            classIndex: new Uint8Array(count),
            classes: TERRAIN_CLASSES.map(terrainClass => terrainClass.key),
            classColors: TERRAIN_CLASSES.map(terrainClass => terrainClass.color),
            obstacles: [],
            source: "ares-procedural-terrain",
            terrainSeed: 4812,
            generatedAt: new Date().toISOString()
        };

        const step = Math.max(0.35, cellSpan * 0.6);
        const clearance = 0.85;

        // Pass 1 - elevation, slope and obstacle occupancy.
        for (let gy = 0; gy < n; gy++) {
            for (let gx = 0; gx < n; gx++) {
                const wx = ((gx + 0.5) / n - 0.5) * span;
                const wz = ((gy + 0.5) / n - 0.5) * span;
                const index = gy * n + gx;

                const elevation = terrainHeight(wx, wz);
                const hx = terrainHeight(wx + step, wz) - terrainHeight(wx - step, wz);
                const hz = terrainHeight(wx, wz + step) - terrainHeight(wx, wz - step);
                const slope = Math.hypot(hx, hz) / (2 * step);

                let blocked = false;

                for (const obstacle of obstacles) {
                    if (
                        Math.hypot(obstacle.x - wx, obstacle.z - wz) <
                        obstacle.radius + clearance
                    ) {
                        blocked = true;
                        break;
                    }
                }

                grid.elevation[index] = elevation;
                grid.slope[index] = slope;
                grid.blocked[index] = blocked ? 1 : 0;
            }
        }

        // Pass 2 - data-driven terrain classification. Thresholds are derived
        // from the actual slope distribution of THIS terrain rather than fixed
        // constants, so the 4 classes stay meaningful whatever the noise scale.
        const sortedSlopes = Array.from(grid.slope).sort((a, b) => a - b);
        const percentile = ratio => sortedSlopes[
            Math.min(count - 1, Math.max(0, Math.floor(ratio * count)))
        ];

        const sandThreshold = percentile(0.18);
        const bedrockThreshold = percentile(0.72);
        const rockThreshold = percentile(0.92);
        const riskScale = rockThreshold > 1e-6 ? rockThreshold : 1;

        for (let index = 0; index < count; index++) {
            const slope = grid.slope[index];
            const blocked = grid.blocked[index] === 1;
            const slopeNorm = Math.min(1, slope / riskScale);

            let classIndex = 0;
            if (blocked || slope >= rockThreshold) classIndex = 3;
            else if (slope >= bedrockThreshold) classIndex = 1;
            else if (slope <= sandThreshold) classIndex = 2;

            grid.classIndex[index] = classIndex;
            grid.risk[index] = Math.min(10, slopeNorm * 7 + (blocked ? 5 : 0));
        }

        for (let gy = 0; gy < n; gy++) {
            for (let gx = 0; gx < n; gx++) {
                if (grid.blocked[gy * n + gx] === 1) {
                    grid.obstacles.push({ x: gx, y: gy });
                }
            }
        }

        return grid;
    }

    // ==========================================
    // ROUTE OVERLAY (3D)
    // ==========================================

    let routeLine = null;
    let routeMarkers = [];

    function disposeRouteMarker(marker) {
        if (!marker) return;
        marker.geometry.dispose();
        marker.material.dispose();
        scene.remove(marker);
    }

    function clearRouteOverlay() {
        if (routeLine) {
            routeLine.geometry.dispose();
            routeLine.material.dispose();
            scene.remove(routeLine);
            routeLine = null;
        }

        routeMarkers.forEach(disposeRouteMarker);
        routeMarkers = [];
    }

    function createRouteMarker(position, color) {
        const marker = new THREE.Mesh(
            new THREE.CylinderGeometry(0.45, 0.45, 2.6, 12),
            new THREE.MeshStandardMaterial({
                color,
                emissive: color,
                emissiveIntensity: 0.5,
                transparent: true,
                opacity: 0.92,
                roughness: 0.6
            })
        );

        marker.position.set(position.x, position.y + 1.4, position.z);
        scene.add(marker);

        return marker;
    }

    function showRouteOverlay(path) {
        if (!scene) return;

        clearRouteOverlay();

        if (!Array.isArray(path) || path.length < 2) return;

        const points = path.map(point => {
            if (
                !point ||
                !Number.isFinite(Number(point.x)) ||
                !Number.isFinite(Number(point.y))
            ) {
                throw new Error("Route overlay received an invalid waypoint.");
            }

            const world = convertGridPointToWorld({
                x: Number(point.x),
                y: Number(point.y)
            });

            return new THREE.Vector3(
                world.x,
                terrainHeight(world.x, world.z) + 0.22,
                world.z
            );
        });

        const geometry = new THREE.BufferGeometry().setFromPoints(points);

        routeLine = new THREE.Line(
            geometry,
            new THREE.LineBasicMaterial({
                color: 0x53d0ff,
                transparent: true,
                opacity: 0.95,
                depthWrite: false
            })
        );

        routeLine.renderOrder = 4;
        scene.add(routeLine);

        routeMarkers.push(
            createRouteMarker(points[0], 0x43bd78),
            createRouteMarker(points[points.length - 1], 0xed8545)
        );
    }

    // ==========================================
    // FRAME EVENT BUS
    // ==========================================

    // Only real inference outcomes are emitted here. A failure emits an error
    // event - never a synthetic result - so analytics built on this bus cannot
    // display fabricated terrain data.
    const frameListeners = new Set();

    function emitFrameEvent(payload) {
        frameListeners.forEach(listener => {
            try {
                listener(payload);
            } catch (error) {
                console.error("ARES frame listener failed:", error);
            }
        });
    }

    // ==========================================
    // AUTONOMOUS ROUTE MAPPING
    // ==========================================

    /*
     * Route planner grid: 64 x 64.
     * Grid cell: 4 image pixels.
     * The route is mapped into the generated 3D terrain.
     *
     * This is a visualization mapping, not a
     * geographically aligned Mars terrain model.
     */

    function convertGridPointToWorld(point) {
        const imageX = point.x * 4 + 2;
        const imageY = point.y * 4 + 2;

        const normalizedX = imageX / 256;
        const normalizedY = imageY / 256;

        return new THREE.Vector3(
            (normalizedX - 0.5) * CONFIG.routeWorldSpan,
            0,
            (normalizedY - 0.5) * CONFIG.routeWorldSpan
        );
    }

    function prepareAutonomousPath(path) {
        if (!Array.isArray(path) || path.length < 2) {
            throw new Error("Autonomous route must contain at least two points.");
        }

        const points = path.map(point => {
            if (
                !point ||
                !Number.isFinite(Number(point.x)) ||
                !Number.isFinite(Number(point.y))
            ) {
                throw new Error("Autonomous route contains an invalid point.");
            }

            const x = Number(point.x);
            const y = Number(point.y);

            if (x < 0 || x > 63 || y < 0 || y > 63) {
                throw new Error("Route waypoint is outside the 64 x 64 grid.");
            }

            return convertGridPointToWorld({ x, y });
        });

        const lengths = [];
        let totalLength = 0;

        for (let i = 1; i < points.length; i++) {
            const length = points[i].distanceTo(points[i - 1]);

            if (length <= 0) continue;

            lengths.push({
                start: totalLength,
                end: totalLength + length,
                length,
                from: points[i - 1],
                to: points[i]
            });

            totalLength += length;
        }

        if (totalLength <= 0 || lengths.length === 0) {
            throw new Error("Autonomous route has zero length.");
        }

        return { points, lengths, totalLength };
    }

    function getAutonomousPosition(progress) {
        const targetDistance =
            THREE.MathUtils.clamp(progress, 0, 1) *
            state.autonomousTotalLength;

        const segments = state.autonomousPathLengths;

        for (const segment of segments) {
            if (targetDistance <= segment.end) {
                const segmentProgress = segment.length > 0
                    ? (targetDistance - segment.start) / segment.length
                    : 0;

                return {
                    position: segment.from.clone().lerp(
                        segment.to,
                        THREE.MathUtils.clamp(segmentProgress, 0, 1)
                    ),
                    segment
                };
            }
        }

        const last = state.autonomousPath[state.autonomousPath.length - 1];

        return {
            position: last.clone(),
            segment: segments[segments.length - 1]
        };
    }

    function updateWheelRotation(movementDistance) {
        if (movementDistance <= 0) return;

        roverWheels.forEach(wheel => {
            wheel.rotation.x += movementDistance / CONFIG.wheelRadius;
        });
    }

    function updateAutonomousRover() {
        if (!state.autonomous || state.autonomousPaused) return;

        const now = performance.now();

        const routePosition = getAutonomousPosition(
            state.autonomousProgress
        );

        const nextPosition = routePosition.position;
        const previousPosition = state.autonomousLastPosition;

        if (previousPosition) {
            const movement = nextPosition.clone().sub(previousPosition);
            const movementDistance = movement.length();

            if (movementDistance > 0.000001) {
                const direction = movement.clone().normalize();

                // Rover's forward direction is local negative Z.
                state.heading = Math.atan2(-direction.x, -direction.z);
                rover.rotation.y = state.heading;

                const elapsedSeconds = state.autonomousLastUpdate > 0
                    ? Math.max((now - state.autonomousLastUpdate) / 1000, 0.001)
                    : 0.001;

                state.speed = movementDistance / elapsedSeconds;

                updateWheelRotation(movementDistance);

                state.distance += movementDistance;

                state.battery = Math.max(
                    0,
                    state.battery - movementDistance * 0.003
                );
            } else {
                state.speed = 0;
            }
        }

        const resolved = resolveRoverPosition(
            nextPosition.x,
            nextPosition.z
        );

        rover.position.x = resolved.x;
        rover.position.z = resolved.z;
        applyRoverPose(0.05);

        state.autonomousLastPosition = nextPosition.clone();

        state.autonomousTravelled =
            state.autonomousProgress * state.autonomousTotalLength;

        state.autonomousLastUpdate = now;

        if (state.battery <= 0) {
            stopAutonomousMission();
            setStatus("BATTERY DEPLETED", "POWER OFF");
        }
    }

    // ==========================================
    // AUTONOMOUS MISSION API
    // ==========================================

    function startAutonomousMission(options = {}) {
        try {
            if (state.autonomous) {
                throw new Error("An autonomous mission is already active.");
            }

            const {
                path,
                speed = 18,
                missionId = null
            } = options;

            const numericSpeed = Number(speed);

            if (!Number.isFinite(numericSpeed) || numericSpeed <= 0) {
                throw new Error("Autonomous rover speed must be greater than zero.");
            }

            const prepared = prepareAutonomousPath(path);

            state.autonomousPath = prepared.points;
            state.autonomousPathLengths = prepared.lengths;
            state.autonomousTotalLength = prepared.totalLength;

            state.autonomousProgress = 0;
            state.autonomousTravelled = 0;
            state.autonomousSpeed = numericSpeed;
            state.autonomousMissionId = missionId;
            state.autonomousLastPosition = null;
            state.autonomousLastUpdate = 0;

            // Reset mission-specific camera recording.
            state.autonomousFrameNumber = 0;
            state.autonomousStartedAt = performance.now();
            state.autonomousPausedAt = 0;
            state.autonomousPausedDuration = 0;

            state.explore = false;
            state.autonomous = true;
            state.autonomousPaused = false;
            state.running = true;
            state.lastCameraCapture = 0;

            clearKeys();

            state.distance = 0;
            state.elapsed = 0;
            state.speed = 0;

            const startPosition = state.autonomousPath[0];

            rover.position.set(
                startPosition.x,
                terrainHeight(startPosition.x, startPosition.z),
                startPosition.z
            );

            state.heading = 0;
            state.autonomousLastPosition = rover.position.clone();

            const firstTarget = getAutonomousPosition(0.001).position;
            const direction = firstTarget.clone().sub(rover.position);

            if (direction.lengthSq() > 0.00001) {
                state.heading = Math.atan2(-direction.x, -direction.z);
            }

            rover.rotation.y = state.heading;

            setStatus("AUTONOMOUS MISSION ACTIVE", "AUTONOMOUS");

            cameraPanelElements.status.textContent =
                "AUTONOMOUS CAMERA ACTIVE";

            cameraPanelElements.cameraStatus.textContent = "CAPTURING";
            updateControlInterface();
            updateTelemetry();

            console.log(
                "ARES autonomous mission started:",
                state.autonomousMissionId,
                "|",
                state.autonomousPath.length,
                "waypoints",
                "| speed:",
                state.autonomousSpeed
            );

            return true;

        } catch (error) {
            console.error("ARES autonomous mission could not start:", error);
            throw error;
        }
    }

    function setAutonomousProgress(progress) {
        if (!state.autonomous || state.autonomousPaused) {
            return false;
        }

        const nextProgress = THREE.MathUtils.clamp(
            Number(progress),
            0,
            1
        );

        if (!Number.isFinite(nextProgress)) {
            throw new Error("Invalid autonomous mission progress.");
        }

        if (nextProgress < state.autonomousProgress) {
            return false;
        }

        state.autonomousProgress = nextProgress;

        updateAutonomousRover();
        updateTelemetry();

        return true;
    }

    function pauseAutonomousMission() {
        if (!state.autonomous || state.autonomousPaused) return false;

        state.autonomousPaused = true;
        state.running = false;
        state.speed = 0;
        state.autonomousLastUpdate = 0;

        state.autonomousPausedAt = performance.now();

        clearKeys();

        setStatus("AUTONOMOUS MISSION PAUSED", "PAUSED");
        updateControlInterface();
        updateTelemetry();

        return true;
    }

    function resumeAutonomousMission() {
        if (!state.autonomous || !state.autonomousPaused) return false;

        const now = performance.now();

        if (state.autonomousPausedAt) {
            state.autonomousPausedDuration +=
                now - state.autonomousPausedAt;
        }

        state.autonomousPausedAt = 0;

        state.autonomousPaused = false;
        state.running = true;
        state.lastCameraCapture = 0;
        state.autonomousLastUpdate = 0;

        setStatus("AUTONOMOUS MISSION ACTIVE", "AUTONOMOUS");
        updateControlInterface();

        return true;
    }

    function finishAutonomousMission() {
        if (!state.autonomous) return false;

        state.autonomousProgress = 1;

        updateAutonomousRover();

        state.autonomous = false;
        state.autonomousPaused = false;
        state.running = false;
        state.speed = 0;

        state.autonomousLastUpdate = 0;
        state.autonomousPausedAt = 0;

        clearKeys();

        setStatus("AUTONOMOUS MISSION COMPLETED", "COMPLETED");
        updateControlInterface();
        updateTelemetry();

        return true;
    }

    function stopAutonomousMission() {
        if (!state.autonomous && !state.autonomousPaused) {
            return false;
        }

        state.autonomous = false;
        state.autonomousPaused = false;
        state.running = false;
        state.explore = true;
        state.speed = 0;

        state.autonomousProgress = 0;
        state.autonomousPath = [];
        state.autonomousPathLengths = [];
        state.autonomousTotalLength = 0;
        state.autonomousTravelled = 0;
        state.autonomousLastPosition = null;
        state.autonomousLastUpdate = 0;
        state.autonomousMissionId = null;

        state.autonomousStartedAt = 0;
        state.autonomousPausedAt = 0;
        state.autonomousPausedDuration = 0;
        state.autonomousFrameNumber = 0;

        clearKeys();

        setStatus("AUTONOMOUS MISSION ABORTED", "ABORTED");
        updateControlInterface();
        updateTelemetry();

        return true;
    }

    // ==========================================
    // PUBLIC SIMULATION API
    // ==========================================

    window.ARES3DSimulation = {
        startAutonomousMission,
        setAutonomousProgress,
        pauseAutonomousMission,
        resumeAutonomousMission,
        finishAutonomousMission,
        stopAutonomousMission,

        // Navigation surface: the terrain grid the rover actually drives on,
        // the 3D route overlay, and the real-inference event bus.
        getTerrainGrid(size) {
            return sampleTerrainGrid(size);
        },

        showRoute(path) {
            showRouteOverlay(path);
        },

        clearRoute() {
            clearRouteOverlay();
        },

        onFrame(listener) {
            if (typeof listener === "function") frameListeners.add(listener);
        },

        offFrame(listener) {
            frameListeners.delete(listener);
        },

        getState() {
            return {
                running: state.running,
                autonomous: state.autonomous,
                paused: state.autonomousPaused,

                progress: state.autonomousProgress,

                position: {
                    x: rover.position.x,
                    y: rover.position.y,
                    z: rover.position.z
                },

                heading: state.heading,
                speed: state.speed,

                distance: state.distance,
                autonomousDistance: state.autonomousTravelled,
                routeWorldDistance: state.autonomousTotalLength,

                battery: state.battery,
                elapsed: state.autonomousMissionId
                    ? getMissionElapsedSeconds()
                    : state.elapsed,

                missionId: state.autonomousMissionId,
                frameNumber: state.autonomousFrameNumber,
                framesCaptured: state.framesCaptured,
                framesProcessed: state.framesProcessed,
                lastInferenceLatencyMs: state.lastInferenceLatencyMs,
                backendOnline: state.backendOnline
            };
        }
    };

    // Alias with the name used by the analytics module.
    window.ARES3DSimulation.getTelemetry = window.ARES3DSimulation.getState;

    // ==========================================
    // MANUAL CONTROLS
    // ==========================================

    function bindControls() {
        window.addEventListener("keydown", event => {
            const key = event.key.toLowerCase();

            if (["w", "a", "s", "d", " "].includes(key)) {
                event.preventDefault();
            }

            if (state.autonomous) return;

            if (key === "w" || key === "arrowup") keys.forward = true;
            if (key === "s" || key === "arrowdown") keys.backward = true;
            if (key === "a" || key === "arrowleft") keys.left = true;
            if (key === "d" || key === "arrowright") keys.right = true;
            if (key === " ") keys.brake = true;
            if (key === "r") resetSimulation();
        });

        window.addEventListener("keyup", event => {
            const key = event.key.toLowerCase();

            if (key === "w" || key === "arrowup") keys.forward = false;
            if (key === "s" || key === "arrowdown") keys.backward = false;
            if (key === "a" || key === "arrowleft") keys.left = false;
            if (key === "d" || key === "arrowright") keys.right = false;
            if (key === " ") keys.brake = false;
        });

        window.addEventListener("blur", clearKeys);

        elements.start.addEventListener("click", startSimulation);
        elements.pause.addEventListener("click", pauseSimulation);
        elements.reset.addEventListener("click", resetSimulation);

        elements.follow.addEventListener("click", () => setCameraMode("FOLLOW"));
        elements.orbit.addEventListener("click", () => setCameraMode("ORBIT"));

        elements.speedSlider.addEventListener("input", () => {
            elements.speedValue.textContent =
                `${elements.speedSlider.value}%`;
        });

        canvas.addEventListener("pointerdown", event => {
            if (state.cameraMode !== "ORBIT") return;

            state.pointerDown = true;
            state.lastPointerX = event.clientX;
            state.lastPointerY = event.clientY;

            canvas.setPointerCapture(event.pointerId);
        });

        canvas.addEventListener("pointermove", event => {
            if (!state.pointerDown || state.cameraMode !== "ORBIT") return;

            const deltaX = event.clientX - state.lastPointerX;
            const deltaY = event.clientY - state.lastPointerY;

            state.orbitAngle -= deltaX * 0.006;

            state.orbitHeight = THREE.MathUtils.clamp(
                state.orbitHeight + deltaY * 0.035,
                2,
                22
            );

            state.lastPointerX = event.clientX;
            state.lastPointerY = event.clientY;
        });

        canvas.addEventListener("pointerup", () => {
            state.pointerDown = false;
        });

        canvas.addEventListener("pointercancel", () => {
            state.pointerDown = false;
        });

        canvas.addEventListener("wheel", event => {
            if (state.cameraMode !== "ORBIT") return;

            event.preventDefault();

            state.orbitDistance = THREE.MathUtils.clamp(
                state.orbitDistance + event.deltaY * 0.015,
                5,
                30
            );
        }, { passive: false });
    }

    function clearKeys() {
        Object.keys(keys).forEach(key => {
            keys[key] = false;
        });
    }

    // ==========================================
    // SIMULATION CONTROLS
    // ==========================================

    function startSimulation() {
        if (state.autonomous) return;

        state.explore = true;
        state.running = true;
        state.lastCameraCapture = 0;

        clearKeys();

        setStatus("AUTONOMOUS DRIVE ACTIVE", "AUTONOMOUS");
        updateControlInterface();
    }

    function pauseSimulation() {
        if (state.autonomous) return;

        state.running = false;

        clearKeys();
        state.speed = 0;

        setStatus("SIMULATION PAUSED", "PAUSED");
        updateControlInterface();
    }

    function resetSimulation() {
        if (state.autonomous) {
            stopAutonomousMission();
        }

        state.running = false;
        state.explore = true;
        state.speed = 0;
        state.heading = 0;
        state.distance = 0;
        state.battery = 100;
        state.elapsed = 0;

        state.orbitAngle = 0;
        state.orbitHeight = 5;
        state.orbitDistance = 12;

        rover.position.set(
            CONFIG.roverStartX,
            terrainHeight(CONFIG.roverStartX, CONFIG.roverStartZ),
            CONFIG.roverStartZ
        );

        rover.rotation.set(0, 0, 0);

        roverWheels.forEach(wheel => {
            wheel.rotation.set(0, 0, 0);
        });

        clearKeys();
        setCameraMode("FOLLOW");

        setStatus("SIMULATION RESET", "STANDBY");

        updateTelemetry();
        updateControlInterface();
    }

    function updateControlInterface() {
        const locked = state.autonomous || state.autonomousPaused;
        const modeLabel = document.getElementById("ares-sim-mode");

        if (modeLabel) {
            modeLabel.textContent = state.autonomous || state.autonomousPaused
                ? "ROUTE AUTONOMY"
                : state.explore
                    ? "AUTONOMOUS DRIVE"
                    : "MANUAL CONTROL";
        }

        elements.start.disabled = state.running || locked;
        elements.pause.disabled = !state.running || locked;
        elements.reset.disabled = locked;

        elements.start.textContent =
            state.running ? "RUNNING" : "START";

        elements.pause.textContent =
            state.running ? "PAUSE" : "PAUSED";
    }

    function setCameraMode(mode) {
        state.cameraMode = mode;

        if (mode === "ORBIT") {
            state.orbitAngle = state.heading;
        }

        elements.cameraMode.textContent = mode;

        elements.follow.classList.toggle("active", mode === "FOLLOW");
        elements.orbit.classList.toggle("active", mode === "ORBIT");

        updateOrbitCamera();
    }

    function setStatus(message, roverStatus) {
        elements.status.textContent = message;
        elements.roverStatus.textContent = roverStatus;
    }

    // ==========================================
    // MANUAL ROVER MOVEMENT
    // ==========================================

    function updateManualRover(delta) {
        if (!state.running) {
            state.speed = THREE.MathUtils.damp(state.speed, 0, 5, delta);
            return;
        }

        const forward = keys.forward ? 1 : 0;
        const backward = keys.backward ? 1 : 0;

        const steering =
            (keys.left ? 1 : 0) -
            (keys.right ? 1 : 0);

        const throttle = forward - backward;

        const speedMultiplier =
            Number(elements.speedSlider.value) / 100;

        const maximumSpeed = CONFIG.maxSpeed * speedMultiplier;

        if (keys.brake) {
            state.speed = THREE.MathUtils.damp(
                state.speed,
                0,
                CONFIG.braking,
                delta
            );
        } else if (throttle !== 0) {
            const targetSpeed = throttle > 0
                ? maximumSpeed
                : -maximumSpeed * 0.55;

            state.speed = THREE.MathUtils.damp(
                state.speed,
                targetSpeed,
                CONFIG.acceleration,
                delta
            );
        } else {
            state.speed = THREE.MathUtils.damp(
                state.speed,
                0,
                1.3,
                delta
            );
        }

        const steeringFactor = THREE.MathUtils.clamp(
            Math.abs(state.speed) / 1.5,
            0.25,
            1
        );

        state.heading +=
            steering *
            CONFIG.steeringSpeed *
            steeringFactor *
            delta *
            Math.sign(state.speed || 1);

        rover.rotation.y = state.heading;

        const movement = state.speed * delta;

        const proposedX = rover.position.x - Math.sin(state.heading) * movement;
        const proposedZ = rover.position.z - Math.cos(state.heading) * movement;
        const blocked = slopeBlocks(
            proposedX,
            proposedZ,
            rover.position.x,
            rover.position.z
        );
        const resolved = blocked
            ? { x: rover.position.x, z: rover.position.z, hit: true, steer: 1 }
            : resolveRoverPosition(proposedX, proposedZ);

        if (resolved.hit) {
            state.speed *= 0.35;
            state.heading += resolved.steer * 1.4 * delta;
        }

        const travelled = Math.hypot(
            resolved.x - rover.position.x,
            resolved.z - rover.position.z
        );

        rover.position.x = resolved.x;
        rover.position.z = resolved.z;
        applyRoverPose(delta);

        roverWheels.forEach((wheel, index) => {
            wheel.rotation.x += travelled / CONFIG.wheelRadius;

            if (wheelSteering[index]) {
                wheel.rotation.y = steering * 0.18;
            }
        });

        state.distance += travelled;

        if (travelled > 0.001) {
            state.elapsed += delta;
            state.battery = Math.max(
                0,
                state.battery - travelled * 0.003
            );
        }

        if (state.battery <= 0) {
            pauseSimulation();
            setStatus("BATTERY DEPLETED", "POWER OFF");
        }
    }

    function updateExploreRover(delta) {
        if (!state.running) {
            state.speed = THREE.MathUtils.damp(state.speed, 0, 5, delta);
            applyRoverPose(delta);
            return;
        }

        const guidance = preferredSteer();
        const manualSteer =
            (keys.left ? 1 : 0) -
            (keys.right ? 1 : 0);
        const steer = manualSteer !== 0
            ? manualSteer
            : guidance.steer + Math.sin(state.elapsed * 0.23) * 0.12;

        state.heading += steer * 1.15 * delta;

        const speedMultiplier = Number(elements.speedSlider.value) / 100;
        let targetSpeed = CONFIG.maxSpeed * 0.72 * speedMultiplier;

        if (keys.brake) {
            targetSpeed = 0;
        } else if (keys.backward) {
            targetSpeed = -CONFIG.maxSpeed * 0.4 * speedMultiplier;
        } else if (guidance.blocked) {
            // Back out slowly and turn away when boxed in by rocks or crater walls
            targetSpeed = -CONFIG.maxSpeed * 0.24 * speedMultiplier;
            state.heading += (guidance.steer || 1) * 2.1 * delta;
        }

        state.speed = THREE.MathUtils.damp(
            state.speed,
            targetSpeed,
            CONFIG.acceleration,
            delta
        );

        const movement = state.speed * delta;
        const proposedX = rover.position.x - Math.sin(state.heading) * movement;
        const proposedZ = rover.position.z - Math.cos(state.heading) * movement;
        const blocked = slopeBlocks(
            proposedX,
            proposedZ,
            rover.position.x,
            rover.position.z
        );
        const resolved = blocked
            ? { x: rover.position.x, z: rover.position.z, hit: true, steer: guidance.steer || 1 }
            : resolveRoverPosition(proposedX, proposedZ);

        if (resolved.hit) {
            state.speed = Math.min(state.speed, 0) * 0.4;
            state.heading += resolved.steer * 2.2 * delta;
            setStatus(
                blocked ? "STEEP TERRAIN — REROUTING" : "ROCK COLLISION — REROUTING",
                "AVOIDING"
            );
        } else if (elements.roverStatus.textContent === "AVOIDING") {
            setStatus("AUTONOMOUS DRIVE ACTIVE", "AUTONOMOUS");
        }

        const travelled = Math.hypot(
            resolved.x - rover.position.x,
            resolved.z - rover.position.z
        );

        rover.position.x = resolved.x;
        rover.position.z = resolved.z;
        applyRoverPose(delta);
        updateWheelRotation(travelled);

        roverWheels.forEach((wheel, index) => {
            if (wheelSteering[index]) {
                wheel.rotation.y = steer * 0.22;
            }
        });

        state.distance += travelled;
        state.elapsed += delta;

        if (travelled > 0.0001) {
            state.battery = Math.max(0, state.battery - travelled * 0.003);
        }

        if (state.battery <= 0) {
            pauseSimulation();
            setStatus("BATTERY DEPLETED", "POWER OFF");
        }
    }

    function updateRover(delta) {
        if (state.autonomous) {
            if (!state.autonomousPaused) {
                const resolved = resolveRoverPosition(
                    rover.position.x,
                    rover.position.z
                );
                rover.position.x = resolved.x;
                rover.position.z = resolved.z;
            }

            applyRoverPose(delta);
            return;
        }

        if (state.explore) {
            updateExploreRover(delta);
            return;
        }

        updateManualRover(delta);
    }

    // ==========================================
    // TELEMETRY
    // ==========================================

    function updateTelemetry() {
        const headingDegrees =
            ((THREE.MathUtils.radToDeg(state.heading) % 360) + 360) % 360;

        elements.position.textContent =
            `X: ${rover.position.x.toFixed(1)} / Z: ${rover.position.z.toFixed(1)}`;

        elements.speed.textContent =
            Math.abs(state.speed).toFixed(2);

        elements.heading.textContent =
            `${Math.round(headingDegrees).toString().padStart(3, "0")}°`;

        elements.distance.textContent =
            state.distance.toFixed(1);

        elements.battery.textContent =
            `${state.battery.toFixed(1)}%`;

        const displayedElapsed = state.autonomousMissionId
            ? getMissionElapsedSeconds()
            : state.elapsed;

        const minutes = Math.floor(displayedElapsed / 60);
        const seconds = Math.floor(displayedElapsed % 60);

        elements.clock.textContent =
            `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }

    // ==========================================
    // RESIZE AND CLEANUP
    // ==========================================

    function resizeRenderer() {
        const width = viewport.clientWidth;
        const height = viewport.clientHeight;

        if (!width || !height) return;

        renderer.setSize(width, height, false);

        camera.aspect = width / height;
        camera.updateProjectionMatrix();
    }

    function disposeCameraResources() {
        if (cameraRenderTarget) {
            cameraRenderTarget.dispose();
        }

        if (animationFrame !== null) {
            cancelAnimationFrame(animationFrame);
        }
    }

    // ==========================================
    // MAIN ANIMATION LOOP
    // ==========================================

    function animate() {
        animationFrame = requestAnimationFrame(animate);

        const delta = Math.min(clock.getDelta(), 0.05);

        updateRover(delta);
        updateDustParticles(delta);

        if (sunLight && sunTarget) {
            sunLight.position.set(
                rover.position.x - 26,
                rover.position.y + 36,
                rover.position.z + 16
            );
            sunTarget.position.set(
                rover.position.x,
                rover.position.y,
                rover.position.z
            );
            sunLight.target.updateMatrixWorld();
        }

        if (state.cameraMode === "FOLLOW") {
            updateFollowCamera(delta);
        } else {
            updateOrbitCamera();
        }

        const now = performance.now();

        if (now - lastTelemetryUpdate > 100) {
            updateTelemetry();
            lastTelemetryUpdate = now;
        }

        renderer.render(scene, camera);

        if (!state.aiBusy && now - lastCameraPreview > 120) {
            lastCameraPreview = now;
            renderRoverCameraFrame();
        }

        // Capture only while the rover is actively running.
        // Each capture is linked to the mission active at capture time.
        if (
            state.running &&
            !state.aiBusy &&
            now - state.lastCameraCapture >= CONFIG.cameraCaptureInterval
        ) {
            state.lastCameraCapture = now;
            captureAndAnalyzeFrame();
        }
    }

    // ==========================================
    // START APPLICATION
    // ==========================================

    initialize();

})();
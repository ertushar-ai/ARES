/*
 * ARES - INTERACTIVE MISSION PLANNER
 * ==================================
 *
 * Pre-mission, top-down terrain planning surface.
 *
 * The terrain shown here is NOT a decorative map: it is sampled directly from
 * the same procedural terrain that the Three.js rover drives on (see
 * ARES3DSimulation.getTerrainGrid), and the route is computed by a genuine A*
 * search over that grid. The waypoint list produced here is the exact list the
 * 3D rover follows - nothing is recalculated inside the simulation.
 *
 * Grid coordinates map linearly onto the Three.js world through the same
 * transform used by the simulation (image px = grid * 4 + 2 over a 256 grid,
 * normalised across routeWorldSpan).
 *
 * Honesty notes:
 *  - Terrain classes are DERIVED from the simulated terrain's own slope /
 *    elevation / obstacle layout. They are a simulation heuristic, not a
 *    ground-truth geological survey.
 *  - Route statistics are computed from the real grid values used by the
 *    search; nothing here is invented.
 */

(() => {
    "use strict";

    const GRID_SIZE = 64;
    const IMAGE_SIZE = 256;
    const GRID_SCALE = IMAGE_SIZE / GRID_SIZE;   // 4 - matches script.js
    const WORLD_SPAN = 150;                      // matches CONFIG.routeWorldSpan

    const TERRAIN_LABELS = ["SOIL", "BEDROCK", "SAND", "BIG ROCK"];

    // Distance and risk trade-off per user-selected risk tolerance.
    // riskWeight multiplies the normalised (0..1) terrain risk of a step.
    const RISK_PROFILES = {
        conservative: {
            key: "conservative",
            label: "CONSERVATIVE",
            riskWeight: 3.2,
            toleranceValue: 1,
            objective: "safest",
            description: "Strongly avoids high-risk terrain, even if longer."
        },
        balanced: {
            key: "balanced",
            label: "BALANCED",
            riskWeight: 1.2,
            toleranceValue: 5,
            objective: "balanced",
            description: "Balances travel distance against terrain risk."
        },
        aggressive: {
            key: "aggressive",
            label: "AGGRESSIVE",
            riskWeight: 0.35,
            toleranceValue: 9,
            objective: "shortest",
            description: "Prioritises the shortest practical distance."
        }
    };

    const state = {
        grid: null,
        start: null,
        goal: null,
        route: null,
        tolerance: "balanced",
        selectMode: "start",
        view: { scale: 1, offsetX: 0, offsetY: 0 },
        pointer: {
            active: false,
            moved: false,
            dragging: false,
            downX: 0,
            downY: 0,
            lastX: 0,
            lastY: 0
        },
        hover: null,
        lastExecMs: null,
        missionState: "idle",
        missionText: "MISSION STANDBY"
    };

    let canvas = null;
    let ctx = null;
    let terrainImage = null;
    let elements = null;
    let initialized = false;

    // ======================================
    // SMALL UTILITIES
    // ======================================

    function clamp(value, min, max) {
        return value < min ? min : value > max ? max : value;
    }

    function hexToRgb(hex) {
        const value = hex.replace("#", "");
        return {
            r: parseInt(value.slice(0, 2), 16),
            g: parseInt(value.slice(2, 4), 16),
            b: parseInt(value.slice(4, 6), 16)
        };
    }

    function shade(hex, factor) {
        const rgb = hexToRgb(hex);
        const r = clamp(Math.round(rgb.r * factor), 0, 255);
        const g = clamp(Math.round(rgb.g * factor), 0, 255);
        const b = clamp(Math.round(rgb.b * factor), 0, 255);
        return `rgb(${r}, ${g}, ${b})`;
    }

    function formatDuration(milliseconds) {
        if (!Number.isFinite(milliseconds) || milliseconds <= 0) return "--:--";

        const totalSeconds = Math.ceil(milliseconds / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;

        return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }

    // ======================================
    // MIN HEAP (A* open set)
    // ======================================

    class MinHeap {
        constructor() {
            this.items = [];
        }

        get size() {
            return this.items.length;
        }

        push(item) {
            const items = this.items;
            items.push(item);

            let index = items.length - 1;

            while (index > 0) {
                const parent = (index - 1) >> 1;
                if (items[parent].f <= items[index].f) break;

                const tmp = items[parent];
                items[parent] = items[index];
                items[index] = tmp;
                index = parent;
            }
        }

        pop() {
            const items = this.items;
            const top = items[0];
            const last = items.pop();

            if (items.length > 0) {
                items[0] = last;

                let index = 0;

                for (;;) {
                    const left = index * 2 + 1;
                    const right = left + 1;
                    let smallest = index;

                    if (left < items.length && items[left].f < items[smallest].f) {
                        smallest = left;
                    }

                    if (right < items.length && items[right].f < items[smallest].f) {
                        smallest = right;
                    }

                    if (smallest === index) break;

                    const tmp = items[smallest];
                    items[smallest] = items[index];
                    items[index] = tmp;
                    index = smallest;
                }
            }

            return top;
        }
    }

    // ======================================
    // A* SEARCH
    // ======================================

    const DIRECTIONS = [
        { x: 1, y: 0, cost: 1 },
        { x: -1, y: 0, cost: 1 },
        { x: 0, y: 1, cost: 1 },
        { x: 0, y: -1, cost: 1 },
        { x: 1, y: 1, cost: Math.SQRT2 },
        { x: 1, y: -1, cost: Math.SQRT2 },
        { x: -1, y: 1, cost: Math.SQRT2 },
        { x: -1, y: -1, cost: Math.SQRT2 }
    ];

    // Admissible octile heuristic (never overestimates the true cost, because
    // every step costs at least `direction.cost`).
    function octileDistance(ax, ay, bx, by) {
        const dx = Math.abs(ax - bx);
        const dy = Math.abs(ay - by);

        return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
    }

    function stepCost(grid, fromIndex, toIndex, direction, riskWeight) {
        const fromRisk = grid.risk[fromIndex];
        const toRisk = grid.risk[toIndex];
        const stepRisk = (fromRisk + toRisk) / 2;

        const fromSlope = grid.slope[fromIndex];
        const toSlope = grid.slope[toIndex];
        const stepSlope = (fromSlope + toSlope) / 2;

        const riskPenalty = riskWeight * (stepRisk / 10);
        const slopePenalty = 1.1 * Math.min(1, stepSlope / 1.2);

        return direction.cost * (1 + riskPenalty + slopePenalty);
    }

    function runAStar(grid, start, goal, riskWeight) {
        const startedAt = performance.now();

        const size = grid.size;
        const total = size * size;

        const indexOf = (x, y) => y * size + x;

        const startIndex = indexOf(start.x, start.y);
        const goalIndex = indexOf(goal.x, goal.y);

        if (grid.blocked[startIndex]) {
            return { ok: false, reason: "START_BLOCKED" };
        }

        if (grid.blocked[goalIndex]) {
            return { ok: false, reason: "GOAL_BLOCKED" };
        }

        if (startIndex === goalIndex) {
            return { ok: false, reason: "SAME_POINT" };
        }

        const gScore = new Float64Array(total).fill(Infinity);
        const cameFrom = new Int32Array(total).fill(-1);
        const closed = new Uint8Array(total);

        gScore[startIndex] = 0;

        const open = new MinHeap();
        open.push({
            index: startIndex,
            f: octileDistance(start.x, start.y, goal.x, goal.y)
        });

        let expanded = 0;
        let reached = false;

        while (open.size > 0) {
            const node = open.pop();
            const current = node.index;

            if (closed[current]) continue;
            closed[current] = 1;
            expanded++;

            if (current === goalIndex) {
                reached = true;
                break;
            }

            const cx = current % size;
            const cy = (current - cx) / size;

            for (const direction of DIRECTIONS) {
                const nx = cx + direction.x;
                const ny = cy + direction.y;

                if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;

                const neighbour = indexOf(nx, ny);

                if (closed[neighbour] || grid.blocked[neighbour]) continue;

                // Prevent diagonal movement through a blocked corner.
                if (direction.x !== 0 && direction.y !== 0) {
                    if (
                        grid.blocked[indexOf(cx + direction.x, cy)] ||
                        grid.blocked[indexOf(cx, cy + direction.y)]
                    ) {
                        continue;
                    }
                }

                const tentative = gScore[current] +
                    stepCost(grid, current, neighbour, direction, riskWeight);

                if (tentative < gScore[neighbour]) {
                    cameFrom[neighbour] = current;
                    gScore[neighbour] = tentative;

                    open.push({
                        index: neighbour,
                        f: tentative + octileDistance(nx, ny, goal.x, goal.y)
                    });
                }
            }
        }

        const execMs = performance.now() - startedAt;

        if (!reached) {
            return {
                ok: false,
                reason: "UNREACHABLE",
                expanded,
                execMs
            };
        }

        const path = [];
        let cursor = goalIndex;

        while (cursor !== -1) {
            const x = cursor % size;
            const y = (cursor - x) / size;
            path.push({ x, y });
            cursor = cameFrom[cursor];
        }

        path.reverse();

        return {
            ok: true,
            path,
            expanded,
            execMs,
            cost: gScore[goalIndex]
        };
    }

    // ======================================
    // ROUTE STATISTICS (from real grid values)
    // ======================================

    function computeRouteStats(grid, path, search, riskWeight) {
        const size = grid.size;
        const cellWorld = grid.cellWorldSpan;

        const classCounts = [0, 0, 0, 0];
        const profile = [];

        let distanceGridUnits = 0;
        let elevationGain = 0;
        let riskSum = 0;
        let maxRisk = 0;

        let previousElevation = null;

        path.forEach((point, index) => {
            const cellIndex = point.y * size + point.x;

            if (index > 0) {
                const previous = path[index - 1];
                const dx = point.x - previous.x;
                const dy = point.y - previous.y;
                distanceGridUnits += Math.hypot(dx, dy);
            }

            const elevation = grid.elevation[cellIndex];
            const risk = grid.risk[cellIndex];
            const slope = grid.slope[cellIndex];
            const classIndex = grid.classIndex[cellIndex];

            classCounts[classIndex] += 1;

            if (previousElevation !== null) {
                elevationGain += Math.max(0, elevation - previousElevation);
            }

            previousElevation = elevation;

            riskSum += risk;
            if (risk > maxRisk) maxRisk = risk;

            profile.push({
                distanceGrid: distanceGridUnits,
                distancePx: distanceGridUnits * GRID_SCALE,
                distanceWorld: distanceGridUnits * cellWorld,
                elevation,
                slope,
                risk,
                classIndex
            });
        });

        const cellCount = path.length || 1;

        const terrainDistribution = classCounts.map((count, classIndex) => ({
            classIndex,
            label: TERRAIN_LABELS[classIndex],
            count,
            percent: (count / cellCount) * 100
        }));

        const distanceWorld = distanceGridUnits * cellWorld;
        const distancePx = distanceGridUnits * GRID_SCALE;

        return {
            waypoints: path.length,
            distanceGridUnits,
            distanceWorld,
            distancePx,
            elevationGain,
            avgRisk: riskSum / cellCount,
            maxRisk,
            terrainDistribution,
            profile,
            riskWeight,
            searchCost: search.cost,
            expandedNodes: search.expanded,
            execMs: search.execMs,
            cellWorldSpan: cellWorld
        };
    }

    // ======================================
    // TERRAIN IMAGE (offscreen 64x64 base layer)
    // ======================================

    function renderTerrainImage() {
        const grid = state.grid;

        if (!grid) return;

        const size = grid.size;
        const image = document.createElement("canvas");
        image.width = size;
        image.height = size;

        const imageCtx = image.getContext("2d");
        const imageData = imageCtx.createImageData(size, size);

        let minElevation = Infinity;
        let maxElevation = -Infinity;

        for (let i = 0; i < grid.elevation.length; i++) {
            const elevation = grid.elevation[i];
            if (elevation < minElevation) minElevation = elevation;
            if (elevation > maxElevation) maxElevation = elevation;
        }

        const elevationRange = Math.max(1e-3, maxElevation - minElevation);

        for (let i = 0; i < size * size; i++) {
            const classIndex = grid.classIndex[i];
            const blocked = grid.blocked[i] === 1;
            const elevationNorm = (grid.elevation[i] - minElevation) / elevationRange;

            // Base class colour, its lightness modulated by relief so the
            // topography stays legible, then darkened for blocked cells.
            let factor = 0.62 + elevationNorm * 0.55;
            if (blocked) factor *= 0.55;

            const base = hexToRgb(grid.classColors[classIndex]);

            const offset = i * 4;
            imageData.data[offset] = clamp(Math.round(base.r * factor), 0, 255);
            imageData.data[offset + 1] = clamp(Math.round(base.g * factor), 0, 255);
            imageData.data[offset + 2] = clamp(Math.round(base.b * factor), 0, 255);
            imageData.data[offset + 3] = 255;
        }

        imageCtx.putImageData(imageData, 0, 0);

        terrainImage = image;

        if (elements && elements.elevationRange) {
            elements.elevationRange.textContent =
                `${(maxElevation - minElevation).toFixed(2)} m`;
        }
    }

    // ======================================
    // VIEW TRANSFORM (grid <-> screen)
    // ======================================

    function metrics() {
        const rect = canvas.getBoundingClientRect();
        return {
            width: rect.width,
            height: rect.height,
            base: Math.min(rect.width, rect.height) / GRID_SIZE
        };
    }

    function viewCenter() {
        const { width, height } = metrics();

        return {
            x: width / 2 + state.view.offsetX,
            y: height / 2 + state.view.offsetY
        };
    }

    function cellSize() {
        return metrics().base * state.view.scale;
    }

    function gridToScreen(gx, gy) {
        const center = viewCenter();
        const size = cellSize();

        return {
            x: center.x + (gx - GRID_SIZE / 2) * size,
            y: center.y + (gy - GRID_SIZE / 2) * size,
            cell: size
        };
    }

    function screenToGrid(px, py) {
        const center = viewCenter();
        const size = cellSize();

        const gx = Math.floor((px - center.x) / size + GRID_SIZE / 2);
        const gy = Math.floor((py - center.y) / size + GRID_SIZE / 2);

        return { x: gx, y: gy };
    }

    function screenPointFromEvent(event) {
        const rect = canvas.getBoundingClientRect();

        return {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top
        };
    }

    // ======================================
    // MAP RENDERING
    // ======================================

    function drawMap() {
        if (!ctx || !state.grid) return;

        const { width, height } = metrics();
        const dpr = window.devicePixelRatio || 1;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        // Backdrop
        ctx.fillStyle = "#0a0b0f";
        ctx.fillRect(0, 0, width, height);

        const center = viewCenter();
        const size = cellSize();
        const topLeft = {
            x: center.x - (GRID_SIZE / 2) * size,
            y: center.y - (GRID_SIZE / 2) * size
        };
        const side = GRID_SIZE * size;

        // Terrain base layer
        if (terrainImage) {
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(terrainImage, topLeft.x, topLeft.y, side, side);
            ctx.imageSmoothingEnabled = true;
        }

        // Grid lines - minor every cell when zoomed in, major every 8 cells.
        ctx.save();
        ctx.beginPath();
        ctx.rect(topLeft.x, topLeft.y, side, side);
        ctx.clip();

        const minorStep = size >= 9 ? 1 : 0;

        if (minorStep) {
            ctx.strokeStyle = "rgba(255,255,255,0.05)";
            ctx.lineWidth = 1;
            ctx.beginPath();

            for (let g = 0; g <= GRID_SIZE; g += minorStep) {
                const x = topLeft.x + g * size;
                ctx.moveTo(x, topLeft.y);
                ctx.lineTo(x, topLeft.y + side);

                const y = topLeft.y + g * size;
                ctx.moveTo(topLeft.x, y);
                ctx.lineTo(topLeft.x + side, y);
            }

            ctx.stroke();
        }

        ctx.strokeStyle = "rgba(255,255,255,0.16)";
        ctx.lineWidth = 1;
        ctx.beginPath();

        for (let g = 0; g <= GRID_SIZE; g += 8) {
            const x = topLeft.x + g * size;
            ctx.moveTo(x, topLeft.y);
            ctx.lineTo(x, topLeft.y + side);

            const y = topLeft.y + g * size;
            ctx.moveTo(topLeft.x, y);
            ctx.lineTo(topLeft.x + side, y);
        }

        ctx.stroke();

        // Obstacles (blocked cells) as dark rock markers
        ctx.fillStyle = "rgba(20, 12, 10, 0.82)";

        for (const obstacle of state.grid.obstacles) {
            const cellTopLeft = gridToScreen(obstacle.x, obstacle.y);
            ctx.fillRect(cellTopLeft.x + 1, cellTopLeft.y + 1, size - 2, size - 2);
        }

        ctx.restore();

        // Border
        ctx.strokeStyle = "rgba(120, 190, 255, 0.35)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(topLeft.x, topLeft.y, side, side);

        // Route
        if (state.route && state.route.path.length > 1) {
            drawRoute();
        }

        // Markers
        if (state.start) drawMarker(state.start, "#43bd78", "S");
        if (state.goal) drawMarker(state.goal, "#ed8545", "G");

        // Hover readout
        if (state.hover) {
            const hoverCell = gridToScreen(state.hover.x, state.hover.y);

            ctx.strokeStyle = "rgba(255,255,255,0.75)";
            ctx.lineWidth = 1.5;
            ctx.strokeRect(hoverCell.x, hoverCell.y, size, size);
        }

        // Scale bar
        drawScaleBar(topLeft, size);
    }

    function drawRoute() {
        const path = state.route.path;

        ctx.save();
        ctx.lineJoin = "round";
        ctx.lineCap = "round";

        ctx.beginPath();

        path.forEach((point, index) => {
            const screen = gridToScreen(point.x + 0.5, point.y + 0.5);

            if (index === 0) ctx.moveTo(screen.x, screen.y);
            else ctx.lineTo(screen.x, screen.y);
        });

        ctx.strokeStyle = "rgba(83, 208, 255, 0.22)";
        ctx.lineWidth = Math.max(6, cellSize() * 0.9);
        ctx.stroke();

        ctx.strokeStyle = "#53d0ff";
        ctx.lineWidth = Math.max(2, cellSize() * 0.32);
        ctx.stroke();

        ctx.restore();
    }

    function drawMarker(point, color, label) {
        const screen = gridToScreen(point.x + 0.5, point.y + 0.5);
        const radius = Math.max(7, cellSize() * 0.9);

        ctx.save();

        ctx.beginPath();
        ctx.arc(screen.x, screen.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

        ctx.lineWidth = 2;
        ctx.strokeStyle = "rgba(8, 9, 11, 0.9)";
        ctx.stroke();

        ctx.fillStyle = "#08090b";
        ctx.font = `bold ${Math.max(10, radius)}px 'Space Grotesk', sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, screen.x, screen.y + 0.5);

        ctx.restore();
    }

    function drawScaleBar(topLeft, size) {
        const worldPerCell = WORLD_SPAN / GRID_SIZE;

        let cellsForBar = 10;

        while (cellsForBar > 1 && cellsForBar * size > 160) {
            cellsForBar = Math.round(cellsForBar / 2);
        }

        const barPixels = cellsForBar * size;
        const barWorld = cellsForBar * worldPerCell;

        const x = topLeft.x + 12;
        const y = topLeft.y + GRID_SIZE * size - 18;

        ctx.save();

        ctx.strokeStyle = "rgba(255,255,255,0.75)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + barPixels, y);
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x, y + 5);
        ctx.moveTo(x + barPixels, y - 5);
        ctx.lineTo(x + barPixels, y + 5);
        ctx.stroke();

        ctx.fillStyle = "rgba(255,255,255,0.8)";
        ctx.font = "11px 'DM Sans', sans-serif";
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        ctx.fillText(`${barWorld.toFixed(0)} m`, x, y - 7);

        ctx.restore();
    }

    function scheduleDraw() {
        if (!canvas) return;

        if (canvas._aresDrawHandle) return;

        canvas._aresDrawHandle = requestAnimationFrame(() => {
            canvas._aresDrawHandle = null;
            drawMap();
        });
    }

    // ======================================
    // SELECTION / INTERACTION
    // ======================================

    function isInsideGrid(point) {
        return (
            point.x >= 0 && point.y >= 0 &&
            point.x < GRID_SIZE && point.y < GRID_SIZE
        );
    }

    function screenToGridFromMarker(point, screenX, screenY) {
        const markerScreen = gridToScreen(point.x + 0.5, point.y + 0.5);
        return Math.hypot(markerScreen.x - screenX, markerScreen.y - screenY);
    }

    function selectPoint(point) {
        if (!isInsideGrid(point)) return;

        if (state.selectMode === "start") {
            state.start = point;
            state.selectMode = "goal";
        } else {
            state.goal = point;
        }

        // Any selection change invalidates the current route.
        state.route = null;
        window.ARES3DSimulation?.clearRoute?.();

        updateSelectionUi();
        scheduleDraw();
    }

    function updateSelectionUi() {
        if (!elements) return;

        elements.startCoord.textContent = state.start
            ? `[${state.start.x}, ${state.start.y}]`
            : "Not selected";

        elements.goalCoord.textContent = state.goal
            ? `[${state.goal.x}, ${state.goal.y}]`
            : "Not selected";

        const startMode = state.selectMode === "start";

        elements.modeStart.classList.toggle("is-active", startMode);
        elements.modeGoal.classList.toggle("is-active", !startMode);

        if (!state.route) {
            setStatus("ROUTE UNAVAILABLE",
                state.start && state.goal
                    ? "SELECTED — GENERATE ROUTE"
                    : (startMode ? "SELECT START" : "SELECT DESTINATION"));

            // If a previous route existed and was invalidated, say so.
            if (state.routeInvalidated) {
                setStatus("ROUTE UNAVAILABLE", "SELECTION CHANGED — REPLAN");
            }
        }

        elements.generate.disabled = !(state.start && state.goal);
        elements.clear.disabled = !state.start && !state.goal;
        elements.launch.disabled = !state.route;
    }

    function onPointerDown(event) {
        const point = screenPointFromEvent(event);

        state.pointer.active = true;
        state.pointer.moved = false;
        state.pointer.downX = point.x;
        state.pointer.downY = point.y;
        state.pointer.lastX = point.x;
        state.pointer.lastY = point.y;

        canvas.setPointerCapture(event.pointerId);
    }

    function onPointerMove(event) {
        const point = screenPointFromEvent(event);

        const cell = screenToGrid(point.x, point.y);
        state.hover = isInsideGrid(cell) ? cell : null;

        if (state.pointer.active) {
            const dx = point.x - state.pointer.lastX;
            const dy = point.y - state.pointer.lastY;

            if (
                Math.hypot(point.x - state.pointer.downX, point.y - state.pointer.downY) > 4
            ) {
                state.pointer.moved = true;
                state.pointer.dragging = true;

                state.view.offsetX += dx;
                state.view.offsetY += dy;
            }

            state.pointer.lastX = point.x;
            state.pointer.lastY = point.y;
        }

        updateHoverReadout();
        scheduleDraw();
    }

    function onPointerUp(event) {
        if (state.pointer.active && !state.pointer.moved) {
            const point = screenPointFromEvent(event);
            const cell = screenToGrid(point.x, point.y);

            // A nearby start/goal marker takes priority over a new selection.
            const nearStart = state.start
                ? screenToGridFromMarker(state.start, point.x, point.y)
                : Infinity;
            const nearGoal = state.goal
                ? screenToGridFromMarker(state.goal, point.x, point.y)
                : Infinity;

            const grab = Math.max(10, cellSize() * 1.1);

            if (nearStart < grab) {
                state.selectMode = "start";
                updateSelectionUi();
            } else if (nearGoal < grab) {
                state.selectMode = "goal";
                updateSelectionUi();
            } else {
                selectPoint(cell);
            }
        }

        state.pointer.active = false;
        state.pointer.dragging = false;
    }

    function onWheel(event) {
        event.preventDefault();

        const point = screenPointFromEvent(event);
        const before = screenToGridFloat(point.x, point.y);

        const zoomFactor = event.deltaY < 0 ? 1.15 : 1 / 1.15;

        state.view.scale = clamp(state.view.scale * zoomFactor, 0.7, 12);

        // Keep the point under the cursor anchored.
        const after = screenToGridFloat(point.x, point.y);
        const size = cellSize();

        state.view.offsetX += (after.x - before.x) * size;
        state.view.offsetY += (after.y - before.y) * size;

        scheduleDraw();
    }

    function screenToGridFloat(px, py) {
        const center = viewCenter();
        const size = cellSize();

        return {
            x: (px - center.x) / size + GRID_SIZE / 2,
            y: (py - center.y) / size + GRID_SIZE / 2
        };
    }

    function updateHoverReadout() {
        if (!elements) return;

        if (!state.hover || !state.grid) {
            elements.hover.textContent = "GRID -- / --";
            elements.hoverTerrain.textContent = "--";
            elements.hoverElevation.textContent = "--";
            elements.hoverRisk.textContent = "--";
            return;
        }

        const index = state.hover.y * state.grid.size + state.hover.x;

        elements.hover.textContent = `GRID ${state.hover.x} / ${state.hover.y}`;
        elements.hoverTerrain.textContent =
            TERRAIN_LABELS[state.grid.classIndex[index]];

        elements.hoverElevation.textContent =
            `${state.grid.elevation[index].toFixed(2)} m`;

        elements.hoverRisk.textContent =
            state.grid.risk[index].toFixed(1);
    }

    // ======================================
    // ROUTE GENERATION
    // ======================================

    function generateRoute() {
        if (!state.grid) {
            setStatus("ROUTE UNAVAILABLE", "TERRAIN NOT READY");
            return;
        }

        if (!state.start || !state.goal) {
            setStatus("ROUTE UNAVAILABLE", "SELECT START AND DESTINATION");
            return;
        }

        const profile = RISK_PROFILES[state.tolerance];

        setStatus("PLANNING", `A* SEARCH — ${profile.label}`);

        const search = runAStar(state.grid, state.start, state.goal, profile.riskWeight);

        state.lastExecMs = search.execMs;

        if (!search.ok) {
            state.route = null;
            state.routeInvalidated = true;

            window.ARES3DSimulation?.clearRoute?.();

            const reasonText = {
                START_BLOCKED: "START POINT IS BLOCKED TERRAIN",
                GOAL_BLOCKED: "DESTINATION IS BLOCKED TERRAIN",
                SAME_POINT: "START AND DESTINATION ARE THE SAME CELL",
                UNREACHABLE: "NO SAFE ROUTE EXISTS — DESTINATION UNREACHABLE"
            }[search.reason] || "ROUTE UNAVAILABLE";

            setStatus("ROUTE UNAVAILABLE", reasonText);
            renderRouteStats(null);
            updateSelectionUi();

            if (typeof search.execMs === "number") {
                elements.execTime.textContent = `${search.execMs.toFixed(1)} ms`;
            }

            return;
        }

        const stats = computeRouteStats(state.grid, search.path, search, profile.riskWeight);

        state.route = {
            path: search.path,
            stats,
            tolerance: state.tolerance,
            profile,
            start: state.start,
            goal: state.goal
        };
        state.routeInvalidated = false;

        setStatus("ROUTE READY",
            `${stats.waypoints} WAYPOINTS · ${profile.label}`);

        renderRouteStats(stats);

        // Show the same route on the 3D terrain.
        try {
            window.ARES3DSimulation?.showRoute?.(search.path);
        } catch (error) {
            console.error("ARES: could not draw the 3D route overlay:", error);
        }

        scheduleDraw();
        updateSelectionUi();
    }

    function renderRouteStats(stats) {
        if (!elements) return;

        if (!stats) {
            [
                "statDistance", "statEta", "statWaypoints", "statAvgRisk",
                "statMaxRisk", "statElevationGain", "statDistribution", "execTime"
            ].forEach(key => {
                if (elements[key]) elements[key].textContent = "--";
            });

            elements.distributionBars.innerHTML = "";
            elements.profileCanvas.hidden = true;
            return;
        }

        elements.statDistance.textContent =
            `${stats.distancePx.toFixed(1)} px · ${stats.distanceWorld.toFixed(1)} m`;

        const speed = getRoverSpeed();
        const etaMs = speed > 0 ? (stats.distancePx / speed) * 1000 : NaN;

        elements.statEta.textContent =
            `${formatDuration(etaMs)} @ ${speed} px/s`;

        elements.statWaypoints.textContent = String(stats.waypoints);

        elements.statAvgRisk.textContent = `${stats.avgRisk.toFixed(2)} / 10`;
        elements.statMaxRisk.textContent = `${stats.maxRisk.toFixed(2)} / 10`;
        elements.statElevationGain.textContent = `${stats.elevationGain.toFixed(2)} m`;

        elements.execTime.textContent =
            `${stats.execMs.toFixed(1)} ms · ${stats.expandedNodes} nodes`;

        elements.distributionBars.innerHTML = stats.terrainDistribution
            .map(entry => `
                <div class="ares-planner-dist-row">
                    <span class="ares-planner-dist-label">
                        <i style="background:${state.grid.classColors[entry.classIndex]}"></i>
                        ${entry.label}
                    </span>
                    <span class="ares-planner-dist-bar">
                        <span style="width:${entry.percent.toFixed(1)}%; background:${state.grid.classColors[entry.classIndex]}"></span>
                    </span>
                    <strong>${entry.percent.toFixed(1)}%</strong>
                </div>
            `)
            .join("");

        renderElevationProfile(stats.profile);
    }

    function renderElevationProfile(profile) {
        const profileCanvas = elements.profileCanvas;

        if (!profileCanvas || !profile.length) {
            if (profileCanvas) profileCanvas.hidden = true;
            return;
        }

        profileCanvas.hidden = false;

        const dpr = window.devicePixelRatio || 1;
        const rect = profileCanvas.getBoundingClientRect();

        if (!rect.width || !rect.height) return;

        profileCanvas.width = Math.round(rect.width * dpr);
        profileCanvas.height = Math.round(rect.height * dpr);

        const profileCtx = profileCanvas.getContext("2d");
        profileCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const width = rect.width;
        const height = rect.height;
        const padding = { left: 34, right: 8, top: 10, bottom: 18 };

        profileCtx.clearRect(0, 0, width, height);

        let minElevation = Infinity;
        let maxElevation = -Infinity;

        profile.forEach(sample => {
            if (sample.elevation < minElevation) minElevation = sample.elevation;
            if (sample.elevation > maxElevation) maxElevation = sample.elevation;
        });

        const range = Math.max(1e-3, maxElevation - minElevation);
        const maxDistance = profile[profile.length - 1].distanceWorld || 1;

        const plotWidth = width - padding.left - padding.right;
        const plotHeight = height - padding.top - padding.bottom;

        const toX = sample => padding.left + (sample.distanceWorld / maxDistance) * plotWidth;
        const toY = sample =>
            padding.top + plotHeight - ((sample.elevation - minElevation) / range) * plotHeight;

        // Axes
        profileCtx.strokeStyle = "rgba(255,255,255,0.16)";
        profileCtx.lineWidth = 1;
        profileCtx.beginPath();
        profileCtx.moveTo(padding.left, padding.top);
        profileCtx.lineTo(padding.left, padding.top + plotHeight);
        profileCtx.lineTo(padding.left + plotWidth, padding.top + plotHeight);
        profileCtx.stroke();

        // Elevation line
        profileCtx.beginPath();

        profile.forEach((sample, index) => {
            const x = toX(sample);
            const y = toY(sample);
            if (index === 0) profileCtx.moveTo(x, y);
            else profileCtx.lineTo(x, y);
        });

        profileCtx.strokeStyle = "#53d0ff";
        profileCtx.lineWidth = 1.8;
        profileCtx.stroke();

        // Labels
        profileCtx.fillStyle = "rgba(255,255,255,0.6)";
        profileCtx.font = "10px 'DM Sans', sans-serif";
        profileCtx.textAlign = "right";
        profileCtx.textBaseline = "middle";
        profileCtx.fillText(`${maxElevation.toFixed(1)}`, padding.left - 4, padding.top);
        profileCtx.fillText(`${minElevation.toFixed(1)}`, padding.left - 4, padding.top + plotHeight);

        profileCtx.textAlign = "left";
        profileCtx.textBaseline = "top";
        profileCtx.fillText("0 m", padding.left, padding.top + plotHeight + 4);
        profileCtx.textAlign = "right";
        profileCtx.fillText(`${maxDistance.toFixed(0)} m`, padding.left + plotWidth, padding.top + plotHeight + 4);

        profileCtx.textAlign = "left";
        profileCtx.fillStyle = "rgba(255,255,255,0.45)";
        profileCtx.fillText("ELEVATION (m)", 4, 2);
    }

    // ======================================
    // STATUS / MISSION SYNC
    // ======================================

    function setStatus(stateKey, text) {
        if (!elements) return;

        elements.statusChip.textContent = stateKey;
        elements.statusChip.dataset.state = stateKey.toLowerCase().replace(/\s+/g, "-");
        elements.statusText.textContent = text;
    }

    function notifyMissionState(missionState, text) {
        state.missionState = missionState || "idle";
        state.missionText = text || "";

        if (!elements) return;

        const active =
            state.missionState === "running" ||
            state.missionState === "paused";

        elements.launch.disabled = !state.route || active;

        if (active) {
            elements.statusChip.textContent =
                state.missionState === "paused" ? "PAUSED" : "RUNNING";
            elements.statusChip.dataset.state = state.missionState;
            elements.statusText.textContent = text || "";
            return;
        }

        if (state.missionState === "completed" || state.missionState === "aborted") {
            elements.statusChip.textContent =
                state.missionState === "completed" ? "COMPLETED" : "ABORTED";
            elements.statusChip.dataset.state = state.missionState;
            elements.statusText.textContent = text || "";
            return;
        }

        if (state.route) {
            setStatus("ROUTE READY", text || "PLANNED ROUTE READY TO LAUNCH");
        } else {
            setStatus("ROUTE UNAVAILABLE", text || "SELECT START AND DESTINATION");
        }
    }

    // ======================================
    // LAUNCH
    // ======================================

    function launchMission() {
        if (!state.route) {
            setStatus("ROUTE UNAVAILABLE", "GENERATE A ROUTE BEFORE LAUNCHING");
            return;
        }

        const missionMode = window.ARESMissionMode;

        if (!missionMode || typeof missionMode.launchFromPlanner !== "function") {
            setStatus("ROUTE READY", "MISSION CONTROLLER UNAVAILABLE");
            return;
        }

        setStatus("LAUNCHING", "HANDING ROUTE TO ROVER");

        try {
            missionMode.launchFromPlanner({
                path: state.route.path,
                stats: state.route.stats,
                tolerance: state.tolerance,
                profile: state.route.profile,
                start: state.route.start,
                goal: state.route.goal
            });
        } catch (error) {
            console.error(error);
            setStatus("ROUTE READY", `LAUNCH FAILED — ${error.message}`);
        }
    }

    function getRoverSpeed() {
        const slider = document.getElementById("ares-speed");

        if (slider) {
            const value = Number(slider.value);
            if (Number.isFinite(value) && value > 0) return value;
        }

        return 18;
    }

    // ======================================
    // BUILD UI
    // ======================================

    function addStyles() {
        if (document.getElementById("ares-planner-styles")) return;

        const style = document.createElement("style");
        style.id = "ares-planner-styles";

        style.textContent = `
            #ares-mission-planner {
                margin-top: 26px;
                padding: 24px;
                border-radius: 18px;
                border: 1px solid rgba(255,255,255,0.08);
                background:
                    radial-gradient(120% 120% at 0% 0%, rgba(83,208,255,0.06), transparent 55%),
                    linear-gradient(160deg, rgba(18,20,26,0.96), rgba(11,12,16,0.98));
            }

            #ares-mission-planner .ares-planner-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 14px;
                flex-wrap: wrap;
                margin-bottom: 18px;
            }

            #ares-mission-planner h3 {
                margin: 0;
                font-family: 'Space Grotesk', sans-serif;
                font-size: 20px;
                letter-spacing: 0.4px;
                color: #eef2f7;
            }

            #ares-mission-planner .ares-planner-sub {
                margin: 4px 0 0;
                font-size: 12.5px;
                color: rgba(226,232,240,0.55);
                max-width: 620px;
                line-height: 1.5;
            }

            #ares-planner-status {
                display: flex;
                align-items: center;
                gap: 10px;
                padding: 7px 13px;
                border-radius: 999px;
                border: 1px solid rgba(255,255,255,0.1);
                background: rgba(9,10,13,0.7);
            }

            #ares-planner-status-chip {
                font-family: 'Space Grotesk', sans-serif;
                font-size: 11px;
                letter-spacing: 1.2px;
                padding: 3px 8px;
                border-radius: 6px;
                background: rgba(83,208,255,0.14);
                color: #7fd7ff;
            }

            #ares-planner-status-chip[data-state="route-unavailable"] {
                background: rgba(228,94,80,0.16);
                color: #f19a8f;
            }

            #ares-planner-status-chip[data-state="planning"] {
                background: rgba(241,138,69,0.16);
                color: #f2ac72;
            }

            #ares-planner-status-chip[data-state="running"] {
                background: rgba(67,189,120,0.16);
                color: #6fdb9f;
            }

            #ares-planner-status-chip[data-state="paused"] {
                background: rgba(230,189,72,0.16);
                color: #e9cf7a;
            }

            #ares-planner-status-text {
                font-size: 12px;
                color: rgba(226,232,240,0.7);
            }

            .ares-planner-layout {
                display: grid;
                grid-template-columns: minmax(0, 1.55fr) minmax(280px, 0.95fr);
                gap: 18px;
            }

            @media (max-width: 1080px) {
                .ares-planner-layout {
                    grid-template-columns: 1fr;
                }
            }

            .ares-planner-map-panel,
            .ares-planner-side {
                border-radius: 14px;
                border: 1px solid rgba(255,255,255,0.07);
                background: rgba(9,10,14,0.72);
                padding: 14px;
            }

            .ares-planner-map-wrap {
                position: relative;
                width: 100%;
                aspect-ratio: 1 / 1;
                border-radius: 10px;
                overflow: hidden;
                background: #0a0b0f;
                cursor: crosshair;
                touch-action: none;
            }

            #ares-planner-canvas {
                display: block;
                width: 100%;
                height: 100%;
            }

            .ares-planner-map-tools {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                flex-wrap: wrap;
                margin-top: 12px;
            }

            .ares-planner-tool-row {
                display: flex;
                gap: 7px;
                flex-wrap: wrap;
            }

            .ares-planner-btn,
            .ares-planner-mode {
                font-family: 'Space Grotesk', sans-serif;
                font-size: 11px;
                letter-spacing: 0.8px;
                padding: 8px 12px;
                border-radius: 8px;
                border: 1px solid rgba(255,255,255,0.12);
                background: rgba(20,23,30,0.9);
                color: rgba(226,232,240,0.85);
                cursor: pointer;
                transition: border-color .15s ease, background .15s ease, color .15s ease;
            }

            .ares-planner-btn:hover:not(:disabled),
            .ares-planner-mode:hover {
                border-color: rgba(83,208,255,0.5);
                color: #cdefff;
            }

            .ares-planner-mode.is-active {
                border-color: rgba(83,208,255,0.65);
                background: rgba(83,208,255,0.14);
                color: #9fe2ff;
            }

            .ares-planner-btn:disabled {
                opacity: 0.4;
                cursor: not-allowed;
            }

            .ares-planner-btn.ares-planner-primary {
                border-color: rgba(83,208,255,0.55);
                background: rgba(83,208,255,0.16);
                color: #b6ecff;
            }

            .ares-planner-btn.ares-planner-launch {
                border-color: rgba(67,189,120,0.6);
                background: rgba(67,189,120,0.18);
                color: #93e6b6;
            }

            .ares-planner-readout {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
                gap: 9px;
                margin-top: 12px;
            }

            .ares-planner-readout-card {
                border-radius: 9px;
                border: 1px solid rgba(255,255,255,0.07);
                background: rgba(15,17,22,0.8);
                padding: 9px 11px;
            }

            .ares-planner-readout-card span {
                display: block;
                font-size: 9.5px;
                letter-spacing: 1.1px;
                color: rgba(226,232,240,0.45);
                margin-bottom: 4px;
            }

            .ares-planner-readout-card strong {
                font-family: 'Space Grotesk', sans-serif;
                font-size: 13px;
                color: #e8eef6;
            }

            .ares-planner-legend {
                display: flex;
                gap: 12px;
                flex-wrap: wrap;
                margin-top: 12px;
                font-size: 10.5px;
                letter-spacing: 0.6px;
                color: rgba(226,232,240,0.6);
            }

            .ares-planner-legend i {
                display: inline-block;
                width: 12px;
                height: 12px;
                border-radius: 3px;
                margin-right: 5px;
                vertical-align: -2px;
            }

            .ares-planner-section-title {
                font-family: 'Space Grotesk', sans-serif;
                font-size: 11px;
                letter-spacing: 1.3px;
                color: rgba(226,232,240,0.5);
                margin: 16px 0 9px;
            }

            .ares-planner-tolerance {
                display: grid;
                grid-template-columns: repeat(3, 1fr);
                gap: 7px;
            }

            .ares-planner-tolerance button {
                font-family: 'Space Grotesk', sans-serif;
                font-size: 11px;
                letter-spacing: 0.6px;
                padding: 10px 6px;
                border-radius: 9px;
                border: 1px solid rgba(255,255,255,0.1);
                background: rgba(18,21,27,0.9);
                color: rgba(226,232,240,0.75);
                cursor: pointer;
            }

            .ares-planner-tolerance button.is-active {
                border-color: rgba(241,138,69,0.6);
                background: rgba(241,138,69,0.16);
                color: #f6bd8f;
            }

            .ares-planner-tolerance-note {
                margin: 8px 0 0;
                font-size: 11px;
                line-height: 1.5;
                color: rgba(226,232,240,0.5);
                min-height: 32px;
            }

            .ares-planner-stats {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 8px;
            }

            .ares-planner-stat {
                border-radius: 9px;
                border: 1px solid rgba(255,255,255,0.07);
                background: rgba(15,17,22,0.8);
                padding: 9px 11px;
            }

            .ares-planner-stat span {
                display: block;
                font-size: 9.5px;
                letter-spacing: 1px;
                color: rgba(226,232,240,0.45);
                margin-bottom: 4px;
            }

            .ares-planner-stat strong {
                font-family: 'Space Grotesk', sans-serif;
                font-size: 12.5px;
                color: #e8eef6;
            }

            .ares-planner-dist-row {
                display: grid;
                grid-template-columns: 92px 1fr 48px;
                align-items: center;
                gap: 8px;
                margin-bottom: 6px;
                font-size: 10.5px;
            }

            .ares-planner-dist-label {
                display: flex;
                align-items: center;
                gap: 6px;
                color: rgba(226,232,240,0.7);
                letter-spacing: 0.5px;
            }

            .ares-planner-dist-label i {
                width: 10px;
                height: 10px;
                border-radius: 2px;
            }

            .ares-planner-dist-bar {
                display: block;
                height: 7px;
                border-radius: 4px;
                background: rgba(255,255,255,0.08);
                overflow: hidden;
            }

            .ares-planner-dist-bar span {
                display: block;
                height: 100%;
                border-radius: 4px;
            }

            .ares-planner-dist-row strong {
                font-family: 'Space Grotesk', sans-serif;
                text-align: right;
                color: #e8eef6;
            }

            #ares-planner-profile {
                width: 100%;
                height: 110px;
                margin-top: 4px;
                border-radius: 9px;
                border: 1px solid rgba(255,255,255,0.07);
                background: rgba(12,14,18,0.85);
            }

            .ares-planner-actions {
                display: flex;
                gap: 9px;
                margin-top: 16px;
                flex-wrap: wrap;
            }

            .ares-planner-actions button {
                flex: 1 1 130px;
            }

            .ares-planner-note {
                margin: 12px 0 0;
                font-size: 10.5px;
                line-height: 1.55;
                color: rgba(226,232,240,0.4);
            }
        `;

        document.head.appendChild(style);
    }

    function buildSection() {
        if (document.getElementById("ares-mission-planner")) {
            return document.getElementById("ares-mission-planner");
        }

        addStyles();

        const section = document.createElement("section");
        section.className = "workspace-section";
        section.id = "ares-mission-planner";

        section.innerHTML = `
            <div class="section-title">
                <div>
                    <p class="eyebrow">06 / MISSION PLANNER</p>
                    <h2>Autonomous route planning</h2>
                    <p class="section-description">
                        Select a start point and a destination on the live terrain grid.
                        A* computes a shortest practical safe route using the same terrain
                        the 3D rover drives on.
                    </p>
                </div>
                <div id="ares-planner-status">
                    <span id="ares-planner-status-chip" data-state="route-unavailable">ROUTE UNAVAILABLE</span>
                    <span id="ares-planner-status-text">SELECT START</span>
                </div>
            </div>

            <div class="ares-planner-layout">
                <div class="ares-planner-map-panel">
                    <div class="panel-heading">
                        <span>TERRAIN NAVIGATION MAP</span>
                        <span class="panel-code">64 × 64 GRID</span>
                    </div>

                    <div class="ares-planner-map-wrap" id="ares-planner-map-wrap">
                        <canvas id="ares-planner-canvas"></canvas>
                    </div>

                    <div class="ares-planner-map-tools">
                        <div class="ares-planner-tool-row">
                            <button type="button" class="ares-planner-mode is-active" id="ares-planner-mode-start">SET START</button>
                            <button type="button" class="ares-planner-mode" id="ares-planner-mode-goal">SET DESTINATION</button>
                        </div>

                        <div class="ares-planner-tool-row">
                            <button type="button" class="ares-planner-btn" id="ares-planner-zoom-in">ZOOM +</button>
                            <button type="button" class="ares-planner-btn" id="ares-planner-zoom-out">ZOOM −</button>
                            <button type="button" class="ares-planner-btn" id="ares-planner-reset-view">RESET VIEW</button>
                        </div>
                    </div>

                    <div class="ares-planner-readout">
                        <div class="ares-planner-readout-card">
                            <span>CURSOR CELL</span>
                            <strong id="ares-planner-hover">GRID -- / --</strong>
                        </div>
                        <div class="ares-planner-readout-card">
                            <span>TERRAIN CLASS</span>
                            <strong id="ares-planner-hover-terrain">--</strong>
                        </div>
                        <div class="ares-planner-readout-card">
                            <span>ELEVATION</span>
                            <strong id="ares-planner-hover-elevation">--</strong>
                        </div>
                        <div class="ares-planner-readout-card">
                            <span>RISK / 10</span>
                            <strong id="ares-planner-hover-risk">--</strong>
                        </div>
                    </div>

                    <div class="ares-planner-legend">
                        <span><i style="background:#c8874a"></i>SOIL</span>
                        <span><i style="background:#6b6b8a"></i>BEDROCK</span>
                        <span><i style="background:#f2d16b"></i>SAND</span>
                        <span><i style="background:#b03a2e"></i>BIG ROCK</span>
                        <span><i style="background:#43bd78"></i>START</span>
                        <span><i style="background:#ed8545"></i>DESTINATION</span>
                        <span><i style="background:#53d0ff"></i>PLANNED ROUTE</span>
                    </div>
                </div>

                <div class="ares-planner-side">
                    <div class="panel-heading">
                        <span>MISSION CONFIGURATION</span>
                        <span class="panel-code">PLAN / 06</span>
                    </div>

                    <div class="ares-planner-readout">
                        <div class="ares-planner-readout-card">
                            <span>START COORDINATE</span>
                            <strong id="ares-planner-start">Not selected</strong>
                        </div>
                        <div class="ares-planner-readout-card">
                            <span>DESTINATION COORDINATE</span>
                            <strong id="ares-planner-goal">Not selected</strong>
                        </div>
                    </div>

                    <div class="ares-planner-section-title">RISK TOLERANCE</div>

                    <div class="ares-planner-tolerance" id="ares-planner-tolerance">
                        <button type="button" data-tolerance="conservative">CONSERVATIVE</button>
                        <button type="button" data-tolerance="balanced" class="is-active">BALANCED</button>
                        <button type="button" data-tolerance="aggressive">AGGRESSIVE</button>
                    </div>

                    <p class="ares-planner-tolerance-note" id="ares-planner-tolerance-note">
                        Balances travel distance against terrain risk.
                    </p>

                    <div class="ares-planner-section-title">ROUTE STATISTICS</div>

                    <div class="ares-planner-stats">
                        <div class="ares-planner-stat">
                            <span>ROUTE DISTANCE</span>
                            <strong id="ares-planner-stat-distance">--</strong>
                        </div>
                        <div class="ares-planner-stat">
                            <span>ESTIMATED TRAVEL TIME</span>
                            <strong id="ares-planner-stat-eta">--</strong>
                        </div>
                        <div class="ares-planner-stat">
                            <span>WAYPOINTS</span>
                            <strong id="ares-planner-stat-waypoints">--</strong>
                        </div>
                        <div class="ares-planner-stat">
                            <span>AVERAGE RISK</span>
                            <strong id="ares-planner-stat-avg-risk">--</strong>
                        </div>
                        <div class="ares-planner-stat">
                            <span>MAXIMUM RISK</span>
                            <strong id="ares-planner-stat-max-risk">--</strong>
                        </div>
                        <div class="ares-planner-stat">
                            <span>ELEVATION GAIN</span>
                            <strong id="ares-planner-stat-elevation-gain">--</strong>
                        </div>
                    </div>

                    <div class="ares-planner-section-title">
                        TERRAIN DISTRIBUTION (ROUTE)
                        <span id="ares-planner-exec-time" style="float:right;color:rgba(226,232,240,0.45)">--</span>
                    </div>

                    <div id="ares-planner-distribution"></div>

                    <div class="ares-planner-section-title">ROUTE ELEVATION PROFILE</div>

                    <canvas id="ares-planner-profile" hidden></canvas>

                    <div class="ares-planner-actions">
                        <button type="button" class="ares-planner-btn ares-planner-primary" id="ares-planner-generate" disabled>
                            GENERATE ROUTE →
                        </button>
                        <button type="button" class="ares-planner-btn" id="ares-planner-clear" disabled>
                            CLEAR
                        </button>
                        <button type="button" class="ares-planner-btn ares-planner-launch" id="ares-planner-launch" disabled>
                            LAUNCH MISSION →
                        </button>
                    </div>

                    <p class="ares-planner-note">
                        The route is computed by A* over the simulated terrain grid and is the
                        exact path followed by the 3D rover. Terrain classes, slope, risk and
                        elevation are derived from the simulation's procedural terrain - they are
                        not a real geological survey of Mars.
                    </p>
                </div>
            </div>
        `;

        const simulationSection = document.getElementById("ares-simulation");

        if (simulationSection) {
            simulationSection.insertAdjacentElement("beforebegin", section);
        } else {
            document.querySelector(".main-workspace")?.appendChild(section);
        }

        return section;
    }

    function createNavigationLink() {
        const sideNav = document.querySelector(".side-nav");

        if (!sideNav || document.getElementById("ares-planner-nav")) return;

        const link = document.createElement("a");
        link.id = "ares-planner-nav";
        link.className = "nav-link";
        link.href = "#ares-mission-planner";
        link.innerHTML = `
            <span class="nav-symbol">✦</span>
            <span>Mission planner</span>
        `;

        const simulationLink = sideNav.querySelector('.nav-link[href="#ares-simulation"]');

        if (simulationLink) {
            simulationLink.insertAdjacentElement("beforebegin", link);
        } else {
            sideNav.appendChild(link);
        }
    }

    function cacheElements() {
        elements = {
            statusChip: document.getElementById("ares-planner-status-chip"),
            statusText: document.getElementById("ares-planner-status-text"),
            canvasWrap: document.getElementById("ares-planner-map-wrap"),
            startCoord: document.getElementById("ares-planner-start"),
            goalCoord: document.getElementById("ares-planner-goal"),
            hover: document.getElementById("ares-planner-hover"),
            hoverTerrain: document.getElementById("ares-planner-hover-terrain"),
            hoverElevation: document.getElementById("ares-planner-hover-elevation"),
            hoverRisk: document.getElementById("ares-planner-hover-risk"),
            modeStart: document.getElementById("ares-planner-mode-start"),
            modeGoal: document.getElementById("ares-planner-mode-goal"),
            tolerance: document.getElementById("ares-planner-tolerance"),
            toleranceNote: document.getElementById("ares-planner-tolerance-note"),
            generate: document.getElementById("ares-planner-generate"),
            clear: document.getElementById("ares-planner-clear"),
            launch: document.getElementById("ares-planner-launch"),
            statDistance: document.getElementById("ares-planner-stat-distance"),
            statEta: document.getElementById("ares-planner-stat-eta"),
            statWaypoints: document.getElementById("ares-planner-stat-waypoints"),
            statAvgRisk: document.getElementById("ares-planner-stat-avg-risk"),
            statMaxRisk: document.getElementById("ares-planner-stat-max-risk"),
            statElevationGain: document.getElementById("ares-planner-stat-elevation-gain"),
            distributionBars: document.getElementById("ares-planner-distribution"),
            profileCanvas: document.getElementById("ares-planner-profile"),
            execTime: document.getElementById("ares-planner-exec-time")
        };
    }

    function bindEvents() {
        canvas.addEventListener("pointerdown", onPointerDown);
        canvas.addEventListener("pointermove", onPointerMove);
        canvas.addEventListener("pointerup", onPointerUp);
        canvas.addEventListener("pointercancel", () => {
            state.pointer.active = false;
            state.pointer.dragging = false;
        });
        canvas.addEventListener("pointerleave", () => {
            state.hover = null;
            updateHoverReadout();
            scheduleDraw();
        });
        canvas.addEventListener("wheel", onWheel, { passive: false });

        elements.modeStart.addEventListener("click", () => {
            state.selectMode = "start";
            updateSelectionUi();
        });

        elements.modeGoal.addEventListener("click", () => {
            state.selectMode = "goal";
            updateSelectionUi();
        });

        document.getElementById("ares-planner-zoom-in").addEventListener("click", () => {
            state.view.scale = clamp(state.view.scale * 1.25, 0.7, 12);
            scheduleDraw();
        });

        document.getElementById("ares-planner-zoom-out").addEventListener("click", () => {
            state.view.scale = clamp(state.view.scale / 1.25, 0.7, 12);
            scheduleDraw();
        });

        document.getElementById("ares-planner-reset-view").addEventListener("click", () => {
            state.view = { scale: 1, offsetX: 0, offsetY: 0 };
            scheduleDraw();
        });

        elements.tolerance.addEventListener("click", event => {
            const button = event.target.closest("button[data-tolerance]");
            if (!button) return;

            state.tolerance = button.dataset.tolerance;

            elements.tolerance.querySelectorAll("button").forEach(node => {
                node.classList.toggle("is-active", node === button);
            });

            elements.toleranceNote.textContent =
                RISK_PROFILES[state.tolerance].description;

            // A tolerance change invalidates the previous route.
            if (state.route) {
                state.route = null;
                state.routeInvalidated = true;
                window.ARES3DSimulation?.clearRoute?.();
                renderRouteStats(null);
                updateSelectionUi();
                setStatus("ROUTE UNAVAILABLE", "RISK TOLERANCE CHANGED — REPLAN");
            }
        });

        elements.generate.addEventListener("click", generateRoute);
        elements.launch.addEventListener("click", launchMission);

        elements.clear.addEventListener("click", () => {
            state.start = null;
            state.goal = null;
            state.route = null;
            state.routeInvalidated = false;
            state.selectMode = "start";

            window.ARES3DSimulation?.clearRoute?.();

            renderRouteStats(null);
            updateSelectionUi();
            setStatus("ROUTE UNAVAILABLE", "SELECT START");
            updateHoverReadout();
            scheduleDraw();
        });

        const speedSlider = document.getElementById("ares-speed");

        if (speedSlider) {
            speedSlider.addEventListener("input", () => {
                if (state.route) renderRouteStats(state.route.stats);
            });
        }

        window.addEventListener("resize", () => {
            scheduleDraw();

            if (state.route) {
                renderElevationProfile(state.route.stats.profile);
            }
        });
    }

    // ======================================
    // INITIALISATION
    // ======================================

    function initializeWithSimulation(simulation) {
        if (initialized) return;
        initialized = true;

        state.grid = simulation.getTerrainGrid(GRID_SIZE);

        if (!state.grid || !state.grid.size) {
            console.error("ARES Mission Planner: terrain grid unavailable.");
            return;
        }

        renderTerrainImage();
        updateSelectionUi();
        updateHoverReadout();
        scheduleDraw();

        const note = elements.toleranceNote;
        if (note) note.textContent = RISK_PROFILES[state.tolerance].description;
    }

    function whenSimulationReady(callback, attempts = 0) {
        const simulation = window.ARES3DSimulation;

        if (simulation && typeof simulation.getTerrainGrid === "function") {
            callback(simulation);
            return;
        }

        if (attempts > 160) {
            console.error("ARES Mission Planner: 3D simulation never became available.");
            return;
        }

        setTimeout(() => whenSimulationReady(callback, attempts + 1), 150);
    }

    function init() {
        buildSection();
        createNavigationLink();
        cacheElements();

        canvas = document.getElementById("ares-planner-canvas");

        if (!canvas) {
            console.error("ARES Mission Planner: planning canvas missing.");
            return;
        }

        ctx = canvas.getContext("2d");

        resizeCanvas();
        bindEvents();
        updateSelectionUi();

        window.addEventListener("resize", resizeCanvas);

        whenSimulationReady(initializeWithSimulation);
    }

    function resizeCanvas() {
        if (!canvas) return;

        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();

        if (!rect.width || !rect.height) return;

        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);

        scheduleDraw();
    }

    // ======================================
    // PUBLIC API
    // ======================================

    window.ARESMissionPlanner = {
        init,

        hasRoute() {
            return Boolean(state.route);
        },

        getRoute() {
            return state.route;
        },

        getTerrainGrid() {
            return state.grid;
        },

        notifyMissionState(stateKey, text) {
            notifyMissionState(stateKey, text);
        },

        reset() {
            state.start = null;
            state.goal = null;
            state.route = null;
            state.routeInvalidated = false;
            state.selectMode = "start";
            state.view = { scale: 1, offsetX: 0, offsetY: 0 };

            window.ARES3DSimulation?.clearRoute?.();

            if (elements) {
                renderRouteStats(null);
                updateSelectionUi();
                setStatus("ROUTE UNAVAILABLE", "SELECT START");
            }

            scheduleDraw();
        }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();

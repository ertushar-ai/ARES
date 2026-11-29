/**
 * ARES - LIVE MISSION ANALYTICS
 * ---------------------------------------------------------------------
 * Four scientific graphs rendered directly below the rover camera /
 * U-Net segmentation panels:
 *
 *   01  Terrain distribution over time   (real U-Net predictions)
 *   02  Rover telemetry                  (real 3D simulation telemetry)
 *   03  Terrain risk profile             (real terrain grid, planned route)
 *   04  Route elevation profile          (real planned route + terrain data)
 *
 * Design rules that must be preserved:
 *   - No fabricated data. Graphs stay empty ("AWAITING DATA") until a real
 *     sample arrives from the model / simulation / planner.
 *   - Every series value comes from an actual source; nothing is randomised.
 *   - History is bounded (ring buffers) so memory cannot grow without limit.
 *   - Rendering is coalesced into a single animation frame to avoid
 *     excessive redraws.
 *
 * All charts are drawn with the Canvas 2D API - no charting dependency.
 */
(() => {
    "use strict";

    // ------------------------------------------------------------------
    // CONFIGURATION
    // ------------------------------------------------------------------

    const HISTORY_LIMIT = 240;         // max samples kept per series
    const TELEMETRY_INTERVAL_MS = 500; // rover telemetry sampling period
    const ROUTE_POLL_MS = 700;         // planner route change detection
    const SECTION_ID = "ares-analytics";

    // Terrain classes - keys match the segmentation model exactly.
    const TERRAIN_SERIES = [
        { key: "soil", label: "SOIL", color: "#c8874a" },
        { key: "bedrock", label: "BEDROCK", color: "#6b6b8a" },
        { key: "sand", label: "SAND", color: "#f2d16b" },
        { key: "big rock", label: "BIG ROCK", color: "#b03a2e" }
    ];

    // Telemetry channels plotted on graph 02. Each line is normalised to its
    // own range so the legend can report the live value in its real unit.
    const TELEMETRY_SERIES = [
        { key: "speed", label: "SPEED", unit: "m/s", color: "#53d0ff" },
        { key: "distance", label: "DISTANCE", unit: "m", color: "#ed8545" },
        { key: "progress", label: "PROGRESS", unit: "%", color: "#43bd78" },
        { key: "battery", label: "BATTERY", unit: "%", color: "#f2d16b" },
        { key: "elapsed", label: "ELAPSED", unit: "s", color: "#b58cff" }
    ];

    const TERRAIN_CLASS_COLORS = [
        "#c8874a", // soil
        "#6b6b8a", // bedrock
        "#f2d16b", // sand
        "#b03a2e"  // big rock
    ];

    // ------------------------------------------------------------------
    // STATE
    // ------------------------------------------------------------------

    const history = {
        terrain: [],   // { frame, "soil", "bedrock", "sand", "big rock" }
        telemetry: []  // { t, speed, distance, progress, battery, elapsed }
    };

    let routeModel = null;   // { key, profile, stats } from the planner
    let elements = null;
    let lastMissionId = null;
    let lastRouteRef = null;

    let telemetryTimer = null;
    let routeTimer = null;
    let renderScheduled = false;
    let frameSubscribed = false;

    // ------------------------------------------------------------------
    // SMALL HELPERS
    // ------------------------------------------------------------------

    function pushBounded(list, sample) {
        list.push(sample);
        while (list.length > HISTORY_LIMIT) list.shift();
    }

    function terrainValue(percentages, key) {
        if (!percentages) return null;

        const matched = Object.keys(percentages).find(
            candidate => candidate.toLowerCase() === key
        );

        if (!matched) return null;

        const value = Number(percentages[matched]);

        return Number.isFinite(value) ? value : null;
    }

    function formatNumber(value, decimals) {
        if (!Number.isFinite(value)) return "--";
        return value.toFixed(decimals);
    }

    function niceCeil(value) {
        if (!Number.isFinite(value) || value <= 0) return 1;

        const exponent = Math.floor(Math.log10(value));
        const magnitude = Math.pow(10, exponent);
        const normalized = value / magnitude;

        let step;

        if (normalized <= 1) step = 1;
        else if (normalized <= 2) step = 2;
        else if (normalized <= 5) step = 5;
        else step = 10;

        return step * magnitude;
    }

    // ------------------------------------------------------------------
    // CANVAS PRIMITIVES
    // ------------------------------------------------------------------

    function prepareCanvas(canvas) {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();

        const width = Math.max(1, Math.round(rect.width));
        const height = Math.max(1, Math.round(rect.height));

        if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
            canvas.width = width * dpr;
            canvas.height = height * dpr;
        }

        const ctx = canvas.getContext("2d");
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        return { ctx, width, height };
    }

    function drawEmpty(ctx, width, height, message) {
        ctx.fillStyle = "rgba(255,255,255,0.35)";
        ctx.font = "12px 'Segoe UI', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(message, width / 2, height / 2);
    }

    /**
     * Generic multi-series line chart.
     *
     * config = {
     *   xLabel, yUnit,
     *   xValues: number[],
     *   series: [{ label, color, values: number[], unit }],
     *   yMin, yMax,          // optional fixed axis (shared)
     *   normalize: boolean,  // per-series min/max scaling
     *   markerIndex: number  // optional highlight index
     * }
     */
    function drawChart(canvas, config) {
        const { ctx, width, height } = prepareCanvas(canvas);

        ctx.clearRect(0, 0, width, height);

        const padding = { top: 14, right: 16, bottom: 26, left: 44 };
        const plotWidth = width - padding.left - padding.right;
        const plotHeight = height - padding.top - padding.bottom;

        if (plotWidth <= 10 || plotHeight <= 10) return;

        const xValues = config.xValues || [];

        if (xValues.length < 1) {
            drawEmpty(ctx, width, height, "AWAITING DATA");
            return;
        }

        const series = (config.series || []).filter(
            entry => Array.isArray(entry.values) && entry.values.length > 0
        );

        if (!series.length) {
            drawEmpty(ctx, width, height, "AWAITING DATA");
            return;
        }

        // Determine the shared vertical scale (fixed) or per-series scaling.
        let sharedMin = config.yMin;
        let sharedMax = config.yMax;
        let shared = Number.isFinite(sharedMin) && Number.isFinite(sharedMax);

        if (!shared) {
            let lo = Infinity;
            let hi = -Infinity;

            series.forEach(entry => {
                entry.values.forEach(value => {
                    if (!Number.isFinite(value)) return;
                    if (value < lo) lo = value;
                    if (value > hi) hi = value;
                });
            });

            if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
                drawEmpty(ctx, width, height, "AWAITING DATA");
                return;
            }

            if (config.normalize) {
                sharedMin = 0;
                sharedMax = 1;
            } else {
                if (lo > 0) lo = 0;
                sharedMin = lo;
                sharedMax = niceCeil(hi === lo ? lo + 1 : hi);
            }
        }

        const span = sharedMax - sharedMin || 1;

        const xMinValue = xValues[0];
        const xMaxValue = xValues[xValues.length - 1];
        const xSpan = xMaxValue - xMinValue || 1;

        const toX = index =>
            padding.left + (index / Math.max(1, xValues.length - 1)) * plotWidth;

        const toY = value =>
            padding.top +
            plotHeight -
            ((value - sharedMin) / span) * plotHeight;

        // Grid + axis labels.
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,0.08)";
        ctx.fillStyle = "rgba(255,255,255,0.45)";
        ctx.font = "10px 'Segoe UI', system-ui, sans-serif";
        ctx.lineWidth = 1;

        const gridLines = 4;

        for (let i = 0; i <= gridLines; i++) {
            const ratio = i / gridLines;
            const y = padding.top + plotHeight - ratio * plotHeight;

            ctx.beginPath();
            ctx.moveTo(padding.left, y);
            ctx.lineTo(padding.left + plotWidth, y);
            ctx.stroke();

            ctx.textAlign = "right";
            ctx.textBaseline = "middle";

            let label;

            if (config.normalize && !Number.isFinite(config.yMax)) {
                label = `${Math.round(ratio * 100)}%`;
            } else {
                label = formatNumber(sharedMin + ratio * span, span < 10 ? 1 : 0);
            }

            ctx.fillText(label, padding.left - 6, y);
        }

        ctx.restore();

        // Per-series scaling when normalising.
        const seriesRange = entry => {
            if (!config.normalize) return { lo: sharedMin, hi: sharedMax };

            let lo = Infinity;
            let hi = -Infinity;

            entry.values.forEach(value => {
                if (!Number.isFinite(value)) return;
                if (value < lo) lo = value;
                if (value > hi) hi = value;
            });

            if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
                return { lo: 0, hi: 1 };
            }

            if (hi - lo < 1e-9) {
                return { lo: lo - 0.5, hi: hi + 0.5 };
            }

            return { lo, hi };
        };

        // Series lines.
        series.forEach(entry => {
            const range = seriesRange(entry);
            const rangeSpan = range.hi - range.lo || 1;

            ctx.save();
            ctx.strokeStyle = entry.color;
            ctx.lineWidth = 1.8;
            ctx.lineJoin = "round";
            ctx.lineCap = "round";
            ctx.beginPath();

            let started = false;

            entry.values.forEach((value, index) => {
                if (!Number.isFinite(value)) {
                    started = false;
                    return;
                }

                const ratio = (value - range.lo) / rangeSpan;
                const x = toX(index);
                const y = padding.top + plotHeight - ratio * plotHeight;

                if (!started) {
                    ctx.moveTo(x, y);
                    started = true;
                } else {
                    ctx.lineTo(x, y);
                }
            });

            ctx.stroke();
            ctx.restore();
        });

        // Optional marker (e.g. the rover's current position along the route).
        if (
            Number.isInteger(config.markerIndex) &&
            config.markerIndex >= 0 &&
            config.markerIndex < xValues.length
        ) {
            const x = toX(config.markerIndex);

            ctx.save();
            ctx.strokeStyle = "rgba(255,255,255,0.55)";
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(x, padding.top);
            ctx.lineTo(x, padding.top + plotHeight);
            ctx.stroke();
            ctx.restore();
        }

        // X axis labels.
        ctx.save();
        ctx.fillStyle = "rgba(255,255,255,0.45)";
        ctx.font = "10px 'Segoe UI', system-ui, sans-serif";
        ctx.textBaseline = "top";
        ctx.textAlign = "left";
        ctx.fillText(formatNumber(xMinValue, 0), padding.left, height - 18);
        ctx.textAlign = "right";
        ctx.fillText(formatNumber(xMaxValue, 0), padding.left + plotWidth, height - 18);
        ctx.textAlign = "center";
        if (config.xLabel) {
            ctx.fillText(config.xLabel, padding.left + plotWidth / 2, height - 18);
        }
        ctx.restore();
    }

    // ------------------------------------------------------------------
    // LEGEND
    // ------------------------------------------------------------------

    function renderLegend(container, entries) {
        if (!container) return;

        container.innerHTML = entries
            .map(entry => `
                <span class="ares-analytics-legend-item">
                    <i style="background:${entry.color}"></i>
                    ${entry.label}
                    ${entry.value !== undefined
                        ? `<strong>${entry.value}</strong>`
                        : ""}
                </span>
            `)
            .join("");
    }

    // ------------------------------------------------------------------
    // GRAPH 01 - TERRAIN DISTRIBUTION OVER TIME
    // ------------------------------------------------------------------

    function pushTerrainSample(payload) {
        const percentages = payload.percentages || {};

        const sample = { frame: payload.frameNumber };

        TERRAIN_SERIES.forEach(entry => {
            sample[entry.key] = terrainValue(percentages, entry.key);
        });

        pushBounded(history.terrain, sample);
        scheduleRender();
    }

    function renderTerrainGraph() {
        if (!elements) return;

        const samples = history.terrain;

        const xValues = samples.map(sample => sample.frame);

        const series = TERRAIN_SERIES.map(entry => ({
            label: entry.label,
            color: entry.color,
            values: samples.map(sample => sample[entry.key]),
            unit: "%"
        }));

        drawChart(elements.terrainCanvas, {
            xLabel: "FRAME",
            xValues,
            series,
            yMin: 0,
            yMax: 100
        });

        const latest = samples.length ? samples[samples.length - 1] : null;

        renderLegend(
            elements.terrainLegend,
            TERRAIN_SERIES.map(entry => ({
                label: entry.label,
                color: entry.color,
                value: latest && Number.isFinite(latest[entry.key])
                    ? `${latest[entry.key].toFixed(1)}%`
                    : "--"
            }))
        );
    }

    // ------------------------------------------------------------------
    // GRAPH 02 - ROVER TELEMETRY
    // ------------------------------------------------------------------

    function pushTelemetrySample(sample) {
        pushBounded(history.telemetry, sample);
        scheduleRender();
    }

    function renderTelemetryGraph() {
        if (!elements) return;

        const samples = history.telemetry;

        const xValues = samples.map(sample => sample.t);

        const series = TELEMETRY_SERIES.map(entry => ({
            label: entry.label,
            color: entry.color,
            values: samples.map(sample => sample[entry.key]),
            unit: entry.unit
        }));

        drawChart(elements.telemetryCanvas, {
            xLabel: "MISSION TIME (s)",
            xValues,
            series,
            normalize: true
        });

        const latest = samples.length ? samples[samples.length - 1] : null;

        renderLegend(
            elements.telemetryLegend,
            TELEMETRY_SERIES.map(entry => ({
                label: entry.label,
                color: entry.color,
                value:
                    latest && Number.isFinite(latest[entry.key])
                        ? `${latest[entry.key].toFixed(entry.unit === "m/s" ? 2 : 1)} ${entry.unit}`
                        : "--"
            }))
        );
    }

    // ------------------------------------------------------------------
    // GRAPH 03 - TERRAIN RISK PROFILE
    // ------------------------------------------------------------------

    function renderRiskGraph() {
        if (!elements) return;

        const profile = routeModel && routeModel.profile;

        if (!profile || !profile.length) {
            drawChart(elements.riskCanvas, { xLabel: "DISTANCE (m)", xValues: [], series: [] });
            renderLegend(elements.riskLegend, [
                { label: "ROUTE RISK", color: "#ff6b6b", value: "--" }
            ]);
            return;
        }

        const xValues = profile.map(entry => entry.distanceWorld);
        const riskValues = profile.map(entry => entry.risk);

        let markerIndex = -1;

        const simulation = window.ARES3DSimulation;

        if (simulation && typeof simulation.getState === "function") {
            const state = simulation.getState();

            if (state && Number.isFinite(state.progress) && state.progress > 0) {
                markerIndex = Math.round(state.progress * (profile.length - 1));
                markerIndex = Math.max(0, Math.min(profile.length - 1, markerIndex));
            }
        }

        drawChart(elements.riskCanvas, {
            xLabel: "DISTANCE ALONG ROUTE (m)",
            xValues,
            series: [
                { label: "RISK", color: "#ff6b6b", values: riskValues, unit: "/10" }
            ],
            yMin: 0,
            yMax: 10,
            markerIndex
        });

        const stats = routeModel.stats || {};

        renderLegend(elements.riskLegend, [
            {
                label: "CURRENT RISK",
                color: "#ff6b6b",
                value: Number.isFinite(riskValues[markerIndex >= 0 ? markerIndex : riskValues.length - 1])
                    ? `${riskValues[markerIndex >= 0 ? markerIndex : riskValues.length - 1].toFixed(2)} / 10`
                    : "--"
            },
            {
                label: "AVG",
                color: "#ffb86b",
                value: Number.isFinite(stats.avgRisk) ? `${stats.avgRisk.toFixed(2)} / 10` : "--"
            },
            {
                label: "MAX",
                color: "#ff4d4d",
                value: Number.isFinite(stats.maxRisk) ? `${stats.maxRisk.toFixed(2)} / 10` : "--"
            }
        ]);
    }

    // ------------------------------------------------------------------
    // GRAPH 04 - ROUTE ELEVATION PROFILE
    // ------------------------------------------------------------------

    function renderElevationGraph() {
        if (!elements) return;

        const profile = routeModel && routeModel.profile;

        if (!profile || !profile.length) {
            drawChart(elements.elevationCanvas, { xLabel: "DISTANCE (m)", xValues: [], series: [] });
            renderLegend(elements.elevationLegend, [
                { label: "ELEVATION", color: "#53d0ff", value: "--" }
            ]);
            return;
        }

        const xValues = profile.map(entry => entry.distanceWorld);
        const elevationValues = profile.map(entry => entry.elevation);
        const slopeValues = profile.map(entry => entry.slope);

        const { ctx, width, height } = prepareCanvas(elements.elevationCanvas);
        ctx.clearRect(0, 0, width, height);

        const padding = { top: 14, right: 16, bottom: 26, left: 44 };
        const plotWidth = width - padding.left - padding.right;
        const plotHeight = height - padding.top - padding.bottom;

        if (plotWidth > 10 && plotHeight > 10) {
            let minElevation = Infinity;
            let maxElevation = -Infinity;

            elevationValues.forEach(value => {
                if (!Number.isFinite(value)) return;
                if (value < minElevation) minElevation = value;
                if (value > maxElevation) maxElevation = value;
            });

            if (!Number.isFinite(minElevation)) {
                minElevation = 0;
                maxElevation = 1;
            }

            const maxSlope = Math.max(
                0.0001,
                slopeValues.reduce(
                    (acc, value) => (Number.isFinite(value) && value > acc ? value : acc),
                    0
                )
            );

            const elevationSpan = maxElevation - minElevation || 1;

            const toX = index =>
                padding.left + (index / Math.max(1, profile.length - 1)) * plotWidth;

            const toElevationY = value =>
                padding.top +
                plotHeight -
                ((value - minElevation) / elevationSpan) * plotHeight;

            // Grid + elevation axis.
            ctx.save();
            ctx.strokeStyle = "rgba(255,255,255,0.08)";
            ctx.fillStyle = "rgba(255,255,255,0.45)";
            ctx.font = "10px 'Segoe UI', system-ui, sans-serif";
            ctx.textAlign = "right";
            ctx.textBaseline = "middle";

            for (let i = 0; i <= 4; i++) {
                const ratio = i / 4;
                const y = padding.top + plotHeight - ratio * plotHeight;

                ctx.beginPath();
                ctx.moveTo(padding.left, y);
                ctx.lineTo(padding.left + plotWidth, y);
                ctx.stroke();

                ctx.fillText(
                    (minElevation + ratio * elevationSpan).toFixed(1),
                    padding.left - 6,
                    y
                );
            }
            ctx.restore();

            // Elevation line - coloured by the underlying terrain class so the
            // "terrain changes" along the route are visible.
            ctx.save();
            ctx.lineWidth = 2;
            ctx.lineJoin = "round";
            ctx.lineCap = "round";

            for (let i = 1; i < profile.length; i++) {
                const previous = profile[i - 1];
                const current = profile[i];

                if (
                    !Number.isFinite(previous.elevation) ||
                    !Number.isFinite(current.elevation)
                ) {
                    continue;
                }

                ctx.strokeStyle =
                    TERRAIN_CLASS_COLORS[current.classIndex] || "#53d0ff";

                ctx.beginPath();
                ctx.moveTo(toX(i - 1), toElevationY(previous.elevation));
                ctx.lineTo(toX(i), toElevationY(current.elevation));
                ctx.stroke();
            }
            ctx.restore();

            // Slope line, normalised to its own range.
            ctx.save();
            ctx.strokeStyle = "rgba(181,140,255,0.85)";
            ctx.lineWidth = 1.4;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();

            let started = false;

            slopeValues.forEach((value, index) => {
                if (!Number.isFinite(value)) {
                    started = false;
                    return;
                }

                const ratio = Math.min(1, Math.max(0, value / maxSlope));
                const x = toX(index);
                const y = padding.top + plotHeight - ratio * plotHeight;

                if (!started) {
                    ctx.moveTo(x, y);
                    started = true;
                } else {
                    ctx.lineTo(x, y);
                }
            });

            ctx.stroke();
            ctx.restore();

            // X axis labels.
            ctx.save();
            ctx.fillStyle = "rgba(255,255,255,0.45)";
            ctx.font = "10px 'Segoe UI', system-ui, sans-serif";
            ctx.textBaseline = "top";
            ctx.textAlign = "left";

            if (xValues.length) {
                ctx.fillText(
                    formatNumber(xValues[0], 0),
                    padding.left,
                    height - 18
                );
                ctx.textAlign = "right";
                ctx.fillText(
                    formatNumber(xValues[xValues.length - 1], 0),
                    padding.left + plotWidth,
                    height - 18
                );
            }

            ctx.textAlign = "center";
            ctx.fillText(
                "DISTANCE ALONG ROUTE (m)",
                padding.left + plotWidth / 2,
                height - 18
            );
            ctx.restore();
        }

        const stats = routeModel.stats || {};

        renderLegend(elements.elevationLegend, [
            {
                label: "ELEVATION GAIN",
                color: "#53d0ff",
                value: Number.isFinite(stats.elevationGain)
                    ? `${stats.elevationGain.toFixed(2)} m`
                    : "--"
            },
            {
                label: "SLOPE",
                color: "#b58cff",
                value: "normalised"
            },
            {
                label: "DISTANCE",
                color: "#ed8545",
                value: Number.isFinite(stats.distanceWorld)
                    ? `${stats.distanceWorld.toFixed(1)} m`
                    : "--"
            }
        ]);
    }

    // ------------------------------------------------------------------
    // RENDER COORDINATION
    // ------------------------------------------------------------------

    function renderAll() {
        renderTerrainGraph();
        renderTelemetryGraph();
        renderRiskGraph();
        renderElevationGraph();
    }

    function scheduleRender() {
        if (renderScheduled) return;

        renderScheduled = true;

        window.requestAnimationFrame(() => {
            renderScheduled = false;
            renderAll();
        });
    }

    // ------------------------------------------------------------------
    // DATA INGESTION
    // ------------------------------------------------------------------

    function subscribeToFrames() {
        if (frameSubscribed) return;

        const simulation = window.ARES3DSimulation;

        if (!simulation || typeof simulation.onFrame !== "function") return;

        simulation.onFrame(payload => {
            if (!payload || payload.type !== "result") return;

            pushTerrainSample(payload);
        });

        frameSubscribed = true;
    }

    function sampleTelemetry() {
        const simulation = window.ARES3DSimulation;

        if (!simulation || typeof simulation.getState !== "function") return;

        const state = simulation.getState();

        if (!state) return;

        // A new mission (or a fresh mission with no id) resets the session
        // history so telemetry graphs always describe one single mission.
        const missionId = state.missionId || null;

        if (missionId !== lastMissionId) {
            lastMissionId = missionId;
            history.telemetry.length = 0;
            history.terrain.length = 0;
        }

        const sample = {
            t: Number.isFinite(state.elapsed) ? state.elapsed : 0,
            speed: Number.isFinite(state.speed) ? state.speed : null,
            distance: Number.isFinite(state.distance) ? state.distance : null,
            progress: Number.isFinite(state.progress) ? state.progress * 100 : null,
            battery: Number.isFinite(state.battery) ? state.battery : null,
            elapsed: Number.isFinite(state.elapsed) ? state.elapsed : null
        };

        // Only record once the rover has actually produced telemetry.
        if (sample.elapsed > 0 || state.autonomous) {
            pushTelemetrySample(sample);
        }

        renderStatus(state);
    }

    function sampleRoute() {
        const planner = window.ARESMissionPlanner;

        if (!planner || typeof planner.getRoute !== "function") return;

        const route = planner.getRoute();

        if (route === lastRouteRef) return;

        lastRouteRef = route;

        if (route && route.stats && Array.isArray(route.stats.profile)) {
            routeModel = {
                key: `${route.stats.waypoints}-${route.stats.distancePx}-${route.tolerance}`,
                profile: route.stats.profile,
                stats: route.stats
            };
        } else {
            routeModel = null;
        }

        scheduleRender();
    }

    function renderStatus(state) {
        if (!elements || !elements.statusText) return;

        const simulation = window.ARES3DSimulation;
        const backendOnline = state.backendOnline;

        const backendText =
            backendOnline === true
                ? "U-NET ONLINE"
                : backendOnline === false
                    ? "U-NET OFFLINE"
                    : "U-NET IDLE";

        elements.statusText.textContent =
            `FRAMES ${state.framesProcessed} / CAPTURED ${state.framesCaptured} · ${backendText}`;
    }

    // ------------------------------------------------------------------
    // UI CONSTRUCTION
    // ------------------------------------------------------------------

    function addStyles() {
        if (document.getElementById("ares-analytics-styles")) return;

        const style = document.createElement("style");
        style.id = "ares-analytics-styles";

        style.textContent = `
            #${SECTION_ID} {
                display: flex;
                flex-direction: column;
                gap: 18px;
            }

            #${SECTION_ID} .ares-analytics-grid {
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 16px;
            }

            #${SECTION_ID} .ares-analytics-card {
                display: flex;
                flex-direction: column;
                gap: 10px;
                padding: 16px 18px 12px;
                border: 1px solid rgba(255,255,255,0.08);
                border-radius: 12px;
                background:
                    linear-gradient(180deg, rgba(24,28,34,0.92), rgba(16,19,23,0.92));
                box-shadow: inset 0 1px 0 rgba(255,255,255,0.04);
                min-height: 230px;
            }

            #${SECTION_ID} .ares-analytics-card-head {
                display: flex;
                align-items: baseline;
                justify-content: space-between;
                gap: 12px;
            }

            #${SECTION_ID} .ares-analytics-card-index {
                font-size: 11px;
                letter-spacing: 0.16em;
                color: rgba(255,255,255,0.42);
            }

            #${SECTION_ID} .ares-analytics-card-title {
                font-size: 13px;
                font-weight: 600;
                letter-spacing: 0.06em;
                color: #eef2f6;
                text-transform: uppercase;
            }

            #${SECTION_ID} .ares-analytics-card-note {
                font-size: 11px;
                color: rgba(255,255,255,0.4);
                line-height: 1.4;
            }

            #${SECTION_ID} canvas {
                display: block;
                width: 100%;
                height: 150px;
            }

            #${SECTION_ID} .ares-analytics-legend {
                display: flex;
                flex-wrap: wrap;
                gap: 10px 16px;
                font-size: 11px;
                color: rgba(255,255,255,0.62);
            }

            #${SECTION_ID} .ares-analytics-legend-item {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                white-space: nowrap;
            }

            #${SECTION_ID} .ares-analytics-legend-item i {
                width: 9px;
                height: 9px;
                border-radius: 2px;
                display: inline-block;
            }

            #${SECTION_ID} .ares-analytics-legend-item strong {
                color: #f5f7fa;
                font-weight: 600;
            }

            #${SECTION_ID} .ares-analytics-status {
                display: flex;
                flex-wrap: wrap;
                gap: 8px 18px;
                font-size: 11px;
                letter-spacing: 0.05em;
                color: rgba(255,255,255,0.55);
            }

            @media (max-width: 1100px) {
                #${SECTION_ID} .ares-analytics-grid {
                    grid-template-columns: 1fr;
                }
            }
        `;

        document.head.appendChild(style);
    }

    function buildSection() {
        const workspace = document.querySelector(".main-workspace");

        if (!workspace) {
            console.error("ARES Analytics: main workspace not found.");
            return null;
        }

        const simulationSection = document.getElementById("ares-simulation");

        const section = document.createElement("section");
        section.className = "workspace-section";
        section.id = SECTION_ID;

        section.innerHTML = `
            <div class="section-title">
                <div>
                    <p class="eyebrow">07 / LIVE ANALYTICS</p>
                    <h2>Mission analytics</h2>
                    <p class="section-description">
                        Live terrain classification, rover telemetry, route risk and elevation.
                        Every series is recorded from the real U-Net predictions, the 3D rover
                        simulation and the planned A* route - no data is synthesised.
                    </p>
                </div>
                <span class="module-status" id="ares-analytics-status">
                    AWAITING MISSION DATA
                </span>
            </div>

            <div class="ares-analytics-grid">

                <article class="ares-analytics-card">
                    <div class="ares-analytics-card-head">
                        <span class="ares-analytics-card-index">01 / TERRAIN</span>
                        <span class="ares-analytics-card-title">Terrain distribution over time</span>
                    </div>
                    <canvas id="ares-analytics-terrain"></canvas>
                    <div class="ares-analytics-legend" id="ares-analytics-terrain-legend"></div>
                    <p class="ares-analytics-card-note">
                        Class percentages per processed frame, taken directly from the U-Net output.
                    </p>
                </article>

                <article class="ares-analytics-card">
                    <div class="ares-analytics-card-head">
                        <span class="ares-analytics-card-index">02 / TELEMETRY</span>
                        <span class="ares-analytics-card-title">Rover telemetry</span>
                    </div>
                    <canvas id="ares-analytics-telemetry"></canvas>
                    <div class="ares-analytics-legend" id="ares-analytics-telemetry-legend"></div>
                    <p class="ares-analytics-card-note">
                        Speed, distance, progress, battery and elapsed time from the 3D simulation.
                        Lines are normalised to their own range; live values appear in the legend.
                    </p>
                </article>

                <article class="ares-analytics-card">
                    <div class="ares-analytics-card-head">
                        <span class="ares-analytics-card-index">03 / RISK</span>
                        <span class="ares-analytics-card-title">Terrain risk profile</span>
                    </div>
                    <canvas id="ares-analytics-risk"></canvas>
                    <div class="ares-analytics-legend" id="ares-analytics-risk-legend"></div>
                    <p class="ares-analytics-card-note">
                        Risk score of every cell along the planned route, computed from the terrain grid.
                    </p>
                </article>

                <article class="ares-analytics-card">
                    <div class="ares-analytics-card-head">
                        <span class="ares-analytics-card-index">04 / ELEVATION</span>
                        <span class="ares-analytics-card-title">Route elevation profile</span>
                    </div>
                    <canvas id="ares-analytics-elevation"></canvas>
                    <div class="ares-analytics-legend" id="ares-analytics-elevation-legend"></div>
                    <p class="ares-analytics-card-note">
                        Elevation along the route, coloured by terrain class, with the slope profile overlaid.
                    </p>
                </article>

            </div>

            <div class="ares-analytics-status">
                <span id="ares-analytics-status-text">FRAMES 0 / CAPTURED 0 · U-NET IDLE</span>
                <span>TERRAIN MODEL: U-NET / RESNET-18 ENCODER (AI4MARS)</span>
            </div>
        `;

        if (simulationSection) {
            simulationSection.insertAdjacentElement("afterend", section);
        } else {
            workspace.appendChild(section);
        }

        return section;
    }

    function createNavigationLink() {
        const sideNav = document.querySelector(".side-nav");

        if (!sideNav || document.getElementById("ares-analytics-nav")) return;

        const link = document.createElement("a");
        link.id = "ares-analytics-nav";
        link.className = "nav-link";
        link.href = `#${SECTION_ID}`;
        link.innerHTML = `
            <span class="nav-symbol">▤</span>
            <span>Live analytics</span>
        `;

        const simulationLink = sideNav.querySelector('.nav-link[href="#ares-simulation"]');

        if (simulationLink) {
            simulationLink.insertAdjacentElement("afterend", link);
        } else {
            sideNav.appendChild(link);
        }
    }

    function cacheElements() {
        elements = {
            statusChip: document.getElementById("ares-analytics-status"),
            statusText: document.getElementById("ares-analytics-status-text"),

            terrainCanvas: document.getElementById("ares-analytics-terrain"),
            terrainLegend: document.getElementById("ares-analytics-terrain-legend"),

            telemetryCanvas: document.getElementById("ares-analytics-telemetry"),
            telemetryLegend: document.getElementById("ares-analytics-telemetry-legend"),

            riskCanvas: document.getElementById("ares-analytics-risk"),
            riskLegend: document.getElementById("ares-analytics-risk-legend"),

            elevationCanvas: document.getElementById("ares-analytics-elevation"),
            elevationLegend: document.getElementById("ares-analytics-elevation-legend")
        };

        return Boolean(elements.terrainCanvas && elements.telemetryCanvas);
    }

    // ------------------------------------------------------------------
    // LIFECYCLE
    // ------------------------------------------------------------------

    function startPolling() {
        if (telemetryTimer === null) {
            telemetryTimer = window.setInterval(() => {
                sampleTelemetry();
                subscribeToFrames();
            }, TELEMETRY_INTERVAL_MS);
        }

        if (routeTimer === null) {
            routeTimer = window.setInterval(sampleRoute, ROUTE_POLL_MS);
        }
    }

    function handleResize() {
        scheduleRender();
    }

    function init() {
        addStyles();

        const section = buildSection();

        if (!section) return;

        createNavigationLink();

        if (!cacheElements()) {
            console.error("ARES Analytics: required canvases are missing.");
            return;
        }

        subscribeToFrames();
        sampleRoute();
        renderAll();
        startPolling();

        window.addEventListener("resize", handleResize);

        console.log("ARES live analytics initialised.");
    }

    // ------------------------------------------------------------------
    // PUBLIC API
    // ------------------------------------------------------------------

    window.ARESAnalytics = {
        init,
        refresh: renderAll,
        getHistory() {
            return {
                terrain: history.terrain.slice(),
                telemetry: history.telemetry.slice()
            };
        }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();

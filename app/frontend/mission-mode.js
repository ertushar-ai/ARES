(() => {
    "use strict";

    // ======================================
    // ARES MISSION CONFIGURATION
    // ======================================

    const DEFAULT_SPEED = 18;
    const API_BASE = window.ARES_API_BASE || "http://127.0.0.1:8000";

    let panel;
    let navigationLink;
    let animationFrame = null;

    let activePath = null;
    let plannedPath = null;
    let pathSegments = [];

    let totalDistance = 0;
    let travelledDistance = 0;
    let elapsedTime = 0;
    let lastFrameTime = 0;

    let roverSpeed = DEFAULT_SPEED;
    let missionState = "idle";
    let activeMissionId = null;
    let databaseRequestBusy = false;

    let plannedObjective = null;
    let plannedRiskTolerance = null;
    let plannedSpeed = null;
    let plannedStrategy = null;

    // Summary of the A* route produced by the Mission Planner, kept so it can be
    // persisted with the mission and shown in the final report.
    let plannedRouteSummary = null;
    let plannedStart = null;
    let plannedGoal = null;

    const elements = {};

    const TERRAIN_NAMES = {
        shortest: "Shortest Route",
        safest: "Safest Route",
        balanced: "Balanced Route"
    };

    // ======================================
    // API
    // ======================================

    async function apiRequest(path, options = {}) {
        const response = await fetch(`${API_BASE}${path}`, {
            ...options,
            headers: {
                ...(options.headers || {}),
                "Content-Type": "application/json"
            }
        });

        let data = {};

        try {
            data = await response.json();
        } catch {
            data = {};
        }

        if (!response.ok) {
            throw new Error(
                data.detail || `ARES API error (${response.status})`
            );
        }

        return data;
    }

    async function createDatabaseMission() {
        return apiRequest("/api/missions/start", {
            method: "POST",
            body: JSON.stringify({
                objective: plannedObjective,
                rover_speed: plannedSpeed,
                risk_tolerance: plannedRiskTolerance,
                total_distance: totalDistance,
                route_json: buildRouteRecord()
            })
        });
    }

    // Serialize the exact route the rover will follow together with its
    // statistics so the mission record is fully reproducible.
    function buildRouteRecord() {
        if (!Array.isArray(activePath) || activePath.length < 2) {
            return null;
        }

        try {
            return JSON.stringify({
                objective: plannedObjective,
                risk_tolerance: plannedRiskTolerance,
                rover_speed: plannedSpeed,
                distance_px: totalDistance,
                waypoints: activePath.length,
                path: activePath.map(point => [point.x, point.y]),
                stats: plannedRouteSummary || null
            });
        } catch (error) {
            console.error("ARES: could not serialize the route:", error);
            return null;
        }
    }

    async function updateDatabaseMission(status) {
        if (!activeMissionId) return;

        try {
            await apiRequest(
                `/api/missions/${encodeURIComponent(activeMissionId)}/update`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        status,
                        travelled_distance: travelledDistance,
                        elapsed_seconds: elapsedTime / 1000,
                        total_distance: totalDistance
                    })
                }
            );
        } catch (error) {
            console.error("ARES database update failed:", error);
            showError(
                `Mission state changed locally, but database update failed: ${error.message}`
            );
        }
    }

    // ======================================
    // STYLES
    // ======================================

    function addStyles() {
        if (document.getElementById("ares-mission-styles")) return;

        const style = document.createElement("style");
        style.id = "ares-mission-styles";

        style.textContent = `
            .terrain-grid {
                grid-template-columns: repeat(2,minmax(0,1fr)) !important;
                column-gap: 12px !important;
            }

            .terrain-card {
                min-width: 0 !important;
                grid-template-columns: 8px minmax(0,1fr) auto !important;
                gap: 6px !important;
            }

            .terrain-card p {
                min-width: 0 !important;
                font-size: 12px !important;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            .terrain-card h2 {
                min-width: 0 !important;
                font-size: clamp(13px,1.1vw,17px) !important;
                line-height: 1.2;
                text-align: right;
                white-space: nowrap;
                letter-spacing: -0.4px;
                font-variant-numeric: tabular-nums;
            }

            .terrain-overview {
                min-width: 0;
                overflow: hidden;
            }

            .terrain-overview-content,
            .terrain-overview-copy {
                min-width: 0;
            }

            .terrain-overview-copy {
                flex: 1;
                overflow: hidden;
            }

            .terrain-overview-copy strong {
                max-width: 100%;
                overflow-wrap: anywhere;
            }

            .ares-mission-panel {
                width: 100%;
                min-width: 0;
                margin-top: 24px;
                padding: 28px;
                scroll-margin-top: 90px;
                border: 1px solid rgba(255,235,220,0.18);
                border-radius: 12px;
                background:
                    linear-gradient(135deg,rgba(255,255,255,0.08),rgba(255,255,255,0.02)),
                    rgba(12,14,18,0.48);
                backdrop-filter: blur(22px);
                -webkit-backdrop-filter: blur(22px);
            }

            .ares-mission-heading {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 15px;
                margin-bottom: 10px;
            }

            .ares-mission-heading h3 {
                margin: 0;
                color: #f2eee9;
                font-size: 24px;
                font-weight: 600;
            }

            .ares-mission-code {
                color: #ed8545;
                font-size: 13px;
                font-weight: 700;
                letter-spacing: 1.2px;
                white-space: nowrap;
            }

            .ares-mission-description {
                margin: 0 0 24px;
                color: #c0b7af;
                font-size: 15px;
                line-height: 1.7;
            }

            .ares-config-section {
                margin-bottom: 24px;
                padding: 22px;
                border: 1px solid rgba(255,255,255,0.1);
                border-radius: 8px;
                background: rgba(255,255,255,0.025);
            }

            .ares-config-heading {
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 12px;
                margin-bottom: 18px;
            }

            .ares-config-heading h4 {
                margin: 0;
                color: #f2eee9;
                font-size: 15px;
            }

            .ares-config-heading span {
                color: #ed8545;
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 1px;
            }

            .ares-config-grid {
                display: grid;
                grid-template-columns: repeat(3,minmax(0,1fr));
                gap: 12px;
            }

            .ares-objective-option {
                position: relative;
                display: block;
                min-width: 0;
                cursor: pointer;
            }

            .ares-objective-option input {
                position: absolute;
                opacity: 0;
                pointer-events: none;
            }

            .ares-objective-card {
                height: 100%;
                min-height: 112px;
                padding: 16px;
                border: 1px solid rgba(255,255,255,0.12);
                border-radius: 7px;
                background: rgba(255,255,255,0.025);
                transition: border-color 0.2s,background 0.2s;
            }

            .ares-objective-option input:checked + .ares-objective-card {
                border-color: #ed8545;
                background: rgba(237,133,69,0.09);
            }

            .ares-objective-card strong {
                display: block;
                margin-bottom: 9px;
                color: #f2eee9;
                font-size: 14px;
            }

            .ares-objective-card span {
                display: block;
                color: #aaa39d;
                font-size: 11px;
                line-height: 1.6;
            }

            .ares-config-controls {
                display: grid;
                grid-template-columns: repeat(2,minmax(0,1fr));
                gap: 22px;
                margin-top: 22px;
            }

            .ares-config-control {
                min-width: 0;
            }

            .ares-config-control label {
                display: flex;
                justify-content: space-between;
                gap: 10px;
                margin-bottom: 12px;
                color: #c0b7af;
                font-size: 12px;
            }

            .ares-config-control label strong {
                color: #ed8545;
                font-variant-numeric: tabular-nums;
            }

            .ares-config-control input[type="range"] {
                width: 100%;
                accent-color: #ed8545;
                cursor: pointer;
            }

            .ares-range-scale {
                display: flex;
                justify-content: space-between;
                gap: 8px;
                margin-top: 7px;
                color: #928b84;
                font-size: 10px;
            }

            .ares-config-note {
                margin: 18px 0 0;
                color: #928b84;
                font-size: 11px;
                line-height: 1.7;
            }

            .ares-plan-button {
                min-height: 47px;
                padding: 0 21px;
                border: 1px solid rgba(237,133,69,0.65);
                border-radius: 5px;
                background: rgba(237,133,69,0.12);
                color: #ed8545;
                font-size: 12px;
                font-weight: 700;
                letter-spacing: 0.7px;
                cursor: pointer;
            }

            .ares-plan-button:hover:not(:disabled) {
                background: rgba(237,133,69,0.22);
            }

            .ares-plan-button:disabled {
                opacity: 0.4;
                cursor: not-allowed;
            }

            .ares-mission-briefing {
                display: none;
                margin: 22px 0;
                padding: 22px;
                border: 1px solid rgba(237,133,69,0.25);
                border-radius: 8px;
                background: rgba(237,133,69,0.045);
            }

            .ares-mission-briefing.visible {
                display: block;
            }

            .ares-briefing-heading {
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 12px;
                margin-bottom: 18px;
            }

            .ares-briefing-heading h4 {
                margin: 0;
                color: #f2eee9;
                font-size: 15px;
            }

            .ares-briefing-heading span {
                color: #ed8545;
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 1px;
            }

            .ares-briefing-grid {
                display: grid;
                grid-template-columns: repeat(4,minmax(0,1fr));
                gap: 12px;
            }

            .ares-briefing-metric {
                min-width: 0;
                padding: 13px;
                border: 1px solid rgba(255,255,255,0.09);
                border-radius: 6px;
                background: rgba(255,255,255,0.025);
            }

            .ares-briefing-metric span {
                display: block;
                margin-bottom: 9px;
                color: #aaa39d;
                font-size: 10px;
                line-height: 1.5;
            }

            .ares-briefing-metric strong {
                display: block;
                color: #f2eee9;
                font-size: 17px;
                overflow-wrap: anywhere;
                font-variant-numeric: tabular-nums;
            }

            .ares-briefing-summary {
                margin: 16px 0 0;
                color: #c0b7af;
                font-size: 12px;
                line-height: 1.7;
            }

            .ares-mission-status {
                display: flex;
                align-items: center;
                gap: 11px;
                margin-bottom: 23px;
                padding: 15px 17px;
                border: 1px solid rgba(255,255,255,0.1);
                border-radius: 6px;
                background: rgba(255,255,255,0.035);
            }

            .ares-mission-status i {
                width: 9px;
                height: 9px;
                flex: 0 0 9px;
                border-radius: 50%;
                background: #aaa39d;
            }

            .ares-mission-status strong {
                color: #f2eee9;
                font-size: 13px;
                letter-spacing: 0.8px;
            }

            .ares-mission-status[data-state="running"] i {
                background: #43bd78;
                box-shadow: 0 0 10px rgba(67,189,120,0.7);
                animation: aresMissionPulse 1.2s infinite;
            }

            .ares-mission-status[data-state="completed"] i {
                background: #43bd78;
            }

            .ares-mission-status[data-state="paused"] i {
                background: #e6bd48;
            }

            .ares-mission-status[data-state="aborted"] i {
                background: #e45d50;
            }

            @keyframes aresMissionPulse {
                50% { opacity: 0.35; }
            }

            .ares-mission-progress {
                margin-bottom: 25px;
            }

            .ares-mission-progress-label {
                display: flex;
                justify-content: space-between;
                gap: 10px;
                margin-bottom: 11px;
                color: #c0b7af;
                font-size: 13px;
            }

            .ares-mission-progress-label strong {
                color: #ed8545;
                font-size: 15px;
                font-variant-numeric: tabular-nums;
            }

            .ares-mission-track {
                height: 9px;
                overflow: hidden;
                border-radius: 10px;
                background: rgba(255,255,255,0.09);
            }

            .ares-mission-fill {
                width: 0%;
                height: 100%;
                border-radius: inherit;
                background: linear-gradient(90deg,#c96b36,#ffad70);
                box-shadow: 0 0 12px rgba(241,138,69,0.35);
                transition: width 0.12s linear;
            }

            .ares-mission-telemetry {
                display: grid;
                grid-template-columns: repeat(4,minmax(0,1fr));
                gap: 14px;
            }

            .ares-mission-metric {
                min-width: 0;
                padding: 19px;
                border: 1px solid rgba(255,255,255,0.1);
                border-radius: 7px;
                background: rgba(255,255,255,0.035);
            }

            .ares-mission-metric span {
                display: block;
                margin-bottom: 12px;
                color: #c0b7af;
                font-size: 11px;
                line-height: 1.5;
            }

            .ares-mission-metric strong {
                display: block;
                overflow-wrap: anywhere;
                color: #f2eee9;
                font-size: 23px;
                font-weight: 600;
                font-variant-numeric: tabular-nums;
            }

            .ares-mission-metric small {
                display: block;
                margin-top: 7px;
                color: #aaa19a;
                font-size: 10px;
            }

            .ares-mission-controls {
                display: flex;
                flex-wrap: wrap;
                gap: 12px;
                margin-top: 23px;
            }

            .ares-mission-controls button {
                min-height: 46px;
                padding: 0 20px;
                border: 1px solid rgba(237,133,69,0.55);
                border-radius: 5px;
                background: rgba(237,133,69,0.12);
                color: #ed8545;
                font-size: 12px;
                font-weight: 700;
                letter-spacing: 0.7px;
                cursor: pointer;
            }

            .ares-mission-controls button:hover:not(:disabled) {
                background: rgba(237,133,69,0.23);
            }

            .ares-mission-controls button:disabled {
                opacity: 0.35;
                cursor: not-allowed;
            }

            .ares-mission-controls .ares-abort-button {
                border-color: rgba(228,93,80,0.45);
                background: rgba(228,93,80,0.08);
                color: #e45d50;
            }

            .ares-mission-report {
                display: none;
                margin-top: 22px;
                padding: 20px;
                border: 1px solid rgba(67,189,120,0.25);
                border-radius: 7px;
                background: rgba(67,189,120,0.045);
            }

            .ares-mission-report.visible {
                display: block;
            }

            .ares-mission-report h4 {
                margin: 0 0 14px;
                color: #8ed99a;
                font-size: 14px;
            }

            .ares-mission-report p {
                margin: 8px 0;
                color: #d0c8c1;
                font-size: 13px;
                line-height: 1.6;
            }

            .ares-mission-note {
                margin: 22px 0 0;
                padding-top: 16px;
                border-top: 1px solid rgba(255,255,255,0.09);
                color: #aaa19a;
                font-size: 12px;
                line-height: 1.7;
            }

            .ares-mission-nav .nav-symbol {
                color: #ed8545;
            }

            @media (max-width: 1050px) {
                .ares-mission-telemetry,
                .ares-briefing-grid {
                    grid-template-columns: repeat(2,minmax(0,1fr));
                }
            }

            @media (max-width: 800px) {
                .terrain-card h2 {
                    font-size: 14px !important;
                }

                .terrain-card p {
                    font-size: 10px !important;
                }
            }

            @media (max-width: 600px) {
                .ares-mission-panel {
                    padding: 19px;
                }

                .ares-mission-heading {
                    align-items: flex-start;
                    flex-direction: column;
                }

                .ares-mission-heading h3 {
                    font-size: 21px;
                }

                .ares-config-section {
                    padding: 15px;
                }

                .ares-config-grid,
                .ares-config-controls {
                    grid-template-columns: 1fr;
                }

                .ares-objective-card {
                    min-height: 0;
                }

                .ares-mission-telemetry,
                .ares-briefing-grid {
                    grid-template-columns: repeat(2,minmax(0,1fr));
                    gap: 9px;
                }

                .ares-mission-metric {
                    padding: 13px;
                }

                .ares-mission-metric span {
                    font-size: 10px;
                }

                .ares-mission-metric strong {
                    font-size: 19px;
                }

                .ares-mission-controls {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                }

                .ares-mission-controls button {
                    min-height: 43px;
                    padding: 0 8px;
                    font-size: 10px;
                }

                .ares-briefing-metric strong {
                    font-size: 15px;
                }

                .ares-mission-report p {
                    font-size: 12px;
                }

                .ares-mission-note {
                    font-size: 11px;
                }
            }

            @media (prefers-reduced-motion: reduce) {
                .ares-mission-status i {
                    animation: none !important;
                }
            }
        `;

        document.head.appendChild(style);
    }

    // ======================================
    // NAVIGATION LINK
    // ======================================

    function createNavigationLink() {
        const sideNav = document.querySelector(".side-nav");

        if (!sideNav || document.getElementById("ares-mission-nav")) return;

        navigationLink = document.createElement("a");
        navigationLink.id = "ares-mission-nav";
        navigationLink.className = "nav-link ares-mission-nav";
        navigationLink.href = "#ares-mission-mode";

        navigationLink.innerHTML = `
            <span class="nav-symbol">◎</span>
            <span>Autonomous Mission</span>
        `;

        const navigationItem = sideNav.querySelector(
            '.nav-link[href="#navigation"]'
        );

        if (navigationItem) {
            navigationItem.insertAdjacentElement("afterend", navigationLink);
        } else {
            sideNav.appendChild(navigationLink);
        }
    }

    // ======================================
    // CREATE PANEL
    // ======================================

    function createPanel() {
        if (document.getElementById("ares-mission-mode")) {
            panel = document.getElementById("ares-mission-mode");
            return;
        }

        addStyles();

        panel = document.createElement("section");
        panel.id = "ares-mission-mode";
        panel.className = "ares-mission-panel";

        panel.innerHTML = `
            <div class="ares-mission-heading">
                <h3>Autonomous mission execution</h3>
                <span class="ares-mission-code">MISSION / 06</span>
            </div>

            <p class="ares-mission-description">
                Configure the rover's exploration objective, movement speed
                and terrain risk tolerance. ARES will calculate a route and
                prepare a mission briefing before execution.
            </p>

            <div class="ares-config-section">
                <div class="ares-config-heading">
                    <h4>Mission configuration</h4>
                    <span>CONFIG / 01</span>
                </div>

                <div class="ares-config-grid">
                    <label class="ares-objective-option">
                        <input type="radio" name="ares-objective" value="shortest">
                        <div class="ares-objective-card">
                            <strong>Shortest</strong>
                            <span>Prioritize minimum travel distance.</span>
                        </div>
                    </label>

                    <label class="ares-objective-option">
                        <input type="radio" name="ares-objective" value="safest">
                        <div class="ares-objective-card">
                            <strong>Safest</strong>
                            <span>Strongly avoid difficult terrain.</span>
                        </div>
                    </label>

                    <label class="ares-objective-option">
                        <input type="radio" name="ares-objective" value="balanced" checked>
                        <div class="ares-objective-card">
                            <strong>Balanced</strong>
                            <span>Balance distance and terrain difficulty.</span>
                        </div>
                    </label>
                </div>

                <div class="ares-config-controls">
                    <div class="ares-config-control">
                        <label for="ares-speed">
                            <span>ROVER SPEED</span>
                            <strong id="ares-speed-value">18 px/s</strong>
                        </label>

                        <input type="range" id="ares-speed" min="5" max="50" step="1" value="18">

                        <div class="ares-range-scale">
                            <span>5 px/s</span>
                            <span>50 px/s</span>
                        </div>
                    </div>

                    <div class="ares-config-control">
                        <label for="ares-risk-tolerance">
                            <span>RISK TOLERANCE</span>
                            <strong id="ares-risk-value">5 / 10</strong>
                        </label>

                        <input type="range" id="ares-risk-tolerance" min="1" max="10" step="1" value="5">

                        <div class="ares-range-scale">
                            <span>Conservative</span>
                            <span>Aggressive</span>
                        </div>
                    </div>
                </div>

                <p class="ares-config-note">
                    Risk tolerance changes the terrain penalty used by the
                    balanced route strategy. Shortest and safest objectives
                    retain their respective optimization priorities.
                </p>

                <div style="margin-top:20px">
                    <button class="ares-plan-button" id="ares-mission-plan">
                        GENERATE MISSION PLAN →
                    </button>
                </div>
            </div>

            <div class="ares-mission-briefing" id="ares-mission-briefing">
                <div class="ares-briefing-heading">
                    <h4>Mission briefing</h4>
                    <span>PLAN / READY</span>
                </div>

                <div class="ares-briefing-grid">
                    <div class="ares-briefing-metric">
                        <span>SELECTED ROUTE</span>
                        <strong id="ares-brief-route">--</strong>
                    </div>

                    <div class="ares-briefing-metric">
                        <span>ESTIMATED DISTANCE</span>
                        <strong id="ares-brief-distance">--</strong>
                    </div>

                    <div class="ares-briefing-metric">
                        <span>TRAVERSAL COST</span>
                        <strong id="ares-brief-cost">--</strong>
                    </div>

                    <div class="ares-briefing-metric">
                        <span>ESTIMATED DURATION</span>
                        <strong id="ares-brief-duration">--</strong>
                    </div>
                </div>

                <p class="ares-briefing-summary" id="ares-brief-summary"></p>
            </div>

            <div class="ares-mission-status" id="ares-mission-status" data-state="idle">
                <i></i>
                <strong id="ares-mission-status-text">MISSION STANDBY</strong>
            </div>

            <div class="ares-mission-progress">
                <div class="ares-mission-progress-label">
                    <span>MISSION PROGRESS</span>
                    <strong id="ares-mission-progress-text">0%</strong>
                </div>

                <div class="ares-mission-track">
                    <div class="ares-mission-fill" id="ares-mission-progress-fill"></div>
                </div>
            </div>

            <div class="ares-mission-telemetry">
                <div class="ares-mission-metric">
                    <span>DISTANCE TRAVELLED</span>
                    <strong id="ares-mission-travelled">0.0</strong>
                    <small>IMAGE PIXELS</small>
                </div>

                <div class="ares-mission-metric">
                    <span>DISTANCE REMAINING</span>
                    <strong id="ares-mission-remaining">--</strong>
                    <small>IMAGE PIXELS</small>
                </div>

                <div class="ares-mission-metric">
                    <span>MISSION ELAPSED</span>
                    <strong id="ares-mission-time">00:00</strong>
                    <small>SIMULATION TIME</small>
                </div>

                <div class="ares-mission-metric">
                    <span>CURRENT TERRAIN</span>
                    <strong id="ares-mission-terrain">--</strong>
                    <small>ESTIMATED CLASS</small>
                </div>
            </div>

            <div class="ares-mission-controls">
                <button id="ares-mission-start" disabled>LAUNCH MISSION →</button>
                <button id="ares-mission-pause" disabled>PAUSE</button>
                <button id="ares-mission-resume" disabled>RESUME</button>
                <button id="ares-mission-abort" class="ares-abort-button" disabled>ABORT</button>
            </div>

            <div class="ares-mission-report" id="ares-mission-report">
                <h4>MISSION REPORT</h4>
                <p id="ares-mission-report-status"></p>
                <p id="ares-mission-report-route"></p>
                <p id="ares-mission-report-distance"></p>
                <p id="ares-mission-report-cost"></p>
                <p id="ares-mission-report-time"></p>
                <p id="ares-mission-report-terrain"></p>
                <p id="ares-mission-report-frames"></p>
                <p id="ares-mission-report-settings"></p>
            </div>

            <p class="ares-mission-note">
                Rover movement is a browser-based visualization of the
                selected 2D route. Speed, duration and telemetry are
                simulated. They do not represent real rover performance,
                physical terrain validation or actual rover commands.
            </p>
        `;

        const comparisonPanel =
            document.getElementById("ares-route-comparison");

        const routeResults =
            document.querySelector("#navigation .route-results");

        if (comparisonPanel) {
            comparisonPanel.insertAdjacentElement("afterend", panel);
        } else if (routeResults) {
            routeResults.insertAdjacentElement("afterend", panel);
        } else {
            console.error("ARES: Could not find a location for mission mode.");
            return;
        }

        const ids = [
            "status", "status-text", "progress-text", "progress-fill",
            "travelled", "remaining", "time", "terrain", "plan",
            "start", "pause", "resume", "abort", "briefing",
            "brief-route", "brief-distance", "brief-cost",
            "brief-duration", "brief-summary", "report",
            "report-status", "report-route", "report-distance",
            "report-cost", "report-time", "report-terrain",
            "report-frames", "report-settings"
        ];

        ids.forEach(name => {
            const elementId = name.startsWith("brief-")
                ? `ares-${name}`
                : `ares-mission-${name}`;

            elements[name] = document.getElementById(elementId);
        });

        elements.objectiveInputs = Array.from(
            panel.querySelectorAll('input[name="ares-objective"]')
        );

        elements.speed = document.getElementById("ares-speed");
        elements.speedValue = document.getElementById("ares-speed-value");
        elements.risk = document.getElementById("ares-risk-tolerance");
        elements.riskValue = document.getElementById("ares-risk-value");

        const requiredElements = [
            "status", "status-text", "progress-text", "progress-fill",
            "travelled", "remaining", "time", "terrain", "plan",
            "start", "pause", "resume", "abort", "briefing",
            "brief-route", "brief-distance", "brief-cost",
            "brief-duration", "brief-summary", "report",
            "report-status", "report-distance", "report-cost",
            "report-time", "report-settings", "speed",
            "speedValue", "risk", "riskValue"
        ];

        const missingElements = requiredElements.filter(
            name => !elements[name]
        );

        if (missingElements.length) {
            console.error("ARES Mission Mode: Missing elements:", missingElements);
            return;
        }

        elements.plan.addEventListener("click", planMission);
        elements.start.addEventListener("click", startMission);
        elements.pause.addEventListener("click", pauseMission);
        elements.resume.addEventListener("click", resumeMission);
        elements.abort.addEventListener("click", abortMission);

        elements.objectiveInputs.forEach(input => {
            input.addEventListener("change", configurationChanged);
        });

        elements.speed.addEventListener("input", () => {
            elements.speedValue.textContent = `${elements.speed.value} px/s`;
            configurationChanged();
        });

        elements.risk.addEventListener("input", () => {
            elements.riskValue.textContent = `${elements.risk.value} / 10`;
            configurationChanged();
        });

        const imageInput = document.getElementById("image-input");
        const resetButton = document.getElementById("reset-route-btn");

        if (imageInput) imageInput.addEventListener("change", resetMission);
        if (resetButton) resetButton.addEventListener("click", resetMission);

        createNavigationLink();
    }

    // ======================================
    // CONFIGURATION VALUES
    // ======================================

    function getObjective() {
        const selected = elements.objectiveInputs.find(input => input.checked);
        return selected ? selected.value : "balanced";
    }

    function getSpeed() {
        return Number(elements.speed.value);
    }

    function getRiskTolerance() {
        return Number(elements.risk.value);
    }

    function isConfigurationUnchanged() {
        return (
            plannedObjective === getObjective() &&
            plannedSpeed === getSpeed() &&
            plannedRiskTolerance === getRiskTolerance()
        );
    }

    // ======================================
    // INVALIDATE OLD PLAN
    // ======================================

    function configurationChanged() {
        if (missionState === "running" || missionState === "paused") return;

        plannedPath = null;
        plannedStrategy = null;

        elements.start.disabled = true;
        elements.briefing.classList.remove("visible");

        if (missionState === "completed" || missionState === "aborted") {
            setMissionState("idle", "CONFIGURATION CHANGED — PLAN AGAIN");
        } else {
            setMissionState("idle", "MISSION CONFIGURATION UPDATED");
        }
    }

    // ======================================
    // FORMAT TIME
    // ======================================

    function formatTime(milliseconds) {
        const totalSeconds = Math.ceil(milliseconds / 1000);
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        if (hours > 0) {
            return (
                String(hours).padStart(2, "0") + ":" +
                String(minutes).padStart(2, "0") + ":" +
                String(seconds).padStart(2, "0")
            );
        }

        return (
            String(minutes).padStart(2, "0") + ":" +
            String(seconds).padStart(2, "0")
        );
    }

    // ======================================
    // GENERATE MISSION PLAN
    // ======================================

    function planMission() {
        if (missionState === "running" || missionState === "paused") return;

        try {
            const planner = window.ARESRoutePlanner;

            if (!planner) {
                throw new Error("Route planning module is not available.");
            }

            if (
                typeof startPoint === "undefined" ||
                !startPoint ||
                typeof endPoint === "undefined" ||
                !endPoint ||
                typeof riskCostData === "undefined" ||
                !riskCostData
            ) {
                throw new Error(
                    "Complete terrain analysis and select both route points first."
                );
            }

            const objective = getObjective();
            const speed = getSpeed();
            const tolerance = getRiskTolerance();

            elements.plan.disabled = true;
            elements.plan.textContent = "GENERATING MISSION PLAN...";

            planner.compare(tolerance);

            const result = planner.getResult(objective);

            if (!result || !result.path || result.path.length < 2) {
                throw new Error("The selected route could not be generated.");
            }

            planner.select(objective);

            activePath = result.path;
            plannedPath = result.path;

            plannedObjective = objective;
            plannedStrategy = objective;
            plannedSpeed = speed;
            plannedRiskTolerance = tolerance;

            roverSpeed = speed;

            const routeData = buildPathSegments(result.path);

            totalDistance = routeData.distance;
            pathSegments = routeData.segments;

            if (totalDistance <= 0) {
                throw new Error("The selected route has no travel distance.");
            }

            const estimatedMilliseconds =
                (totalDistance / roverSpeed) * 1000;

            elements["brief-route"].textContent = TERRAIN_NAMES[objective];
            elements["brief-distance"].textContent =
                `${result.metrics.length.toFixed(1)} px`;
            elements["brief-cost"].textContent =
                result.metrics.traversalCost.toFixed(2);
            elements["brief-duration"].textContent =
                formatTime(estimatedMilliseconds);

            elements["brief-summary"].textContent =
                `${TERRAIN_NAMES[objective]} selected. ` +
                `Rover speed: ${roverSpeed} px/s. ` +
                `Risk tolerance: ${tolerance}/10. ` +
                `Estimated duration is based on simulated image-grid distance.`;

            elements.briefing.classList.add("visible");
            elements.report.classList.remove("visible");

            elements.start.disabled = false;

            setMissionState("idle", "MISSION PLAN READY");
            elements.plan.textContent = "REGENERATE MISSION PLAN →";

        } catch (error) {
            console.error(error);

            plannedPath = null;
            plannedStrategy = null;

            elements.start.disabled = true;
            setMissionState("idle", "MISSION PLAN UNAVAILABLE");
            elements.briefing.classList.remove("visible");

            showError(error.message);

        } finally {
            elements.plan.disabled = false;

            if (elements.plan.textContent === "GENERATING MISSION PLAN...") {
                elements.plan.textContent = "GENERATE MISSION PLAN →";
            }
        }
    }

    // ======================================
    // PREPARE PATH SEGMENTS
    // ======================================

    function buildPathSegments(path) {
        const segments = [];
        let distance = 0;

        for (let i = 1; i < path.length; i++) {
            const previous = path[i - 1];
            const current = path[i];

            const dx = current.x - previous.x;
            const dy = current.y - previous.y;

            const length =
                Math.sqrt(dx * dx + dy * dy) * GRID_SCALE;

            segments.push({
                from: previous,
                to: current,
                startDistance: distance,
                endDistance: distance + length,
                length
            });

            distance += length;
        }

        return { segments, distance };
    }

    // ======================================
    // ROVER POSITION
    // ======================================

    function getRoverPosition(distance) {
        if (!pathSegments.length) return null;

        for (const segment of pathSegments) {
            if (distance <= segment.endDistance) {
                const progress = segment.length === 0
                    ? 0
                    : (distance - segment.startDistance) / segment.length;

                return {
                    x: (
                        segment.from.x +
                        (segment.to.x - segment.from.x) * progress
                    ) * GRID_SCALE + GRID_SCALE / 2,

                    y: (
                        segment.from.y +
                        (segment.to.y - segment.from.y) * progress
                    ) * GRID_SCALE + GRID_SCALE / 2
                };
            }
        }

        const last = activePath[activePath.length - 1];

        return {
            x: last.x * GRID_SCALE + GRID_SCALE / 2,
            y: last.y * GRID_SCALE + GRID_SCALE / 2
        };
    }

    // ======================================
    // TERRAIN CLASSIFICATION
    // ======================================

    function getCurrentTerrain(position) {
        if (!position || !riskCostData) return "--";

        const canvas = document.getElementById("risk-canvas");
        if (!canvas) return "--";

        const x = Math.max(
            0,
            Math.min(canvas.width - 1, Math.floor(position.x))
        );

        const y = Math.max(
            0,
            Math.min(canvas.height - 1, Math.floor(position.y))
        );

        const cost = riskCostData[y * canvas.width + x];

        if (cost <= 1) return "SOIL";
        if (cost <= 2) return "BEDROCK";
        if (cost <= 4) return "SAND";

        return "BIG ROCK";
    }

    // ======================================
    // DRAW ROVER
    // ======================================

    function drawRover(position) {
        if (!position) return;

        const canvas = document.getElementById("risk-canvas");
        const context = canvas?.getContext("2d");

        if (!context) return;

        context.save();

        context.beginPath();
        context.arc(position.x, position.y, 9, 0, Math.PI * 2);
        context.fillStyle = "rgba(241,138,69,0.2)";
        context.fill();

        context.beginPath();
        context.arc(position.x, position.y, 5, 0, Math.PI * 2);
        context.fillStyle = "#ffad70";
        context.fill();

        context.lineWidth = 2;
        context.strokeStyle = "#ffffff";
        context.stroke();

        context.beginPath();
        context.moveTo(position.x, position.y - 7);
        context.lineTo(position.x + 4, position.y - 12);
        context.strokeStyle = "#ffffff";
        context.lineWidth = 1.5;
        context.stroke();

        context.restore();
    }

    // ======================================
    // SYNCHRONIZE 3D SIMULATION
    // ======================================

    function start3DRover() {
        const simulation = window.ARES3DSimulation;

        if (!simulation || typeof simulation.startAutonomousMission !== "function") {
            throw new Error(
                "3D simulation is not ready. Open the 3D simulation before launching."
            );
        }

        simulation.startAutonomousMission({
            path: activePath,
            speed: roverSpeed,
            missionId: activeMissionId
        });

        simulation.setAutonomousProgress(0);
    }

    function update3DRover() {
        const simulation = window.ARES3DSimulation;

        if (!simulation || typeof simulation.setAutonomousProgress !== "function") {
            return;
        }

        const progress = totalDistance > 0
            ? Math.min(1, travelledDistance / totalDistance)
            : 0;

        simulation.setAutonomousProgress(progress);
    }

    function pause3DRover() {
        window.ARES3DSimulation?.pauseAutonomousMission?.();
    }

    function resume3DRover() {
        window.ARES3DSimulation?.resumeAutonomousMission?.();
    }

    function finish3DRover() {
        window.ARES3DSimulation?.finishAutonomousMission?.();
    }

    function stop3DRover() {
        window.ARES3DSimulation?.stopAutonomousMission?.();
    }

    // ======================================
    // TELEMETRY
    // ======================================

    function updateTelemetry() {
        const remaining = Math.max(0, totalDistance - travelledDistance);

        const progress = totalDistance > 0
            ? Math.min(100, (travelledDistance / totalDistance) * 100)
            : 0;

        const position = getRoverPosition(travelledDistance);

        elements["progress-text"].textContent =
            `${progress.toFixed(1)}%`;

        elements["progress-fill"].style.width =
            `${progress}%`;

        elements.travelled.textContent =
            travelledDistance.toFixed(1);

        elements.remaining.textContent =
            remaining.toFixed(1);

        elements.time.textContent =
            formatTime(elapsedTime);

        elements.terrain.textContent =
            getCurrentTerrain(position);

        if (typeof drawRouteVisualization === "function") {
            drawRouteVisualization();
        }

        drawRover(position);
        update3DRover();
    }

    // ======================================
    // MISSION STATE
    // ======================================

    function setMissionState(state, text) {
        missionState = state;

        elements.status.dataset.state = state;
        elements["status-text"].textContent = text;

        elements.start.disabled =
            state === "running" ||
            state === "paused" ||
            !plannedPath ||
            !isConfigurationUnchanged();

        elements.pause.disabled = state !== "running";
        elements.resume.disabled = state !== "paused";

        elements.abort.disabled =
            state !== "running" &&
            state !== "paused";

        const locked = state === "running" || state === "paused";

        elements.plan.disabled = locked;
        elements.speed.disabled = locked;
        elements.risk.disabled = locked;

        elements.objectiveInputs.forEach(input => {
            input.disabled = locked;
        });

        // Keep the Mission Planner's lifecycle chip in sync with the real rover.
        const missionPlanner = window.ARESMissionPlanner;

        if (missionPlanner && typeof missionPlanner.notifyMissionState === "function") {
            try {
                missionPlanner.notifyMissionState(state, text);
            } catch (error) {
                console.error("ARES: planner state sync failed:", error);
            }
        }
    }

    // ======================================
    // LAUNCH MISSION
    // ======================================

    async function startMission() {
        if (databaseRequestBusy) return;

        try {
            if (!plannedPath || !isConfigurationUnchanged()) {
                throw new Error("Generate a new mission plan before launching.");
            }

            if (
                typeof calculatedPath === "undefined" ||
                calculatedPath !== plannedPath
            ) {
                throw new Error(
                    "The selected route has changed. Generate the mission plan again."
                );
            }

            const simulation = window.ARES3DSimulation;

            if (
                !simulation ||
                typeof simulation.startAutonomousMission !== "function"
            ) {
                throw new Error(
                    "3D simulation is not ready. Make sure simulation.js is loaded."
                );
            }

            activePath = plannedPath;

            const routeData = buildPathSegments(activePath);

            pathSegments = routeData.segments;
            totalDistance = routeData.distance;

            if (totalDistance <= 0) {
                throw new Error("The selected route has no travel distance.");
            }

            roverSpeed = plannedSpeed;

            travelledDistance = 0;
            elapsedTime = 0;
            lastFrameTime = 0;
            activeMissionId = null;

            databaseRequestBusy = true;
            elements.start.disabled = true;
            elements.start.textContent = "CREATING DATABASE MISSION...";

            // Create the database mission before moving the rover.
            const databaseMission = await createDatabaseMission();

            if (!databaseMission.success || !databaseMission.mission_id) {
                throw new Error("The database did not return a mission ID.");
            }

            activeMissionId = databaseMission.mission_id;

            // Start the 3D rover only after the database mission exists.
            start3DRover();

            elements.report.classList.remove("visible");

            setMissionState("running", "ROVER EN ROUTE");
            updateTelemetry();

            elements.start.textContent = "LAUNCH MISSION →";

            animationFrame = requestAnimationFrame(runMission);

        } catch (error) {
            console.error(error);

            if (activeMissionId) {
                await updateDatabaseMission("aborted");
            }

            activeMissionId = null;
            stop3DRover();

            setMissionState("idle", "MISSION LAUNCH FAILED");
            showError(error.message);

        } finally {
            databaseRequestBusy = false;
            elements.start.textContent = "LAUNCH MISSION →";
        }
    }

    // ======================================
    // LAUNCH FROM MISSION PLANNER (A* ROUTE)
    // ======================================

    // Hands the exact A* waypoint list produced by the Mission Planner to the
    // autonomous rover. The route is never recalculated here - the rover follows
    // the same waypoints that were drawn on the planning map.
    async function launchFromPlanner(options = {}) {
        if (databaseRequestBusy) return;

        if (missionState === "running" || missionState === "paused") return;

        const path = options ? options.path : null;

        if (!Array.isArray(path) || path.length < 2) {
            showError("The planned route is empty. Generate a route before launching.");
            return;
        }

        const profile = (options && options.profile) || {};
        const stats = (options && options.stats) || null;

        try {
            // Freeze the exact waypoints the rover must follow.
            activePath = path;
            plannedPath = path;

            // Mirror the route into the shared 2D navigation path so the existing
            // canvases show the same route (still no recomputation).
            try {
                calculatedPath = path;
            } catch (error) {
                console.error("ARES: could not sync the 2D route path:", error);
            }

            plannedObjective =
                profile.objective || (options && options.tolerance) || "balanced";
            plannedStrategy = plannedObjective;

            if (Number.isFinite(options && options.riskTolerance)) {
                plannedRiskTolerance = options.riskTolerance;
            } else if (Number.isFinite(profile.toleranceValue)) {
                plannedRiskTolerance = profile.toleranceValue;
            } else {
                plannedRiskTolerance = 5;
            }

            plannedSpeed =
                Number.isFinite(options && options.speed) && options.speed > 0
                    ? options.speed
                    : DEFAULT_SPEED;

            plannedRouteSummary = stats ? {
                distance_px: stats.distancePx,
                distance_world: stats.distanceWorld,
                waypoints: stats.waypoints,
                avg_risk: stats.avgRisk,
                max_risk: stats.maxRisk,
                elevation_gain: stats.elevationGain,
                exec_ms: stats.execMs,
                expanded_nodes: stats.expandedNodes,
                search_cost: stats.searchCost,
                terrain_distribution: stats.terrainDistribution
            } : null;

            plannedStart = (options && options.start) || null;
            plannedGoal = (options && options.goal) || null;

            const routeData = buildPathSegments(activePath);

            pathSegments = routeData.segments;
            totalDistance = routeData.distance;

            if (totalDistance <= 0) {
                throw new Error("The planned route has no travel distance.");
            }

            roverSpeed = plannedSpeed;
            travelledDistance = 0;
            elapsedTime = 0;
            lastFrameTime = 0;
            activeMissionId = null;

            databaseRequestBusy = true;
            elements.start.disabled = true;

            // Create the database mission before moving the rover.
            const databaseMission = await createDatabaseMission();

            if (!databaseMission.success || !databaseMission.mission_id) {
                throw new Error("The database did not return a mission ID.");
            }

            activeMissionId = databaseMission.mission_id;

            renderPlannerBriefing(stats, profile);

            // Start the 3D rover only after the database mission exists.
            start3DRover();

            elements.report.classList.remove("visible");

            setMissionState("running", "ROVER EN ROUTE");
            updateTelemetry();

            animationFrame = requestAnimationFrame(runMission);

        } catch (error) {
            console.error(error);

            if (activeMissionId) {
                await updateDatabaseMission("aborted");
            }

            activeMissionId = null;
            stop3DRover();

            setMissionState("idle", "MISSION LAUNCH FAILED");
            showError(error.message);

        } finally {
            databaseRequestBusy = false;
        }
    }

    function renderPlannerBriefing(stats, profile) {
        if (!elements.briefing) return;

        const label = (profile && profile.label) || plannedObjective || "PLANNED ROUTE";

        if (elements["brief-route"]) {
            elements["brief-route"].textContent = label;
        }

        if (elements["brief-distance"]) {
            elements["brief-distance"].textContent =
                stats && Number.isFinite(stats.distancePx)
                    ? `${stats.distancePx.toFixed(1)} px`
                    : `${totalDistance.toFixed(1)} px`;
        }

        if (elements["brief-cost"]) {
            elements["brief-cost"].textContent =
                stats && Number.isFinite(stats.searchCost)
                    ? stats.searchCost.toFixed(2)
                    : "--";
        }

        const estimatedMilliseconds =
            roverSpeed > 0 ? (totalDistance / roverSpeed) * 1000 : NaN;

        if (elements["brief-duration"]) {
            elements["brief-duration"].textContent = formatTime(estimatedMilliseconds);
        }

        if (elements["brief-summary"]) {
            elements["brief-summary"].textContent =
                `A* route with ${activePath.length} waypoints accepted from the Mission Planner. ` +
                `Rover speed: ${roverSpeed} px/s. Risk tolerance: ${plannedRiskTolerance}/10. ` +
                `Distance and duration are based on the simulated navigation grid.`;
        }

        elements.briefing.classList.add("visible");
    }

    // ======================================
    // ANIMATION LOOP
    // ======================================

    function runMission(timestamp) {
        if (missionState !== "running") return;

        if (calculatedPath !== activePath) {
            abortMission();

            elements["status-text"].textContent =
                "ROUTE CHANGED — MISSION ABORTED";

            return;
        }

        if (lastFrameTime === 0) {
            lastFrameTime = timestamp;
        }

        const delta = Math.min(
            (timestamp - lastFrameTime) / 1000,
            0.1
        );

        lastFrameTime = timestamp;
        elapsedTime += delta * 1000;

        travelledDistance = Math.min(
            totalDistance,
            travelledDistance + roverSpeed * delta
        );

        updateTelemetry();

        if (travelledDistance >= totalDistance) {
            completeMission();
            return;
        }

        animationFrame = requestAnimationFrame(runMission);
    }

    // ======================================
    // PAUSE
    // ======================================

    async function pauseMission() {
        if (missionState !== "running") return;

        if (animationFrame !== null) {
            cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }

        lastFrameTime = 0;

        pause3DRover();

        setMissionState("paused", "MISSION PAUSED");
        updateTelemetry();

        await updateDatabaseMission("paused");
    }

    // ======================================
    // RESUME
    // ======================================

    async function resumeMission() {
        if (missionState !== "paused") return;

        resume3DRover();

        lastFrameTime = 0;

        setMissionState("running", "ROVER EN ROUTE");

        await updateDatabaseMission("running");

        animationFrame = requestAnimationFrame(runMission);
    }

    // ======================================
    // COMPLETE
    // ======================================

    async function completeMission() {
        travelledDistance = totalDistance;

        if (animationFrame !== null) {
            cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }

        updateTelemetry();
        finish3DRover();

        setMissionState("completed", "MISSION COMPLETED");

        await updateDatabaseMission("completed");

        showMissionReport("COMPLETED");
    }

    // ======================================
    // ABORT
    // ======================================

    async function abortMission() {
        if (missionState !== "running" && missionState !== "paused") return;

        if (animationFrame !== null) {
            cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }

        lastFrameTime = 0;

        stop3DRover();

        setMissionState("aborted", "MISSION ABORTED");

        if (typeof drawRouteVisualization === "function") {
            drawRouteVisualization();
        }

        await updateDatabaseMission("aborted");

        showMissionReport("ABORTED");
    }

    // ======================================
    // MISSION REPORT
    // ======================================

    function showMissionReport(status) {
        const progress = totalDistance > 0
            ? (travelledDistance / totalDistance) * 100
            : 0;

        const costElement =
            document.getElementById("path-cost-display");

        const routeCost = costElement
            ? costElement.textContent
            : "--";

        elements["report-status"].textContent =
            `STATUS: ${status} · ${progress.toFixed(1)}% completed`;

        // Route identity: mission id, start/destination grid coordinates.
        if (elements["report-route"]) {
            elements["report-route"].textContent =
                `Mission ID: ${activeMissionId || "Unavailable"} · ` +
                `Start ${describeCoordinate(plannedStart)} → ` +
                `Destination ${describeCoordinate(plannedGoal)}`;
        }

        const plannedDistance = plannedRouteSummary && Number.isFinite(plannedRouteSummary.distance_px)
            ? plannedRouteSummary.distance_px
            : totalDistance;

        elements["report-distance"].textContent =
            `Planned distance: ${plannedDistance.toFixed(1)} px · ` +
            `actual distance travelled: ${travelledDistance.toFixed(1)} px ` +
            `(${progress.toFixed(1)}% of route)`;

        if (plannedRouteSummary && Number.isFinite(plannedRouteSummary.search_cost)) {
            elements["report-cost"].textContent =
                `A* search cost: ${plannedRouteSummary.search_cost.toFixed(2)} · ` +
                `waypoints: ${plannedRouteSummary.waypoints} · ` +
                `expanded nodes: ${plannedRouteSummary.expanded_nodes} · ` +
                `search time: ${plannedRouteSummary.exec_ms.toFixed(1)} ms`;
        } else {
            elements["report-cost"].textContent =
                `Selected route traversal cost: ${routeCost}`;
        }

        const estimatedDuration = plannedSpeed > 0
            ? (totalDistance / plannedSpeed) * 1000
            : NaN;

        elements["report-time"].textContent =
            `Estimated duration: ${formatTime(estimatedDuration)} · ` +
            `actual elapsed: ${formatTime(elapsedTime)}`;

        // Terrain distribution + risk statistics along the planned route.
        if (elements["report-terrain"]) {
            if (plannedRouteSummary) {
                const distribution =
                    Array.isArray(plannedRouteSummary.terrain_distribution)
                        ? plannedRouteSummary.terrain_distribution
                            .map(entry => `${entry.label} ${entry.percent.toFixed(1)}%`)
                            .join(" · ")
                        : "--";

                elements["report-terrain"].textContent =
                    `Route terrain: ${distribution} · ` +
                    `risk avg ${Number(plannedRouteSummary.avg_risk).toFixed(2)} / ` +
                    `max ${Number(plannedRouteSummary.max_risk).toFixed(2)} ` +
                    `(1-10) · elevation gain ${Number(plannedRouteSummary.elevation_gain).toFixed(2)} m`;
            } else {
                elements["report-terrain"].textContent = "";
            }
        }

        // Camera frames captured in this session; the database count is
        // confirmed asynchronously from the mission record.
        if (elements["report-frames"]) {
            elements["report-frames"].textContent = describeRecordedFrames();
        }

        elements["report-settings"].textContent =
            `Objective: ${TERRAIN_NAMES[plannedObjective] || plannedObjective || "--"} · ` +
            `Rover speed: ${plannedSpeed} px/s · ` +
            `Risk tolerance: ${plannedRiskTolerance}/10 · ` +
            `Database ID: ${activeMissionId || "Unavailable"}`;

        elements.report.classList.add("visible");

        confirmRecordedFrames();
    }

    function describeCoordinate(point) {
        if (
            !point ||
            !Number.isFinite(Number(point.x)) ||
            !Number.isFinite(Number(point.y))
        ) {
            return "--";
        }

        return `(${Number(point.x)}, ${Number(point.y)})`;
    }

    function describeRecordedFrames() {
        const simulation = window.ARES3DSimulation;

        const state =
            simulation && typeof simulation.getState === "function"
                ? simulation.getState()
                : null;

        const captured =
            state && Number.isFinite(state.framesCaptured) ? state.framesCaptured : 0;

        const processed =
            state && Number.isFinite(state.framesProcessed) ? state.framesProcessed : 0;

        return `Camera frames: ${processed} segmented / ${captured} captured ` +
            `(this session) · mission ${activeMissionId || "Unavailable"}`;
    }

    // Confirms the frame count actually stored in SQLite for this mission.
    async function confirmRecordedFrames() {
        if (!activeMissionId || !elements["report-frames"]) return;

        try {
            const mission = await apiRequest(
                `/api/missions/${encodeURIComponent(activeMissionId)}`
            );

            const recorded = Number(mission && mission.recorded_frames);

            if (Number.isFinite(recorded)) {
                elements["report-frames"].textContent =
                    `Camera frames recorded in database: ${recorded} · ` +
                    `mission status: ${mission.status || "--"} · ` +
                    `mission ${activeMissionId}`;
            }
        } catch (error) {
            console.error("ARES: could not read the recorded frame count:", error);
        }
    }

    // ======================================
    // ERROR DISPLAY
    // ======================================

    function showError(message) {
        elements.report.classList.add("visible");

        elements["report-status"].textContent =
            `MISSION ERROR: ${message}`;

        ["report-route", "report-distance", "report-cost", "report-time",
            "report-terrain", "report-frames", "report-settings"].forEach(name => {
            if (elements[name]) elements[name].textContent = "";
        });
    }

    // ======================================
    // RESET MISSION
    // ======================================

    async function resetMission() {
        if (missionState === "running" || missionState === "paused") {
            await abortMission();
        }

        if (animationFrame !== null) {
            cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }

        stop3DRover();

        activePath = null;
        plannedPath = null;
        pathSegments = [];

        totalDistance = 0;
        travelledDistance = 0;
        elapsedTime = 0;
        lastFrameTime = 0;

        plannedObjective = null;
        plannedStrategy = null;
        plannedSpeed = null;
        plannedRiskTolerance = null;
        plannedRouteSummary = null;
        plannedStart = null;
        plannedGoal = null;

        activeMissionId = null;

        setMissionState("idle", "MISSION STANDBY");

        elements["progress-text"].textContent = "0%";
        elements["progress-fill"].style.width = "0%";

        elements.travelled.textContent = "0.0";
        elements.remaining.textContent = "--";
        elements.time.textContent = "00:00";
        elements.terrain.textContent = "--";

        elements.briefing.classList.remove("visible");
        elements.report.classList.remove("visible");

        elements.plan.disabled = false;
        elements.plan.textContent = "GENERATE MISSION PLAN →";

        if (
            typeof riskBaseImageData !== "undefined" &&
            riskBaseImageData &&
            typeof drawRouteVisualization === "function"
        ) {
            drawRouteVisualization();
        }
    }

    // ======================================
    // INITIALIZE
    // ======================================

    createPanel();

    // Public interface used by the Mission Planner to launch a planned A* route.
    window.ARESMissionMode = {
        launchFromPlanner,
        reset: resetMission,
        getState: () => ({
            missionState,
            missionId: activeMissionId,
            totalDistance,
            travelledDistance,
            elapsedTime,
            routeSummary: plannedRouteSummary
        })
    };

})();
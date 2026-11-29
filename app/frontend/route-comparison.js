
(() => {
    "use strict";

    const GRID_SCALE_LOCAL = 4;

    const routeStrategies = [
        {
            id: "shortest",
            name: "Shortest Route",
            description: "Prioritizes minimum distance.",
            color: "#43bd78"
        },
        {
            id: "safest",
            name: "Safest Route",
            description: "Strongly avoids high-cost terrain.",
            color: "#6b9ee8"
        },
        {
            id: "balanced",
            name: "Balanced Route",
            description: "Balances distance and terrain difficulty.",
            color: "#ed8545"
        }
    ];

    const routeResults = {};
    let panel = null;

    // ======================================
    // STYLES AND PANEL
    // ======================================

    function createPanel() {
        if (document.getElementById("ares-route-comparison")) return;

        const style = document.createElement("style");

        style.textContent = `
            .route-comparison-panel {
                margin-top: 24px;
                padding: 25px;
                border: 1px solid rgba(255,235,220,0.18);
                border-radius: 12px;
                background:
                    linear-gradient(135deg,rgba(255,255,255,0.08),rgba(255,255,255,0.02)),
                    rgba(12,14,18,0.48);
                backdrop-filter: blur(22px);
                -webkit-backdrop-filter: blur(22px);
            }

            .route-comparison-heading {
                display: flex;
                justify-content: space-between;
                align-items: center;
                gap: 15px;
                margin-bottom: 8px;
            }

            .route-comparison-heading h3 {
                margin: 0;
                color: #f2eee9;
                font-size: 18px;
                font-weight: 600;
            }

            .route-comparison-heading span {
                color: #ed8545;
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 1.3px;
            }

            .route-comparison-description {
                margin: 0 0 22px;
                color: #aaa39d;
                font-size: 12px;
                line-height: 1.7;
            }

            .route-comparison-grid {
                display: grid;
                grid-template-columns: repeat(3,minmax(0,1fr));
                gap: 14px;
            }

            .route-comparison-card {
                padding: 18px;
                border: 1px solid rgba(255,255,255,0.12);
                border-radius: 9px;
                background: rgba(255,255,255,0.035);
                transition: border-color 0.2s,background 0.2s,transform 0.2s;
            }

            .route-comparison-card.selected {
                border-color: var(--route-color);
                background: rgba(255,255,255,0.075);
            }

            .route-comparison-card:hover {
                transform: translateY(-2px);
            }

            .route-card-top {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                margin-bottom: 9px;
            }

            .route-card-top h4 {
                margin: 0;
                color: #f2eee9;
                font-size: 14px;
            }

            .route-card-tag {
                color: var(--route-color);
                font-size: 9px;
                font-weight: 700;
                letter-spacing: 1px;
            }

            .route-card-description {
                min-height: 34px;
                margin: 0 0 17px;
                color: #aaa39d;
                font-size: 11px;
                line-height: 1.6;
            }

            .route-card-stat {
                display: flex;
                justify-content: space-between;
                gap: 8px;
                padding: 10px 0;
                border-top: 1px solid rgba(255,255,255,0.08);
            }

            .route-card-stat span {
                color: #aaa39d;
                font-size: 10px;
            }

            .route-card-stat strong {
                color: #f2eee9;
                font-size: 12px;
                font-variant-numeric: tabular-nums;
            }

            .route-choice-button {
                width: 100%;
                margin-top: 16px;
                padding: 11px 8px;
                border: 1px solid var(--route-color);
                border-radius: 5px;
                background: transparent;
                color: var(--route-color);
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 0.7px;
                cursor: pointer;
                transition: background 0.2s;
            }

            .route-choice-button:hover:not(:disabled) {
                background: rgba(255,255,255,0.08);
            }

            .route-choice-button:disabled {
                opacity: 0.35;
                cursor: not-allowed;
            }

            .route-comparison-actions {
                display: flex;
                align-items: center;
                justify-content: space-between;
                flex-wrap: wrap;
                gap: 12px;
                margin-top: 20px;
            }

            #compare-routes-btn {
                padding: 13px 20px;
                border: 1px solid rgba(237,133,69,0.6);
                border-radius: 5px;
                background: rgba(237,133,69,0.12);
                color: #ed8545;
                font-size: 11px;
                font-weight: 700;
                letter-spacing: 0.8px;
                cursor: pointer;
            }

            #compare-routes-btn:disabled {
                opacity: 0.4;
                cursor: not-allowed;
            }

            .route-comparison-status {
                color: #aaa39d;
                font-size: 11px;
                line-height: 1.6;
            }

            .route-comparison-note {
                margin: 20px 0 0;
                padding-top: 14px;
                border-top: 1px solid rgba(255,255,255,0.09);
                color: #928b84;
                font-size: 10px;
                line-height: 1.7;
            }

            @media (max-width: 850px) {
                .route-comparison-grid {
                    grid-template-columns: 1fr;
                }

                .route-card-description {
                    min-height: 0;
                }
            }

            @media (max-width: 600px) {
                .route-comparison-panel {
                    padding: 18px;
                }

                .route-comparison-heading {
                    align-items: flex-start;
                    flex-direction: column;
                }

                .route-comparison-actions {
                    align-items: stretch;
                    flex-direction: column;
                }
            }
        `;

        document.head.appendChild(style);

        panel = document.createElement("div");
        panel.id = "ares-route-comparison";
        panel.className = "route-comparison-panel";

        panel.innerHTML = `
            <div class="route-comparison-heading">
                <h3>Multiple route comparison</h3>
                <span>NAVIGATION / 05</span>
            </div>

            <p class="route-comparison-description">
                Compare three navigation strategies between your selected
                starting point and destination.
            </p>

            <div class="route-comparison-grid">
                ${routeStrategies.map(route => `
                    <article
                        class="route-comparison-card"
                        id="route-card-${route.id}"
                        style="--route-color:${route.color}"
                    >
                        <div class="route-card-top">
                            <h4>${route.name}</h4>
                            <span class="route-card-tag">
                                ${route.id.toUpperCase()}
                            </span>
                        </div>

                        <p class="route-card-description">
                            ${route.description}
                        </p>

                        <div class="route-card-stat">
                            <span>Path length</span>
                            <strong id="${route.id}-length">-- px</strong>
                        </div>

                        <div class="route-card-stat">
                            <span>Traversal cost</span>
                            <strong id="${route.id}-cost">--</strong>
                        </div>

                        <div class="route-card-stat">
                            <span>Navigation cells</span>
                            <strong id="${route.id}-cells">--</strong>
                        </div>

                        <button
                            class="route-choice-button"
                            id="choose-${route.id}"
                            data-route="${route.id}"
                            disabled
                        >
                            USE THIS ROUTE
                        </button>
                    </article>
                `).join("")}
            </div>

            <div class="route-comparison-actions">
                <button id="compare-routes-btn" disabled>
                    COMPARE ALL ROUTES →
                </button>

                <span
                    class="route-comparison-status"
                    id="route-comparison-status"
                >
                    Select a start point and destination first.
                </span>
            </div>

            <p class="route-comparison-note">
                Routes are calculated on the 64 × 64 terrain navigation grid.
                The safest strategy penalizes high-cost terrain. The balanced
                strategy adjusts its risk weighting according to the selected
                risk tolerance. These are experimental estimates, not physical
                rover safety guarantees.
            </p>
        `;

        const routeResultsElement = document.querySelector(
            "#navigation .route-results"
        );

        if (!routeResultsElement) {
            console.error("ARES: Could not find the route results section.");
            return;
        }

        routeResultsElement.insertAdjacentElement("afterend", panel);

        document.getElementById("compare-routes-btn")
            .addEventListener("click", () => compareRoutes(5));

        panel.querySelectorAll(".route-choice-button").forEach(button => {
            button.addEventListener("click", () => {
                selectRoute(button.dataset.route);
            });
        });

        const startElement = document.getElementById("start-point");
        const endElement = document.getElementById("end-point");

        const observer = new MutationObserver(updateButtonState);

        if (startElement) {
            observer.observe(startElement, {
                childList: true,
                characterData: true,
                subtree: true
            });
        }

        if (endElement) {
            observer.observe(endElement, {
                childList: true,
                characterData: true,
                subtree: true
            });
        }

        updateButtonState();
    }

    // ======================================
    // BUTTON STATE
    // ======================================

    function updateButtonState() {
        if (!panel) return;

        const valid =
            typeof startPoint !== "undefined" &&
            typeof endPoint !== "undefined" &&
            startPoint !== null &&
            endPoint !== null &&
            typeof riskCostData !== "undefined" &&
            riskCostData !== null;

        const button = document.getElementById("compare-routes-btn");

        if (button) button.disabled = !valid;
    }

    // ======================================
    // MIN HEAP
    // ======================================

    class RouteHeap {
        constructor() {
            this.items = [];
        }

        push(item) {
            this.items.push(item);

            let index = this.items.length - 1;

            while (index > 0) {
                const parent = Math.floor((index - 1) / 2);

                if (this.items[parent].priority <= item.priority) break;

                this.items[index] = this.items[parent];
                index = parent;
            }

            this.items[index] = item;
        }

        pop() {
            if (!this.items.length) return null;

            const minimum = this.items[0];
            const last = this.items.pop();

            if (this.items.length) {
                let index = 0;

                while (true) {
                    const left = index * 2 + 1;
                    const right = left + 1;

                    if (left >= this.items.length) break;

                    let smallest = left;

                    if (
                        right < this.items.length &&
                        this.items[right].priority <
                        this.items[left].priority
                    ) {
                        smallest = right;
                    }

                    if (last.priority <= this.items[smallest].priority) break;

                    this.items[index] = this.items[smallest];
                    index = smallest;
                }

                this.items[index] = last;
            }

            return minimum;
        }

        get size() {
            return this.items.length;
        }
    }

    // ======================================
    // DIJKSTRA ROUTE SEARCH
    // ======================================

    function findRoute(grid, start, goal, strategy, riskTolerance) {
        const size = grid.length;

        const directions = [
            { x: 0, y: -1, distance: 1 },
            { x: 0, y: 1, distance: 1 },
            { x: -1, y: 0, distance: 1 },
            { x: 1, y: 0, distance: 1 },
            { x: -1, y: -1, distance: Math.SQRT2 },
            { x: 1, y: -1, distance: Math.SQRT2 },
            { x: -1, y: 1, distance: Math.SQRT2 },
            { x: 1, y: 1, distance: Math.SQRT2 }
        ];

        const key = (x, y) => y * size + x;

        const distances = new Float64Array(size * size);
        distances.fill(Infinity);

        const previous = new Int32Array(size * size);
        previous.fill(-1);

        const startKey = key(start.x, start.y);
        const goalKey = key(goal.x, goal.y);

        const heap = new RouteHeap();

        distances[startKey] = 0;
        heap.push({ index: startKey, priority: 0 });

        // Conservative tolerance = stronger terrain penalty.
        // Aggressive tolerance = weaker terrain penalty.
        const balancedRiskWeight = (11 - riskTolerance) / 2;

        while (heap.size > 0) {
            const current = heap.pop();
            const currentKey = current.index;

            if (current.priority > distances[currentKey]) continue;

            if (currentKey === goalKey) {
                const path = [];
                let pathKey = goalKey;

                while (pathKey !== -1) {
                    path.push({
                        x: pathKey % size,
                        y: Math.floor(pathKey / size)
                    });

                    pathKey = previous[pathKey];
                }

                path.reverse();

                return {
                    path,
                    optimizationCost: distances[goalKey]
                };
            }

            const currentX = currentKey % size;
            const currentY = Math.floor(currentKey / size);

            for (const direction of directions) {
                const nx = currentX + direction.x;
                const ny = currentY + direction.y;

                if (
                    nx < 0 || nx >= size ||
                    ny < 0 || ny >= size
                ) {
                    continue;
                }

                const nextKey = key(nx, ny);

                const currentTerrain = grid[currentY][currentX];
                const nextTerrain = grid[ny][nx];

                const averageTerrain =
                    (currentTerrain + nextTerrain) / 2;

                let edgeCost;

                if (strategy === "shortest") {
                    edgeCost = direction.distance;
                } else if (strategy === "safest") {
                    edgeCost =
                        direction.distance *
                        averageTerrain *
                        averageTerrain;
                } else {
                    const normalizedRisk =
                        (averageTerrain - 1) / 9;

                    edgeCost =
                        direction.distance *
                        (1 + balancedRiskWeight * normalizedRisk);
                }

                const tentativeCost =
                    distances[currentKey] + edgeCost;

                if (tentativeCost < distances[nextKey]) {
                    distances[nextKey] = tentativeCost;
                    previous[nextKey] = currentKey;

                    heap.push({
                        index: nextKey,
                        priority: tentativeCost
                    });
                }
            }
        }

        return null;
    }

    // ======================================
    // ROUTE METRICS
    // ======================================

    function calculateMetrics(path, grid) {
        let length = 0;
        let traversalCost = 0;

        for (let i = 1; i < path.length; i++) {
            const point = path[i];
            const previous = path[i - 1];

            const dx = point.x - previous.x;
            const dy = point.y - previous.y;

            const distance = Math.sqrt(dx * dx + dy * dy);

            length += distance * GRID_SCALE_LOCAL;

            const averageTerrain = (
                grid[previous.y][previous.x] +
                grid[point.y][point.x]
            ) / 2;

            traversalCost += distance * averageTerrain;
        }

        return {
            length,
            traversalCost,
            cells: path.length
        };
    }

    // ======================================
    // COMPARE ROUTES
    // ======================================

    function compareRoutes(riskTolerance = 5) {
        if (
            typeof startPoint === "undefined" ||
            typeof endPoint === "undefined" ||
            !startPoint ||
            !endPoint ||
            typeof riskCostData === "undefined" ||
            !riskCostData
        ) {
            throw new Error("Select both route points and generate the risk map first.");
        }

        const start = {
            x: Math.floor(startPoint.x / GRID_SCALE_LOCAL),
            y: Math.floor(startPoint.y / GRID_SCALE_LOCAL)
        };

        const goal = {
            x: Math.floor(endPoint.x / GRID_SCALE_LOCAL),
            y: Math.floor(endPoint.y / GRID_SCALE_LOCAL)
        };

        if (start.x === goal.x && start.y === goal.y) {
            throw new Error("Choose two different navigation grid locations.");
        }

        const grid = buildNavigationGrid();

        if (!Array.isArray(grid) || !grid.length) {
            throw new Error("Navigation grid is unavailable.");
        }

        Object.keys(routeResults).forEach(key => delete routeResults[key]);

        for (const strategy of routeStrategies) {
            const result = findRoute(
                grid,
                start,
                goal,
                strategy.id,
                riskTolerance
            );

            if (!result) {
                throw new Error(
                    `Could not calculate the ${strategy.name.toLowerCase()}.`
                );
            }

            routeResults[strategy.id] = {
                ...result,
                metrics: calculateMetrics(result.path, grid)
            };
        }

        renderResults();

        setStatus("All three routes calculated. Select a route to display it.");

        return routeResults;
    }

    // ======================================
    // DISPLAY RESULTS
    // ======================================

    function renderResults() {
        routeStrategies.forEach(strategy => {
            const result = routeResults[strategy.id];

            if (!result) return;

            const metrics = result.metrics;

            document.getElementById(
                `${strategy.id}-length`
            ).textContent = `${metrics.length.toFixed(1)} px`;

            document.getElementById(
                `${strategy.id}-cost`
            ).textContent = metrics.traversalCost.toFixed(2);

            document.getElementById(
                `${strategy.id}-cells`
            ).textContent = metrics.cells;

            document.getElementById(
                `choose-${strategy.id}`
            ).disabled = false;
        });
    }

    // ======================================
    // SELECT ROUTE
    // ======================================

    function selectRoute(strategy) {
        const result = routeResults[strategy];

        if (!result || !result.path) {
            throw new Error("The requested route has not been calculated.");
        }

        calculatedPath = result.path;

        const metrics = result.metrics;

        updatePathResults(
            metrics.traversalCost,
            metrics.length
        );

        const selectedStrategy = routeStrategies.find(
            item => item.id === strategy
        );

        document.getElementById("route-status").textContent =
            `${selectedStrategy.name.toUpperCase()} SELECTED`;

        document.getElementById("route-message").textContent =
            `${selectedStrategy.name} selected. ` +
            `Path length: ${metrics.length.toFixed(1)} px. ` +
            `Traversal cost: ${metrics.traversalCost.toFixed(2)}. ` +
            "This is an experimental navigation simulation.";

        drawRouteVisualization();

        routeStrategies.forEach(item => {
            document.getElementById(
                `route-card-${item.id}`
            ).classList.toggle("selected", item.id === strategy);

            document.getElementById(
                `choose-${item.id}`
            ).textContent = item.id === strategy
                ? "SELECTED ✓"
                : "USE THIS ROUTE";
        });

        setStatus(`${selectedStrategy.name} is now displayed on the risk map.`);

        return result;
    }

    // ======================================
    // STATUS
    // ======================================

    function setStatus(message) {
        const status = document.getElementById(
            "route-comparison-status"
        );

        if (status) status.textContent = message;
    }

    // ======================================
    // RESET
    // ======================================

    function resetComparison() {
        Object.keys(routeResults).forEach(key => delete routeResults[key]);

        if (!panel) return;

        routeStrategies.forEach(strategy => {
            document.getElementById(
                `${strategy.id}-length`
            ).textContent = "-- px";

            document.getElementById(
                `${strategy.id}-cost`
            ).textContent = "--";

            document.getElementById(
                `${strategy.id}-cells`
            ).textContent = "--";

            document.getElementById(
                `choose-${strategy.id}`
            ).disabled = true;

            document.getElementById(
                `choose-${strategy.id}`
            ).textContent = "USE THIS ROUTE";

            document.getElementById(
                `route-card-${strategy.id}`
            ).classList.remove("selected");
        });

        document.getElementById("compare-routes-btn").disabled = true;

        setStatus("Select a start point and destination first.");
    }

    // ======================================
    // PUBLIC MISSION PLANNER INTERFACE
    // ======================================

    window.ARESRoutePlanner = {
        compare: compareRoutes,
        select: selectRoute,

        getResult(strategy) {
            return routeResults[strategy] || null;
        },

        reset: resetComparison
    };

    // ======================================
    // INITIALIZE
    // ======================================

    createPanel();

    const imageInput = document.getElementById("image-input");
    const resetButton = document.getElementById("reset-route-btn");

    if (imageInput) {
        imageInput.addEventListener("change", resetComparison);
    }

    if (resetButton) {
        resetButton.addEventListener("click", resetComparison);
    }

})();

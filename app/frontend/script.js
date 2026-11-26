
const API_URL = "http://127.0.0.1:8000/api/segment";

const input = document.getElementById("image-input");
const analyzeBtn = document.getElementById("analyze-btn");
const message = document.getElementById("message");

const riskCanvas = document.getElementById("risk-canvas");
const riskContext = riskCanvas.getContext("2d", {
    willReadFrequently: true
});

const pathCostElement = document.getElementById("path-cost");
const pathLengthElement = document.getElementById("path-length");

const pathCostDisplay = document.getElementById("path-cost-display");
const pathLengthDisplay = document.getElementById("path-length-display");

const classifiedCountElement =
    document.getElementById("classified-count");

const terrainRiskElement =
    document.querySelector(".summary-risk");

let selectedFile = null;
let riskCostData = null;
let riskBaseImageData = null;

let startPoint = null;
let endPoint = null;
let calculatedPath = null;

const GRID_SIZE = 64;
const GRID_SCALE = 4;

const terrainColors = {
    soil: [200, 135, 74],
    bedrock: [107, 107, 138],
    sand: [242, 209, 107],
    "big rock": [176, 58, 46]
};

const terrainCosts = {
    soil: 1,
    bedrock: 2,
    sand: 4,
    "big rock": 10
};

const displayColors = {
    soil: "#c8874a",
    bedrock: "#6b6b8a",
    sand: "#f2d16b",
    "big rock": "#b03a2e"
};

const riskColors = {
    low: [67, 189, 120],
    medium: [230, 189, 72],
    high: [228, 93, 80]
};


// --------------------------------------
// GLASS UI ENHANCEMENTS
// --------------------------------------

function applyGlassEnhancements() {
    const style = document.createElement("style");

    style.id = "ares-glass-enhancements";

    style.textContent = `
        .glass-panel {
            background:
                linear-gradient(
                    135deg,
                    rgba(255, 255, 255, 0.105),
                    rgba(255, 255, 255, 0.025) 45%,
                    rgba(255, 255, 255, 0.045)
                ),
                rgba(12, 14, 18, 0.38) !important;

            border: 1px solid rgba(255, 235, 220, 0.19) !important;

            box-shadow:
                0 12px 40px rgba(0, 0, 0, 0.24),
                inset 0 1px 0 rgba(255, 255, 255, 0.12),
                inset 0 -1px 0 rgba(255, 255, 255, 0.025) !important;

            backdrop-filter: blur(26px) saturate(145%) !important;
            -webkit-backdrop-filter: blur(26px) saturate(145%) !important;

            transition:
                border-color 0.25s ease,
                background 0.25s ease,
                box-shadow 0.25s ease;
        }

        .glass-panel:hover {
            border-color: rgba(255, 190, 145, 0.29) !important;

            box-shadow:
                0 16px 42px rgba(0, 0, 0, 0.28),
                inset 0 1px 0 rgba(255, 255, 255, 0.15) !important;
        }

        .mission-summary {
            background: rgba(10, 12, 15, 0.48) !important;
            border-color: rgba(255, 190, 145, 0.25) !important;
            backdrop-filter: blur(28px) saturate(150%) !important;
            -webkit-backdrop-filter: blur(28px) saturate(150%) !important;
        }

        .navigation-banner {
            background:
                linear-gradient(
                    110deg,
                    rgba(241, 138, 69, 0.13),
                    rgba(255, 255, 255, 0.025) 70%
                ),
                rgba(12, 14, 18, 0.42) !important;
        }

        .preview-frame {
            background: rgba(5, 7, 10, 0.35) !important;
            border-color: rgba(255, 255, 255, 0.18) !important;
        }

        .preview-frame img {
            cursor: zoom-in;
            transition: filter 0.25s ease, transform 0.25s ease;
        }

        .preview-frame img:hover {
            filter: brightness(1.08);
        }

        .preview-frame img:not([hidden]) {
            cursor: zoom-in;
        }

        .preview-meta {
            background: rgba(8, 9, 11, 0.58) !important;
            backdrop-filter: blur(15px) !important;
            -webkit-backdrop-filter: blur(15px) !important;
        }

        .risk-image-container,
        .selection-card,
        .route-result-card {
            background: rgba(12, 14, 18, 0.38);
            backdrop-filter: blur(20px);
            -webkit-backdrop-filter: blur(20px);
        }

        .ares-image-viewer {
            position: fixed;
            z-index: 99999;
            inset: 0;

            display: flex;
            align-items: center;
            justify-content: center;

            padding: 55px 5vw;

            background: rgba(3, 4, 6, 0.88);

            backdrop-filter: blur(22px) saturate(120%);
            -webkit-backdrop-filter: blur(22px) saturate(120%);

            opacity: 0;
            visibility: hidden;
            pointer-events: none;

            transition:
                opacity 0.25s ease,
                visibility 0.25s ease;
        }

        .ares-image-viewer.active {
            opacity: 1;
            visibility: visible;
            pointer-events: auto;
        }

        .ares-viewer-content {
            position: relative;

            width: min(1100px, 100%);
            height: min(85vh, 850px);

            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;

            transform: scale(0.96);
            transition: transform 0.3s ease;
        }

        .ares-image-viewer.active .ares-viewer-content {
            transform: scale(1);
        }

        .ares-viewer-image {
            display: block;

            max-width: 100%;
            max-height: calc(100% - 45px);

            width: auto;
            height: auto;

            object-fit: contain;

            border: 1px solid rgba(255, 220, 195, 0.2);
            border-radius: 8px;

            box-shadow:
                0 25px 90px rgba(0, 0, 0, 0.65),
                0 0 35px rgba(241, 138, 69, 0.08);
        }

        .ares-viewer-title {
            width: 100%;
            margin-top: 17px;

            color: rgba(255, 235, 220, 0.72);

            font-family: "DM Sans", sans-serif;
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 1.5px;
            text-align: center;
        }

        .ares-viewer-close {
            position: absolute;
            top: -42px;
            right: 0;

            width: 38px;
            height: 38px;

            display: grid;
            place-items: center;

            color: #fff;
            background: rgba(255, 255, 255, 0.08);

            border: 1px solid rgba(255, 255, 255, 0.2);
            border-radius: 50%;

            font-size: 23px;
            line-height: 1;

            cursor: pointer;

            transition:
                background 0.2s ease,
                border-color 0.2s ease,
                transform 0.2s ease;
        }

        .ares-viewer-close:hover {
            background: rgba(241, 138, 69, 0.25);
            border-color: rgba(241, 138, 69, 0.7);
            transform: rotate(90deg);
        }

        body.ares-viewer-open {
            overflow: hidden;
        }

        @media (max-width: 600px) {
            .ares-image-viewer {
                padding: 55px 15px 25px;
            }

            .ares-viewer-content {
                height: 85vh;
            }

            .ares-viewer-close {
                top: -43px;
                right: 2px;
            }

            .ares-viewer-title {
                font-size: 9px;
            }
        }

        @media (prefers-reduced-motion: reduce) {
            .ares-image-viewer,
            .ares-viewer-content,
            .ares-viewer-close {
                transition: none !important;
            }
        }
    `;

    document.head.appendChild(style);
}


// --------------------------------------
// FULLSCREEN IMAGE VIEWER
// --------------------------------------

function createFullscreenViewer() {
    const viewer = document.createElement("div");

    viewer.className = "ares-image-viewer";
    viewer.setAttribute("role", "dialog");
    viewer.setAttribute("aria-modal", "true");
    viewer.setAttribute("aria-label", "Fullscreen image preview");

    viewer.innerHTML = `
        <div class="ares-viewer-content">
            <button
                type="button"
                class="ares-viewer-close"
                aria-label="Close fullscreen preview"
            >×</button>

            <img class="ares-viewer-image" alt="Fullscreen terrain preview">

            <p class="ares-viewer-title"></p>
        </div>
    `;

    document.body.appendChild(viewer);

    const viewerImage = viewer.querySelector(".ares-viewer-image");
    const viewerTitle = viewer.querySelector(".ares-viewer-title");
    const closeButton = viewer.querySelector(".ares-viewer-close");

    let previousFocus = null;

    function closeViewer() {
        viewer.classList.remove("active");
        document.body.classList.remove("ares-viewer-open");

        viewerImage.removeAttribute("src");

        if (previousFocus && document.contains(previousFocus)) {
            previousFocus.focus();
        }
    }

    function openViewer(image, title) {
        if (!image || image.hidden || !image.src) return;

        previousFocus = document.activeElement;

        viewerImage.src = image.src;
        viewerImage.alt = image.alt || title;
        viewerTitle.textContent = title;

        viewer.classList.add("active");
        document.body.classList.add("ares-viewer-open");

        closeButton.focus();
    }

    closeButton.addEventListener("click", closeViewer);

    viewer.addEventListener("click", (event) => {
        if (event.target === viewer) {
            closeViewer();
        }
    });

    document.addEventListener("keydown", (event) => {
        if (
            event.key === "Escape" &&
            viewer.classList.contains("active")
        ) {
            closeViewer();
        }
    });

    document.querySelectorAll(
        "#original-image, #overlay-image"
    ).forEach((image) => {
        image.addEventListener("click", () => {
            const title = image.id === "original-image"
                ? "INPUT IMAGE / ORIGINAL MARS TERRAIN"
                : "ANALYSIS OUTPUT / TERRAIN SEGMENTATION";

            openViewer(image, title);
        });
    });

    return { openViewer, closeViewer };
}

applyGlassEnhancements();
const fullscreenViewer = createFullscreenViewer();


// --------------------------------------
// UPDATE BOTH PATH RESULT LOCATIONS
// --------------------------------------

function updatePathResults(cost = null, length = null) {
    const costText = cost === null ? "--" : Number(cost).toFixed(2);

    const lengthText = length === null
        ? "-- px"
        : `${Number(length).toFixed(1)} px`;

    pathCostElement.textContent = costText;
    pathLengthElement.textContent = lengthText;

    pathCostDisplay.textContent = costText;
    pathLengthDisplay.textContent = lengthText;
}


// --------------------------------------
// UPDATE OVERALL TERRAIN RISK
// --------------------------------------

function updateOverallTerrainRisk(highRiskPercentage) {
    if (!terrainRiskElement) return;

    let riskLevel;
    let riskColor;

    if (highRiskPercentage >= 50) {
        riskLevel = "HIGH";
        riskColor = "#e45d50";
    } else if (highRiskPercentage >= 25) {
        riskLevel = "MODERATE";
        riskColor = "#e6bd48";
    } else {
        riskLevel = "LOW";
        riskColor = "#43bd78";
    }

    terrainRiskElement.textContent = riskLevel;
    terrainRiskElement.style.color = riskColor;
}


// --------------------------------------
// IMAGE SELECTION
// --------------------------------------

input.addEventListener("change", () => {
    const file = input.files[0];

    if (!file) return;

    if (!["image/png", "image/jpeg"].includes(file.type)) {
        message.textContent = "Please select a PNG or JPG image.";
        input.value = "";
        return;
    }

    if (file.size > 10 * 1024 * 1024) {
        message.textContent = "Image must be smaller than 10 MB.";
        input.value = "";
        return;
    }

    selectedFile = file;

    if (classifiedCountElement) {
        classifiedCountElement.textContent = "--";
    }

    // Reset the overall risk until the new analysis completes.
    if (terrainRiskElement) {
        terrainRiskElement.textContent = "AWAITING";
        terrainRiskElement.style.color = "";
    }

    document.getElementById("file-name").textContent = file.name;

    const originalImage = document.getElementById("original-image");

    if (originalImage.dataset.objectUrl) {
        URL.revokeObjectURL(originalImage.dataset.objectUrl);
    }

    const objectUrl = URL.createObjectURL(file);

    originalImage.src = objectUrl;
    originalImage.dataset.objectUrl = objectUrl;
    originalImage.hidden = false;

    document.getElementById("original-placeholder").hidden = true;

    document.getElementById("overlay-image").hidden = true;
    document.getElementById("overlay-placeholder").hidden = false;

    riskCanvas.hidden = true;

    document.getElementById("risk-placeholder").hidden = false;
    document.getElementById("risk-status").textContent =
        "AWAITING ANALYSIS";

    document.getElementById("device").textContent = "--";
    document.getElementById("resolution").textContent = "--";
    document.getElementById("seg-status").textContent = "Waiting";

    document.getElementById("low-risk").textContent = "--%";
    document.getElementById("medium-risk").textContent = "--%";
    document.getElementById("high-risk").textContent = "--%";

    riskCostData = null;
    riskBaseImageData = null;

    resetRoute();

    document.getElementById("route-status").textContent =
        "AWAITING ANALYSIS";

    document.getElementById("route-message").textContent =
        "Complete terrain analysis before selecting route points.";

    analyzeBtn.disabled = false;

    message.textContent = "Image ready for analysis.";
    message.style.color = "";
});


// --------------------------------------
// TERRAIN ANALYSIS
// --------------------------------------

analyzeBtn.addEventListener("click", async () => {
    if (!selectedFile) return;

    analyzeBtn.disabled = true;
    analyzeBtn.textContent = "ANALYZING...";

    message.textContent =
        "Processing terrain using the segmentation model...";

    message.style.color = "";

    try {
        const formData = new FormData();

        formData.append("file", selectedFile);

        const response = await fetch(API_URL, {
            method: "POST",
            body: formData
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.detail || "Segmentation failed.");
        }

        const classifiedCount = Object.values(
            result.terrain_percentages
        ).reduce((total, percentage) => {
            return total + Number(percentage);
        }, 0);

        if (classifiedCountElement) {
            classifiedCountElement.textContent =
                `${classifiedCount.toFixed(1)}%`;
        }

        document.getElementById("device").textContent =
            result.device.toUpperCase();

        document.getElementById("resolution").textContent =
            `${result.image_size} × ${result.image_size}`;

        document.getElementById("seg-status").textContent =
            "Complete";

        const overlay = document.getElementById("overlay-image");

        overlay.src = `data:image/png;base64,${result.overlay}`;
        overlay.hidden = false;

        document.getElementById("overlay-placeholder").hidden = true;

        const terrainContainer =
            document.getElementById("terrain-results");

        terrainContainer.innerHTML = "";

        Object.entries(result.terrain_percentages).forEach(
            ([name, value]) => {
                const key = name.toLowerCase();

                const color = displayColors[key] || "#ed8545";

                const card = document.createElement("div");

                card.className = "terrain-card";

                const colorBar = document.createElement("span");

                colorBar.className = "terrain-color";
                colorBar.style.background = color;

                const label = document.createElement("p");

                label.textContent = name.toUpperCase();

                const percentage = document.createElement("h2");

                percentage.textContent =
                    `${Number(value).toFixed(2)}%`;

                card.append(colorBar, label, percentage);

                terrainContainer.appendChild(card);
            }
        );

        await generateRiskMap(result.segmentation_mask);

        message.textContent =
            "Terrain segmentation and risk mapping completed successfully.";

        message.style.color = "#8ed99a";

        document.getElementById("route-status").textContent =
            "READY";

        document.getElementById("route-message").textContent =
            "Click the risk map to select your start point and destination.";

    } catch (error) {
        console.error(error);

        message.textContent = `Error: ${error.message}`;
        message.style.color = "#ff7777";

        document.getElementById("seg-status").textContent =
            "Failed";

    } finally {
        analyzeBtn.disabled = !selectedFile;
        analyzeBtn.textContent = "RUN TERRAIN ANALYSIS →";
    }
});


// --------------------------------------
// GENERATE TERRAIN RISK MAP
// --------------------------------------

function generateRiskMap(base64Mask) {
    return new Promise((resolve, reject) => {
        const maskImage = new Image();

        maskImage.onload = () => {
            try {
                const width = maskImage.naturalWidth;
                const height = maskImage.naturalHeight;

                riskCanvas.width = width;
                riskCanvas.height = height;

                const tempCanvas = document.createElement("canvas");

                tempCanvas.width = width;
                tempCanvas.height = height;

                const tempContext = tempCanvas.getContext("2d", {
                    willReadFrequently: true
                });

                tempContext.drawImage(maskImage, 0, 0);

                const maskData = tempContext.getImageData(
                    0, 0, width, height
                );

                const riskImage =
                    riskContext.createImageData(width, height);

                riskCostData = new Uint8Array(width * height);

                const totals = {
                    low: 0,
                    medium: 0,
                    high: 0
                };

                const terrainNames = Object.keys(terrainColors);

                const totalPixels = width * height;

                for (let pixel = 0; pixel < totalPixels; pixel++) {
                    const i = pixel * 4;

                    const red = maskData.data[i];
                    const green = maskData.data[i + 1];
                    const blue = maskData.data[i + 2];

                    let closestTerrain = null;
                    let smallestDistance = Infinity;

                    for (const terrain of terrainNames) {
                        const color = terrainColors[terrain];

                        const distance =
                            (red - color[0]) ** 2 +
                            (green - color[1]) ** 2 +
                            (blue - color[2]) ** 2;

                        if (distance < smallestDistance) {
                            smallestDistance = distance;
                            closestTerrain = terrain;
                        }
                    }

                    const cost = terrainCosts[closestTerrain];

                    riskCostData[pixel] = cost;

                    let category;

                    if (cost <= 1) {
                        category = "low";
                    } else if (cost <= 2) {
                        category = "medium";
                    } else {
                        category = "high";
                    }

                    totals[category]++;

                    const outputColor = riskColors[category];

                    riskImage.data[i] = outputColor[0];
                    riskImage.data[i + 1] = outputColor[1];
                    riskImage.data[i + 2] = outputColor[2];
                    riskImage.data[i + 3] = 255;
                }

                riskContext.putImageData(riskImage, 0, 0);

                riskBaseImageData = riskContext.getImageData(
                    0, 0, width, height
                );

                riskCanvas.hidden = false;

                document.getElementById("risk-placeholder").hidden =
                    true;

                const lowPercentage =
                    (totals.low / totalPixels) * 100;

                const mediumPercentage =
                    (totals.medium / totalPixels) * 100;

                const highPercentage =
                    (totals.high / totalPixels) * 100;

                document.getElementById("low-risk").textContent =
                    `${lowPercentage.toFixed(2)}%`;

                document.getElementById("medium-risk").textContent =
                    `${mediumPercentage.toFixed(2)}%`;

                document.getElementById("high-risk").textContent =
                    `${highPercentage.toFixed(2)}%`;

                // Update the Mission Summary risk indicator.
                updateOverallTerrainRisk(highPercentage);

                document.getElementById("risk-status").textContent =
                    "MAP GENERATED";

                resolve();

            } catch (error) {
                reject(error);
            }
        };

        maskImage.onerror = () => {
            reject(new Error("Could not decode segmentation mask."));
        };

        maskImage.src = `data:image/png;base64,${base64Mask}`;
    });
}


// --------------------------------------
// SELECT START AND DESTINATION
// --------------------------------------

riskCanvas.addEventListener("click", (event) => {
    if (!riskCostData || !riskBaseImageData) return;

    const rect = riskCanvas.getBoundingClientRect();

    const x = Math.floor(
        ((event.clientX - rect.left) / rect.width) * riskCanvas.width
    );

    const y = Math.floor(
        ((event.clientY - rect.top) / rect.height) * riskCanvas.height
    );

    const point = {
        x: Math.max(0, Math.min(riskCanvas.width - 1, x)),
        y: Math.max(0, Math.min(riskCanvas.height - 1, y))
    };

    if (!startPoint || (startPoint && endPoint)) {
        startPoint = point;
        endPoint = null;
        calculatedPath = null;

        document.getElementById("start-point").textContent =
            `X: ${point.x}, Y: ${point.y}`;

        document.getElementById("end-point").textContent =
            "Not selected";

        updatePathResults();

        document.getElementById("route-status").textContent =
            "START SELECTED";

        document.getElementById("route-message").textContent =
            "Now click another location to select the destination.";

    } else {
        endPoint = point;

        document.getElementById("end-point").textContent =
            `X: ${point.x}, Y: ${point.y}`;

        document.getElementById("route-status").textContent =
            "POINTS SELECTED";

        document.getElementById("route-message").textContent =
            "Both points selected. Calculate the rover path.";
    }

    document.getElementById("find-path-btn").disabled =
        !(startPoint && endPoint);

    document.getElementById("reset-route-btn").disabled = false;

    drawRouteVisualization();
});


// --------------------------------------
// RESET ROUTE
// --------------------------------------

function resetRoute() {
    startPoint = null;
    endPoint = null;
    calculatedPath = null;

    document.getElementById("start-point").textContent =
        "Not selected";

    document.getElementById("end-point").textContent =
        "Not selected";

    updatePathResults();

    document.getElementById("find-path-btn").disabled = true;
    document.getElementById("reset-route-btn").disabled = true;

    if (riskBaseImageData) {
        drawRouteVisualization();
    }
}

document.getElementById("reset-route-btn").addEventListener(
    "click",
    resetRoute
);


// --------------------------------------
// DRAW ROUTE AND MARKERS
// --------------------------------------

function drawRouteVisualization() {
    if (!riskBaseImageData) return;

    riskContext.putImageData(riskBaseImageData, 0, 0);

    if (calculatedPath && calculatedPath.length > 0) {
        riskContext.save();

        riskContext.beginPath();

        calculatedPath.forEach((point, index) => {
            const x = point.x * GRID_SCALE + GRID_SCALE / 2;
            const y = point.y * GRID_SCALE + GRID_SCALE / 2;

            if (index === 0) {
                riskContext.moveTo(x, y);
            } else {
                riskContext.lineTo(x, y);
            }
        });

        riskContext.strokeStyle = "#ffffff";
        riskContext.lineWidth = 2.5;
        riskContext.lineJoin = "round";
        riskContext.lineCap = "round";
        riskContext.shadowColor = "#111111";
        riskContext.shadowBlur = 5;

        riskContext.stroke();

        riskContext.restore();
    }

    if (startPoint) {
        drawMarker(startPoint.x, startPoint.y, "#43bd78", "S");
    }

    if (endPoint) {
        drawMarker(endPoint.x, endPoint.y, "#ed8545", "G");
    }
}

function drawMarker(x, y, color, label) {
    riskContext.save();

    riskContext.beginPath();

    riskContext.arc(x, y, 5, 0, Math.PI * 2);

    riskContext.fillStyle = color;
    riskContext.fill();

    riskContext.lineWidth = 2;
    riskContext.strokeStyle = "#ffffff";
    riskContext.stroke();

    riskContext.fillStyle = "#ffffff";
    riskContext.font = "bold 11px Arial";
    riskContext.textAlign = "center";

    riskContext.fillText(label, x, y - 9);

    riskContext.restore();
}


// --------------------------------------
// BUILD 64 x 64 NAVIGATION GRID
// --------------------------------------

function buildNavigationGrid() {
    const grid = [];

    for (let y = 0; y < GRID_SIZE; y++) {
        const row = [];

        for (let x = 0; x < GRID_SIZE; x++) {
            let totalCost = 0;
            let pixelCount = 0;

            for (let dy = 0; dy < GRID_SCALE; dy++) {
                for (let dx = 0; dx < GRID_SCALE; dx++) {
                    const pixelX = x * GRID_SCALE + dx;
                    const pixelY = y * GRID_SCALE + dy;

                    const index =
                        pixelY * riskCanvas.width + pixelX;

                    totalCost += riskCostData[index];
                    pixelCount++;
                }
            }

            row.push(totalCost / pixelCount);
        }

        grid.push(row);
    }

    return grid;
}


// --------------------------------------
// PRIORITY QUEUE FOR A*
// --------------------------------------

class MinHeap {
    constructor() {
        this.items = [];
    }

    push(item) {
        this.items.push(item);

        let index = this.items.length - 1;

        while (index > 0) {
            const parent = Math.floor((index - 1) / 2);

            if (this.items[parent].priority <= item.priority) {
                break;
            }

            this.items[index] = this.items[parent];
            index = parent;
        }

        this.items[index] = item;
    }

    pop() {
        if (this.items.length === 0) return null;

        const minimum = this.items[0];
        const last = this.items.pop();

        if (this.items.length > 0) {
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

                if (last.priority <= this.items[smallest].priority) {
                    break;
                }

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


// --------------------------------------
// A* PATHFINDING
// --------------------------------------

function heuristic(a, b) {
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);

    return Math.max(dx, dy) +
        (Math.SQRT2 - 1) * Math.min(dx, dy);
}

function aStar(grid, start, goal) {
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

    const key = (x, y) => `${x},${y}`;

    const openSet = new MinHeap();
    const cameFrom = new Map();
    const gScore = new Map();

    const startKey = key(start.x, start.y);
    const goalKey = key(goal.x, goal.y);

    gScore.set(startKey, 0);

    openSet.push({
        x: start.x,
        y: start.y,
        priority: heuristic(start, goal)
    });

    while (openSet.size > 0) {
        const current = openSet.pop();

        const currentKey = key(current.x, current.y);
        const currentCost = gScore.get(currentKey);

        if (currentCost === undefined) continue;

        if (currentKey === goalKey) {
            const path = [];

            let pathKey = goalKey;

            while (pathKey) {
                const [x, y] = pathKey.split(",").map(Number);

                path.push({ x, y });

                pathKey = cameFrom.get(pathKey);
            }

            path.reverse();

            return {
                path,
                cost: currentCost
            };
        }

        for (const direction of directions) {
            const nx = current.x + direction.x;
            const ny = current.y + direction.y;

            if (
                nx < 0 || nx >= GRID_SIZE ||
                ny < 0 || ny >= GRID_SIZE
            ) {
                continue;
            }

            const nextKey = key(nx, ny);

            const currentTerrainCost = grid[current.y][current.x];
            const nextTerrainCost = grid[ny][nx];

            const averageCost =
                (currentTerrainCost + nextTerrainCost) / 2;

            const tentativeCost =
                currentCost + direction.distance * averageCost;

            const previousCost = gScore.get(nextKey);

            if (
                previousCost === undefined ||
                tentativeCost < previousCost
            ) {
                cameFrom.set(nextKey, currentKey);
                gScore.set(nextKey, tentativeCost);

                const priority =
                    tentativeCost +
                    heuristic({ x: nx, y: ny }, goal);

                openSet.push({
                    x: nx,
                    y: ny,
                    priority
                });
            }
        }
    }

    return null;
}


// --------------------------------------
// ANALYZE TERRAIN ALONG THE ROUTE
// --------------------------------------

function analyzeRouteTerrain(path, grid) {
    const totals = {
        low: 0,
        medium: 0,
        high: 0
    };

    path.forEach((point) => {
        const cost = grid[point.y][point.x];

        if (cost <= 1) {
            totals.low++;
        } else if (cost <= 2) {
            totals.medium++;
        } else {
            totals.high++;
        }
    });

    const totalCells = path.length || 1;

    const percentages = {
        low: (totals.low / totalCells) * 100,
        medium: (totals.medium / totalCells) * 100,
        high: (totals.high / totalCells) * 100
    };

    let assessment;

    if (percentages.high >= 50) {
        assessment =
            "HIGH EXPOSURE — the route crosses a large amount of high-cost terrain.";
    } else if (percentages.high >= 25) {
        assessment =
            "MODERATE EXPOSURE — the route includes some high-cost terrain.";
    } else {
        assessment =
            "LOWER EXPOSURE — most of the route uses lower-cost terrain.";
    }

    return {
        totals,
        percentages,
        assessment
    };
}


// --------------------------------------
// CALCULATE ROVER PATH
// --------------------------------------

document.getElementById("find-path-btn").addEventListener(
    "click",
    () => {
        if (!startPoint || !endPoint || !riskCostData) return;

        const start = {
            x: Math.floor(startPoint.x / GRID_SCALE),
            y: Math.floor(startPoint.y / GRID_SCALE)
        };

        const goal = {
            x: Math.floor(endPoint.x / GRID_SCALE),
            y: Math.floor(endPoint.y / GRID_SCALE)
        };

        if (start.x === goal.x && start.y === goal.y) {
            document.getElementById("route-message").textContent =
                "Choose two different navigation grid locations.";

            return;
        }

        const button = document.getElementById("find-path-btn");

        button.disabled = true;
        button.textContent = "CALCULATING...";

        document.getElementById("route-status").textContent =
            "CALCULATING";

        setTimeout(() => {
            try {
                const grid = buildNavigationGrid();

                const result = aStar(grid, start, goal);

                if (!result) {
                    calculatedPath = null;

                    document.getElementById("route-status").textContent =
                        "NO PATH";

                    document.getElementById("route-message").textContent =
                        "No route could be calculated.";

                    updatePathResults();

                    drawRouteVisualization();

                    return;
                }

                calculatedPath = result.path;

                const pathLength =
                    calculatePathLength(result.path);

                const routeTerrain =
                    analyzeRouteTerrain(result.path, grid);

                updatePathResults(result.cost, pathLength);

                document.getElementById("route-status").textContent =
                    "PATH FOUND";

                document.getElementById("route-message").textContent =
                    `A* calculated a route through ${result.path.length} navigation cells. ` +
                    `Route terrain: Low ${routeTerrain.percentages.low.toFixed(1)}% | ` +
                    `Medium ${routeTerrain.percentages.medium.toFixed(1)}% | ` +
                    `High ${routeTerrain.percentages.high.toFixed(1)}%. ` +
                    routeTerrain.assessment +
                    " Terrain costs are experimental estimates.";

                drawRouteVisualization();

            } catch (error) {
                console.error(error);

                document.getElementById("route-status").textContent =
                    "ERROR";

                document.getElementById("route-message").textContent =
                    "Path calculation failed: " + error.message;

            } finally {
                button.disabled = false;
                button.textContent = "CALCULATE ROVER PATH →";
            }

        }, 50);
    }
);


// --------------------------------------
// CALCULATE GEOMETRIC PATH LENGTH
// --------------------------------------

function calculatePathLength(path) {
    let distance = 0;

    for (let i = 1; i < path.length; i++) {
        const dx = path[i].x - path[i - 1].x;
        const dy = path[i].y - path[i - 1].y;

        distance += Math.sqrt(dx * dx + dy * dy);
    }

    return distance * GRID_SCALE;
}

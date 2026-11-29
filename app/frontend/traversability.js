
(() => {
    "use strict";

    // --------------------------------------
    // TRAVERSABILITY ANALYSIS PANEL
    // --------------------------------------

    function createPanel() {
        if (document.getElementById("ares-traversability")) return;

        const style = document.createElement("style");

        style.textContent = `
            .traversability-panel {
                margin-top: 22px;
                padding: 25px;
                border: 1px solid rgba(255, 235, 220, 0.19);
                border-radius: 12px;
                background:
                    linear-gradient(
                        135deg,
                        rgba(255,255,255,0.08),
                        rgba(255,255,255,0.02)
                    ),
                    rgba(12,14,18,0.48);
                backdrop-filter: blur(22px);
                -webkit-backdrop-filter: blur(22px);
            }

            .traversability-heading {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 15px;
                margin-bottom: 24px;
            }

            .traversability-heading h3 {
                margin: 0;
                color: #f2eee9;
                font-family: "Space Grotesk", sans-serif;
                font-size: 18px;
                font-weight: 600;
            }

            .traversability-heading span {
                color: #ed8545;
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 1.3px;
            }

            .traversability-main {
                display: grid;
                grid-template-columns: minmax(150px, 0.8fr) 2fr;
                gap: 28px;
                align-items: center;
            }

            .traversability-score {
                text-align: center;
                padding: 20px 10px;
                border-right: 1px solid rgba(255,255,255,0.1);
            }

            .traversability-score strong {
                display: block;
                color: #ed8545;
                font-family: "Space Grotesk", sans-serif;
                font-size: clamp(42px, 6vw, 58px);
                line-height: 1;
            }

            .traversability-score span {
                display: block;
                margin-top: 10px;
                color: #aaa39d;
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 1.4px;
            }

            .traversability-assessment {
                display: inline-block;
                margin-top: 13px;
                padding: 6px 10px;
                border: 1px solid rgba(237,133,69,0.3);
                border-radius: 4px;
                color: #ed8545;
                font-size: 10px;
                font-weight: 700;
                letter-spacing: 1px;
            }

            .traversability-bars {
                display: flex;
                flex-direction: column;
                gap: 17px;
            }

            .traversability-row {
                display: grid;
                grid-template-columns: 105px 1fr 48px;
                gap: 12px;
                align-items: center;
            }

            .traversability-row label {
                color: #c8c0b9;
                font-size: 11px;
                font-weight: 600;
            }

            .traversability-track {
                height: 7px;
                overflow: hidden;
                border-radius: 10px;
                background: rgba(255,255,255,0.08);
            }

            .traversability-fill {
                height: 100%;
                width: 0;
                border-radius: inherit;
                transition: width 0.7s ease;
            }

            .traversability-value {
                color: #f2eee9;
                font-size: 11px;
                font-weight: 700;
                text-align: right;
                font-variant-numeric: tabular-nums;
            }

            .traversability-note {
                margin: 22px 0 0;
                padding-top: 15px;
                border-top: 1px solid rgba(255,255,255,0.09);
                color: #928b84;
                font-size: 11px;
                line-height: 1.7;
            }

            @media (max-width: 600px) {
                .traversability-panel {
                    padding: 18px;
                }

                .traversability-main {
                    grid-template-columns: 1fr;
                    gap: 15px;
                }

                .traversability-score {
                    border-right: none;
                    border-bottom: 1px solid rgba(255,255,255,0.1);
                    padding: 10px 10px 22px;
                }

                .traversability-row {
                    grid-template-columns: 85px 1fr 42px;
                    gap: 8px;
                }
            }
        `;

        document.head.appendChild(style);

        const panel = document.createElement("div");

        panel.id = "ares-traversability";
        panel.className = "traversability-panel";

        panel.innerHTML = `
            <div class="traversability-heading">
                <h3>Terrain traversability analysis</h3>
                <span>ANALYSIS / 04</span>
            </div>

            <div class="traversability-main">

                <div class="traversability-score">
                    <strong id="traversability-index">--</strong>
                    <span>TRAVERSABILITY INDEX</span>
                    <div
                        class="traversability-assessment"
                        id="traversability-assessment"
                    >
                        AWAITING DATA
                    </div>
                </div>

                <div class="traversability-bars">

                    <div class="traversability-row">
                        <label>Easy</label>
                        <div class="traversability-track">
                            <div
                                class="traversability-fill"
                                id="traversability-easy-bar"
                                style="background:#43bd78"
                            ></div>
                        </div>
                        <span
                            class="traversability-value"
                            id="traversability-easy"
                        >--%</span>
                    </div>

                    <div class="traversability-row">
                        <label>Moderate</label>
                        <div class="traversability-track">
                            <div
                                class="traversability-fill"
                                id="traversability-moderate-bar"
                                style="background:#e6bd48"
                            ></div>
                        </div>
                        <span
                            class="traversability-value"
                            id="traversability-moderate"
                        >--%</span>
                    </div>

                    <div class="traversability-row">
                        <label>Difficult</label>
                        <div class="traversability-track">
                            <div
                                class="traversability-fill"
                                id="traversability-difficult-bar"
                                style="background:#ed8545"
                            ></div>
                        </div>
                        <span
                            class="traversability-value"
                            id="traversability-difficult"
                        >--%</span>
                    </div>

                    <div class="traversability-row">
                        <label>Hazardous</label>
                        <div class="traversability-track">
                            <div
                                class="traversability-fill"
                                id="traversability-hazardous-bar"
                                style="background:#e45d50"
                            ></div>
                        </div>
                        <span
                            class="traversability-value"
                            id="traversability-hazardous"
                        >--%</span>
                    </div>

                </div>
            </div>

            <p class="traversability-note">
                Relative terrain difficulty estimated from the existing
                navigation grid and assigned terrain costs. This is an
                experimental image-based estimate, not a physical rover
                safety measurement.
            </p>
        `;

        const riskWorkspace = document.querySelector(
            "#risk .risk-workspace"
        );

        if (riskWorkspace) {
            riskWorkspace.insertAdjacentElement("afterend", panel);
        }
    }


    // --------------------------------------
    // RESET PANEL
    // --------------------------------------

    function resetPanel() {
        const index = document.getElementById(
            "traversability-index"
        );

        if (!index) return;

        index.textContent = "--";

        document.getElementById(
            "traversability-assessment"
        ).textContent = "AWAITING DATA";

        const categories = [
            "easy",
            "moderate",
            "difficult",
            "hazardous"
        ];

        categories.forEach((category) => {
            document.getElementById(
                `traversability-${category}`
            ).textContent = "--%";

            document.getElementById(
                `traversability-${category}-bar`
            ).style.width = "0%";
        });
    }


    // --------------------------------------
    // CALCULATE TRAVERSABILITY
    // --------------------------------------

    function updateTraversability() {
        if (
            typeof riskCostData === "undefined" ||
            !riskCostData ||
            typeof buildNavigationGrid !== "function"
        ) {
            return;
        }

        const grid = buildNavigationGrid();

        if (!grid.length || !grid[0].length) return;

        const totals = {
            easy: 0,
            moderate: 0,
            difficult: 0,
            hazardous: 0
        };

        let totalCost = 0;
        let totalCells = 0;

        grid.forEach((row) => {
            row.forEach((cost) => {
                totalCost += cost;
                totalCells++;

                if (cost <= 1.5) {
                    totals.easy++;
                } else if (cost <= 3) {
                    totals.moderate++;
                } else if (cost <= 6) {
                    totals.difficult++;
                } else {
                    totals.hazardous++;
                }
            });
        });

        if (!totalCells) return;

        const averageCost = totalCost / totalCells;

        const score = Math.max(
            0,
            Math.min(
                100,
                ((10 - averageCost) / 9) * 100
            )
        );

        const percentages = {};

        Object.keys(totals).forEach((category) => {
            percentages[category] =
                (totals[category] / totalCells) * 100;
        });

        document.getElementById(
            "traversability-index"
        ).textContent = Math.round(score);

        const assessment = document.getElementById(
            "traversability-assessment"
        );

        if (score >= 75) {
            assessment.textContent = "GOOD";
            assessment.style.color = "#43bd78";
            assessment.style.borderColor = "rgba(67,189,120,0.4)";
        } else if (score >= 50) {
            assessment.textContent = "MODERATE";
            assessment.style.color = "#e6bd48";
            assessment.style.borderColor = "rgba(230,189,72,0.4)";
        } else if (score >= 25) {
            assessment.textContent = "LIMITED";
            assessment.style.color = "#ed8545";
            assessment.style.borderColor = "rgba(237,133,69,0.4)";
        } else {
            assessment.textContent = "POOR";
            assessment.style.color = "#e45d50";
            assessment.style.borderColor = "rgba(228,93,80,0.4)";
        }

        Object.entries(percentages).forEach(
            ([category, percentage]) => {
                document.getElementById(
                    `traversability-${category}`
                ).textContent = `${percentage.toFixed(1)}%`;

                document.getElementById(
                    `traversability-${category}-bar`
                ).style.width = `${percentage}%`;
            }
        );
    }


    // --------------------------------------
    // INITIALIZE
    // --------------------------------------

    createPanel();

    const riskStatus = document.getElementById("risk-status");

    if (riskStatus) {
        const observer = new MutationObserver(() => {
            if (riskStatus.textContent.trim() === "MAP GENERATED") {
                updateTraversability();
            }
        });

        observer.observe(riskStatus, {
            childList: true,
            characterData: true,
            subtree: true
        });

        // Handle an already completed analysis.
        if (riskStatus.textContent.trim() === "MAP GENERATED") {
            updateTraversability();
        }
    }

    const imageInput = document.getElementById("image-input");

    if (imageInput) {
        imageInput.addEventListener("change", resetPanel);
    }
})();

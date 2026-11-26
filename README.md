# ARES — AI-Powered Mars Terrain Analysis & Rover Navigation

ARES (Autonomous Rover Exploration System) is an AI-powered planetary exploration project designed to analyze Martian terrain and assist in autonomous rover navigation.

The system uses deep learning-based image segmentation to identify different terrain types in Mars surface images and provides terrain analysis, risk assessment, and simulated path planning.

## Key Features

- **Mars Terrain Segmentation:** Identifies soil, bedrock, sand, and big rock regions using a pretrained deep learning model.
- **Image Validation:** Uses CLIP-based visual similarity to help reject images that do not resemble Martian or planetary rover imagery.
- **Terrain Analysis:** Calculates the distribution and percentage of detected terrain classes.
- **Risk Assessment:** Generates a terrain-based risk visualization.
- **Autonomous Route Planning:** Uses an A* pathfinding algorithm to calculate a simulated rover route.
- **Path Analysis:** Displays route traversal cost and approximate path length.
- **Interactive Dashboard:** Provides a visual interface for image analysis, terrain monitoring, and navigation.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Python, FastAPI |
| Deep Learning | PyTorch |
| Segmentation Architecture | U-Net with ResNet-18 encoder |
| Image Validation | CLIP |
| Computer Vision | OpenCV |
| Navigation | A* Pathfinding |

## Terrain Classes

ARES identifies four terrain categories:

- Soil
- Bedrock
- Sand
- Big Rock

## How It Works

1. Upload a planetary surface image.
2. The image validator checks whether the image resembles Mars rover imagery.
3. The segmentation model predicts terrain classes for each pixel.
4. The system generates a terrain segmentation mask and terrain statistics.
5. Terrain information is used to generate risk analysis.
6. The route planner calculates a simulated path between selected locations.

## Project Structure

```text
ARES/
├── app/
│   ├── backend/
│   │   ├── main.py
│   │   └── services/
│   │       └── segmentation.py
│   └── frontend/
│       ├── assets/
│       ├── index.html
│       ├── style.css
│       └── script.js
├── model_reference/
│   ├── scripts/
│   ├── src/
│   └── tests/
├── sample_images/
├── requirements.txt
└── README.md
```

## Running the Project

ARES requires Python 3.12 or a compatible Python version and the necessary model files.

### 1. Clone the repository

```bash
git clone https://github.com/ertushar-ai/ARES.git
cd ARES
```

### 2. Create a virtual environment

```bash
python -m venv .venv
```

Activate it on Windows:

```cmd
.venv\Scripts\activate
```

### 3. Install dependencies

```bash
pip install -r requirements.txt
```

Install a PyTorch build compatible with your system and GPU if required.

### 4. Start the backend

```bash
python -m uvicorn app.backend.main:app --reload --host 127.0.0.1 --port 8000
```

### 5. Start the frontend

Open another terminal:

```cmd
cd app\frontend
python -m http.server 5500
```

Open the application:

http://127.0.0.1:5500/

**Note:** This lightweight repository does not include the large model checkpoints and processed datasets. Refer to [ARES-Source-Code](https://github.com/ertushar-ai/ARES-Source-Code) for the complete project files and model setup instructions.

## Project Status

ARES is an experimental planetary terrain analysis and rover navigation demonstration. Its route planning is simulated and should not be considered a flight-ready rover navigation system.

## License

See the LICENSE file for applicable licensing information.

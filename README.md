# ARES

ARES (Autonomous Rover Exploration System) is a planetary terrain analysis and rover navigation demonstration. It combines a web-based mission dashboard with a FastAPI backend and a deep-learning terrain segmentation model.

## Features

- Segment Mars surface imagery into soil, bedrock, sand, and big rock.
- Validate uploaded images against Mars rover imagery using CLIP.
- Display terrain statistics and risk visualizations.
- Plan simulated rover routes and view mission telemetry in an interactive dashboard.
- Keep mission and recent frame history temporarily in process memory; the backend does not persist this data to a database or files.

## Technology

- **Frontend:** HTML, CSS, JavaScript
- **Backend:** Python, FastAPI
- **Vision:** PyTorch U-Net with a ResNet-18 encoder, OpenCV, and CLIP
- **Model research and training:** `model_reference/`

## Project layout

```text
ARES/
├── app/
│   ├── backend/
│   │   ├── main.py
│   │   └── services/segmentation.py
│   └── frontend/
├── model_reference/
│   ├── scripts/
│   ├── src/
│   └── tests/
├── sample_images/
├── requirements.txt
└── README.md
```

## Run the application

Use Python 3.12 or a compatible version.

1. Clone the repository and enter its directory:

   ```bash
   git clone https://github.com/ertushar-ai/ARES.git
   cd ARES
   ```

2. Create and activate a virtual environment, then install the application dependencies:

   ```bash
   python -m venv .venv
   ```

   Windows:

   ```cmd
   .venv\Scripts\activate
   ```

   macOS/Linux:

   ```bash
   source .venv/bin/activate
   ```

   ```bash
   python -m pip install -r requirements.txt
   ```

3. Provide the trained segmentation checkpoint at `model_reference/checkpoints/unet_finetuned.pt`. The checkpoint and training data are intentionally not stored in Git. For model and data setup, see [model_reference/README.md](model_reference/README.md).

4. Make the `openai/clip-vit-base-patch32` model available in the local Hugging Face Transformers cache. The backend loads it with local-only mode and does not download it at startup.

5. Start the backend from the repository root:

   ```bash
   python -m uvicorn app.backend.main:app --reload --host 127.0.0.1 --port 8000
   ```

6. In a second terminal, serve the frontend:

   ```bash
   cd app/frontend
   python -m http.server 5500
   ```

   Open [http://127.0.0.1:5500](http://127.0.0.1:5500) in your browser.

The backend API documentation is available at [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs). Mission and frame data exist only in the running backend process and are cleared when it stops. The backend retains up to 500 recent frames or 64 MiB of frame data, whichever limit is reached first.

## Model reference

The `model_reference` directory contains the segmentation model source, training/evaluation scripts, and tests. Its data and checkpoints are large local artifacts and are excluded from Git. Follow [model_reference/README.md](model_reference/README.md) for details.

## Large files and GitHub

Git does not support ignore rules based on file size. This repository ignores model checkpoints and raw/processed training data by path. GitHub's regular Git push limit is **100 MiB per file**; it is not a 10 MB limit. Files already committed remain in Git history even after being ignored, so avoid committing large data or model artifacts in the first place.

## Status and limitations

ARES is an experimental demonstration. Route planning is simulated and must not be used as flight-ready rover navigation.

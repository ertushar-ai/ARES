
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from app.backend.services.segmentation import TerrainSegmenter


app = FastAPI(
    title="ARES API",
    description="Autonomous Rover Exploration System",
    version="1.0.0"
)

# Allow the local frontend to communicate with the backend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Load the trained model once when the server starts
segmenter = TerrainSegmenter()


@app.get("/")
def home():
    return {
        "message": "ARES API is running",
        "project": "Autonomous Rover Exploration System"
    }


@app.get("/health")
def health():
    return {
        "status": "online",
        "model": "loaded",
        "device": str(segmenter.device)
    }


@app.post("/api/segment")
async def segment_terrain(file: UploadFile = File(...)):

    # Read uploaded image
    image_bytes = await file.read()

    if not image_bytes:
        raise HTTPException(
            status_code=400,
            detail="Uploaded file is empty."
        )

    if len(image_bytes) > 10 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="Image must be smaller than 10 MB."
        )

    try:
        result = segmenter.predict(image_bytes)
        return result

    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error)
        )

    except Exception as error:
        print(f"Segmentation error: {error}")

        raise HTTPException(
            status_code=500,
            detail="Terrain segmentation failed."
        )

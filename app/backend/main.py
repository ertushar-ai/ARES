
import base64
import json
import uuid
from datetime import datetime, timezone
from threading import RLock
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.backend.services.segmentation import TerrainSegmenter


# ==========================================
# ARES CONFIGURATION
# ==========================================

app = FastAPI(
    title="ARES API",
    description="Autonomous Rover Exploration System",
    version="1.3.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

segmenter = TerrainSegmenter()

# Mission and frame data is kept only for the lifetime of this process.
missions = {}
segmentation_records = []
next_record_id = 1
retained_record_bytes = 0
state_lock = RLock()
MAX_IN_MEMORY_RECORDS = 500
MAX_IN_MEMORY_RECORD_BYTES = 64 * 1024 * 1024


def current_timestamp():
    return datetime.now(timezone.utc).isoformat()


# ==========================================
# IMAGE HELPERS
# ==========================================

def decode_base64_image(value):
    if not value or not isinstance(value, str):
        return None

    try:
        if "," in value:
            value = value.split(",", 1)[1]

        return base64.b64decode(value, validate=False)

    except Exception:
        return None


def encode_image(value):
    if not value:
        return None

    return base64.b64encode(value).decode("ascii")


# ==========================================
# REQUEST MODELS
# ==========================================

class MissionStartRequest(BaseModel):
    objective: str = "balanced"
    rover_speed: float = Field(default=18, ge=1, le=100)
    risk_tolerance: int = Field(default=5, ge=1, le=10)
    total_distance: float = Field(default=0, ge=0)
    # Optional serialized A* route (waypoints + statistics) for the mission record.
    route_json: Optional[str] = None


class MissionUpdateRequest(BaseModel):
    status: str
    travelled_distance: float = Field(default=0, ge=0)
    elapsed_seconds: float = Field(default=0, ge=0)
    total_distance: float = Field(default=0, ge=0)


# ==========================================
# BASIC ENDPOINTS
# ==========================================

@app.get("/")
def home():
    return {
        "message": "ARES API is running",
        "project": "Autonomous Rover Exploration System",
        "storage": "in-memory"
    }


@app.get("/health")
def health():
    return {
        "status": "online",
        "model": "loaded",
        "device": str(segmenter.device)
    }


# ==========================================
# MISSION MANAGEMENT
# ==========================================

@app.post("/api/missions/start")
def start_mission(request: MissionStartRequest):

    mission_id = str(uuid.uuid4())
    timestamp = current_timestamp()

    with state_lock:
        for mission in missions.values():
            if mission["status"] in {"running", "paused"}:
                mission["status"] = "interrupted"
                mission["finished_at"] = timestamp

        missions[mission_id] = {
            "id": mission_id,
            "objective": request.objective,
            "speed": request.rover_speed,
            "risk_tolerance": request.risk_tolerance,
            "status": "running",
            "started_at": timestamp,
            "finished_at": None,
            "distance": request.total_distance,
            "elapsed_time": 0,
            "route_json": request.route_json,
            "recorded_frames": 0
        }

    return {
        "success": True,
        "mission_id": mission_id,
        "status": "running"
    }


@app.post("/api/missions/{mission_id}/update")
def update_mission(mission_id: str, request: MissionUpdateRequest):

    allowed_statuses = {
        "running",
        "paused",
        "completed",
        "aborted",
        "interrupted"
    }

    if request.status not in allowed_statuses:
        raise HTTPException(
            status_code=400,
            detail="Invalid mission status."
        )

    with state_lock:
        mission = missions.get(mission_id)
        if mission is None:
            raise HTTPException(
                status_code=404,
                detail="Mission not found."
            )

        finished_at = (
            current_timestamp()
            if request.status in {
                "completed", "aborted", "interrupted"
            }
            else None
        )

        mission["status"] = request.status
        mission["distance"] = request.travelled_distance
        mission["elapsed_time"] = request.elapsed_seconds
        if finished_at:
            mission["finished_at"] = finished_at

    return {
        "success": True,
        "mission_id": mission_id,
        "status": request.status
    }


@app.get("/api/missions")
def list_missions(limit: int = 50):

    limit = max(1, min(limit, 200))

    with state_lock:
        rows = sorted(
            (dict(mission) for mission in missions.values()),
            key=lambda mission: mission["started_at"],
            reverse=True
        )[:limit]

    return {
        "missions": [
            {
                **mission,
                "mission_id": mission["id"],
                "rover_speed": mission["speed"],
                "total_distance": mission["distance"],
                "travelled_distance": mission["distance"],
                "elapsed_seconds": mission["elapsed_time"],
                "ended_at": mission["finished_at"]
            }
            for mission in rows
        ]
    }


@app.get("/api/missions/{mission_id}")
def get_mission(mission_id: str):

    with state_lock:
        mission = missions.get(mission_id)
        if mission is None:
            raise HTTPException(
                status_code=404,
                detail="Mission not found."
            )
        mission = dict(mission)

    return {
        **mission,
        "mission_id": mission["id"],
        "rover_speed": mission["speed"],
        "total_distance": mission["distance"],
        "travelled_distance": mission["distance"],
        "elapsed_seconds": mission["elapsed_time"],
        "ended_at": mission["finished_at"]
    }


# ==========================================
# SEGMENTATION RECORD RETRIEVAL
# ==========================================

def prepare_record(record, include_images=False):

    prepared = {
        key: value
        for key, value in record.items()
        if key not in {
            "original_frame",
            "segmentation_overlay",
            "_storage_bytes"
        }
    }

    if include_images:
        prepared["camera_image"] = encode_image(
            record.get("original_frame")
        )
        prepared["segmentation_overlay"] = encode_image(
            record.get("segmentation_overlay")
        )

    return prepared


@app.get("/api/missions/{mission_id}/records")
def get_mission_records(
    mission_id: str,
    limit: int = 100,
    offset: int = 0,
    include_images: bool = False
):

    limit = max(1, min(limit, 500))
    offset = max(0, offset)

    with state_lock:
        if mission_id not in missions:
            raise HTTPException(
                status_code=404,
                detail="Mission not found."
            )

        rows = [
            dict(record)
            for record in reversed(segmentation_records)
            if record["mission_id"] == mission_id
        ][offset:offset + limit]

    return {
        "mission_id": mission_id,
        "count": len(rows),
        "records": [
            prepare_record(record, include_images)
            for record in rows
        ]
    }


@app.get("/api/records")
def get_all_records(
    limit: int = 100,
    offset: int = 0,
    include_images: bool = False
):

    limit = max(1, min(limit, 500))
    offset = max(0, offset)

    with state_lock:
        rows = [
            dict(record)
            for record in reversed(segmentation_records)
        ][offset:offset + limit]

    return {
        "count": len(rows),
        "records": [
            prepare_record(record, include_images)
            for record in rows
        ]
    }


# ==========================================
# TERRAIN SEGMENTATION + FRAME RECORDING
# ==========================================

@app.post("/api/segment")
async def segment_terrain(
    file: UploadFile = File(...),
    source: str = Form(default="upload"),
    mission_id: Optional[str] = Form(default=None),
    frame_number: Optional[int] = Form(default=None),
    rover_x: Optional[float] = Form(default=None),
    rover_y: Optional[float] = Form(default=None),
    rover_z: Optional[float] = Form(default=None),
    rover_heading: Optional[float] = Form(default=None),
    rover_speed: Optional[float] = Form(default=None),
    rover_distance: Optional[float] = Form(default=None),
    mission_elapsed: Optional[float] = Form(default=None)
):

    global next_record_id, retained_record_bytes

    if source not in {"upload", "simulation"}:
        raise HTTPException(
            status_code=400,
            detail="Source must be 'upload' or 'simulation'."
        )

    image_bytes = await file.read()

    if not image_bytes:
        raise HTTPException(
            status_code=400,
            detail="Uploaded image is empty."
        )

    if len(image_bytes) > 10 * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail="Image must be smaller than 10 MB."
        )

    try:

        # Run the existing fine-tuned U-Net segmentation model.
        result = segmenter.predict(
            image_bytes,
            validate=(source == "upload")
        )

        if not isinstance(result, dict):
            raise ValueError("Segmentation model returned an invalid result.")

        result["source"] = source

        # Support either overlay key used by the model/frontend.
        if not result.get("overlay"):
            result["overlay"] = result.get("segmentation_mask")

        if source == "simulation":

            with state_lock:
                active_mission_id = mission_id

                if active_mission_id:
                    if active_mission_id not in missions:
                        active_mission_id = None

                else:
                    active_missions = [
                        mission
                        for mission in missions.values()
                        if mission["status"] in {"running", "paused"}
                    ]
                    active_mission = max(
                        active_missions,
                        key=lambda mission: mission["started_at"],
                        default=None
                    )
                    active_mission_id = (
                        active_mission["id"] if active_mission else None
                    )

                overlay_bytes = decode_base64_image(result.get("overlay"))
                result_json = json.dumps(result, default=str)
                record = {
                    "id": next_record_id,
                    "mission_id": active_mission_id,
                    "frame_number": frame_number,
                    "source": source,
                    "captured_at": current_timestamp(),
                    "original_frame": image_bytes,
                    "segmentation_overlay": overlay_bytes,
                    "terrain_percentages": result.get(
                        "terrain_percentages", {}
                    ),
                    "processing_time_ms": result.get("processing_time_ms"),
                    "device": str(result.get("device", segmenter.device)),
                    "rover_x": rover_x,
                    "rover_y": rover_y,
                    "rover_z": rover_z,
                    "rover_heading": rover_heading,
                    "rover_speed": rover_speed,
                    "rover_distance": rover_distance,
                    "mission_elapsed": mission_elapsed,
                    "result_json": result_json
                }
                record["_storage_bytes"] = (
                    len(image_bytes)
                    + len(overlay_bytes or b"")
                    + len(result_json.encode("utf-8"))
                )
                segmentation_records.append(record)
                retained_record_bytes += record["_storage_bytes"]
                next_record_id += 1

                if active_mission_id:
                    missions[active_mission_id]["recorded_frames"] += 1

                while (
                    len(segmentation_records) > MAX_IN_MEMORY_RECORDS
                    or retained_record_bytes > MAX_IN_MEMORY_RECORD_BYTES
                ):
                    oldest_record = segmentation_records.pop(0)
                    retained_record_bytes -= oldest_record["_storage_bytes"]

            result["recorded"] = True
            result["mission_id"] = active_mission_id

        return result

    except ValueError as error:

        raise HTTPException(
            status_code=400,
            detail=str(error)
        )

    except HTTPException:
        raise

    except Exception as error:

        print(
            f"ARES segmentation error: "
            f"{type(error).__name__}: {error}",
            flush=True
        )

        raise HTTPException(
            status_code=500,
            detail="Terrain segmentation failed."
        )

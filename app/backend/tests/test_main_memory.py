import asyncio
import base64
import importlib
import sys
import types
from pathlib import Path

import pytest


@pytest.fixture
def api_module(monkeypatch):
    fake_segmentation = types.ModuleType(
        "app.backend.services.segmentation"
    )

    class FakeSegmenter:
        device = "cpu"

        def predict(self, image_bytes, validate=True):
            return {
                "device": "cpu",
                "terrain_percentages": {"soil": 100.0},
                "overlay": base64.b64encode(b"overlay").decode("ascii"),
                "segmentation_mask": base64.b64encode(b"mask").decode("ascii"),
                "validation_score": None
            }

    fake_segmentation.TerrainSegmenter = FakeSegmenter
    monkeypatch.setitem(
        sys.modules,
        "app.backend.services.segmentation",
        fake_segmentation
    )
    sys.modules.pop("app.backend.main", None)
    api = importlib.import_module("app.backend.main")
    api.missions.clear()
    api.segmentation_records.clear()
    api.next_record_id = 1
    api.retained_record_bytes = 0
    yield api
    sys.modules.pop("app.backend.main", None)


def test_backend_starts_without_creating_a_database(api_module):
    database_path = Path(api_module.__file__).parent / "ares_data.db"

    assert not database_path.exists()
    assert api_module.home()["storage"] == "in-memory"
    assert "database" not in api_module.health()


def test_missions_are_kept_in_memory(api_module):
    first_id = api_module.start_mission(
        api_module.MissionStartRequest(objective="first")
    )["mission_id"]
    api_module.update_mission(
        first_id,
        api_module.MissionUpdateRequest(status="paused")
    )
    second_id = api_module.start_mission(
        api_module.MissionStartRequest(objective="second")
    )["mission_id"]

    assert api_module.get_mission(first_id)["status"] == "interrupted"
    assert api_module.get_mission(second_id)["recorded_frames"] == 0


def test_simulation_frames_are_retrievable_from_memory(api_module):
    mission_id = api_module.start_mission(
        api_module.MissionStartRequest()
    )["mission_id"]

    class FakeUpload:
        async def read(self):
            return b"frame bytes"

    result = asyncio.run(api_module.segment_terrain(
        file=FakeUpload(),
        source="simulation",
        mission_id=mission_id,
        frame_number=7
    ))
    records = api_module.get_mission_records(
        mission_id,
        include_images=True
    )["records"]

    assert result["recorded"] is True
    assert api_module.get_mission(mission_id)["recorded_frames"] == 1
    assert records[0]["frame_number"] == 7
    assert base64.b64decode(records[0]["camera_image"]) == b"frame bytes"

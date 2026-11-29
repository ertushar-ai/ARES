from pathlib import Path
import sys
import base64

import cv2
import numpy as np
import torch

from PIL import Image
from transformers import CLIPModel, CLIPProcessor


# Project paths
ROOT = Path(__file__).resolve().parents[3]
MODEL_ROOT = ROOT / "model_reference"
CHECKPOINT = MODEL_ROOT / "checkpoints" / "unet_finetuned.pt"

# Import the existing trained model
sys.path.insert(0, str(MODEL_ROOT / "src"))

from marsseg import CLASSES
from marsseg.model import UNetResNet18


# Model configuration
IMAGE_SIZE = 256
MEAN = 0.449 * 255
STD = 0.226 * 255

CLIP_MODEL_NAME = "openai/clip-vit-base-patch32"

# Heuristic threshold, not a calibrated probability
VALIDATION_THRESHOLD = 0.60

CLASS_COLORS = [
    (74, 135, 200),    # Soil
    (138, 107, 107),   # Bedrock
    (107, 209, 242),   # Sand
    (46, 58, 176),     # Big rock
]


# Candidate descriptions for image validation
MARS_PROMPTS = [
    "A photograph taken by a NASA Mars rover showing the Martian surface.",
    "A grayscale navigation camera image of rocky terrain on Mars.",
    "A planetary rover photograph showing Martian soil, sand and bedrock.",
    "A close-up image of the rocky surface of the planet Mars.",
    "A NASA Curiosity rover camera image of the Mars landscape."
]

NON_MARS_PROMPTS = [
    "A photograph of a cat or other domestic animal.",
    "A photograph of a person.",
    "A photograph of a city street with buildings and vehicles.",
    "A photograph of a forest with green trees and plants.",
    "A photograph of an ocean, lake or river.",
    "A photograph of an ordinary Earth desert landscape.",
    "A photograph of mountains on Earth.",
    "A photograph of an indoor room or building.",
    "A photograph of a car or other vehicle.",
    "A photograph of food."
]


class TerrainSegmenter:

    def __init__(self):

        self.device = torch.device(
            "cuda" if torch.cuda.is_available() else "cpu"
        )

        # ----------------------------------
        # LOAD TERRAIN SEGMENTATION MODEL
        # ----------------------------------

        if not CHECKPOINT.exists():
            raise FileNotFoundError(
                f"Model checkpoint not found: {CHECKPOINT}"
            )

        self.model = UNetResNet18(
            n_classes=len(CLASSES),
            pretrained=False
        ).to(self.device)

        state = torch.load(
            CHECKPOINT,
            map_location=self.device,
            weights_only=True
        )

        self.model.load_state_dict(state)
        self.model.eval()

        print(
            f"ARES fine-tuned segmentation model loaded on {self.device}",
            flush=True
        )

        # ----------------------------------
        # LOAD PRETRAINED IMAGE VALIDATOR
        # ----------------------------------

        print("Loading pretrained CLIP image validator...", flush=True)

        self.clip_processor = CLIPProcessor.from_pretrained(
            CLIP_MODEL_NAME,
            local_files_only=True
        )

        self.clip_model = CLIPModel.from_pretrained(
            CLIP_MODEL_NAME,
            local_files_only=True
        ).to(self.device)

        self.clip_model.eval()

        print("CLIP model loaded. Preparing validation prompts...", flush=True)

        prompts = MARS_PROMPTS + NON_MARS_PROMPTS

        text_inputs = self.clip_processor(
            text=prompts,
            return_tensors="pt",
            padding=True
        )

        text_inputs = {
            key: value.to(self.device)
            for key, value in text_inputs.items()
        }

        # Extract pooled text features and apply CLIP projection.
        with torch.inference_mode():

            text_outputs = self.clip_model.text_model(
                **text_inputs
            )

            text_features = self.clip_model.text_projection(
                text_outputs.pooler_output
            )

            self.text_features = torch.nn.functional.normalize(
                text_features,
                dim=-1
            )

        self.positive_prompt_count = len(MARS_PROMPTS)

        print(
            "ARES image validator loaded successfully.",
            flush=True
        )

        if self.device.type == "cuda":
            print(torch.cuda.get_device_name(0), flush=True)

    # ----------------------------------
    # IMAGE VALIDATION
    # ----------------------------------

    @torch.inference_mode()
    def validate_image(self, image):

        image_rgb = cv2.cvtColor(
            image,
            cv2.COLOR_BGR2RGB
        )

        pil_image = Image.fromarray(image_rgb)

        image_inputs = self.clip_processor(
            images=pil_image,
            return_tensors="pt"
        )

        pixel_values = image_inputs["pixel_values"].to(
            self.device
        )

        # Extract pooled image features and apply CLIP projection.
        image_outputs = self.clip_model.vision_model(
            pixel_values=pixel_values
        )

        image_features = self.clip_model.visual_projection(
            image_outputs.pooler_output
        )

        image_features = torch.nn.functional.normalize(
            image_features,
            dim=-1
        )

        similarities = (
            image_features @ self.text_features.T
        )[0]

        positive_scores = similarities[
            :self.positive_prompt_count
        ]

        negative_scores = similarities[
            self.positive_prompt_count:
        ]

        mars_score = positive_scores.mean()
        other_score = negative_scores.mean()

        # Relative score between Martian and non-Martian descriptions.
        scores = torch.stack([
            mars_score,
            other_score
        ])

        relative_score = torch.softmax(
            scores * 20,
            dim=0
        )[0].item()

        print(
            f"Image validation score: {relative_score:.3f}",
            flush=True
        )

        if relative_score < VALIDATION_THRESHOLD:

            raise ValueError(
                "This image does not appear sufficiently similar "
                "to Martian rover surface imagery. Please upload "
                "a Mars terrain image."
            )

        return relative_score

    # ----------------------------------
    # TERRAIN SEGMENTATION
    # ----------------------------------

    @torch.inference_mode()
    def predict(self, image_bytes: bytes, validate: bool = True):

        # Decode image in colour.
        image_array = np.frombuffer(
            image_bytes,
            np.uint8
        )

        original_color = cv2.imdecode(
            image_array,
            cv2.IMREAD_COLOR
        )

        if original_color is None:
            raise ValueError("Invalid image file.")

        # Uploaded images pass through CLIP validation.
        # Synthetic rover-camera frames bypass this check because
        # they are rendered by the ARES simulation rather than
        # photographed by a physical Mars rover.
        validation_score = None

        if validate:
            validation_score = self.validate_image(
                original_color
            )

        # Convert to grayscale for the existing U-Net.
        original = cv2.cvtColor(
            original_color,
            cv2.COLOR_BGR2GRAY
        )

        # Resize to training resolution.
        resized = cv2.resize(
            original,
            (IMAGE_SIZE, IMAGE_SIZE),
            interpolation=cv2.INTER_LINEAR
        )

        # Match training normalization exactly.
        tensor = torch.from_numpy(
            resized.astype(np.float32)
        )

        tensor = (tensor - MEAN) / STD

        tensor = tensor.unsqueeze(0).unsqueeze(0)
        tensor = tensor.to(self.device)

        # Model prediction.
        logits = self.model(tensor)

        prediction = logits.argmax(1)[0].cpu().numpy()

        # Create coloured segmentation mask.
        mask = np.zeros(
            (IMAGE_SIZE, IMAGE_SIZE, 3),
            dtype=np.uint8
        )

        for class_id, color in enumerate(CLASS_COLORS):
            mask[prediction == class_id] = color

        # Create overlay.
        gray_rgb = cv2.cvtColor(
            resized,
            cv2.COLOR_GRAY2RGB
        )

        overlay = cv2.addWeighted(
            gray_rgb,
            0.55,
            mask,
            0.45,
            0
        )

        # Calculate predicted class percentages.
        total_pixels = prediction.size

        percentages = {}

        for class_id, class_name in enumerate(CLASSES):

            count = int(
                np.count_nonzero(
                    prediction == class_id
                )
            )

            percentages[class_name] = round(
                (count / total_pixels) * 100,
                2
            )

        # Encode output images as PNG.
        def encode_image(image):

            success, encoded = cv2.imencode(
                ".png",
                image
            )

            if not success:
                raise RuntimeError(
                    "Image encoding failed."
                )

            return base64.b64encode(
                encoded.tobytes()
            ).decode("utf-8")

        return {
            "device": str(self.device),
            "image_size": IMAGE_SIZE,
            "classes": CLASSES,
            "terrain_percentages": percentages,
            "segmentation_mask": encode_image(mask),
            "overlay": encode_image(overlay),
            "validation_score": (
                round(validation_score, 3)
                if validation_score is not None
                else None
            )
        }
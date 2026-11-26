
"""Compare original and fine-tuned ARES models on official AI4Mars test sets."""

import json
import sys
from pathlib import Path

import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from marsseg import CLASSES
from marsseg.metrics import confusion, summary
from marsseg.model import UNetResNet18

DATA = ROOT / "data" / "processed"
ORIGINAL = ROOT / "checkpoints" / "unet.pt"
FINETUNED = ROOT / "checkpoints" / "unet_finetuned.pt"

MEAN = 0.449 * 255
STD = 0.226 * 255


def get_device():
    return torch.device(
        "cuda" if torch.cuda.is_available() else "cpu"
    )


def to_tensor(images):
    return ((torch.from_numpy(images).float() - MEAN) / STD)[:, None]


def load_model(checkpoint, device):
    model = UNetResNet18(
        n_classes=len(CLASSES),
        pretrained=False
    ).to(device)

    state = torch.load(
        checkpoint,
        map_location=device,
        weights_only=True
    )

    model.load_state_dict(state)
    model.eval()

    return model


@torch.inference_mode()
def evaluate(model, images, labels, device):
    cm = np.zeros(
        (len(CLASSES), len(CLASSES)),
        dtype=np.int64
    )

    for i in range(0, len(images), 16):
        batch = to_tensor(images[i:i + 16]).to(device)

        predictions = model(batch).argmax(1).cpu().numpy()

        cm += confusion(
            predictions,
            labels[i:i + 16]
        )

    return summary(cm)


def main():
    if not ORIGINAL.exists():
        raise FileNotFoundError(ORIGINAL)

    if not FINETUNED.exists():
        raise FileNotFoundError(FINETUNED)

    device = get_device()

    print(f"Evaluation device: {device}")

    if device.type == "cuda":
        print(f"GPU: {torch.cuda.get_device_name(0)}")

    print("\nLoading original model...")
    original = load_model(ORIGINAL, device)

    print("Loading fine-tuned model...")
    finetuned = load_model(FINETUNED, device)

    results = {}

    for split in ("test_min3", "test_min1"):
        print(f"\nEvaluating {split}...")

        data = np.load(DATA / f"{split}.npz")

        images = data["image"]
        labels = data["label"]

        original_metrics = evaluate(
            original, images, labels, device
        )

        finetuned_metrics = evaluate(
            finetuned, images, labels, device
        )

        results[split] = {
            "images": len(images),
            "original": original_metrics,
            "finetuned": finetuned_metrics
        }

        print(f"\n{split} — {len(images)} images")

        for metric in ("mIoU", "pixel_accuracy"):
            old = original_metrics[metric]
            new = finetuned_metrics[metric]

            print(
                f"{metric}: "
                f"Original {old:.4f} | "
                f"Fine-tuned {new:.4f} | "
                f"Change {(new - old) * 100:+.2f} percentage points"
            )

        print("\nPer-class IoU:")

        for name in CLASSES:
            old = original_metrics["iou"][name]
            new = finetuned_metrics["iou"][name]

            print(
                f"{name:10s}: "
                f"Original {old:.4f} | "
                f"Fine-tuned {new:.4f} | "
                f"Change {(new - old) * 100:+.2f} points"
            )

        print("\nPer-class precision:")

        for name in CLASSES:
            old = original_metrics["precision"][name]
            new = finetuned_metrics["precision"][name]

            print(
                f"{name:10s}: "
                f"Original {old:.4f} | "
                f"Fine-tuned {new:.4f}"
            )

    output = ROOT / "results" / "model_comparison.json"
    output.parent.mkdir(exist_ok=True)

    output.write_text(json.dumps(results, indent=2))

    print(f"\nFull comparison saved to: {output}")


if __name__ == "__main__":
    main()

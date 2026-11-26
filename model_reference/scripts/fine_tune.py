
"""Fine-tune the existing ARES U-Net checkpoint."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from marsseg import CLASSES, IGNORE
from marsseg.metrics import confusion, summary
from marsseg.model import UNetResNet18


DATA = ROOT / "data" / "processed"
CHECKPOINT = ROOT / "checkpoints" / "unet.pt"
OUTPUT = ROOT / "checkpoints" / "unet_finetuned.pt"
RESULTS = ROOT / "results"

BATCH = 16
MEAN = 0.449 * 255
STD = 0.226 * 255
SEED = 42


def get_device():
    if torch.cuda.is_available():
        return torch.device("cuda")
    return torch.device("cpu")


def to_tensor(img):
    return ((torch.from_numpy(img).float() - MEAN) / STD)[:, None]


def class_weights(labels, big_rock_factor):
    counts = np.bincount(
        labels[labels != IGNORE].ravel(),
        minlength=len(CLASSES)
    ).astype(float)

    weights = 1 / np.sqrt(counts / counts.sum())

    # Reduce the big-rock weight to discourage false positives.
    weights[-1] *= big_rock_factor

    weights /= weights.mean()

    return torch.tensor(weights, dtype=torch.float32)


@torch.no_grad()
def evaluate(model, images, labels, device):
    model.eval()

    cm = np.zeros(
        (len(CLASSES), len(CLASSES)),
        dtype=np.int64
    )

    for i in range(0, len(images), 32):
        x = to_tensor(images[i:i + 32]).to(device)

        predictions = model(x).argmax(1).cpu().numpy()

        cm += confusion(predictions, labels[i:i + 32])

    return summary(cm)


def main():
    parser = argparse.ArgumentParser()

    parser.add_argument("--epochs", type=int, default=8)
    parser.add_argument("--lr", type=float, default=3e-5)
    parser.add_argument("--big-rock-weight", type=float, default=0.5)

    args = parser.parse_args()

    torch.manual_seed(SEED)
    np.random.seed(SEED)

    if not CHECKPOINT.exists():
        raise FileNotFoundError(
            f"Original checkpoint not found: {CHECKPOINT}"
        )

    print("Loading prepared dataset...")

    train_data = np.load(DATA / "train.npz")
    val_data = np.load(DATA / "val.npz")

    Xtr = train_data["image"]
    Ytr = train_data["label"]

    Xva = val_data["image"]
    Yva = val_data["label"]

    device = get_device()

    print(f"Training images: {len(Xtr)}")
    print(f"Validation images: {len(Xva)}")
    print(f"Device: {device}")

    if device.type == "cuda":
        print(f"GPU: {torch.cuda.get_device_name(0)}")

    print("\nLoading original ARES checkpoint...")

    model = UNetResNet18(
        n_classes=len(CLASSES),
        pretrained=False
    ).to(device)

    state = torch.load(
        CHECKPOINT,
        map_location=device,
        weights_only=True
    )

    model.load_state_dict(state)

    baseline = evaluate(model, Xva, Yva, device)

    print(
        f"\nOriginal validation mIoU: "
        f"{baseline['mIoU']:.4f}"
    )

    weights = class_weights(
        Ytr,
        args.big_rock_weight
    ).to(device)

    print("\nTraining class weights:")

    for name, weight in zip(CLASSES, weights):
        print(f"{name}: {weight.item():.3f}")

    optimizer = torch.optim.AdamW(
        model.parameters(),
        lr=args.lr,
        weight_decay=1e-4
    )

    steps = args.epochs * (
        (len(Xtr) + BATCH - 1) // BATCH
    )

    scheduler = torch.optim.lr_scheduler.OneCycleLR(
        optimizer,
        max_lr=args.lr,
        total_steps=steps,
        pct_start=0.1
    )

    loss_function = nn.CrossEntropyLoss(
        weight=weights,
        ignore_index=IGNORE
    )

    best = -1.0
    history = []
    start_time = time.time()

    print("\nStarting fine-tuning...\n")

    for epoch in range(1, args.epochs + 1):

        model.train()

        permutation = np.random.permutation(len(Xtr))
        total_loss = 0.0

        for i in range(0, len(permutation), BATCH):

            indices = permutation[i:i + BATCH]

            x = to_tensor(Xtr[indices])
            y = torch.from_numpy(Ytr[indices]).long()

            # Horizontal flip augmentation.
            flip = torch.rand(len(indices)) < 0.5
            x[flip] = x[flip].flip(-1)
            y[flip] = y[flip].flip(-1)

            # Mild brightness and contrast variation.
            brightness = torch.rand(
                len(indices), 1, 1, 1
            )

            contrast = torch.rand(
                len(indices), 1, 1, 1
            )

            x = (
                x * (1 + 0.2 * (contrast - 0.5))
                + 0.2 * (brightness - 0.5)
            )

            optimizer.zero_grad()

            predictions = model(x.to(device))
            loss = loss_function(
                predictions,
                y.to(device)
            )

            loss.backward()
            optimizer.step()
            scheduler.step()

            total_loss += loss.item() * len(indices)

        metrics = evaluate(model, Xva, Yva, device)

        average_loss = total_loss / len(Xtr)
        elapsed = round((time.time() - start_time) / 60, 2)

        record = {
            "epoch": epoch,
            "train_loss": average_loss,
            "val_mIoU": metrics["mIoU"],
            "val_iou": metrics["iou"],
            "val_precision": metrics["precision"],
            "val_recall": metrics["recall"],
            "minutes": elapsed
        }

        history.append(record)

        print(
            f"Epoch {epoch:2d} | "
            f"Loss: {average_loss:.4f} | "
            f"Val mIoU: {metrics['mIoU']:.4f} | "
            f"Big rock IoU: "
            f"{metrics['iou']['big rock']:.4f} | "
            f"Big rock precision: "
            f"{metrics['precision']['big rock']:.4f} | "
            f"Time: {elapsed} min",
            flush=True
        )

        if metrics["mIoU"] > best:

            best = metrics["mIoU"]

            torch.save(model.state_dict(), OUTPUT)

            print("  Best fine-tuned checkpoint saved.")

    RESULTS.mkdir(exist_ok=True)

    history_path = RESULTS / "fine_tune_history.json"

    history_path.write_text(
        json.dumps(history, indent=2)
    )

    print("\n========== FINE-TUNING COMPLETE ==========")
    print(f"Original validation mIoU: {baseline['mIoU']:.4f}")
    print(f"Best fine-tuned mIoU:     {best:.4f}")
    print(f"Fine-tuned checkpoint:   {OUTPUT}")
    print(f"Training history:        {history_path}")

    if best > baseline["mIoU"]:
        print("\nValidation mIoU improved.")
    else:
        print("\nNo validation mIoU improvement.")
        print("Keep the original ARES checkpoint.")


if __name__ == "__main__":
    main()

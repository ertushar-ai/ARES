
"""Train the U-Net on AI4Mars (256x256 Navcam images)."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import torch
from torch import nn

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from marsseg import CLASSES, IGNORE
from marsseg.metrics import confusion, summary
from marsseg.model import UNetResNet18

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "processed"
CKPT = ROOT / "checkpoints" / "unet.pt"

SEED, BATCH, LR = 42, 16, 3e-4
MEAN, STD = 0.449 * 255, 0.226 * 255


def get_device():
    if torch.cuda.is_available():
        return torch.device("cuda")
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def to_tensor(img: np.ndarray) -> torch.Tensor:
    return ((torch.from_numpy(img).float() - MEAN) / STD)[:, None]


def class_weights(labels: np.ndarray) -> torch.Tensor:
    counts = np.bincount(
        labels[labels != IGNORE].ravel(),
        minlength=len(CLASSES)
    ).astype(float)

    weights = 1 / np.sqrt(counts / counts.sum())
    return torch.tensor(weights / weights.mean(), dtype=torch.float32)


@torch.no_grad()
def evaluate(model, images, labels, device, batch: int = 32) -> dict:
    model.eval()
    cm = np.zeros((len(CLASSES), len(CLASSES)), np.int64)

    for i in range(0, len(images), batch):
        predictions = model(
            to_tensor(images[i:i + batch]).to(device)
        ).argmax(1).cpu().numpy()

        cm += confusion(predictions, labels[i:i + batch])

    return summary(cm)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--epochs", type=int, default=15)
    parser.add_argument("--limit", type=int, default=None)
    args = parser.parse_args()

    torch.manual_seed(SEED)
    rng = np.random.default_rng(SEED)

    train_data = np.load(DATA / "train.npz")
    val_data = np.load(DATA / "val.npz")

    Xtr = train_data["image"]
    Ytr = train_data["label"]
    Xva = val_data["image"]
    Yva = val_data["label"]

    if args.limit is not None:
        Xtr = Xtr[:args.limit]
        Ytr = Ytr[:args.limit]

    device = get_device()

    weights = class_weights(Ytr)

    print(f"Training images: {len(Xtr)}")
    print(f"Validation images: {len(Xva)}")
    print(f"Device: {device}")

    if device.type == "cuda":
        print(f"GPU: {torch.cuda.get_device_name(0)}")

    print(
        "Class weights: "
        + ", ".join(
            f"{name} {weight:.2f}"
            for name, weight in zip(CLASSES, weights)
        )
    )

    model = UNetResNet18(len(CLASSES)).to(device)

    optimizer = torch.optim.AdamW(
        model.parameters(),
        lr=LR,
        weight_decay=1e-4
    )

    steps = args.epochs * ((len(Xtr) + BATCH - 1) // BATCH)

    scheduler = torch.optim.lr_scheduler.OneCycleLR(
        optimizer,
        max_lr=LR,
        total_steps=steps,
        pct_start=0.1
    )

    loss_function = nn.CrossEntropyLoss(
        weight=weights.to(device),
        ignore_index=IGNORE
    )

    best = -1.0
    history = []
    start_time = time.time()

    for epoch in range(1, args.epochs + 1):
        model.train()

        permutation = rng.permutation(len(Xtr))
        total_loss = 0.0

        for i in range(0, len(permutation), BATCH):
            batch_indices = np.sort(permutation[i:i + BATCH])

            x = to_tensor(Xtr[batch_indices])
            y = torch.from_numpy(Ytr[batch_indices]).long()

            flip = torch.rand(len(batch_indices)) < 0.5
            x[flip] = x[flip].flip(-1)
            y[flip] = y[flip].flip(-1)

            x = (
                x * (1 + 0.2 * (torch.rand(len(batch_indices), 1, 1, 1) - 0.5))
                + 0.2 * (torch.rand(len(batch_indices), 1, 1, 1) - 0.5)
            )

            optimizer.zero_grad()

            predictions = model(x.to(device))
            loss = loss_function(predictions, y.to(device))

            loss.backward()
            optimizer.step()
            scheduler.step()

            total_loss += loss.item() * len(batch_indices)

        val_metrics = evaluate(model, Xva, Yva, device)

        average_loss = total_loss / len(Xtr)
        elapsed = round((time.time() - start_time) / 60, 1)

        history.append({
            "epoch": epoch,
            "train_loss": average_loss,
            "val_mIoU": val_metrics["mIoU"],
            "val_iou": val_metrics["iou"],
            "minutes": elapsed
        })

        print(
            f"Epoch {epoch:2d} | "
            f"Loss: {average_loss:.4f} | "
            f"Validation mIoU: {val_metrics['mIoU']:.4f} | "
            f"Time: {elapsed} min",
            flush=True
        )

        if val_metrics["mIoU"] > best:
            best = val_metrics["mIoU"]
            CKPT.parent.mkdir(exist_ok=True)
            torch.save(model.state_dict(), CKPT)
            print("  Best model checkpoint saved.")

    (ROOT / "results").mkdir(exist_ok=True)

    (ROOT / "results" / "train_history.json").write_text(
        json.dumps(history, indent=1)
    )

    print(f"\nBest validation mIoU: {best:.4f}")
    print(f"Checkpoint: {CKPT}")


if __name__ == "__main__":
    main()

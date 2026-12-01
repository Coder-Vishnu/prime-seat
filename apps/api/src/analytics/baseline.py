"""
apps/api/src/analytics/baseline.py
Deterministic baseline initialization & checkpoint persistence for SeatChurnClassifier.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
import torch

from analytics.model import FeatureVectorBuilder, SeatChurnClassifier, build_loss_criterion

logger = logging.getLogger("PrimeSeatAPI.Model")

DEFAULT_BASELINE_PATH = Path(__file__).resolve().parents[2] / "models" / "churn_baseline.pt"


def _build_synthetic_calibration_batch(num_samples: int = 256) -> tuple[torch.Tensor, torch.Tensor]:
    """Generates a deterministic, domain-calibrated dataset reflecting AMC seat-churn priors."""
    gen = torch.Generator().manual_seed(42)
    features = []
    targets = []
    base_time = datetime(2026, 12, 18, 18, 30, tzinfo=timezone.utc)

    for i in range(num_samples):
        is_prime = (i % 3) != 0
        delta_min = float((i * 19) % 480)
        occ_ratio = 0.55 + 0.40 * ((i % 10) / 10.0)
        row_idx = 4 + (i % 6) if is_prime else (i % 12)
        col_idx = 10 + (i % 6) if is_prime else (i % 20)
        fmt = "DOLBY_CINEMA" if i % 2 == 0 else "IMAX_LASER"
        hist_sim = 0.72 if is_prime else 0.38
        cluster = 0.85 if is_prime else 0.45

        vec = FeatureVectorBuilder.extract_features(
            row_idx=row_idx,
            col_idx=col_idx,
            max_rows=14,
            max_cols=24,
            is_prime_row=is_prime,
            screen_format=fmt,
            delta_minutes=delta_min,
            screening_time=base_time + timedelta(hours=i % 6),
            occupancy_ratio=occ_ratio,
            historical_sim=hist_sim,
            cluster_density=cluster,
        )
        # Higher churn prior close to showtime on prime seats in packed auditoriums
        urgency = max(0.0, 1.0 - (delta_min / 360.0))
        prob_signal = 0.12 + (0.28 * urgency) + (0.18 if is_prime else 0.0) + (0.12 * (occ_ratio - 0.5))
        noise = (torch.rand(1, generator=gen).item() - 0.5) * 0.15
        label = 1.0 if (prob_signal + noise) > 0.52 else 0.0
        features.append(vec)
        targets.append([label])

    return torch.tensor(features, dtype=torch.float32), torch.tensor(targets, dtype=torch.float32)


def load_or_create_baseline_model(
    checkpoint_path: Optional[Path] = None,
    save_if_missing: bool = True,
) -> SeatChurnClassifier:
    """Loads the baseline SeatChurnClassifier checkpoint, or trains and caches one deterministically."""
    ckpt = checkpoint_path or DEFAULT_BASELINE_PATH
    model = SeatChurnClassifier(input_dim=16, hidden_dim=64, dropout_rate=0.2)

    if ckpt.exists():
        state = torch.load(str(ckpt), map_location="cpu", weights_only=True)
        model.load_state_dict(state)
        model.eval()
        return model

    torch.manual_seed(42)
    x_train, y_train = _build_synthetic_calibration_batch()
    criterion = build_loss_criterion(pos_weight_value=4.5)
    optimizer = torch.optim.Adam(model.parameters(), lr=0.02)

    model.train()
    for _ in range(35):
        optimizer.zero_grad()
        logits = model(x_train)
        loss = criterion(logits, y_train)
        loss.backward()
        optimizer.step()

    model.eval()
    if save_if_missing:
        ckpt.parent.mkdir(parents=True, exist_ok=True)
        torch.save(model.state_dict(), str(ckpt))
        logger.info("Saved baseline PyTorch churn checkpoint to %s", ckpt)

    return model

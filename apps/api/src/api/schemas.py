"""
apps/api/src/api/schemas.py
Pydantic v2 HTTP request/response schemas for the Prime Seat FastAPI backend.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

AlertModeType = Literal["ANY_SEAT", "CONSECUTIVE_GROUP"]


class HealthResponse(BaseModel):
    """Liveness and dependency readiness status."""
    status: Literal["ok", "degraded"]
    service: str = "prime-seat-api"
    version: str = "12.0.0"
    redis_connected: bool
    model_loaded: bool
    timestamp: str


class DaemonStatusResponse(BaseModel):
    """Live telemetry for the background Playwright scraping daemon."""
    online: bool
    status: str
    last_heartbeat: Optional[str] = None
    interval_seconds: Optional[int] = None
    adaptive: Optional[bool] = None
    scrape_queue_depth: int = 0
    watched_showtimes: List[str] = Field(default_factory=list)


class AlertRecordModel(BaseModel):
    """Canonical saved alert record stored in Redis under prime-seat:alert:{id}."""
    model_config = ConfigDict(extra="allow")

    id: str
    userId: str
    showtimeId: str
    movieTitle: str = "Movie"
    showDate: str = ""
    showtime: str = ""
    format: str = ""
    theatreName: str = "AMC Tysons Corner 16"
    auditoriumName: str = ""
    row: str
    seatNumber: int
    seatKey: str
    isPrime: bool = False
    dropProbability: Optional[float] = None
    status: Literal["ARMED", "DROPPED", "EXPIRED"] = "ARMED"
    topic: str = "prime-seat-alerts"
    alertMode: AlertModeType = "ANY_SEAT"
    minGroupSize: Optional[int] = Field(default=None, ge=2, le=20)
    groupId: Optional[str] = None
    createdAt: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    triggeredAt: Optional[str] = None


class AlertCreateRequest(BaseModel):
    """Incoming payload to arm/save one seat alert."""
    model_config = ConfigDict(extra="ignore")

    id: Optional[str] = None
    userId: str = Field(..., min_length=1, max_length=64)
    showtimeId: str = Field(..., pattern=r"^\d+$")
    movieTitle: str = "Movie"
    showDate: str = ""
    showtime: str = ""
    format: str = ""
    theatreName: str = "AMC Tysons Corner 16"
    auditoriumName: str = ""
    row: str = Field(..., pattern=r"^[A-Z]{1,2}$")
    seatNumber: int = Field(..., ge=1, le=50)
    isPrime: bool = False
    dropProbability: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    status: Literal["ARMED", "DROPPED", "EXPIRED"] = "ARMED"
    topic: str = "prime-seat-alerts"
    alertMode: AlertModeType = "ANY_SEAT"
    minGroupSize: Optional[int] = Field(default=None, ge=2, le=20)
    groupId: Optional[str] = Field(default=None, max_length=128)
    createdAt: Optional[str] = None
    triggeredAt: Optional[str] = None

    @field_validator("row", mode="before")
    @classmethod
    def normalize_row(cls, value: Any) -> str:
        return str(value).strip().upper()

    @model_validator(mode="after")
    def ensure_group_defaults(self) -> "AlertCreateRequest":
        if self.alertMode == "CONSECUTIVE_GROUP" and self.minGroupSize is None:
            self.minGroupSize = 2
        return self


class AlertDeleteItem(BaseModel):
    """Single item target for disarm/delete operations."""
    id: Optional[str] = None
    userId: Optional[str] = None
    showtimeId: Optional[str] = None
    row: Optional[str] = None
    seatNumber: Optional[int] = Field(default=None, ge=1, le=50)

    @field_validator("row", mode="before")
    @classmethod
    def normalize_row(cls, value: Any) -> Optional[str]:
        if value is None:
            return None
        return str(value).strip().upper()


class AlertDeleteRequest(AlertDeleteItem):
    """Request to disarm and remove one or more saved alerts."""
    items: Optional[List[AlertDeleteItem]] = None


class AlertListResponse(BaseModel):
    """Response envelope matching /api/alerts contract."""
    success: bool = True
    alerts: List[AlertRecordModel] = Field(default_factory=list)


class AlertSaveResponse(BaseModel):
    """Response envelope returned after saving one or more alerts."""
    success: bool = True
    count: int
    alerts: List[AlertRecordModel]


class AlertWatchersResponse(BaseModel):
    """Showtime watcher hash lookup response."""
    success: bool = True
    watchers: Dict[str, Any] = Field(default_factory=dict)


class AlertDeleteResponse(BaseModel):
    """Response returned after deleting one or more alerts."""
    success: bool = True
    removedId: Optional[str] = None
    removedCount: int = 0


class SeatChurnInput(BaseModel):
    """Single seat feature input for batched PyTorch churn scoring."""
    row: str = Field(..., pattern=r"^[A-Z]{1,2}$")
    number: int = Field(..., ge=1, le=50)
    is_prime: bool = False
    grid_row: Optional[int] = Field(default=None, ge=0, le=35)
    grid_col: Optional[int] = Field(default=None, ge=0, le=50)

    @field_validator("row", mode="before")
    @classmethod
    def uppercase_row(cls, value: Any) -> str:
        return str(value).strip().upper()


class ChurnScoreRequest(BaseModel):
    """Batch inference request sent from Next.js or API clients to PyTorch."""
    showtimeId: str = Field(..., min_length=1, max_length=64)
    screenFormat: str = "DOLBY_CINEMA"
    totalSeats: int = Field(..., ge=1, le=450)
    occupiedSeats: int = Field(..., ge=0, le=450)
    maxRows: int = Field(default=14, ge=1, le=35)
    maxCols: int = Field(default=24, ge=1, le=50)
    deltaMinutes: float = Field(default=120.0, ge=0.0, le=20160.0)
    screeningTime: Optional[datetime] = None
    seats: List[SeatChurnInput] = Field(..., min_length=1, max_length=450)


class ChurnScoreResponse(BaseModel):
    """Batched PyTorch inference result keyed by alphanumeric seat (e.g., 'E9')."""
    showtimeId: str
    modelVersion: str = "SeatChurnClassifier-v1"
    inferenceMs: float
    scores: Dict[str, float]


class SeatIngestItem(BaseModel):
    """Individual seat entry in live snapshot ingest payload."""
    model_config = ConfigDict(extra="allow")

    row: str = Field(..., pattern=r"^[A-Z]{1,2}$")
    number: int = Field(..., ge=1, le=50)
    status: Literal["AVAILABLE", "OCCUPIED", "BLOCKED"] = "OCCUPIED"
    seat_type: str = "Recliner"
    is_prime: bool = False

    @field_validator("row", mode="before")
    @classmethod
    def uppercase_row(cls, value: Any) -> str:
        return str(value).strip().upper()


class SeatIngestRequest(BaseModel):
    """Typed ingestion contract enforcing physical capacity and key bounds."""
    showtimeId: str = Field(..., pattern=r"^\d{4,20}$")
    movieTitle: str = "AMC Presentation"
    auditoriumName: Optional[str] = None
    screenFormat: str = "STANDARD"
    totalSeats: Optional[int] = Field(default=None, ge=1, le=450)
    occupiedSeats: Optional[int] = Field(default=None, ge=0, le=450)
    availableSeats: Optional[int] = Field(default=None, ge=0, le=450)
    occupiedSeatKeys: List[str] = Field(default_factory=list, max_length=450)
    seats: List[SeatIngestItem] = Field(default_factory=list, max_length=450)

    @field_validator("occupiedSeatKeys")
    @classmethod
    def validate_seat_keys(cls, keys: List[str]) -> List[str]:
        pattern = re.compile(r"^[A-Z]{1,2}-?\d{1,2}$")
        cleaned = []
        for k in keys:
            norm = str(k).strip().upper()
            if not pattern.match(norm):
                raise ValueError(f"Invalid seat key '{k}' in occupiedSeatKeys")
            cleaned.append(norm)
        return cleaned


class SeatIngestResponse(BaseModel):
    """Confirmation returned after writing a sanitized live snapshot to Redis."""
    success: bool = True
    showtimeId: str
    totalSeats: int
    occupiedSeats: int
    message: str


class RefreshQueueResponse(BaseModel):
    """Confirmation returned when queueing an on-demand showtime scrape."""
    success: bool = True
    showtimeId: str
    queued: bool
    queueDepth: int

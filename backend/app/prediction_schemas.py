"""HTTP schemas for the frozen single-record inference contract."""

import json
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel, ConfigDict, Field, NaiveDatetime, StringConstraints, create_model,
    field_validator, model_validator,
)

from .config import ROOT


class StrictObject(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


PORTABLE_SCHEMA = json.loads(
    (ROOT / "ml/results/inference_schema.json").read_text(encoding="utf-8")
)
APC_FEATURES = PORTABLE_SCHEMA["apc_features"]
MODEL_COLUMNS = PORTABLE_SCHEMA["required_columns"]
Sensor = Annotated[float, Field(strict=True, allow_inf_nan=False)]
Text = Annotated[str, StringConstraints(strict=True, pattern=r"^[^\x00]*$")]
Equipment = Annotated[Text, Field(max_length=255)]


class InputRecord(StrictObject):
    equipment: Equipment | None

    @field_validator("equipment", mode="before")
    @classmethod
    def normalize_equipment(cls, value):
        return (value.strip() or None) if isinstance(value, str) else value

    @model_validator(mode="after")
    def require_observed_sensor(self) -> Self:
        if all(getattr(self, key) is None for key in APC_FEATURES):
            raise ValueError("At least one observed APC measurement is required")
        return self


WaferInputs = create_model(
    "WaferInputs", __base__=InputRecord,
    **{key: (Sensor | None, ...) for key in APC_FEATURES},
)


class SourceMetadata(StrictObject):
    namespace: Annotated[Text, Field(min_length=1)] | None = None
    source_wafer_id: Annotated[Text, Field(min_length=1)] | None = None
    lot: Text | None = None
    bat_id: Text | None = None
    machine: Text | None = None
    runstart: NaiveDatetime | None = None
    runend: NaiveDatetime | None = None

    @model_validator(mode="after")
    def require_identity_pair(self) -> Self:
        if (self.namespace is None) != (self.source_wafer_id is None):
            raise ValueError("Supply namespace and source_wafer_id together")
        return self


class PredictionRequest(StrictObject):
    inputs: WaferInputs
    source_metadata: SourceMetadata = Field(default_factory=SourceMetadata)


class Properties(StrictObject):
    mean_thickness: Annotated[Sensor, Field(gt=0)]
    mean_resistance: Annotated[Sensor, Field(gt=0)]


class InputWarnings(StrictObject):
    has_warning: bool
    codes: list[str]
    missing_apc_inputs: int
    extreme_apc_inputs: int
    constant_feature_deviations: int
    previously_unobserved_features: int
    calibrated_uncertainty: Literal[False]


class BatchRecord(StrictObject):
    row_index: Annotated[int, Field(ge=0)]
    equipment: str | None
    predictions: Properties
    warnings: InputWarnings


class PredictedRecord(BatchRecord):
    row_index: Literal[0]


# These fixed parts of the v1.0.0 envelope are checked on creation and
# restored on replay. All input-dependent output is read from the database.
INTERPRETATION = "Virtual metrology estimates for engineering review; not wafer acceptance decisions."


class BatchInferenceResult(StrictObject):
    model_version: Literal["1.0.0"]
    record_count: Annotated[int, Field(ge=1)]
    output_scale: Literal["dataset_units"]
    interpretation: Literal[INTERPRETATION]
    records: list[BatchRecord]


class InferenceResult(BatchInferenceResult):
    record_count: Literal[1]
    records: Annotated[list[PredictedRecord], Field(min_length=1, max_length=1)]


class PredictionResponse(InferenceResult):
    job_id: UUID
    wafer_id: UUID
    prediction_id: UUID

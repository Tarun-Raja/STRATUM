"""HTTP contract and integrity checks for the trusted engine's local evidence."""

import re
from math import isfinite
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Query
from pydantic import BeforeValidator, Field

from ml.inference import PredictionError

from .errors import ApiError
from .model_runtime import ModelRuntime
from .prediction_schemas import (
    APC_FEATURES, INTERPRETATION, MODEL_COLUMNS, InferenceResult, InputWarnings, Properties, Sensor, StrictObject,
)


def require_integer(value: int | str) -> int | str:
    if isinstance(value, str) and not re.fullmatch(r"[0-9]+", value):
        raise ValueError("Use an integer from 1 to 20")
    return value


TopFeatureCount = Annotated[int, BeforeValidator(require_integer), Query(ge=1, le=20)]

LIMITATIONS = (
    "Positive and negative contributions describe how the fitted model output moves relative to the base prediction.",
    "Contributions are for model interpretation. Engineering control recommendations are outside their scope.",
    "Predictions and contributions use dataset units. Verified physical units are unavailable.",
    "Neither a prediction nor its explanation is a wafer acceptance decision.",
)


class FeatureContribution(StrictObject):
    feature: str
    input_value: Sensor | str | None
    input_missing: bool
    contribution: Sensor
    absolute_contribution: Annotated[Sensor, Field(ge=0)]
    direction: Literal["increases_prediction", "decreases_prediction", "neutral"]


class TargetExplanation(StrictObject):
    target: Literal["mean_thickness", "mean_resistance"]
    method: Literal["XGBoost native TreeSHAP"]
    output_scale: Literal["Original dataset target scale"]
    aggregation: Literal["Sum of transformed-feature attributions by originating raw input"]
    base_prediction: Sensor
    prediction: Annotated[Sensor, Field(gt=0)]
    total_feature_contribution: Sensor
    top_features: list[FeatureContribution]
    other_feature_contribution: Sensor
    reconstructed_prediction: Sensor
    reconstruction_error: Annotated[Sensor, Field(ge=0)]
    interpretation_warning: Literal["Feature contributions explain model behaviour, not physical causality."]


class TargetExplanations(StrictObject):
    mean_thickness: TargetExplanation
    mean_resistance: TargetExplanation


class EngineExplanation(InferenceResult):
    explanations: TargetExplanations
    interpretation_restrictions: list[str]


class ExplanationResponse(StrictObject):
    wafer_id: UUID
    prediction_id: UUID
    model_version: Literal["1.0.0"]
    top_n: Annotated[int, Field(ge=1, le=20)]
    output_scale: Literal["dataset_units"]
    predictions: Properties
    warnings: InputWarnings
    explanations: TargetExplanations
    interpretation: Literal[INTERPRETATION]
    interpretation_restrictions: list[str]


def within(actual: float, expected: float, *, rtol: float, atol: float) -> bool:
    return isfinite(actual) and abs(actual - expected) <= atol + rtol * abs(expected)


def validate_target(evidence: TargetExplanation, target: str, stored: float, recomputed: float, top_n: int) -> None:
    # The absolute allowance scales with the target's own dataset units.
    if (
        evidence.target != target
        or not within(recomputed, stored, rtol=1e-10, atol=1e-15)
        or not within(evidence.prediction, stored, rtol=1e-6, atol=1e-10)
        or len(evidence.top_features) != top_n
    ):
        raise ValueError("Explanation does not match the stored prediction")

    names = set()
    previous = float("inf")
    for item in evidence.top_features:
        value = item.contribution
        direction = "increases_prediction" if value > 0 else "decreases_prediction" if value < 0 else "neutral"
        if (
            item.feature not in MODEL_COLUMNS or item.feature in names
            or item.absolute_contribution != abs(value) or abs(value) > previous
            or item.direction != direction or item.input_missing != (item.input_value is None)
        ):
            raise ValueError("Invalid feature contribution")
        names.add(item.feature)
        previous = abs(value)

    leading = sum(item.contribution for item in evidence.top_features)
    other = evidence.other_feature_contribution
    reconstructed = evidence.base_prediction + leading + other
    residual = abs(evidence.prediction - reconstructed)
    # Repeat the engine's arithmetic for the reported fields, then allow its
    # evaluated prediction residual, which includes XGBoost float precision.
    if (
        other != evidence.total_feature_contribution - leading
        or reconstructed != evidence.reconstructed_prediction
        or residual != evidence.reconstruction_error
        or not within(reconstructed, evidence.prediction, rtol=1e-5, atol=1e-10)
        or not within(reconstructed, stored, rtol=1e-5, atol=1e-10)
    ):
        raise ValueError("Invalid additive reconstruction")


def explain_prediction(
    runtime: ModelRuntime, wafer_id: UUID, prediction_id: UUID, model_version: str, top_n: int,
    apc_inputs: dict, equipment: str | None, mean_thickness: float, mean_resistance: float,
) -> ExplanationResponse:
    try:
        stored = Properties(mean_thickness=mean_thickness, mean_resistance=mean_resistance)
        if not isinstance(apc_inputs, dict) or apc_inputs.keys() != set(APC_FEATURES):
            raise ValueError("Invalid stored APC snapshot")
        inputs = {name: equipment if name == "equipment" else apc_inputs[name] for name in MODEL_COLUMNS}
        result = EngineExplanation.model_validate(runtime.explain_one_sync(inputs, top_n, model_version))
        if result.model_version != model_version:
            raise ValueError("Explanation model version mismatch")
        record = result.records[0]
        for target in Properties.model_fields:
            validate_target(
                getattr(result.explanations, target), target,
                getattr(stored, target), getattr(record.predictions, target), top_n,
            )
    except (ValueError, PredictionError, AssertionError, ArithmeticError):
        raise ApiError(500, "explanation_invalid", "A consistent explanation could not be generated") from None

    return ExplanationResponse(
        wafer_id=wafer_id, prediction_id=prediction_id, model_version=result.model_version,
        top_n=top_n, output_scale=result.output_scale, predictions=stored, warnings=record.warnings,
        explanations=result.explanations, interpretation=result.interpretation,
        interpretation_restrictions=[*result.interpretation_restrictions, *LIMITATIONS],
    )

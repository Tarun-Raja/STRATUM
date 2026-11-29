"""Public projection of the process-local trusted model evidence."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, FiniteFloat

from .auth import get_current_user
from .errors import ApiError, ErrorResponse
from .models import User

Target = Literal["mean_thickness", "mean_resistance"]
CurrentUser = Annotated[User, Depends(get_current_user)]
router = APIRouter(prefix="/api/v1/models", tags=["models"], responses={
    code: {"model": ErrorResponse} for code in (401, 500, 503)
})


class InputRequirements(BaseModel):
    required_columns: list[str]
    apc_feature_count: int
    apc_values: Literal["finite_number_or_null"] = "finite_number_or_null"
    equipment_values: Literal["string_or_null"] = "string_or_null"
    unknown_equipment_policy: Literal["allow_with_warning"]
    all_apc_missing_policy: Literal["reject_record"]
    unexpected_columns_policy: Literal["reject"]
    numeric_string_policy: Literal["reject"]
    duplicate_columns_policy: Literal["reject"]
    missing_columns_policy: Literal["reject"]


class TargetConfiguration(BaseModel):
    name: str
    algorithm: str
    include_equipment: bool
    input_columns: list[str]
    missing_strategy: str


class EvaluationMetrics(BaseModel):
    mae: FiniteFloat = Field(validation_alias="Final Test MAE")
    rmse: FiniteFloat = Field(validation_alias="Final Test RMSE")
    r2: FiniteFloat = Field(validation_alias="Final Test R2")
    mape_percent: FiniteFloat = Field(validation_alias="Final Test MAPE (%)")
    bias: FiniteFloat = Field(validation_alias="Final Test Bias")
    non_positive_predictions: int = Field(validation_alias="Non-Positive Predictions")


class BaselineComparison(BaseModel):
    name: str = Field(validation_alias="Reference Baseline")
    mae: FiniteFloat = Field(validation_alias="Baseline MAE")
    mae_improvement_percent: FiniteFloat = Field(validation_alias="MAE Improvement (%)")


class BootstrapInterval(BaseModel):
    target: Target = Field(validation_alias="Target")
    model: str = Field(validation_alias="Model")
    metric: Literal["MAE", "RMSE", "R2", "MAPE (%)", "Bias"] = Field(validation_alias="Metric")
    point_estimate: FiniteFloat = Field(validation_alias="Point Estimate")
    lower: FiniteFloat = Field(validation_alias="Lower CI")
    upper: FiniteFloat = Field(validation_alias="Upper CI")
    valid_replicates: int = Field(validation_alias="Valid Replicates")
    clusters: int = Field(validation_alias="Clusters")


class BootstrapSummary(BaseModel):
    scope: Literal["aggregate_evaluation_metrics"] = "aggregate_evaluation_metrics"
    primary_cluster: str
    method: str
    repetitions: int
    confidence_level: FiniteFloat
    intervals: list[BootstrapInterval]


class FinalEvaluation(BaseModel):
    partition: str
    sample_count: int
    metrics: dict[Target, EvaluationMetrics]
    reference_baselines: dict[Target, BaselineComparison]
    bootstrap: BootstrapSummary | None


class GlobalImportance(BaseModel):
    feature: str = Field(validation_alias="Feature")
    mean_absolute_contribution: FiniteFloat = Field(validation_alias="Mean Absolute Contribution")
    mean_signed_contribution: FiniteFloat = Field(validation_alias="Mean Signed Contribution")
    relative_importance_percent: FiniteFloat = Field(validation_alias="Relative Importance (%)")


class GlobalExplainability(BaseModel):
    population: str
    sample_count: int
    method: str
    interpretation_warning: str
    top_features: dict[Target, list[GlobalImportance]]


class ModelInformation(BaseModel):
    model_version: str
    targets: list[Target]
    output_scale: Literal["dataset_units"]
    physical_unit_verified: Literal[False]
    input_requirements: InputRequirements
    target_configurations: dict[Target, TargetConfiguration]
    final_evaluation: FinalEvaluation
    global_explainability: GlobalExplainability | None
    intended_use: str
    prediction_time: str
    limitations: list[str]


@router.get("/current")
def current_model(request: Request, user: CurrentUser) -> ModelInformation:
    engine = request.app.state.runtime.engine
    if engine is None:
        raise ApiError(503, "model_unavailable", "Trusted model unavailable")

    info = engine.get_model_information()
    metadata, schema = info["metadata"], info["input_schema"]
    targets = info["targets"]
    comparisons = {entry["Target"]: entry for entry in info["final_performance"]}
    # The engine interface projects the comparison only. Read supplementary
    # fields from the same verified evaluation already loaded in memory.
    evaluation = engine.evaluation
    bootstrap = None
    if evaluation.get("bootstrap_configuration") and evaluation.get("bootstrap_intervals"):
        bootstrap = BootstrapSummary(
            **evaluation["bootstrap_configuration"],
            intervals=[BootstrapInterval.model_validate(row) for row in evaluation["bootstrap_intervals"]],
        )

    global_summary = None
    explanation = info["global_explainability"]
    if explanation:
        global_summary = GlobalExplainability(
            population=explanation["explanation_population"], sample_count=explanation["records"],
            method=explanation["method"], interpretation_warning=explanation["interpretation_warning"],
            top_features={
                target: [
                    GlobalImportance.model_validate(row)
                    for row in explanation["targets"][target]["global_importance"][:10]
                ]
                for target in targets
            },
        )

    return ModelInformation(
        model_version=info["model_version"],
        targets=targets,
        output_scale=schema["output_targets"][targets[0]]["output_scale"],
        physical_unit_verified=schema["output_targets"][targets[0]]["physical_unit_verified"],
        input_requirements=InputRequirements(
            required_columns=schema["required_columns"], apc_feature_count=schema["apc_feature_count"],
            unknown_equipment_policy=schema["fields"]["equipment"]["unknown_category_policy"],
            all_apc_missing_policy=schema["all_apc_missing_policy"],
            unexpected_columns_policy=schema["unexpected_columns_policy"],
            numeric_string_policy=schema["numeric_string_policy"],
            duplicate_columns_policy=schema["duplicate_columns_policy"],
            missing_columns_policy=schema["missing_columns_policy"],
        ),
        target_configurations={
            target: TargetConfiguration(
                name=config["name"], algorithm=config["algorithm"], include_equipment=config["include_equipment"],
                input_columns=evaluation["input_columns"][target], missing_strategy=config["parameters"]["missing_strategy"],
            )
            for target, config in metadata["model_configurations"].items() if target in targets
        },
        final_evaluation=FinalEvaluation(
            partition=evaluation["evaluation_partition"], sample_count=evaluation["partition_summary"]["final_test_records"],
            metrics={target: EvaluationMetrics.model_validate(comparisons[target]) for target in targets},
            reference_baselines={target: BaselineComparison.model_validate(comparisons[target]) for target in targets},
            bootstrap=bootstrap,
        ),
        global_explainability=global_summary,
        intended_use=metadata["intended_use"],
        prediction_time=metadata["prediction_time"],
        limitations=evaluation["limitations"],
    )

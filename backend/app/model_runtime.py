"""Process-local lifecycle for the fixed, trusted model bundle."""

import logging
from contextlib import contextmanager
from threading import BoundedSemaphore, Lock

from anyio import to_thread

from ml.inference import StratumInferenceEngine
from ml.model_registry import read_json

from .config import ROOT
from .errors import ApiError

logger = logging.getLogger(__name__)
MODEL_VERSION = "1.0.0"
BUNDLE_PATH = ROOT / "ml" / "artifacts" / MODEL_VERSION


class ModelRuntime:
    def __init__(self):
        self.engine: StratumInferenceEngine | None = None
        self._attempted = False
        self._load_lock = Lock()
        self._inference_slot = BoundedSemaphore(1)

    def load(self) -> None:
        with self._load_lock:
            if self._attempted:
                return
            self._attempted = True
            try:
                manifest = read_json(BUNDLE_PATH / "manifest.json")
                if manifest["model_version"] != MODEL_VERSION:
                    raise ValueError("Unexpected model version")
                engine = StratumInferenceEngine(BUNDLE_PATH)
                if engine.model_version != MODEL_VERSION:
                    raise ValueError("Unexpected loaded model version")
                self.engine = engine
            except Exception as error:
                logger.error("Trusted model startup failed (%s)", type(error).__name__)

    @property
    def ready(self) -> bool:
        return self.engine is not None

    @contextmanager
    def inference_slot(self):
        if self.engine is None:
            raise ApiError(503, "model_unavailable", "Trusted model unavailable")
        if not self._inference_slot.acquire(blocking=False):
            raise ApiError(503, "model_busy", "Inference capacity is in use")
        try:
            yield self.engine
        finally:
            self._inference_slot.release()

    def predict_one_sync(self, inputs):
        with self.inference_slot() as engine:
            return engine.predict_one(inputs)

    def predict_batch_sync(self, frame):
        with self.inference_slot() as engine:
            return engine.predict_batch(frame)

    def explain_one_sync(self, inputs, top_n, model_version):
        with self.inference_slot() as engine:
            if engine.model_version != model_version:
                raise ApiError(409, "model_version_mismatch", "Stored prediction requires a different model version")
            return engine.explain_one(inputs, top_n=top_n)

    async def predict_one(self, inputs):
        return await to_thread.run_sync(self.predict_one_sync, inputs)


runtime = ModelRuntime()

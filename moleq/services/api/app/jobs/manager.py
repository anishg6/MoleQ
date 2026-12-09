"""Bounded local job executor: queued → running → succeeded | failed | nonconverged | cancelled.
Each job runs in its own spawned process; cancel terminates it and never publishes partial results."""
from __future__ import annotations

import datetime as _dt
import multiprocessing as mp
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from ..artifacts.store import Store
from ..config import DEFAULT_THREADS, JOB_TIMEOUT_S, MAX_CONCURRENT_JOBS
from .worker import run_job


def _now() -> str:
    return _dt.datetime.now(_dt.timezone.utc).isoformat()


@dataclass
class Job:
    id: str
    operation: str
    input_hash: str
    request: Dict[str, Any]
    status: str = "queued"
    stage: str = "queued"
    created_at: str = field(default_factory=_now)
    updated_at: str = field(default_factory=_now)
    result_id: Optional[str] = None
    error: Optional[Dict[str, Any]] = None
    diagnostics: List[str] = field(default_factory=list)
    cancel_requested: bool = False

    def envelope(self) -> Dict[str, Any]:
        env: Dict[str, Any] = {"schemaVersion": 1, "id": self.id, "operation": self.operation, "status": self.status,
                               "inputHash": self.input_hash, "createdAt": self.created_at, "updatedAt": self.updated_at, "stage": self.stage}
        if self.result_id and self.status == "succeeded":
            env["resultId"] = self.result_id
        if self.error and self.status in ("failed", "nonconverged", "cancelled"):
            env["error"] = self.error
        if self.diagnostics:
            env["diagnostics"] = self.diagnostics
        return env


class JobManager:
    def __init__(self, store: Store, max_concurrent: int = MAX_CONCURRENT_JOBS) -> None:
        self.store = store
        self.jobs: Dict[str, Job] = {}
        self.lock = threading.Lock()
        self.slots = threading.Semaphore(max_concurrent)
        self.ctx = mp.get_context("spawn")

    def _set(self, job: Job, **kw: Any) -> None:
        with self.lock:
            for k, v in kw.items():
                setattr(job, k, v)
            job.updated_at = _now()

    def submit(self, request: Dict[str, Any], input_hash: str, cached_result_id: Optional[str]) -> Job:
        job = Job(id=f"job-{uuid.uuid4().hex[:12]}", operation=request["operation"], input_hash=input_hash, request=request)
        with self.lock:
            self.jobs[job.id] = job
        if cached_result_id:
            self._set(job, status="succeeded", stage="reused identical result", result_id=cached_result_id,
                      diagnostics=["Identical input (same hash) was already computed; the stored result was reused."])
            return job
        threading.Thread(target=self._run, args=(job,), daemon=True).start()
        return job

    def get(self, job_id: str) -> Optional[Job]:
        with self.lock:
            return self.jobs.get(job_id)

    def cancel(self, job: Job) -> None:
        with self.lock:
            if job.status in ("queued", "running"):
                job.cancel_requested = True
                job.status = "cancelling" if job.status == "running" else job.status
                job.updated_at = _now()

    def _run(self, job: Job) -> None:
        while not self.slots.acquire(timeout=0.2):
            if job.cancel_requested:
                self._cancelled(job)
                return
        try:
            if job.cancel_requested:
                self._cancelled(job)
                return
            self._set(job, status="running", stage="starting worker")
            parent, child = self.ctx.Pipe(duplex=False)
            threads = int((job.request.get("resources") or {}).get("threads", DEFAULT_THREADS))
            proc = self.ctx.Process(target=run_job, args=(job.request, str(self.store.root), child, threads), daemon=True)
            proc.start()
            child.close()
            started = time.monotonic()
            outcome = None
            while outcome is None:
                if job.cancel_requested:
                    proc.terminate()
                    proc.join(5)
                    self._cancelled(job)
                    return
                if time.monotonic() - started > JOB_TIMEOUT_S:
                    proc.terminate()
                    proc.join(5)
                    self._set(job, status="failed", stage="timed out", error={"code": "RESOURCE_LIMIT", "message": f"Job exceeded the {JOB_TIMEOUT_S} s time limit.", "recoverable": True})
                    return
                if parent.poll(0.1):
                    try:
                        msg = parent.recv()
                    except EOFError:
                        msg = ("error", "failed", {"code": "ENGINE_ERROR", "message": "Worker exited unexpectedly.", "recoverable": True})
                    if msg[0] == "stage":
                        self._set(job, stage=msg[1])
                    else:
                        outcome = msg
                elif not proc.is_alive() and not parent.poll(0):
                    outcome = ("error", "failed", {"code": "ENGINE_ERROR", "message": f"Worker exited with code {proc.exitcode}.", "recoverable": True})
            proc.join(5)
            if job.cancel_requested:
                self._cancelled(job)  # cancellation wins; any written result is not published by this job
            elif outcome[0] == "done":
                self._set(job, status="succeeded", stage="done", result_id=outcome[1])
            else:
                self._set(job, status=outcome[1], stage="failed" if outcome[1] == "failed" else "not converged", error=outcome[2])
        finally:
            self.slots.release()

    def _cancelled(self, job: Job) -> None:
        self._set(job, status="cancelled", stage="cancelled", error={"code": "CANCELLED", "message": "Cancelled by user. No result was published.", "recoverable": True})

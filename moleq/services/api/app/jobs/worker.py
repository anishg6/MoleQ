"""Job worker executed in a separate (spawned) process so cancellation can terminate it.
Heavy imports happen inside run_job, after thread limits are set."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict


def run_job(request: Dict[str, Any], data_dir: str, conn, threads: int) -> None:
    for var in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
        os.environ[var] = str(threads)
    try:
        from ..artifacts.store import Store
        from ..errors import ApiError

        store = Store(Path(data_dir))

        def stage(s: str) -> None:
            conn.send(("stage", s))

        try:
            if request["operation"] == "orbitals.generate":
                from ..electronic_structure.rhf import run_rhf
                rec = run_rhf(request, store, stage)
            else:
                from ..hamiltonian.service import generate
                rec = generate(request, store, stage)
            conn.send(("done", rec["id"]))
        except ApiError as e:
            status = "nonconverged" if e.code == "SCF_NONCONVERGED" else "failed"
            conn.send(("error", status, e.to_dict()))
        except Exception as e:  # unexpected engine failure: report, no traceback to UI
            import traceback
            (Path(data_dir) / "logs").mkdir(parents=True, exist_ok=True)
            with open(Path(data_dir) / "logs" / "worker.log", "a") as f:
                f.write(traceback.format_exc() + "\n")
            conn.send(("error", "failed", {"code": "ENGINE_ERROR", "message": f"Engine error: {type(e).__name__}. See the local log for details.", "recoverable": True}))
    finally:
        conn.close()

"""Service configuration. Local-only by design: loopback binding, restricted origins, explicit caps."""
from __future__ import annotations

import os
from pathlib import Path

APP_VERSION = "0.1.0"
ADAPTER_VERSION = "moleq-pyscf-adapter-1"
REPO_ROOT = Path(__file__).resolve().parents[3]
SCHEMA_DIR = REPO_ROOT / "packages" / "compute-spec" / "schemas"
DATA_DIR = Path(os.environ.get("MOLEQ_DATA_DIR", REPO_ROOT / ".moleq-data")).resolve()

ALLOWED_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"]
ALLOWED_HOSTS = ["localhost", "127.0.0.1", "testserver"]

# Conservative resource limits for the MVP (to be set from benchmarks; see docs/testing-strategy.md).
MAX_BODY_BYTES = 2 * 1024 * 1024
MAX_ATOMS = 60
MAX_BASIS_FUNCTIONS = 300
MAX_ACTIVE_ORBITALS = 10  # ≤ 20 qubits
MAX_VALIDATION_SECTOR_DIM = 5000  # dense sector check limit (CAS(8,8) = 4900)
MAX_CONCURRENT_JOBS = 2
JOB_TIMEOUT_S = 900
DEFAULT_THREADS = 2
MAX_FIELD_POINTS = 2_000_000
# Elements the editor can build (data/library/elements.json) and RDKit chemistry tools such as hydrogen
# completion accept. Building and computing are separate capabilities (docs/product-spec.md).
CHEMISTRY_ELEMENTS = {1: "H", 6: "C", 7: "N", 8: "O", 9: "F", 15: "P", 16: "S", 17: "Cl", 35: "Br", 53: "I"}
# Elements a calculation accepts (reported by /capabilities). RHF/STO-3G is validated for each of them against
# NIST CCCBDB HF/STO-3G energies and the Basis Set Exchange STO-3G definitions (tests/test_elements.py, ADR 0004).
SUPPORTED_ELEMENTS = {1: "H", 6: "C", 7: "N", 8: "O", 9: "F", 15: "P", 16: "S", 17: "Cl", 35: "Br", 53: "I"}
# From this atomic number on, the nonrelativistic Hamiltonian misses effects large enough to report (Br, I).
RELATIVISTIC_WARNING_MIN_Z = 35
SUPPORTED_BASES = ["sto-3g"]
MIN_NUCLEAR_SEPARATION_ANGSTROM = 0.4

from __future__ import annotations

from typing import Any, Dict, Optional


class ApiError(Exception):
    """Typed, user-facing error (contract: common.schema.json#/$defs/error)."""

    def __init__(self, code: str, message: str, status: int = 422, *, field_path: Optional[str] = None,
                 recoverable: bool = True, suggestion: Optional[str] = None) -> None:
        super().__init__(message)
        self.code, self.message, self.status = code, message, status
        self.field_path, self.recoverable, self.suggestion = field_path, recoverable, suggestion

    def to_dict(self) -> Dict[str, Any]:
        d: Dict[str, Any] = {"code": self.code, "message": self.message, "recoverable": self.recoverable}
        if self.field_path:
            d["fieldPath"] = self.field_path
        if self.suggestion:
            d["suggestion"] = self.suggestion
        return d

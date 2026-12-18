from __future__ import annotations

import os
import shutil
from pathlib import Path


def _candidate_paths() -> list[str]:
    candidates = [
        os.environ.get("TLS_MATLAB_EXE", "").strip(),
        os.environ.get("MATLAB_EXE", "").strip(),
        shutil.which("matlab") or "",
        shutil.which("matlab.exe") or "",
    ]

    install_roots: list[Path] = []
    for value in (
        os.environ.get("ProgramFiles", ""),
        os.environ.get("ProgramW6432", ""),
        os.environ.get("ProgramFiles(x86)", ""),
        r"C:\Program Files",
    ):
        if value:
            root = Path(value) / "MATLAB"
            if root not in install_roots:
                install_roots.append(root)

    for root in install_roots:
        if root.is_dir():
            candidates.extend(
                str(path)
                for path in sorted(root.glob("R20*/bin/matlab.exe"), reverse=True)
            )
    return candidates


def find_matlab_executable() -> str | None:
    """Return the absolute local MATLAB executable used by every WebUI module."""
    seen: set[str] = set()
    for candidate in _candidate_paths():
        if not candidate:
            continue
        try:
            resolved = Path(candidate).expanduser().resolve()
        except OSError:
            continue
        key = os.path.normcase(str(resolved))
        if key in seen:
            continue
        seen.add(key)
        if resolved.is_file():
            return str(resolved)
    return None


def require_matlab_executable() -> str:
    executable = find_matlab_executable()
    if executable:
        return executable
    raise RuntimeError(
        "MATLAB was not detected. Install MATLAB, or set TLS_MATLAB_EXE "
        "(preferred) / MATLAB_EXE to the absolute matlab.exe path, then restart TLS WebUI."
    )

from __future__ import annotations

import os
import sys
from pathlib import Path


def _root_dir() -> Path:
    env_root = os.environ.get("TLS_WEBUI_ROOT")
    if env_root:
        return Path(env_root).resolve()
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parents[3]


ROOT_DIR = _root_dir()
RESOURCE_DIR = Path(getattr(sys, "_MEIPASS", ROOT_DIR)).resolve()
WEBUI_DIR = ROOT_DIR / "webui"
FRONTEND_DIR = WEBUI_DIR / "frontend"
_BUNDLED_FRONTEND_DIR = RESOURCE_DIR / "webui" / "frontend"
if getattr(sys, "frozen", False) and _BUNDLED_FRONTEND_DIR.is_dir():
    FRONTEND_DIR = _BUNDLED_FRONTEND_DIR
elif not FRONTEND_DIR.is_dir():
    FRONTEND_DIR = _BUNDLED_FRONTEND_DIR
PROJECTS_DIR = ROOT_DIR / "web_projects"
CASE_TEMPLATE = ROOT_DIR / "case_generic_ntower.m"
TLS_CLI = ROOT_DIR / "abaqus_workflow" / "tls_cli.py"
RUN_MODAL = ROOT_DIR / "abaqus_workflow" / "run_modal_analysis.py"
BUILD_SINGLE_TOWER = ROOT_DIR / "abaqus_workflow" / "build_single_tower_inp.py"

from __future__ import annotations

import json
import hashlib
import shutil
import subprocess
import threading
import time
import traceback
import uuid
import locale
import os
import sys
from pathlib import Path
from typing import Callable

from .project_service import add_task, now_text, project_dir, update_task
from ..utils.external_process import external_process_environment, popen_external


TASKS: dict[str, dict] = {}
TASK_LOCK = threading.Lock()


def _inside_project(base: Path, target: Path) -> bool:
    try:
        target.relative_to(base)
        return True
    except ValueError:
        return False


def _project_snapshot(project_id: str) -> dict[str, dict]:
    """Capture project files without including the mutable task registry and logs."""
    base = project_dir(project_id).resolve()
    snapshot: dict[str, dict] = {}
    for path in base.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(base)
        if rel.parts[:2] == ("loads", "seismic_archive"):
            continue
        if rel.as_posix() == "manifest.json" or rel.parts[:1] in (("logs",), ("task_results",)):
            continue
        try:
            stat = path.stat()
        except OSError:
            continue
        snapshot[rel.as_posix()] = {
            "size": stat.st_size,
            "mtime_ns": stat.st_mtime_ns,
        }
    return snapshot


def _iter_output_paths(value, key: str = ""):
    if isinstance(value, dict):
        for child_key, child_value in value.items():
            yield from _iter_output_paths(child_value, str(child_key))
    elif isinstance(value, (list, tuple)):
        for child_value in value:
            yield from _iter_output_paths(child_value, key)
    elif isinstance(value, str) and value.strip():
        yield key.lower(), value.strip()


def _primary_output_directory(project_id: str, task_type: str, output: dict, files: list[dict]) -> Path:
    base = project_dir(project_id).resolve()
    directory_keys = (
        "artifact_dir", "result_dir", "modal_dir", "seismic_dir", "output_dir",
        "output_directory", "last_result_dir",
    )
    file_keys = (
        "static_inp", "wind_inp", "inp_file", "odb_file", "single_inp",
        "force_points", "generated_config", "run_analysis_log",
    )
    candidates: list[tuple[int, Path]] = []
    for key, raw in _iter_output_paths(output):
        path = Path(raw)
        if not path.is_absolute():
            path = base / path
        try:
            path = path.resolve()
        except OSError:
            continue
        if not _inside_project(base, path) or not path.exists():
            continue
        if path.is_dir():
            priority = 0 if key in directory_keys else 2
            candidates.append((priority, path))
        elif path.is_file():
            priority = 1 if key in file_keys else 3
            candidates.append((priority, path.parent))
    if candidates:
        return sorted(candidates, key=lambda item: item[0])[0][1]
    if files:
        absolute_files = [base / item["path"] for item in files]
        try:
            common = Path(os.path.commonpath([str(path.parent) for path in absolute_files])).resolve()
            if _inside_project(base, common):
                return common
        except (OSError, ValueError):
            pass
    if task_type == "case":
        return base / "model"
    if task_type.startswith("load_"):
        return base / "loads"
    if task_type.startswith("analysis_"):
        return base / "analysis"
    if task_type.startswith("postprocess_"):
        return base / "results"
    return base


def _task_artifacts(project_id: str, task_type: str, before: dict[str, dict], output: dict) -> dict:
    after = _project_snapshot(project_id)
    files: list[dict] = []
    for rel, current in sorted(after.items()):
        previous = before.get(rel)
        if previous == current:
            continue
        files.append({
            "path": rel,
            "size": current["size"],
            "mtime_ns": current["mtime_ns"],
            "created": previous is None,
        })
    directory = _primary_output_directory(project_id, task_type, output, files)
    return {
        "tracked": True,
        "captured_at": now_text(),
        "output_directory": str(directory),
        "files": files,
        "file_count": len(files),
        "size_bytes": sum(int(item.get("size", 0)) for item in files),
        "created_file_count": sum(1 for item in files if item.get("created")),
        "modified_file_count": sum(1 for item in files if not item.get("created")),
    }


def _snapshot_task_artifacts(project_id: str, task_id: str, task_type: str, artifacts: dict) -> dict:
    """Copy wind-task outputs to an immutable per-task directory.

    Wind generation writes to a shared model directory. Without this copy, a later
    run can overwrite the files referenced by an earlier task record.
    """
    if task_type != "load_wind" or not artifacts.get("files"):
        return artifacts
    base = project_dir(project_id).resolve()
    snapshot_root = (base / "task_results" / task_id).resolve()
    if not _inside_project(base, snapshot_root):
        raise ValueError("Task snapshot directory is outside the project")
    snapshot_root.mkdir(parents=True, exist_ok=False)
    snapshot_files: list[dict] = []
    original_files = list(artifacts.get("files") or [])
    try:
        for item in original_files:
            original_rel = Path(str(item.get("path") or "").replace("\\", "/").lstrip("/"))
            if not original_rel.parts:
                continue
            source = (base / original_rel).resolve()
            if not _inside_project(base, source) or not source.is_file():
                continue
            # Keep the immutable copy shallow.  Mirroring the full project-relative
            # path can exceed the legacy Windows MAX_PATH limit for descriptive
            # project/case names, causing an otherwise successful load generation
            # task to be marked as failed during post-run archival.
            parent_key = hashlib.sha1(original_rel.parent.as_posix().encode("utf-8")).hexdigest()[:10]
            destination = (snapshot_root / "files" / parent_key / original_rel.name).resolve()
            if not _inside_project(snapshot_root, destination):
                raise ValueError("Task snapshot file is outside the snapshot directory")
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, destination)
            stat = destination.stat()
            snapshot_files.append({
                "path": destination.relative_to(base).as_posix(),
                "original_path": original_rel.as_posix(),
                "size": stat.st_size,
                "mtime_ns": stat.st_mtime_ns,
                "created": True,
            })
        manifest_path = snapshot_root / "task_result_manifest.json"
        manifest_path.write_text(json.dumps({
            "project_id": project_id,
            "task_id": task_id,
            "task_type": task_type,
            "captured_at": artifacts.get("captured_at", ""),
            "source_output_directory": artifacts.get("output_directory", ""),
            "files": [{"path": item.get("path", ""), "size": item.get("size", 0)} for item in original_files],
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        manifest_stat = manifest_path.stat()
        snapshot_files.append({
            "path": manifest_path.relative_to(base).as_posix(),
            "original_path": "",
            "size": manifest_stat.st_size,
            "mtime_ns": manifest_stat.st_mtime_ns,
            "created": True,
        })
    except Exception:
        shutil.rmtree(snapshot_root, ignore_errors=True)
        raise
    return {
        **artifacts,
        "immutable_snapshot": True,
        "version_state": "immutable",
        "source_output_directory": artifacts.get("output_directory", ""),
        "output_directory": str(snapshot_root),
        "files": snapshot_files,
        "file_count": len(snapshot_files),
        "size_bytes": sum(int(item.get("size", 0)) for item in snapshot_files),
        "created_file_count": len(snapshot_files),
        "modified_file_count": 0,
    }


def _append_log(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8", errors="replace") as f:
        f.write(text)
        if text and not text.endswith("\n"):
            f.write("\n")


def _failure_summary(path: Path) -> str:
    if not path.is_file():
        return ""
    lines = [line.strip() for line in path.read_text(encoding="utf-8", errors="replace").splitlines() if line.strip()]
    if not lines:
        return ""
    markers = ("ERROR:", "Error using", "错误使用", "出错", "Traceback", "RuntimeError", "Syntax error", "Invalid expression")
    start = None
    for idx, line in enumerate(lines):
        if any(marker in line for marker in markers):
            start = idx
            break
    selected = lines[start:start + 12] if start is not None else lines[-12:]
    return " | ".join(selected)[:1600]


def run_process(command: list[str], cwd: Path, log_file: Path, *, timeout=None, cancellation=None) -> None:
    _append_log(log_file, "[%s] COMMAND: %s" % (now_text(), " ".join(str(v) for v in command)))
    env = external_process_environment()
    if getattr(sys, "frozen", False):
        try:
            launches_frozen_self = Path(str(command[0])).resolve() == Path(sys.executable).resolve()
        except (OSError, ValueError, IndexError):
            launches_frozen_self = False
        if launches_frozen_self:
            env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"
    proc = popen_external(
        [str(v) for v in command],
        cwd=str(cwd),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding=locale.getpreferredencoding(False) or "utf-8",
        errors="replace",
        timeout=timeout if timeout is not None else float(os.environ.get("TLS_EXTERNAL_TIMEOUT_S","7200")),
        cancellation=cancellation,
    )
    for line in proc.stdout or []:
        _append_log(log_file, line.rstrip("\n"))
    ret = proc.wait()
    if ret != 0:
        summary = _failure_summary(log_file)
        message = "Command %s with exit code %s" % (getattr(proc,"tls_stop_reason","failed"),ret)
        if summary:
            message = "%s: %s" % (message, summary)
        _append_log(log_file, "[%s] FAILURE_REASON: %s" % (now_text(), summary or message))
        raise RuntimeError(message)


def start_task(project_id: str, task_type: str, payload: dict, worker: Callable[[dict, Path], dict]) -> dict:
    from .task_execution_service import submit
    task_id = "T" + time.strftime("%Y%m%d%H%M%S") + "_" + uuid.uuid4().hex[:6]
    task = {"task_id":task_id,"project_id":project_id,"task_type":task_type,"status":"queued",
            "command":"","start_time":"","end_time":"","input":payload,"output":{},"artifacts":{},"error_message":""}
    return submit(task,worker)


def start_task_legacy_shared_output(project_id: str, task_type: str, payload: dict, worker: Callable[[dict, Path], dict]) -> dict:
    task_id = "T" + time.strftime("%Y%m%d%H%M%S") + "_" + uuid.uuid4().hex[:6]
    log_file = project_dir(project_id) / "logs" / ("%s_%s.log" % (task_id, task_type))
    task = {
        "task_id": task_id,
        "project_id": project_id,
        "task_type": task_type,
        "status": "queued",
        "command": "",
        "start_time": "",
        "end_time": "",
        "input": payload,
        "output": {},
        "artifacts": {},
        "log_file": str(log_file),
        "error_message": "",
    }
    with TASK_LOCK:
        TASKS[task_id] = task
    add_task(project_id, task)

    def _thread() -> None:
        with TASK_LOCK:
            TASKS[task_id]["status"] = "running"
            TASKS[task_id]["start_time"] = now_text()
        update_task(project_id, task_id, status="running", start_time=TASKS[task_id]["start_time"])
        _append_log(log_file, "[%s] STATUS: running" % TASKS[task_id]["start_time"])
        _append_log(log_file, "[%s] INFO: task %s started: %s" % (TASKS[task_id]["start_time"], task_id, task_type))
        before = _project_snapshot(project_id)
        try:
            output = worker(task, log_file)
            artifacts = _task_artifacts(project_id, task_type, before, output)
            artifacts = _snapshot_task_artifacts(project_id, task_id, task_type, artifacts)
            end_time = now_text()
            with TASK_LOCK:
                TASKS[task_id].update(status="success", output=output, artifacts=artifacts, command=task.get("command", ""), end_time=end_time)
            update_task(
                project_id,
                task_id,
                status="success",
                output=output,
                artifacts=artifacts,
                command=task.get("command", ""),
                end_time=end_time,
            )
            _append_log(log_file, "[%s] RESULT_DIRECTORY: %s" % (end_time, artifacts["output_directory"]))
            _append_log(log_file, "[%s] RESULT_FILES: %s files, %s bytes" % (end_time, artifacts["file_count"], artifacts["size_bytes"]))
            _append_log(log_file, "[%s] STATUS: success" % end_time)
            _append_log(log_file, "[%s] DONE: task completed" % end_time)
        except Exception as exc:
            _append_log(log_file, "\n[%s] ERROR: %s" % (now_text(), exc))
            _append_log(log_file, traceback.format_exc())
            artifacts = _task_artifacts(project_id, task_type, before, {})
            end_time = now_text()
            with TASK_LOCK:
                TASKS[task_id].update(status="failed", artifacts=artifacts, command=task.get("command", ""), error_message=str(exc), end_time=end_time)
            update_task(
                project_id,
                task_id,
                status="failed",
                artifacts=artifacts,
                command=task.get("command", ""),
                error_message=str(exc),
                end_time=end_time,
            )
            _append_log(log_file, "[%s] RESULT_DIRECTORY: %s" % (end_time, artifacts["output_directory"]))
            _append_log(log_file, "[%s] RESULT_FILES: %s files, %s bytes" % (end_time, artifacts["file_count"], artifacts["size_bytes"]))
            _append_log(log_file, "[%s] STATUS: failed" % end_time)

    threading.Thread(target=_thread, daemon=True).start()
    return task


def get_task(task_id: str) -> dict | None:
    with TASK_LOCK:
        return TASKS.get(task_id)


def remove_task(task_id: str) -> None:
    with TASK_LOCK:
        task = TASKS.get(task_id)
        if task and task.get("status") in ("queued", "running"):
            raise ValueError("Cannot delete a running task")
        TASKS.pop(task_id, None)

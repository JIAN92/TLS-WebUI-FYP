from __future__ import annotations

import csv
import json
import mimetypes
import math
import os
import re
import shutil
import socket
import threading
import time
import traceback
import webbrowser
import uuid
from datetime import datetime
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse
from urllib.request import urlopen

import numpy as np
from scipy import signal

from input_earthquake import seismic_webui as seismic

from .utils.long_paths import io_path
from .services.command_runner import get_task, remove_task
from .services.earthquake_result_service import load_saved_history_result
from .services.library_service import get_library, reset_library, save_library
from .services.model_service import delete_tower_type, get_model_draft, get_tower_geometry, get_tower_type_config, list_tower_types, preview_generated_tower, preview_model_geometry, save_generated_tower, save_model_draft
from .services.project_service import (
    create_project,
    delete_project,
    delete_task,
    delete_task_artifacts,
    get_project,
    list_projects,
    project_dir,
    project_input_state,
    project_load_input,
    project_model_input,
    project_process_results,
    save_project_load_input,
    save_project_model_input,
    save_project_module_input,
)
from .services.terrain_preview_service import preview_wind_terrain, query_wind_terrain_elevation
from .services.wind_parameter_preview import preview_wind_parameters, preview_terrain_factors
from .services.workflow_service import (
    build_force_points,
    build_model,
    build_wind_load,
    import_earthquake_load,
    reserved_feature,
    run_analysis_inp,
    run_seismic_dynamic,
    run_single_tower_modal,
    run_system_modal,
    run_wind_dynamic,
    upload_cfd_wind_file,
    upload_analysis_inp,
)
from .utils.paths import FRONTEND_DIR, RESOURCE_DIR, ROOT_DIR
seismic.OUTPUT_DIR = ROOT_DIR / "webui" / "data" / "earthquake_outputs"


APP_BUILD_ID = "20261015-fyp-i18n-layout-1"
APP_EDITION = "FYP"
from .utils.instance_identity import identity, compatible
from .utils.http_files import send_file
from .services.project_service import seismic_history_directory


def list_case_files() -> list[dict]:
    return []


EARTHQUAKE_HISTORY_NAME = re.compile(
    r"^EQ_S(?P<site>\d+)_(?P<component>response|psd|base_rock|surface_SH|surface_PSV_horizontal|surface_PSV_vertical)_acceleration\.csv$",
    re.IGNORECASE,
)
EARTHQUAKE_JOB_NAME = re.compile(r"^[0-9A-Za-z][0-9A-Za-z_-]{0,95}$")


def earthquake_history_metadata(path: Path) -> dict:
    match = EARTHQUAKE_HISTORY_NAME.match(path.name)
    if not match:
        return {"site_index": None, "component": "legacy"}
    return {
        "site_index": int(match.group("site")),
        "component": match.group("component").lower(),
    }


def earthquake_job_directory(job_id: str) -> Path:
    value = str(job_id or "").strip()
    if not EARTHQUAKE_JOB_NAME.fullmatch(value):
        raise ValueError("地震激励任务编号无效")
    root = seismic.OUTPUT_DIR.resolve()
    target = (root / value).resolve()
    if target.parent != root:
        raise ValueError("地震激励任务目录无效")
    if not target.is_dir():
        raise FileNotFoundError("地震激励结果不存在")
    return target


def open_earthquake_job_directory(job_id: str) -> dict:
    target = earthquake_job_directory(job_id)
    if os.name != "nt" or not hasattr(os, "startfile"):
        raise RuntimeError("当前系统不支持打开结果目录")
    os.startfile(str(target))  # type: ignore[attr-defined]
    return {"job_id": job_id, "opened": True, "output_directory": str(target)}


def delete_earthquake_job(job_id: str) -> dict:
    target = earthquake_job_directory(job_id)
    active = seismic.job_snapshot(job_id) or {}
    if active.get("status") in {"queued", "running"}:
        raise ValueError("正在计算的地震激励任务不能删除")
    shutil.rmtree(target)
    with seismic.JOBS_LOCK:
        seismic.JOBS.pop(job_id, None)
    return {"job_id": job_id, "deleted": True, "output_directory": str(target)}


def _read_json_file(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _earthquake_file_url(job_id: str, relative: Path) -> str:
    encoded = "/".join(quote(part) for part in relative.parts)
    return f"/earthquake-outputs/{quote(job_id)}/{encoded}"


def list_earthquake_records() -> dict:
    records: list[dict] = []
    seismic.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    job_dirs = [path for path in seismic.OUTPUT_DIR.iterdir() if path.is_dir()]
    job_dirs.sort(key=lambda item: item.stat().st_mtime, reverse=True)
    for job_dir in job_dirs:
        result = _read_json_file(job_dir / "result.json")
        error = _read_json_file(job_dir / "error.json")
        config_path = job_dir / "config.json"
        config = _read_json_file(config_path)
        if not config and not result and not error and not (job_dir / "python.log").is_file() and not (job_dir / "matlab.log").is_file():
            continue
        live = seismic.job_snapshot(job_dir.name) or {}
        if result:
            status = "completed"
        elif error:
            status = "failed"
        else:
            status = str(live.get("status") or "unknown")
        mode = str(result.get("mode") or config.get("mode") or "")
        duration = (config.get("common") or {}).get("duration", "")
        history_files = []
        for csv_path in sorted(job_dir.glob("*acceleration*.csv")):
            try:
                with csv_path.open("r", encoding="utf-8-sig", errors="replace", newline="") as stream:
                    headers = next(csv.reader(stream), [])
            except Exception:
                headers = []
            columns = [str(name) for name in headers if str(name) != "time_s"]
            if not columns:
                continue
            history_files.append({
                "name": csv_path.name,
                "file_path": str(csv_path.resolve()),
                "url": _earthquake_file_url(job_dir.name, Path(csv_path.name)),
                "columns": columns,
                **earthquake_history_metadata(csv_path),
            })

        catalog: dict[str, dict] = {}
        catalog_order: dict[str, int] = {}
        for index, item in enumerate(result.get("files") or []):
            if not isinstance(item, dict):
                continue
            name = Path(str(item.get("url") or "")).name
            if not name:
                continue
            catalog[name] = item
            catalog_order[name] = index
        result_paths = [path for path in job_dir.rglob("*") if path.is_file()]
        result_paths.sort(key=lambda path: (catalog_order.get(path.name, 100000), path.relative_to(job_dir).as_posix().lower()))
        result_files = []
        total_size = 0
        for path in result_paths:
            relative = path.relative_to(job_dir)
            size = path.stat().st_size
            total_size += size
            item = catalog.get(path.name) or {}
            result_files.append({
                "name": path.name,
                "path": relative.as_posix(),
                "label": str(item.get("label") or path.name),
                "kind": str(item.get("kind") or path.suffix.lstrip(".") or "file"),
                "size": size,
                "url": _earthquake_file_url(job_dir.name, relative),
            })

        common = config.get("common") or {}
        default_site_count = len(common.get("distances") or []) + 1
        site_count = int(result.get("site_count") or default_site_count)
        completed_at = str(result.get("completed_at") or error.get("failed_at") or live.get("completed_at") or "")
        message = str(live.get("message") or error.get("message") or ("计算完成" if status == "completed" else ""))
        records.append({
            "job_id": job_dir.name,
            "status": status,
            "message": message,
            "error_message": message if status == "failed" else "",
            "mode": mode,
            "method": result.get("method", ""),
            "site_count": site_count,
            "duration": duration,
            "completed_at": completed_at,
            "output_directory": str(job_dir.resolve()),
            "output_url": f"/earthquake-outputs/{quote(job_dir.name)}/",
            "log_url": (
                _earthquake_file_url(job_dir.name, Path("python.log"))
                if (job_dir / "python.log").is_file()
                else _earthquake_file_url(job_dir.name, Path("matlab.log"))
                if (job_dir / "matlab.log").is_file()
                else ""
            ),
            "size_bytes": total_size,
            "can_delete": status not in {"queued", "running"},
            "files": history_files,
            "result_files": result_files,
        })
    return {"records": records, "output_directory": str(seismic.OUTPUT_DIR)}


def list_project_earthquake_records(project_id: str) -> dict:
    """Expose project-scoped ground motions to the load and analysis modules."""
    manifest = get_project(project_id)
    base = project_dir(project_id).resolve()
    histories_dir = seismic_history_directory(project_id)
    config = project_input_state(project_id).get("earthquake_config") or {}
    history_files = []
    result_files = []
    total_size = 0
    for csv_path in sorted(histories_dir.glob("*acceleration*.csv")) if histories_dir.is_dir() else []:
        try:
            with csv_path.open("r", encoding="utf-8-sig", errors="replace", newline="") as stream:
                headers = next(csv.reader(stream), [])
        except (OSError, StopIteration):
            headers = []
        columns = [str(name) for name in headers if str(name) != "time_s"]
        if not columns:
            continue
        relative = csv_path.relative_to(base)
        url = "/api/projects/%s/file?path=%s" % (
            quote(project_id),
            quote(relative.as_posix(), safe=""),
        )
        size = csv_path.stat().st_size
        total_size += size
        history_files.append({
            "name": csv_path.name,
            "file_path": str(csv_path.resolve()),
            "url": url,
            "columns": columns,
            **earthquake_history_metadata(csv_path),
        })
        result_files.append({
            "name": csv_path.name,
            "path": relative.as_posix(),
            "label": csv_path.name,
            "kind": "csv",
            "size": size,
            "url": url,
        })
    if not history_files:
        return {"records": [], "output_directory": str(histories_dir)}

    load_tasks = [task for task in manifest.get("tasks", []) if task.get("task_type") == "load_seismic"]
    latest_task = load_tasks[-1] if load_tasks else {}
    site_indices = {item.get("site_index") for item in history_files if item.get("site_index") is not None}
    record = {
        "job_id": "project-%s" % project_id,
        "project_id": project_id,
        "task_id": str(latest_task.get("task_id") or ""),
        "source": "project",
        "result_url": "/api/projects/%s/earthquake-result" % quote(project_id),
        "config": config,
        "status": "completed",
        "message": "Project ground-motion histories loaded",
        "error_message": "",
        "mode": str(config.get("mode") or "response"),
        "method": "project",
        "site_count": len(site_indices) or len(history_files),
        "duration": (config.get("common") or {}).get("duration", ""),
        "completed_at": str(latest_task.get("end_time") or manifest.get("updated_at") or ""),
        "output_directory": str(histories_dir.resolve()),
        "size_bytes": total_size,
        "can_delete": False,
        "files": history_files,
        "result_files": result_files,
    }
    return {"records": [record], "output_directory": str(histories_dir.resolve())}


def project_earthquake_result(project_id: str) -> dict:
    base = project_dir(project_id).resolve()
    directory = seismic_history_directory(project_id)
    config = project_input_state(project_id).get("earthquake_config") or {}
    result = load_saved_history_result(directory, config)
    result.update(project_id=project_id, config=config, output_directory=str(directory))
    result["files"] = [
        {"url": path.name, "label": path.name, "kind": path.suffix.lstrip("."),
         "download_url": "/api/projects/%s/file?path=%s" % (quote(project_id), quote(path.relative_to(base).as_posix(), safe=""))}
        for path in sorted(directory.iterdir()) if path.is_file()
    ]
    return result


def import_earthquake_records(payload: dict) -> dict:
    files = payload.get("files") or []
    if not isinstance(files, list) or not (1 <= len(files) <= 3):
        raise ValueError("真实地震动必须包含 1–3 个文件")
    unit = str(payload.get("unit") or "m/s2").strip().lower()
    unit_scale = {"m/s2": 1.0, "m/s²": 1.0, "g": 9.80665, "cm/s2": 0.01, "gal": 0.01}.get(unit)
    if unit_scale is None:
        raise ValueError("真实地震动单位仅支持 m/s²、g、cm/s² 或 Gal")
    default_dt = float(payload.get("dt") or 0.0)
    scale = float(payload.get("scale") or 1.0)
    if not math.isfinite(scale) or scale == 0.0:
        raise ValueError("真实地震动比例系数必须为非零有限数值")
    baseline = bool(payload.get("baseline_correction", True))
    damping = float(payload.get("damping", 0.05))
    if not math.isfinite(damping) or not 0 < damping < 1:
        raise ValueError("Response-spectrum damping ratio must be between 0 and 1")
    component_names = ["X", "Y", "Z"]
    parsed: list[tuple[list[float], list[float], str]] = []
    at2_pattern = re.compile(r"NPTS\s*=\s*(\d+)\s*,?\s*DT\s*=\s*([0-9.Ee+-]+)", re.IGNORECASE)
    for file_index, item in enumerate(files):
        if not isinstance(item, dict):
            raise ValueError("真实地震动文件格式错误")
        name = Path(str(item.get("name") or f"component_{file_index + 1}.txt")).name
        text = str(item.get("text") or "")
        if not text or len(text.encode("utf-8")) > 20 * 1024 * 1024:
            raise ValueError(f"文件 {name} 为空或超过 20 MB")
        match = at2_pattern.search(text)
        if match:
            dt = float(match.group(2))
            numeric_text = text[match.end():]
            values = [float(token) for token in re.findall(r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[Ee][-+]?\d+)?", numeric_text)]
            count = int(match.group(1))
            values = values[:count]
            times = [index * dt for index in range(len(values))]
        else:
            rows = []
            for raw_line in text.splitlines():
                line = raw_line.strip()
                if not line or line.startswith(("#", "%")):
                    continue
                tokens = [token for token in re.split(r"[,;\t\s]+", line) if token]
                try:
                    rows.append([float(token) for token in tokens])
                except ValueError:
                    continue
            if not rows:
                raise ValueError(f"文件 {name} 不含可识别的数值记录")
            if len(rows[0]) >= 2 and all(len(row) >= 2 for row in rows):
                times = [row[0] for row in rows]
                dt = sum(times[index] - times[index - 1] for index in range(1, len(times))) / max(len(times) - 1, 1)
                if len(files) == 1 and min(len(row) for row in rows) >= 3:
                    component_count = min(3, min(len(row) for row in rows) - 1)
                    for column_index in range(1, component_count + 1):
                        values = [row[column_index] * unit_scale * scale for row in rows]
                        if baseline:
                            mean = sum(values) / len(values)
                            values = [value - mean for value in values]
                        parsed.append((times, values, f"{name}:{component_names[column_index - 1]}"))
                    continue
                values = [row[min(file_index + 1, len(row) - 1)] for row in rows]
            else:
                if default_dt <= 0.0:
                    raise ValueError(f"文件 {name} 没有时间列，必须填写采样间隔 dt")
                values = [row[0] for row in rows]
                dt = default_dt
                times = [index * dt for index in range(len(values))]
        if len(values) < 2 or not math.isfinite(dt) or dt <= 0.0:
            raise ValueError(f"文件 {name} 的记录点或采样间隔无效")
        values = [value * unit_scale * scale for value in values]
        if baseline:
            mean = sum(values) / len(values)
            values = [value - mean for value in values]
        parsed.append((times, values, name))
    sample_count = min(len(item[1]) for item in parsed)
    if any(len(item[1]) != sample_count or len(item[0]) != sample_count or not np.allclose(item[0], parsed[0][0], rtol=0, atol=1e-8) for item in parsed):
        raise ValueError("Imported component records must have the same sample count and time axis")
    reference_time = parsed[0][0][:sample_count]
    time_steps = np.diff(reference_time)
    if not np.isfinite(time_steps).all() or np.any(time_steps <= 0) or not np.allclose(time_steps, np.mean(time_steps), rtol=1e-5, atol=1e-9):
        raise ValueError("Imported records require a finite, uniformly increasing time axis")
    if any(not np.isfinite(item[1]).all() for item in parsed):
        raise ValueError("Imported acceleration values must be finite")
    job_id = datetime.now().strftime("import-%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:8]
    job_dir = seismic.OUTPUT_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=False)
    output_name = "EQ_S01_response_acceleration.csv"
    with (job_dir / output_name).open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["time_s"] + component_names[:len(parsed)])
        for index in range(sample_count):
            writer.writerow([f"{reference_time[index]:.12g}"] + [f"{item[1][index]:.12g}" for item in parsed])
    quality = {}
    for index, (_, values, _) in enumerate(parsed):
        clipped = values[:sample_count]
        quality[component_names[index]] = {
            "pga_m_s2": max(abs(value) for value in clipped),
            "mean_m_s2": sum(clipped) / sample_count,
            "sample_count": sample_count,
            "dt_s": reference_time[1] - reference_time[0],
        }
    for index, item in enumerate(files):
        (job_dir / ("source_%s_%s" % (index + 1, Path(str(item.get("name") or "record.txt")).name))).write_text(str(item.get("text") or ""), encoding="utf-8")
    config = {"mode": "imported", "common": {"duration": reference_time[-1], "fs": 1.0 / (reference_time[1] - reference_time[0]), "source_unit": unit, "scale": scale, "component_mode": len(parsed)},
              "record_import": {"file_names": [str(item.get("name") or "") for item in files], "dt": default_dt, "unit": unit, "scale": scale, "baseline_correction": baseline, "damping": damping}}
    result = {
        "mode": "imported",
        "method": "Imported real ground-motion record",
        "site_count": 1,
        "point_count": sample_count,
        "quality": quality,
        "completed_at": datetime.now().isoformat(timespec="seconds"),
        "files": [{"label": "Imported acceleration time history", "url": output_name, "kind": "csv"}],
    }
    (job_dir / "config.json").write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
    (job_dir / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"job_id": job_id, "status": "completed", "result": result, "records": list_earthquake_records()["records"]}


def read_body(handler: SimpleHTTPRequestHandler) -> dict:
    length = int(handler.headers.get("Content-Length", "0"))
    if length <= 0:
        return {}
    return json.loads(handler.rfile.read(length).decode("utf-8") or "{}")


def find_persisted_task(task_id: str) -> dict | None:
    for project in list_projects():
        for task in project.get("tasks", []):
            if task.get("task_id") == task_id:
                return task
    return None


def open_project_task_directory(project_id: str, task_id: str) -> dict:
    manifest = get_project(project_id)
    task = next((item for item in manifest.get("tasks", []) if item.get("task_id") == task_id), None)
    if not task:
        raise FileNotFoundError("Task not found: %s" % task_id)
    artifacts = task.get("artifacts") if isinstance(task.get("artifacts"), dict) else {}
    raw = str(artifacts.get("output_directory") or "").strip()
    if not raw:
        raise FileNotFoundError("Task result directory is not available")
    base = project_dir(project_id).resolve()
    target = Path(raw)
    if not target.is_absolute():
        target = base / target
    target = target.resolve()
    try:
        target.relative_to(base)
    except ValueError:
        raise ValueError("Task result directory is outside the project")
    if not target.is_dir():
        raise FileNotFoundError("Task result directory does not exist")
    if os.name != "nt" or not hasattr(os, "startfile"):
        raise RuntimeError("Current system cannot open the result directory")
    os.startfile(str(target))  # type: ignore[attr-defined]
    return {"project_id": project_id, "task_id": task_id, "opened": True, "output_directory": str(target)}


def list_project_process_results(project_id: str) -> dict:
    records = project_process_results(project_id)
    for record in records:
        task_id = quote(str(record.get("task_id") or ""))
        record["log_url"] = "/api/tasks/%s/logs" % task_id if record.get("log_available") else ""
        for item in record.get("result_files", []):
            item["url"] = "/api/projects/%s/file?path=%s" % (quote(project_id), quote(str(item.get("path") or ""), safe=""))
    return {"project_id": project_id, "records": records}


def json_safe(value):
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {key: json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [json_safe(item) for item in value]
    return value


def _parse_time_text(value: str) -> float | None:
    if not value:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S"):
        try:
            return time.mktime(time.strptime(str(value), fmt))
        except ValueError:
            pass
    return None


def _format_elapsed(seconds: float | int | None) -> str:
    if seconds is None:
        return ""
    seconds = max(0, int(seconds))
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    if h:
        return "%d:%02d:%02d" % (h, m, s)
    return "%02d:%02d" % (m, s)


def _tail_text(path: Path, limit: int = 65536) -> str:
    if not path.is_file():
        return ""
    with path.open("rb") as f:
        try:
            f.seek(-limit, os.SEEK_END)
        except OSError:
            f.seek(0)
        return f.read().decode("utf-8", errors="replace")


def _task_elapsed(task: dict) -> tuple[int | None, str]:
    start = _parse_time_text(task.get("start_time", ""))
    if start is None:
        return None, ""
    end = _parse_time_text(task.get("end_time", "")) or time.time()
    seconds = max(0, int(end - start))
    return seconds, _format_elapsed(seconds)


def _read_project_job_status(project_id: str) -> dict:
    if not project_id:
        return {}
    path = project_dir(project_id) / "input" / "job_status.json"
    if not path.is_file():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8", errors="replace") or "{}")
    except Exception:
        return {}


def _find_abaqus_stage(job_name: str) -> dict:
    if not job_name:
        return {}
    temp_root = Path(os.environ.get("TEMP") or os.environ.get("TMP") or "")
    if not temp_root.is_dir():
        return {}
    candidates = []
    for stage in temp_root.glob("tls_run_stage_*"):
        if not stage.is_dir():
            continue
        hits = list(stage.glob(job_name + ".*"))
        if hits:
            newest = max(h.stat().st_mtime for h in hits if h.exists())
            candidates.append((newest, stage))
    if not candidates:
        return {}
    stage = sorted(candidates, reverse=True)[0][1]
    files = {suffix: stage / (job_name + suffix) for suffix in [".sta", ".msg", ".dat", ".lck", ".odb"]}
    sta_tail = _tail_text(files[".sta"], 32768)
    msg_tail = _tail_text(files[".msg"], 65536)
    dat_tail = _tail_text(files[".dat"], 65536)
    combined_tail = "\n".join([sta_tail, msg_tail, dat_tail])
    fatal_markers = (
        "Abaqus Error",
        "***ERROR",
        "THE ANALYSIS HAS NOT BEEN COMPLETED",
        "Analysis Input File Processor exited with an error",
        "Abaqus/Standard Analysis exited with an error",
        "Too many attempts made for this increment",
    )
    warning_count = combined_tail.count("***WARNING")
    fatal_line = ""
    for line in combined_tail.splitlines():
        if any(marker in line for marker in fatal_markers):
            fatal_line = line.strip()
            break
    fraction = ""
    step_time = ""
    total_time = ""
    matches = re.findall(r"FRACTION OF STEP COMPLETED\s+([0-9.Ee+\-]+)", sta_tail + "\n" + msg_tail)
    if matches:
        fraction = matches[-1]
    step_matches = re.findall(r"STEP TIME COMPLETED\s+([0-9.Ee+\-]+)\s*,\s*TOTAL TIME COMPLETED\s+([0-9.Ee+\-]+)", sta_tail + "\n" + msg_tail)
    if step_matches:
        step_time, total_time = step_matches[-1]
    phase = "abaqus_running" if files[".lck"].is_file() else "abaqus_stage_found"
    if fatal_line:
        phase = "abaqus_failed"
    elif not files[".lck"].is_file() and files[".odb"].is_file():
        phase = "abaqus_finished_waiting_results"
    return {
        "stage_dir": str(stage),
        "phase": phase,
        "fatal_error": fatal_line,
        "warning_count_tail": warning_count,
        "fraction_of_step": fraction,
        "step_time_completed": step_time,
        "total_time_completed": total_time,
        "files": {
            key: {
                "path": str(path),
                "exists": path.exists(),
                "size": path.stat().st_size if path.exists() else 0,
                "mtime": path.stat().st_mtime if path.exists() else 0,
            }
            for key, path in files.items()
        },
    }


def enrich_task_status(task: dict) -> dict:
    task = dict(task or {})
    if task.get('freeze_stage') != 'submission':
        task['dependency_verification_state'] = 'legacy_dependency_snapshot_unverified'
    if task.get('model_revision') and task.get('project_id'):
        from .services.dependency_snapshot import fingerprint
        try:
            project_id = task['project_id']
            task['current_model_revision'], task['current_project_input_revision'] = fingerprint(
                project_dir(project_id), get_project(project_id), task.get('input', {}), task.get('task_type', 'case'))
        except (OSError, ValueError, KeyError):
            task['current_model_revision'] = 'unresolved'
    seconds, text = _task_elapsed(task)
    detail = {
        "elapsed_seconds": seconds,
        "elapsed_text": text,
        "phase": task.get("status", ""),
        "phase_text": task.get("status", ""),
        "has_error": task.get("status") == "failed",
    }
    project_id = task.get("project_id", "")
    job_status = _read_project_job_status(project_id)
    if job_status:
        detail["job_status"] = job_status
        if job_status.get("status"):
            detail["phase"] = job_status.get("status")
            detail["phase_text"] = job_status.get("status")
        if job_status.get("status") == "failed":
            detail["has_error"] = True
            detail["error_message"] = job_status.get("error_message", "")
    job_name = job_status.get("job_name") or task.get("input", {}).get("job_name") or task.get("output", {}).get("job_name")
    should_probe_abaqus = task.get("task_type") == "analysis_wind_dynamic" and job_name and task.get("status") in ("running", "queued")
    if should_probe_abaqus:
        abaqus = _find_abaqus_stage(str(job_name))
        if abaqus:
            detail["abaqus"] = abaqus
            detail["phase"] = abaqus.get("phase", detail["phase"])
            if abaqus.get("phase") == "abaqus_running":
                progress = abaqus.get("fraction_of_step")
                detail["phase_text"] = "Abaqus running" + ((" %.1f%%" % (float(progress) * 100.0)) if progress else "")
            elif abaqus.get("phase") == "abaqus_failed":
                detail["phase_text"] = "Abaqus failed"
                detail["has_error"] = True
                detail["error_message"] = abaqus.get("fatal_error", "")
            elif abaqus.get("phase") == "abaqus_finished_waiting_results":
                detail["phase_text"] = "Abaqus finished; result collection pending"
    task["runtime"] = detail
    if detail.get("has_error") and task.get("status") not in ("failed", "success"):
        task["display_status"] = "failed"
    else:
        task["display_status"] = task.get("status", "")
    return task


def _project_cfd_record(manifest: dict) -> dict:
    project_id = str(manifest.get("project_id") or "")
    base = project_dir(project_id).resolve()
    record = manifest.get("last_cfd_file")
    if isinstance(record, dict):
        raw = str(record.get("saved_path") or record.get("path") or "").strip()
        path = Path(raw) if raw else None
        if path is not None:
            if not path.is_absolute():
                path = base / path
            path = path.resolve()
            if path.is_file() and (path == base or base in path.parents):
                return {**record, "filename": record.get("filename") or path.name, "saved_path": str(path), "size": path.stat().st_size}
    cfd_dir = base / "input" / "cfd_wind"
    files = sorted(
        (path for path in cfd_dir.glob("*") if path.is_file() and path.suffix.lower() in (".csv", ".txt", ".dat")),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    ) if cfd_dir.is_dir() else []
    if not files:
        return {}
    path = files[0].resolve()
    return {"filename": path.name, "saved_path": str(path), "size": path.stat().st_size}


def enrich_project(manifest: dict) -> dict:
    from .services.artifact_registry import resolve_legacy, load_states
    manifest=resolve_legacy(manifest,project_dir(manifest['project_id']))
    data = dict(manifest)
    data["tasks"] = [enrich_task_status(task) for task in manifest.get("tasks", [])]
    data["input_state"] = project_input_state(str(manifest.get("project_id") or ""))
    data["last_cfd_file"] = _project_cfd_record(manifest)
    data['load_states']=load_states(manifest,project_dir(manifest['project_id']))
    return data


def _canonical_io_result(path):
    value=str(path)
    if value.startswith("\\\\?\\UNC\\"):return Path("\\\\"+value[8:])
    if value.startswith("\\\\?\\"):return Path(value[4:])
    return Path(path)


def _latest_file(base: Path, pattern: str) -> Path | None:
    files = sorted((_canonical_io_result(p) for p in io_path(base).rglob(pattern)), key=lambda p: io_path(p).stat().st_mtime, reverse=True)
    return files[0] if files else None


def _latest_any_file(base: Path, patterns: list[str]) -> Path | None:
    files: list[Path] = []
    for pattern in patterns:
        files.extend(_canonical_io_result(p) for p in io_path(base).rglob(pattern))
    files = sorted(files, key=lambda p: io_path(p).stat().st_mtime, reverse=True)
    return files[0] if files else None


def _read_numeric_matrix(path: Path, max_rows: int | None = 1024) -> list[list[float]]:
    rows: list[list[float]] = []
    with io_path(path).open("r", encoding="utf-8-sig", errors="replace") as f:
        for line in f:
            parts = [p for p in line.replace(",", " ").split() if p]
            if not parts:
                continue
            try:
                rows.append([float(p) for p in parts])
            except ValueError:
                continue
            if max_rows is not None and len(rows) >= max_rows:
                break
    return rows


def _read_numeric_columns(path: Path, columns: list[int], max_rows: int | None = None) -> dict[int, list[float]]:
    values = {idx: [] for idx in columns}
    max_idx = max(columns) if columns else 0
    with io_path(path).open("r", encoding="utf-8-sig", errors="replace") as f:
        for line in f:
            parts = [p for p in line.replace(",", " ").split() if p]
            if len(parts) < max_idx:
                continue
            try:
                nums = [float(p) for p in parts[:max_idx]]
            except ValueError:
                continue
            for idx in columns:
                values[idx].append(nums[idx - 1])
            if max_rows is not None and values[columns[0]] and len(values[columns[0]]) >= max_rows:
                break
    return values


def _read_timeseries_columns(path: Path, point_count: int, columns: list[int], max_rows: int | None = None) -> dict:
    sample = _read_numeric_matrix(path, 1)
    col_count = len(sample[0]) if sample else 0
    has_time = col_count >= point_count + 1
    offset = 1 if has_time else 0
    actual_columns = [idx + offset for idx in columns]
    data = _read_numeric_columns(path, actual_columns, max_rows)
    values = {idx: data.get(idx + offset, []) for idx in columns}
    time_col = _read_numeric_columns(path, [1], max_rows).get(1, []) if has_time else []
    return {"values": values, "time": time_col, "has_time": has_time}


def _read_points_summary(path: Path) -> list[dict]:
    rows: list[dict] = []
    from .portable.force_point_io import read_points
    if path.is_file():
        reader = read_points(path, include_fragments=False)
        for row in reader:
            clean = {}
            for key, value in row.items():
                if value is None:
                    clean[key] = ""
                    continue
                text = str(value).strip()
                try:
                    clean[key] = float(text)
                except ValueError:
                    clean[key] = text
            rows.append(clean)
    return rows


def _lower_power_of_two(value: int, minimum: int = 16) -> int:
    value = max(int(value), minimum)
    return 1 << (value.bit_length() - 1)


def _wind_spectral_diagnostics(
    first: list[float],
    second: list[float],
    dt: float,
    maximum_frequency: float,
) -> dict:
    """Estimate wind PSD and realized coherency from the generated histories.

    The theoretical wind field is synthesized from
    S_ij(f)=sqrt(S_i(f)S_j(f))*gamma_ij(f), with Davenport
    gamma_ij(f)=exp(-C*f*d_ij/Ubar_ij).  This diagnostic deliberately reports
    the raw finite-record estimate sqrt(mscohere); it must retain stochastic
    fluctuations and must not be bias-corrected towards the theoretical curve.
    """
    count = min(len(first), len(second))
    if count < 32 or not (dt > 0.0):
        return {}
    a = np.asarray(first[:count], dtype=float)
    b = np.asarray(second[:count], dtype=float)
    finite = np.isfinite(a) & np.isfinite(b)
    a, b = a[finite], b[finite]
    count = len(a)
    if count < 32:
        return {}
    fs = 1.0 / dt
    valid_maximum = min(10.0, max(float(maximum_frequency), 0.0), 0.5 * fs)

    psd_window = min(2048, _lower_power_of_two(max(count // 4, 64)))
    psd_window = min(psd_window, count)
    psd_frequency, psd_estimated = signal.welch(
        a,
        fs=fs,
        window="hann",
        nperseg=psd_window,
        noverlap=psd_window // 2,
        detrend="constant",
        scaling="density",
    )
    psd_active = (psd_frequency > 0.0) & (psd_frequency <= valid_maximum)

    # Match the MATLAB diagnostic convention: 512-point Hamming window,
    # 50% overlap, and zero-padding only for display resolution.
    coherence_window = min(512, count)
    coherence_nfft = 1 << (max(2048, coherence_window) - 1).bit_length()
    coherence_frequency, magnitude_squared = signal.coherence(
        a,
        b,
        fs=fs,
        window=np.hamming(coherence_window),
        nperseg=coherence_window,
        noverlap=coherence_window // 2,
        nfft=coherence_nfft,
        detrend="constant",
    )
    step = max(coherence_window // 2, 1)
    segment_count = 1 + max(count - coherence_window, 0) // step
    coherence_active = (coherence_frequency > 0.0) & (coherence_frequency <= valid_maximum)
    realized = np.sqrt(np.clip(magnitude_squared, 0.0, 1.0))
    return {
        "psd_frequency_hz": psd_frequency[psd_active].tolist(),
        "psd_estimated": psd_estimated[psd_active].tolist(),
        "coherence_frequency_hz": coherence_frequency[coherence_active].tolist(),
        "coherence_estimated": realized[coherence_active].tolist(),
        "coherence_estimated_raw": realized[coherence_active].tolist(),
        "psd_window_points": int(psd_window),
        "coherence_window_points": int(coherence_window),
        "coherence_average_count": int(segment_count),
        "maximum_frequency_hz": valid_maximum,
        "method": "MATLAB-compatible sqrt(mscohere): 512-point Hamming, 50% overlap, raw finite-record estimate",
    }


def _wind_diagnostic_task(project_id: str, task_id: str) -> dict:
    if not task_id:
        return {}
    manifest = get_project(project_id)
    return next(
        (
            task for task in manifest.get("tasks", [])
            if str(task.get("task_id") or "") == task_id
            and str(task.get("task_type") or "") == "load_wind"
        ),
        {},
    )


def _wind_diagnostic_directory(base: Path, task: dict, selected_path: str) -> Path:
    candidates: list[Path] = []
    if selected_path:
        selected = (base / selected_path.replace("/", os.sep)).resolve()
        if selected != base and base not in selected.parents:
            raise ValueError("Selected wind result file is outside the project")
        candidates.extend([selected.parent, *selected.parents])
    artifacts = task.get("artifacts") if isinstance(task.get("artifacts"), dict) else {}
    for item in artifacts.get("files", []):
        relative = str(item.get("path") or "").replace("\\", "/").lstrip("/")
        if not relative:
            continue
        target = (base / relative).resolve()
        if target != base and base not in target.parents:
            continue
        if target.name.lower().startswith("wind_u_timeseries_"):
            candidates.insert(0, target.parent)
    for directory in candidates:
        if directory == base or base in directory.parents:
            if directory.is_dir() and next(directory.glob("wind_u_timeseries_*.txt"), None):
                return directory
    return base


def _wind_diagnostics(project_id, point_index, task_id="", selected_path="", pair_indices=None, options=None):
    from .services.wind_result_diagnostics import diagnose
    options=dict(options or {})
    if pair_indices and "pair" not in options: options["pair"]=pair_indices[0]
    return diagnose(project_dir(project_id),get_project(project_id),point_index,task_id,selected_path,options,APP_EDITION)


class Handler(SimpleHTTPRequestHandler):
    def stream_file(self,target,disposition="inline"):
        return send_file(self,target,disposition)
    def send_response(self, code, message=None):
        self._response_started=True
        return super().send_response(code,message)

    def log_message(self, fmt, *args):
        return

    def send_json(self, data, status=HTTPStatus.OK):
        body = json.dumps(json_safe(data), ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_static(self, path: str):
        rel = "index.html" if path == "/" else path.lstrip("/")
        target = (FRONTEND_DIR / rel).resolve()
        if FRONTEND_DIR.resolve() not in target.parents and target != FRONTEND_DIR.resolve():
            self.send_error(404)
            return
        if not target.is_file():
            self.send_error(404)
            return
        return self.stream_file(target,"inline")

    def send_repo_file(self, rel_path: str):
        target = (ROOT_DIR / rel_path).resolve()
        if ROOT_DIR.resolve() not in target.parents and target != ROOT_DIR.resolve():
            self.send_error(404)
            return
        if not target.is_file():
            self.send_error(404)
            return
        return self.stream_file(target,"inline")

    def send_seismic_file(self, target: Path, *, cache=False):
        target = target.resolve()
        allowed = [
            seismic.WEB_DIR.resolve(),
            seismic.OUTPUT_DIR.resolve(),
            seismic.APP_DIR.resolve(),
            seismic.RESOURCE_DIR.resolve(),
        ]
        if not any(target == base or base in target.parents for base in allowed):
            self.send_error(HTTPStatus.FORBIDDEN)
            return
        if not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        return self.stream_file(target,"inline")

    def do_GET(self):
        self._response_started=False
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        try:
            if path == "/api/build-info":
                return self.send_json(identity(APP_BUILD_ID,APP_EDITION))
            if path == "/api/earthquake/health":
                return self.send_json({
                    "status": "ok",
                    "python_available": True,
                    "runtime": "bundled-python-numpy-scipy",
                    "matlab_available": False,
                    "matlab_path": "",
                    "wrapper_available": False,
                    "output_directory": str(seismic.OUTPUT_DIR),
                    "integrated": True,
                })
            if path == "/api/earthquake/records":
                return self.send_json(list_earthquake_records())
            if path.startswith("/api/earthquake/jobs/"):
                parts = [part for part in path.split("/") if part]
                if len(parts) < 4:
                    return self.send_json({"error": "任务不存在"}, HTTPStatus.NOT_FOUND)
                job_id = parts[3]
                job = seismic.job_snapshot(job_id)
                if not job:
                    return self.send_json({"error": "任务不存在"}, HTTPStatus.NOT_FOUND)
                job["output_url"] = f"/earthquake-outputs/{job_id}/"
                if len(parts) == 5 and parts[4] == "result":
                    result_path = seismic.OUTPUT_DIR / job_id / "result.json"
                    if not result_path.is_file():
                        return self.send_json({"error": "结果尚未生成", "job": job}, HTTPStatus.CONFLICT)
                    config = _read_json_file(result_path.parent / "config.json")
                    if config.get("mode") == "imported":
                        return self.send_json(load_saved_history_result(result_path.parent, config))
                    return self.send_seismic_file(result_path)
                if len(parts) == 5 and parts[4] == "log":
                    return self.send_seismic_file(seismic.OUTPUT_DIR / job_id / "python.log")
                return self.send_json(job)
            if path.startswith("/earthquake-outputs/"):
                relative = path.removeprefix("/earthquake-outputs/").strip("/")
                if not relative:
                    return self.send_error(HTTPStatus.NOT_FOUND)
                return self.send_seismic_file(seismic.OUTPUT_DIR / relative)
            if path == "/earthquake-docs/theory":
                return self.send_seismic_file(seismic.WEB_DIR / "theory.html")
            if path == "/earthquake-docs/i18n.js":
                return self.send_seismic_file(seismic.WEB_DIR / "i18n.js", cache=True)
            if path in ("/earthquake", "/earthquake/"):
                return self.send_seismic_file(seismic.WEB_DIR / "index.html")
            if path.startswith("/earthquake/"):
                relative = path.removeprefix("/earthquake/").strip("/")
                return self.send_seismic_file(seismic.WEB_DIR / relative, cache=False)
            if path == "/api/defaults":
                return self.send_json(
                    {
                        "root_dir": str(ROOT_DIR),
                        "case_files": list_case_files(),
                        "wind_configs": ["bundled_python_core"],
                        "reserved_features": ["word_report"],
                    }
                )
            if path == "/api/library":
                return self.send_json(get_library())
            if path == "/api/model-draft":
                return self.send_json(get_model_draft())
            if path == "/api/tower-types":
                return self.send_json(list_tower_types())
            parts = [p for p in path.split("/") if p]
            if len(parts) == 4 and parts[:2] == ["api", "tower-types"] and parts[3] == "geometry":
                return self.send_json(get_tower_geometry(parts[2]))
            if len(parts) == 3 and parts[:2] == ["api", "tower-types"]:
                return self.send_json(get_tower_type_config(parts[2]))
            if path.startswith("/docs/tower_body_schematics/") or path.startswith("/docs/tower_diaphragm_schematics/") or path.startswith("/docs/tower_head_schematics/"):
                return self.send_repo_file(path.lstrip("/"))
            if path.startswith("/batch_build/tower_types/"):
                return self.send_repo_file(path.lstrip("/"))
            if path == "/api/projects":
                return self.send_json({"projects": [enrich_project(project) for project in list_projects()]})
            parts = [p for p in path.split("/") if p]
            if len(parts) == 3 and parts[:2] == ["api", "projects"]:
                return self.send_json(enrich_project(get_project(parts[2])))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "model-input":
                return self.send_json(project_model_input(parts[2]))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "load-input":
                return self.send_json(project_load_input(parts[2]))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "files":
                base = project_dir(parts[2])
                rows = []
                for file in sorted(base.rglob("*")):
                    if file.is_file():
                        rows.append({"path": str(file.relative_to(base)), "size": file.stat().st_size})
                return self.send_json({"files": rows})
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "process-results":
                return self.send_json(list_project_process_results(parts[2]))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "earthquake-records":
                return self.send_json(list_project_earthquake_records(parts[2]))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "earthquake-result":
                return self.send_json(project_earthquake_result(parts[2]))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "file":
                rel = qs.get("path", [""])[0]
                base = project_dir(parts[2]).resolve()
                target = (base / rel).resolve()
                try:
                    target.relative_to(base)
                except ValueError:
                    return self.send_json({"error": "invalid path"}, HTTPStatus.BAD_REQUEST)
                if not target.is_file():
                    return self.send_json({"error": "invalid path"}, HTTPStatus.BAD_REQUEST)
                return self.stream_file(target,"inline")
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "wind-preview":
                base = project_dir(parts[2]).resolve()
                manifest = get_project(parts[2])
                point_files = []
                geometry_only = qs.get("geometry_only", ["0"])[0] == "1"
                preferred_text = str((manifest.get("last_geometry_force_points") or manifest.get("last_force_points") or manifest.get("last_wind_force_points")) if geometry_only else (manifest.get("last_wind_force_points") or manifest.get("last_force_points")) or "").strip()
                if preferred_text:
                    preferred = Path(preferred_text)
                    if not preferred.is_absolute():
                        preferred = base / preferred
                    preferred = preferred.resolve()
                    try:
                        preferred.relative_to(base)
                    except ValueError:
                        preferred = None
                    if preferred is not None and io_path(preferred).is_file():
                        point_files.append(preferred)
                force_path=Path(manifest.get('last_wind_force_record') or '')
                force_files=[force_path] if not geometry_only and io_path(force_path).is_file() else []
                if not point_files:
                    return self.send_json({"error": "Equivalent load point file not found; generate load points first" if geometry_only else "wind force point file not found; generate wind load first"}, HTTPStatus.NOT_FOUND)
                point_file = point_files[0]
                force_file = force_files[0] if force_files else None
                result_dir=point_file.parent if geometry_only else Path(manifest.get('last_wind_dir') or point_file.parent)
                validation_file = result_dir/'wind_validation_summary.json'
                fragment_file = result_dir/'wind_load_fragments_geometry.csv'
                if not io_path(fragment_file).is_file():
                    fragment_file = point_file.with_suffix('.fragments.jsonl')
                if not io_path(fragment_file).is_file():fragment_file = None
                validation = {}
                if validation_file and io_path(validation_file).is_file():
                    validation = json.loads(io_path(validation_file).read_text(encoding="utf-8", errors="replace"))
                point_config = {}
                config_text = str(manifest.get("last_load_point_config") or "").strip()
                config_file = Path(config_text) if config_text else base / "input" / "load_point_config.json"
                if not config_file.is_absolute():
                    config_file = base / config_file
                config_file = config_file.resolve()
                try:
                    config_file.relative_to(base)
                except ValueError:
                    config_file = base / "input" / "load_point_config.json"
                if io_path(config_file).is_file():
                    point_config = json.loads(io_path(config_file).read_text(encoding="utf-8", errors="replace"))
                points = []
                point_summary = {"count": 0, "area_proj": 0.0, "by_type": {}}
                from .portable.force_point_io import read_points
                if True:
                    reader = read_points(point_file,include_fragments=False)
                    for i, row in enumerate(reader):
                        def val(*names, default=0.0):
                            for name in names:
                                if name in row and str(row[name]).strip() != "":
                                    try:
                                        return float(row[name])
                                    except ValueError:
                                        return default
                            return default
                        type_name = row.get("type_name") or row.get("Type") or row.get("type") or ""
                        area = val("A_proj", "area_geom_sum", "area_geom", "Area", "area")
                        if area <= 0:
                            area = val("length_sum") * val("diameter_eq")
                        point_summary["count"] += 1
                        point_summary["area_proj"] += area
                        bucket = point_summary["by_type"].setdefault(type_name.upper() or "UNKNOWN", {"count": 0, "area_proj": 0.0})
                        bucket["count"] += 1
                        bucket["area_proj"] += area
                        points.append({
                            "id": i + 1,
                            "label": row.get("PointID") or row.get("point_id") or row.get("label") or row.get("Label") or str(i + 1),
                            "type": type_name,
                            "x": val("x", "X", "coord_x"),
                            "y": val("y", "Y", "coord_y"),
                            "z": val("z", "Z", "coord_z"),
                            "area": area,
                            "tower_name": row.get("tower_name") or "",
                            "span_name": row.get("span_name") or "",
                            "wire_kind": row.get("wire_kind") or "",
                            "slot_name": row.get("slot_name") or "",
                            "fx": 0.0,
                            "fy": 0.0,
                            "fz": 0.0,
                            "f": 0.0,
                        })
                if force_file and points:
                    maxima = [[0.0, 0.0, 0.0] for _ in points]
                    is_vector_force = "wind_Fvec_" in force_file.name or force_file.name.startswith("cfd_wind_Fvec_")
                    theta_match = re.search(r"(?:theta_|force_points_|timeseries_)([-+]?\d+(?:p\d+|\.\d+)?)", str(force_file), re.I)
                    theta_deg = 0.0
                    if theta_match:
                        try:
                            theta_deg = float(theta_match.group(1).replace("p", "."))
                        except ValueError:
                            theta_deg = 0.0
                    theta_rad = math.radians(theta_deg)
                    theta_c = math.cos(theta_rad)
                    theta_s = math.sin(theta_rad)
                    with io_path(force_file).open("r", encoding="utf-8-sig", errors="replace") as f:
                        for line_no, line in enumerate(f):
                            parts_line = [p for p in line.replace(",", " ").split() if p]
                            nums = []
                            for part in parts_line:
                                try:
                                    nums.append(float(part))
                                except ValueError:
                                    nums = []
                                    break
                            if len(nums) < 1:
                                continue
                            values = nums[1:] if len(nums) >= len(points) + 1 else nums
                            if is_vector_force and len(values) >= 3 * len(points):
                                for i in range(min(len(points), len(values) // 3)):
                                    fx = values[3 * i]
                                    fy = values[3 * i + 1]
                                    fz = values[3 * i + 2]
                                    if abs(fx) > abs(maxima[i][0]):
                                        maxima[i][0] = fx
                                    if abs(fy) > abs(maxima[i][1]):
                                        maxima[i][1] = fy
                                    if abs(fz) > abs(maxima[i][2]):
                                        maxima[i][2] = fz
                            elif len(values) >= 2 * len(points):
                                for i in range(min(len(points), len(values) // 2)):
                                    fx = values[2 * i]
                                    fy = values[2 * i + 1]
                                    if abs(fx) > abs(maxima[i][0]):
                                        maxima[i][0] = fx
                                    if abs(fy) > abs(maxima[i][1]):
                                        maxima[i][1] = fy
                            elif len(values) >= len(points):
                                for i in range(min(len(points), len(values))):
                                    force = values[i]
                                    fx = force * theta_c
                                    fy = force * theta_s
                                    if abs(fx) > abs(maxima[i][0]):
                                        maxima[i][0] = fx
                                    if abs(fy) > abs(maxima[i][1]):
                                        maxima[i][1] = fy
                    from .utils.wind_statistics import complete_force_statistics
                    peaks,envelopes=complete_force_statistics(force_file,len(points),theta_deg)
                    for i, point in enumerate(points):
                        peak=peaks[i] or {"vector":[0.,0.,0.],"resultant":0.,"time_s":None}
                        point.update(fx=peak["vector"][0],fy=peak["vector"][1],fz=peak["vector"][2],f=peak["resultant"],
                                     peak_time_s=peak["time_s"],component_envelope=envelopes[i],peak_definition="synchronous resultant; component envelope is asynchronous")
                preview_geometry = {}
                from .services.project_service import project_input_record
                model_record=project_input_record(parts[2],'model_config.json')
                path_map={}
                selected_id = manifest.get('module_generations',{}).get('load_force_points',{}).get('latest_successful') if geometry_only else manifest.get('last_wind_run_id')
                selected=next((task for task in manifest.get('tasks',[]) if task.get('task_id')==selected_id), {})
                if selected.get('run_directory'):
                    run=Path(selected['run_directory'])
                    model_file=run/'dependencies/input/model_config.json'
                    if io_path(model_file).is_file():model_record=json.loads(io_path(model_file).read_text(encoding='utf-8'))
                    dependency_file=run/'dependency_manifest.json'
                    if io_path(dependency_file).is_file():path_map=json.loads(io_path(dependency_file).read_text(encoding='utf-8')).get('path_map',{})
                model_config_file = base / "input" / "model_config.json"
                if model_record:
                    try:
                        model_config = model_record
                        model_source = model_config.get("source") if isinstance(model_config, dict) else None
                        if isinstance(model_source, dict):
                            from .utils.run_context import task_execution
                            with task_execution(parts[2],base/'ui_preview',path_map):
                                model_source = dict(model_source, _project_id=parts[2])
                                preview_geometry = preview_model_geometry(model_source)
                    except (OSError, ValueError, TypeError, json.JSONDecodeError):
                        preview_geometry = {}
                return self.send_json({
                    "points": points,
                    "point_file": str(point_file.relative_to(base)),
                    "force_file": str(force_file.relative_to(base)) if force_file else "",
                    "fragment_file": str(fragment_file.relative_to(base)) if fragment_file else "",
                    "point_summary": point_summary,
                    "point_config": point_config,
                    "validation": validation,
                    "geometry": preview_geometry,
                })
            if len(parts)==4 and parts[:2]==['api','projects'] and parts[3]=='wind-force-history':
                from .services.wind_force_history import force_history
                return self.send_json(force_history(project_dir(parts[2]),get_project(parts[2]),qs.get('task',[''])[0],int(qs.get('point',['1'])[0])))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "wind-diagnostics":
                point = int(qs.get("point", ["1"])[0] or "1")
                task_id = str(qs.get("task", [""])[0] or "")
                selected_path = str(qs.get("path", [""])[0] or "")
                diagnostic_options={key:qs[key][0] for key in ("pair","start","end","psd_segment","coherence_segment","psd_method","psd_min","psd_max","coherence_max") if key in qs}
                data = _wind_diagnostics(parts[2], point, task_id, selected_path, options=diagnostic_options)
                status = HTTPStatus.NOT_FOUND if "error" in data else HTTPStatus.OK
                return self.send_json(data, status)
            if len(parts) == 3 and parts[:2] == ["api", "tasks"]:
                task = get_task(parts[2]) or find_persisted_task(parts[2])
                return self.send_json(enrich_task_status(task) if task else {"error": "task not found"}, HTTPStatus.OK if task else HTTPStatus.NOT_FOUND)
            if len(parts) == 4 and parts[:2] == ["api", "tasks"] and parts[3] == "logs":
                task = get_task(parts[2]) or find_persisted_task(parts[2])
                if not task:
                    return self.send_json({"error": "task not found"}, HTTPStatus.NOT_FOUND)
                task = enrich_task_status(task)
                log_path = Path(task["log_file"])
                log = log_path.read_text(encoding="utf-8", errors="replace") if log_path.is_file() else ""
                stat = log_path.stat() if log_path.is_file() else None
                lower = log.lower()
                has_error = bool(task.get("runtime", {}).get("has_error")) or any(marker in lower for marker in ("error:", "traceback", "failed", "failure_reason", "abaqus error", "runtimeerror"))
                lines = [line for line in log.splitlines() if line.strip()]
                return self.send_json({
                    "task": task,
                    "log": log,
                    "log_size": stat.st_size if stat else 0,
                    "log_mtime": stat.st_mtime if stat else 0,
                    "has_error": has_error,
                    "last_lines": lines[-20:],
                })
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "csv":
                rel = qs.get("path", [""])[0]
                base = project_dir(parts[2]).resolve()
                target = (base / rel).resolve()
                if base not in target.parents:
                    return self.send_json({"error": "invalid path"}, HTTPStatus.BAD_REQUEST)
                with target.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                    rows = []
                    for i, row in enumerate(csv.reader(f)):
                        rows.append(row)
                        if i > 80:
                            break
                return self.send_json({"rows": rows})
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "download":
                rel = qs.get("path", [""])[0]
                base = project_dir(parts[2]).resolve()
                target = (base / rel).resolve()
                if base not in target.parents or not io_path(target).is_file():
                    return self.send_json({"error": "invalid path"}, HTTPStatus.BAD_REQUEST)
                return self.stream_file(target,"attachment")
            return self.send_static(path)
        except Exception as exc:
            if self._response_started:
                self.close_connection=True
                return
            return self.send_json({"error": str(exc), "traceback": traceback.format_exc()}, HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_POST(self):
        self._response_started=False
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        try:
            parts = [p for p in path.split("/") if p]
            if len(parts) == 5 and parts[:3] == ["api", "earthquake", "jobs"] and parts[4] == "open":
                return self.send_json(open_earthquake_job_directory(parts[3]))
            if len(parts) >= 5 and parts[:2] == ["api", "projects"] and parts[3] == "loads" and parts[4] == "cfd-file":
                length = int(self.headers.get("Content-Length", "0"))
                filename = qs.get("filename", ["cfd_velocity.csv"])[0]
                return self.send_json(upload_cfd_wind_file(parts[2], filename, self.rfile, length), HTTPStatus.CREATED)
            payload = read_body(self)
            if path == "/api/earthquake/import":
                return self.send_json(import_earthquake_records(payload), HTTPStatus.CREATED)
            if path in ("/api/earthquake/preview", "/api/earthquake/jobs"):
                config = seismic.validate_config(payload)
                if path == "/api/earthquake/preview":
                    return self.send_json(seismic.build_preview(config))
                return self.send_json(seismic.submit_job(config), HTTPStatus.ACCEPTED)
            if path == "/api/projects":
                return self.send_json(create_project(payload), HTTPStatus.CREATED)
            if path == "/api/library":
                if payload.get("reset"):
                    return self.send_json(reset_library())
                return self.send_json(save_library(payload))
            if path == "/api/model-draft":
                return self.send_json(save_model_draft(payload))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "model-input":
                return self.send_json(save_project_model_input(parts[2], payload))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "load-input":
                return self.send_json(save_project_load_input(parts[2], payload))
            if len(parts) == 4 and parts[:2] == ["api", "projects"] and parts[3] == "module-input":
                return self.send_json(save_project_module_input(parts[2], str(payload.get("module") or ""), payload.get("config")))
            if path == "/api/model-preview":
                return self.send_json(preview_model_geometry(payload), HTTPStatus.CREATED)
            if path == "/api/wind-parameter-preview":
                return self.send_json(preview_wind_parameters(payload), HTTPStatus.CREATED)
            if path == "/api/wind-preview-export":
                from .services.wind_preview_export import export_wind_preview
                content,filename=export_wind_preview(payload)
                self.send_response(HTTPStatus.OK)
                self.send_header('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
                self.send_header('Content-Disposition','attachment; filename="'+filename+'"')
                self.send_header('Content-Length',str(len(content)))
                self.send_header('Cache-Control','no-store')
                self.end_headers()
                return self.wfile.write(content)
            if path == "/api/terrain-factor-preview":
                return self.send_json(preview_terrain_factors(payload), HTTPStatus.CREATED)
            if path == "/api/wind-terrain-preview":
                return self.send_json(preview_wind_terrain(payload), HTTPStatus.CREATED)
            if path == "/api/wind-terrain-elevation":
                return self.send_json(query_wind_terrain_elevation(payload), HTTPStatus.CREATED)
            if path == "/api/tower-types/preview":
                return self.send_json(preview_generated_tower(payload), HTTPStatus.CREATED)
            if path == "/api/tower-types":
                return self.send_json(save_generated_tower(payload), HTTPStatus.CREATED)
            if len(parts) >= 5 and parts[:2] == ["api", "projects"]:
                project_id = parts[2]
                area = parts[3]
                action = parts[4]
                if area == "tasks" and len(parts) == 6 and parts[5] == "open":
                    return self.send_json(open_project_task_directory(project_id, action))
                if area == "model" and action == "build":
                    return self.send_json(build_model(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "loads" and action == "wind-velocity":
                    from .services.wind_stage_service import build_velocity
                    return self.send_json(build_velocity(project_id,payload),HTTPStatus.ACCEPTED)
                if area == "loads" and action == "wind":
                    return self.send_json(build_wind_load(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "loads" and action == "force-points":
                    return self.send_json(build_force_points(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "loads" and action == "seismic":
                    return self.send_json(import_earthquake_load(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "loads" and action == "mountain-wind":
                    payload.setdefault("wind_config", "wind_config_demo_mountain_cn.m")
                    return self.send_json(build_wind_load(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "analysis" and action == "single-tower-modal":
                    return self.send_json(run_single_tower_modal(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "analysis" and action == "system-modal":
                    return self.send_json(run_system_modal(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "analysis" and action == "wind-dynamic":
                    return self.send_json(run_wind_dynamic(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "analysis" and action == "seismic-dynamic":
                    return self.send_json(run_seismic_dynamic(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "analysis" and action == "run-inp":
                    payload.setdefault("write_only", False)
                    return self.send_json(run_analysis_inp(project_id, payload), HTTPStatus.ACCEPTED)
                if area == "analysis" and action == "upload-inp":
                    return self.send_json(upload_analysis_inp(project_id, payload), HTTPStatus.CREATED)
                if area == "report":
                    return self.send_json(reserved_feature("report_export"), HTTPStatus.NOT_IMPLEMENTED)
            return self.send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
        except Exception as exc:
            if getattr(self,"_response_started",False):
                self.close_connection=True
                return
            return self.send_json({"error": str(exc), "traceback": traceback.format_exc()}, HTTPStatus.BAD_REQUEST)

    def do_DELETE(self):
        self._response_started=False
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            parts = [p for p in path.split("/") if p]
            if len(parts) == 4 and parts[:3] == ["api", "earthquake", "jobs"]:
                return self.send_json(delete_earthquake_job(parts[3]))
            if len(parts) == 3 and parts[:2] == ["api", "projects"]:
                return self.send_json(delete_project(parts[2]))
            if len(parts) == 6 and parts[:2] == ["api", "projects"] and parts[3] == "tasks" and parts[5] == "artifacts":
                remove_task(parts[4])
                return self.send_json(delete_task_artifacts(parts[2], parts[4]))
            if len(parts) == 3 and parts[:2] == ["api", "tasks"]:
                remove_task(parts[2])
                return self.send_json(delete_task(parts[2]))
            if len(parts) == 3 and parts[:2] == ["api", "tower-types"]:
                return self.send_json(delete_tower_type(parts[2]))
            return self.send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
        except Exception as exc:
            if getattr(self,"_response_started",False):
                self.close_connection=True
                return
            return self.send_json({"error": str(exc), "traceback": traceback.format_exc()}, HTTPStatus.BAD_REQUEST)


def _same_instance(url, timeout=.8):
    try:
        with urlopen(url+"/api/build-info",timeout=timeout) as response:
            return compatible(json.loads(response.read()),identity(APP_BUILD_ID,APP_EDITION))
    except Exception:
        return False


class ExclusiveThreadingHTTPServer(ThreadingHTTPServer):
    # Windows SO_REUSEADDR can admit multiple listeners on one address.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def select_local_server(host, requested_port, search_limit):
    from concurrent.futures import ThreadPoolExecutor
    candidates = [(requested_port + offset, "http://%s:%d" % (host, requested_port + offset))
                  for offset in range(search_limit + 1)]
    # Discover this build and data root throughout the range before choosing a
    # free earlier port; otherwise repeated launches create duplicate instances.
    with ThreadPoolExecutor(max_workers=min(8, len(candidates))) as pool:
        matches = list(pool.map(lambda item: _same_instance(item[1], timeout=.3), candidates))
    for (_, url), matched in zip(candidates, matches):
        if matched:
            return None, url
    for port, candidate_url in candidates:
        try:
            server = ExclusiveThreadingHTTPServer((host, port), Handler)
        except OSError as exc:
            # Windows may report WSAEACCES for an occupied exclusive socket.
            if exc.errno not in (48, 98, 10048) and getattr(exc, "winerror", None) not in (10013, 10048):
                raise
            if _same_instance(candidate_url, timeout=2):
                return None, candidate_url
            continue
        return server, candidate_url
    raise OSError("No available local port in range %d-%d" % (requested_port, requested_port + search_limit))


def main():
    host = os.environ.get("TLS_WEBUI_HOST", "127.0.0.2")
    requested_port = int(os.environ.get("TLS_WEBUI_PORT", "8781"))
    search_limit = max(0, int(os.environ.get("TLS_WEBUI_PORT_SEARCH_LIMIT", "20")))
    server, url = select_local_server(host, requested_port, search_limit)
    if server is None:
        if os.environ.get("TLS_WEBUI_NO_BROWSER", "").lower() not in ("1", "true", "yes"):
            webbrowser.open(url, new=2, autoraise=True)
        print("TLS modular WebUI already running: %s" % url)
        return
    from .services.task_execution_service import recover_interrupted
    recover_interrupted()
    print("TLS modular WebUI: %s" % url)

    def open_browser():
        time.sleep(0.8)
        webbrowser.open(url, new=2, autoraise=True)

    if os.environ.get("TLS_WEBUI_NO_BROWSER", "").lower() not in ("1", "true", "yes"):
        threading.Thread(target=open_browser, daemon=True).start()
    server.serve_forever()


if __name__ == "__main__":
    main()

from __future__ import annotations
from ..utils.long_paths import io_path

import re
import csv
import math
import shutil
import time
import uuid
from copy import deepcopy
from pathlib import Path

from ..utils.json_io import read_json, write_json
from ..utils.paths import PROJECTS_DIR
from ..utils.transactions import project_transaction, file_transaction
from ..utils.run_context import execution_root

class ProjectManifest(dict):
    def __init__(self, data):
        super().__init__(data)
        self.baseline = deepcopy(data)


PROJECT_MODULE_INPUT_FILES = {
    "load_points": "load_point_config.json",
    "earthquake": "earthquake_config.json",
    "seismic_loading": "seismic_loading_config.json",
    "analysis": "analysis_config.json",
    "postprocess": "postprocess_config.json",
}


def now_text() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S")


def safe_name(text: str, default: str = "project") -> str:
    value = re.sub(r"[^0-9A-Za-z_]+", "_", str(text or "")).strip("_")
    if not value:
        value = default
    if value[0].isdigit():
        value = "P_" + value
    return value[:60]


def project_dir(project_id: str) -> Path:
    path = (PROJECTS_DIR / project_id).resolve()
    if PROJECTS_DIR.resolve() not in path.parents and path != PROJECTS_DIR.resolve():
        raise ValueError("Invalid project id")
    return execution_root(project_id) or path


def project_input_state(project_id: str) -> dict:
    """Return all project-scoped inputs used by WebUI modules 01-07."""
    input_dir = project_dir(project_id) / "input"
    state = {
        "model_config": read_json(input_dir / "model_config.json", {}),
        "terrain_config": read_json(input_dir / "terrain_config.json", {}),
        "load_point_config": read_json(input_dir / "load_point_config.json", {}),
        "load_config": read_json(input_dir / "load_config.json", {}),
        "earthquake_config": read_json(input_dir / "earthquake_config.json", {}),
        "seismic_loading_config": project_seismic_loading_input(project_id),
        "seismic_config": read_json(input_dir / "seismic_config.json", {}),
        "analysis_config": read_json(input_dir / "analysis_config.json", {}),
        "wind_analysis_config": read_json(input_dir / "wind_analysis_config.json", {}),
        "seismic_analysis_config": read_json(input_dir / "seismic_analysis_config.json", {}),
        "damping_config": read_json(input_dir / "damping_config.json", {}),
        "output_request_config": read_json(input_dir / "output_request_config.json", {}),
        "abaqus_job_config": read_json(input_dir / "abaqus_job_config.json", {}),
        "postprocess_config": read_json(input_dir / "postprocess_config.json", {}),
        "module_parameter_index": read_json(input_dir / "module_parameter_index.json", {}),
    }
    for key in list(state):
        if key != "seismic_loading_config":
            state[key] = project_input_record(project_id,key+".json")
    return state

def project_input_record(project_id, filename):
    base=project_dir(project_id)
    original=base/"input"/filename
    manifest=read_json(base/"manifest.json",{})
    pointer=Path(manifest.get("module_input_paths",{}).get(filename) or original)
    if pointer.is_file() and (not original.is_file() or pointer.stat().st_mtime_ns>original.stat().st_mtime_ns):
        return read_json(pointer,{})
    return read_json(original,{})

def seismic_history_directory(project_id):
    base=project_dir(project_id)
    if execution_root(project_id):
        return base/"loads"/"seismic_histories"
    manifest=read_json(base/"manifest.json",{})
    from .artifact_registry import resolve_legacy
    manifest=resolve_legacy(manifest,base)
    path=Path(manifest.get("last_seismic_dir") or "")
    return path if path.is_dir() and manifest.get("last_seismic_dir") else base/"loads"/"seismic_histories"


@project_transaction
def save_project_module_input(project_id: str, module: str, source: dict) -> dict:
    """Persist one editable module configuration in the selected project."""
    if module not in PROJECT_MODULE_INPUT_FILES:
        raise ValueError("Unsupported project input module: %s" % module)
    if not isinstance(source, dict):
        raise ValueError("Project module input must be a JSON object")
    manifest = get_project(project_id)
    record = dict(source)
    if module == "seismic_loading":
        record = validate_seismic_loading(project_id, source)
    record["draft_saved_at"] = now_text()
    filename = PROJECT_MODULE_INPUT_FILES[module]
    write_json(project_dir(project_id) / "input" / filename, record)
    if module == "earthquake" and record.get("mode") in ("response", "psd"):
        # Loading edits do not regenerate histories. Persist the deterministic
        # tower/axis mapping if the existing histories cover the selected axes.
        try:
            save_automatic_seismic_loading(project_id, record)
        except ValueError:
            pass  # Project read/INP validation exposes incomplete coverage.
    manifest["%s_input_saved_at" % module] = record["draft_saved_at"]
    save_project(manifest)
    return record


def project_seismic_loading_input(project_id: str) -> dict:
    """Read Loads-owned settings, with a non-mutating fallback for older projects."""
    input_dir = project_dir(project_id) / "input"
    config = project_input_record(project_id,"earthquake_config.json")
    if config.get("mode") in ("response", "psd"):
        try:
            return {**automatic_seismic_loading(project_id, config), "settings_source": "spatial_layout"}
        except ValueError as error:
            common = config.get("common") or {}
            return {"component_directions": seismic_component_directions(common),
                    "coordinate_system": common.get("coordinate_system", "global"),
                    "principal_azimuth_deg": common.get("principal_azimuth_deg", 0),
                    "assignment_mode": "automatic", "assignments": [],
                    "settings_source": "spatial_layout", "loading_error": str(error)}
    saved = project_input_record(project_id,"seismic_loading_config.json")
    if isinstance(saved, dict) and saved:
        return {**saved, "settings_source": "loads"}
    for filename in ("seismic_analysis_config.json", "analysis_config.json"):
        legacy = read_json(input_dir / filename, {})
        rows = legacy.get("assignments") or legacy.get("seismic_assignments") or []
        if rows:
            directions = [axis for axis in "XYZ" if any(row.get("direction") == axis for row in rows)]
            return {
                "schema_version": 1, "settings_source": "legacy_analysis",
                "component_directions": directions, "assignments": rows,
                "coordinate_system": legacy.get("coordinate_system") or legacy.get("seismic_coordinate_system") or "global",
                "principal_azimuth_deg": legacy.get("principal_azimuth_deg", legacy.get("seismic_principal_azimuth_deg", 0)),
            }
    return {}


def seismic_component_directions(common: dict) -> list[str]:
    return common.get("component_directions") or list("XYZ"[:int(common.get("component_mode", 1))])


def automatic_seismic_loading(project_id: str, config: dict) -> dict:
    """Bind simulated supports to towers without a second loading editor."""
    common = config.get("common") or {}
    directions = seismic_component_directions(common)
    base = project_dir(project_id)
    source = project_input_record(project_id,"model_config.json").get("source") or {}
    towers = [str(row.get("point_name") or "") for row in (source.get("model_detail") or {}).get("chainPointRows", []) if row.get("kind") == "tower"]
    if not towers or len(set(towers)) != len(towers) or any(not name for name in towers):
        raise ValueError("Automatic seismic loading requires unique tower names")
    if common.get("geometry_mode") == "tower_coordinates":
        support_names = [str(row.get("name") or "") for row in common.get("site_coordinates", [])]
        if len(support_names) != len(towers) or set(support_names) != set(towers):
            raise ValueError("Generated support names must match the current towers")
    else:
        if len(common.get("distances", [])) + 1 != len(towers):
            raise ValueError("Generated support count must match the current tower count")
        support_names = towers
    directory = seismic_history_directory(project_id)
    generated = read_json(directory / "config.json", {})
    if generated.get("mode") in ("response", "psd", "imported") and generated["mode"] != config.get("mode"):
        raise ValueError("Selected generation method differs from saved histories; generate the selected method first")
    rows = []
    for index, name in enumerate(support_names, 1):
        primary = directory / ("EQ_S%02d_%s_acceleration.csv" % (index,"psd" if config.get("mode")=="psd" else "response"))
        if not primary.is_file() and config.get("mode")=="psd":
            primary = directory / ("EQ_S%02d_response_acceleration.csv" % index)  # Legacy V3 bundle.
        if primary.is_file():
            with primary.open("r", encoding="utf-8-sig", newline="") as stream:
                header = next(csv.reader(stream), [])
            for axis in directions:
                column = next((item for item in header if item.upper() == axis), "")
                # Legacy single-X response histories have a non-axis header.
                if not column and axis == "X" and directions == ["X"]:
                    data = [item for item in header if item.lower() not in ("time_s", "time", "t")]
                    column = data[0] if len(data) == 1 else ""
                if not column:
                    raise ValueError("Selected component %s is absent at support %s; regenerate ground motions" % (axis, index))
                rows.append({"tower_name": name, "file_path": str(primary.relative_to(base)), "column": column, "direction": axis, "scale": 1})
        elif config.get("mode") == "psd":
            channels = {"X": "surface_PSV_horizontal", "Y": "surface_SH", "Z": "surface_PSV_vertical"}
            for axis in directions:
                path = directory / ("EQ_S%02d_%s_acceleration.csv" % (index, channels.get(axis, "invalid")))
                if not path.is_file():
                    raise ValueError("Selected component %s is absent at support %s; regenerate ground motions" % (axis, index))
                with path.open("r", encoding="utf-8-sig", newline="") as stream:
                    data = [item for item in next(csv.reader(stream), []) if item.lower() not in ("time_s", "time", "t")]
                if len(data) != 1:
                    raise ValueError("PSD support history must contain one acceleration column")
                rows.append({"tower_name": name, "file_path": str(path.relative_to(base)), "column": data[0], "direction": axis, "scale": 1})
        else:
            raise ValueError("Generate ground motions for all current towers first")
    settings = validate_seismic_loading(project_id, {
        "component_directions": directions, "coordinate_system": common.get("coordinate_system", "global"),
        "principal_azimuth_deg": common.get("principal_azimuth_deg", 0), "assignments": rows})
    return {**settings, "assignment_mode": "automatic", "source_job_id": config.get("source_job_id", ""), "site_tower_order": support_names}


def save_automatic_seismic_loading(project_id: str, config: dict) -> dict:
    settings = automatic_seismic_loading(project_id, config)
    settings["draft_saved_at"] = now_text()
    write_json(project_dir(project_id) / "input" / "seismic_loading_config.json", settings)
    return settings


def validate_seismic_loading(project_id: str, source: dict) -> dict:
    coordinate = str(source.get("coordinate_system") or "global")
    if coordinate not in ("global", "tower_local", "seismic_principal"):
        raise ValueError("Invalid seismic coordinate system")
    angle = float(source.get("principal_azimuth_deg", 0))
    if not math.isfinite(angle) or not -360 <= angle <= 360:
        raise ValueError("Seismic principal-axis azimuth must be within [-360, 360]")
    directions = source.get("component_directions")
    if not isinstance(directions, list) or not directions or any(not isinstance(axis, str) or axis not in ("X", "Y", "Z") for axis in directions) or len(set(directions)) != len(directions):
        raise ValueError("Select one to three distinct seismic components: X, Y, Z")
    directions = [axis for axis in "XYZ" if axis in directions]
    rows = source.get("assignments")
    if not isinstance(rows, list) or not rows:
        raise ValueError("Save a ground-motion assignment for every tower in Loads first")
    draft = read_json(project_dir(project_id) / "input" / "model_config.json", {}).get("source") or {}
    towers = {str(row.get("point_name")) for row in (draft.get("model_detail") or {}).get("chainPointRows", []) if row.get("kind") == "tower"}
    normalized, keys = [], set()
    base = project_dir(project_id).resolve()
    for row in rows:
        tower = str(row.get("tower_name") or "").strip()
        axis = str(row.get("direction") or "").upper()
        column = str(row.get("column") or "").strip()
        scale = float(row.get("scale", 1))
        if not tower or axis not in directions or not column or not math.isfinite(scale):
            raise ValueError("Invalid ground-motion assignment for tower %s" % tower)
        path_text = str(row.get("file_path") or "").replace("\\", "/")
        # Rebase histories when a portable project is moved to another directory.
        marker = "/%s/" % project_id
        if marker in path_text:
            path_text = path_text.split(marker, 1)[1]
        path = (base / path_text).resolve()
        if base not in path.parents or not path.is_file():
            raise ValueError("Ground-motion history must exist inside the selected project")
        with path.open("r", encoding="utf-8-sig", newline="") as stream:
            header = next(csv.reader(stream), [])
        if column not in header or column.lower() in ("time", "time_s", "t"):
            raise ValueError("Invalid ground-motion column %s for tower %s" % (column, tower))
        key = (tower, axis)
        if key in keys:
            raise ValueError("Duplicate seismic direction %s for tower %s" % (axis, tower))
        keys.add(key)
        normalized.append({"tower_name": tower, "file_path": str(path.relative_to(base)).replace("\\", "/"), "column": column, "direction": axis, "scale": scale})
    expected = {(tower, axis) for tower in (towers or {row["tower_name"] for row in normalized}) for axis in directions}
    if keys != expected:
        raise ValueError("Seismic assignments must cover every tower and selected component")
    return {"schema_version": 1, "component_directions": directions, "coordinate_system": coordinate, "principal_azimuth_deg": angle, "assignments": normalized}


def saved_seismic_analysis_payload(project_id: str, payload: dict) -> dict:
    """Analysis consumes a saved snapshot; request fields cannot override loading."""
    settings = validate_seismic_loading(project_id, project_seismic_loading_input(project_id))
    rows = [{**row, "file_path": str((project_dir(project_id) / row["file_path"]).resolve())} for row in settings["assignments"]]
    return {**payload, "seismic_assignments": rows, "assignments": rows,
            "seismic_coordinate_system": settings["coordinate_system"],
            "seismic_principal_azimuth_deg": settings["principal_azimuth_deg"],
            "seismic_load_source": "saved_load_settings"}


def project_model_input(project_id: str) -> dict:
    """Return the modeling input currently associated with one project."""
    get_project(project_id)
    return project_input_record(project_id,"model_config.json")


@project_transaction
def save_project_model_input(project_id: str, source: dict) -> dict:
    """Persist an editable modeling draft without discarding later build metadata."""
    if not isinstance(source, dict):
        raise ValueError("Modeling input must be a JSON object")
    manifest = get_project(project_id)
    path = project_dir(project_id) / "input" / "model_config.json"
    current = read_json(path, {})
    record = dict(current) if isinstance(current, dict) else {}
    record["source"] = source
    record["draft_saved_at"] = now_text()
    record.setdefault("task_type", "model_draft")
    write_json(path, record)
    manifest["model_input_saved_at"] = record["draft_saved_at"]
    save_project(manifest)
    return record


def project_load_input(project_id: str) -> dict:
    """Return the wind/load input currently associated with one project."""
    get_project(project_id)
    return project_input_record(project_id,"load_config.json")


@project_transaction
def save_project_load_input(project_id: str, source: dict) -> dict:
    """Persist the editable wind/load input for one project."""
    if not isinstance(source, dict):
        raise ValueError("Load input must be a JSON object")
    manifest = get_project(project_id)
    record = dict(source)
    record["draft_saved_at"] = now_text()
    write_json(project_dir(project_id) / "input" / "load_config.json", record)
    manifest["load_input_saved_at"] = record["draft_saved_at"]
    save_project(manifest)
    return record


def manifest_path(project_id: str) -> Path:
    return project_dir(project_id) / "manifest.json"


def get_project(project_id: str) -> dict:
    data = read_json(manifest_path(project_id), None)
    if not data:
        raise FileNotFoundError("Project not found: %s" % project_id)
    from .artifact_registry import resolve_legacy
    return ProjectManifest(resolve_legacy(data,project_dir(project_id)))


def save_project(manifest: dict) -> None:
    project_id = manifest["project_id"]
    with file_transaction(PROJECTS_DIR / ".locks" / (project_id + ".lock")):
        current = read_json(manifest_path(project_id), {})
        baseline = getattr(manifest,"baseline", None)
        changes = {k:v for k,v in manifest.items() if baseline is None or baseline.get(k)!=v}
        current.update(changes)
        current.update(updated_at=now_text(),schema_version=2)
        write_json(manifest_path(project_id), current)


def create_project(payload: dict) -> dict:
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    name = safe_name(payload.get("project_name") or payload.get("projectName") or "tls_project")
    project_id = "P" + time.strftime("%Y%m%d%H%M%S") + "_" + uuid.uuid4().hex[:6]
    base = project_dir(project_id)
    for sub in [
        "input/uploaded_case",
        "input/uploaded_config",
        "model/static_inp",
        "model/preview_geometry",
        "loads",
        "analysis/modal",
        "analysis/wind",
        "analysis/seismic",
        "results/raw_odb",
        "results/extracted_csv",
        "reports/html",
        "reports/markdown",
        "logs",
    ]:
        (base / sub).mkdir(parents=True, exist_ok=True)

    manifest = {
        "schema_version":2,
        "project_id": project_id,
        "project_name": name,
        "created_at": now_text(),
        "updated_at": now_text(),
        "status": "created",
        "case_file": "",
        "case_json": "",
        "static_inp": "",
        "wind_inp": "",
        "last_load_dir": "",
        "last_job_name": "",
        "last_odb": "",
        "last_result_dir": "",
        "last_analysis_inp": "",
        "tasks": [],
        "artifact_refs": {},
        "module_generations": {},
        "reserved_interfaces": {
            "word_report": "reserved_not_runnable",
        },
    }
    from .artifact_registry import POINTERS
    manifest.update({key:"" for key in POINTERS})
    write_json(base / "manifest.json", manifest)
    return manifest


def list_projects() -> list[dict]:
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    rows = []
    for path in PROJECTS_DIR.glob("*/manifest.json"):
        data = read_json(path, None)
        if data:
            rows.append(data)
    rows.sort(key=lambda item: item.get("updated_at", ""), reverse=True)
    return rows


@project_transaction
def delete_project(project_id: str) -> dict:
    manifest = get_project(project_id)
    if any(task.get("status") in ("queued","running") for task in manifest.get("tasks",[])):
        raise ValueError("Cannot delete a project with active tasks")
    base = project_dir(project_id).resolve()
    root = PROJECTS_DIR.resolve()
    if root not in base.parents:
        raise ValueError("Invalid project id")
    shutil.rmtree(base)
    return {
        "project_id": project_id,
        "project_name": manifest.get("project_name", ""),
        "deleted": True,
    }


@project_transaction
def add_task(project_id: str, task: dict) -> None:
    manifest = get_project(project_id)
    manifest.setdefault("tasks", []).append(task)
    manifest["status"] = task.get("status", manifest.get("status", "created"))
    save_project(manifest)


@project_transaction
def update_task(project_id: str, task_id: str, **fields) -> dict:
    manifest = get_project(project_id)
    found = None
    for task in manifest.setdefault("tasks", []):
        if task.get("task_id") == task_id:
            task.update(fields)
            found = task
            break
    if found is None:
        raise FileNotFoundError("Task not found: %s" % task_id)
    manifest["status"] = found.get("status", manifest.get("status", "created"))
    save_project(manifest)
    return found


def project_process_results(project_id: str) -> list[dict]:
    manifest = get_project(project_id)
    base = project_dir(project_id).resolve()
    rows: list[dict] = []
    for task in manifest.get("tasks", []):
        artifacts = task.get("artifacts") if isinstance(task.get("artifacts"), dict) else {}
        output_directory = str(artifacts.get("output_directory") or "")
        immutable_snapshot = bool(artifacts.get("immutable_snapshot"))
        output = task.get("output") or {}
        wind_files = output.get("wind_files") or output.get("summary", {}).get("files") or {}
        primary = Path(wind_files["u_txt"]) if wind_files.get("u_txt") else None
        primary_wind_relative = primary.relative_to(base).as_posix() if primary is not None and primary.is_relative_to(base) else ""
        force_files=output.get('force_files') or {}
        force_primary=Path(force_files['fvec_applied_txt']) if force_files.get('fvec_applied_txt') else None
        force_relative=force_primary.relative_to(base).as_posix() if force_primary and force_primary.is_relative_to(base) else ''
        stage=output.get('generation_stage','legacy_combined' if task.get('task_type')=='load_wind' else '')
        directory=Path(output.get('output_dir',''))
        files = []
        for item in artifacts.get("files", []):
            rel = str(item.get("path") or "").replace("\\", "/").lstrip("/")
            if not rel:
                continue
            target = (base / rel).resolve()
            try:
                target.relative_to(base)
            except ValueError:
                continue
            if stage in ("velocity","force") and not target.is_relative_to(directory):continue
            exists = io_path(target).is_file()
            stat = io_path(target).stat() if exists else None
            version_matches = bool(
                stat
                and stat.st_size == int(item.get("size", -1))
                and stat.st_mtime_ns == int(item.get("mtime_ns", -1))
            )
            version_state = "immutable" if immutable_snapshot and version_matches else (
                "current" if version_matches else ("superseded" if exists else "missing")
            )
            files.append({
                "name": target.name,
                "path": rel,
                "original_path": str(item.get("original_path") or rel),
                "size": stat.st_size if stat else int(item.get("size", 0) or 0),
                "exists": exists,
                "created": bool(item.get("created")),
                "version_matches": version_matches,
                "version_state": version_state,
                "viewable": exists and version_state in {"immutable", "current"},
            })
        log_path = Path(str(task.get("log_file") or ""))
        file_states = {item["version_state"] for item in files}
        if immutable_snapshot and file_states <= {"immutable"}:
            version_state = "immutable"
        elif "superseded" in file_states:
            version_state = "superseded"
        elif "missing" in file_states:
            version_state = "missing"
        elif files:
            version_state = "current"
        else:
            version_state = "unavailable"
        rows.append({
            "task_id": task.get("task_id", ""),
            "task_type": task.get("task_type", ""),
            "status": task.get("status", ""),
            "start_time": task.get("start_time", ""),
            "completed_at": task.get("end_time", ""),
            "output_directory": output_directory,
            "source_output_directory": str(artifacts.get("source_output_directory") or output_directory),
            "immutable_snapshot": immutable_snapshot,
            "primary_wind_file": primary_wind_relative,
            "primary_force_file":force_relative,"generation_stage":stage,
            "source_velocity_task_id":(output.get("source_velocity_ref") or {}).get("task_id", ""),
            "version_state": version_state,
            "file_count": int(artifacts.get("file_count", len(files)) or 0),
            "size_bytes": int(artifacts.get("size_bytes", sum(item["size"] for item in files)) or 0),
            "created_file_count": int(artifacts.get("created_file_count", 0) or 0),
            "modified_file_count": int(artifacts.get("modified_file_count", 0) or 0),
            "result_files": files,
            "log_available": io_path(log_path).is_file(),
            "tracked": bool(artifacts.get("tracked")),
            "can_delete": bool(artifacts.get("tracked")) and task.get("status") not in ("queued", "running"),
            "error_message": task.get("error_message", ""),
        })
    return rows


@project_transaction
def delete_task_artifacts(project_id: str, task_id: str) -> dict:
    manifest = get_project(project_id)
    base = project_dir(project_id).resolve()
    tasks = manifest.setdefault("tasks", [])
    task_index = next((index for index, task in enumerate(tasks) if task.get("task_id") == task_id), None)
    if task_index is None:
        raise FileNotFoundError("Task not found: %s" % task_id)
    task = tasks[task_index]
    if task.get("status") in ("queued", "running"):
        raise ValueError("Cannot delete a running task")
    artifacts = task.get("artifacts") if isinstance(task.get("artifacts"), dict) else {}
    if not artifacts.get("tracked"):
        raise ValueError("Task output file list is unavailable; result data cannot be deleted safely")

    deleted_files: list[str] = []
    preserved_files: list[str] = []
    missing_files: list[str] = []
    parent_dirs: set[Path] = set()
    for item in artifacts.get("files", []):
        rel = str(item.get("path") or "").replace("\\", "/").lstrip("/")
        if not rel:
            continue
        target = (base / rel).resolve()
        try:
            target.relative_to(base)
        except ValueError:
            preserved_files.append(rel)
            continue
        if not io_path(target).is_file():
            missing_files.append(rel)
            continue
        if not item.get("created"):
            preserved_files.append(rel)
            continue
        stat = io_path(target).stat()
        if stat.st_size != int(item.get("size", -1)) or stat.st_mtime_ns != int(item.get("mtime_ns", -1)):
            preserved_files.append(rel)
            continue
        io_path(target).unlink()
        deleted_files.append(rel)
        parent_dirs.add(target.parent)

    for directory in sorted(parent_dirs, key=lambda path: len(path.parts), reverse=True):
        current = directory
        while current != base:
            try:
                current.rmdir()
            except OSError:
                break
            current = current.parent
    artifact_root=Path(str((task.get("artifacts") or {}).get("output_directory") or ""))
    if artifact_root.is_dir() and artifact_root.name=="artifacts" and base in artifact_root.resolve().parents:
        # Remove empty snapshot directories only; preserve every changed/untracked file.
        for directory in sorted((path for path in artifact_root.rglob("*") if path.is_dir()),key=lambda path:len(path.parts),reverse=True):
            try:directory.rmdir()
            except OSError:pass
        try:artifact_root.rmdir()
        except OSError:pass

    log_file = str(task.get("log_file") or "")
    if log_file:
        log_path = Path(log_file).resolve()
        try:
            log_path.relative_to(base)
        except ValueError:
            log_path = None
        if log_path is not None and io_path(log_path).is_file():
            log_path.unlink()

    tasks.pop(task_index)
    if manifest.get("status") == task.get("status"):
        manifest["status"] = tasks[-1].get("status", "created") if tasks else "created"
    save_project(manifest)
    return {
        "task_id": task_id,
        "project_id": project_id,
        "deleted": True,
        "deleted_files": deleted_files,
        "preserved_files": preserved_files,
        "missing_files": missing_files,
    }


def delete_task(task_id: str) -> dict:
    for manifest_file in PROJECTS_DIR.glob("*/manifest.json"):
        manifest = read_json(manifest_file, None)
        if not manifest:
            continue
        tasks = manifest.setdefault("tasks", [])
        for index, task in enumerate(tasks):
            if task.get("task_id") != task_id:
                continue
            if task.get("status") == "running":
                raise ValueError("Cannot delete a running task")
            removed = tasks.pop(index)
            log_file = removed.get("log_file", "")
            if log_file:
                log_path = Path(log_file)
                if io_path(log_path).is_file():
                    log_path.unlink()
            if manifest.get("status") == removed.get("status"):
                manifest["status"] = tasks[-1].get("status", "created") if tasks else "created"
            save_project(manifest)
            return {
                "task_id": task_id,
                "project_id": manifest.get("project_id", ""),
                "deleted": True,
            }
    raise FileNotFoundError("Task not found: %s" % task_id)

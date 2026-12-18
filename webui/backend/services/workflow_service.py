from __future__ import annotations

import csv
import importlib.util
import math
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

from input_earthquake import seismic_webui as seismic_engine

from .case_template import generate_case_file
from .command_runner import run_process, start_task
from .model_service import get_model_draft
from .project_service import get_project, project_dir, save_project, safe_name
from .wind_config_template import generate_wind_config_file
from ..utils.json_io import read_json, write_json
from ..utils.matlab import require_matlab_executable
from ..utils.paths import ROOT_DIR, TLS_CLI


def _load_tls_cli_module():
    spec = importlib.util.spec_from_file_location("tls_cli_runtime", str(TLS_CLI))
    if spec is None or spec.loader is None:
        raise RuntimeError("Cannot load tls_cli.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _split_table_line(line: str) -> list[str]:
    return [cell for cell in line.replace(",", " ").replace("\t", " ").split() if cell]


def _is_number(value: str) -> bool:
    try:
        float(value)
        return True
    except Exception:
        return False


def _is_finite_number(value: str) -> bool:
    try:
        return math.isfinite(float(value))
    except Exception:
        return False


def _float(row: dict, *names: str, default: float = 0.0) -> float:
    for name in names:
        value = row.get(name)
        if value not in (None, ""):
            try:
                return float(value)
            except Exception:
                return default
    return default


def _read_cfd_velocity_shape(path: Path) -> dict:
    lines = [line.strip() for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines() if line.strip()]
    if not lines:
        raise RuntimeError("CFD velocity file is empty")
    first = _split_table_line(lines[0])
    has_header = any(not _is_number(cell) for cell in first)
    column_count = len(first)
    if column_count < 4:
        raise RuntimeError("CFD velocity file must contain time plus 3 velocity columns per equivalent load point")
    velocity_column_count = column_count - 1
    if velocity_column_count <= 0 or velocity_column_count % 3 != 0:
        raise RuntimeError("CFD velocity file must contain time plus 3 velocity columns per equivalent load point")
    data_lines = lines[1:] if has_header else lines
    sample_count = 0
    first_invalid_line = 0
    trimmed_trailing_rows = 0
    for line_no, line in enumerate(data_lines, start=2 if has_header else 1):
        cells = _split_table_line(line)
        valid = len(cells) == column_count and all(_is_finite_number(cell) for cell in cells)
        if valid:
            if first_invalid_line:
                raise RuntimeError("CFD velocity row %d is invalid before later valid data" % first_invalid_line)
            sample_count += 1
        else:
            if not first_invalid_line:
                first_invalid_line = line_no
            trimmed_trailing_rows += 1
    if sample_count <= 0:
        raise RuntimeError("CFD velocity file has no numeric time-history rows")
    if trimmed_trailing_rows > 10:
        raise RuntimeError("CFD velocity file has too many incomplete trailing rows (%d)" % trimmed_trailing_rows)
    return {
        "point_count": velocity_column_count // 3,
        "sample_count": sample_count,
        "has_header": has_header,
        "trimmed_trailing_rows": trimmed_trailing_rows,
    }


def _summary(output_root: Path) -> dict:
    path = output_root / "batch_artifact_summary.csv"
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    if not rows:
        raise RuntimeError("Empty summary file: %s" % path)
    return rows[0]


def _wind_cli_options() -> list[tuple[str, str, str]]:
    return [
        ("theta_deg", "thetaDeg", "--theta-deg"),
        ("tsim", "tsim", "--tsim"),
        ("dt", "dt", "--dt"),
        ("u_ref", "uRef", "--u-ref"),
        ("mean_profile", "meanProfile", "--mean-profile"),
        ("spectrum_u", "spectrumU", "--spectrum-u"),
        ("load_formula", "loadFormula", "--load-formula"),
        ("seed", "seed", "--seed"),
        ("ne_per_group", "nePerGroup", "--ne-per-group"),
    ]


def _append_wind_cli_options(cmd: list[str], payload: dict) -> None:
    for snake, camel, flag in _wind_cli_options():
        value = payload.get(snake, payload.get(camel))
        if value not in (None, ""):
            cmd.extend([flag, str(value)])


def _resolve_wind_case_file(project_id: str, payload: dict, wind_detail: dict) -> str:
    manifest = get_project(project_id)
    case_file = manifest.get("case_file")
    if not case_file:
        raise RuntimeError("Build model before generating wind load")
    case_override = payload.get("case_override") or payload.get("caseOverride")
    if case_override and wind_detail.get("tower_wind_level_rows"):
        return str(generate_case_file(project_id, project_dir(project_id) / "input" / "generated_wind_case", case_override))
    return str(case_file)


def _force_points_path(row: dict, theta_deg: float) -> Path:
    cli_mod = _load_tls_cli_module()
    theta_tag = cli_mod.get_theta_tag(theta_deg)
    return Path(row["artifact_dir"]) / ("wind_theta_" + theta_tag) / ("simulation_force_points_" + theta_tag + ".csv")


def _force_point_geometry_path(row: dict) -> Path:
    return Path(row["artifact_dir"]) / "load_points" / "force_point_geometry.csv"


def _fragment_geometry_path(force_points: Path) -> Path:
    return force_points.parent / "wind_load_fragments_geometry.csv"


def _force_point_summary(force_points: Path) -> dict:
    if not force_points.is_file():
        raise RuntimeError("Wind force point CSV was not created: %s" % force_points)
    by_type: dict[str, dict[str, float | int]] = {}
    count = 0
    area_total = 0.0
    from ..portable.force_point_io import read_points
    if force_points.is_file():
        for row in read_points(force_points, include_fragments=False):
            count += 1
            type_name = str(row.get("type_name") or row.get("Type") or row.get("type") or "UNKNOWN").upper()
            area = _float(row, "A_proj", "area_geom_sum", "area_geom", "Area", "area")
            if area <= 0:
                area = _float(row, "length_sum") * _float(row, "diameter_eq")
            area_total += area
            bucket = by_type.setdefault(type_name, {"count": 0, "area_proj": 0.0})
            bucket["count"] = int(bucket["count"]) + 1
            bucket["area_proj"] = float(bucket["area_proj"]) + area
    return {"count": count, "area_proj": area_total, "by_type": by_type}


def _append_text_log(log_file: Path, text: str) -> None:
    log_file.parent.mkdir(parents=True, exist_ok=True)
    with log_file.open("a", encoding="utf-8", errors="replace") as f:
        f.write(text)
        if text and not text.endswith("\n"):
            f.write("\n")


def upload_cfd_wind_file(project_id: str, filename: str, reader, length: int) -> dict:
    suffix = Path(str(filename or "")).suffix.lower()
    if suffix not in (".csv", ".txt", ".dat"):
        suffix = ".csv"
    stem = safe_name(Path(str(filename or "cfd_velocity")).stem or "cfd_velocity")
    cfd_dir = project_dir(project_id) / "input" / "cfd_wind"
    cfd_dir.mkdir(parents=True, exist_ok=True)
    target = cfd_dir / (stem + suffix)
    remaining = max(int(length or 0), 0)
    written = 0
    with target.open("wb") as f:
        while remaining > 0:
            chunk = reader.read(min(1024 * 1024, remaining))
            if not chunk:
                break
            f.write(chunk)
            written += len(chunk)
            remaining -= len(chunk)
    if written <= 0:
        raise RuntimeError("Uploaded CFD velocity file is empty")
    if remaining > 0:
        target.unlink(missing_ok=True)
        raise RuntimeError("CFD velocity file upload was incomplete")
    shape = _read_cfd_velocity_shape(target)
    record = {"filename": target.name, "saved_path": str(target.resolve()), "size": written, **shape}
    manifest = get_project(project_id)
    manifest["last_cfd_file"] = record
    save_project(manifest)
    return record


def _project_cfd_file(project_id: str) -> dict:
    """Return the persisted CFD file, including files uploaded by older builds."""
    manifest = get_project(project_id)
    record = manifest.get("last_cfd_file")
    if isinstance(record, dict) and (record.get("saved_path") or record.get("path")):
        return dict(record)
    cfd_dir = project_dir(project_id) / "input" / "cfd_wind"
    candidates = sorted(
        (path for path in cfd_dir.glob("*") if path.is_file() and path.suffix.lower() in (".csv", ".txt", ".dat")),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    ) if cfd_dir.is_dir() else []
    if not candidates:
        return {}
    path = candidates[0].resolve()
    return {"filename": path.name, "saved_path": str(path), "size": path.stat().st_size}


def _record_failure_reason(output_root: Path, log_file: Path) -> None:
    if not output_root.exists():
        return
    paths = sorted(output_root.rglob("FAILURE_REASON.txt"))
    if not paths:
        return
    for path in paths:
        _append_text_log(log_file, "[%s] FAILURE_REASON_FILE: %s" % (time.strftime("%Y-%m-%d %H:%M:%S"), path))
        try:
            text = path.read_text(encoding="utf-8", errors="replace").strip()
        except Exception:
            text = ""
        if text:
            _append_text_log(log_file, text[:4000])


def _project_output_root(project_id: str) -> Path:
    return project_dir(project_id) / "model"


def _resolve_project_case(project_id: str, payload: dict) -> Path:
    base = project_dir(project_id)
    input_dir = base / "input" / "uploaded_case"
    mode = payload.get("case_mode") or payload.get("caseMode") or "generated"
    if mode == "existing":
        raw = str(payload.get("case_file") or payload.get("caseFile") or "").strip()
        if not raw:
            raise ValueError("case_file is required")
        path = Path(raw)
        if not path.is_absolute():
            path = ROOT_DIR / path
        path = path.resolve()
        if ROOT_DIR.resolve() not in path.parents and path != ROOT_DIR.resolve():
            raise ValueError("case_file must be inside the TLS project directory")
        if path.suffix.lower() != ".m" or not path.is_file():
            raise ValueError("case_file does not exist or is not an .m file: %s" % path)
        dst = input_dir / path.name
        input_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, dst)
        return dst
    return generate_case_file(project_id, input_dir, payload)


def build_model_legacy_matlab(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        case_file = _resolve_project_case(project_id, payload)
        output_root = _project_output_root(project_id)
        config = {
            "task_type": "case",
            "case_file": str(case_file),
            "output_root": str(output_root),
            "source": payload,
        }
        write_json(project_dir(project_id) / "input" / "model_config.json", config)
        cmd = [sys.executable, str(TLS_CLI), "case", "--case-file", str(case_file), "--output-root", str(output_root)]
        task["command"] = " ".join(cmd)
        try:
            run_process(cmd, ROOT_DIR, log_file)
        except Exception:
            _record_failure_reason(output_root, log_file)
            raise
        row = _summary(output_root)
        manifest = get_project(project_id)
        project_name = row["project_name"]
        case_dir = Path(row["artifact_dir"])
        manifest.update(
            status="model_built",
            case_file=str(case_file),
            case_json=row.get("case_json", ""),
            static_inp=str(case_dir / (project_name + ".inp")),
        )
        save_project(manifest)
        return {"summary": row, "static_inp": manifest["static_inp"]}

    return start_task(project_id, "case", payload, worker)


def build_force_points_legacy_matlab(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        task_payload = dict(payload)
        wind_detail = _normalize_webui_wind_detail(task_payload.get("wind_detail") or task_payload.get("windDetail") or {})
        task_payload["wind_detail"] = wind_detail
        case_file = _resolve_wind_case_file(project_id, task_payload, wind_detail)
        output_root = _project_output_root(project_id)
        point_payload = dict(task_payload)
        point_detail = dict(wind_detail)
        point_detail["source_type"] = "stochastic_code"
        point_payload["wind_detail"] = point_detail
        wind_config_path = generate_wind_config_file(project_id, project_dir(project_id) / "input" / "generated_force_point_config", point_payload)
        write_json(
            project_dir(project_id) / "input" / "load_point_config.json",
            {"load_type": "wind_force_point_geometry", "generated_wind_config": str(wind_config_path), **task_payload},
        )
        cmd = [
            sys.executable,
            str(TLS_CLI),
            "load",
            "--case-file",
            str(case_file),
            "--output-root",
            str(output_root),
            "--load-type",
            "wind",
            "--wind-config",
            str(wind_config_path),
            "--force-geometry-only",
        ]
        ne_per_group = point_payload.get("ne_per_group", point_payload.get("nePerGroup"))
        if ne_per_group not in (None, ""):
            cmd.extend(["--ne-per-group", str(ne_per_group)])
        task["command"] = " ".join(cmd)
        try:
            run_process(cmd, ROOT_DIR, log_file)
        except Exception:
            _record_failure_reason(output_root, log_file)
            raise
        row = _summary(output_root)
        force_points = _force_point_geometry_path(row)
        summary = _force_point_summary(force_points)
        manifest = get_project(project_id)
        manifest.update(
            status="force_point_geometry_built",
            generated_force_point_config=str(wind_config_path),
            last_force_points=str(force_points),
            last_load_point_dir=str(force_points.parent),
            last_fragment_geometry=str(_fragment_geometry_path(force_points)),
        )
        save_project(manifest)
        return {"summary": row, "force_points": str(force_points), "force_point_summary": summary, "generated_wind_config": str(wind_config_path)}

    return start_task(project_id, "load_force_points", payload, worker)


def _resolve_saved_cfd_path(project_id: str, cfd_file: dict, cfd_dir: Path) -> Path:
    saved = str(cfd_file.get("saved_path") or cfd_file.get("path") or "").strip()
    if not saved:
        raise RuntimeError("CFD velocity file is required for CFD wind-load generation")
    path = Path(saved)
    if not path.is_absolute():
        path = project_dir(project_id) / path
    path = path.resolve()
    from ..utils.run_context import frozen_path
    path = frozen_path(path)
    cfd_root = cfd_dir.resolve()
    if path != cfd_root and cfd_root not in path.parents:
        raise RuntimeError("CFD velocity file path is outside the project cfd_wind directory")
    if not path.is_file():
        raise RuntimeError("CFD velocity file does not exist: %s" % path)
    return path


def _matlab_quote(text: str | Path) -> str:
    return "'" + str(text).replace("'", "''").replace("\\", "/") + "'"


def _detail_float(detail: dict, key: str, default: float) -> float:
    value = detail.get(key)
    try:
        if value not in (None, ""):
            return float(value)
    except Exception:
        pass
    return float(default)


def _cfd_load_mode(detail: dict) -> str:
    mode = str(detail.get("cfd_load_mode") or "code_equivalent_instant_horizontal").strip()
    if mode in {"code_equivalent_instant_horizontal", "code_equivalent_instant_3d"}:
        return mode
    return "code_equivalent_instant_horizontal"


def _normalize_webui_wind_detail(detail: dict) -> dict:
    from ..utils.contracts import normalize_wind_detail
    normalized = normalize_wind_detail(detail or {},edition="FYP")
    normalized.update(
        cfd_load_mode=_cfd_load_mode(normalized),
        shielding_mode="none",
        shielding_front_factor=1,
        shielding_middle_factor=1,
        shielding_rear_factor=1,
        shielding_apply_to="tower_only",
    )
    return normalized


def _detail_int(detail: dict, key: str, default: int) -> int:
    value = detail.get(key)
    try:
        if value not in (None, ""):
            return int(round(float(value)))
    except Exception:
        pass
    return int(default)


def _detail_text(detail: dict, key: str, default: str) -> str:
    value = str(detail.get(key) or "").strip()
    return value if value else default


def _detail_bool(detail: dict, key: str, default: bool) -> bool:
    value = detail.get(key)
    if value in (None, ""):
        return bool(default)
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"1", "true", "yes", "y", "on", "启用"}


def _matlab_bool(value: bool) -> str:
    return "true" if value else "false"


def _matlab_vector(value, default: tuple[float, float]) -> str:
    if isinstance(value, (list, tuple)):
        nums = [float(v) for v in value]
    else:
        text = str(value or "").strip().strip("[]")
        parts = [p for p in text.replace(",", " ").replace(";", " ").split() if p]
        nums = [float(p) for p in parts] if parts else list(default)
    if len(nums) != 2:
        nums = list(default)
    return "[%s %s]" % (nums[0], nums[1])


def _matlab_cellstr(values: list[str]) -> str:
    quoted = [str(v).replace("'", "''") for v in values if str(v).strip()]
    return "{" + ",".join("'" + v + "'" for v in quoted) + "}"


def _matlab_call_args(items: list[tuple[str, str]]) -> str:
    parts: list[str] = []
    for key, value in items:
        parts.extend([_matlab_quote(key), value])
    return ",".join(parts)


def _theta_tag3(value: float) -> str:
    if abs(float(value) - round(float(value))) < 1.0e-10:
        return "%03d" % int(round(float(value)))
    return ("%.3f" % float(value)).replace(".", "p").rstrip("0").rstrip("p")


def _resolve_case_input_for_typhoon(project_id: str, payload: dict, wind_detail: dict, case_file: str) -> str:
    if (payload.get("case_override") or payload.get("caseOverride")) and wind_detail.get("tower_wind_level_rows"):
        return str(case_file)
    manifest = get_project(project_id)
    case_json = str(manifest.get("case_json") or "").strip()
    if case_json:
        case_json_path = Path(case_json)
        if not case_json_path.is_absolute():
            case_json_path = (ROOT_DIR / case_json_path).resolve()
        if case_json_path.is_file():
            return str(case_json_path)
    return str(case_file)


def _case_dir_and_project_name(project_id: str) -> tuple[Path, str]:
    manifest = get_project(project_id)
    static_inp = str(manifest.get("static_inp") or "").strip()
    if static_inp:
        static_path = Path(static_inp)
        if not static_path.is_absolute():
            static_path = (ROOT_DIR / static_path).resolve()
        if static_path.parent.is_dir():
            return static_path.parent, static_path.stem
    case_json = str(manifest.get("case_json") or "").strip()
    if case_json:
        case_json_path = Path(case_json)
        if not case_json_path.is_absolute():
            case_json_path = (ROOT_DIR / case_json_path).resolve()
        if case_json_path.parent.is_dir():
            return case_json_path.parent, case_json_path.parent.name
    fallback = project_dir(project_id) / "model" / safe_name(manifest.get("project_name") or project_id)
    fallback.mkdir(parents=True, exist_ok=True)
    return fallback, fallback.name


def _read_typhoon_stage_manifest(out_root: Path, theta: float, stage: str) -> dict:
    theta_tag = _theta_tag3(theta)
    manifest_path = out_root / ("case2_wang_multistage_manifest_theta_%s.json" % theta_tag)
    if not manifest_path.is_file():
        candidates = sorted(out_root.glob("case2_wang_multistage_manifest_theta_*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        if candidates:
            manifest_path = candidates[0]
    if not manifest_path.is_file():
        raise RuntimeError("Case2 typhoon manifest was not created: %s" % manifest_path)
    manifest = read_json(manifest_path, {})
    stages = manifest.get("stages") or []
    if isinstance(stages, dict):
        stages = [stages]
    stage_key = str(stage or "").upper()
    selected = next((item for item in stages if str(item.get("stage") or "").upper() == stage_key), None)
    if selected is None and stages:
        selected = stages[0]
    if not selected:
        raise RuntimeError("Case2 typhoon manifest does not contain stage outputs")
    selected = dict(selected)
    selected["manifest_json"] = str(manifest_path)
    selected["root_case_json"] = manifest.get("case_json", "")
    selected["root_output_root"] = manifest.get("output_root", "")
    return selected


def _read_holland_manifest(out_dir: Path) -> dict:
    manifest_path = out_dir / "case3_metadata.json"
    if not manifest_path.is_file():
        candidates = sorted(out_dir.glob("*metadata*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
        if candidates:
            manifest_path = candidates[0]
    if not manifest_path.is_file():
        raise RuntimeError("Case3 Holland manifest was not created: %s" % manifest_path)
    manifest = read_json(manifest_path, {})
    manifest["manifest_json"] = str(manifest_path)
    return manifest


def _existing_path_from_manifest(files: dict, key: str, fallback: Path) -> Path:
    path = Path(str(files.get(key) or ""))
    if not path.is_absolute():
        path = fallback / path
    if not path.is_file():
        raise RuntimeError("Required typhoon output file is missing: %s" % path)
    return path


def _run_case2_typhoon_windload(
    project_id: str,
    payload: dict,
    wind_detail: dict,
    case_input: str,
    wind_config_path: Path,
    log_file: Path,
) -> dict:
    cli_mod = _load_tls_cli_module()
    case_dir, project_name = _case_dir_and_project_name(project_id)
    theta = _detail_float(wind_detail, "theta_deg", float(payload.get("theta_deg", 30) or 30))
    stage = _detail_text(wind_detail, "typhoon_stage", "TES").upper()
    out_root = case_dir / "wind_case2_wang_multistage"
    args = _matlab_call_args([
        ("OutRoot", _matlab_quote(out_root)),
        ("WindDirDeg", str(theta)),
        ("Stages", _matlab_cellstr([stage])),
        ("TsimStage", str(_detail_float(wind_detail, "typhoon_tsim_stage", 600.0))),
        ("Dt", str(_detail_float(wind_detail, "typhoon_dt", 0.05))),
        ("FMax", str(_detail_float(wind_detail, "typhoon_fmax", 5.0))),
        ("MaxNFreq", str(_detail_int(wind_detail, "typhoon_max_nfreq", 4096))),
        ("Seed", str(_detail_int(wind_detail, "typhoon_seed", 2025))),
        ("RhoAir", str(_detail_float(wind_detail, "rho_air", 1.225))),
        ("ProfileModel", _matlab_quote(_detail_text(wind_detail, "typhoon_profile_model", "constant_stage"))),
        ("ZRef", str(_detail_float(wind_detail, "z_ref", 10.0))),
        ("Z0", str(_detail_float(wind_detail, "z0", 0.01))),
        ("ZMin", str(_detail_float(wind_detail, "typhoon_z_min", 1.0))),
        ("IvRatio", str(_detail_float(wind_detail, "typhoon_iv_ratio", 0.75))),
        ("IwRatio", str(_detail_float(wind_detail, "typhoon_iw_ratio", 0.50))),
        ("IuSource", _matlab_quote(_detail_text(wind_detail, "typhoon_iu_source", "wang"))),
        ("DefaultCy", str(_detail_float(wind_detail, "typhoon_cy", 10.0))),
        ("DefaultCz", str(_detail_float(wind_detail, "typhoon_cz", 10.0))),
        ("NePerGroup", str(_detail_int(wind_detail, "ne_per_group", 6))),
    ])
    matlab_cmd = (
        "cd(%s); addpath(%s); manifest = multistage_typhoon(%s,%s); "
        "disp(manifest.manifest_json);"
    ) % (
        _matlab_quote(ROOT_DIR),
        _matlab_quote(ROOT_DIR / "abaqus_workflow"),
        _matlab_quote(case_input),
        args,
    )
    run_process([require_matlab_executable(), "-batch", matlab_cmd + " exit(0);"], ROOT_DIR, log_file)
    stage_manifest = _read_typhoon_stage_manifest(out_root, theta, stage)
    files = stage_manifest.get("files") or {}
    output_dir = Path(str(stage_manifest.get("output_dir") or out_root))
    force_points = _existing_path_from_manifest(files, "force_points_csv", output_dir)
    force_file = _existing_path_from_manifest(files, "fquad_txt", output_dir)
    case_json = str(stage_manifest.get("case_json") or stage_manifest.get("root_case_json") or "")
    if not case_json or not Path(case_json).is_file():
        case_json = str(get_project(project_id).get("case_json") or "")
    if not case_json or not Path(case_json).is_file():
        raise RuntimeError("Case JSON not found after Case2 typhoon generation")
    wind_inp = case_dir / ("%s_wind_case2_%s.inp" % (project_name, stage))
    cli_mod.build_wind_inp(str(ROOT_DIR), case_json, str(force_points), str(force_file), theta, str(wind_inp))
    fp_summary = _force_point_summary(force_points)
    manifest = get_project(project_id)
    manifest.update(
        status="wind_load_built",
        wind_inp=str(wind_inp),
        generated_wind_config=str(wind_config_path),
        last_load_mode=payload.get("load_mode", "wind"),
        last_wind_dir=str(output_dir),
        last_force_points=str(force_points),
        last_load_point_dir=str(output_dir),
    )
    save_project(manifest)
    summary = {
        "project_name": project_name,
        "case_tag": project_name,
        "artifact_dir": str(case_dir),
        "case_json": case_json,
        "wind_case_type": "typhoon",
        "typhoon_stage": stage,
        "wind_dir_deg": str(theta),
        "force_file": str(force_file),
        "force_points": str(force_points),
    }
    return {
        "summary": summary,
        "wind_inp": str(wind_inp),
        "generated_wind_config": str(wind_config_path),
        "force_point_summary": fp_summary,
        "matlab_manifest": stage_manifest,
    }


def _run_case3_holland_windload(
    project_id: str,
    payload: dict,
    wind_detail: dict,
    case_input: str,
    wind_config_path: Path,
    log_file: Path,
) -> dict:
    cli_mod = _load_tls_cli_module()
    case_dir, project_name = _case_dir_and_project_name(project_id)
    theta = _detail_float(wind_detail, "theta_deg", float(payload.get("theta_deg", 30) or 30))
    out_dir = case_dir / "wind_case3_qin_holland"
    args = _matlab_call_args([
        ("OutDir", _matlab_quote(out_dir)),
        ("InitialWindDirDeg", str(theta)),
        ("Dt", str(_detail_float(wind_detail, "holland_dt", 0.05))),
        ("TotalHours", str(_detail_float(wind_detail, "holland_total_hours", 12.0))),
        ("WindowSec", str(_detail_float(wind_detail, "holland_window_sec", 600.0))),
        ("RampSec", str(_detail_float(wind_detail, "holland_ramp_sec", 60.0))),
        ("FMax", str(_detail_float(wind_detail, "holland_fmax", 5.0))),
        ("MaxNFreq", str(_detail_int(wind_detail, "holland_max_nfreq", 4096))),
        ("Seed", str(_detail_int(wind_detail, "holland_seed", 2025))),
        ("RhoAir", str(_detail_float(wind_detail, "rho_air", 1.225))),
        ("ProfileModel", _matlab_quote(_detail_text(wind_detail, "holland_profile_model", "loglaw_scaled"))),
        ("ZRef", str(_detail_float(wind_detail, "z_ref", 10.0))),
        ("Z0", str(_detail_float(wind_detail, "z0", 0.01))),
        ("ZMin", str(_detail_float(wind_detail, "holland_z_min", 1.0))),
        ("NePerGroup", str(_detail_int(wind_detail, "ne_per_group", 6))),
        ("TrackMode", _matlab_quote(_detail_text(wind_detail, "holland_track_mode", "straight"))),
        ("TrackCsv", _matlab_quote(_detail_text(wind_detail, "holland_track_csv", ""))),
        ("Center0XY", _matlab_vector(wind_detail.get("holland_center0_xy"), (-200000.0, -80000.0))),
        ("TrackDirectionDeg", str(_detail_float(wind_detail, "holland_track_direction_deg", 0.0))),
        ("ForwardSpeedKmh", str(_detail_float(wind_detail, "holland_forward_speed_kmh", 24.0))),
        ("PcHpa", str(_detail_float(wind_detail, "holland_pc_hpa", 940.0))),
        ("PnHpa", str(_detail_float(wind_detail, "holland_pn_hpa", 1010.0))),
        ("LatitudeDeg", str(_detail_float(wind_detail, "holland_latitude_deg", 22.0))),
        ("SurfaceFactor", str(_detail_float(wind_detail, "holland_surface_factor", 0.80))),
        ("IncludeForwardSpeed", _matlab_bool(_detail_bool(wind_detail, "holland_include_forward_speed", True))),
        ("IvRatio", str(_detail_float(wind_detail, "holland_iv_ratio", 0.75))),
        ("IwRatio", str(_detail_float(wind_detail, "holland_iw_ratio", 0.50))),
        ("Cy", str(_detail_float(wind_detail, "holland_cy", 10.0))),
        ("Cz", str(_detail_float(wind_detail, "holland_cz", 10.0))),
        ("TrackOutputDt", str(_detail_float(wind_detail, "holland_track_output_dt", 60.0))),
    ])
    matlab_cmd = (
        "cd(%s); addpath(%s); manifest = holland_track(%s,%s); "
        "disp(manifest.files.metadata_json);"
    ) % (
        _matlab_quote(ROOT_DIR),
        _matlab_quote(ROOT_DIR / "abaqus_workflow"),
        _matlab_quote(case_input),
        args,
    )
    run_process([require_matlab_executable(), "-batch", matlab_cmd + " exit(0);"], ROOT_DIR, log_file)
    holland_manifest = _read_holland_manifest(out_dir)
    files = holland_manifest.get("files") or {}
    force_points = _existing_path_from_manifest(files, "force_points_csv", out_dir)
    force_file = _existing_path_from_manifest(files, "fquad_txt", out_dir)
    case_json = str(holland_manifest.get("case_json") or "")
    if not case_json or not Path(case_json).is_file():
        case_json = str(get_project(project_id).get("case_json") or "")
    if not case_json or not Path(case_json).is_file():
        raise RuntimeError("Case JSON not found after Case3 Holland generation")
    wind_inp = case_dir / ("%s_wind_case3_holland.inp" % project_name)
    cli_mod.build_wind_inp(str(ROOT_DIR), case_json, str(force_points), str(force_file), theta, str(wind_inp))
    fp_summary = _force_point_summary(force_points)
    manifest = get_project(project_id)
    manifest.update(
        status="wind_load_built",
        wind_inp=str(wind_inp),
        generated_wind_config=str(wind_config_path),
        last_load_mode=payload.get("load_mode", "wind"),
        last_wind_dir=str(out_dir),
        last_force_points=str(force_points),
        last_load_point_dir=str(out_dir),
    )
    save_project(manifest)
    summary = {
        "project_name": project_name,
        "case_tag": project_name,
        "artifact_dir": str(case_dir),
        "case_json": case_json,
        "wind_case_type": "typhoon_full_process",
        "wind_dir_deg": str(theta),
        "force_file": str(force_file),
        "force_points": str(force_points),
    }
    return {
        "summary": summary,
        "wind_inp": str(wind_inp),
        "generated_wind_config": str(wind_config_path),
        "force_point_summary": fp_summary,
        "matlab_manifest": holland_manifest,
    }


def _ensure_wind_force_points(
    project_id: str,
    payload: dict,
    force_point_payload: dict,
    wind_config_path: Path,
    case_file: str,
    output_root: Path,
    theta: float,
    theta_tag: str,
    log_file: Path,
) -> tuple[Path, dict]:
    expected_name = "force_point_geometry.csv"
    manifest = get_project(project_id)
    force_points = Path(str(manifest.get("last_force_points") or ""))
    if force_points.is_file() and force_points.name == expected_name:
        case_dir = force_points.parent.parent
        case_json = str(manifest.get("case_json") or (case_dir / "multitower_case.json"))
        return force_points, {
            "project_name": case_dir.name,
            "case_tag": case_dir.name,
            "artifact_dir": str(case_dir),
            "case_json": case_json,
            "wind_dir_deg": "",
            "u_ref": str(payload.get("u_ref", "")),
        }

    cmd = [
        sys.executable,
        str(TLS_CLI),
        "load",
        "--case-file",
        str(case_file),
        "--output-root",
        str(output_root),
        "--load-type",
        "wind",
        "--wind-config",
        str(wind_config_path),
        "--force-geometry-only",
    ]
    ne_per_group = force_point_payload.get("ne_per_group", force_point_payload.get("nePerGroup"))
    if ne_per_group not in (None, ""):
        cmd.extend(["--ne-per-group", str(ne_per_group)])
    run_process(cmd, ROOT_DIR, log_file)
    row = _summary(output_root)
    force_points = _force_point_geometry_path(row)
    _force_point_summary(force_points)
    manifest = get_project(project_id)
    manifest.update(
        status="force_point_geometry_built",
        generated_force_point_config=str(wind_config_path),
        last_force_points=str(force_points),
        last_load_point_dir=str(force_points.parent),
        last_fragment_geometry=str(_fragment_geometry_path(force_points)),
        case_json=row.get("case_json", manifest.get("case_json", "")),
    )
    save_project(manifest)
    return force_points, row


def _run_matlab_cfd_windload(
    force_points: Path,
    cfd_path: Path,
    wind_dir: Path,
    theta_tag: str,
    wind_detail: dict,
    log_file: Path,
) -> dict:
    load_formula = str(wind_detail.get("load_formula") or "full_quadratic")
    velocity_mode = str(wind_detail.get("cfd_velocity_mode") or "full3d")
    load_mode = _cfd_load_mode(wind_detail)
    full3d_scope = str(wind_detail.get("full3d_scope") or "all_members")
    fragments_path = _fragment_geometry_path(force_points)
    if not fragments_path.is_file():
        legacy_fragments = force_points.parent / ("wind_load_fragments_%s.csv" % theta_tag)
        fragments_path = legacy_fragments
    args = [
        _matlab_quote(str(cfd_path)),
        _matlab_quote("forcePointsCsv"), _matlab_quote(str(force_points)),
        _matlab_quote("outDir"), _matlab_quote(str(wind_dir)),
        _matlab_quote("rhoAir"), str(_detail_float(wind_detail, "rho_air", 1.225)),
        _matlab_quote("loadFormula"), _matlab_quote(load_formula),
        _matlab_quote("velocityMode"), _matlab_quote(velocity_mode),
        _matlab_quote("loadMode"), _matlab_quote(load_mode),
        _matlab_quote("full3dScope"), _matlab_quote(full3d_scope),
        _matlab_quote("thetaTag"), _matlab_quote(theta_tag),
        _matlab_quote("towerShapeCoeff"), str(_detail_float(wind_detail, "tower_shape_coeff", 1.30)),
        _matlab_quote("towerLeewardPhi"), str(_detail_float(wind_detail, "tower_leeward_phi", 0.20)),
        _matlab_quote("towerLeewardPhiTable"), _matlab_quote(str(wind_detail.get("tower_leeward_phi_table") or "[0.10 0.20 0.30 0.40 0.50 0.60]")),
        _matlab_quote("towerLeewardEtaTable"), _matlab_quote(str(wind_detail.get("tower_leeward_eta_table") or "[1.00 0.85 0.66 0.50 0.33 0.15]")),
        _matlab_quote("gustTower"), str(_detail_float(wind_detail, "gust_tower", 1.0)),
        _matlab_quote("gustConductor"), str(_detail_float(wind_detail, "gust_conductor", 1.0)),
        _matlab_quote("gustGround"), str(_detail_float(wind_detail, "gust_ground", 1.0)),
        _matlab_quote("gustInsulator"), str(_detail_float(wind_detail, "gust_insulator", 1.0)),
    ]
    if fragments_path.is_file():
        args.extend([_matlab_quote("fragmentsCsv"), _matlab_quote(str(fragments_path))])
    matlab_cmd = (
        "cd(%s); addpath(%s); "
        "manifest = ttl_cfd_windload_generate_case(%s); "
        "disp(manifest.files.summary_json);"
    ) % (
        _matlab_quote(ROOT_DIR),
        _matlab_quote(ROOT_DIR / "abaqus_workflow"),
        ",".join(args),
    )
    run_process([require_matlab_executable(), "-batch", matlab_cmd + " exit(0);"], ROOT_DIR, log_file)
    summary_path = wind_dir / "cfd_windload_summary.json"
    if not summary_path.is_file():
        raise RuntimeError("CFD MATLAB wind-load summary was not created: %s" % summary_path)
    return read_json(summary_path)


def build_wind_load_legacy_matlab(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        task_payload = dict(payload)
        wind_detail = _normalize_webui_wind_detail(task_payload.get("wind_detail") or task_payload.get("windDetail") or {})
        task_payload["wind_detail"] = wind_detail
        source_type = str(wind_detail.get("source_type") or task_payload.get("source_type") or "stochastic_code")
        cfd_file = task_payload.get("cfd_file") or {}
        case_file = _resolve_wind_case_file(project_id, task_payload, wind_detail)
        output_root = _project_output_root(project_id)
        wind_config_payload = task_payload
        if source_type == "cfd_velocity":
            if not cfd_file.get("content") and not (cfd_file.get("saved_path") or cfd_file.get("path")):
                raise RuntimeError("CFD velocity file is required for CFD wind-load generation")
            wind_config_payload = dict(task_payload)
            cfd_detail = dict(wind_detail)
            cfd_detail["source_type"] = "stochastic_code"
            cfd_detail["terrain_enabled"] = False
            cfd_detail["terrain_code_model"] = "none"
            cfd_detail["terrain_type"] = "flat"
            wind_config_payload["wind_detail"] = cfd_detail
        wind_config_path = generate_wind_config_file(project_id, project_dir(project_id) / "input" / "generated_wind_config", wind_config_payload)
        write_json(
            project_dir(project_id) / "input" / "load_config.json",
            {"load_type": "wind", "generated_wind_config": str(wind_config_path), **task_payload},
        )
        wind_case_type = str(wind_detail.get("wind_case_type") or task_payload.get("wind_case_type") or "normal_strong_wind").strip().lower()
        if source_type == "cfd_velocity":
            cli_mod = _load_tls_cli_module()
            theta = 0.0
            theta_tag = "cfd"
            force_points, fp_row = _ensure_wind_force_points(
                project_id,
                task_payload,
                wind_config_payload,
                wind_config_path,
                case_file,
                output_root,
                theta,
                theta_tag,
                log_file,
            )
            case_dir = force_points.parent.parent
            wind_dir = case_dir / "cfd_wind_load"
            wind_dir.mkdir(parents=True, exist_ok=True)
            project_name = case_dir.name
            manifest = get_project(project_id)
            case_json = str(manifest.get("case_json") or (case_dir / "multitower_case.json"))
            if not Path(case_json).is_file() and fp_row.get("case_json"):
                case_json = str(fp_row.get("case_json"))
            if not Path(case_json).is_file():
                raise RuntimeError("Model case JSON not found. Build model before generating CFD wind load")
            wind_inp = case_dir / (project_name + "_wind.inp")
            cfd_dir = project_dir(project_id) / "input" / "cfd_wind"
            cfd_dir.mkdir(parents=True, exist_ok=True)
            if cfd_file.get("content"):
                cfd_name = safe_name(Path(str(cfd_file.get("filename") or "cfd_velocity.csv")).stem) + Path(str(cfd_file.get("filename") or ".csv")).suffix
                cfd_path = cfd_dir / cfd_name
                cfd_path.write_text(str(cfd_file.get("content") or ""), encoding="utf-8", errors="replace")
            else:
                cfd_path = _resolve_saved_cfd_path(project_id, cfd_file, cfd_dir)
            cfd_shape = _read_cfd_velocity_shape(cfd_path)
            fp_summary = _force_point_summary(force_points)
            if int(cfd_shape["point_count"]) != int(fp_summary["count"]):
                raise RuntimeError(
                    "CFD velocity point count (%d) does not match load point geometry count (%d); columns must follow force_point_geometry CSV order"
                    % (int(cfd_shape["point_count"]), int(fp_summary["count"]))
                )
            task["command"] = "matlab -batch ttl_cfd_windload_generate_case"
            cfd_manifest = _run_matlab_cfd_windload(force_points, cfd_path, wind_dir, theta_tag, wind_detail, log_file)
            cfd_outputs = cfd_manifest.get("files", {})
            force_file = Path(str(cfd_outputs.get("fvec_applied_txt") or cfd_outputs.get("legacy_fapplied_txt") or cfd_outputs.get("fmag_applied_txt") or ""))
            if not force_file.is_file():
                raise RuntimeError("CFD applied force file was not created by MATLAB: %s" % force_file)
            cli_mod.build_wind_inp(str(ROOT_DIR), case_json, str(force_points), str(force_file), theta, str(wind_inp))
            summary = {
                "project_name": project_name,
                "case_tag": project_name,
                "artifact_dir": str(case_dir),
                "case_json": case_json,
                "wind_dir_deg": "cfd",
                "u_ref": str(task_payload.get("u_ref", wind_detail.get("u_ref", ""))),
            }
            write_json(wind_dir / "cfd_wind_summary.json", {
                "source_type": "cfd_velocity",
                "cfd_velocity_file": str(cfd_path),
                "matlab_function": "ttl_cfd_windload_generate_case",
                "force_points": str(force_points),
                "fragments": str(_fragment_geometry_path(force_points)) if _fragment_geometry_path(force_points).is_file() else "",
                "cfd_load_mode": cfd_manifest.get("load_mode", ""),
                "force_file": str(force_file),
                "wind_inp": str(wind_inp),
                "converted_files": cfd_outputs,
                "matlab_manifest": cfd_manifest,
            })
            manifest.update(
                status="wind_load_built",
                wind_inp=str(wind_inp),
                generated_wind_config=str(wind_config_path),
                last_load_mode=task_payload.get("load_mode", "wind"),
                last_wind_dir=str(wind_dir),
                last_force_points=str(force_points),
                last_load_point_dir=str(force_points.parent),
            )
            save_project(manifest)
            return {"summary": summary, "wind_inp": str(wind_inp), "generated_wind_config": str(wind_config_path), "cfd_outputs": cfd_outputs}
        if wind_case_type == "typhoon":
            case_input = _resolve_case_input_for_typhoon(project_id, task_payload, wind_detail, case_file)
            task["command"] = "matlab -batch multistage_typhoon"
            return _run_case2_typhoon_windload(project_id, task_payload, wind_detail, case_input, wind_config_path, log_file)
        if wind_case_type == "typhoon_full_process":
            case_input = _resolve_case_input_for_typhoon(project_id, task_payload, wind_detail, case_file)
            task["command"] = "matlab -batch holland_track"
            return _run_case3_holland_windload(project_id, task_payload, wind_detail, case_input, wind_config_path, log_file)
        cmd = [
            sys.executable,
            str(TLS_CLI),
            "load",
            "--case-file",
            str(case_file),
            "--output-root",
            str(output_root),
            "--load-type",
            "wind",
            "--wind-config",
            str(wind_config_path),
        ]
        _append_wind_cli_options(cmd, task_payload)
        task["command"] = " ".join(cmd)
        try:
            run_process(cmd, ROOT_DIR, log_file)
        except Exception:
            _record_failure_reason(output_root, log_file)
            raise
        row = _summary(output_root)
        case_dir = Path(row["artifact_dir"])
        project_name = row["project_name"]
        wind_inp = case_dir / (project_name + "_wind.inp")
        theta = float(task_payload.get("theta_deg", wind_detail.get("theta_deg", row.get("wind_dir_deg", 0))) or 0)
        force_points = _force_points_path(row, theta)
        manifest = get_project(project_id)
        manifest.update(
            status="wind_load_built",
            wind_inp=str(wind_inp),
            generated_wind_config=str(wind_config_path),
            last_load_mode=task_payload.get("load_mode", "wind"),
            last_wind_dir=str(case_dir),
            last_force_points=str(force_points),
            last_load_point_dir=str(force_points.parent),
        )
        save_project(manifest)
        return {"summary": row, "wind_inp": str(wind_inp), "generated_wind_config": str(wind_config_path)}

    return start_task(project_id, "load_wind", payload, worker)


def build_seismic_load(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        manifest = get_project(project_id)
        case_file = manifest.get("case_file")
        if not case_file:
            raise RuntimeError("Build model before generating seismic input")
        write_json(project_dir(project_id) / "input" / "seismic_config.json", {"load_type": "seismic", **payload})
        output_root = _project_output_root(project_id)
        cmd = [
            sys.executable,
            str(TLS_CLI),
            "load",
            "--case-file",
            str(case_file),
            "--output-root",
            str(output_root),
            "--load-type",
            "seismic",
        ]
        for key, flag in [("dt", "--dt"), ("duration", "--duration"), ("input_mode", "--input-mode"), ("synthetic_type", "--synthetic-type"), ("file_path", "--file-path")]:
            value = payload.get(key)
            if value not in (None, ""):
                cmd.extend([flag, str(value)])
        task["command"] = " ".join(cmd)
        run_process(cmd, ROOT_DIR, log_file)
        row = _summary(output_root)
        seismic_dir = Path(row["artifact_dir"]) / "seismic"
        manifest.update(status="seismic_input_built", last_seismic_dir=str(seismic_dir))
        save_project(manifest)
        return {"seismic_dir": str(seismic_dir)}

    return start_task(project_id, "load_seismic", payload, worker)


def import_earthquake_load(project_id: str, payload: dict) -> dict:
    """Attach one completed earthquake job to a project as a tracked load result."""
    job_id = str(payload.get("job_id") or "").strip()
    if not job_id or any(char not in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-" for char in job_id):
        raise ValueError("Invalid earthquake job id")

    def worker(task: dict, log_file: Path) -> dict:
        source_root = seismic_engine.OUTPUT_DIR.resolve()
        from ..utils.run_context import frozen_path
        source_dir = frozen_path(source_root / job_id)
        if not source_dir.is_dir():
            raise FileNotFoundError("Earthquake job output not found: %s" % job_id)
        source_files = sorted(source_dir.glob("*acceleration*.csv"))
        if not source_files:
            raise RuntimeError("Earthquake job contains no acceleration histories")

        from .earthquake_result_service import persist_saved_history_result

        task["command"] = "register earthquake histories and diagnostics: %s" % job_id
        destination = project_dir(project_id) / "loads" / "seismic_histories"
        if destination.is_dir() and any(destination.iterdir()):
            archive = project_dir(project_id) / "loads" / "seismic_archive" / task["task_id"]
            shutil.copytree(destination, archive)
            for previous in destination.iterdir():
                if previous.is_file():
                    previous.unlink()
        destination.mkdir(parents=True, exist_ok=True)
        config = read_json(source_dir / "config.json", {})
        if not isinstance(config, dict):
            config = {}
        config["source_job_id"] = job_id
        write_json(project_dir(project_id) / "input" / "earthquake_config.json", config)

        for source in source_dir.iterdir():
            if source.is_file():
                shutil.copy2(source, destination / source.name)

        histories = []
        for source in source_files:
            target = destination / source.name
            shutil.copy2(source, target)
            histories.append({
                "name": target.name,
                "file_path": str(target.resolve()),
                "size": target.stat().st_size,
            })

        result = read_json(source_dir / "result.json", {})
        persist_saved_history_result(destination, config)
        if config.get("mode") in ("response", "psd"):
            from .project_service import save_automatic_seismic_loading
            try:
                save_automatic_seismic_loading(project_id, config)
            except ValueError as error:
                # A motion may be previewed before the structural model exists.
                # Registration remains successful; INP generation still requires
                # complete tower/axis coverage via saved loading validation.
                _append_text_log(log_file, "Automatic tower loading pending: %s" % error)
        manifest = get_project(project_id)
        manifest.update(
            status="seismic_input_built",
            last_seismic_dir=str(destination.resolve()),
            last_earthquake_job_id=job_id,
        )
        save_project(manifest)
        _append_text_log(log_file, "Earthquake histories registered to the selected project.")
        return {
            "seismic_dir": str(destination.resolve()),
            "source_job_id": job_id,
            "earthquake_files": histories,
            "summary": {
                "mode": str(result.get("mode") or config.get("mode") or ""),
                "method": str(result.get("method") or ""),
                "site_count": int(result.get("site_count") or len(histories)),
                "history_count": len(histories),
            },
        }

    return start_task(project_id, "load_seismic", {"job_id": job_id}, worker)


def run_system_modal(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        manifest = get_project(project_id)
        inp = payload.get("inp_file") or manifest.get("static_inp")
        if not inp or not Path(inp).is_file():
            raise RuntimeError("Static INP not found. Build model first.")
        output_dir = project_dir(project_id) / "analysis" / "modal"
        work_dir = output_dir / "work"
        output_dir.mkdir(parents=True, exist_ok=True)
        work_dir.mkdir(parents=True, exist_ok=True)
        job = safe_name(payload.get("job_name") or (Path(inp).stem + "_modal"))
        env = os.environ.copy()
        env.update(
            TLS_MODAL_INP=str(inp).replace("\\", "/"),
            TLS_MODAL_JOB=job,
            TLS_MODAL_NUM_MODES=str(int(payload.get("num_modes", payload.get("numModes", 20)))),
            TLS_MODAL_PREVIOUS_STEP=str(payload.get("previous_step", "auto")),
            TLS_MODAL_WORK_DIR=str(work_dir).replace("\\", "/"),
            TLS_MODAL_OUTPUT_DIR=str(output_dir).replace("\\", "/"),
            TLS_MODAL_NO_SUBMIT="1" if payload.get("no_submit") else "0",
        )
        write_json(project_dir(project_id) / "input" / "analysis_config.json", {"analysis_type": "system_modal", **payload})
        cmd = ["cmd", "/c", "abaqus", "cae", "noGUI=" + str(ROOT_DIR / "abaqus_workflow" / "run_modal_analysis.py")]
        task["command"] = " ".join(cmd)
        # Inline subprocess here because run_process does not accept env overrides.
        import subprocess

        with log_file.open("a", encoding="utf-8", errors="replace") as f:
            f.write("[%s] COMMAND: %s\n" % (__import__("time").strftime("%Y-%m-%d %H:%M:%S"), task["command"]))
        proc = subprocess.Popen(cmd, cwd=str(ROOT_DIR), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
        for line in proc.stdout or []:
            with log_file.open("a", encoding="utf-8", errors="replace") as f:
                f.write(line)
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError("Modal analysis failed with exit code %s" % ret)
        generated_inp = work_dir / (job + ".inp")
        if not generated_inp.is_file():
            raise RuntimeError("Modal INP was not generated: %s" % generated_inp)
        manifest.update(
            status="system_modal_inp_ready" if payload.get("no_submit") else "system_modal_done",
            last_job_name=job,
            last_result_dir=str(output_dir),
            last_analysis_inp=str(generated_inp),
        )
        save_project(manifest)
        return {"modal_dir": str(output_dir), "job_name": job, "inp_file": str(generated_inp)}

    return start_task(project_id, "analysis_system_modal", payload, worker)


def run_wind_dynamic_legacy_disabled(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        manifest = get_project(project_id)
        if payload.get("write_only") and not payload.get("inp_file") and not manifest.get("wind_inp"):
            raise RuntimeError("Wind dynamic INP is not available. Generate wind load first.")
        inp = payload.get("inp_file") or manifest.get("wind_inp") or manifest.get("static_inp")
        if inp and not Path(inp).is_absolute():
            inp = str((project_dir(project_id) / inp).resolve())
        if not inp or not Path(inp).is_file():
            raise RuntimeError("No runnable INP found. Build model/load first.")
        job = safe_name(payload.get("job_name") or Path(inp).stem)
        input_dir = project_dir(project_id) / "input"
        load_config = read_json(input_dir / "load_config.json", {})
        wind_detail = load_config.get("wind_detail") or {}
        theta = payload.get("theta", payload.get("theta_deg", load_config.get("theta_deg", wind_detail.get("theta_deg", 0))))
        wind_direction = {
            "theta_deg": theta,
            "Fx(t)": "F(t) * cos(theta)",
            "Fy(t)": "F(t) * sin(theta)",
            "note": "Wind load generation must keep both X and Y components for arbitrary wind direction.",
        }
        analysis_config = {
            "analysis_type": payload.get("analysis_type", "wind_dynamic"),
            "step_sequence": [
                {"name": "Step-1", "type": "Static / General", "purpose": "self-weight, initial tension, sag, and initial equilibrium"},
                {"name": "Step-2", "type": "Frequency / Lanczos", "purpose": "modal parameters"},
                {"name": "Step-3", "type": "Dynamic / Implicit", "purpose": "wind-induced vibration time-history analysis"},
            ],
            "wind_load_source": {
                "mode": "inherit_from_load_module",
                "load_config": str(input_dir / "load_config.json"),
                "wind_inp": manifest.get("wind_inp", ""),
                "last_wind_dir": manifest.get("last_wind_dir", ""),
            },
            "wind_direction_decomposition": wind_direction,
            **payload,
        }
        write_json(input_dir / "analysis_config.json", analysis_config)
        write_json(input_dir / "damping_config.json", payload.get("damping", {}))
        write_json(input_dir / "output_request_config.json", payload.get("output_requests", {}))
        if payload.get("write_only"):
            output_dir = project_dir(project_id) / "analysis" / "wind"
            output_dir.mkdir(parents=True, exist_ok=True)
            generated_inp = output_dir / (job + ".inp")
            dynamic_config = {
                "step_name": "Step-Wind",
                "duration": payload.get("duration", 300.0),
                "initial_time_step": payload.get("initial_time_step", 0.01),
                "min_time_step": payload.get("min_time_step", 1.0e-6),
                "max_time_step": payload.get("max_time_step", 0.05),
                "damping": payload.get("damping", {}),
            }
            dynamic_config_path = input_dir / "wind_analysis_config.json"
            write_json(dynamic_config_path, dynamic_config)
            cmd = [
                "cmd",
                "/c",
                "abaqus",
                "cae",
                "noGUI=" + str(ROOT_DIR / "abaqus_workflow" / "configure_tls_dynamic_inp.py"),
                "--",
                "--inp",
                str(inp),
                "--config",
                str(dynamic_config_path),
                "--output-inp",
                str(generated_inp),
            ]
            task["command"] = " ".join(cmd)
            run_process(cmd, ROOT_DIR, log_file)
            if not generated_inp.is_file():
                raise RuntimeError("Wind analysis INP was not generated: %s" % generated_inp)
            inp = str(generated_inp)
        write_json(input_dir / "abaqus_job_config.json", {
            "job_name": job,
            "inp_file": str(inp),
            "solver": payload.get("solver", "Abaqus/Standard"),
            "submitted_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            "write_only": bool(payload.get("write_only")),
        })
        if payload.get("write_only"):
            write_json(input_dir / "job_status.json", {
                "job_name": job,
                "status": "inp_generated",
                "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "inp_file": str(inp),
                "note": "Write-only analysis task. Abaqus solve was not submitted.",
            })
            manifest.update(
                status="wind_dynamic_inp_ready",
                last_job_name=job,
                last_result_dir=str(Path(inp).parent),
                last_analysis_inp=str(inp),
                last_odb="",
            )
            save_project(manifest)
            return {"result_dir": str(Path(inp).parent), "job_name": job, "inp_file": str(inp), "write_only": True}
        write_json(input_dir / "job_status.json", {"job_name": job, "status": "submitted", "updated_at": time.strftime("%Y-%m-%d %H:%M:%S")})
        cmd = [sys.executable, str(TLS_CLI), "run", "--inp", str(inp), "--job", job]
        if payload.get("skip_run"):
            cmd.append("--skip-run")
        task["command"] = " ".join(cmd)
        try:
            run_process(cmd, ROOT_DIR, log_file)
        except Exception as exc:
            write_json(input_dir / "job_status.json", {
                "job_name": job,
                "status": "failed",
                "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "error_message": str(exc),
                "run_analysis_log": str(input_dir / "run_analysis.log"),
            })
            if log_file.is_file():
                shutil.copyfile(log_file, input_dir / "run_analysis.log")
            raise
        if log_file.is_file():
            shutil.copyfile(log_file, input_dir / "run_analysis.log")
        result_dir = Path(inp).parent / ("results_" + job)
        write_json(input_dir / "job_status.json", {
            "job_name": job,
            "status": "completed",
            "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
            "run_analysis_log": str(input_dir / "run_analysis.log"),
        })
        manifest.update(status="wind_dynamic_done", last_job_name=job, last_result_dir=str(result_dir), last_odb=str(Path(inp).parent / (job + ".odb")))
        save_project(manifest)
        return {"result_dir": str(result_dir), "job_name": job}

    return start_task(project_id, "analysis_wind_dynamic", payload, worker)


def upload_analysis_inp(project_id: str, payload: dict) -> dict:
    filename = safe_name(Path(str(payload.get("filename") or "uploaded_analysis.inp")).stem) + ".inp"
    if not filename.lower().endswith(".inp"):
        filename += ".inp"
    content = payload.get("content") or ""
    if not isinstance(content, str) or not content.strip():
        raise ValueError("Uploaded INP content is empty")
    target_dir = project_dir(project_id) / "analysis" / "uploaded_inp"
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / filename
    target.write_text(content, encoding="utf-8", errors="replace")
    manifest = get_project(project_id)
    manifest.update(last_uploaded_inp=str(target))
    save_project(manifest)
    return {"inp_file": str(target), "path": str(target.relative_to(project_dir(project_id)))}


def run_single_tower_modal(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        tower_dir = Path(payload.get("tower_dir") or ROOT_DIR / "batch_build" / "tower_types" / "tower_ref_liu")
        if not tower_dir.is_absolute():
            tower_dir = ROOT_DIR / tower_dir
        tower_name = safe_name(payload.get("tower_name") or tower_dir.name or "single_tower")
        output_dir = project_dir(project_id) / "analysis" / "modal" / tower_name
        work_dir = output_dir / "work"
        output_dir.mkdir(parents=True, exist_ok=True)
        work_dir.mkdir(parents=True, exist_ok=True)
        single_inp = output_dir / (tower_name + "_static.inp")
        job = safe_name(payload.get("job_name") or ("%s_modal_%s" % (tower_name, int(payload.get("num_modes", 20)))))
        build_cmd = [
            "cmd",
            "/c",
            "abaqus",
            "cae",
            "noGUI=" + str(ROOT_DIR / "abaqus_workflow" / "build_single_tower_inp.py"),
            "--",
            "--tower-dir",
            str(tower_dir),
            "--output-inp",
            str(single_inp),
            "--model-name",
            tower_name + "_MODEL",
            "--part-name",
            "P_" + tower_name,
            "--instance-name",
            "I_" + tower_name,
        ]
        task["command"] = " ".join(build_cmd)
        run_process(build_cmd, ROOT_DIR, log_file)

        env = os.environ.copy()
        env.update(
            TLS_MODAL_INP=str(single_inp).replace("\\", "/"),
            TLS_MODAL_JOB=job,
            TLS_MODAL_NUM_MODES=str(int(payload.get("num_modes", payload.get("numModes", 20)))),
            TLS_MODAL_PREVIOUS_STEP="Initial",
            TLS_MODAL_WORK_DIR=str(work_dir).replace("\\", "/"),
            TLS_MODAL_OUTPUT_DIR=str(output_dir).replace("\\", "/"),
            TLS_MODAL_NO_SUBMIT="1" if payload.get("write_only") else "0",
        )
        modal_cmd = ["cmd", "/c", "abaqus", "cae", "noGUI=" + str(ROOT_DIR / "abaqus_workflow" / "run_modal_analysis.py")]
        task["command"] = task["command"] + " && " + " ".join(modal_cmd)
        import subprocess

        with log_file.open("a", encoding="utf-8", errors="replace") as f:
            f.write("[%s] COMMAND: %s\n" % (__import__("time").strftime("%Y-%m-%d %H:%M:%S"), " ".join(modal_cmd)))
        proc = subprocess.Popen(modal_cmd, cwd=str(ROOT_DIR), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
        for line in proc.stdout or []:
            with log_file.open("a", encoding="utf-8", errors="replace") as f:
                f.write(line)
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError("Single tower modal failed with exit code %s" % ret)
        manifest = get_project(project_id)
        generated_inp = work_dir / (job + ".inp")
        if not generated_inp.is_file():
            raise RuntimeError("Single-tower modal INP was not generated: %s" % generated_inp)
        manifest.update(
            status="single_tower_modal_inp_ready" if payload.get("write_only") else "single_tower_modal_done",
            last_job_name=job,
            last_result_dir=str(output_dir),
            last_analysis_inp=str(generated_inp),
        )
        save_project(manifest)
        return {
            "modal_dir": str(output_dir),
            "job_name": job,
            "single_inp": str(single_inp),
            "inp_file": str(generated_inp),
        }

    return start_task(project_id, "analysis_single_tower_modal", payload, worker)


def run_seismic_dynamic(project_id: str, payload: dict) -> dict:
    from .project_service import saved_seismic_analysis_payload
    payload = saved_seismic_analysis_payload(project_id, payload)
    def worker(task: dict, log_file: Path) -> dict:
        manifest = get_project(project_id)
        source_inp = payload.get("inp_file") or manifest.get("static_inp")
        if source_inp and not Path(source_inp).is_absolute():
            source_inp = str((project_dir(project_id) / source_inp).resolve())
        if not source_inp or not Path(source_inp).is_file():
            raise RuntimeError("Static INP not found. Build the tower-line model first.")

        assignments = payload.get("seismic_assignments") or payload.get("assignments") or []
        if not assignments:
            raise RuntimeError("Assign a generated ground-motion time history to every tower.")
        normalized_assignments = []
        assignment_keys = set()
        assignment_counts = {}
        for row in assignments:
            tower_name = str(row.get("tower_name") or "").strip()
            file_path = Path(str(row.get("file_path") or "")).resolve()
            column = str(row.get("column") or "").strip()
            direction = str(row.get("direction") or "").strip().upper()
            if not tower_name or not file_path.is_file() or not column or direction not in ("X", "Y", "Z"):
                raise RuntimeError("Invalid seismic assignment for tower %s." % (tower_name or "(unnamed)"))
            assignment_key = (tower_name.upper(), direction)
            if assignment_key in assignment_keys:
                raise RuntimeError("Duplicate seismic direction %s for tower %s." % (direction, tower_name))
            assignment_keys.add(assignment_key)
            assignment_counts[tower_name.upper()] = assignment_counts.get(tower_name.upper(), 0) + 1
            normalized_assignments.append(
                {
                    "tower_name": tower_name,
                    "set_name": "SET_BASE_%s" % tower_name,
                    "file_path": str(file_path),
                    "column": column,
                    "direction": direction,
                    "scale": float(row.get("scale", 1.0)),
                }
            )
        if any(count < 1 or count > 3 for count in assignment_counts.values()):
            raise RuntimeError("Each tower must have one to three seismic components.")
        draft = get_model_draft()
        expected_towers = {
            str(row.get("point_name") or "").strip()
            for row in ((draft.get("model_detail") or {}).get("chainPointRows") or [])
            if str(row.get("kind") or "").strip().lower() == "tower"
        }
        assigned_towers = {row["tower_name"] for row in normalized_assignments}
        if expected_towers and assigned_towers != expected_towers:
            missing = sorted(expected_towers - assigned_towers)
            extra = sorted(assigned_towers - expected_towers)
            raise RuntimeError(
                "Seismic assignments must cover every tower. Missing=%s; extra=%s"
                % (", ".join(missing) or "none", ", ".join(extra) or "none")
            )

        input_dir = project_dir(project_id) / "input"
        output_dir = project_dir(project_id) / "analysis" / "seismic"
        input_dir.mkdir(parents=True, exist_ok=True)
        output_dir.mkdir(parents=True, exist_ok=True)
        job = safe_name(payload.get("job_name") or (Path(source_inp).stem + "_seismic"))
        generated_inp = output_dir / (job + ".inp")
        config = {
            "analysis_type": "seismic_dynamic",
            "step_name": "Step-Seismic",
            "previous_step": "auto",
            "duration": payload.get("duration", 30.0),
            "initial_time_step": payload.get("initial_time_step", 0.01),
            "min_time_step": payload.get("min_time_step", 1.0e-6),
            "max_time_step": payload.get("max_time_step", 0.02),
            "nlgeom": bool(payload.get("nlgeom", True)),
            "damping": payload.get("damping", {}),
            "assignments": normalized_assignments,
            "field_frequency": max(1, int(payload.get("output_interval_field", 1) or 1)),
        }
        config_path = input_dir / "seismic_analysis_config.json"
        write_json(config_path, config)
        write_json(input_dir / "analysis_config.json", {**payload, **config})
        write_json(input_dir / "damping_config.json", payload.get("damping", {}))
        write_json(input_dir / "output_request_config.json", payload.get("output_requests", {}))

        cmd = [
            "cmd",
            "/c",
            "abaqus",
            "cae",
            "noGUI=" + str(ROOT_DIR / "abaqus_workflow" / "build_tls_seismic_inp.py"),
            "--",
            "--inp",
            str(source_inp),
            "--config",
            str(config_path),
            "--output-inp",
            str(generated_inp),
        ]
        task["command"] = " ".join(cmd)
        run_process(cmd, ROOT_DIR, log_file)
        if not generated_inp.is_file():
            raise RuntimeError("Seismic analysis INP was not generated: %s" % generated_inp)

        write_json(
            input_dir / "abaqus_job_config.json",
            {
                "job_name": job,
                "inp_file": str(generated_inp),
                "solver": payload.get("solver", "Abaqus/Standard"),
                "submitted_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "write_only": True,
            },
        )
        write_json(
            input_dir / "job_status.json",
            {
                "job_name": job,
                "status": "inp_generated",
                "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "inp_file": str(generated_inp),
                "note": "Multi-support seismic analysis INP generated; solver was not submitted.",
            },
        )
        manifest.update(
            status="seismic_dynamic_inp_ready",
            last_job_name=job,
            last_result_dir=str(output_dir),
            last_analysis_inp=str(generated_inp),
            last_odb="",
        )
        save_project(manifest)
        return {
            "result_dir": str(output_dir),
            "job_name": job,
            "inp_file": str(generated_inp),
            "assignment_count": len(normalized_assignments),
            "write_only": True,
        }

    return start_task(project_id, "analysis_seismic_dynamic", payload, worker)


def run_analysis_inp(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        manifest = get_project(project_id)
        inp = payload.get("inp_file") or manifest.get("last_analysis_inp")
        if inp and not Path(inp).is_absolute():
            inp = str((project_dir(project_id) / inp).resolve())
        if not inp or not Path(inp).is_file():
            raise RuntimeError("No runnable INP was selected.")
        job = safe_name(payload.get("job_name") or Path(inp).stem)
        input_dir = project_dir(project_id) / "input"
        input_dir.mkdir(parents=True, exist_ok=True)
        write_json(
            input_dir / "abaqus_job_config.json",
            {
                "job_name": job,
                "inp_file": str(inp),
                "solver": payload.get("solver", "Abaqus/Standard"),
                "submitted_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                "write_only": False,
            },
        )
        write_json(
            input_dir / "job_status.json",
            {"job_name": job, "status": "submitted", "updated_at": time.strftime("%Y-%m-%d %H:%M:%S")},
        )
        cmd = [sys.executable, str(TLS_CLI), "run", "--inp", str(inp), "--job", job]
        if payload.get("skip_run"):
            cmd.append("--skip-run")
        task["command"] = " ".join(cmd)
        try:
            run_process(cmd, ROOT_DIR, log_file)
        except Exception as exc:
            write_json(
                input_dir / "job_status.json",
                {
                    "job_name": job,
                    "status": "failed",
                    "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
                    "error_message": str(exc),
                },
            )
            raise
        result_dir = Path(inp).parent / ("results_" + job)
        odb_path = Path(inp).parent / (job + ".odb")
        write_json(
            input_dir / "job_status.json",
            {"job_name": job, "status": "completed", "updated_at": time.strftime("%Y-%m-%d %H:%M:%S")},
        )
        manifest.update(
            status="analysis_job_done",
            last_job_name=job,
            last_result_dir=str(result_dir),
            last_analysis_inp=str(inp),
            last_odb=str(odb_path),
        )
        save_project(manifest)
        return {"result_dir": str(result_dir), "job_name": job, "inp_file": str(inp), "odb_file": str(odb_path)}

    return start_task(project_id, "analysis_run_inp", payload, worker)


def reserved_feature(name: str) -> dict:
    return {
        "status": "reserved_not_runnable",
        "feature": name,
        "message": "This interface is reserved by the WebUI guide, but the current TLS backend does not implement it yet.",
    }


# ---------------------------------------------------------------------------
# Portable execution boundary
#
# These definitions intentionally replace the legacy MATLAB/Abaqus/CAE
# implementations above. Keeping the old helpers in this release allows old
# project manifests to be read, while every callable WebUI workflow below is
# executed by the bundled Python numerical core only.
# ---------------------------------------------------------------------------

from abaqus_workflow.multitower_case import MultiTowerConfig as _PortableConfig
from ..portable.case_builder import build_case_bundle as _portable_case_bundle
from ..portable.inp_writer import write_inp as _portable_write_inp
from ..portable.inp_writer import write_static_inp as _portable_write_static_inp
from ..portable.seismic import generate_simple_seismic as _portable_simple_seismic
from ..portable.seismic import prepare_assignments as _portable_prepare_assignments
from ..portable.wind import export_force_point_geometry as _portable_force_points
from ..portable.wind import generate_wind_load as _portable_wind_load


def _portable_case_json(project_id: str) -> Path:
    manifest = get_project(project_id)
    path = Path(str(manifest.get("case_json") or ""))
    if not path.is_file():
        raise RuntimeError("Build the tower-line model before generating loads or analysis INP files.")
    return path.resolve()


def _portable_load_case_json(
    project_id: str,
    payload: dict,
    detail: dict,
    task_id: str,
) -> Path:
    """Build a task-specific case when wind-level overrides are submitted."""
    base_case = _portable_case_json(project_id)
    case_override = payload.get("case_override") or payload.get("caseOverride")
    level_rows = detail.get("tower_wind_level_rows") or detail.get("towerWindLevelRows")
    if not isinstance(case_override, dict) or not isinstance(level_rows, list) or not level_rows:
        return base_case

    override = dict(case_override)
    model_detail = dict(override.get("model_detail") or override.get("modelDetail") or {})
    model_detail["towerWindLevelRows"] = [dict(row) for row in level_rows if isinstance(row, dict)]
    if not model_detail["towerWindLevelRows"]:
        return base_case
    override["model_detail"] = model_detail

    output_root = project_dir(project_id) / "model" / "load_case_overrides" / safe_name(task_id)
    case_manifest = _portable_case_bundle(project_id, override, output_root)
    return Path(case_manifest["case_json"]).resolve()


def _portable_summary(case_json: Path) -> dict:
    config = _PortableConfig.from_json(str(case_json))
    return {
        "project_name": config.project_name,
        "case_tag": config.project_name,
        "artifact_dir": str(case_json.parent.resolve()),
        "case_json": str(case_json.resolve()),
        "wind_dir_deg": str(config.wind_dir_deg),
        "u_ref": str(config.u_ref),
        "runtime": "python",
    }


def build_model_python(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        mode = str(payload.get("case_mode") or payload.get("caseMode") or "generated").lower()
        if mode == "existing":
            raise RuntimeError(
                "Portable mode does not execute MATLAB .m case files. Load the existing model into the WebUI tables and rebuild it."
            )
        output_root = _project_output_root(project_id)
        write_json(
            project_dir(project_id) / "input" / "model_config.json",
            {"task_type": "case", "runtime": "python", "source": payload},
        )
        task["command"] = "bundled Python: case_builder + inp_writer"
        case_manifest = _portable_case_bundle(project_id, payload, output_root)
        case_json = Path(case_manifest["case_json"])
        static_inp = Path(case_manifest["artifact_dir"]) / (case_manifest["project_name"] + ".inp")
        inp_metadata = _portable_write_static_inp(case_json, static_inp)
        manifest = get_project(project_id)
        manifest.update(
            status="model_built",
            runtime="python",
            case_file=str(case_json),
            case_json=str(case_json),
            static_inp=str(static_inp.resolve()),
            wind_inp="",
            last_odb="",
        )
        save_project(manifest)
        _append_text_log(log_file, "Portable model and static INP generated without MATLAB or Abaqus/CAE.")
        return {
            "summary": _portable_summary(case_json),
            "static_inp": str(static_inp.resolve()),
            "case_json": str(case_json.resolve()),
            "metadata": inp_metadata,
        }

    return start_task(project_id, "case", payload, worker)


def build_force_points_python(project_id: str, payload: dict) -> dict:
    from ..utils.contracts import normalize_force_point_payload
    payload = normalize_force_point_payload(payload)
    def worker(task: dict, log_file: Path) -> dict:
        detail = payload["wind_detail"]
        case_json = _portable_load_case_json(project_id, payload, detail, task["task_id"])
        ne_per_group = payload["ne_per_group"]
        output_dir = case_json.parent / "load_points"
        task["command"] = "bundled Python: equivalent wind load point generation"
        result = _portable_force_points(case_json, output_dir, ne_per_group=ne_per_group)
        config_path = project_dir(project_id) / "input" / "load_point_config.json"
        write_json(config_path, {"runtime": "python", "load_type": "wind_force_point_geometry", **payload})
        manifest = get_project(project_id)
        manifest.update(
            status="force_point_geometry_built",
            runtime="python",
            last_force_points=result["force_points_csv"],
            last_geometry_force_points=result["force_points_csv"],
            last_load_point_dir=str(output_dir.resolve()),
            last_load_point_config=str(config_path.resolve()),
            last_fragment_geometry="",
        )
        save_project(manifest)
        _append_text_log(log_file, "Generated %d equivalent wind load points." % result["point_count"])
        return {
            "summary": _portable_summary(case_json),
            "force_points": result["force_points_csv"],
            "force_point_summary": result["summary"],
            "generated_wind_config": str(config_path.resolve()),
        }

    return start_task(project_id, "load_force_points", payload, worker)


def _portable_typhoon_defaults(payload: dict, detail: dict) -> tuple[dict, dict]:
    adjusted_payload = dict(payload)
    adjusted_detail = dict(detail)
    case_type = str(adjusted_detail.get("wind_case_type") or payload.get("wind_case_type") or "normal_strong_wind").lower()
    if case_type in {"typhoon", "multistage_typhoon"}:
        stage = str(adjusted_detail.get("typhoon_stage") or "TES").upper()
        stage_speed = {"FOVS": 25.0, "FEWS": 60.0, "TES": 12.0, "BEWS": 55.0, "BOVS": 25.0}
        adjusted_detail["u_ref"] = float(stage_speed.get(stage, 12.0))
        adjusted_detail["dt"] = float(adjusted_detail.get("typhoon_dt") or adjusted_detail.get("dt") or 0.05)
        adjusted_detail["tsim"] = float(adjusted_detail.get("typhoon_tsim_stage") or adjusted_detail.get("tsim") or 600.0)
        adjusted_detail["seed"] = int(adjusted_detail.get("typhoon_seed", adjusted_detail.get("seed",2025)))
    elif case_type in {"typhoon_full_process", "holland_track_typhoon"}:
        adjusted_detail["dt"] = float(adjusted_detail.get("holland_dt") or adjusted_detail.get("dt") or 0.05)
        adjusted_detail["tsim"] = float(adjusted_detail.get("holland_total_hours") or 12.0) * 3600.0
        adjusted_detail["seed"] = int(adjusted_detail.get("holland_seed", adjusted_detail.get("seed",2025)))
    adjusted_payload["wind_detail"] = adjusted_detail
    return adjusted_payload, adjusted_detail


def _portable_number_tag(value, default: float = 0.0) -> str:
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = float(default)
    text = ("%.6g" % number).replace("-", "m").replace(".", "p")
    return text.replace("+", "")


def _portable_wind_case_tag(payload: dict, detail: dict) -> tuple[str, str]:
    source_type = str(detail.get("source_type") or payload.get("source_type") or "stochastic_code").lower()
    theta = _portable_number_tag(detail.get("theta_deg", payload.get("theta_deg", 0.0)))
    seed = int(float(detail.get("seed", 2025)))
    if source_type == "cfd_velocity":
        cfd_file = payload.get("cfd_file") or {}
        stem = safe_name(Path(str(cfd_file.get("filename") or "cfd_velocity")).stem)
        return safe_name(f"cfd_{stem}"), f"CFD / {stem}"
    case_type = str(detail.get("wind_case_type") or payload.get("wind_case_type") or "normal_strong_wind").lower()
    if case_type in {"typhoon", "multistage_typhoon"}:
        stage = str(detail.get("typhoon_stage") or "TES").upper()
        speed = _portable_number_tag(detail.get("u_ref"), 12.0)
        return (
            safe_name(f"typhoon_{stage}_U{speed}_theta{theta}_seed{seed}"),
            f"Typhoon {stage} / U={speed.replace('p', '.')} m/s / theta={theta.replace('p', '.')} deg / seed={seed}",
        )
    if case_type in {"typhoon_full_process", "holland_track_typhoon"}:
        hours = _portable_number_tag(detail.get("holland_total_hours"), 12.0)
        return (
            safe_name(f"holland_T{hours}h_seed{seed}"),
            f"Holland track / T={hours.replace('p', '.')} h / seed={seed}",
        )
    speed = _portable_number_tag(detail.get("u_ref"), 18.0)
    return (
        safe_name(f"strong_U{speed}_theta{theta}_seed{seed}"),
        f"Strong wind / Uref={speed.replace('p', '.')} m/s / theta={theta.replace('p', '.')} deg / seed={seed}",
    )


def _portable_cfd_point_source(project_id: str) -> Path:
    base = project_dir(project_id).resolve()
    manifest = get_project(project_id)
    raw_path = str(manifest.get("last_geometry_force_points") or manifest.get("last_force_points") or "").strip()
    if not raw_path:
        raise RuntimeError("Generate equivalent load points before generating CFD wind load.")
    path = Path(raw_path)
    if not path.is_absolute():
        path = base / path
    path = path.resolve()
    try:
        path.relative_to(base)
    except ValueError as exc:
        raise RuntimeError("Equivalent load point file is outside the current project.") from exc
    if not path.is_file():
        raise RuntimeError(f"Equivalent load point file does not exist: {path}")
    return path


def build_wind_load_python(project_id: str, payload: dict) -> dict:
    prepared_detail = _normalize_webui_wind_detail(payload.get("wind_detail") or payload.get("windDetail") or {})
    from ..portable.terrain_rules import resolve_seed
    prepared_detail=resolve_seed(prepared_detail)
    prepared_payload, prepared_detail = _portable_typhoon_defaults(dict(payload), prepared_detail)
    prepared_payload["wind_detail"]=prepared_detail
    source_type = str(prepared_detail.get("source_type") or prepared_payload.get("source_type") or "stochastic_code")
    if source_type == "cfd_velocity" and not prepared_payload.get("cfd_file"):
        prepared_payload["cfd_file"] = _project_cfd_file(project_id)
    case_tag, task_label = _portable_wind_case_tag(prepared_payload, prepared_detail)
    prepared_payload["wind_detail"] = prepared_detail
    prepared_payload["wind_case_tag"] = case_tag
    prepared_payload["wind_task_label"] = task_label

    def worker(task: dict, log_file: Path) -> dict:
        task_payload = dict(prepared_payload)
        detail = dict(prepared_detail)
        case_json = _portable_load_case_json(project_id, task_payload, detail, task["task_id"])
        source_type = str(detail.get("source_type") or task_payload.get("source_type") or "stochastic_code")
        cfd_path = None
        cfd_point_source = None
        if source_type == "cfd_velocity":
            cfd_file = task_payload.get("cfd_file") or {}
            cfd_dir = project_dir(project_id) / "input" / "cfd_wind"
            cfd_dir.mkdir(parents=True, exist_ok=True)
            if cfd_file.get("content"):
                suffix = Path(str(cfd_file.get("filename") or "cfd_velocity.csv")).suffix or ".csv"
                cfd_path = cfd_dir / (safe_name(Path(str(cfd_file.get("filename") or "cfd_velocity")).stem) + suffix)
                cfd_path.write_text(str(cfd_file["content"]), encoding="utf-8")
            else:
                cfd_path = _resolve_saved_cfd_path(project_id, cfd_file, cfd_dir)
            cfd_point_source = _portable_cfd_point_source(project_id)
        output_dir = case_json.parent / ("wind_" + case_tag)
        input_dir = project_dir(project_id) / "input"
        input_config = input_dir / ("load_config_wind_" + case_tag + ".json")
        latest_input_config = input_dir / "load_config.json"
        config_document = {"runtime": "python", "load_type": "wind", **task_payload}
        write_json(input_config, config_document)
        write_json(latest_input_config, config_document)
        task["command"] = "bundled Python/NumPy/SciPy: wind field + aerodynamic load + INP"
        result = _portable_wind_load(
            case_json,
            output_dir,
            task_payload,
            cfd_path=cfd_path,
            point_source_path=cfd_point_source,
        )
        config = _PortableConfig.from_json(str(case_json))
        wind_inp = output_dir / (safe_name(config.project_name) + "_wind_" + case_tag + ".inp")
        inp_metadata = _portable_write_inp(
            config,
            wind_inp,
            wind={
                "points": result["points"],
                "time": result["time"],
                "forces": result["forces"],
                "dt": result["dt"],
                "duration": result["duration"],
                "analysis": task_payload.get("analysis") or {},
            },
            damping=task_payload.get("damping") or {},
        )
        manifest = get_project(project_id)
        manifest.update(
            status="wind_load_built",
            runtime="python",
            wind_inp=str(wind_inp.resolve()),
            generated_wind_config=str(input_config.resolve()),
            last_load_mode=task_payload.get("load_mode", "wind"),
            last_wind_dir=str(output_dir.resolve()),
            last_wind_force_record=result['files']['fvec_applied_txt'],
            last_wind_force_points=result['files']['force_points_csv'],
            last_force_points=result["files"]["force_points_csv"],
            last_load_point_dir=str(output_dir.resolve()),
            last_odb="",
        )
        save_project(manifest)
        _append_text_log(log_file, "Wind excitation and solver-ready INP generated by Python/NumPy/SciPy.")
        return {
            "summary": {**_portable_summary(case_json), **result["summary"]},
            "wind_inp": str(wind_inp.resolve()),
            "generated_wind_config": str(input_config.resolve()),
            "wind_files": result["files"],
            "metadata": inp_metadata,
            "output_dir": str(output_dir.resolve()),
            "wind_case_tag": case_tag,
            "wind_task_label": task_label,
        }

    return start_task(project_id, "load_wind", prepared_payload, worker)


def build_seismic_load(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        case_json = _portable_case_json(project_id)
        output_dir = case_json.parent / "seismic"
        task["command"] = "bundled Python/NumPy/SciPy: seismic history generation"
        config_path = project_dir(project_id) / "input" / "seismic_config.json"
        write_json(config_path, {"runtime": "python", "load_type": "seismic", **payload})
        result = _portable_simple_seismic(case_json, output_dir, payload)
        manifest = get_project(project_id)
        manifest.update(status="seismic_input_built", runtime="python", last_seismic_dir=str(output_dir.resolve()))
        save_project(manifest)
        _append_text_log(log_file, "Seismic histories generated without MATLAB.")
        return {"seismic_dir": str(output_dir.resolve()), "summary": result}

    return start_task(project_id, "load_seismic", payload, worker)


def _write_modal_step(source: Path, target: Path, number_of_modes: int) -> None:
    text = source.read_text(encoding="utf-8", errors="replace").rstrip() + "\n"
    text += "\n".join([
        "** PORTABLE MODAL STEP",
        "*Step, name=Step-Frequency, perturbation",
        "*Frequency, eigensolver=LANCZOS, normalization=MASS",
        "%d," % max(int(number_of_modes), 1),
        "*Output, field, variable=PRESELECT",
        "*End Step",
        "",
    ])
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text, encoding="utf-8", newline="\n")


def run_system_modal(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        manifest = get_project(project_id)
        source = Path(str(payload.get("inp_file") or manifest.get("static_inp") or ""))
        if not source.is_file():
            raise RuntimeError("Static INP not found. Build the model first.")
        output_dir = project_dir(project_id) / "analysis" / "modal" / "system"
        job = safe_name(payload.get("job_name") or "tls_system_modal")
        target = output_dir / (job + ".inp")
        task["command"] = "bundled Python: append Abaqus keyword modal step"
        _write_modal_step(source, target, int(payload.get("num_modes", payload.get("numModes", 20)) or 20))
        manifest.update(
            status="system_modal_inp_ready", runtime="python", last_job_name=job,
            last_result_dir=str(output_dir.resolve()), last_analysis_inp=str(target.resolve()), last_odb="",
        )
        save_project(manifest)
        return {"modal_dir": str(output_dir.resolve()), "job_name": job, "inp_file": str(target.resolve()), "write_only": True}

    return start_task(project_id, "analysis_system_modal", payload, worker)


def run_single_tower_modal(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        raise RuntimeError(
            "Portable mode does not rebuild an isolated tower from Abaqus/CAE. Generate the full-system modal INP instead."
        )

    return start_task(project_id, "analysis_single_tower_modal", payload, worker)


def run_wind_dynamic(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        manifest = get_project(project_id)
        source = Path(str(manifest.get('last_wind_force_record') or ''))
        from ..utils.long_paths import io_path
        if not io_path(source).is_file():
            raise RuntimeError('Generate wind-force histories before generating analysis INP')
        output_dir = project_dir(project_id) / "analysis" / "wind"
        job = safe_name(payload.get("job_name") or source.stem)
        target = output_dir / (job + ".inp")
        target.parent.mkdir(parents=True, exist_ok=True)
        from .wind_analysis_input import write_saved_wind_analysis
        metadata = write_saved_wind_analysis(manifest, payload, target)
        task["command"] = "bundled Python: regenerate analysis INP from saved conservative force records"
        analysis_record = {
            **payload,
            "runtime": "python",
            "parameter_only": False,
            "generated_inp": str(target.resolve()),
            "solver_submitted": False,
        }
        write_json(project_dir(project_id) / "input" / "analysis_config.json", analysis_record)
        write_json(project_dir(project_id) / "input" / "wind_analysis_config.json", analysis_record)
        write_json(project_dir(project_id) / "input" / "job_status.json", {
            "job_name": job, "status": "inp_generated", "inp_file": str(target.resolve()),
            "runtime": "python", "solver_submitted": False, "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        })
        manifest.update(
            status="wind_dynamic_inp_ready", runtime="python", last_job_name=job,
            last_result_dir=str(output_dir.resolve()), last_analysis_inp=str(target.resolve()), last_odb="",
        )
        save_project(manifest)
        return {"result_dir": str(output_dir.resolve()), "job_name": job, "inp_file": str(target.resolve()), "write_only": True, "metadata":metadata}

    return start_task(project_id, "analysis_wind_dynamic", payload, worker)


def run_seismic_dynamic(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        case_json = _portable_case_json(project_id)
        from .project_service import saved_seismic_analysis_payload
        saved_payload = saved_seismic_analysis_payload(project_id, payload)
        config = _PortableConfig.from_json(str(case_json))
        towers = {point.name for point in config.chain_points if point.kind == "tower"}
        rows = saved_payload["seismic_assignments"]
        if not rows:
            raise RuntimeError("Assign a generated ground-motion history to every tower.")
        coordinate_system = saved_payload["seismic_coordinate_system"]
        if coordinate_system not in ("global", "tower_local", "seismic_principal"):
            raise RuntimeError("Invalid seismic coordinate system.")
        principal_azimuth = saved_payload["seismic_principal_azimuth_deg"]
        if not math.isfinite(principal_azimuth):
            raise RuntimeError("Seismic principal-axis azimuth must be finite.")
        material_nonlinearity = payload.get("material_nonlinearity") or {"enabled": False, "model": "elastic"}
        material_model = str(material_nonlinearity.get("model") or "elastic").strip().lower()
        if material_model not in ("elastic", "bilinear_kinematic"):
            raise RuntimeError("Invalid tower steel material nonlinearity model.")
        if bool(material_nonlinearity.get("enabled")) and material_model != "bilinear_kinematic":
            raise RuntimeError("Enabled tower steel material nonlinearity must use bilinear_kinematic.")
        tower_angles = {
            point.name: float(getattr(point, "tower_direction_deg", 0.0) or 0.0)
            for point in config.chain_points if point.kind == "tower"
        }
        normalized = []
        assignment_keys = set()
        for row in rows:
            tower_name = str(row.get("tower_name") or "").strip()
            direction = str(row.get("direction") or "").strip().upper()
            path = Path(str(row.get("file_path") or "")).resolve()
            column = row.get("column")
            if tower_name not in towers or direction not in ("X", "Y", "Z") or not path.is_file() or column in (None, ""):
                raise RuntimeError("Invalid seismic assignment for tower %s." % (tower_name or "(unnamed)"))
            assignment_key = (tower_name, direction)
            if assignment_key in assignment_keys:
                raise RuntimeError("Duplicate seismic direction %s for tower %s." % (direction, tower_name))
            assignment_keys.add(assignment_key)
            normalized.append({
                "tower_name": tower_name,
                "set_name": "SET_BASE_%s" % safe_name(tower_name),
                "file_path": str(path),
                "column": column,
                "direction": direction,
                "scale": float(row.get("scale", 1.0)),
                "coordinate_system": coordinate_system,
                "axis_angle_deg": (
                    tower_angles.get(tower_name, 0.0) if coordinate_system == "tower_local"
                    else principal_azimuth if coordinate_system == "seismic_principal" else 0.0
                ),
            })
        assigned = {row["tower_name"] for row in normalized}
        if assigned != towers:
            raise RuntimeError("Seismic assignments must cover every tower. Missing=%s; extra=%s" % (
                ", ".join(sorted(towers - assigned)) or "none", ", ".join(sorted(assigned - towers)) or "none",
            ))
        assignments = _portable_prepare_assignments(normalized)
        output_dir = project_dir(project_id) / "analysis" / "seismic"
        job = safe_name(payload.get("job_name") or (config.project_name + "_seismic"))
        target = output_dir / (job + ".inp")
        seismic = {
            "assignments": assignments,
            "coordinate_system": coordinate_system,
            "principal_azimuth_deg": principal_azimuth,
            "duration": float(payload.get("duration", 30.0) or 30.0),
            "initial_time_step": float(payload.get("initial_time_step", 0.01) or 0.01),
            "min_time_step": float(payload.get("min_time_step", 1.0e-6) or 1.0e-6),
            "max_time_step": float(payload.get("max_time_step", 0.02) or 0.02),
            "field_frequency": max(1, int(payload.get("output_interval_field", 1))),
            "history_frequency": max(1, int(payload.get("output_interval_history", 1))),
        }
        task["command"] = "bundled Python: multi-support seismic INP generation"
        metadata = _portable_write_inp(
            config,
            target,
            seismic=seismic,
            damping=payload.get("damping") or {},
            material_nonlinearity=material_nonlinearity,
        )
        input_dir = project_dir(project_id) / "input"
        analysis_record = {
            **saved_payload,
            "runtime": "python",
            "parameter_only": False,
            "generated_inp": str(target.resolve()),
            "solver_submitted": False,
            "seismic_assignments": normalized,
            "assignments": normalized,
        }
        write_json(input_dir / "analysis_config.json", analysis_record)
        write_json(input_dir / "seismic_analysis_config.json", analysis_record)
        write_json(input_dir / "job_status.json", {
            "job_name": job, "status": "inp_generated", "inp_file": str(target.resolve()),
            "runtime": "python", "solver_submitted": False, "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        })
        manifest = get_project(project_id)
        manifest.update(
            status="seismic_dynamic_inp_ready", runtime="python", last_job_name=job,
            last_seismic_dir=str((project_dir(project_id) / "loads" / "seismic_histories").resolve()),
            last_result_dir=str(output_dir.resolve()), last_analysis_inp=str(target.resolve()), last_odb="",
        )
        save_project(manifest)
        return {
            "result_dir": str(output_dir.resolve()), "job_name": job, "inp_file": str(target.resolve()),
            "assignment_count": len(assignments), "material_nonlinearity": material_nonlinearity,
            "write_only": True, "metadata": metadata,
        }

    return start_task(project_id, "analysis_seismic_dynamic", payload, worker)


def run_analysis_inp(project_id: str, payload: dict) -> dict:
    def worker(task: dict, log_file: Path) -> dict:
        manifest = get_project(project_id)
        inp = Path(str(payload.get("inp_file") or manifest.get("last_analysis_inp") or ""))
        if not inp.is_file():
            raise RuntimeError("No generated analysis INP was selected.")
        job = safe_name(payload.get("job_name") or inp.stem)
        task["command"] = "solver submission disabled in portable mode"
        write_json(project_dir(project_id) / "input" / "job_status.json", {
            "job_name": job, "status": "inp_ready", "inp_file": str(inp.resolve()),
            "runtime": "python", "solver_submitted": False, "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        })
        manifest.update(
            status="analysis_inp_ready", runtime="python", last_job_name=job,
            last_result_dir=str(inp.parent.resolve()), last_analysis_inp=str(inp.resolve()), last_odb="",
        )
        save_project(manifest)
        return {
            "result_dir": str(inp.parent.resolve()), "job_name": job, "inp_file": str(inp.resolve()),
            "write_only": True, "solver_submitted": False,
        }

    return start_task(project_id, "analysis_run_inp", payload, worker)



def build_model(project_id, payload):
    backend=payload.get("backend","python")
    if backend=="python": return build_model_python(project_id,payload)
    raise ValueError("Unsupported backend for FYP: "+str(backend))


def build_force_points(project_id, payload):
    backend=payload.get("backend","python")
    if backend=="python": return build_force_points_python(project_id,payload)
    raise ValueError("Unsupported backend for FYP: "+str(backend))


def build_wind_load(project_id, payload):
    backend=payload.get("backend","python")
    if backend=="python":
        from .wind_stage_service import build_forces
        return build_forces(project_id,payload)
    raise ValueError("Unsupported backend for FYP: "+str(backend))


_run_wind_dynamic_previous = run_wind_dynamic
def run_wind_dynamic(project_id,payload):
    from .wind_stage_service import build_analysis
    return build_analysis(project_id,payload)

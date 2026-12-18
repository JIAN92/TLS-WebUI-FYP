const COLORS = ["#0b8c8f", "#d26a2e", "#55728b", "#9d5f8d", "#4c956c", "#b04a4f", "#6c63a5", "#9a7b38"];
const KT_SOIL_PRESETS = Object.freeze({
  hard: Object.freeze({ labelKey: "psd.soilHard", wf: 1.5, drf: 0.6, wg: 15, drg: 0.6 }),
  medium: Object.freeze({ labelKey: "psd.soilMedium", wf: 1, drf: 0.6, wg: 10, drg: 0.4 }),
  soft: Object.freeze({ labelKey: "psd.soilSoft", wf: 0.5, drf: 0.6, wg: 5, drg: 0.2 }),
  custom: Object.freeze({ labelKey: "psd.soilCustom", wf: 0.5 * Math.PI, drf: 0.6, wg: 10 * Math.PI, drg: 0.6 }),
});

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const t = (key, variables = {}) => I18n.t(key, variables);

const clone = (value) => JSON.parse(JSON.stringify(value));
const number = (value) => Number(value);
const format = (value, digits = 3) => Number(value).toLocaleString(I18n.locale(), { maximumFractionDigits: digits });

function cssColor(name, fallback) {
  if (typeof getComputedStyle !== "function" || !document?.documentElement) return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function normalizeEmbeddedTheme(theme) {
  return ["dark", "light", "white", "emerald"].includes(theme) ? theme : "dark";
}

function applyEmbeddedTheme(theme) {
  if (!document.documentElement.classList.contains("embedded")) return;
  document.documentElement.dataset.theme = normalizeEmbeddedTheme(theme);
  window.requestAnimationFrame(() => {
    redrawCharts();
    postEmbeddedHeight();
  });
}

function postEmbeddedHeight() {
  if (!document.documentElement.classList.contains("embedded") || window.parent === window) return;
  const contentBottom = document.body.getBoundingClientRect().bottom + window.scrollY;
  const height = Math.max(720, Math.min(30000, Math.ceil(contentBottom)));
  window.parent.postMessage({type: "tls-seismic-height", height}, window.location.origin);
}

function installEmbeddedResizeSync() {
  if (!document.documentElement.classList.contains("embedded") || !("ResizeObserver" in window)) return;
  const observer = new ResizeObserver(() => window.requestAnimationFrame(postEmbeddedHeight));
  observer.observe(document.body);
  postEmbeddedHeight();
}

const LAYERS = {
  rock: { material: "rock", G: 3000, W: 23, h: 1500, nu: 0.33, damping: 0.05 },
  firmClay: { material: "firmClay", G: 30, W: 16, h: 7, nu: 0.4, damping: 0.05 },
  siltSand: { material: "siltSand", G: 220, W: 20, h: 6, nu: 0.33, damping: 0.05 },
  softClay: { material: "softClay", G: 20, W: 16, h: 15, nu: 0.4, damping: 0.05 },
  sandyFill: { material: "sandyFill", G: 30, W: 19, h: 5, nu: 0.45, damping: 0.05 },
};

const LAYER_MATERIALS = ["firmClay", "siltSand", "softClay", "sandyFill", "custom"];
const LAYER_VISUALS = Object.freeze({
  firmClay: Object.freeze({ fill: "#d8c6a2" }),
  siltSand: Object.freeze({ fill: "#e5d58f" }),
  softClay: Object.freeze({ fill: "#b7c9aa" }),
  sandyFill: Object.freeze({ fill: "#d9b98c" }),
  custom: Object.freeze({ fill: "#b8c8d8" }),
});

const DEFAULT_PROFILES = [
  [LAYERS.firmClay, LAYERS.softClay, LAYERS.siltSand, LAYERS.rock],
  [LAYERS.firmClay, LAYERS.siltSand, LAYERS.rock],
  [LAYERS.firmClay, LAYERS.firmClay, LAYERS.sandyFill, LAYERS.rock],
  [LAYERS.firmClay, LAYERS.siltSand, LAYERS.firmClay, LAYERS.rock],
].map((layers) => ({ layers: clone(layers) }));

function spectrumDefaults(type, pga = 0.24) {
  const defaults = {
    1: { Tg: 2, Ci: 1, Cs: 0.75, PGA: pga, damping: 0.05 },
    2: { Tg: 0.4, damping: 0.05, alpha_max: pga },
    3: { soil_type: 2, earthquake_type: 1, damping: 0.05, ag: pga },
    4: { PGA: pga, rs_type: 2, damping: 0.05 },
  };
  return clone(defaults[type] || defaults[4]);
}

function simpsonIntegral(values, spacing) {
  if (values.length < 3 || values.length % 2 === 0) throw new Error(t("psd.gammaGridError"));
  let weighted = values[0] + values[values.length - 1];
  for (let index = 1; index < values.length - 1; index += 1) weighted += (index % 2 ? 4 : 2) * values[index];
  return spacing * weighted / 3;
}

function calculateGammaCalibration(soilType, pgaG, duration, customParameters = null) {
  const preset = KT_SOIL_PRESETS[soilType] || KT_SOIL_PRESETS.hard;
  const soil = soilType === "custom" && customParameters
    ? { ...preset, ...customParameters }
    : preset;
  const pga = Number(pgaG);
  const durationSeconds = Number(duration);
  const dOmega = 2 * Math.PI * 0.016;
  const omegaCutoff = 2 * Math.PI * 25;
  const firstOmega = 0.1 * dOmega;
  const pointCount = Math.floor((omegaCutoff - firstOmega) / dOmega + 1e-12) + 1;
  const omega = Array.from({ length: pointCount }, (_, index) => firstOmega + index * dOmega);
  const spectrumUnit = omega.map((value) => {
    const highPass = value ** 4 / ((soil.wf ** 2 - value ** 2) ** 2 + (2 * soil.wf * soil.drf * value) ** 2);
    const tajimiKanai = (1 + 4 * soil.drg ** 2 * value ** 2 / soil.wg ** 2)
      / ((1 - value ** 2 / soil.wg ** 2) ** 2 + 4 * soil.drg ** 2 * value ** 2 / soil.wg ** 2);
    return highPass * tajimiKanai;
  });
  const lambda0 = simpsonIntegral(spectrumUnit, dOmega);
  const lambda1 = simpsonIntegral(spectrumUnit.map((value, index) => omega[index] * value), dOmega);
  const lambda2 = simpsonIntegral(spectrumUnit.map((value, index) => omega[index] ** 2 * value), dOmega);
  const zeroCrossingRate = Math.sqrt(lambda2 / lambda0) / Math.PI;
  const ratio = Math.min(1, Math.max(0, lambda1 ** 2 / (lambda0 * lambda2)));
  const bandwidthFactor = Math.sqrt(1 - ratio);
  let effectivePeakCount;
  if (bandwidthFactor < 0.1) effectivePeakCount = Math.max(2.1, 2 * bandwidthFactor * durationSeconds);
  else if (bandwidthFactor < 0.69) effectivePeakCount = (1.63 * bandwidthFactor ** 0.45 - 0.38) * zeroCrossingRate * durationSeconds;
  else effectivePeakCount = zeroCrossingRate * durationSeconds;
  const logPeakCount = Math.log(effectivePeakCount);
  const peakFactor = Math.sqrt(2 * logPeakCount) + 0.5772 / Math.sqrt(2 * logPeakCount);
  const unitGammaPeak = peakFactor * Math.sqrt(lambda0);
  const gamma = (pga * 9.8 / unitGammaPeak) ** 2;
  return {
    soil_type: soilType,
    target_pga_g: pga,
    duration_s: durationSeconds,
    parameters: { wf: soil.wf, drf: soil.drf, wg: soil.wg, drg: soil.drg, GAMA: gamma },
    zero_crossing_rate_hz: zeroCrossingRate,
    bandwidth_factor: bandwidthFactor,
    effective_peak_count: effectivePeakCount,
    peak_factor: peakFactor,
  };
}

function psdDefaults(type) {
  return clone({
    1: calculateGammaCalibration("hard", 0.5, 30).parameters,
    2: { Tg: 2, Ci: 1, Cs: 0.75, PGA: 0.25, damping: 0.05 },
    3: { Tg: 0.4, damping: 0.05, alpha_max: 0.12 },
    4: { soil_type: 1, earthquake_type: 1, damping: 0.05, ag: 0.15 },
    5: { PGA: 0.15, rs_type: 2, damping: 0.05 },
  }[type]);
}

function initialState() {
  return {
    mode: "response",
    towerCoordinates: [],
    response: {
      schema_version: 2,
      spectrum_type: 2,
      pga: 0.24,
      damping: 0.05,
      probability: 0.85,
      iterations: 5,
      vertical_mode: "scaled_horizontal",
      spectra: Array.from({ length: 3 }, () => spectrumDefaults(2, 0.24)),
    },
    psd: {
      psd_type: 1,
      soil_type: "hard",
      target_pga: 0.5,
      custom_parameters: {
        wf: KT_SOIL_PRESETS.custom.wf,
        drf: KT_SOIL_PRESETS.custom.drf,
        wg: KT_SOIL_PRESETS.custom.wg,
        drg: KT_SOIL_PRESETS.custom.drg,
      },
      incident_angle: 60,
      vertical_ratio: 2 / 3,
      params: psdDefaults(1),
      sites: clone(DEFAULT_PROFILES),
    },
    result_site_selection: [],
    result_coherence_selection: [],
    result_selection_job_id: null,
    preview: null,
    result: null,
    jobId: null,
    previewTimer: null,
    pollTimer: null,
    lastJob: null,
  };
}

let state = initialState();
let persistedResultLoadKey = "";
let persistedResultLoadPromise = null;
let projectConfigSyncTimer = null;

function parseDistances() {
  return $("#distances").value
    .trim()
    .split(/[,，;；\s]+/)
    .filter(Boolean)
    .map(Number);
}

function selectedComponents() {
  const value = $("#componentMode").value;
  return ({"1": "X", "2": "XY", "3": "XYZ"}[value] || value || "X").split("");
}

function commonConfig(mode = state.mode, forGeneration = false) {
  const duration = number($("#duration").value);
  const fs = number($("#fs").value);
  return {
    distances: parseDistances(),
    baseline_mode: $("#baselineMode").value,
    target_displacement: number($("#targetDisplacement").value),
    geometry_mode: $("#geometryMode")?.value || "manual_distances",
    site_coordinates: clone(state.towerCoordinates),
    propagation_azimuth_deg: number($("#propagationAzimuth")?.value || 0),
    duration,
    fs,
    fl: 0.1,
    fu: Math.min(25, fs / 4),
    t1: Math.min(1.6, duration * 0.2),
    t2: Math.min(12, duration * 0.8),
    decay: 0.15,
    coherence_type: number($("#coherenceType").value),
    wave_velocity: number($("#waveVelocity").value),
    component_mode: selectedComponents().length,
    component_directions: selectedComponents(),
    component_ratios: {
      x: number($("#ratioX")?.value || 1),
      y: number($("#ratioY")?.value || 0.85),
      z: number($("#ratioZ")?.value || 0.65),
    },
    coordinate_system: $("#coordinateSystem")?.value || "global",
    principal_azimuth_deg: number($("#principalAzimuth")?.value || 0),
    ...(mode === "psd" ? {psd_component_scaling: forGeneration || !state.loadedCommon?.component_ratios ? "physical" : state.loadedCommon.psd_component_scaling || "legacy"} : {}),
    seed: 20250521,
  };
}

function updateWaveVelocityControlVisibility() {
  const field = $("#waveVelocityField");
  if (!field) return;
  const uniform = number($("#coherenceType").value) === 5;
  field.hidden = false;
  $("#waveVelocity").disabled = uniform;
}

function updateGeometryMode() {
  const automatic = $("#geometryMode")?.value === "tower_coordinates";
  $("#distances").disabled = automatic;
  $("#towerCoordinateField").hidden = !automatic;
  $("#distancesHelp").textContent = t(automatic ? "geometry.projectionHelp" : "field.distancesHelp");
}

async function loadTowerCoordinates() {
  const requestState = state;
  const projectId = state.projectId;
  let rows = state.projectTowerRows;
  if (!Array.isArray(rows)) {
    const record = await api(projectId ? `/api/projects/${encodeURIComponent(projectId)}/model-input` : "/api/model-draft");
    if (state !== requestState || state.projectId !== projectId) return;
    const draft = projectId ? record.source : record;
    rows = draft?.model_detail?.chainPointRows || [];
  }
  const towers = rows.filter((row) => String(row.kind || "").toLowerCase() === "tower").map((row, index) => ({
    name: String(row.point_name || `T${index + 1}`), x: Number(row.x), y: Number(row.y),
  })).filter((row) => Number.isFinite(row.x) && Number.isFinite(row.y));
  if (towers.length !== rows.filter(row => String(row.kind || "").toLowerCase() === "tower").length) throw new Error(t("error.towerCount"));
  if (towers.length < 2 || towers.length > 8) throw new Error(t("error.towerCount"));
  if (new Set(towers.map(row => row.name)).size !== towers.length) throw new Error(t("geometry.invalidNames"));
  const previousNames = state.towerCoordinates.map(row => row.name);
  if (previousNames.some(name => towers.some(row => row.name === name))) {
    const reorder = (items, fallback) => towers.map(row => {
      const index = previousNames.indexOf(row.name);
      return index >= 0 && items[index] ? clone(items[index]) : fallback();
    });
    state.response.spectra = reorder(state.response.spectra, () => spectrumDefaults(state.response.spectrum_type, state.response.pga));
    state.psd.sites = reorder(state.psd.sites, () => clone(DEFAULT_PROFILES[0]));
    if (state.response.vertical_spectra) state.response.vertical_spectra = reorder(state.response.vertical_spectra, () => spectrumDefaults(state.response.vertical_spectrum_type || state.response.spectrum_type, state.response.pga));
  }
  state.towerCoordinates = towers;
  updateProjectedGeometry();
  syncSiteState();
  renderMethodFields();
  updateGeometry();
  schedulePreview();
}

function updateProjectedGeometry() {
  if ($("#geometryMode")?.value !== "tower_coordinates") return;
  const angle = number($("#propagationAzimuth").value) * Math.PI / 180;
  const velocity = number($("#waveVelocity").value);
  const uniform = number($("#coherenceType").value) === 5;
  const pairs = state.towerCoordinates.slice(1).map((row, index) => {
    const previous = state.towerCoordinates[index];
    const dx = row.x - previous.x, dy = row.y - previous.y;
    const raw = dx * Math.cos(angle) + dy * Math.sin(angle);
    const projection = Math.abs(raw) < 1e-9 ? 0 : raw;
    return {name: `${previous.name} – ${row.name}`, physical: Math.hypot(dx, dy), projection};
  });
  $("#distances").value = pairs.map(row => Number(row.projection.toFixed(6))).join(", ");
  $("#towerCoordinatesSummary").textContent = state.towerCoordinates.length
    ? state.towerCoordinates.map(row => `${row.name} (${format(row.x, 2)}, ${format(row.y, 2)})`).join(" · ") : t("geometry.notLoaded");
  $("#geometryPairRows").innerHTML = pairs.map(row => `<tr><td>${escapeHtml(row.name)}</td><td>${format(row.physical, 3)}</td><td>${format(row.projection, 3)}</td><td>${uniform ? t("geometry.uniform") : velocity > 0 ? format(row.projection / velocity, 6) : "—"}</td></tr>`).join("");
}

function applySeismicContext(context) {
  if (!context || (context.projectId && context.projectId !== state.projectId)) return;
  state.projectTowerRows = clone(context.towerRows || []);
  const preserveLoading = state.localConfigDirty && state.mode !== "imported";
  if (!preserveLoading) {
    $("#coordinateSystem").value = context.coordinateSystem || "global";
    $("#principalAzimuth").value = context.principalAzimuth ?? 0;
  }
  updateLoadingCoordinateControls();
  if (!preserveLoading && context.componentDirections?.length) {
    const axes = context.componentDirections.join("");
    $("#componentMode").value = ({X: "1", XY: "2", XYZ: "3"}[axes] || axes);
    renderMethodFields();
  }
  if ($("#geometryMode").value === "tower_coordinates") void loadTowerCoordinates().catch(error => {
    state.towerCoordinates = [];
    updateProjectedGeometry();
    showValidation(error.message);
  });
}

function updateLoadingCoordinateControls() {
  $("#principalAzimuth").disabled = $("#coordinateSystem").value !== "seismic_principal";
}

function markParametersChanged() {
  state.localConfigDirty = true;
  if (state.result) $("#configurationNotice").hidden = false;
}

function updatePsdCalibration() {
  const duration = number($("#duration")?.value || 30);
  const calibration = calculateGammaCalibration(
    state.psd.soil_type,
    state.psd.target_pga,
    duration,
    state.psd.custom_parameters,
  );
  state.psd.params = calibration.parameters;
  state.psd.calibration = calibration;
  return calibration;
}

function refreshPsdCalibrationDisplay() {
  const calibration = updatePsdCalibration();
  const values = {
    psdWf: calibration.parameters.wf,
    psdDrf: calibration.parameters.drf,
    psdWg: calibration.parameters.wg,
    psdDrg: calibration.parameters.drg,
    psdGamma: calibration.parameters.GAMA,
  };
  Object.entries(values).forEach(([id, value]) => {
    const input = $(`#${id}`);
    if (input) input.value = Number.isFinite(value) ? Number(value).toPrecision(id === "psdGamma" ? 10 : 8).replace(/\.?0+$/, "") : "";
  });
  const summary = $("#psdCalibrationSummary");
  if (summary) summary.textContent = t("psd.calibrationSummary", {
    peak: format(calibration.peak_factor, 4),
    count: format(calibration.effective_peak_count, 2),
  });
}

function collectConfig(forGeneration = false) {
  syncSiteState();
  updatePsdCalibration();
  const mode = forGeneration ? state.mode : state.sourceMode || state.mode;
  const common = commonConfig(mode, forGeneration);
  if (mode === "psd") common.component_ratios = common.psd_component_scaling === "physical" ? {x: 1, y: 1, z: 1} : clone(state.loadedCommon.component_ratios);
  const response = clone(state.response);
  response.spectrum_definition=$("#spectrumDefinition").value;
  const psd=clone(state.psd);
  psd.wavefield_mode=$("#wavefieldMode").value;
  if (forGeneration && mode === "response") response.schema_version = 2;
  return {
    schema_version:2,
    mode,
    common,
    response,
    psd,
    ...(state.recordImport ? {record_import: clone(state.recordImport)} : {}),
  };
}

function applyProjectConfig(config, context = null, projectId = "") {
  window.clearTimeout(projectConfigSyncTimer);
  projectConfigSyncTimer = null;
  const source = config && typeof config === "object" ? config : {};
  const defaults = initialState();
  const common = source.common && typeof source.common === "object" ? source.common : {};
  state = defaults;
  state.projectId = projectId;
  state.loadedCommon = clone(common);
  state.manualDistances = Array.isArray(common.distances) && common.geometry_mode !== "tower_coordinates" ? common.distances.join(", ") : "100, 100";
  state.mode = ["response", "psd", "imported"].includes(source.mode) ? source.mode : "response";
  state.sourceMode = source.mode;
  state.recordImport = clone(source.record_import || null);
  $("#recordFiles").value = "";
  $("#recordDt").value = source.record_import?.dt ?? 0.01;
  $("#recordUnit").value = source.record_import?.unit || "m/s2";
  $("#recordScale").value = source.record_import?.scale ?? 1;
  $("#recordBaseline").value = source.record_import?.baseline_correction === false ? "0" : "1";
  $("#recordDamping").value = source.record_import?.damping ?? 0.05;
  $("#resultContent").hidden = true;
  $("#runButton").disabled = false;
  $("#jobLogLink").hidden = true;
  $("#jobStatusTitle").textContent = t("job.idle");
  $("#jobStatusMessage").textContent = t("job.idleMessage");
  updateRecordFileSelection();
  renderSourceSummary();
  state.response = {...defaults.response, ...(source.response || {})};
  state.response.schema_version = source.response?.schema_version ?? (source.response ? 1 : 2);
  state.psd = {...defaults.psd, ...(source.psd || {})};
  state.response.spectra = clone(source.response?.spectra || defaults.response.spectra);
  state.psd.sites = clone(source.psd?.sites || defaults.psd.sites);
  state.towerCoordinates = clone(common.site_coordinates || []);

  $("#distances").value = Array.isArray(common.distances) ? common.distances.join(", ") : "100, 100";
  $("#duration").value = common.duration ?? 30;
  $("#baselineMode").value = common.baseline_mode || "zero_final_velocity";
  $("#targetDisplacement").value = common.target_displacement ?? 0;
  $("#spectrumDefinition").value = source.response?.spectrum_definition || (source.response ? "absolute_acceleration" : "pseudo_acceleration");
  $("#wavefieldMode").value = source.psd?.wavefield_mode || (source.psd ? "legacy_independent_marginals" : "coupled_incident");
  $("#fs").value = common.fs ?? 100;
  $("#coherenceType").value = common.coherence_type ?? 1;
  $("#waveVelocity").value = common.wave_velocity ?? 500;
  $("#geometryMode").value = common.geometry_mode || (context?.towerRows?.filter(row => row.kind === "tower").length >= 2 ? "tower_coordinates" : "manual_distances");
  $("#propagationAzimuth").value = common.propagation_azimuth_deg ?? 0;
  const axes = common.component_directions?.join("");
  $("#componentMode").value = axes ? ({X: "1", XY: "2", XYZ: "3"}[axes] || axes) : common.component_mode ?? 1;
  $("#coordinateSystem").value = common.coordinate_system || "global";
  $("#principalAzimuth").value = common.principal_azimuth_deg ?? 0;
  $("#coordinateSystem").disabled = false;
  updateLoadingCoordinateControls();
  $("#configurationNotice").hidden = true;
  $("#ratioX").value = common.component_ratios?.x ?? 1;
  $("#ratioY").value = common.component_ratios?.y ?? 0.85;
  $("#ratioZ").value = common.component_ratios?.z ?? 0.65;
  const towerSummary = $("#towerCoordinatesSummary");
  if (towerSummary) {
    towerSummary.textContent = state.towerCoordinates.map((row) => `${row.name} (${format(row.x, 2)}, ${format(row.y, 2)})`).join(" · ");
  }
  syncSiteState();
  updateGeometryMode();
  if (context) applySeismicContext(context);
  else if ($("#geometryMode").value === "tower_coordinates") void loadTowerCoordinates().catch(error => showValidation(error.message));
  updateWaveVelocityControlVisibility();
  switchMode(state.mode, false);
  updateGeometry();
  schedulePreview();
  postEmbeddedHeight();
}

function scheduleProjectConfigSync() {
  if (!document.documentElement.classList.contains("embedded") || window.parent === window) return;
  window.clearTimeout(projectConfigSyncTimer);
  projectConfigSyncTimer = window.setTimeout(() => {
    projectConfigSyncTimer = null;
    window.parent.postMessage({type: "tls-seismic-config-changed", projectId: state.projectId, config: collectConfig()}, window.location.origin);
  }, 350);
}

function siteCountFromInput() {
  if ($("#geometryMode")?.value === "tower_coordinates" && state.towerCoordinates.length) return state.towerCoordinates.length;
  const values = parseDistances();
  return values.length + 1;
}

function syncSiteState() {
  const count = Math.max(2, Math.min(8, siteCountFromInput()));
  while (state.response.spectra.length < count) {
    state.response.spectra.push(spectrumDefaults(state.response.spectrum_type, state.response.pga));
  }
  state.response.spectra.length = count;
  while (state.psd.sites.length < count) {
    const source = DEFAULT_PROFILES[state.psd.sites.length % DEFAULT_PROFILES.length];
    state.psd.sites.push(clone(source));
  }
  state.psd.sites.length = count;
  if (state.response.vertical_mode === "custom") {
    state.response.vertical_spectra = state.response.vertical_spectra || [];
    while (state.response.vertical_spectra.length < count) state.response.vertical_spectra.push(spectrumDefaults(state.response.vertical_spectrum_type || state.response.spectrum_type, state.response.pga));
    state.response.vertical_spectra.length = count;
  }
}

function positions() {
  const result = [0];
  parseDistances().forEach((distance) => result.push(result[result.length - 1] + (Number.isFinite(distance) ? distance : 0)));
  return result;
}

function nextPowerOfTwo(value) {
  return 2 ** Math.ceil(Math.log2(Math.max(1, value)));
}

function diagramSiteCoordinates(count, left = 76, right = 724) {
  if (count <= 1) return [(left + right) / 2];
  return Array.from({ length: count }, (_, index) => left + (right - left) * index / (count - 1));
}

function diagramSurfaceLevels(count) {
  const pattern = [82, 128, 62, 102, 76, 120, 68, 96];
  return Array.from({ length: count }, (_, index) => pattern[index % pattern.length]);
}

function terrainPath(siteX, surfaceY, left = 24, right = 776) {
  if (!siteX.length) return "";
  let path = `M ${left} ${surfaceY[0]} L ${siteX[0]} ${surfaceY[0]}`;
  for (let index = 0; index < siteX.length - 1; index += 1) {
    const span = siteX[index + 1] - siteX[index];
    path += ` L ${siteX[index] + span * .42} ${surfaceY[index]}`;
    path += ` L ${siteX[index] + span * .58} ${surfaceY[index + 1]}`;
    path += ` L ${siteX[index + 1]} ${surfaceY[index + 1]}`;
  }
  return `${path} L ${right} ${surfaceY[surfaceY.length - 1]}`;
}

function distanceDimensionMarkup(siteX, distances) {
  const subscripts = ["₁", "₂", "₃", "₄", "₅", "₆", "₇"];
  return distances.slice(0, siteX.length - 1).map((distance, index) => {
    const x1 = siteX[index];
    const x2 = siteX[index + 1];
    const label = `d${subscripts[index] || index + 1} = ${format(distance, 1)} m`;
    return `<line class="diagram-dimension" x1="${x1}" y1="24" x2="${x2}" y2="24" marker-start="url(#dimensionStart)" marker-end="url(#dimensionEnd)"/>
      <line class="diagram-extension" x1="${x1}" y1="16" x2="${x1}" y2="34"/><line class="diagram-extension" x1="${x2}" y1="16" x2="${x2}" y2="34"/>
      <text class="diagram-distance-label" x="${(x1 + x2) / 2}" y="15">${label}</text>`;
  }).join("");
}

function diagramDefinitions() {
  return `<defs>
    <marker id="dimensionStart" markerWidth="8" markerHeight="8" refX="1" refY="4" orient="auto"><path d="M 7 1 L 1 4 L 7 7" fill="none" stroke="#111" stroke-width="1.2"/></marker>
    <marker id="dimensionEnd" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M 1 1 L 7 4 L 1 7" fill="none" stroke="#111" stroke-width="1.2"/></marker>
    <pattern id="bedrockHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><rect width="8" height="8" fill="#f7f7f7"/><line x1="0" y1="0" x2="0" y2="8" stroke="#555" stroke-width="1.2"/></pattern>
  </defs>`;
}

function responseSpatialProfile(siteX, surfaceY, distances) {
  const bedrockY = 188;
  const siteMarkup = siteX.map((x, index) => `<g>
    <circle class="diagram-site-point" cx="${x}" cy="${surfaceY[index]}" r="4"/>
    <text class="diagram-site-number" x="${x}" y="${surfaceY[index] - 11}">${index + 1}</text>
    <text class="diagram-site-label" x="${x}" y="${surfaceY[index] + 23}">${t("diagram.responseLabel", { index: index + 1 })}</text>
  </g>`).join("");
  return `<svg class="spatial-profile-svg" viewBox="0 0 800 224" role="img" aria-label="${t("diagram.responseAria")}">
    ${diagramDefinitions()}<rect class="diagram-paper" width="800" height="224" rx="6"/>
    ${distanceDimensionMarkup(siteX, distances)}
    <path class="diagram-ground-line" d="${terrainPath(siteX, surfaceY)}"/>
    ${siteMarkup}
    <rect class="diagram-bedrock" x="24" y="${bedrockY}" width="752" height="13"/>
    <text class="diagram-bedrock-label" x="400" y="216">${t("layer.bedrock")}</text>
  </svg>`;
}

function psdSpatialProfile(siteX, surfaceY, distances) {
  const diagramWidth = 960;
  const diagramLeft = 32;
  const diagramRight = 928;
  const bedrockY = 244;
  const groundPath = terrainPath(siteX, surfaceY, diagramLeft, diagramRight);
  const columns = siteX.map((x, siteIndex) => {
    const left = siteIndex === 0 ? diagramLeft : (siteX[siteIndex - 1] + x) / 2;
    const right = siteIndex === siteX.length - 1 ? diagramRight : (x + siteX[siteIndex + 1]) / 2;
    const layers = (state.psd.sites[siteIndex]?.layers || []).slice(0, -1);
    const weights = layers.map((layer) => Math.max(.01, Number(layer.h) || 1));
    const totalWeight = weights.reduce((sum, value) => sum + value, 0) || 1;
    const surface = surfaceY[siteIndex];
    const available = Math.max(24, bedrockY - surface);
    let currentTop = surface;
    return layers.map((layer, layerIndex) => {
      const bottom = layerIndex === layers.length - 1 ? bedrockY : currentTop + available * weights[layerIndex] / totalWeight;
      const first = layerIndex === 0;
      const top = first ? 0 : currentTop;
      const shape = `<rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}"/>`;
      const layerHeight = bottom - currentTop;
      const naturalLabelY = (currentTop + bottom) / 2 + 4;
      const labelY = layerIndex === layers.length - 1 ? Math.min(naturalLabelY, bedrockY - 25) : naturalLabelY;
      const material = LAYER_VISUALS[layer.material] ? layer.material : "custom";
      const materialLabel = t(`layer.material.${material}`);
      const parameterLabel = `${materialLabel} · h=${format(layer.h, 1)} m · G=${format(layer.G, 1)} MPa`;
      const label = layerHeight >= 24 && right - left >= 105
        ? `<text x="${(left + right) / 2}" y="${labelY}">${escapeHtml(parameterLabel)}</text>`
        : "";
      currentTop = bottom;
      return `<g class="diagram-soil-layer material-${material}" data-material="${material}" clip-path="url(#psdSoilAreaClip)" style="--layer-fill:${LAYER_VISUALS[material].fill}">${shape}${label}</g>`;
    }).join("");
  }).join("");
  const siteMarkup = siteX.map((x, index) => `<g>
    <circle class="diagram-site-point" cx="${x}" cy="${surfaceY[index]}" r="4"/>
    <text class="diagram-site-number" x="${x}" y="${surfaceY[index] - 11}">${index + 1}</text>
    <circle class="diagram-bedrock-point" cx="${x}" cy="${bedrockY}" r="3.5"/>
    <text class="diagram-prime-label" x="${x + 10}" y="${bedrockY - 8}">${index + 1}′</text>
  </g>`).join("");
  return `<svg class="spatial-profile-svg spatial-profile-svg-psd" viewBox="0 0 ${diagramWidth} 286" role="img" aria-label="${t("diagram.psdAria")}">
    ${diagramDefinitions()}<defs><clipPath id="psdSoilAreaClip" clipPathUnits="userSpaceOnUse"><path d="${groundPath} L ${diagramRight} ${bedrockY} L ${diagramLeft} ${bedrockY} Z"/></clipPath></defs>
    <rect class="diagram-paper" width="${diagramWidth}" height="286" rx="6"/>
    ${distanceDimensionMarkup(siteX, distances)}
    ${columns}<path class="diagram-ground-line" d="${groundPath}"/>
    <rect class="diagram-bedrock" x="${diagramLeft}" y="${bedrockY}" width="${diagramRight - diagramLeft}" height="15"/>
    ${siteMarkup}
    <text class="diagram-bedrock-label" x="${diagramWidth / 2}" y="278">${t("layer.bedrock")}</text>
  </svg>`;
}

function drawSpatialProfile() {
  const distances = parseDistances();
  const count = Math.max(1, distances.length + 1);
  const siteX = state.mode === "psd" ? diagramSiteCoordinates(count, 92, 868) : diagramSiteCoordinates(count);
  const surfaceY = diagramSurfaceLevels(count);
  const line = $("#geometryLine");
  if (!line) return;
  line.innerHTML = state.mode === "psd"
    ? psdSpatialProfile(siteX, surfaceY, distances)
    : responseSpatialProfile(siteX, surfaceY, distances);
}

function updateGeometry() {
  updateProjectedGeometry();
  const distances = parseDistances();
  const count = siteCountFromInput();
  drawSpatialProfile();
  $("#siteCount").textContent = count;
  $("#totalDistance").textContent = t($("#geometryMode").value === "tower_coordinates" ? "geometry.totalProjection" : "site.totalLength", { length: format(distances.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0), 1) });
  const common = commonConfig();
  const points = Math.round(common.fs * common.duration) + 1;
  const nfft = Number.isFinite(points) && points > 0 ? nextPowerOfTwo(points) : 0;
  $("#pointEstimate").textContent = Number.isFinite(points) ? format(points, 0) : "—";
  $("#fftEstimate").textContent = nfft ? format(nfft, 0) : "—";
  $("#dfEstimate").textContent = nfft ? `${format(common.fs / nfft, 4)} Hz` : "—";
  $("#metricSites").textContent = count;
  $("#metricPoints").textContent = Number.isFinite(points) ? format(points, 0) : "—";
  $("#metricNfft").textContent = nfft ? `NFFT ${format(nfft, 0)}` : "NFFT —";
  $("#metricBand").textContent = `${format(common.fl, 2)}–${format(common.fu, 2)}`;
  $("#runCaseLabel").textContent = t("site.case", { count, duration: format(common.duration, 1), fs: format(common.fs, 0) });
}

function drawEnvelope(common) {
  const svg = $("#envelopeSvg");
  const width = 520;
  const height = 110;
  const paddingX = 12;
  const plotTop = 34;
  const plotBottom = 96;
  const duration = Math.max(common.duration || 1, 1);
  const samples = 100;
  const points = [];
  for (let index = 0; index <= samples; index += 1) {
    const t = duration * index / samples;
    let value = 0;
    if (t <= common.t1) value = (t / Math.max(common.t1, 1e-6)) ** 2;
    else if (t <= common.t2) value = 1;
    else value = Math.exp(-common.decay * (t - common.t2));
    points.push(`${paddingX + (width - 2 * paddingX) * index / samples},${plotBottom - value * (plotBottom - plotTop)}`);
  }
  const x1 = Math.max(paddingX, Math.min(width - paddingX, paddingX + (width - 2 * paddingX) * common.t1 / duration));
  const x2 = Math.max(paddingX, Math.min(width - paddingX, paddingX + (width - 2 * paddingX) * common.t2 / duration));
  const labelWidth = 88;
  const labelHeight = 22;
  const label1X = Math.max(4, Math.min(width - labelWidth - 4, x1 - labelWidth / 2));
  const label2X = Math.max(4, Math.min(width - labelWidth - 4, x2 - labelWidth / 2));
  svg.innerHTML = `
    <defs><linearGradient id="envFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b8c8f" stop-opacity=".24"/><stop offset="1" stop-color="#0b8c8f" stop-opacity="0"/></linearGradient></defs>
    <path d="M ${paddingX},${plotBottom} L ${points.join(" L ")} L ${width - paddingX},${plotBottom} Z" fill="url(#envFill)"/>
    <polyline points="${points.join(" ")}" fill="none" stroke="#0b8c8f" stroke-width="2" vector-effect="non-scaling-stroke"/>
    <line x1="${x1}" y1="${plotTop}" x2="${x1}" y2="${plotBottom}" stroke="#596b78" stroke-width="1.2" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>
    <line x1="${x2}" y1="${plotTop}" x2="${x2}" y2="${plotBottom}" stroke="#596b78" stroke-width="1.2" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>
    <rect x="${label1X}" y="5" width="${labelWidth}" height="${labelHeight}" rx="4" fill="#fff" stroke="#596b78" stroke-width="1"/>
    <rect x="${label2X}" y="5" width="${labelWidth}" height="${labelHeight}" rx="4" fill="#fff" stroke="#596b78" stroke-width="1"/>
    <text x="${label1X + labelWidth / 2}" y="20" text-anchor="middle" fill="#111" font-size="11" font-weight="700">t₁ = ${format(common.t1, 1)} s</text>
    <text x="${label2X + labelWidth / 2}" y="20" text-anchor="middle" fill="#111" font-size="11" font-weight="700">t₂ = ${format(common.t2, 1)} s</text>`;
}

const responseFieldDefinitions = {
  1: [
    ["Tg", "field.characteristicPeriod", "number", "0.01"], ["Ci", "field.importanceFactor", "number", "0.01"], ["Cs", "field.siteFactor", "number", "0.01"],
    ["PGA", "PGA / g", "number", "0.01"], ["damping", "field.damping", "number", "0.01"],
  ],
  2: [["Tg", "field.characteristicPeriod", "number", "0.01"], ["damping", "field.damping", "number", "0.01"], ["alpha_max", "field.alphaMax", "number", "0.01"]],
  3: [["soil_type", "field.ec8Site", "soil"], ["earthquake_type", "field.earthquakeType", "eq"], ["damping", "field.damping", "number", "0.01"], ["ag", "ag / g", "number", "0.01"]],
  4: [["PGA", "PGA / g", "number", "0.01"], ["rs_type", "field.siteClass", "nz"], ["damping", "field.damping", "number", "0.01"]],
};

function selectMarkup(kind, value) {
  const options = {
    soil: [[1, "A"], [2, "B"], [3, "C"], [4, "D"], [5, "E"]],
    eq: [[1, "Type 1"], [2, "Type 2"]],
    nz: [[1, t("nz.rock")], [2, t("nz.shallow")], [3, t("nz.soft")]],
  }[kind];
  return `<select>${options.map(([item, label]) => `<option value="${item}" ${Number(value) === item ? "selected" : ""}>${label}</option>`).join("")}</select>`;
}

function renderSpectrumField(definition, value, siteIndex, direction = "horizontal", readOnly = false) {
  const [key, label, kind, step] = definition;
  const control = kind === "number"
    ? `<input type="number" step="${step}" value="${value}" ${readOnly ? "readonly" : ""}>`
    : selectMarkup(kind, value);
  const translatedLabel = label.includes(".") ? t(label) : label;
  return `<label class="field" data-spectrum-index="${siteIndex}" data-spectrum-key="${key}" data-spectrum-direction="${direction}"><span>${translatedLabel}</span>${control}</label>`;
}

function ec8Shape(item) {
  const table = {
    1: {1: [1, .15, .4, 2], 2: [1, .05, .25, 1.2]},
    2: {1: [1.2, .15, .5, 2], 2: [1.35, .05, .25, 1.2]},
    3: {1: [1.15, .2, .6, 2], 2: [1.5, .1, .25, 1.2]},
    4: {1: [1.35, .2, .8, 2], 2: [1.8, .1, .3, 1.2]},
    5: {1: [1.4, .15, .5, 2], 2: [1.6, .05, .25, 1.2]},
  };
  return table[item.soil_type || 2][item.earthquake_type || 1];
}

function responseSpectrumCard(item, index, type, direction = "horizontal") {
  let fields = responseFieldDefinitions[type].map(def => renderSpectrumField(def, item[def[0]], index, direction, type === 4 && def[0] === "damping")).join("");
  if (type === 3) {
    const keys = ["S", "TB", "TC", "TD"];
    const shape = ec8Shape(item);
    if (!item.shape_override) keys.forEach((key, i) => { item[key] = shape[i]; });
    fields += `<label class="field field-wide"><span>${t("response.nationalAnnex")}</span><input type="checkbox" data-shape-override="${index}" data-spectrum-direction="${direction}" ${item.shape_override ? "checked" : ""}></label>`;
    fields += keys.map(key => renderSpectrumField([key, key === "S" ? "S" : `${key} / s`, "number", ".01"], item[key], index, direction, !item.shape_override)).join("");
  }
  const name = $("#geometryMode").value === "tower_coordinates" ? state.towerCoordinates[index]?.name : "";
  return `<article class="profile-card response-spectrum-card"><div class="profile-head"><strong>${name ? escapeHtml(name) : t("site.name", {index: index + 1})}</strong><span>${t(direction === "vertical" ? "response.verticalTarget" : "response.horizontalTarget")}</span></div><div class="field-grid">${fields}</div></article>`;
}

function normGuidance(type) {
  if (![1, 2, 3].includes(type)) return "";
  const urls = {
    1: "https://xxgk.mot.gov.cn/2020/jigou/glj/202006/P020241217607601146196.pdf",
    2: "https://gf.cabr-fire.com/article-15665.htm",
    3: "https://eurocodes.jrc.ec.europa.eu/sites/default/files/2022-06/EC8_Seismic_Design_of_Buildings-Worked_examples.pdf",
  };
  const guide = `spectrum-guide.html?code=${type}&lang=${encodeURIComponent(I18n.current())}`;
  return `<div class="spectrum-code-guidance" data-spectrum-code="${type}"><p>${t("response.guideDescription")}</p><a class="secondary-button" href="${guide}" target="_blank" rel="noopener noreferrer">${t("response.codeGuidance")}</a><a class="spectrum-source-link" href="${urls[type]}" target="_blank" rel="noopener noreferrer">${t("response.codeSource")}</a></div>`;
}

function renderResponseFields() {
  syncSiteState();
  const root = $("#methodFields");
  const type = Number(state.response.spectrum_type);
  const labels = {
    1: t("response.bridge"),
    2: t("response.building"),
    3: t("response.ec8"),
    ...(type === 4 ? {4: t("response.nz")} : {}),
  };
  root.innerHTML = `
    <label class="field field-wide"><span>${t("field.spectrumModel")}</span><select id="spectrumType">
      ${Object.entries(labels).map(([value, label]) => `<option value="${value}" ${type === Number(value) ? "selected" : ""}>${label}</option>`).join("")}
    </select></label>
    <div class="method-note">${t(`response.definition${type}`)}</div>
    ${normGuidance(type)}
    <div class="subheading-row"><strong>${t("response.horizontalTarget")}</strong><button class="mini-button" id="copySpectrum" type="button">${t("response.copyFirst")}</button></div>
    ${state.response.spectra.map((item, index) => responseSpectrumCard(item, index, type)).join("")}
    ${selectedComponents().includes("Z") ? `
      <label class="field field-wide"><span>${t("response.verticalTarget")}</span><select id="verticalSpectrumMode">
        <option value="scaled_horizontal" ${state.response.vertical_mode === "scaled_horizontal" ? "selected" : ""}>${t("response.verticalScaled")}</option>
        ${type === 3 ? `<option value="ec8" ${state.response.vertical_mode === "ec8" ? "selected" : ""}>${t("response.verticalEc8")}</option>` : ""}
        <option value="custom" ${state.response.vertical_mode === "custom" ? "selected" : ""}>${t("response.verticalCustom")}</option>
      </select></label>
      ${state.response.vertical_mode === "ec8" ? `<div class="field-grid">${[["vertical_ag_ratio", "avg / ag", .9], ["vertical_TB", "TB,v / s", .05], ["vertical_TC", "TC,v / s", .15], ["vertical_TD", "TD,v / s", 1]].map(([key, label, fallback]) => `<label class="field"><span>${label}</span><input type="number" step=".01" data-response-setting="${key}" value="${state.response[key] ?? fallback}"></label>`).join("")}</div>` : ""}
      ${state.response.vertical_mode === "custom" ? `<label class="field"><span>${t("response.verticalTemplate")}</span><select id="verticalSpectrumType">${Object.entries(labels).map(([value, label]) => `<option value="${value}" ${Number(state.response.vertical_spectrum_type) === Number(value) ? "selected" : ""}>${label}</option>`).join("")}</select></label>${state.response.vertical_spectra.map((item, index) => responseSpectrumCard(item, index, state.response.vertical_spectrum_type || type, "vertical")).join("")}` : ""}
      <small>${t("response.verticalHelp")}</small>` : ""}
    <details class="response-advanced"><summary>${t("response.matchingSettings")}</summary><div class="field-grid">
      ${[["damping", "response.uniformDamping", .01], ["probability", "field.probability", .01], ["iterations", "field.iterations", 1]].map(([key, label, step]) => `<label class="field"><span>${t(label)}</span><input type="number" step="${step}" data-response-setting="${key}" value="${state.response[key]}"></label>`).join("")}
    </div></details>`;
}

const psdFieldDefinitions = {
  1: [["wf", "field.highpassFrequency", "0.01"], ["drf", "field.highpassDamping", "0.01"], ["wg", "field.siteFrequency", "0.01"], ["drg", "field.siteDamping", "0.01"], ["GAMA", "field.whiteNoise", "0.0001"]],
  2: [["Tg", "Tg / s", "0.01"], ["Ci", "Ci", "0.01"], ["Cs", "Cs", "0.01"], ["PGA", "PGA / g", "0.01"], ["damping", "field.damping", "0.01"]],
  3: [["Tg", "Tg / s", "0.01"], ["damping", "field.damping", "0.01"], ["alpha_max", "αmax", "0.01"]],
  4: [["soil_type", "field.ec8Site", "soil"], ["earthquake_type", "field.earthquakeType", "eq"], ["damping", "field.damping", "0.01"], ["ag", "ag / g", "0.01"]],
  5: [["PGA", "PGA / g", "0.01"], ["rs_type", "field.siteClass", "nz"], ["damping", "field.damping", "0.01"]],
};

function renderPsdParameter(definition) {
  const [key, label, kind] = definition;
  const value = state.psd.params[key];
  const control = ["soil", "eq", "nz"].includes(kind)
    ? selectMarkup(kind, value)
    : `<input type="number" step="${kind}" value="${value}">`;
  const translatedLabel = label.includes(".") ? t(label) : label;
  return `<label class="field" data-psd-key="${key}"><span>${translatedLabel}</span>${control}</label>`;
}

function layerRow(layer, siteIndex, layerIndex, layerCount) {
  const base = layerIndex === layerCount - 1;
  const material = base ? "rock" : (layer.material || "custom");
  const materialControl = base
    ? `<span>${t("layer.bedrock")}</span>`
    : `<select data-site="${siteIndex}" data-layer="${layerIndex}" data-layer-material>
        ${LAYER_MATERIALS.map((key) => `<option value="${key}" ${material === key ? "selected" : ""}>${t(`layer.material.${key}`)}</option>`).join("")}
      </select>`;
  const readOnly = base || material !== "custom";
  const cells = ["G", "W", "h", "nu", "damping"].map((key) => `<td><input data-site="${siteIndex}" data-layer="${layerIndex}" data-layer-key="${key}" type="number" step="0.01" value="${layer[key]}" ${readOnly ? "readonly" : ""}></td>`).join("");
  const positionLabel = base ? "" : `<small>${t("layer.soil", { index: layerIndex + 1 })}</small>`;
  return `<tr><td class="layer-name">${positionLabel}${materialControl}</td>${cells}<td><button class="remove-layer" data-remove-layer="${siteIndex}:${layerIndex}" type="button" ${base || layerCount <= 2 ? "disabled" : ""}>×</button></td></tr>`;
}

function renderProfile(site, siteIndex) {
  return `<article class="profile-card">
    <div class="profile-head"><span class="site-index">${siteIndex + 1}</span><strong>${t("site.profile", { index: siteIndex + 1 })}</strong><span>${t("site.lastBedrock", { x: format(positions()[siteIndex] || 0, 1) })}</span><button class="mini-button" data-copy-profile="${siteIndex}" type="button">${t("site.copyFirst")}</button></div>
    <div class="layer-table-wrap"><table class="layer-table"><thead><tr><th>${t("layer.name")}</th><th>G / MPa</th><th>W / kN·m⁻³</th><th>h / m</th><th>ν</th><th>ξ</th><th></th></tr></thead>
    <tbody>${site.layers.map((layer, layerIndex) => layerRow(layer, siteIndex, layerIndex, site.layers.length)).join("")}</tbody></table></div>
    <div class="profile-actions"><button class="mini-button" data-add-layer="${siteIndex}" type="button">${t("layer.add")}</button></div>
  </article>`;
}

function renderPsdFields() {
  syncSiteState();
  const root = $("#methodFields");
  const calibration = updatePsdCalibration();
  const params = calibration.parameters;
  const customKt = state.psd.soil_type === "custom";
  const soilOptions = Object.entries(KT_SOIL_PRESETS).map(([value, preset]) =>
    `<option value="${value}" ${state.psd.soil_type === value ? "selected" : ""}>${t(preset.labelKey)}</option>`
  ).join("");
  root.innerHTML = `
    <div class="subheading-row"><strong>${t("psd.calibrationTitle")}</strong><span class="chart-unit">calculate_gamma.m</span></div>
    <div class="field-grid field-wide gamma-calibration-grid">
      <label class="field"><span>${t("field.psdSoilType")}</span><select data-psd-calibration="soil_type" data-testid="psd-soil-type">${soilOptions}</select></label>
      <label class="field"><span>${t("field.targetPga")}</span><input data-psd-calibration="target_pga" data-testid="psd-target-pga" type="number" min="0.001" max="2" step="0.01" value="${state.psd.target_pga}"></label>
      <label class="field"><span>${t("field.incidentAngle")}</span><input data-psd-setting="incident_angle" type="number" min="0" max="90" step="1" value="${state.psd.incident_angle}"></label>
      <label class="field"><span>${t("field.verticalRatio")}</span><input data-psd-setting="vertical_ratio" type="number" min="0.001" max="10" step="0.01" value="${state.psd.vertical_ratio}"></label>
    </div>
    <div class="subheading-row"><strong>${t("psd.ktParameters")}</strong><span class="chart-unit">Bi et al. peak factor</span></div>
    <div class="field-grid field-wide psd-parameter-grid">
      <label class="field"><span>${t("field.highpassFrequency")}</span><input id="psdWf" data-custom-kt="wf" type="number" min="0.001" max="1000" step="0.01" value="${params.wf}" ${customKt ? "" : "readonly"}></label>
      <label class="field"><span>${t("field.highpassDamping")}</span><input id="psdDrf" data-custom-kt="drf" type="number" min="0.001" max="5" step="0.01" value="${params.drf}" ${customKt ? "" : "readonly"}></label>
      <label class="field"><span>${t("field.siteFrequency")}</span><input id="psdWg" data-custom-kt="wg" type="number" min="0.001" max="1000" step="0.01" value="${params.wg}" ${customKt ? "" : "readonly"}></label>
      <label class="field"><span>${t("field.siteDamping")}</span><input id="psdDrg" data-custom-kt="drg" type="number" min="0.001" max="5" step="0.01" value="${params.drg}" ${customKt ? "" : "readonly"}></label>
      <label class="field field-wide gamma-output"><span>${t("field.whiteNoise")}</span><input id="psdGamma" data-testid="psd-gamma" value="${Number(params.GAMA).toPrecision(10)}" readonly><small id="psdCalibrationSummary">${t("psd.calibrationSummary", { peak: format(calibration.peak_factor, 4), count: format(calibration.effective_peak_count, 2) })}</small></label>
    </div>
    <div class="method-note ok">${t("psd.notePaper")}</div>
    <div class="method-note">${t("psd.componentBasis")}${state.sourceMode === "psd" && state.loadedCommon?.component_ratios && state.loadedCommon.psd_component_scaling !== "physical" ? `<br>${t("psd.legacyScaling")}` : ""}</div>
    <div class="subheading-row"><strong>${t("psd.layerParams")}</strong><span class="chart-unit">G · W · h · ν · ξ</span></div>
    <div class="profile-list">${state.psd.sites.map(renderProfile).join("")}</div>`;
}

function renderMethodFields() {
  $$("[data-response-only]").forEach(item => { item.hidden = state.mode !== "response"; });
  ["X", "Y", "Z"].forEach(axis => {
    const ratio = $("#ratio" + axis);
    ratio.closest("label").hidden = state.mode !== "response" || !selectedComponents().includes(axis);
  });
  if (state.mode === "imported") return;
  $("#methodSectionName").textContent = state.mode === "response" ? t("response.section") : t("psd.section");
  $("#spectrumTitle").dataset.i18n = state.mode === "response" ? "response.section" : "field.psdInput";
  $("#spectrumTitle").textContent = t($("#spectrumTitle").dataset.i18n);
  $("#runMethodLabel").textContent = state.mode === "response" ? t("response.runLabel") : t("psd.runLabel");
  if (state.mode === "response") renderResponseFields();
  else renderPsdFields();
  renderPipeline();
  drawSpatialProfile();
}

function renderPipeline() {
  const responseSteps = [
    ["INPUT", t("pipeline.target"), t("pipeline.siteParams")], ["INVERSION", t("pipeline.initialPsd"), t("pipeline.extreme")], ["CORRELATION", t("pipeline.crossPsd"), t("pipeline.coherenceWave")],
    ["SYNTHESIS", t("pipeline.synthesis"), t("pipeline.cholesky")], ["UPDATE", t("pipeline.iteration"), t("pipeline.tolerance")],
  ];
  const psdSteps = [
    ["INPUT", t("pipeline.bedrockPsd"), t("pipeline.ktInverse")], ["SITE", t("pipeline.transfer"), t("pipeline.shPsv")], ["CORRELATION", t("pipeline.crossPsd"), t("pipeline.spatialCoherence")],
    ["SYNTHESIS", t("pipeline.fourComponents"), t("pipeline.randomPhase")], ["OUTPUT", t("pipeline.integration"), t("pipeline.historyPsd")],
  ];
  const steps = state.mode === "response" ? responseSteps : psdSteps;
  $("#pipelineTitle").textContent = state.mode === "response" ? t("pipeline.responseTitle") : t("pipeline.psdTitle");
  $("#pipeline").innerHTML = steps.map((step, index) => `${index ? '<span class="pipeline-arrow"></span>' : ""}<div class="pipeline-step"><b>${step[0]}</b><strong>${step[1]}</strong><small>${step[2]}</small></div>`).join("");
}

function showValidation(message = "") {
  const box = $("#validationBox");
  box.hidden = !message;
  $("#validationMessage").textContent = message;
}

function showToast(message, error = false) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", error);
  toast.classList.add("show");
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toast.classList.remove("show"), 3200);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(I18n.translateServerMessage(payload.error || t("error.http", { status: response.status })));
  return payload;
}

async function importRealRecords() {
  const projectId = state.projectId;
  const input = $("#recordFiles");
  const files = Array.from(input?.files || []);
  if (!files.length || files.length > 3) {
    showToast(t("error.recordCount"), true);
    return;
  }
  const button = $("#importRecords");
  const options = {dt: number($("#recordDt").value), unit: $("#recordUnit").value,
    scale: number($("#recordScale").value), baseline_correction: $("#recordBaseline").value === "1",
    damping: number($("#recordDamping").value)};
  button.disabled = true;
  try {
    const payload = {
      ...options,
      files: await Promise.all(files.map(async (file) => ({name: file.name, text: await file.text()}))),
    };
    const result = await api("/api/earthquake/import", {method: "POST", body: JSON.stringify(payload)});
    if (window.parent === window || !document.documentElement.classList.contains("embedded")) {
      await loadPersistedResult(result.job_id);
    }
    showToast(t("toast.recordsImported", {count: files.length}));
    if (document.documentElement.classList.contains("embedded") && window.parent !== window) {
      window.parent.postMessage({type: "tls-seismic-job", job: {id: result.job_id, status: "completed", projectId}}, window.location.origin);
    }
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
}

function updateRecordFileSelection() {
  const files = Array.from($("#recordFiles")?.files || []);
  const target = $("#recordFilesName");
  if (!target) return;
  target.textContent = files.length ? files.map((file) => file.name).join(", ")
    : state.sourceMode === "imported" && state.recordImport?.file_names?.length
      ? t("source.savedFiles", {names: state.recordImport.file_names.join(", ")}) : t("state.noFilesSelected");
}

function renderSourceSummary() {
  const root = $("#savedHistorySource");
  if (!root) return;
  root.hidden = !state.sourceMode;
  root.textContent = t("source.loaded", {source: t(state.sourceMode === "imported" ? "source.imported" : state.sourceMode === "psd" ? "source.psd" : "source.response")});
  const mismatch = Boolean(state.sourceMode && state.sourceMode !== state.mode);
  $("#methodResultEmpty").hidden = !mismatch;
  $("#methodResultEmpty").textContent = t("result.otherMethod", {method: t("method." + state.mode)});
  $("#jobBanner").hidden = mismatch;
  $("#resultContent").hidden = !state.result || state.result.mode !== state.mode;
}

async function refreshPreview() {
  window.clearTimeout(state.previewTimer);
  if (state.mode === "imported") { showValidation(""); return; }
  const requestState = state;
  const requestMode = state.mode;
  updateGeometry();
  try {
    const config = collectConfig(true);
    config.mode = state.mode;
    const preview = await api("/api/earthquake/preview", { method: "POST", body: JSON.stringify(config) });
    if (state !== requestState || state.mode !== requestMode) return;
    state.preview = preview;
    showValidation("");
    renderPreview(preview);
  } catch (error) {
    if (state !== requestState || state.mode !== requestMode) return;
    showValidation(error.message);
    renderDiagnostics([error.message], true);
  }
}

function schedulePreview() {
  updateGeometry();
  window.clearTimeout(state.previewTimer);
  state.previewTimer = window.setTimeout(refreshPreview, 380);
}

function renderPreview(preview) {
  $("#metricSites").textContent = preview.site_count;
  $("#metricPoints").textContent = format(preview.nt, 0);
  $("#metricNfft").textContent = `NFFT ${format(preview.nfft, 0)}`;
  $("#spectrumUnit").textContent = preview.spectrum_unit === "PSD 输入单位" ? t("chart.psdInputUnit") : preview.spectrum_unit;
  const spectrumEmpty = $("#spectrumEmpty");
  if (preview.spectra.length) {
    spectrumEmpty.hidden = true;
    const spectra = preview.spectra.map((series, index) => ({ ...series, name: `${series.axis || "X"} · ${t("site.name", { index: (series.site_index ?? index) + 1 })}` }));
    drawChart($("#spectrumChart"), preview.frequencies, spectra, { xLabel: t("chart.frequency"), yLabel: t("chart.spectralAcceleration"), zeroFloor: false });
    renderLegend($("#spectrumLegend"), spectra);
    $("#spectrumTitle").textContent = t("response.section");
  } else {
    spectrumEmpty.hidden = false;
    clearCanvas($("#spectrumChart"));
    $("#spectrumLegend").innerHTML = "";
    $("#spectrumTitle").textContent = t("field.psdInput");
  }
  const coherence = preview.coherence.map((series, index) => ({ ...series, name: t("site.pair", { index: index + 2 }) }));
  drawChart($("#coherenceChart"), preview.coherence_frequencies || preview.frequencies, coherence, { xLabel: t("chart.frequency"), yLabel: t("chart.coherenceCoefficient"), xMin: 0, yMin: 0, yMax: 1 });
  renderLegend($("#coherenceLegend"), coherence);
  const diagnostics = (preview.warning_codes || []).map((code) => t(`diagnostic.${code}`));
  renderDiagnostics(diagnostics.length ? diagnostics : (preview.warnings || []).map(I18n.translateServerMessage));
}

function renderDiagnostics(messages, error = false) {
  const root = $("#diagnosticList");
  if (!root) return;
  root.innerHTML = messages.map((message, index) => `<li class="${!error && index < 2 ? "ok" : ""}">${escapeHtml(message)}</li>`).join("");
}

function escapeHtml(value) {
  const div = document.createElement("div");
  div.textContent = String(value);
  return div.innerHTML;
}

function clearCanvas(canvas) {
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
}

function pngTimestamp() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "_",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
}

function safePngToken(value, fallback = "earthquake") {
  const token = String(value || fallback).trim().replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "");
  return token || fallback;
}

function triggerPngDownload(blob, filename) {
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(filename);
}

function chartCanvasPng(canvas, exportName) {
  if (!canvas || !canvas.width || !canvas.height) return showToast(t("series.noData"), true);
  canvas = publicationChartCanvas(canvas);
  const maxDimension = Math.max(canvas.width, canvas.height, 1);
  const scale = Math.min(1, 4096 / maxDimension);
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.round(canvas.width * scale));
  output.height = Math.max(1, Math.round(canvas.height * scale));
  const context = output.getContext("2d");
  context.fillStyle = cssColor("--panel", "#ffffff");
  context.fillRect(0, 0, output.width, output.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, 0, 0, output.width, output.height);
  const jobToken = safePngToken(state.jobId || state.result_selection_job_id || "preview");
  const filename = `${jobToken}_${safePngToken(exportName)}_${pngTimestamp()}.png`;
  output.toBlob((blob) => triggerPngDownload(blob, filename), "image/png");
}

function chartGridPng(root, exportName) {
  const canvases = Array.from(root?.querySelectorAll("canvas") || []).filter((canvas) => canvas.width && canvas.height).map(publicationChartCanvas);
  if (!canvases.length) return showToast(t("series.noData"), true);
  const gap = 24;
  const sourceWidth = Math.max(...canvases.map((canvas) => canvas.width));
  const sourceHeight = canvases.reduce((sum, canvas) => sum + canvas.height, 0) + gap * (canvases.length - 1);
  const scale = Math.min(1, 8192 / Math.max(sourceWidth, sourceHeight, 1));
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.round(sourceWidth * scale));
  output.height = Math.max(1, Math.round(sourceHeight * scale));
  const context = output.getContext("2d");
  context.fillStyle = cssColor("--panel", "#ffffff");
  context.fillRect(0, 0, output.width, output.height);
  let y = 0;
  canvases.forEach((canvas) => {
    context.drawImage(canvas, 0, Math.round(y * scale), Math.round(canvas.width * scale), Math.round(canvas.height * scale));
    y += canvas.height + gap;
  });
  const jobToken = safePngToken(state.jobId || state.result_selection_job_id || "result");
  const filename = `${jobToken}_${safePngToken(exportName)}_${pngTimestamp()}.png`;
  output.toBlob((blob) => triggerPngDownload(blob, filename), "image/png");
}

function publicationChartCanvas(source) {
  const spec = source._tlsChart;
  if (!spec) return source;
  const plot = document.createElement("canvas");
  const renderHeight = spec.options.publicationAspectRatio ? Math.round(960 / spec.options.publicationAspectRatio) : 360;
  drawChart(plot, spec.xValues, spec.inputSeries, {...spec.options, renderWidth: 960, renderHeight, pixelRatio: 3});
  const output = document.createElement("canvas");
  output.width = plot.width;
  output.height = plot.height + 168;
  const context = output.getContext("2d");
  context.fillStyle = cssColor("--panel", "#ffffff");
  context.fillRect(0, 0, output.width, output.height);
  context.fillStyle = cssColor("--ink", "#18243a");
  context.font = "bold 42px Segoe UI";
  context.fillText(source.dataset.exportTitle || source.closest(".chart-card")?.querySelector("h3")?.textContent || "", 150, 54);
  let x = 150;
  context.font = "32px Segoe UI";
  spec.inputSeries.forEach((item, index) => {
    context.strokeStyle = item.color || COLORS[index % COLORS.length];
    context.lineWidth = 7;
    context.setLineDash((item.dash || []).map(value => value * 3));
    context.beginPath(); context.moveTo(x, 110); context.lineTo(x + 70, 110); context.stroke();
    context.setLineDash([]);
    context.fillStyle = cssColor("--ink", "#18243a");
    const label = item.name || t("series.default", {index: index + 1});
    context.fillText(label, x + 85, 121);
    x += 130 + context.measureText(label).width;
  });
  context.drawImage(plot, 0, 168);
  return output;
}

function normalizeRows(values) {
  if (!Array.isArray(values)) return [];
  if (!values.length) return [];
  if (!Array.isArray(values[0])) return [values];
  return values;
}

function drawChart(canvas, xValues, inputSeries, options = {}) {
  canvas._tlsChart = {xValues, inputSeries, options};
  const rect = options.renderWidth ? {width: options.renderWidth, height: options.renderHeight} : canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;
  const dpr = options.pixelRatio || Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  const width = rect.width;
  const height = rect.height;
  const pad = { left: 50, right: 14, top: 15, bottom: 35 };
  const series = inputSeries.map((item, index) => ({
    name: item.name || t("series.default", { index: index + 1 }),
    values: Array.from(item.values || []),
    color: item.color || COLORS[index % COLORS.length],
    dash: item.dash || [],
  })).filter((item) => item.values.length);
  const x = Array.from(xValues || []);
  const finiteX = x.filter(Number.isFinite);
  const finiteY = series.flatMap((item) => item.values.filter(Number.isFinite));
  if (!finiteX.length || !finiteY.length) {
    ctx.fillStyle = cssColor("--chart-muted", "#687888");
    ctx.font = "10px Segoe UI";
    ctx.textAlign = "center";
    ctx.fillText(t("series.noData"), width / 2, height / 2);
    return;
  }
  let xMin = options.xMin ?? Math.min(...finiteX);
  let xMax = options.xMax ?? Math.max(...finiteX);
  let yMin = options.yMin ?? Math.min(...finiteY);
  let yMax = options.yMax ?? Math.max(...finiteY);
  if (options.zeroFloor !== false && options.yMin === undefined) yMin = Math.min(0, yMin);
  if (xMax === xMin) xMax = xMin + 1;
  if (yMax === yMin) yMax = yMin + 1;
  const yMargin = options.yMax === undefined ? (yMax - yMin) * 0.08 : 0;
  yMax += yMargin;
  if (yMin < 0 && options.yMin === undefined) yMin -= yMargin;
  const px = (value) => pad.left + (value - xMin) / (xMax - xMin) * (width - pad.left - pad.right);
  const py = (value) => pad.top + (yMax - value) / (yMax - yMin) * (height - pad.top - pad.bottom);
  ctx.clearRect(0, 0, width, height);
  ctx.lineWidth = 1;
  ctx.font = `${options.fontSize || 8}px Segoe UI`;
  ctx.fillStyle = cssColor("--chart-muted", "#687888");
  ctx.strokeStyle = cssColor("--chart-grid", "#dce4ea");
  for (let index = 0; index <= 5; index += 1) {
    const y = pad.top + (height - pad.top - pad.bottom) * index / 5;
    const value = yMax - (yMax - yMin) * index / 5;
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(width - pad.right, y); ctx.stroke();
    ctx.textAlign = "right"; ctx.textBaseline = "middle"; ctx.fillText(formatAxis(value), pad.left - 6, y);
  }
  for (let index = 0; index <= 5; index += 1) {
    const chartX = pad.left + (width - pad.left - pad.right) * index / 5;
    const value = xMin + (xMax - xMin) * index / 5;
    ctx.beginPath(); ctx.moveTo(chartX, pad.top); ctx.lineTo(chartX, height - pad.bottom); ctx.stroke();
    ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.fillText(formatAxis(value), chartX, height - pad.bottom + 6);
  }
  ctx.strokeStyle = cssColor("--chart-axis", "#8798a5");
  ctx.beginPath(); ctx.moveTo(pad.left, pad.top); ctx.lineTo(pad.left, height - pad.bottom); ctx.lineTo(width - pad.right, height - pad.bottom); ctx.stroke();
  ctx.fillStyle = cssColor("--chart-text", "#4e6070"); ctx.font = `${options.fontSize || 8}px Segoe UI`; ctx.textAlign = "center";
  ctx.fillText(options.xLabel || "", pad.left + (width - pad.left - pad.right) / 2, height - 8);
  ctx.save(); ctx.translate(11, pad.top + (height - pad.top - pad.bottom) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(options.yLabel || "", 0, 0); ctx.restore();
  series.forEach((item) => {
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 1.45;
    ctx.setLineDash(item.dash);
    ctx.beginPath();
    let drawing = false;
    const length = Math.min(x.length, item.values.length);
    for (let index = 0; index < length; index += 1) {
      const xv = x[index];
      const yv = item.values[index];
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) { drawing = false; continue; }
      if (!drawing) { ctx.moveTo(px(xv), py(yv)); drawing = true; }
      else ctx.lineTo(px(xv), py(yv));
    }
    ctx.stroke();
  });
  ctx.setLineDash([]);
}

function formatAxis(value) {
  const abs = Math.abs(value);
  if (abs && (abs >= 10000 || abs < 0.001)) return value.toExponential(1);
  return format(value, abs >= 100 ? 0 : abs >= 10 ? 1 : 2);
}

function renderLegend(root, series) {
  root.innerHTML = series.map((item, index) => {
    const color = item.color || COLORS[index % COLORS.length];
    return `<span class="legend-item"><i class="legend-swatch ${item.dash?.length ? "dashed" : ""}" style="--legend-color:${color}"></i>${escapeHtml(item.name)}</span>`;
  }).join("");
}

function switchMode(mode, requestPreview = true) {
  state.mode = ["response", "psd", "imported"].includes(mode) ? mode : "response";
  document.documentElement.dataset.mode = state.mode;
  const imported = state.mode === "imported";
  $("#parameterForm").hidden = imported;
  $(".run-dock").hidden = imported;
  $("#recordSection").hidden = !imported;
  $("#recordPreview").hidden = !imported;
  $$("[data-simulation-preview]").forEach((item) => { item.hidden = imported; });
  $$(".method-button").forEach((button) => {
    const active = button.dataset.mode === state.mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  updateWaveVelocityControlVisibility();
  renderMethodFields();
  renderSourceSummary();
  if (state.result) renderResult(state.result);
  if (requestPreview) schedulePreview();
}

function switchAnalysis(tabName) {
  $$(".analysis-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.analysisTab === tabName));
  $$("[data-analysis-content]").forEach((content) => content.classList.toggle("active", content.dataset.analysisContent === tabName));
  window.setTimeout(redrawCharts, 20);
}

function notifyEmbeddedJob(job) {
  if (!document.documentElement.classList.contains("embedded") || window.parent === window) return;
  window.parent.postMessage({
    type: "tls-seismic-job",
    projectId: job?.projectId || state.generationProjectId || state.projectId,
    jobId: job?.id || state.jobId || "",
    status: job?.status || "unknown",
    message: job?.message || "",
    outputDirectory: state.result?.output_directory || "",
  }, window.location.origin);
}

async function runCase() {
  const requestState = state;
  const projectId = state.projectId;
  $("#runButton").disabled = true;
  try {
    const config = collectConfig(true);
    config.mode = state.mode;
    state.sourceMode = state.mode;
    await api("/api/earthquake/preview", { method: "POST", body: JSON.stringify(config) });
    const job = await api("/api/earthquake/jobs", { method: "POST", body: JSON.stringify(config) });
    if (state !== requestState) {
      notifyEmbeddedJob({...job, projectId});
      return;
    }
    state.generationProjectId = projectId;
    state.jobId = job.id;
    state.result = null;
    state.result_selection_job_id = null;
    state.lastJob = job;
    showValidation("");
    switchAnalysis("result");
    renderJob(job);
    $("#resultContent").hidden = true;
    $("#resultTabBadge").hidden = false;
    $("#jobLogLink").href = `/api/earthquake/jobs/${job.id}/log`;
    $("#jobLogLink").hidden = false;
    notifyEmbeddedJob(job);
    pollJob();
  } catch (error) {
    if (state !== requestState) return;
    showValidation(error.message);
    showToast(error.message, true);
    $("#runButton").disabled = false;
  }
}

async function pollJob() {
  const pollState = state;
  const jobId = state.jobId;
  window.clearTimeout(state.pollTimer);
  if (!state.jobId) return;
  try {
    const job = await api(`/api/earthquake/jobs/${jobId}`);
    if (state !== pollState || state.jobId !== jobId) return;
    renderJob(job);
    if (job.status === "completed") {
      const result = await api(`/api/earthquake/jobs/${jobId}/result`);
      if (state !== pollState || state.jobId !== jobId) return;
      state.result = result;
      renderResult(state.result);
      $("#runButton").disabled = false;
      showToast(t("job.completeToast"));
      notifyEmbeddedJob(job);
      return;
    }
    if (job.status === "failed") {
      $("#runButton").disabled = false;
      showToast(job.message ? I18n.translateServerMessage(job.message) : t("job.matlabFailed"), true);
      notifyEmbeddedJob(job);
      return;
    }
    state.pollTimer = window.setTimeout(pollJob, 1200);
  } catch (error) {
    if (state !== pollState || state.jobId !== jobId) return;
    renderJob({ status: "failed", message: error.message });
    $("#runButton").disabled = false;
    notifyEmbeddedJob({ status: "failed", message: error.message });
  }
}

function renderJob(job) {
  state.lastJob = job;
  const banner = $("#jobBanner");
  const status = job.status || "idle";
  banner.className = `job-banner ${["queued", "running"].includes(status) ? "running" : status}`;
  const labels = {
    queued: t("job.queued"),
    running: t("job.running"),
    completed: t("job.completed"),
    failed: t("job.failed"),
    unknown: t("job.unknown"),
  };
  $("#jobStatusTitle").textContent = labels[status] || t("job.status");
  $("#jobStatusMessage").textContent = status === "running" ? t("job.runningMessage") : (job.message ? I18n.translateServerMessage(job.message) : "");
}

function componentName(index) {
  return [t("component.base"), t("component.sh"), t("component.psvh"), t("component.psvv")][index] || t("series.default", { index: index + 1 });
}

function localizedFileLabel(file) {
  const name = String(file.url || "");
  const siteHistoryMatch = name.match(/^EQ_S(\d+)_(response|base_rock|surface_SH|surface_PSV_horizontal|surface_PSV_vertical)_(acceleration|displacement)\.csv$/i);
  if (siteHistoryMatch) {
    const site = t("site.name", { index: Number(siteHistoryMatch[1]) });
    const componentKey = siteHistoryMatch[2].toLowerCase();
    const componentIndex = {
      base_rock: 0,
      surface_sh: 1,
      surface_psv_horizontal: 2,
      surface_psv_vertical: 3,
    }[componentKey];
    const component = componentKey === "response" ? t("result.horizontalAcceleration") : componentName(componentIndex);
    const quantity = siteHistoryMatch[3].toLowerCase() === "acceleration" ? t("file.acceleration") : t("file.displacement");
    return `${site} · ${component} · ${quantity}`;
  }
  const componentMatch = name.match(/_(base_rock|surface_SH|surface_PSV_horizontal|surface_PSV_vertical)\./);
  const componentMap = { base_rock: 0, surface_SH: 1, surface_PSV_horizontal: 2, surface_PSV_vertical: 3 };
  const component = componentMatch ? componentName(componentMap[componentMatch[1]]) : "";
  if (name.startsWith("acceleration_")) return `${component} · ${t("file.acceleration")}`;
  if (name.startsWith("displacement_")) return `${component} · ${t("file.displacement")}`;
  if (name.startsWith("theoretical_psd_")) return `${component} · ${t("file.theoreticalPsd")}`;
  if (name.startsWith("simulated_psd_")) return `${component} · ${t("file.simulatedPsd")}`;
  if (name === "acceleration.csv") return t("file.acceleration");
  if (name === "displacement.csv") return t("file.displacement");
  if (name === "response_spectra.csv") return t("file.spectrum");
  if (name === "gamma_calibration.json") return t("file.gammaCalibration");
  if (name === "coherence.csv") return t("file.coherence");
  if (name === "quality_summary.json") return t("file.quality");
  if (name === "complete_results.mat") return t("file.mat");
  if (name === "config.json") return t("file.config");
  if (name === "matlab.log" || name === "python.log") return t("file.log");
  return I18n.translateServerMessage(file.label || name);
}

function selectedIndices(flags, count) {
  return Array.from({ length: count }, (_, index) => index).filter((index) => flags[index] !== false);
}

function ensureResultSelections(result) {
  if (state.result_selection_job_id === state.jobId
      && state.result_site_selection.length === result.site_count
      && state.result_coherence_selection.length === Math.max(0, result.site_count - 1)) return;
  state.result_site_selection = Array.from({ length: result.site_count }, () => true);
  state.result_coherence_selection = Array.from({ length: Math.max(0, result.site_count - 1) }, () => true);
  state.result_selection_job_id = state.jobId;
}

function resultSpectrumPanels(result, componentIndex, siteIndices) {
  const modelColor = cssColor("--plot-model", "#d83b3b");
  const simulatedColor = cssColor("--plot-simulated", "#2563eb");
  if (result.mode === "response" || result.mode === "imported") {
    const component = result.plot.components?.[componentIndex];
    const targetRows = normalizeRows(component?.target_spectrum || result.plot.target_spectrum);
    const simulatedRows = normalizeRows(component?.simulated_spectrum || result.plot.simulated_spectrum);
    return siteIndices.map((siteIndex) => ({
      title: t("site.name", { index: siteIndex + 1 }),
      x: component?.frequency || result.plot.spectrum_frequency,
      xMin: 0,
      xMax: 25,
      yLabel: t("chart.spectralAcceleration"),
      series: [
        ...(targetRows[siteIndex]?.length ? [{ name: t("series.theoretical"), values: targetRows[siteIndex], color: modelColor, dash: [7, 4] }] : []),
        { name: t(result.mode === "imported" ? "series.measured" : "series.simulatedOnly"), values: simulatedRows[siteIndex] || [], color: simulatedColor },
      ],
    }));
  }
  const component = result.plot.components[componentIndex] || result.plot.components[0];
  const theoreticalRows = normalizeRows(component?.psd);
  const simulatedRows = normalizeRows(component?.simulated_psd);
  return siteIndices.map((siteIndex) => ({
    title: t("site.name", { index: siteIndex + 1 }),
    x: component?.frequency || [],
    xMin: 0,
    xMax: 25,
    yLabel: t("chart.psdRad"),
    series: [
      ...(theoreticalRows[siteIndex]?.length ? [{ name: t("series.theoretical"), values: theoreticalRows[siteIndex], color: modelColor, dash: [7, 4] }] : []),
      { name: t(result.mode === "imported" ? "series.measured" : "series.simulatedOnly"), values: simulatedRows[siteIndex] || [], color: simulatedColor },
    ],
  }));
}

function resultCoherencePanels(result, pairIndices, componentIndex = 0) {
  const component = result.plot.components?.[componentIndex];
  const modelRows = normalizeRows(component?.coherence_model || result.plot.coherence_model);
  const simulatedRows = normalizeRows(component?.coherence_simulated || result.plot.coherence_simulated);
  const modelColor = cssColor("--plot-model", "#d83b3b");
  const simulatedColor = cssColor("--plot-simulated", "#2563eb");
  return pairIndices.map((pairIndex) => ({
    title: t("site.pair", { index: pairIndex + 2 }),
    x: component?.coherence_frequency || result.plot.coherence_frequency,
    xMin: 0,
    xMax: 25,
    yLabel: t("chart.coherenceCoefficient"),
    yMin: 0,
    yMax: 1,
    publicationAspectRatio: 1.65,
    fontSize: 10,
    series: [
      ...(modelRows[pairIndex]?.length ? [{ name: t("series.theoretical"), values: modelRows[pairIndex], color: modelColor, dash: [7, 4] }] : []),
      { name: t(result.mode === "imported" ? "series.measured" : "series.simulatedOnly"), values: simulatedRows[pairIndex] || [], color: simulatedColor },
    ],
  }));
}

function renderScientificPanels(root, panels) {
  if (!panels.length) {
    root.innerHTML = `<div class="scientific-empty">${t("series.noSelection")}</div>`;
    return;
  }
  root.innerHTML = panels.map((panel, index) => `<article class="scientific-panel">
    <h4>${escapeHtml(panel.title)}</h4>
    <div class="scientific-canvas-wrap"><canvas data-scientific-panel="${index}"></canvas></div>
    <div class="chart-legend scientific-panel-legend" data-scientific-legend="${index}"></div>
  </article>`).join("");
  panels.forEach((panel, index) => {
    const canvas = root.querySelector(`canvas[data-scientific-panel="${index}"]`);
    canvas.dataset.exportTitle = panel.title;
    const legend = root.querySelector(`[data-scientific-legend="${index}"]`);
    drawChart(canvas, panel.x, panel.series, {
      xLabel: t("chart.frequency"),
      yLabel: panel.yLabel,
      xMin: panel.xMin,
      xMax: panel.xMax,
      yMin: panel.yMin,
      yMax: panel.yMax,
      publicationAspectRatio: panel.publicationAspectRatio,
      fontSize: panel.fontSize,
      zeroFloor: panel.yMin === undefined,
    });
    renderLegend(legend, panel.series);
  });
}

function renderResultSelectors(result) {
  const siteRoot = $("#resultSiteSelector");
  const coherenceRoot = $("#resultCoherenceSelector");
  siteRoot.innerHTML = state.result_site_selection.map((checked, index) => `<label class="result-choice"><input type="checkbox" data-result-site="${index}" ${checked ? "checked" : ""}><span>${t("site.name", { index: index + 1 })}</span></label>`).join("");
  coherenceRoot.innerHTML = state.result_coherence_selection.map((checked, index) => `<label class="result-choice"><input type="checkbox" data-result-coherence="${index}" ${checked ? "checked" : ""}><span>${t("site.pair", { index: index + 2 })}</span></label>`).join("");
  $("#resultCoherenceControl").hidden = result.site_count < 2;
}

function renderResult(result) {
  if (result.mode !== state.mode) { renderSourceSummary(); return; }
  $("#resultContent").hidden = false;
  ensureResultSelections(result);
  const gamma = result.mode === "psd" ? result.gamma_calibration : null;
  const gammaMetric = gamma ? `<article class="metric-card"><span>${t("result.gamma")}</span><strong>${format(gamma.parameters.GAMA, 6)}</strong><small>${escapeHtml(gamma.soil_label)} · PGA ${format(gamma.target_pga_g, 3)}g · ${format(gamma.duration_s, 2)}s</small></article>` : "";
  $("#resultMetrics").innerHTML = `
    <article class="metric-card"><span>${t("result.sitesPoints")}</span><strong>${result.site_count}</strong><small>${t("result.points", { count: format(result.point_count, 0) })}</small></article>
    <article class="metric-card"><span>${t("metric.fftPoints")}</span><strong>${format(result.nfft, 0)}</strong><small></small></article>
    <article class="metric-card"><span>${t("result.elapsed")}</span><strong>${format(result.elapsed_seconds, 1)} s</strong><small></small></article>
    ${gammaMetric}`;
  $("#resultMetrics").innerHTML += (result.component_peaks || []).map(component => `<article class="metric-card"><span>${component.name} · ${t("result.componentPga")}</span><strong>${format(Math.max(...component.pga_g), 4)}</strong><small>${component.pga_g.map((value, index) => `${t("site.name", {index: index + 1})}: ${format(value, 4)}`).join(" · ")}</small></article>`).join("");
  const componentSelect = $("#resultComponent");
  const comparison = $("#resultSpectrumGrid").closest(".chart-card").querySelector(".chart-unit");
  if (comparison) {
    comparison.dataset.i18n = result.mode === "imported" ? "series.measured" : "chart.targetSimulated";
    comparison.textContent = t(comparison.dataset.i18n);
  }
  if (result.plot.components?.length) {
    componentSelect.innerHTML = result.plot.components.map((component, index) => `<option value="${index}">${escapeHtml(/^[XYZ]$/.test(component.name) ? component.name : componentName(index))}</option>`).join("");
    componentSelect.disabled = result.plot.components.length < 2;
  } else if (result.mode === "response") {
    componentSelect.innerHTML = `<option value="response">${t("result.horizontalAcceleration")}</option>`;
    componentSelect.disabled = true;
  } else {
    componentSelect.innerHTML = result.plot.components.map((component, index) => `<option value="${index}">${escapeHtml(componentName(index))}</option>`).join("");
      componentSelect.disabled = false;
  }
  renderResultSelectors(result);
  renderSelectedResult();
  const base = `/earthquake-outputs/${state.jobId}/`;
  $("#downloadList").innerHTML = (result.files || []).map((file) => `<a class="download-item" href="${escapeHtml(file.download_url || `${base}${encodeURIComponent(file.url)}`)}" target="_blank"><b class="file-kind">${escapeHtml(String(file.kind || "").toUpperCase())}</b><span>${escapeHtml(localizedFileLabel(file))}</span><i>↗</i></a>`).join("");
}

function renderSelectedResult() {
  const result = state.result;
  if (!result || result.mode !== state.mode) return;
  const siteNames = Array.from({ length: result.site_count }, (_, index) => t("site.name", { index: index + 1 }));
  const siteIndices = selectedIndices(state.result_site_selection, result.site_count);
  const coherenceIndices = selectedIndices(state.result_coherence_selection, Math.max(0, result.site_count - 1));
  const componentIndex = result.plot.components?.length ? Number($("#resultComponent").value || 0) : 0;
  if (result.mode === "response") {
    const rows = normalizeRows(result.plot.components?.[componentIndex]?.acceleration || result.plot.acceleration);
    const timeSeries = siteIndices.map((index) => ({ name: siteNames[index], values: rows[index] || [] }));
    drawChart($("#resultTimeChart"), result.plot.time, timeSeries, { xLabel: t("chart.time"), yLabel: t("chart.acceleration"), zeroFloor: false });
    renderLegend($("#resultTimeLegend"), timeSeries);
    $("#resultTimeTitle").textContent = t("result.horizontalHistory");
    $("#resultSpectrumTitle").textContent = t("result.targetSimSpectrum");
  } else {
    const component = result.plot.components[componentIndex];
    const rows = normalizeRows(component.acceleration);
    const timeSeries = siteIndices.map((index) => ({ name: siteNames[index], values: rows[index] || [] }));
    drawChart($("#resultTimeChart"), result.plot.time, timeSeries, { xLabel: t("chart.time"), yLabel: t("chart.acceleration"), zeroFloor: false });
    renderLegend($("#resultTimeLegend"), timeSeries);
    const name = /^[XYZ]$/.test(component.name) ? component.name : componentName(componentIndex);
    $("#resultTimeTitle").textContent = t("result.componentHistory", { name });
    $("#resultSpectrumTitle").textContent = t(result.mode === "imported" ? "result.measuredResponse" : "result.theoreticalSimulatedPsd", { name, damping: format((result.config?.record_import?.damping ?? result.response_damping ?? 0.05) * 100, 1) });
  }
  renderScientificPanels($("#resultSpectrumGrid"), resultSpectrumPanels(result, componentIndex, siteIndices));
  $("#resultCoherenceCard").hidden = result.mode === "imported" || result.site_count < 2;
  renderScientificPanels($("#resultCoherenceGrid"), resultCoherencePanels(result, coherenceIndices, componentIndex));
  const component = result.plot.components?.[componentIndex];
  const frequencyPanels = (key, label) => component?.[key]?.length ? siteIndices.map((siteIndex) => ({
    title: siteNames[siteIndex], x: component.frequency, xMin: 0, xMax: Math.min(25, component.frequency.at(-1)), yLabel: label,
    series: [{name: t(result.mode === "imported" ? "series.measured" : "series.simulatedOnly"), values: component[key][siteIndex] || []}],
  })) : [];
  $("#resultFourierCard").hidden = !component?.fourier_amplitude?.length;
  renderScientificPanels($("#resultFourierGrid"), frequencyPanels("fourier_amplitude", t("chart.fourierAmplitude")));
  $("#resultPsdCard").hidden = result.mode !== "response" || !component?.simulated_psd?.length;
  renderScientificPanels($("#resultPsdGrid"), frequencyPanels("simulated_psd", t("chart.psdRad")));
}

function focusPersistedResultFile(filePath, result) {
  const name = String(filePath || "").split(/[\\/]/).pop() || "";
  const siteMatch = name.match(/EQ_S(\d+)/i);
  if (siteMatch) {
    const siteIndex = Math.max(0, Math.min(result.site_count - 1, Number(siteMatch[1]) - 1));
    state.result_site_selection = Array.from({length: result.site_count}, (_value, index) => index === siteIndex);
  }
  if (result.mode === "psd") {
    const componentNames = ["base_rock", "surface_SH", "surface_PSV_horizontal", "surface_PSV_vertical"];
    const componentIndex = componentNames.findIndex((component) => name.toLowerCase().includes(component.toLowerCase()));
    if (componentIndex >= 0 && $("#resultComponent")?.options?.length > componentIndex) {
      $("#resultComponent").value = String(componentIndex);
    }
  }
  renderResultSelectors(result);
  renderSelectedResult();
}

function notifyEmbeddedReady() {
  if (!document.documentElement.classList.contains("embedded") || window.parent === window) return;
  window.parent.postMessage({type: "tls-seismic-ready"}, window.location.origin);
}

function notifyPersistedResultLoaded(jobId, filePath) {
  if (!document.documentElement.classList.contains("embedded") || window.parent === window) return;
  window.parent.postMessage({type: "tls-seismic-result-loaded", jobId, filePath}, window.location.origin);
}

function loadPersistedResult(jobId, filePath = "", resultUrl = "") {
  const safeJobId = String(jobId || "").trim();
  if (!safeJobId) return Promise.resolve();
  const requestKey = `${safeJobId}\n${String(filePath || "")}\n${resultUrl}`;
  if (state.jobId === safeJobId && state.result && state.resultUrl === resultUrl) {
    if (!filePath) { notifyPersistedResultLoaded(safeJobId, filePath); return Promise.resolve(state.result); }
    switchAnalysis("result");
    focusPersistedResultFile(filePath, state.result);
    renderJob({status: "completed", message: ""});
    postEmbeddedHeight();
    notifyPersistedResultLoaded(safeJobId, filePath);
    return Promise.resolve(state.result);
  }
  if (persistedResultLoadPromise && persistedResultLoadKey === requestKey) return persistedResultLoadPromise;
  persistedResultLoadKey = requestKey;
  persistedResultLoadPromise = (async () => {
    window.clearTimeout(state.pollTimer);
    state.jobId = safeJobId;
    state.result = null;
    state.result_selection_job_id = null;
    switchAnalysis("result");
    renderJob({status: "running", message: ""});
    $("#resultContent").hidden = true;
    try {
      const result = await api(resultUrl || `/api/earthquake/jobs/${encodeURIComponent(safeJobId)}/result`);
      if (persistedResultLoadKey !== requestKey || state.jobId !== safeJobId) return null;
      state.result = result;
      state.resultUrl = resultUrl;
      state.sourceMode = result.mode;
      renderSourceSummary();
      renderResult(result);
      focusPersistedResultFile(filePath, result);
      renderJob({status: "completed", message: ""});
      $("#resultTabBadge").hidden = true;
      $("#jobLogLink").href = `/api/earthquake/jobs/${encodeURIComponent(safeJobId)}/log`;
      $("#jobLogLink").hidden = Boolean(resultUrl);
      postEmbeddedHeight();
      notifyPersistedResultLoaded(safeJobId, filePath);
      return result;
    } catch (error) {
      renderJob({status: "failed", message: error.message});
      showToast(error.message, true);
      return null;
    }
  })().finally(() => {
    if (persistedResultLoadKey === requestKey) {
      persistedResultLoadKey = "";
      persistedResultLoadPromise = null;
    }
  });
  return persistedResultLoadPromise;
}

function redrawCharts() {
  if (state.preview) renderPreview(state.preview);
  if (state.result) renderSelectedResult();
}

function resetAll() {
  state = initialState();
  $("#distances").value = "100, 100";
  $("#duration").value = 30;
  $("#fs").value = 100;
  $("#coherenceType").value = 1;
  $("#waveVelocity").value = 500;
  $("#geometryMode").value = "manual_distances";
  $("#propagationAzimuth").value = 0;
  $("#componentMode").value = 1;
  $("#coordinateSystem").value = "global";
  $("#ratioX").value = 1;
  $("#ratioY").value = 0.85;
  $("#ratioZ").value = 0.65;
  updateGeometryMode();
  switchMode("response");
  showValidation("");
  showToast(t("toast.reset"));
}

function applyLanguage(language) {
  I18n.setLanguage(language);
  updateGeometryMode();
  // Transient messages belong to the previous language, not the saved result.
  $("#toast").classList.remove("show");
  $("#toast").textContent = "";
  I18n.renderTheory($("#theoryContent"));
  updateRecordFileSelection();
  renderSourceSummary();
  void checkRuntime();
  updateGeometry();
  renderMethodFields();
  if (state.preview) renderPreview(state.preview);
  if (state.result) renderResult(state.result);
  if (state.lastJob) renderJob(state.lastJob);
  else {
    $("#jobStatusTitle").textContent = t("job.idle");
    $("#jobStatusMessage").textContent = t("job.idleMessage");
  }
}

function bindEvents() {
  $$("[data-view-button]").forEach((button) => button.addEventListener("click", () => {
    const view = button.dataset.viewButton;
    $$("[data-view-button]").forEach((item) => item.classList.toggle("active", item === button));
    $$("[data-view]").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
    if (view === "workspace") window.setTimeout(redrawCharts, 20);
  }));
  $$(".method-button").forEach((button) => button.addEventListener("click", () => {
    switchMode(button.dataset.mode);
  }));
  $$(".section-title").forEach((button) => button.addEventListener("click", () => {
    const section = button.closest(".form-section");
    section.classList.toggle("open");
    button.setAttribute("aria-expanded", String(section.classList.contains("open")));
  }));
  $$("#parameterForm input, #parameterForm select").forEach((control) => control.addEventListener("input", () => {
    markParametersChanged();
    if (control.id === "distances" && $("#geometryMode").value === "manual_distances") state.manualDistances = control.value;
    if (control.id === "geometryMode") {
      updateGeometryMode();
      if (control.value === "tower_coordinates") void loadTowerCoordinates().catch(error => {
        state.towerCoordinates = [];
        updateProjectedGeometry();
        showValidation(error.message);
      });
      else $("#distances").value = state.manualDistances || "100, 100";
    }
    syncSiteState();
    if (control.id === "distances") renderMethodFields();
    if (control.id === "duration") refreshPsdCalibrationDisplay();
    if (control.id === "coherenceType") updateWaveVelocityControlVisibility();
    if (control.id === "geometryMode") updateGeometryMode();
    if (control.id === "componentMode") renderMethodFields();
    if (control.id === "coordinateSystem") updateLoadingCoordinateControls();
    schedulePreview();
  }));
  $("#methodFields").addEventListener("change", handleMethodChange);
  $("#methodFields").addEventListener("input", handleMethodChange);
  $("#methodFields").addEventListener("click", handleMethodClick);
  $("#parameterForm").addEventListener("input", scheduleProjectConfigSync);
  $("#parameterForm").addEventListener("change", scheduleProjectConfigSync);
  $("#resetButton").addEventListener("click", resetAll);
  $("#refreshPreview").addEventListener("click", refreshPreview);
  $("#runButton").addEventListener("click", runCase);
  $("#loadTowerCoordinates").addEventListener("click", () => loadTowerCoordinates().catch((error) => showToast(error.message, true)));
  $("#importRecords").addEventListener("click", importRealRecords);
  $("#recordFiles").addEventListener("change", updateRecordFileSelection);
  $$(".analysis-tab").forEach((button) => button.addEventListener("click", () => switchAnalysis(button.dataset.analysisTab)));
  $("#resultComponent").addEventListener("change", renderSelectedResult);
  $("#resultSiteSelector").addEventListener("change", handleResultVisibilityChange);
  $("#resultCoherenceSelector").addEventListener("change", handleResultVisibilityChange);
  $$('[data-export-canvas]').forEach((button) => button.addEventListener("click", () => {
    chartCanvasPng($("#" + button.dataset.exportCanvas), button.dataset.exportName || "chart");
  }));
  $$('[data-export-grid]').forEach((button) => button.addEventListener("click", () => {
    chartGridPng($("#" + button.dataset.exportGrid), button.dataset.exportName || "charts");
  }));
  $("#languageSelect").addEventListener("change", (event) => applyLanguage(event.target.value));
  window.addEventListener("resize", debounce(redrawCharts, 180));
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin) return;
    if (event.data?.type === "tls-seismic-ping") {
      notifyEmbeddedReady();
      return;
    }
    if (event.data?.type === "tls-seismic-flush-config") {
      const pending = Boolean(projectConfigSyncTimer);
      window.clearTimeout(projectConfigSyncTimer);
      projectConfigSyncTimer = null;
      if (state.mode === "imported" || !pending) window.parent.postMessage({type:"tls-seismic-settings-flushed",token:event.data.token},window.location.origin);
      else window.parent.postMessage({type:"tls-seismic-config-changed",projectId:state.projectId,config:collectConfig(),token:event.data.token},window.location.origin);
      return;
    }
    if (event.data?.type === "tls-seismic-result") {
      void loadPersistedResult(event.data.jobId, event.data.filePath || "", event.data.resultUrl || "");
      return;
    }
    if (event.data?.type === "tls-seismic-config") {
      const key = JSON.stringify([event.data.projectId, event.data.config]);
      if (state.projectConfigKey === key) return;
      // A delayed ready/restore message must not replace parameters already
      // edited in this project. Switching projects still loads its saved data.
      if (state.localConfigDirty && (!state.projectId || state.projectId === event.data.projectId)) {
        state.projectId = event.data.projectId;
        if (event.data.context) applySeismicContext(event.data.context);
        return;
      }
      window.clearTimeout(state.pollTimer);
      applyProjectConfig(event.data.config, event.data.context, event.data.projectId);
      state.projectConfigKey = key;
      state.projectId = event.data.projectId;
      return;
    }
    if (event.data?.type === "tls-seismic-context") {
      applySeismicContext(event.data.context);
      return;
    }
    if (event.data?.type === "tls-seismic-mode") {
      if (["response", "psd", "imported"].includes(event.data.mode) && event.data.mode !== state.mode) switchMode(event.data.mode);
      return;
    }
    if (event.data?.type === "tls-theme") {
      applyEmbeddedTheme(event.data.theme);
      return;
    }
    if (event.data?.type === "tls-language" && ["zh-CN", "zh-TW", "en"].includes(event.data.language)) {
      applyLanguage(event.data.language);
    }
  });
}

function handleResultVisibilityChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.type !== "checkbox") return;
  if (target.dataset.resultSite !== undefined) {
    const index = Number(target.dataset.resultSite);
    state.result_site_selection[index] = target.checked;
    if (!state.result_site_selection.some(Boolean)) {
      state.result_site_selection[index] = true;
      target.checked = true;
      showToast(t("result.keepOneSite"), true);
      return;
    }
  } else if (target.dataset.resultCoherence !== undefined) {
    state.result_coherence_selection[Number(target.dataset.resultCoherence)] = target.checked;
  }
  renderSelectedResult();
}

function handleMethodChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
  markParametersChanged();
  state.response.schema_version = 2;
  if (target.id === "spectrumType") {
    const type = Number(target.value);
    state.response.spectrum_type = type;
    state.response.spectra = Array.from({ length: siteCountFromInput() }, () => spectrumDefaults(type, state.response.pga));
    state.response.code_reference = ({1: "JTG/T 2231-01-2020, acceleration response spectrum", 2: "GB/T 50011-2010 (2024), horizontal spectrum", 3: "EN 1998-1:2004, elastic spectrum", 4: "Legacy AU/NZ empirical template (not a full code implementation)"})[type];
    state.response.vertical_mode = type === 3 ? "ec8" : "scaled_horizontal";
    if (type === 3) {
      state.response.vertical_ag_ratio = .9;
      $("#ratioY").value = 1;
      $("#ratioZ").value = 1;
    }
    renderResponseFields();
  } else if (target.id === "verticalSpectrumMode") {
    state.response.vertical_mode = target.value;
    state.response.vertical_spectrum_type = state.response.vertical_spectrum_type || state.response.spectrum_type;
    if (target.value === "ec8") $("#ratioZ").value = 1;
    syncSiteState();
    renderResponseFields();
  } else if (target.id === "verticalSpectrumType") {
    state.response.vertical_spectrum_type = Number(target.value);
    state.response.vertical_spectra = Array.from({length: siteCountFromInput()}, () => spectrumDefaults(Number(target.value), state.response.pga));
    renderResponseFields();
  } else if (target.dataset.shapeOverride !== undefined) {
    const spectra = target.dataset.spectrumDirection === "vertical" ? state.response.vertical_spectra : state.response.spectra;
    spectra[Number(target.dataset.shapeOverride)].shape_override = target.checked;
    renderResponseFields();
  } else if (target.dataset.responsePga !== undefined) {
    state.response.pga = number(target.value);
    state.response.spectra = Array.from({ length: siteCountFromInput() }, () => spectrumDefaults(state.response.spectrum_type, state.response.pga));
  } else if (target.id === "psdType") {
    const type = Number(target.value);
    state.psd.psd_type = type;
    state.psd.params = psdDefaults(type);
    renderPsdFields();
  } else if (target.dataset.psdCalibration) {
    const key = target.dataset.psdCalibration;
    state.psd[key] = key === "target_pga" ? number(target.value) : target.value;
    if (key === "soil_type") renderPsdFields();
    else refreshPsdCalibrationDisplay();
  } else if (target.dataset.customKt) {
    state.psd.custom_parameters[target.dataset.customKt] = number(target.value);
    refreshPsdCalibrationDisplay();
  } else if (target.dataset.responseSetting) {
    state.response[target.dataset.responseSetting] = number(target.value);
    if (target.dataset.responseSetting === "damping") {
      [...state.response.spectra, ...(state.response.vertical_spectra || [])].forEach(item => { item.damping = number(target.value); });
      if (event.type === "change") renderResponseFields();
    }
  } else if (target.closest("[data-spectrum-index]")) {
    const field = target.closest("[data-spectrum-index]");
    const spectra = field.dataset.spectrumDirection === "vertical" ? state.response.vertical_spectra : state.response.spectra;
    const item = spectra[Number(field.dataset.spectrumIndex)];
    item[field.dataset.spectrumKey] = number(target.value);
    if (["soil_type", "earthquake_type"].includes(field.dataset.spectrumKey)) {
      if (field.dataset.spectrumKey === "earthquake_type" && state.response.vertical_mode === "ec8") state.response.vertical_ag_ratio = Number(target.value) === 1 ? .9 : .45;
      renderResponseFields();
    }
  } else if (target.dataset.psdSetting) {
    state.psd[target.dataset.psdSetting] = number(target.value);
  } else if (target.closest("[data-psd-key]")) {
    const field = target.closest("[data-psd-key]");
    state.psd.params[field.dataset.psdKey] = number(target.value);
  } else if (target.dataset.layerMaterial !== undefined) {
    const siteIndex = Number(target.dataset.site);
    const layerIndex = Number(target.dataset.layer);
    const current = state.psd.sites[siteIndex].layers[layerIndex];
    state.psd.sites[siteIndex].layers[layerIndex] = target.value === "custom"
      ? { ...current, material: "custom" }
      : clone(LAYERS[target.value]);
    renderPsdFields();
  } else if (target.dataset.layerKey) {
    state.psd.sites[Number(target.dataset.site)].layers[Number(target.dataset.layer)][target.dataset.layerKey] = number(target.value);
  }
  schedulePreview();
}

function handleMethodClick(event) {
  const target = event.target.closest("button");
  if (!target) return;
  markParametersChanged();
  if (target.id === "copySpectrum") {
    state.response.spectra = state.response.spectra.map(() => clone(state.response.spectra[0]));
    renderResponseFields();
    schedulePreview();
  } else if (target.dataset.copyProfile !== undefined) {
    const index = Number(target.dataset.copyProfile);
    if (index > 0) state.psd.sites[index] = clone(state.psd.sites[0]);
    renderPsdFields();
    schedulePreview();
  } else if (target.dataset.addLayer !== undefined) {
    const index = Number(target.dataset.addLayer);
    const layers = state.psd.sites[index].layers;
    if (layers.length >= 12) return showToast(t("layer.maximum"), true);
    layers.splice(layers.length - 1, 0, clone(LAYERS.firmClay));
    renderPsdFields();
    schedulePreview();
  } else if (target.dataset.removeLayer) {
    const [siteIndex, layerIndex] = target.dataset.removeLayer.split(":").map(Number);
    state.psd.sites[siteIndex].layers.splice(layerIndex, 1);
    renderPsdFields();
    schedulePreview();
  }
}

function debounce(callback, delay) {
  let timer;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => callback(...args), delay);
  };
}

async function checkRuntime() {
  const root = $("#runtimeStatus");
  try {
    const health = await api("/api/earthquake/health");
    const ready = health.status === "ok" && Boolean(health.numerical_runtime || health.runtime || health.python_available);
    root.innerHTML = `<span class="status-dot ${ready ? "ready" : "failed"}"></span><span>${ready ? t("runtime.ready") : t("runtime.unavailable")}</span>`;
    $("#runButton").disabled = !ready;
  } catch (error) {
    root.innerHTML = `<span class="status-dot failed"></span><span>${t("runtime.error")}</span>`;
    $("#runButton").disabled = true;
  }
}

async function init() {
  const parameters = new URLSearchParams(window.location.search);
  applyEmbeddedTheme(parameters.get("theme"));
  const requestedLanguage = parameters.get("lang");
  if (["zh-CN", "zh-TW", "en"].includes(requestedLanguage)) I18n.setLanguage(requestedLanguage);
  else I18n.applyStatic();
  I18n.renderTheory($("#theoryContent"));
  bindEvents();
  updateGeometryMode();
  notifyEmbeddedReady();
  updateGeometry();
  const requestedMode = parameters.get("mode");
  switchMode(["response", "psd", "imported"].includes(requestedMode) ? requestedMode : "response", false);
  renderPipeline();
  installEmbeddedResizeSync();
  await Promise.all([checkRuntime(), refreshPreview()]);
  notifyEmbeddedReady();
  postEmbeddedHeight();
  if (window.location.hash === "#analysisPanel") {
    window.setTimeout(() => $("#analysisPanel")?.scrollIntoView({ block: "start" }), 120);
  }
}

document.addEventListener("DOMContentLoaded", init);

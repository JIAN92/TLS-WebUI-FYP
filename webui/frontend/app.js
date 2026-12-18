let currentProject = null;
let navigationUrlReady = false;
let currentProjectData = null;
let currentTask = null;
let currentEarthquakeLogJob = "";
let currentTaskLogMeta = {size: 0, mtime: 0, unchangedCount: 0};
let filesCache = [];
let pollTimer = null;
let libraryData = {sections: [], materials: [], member_types: [], component_topologies: []};
let modelDraft = null;
let defaultModelDraft = null;
let defaultLoadDraft = null;
let towerTypes = [];
let currentLanguage = localStorage.getItem("tlsLanguage") || "zh-CN";
let currentTheme = localStorage.getItem("tlsTheme") || "dark";
let libraryDirty = false;
let modelDirty = false;
let lastPostprocessAutoRefreshTask = "";
let threeModulesPromise = null;
let towerPreview3dState = null;
let towerLiveParametric3dState = null;
let towerLinePreview3dState = null;
let modelLinePreviewGeometry = null;
let windLoadPreview3dState = null;
let terrainTowerPreview3dState = null;
let terrainTowerPreviewTimer = null;
let terrainTowerPreviewRequest = 0;
let terrainElevationQueryTimer = null;
let terrainElevationQueryRequest = 0;
let terrainElevationQueryResult = null;
let towerReferenceGeometryPromise = null;
let cfdWindPoints = [];
let cfdWindFileData = null;
let cfdWindUploadPromise = null;
let windPreviewPoints = [];
let windDiagnosticSource = {};
let windPreviewMeta = {};
let lastLoadPointSummary = null;
let lastLoadPointFile = "";
let earthquakeAnalysisRecords = [];
let projectProcessResults = [];
let selectedUnifiedResult = "";
let pendingSeismicResultRequest = null;
let pendingProjectSeismicConfig = null;
const seismicProjectRegistrations = new Map();
let seismicFrameReady = false;
let seismicResultDispatchTimer = null;
let seismicResultDispatchAttempts = 0;
let currentTopologyIndex = -1;
let topologyTool = "select";
let topologySelectedNode = "";
let topologySelectedMember = -1;
let topologyReferenceMember = "";
const topologyUndoStacks = new WeakMap();
const topologyHistorySnapshots = new WeakMap();
const topologyHistoryGroups = new WeakMap();
const sectionPreviewViewport = {scale: 1, targetScale: 1, zoomFrame: null, zoomTime: 0, panX: 0, panY: 0, dragging: false, startX: 0, startY: 0, startPanX: 0, startPanY: 0};

const $ = (id) => document.getElementById(id);
const WIND_EDITION="FYP";
function normalizeLoadedWindDetail(raw) {
  const detail={...raw};
  const parameters=detail.aerodynamic_parameter_set||(detail.source_type==="cfd_velocity"?"code_equivalent_parameters":Number(detail.schema_version||1)<2?"member_area_research_approximation":detail.tower_model==="code_equivalent_leeward"?"code_equivalent_parameters":"member_area_research_approximation");
  if (!["code_equivalent_parameters","member_area_research_approximation"].includes(parameters)) throw new Error("Unsupported aerodynamic parameter set");
  detail.aerodynamic_parameter_set=parameters;
  detail.tower_model=parameters==="code_equivalent_parameters"?"code_equivalent_leeward":"fragment_projection";
  const legacyStage=Number(detail.schema_version||1)<2 && ["typhoon","multistage_typhoon"].includes(detail.wind_case_type);
  const convention=detail.input_angle_convention||(legacyStage?"legacy_typhoon_sin_minus_cos":"global_x_ccw_flow_to");
  const angleInput=detail.input_angle_value??detail.theta_deg;
  const angleMissing=angleInput===undefined||angleInput===null||String(angleInput).trim()==="";
  let angle=angleMissing?0:Number(angleInput);
  if (!Number.isFinite(angle)) throw new Error("Wind angle must be finite");
  if (convention==="legacy_typhoon_sin_minus_cos") angle-=90;
  else if (convention==="meteorological_north_cw_from") angle=270-angle;
  else if (convention!=="global_x_ccw_flow_to") throw new Error("Unsupported wind angle convention");
  detail.theta_deg=angleMissing&&(detail.wind_case_type||"normal_strong_wind")==="normal_strong_wind"?"":((angle%360)+360)%360;
  if (detail.coherence_type) detail.coherence_type=canonicalWindCoherence(detail.coherence_type);
  return detail;
}

function canonicalWindCoherence(value) {
  const aliases={ma2020_davenport:"davenport_physical_3d",ma_davenport:"davenport_physical_3d",davenport_physical:"davenport_physical_3d",
    davenport_3d_root_coherence:"davenport_weighted_wind_axes",davenport_root_coherence:"davenport_weighted_wind_axes",davenport_3d:"davenport_weighted_wind_axes",
    davenport_anisotropic_zrel:"anisotropic_length_scale",davenport_anisotropic:"anisotropic_length_scale",anisotropic:"anisotropic_length_scale",anisotropic_exp:"anisotropic_length_scale",
    davenport:WIND_EDITION==="FYP"?"davenport_physical_3d":"davenport_weighted_wind_axes"};
  const result=aliases[value]||value;
  if (!["davenport_physical_3d","davenport_weighted_wind_axes","anisotropic_length_scale"].includes(result)) throw new Error("Unsupported wind coherence: "+value);
  return result;
}


const originalText = new WeakMap();

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formulaBlock(html) {
  return `<div class="formula-box">${html}</div>`;
}

const EN = {
  "两种风速来源共用所选气动参数集。规范系数仍使用研究面积近似；完整逐杆截面方向投影尚未实现。": "Both velocity sources share the selected aerodynamic parameter set. Code coefficients still use research area approximations; full member/section directional projection is not implemented.",

  "仅排除峰值及 RMS 统计的启动段，完整动力时程仍保留。": "Exclude the startup interval from peak/RMS statistics only; retain the full dynamic history.",

  "动力统计起始时间 s": "Dynamic statistics start time s",

  "平均风静力渐加载时间 s": "Static mean-wind ramp duration s",

  "突加总风荷载（瞬态）": "Sudden total wind load (transient)",

  "平均风渐加载后进入动力步": "Ramp mean wind, then start the dynamic step",

  "风振启动方式": "Wind-load initialization",

  "内部风力采样倍数": "Internal force oversampling factor",
  "塔身气动参数集": "Tower aerodynamic parameter set",
  "二次风力计算后抗混叠降采样；默认 4。": "Antialias downsampling follows quadratic-force evaluation; default 4.",
  "塔身规范等效参数集（研究面积近似）": "Tower code-coefficient set (research area approximation)",
  "构件面积与阻力系数研究近似": "Member area and drag-coefficient research approximation",
  "面积均为杆长乘截面宽度的研究近似，不是完整规范塔面投影。": "Area is member length times section width: a research approximation, not a complete code tower-face projection.",

  "输电塔线体系多灾害 INP 生成平台": "Multi-Hazard INP Generation Platform for Transmission Tower-Line Systems",
  "分析 INP": "Analysis INP",
  "交付文件": "Deliverables",
  "分析参数配置": "Analysis Parameters",
  "INP 校核与导出": "INP Review and Export",
  "分析输入文件": "Analysis Input Files",
  "用于校核、下载与异机求解": "For review, download, and transfer to a solver workstation",
  "分析 INP 生成": "Analysis INP Generation",
  "配置模态、风振和地震工况并生成分析输入文件，不在本机提交求解。": "Configure modal, wind, and seismic cases and generate analysis input files without running a local solver.",
  "总风荷载": "Total Wind Load",
  "F_applied(t)=F_total(t)=0.5*rho*V(t)^2*K": "F_applied(t)=F_total(t)=0.5*rho*V(t)^2*K",
  "随机风谱分支固定写入总风荷载；地形影响只进入平均风速和湍流强度，不再乘到最终荷载。": "The stochastic wind-spectrum branch writes total wind load only. Terrain effects enter mean wind speed and turbulence intensity, not the final load again.",
  "随机风谱分支固定写入总风荷载。": "The stochastic wind-spectrum branch writes total wind load only.",
  "山区风自动采用局部离地高度。": "Mountainous wind automatically uses local height above ground.",
  "内部默认值。": "Internal default.",
  "按主风向旋转后的水平距离和局部离地高度差计算空间相干衰减；随机风谱分支只生成顺风向标量风。": "Computes spatial coherence from horizontal distance after along-wind rotation and local height-above-ground difference. The stochastic branch generates along-wind scalar wind only.",
  "输出诊断": "Output diagnostics",
  "正在读取项目根目录...": "Reading project root...",
  "语言": "Language",
  "皮肤": "Skin",
  "深海蓝": "Deep Blue",
  "翡翠青": "Emerald",
  "琥珀金": "Amber",
  "石墨灰": "Graphite",
  "深色蓝黑": "Dark Blue",
  "浅色科技": "Light Technical",
  "白色工程": "White Engineering",
  "深色翡翠": "Dark Emerald",
  "不适用": "Not applicable",
  "简体中文": "Simplified Chinese",
  "繁体中文": "Traditional Chinese",
  "刷新": "Refresh",
  "选择文件": "Choose File",
  "未选择文件": "No file selected",
  "项目管理": "Projects",
  "数据库": "Database",
  "建模": "Modeling",
  "荷载": "Loads",
  "分析": "Analysis",
  "文件日志": "Files and Logs",
  "输电塔线体系多灾害响应分析平台": "Multi-Hazard Response Analysis Platform for Transmission Tower-Line Systems",
  "风场与风荷载模块": "Wind Field and Wind Load Module",
  "地震激励模块": "Earthquake Excitation Module",
  "反应谱法": "Response Spectrum Method",
  "功率谱法": "Power Spectral Density Method",
  "真实地震动记录": "Real Earthquake Records",
  "多灾害荷载": "Multi-Hazard Loads",
  "由荷载模块生成": "Generated by the load module",
  "WebUI 服务 在线": "WebUI service online",
  "MATLAB Runtime 待调用": "MATLAB Runtime standby",
  "Abaqus 待调用": "Abaqus standby",
  "Python/NumPy 内核": "Python/NumPy core",
  "Python/NumPy/SciPy 内核": "Python/NumPy/SciPy core",
  "独立生成 INP": "Standalone INP generation",
  "分析 INP 生成": "Analysis INP generation",
  "工程总览": "Overview",
  "工程参数": "Project Parameters",
  "塔线布置": "Tower-Line Layout",
  "跨段与边界参数": "Span and Boundary Parameters",
  "输电塔库": "Transmission Tower Library",
  "等效荷载点": "Equivalent Load Points",
  "风场输入类型": "Wind Input Type",
  "随机风场参数": "Stochastic Wind Parameters",
  "生成风荷载": "Generate Wind Load",
  "材料与截面库": "Material and Section Library",
  "线路与塔线体系": "Line and Tower-Line System",
  "风场与风荷载": "Wind Field and Wind Load",
  "有限元分析": "Finite Element Analysis",
  "文件与运行日志": "Files and Runtime Logs",
  "Transmission Tower-Line System Dashboard": "Transmission Tower-Line System Dashboard",
  "输电塔线体系风场示意": "Tower-line system wind-field schematic",
  "输电塔线体系风响应示意图": "Tower-line system wind-response schematic",
  "工程摘要": "Project Summary",
  "开发者：宋建 博士，来自毕凯明课题组": "Developer: Dr. Jian Song, Bi Kaiming Research Group",
  "工程状态": "Project Status",
  "未选择": "Not selected",
  "已选择": "Selected",
  "模型": "Model",
  "荷载": "Load",
  "结果": "Result",
  "待生成": "Pending",
  "已生成": "Generated",
  "待提交": "Pending",
  "已提交": "Submitted",
  "待输出": "Pending",
  "已完成": "Complete",
  "运行中": "Running",
  "排队中": "Queued",
  "失败": "Failed",
  "任务状态走势": "Task status trend",
  "工程流程状态": "Project Workflow Status",
  "分析流程": "Analysis Workflow",
  "线路与塔线体系子界面": "Line and Tower-Line System Subpages",
  "风场与风荷载模块导航": "Wind Field and Wind Load Module Navigation",
  "地震激励模块导航": "Earthquake Excitation Module Navigation",
  "三维交互式塔线体系示意图": "Interactive 3D Tower-Line System Schematic",
  "由分析模块生成": "Generated by the analysis module",
  "保存材料名称、密度、弹性模量和泊松比，供 Python 建模与 INP 生成直接读取。": "Stores material names, density, elastic modulus, and Poisson's ratio for direct use by Python modeling and INP generation.",
  "保存弹性参数及塔材双线性随动硬化参数。Q235/Q345/Q420可在地震直接积分分析中按截面厚度自动采用规范屈服强度。": "Store elastic properties and bilinear kinematic-hardening parameters for tower steel. Q235/Q345/Q420 yield stress is selected automatically by section thickness in direct-integration seismic analysis.",
  "包括输电塔、输电线和绝缘子截面，供 Python 建模与 INP 生成直接读取。": "Includes transmission-tower, transmission-line, and insulator sections for direct use by Python modeling and INP generation.",
  "静力模型": "Static Model",
  "由建模模块生成": "Generated by the modeling module",
  "风场输入": "Wind Field Input",
  "由风场与风荷载模块生成": "Generated by the wind field and wind load module",
  "由分析模块提交": "Submitted by the analysis module",
  "后处理结果": "Postprocess Results",
  "由结果后处理模块读取": "Read by the postprocess module",
  "创建 Web 算例目录，后续建模、荷载、分析任务均写入该目录。": "Create a Web case directory. Modeling, load, and analysis tasks are written to it.",
  "功能模块": "Modules",
  "创建、选择和查看当前算例状态。": "Create, select, and inspect the current case status.",
  "新建项目": "New Project",
  "项目名称": "Project Name",
  "用于生成 Web 算例目录。": "Used to create the Web case directory.",
  "当前项目": "Current Project",
  "尚未选择项目。": "No project selected.",
  "项目列表": "Project List",
  "项目编号": "Project ID",
  "状态": "Status",
  "操作": "Action",
  "选择": "Select",
  "维护截面、材料和输电塔构件类型，建模参数表从这里读取可选项。": "Maintain sections, materials, and transmission tower member types. Modeling inputs read selectable options from this page.",
  "保存数据库": "Save Database",
  "数据库未修改": "Database unchanged",
  "有未保存修改": "Unsaved changes",
  "已保存": "Saved",
  "保存失败": "Save failed",
  "材料库": "Material Library",
  "保存材料名称、密度、弹性模量和泊松比。新增后保存，tower_type_config_example.m 会通过默认材料库读取。": "Stores material name, density, elastic modulus, and Poisson's ratio. After saving new entries, tower_type_config_example.m reads them through the default material library.",
  "增加材料": "Add Material",
  "添加钢材示例": "Add Steel Example",
  "添加线缆材料示例": "Add Cable Material Example",
  "截面库": "Section Library",
  "包括输电塔、输电线和绝缘子截面。新增后保存，tower_type_config_example.m 会通过默认截面库读取。": "Includes transmission tower, conductor/ground-wire, and insulator sections. After saving new entries, tower_type_config_example.m reads them through the default section library.",
  "增加截面": "Add Section",
  "添加塔截面示例": "Add Tower Section Example",
  "添加输电线截面示例": "Add Line Section Example",
  "添加绝缘子截面示例": "Add Insulator Section Example",
  "输电塔构件类型库": "Transmission Tower Member Type Library",
  "包含塔身、塔头和横隔；塔头类型分为导线横担、地线支架，并列出侧面、顶面、底面肋杆类型。": "Includes tower body, tower head, and diaphragms. Tower head types include conductor crossarms and ground-wire supports, with side, top, and bottom rib types.",
  "增加类型": "Add Type",
  "添加塔身类型示例": "Add Body Type Example",
  "添加塔头类型示例": "Add Head Type Example",
  "添加横隔类型示例": "Add Diaphragm Type Example",
  "恢复默认数据库": "Restore Default Database",
  "构件类型示意图": "Member Type Schematic",
  "构件类型": "Member Type",
  "关闭": "Close",
  "关闭视图": "Close View",
  "确认删除任务：": "Confirm deleting task: ",
  "该操作会删除任务记录和对应日志文件。": "This will delete the task record and its log file.",
  "任务列表": "Task List",
  "任务类型": "Task Type",
  "任务编号": "Task ID",
  "任务日志": "Task Log",
  "项目文件": "Project Files",
  "路径": "Path",
  "大小": "Size",
  "查看任务状态、任务日志和项目输出文件。": "View task status, task logs, and project output files.",
  "queued": "Queued",
  "running": "Running",
  "success": "Success",
  "failed": "Failed",
  "case": "Static INP",
  "load_wind": "Wind Load",
  "analysis_system_modal": "System Modal Analysis",
  "analysis_single_tower_modal": "Single-Tower Modal Analysis",
  "analysis_wind_dynamic": "Wind Dynamic Analysis",
  "analysis_seismic_dynamic": "Seismic Dynamic Analysis",
  "analysis_run_inp": "INP Export",
  "有限元分析": "Finite Element Analysis",
  "按分析类型生成独立 INP；风荷载与地震动时程均继承荷载模块的已生成结果。": "Generate a dedicated INP for each analysis type. Wind loads and ground-motion histories are inherited from completed Loads-module results.",
  "工况基本信息": "Load Case Information",
  "分析类型": "Analysis Type",
  "模态分析": "Modal Analysis",
  "风振分析": "Wind-Induced Vibration Analysis",
  "地震分析": "Seismic Analysis",
  "切换后仅显示当前分析所需参数。": "Only parameters required by the selected analysis are shown.",
  "作业名": "Job Name",
  "留空时由后端按分析类型和源模型生成。": "Leave blank to derive the name from the analysis type and source model.",
  "模态分析参数": "Modal Analysis Parameters",
  "模态阶数": "Number of Modes",
  "采用 Frequency / Lanczos 提取指定阶数。": "Extract the specified number of modes using Frequency/Lanczos.",
  "分析对象": "Analysis Target",
  "可生成整个塔线体系或指定塔位对应塔型的模态 INP。": "Generate a modal INP for the entire tower-line system or the tower type at a selected tower location.",
  "阻尼参数": "Damping Parameters",
  "阻尼设置方式": "Damping Assignment",
  "整体统一阻尼": "Uniform System Damping",
  "塔线分开阻尼": "Separate Tower/Line Damping",
  "可对整个塔线体系采用同一阻尼比，也可分别设置塔体与导地线阻尼。": "Use one damping ratio for the complete system, or assign separate ratios to tower and line materials.",
  "阻尼模式": "Damping Mode",
  "简化模式": "Uniform Mode",
  "分构件模式": "Component Mode",
  "简化模式采用统一阻尼比；分构件模式保留塔、导地线参数。": "Uniform mode uses one damping ratio; component mode retains separate tower and line parameters.",
  "整体阻尼比": "Global Damping Ratio",
  "整体统一阻尼模式使用。": "Used in uniform system damping mode.",
  "塔体阻尼比": "Tower Damping Ratio",
  "塔线分开阻尼模式使用；同时用于塔材和绝缘子材料。": "Used in separate mode for tower and insulator materials.",
  "导地线阻尼比": "Conductor/Ground-Wire Damping Ratio",
  "塔线分开阻尼模式使用；同时用于导线和地线材料。": "Used in separate mode for conductor and ground-wire materials.",
  "统一用于塔、导地线和绝缘子材料的 Rayleigh 阻尼标定。": "Used to calibrate Rayleigh damping uniformly for tower, conductor, ground-wire, and insulator materials.",
  "简化模式使用。": "Used in uniform mode.",
  "塔身阻尼比": "Tower Damping Ratio",
  "导线阻尼比": "Conductor Damping Ratio",
  "地线阻尼比": "Ground-Wire Damping Ratio",
  "分构件模式使用。": "Used in component mode.",
  "连接或绝缘子阻尼": "Connector/Insulator Damping",
  "分构件模式使用；留空表示不施加附加连接阻尼。": "Used in component mode. Blank means no additional connector damping.",
  "Rayleigh 标定频率": "Rayleigh Calibration Frequencies",
  "由阻尼比与两个参考频率自动计算 α、β。": "Compute α and β from the damping ratio and two reference frequencies.",
  "动力分析参数": "Dynamic Analysis Parameters",
  "总时长": "Total Duration",
  "动力时程分析总时长。": "Total duration of the dynamic time-history analysis.",
  "时间步": "Time Increments",
  "满足最小时间步 ≤ 初始时间步 ≤ 最大时间步。": "Time increments must satisfy minimum ≤ initial ≤ maximum.",
  "场输出间隔": "Field Output Frequency",
  "按增量频率写入场输出。": "Write field output at the specified increment frequency.",
  "历史输出间隔": "History Output Frequency",
  "按增量频率写入历史输出。": "Write history output at the specified increment frequency.",
  "逐塔地震动加载": "Ground Motion Assigned by Tower",
  "正在读取荷载模块的地震动结果。": "Reading ground-motion results from the Loads module.",
  "刷新地震动": "Refresh Ground Motions",
  "塔位": "Tower",
  "地震动时程文件": "Ground-Motion File",
  "场点列": "Site Column",
  "加载方向": "Loading Direction",
  "比例系数": "Scale Factor",
  "加速度时程采用荷载模块输出的 SI 单位 m/s²，分别施加到各塔的 SET_BASE_<塔名> 节点集。": "Acceleration histories use the Loads-module SI unit m/s² and are applied to each tower's SET_BASE_<tower> node set.",
  "生成分析 INP": "Generate Analysis INP",
  "仅生成输入文件，不自动提交求解；生成后可下载并转移到计算机上求解。": "Generate the input file only. Download it and transfer it to a solver workstation when required.",
  "提交 Abaqus 作业": "Submit Abaqus Job",
  "仅后处理": "Postprocess Only",
  "跳过 Abaqus 求解": "Skip Abaqus Solve",
  "已有 ODB 且作业名一致时使用。": "Use when an ODB with the same job name already exists.",
  "项目 INP": "Project INP",
  "选择模态、风振、地震分析生成的任一 INP。": "Select an INP generated for modal, wind, or seismic analysis.",
  "上传 INP": "Upload INP",
  "可替代项目 INP，提交前保存到 analysis/uploaded_inp。": "Optionally replace the project INP; the file is saved to analysis/uploaded_inp before submission.",
  "留空时使用 INP 文件名。": "Leave blank to use the INP filename.",
  "提交 Abaqus 计算": "Submit Abaqus Analysis",
  "当前类型没有对应 PNG 示意图。": "No PNG schematic is available for this type.",
  "材料名称": "Material Name",
  "密度 kg/m3": "Density kg/m3",
  "弹性模量 Pa": "Elastic Modulus Pa",
  "泊松比": "Poisson's Ratio",
  "非线性模型": "Nonlinear Model",
  "屈服强度 ≤16 mm / MPa": "Yield Stress ≤16 mm / MPa",
  "屈服强度 16–40 mm / MPa": "Yield Stress 16–40 mm / MPa",
  "屈服后切线刚度比": "Post-yield Tangent Ratio",
  "参考塑性应变": "Reference Plastic Strain",
  "参数来源": "Parameter Source",
  "SecID": "SecID",
  "截面名称": "Section Name",
  "类型": "Type",
  "默认材料": "Default Material",
  "对象": "Role",
  "面积 m2": "Area m2",
  "类型代码": "Type Code",
  "来源范围": "Source Scope",
  "分类": "Category",
  "名称": "Name",
  "示意图": "Schematic",
  "查看示意图": "View Schematic",
  "删除": "Delete",
  "按程序链路组织塔型库、塔线布置、线缆跨段和边界参数。": "Organize tower library, tower-line layout, conductor spans, and boundary parameters by the program workflow.",
  "映射关系": "Mapping",
  "工程参数": "Project Parameters",
  "塔线布置": "Tower-Line Layout",
  "跨段与边界参数": "Span and Boundary Parameters",
  "输电塔库": "Transmission Tower Library",
  "加载建模参数": "Load Modeling Parameters",
  "保存建模参数": "Save Modeling Parameters",
  "建模参数未修改": "Modeling parameters unchanged",
  "工况类型": "Case Type",
  "单塔": "Single Tower",
  "塔线体系": "Tower-Line System",
  "导入项目": "Import Project",
  "项目文件": "Project File",
  "塔型名称": "Tower Type Name",
  "现有塔型": "Existing Tower Types",
  "新增塔型": "New Tower Type",
  "塔名": "Tower Name",
  "塔高": "Tower Height",
  "节点数": "Node Count",
  "单元数": "Element Count",
  "生成塔型图": "Generate Tower Preview",
  "保存塔型": "Save Tower Type",
  "线缆跨段": "Cable Spans",
  "塔型库参数": "Tower Library Parameters",
  "生成静力 INP": "Generate Static INP",
  "塔身节段": "Tower Body Segments",
  "增加节段": "Add Segment",
  "塔头横担": "Tower Head Crossarms",
  "增加横担": "Add Crossarm",
  "塔头腹杆": "Tower Head Bracing",
  "增加腹杆组": "Add Bracing Group",
  "节段序号": "Segment No.",
  "节段标高": "Segment Elevation",
  "节段高": "Segment Height",
  "节段类型": "Segment Type",
  "节段宽度": "Segment Width",
  "主材截面": "Main Section",
  "斜材截面": "Diagonal Section",
  "辅材截面": "Auxiliary Section",
  "横隔板高度": "Diaphragm Elevation",
  "横隔板类型": "Diaphragm Type",
  "横隔斜材截面": "Diaphragm Diagonal Section",
  "横隔辅材截面": "Diaphragm Auxiliary Section",
  "荷载模块": "Load Module",
  "04 荷载模块": "04 Load Module",
  "统一管理风场与风荷载、地震激励两类多灾害输入。": "Manage wind-field, wind-load, and earthquake-excitation inputs in one load module.",
  "荷载模块分类": "Load Module Categories",
  "基本风": "Basic Wind",
  "地形规范": "Terrain and Code",
  "随机风场": "Stochastic Wind Field",
  "气动荷载": "Aerodynamic Load",
  "生成荷载": "Generate Load",
  "分析模块": "Analysis Module",
  "文件与日志": "Files and Logs",
  "任务日志": "Task Log",
  "文件列表": "File List",
  "预览": "Preview",
  "未生成": "Not generated",
  "无": "None",
  "风配置脚本": "Wind Config Script",
  "最近结果": "Latest Result",
  "静力 INP": "Static INP",
  "风荷载 INP": "Wind Load INP",
  "错误": "Error",
  "没有找到": "Not found"
};

Object.assign(EN, {
  "真实记录逐塔分配": "Tower assignments for real records",
  "地震加载设置（只读）": "Seismic loading settings (read-only)",
  "保存地震加载设置": "Save seismic loading settings",
  "仅读取荷载模块已保存设置；此处不修改分量、坐标系或逐塔分配。": "Reads saved Loads settings only; components, coordinates and tower assignments are not edited here.",
  "C = 16，Ūij = (Ui + Uj) / 2。": "C = 16 and Ūij = (Ui + Uj) / 2.",
  "u* 由参考风速、参考高度、粗糙度和 von Karman 常数按对数律反算。": "u* is obtained from the reference wind speed, reference height, roughness length, and von Karman constant using the logarithmic law.",
  "用理想山体函数直接生成 h(x,y)，不依赖塔位高程，适合山高、坡长、山脊方向等参数分析。": "Generates h(x,y) directly from an idealized terrain function without using tower elevations; suitable for parametric studies of mountain height, slope length, and ridge direction.",
  "填写解析形状、解析原点 x y、山脊轴角、H、Lx、Ly 和 z_min。解析原点通常取山体中心、山脊中心或陡坎过渡位置。": "Enter the analytical shape, origin x y, ridge-axis azimuth, H, Lx, Ly, and z_min. The analytical origin is normally the mountain center, ridge center, or escarpment transition.",
  "三维高斯山体：原点 350 0，H=80，Lx=250，Ly=150，山脊轴角=0，z_min=1，表示局部集中突起的孤立山丘。": "3D Gaussian hill: origin 350 0, H=80, Lx=250, Ly=150, ridge-axis azimuth=0, and z_min=1, representing a localized isolated hill.",
  "在高程散点输入框中逐行填写 x、y、h，行间用分号或换行分隔，并选择线性、最近点或自然邻域插值。": "Enter x, y, and h row by row in the elevation-point field, separate rows with semicolons or line breaks, and select linear, nearest-neighbor, or natural-neighbor interpolation.",
  "附加预览文件": "Additional Preview File",
  "塔身宽度控制点": "Tower-Body Width Controls",
  "先按标高定义塔身全宽。相邻控制点形成一个线性宽度分区，最高控制点标高定义塔身总高度。": "Define the full tower-body width by elevation first. Adjacent controls form a linear width zone, and the highest control elevation defines the total body height.",
  "增加宽度控制点": "Add Width Control",
  "当前输入的塔身宽度控制点实时尺寸示意": "Live Dimension Schematic for the Current Tower-Body Width Controls",
  "塔身宽度随标高变化示意图": "Tower-Body Width versus Elevation Schematic",
  "当前输入的塔身节段实时尺寸示意": "Live Dimension Schematic for the Current Tower-Body Segment",
  "当前输入的横隔实时尺寸示意": "Live Dimension Schematic for the Current Diaphragm",
  "当前输入的单侧塔头实时尺寸示意": "Live Dimension Schematic for the Current One-Sided Tower Head",
  "提交 Abaqus 作业": "Submit Abaqus Job",
  "仅后处理": "Postprocess only",
  "跳过 Abaqus 求解": "skip Abaqus solve",
  "已有 ODB 且作业名一致时使用。": "Use when an ODB already exists for the selected job name.",
  "项目 INP": "Project INP",
  "选择当前项目中生成的 INP。": "Select an INP generated in the current project.",
  "选择项目 INP": "Select project INP",
  "INP 路径": "INP path",
  "绝对路径或项目相对路径。": "Absolute path or a project-relative path.",
  "上传 INP": "Upload INP",
  "提交前上传到 analysis/uploaded_inp。": "Upload to analysis/uploaded_inp before submission.",
  "可替代项目 INP，提交前保存到 analysis/uploaded_inp。": "Overrides the project INP and is saved to analysis/uploaded_inp before submission.",
  "作业名": "Job name",
  "留空时使用 INP 文件名。": "Leave empty to use the INP file name.",
  "提交 Abaqus 计算": "Submit Abaqus Analysis",
  "提交选中 INP": "Submit Selected INP",
  "上传并提交": "Upload and Submit",
  "请选择或输入 INP 文件后再提交。": "Select or enter an INP file before submitting.",
  "请选择或上传 INP 文件后再提交。": "Select or upload an INP file before submitting.",
  "请选择 INP 文件后再提交。": "Select an INP file before submitting.",
  "请选择 CFD 风速文件后再生成风荷载。": "Select a CFD velocity file before generating wind load.",
  "后处理": "Postprocess",
  "后处理输出": "Postprocess Output",
  "从 Abaqus ODB 生成标准响应表、关键位置、易损性数据和韧性输入。": "Generate standard response tables, critical locations, fragility data, and resilience input from Abaqus ODB.",
  "刷新结果": "Refresh Results",
  "后处理设置": "Postprocess Settings",
  "留空时使用项目最新作业。": "Leave empty to use the latest project job.",
  "来源于分析模块提交的 Abaqus 作业。": "From Abaqus jobs submitted in the analysis module.",
  "选择作业名": "Select job name",
  "ODB 路径": "ODB path",
  "选择 ODB": "Select ODB",
  "留空时使用 manifest 中的 last_odb。": "Leave empty to use manifest last_odb.",
  "选择项目中的 ODB，留空时使用 manifest 中的 last_odb。": "Select an ODB in the project; leave empty to use manifest last_odb.",
  "舍弃初始时间": "Discard initial time",
  "统计汇总前忽略的秒数。": "Seconds ignored before summary statistics.",
  "生成标准后处理结果": "Generate Standard Postprocess Results",
  "刷新汇总": "Refresh Summary",
  "关键位置 CSV": "Critical Locations CSV",
  "易损性数据集": "Fragility Dataset",
  "韧性输入": "Resilience Input",
  "塔响应排序": "Tower Response Ranking",
  "关键位置前 10 项": "Critical Locations Top 10",
  "CSV 预览": "CSV Preview",
  "CSV 预览区域不存在。": "CSV preview area does not exist.",
  "建模模块": "Modeling Module",
  "建模输入分区": "Modeling Input Sections",
  "工程名": "Project Name",
  "模型名": "Model Name",
  "写入 projectName。": "Writes to projectName.",
  "写入 modelName。": "Writes to modelName.",
  "塔线体系模式：塔线布置、跨段和边界参数全部生效。": "Tower-line system mode: tower-line layout, span parameters, and boundary parameters are all active.",
  "单塔模式：仅工程参数和边界条件生效，塔线与跨段参数不参与生成。": "Single-tower mode: only project parameters and boundary conditions are active; tower-line and span parameters are not used.",
  "单塔模式：所选塔形和塔脚边界生效，仅生成单塔静力 INP，不生成导线、地线、绝缘子或端点。": "Single-tower mode: the selected tower geometry and base restraints are active. The static INP contains no conductor, ground wire, insulator, or terminal.",
  "单塔塔形选择": "Single-Tower Geometry Selection",
  "从输电塔库选择本算例采用的塔形。单塔模型仅包含所选塔体及塔脚边界，不生成导线、地线、绝缘子或端点。": "Select the tower geometry for this case from the transmission tower library. The single-tower model contains only the selected tower and tower-base restraints.",
  "查看单塔示意图": "View Single-Tower Schematic",
  "塔形": "Tower Geometry",
  "单塔塔形": "Single-Tower Geometry",
  "塔形来自输电塔库。": "Tower geometries are loaded from the transmission tower library.",
  "输电塔库中没有可用塔形。": "No tower geometry is available in the transmission tower library.",
  "请选择单塔塔形。": "Select a single-tower geometry.",
  "单塔三维示意图": "Single-Tower 3D Schematic",
  "基于所选输电塔库数据重建单塔三维模型和塔脚边界。": "Rebuilds the single-tower 3D model and tower-base restraints from the selected library data.",
  "正在读取所选塔形的节点、单元和塔脚约束。": "Reading nodes, elements, and tower-base restraints for the selected geometry.",
  "导入项目模式：使用项目文件，本页明细表不参与生成。": "Import mode: uses the project file; detailed tables on this page are ignored.",
  "仅在选择“导入项目”时生效。": "Only active when Import Project is selected.",
  "塔型模板": "Tower Type Template",
  "塔型名称来自 batch_build/tower_types。": "Tower type names are loaded from batch_build/tower_types.",
  "增加模板点": "Add Template Point",
  "挂点坐标": "Attachment Coordinates",
  "导线和地线在塔体或端点上的局部挂点坐标。": "Local attachment coordinates for conductors and ground wires on towers or terminals.",
  "增加挂点": "Add Attachment",
  "塔位与端点": "Tower Positions and Terminals",
  "塔方向角 °（auto=沿线路）": "Tower Direction ° (auto = route direction)",
  "塔方向角定义塔局部 +X 轴相对全局 +X 轴逆时针旋转角；输入 auto 时按相邻线路方向自动确定，直线塔横担将垂直线路。": "The tower direction is the counterclockwise angle from global +X to tower-local +X. Enter auto to align with the adjacent route; straight-line tower crossarms will be perpendicular to the route.",
  "决定 TERM_L、T1...Tn、TERM_R 的空间位置。": "Defines the spatial positions of TERM_L, T1...Tn, and TERM_R.",
  "增加控制点": "Add Control Point",
  "导线/地线默认参数": "Conductor/Ground-Wire Defaults",
  "定义线型、材料、截面、张力和单位重力。": "Defines wire type, material, section, tension, and unit weight.",
  "增加线型": "Add Wire Type",
  "每跨参数": "Span Parameters",
  "逐跨覆盖导线和地线离散数、水平张力、单位重力。": "Overrides conductor and ground-wire discretization, horizontal tension, and unit weight by span.",
  "增加跨段": "Add Span",
  "绝缘子参数": "Insulator Parameters",
  "定义导线和地线绝缘子等效参数。": "Defines equivalent insulator parameters for conductors and ground wires.",
  "增加绝缘子": "Add Insulator",
  "边界条件": "Boundary Conditions",
  "塔脚和端点位移/转角约束。": "Tower-base and terminal displacement/rotation constraints.",
  "设置所选单塔的塔脚位移/转角约束。": "Sets the tower-base displacement and rotation restraints for the selected single tower.",
  "增加边界": "Add Boundary",
  "现有塔型": "Existing Tower Types",
  "读取 batch_build/tower_types 中已有塔型目录。": "Reads existing tower type folders under batch_build/tower_types.",
  "新增塔型": "New Tower Type",
  "填表生成塔型预览；只有点击保存塔型才写入 tower_types 文件夹。": "Fill the tables to preview a tower type; only Save Tower Type writes to the tower_types folder.",
  "塔身节段": "Tower Body Segments",
  "杆件表属于塔型库生成输入；实际建模仍读取塔型模板 static_dir。": "These member tables are inputs for tower-type generation; actual modeling still reads the tower template static_dir.",
  "塔头横担": "Tower Head Crossarms",
  "塔头几何和截面参数。": "Tower-head geometry and section parameters.",
  "塔头腹杆": "Tower Head Bracing",
  "侧面、顶面、底面腹杆类型和跨段。": "Side, top, and bottom bracing types and spans.",
  "编辑": "Edit",
  "塔型示意图": "Tower Type Schematic",
  "点击现有塔型中的“查看示意图”后在此处显示 batch_build/tower_types 中对应的 PNG 图片。": "Click View Schematic for an existing tower type to show the corresponding PNG from batch_build/tower_types here.",
  "尚未选择塔型示意图。": "No tower type schematic selected.",
  "当前塔型没有可用示意图。": "No schematic is available for the current tower type.",
  "示意图加载失败。": "Failed to load schematic.",
  "MATLAB 图文件": "MATLAB Figure File",
  "尚未选择": "Not selected",
  "无 MATLAB 图文件": "No MATLAB figure file",
  "点击现有塔型中的“查看示意图”后在此处基于节点和单元 CSV 重建交互图。": "Click View Schematic for an existing tower type to rebuild an interactive diagram from node and element CSV files.",
  "已基于 tower_parametric_nodes.csv 和 tower_parametric_elems.csv 重建交互图。": "Interactive diagram rebuilt from tower_parametric_nodes.csv and tower_parametric_elems.csv.",
  "点击图中的节点查看坐标。": "Click a node in the figure to inspect coordinates.",
  "点击杆件交汇处查看节点坐标。": "Click a member joint to inspect node coordinates.",
  "已基于 tower_parametric_nodes.csv 和 tower_parametric_elems.csv 重建三维交互图。": "3D interactive diagram rebuilt from tower_parametric_nodes.csv and tower_parametric_elems.csv.",
  "对应 tower_type_config_example.m 中的 t.body 与 t.diaphragm；每行表示一个塔身节段，横隔参数表示该节段顶面是否布置横隔。": "Maps to t.body and t.diaphragm in tower_type_config_example.m. Each row is one body segment; diaphragm fields indicate whether a diaphragm is placed at that segment top.",
  "对应 tower_head(...) 参数；数组字段用空格分隔，例如 reach_segments = 8 4。": "Maps to tower_head(...). Array fields use spaces, for example reach_segments = 8 4.",
  "对应 t.heads(i).side/top/bot type 与 span；每一行必须与塔头横担的塔头序号对应。": "Maps to t.heads(i).side/top/bot type and span. Each row must match a head index in the crossarm table.",
  "节段高度 m": "Segment Height m",
  "顶面标高 m": "Top Elevation m",
  "塔身腹杆类型": "Body Bracing Type",
  "下端塔宽 m": "Bottom Width m",
  "上端塔宽 m": "Top Width m",
  "分段宽度 m": "Segment Width m",
  "主材材料": "Main Material",
  "主材截面": "Main Section",
  "斜材材料": "Diagonal Material",
  "斜材截面": "Diagonal Section",
  "辅材材料": "Secondary Material",
  "辅材截面": "Secondary Section",
  "顶面横隔类型": "Top Diaphragm Type",
  "横隔斜材材料": "Diaphragm Diagonal Material",
  "横隔斜材截面": "Diaphragm Diagonal Section",
  "横隔辅材材料": "Diaphragm Secondary Material",
  "横隔辅材截面": "Diaphragm Secondary Section",
  "塔头类型": "Head Type",
  "根部参考标高 m": "Root Reference Elevation m",
  "根部识别高度 m": "Root Search Height m",
  "各折伸出长度 m": "Reach Lengths m",
  "各折端部宽度 m": "Tip Widths m",
  "各折端部相对高度 m": "Tip Relative Heights m",
  "各折离散段数": "Segments Per Reach",
  "腹/辅材材料": "Diagonal/Secondary Material",
  "腹/辅材截面": "Diagonal/Secondary Section",
  "侧面腹杆类型序列": "Side Type Sequence",
  "侧面腹杆跨段序列": "Side Span Sequence",
  "顶面腹杆类型序列": "Top Type Sequence",
  "顶面腹杆跨段序列": "Top Span Sequence",
  "底面腹杆类型序列": "Bottom Type Sequence",
  "底面腹杆跨段序列": "Bottom Span Sequence",
  "塔型名称已存在。继续保存会覆盖原有塔型。是否继续？": "The tower type name already exists. Saving will overwrite the existing tower type. Continue?",
  "确认删除塔型：": "Confirm deleting tower type: ",
  "该操作会删除 batch_build/tower_types 中对应塔型目录，并从 WebUI 自动塔型配置中移除。": "This will delete the corresponding tower type folder under batch_build/tower_types and remove it from the WebUI auto-generated tower type config.",
  "塔型已删除。": "Tower type deleted.",
  "节点": "Node",
  "相连单元": "Connected Elements"
});

Object.assign(EN, {
  "风荷载按数值模拟风场的程序输入组织；规范性修正字段直接写入 cfg.terrain。": "Wind loads are organized by numerical simulation inputs; code-based correction fields are written directly to cfg.terrain.",
  "加载荷载参数": "Load Load Parameters",
  "保存荷载参数": "Save Load Parameters",
  "荷载参数未关联项目": "Load parameters are not linked to a project",
  "荷载输入分区": "Load Input Sections",
  "荷载参数已保存。": "Load parameters saved.",
  "没有可显示的数据。": "No displayable data.",
  "CFD 风速点位": "CFD Velocity Points",
  "风荷载点位示意图": "Wind Load Point Schematic",
  "请先生成风荷载。": "Generate wind load first.",
  "未识别到有效点位。": "No valid points detected.",
  "已读取": "Loaded",
  "个风速点。": "velocity points.",
  "点位文件：": "Point file: ",
  "荷载时程：": "Load time history: ",
  "点位数：": "Point count: ",
  "等效荷载点": "Equivalent Load Points",
  "等效荷载点定义": "Equivalent Load Point Definition",
  "先确定塔身、导地线和绝缘子的等效荷载点，再选择 CFD 风速文件或随机风场。": "Define equivalent load points for the tower body, conductors/ground wires, and insulators before selecting a CFD velocity file or stochastic wind field.",
  "生成等效荷载点": "Generate Equivalent Load Points",
  "三维示意图": "3D Schematic",
  "导出CSV": "Export CSV",
  "尚未生成等效荷载点。": "No equivalent load points generated.",
  "生成等效荷载点后，可用三维示意图读取点位；点大小固定。": "After generating equivalent load points, use the 3D schematic to inspect point locations; point sizes are fixed.",
  "生成等效荷载点后，可在塔线结构上读取点位；点大小固定。": "After generating equivalent load points, inspect their positions on the tower-line structure; marker sizes are fixed.",
  "每多少个导地线单元合并为一个等效风荷载点；绝缘子荷载点按建模模块绝缘子参数自动生成。": "Number of conductor/ground-wire elements merged into one equivalent wind-load point; insulator load points are generated automatically from the modeling module's insulator parameters.",
  "每多少个导地线单元合并为一个等效风荷载点；荷载点取该组单元的中点节点，绝缘子取中点。": "Number of conductor/ground-wire elements merged into one equivalent wind-load point; the point is the midpoint node of the grouped elements, and each insulator point is its midpoint.",
  "没有找到等效荷载点 CSV，请先生成等效荷载点。": "No equivalent load point CSV found. Generate equivalent load points first.",
  "点位文件": "Point file",
  "未记录": "Not recorded",
  "总点数": "Total point count",
  "总投影面积 A_proj": "Total projected area A_proj",
  "点": "points",
  "导线": "Conductor",
  "地线": "Ground wire",
  "绝缘子": "Insulator",
  "未知": "Unknown",
  "计算完成后，可用示意图读取风荷载点位；点大小固定。": "After calculation, use the schematic to inspect wind load locations; point sizes are fixed.",
  "风场输入类型": "Wind Field Input Type",
  "随机风场参数": "Stochastic Wind Field Parameters",
  "生成风荷载": "Generate Wind Load",
  "数值模拟风场：地形高程与规范性修正": "Numerical Simulation Wind Field: Terrain Elevation and Code-Based Correction",
  "随机风塔身模型": "Stochastic-Wind Tower-Body Model",
  "规范等效迎风面积": "Code-Based Equivalent Windward Area",
  "片段投影兼容模式": "Segment-Projection Compatibility Mode",
  "塔身体型系数": "Tower-Body Shape Coefficient",
  "规范等效模式中使用，默认 mu0=1.30。": "Used in the code-based equivalent mode; the default is mu0=1.30.",
  "塔身挡风率 phi": "Tower-Body Solidity Ratio phi",
  "用于背风面降低系数插值。": "Used to interpolate the leeward-face reduction coefficient.",
  "phi/eta 插值表": "phi/eta Interpolation Table",
  "规范等效模式中 mu = mu0 * (1 + eta)。": "In the code-based equivalent mode, mu = mu0 * (1 + eta).",
  "三维交互式 CFD 等效荷载点来源示意图": "Interactive 3D Schematic of CFD Equivalent Load-Point Sources",
  "按等效风荷载点的三维物理距离计算空间相干衰减；随机风谱分支只生成顺风向标量风。": "Computes spatial coherence decay from the 3D physical distance between equivalent wind-load points. The stochastic wind-spectrum branch generates along-wind scalar wind only.",
  "旧版 Davenport 各向异性相干模型": "Legacy Davenport Anisotropic Coherence Model",
  "旧版经验距离缩放模型；仅用于历史配置复算。": "Legacy empirical distance-scaling model; retained only for recalculating historical configurations.",
  "旧版默认 lambda_x=16，lambda_y=8，lambda_z=10，alpha=12。": "Legacy defaults: lambda_x=16, lambda_y=8, lambda_z=10, alpha=12.",
  "地表层 Kaimal 谱，适合普通强风随机风场工程近似。": "Surface-layer Kaimal spectrum for engineering approximation of normal strong-wind random fields.",
  "默认 z0=0.05 m，kappa=0.4，Davenport C=16；不是台风路径或阶段模型。": "Defaults: z0=0.05 m, kappa=0.4, and Davenport C=16; this is not a typhoon-track or stage model.",
  "旧版经验谱，保留给历史配置复算。": "Legacy empirical spectrum retained for recalculating historical configurations.",
  "使用当前 Iu、Lu 和平均风速 U_mean。": "Uses the current Iu, Lu, and mean wind speed U_mean.",
  "历史兼容分支。它只做低频能量放大，不是台风路径、气压场或阶段演化模型。": "Legacy compatibility branch. It only amplifies low-frequency energy and is not a typhoon-track, pressure-field, or stage-evolution model.",
  "当前默认增益=1，积分尺度系数=1。": "Current defaults: gain=1 and integral-scale factor=1.",
  "顺风向 von Karman 谱": "Along-Wind von Karman Spectrum",
  "另一类常用连续湍流谱，低频和高频衰减形式与 Kaimal 不同。": "A commonly used continuous turbulence spectrum whose low- and high-frequency decay differs from Kaimal.",
  "用户自定义顺风向谱": "User-Defined Along-Wind Spectrum",
  "按用户频率-谱值表插值。当前 WebUI 尚未开放自定义谱表输入。": "Interpolates a user-supplied frequency-spectrum table. Custom spectrum-table input is not yet exposed in the WebUI.",
  "未提供自定义谱表时不建议选择。": "Do not select this model without a custom spectrum table.",
  "选择塔名": "Select Tower Name",
  "选择塔型": "Select Tower Type",
  "点位示意图": "Load-Point Schematic",
  "请先生成等效荷载点。": "Generate equivalent load points first.",
  "当前等效荷载点": "Current Equivalent Load Points",
  "没有可显示的风荷载点。": "No wind-load points are available for display.",
  "点位风速时程": "Load-Point Wind-Speed Time History",
  "顺风向风谱对比（Hann/Welch，未地形修正基准）": "Along-Wind Spectrum Comparison (Hann/Welch, No Terrain-Correction Baseline)",
  "塔位与端点表至少需要左端点、右端点和一基塔。": "The tower-position and terminal table requires at least a left terminal, a right terminal, and one tower.",
  "中心最高，远离中心后快速衰减，影响范围比钟形山体更集中。": "The center is highest and decays rapidly with distance, producing a more localized influence than a bell-shaped hill.",
  "填写 H、Lx、Ly、解析原点和山脊轴角。": "Enter H, Lx, Ly, the analytical origin, and the ridge-axis angle.",
  "原点 350 0，H=80，Lx=250，Ly=150，用于局部突起山包。": "Origin 350 0, H=80, Lx=250, and Ly=150, representing a localized raised hill.",
  "山体有明确影响边界，超出约 2 倍特征长度后高程为 0。": "The hill has a defined influence boundary; elevation becomes zero beyond approximately twice the characteristic length.",
  "原点 350 0，H=80，Lx=300，Ly=200，用于控制有限范围内的山体影响。": "Origin 350 0, H=80, Lx=300, and Ly=200, limiting the hill influence to a finite area.",
  "高程只沿一个方向变化，横向近似不变，表示沿山脊方向延伸的长山梁。": "Elevation varies in one direction and is approximately constant transversely, representing a long ridge.",
  "填写 H、Lx、解析原点和山脊轴角；Ly 对该模型基本不起控制作用。": "Enter H, Lx, the analytical origin, and the ridge-axis angle; Ly has little effect on this model.",
  "原点 350 0，H=80，Lx=300，山脊轴角=0 或 90，用于塔线穿越长山脊。": "Origin 350 0, H=80, Lx=300, and ridge-axis angle 0 or 90, representing a tower line crossing a long ridge.",
  "形成平滑有限范围起伏，适合规则缓坡或参数敏感性分析。": "Produces smooth undulation over a finite range and is suitable for regular gentle slopes or parameter-sensitivity studies.",
  "填写 H、Lx、解析原点和山脊轴角。": "Enter H, Lx, the analytical origin, and the ridge-axis angle.",
  "原点 350 0，H=60，Lx=400，表示平滑起伏，超过约 2Lx 后回到平地。": "Origin 350 0, H=60, and Lx=400, representing smooth undulation that returns to flat terrain beyond approximately 2Lx.",
  "表示从低地到高地的快速过渡，一侧低、一侧高，不是孤立山峰。": "Represents a rapid transition from low to high ground, with one low side and one high side rather than an isolated peak.",
  "填写 H、Lx、解析原点和山脊轴角。原点通常取陡坎过渡位置。": "Enter H, Lx, the analytical origin, and the ridge-axis angle. The origin is normally placed at the escarpment transition.",
  "原点 350 0，H=50，Lx=200，用于塔线跨越台地边缘或陡坎。": "Origin 350 0, H=50, and Lx=200, representing a tower line crossing a plateau edge or escarpment.",
  "Coh_ij(f)=exp[-C*f*d_ij/Ubar_ij]，d_ij 为风点三维物理距离，C=16": "Coh_ij(f)=exp[-C*f*d_ij/Ubar_ij], where d_ij is the 3D physical distance between wind points and C=16",
  "用用户提供的 [x y h] 散点表插值地表高程，适合实测地形、DEM 或 GIS 抽取点。": "Interpolates ground elevation from a user-supplied [x y h] point table, suitable for surveyed terrain, DEM data, or GIS samples.",
  "需要提供点号、x、y、h 和插值方式。当前 WebUI 已预留该模型，后续需要增加高程散点表输入区。": "Provide point ID, x, y, h, and the interpolation method. The WebUI reserves this model; a terrain point-table input area is still required.",
  "散点表：[ -400 0 0; 0 0 20; 350 0 80; 700 0 40; 1100 0 0 ]，每行表示 x、y、地面高程 h。": "Point table: [ -400 0 0; 0 0 20; 350 0 80; 700 0 40; 1100 0 0 ]; each row gives x, y, and ground elevation h.",
  "中心最高，向四周缓慢衰减，远处仍有尾部影响。": "The center is highest and decays gradually in all directions, retaining a tail influence at large distances.",
  "填写 H、Lx、Ly、解析原点和山脊轴角。Lx/Ly 越大，山体影响范围越宽。": "Enter H, Lx, Ly, the analytical origin, and the ridge-axis angle. Larger Lx/Ly values produce a wider terrain influence.",
  "原点 350 0，H=80，Lx=300，Ly=200，用于平滑椭圆形孤立山丘。": "Origin 350 0, H=80, Lx=300, and Ly=200, representing a smooth elliptical isolated hill.",
  "CFD风场": "CFD Wind Field",
  "数值模拟风场": "Numerical Simulation Wind Field",
  "CFD 风场用于读取已有风速文件；数值模拟风场使用本页参数生成随机风荷载。": "CFD wind field reads existing velocity files; numerical simulation uses this page's parameters to generate stochastic wind loads.",
  "CFD 风速文件": "CFD Velocity File",
  "风速文件": "Velocity File",
  "支持包含 x、y、z、u、v、w 或同类列名的 CSV/TXT 文件；当前在浏览器本地预览，不写入项目。": "Supports CSV/TXT files with x, y, z, u, v, w or similar columns; preview is local in the browser and is not written to the project.",
  "点位选择": "Point Selection",
  "尚未读取 CFD 风速文件。": "No CFD velocity file has been loaded.",
  "基本风": "Basic Wind",
  "数值模拟风场：基本风与平均风剖面": "Numerical Simulation Wind Field: Basic Wind and Mean Profile",
  "规范性修正会先用局部离地高度计算平地基准风，再按 Topo_MU/Topo_Kq/Topo_KI 修正。": "Code-based correction first computes flat-terrain baseline wind by local height above ground, then corrects it with Topo_MU/Topo_Kq/Topo_KI.",
  "基础配置": "Base Config",
  "作为 WebUI 临时风配置的基准脚本。": "Base script for the WebUI temporary wind config.",
  "风向 deg": "Wind Direction deg",
  "水平风向角。": "Horizontal wind direction angle.",
  "参考风速 m/s": "Reference Wind Speed m/s",
  "参考高度处平均风速。": "Mean wind speed at reference height.",
  "平均风剖面": "Mean Wind Profile",
  "对应 cfg.mean_profile.type。": "Maps to cfg.mean_profile.type.",
  "参考高度 z_ref m": "Reference Height z_ref m",
  "对数律和幂律均使用。": "Used by both log law and power law.",
  "粗糙度 z0 m": "Roughness z0 m",
  "对数律参数。": "Log-law parameter.",
  "von Karman 常数": "von Karman Constant",
  "幂律指数 alpha": "Power-Law Exponent alpha",
  "幂律参数。": "Power-law parameter.",
  "塔身风荷载分段高程": "Tower-Body Wind Load Segmentation Elevations",
  "输入局部 z 高程作为塔身风荷载分段边界；塔身等效荷载点固定在各分段顶端截面中心。": "Enter local z elevations as tower-body wind load segment boundaries; tower equivalent load points are fixed at the top-section center of each segment.",
  "增加一行": "Add Row",
  "适用范围": "Scope",
  "对象名称": "Target Name",
  "分段高程 m": "Segmentation Elevations m",
  "全部塔": "All Towers",
  "指定塔": "Specific Tower",
  "指定塔型": "Specific Tower Type",
  "填写规则": "Input Rules",
  "适用范围选择“全部塔”时，对所有塔使用同一组分段高程；选择“指定塔”时，对象名称填写塔位与端点表中的塔名，例如 T1、T2；选择“指定塔型”时，对象名称填写塔型名称，例如 tower_ref_liu。": "When scope is All Towers, every tower uses the same segmentation elevations. For Specific Tower, enter the tower name from the tower/terminal table, such as T1 or T2. For Specific Tower Type, enter the tower type name, such as tower_ref_liu.",
  "分段高程使用塔局部 z 坐标，单位 m，可用空格、逗号或分号分隔。程序会自动加入塔底和塔顶，只需要填写内部控制高程也可以。": "Segmentation elevations use tower local z coordinates in m, separated by spaces, commas, or semicolons. The program automatically adds tower bottom and top elevations, so internal control elevations are sufficient.",
  "全部塔相同：适用范围=全部塔，对象名称留空，分段高程=10 20 35 50。": "Same for all towers: scope=All Towers, target blank, elevations=10 20 35 50.",
  "各塔不同：第一行指定塔 T1，高程=8 18 30 45；第二行指定塔 T2，高程=12 24 38 52。": "Different per tower: first row Specific Tower T1, elevations=8 18 30 45; second row Specific Tower T2, elevations=12 24 38 52.",
  "填写塔身风荷载分段高程后，请先保存建模参数，再生成风荷载。": "After entering tower-body wind load segmentation elevations, save the modeling parameters before generating wind load.",
  "塔身风荷载分段高程当前仅支持 WebUI 生成的塔线体系工况。": "Tower-body wind load segmentation elevations currently support only WebUI-generated tower-line system cases.",
  "重算风速数据": "Recalculate Wind Speed Data",
  "按当前随机风场和地形参数重新生成风速/风荷载数据，并覆盖本项目上一次风荷载输出。": "Regenerate wind speed/wind load data from the current stochastic wind and terrain parameters, overwriting the previous wind-load output for this project.",
  "控制地形修正、规范模型和山体几何参数。": "Controls terrain correction, code model, and hill geometry parameters.",
  "地形高程与规范性修正": "Terrain Elevation and Code-Based Correction",
  "对应程序 cfg.terrain；用于计算 h(x,y)、z_rel、Topo_MU、Topo_Kq 和 Topo_KI。": "Maps to cfg.terrain; used to compute h(x,y), z_rel, Topo_MU, Topo_Kq, and Topo_KI.",
  "高程模型": "Elevation Model",
  "地表高程来源。case_linear 使用塔线控制点高程沿线路插值。": "Ground elevation source. case_linear interpolates along line control points.",
  "地表高程来源；平坦地形通过关闭地形修正表达。": "Ground elevation source; flat terrain is represented by disabling terrain correction.",
  "解析形状": "Analytical Shape",
  "解析地形使用的理想山体形式。": "Idealized terrain shape for analytical elevation.",
  "解析原点 x y": "Analytical Origin x y",
  "terrain.origin，两个数，用空格分隔。": "terrain.origin, two numbers separated by spaces.",
  "山脊轴角 deg": "Ridge Axis Angle deg",
  "terrain.ridge_axis_deg。": "terrain.ridge_axis_deg.",
  "地形几何参数": "Terrain Geometry Parameters",
  "山顶/坡顶控制点 x y": "Crest/Top Control Point x y",
  "terrain.crest；留空时程序自动取高程最大位置。": "terrain.crest; when blank, the program uses the maximum elevation point automatically.",
  "解析长度 Lx/Ly m": "Analytical Lengths Lx/Ly m",
  "analytic 模型使用；留空时程序取默认或自动值。": "Used by analytic model; blank uses program defaults or automatic values.",
  "最小离地高度 z_min m": "Minimum Height Above Ground z_min m",
  "避免 z_rel 过小导致剖面奇异。": "Prevents singular profiles from too small z_rel.",
  "规范系数模型": "Code Factor Model",
  "选择 CN_GB50009、HK2019、EU_EN1991、ASCE7、AIJ、manual 或 custom_table。": "Select CN_GB50009, HK2019, EU_EN1991, ASCE7, AIJ, manual, or custom_table.",
  "选择规范性地形修正模型；不采用修正时选择“不采用规范修正”。": "Select the code-based terrain correction model; choose No Code Correction when no correction is used.",
  "地形系数类型": "Terrain Factor Type",
  "pressure_multiplier 表示先得到风压系数 Kq，再开方为平均风速系数。": "pressure_multiplier means Kq is obtained first and then square-rooted into a mean wind speed factor.",
  "GB 地形类型": "GB Terrain Type",
  "CN_GB50009 下使用；basin 和 valley_pass 使用固定 Kq。": "Used under CN_GB50009; basin and valley_pass use fixed Kq.",
  "通用 H/Lu/Ld/slope": "General H/Lu/Ld/slope",
  "山体高度、上风坡距、背风影响距和迎风坡度；留空时程序自动估计。": "Hill height, upwind slope length, leeward influence length, and upwind slope; blank lets the program estimate.",
  "位置因子 s_location": "Position Factor s_location",
  "香港 St 位置因子；留空时按相对 crest 位置自动计算。": "HK St position factor; blank calculates from position relative to crest.",
  "GB 盆地/峡谷 Kq": "GB Basin/Valley Kq",
  "分别用于 terrain_type=basin 和 valley_pass。": "Used for terrain_type=basin and valley_pass respectively.",
  "HK 湍流强度 Iv(z)": "HK Turbulence Intensity Iv(z)",
  "HK2019 St 公式使用。": "Used by the HK2019 St formula.",
  "EN 位置因子 eu_s": "EN Position Factor eu_s",
  "留空时按水平位置和高度自动衰减。": "Blank applies automatic horizontal-position and height decay.",
  "ASCE 暴露类别": "ASCE Exposure Category",
  "ASCE7 地形因子默认参数选择。": "Default parameter selection for ASCE7 topographic factor.",
  "ASCE K1/gamma/mu": "ASCE K1/gamma/mu",
  "留空时按暴露类别和地形几何自动取值。": "Blank uses automatic values by exposure category and terrain geometry.",
  "AIJ C1/C2/C3/EI": "AIJ C1/C2/C3/EI",
  "AIJ 平均风速地形系数与湍流强度接口。": "AIJ mean wind topographic factor and turbulence-intensity interface.",
  "塔脚基础平台": "Tower Foundation Pads",
  "平台半宽/过渡宽度 m": "Pad Half-Width / Transition Width m",
  "按每基塔位高程形成水平平台，保证实际四个塔脚位于地表且不埋入坡体。": "Creates a level pad at each tower elevation so all actual feet lie on the ground surface.",
  "平台半宽应大于最大塔脚半宽；外侧采用平滑过渡连接原地形。": "The pad half-width must exceed the maximum tower-foot half-width; the outer zone blends smoothly into the original terrain.",
  "自定义系数散点 x y MU Kq KI": "Custom Factor Points x y MU Kq KI",
  "custom_table 模式使用。每行 5 列；按系数类型只采用 MU 或 Kq 主列，另一列由平方关系推导，KI 直接修正湍流强度。": "Used in custom_table mode. Enter five values per row; Factor Type selects MU or Kq as the sole primary column, the other is derived by the square relation, and KI directly modifies turbulence intensity.",
  "自定义系数插值方法": "Custom Factor Interpolation Method",
  "custom_table 模式使用；超出凸包时自动采用最近点补值。": "Used in custom_table mode; nearest-point values are used automatically outside the convex hull.",
  "手动 MU/Kq/KI": "Manual MU/Kq/KI",
  "manual 模式按“地形系数类型”只启用 MU 或 Kq；不得同时相乘。KI 乘入湍流强度。": "Manual mode enables only MU or Kq according to Terrain Factor Type; they are never multiplied together. KI multiplies turbulence intensity.",
  "仅用于手动或自定义表模式。风压模式以 Kq 为唯一输入并取 MU=sqrt(Kq)；风速模式以 MU 为唯一输入并取 Kq=MU²。": "Used only for manual or custom-table modes. Pressure mode uses Kq as the sole input and derives MU=sqrt(Kq); speed mode uses MU as the sole input and derives Kq=MU².",
  "普通风预设": "Plain Wind Preset",
  "山区风预设": "Mountain Wind Preset",
  "启用地形修正": "Enable Terrain Correction",
  "启用": "Enabled",
  "普通风可关闭；山区风建议启用。": "Can be disabled for plain wind; recommended for mountain wind.",
  "沿塔线控制点插值": "Interpolate Along Tower-Line Control Points",
  "参数化解析地形": "Parametric Analytical Terrain",
  "用户高程散点表": "User Elevation Point Table",
  "高程散点 x y h": "Elevation Points x y h",
  "custom_table 模式使用；每行三个数，行间使用分号或换行分隔。": "Used by custom_table; enter three numbers per row, separated by semicolons or line breaks.",
  "高程散点插值方法": "Elevation-Point Interpolation",
  "预览和实际计算均采用所选空间插值；外部区域采用最近点外推。": "The preview and solver use the selected spatial interpolation; exterior points use nearest extrapolation.",
  "线性和最近点预览与计算一致；自然邻域预览采用平滑三角插值近似，正式计算仍采用 MATLAB 自然邻域插值；外部区域采用最近点外推。": "Linear and nearest-point previews match the solver. The natural-neighbor preview uses a smooth triangulation approximation, while the production calculation still uses MATLAB natural-neighbor interpolation. Exterior points use nearest extrapolation.",
  "实时地形与塔线体系三维图": "Real-Time 3D Terrain and Tower-Line View",
  "实时地形—塔线体系图": "Real-Time Terrain–Tower-Line System",
  "直接复用当前塔线节点、单元、导地线与地形高程函数；修改地形或建模参数后自动重建。": "Directly reuses the current tower-line nodes, elements, conductors, ground wires, and terrain elevation function; updates automatically after terrain or model changes.",
  "立即更新": "Update Now",
  "显示比例": "Display Scale",
  "显示方式": "Display Mode",
  "高程云图": "Elevation Contour",
  "单色网格": "Uniform Grid",
  "单色无网格": "Uniform Surface",
  "导出 JPG": "Export JPG",
  "物理比例 1:1": "Physical 1:1",
  "视觉增强": "Visual Enhancement",
  "显示维度": "View Dimension",
  "三维": "3D",
  "二维": "2D",
  "二维视图": "2D View",
  "正视": "Front",
  "侧视": "Side",
  "俯视": "Top",
  "地形透明度": "Terrain Opacity",
  "地形线框": "Terrain Wireframe",
  "拖动旋转；右键平移；滚轮连续缩放；双击复位。": "Drag to rotate; right-drag to pan; wheel for smooth zoom; double-click to reset.",
  "三维地形塔线体系实时示意图": "Real-Time 3D Terrain and Tower-Line System",
  "地形高程面": "Terrain Elevation Surface",
  "塔基地形高差": "Tower-Base Terrain Offset",
  "等待读取当前参数。": "Waiting for Current Parameters.",
  "地形坐标高程查询": "Terrain Coordinate Elevation Query",
  "预览地表": "Preview Surface",
  "原始地形": "Original Terrain",
  "平台整平后地表": "Surface After Foundation Grading",
  "原始地形 z (m)": "Original Terrain z (m)",
  "整平后地表 z (m)": "Graded Surface z (m)",
  "按塔底高程整平，仅在启用时影响离地高度与风荷载；原始地形高程保持独立。": "Grading uses tower-base elevations and affects height above ground and wind loads only when enabled; original terrain elevations remain independent.",
  "查询 z": "Query z",
  "输入坐标后自动查询，并在三维图中标记查询点。": "Queries automatically after coordinates are entered and marks the query point in the 3D view.",
  "高程查询点": "Elevation Query Point",
  "三维钟形山体": "3D Bell-Shaped Hill",
  "三维高斯山体": "3D Gaussian Hill",
  "三维余弦平方山体": "3D Cosine-Squared Hill",
  "二维钟形山脊": "2D Bell-Shaped Ridge",
  "二维正弦起伏地形": "2D Sinusoidal Terrain",
  "阶坎/陡坎地形": "Escarpment Terrain",
  "中国规范 GB 50009": "China GB 50009",
  "香港风效应规范 2019": "Hong Kong Wind Code 2019",
  "欧洲规范 EN 1991-1-4": "Eurocode EN 1991-1-4",
  "ASCE 7 地形因子": "ASCE 7 Topographic Factor",
  "AIJ 地形系数": "AIJ Topographic Factor",
  "手动输入系数": "Manual Factors",
  "自定义系数散点表": "Custom Factor Point Table",
  "不采用规范修正": "No Code Correction",
  "风压系数修正": "Pressure Coefficient Correction",
  "平均风速系数修正": "Mean Wind Speed Coefficient Correction",
  "山峰/孤立山丘": "Peak / Isolated Hill",
  "山脊": "Ridge",
  "丘陵": "Hill",
  "斜坡": "Slope",
  "陡坎": "Escarpment",
  "盆地": "Basin",
  "峡谷风口": "Valley Pass",
  "平坦地形": "Flat Terrain",
  "平地": "Flat Terrain",
  "平地（不放大）": "Flat Terrain (No Amplification)",
  "线性插值": "Linear Interpolation",
  "最近点插值": "Nearest-Point Interpolation",
  "自然邻域插值": "Natural-Neighbor Interpolation",
  "地形高程模型": "Terrain Elevation Model",
  "控制 h(x,y) 的来源。": "Controls the source of h(x,y).",
  "解析地形形状": "Analytical Terrain Shape",
  "仅 analytic 模式使用。": "Used only in analytic mode.",
  "规范模型": "Code Model",
  "对应 cfg.terrain.code_model。": "Maps to cfg.terrain.code_model.",
  "地形类型": "Terrain Type",
  "中国规范等模型使用。": "Used by Chinese code and similar models.",
  "山体高度 H m": "Hill Height H m",
  "留空时由程序估计。": "Estimated by the program when left blank.",
  "上风坡距 Lu m": "Upwind Slope Length Lu m",
  "背风影响距 Ld m": "Leeward Influence Length Ld m",
  "坡度": "Slope",
  "可取 H/Lu。": "May use H/Lu.",
  "盆地 Kq": "Basin Kq",
  "terrain_type=basin 时使用。": "Used when terrain_type=basin.",
  "峡谷 Kq": "Valley-Pass Kq",
  "terrain_type=valley_pass 时使用。": "Used when terrain_type=valley_pass.",
  "手动 MU/Kq/KI": "Manual MU/Kq/KI",
  "code_model=manual 时使用。": "Used when code_model=manual.",
  "时长 s": "Duration s",
  "风时程总时长。": "Total wind time-history duration.",
  "时间步 s": "Time Step s",
  "离散步长。": "Discrete time step.",
  "截止频率 Hz": "Cutoff Frequency Hz",
  "频域合成上限。": "Upper limit for frequency-domain synthesis.",
  "随机种子": "Random Seed",
  "固定后可复现。": "Reproducible when fixed.",
  "线单元合并数": "Line Element Merge Count",
  "每多少个导地线单元合并为一个风荷载点。": "Number of conductor/ground-wire elements merged into one wind load point.",
  "相干模型": "Coherence Model",
  "当前工程模型。": "Current project model.",
  "坐标系": "Coordinate System",
  "按全局主风向旋转。": "Rotated by the global main wind direction.",
  "使用离地高度": "Use Height Above Ground",
  "使用 z_rel": "Use z_rel",
  "山区风建议启用。": "Recommended for mountain wind.",
  "相干衰减尺度。": "Coherence decay scales.",
  "相干 alpha": "Coherence alpha",
  "相干衰减速度系数。": "Coherence decay rate factor.",
  "参考高度顺风向湍流强度。": "Along-wind turbulence intensity at reference height.",
  "湍流强度高度衰减指数。": "Height-decay exponent of turbulence intensity.",
  "竖向/顺风向湍流强度比。": "Vertical/along-wind turbulence intensity ratio.",
  "顺风向积分尺度。": "Along-wind integral length scale.",
  "积分尺度高度变化指数。": "Height exponent of integral length scale.",
  "竖向/顺风向积分尺度比。": "Vertical/along-wind integral scale ratio.",
  "顺风向谱": "Along-Wind Spectrum",
  "对应 cfg.spectrum.u_type。": "Maps to cfg.spectrum.u_type.",
  "竖向谱": "Vertical Spectrum",
  "对应 cfg.spectrum.w_type。": "Reserved field; stochastic generation uses along-wind spectrum only.",
  "台风谱增益": "Legacy Low-Frequency Spectrum Gain",
  "增强低频能量。": "Enhances low-frequency energy.",
  "台风积分尺度系数": "Legacy Integral-Scale Factor",
  "放大等效积分尺度。": "Amplifies equivalent integral scale.",
  "荷载公式": "Load Formula",
  "对应 cfg.load.formula。": "Maps to cfg.load.formula.",
  "空气密度 kg/m3": "Air Density kg/m3",
  "风压公式使用。": "Used by the wind pressure formula.",
  "阵风系数": "Gust Factors",
  "依次为 tower、conductor、ground、insulator。": "Order: tower, conductor, ground, insulator.",
  "塔角钢 Cd": "Tower Angle-Steel Cd",
  "塔身角钢构件。": "Tower angle-steel members.",
  "塔圆管 Cd": "Tower Round-Tube Cd",
  "圆管或圆钢构件。": "Round tube or round steel members.",
  "塔默认 Cd": "Tower Default Cd",
  "无法识别截面时使用。": "Used when the section cannot be identified.",
  "导线 Cd": "Conductor Cd",
  "一般导线。": "General conductor.",
  "小直径 Cd": "Small-Diameter Cd",
  "小直径导线。": "Small-diameter conductor.",
  "地线 Cd": "Ground-Wire Cd",
  "地线。": "Ground wire.",
  "绝缘子 Cd": "Insulator Cd",
  "绝缘子。": "Insulator.",
  "小直径阈值 m": "Small-Diameter Threshold m",
  "小直径判断阈值。": "Threshold for small-diameter classification.",
  "计算完成后，可用示意图读取风荷载点位和代表荷载幅值。": "After calculation, use Schematic to inspect wind load points and representative load amplitudes.",
  "点击图中数据点查看数值。": "Click a data point to inspect values.",
  "点击曲线查看最近数据点。": "Click a curve to inspect the nearest data point.",
  "正在读取随机风场诊断数据...": "Reading stochastic wind diagnostics...",
  "生成谱": "Generated Spectrum (No Terrain Correction)",
  "理论谱": "Theoretical Spectrum (No Terrain Correction)",
  "顺风向风谱对比（未地形修正基准）": "Along-Wind Spectrum Comparison (No Terrain Correction Baseline)",
  "估计相干（未地形修正）": "Estimated Coherence (No Terrain Correction)",
  "理论相干（未地形修正）": "Theoretical Coherence (No Terrain Correction)",
  "相干函数对比（未地形修正基准）": "Coherence Comparison (No Terrain Correction Baseline)",
  "预留": "Reserved",
  "后续扩展。": "Future extension.",
  "后续从文件读取。": "Future file input.",
  "当前不执行。": "Not executed currently.",
  "线类型": "Line Type",
  "是否生成": "Generate",
  "离散节点数": "Discrete Node Count",
  "水平张力 N": "Horizontal Tension N",
  "单位重力 N/m": "Unit Weight N/m",
  "材料": "Material",
  "截面": "Section",
  "单元类型": "Element Type",
  "跨段名称": "Span Name",
  "起点": "Start Point",
  "终点": "End Point",
  "导线离散节点数": "Conductor Node Count",
  "导线水平张力 N": "Conductor Horizontal Tension N",
  "导线单位重力 N/m": "Conductor Unit Weight N/m",
  "地线离散节点数": "Ground-Wire Node Count",
  "地线水平张力 N": "Ground-Wire Horizontal Tension N",
  "地线单位重力 N/m": "Ground-Wire Unit Weight N/m",
  "是否设置绝缘子": "Use Insulator",
  "绝缘子长度 m": "Insulator Length m",
  "部件名称": "Part Name",
  "等效风荷载直径 m": "Equivalent Wind Diameter m",
  "等效截面面积 m2": "Equivalent Section Area m2",
  "约束对象": "Constraint Target",
  "X向平动约束": "X Translation Constraint",
  "Y向平动约束": "Y Translation Constraint",
  "Z向平动约束": "Z Translation Constraint",
  "绕X转动约束": "Rotation About X Constraint",
  "绕Y转动约束": "Rotation About Y Constraint",
  "绕Z转动约束": "Rotation About Z Constraint",
  "塔线体系三维示意图": "3D Tower-Line System Schematic",
  "塔线体系示意图": "Tower-Line System Schematic",
  "基于当前表格生成临时数据文件，并在本页重建三维塔线预览。": "Generate a temporary data file from the current tables and rebuild a 3D tower-line preview on this page.",
  "基于当前表格生成临时数据文件，并按所选比例与视图重建塔线体系。": "Generate temporary data from the current tables and rebuild the tower-line system using the selected scale and view.",
  "可旋转、缩放和平移视图；导线沿线路方向压缩显示，塔身局部宽度保持不压缩。": "Rotate, zoom, and pan the view; conductors are compressed along the line direction while tower local width is not compressed.",
  "三维视图：拖动旋转；右键平移；滚轮连续缩放；双击复位。": "3D view: drag to rotate; right-drag to pan; wheel to zoom; double-click to reset.",
  "物理比例保持三个坐标方向 1:1；视觉增强仅压缩塔间线路跨距，塔身局部宽度保持不变，并适度放大竖向。二维模式提供正视、侧视和俯视正交投影。": "Physical scale keeps all three coordinate directions at 1:1. Visual enhancement compresses only the line spans between towers, preserves each tower's local width, and moderately stretches the vertical direction. 2D mode provides front, side, and top orthographic projections."
});

Object.assign(EN, {
  "风速时程": "Wind Speed",
  "风谱": "Wind Spectrum",
  "相干函数": "Coherence",
  "时间 (s)": "Time (s)",
  "频率 (Hz)": "Frequency (Hz)",
  "速度 u (m/s)": "Velocity u (m/s)",
  "顺风向 PSD (m^2/s)": "Along-wind PSD (m^2/s)",
  "相干性 (-)": "Coherence (-)",
  "时间": "time",
  "频率": "frequency",
  "相干性": "coherence",
  "顺风向脉动风速 u(t)": "Along-wind fluctuation u(t)",
  "生成谱": "Generated PSD",
  "理论谱": "Theoretical PSD",
  "估计相干": "Estimated coherence",
  "理论相干": "Theoretical coherence",
  "点位：": "Point: ",
  "对比点：": "Comparison point: ",
  "读取时程点数：": "Samples: ",
  "文件：": "File: ",
  "没有可显示的数据。": "No data to display.",
  "点击曲线查看最近数据点。": "Click a curve to inspect the nearest data point."
});

Object.assign(EN, {
  "参数化构件拓扑编辑器": "Parametric Component Topology Editor",
  "在四个固定边界关键点内添加节点和杆件。塔身类型自动旋转为四个侧面；横隔和塔头肋杆按实际面板尺寸映射。": "Add nodes and members within four fixed boundary anchors. Tower-body types rotate to four faces; diaphragms and tower-head ribs map to the actual panel dimensions.",
  "在四个固定边界关键点内编辑既有节点和杆件。塔身类型自动旋转为四个侧面；横隔和塔头肋杆按实际面板尺寸映射。": "Edit existing nodes and members within four fixed boundary anchors. Tower-body types rotate to four faces; diaphragms and tower-head ribs map to the actual panel dimensions.",
  "新建拓扑": "New Topology",
  "复制当前拓扑": "Duplicate Current Topology",
  "删除当前拓扑": "Delete Current Topology",
  "已有构件模板": "Existing Component Template",
  "以模板新建草稿": "Create Draft from Template",
  "模板保留原节点、杆件及角色，新类型使用独立编码。": "The template preserves nodes, members, and roles; the new type uses an independent code.",
  "已定义拓扑": "Defined Topologies",
  "构件范围": "Component Scope",
  "类型名称": "Type Name",
  "说明": "Description",
  "确认添加到构件库": "Confirm Add to Component Library",
  "确认更新构件库": "Confirm Component Library Update",
  "拓扑绘制工具": "Topology Drawing Tools",
  "参数化构件拓扑画布": "Parametric Component Topology Canvas",
  "选择/拖动": "Select / Drag",
  "撤回": "Undo",
  "添加节点": "Add Node",
  "删除节点": "Delete Node",
  "连接杆件": "Connect Member",
  "新杆件/选中杆件角色": "New / Selected Member Role",
  "主材": "Main Member",
  "斜材": "Diagonal Member",
  "辅材": "Secondary Member",
  "校核拓扑": "Validate Topology",
  "杆件分点定位": "Member-Fraction Positioning",
  "参考杆件": "Reference Member",
  "分子": "Numerator",
  "分母": "Denominator",
  "按分点插入并切割": "Insert at Fraction and Split",
  "约束选中节点": "Constrain Selected Node",
  "先选择参考杆件，再输入分数。": "Select a reference member, then enter the fraction.",
  "删除节点：启用删除节点工具后点击内部节点；边界关键点不可删除。精确分点：选择参考杆件并输入分子/分母，可插入并自动切割杆件，或约束当前选中节点。": "Delete nodes by enabling the Delete Node tool and clicking an internal node; boundary anchors cannot be deleted. For exact positioning, select a reference member and enter a numerator/denominator to insert and split, or constrain the selected node.",
  "节点": "Nodes",
  "节点可采用杆件分点、两线交点或自由 u、v 定位；受约束节点的 u、v 为当前画布等效值。": "Nodes may use member fractions, line intersections, or free u/v positioning. For constrained nodes, u/v are equivalent values for the current canvas.",
  "按顺序自动编号": "Renumber Sequentially",
  "节点标号": "Node ID",
  "定位方式": "Positioning Method",
  "杆件": "Members",
  "杆件角色控制最终材料和截面映射。": "Member roles control final material and section mapping.",
  "增加杆件行": "Add Member Row",
  "起点": "Start Node",
  "终点": "End Node",
  "角色": "Role",
  "边界关键点": "Boundary Anchor",
  "内部节点": "Internal Node",
  "固定": "Fixed",
  "应用": "Apply",
  "解除约束": "Release Constraint",
  "自由 u、v": "Free u/v",
  "无可用构件模板": "No component template available",
  "无可用杆件": "No member available",
  "选择拓扑": "Select Topology",
  "尚无自定义拓扑": "No custom topology",
  "尚未定义自定义拓扑。": "No custom topology has been defined.",
  "新建拓扑后显示校核结果。": "Validation results appear after a topology is created.",
  "拓扑校核通过。": "Topology validation passed.",
  "新建或选择拓扑后设置杆件分点。": "Create or select a topology before setting a member fraction.",
  "选择杆件并输入精确分数；分数方向由起点指向终点。": "Select a member and enter an exact fraction; the direction runs from the start node to the end node.",
  "分点必须满足0＜分子＜分母，且分子、分母均为整数。": "The fraction must satisfy 0 < numerator < denominator, and both values must be integers.",
  "边界关键点不能删除。": "Boundary anchors cannot be deleted.",
  "点击内部节点将其删除。": "Click an internal node to delete it.",
  "拓扑草稿尚未确认加入构件库": "The topology draft has not been confirmed in the component library.",
  "拓扑已加入构件库，数据库尚未保存": "The topology has been added to the component library but not saved to the database.",
  "塔身节段": "Tower-Body Segment",
  "塔头侧面肋杆": "Tower-Head Side Rib",
  "塔头顶面/底面肋杆": "Tower-Head Top/Bottom Rib"
});

const DYNAMIC_EN_REPLACEMENTS = [
  ["运行时长 ", "Elapsed "],
  ["数值格式错误：", "Invalid numeric format: "],
  ["直接进入 case", "Directly enters case"],
  ["塔型模板、塔位端点、挂点、线缆、每跨、绝缘子和边界条件写入生成的 JSON case。", "Tower templates, tower/terminal points, attachment points, cables, span parameters, insulators, and boundary conditions are written into the generated JSON case."],
  ["塔型库层", "Tower library layer"],
  ["输电塔杆件", "Transmission tower members"],
  ["塔身节段、塔头横担、塔头腹杆对应塔型库配置；当前用于保存和校核输入。", "Tower Body segments, Tower Head crossarms, and Tower Head bracing map to tower-library configuration; currently used to save and check inputs."],
  ["Tower Body节段、Tower Head横担、Tower Head腹杆对应塔型库配置；当前用于保存和校核输入。", "Tower Body segments, Tower Head crossarms, and Tower Head bracing map to tower-library configuration; currently used to save and check inputs."],
  ["Tower Body节段、Tower Head横担、Tower Head腹杆对应Tower Type库配置；当前用于保存和校核输入。", "Tower Body segments, Tower Head crossarms, and Tower Head bracing map to tower-library configuration; currently used to save and check inputs."],
  ["实际建模", "Actual modeling"],
  ["静态塔库", "Static tower library"],
  ["case 中的 static_dir 指向 batch_build/tower_types 下的塔型 CSV 库，Abaqus 建模读取该库。", "static_dir in case points to the tower-type CSV library under batch_build/tower_types; Abaqus modeling reads that library."],
  ["约束", "Constraint"],
  ["有效性边界", "Validity boundary"],
  ["若要让杆件表直接改变塔身几何，需要先生成新的塔型库，再让塔型模板引用该目录。", "To make member tables directly change Tower Body geometry, first generate a new tower library, then reference that directory from the tower template."],
  ["若要让杆件表直接改变Tower Body几何，需要先生成新的塔型库，再让塔型模板引用该目录。", "To make member tables directly change Tower Body geometry, first generate a new tower library, then reference that directory from the tower template."],
  ["若要让杆件表直接改变Tower Body几何，需要先生成新的Tower Type库，再让Tower Type模板引用该目录。", "To make member tables directly change Tower Body geometry, first generate a new tower library, then reference that directory from the tower template."],
  ["Excel 字段与程序入口", "Excel Fields and Program Entry Points"],
  ["输入内容", "Input Content"],
  ["WebUI 表", "WebUI Table"],
  ["程序入口", "Program Entry"],
  ["当前作用", "Current Role"],
  ["工程名、模型名、风向、风速", "Project name, model name, wind direction, wind speed"],
  ["直接写入 case", "Directly written to case"],
  ["塔型模板、塔位、端点、挂点", "Tower template, tower positions, terminals, attachment points"],
  ["导线、地线、每跨、绝缘子、边界", "Conductors, ground wires, span parameters, insulators, boundaries"],
  ["塔身节段、塔头横担、腹杆", "Tower Body segments, Tower Head crossarms, bracing"],
  ["Tower Body节段、Tower Head横担、腹杆", "Tower Body segments, Tower Head crossarms, bracing"],
  ["保存输入，后续接塔型库生成", "Save inputs; later connected to tower-library generation"],
  ["控制点名称", "Control Point Name"],
  ["全局 X 坐标 m", "Global X Coordinate m"],
  ["全局 Y 坐标 m", "Global Y Coordinate m"],
  ["全局 Z 坐标 m", "Global Z Coordinate m"],
  ["塔型", "Tower Type"],
  ["输电线端点铰接", "Transmission-line terminal hinge"],
  ["塔脚固接", "Tower base fixed"],
  ["塔侧绝缘子", "Tower-side insulator"],
  ["塔腿", "Tower Leg"],
  ["塔身", "Tower Body"],
  ["塔头", "Tower Head"],
  ["横隔", "Diaphragm"],
  ["导线横担", "Conductor Crossarm"],
  ["地线支架", "Ground-Wire Support"],
  ["侧面肋杆", "Side Rib"],
  ["顶面/底面肋杆", "Top/Bottom Rib"],
  ["侧面类型", "Side Type"],
  ["平面类型", "Plan Type"],
  ["类型", "Type"],
  ["序号", "No."],
  ["示意图", "Schematic"],
  ["新增塔型名称", "New Tower Type Name"]
];

Object.assign(EN, {
  "示例": "Example",
  "作用：": "Role:",
  "填写：": "Input:",
  "示例：": "Example:",
  "使用塔线布置中的端点和塔位高程作为地表控制点，程序把风点投影到线路折线后按沿线距离插值得到地面高程 h(x,y)。": "Uses terminal and tower elevations from the tower-line layout as terrain control points. The program projects wind points onto the route polyline and interpolates ground elevation h(x,y) by route distance.",
  "填写塔线布置中的 TERM_L、各塔位、TERM_R 的 x、y、z；其中 z 表示该控制点地面高程。若启用规范修正，再填写山顶/坡顶控制点、H、Lu、Ld、slope。": "Enter x, y, z for TERM_L, each tower, and TERM_R in tower-line layout; z is the ground elevation at that control point. If code correction is enabled, also enter crest control point, H, Lu, Ld, and slope.",
  "TERM_L(-400,0,0)，T1(0,0,20)，T2(350,0,80)，T3(700,0,40)，TERM_R(1100,0,0)。若风点全局高度 Z=120 m，插值得 h=60 m，则 z_rel=60 m。": "TERM_L(-400,0,0), T1(0,0,20), T2(350,0,80), T3(700,0,40), TERM_R(1100,0,0). If a wind point has global height Z=120 m and the interpolated h=60 m, then z_rel=60 m.",
  "按工况类型切换参数界面。": "Switch parameter panels by wind case type.",
  "随机风场工况类型": "Stochastic Wind Case Type",
  "普通强风": "Normal Strong Wind",
  "台风": "Typhoon",
  "台风全过程": "Full Typhoon Process",
  "风时程总时长 s": "Total Wind Time-History Duration s",
  "生成脉动风速时程的总长度。": "Total duration of the generated fluctuating wind-speed time history.",
  "时间步长 s": "Time Step s",
  "风速和风荷载时程的离散时间间隔。": "Discrete time interval for wind-speed and wind-load time histories.",
  "导地线风荷载点合并数": "Conductor/Ground-Wire Load Point Group Size",
  "每多少个导地线单元合并为一个等效风荷载点。": "Number of conductor/ground-wire elements merged into one equivalent wind-load point.",
  "空间相干模型": "Spatial Coherence Model",
  "相干模型": "Coherence Model",
  "Davenport 指数相干模型": "Davenport Exponential Coherence Model",
  "Ma2020 Davenport C=16 相干": "Ma2020 Davenport C=16 Coherence",
  "Davenport C=16 相干": "Davenport C=16 Coherence",
  "Davenport 指数型各向异性相干": "Davenport Exponential Anisotropic Coherence",
  "旧版 Davenport 各向异性相干": "Legacy Davenport Anisotropic Coherence",
  "控制不同风点脉动风速的空间相关性。": "Controls spatial correlation of fluctuating wind speed at different wind points.",
  "竖向距离采用局部离地高度": "Use Local Height Above Ground for Vertical Distance",
  "采用": "Enabled",
  "山区风建议采用局部离地高度差，而不是全局 Z 坐标差。": "For mountainous wind, use local height-above-ground difference instead of global Z-coordinate difference.",
  "相干衰减长度 m": "Coherence Decay Length m",
  "旧版相干长度 m": "Legacy Coherence Length m",
  "主风向": "Along-Wind",
  "横风向": "Cross-Wind",
  "竖向": "Vertical",
  "分别控制主风向、横风向和竖向距离对相干性的衰减强度。": "Controls how along-wind, cross-wind, and vertical distances attenuate coherence.",
  "相干衰减系数": "Coherence Decay Coefficient",
  "Davenport C": "Davenport C",
  "相干衰减系数 C": "Coherence Decay Coefficient C",
  "默认 C=16。": "Default: C=16.",
  "Davenport 相干函数衰减参数。": "Davenport coherence decay parameter.",
  "数值越大，相干性随频率和距离衰减越快。": "Larger values make coherence decay faster with frequency and distance.",
  "参考高度顺风向湍流强度": "Along-Wind Turbulence Intensity at Reference Height",
  "用于计算 Iu(z)。": "Used to compute Iu(z).",
  "用于计算 Iu(z) 诊断值。": "Used to compute diagnostic Iu(z).",
  "湍流强度高度衰减指数": "Turbulence-Intensity Height Decay Exponent",
  "控制湍流强度随高度增加而衰减的速度。": "Controls the decay rate of turbulence intensity with increasing height.",
  "竖向/顺风向湍流强度比": "Vertical/Along-Wind Turbulence Intensity Ratio",
  "用于由 Iu 推算 Iw。": "Used to derive Iw from Iu.",
  "参考顺风向积分尺度 m": "Reference Along-Wind Integral Length Scale m",
  "参考高度处的顺风向湍流积分尺度。": "Along-wind turbulence integral length scale at the reference height.",
  "保留为旧版谱诊断参数；普通强风默认谱能量由摩阻风速控制。": "Kept as a legacy-spectrum diagnostic parameter; normal strong-wind spectrum energy is controlled by friction velocity.",
  "积分尺度高度变化指数": "Integral-Scale Height Variation Exponent",
  "控制积分尺度随高度变化。": "Controls variation of integral length scale with height.",
  "竖向/顺风向积分尺度比": "Vertical/Along-Wind Integral Scale Ratio",
  "用于由 Lu 推算 Lw。": "Used to derive Lw from Lu.",
  "顺风向脉动风谱": "Along-Wind Fluctuating Wind Spectrum",
  "Kaimal 顺风向风速谱": "Kaimal Along-Wind Velocity Spectrum",
  "Ma2020 Kaimal 谱": "Ma2020 Kaimal Spectrum",
  "Kaimal 谱": "Kaimal Spectrum",
  "旧版 Iu/Lu Kaimal 谱": "Legacy Iu/Lu Kaimal Spectrum",
  "旧版低频增强 Kaimal 谱": "Legacy Low-Frequency-Enhanced Kaimal Spectrum",
  "台风修正 Kaimal 谱": "Legacy Low-Frequency-Enhanced Kaimal Spectrum",
  "von Karman 谱": "von Karman Spectrum",
  "用户自定义谱": "User-Defined Spectrum",
  "用于生成顺风向脉动风速 u(t)。": "Used to generate along-wind fluctuating wind speed u(t).",
  "竖向脉动风谱": "Vertical Fluctuating Wind Spectrum",
  "用于生成竖向脉动风速 w(t)。": "Reserved field; stochastic generation uses along-wind scalar wind only.",
  "台风谱低频能量增益": "Legacy Low-Frequency Energy Gain",
  "低频能量增益": "Low-Frequency Energy Gain",
  "仅顺风向选择台风修正 Kaimal 谱时使用。": "Used only by the legacy low-frequency-enhanced Kaimal branch.",
  "仅旧版低频增强 Kaimal 分支使用。": "Used only by the legacy low-frequency-enhanced Kaimal branch.",
  "台风谱积分尺度放大系数": "Legacy Integral-Scale Amplification Factor",
  "积分尺度放大系数": "Integral-Scale Amplification Factor",
  "Davenport 指数型各向异性相干模型": "Davenport Exponential Anisotropic Coherence Model",
  "公式：": "Formula:",
  "含义：": "Meaning:",
  "默认：": "Default:",
  "按主风向旋转后的水平距离和局部离地高度差计算空间相干衰减；当前程序对顺风向和竖向脉动使用同一相干模型。": "Computes spatial coherence decay from horizontal distance after along-wind rotation and local height-above-ground difference. The stochastic branch generates along-wind scalar wind only.",
  "默认 lambda_x=16，lambda_y=8，lambda_z=10，alpha=12。": "Defaults: lambda_x=16, lambda_y=8, lambda_z=10, alpha=12.",
  "在 Kaimal 谱基础上增强低频能量，用于台风风场工程化模拟。": "Legacy low-frequency enhancement; not a typhoon wind-field model.",
  "当前默认台风谱增益=1.5，台风积分尺度系数=1.5。": "Current defaults: gain=1, integral-scale factor=1.",
  "竖向 Kaimal 谱": "Vertical Kaimal Spectrum",
  "竖向脉动风谱，使用 Iw 和 Lw。": "Reserved field; not used by current stochastic load generation.",
  "默认 Iw=Iw_ratio*Iu，Lw=Lw_ratio*Lu。": "Internal defaults only.",
  "随机风场示意图": "Stochastic Wind Field Schematic",
  "随机风场Schematic": "Stochastic Wind Field Schematic",
  "台风参数": "Typhoon Parameters",
  "台风全过程参数": "Full Typhoon Process Parameters",
  "该工况参数界面暂未修改。": "This wind-case parameter panel is not modified yet.",
  "开阔地强风算例参数。": "Open-terrain strong-wind example parameter.",
  "算例默认参数。": "Example default parameter.",
  "当前工况基础参数": "Current Case Base Parameters",
  "当前工况风向角。": "Wind direction angle of the current case.",
  "普通强风参考高度处平均风速。": "Mean wind speed at the normal strong-wind reference height.",
  "普通强风平均风速剖面类型。": "Mean-wind profile type for normal strong wind.",
  "普通强风剖面使用；台风仅在对数律缩放时使用。": "Used by the normal strong-wind profile; used by typhoon cases only for log-law scaling.",
  "普通强风对数律和 Kaimal 谱使用；台风仅在对数律缩放时使用。": "Used by normal strong-wind log-law and Kaimal spectrum; used by typhoon cases only for log-law scaling.",
  "普通强风对数律和 Kaimal 谱使用。": "Used by normal strong-wind log-law and Kaimal spectrum.",
  "普通强风选择 powerlaw 剖面时使用。": "Used when normal strong wind selects the power-law profile.",
  "普通强风参数": "Normal Strong-Wind Parameters",
  "阶段默认表": "Stage Default Table",
  "高度修正表": "Height-Correction Table",
  "constant_stage 直接使用阶段平均风速；loglaw_scaled 按高度修正。": "constant_stage uses the stage mean wind speed directly; loglaw_scaled applies height correction.",
  "路径模式": "Track Mode",
  "直线路径": "Straight Track",
  "CSV 路径": "CSV Track",
  "CSV 路径文件": "CSV Track File",
  "直线路径使用界面参数；CSV 路径从文件读取中心位置、气压、移速和纬度时程。": "Straight track uses the form inputs; CSV track reads center position, pressure, translation speed, and latitude time histories from a file.",
  "至少包含 time_s、center_x_m、center_y_m；可选 pc_hpa、vfmax_kmh、lat_deg。": "Must include at least time_s, center_x_m, and center_y_m; optional columns are pc_hpa, vfmax_kmh, and lat_deg.",
  "直线路径台风中心初始平面坐标。": "Initial planar coordinates of the typhoon center for a straight track.",
  "直线路径中心移动方向角。": "Movement direction angle of the center for a straight track.",
  "直线路径使用；CSV 缺少 vfmax_kmh 列时作为缺省值。": "Used by a straight track; also used as the default when the CSV lacks vfmax_kmh.",
  "直线路径使用；CSV 缺少 pc_hpa 列时作为缺省值。": "Used by a straight track; also used as the default when the CSV lacks pc_hpa.",
  "直线路径使用；CSV 缺少 lat_deg 列时作为缺省值。": "Used by a straight track; also used as the default when the CSV lacks lat_deg.",
  "CSV 路径模式必须填写路径文件。": "A CSV track file is required when CSV track mode is selected.",
  "普通强风固定风向角。": "Fixed wind direction angle for normal strong wind.",
  "阶段风向 deg": "Stage Wind Direction deg",
  "五阶段台风当前阶段的固定风向角。": "Fixed wind direction angle for the selected five-stage typhoon phase.",
  "初始风点方向 deg": "Initial Wind-Point Direction deg",
  "台风全过程用于生成等效风点和初始方向标识；实际平均风向由路径模型随时间计算。": "The full-process typhoon case uses this for equivalent wind-point generation and initial direction labeling; the actual mean wind direction is computed over time by the track model.",
  "风时程总时长 s": "Wind Time-History Duration s",
  "生成脉动风速时程的总长度。": "Total duration of the generated fluctuating wind-speed time history.",
  "时间步长 s": "Time Step s",
  "风速和风荷载时程的离散时间间隔。": "Discrete time interval for wind-speed and wind-load time histories.",
  "风速和风荷载时程离散间隔。": "Discrete time interval for wind-speed and wind-load time histories.",
  "截断频率 Hz": "Cutoff Frequency Hz",
  "谱表示法最高频率。": "Maximum frequency used by the spectral representation.",
  "随机种子": "Random Seed",
  "控制普通强风随机相位，可复现同一风速时程。": "Controls the random phase for normal strong wind and reproduces the same wind-speed time history.",
  "用于 INP 的台风阶段": "Typhoon Stage for INP",
  "multistage_typhoon.m 每次按选定阶段生成风速、风荷载和对应 INP。": "multistage_typhoon.m generates wind speed, wind load, and the corresponding INP for the selected stage.",
  "单阶段时长 s": "Single-Stage Duration s",
  "每一阶段平稳台风脉动风速时程长度。": "Length of the stationary typhoon fluctuating wind-speed time history for one stage.",
  "控制三分量随机相位，可复现同一阶段风场。": "Controls the three-component random phase and reproduces the same stage wind field.",
  "均值剖面模式": "Mean Profile Mode",
  "阶段均值常数": "Stage Mean Constant",
  "对数律缩放": "Log-Law Scaling",
  "湍流强度来源": "Turbulence Intensity Source",
  "顺风向湍流强度 Iu 的来源。": "Source of along-wind turbulence intensity Iu.",
  "横风/顺风湍流强度比": "Cross-Wind/Along-Wind Turbulence Intensity Ratio",
  "竖向/顺风湍流强度比": "Vertical/Along-Wind Turbulence Intensity Ratio",
  "横向相干衰减 Cy": "Lateral Coherence Decay Cy",
  "竖向相干衰减 Cz": "Vertical Coherence Decay Cz",
  "阶段指数相干函数横向衰减系数。": "Lateral decay coefficient for the stage exponential coherence function.",
  "阶段指数相干函数竖向衰减系数。": "Vertical decay coefficient for the stage exponential coherence function.",
  "总时长 h": "Total Duration h",
  "holland_track.m 的全过程模拟时长。": "Total simulation duration for holland_track.m.",
  "统计窗口 s": "Statistical Window s",
  "慢变平均风速和湍流参数更新窗口。": "Update window for slowly varying mean wind speed and turbulence parameters.",
  "窗口渐变时间 s": "Window Ramp Duration s",
  "相邻准平稳窗口余弦拼接时间。": "Cosine transition duration between adjacent quasi-stationary windows.",
  "控制各窗口三分量随机相位，可复现全过程风场。": "Controls the three-component random phase in each window and reproduces the full-process wind field.",
  "初始中心 x y m": "Initial Center x y m",
  "路径方向 deg": "Track Direction deg",
  "移速 km/h": "Translation Speed km/h",
  "中心气压 hPa": "Central Pressure hPa",
  "环境气压 hPa": "Ambient Pressure hPa",
  "外围环境气压。": "Outer ambient pressure.",
  "纬度 deg": "Latitude deg",
  "地表折减系数": "Surface Reduction Factor",
  "梯度风到 10 m 风速的折减。": "Reduction from gradient wind to 10 m wind speed.",
  "叠加平移风": "Add Translation Wind",
  "启用": "Enabled",
  "将台风平移速度投影叠加到近地风。": "Adds the projected typhoon translation speed to near-surface wind.",
  "10 m 常值": "10 m Constant",
  "全过程平均风沿高度变化方式。": "Height variation mode for full-process mean wind.",
  "区域窗口内指数相干函数横向衰减系数。": "Lateral decay coefficient for the exponential coherence function in each regional window.",
  "区域窗口内指数相干函数竖向衰减系数。": "Vertical decay coefficient for the exponential coherence function in each regional window.",
  "仅生成风速时程（m/s）；风荷载在下一页面由该风速结果换算。": "Regenerates wind-speed and wind-load data for the current case and overwrites the previous wind-load output in this project; normal strong wind, typhoon, and full-process typhoon share this button.",
  "生成风速时程后，可查看该结果的功率谱对比。": "After wind-load generation, inspect the along-wind PSD and wind-speed time history at the selected point.",
  "生成风荷载后，可查看风谱、相干函数和指定点位风速时程。": "After generating wind loads, inspect spectra, coherence functions, and wind-speed time histories at selected points.",
  "风荷载施加公式": "Wind Load Application Formula",
  "完整二次风荷载": "Full Quadratic Wind Load",
  "二次脉动增量风荷载": "Quadratic Fluctuation Increment Wind Load",
  "线性化脉动风荷载": "Linearized Fluctuation Wind Load",
  "决定最终写入 Abaqus 动力步的风荷载时程。": "Determines the wind-load time history finally written into the Abaqus dynamic step.",
  "分类荷载修正系数": "Category Load Correction Factors",
  "输电塔": "Transmission Tower",
  "导线": "Conductor",
  "地线": "Ground Wire",
  "绝缘子": "Insulator",
  "分别作用于输电塔、导线、地线和绝缘子风荷载。": "Applied separately to wind loads on tower, conductor, ground wire, and insulator.",
  "直接施加完整瞬时风荷载；未单独施加静风平衡步时可使用。": "Applies the full instantaneous wind load directly. Use when no separate static wind equilibrium step is applied.",
  "塔身角钢阻力系数": "Tower Body Angle-Steel Drag Coefficient",
  "用于角钢塔身构件。": "Used for angle-steel tower body members.",
  "塔身圆管阻力系数": "Tower Body Circular-Tube Drag Coefficient",
  "用于圆管或圆钢构件。": "Used for circular tube or round steel members.",
  "塔身默认阻力系数": "Tower Body Default Drag Coefficient",
  "无法识别截面类型时使用。": "Used when section type cannot be identified.",
  "导线阻力系数": "Conductor Drag Coefficient",
  "用于一般导线。": "Used for ordinary conductors.",
  "小直径导线阻力系数": "Small-Diameter Conductor Drag Coefficient",
  "导线直径小于阈值时使用。": "Used when conductor diameter is smaller than the threshold.",
  "地线阻力系数": "Ground-Wire Drag Coefficient",
  "用于地线。": "Used for ground wires.",
  "绝缘子阻力系数": "Insulator Drag Coefficient",
  "用于绝缘子串。": "Used for insulator strings.",
  "小直径判定阈值 m": "Small-Diameter Threshold m",
  "用于区分一般导线和小直径导线。": "Used to distinguish ordinary and small-diameter conductors.",
  "三维交互式风荷载加载位置示意图": "3D Interactive Wind Load Application Position Schematic",
  "输电塔风荷载点": "Tower Wind Load Point",
  "导线风荷载点": "Conductor Wind Load Point",
  "地线风荷载点": "Ground-Wire Wind Load Point",
  "绝缘子风荷载点": "Insulator Wind Load Point",
  "执行模态分析和动力响应分析。": "Run modal analysis and dynamic response analysis.",
  "分析参数": "Analysis Parameters",
  "模态阶数": "Number of Modes",
  "单塔模态和体系模态共用。": "Shared by single-tower modal and system modal analysis.",
  "作业名": "Job Name",
  "留空时由后端按任务类型生成。": "Leave blank to let the backend generate it from task type.",
  "已有 ODB": "Existing ODB",
  "用于已有计算结果时跳过 Abaqus 求解。": "Skip Abaqus solving when existing calculation results are available.",
  "单塔模态": "Single-Tower Modal",
  "体系模态": "System Modal",
  "查看现有 CSV 结果，并保留报告导出入口。": "View existing CSV results and keep report export entry points.",
  "结果查看": "Result Viewer",
  "模型汇总": "Model Summary",
  "查看 CSV": "View CSV",
  "读取 batch_artifact_summary.csv。": "Read batch_artifact_summary.csv.",
  "模态频率": "Modal Frequencies",
  "读取 modal_frequencies.csv。": "Read modal_frequencies.csv.",
  "响应摘要": "Response Summary",
  "读取 summary_metrics.csv。": "Read summary_metrics.csv.",
  "报告导出": "Report Export",
  "报告导出预留": "Report Export Reserved",
  "后续接入 HTML、Word 或 PDF 报告。": "Reserved for later HTML, Word, or PDF report generation.",
  "设置模态分析、单工况风振分析、批量风振分析和易损性样本分析参数。": "Configure modal analysis, single-case wind-vibration analysis, batch wind-vibration analysis, and fragility sample analysis.",
  "保存分析设置": "Save Analysis Settings",
  "工况基本信息": "Case Information",
  "分析类型": "Analysis Type",
  "模态分析": "Modal Analysis",
  "单工况风振分析": "Single-Case Wind-Vibration Analysis",
  "批量风振分析": "Batch Wind-Vibration Analysis",
  "易损性样本分析": "Fragility Sample Analysis",
  "批量和易损性样本当前保存配置；计算入口沿用单工况风振任务。": "Batch and fragility sample modes currently save configuration; calculation uses the single-case wind-vibration task entry.",
  "模态阶数": "Number of Modes",
  "用于 Frequency / Lanczos 模态提取。": "Used for Frequency / Lanczos modal extraction.",
  "留空时由后端按任务类型生成。": "Leave blank to let the backend generate it by task type.",
  "用于已有计算结果时跳过 Abaqus 求解。": "Skip Abaqus solving when existing results are available.",
  "风场与风荷载参数": "Wind Field and Wind Load Parameters",
  "Uref 参考风速 m/s": "Uref Reference Wind Speed m/s",
  "写入 analysis_config.json。": "Written to analysis_config.json.",
  "zref 参考高度 m": "zref Reference Height m",
  "用于平均风剖面和结果记录。": "Used for mean wind profile and result records.",
  "theta 风向角 deg": "theta Wind Direction deg",
  "保存 Fx(t)=F(t)cos(theta)，Fy(t)=F(t)sin(theta)。": "Save Fx(t)=F(t)cos(theta), Fy(t)=F(t)sin(theta).",
  "duration 总时长 s": "duration Total Duration s",
  "风速和风荷载时程长度。": "Length of wind-speed and wind-load time histories.",
  "dt 采样间隔 s": "dt Sampling Interval s",
  "风速和响应采样间隔。": "Sampling interval for wind speed and response.",
  "seed 随机种子": "seed Random Seed",
  "用于可重复随机风场。": "Used for reproducible stochastic wind fields.",
  "terrain_type 地形类型": "terrain_type Terrain Type",
  "与荷载模块保持一致。": "Keep consistent with the load module.",
  "terrain_factor 地形修正系数": "terrain_factor Terrain Correction Factor",
  "缺省为 1。": "Default is 1.",
  "spectrum_type 风速谱": "spectrum_type Wind Spectrum",
  "保存到分析配置。": "Saved to analysis configuration.",
  "coherence_type 相干函数": "coherence_type Coherence Function",
  "阻尼参数": "Damping Parameters",
  "阻尼模式": "Damping Mode",
  "简化模式": "Simplified Mode",
  "高级模式": "Advanced Mode",
  "高级模式保留分部件阻尼和连接阻尼。": "Advanced mode keeps component damping and connector damping.",
  "整体阻尼比 xi_global": "Global Damping Ratio xi_global",
  "简化模式默认 0.02。": "Default is 0.02 in simplified mode.",
  "塔身/导线/地线阻尼比": "Tower/Conductor/Ground-Wire Damping Ratios",
  "高级模式使用。": "Used by advanced mode.",
  "连接/绝缘子阻尼 c_connector": "Connector/Insulator Damping c_connector",
  "缺省为空，不伪造连接阻尼。": "Blank by default; connector damping is not fabricated.",
  "Rayleigh 目标频率 f1/f2 Hz": "Rayleigh Target Frequencies f1/f2 Hz",
  "自动计算 alpha、beta。": "Automatically compute alpha and beta.",
  "Abaqus 动力步参数与输出请求": "Abaqus Dynamic Step Parameters and Output Requests",
  "动力步默认开启。": "Enabled by default for the dynamic step.",
  "时间步 initial/min/max": "Time Step initial/min/max",
  "Dynamic / Implicit 时间步控制。": "Time-step control for Dynamic / Implicit.",
  "积分控制": "Integration Control",
  "保存到 abaqus_job_config.json。": "Saved to abaqus_job_config.json.",
  "求解器类型": "Solver Type",
  "默认 Standard。": "Default is Standard.",
  "风荷载平滑加载时间 s": "Wind Load Ramp Time s",
  "用于风荷载幅值平滑。": "Used to smooth wind-load amplitude.",
  "场输出间隔": "Field Output Interval",
  "写入 output_request_config.json。": "Written to output_request_config.json.",
  "历史输出间隔": "History Output Interval",
  "剔除初始过渡段 s": "Discard Initial Transient s",
  "从 Abaqus ODB 或已有 CSV 生成标准化响应、最不利位置、易损性和韧性输入表。": "Generate standardized response, critical-location, fragility, and resilience input tables from Abaqus ODB or existing CSV files.",
  "刷新结果": "Refresh Results",
  "Abaqus 作业名": "Abaqus Job Name",
  "留空时使用项目最近一次作业。": "Leave blank to use the latest project job.",
  "ODB 路径": "ODB Path",
  "留空时使用 manifest 中的 last_odb；不存在时仍生成标准空表并记录原因。": "Leave blank to use last_odb in the manifest; standard empty tables are still generated and the reason is recorded when it does not exist.",
  "统计 mean、RMS、峰值前先剔除该时段。": "Discard this segment before computing mean, RMS, and peak values.",
  "最不利位置 CSV": "Critical Locations CSV",
  "易损性数据集": "Fragility Dataset",
  "韧性输入表": "Resilience Input Table",
  "响应总览": "Response Overview",
  "塔级响应排名": "Tower Response Ranking",
  "最不利位置识别 Top 10": "Critical Location Identification Top 10",
  "标准结果表预览": "Standard Result Table Preview",
  "节点响应": "Node Response",
  "位移、速度、加速度统计。": "Displacement, velocity, and acceleration statistics.",
  "杆件响应": "Member Response",
  "应力、应变、截面力、轴力和 DCR 接口。": "Stress, strain, section force, axial force, and DCR interfaces.",
  "导线响应": "Conductor Response",
  "跨中位移、加速度、张力、摆角和净空接口。": "Midspan displacement, acceleration, tension, swing-angle, and clearance interfaces.",
  "地线响应": "Ground-Wire Response",
  "地线对应响应。": "Ground-wire response.",
  "连接点响应": "Connection Response",
  "横担端部、绝缘子或 coupling 点响应。": "Crossarm-end, insulator, or coupling-point response.",
  "基础/塔脚响应": "Foundation/Tower-Foot Response",
  "塔脚反力、拔起力、压力和倾覆矩。": "Tower-foot reaction, uplift, compression, and overturning moment.",
  "暂无数据。": "No data.",
  "状态": "Status",
  "标准表数量": "Standard Tables",
  "警告": "Warnings",
  "缺失变量": "Missing Variables",
  "未生成": "Not Generated",
  "分析设置已保存到本机草稿；提交任务时会写入项目 input 目录。": "Analysis settings saved as a local draft; task submission writes them to the project input directory.",
  "台风修正 Kaimal": "Legacy Low-Frequency-Enhanced Kaimal",
  "Davenport 各向异性相干": "Davenport Anisotropic Coherence",
  "分析模块只设置生成分析 INP 需要的参数；风场、地形和风荷载由荷载模块生成结果继承。": "The analysis module only sets parameters needed to generate analysis INP files; wind field, terrain, and wind load are inherited from the load module results.",
  "风荷载来源": "Wind Load Source",
  "来源": "Source",
  "继承荷载模块生成结果": "Inherit Load Module Results",
  "分析任务读取项目中的荷载配置、已保存的风荷载时程文件，不在本页重复输入风速、风向、地形、谱和相干参数。": "The analysis task reads load configuration, saved wind-force time-history files from the project; wind speed, direction, terrain, spectrum, and coherence are not entered again here.",
  "风向分解": "Wind Direction Decomposition",
  "X / Y 双向分量": "X / Y Components",
  "提交分析时在配置中记录 Fx(t)=F(t)cos(theta)，Fy(t)=F(t)sin(theta)，theta 取自荷载模块。": "Analysis submission records Fx(t)=F(t)cos(theta), Fy(t)=F(t)sin(theta); theta comes from the load module.",
  "切换模式后，仅对应参数可以编辑。": "After switching mode, only the corresponding parameters are editable.",
  "整体阻尼比": "Global Damping Ratio",
  "简化模式使用。": "Used in simplified mode.",
  "塔身阻尼比": "Tower Damping Ratio",
  "导线阻尼比": "Conductor Damping Ratio",
  "地线阻尼比": "Ground-Wire Damping Ratio",
  "连接或绝缘子阻尼": "Connector or Insulator Damping",
  "高级模式使用；留空表示不施加附加连接阻尼。": "Used in advanced mode; blank means no additional connector damping.",
  "目标频率": "Target Frequencies",
  "频率 1": "Frequency 1",
  "频率 2": "Frequency 2",
  "用于自动计算 Rayleigh 阻尼系数。": "Used to automatically compute Rayleigh damping coefficients.",
  "总时长": "Total Duration",
  "动力时程分析总时长。": "Total duration of the dynamic time-history analysis.",
  "时间步": "Time Step",
  "初始": "Initial",
  "最小": "Minimum",
  "最大": "Maximum",
  "仅保留必要的时间步输入，其余求解控制采用 Abaqus 默认。": "Only necessary time-step inputs are kept; other solver controls use Abaqus defaults.",
  "剔除初始过渡段": "Discard Initial Transient",
  "生成单塔模态 INP": "Generate Single-Tower Modal INP",
  "生成体系模态 INP": "Generate System Modal INP",
  "生成风振分析 INP": "Generate Wind-Vibration INP",
  "项目 INP 文件": "Project INP File",
  "可选择本界面生成的 INP 或项目目录下已有 INP。": "Select an INP generated on this page or an existing INP in the project directory.",
  "上传 INP 文件": "Upload INP File",
  "上传后保存到当前项目 analysis/uploaded_inp 目录。": "After upload, the file is saved to the current project's analysis/uploaded_inp directory.",
  "计算作业名": "Analysis Job Name",
  "留空时使用 INP 文件名。": "Leave blank to use the INP file name.",
  "提交 Abaqus 计算": "Submit Abaqus Analysis",
  "选择项目中的 INP 文件": "Select an INP file in the project",
  "文件读取失败。": "File read failed.",
  "只能上传 .inp 文件。": "Only .inp files can be uploaded.",
  "请先选择或上传 INP 文件。": "Select or upload an INP file first."
});

Object.assign(EN, {
  "CFD 荷载计算模式": "CFD Load Calculation Mode"
});

Object.assign(EN, {
  "塔身规范等效 + 瞬时水平风向": "Tower Code-Equivalent + Instantaneous Horizontal Direction",
  "塔身规范等效 + 瞬时三维风向": "Tower Code-Equivalent + Instantaneous 3D Direction",
  "该选择只作用于塔身规范等效荷载；导线和地线固定采用片段三维法向阻力模型，不再作为用户选项。": "This selection applies only to tower code-equivalent loads. Conductors and ground wires always use the segment 3D normal-drag model and are not user-selectable.",
  "仅作用于 stochastic_code 分支；CFD 分支只在荷载计算模式中选择塔身瞬时水平或三维风向。": "Only applies to the stochastic_code branch. In the CFD branch, the load mode only selects the tower instantaneous horizontal or 3D wind direction.",
  "CFD 分支：空气密度、塔身体型系数、挡风率和 phi/eta 表直接参与 CFD 风荷载转换。分类修正系数以及导线、地线、绝缘子阻力系数已写入等效荷载点/fragment CSV；修改这些参数后必须重新生成等效荷载点才会影响 CFD 荷载。塔身角钢/圆管阻力系数不参与 CFD 塔身规范等效转换。": "CFD branch: air density, tower shape coefficient, solidity ratio, and the phi/eta table directly affect CFD wind-load conversion. Category factors and conductor, ground-wire, and insulator drag coefficients are already stored in the equivalent load point / fragment CSV; after changing them, regenerate equivalent load points before they affect CFD loads. Tower angle/round member drag coefficients are not used by the CFD tower code-equivalent conversion.",
  "CFD 分支：空气密度、塔身体型系数、挡风率、phi/eta 表、分类荷载修正系数以及导线、地线、绝缘子阻力系数均由用户输入，并在本次 CFD 风速到风荷载转换中直接采用。塔身角钢/圆管阻力系数不参与 CFD 塔身规范等效转换。": "CFD branch: air density, tower shape coefficient, solidity ratio, the phi/eta table, category load factors, and conductor, ground-wire, and insulator drag coefficients are user inputs applied directly during the current CFD velocity-to-load conversion. Tower angle/round member drag coefficients are not used by the CFD tower code-equivalent conversion.",
  "随机风分支：本区参数参与随机风荷载生成；塔身规范等效模式使用体型系数和背风面降低系数，片段兼容模式使用构件阻力系数。": "Stochastic branch: these parameters participate in stochastic wind-load generation. The tower code-equivalent model uses the shape coefficient and leeward reduction; the fragment compatibility model uses member drag coefficients."
});

Object.assign(EN, {
  "参数化截面生成器": "Parametric Section Generator",
  "输入毫米尺寸，自动换算为 SI 参数并生成 Abaqus 截面。": "Enter dimensions in millimetres to derive SI properties and an Abaqus section.",
  "截面类型": "Section Type",
  "等边角钢": "Equal Angle",
  "不等边角钢": "Unequal Angle",
  "实心圆钢": "Solid Round",
  "圆管": "Circular Tube",
  "双角钢": "Double Angle",
  "截面名称（留空自动命名）": "Section Name (auto-generated if blank)",
  "例如 L90X8": "e.g. L90X8",
  "肢宽 b": "Leg Width b",
  "另一肢宽/外径 d": "Other Leg Width / Outer Diameter d",
  "厚度 t": "Thickness t",
  "双角钢净距 g": "Double-Angle Clear Spacing g",
  "生成并加入截面库": "Generate and Add to Section Library",
  "截面几何预览": "Section Geometry Preview",
  "截面积 A": "Area A",
  "惯性矩 I11": "Moment of Inertia I11",
  "惯性矩 I22": "Moment of Inertia I22",
  "扭转常数 J": "Torsional Constant J",
  "回转半径 r1 / r2": "Radii of Gyration r1 / r2",
  "线密度": "Mass per Length",
  "截面预览视图控制": "Section Preview View Controls",
  "缩小": "Zoom Out",
  "放大": "Zoom In",
  "复位": "Reset",
  "滚轮缩放；按住并拖动可平移视图；双击复位。视图交互不会修改截面尺寸。": "Use the wheel to zoom, drag to pan, and double-click to reset. View interaction does not change section dimensions.",
  "选择节点或杆件后点击“删除”；边界关键点不可删除。精确分点：选择参考杆件并输入分子/分母，可插入并自动切割杆件，或约束当前选中节点。": "Select a node or member and click Delete; boundary anchors cannot be deleted. For exact positioning, select a reference member and enter a numerator/denominator to insert and split, or constrain the selected node.",
  "选择节点或杆件后点击“删除”；边界关键点不可删除。“撤回”恢复当前拓扑最近一次编辑。精确分点仅用于约束当前选中节点。": "Select a node or member and click Delete; boundary anchors cannot be deleted. Undo restores the most recent edit to the current topology. Exact member fractions only constrain the selected node.",
  "选择节点或杆件后点击“删除”；边界关键点不可删除。“撤回”恢复当前拓扑最近一次编辑。精确分点可插入并自动切割杆件，也可约束当前选中节点。": "Select a node or member and click Delete; boundary anchors cannot be deleted. Undo restores the most recent edit to the current topology. Exact member fractions can insert and split a member automatically or constrain the selected node."
});

const ZH_TW_PHRASES = {
  "加载建模参数": "載入建模參數",
  "保存建模参数": "儲存建模參數",
  "建模参数未修改": "建模參數未修改",
  "塔方向角 °（auto=沿线路）": "塔方向角 °（auto=沿線路）",
  "塔方向角定义塔局部 +X 轴相对全局 +X 轴逆时针旋转角；输入 auto 时按相邻线路方向自动确定，直线塔横担将垂直线路。": "塔方向角定義塔局部 +X 軸相對全局 +X 軸逆時針旋轉角；輸入 auto 時按相鄰線路方向自動確定，直線塔橫擔將垂直線路。",
  "简体中文": "簡體中文",
  "繁体中文": "繁體中文",
  "皮肤": "皮膚",
  "深海蓝": "深海藍",
  "翡翠青": "翡翠青",
  "琥珀金": "琥珀金",
  "石墨灰": "石墨灰",
  "深色蓝黑": "深色藍黑",
  "浅色科技": "淺色科技",
  "白色工程": "白色工程",
  "深色翡翠": "深色翡翠",
  "不适用": "不適用",
  "项目管理": "專案管理",
  "数据库": "資料庫",
  "建模": "建模",
  "荷载": "荷載",
  "分析": "分析",
  "文件日志": "檔案日誌",
  "输电塔线体系多灾害响应分析平台": "輸電塔線體系多災害響應分析平台",
  "风场与风荷载模块": "風場與風荷載模組",
  "地震激励模块": "地震激勵模組",
  "反应谱法": "反應譜法",
  "功率谱法": "功率譜法",
  "真实地震动记录": "真實地震動記錄",
  "多灾害荷载": "多災害荷載",
  "由荷载模块生成": "由荷載模組生成",
  "输电塔线体系风场示意": "輸電塔線體系風場示意",
  "输电塔线体系风响应示意图": "輸電塔線體系風響應示意圖",
  "工程状态": "工程狀態",
  "未选择": "未選擇",
  "已选择": "已選擇",
  "模型": "模型",
  "荷载": "荷載",
  "结果": "結果",
  "待生成": "待生成",
  "已生成": "已生成",
  "待提交": "待提交",
  "已提交": "已提交",
  "待输出": "待輸出",
  "已完成": "已完成",
  "运行中": "執行中",
  "排队中": "排隊中",
  "失败": "失敗",
  "任务状态走势": "任務狀態走勢",
  "WebUI 服务 在线": "WebUI 服務 在線",
  "Python/NumPy/SciPy 内核": "Python/NumPy/SciPy 內核",
  "MATLAB Runtime 待调用": "MATLAB Runtime 待呼叫",
  "Abaqus 待调用": "Abaqus 待呼叫",
  "工程总览": "工程總覽",
  "工程参数": "工程參數",
  "塔线布置": "塔線佈置",
  "跨段与边界参数": "跨段與邊界參數",
  "输电塔库": "輸電塔庫",
  "等效荷载点": "等效荷載點",
  "风场输入类型": "風場輸入類型",
  "随机风场参数": "隨機風場參數",
  "生成风荷载": "生成風荷載",
  "材料与截面库": "材料與截面庫",
  "线路与塔线体系": "線路與塔線體系",
  "风场与风荷载": "風場與風荷載",
  "有限元分析": "有限元素分析",
  "文件与运行日志": "檔案與執行日誌",
  "工程摘要": "工程摘要",
  "开发者：宋建 博士，来自毕凯明课题组": "開發者：宋建 博士，來自畢凱明課題組",
  "静力模型": "靜力模型",
  "由建模模块生成": "由建模模組生成",
  "风场输入": "風場輸入",
  "由风场与风荷载模块生成": "由風場與風荷載模組生成",
  "由分析模块提交": "由分析模組提交",
  "后处理结果": "後處理結果",
  "由结果后处理模块读取": "由結果後處理模組讀取",
  "创建 Web 算例目录，后续建模、荷载、分析任务均写入该目录。": "建立 Web 算例目錄，後續建模、荷載、分析任務均寫入該目錄。",
  "功能模块": "功能模組",
  "保存数据库": "儲存資料庫",
  "数据库未修改": "資料庫未修改",
  "有未保存修改": "有未儲存修改",
  "已保存": "已儲存",
  "保存失败": "儲存失敗",
  "材料库": "材料庫",
  "维护截面、材料和输电塔构件类型，建模参数表从这里读取可选项。": "維護截面、材料和輸電塔構件類型，建模參數表從此處讀取可選項。",
  "保存材料名称、密度、弹性模量和泊松比。新增后保存，tower_type_config_example.m 会通过默认材料库读取。": "儲存材料名稱、密度、彈性模量和泊松比。新增後儲存，tower_type_config_example.m 會透過預設材料庫讀取。",
  "保存弹性参数及塔材双线性随动硬化参数。Q235/Q345/Q420可在地震直接积分分析中按截面厚度自动采用规范屈服强度。": "儲存彈性參數及塔材雙線性隨動硬化參數。Q235/Q345/Q420可在地震直接積分分析中按截面厚度自動採用規範屈服強度。",
  "增加材料": "新增材料",
  "添加钢材示例": "新增鋼材範例",
  "添加线缆材料示例": "新增線纜材料範例",
  "截面库": "截面庫",
  "包括输电塔、输电线和绝缘子截面。新增后保存，tower_type_config_example.m 会通过默认截面库读取。": "包括輸電塔、輸電線和絕緣子截面。新增後儲存，tower_type_config_example.m 會透過預設截面庫讀取。",
  "增加截面": "新增截面",
  "添加塔截面示例": "新增塔截面範例",
  "添加输电线截面示例": "新增輸電線截面範例",
  "添加绝缘子截面示例": "新增絕緣子截面範例",
  "输电塔构件类型库": "輸電塔構件類型庫",
  "包含塔身、塔头和横隔；塔头类型分为导线横担、地线支架，并列出侧面、顶面、底面肋杆类型。": "包含塔身、塔頭和橫隔；塔頭類型分為導線橫擔、地線支架，並列出側面、頂面、底面肋桿類型。",
  "增加类型": "新增類型",
  "添加塔身类型示例": "新增塔身類型範例",
  "添加塔头类型示例": "新增塔頭類型範例",
  "添加横隔类型示例": "新增橫隔類型範例",
  "材料名称": "材料名稱",
  "密度 kg/m3": "密度 kg/m3",
  "弹性模量 Pa": "彈性模量 Pa",
  "泊松比": "泊松比",
  "非线性模型": "非線性模型",
  "屈服强度 ≤16 mm / MPa": "屈服強度 ≤16 mm / MPa",
  "屈服强度 16–40 mm / MPa": "屈服強度 16–40 mm / MPa",
  "屈服后切线刚度比": "屈服後切線剛度比",
  "参考塑性应变": "參考塑性應變",
  "参数来源": "參數來源",
  "截面名称": "截面名稱",
  "类型": "類型",
  "默认材料": "預設材料",
  "对象": "對象",
  "面积 m2": "面積 m2",
  "类型代码": "類型代碼",
  "来源范围": "來源範圍",
  "分类": "分類",
  "名称": "名稱",
  "参数化构件拓扑编辑器": "參數化構件拓撲編輯器",
  "在四个固定边界关键点内添加节点和杆件。塔身类型自动旋转为四个侧面；横隔和塔头肋杆按实际面板尺寸映射。": "在四個固定邊界關鍵點內新增節點和桿件。塔身類型自動旋轉為四個側面；橫隔和塔頭肋桿按實際面板尺寸映射。",
  "在四个固定边界关键点内编辑既有节点和杆件。塔身类型自动旋转为四个侧面；横隔和塔头肋杆按实际面板尺寸映射。": "在四個固定邊界關鍵點內編輯既有節點和桿件。塔身類型自動旋轉為四個側面；橫隔和塔頭肋桿按實際面板尺寸映射。",
  "新建拓扑": "新增拓撲",
  "复制当前拓扑": "複製目前拓撲",
  "删除当前拓扑": "刪除目前拓撲",
  "已有构件模板": "既有構件範本",
  "以模板新建草稿": "依範本新增草稿",
  "模板保留原节点、杆件及角色，新类型使用独立编码。": "範本保留原節點、桿件及角色，新類型使用獨立編碼。",
  "已定义拓扑": "已定義拓撲",
  "构件范围": "構件範圍",
  "类型名称": "類型名稱",
  "说明": "說明",
  "确认添加到构件库": "確認加入構件庫",
  "确认更新构件库": "確認更新構件庫",
  "拓扑绘制工具": "拓撲繪製工具",
  "参数化构件拓扑画布": "參數化構件拓撲畫布",
  "选择/拖动": "選擇/拖曳",
  "撤回": "復原",
  "添加节点": "新增節點",
  "删除节点": "刪除節點",
  "连接杆件": "連接桿件",
  "新杆件/选中杆件角色": "新桿件/選取桿件角色",
  "主材": "主材",
  "斜材": "斜材",
  "辅材": "輔材",
  "校核拓扑": "校核拓撲",
  "杆件分点定位": "桿件分點定位",
  "参考杆件": "參考桿件",
  "分子": "分子",
  "分母": "分母",
  "按分点插入并切割": "依分點插入並切割",
  "约束选中节点": "約束選取節點",
  "先选择参考杆件，再输入分数。": "先選擇參考桿件，再輸入分數。",
  "删除节点：启用删除节点工具后点击内部节点；边界关键点不可删除。精确分点：选择参考杆件并输入分子/分母，可插入并自动切割杆件，或约束当前选中节点。": "刪除節點：啟用刪除節點工具後點擊內部節點；邊界關鍵點不可刪除。精確分點：選擇參考桿件並輸入分子/分母，可插入並自動切割桿件，或約束目前選取節點。",
  "节点": "節點",
  "节点可采用杆件分点、两线交点或自由 u、v 定位；受约束节点的 u、v 为当前画布等效值。": "節點可採用桿件分點、兩線交點或自由 u、v 定位；受約束節點的 u、v 為目前畫布等效值。",
  "按顺序自动编号": "依順序自動編號",
  "节点标号": "節點編號",
  "定位方式": "定位方式",
  "杆件": "桿件",
  "杆件角色控制最终材料和截面映射。": "桿件角色控制最終材料和截面映射。",
  "增加杆件行": "新增桿件列",
  "起点": "起點",
  "终点": "終點",
  "角色": "角色",
  "边界关键点": "邊界關鍵點",
  "内部节点": "內部節點",
  "固定": "固定",
  "解除约束": "解除約束",
  "自由 u、v": "自由 u、v",
  "塔身节段": "塔身節段",
  "塔头侧面肋杆": "塔頭側面肋桿",
  "塔头顶面/底面肋杆": "塔頭頂面/底面肋桿",
  "拓扑草稿尚未确认加入构件库": "拓撲草稿尚未確認加入構件庫",
  "拓扑已加入构件库，数据库尚未保存": "拓撲已加入構件庫，資料庫尚未儲存",
  "构件类型示意图": "構件類型示意圖",
  "构件类型": "構件類型",
  "查看示意图": "查看示意圖",
  "关闭视图": "關閉視圖",
  "点击图中数据点查看数值。": "點擊圖中資料點查看數值。",
  "点击曲线查看最近数据点。": "點擊曲線查看最近資料點。",
  "正在读取随机风场诊断数据...": "正在讀取隨機風場診斷資料...",
  "生成谱": "生成譜（未地形修正）",
  "理论谱": "理論譜（未地形修正）",
  "顺风向风谱对比（未地形修正基准）": "順風向風譜對比（未地形修正基準）",
  "估计相干（未地形修正）": "估計相干（未地形修正）",
  "理论相干（未地形修正）": "理論相干（未地形修正）",
  "相干函数对比（未地形修正基准）": "相干函數對比（未地形修正基準）",
  "当前类型没有对应 PNG 示意图。": "目前類型沒有對應 PNG 示意圖。",
  "恢复默认数据库": "恢復預設資料庫",
  "新建项目": "新增專案",
  "当前项目": "目前專案",
  "项目列表": "專案列表",
  "任务列表": "任務列表",
  "任务类型": "任務類型",
  "任务编号": "任務編號",
  "任务日志": "任務日誌",
  "项目文件": "專案檔案",
  "路径": "路徑",
  "大小": "大小",
  "确认删除任务：": "確認刪除任務：",
  "该操作会删除任务记录和对应日志文件。": "該操作會刪除任務記錄和對應日誌檔案。",
  "queued": "佇列中",
  "running": "執行中",
  "success": "成功",
  "failed": "失敗",
  "case": "靜力 INP",
  "load_wind": "風荷載",
  "analysis_system_modal": "體系模態分析",
  "analysis_single_tower_modal": "單塔模態分析",
  "analysis_wind_dynamic": "風振動力分析",
  "选择": "選擇",
  "删除": "刪除"
};

Object.assign(ZH_TW_PHRASES, {
  "C = 16，Ūij = (Ui + Uj) / 2。": "C = 16，Ūij = (Ui + Uj) / 2。",
  "u* 由参考风速、参考高度、粗糙度和 von Karman 常数按对数律反算。": "u* 由參考風速、參考高度、粗糙度和 von Karman 常數按對數律反算。",
  "用理想山体函数直接生成 h(x,y)，不依赖塔位高程，适合山高、坡长、山脊方向等参数分析。": "用理想山體函數直接生成 h(x,y)，不依賴塔位高程，適合山高、坡長、山脊方向等參數分析。",
  "填写解析形状、解析原点 x y、山脊轴角、H、Lx、Ly 和 z_min。解析原点通常取山体中心、山脊中心或陡坎过渡位置。": "填寫解析形狀、解析原點 x y、山脊軸角、H、Lx、Ly 和 z_min。解析原點通常取山體中心、山脊中心或陡坎過渡位置。",
  "三维高斯山体：原点 350 0，H=80，Lx=250，Ly=150，山脊轴角=0，z_min=1，表示局部集中突起的孤立山丘。": "三維高斯山體：原點 350 0，H=80，Lx=250，Ly=150，山脊軸角=0，z_min=1，表示局部集中突起的孤立山丘。",
  "在高程散点输入框中逐行填写 x、y、h，行间用分号或换行分隔，并选择线性、最近点或自然邻域插值。": "在高程散點輸入框中逐行填寫 x、y、h，行間用分號或換行分隔，並選擇線性、最近點或自然鄰域插值。",
  "附加预览文件": "附加預覽檔案",
  "塔身宽度控制点": "塔身寬度控制點",
  "先按标高定义塔身全宽。相邻控制点形成一个线性宽度分区，最高控制点标高定义塔身总高度。": "先按標高定義塔身全寬。相鄰控制點形成一個線性寬度分區，最高控制點標高定義塔身總高度。",
  "增加宽度控制点": "增加寬度控制點",
  "当前输入的塔身宽度控制点实时尺寸示意": "目前輸入的塔身寬度控制點即時尺寸示意",
  "塔身宽度随标高变化示意图": "塔身寬度隨標高變化示意圖",
  "当前输入的塔身节段实时尺寸示意": "目前輸入的塔身節段即時尺寸示意",
  "当前输入的横隔实时尺寸示意": "目前輸入的橫隔即時尺寸示意",
  "当前输入的单侧塔头实时尺寸示意": "目前輸入的單側塔頭即時尺寸示意",
  "参数化截面生成器": "參數化截面產生器",
  "输入毫米尺寸，自动换算为 SI 参数并生成 Abaqus 截面。": "輸入毫米尺寸，自動換算為 SI 參數並產生 Abaqus 截面。",
  "截面类型": "截面類型",
  "等边角钢": "等邊角鋼",
  "不等边角钢": "不等邊角鋼",
  "实心圆钢": "實心圓鋼",
  "圆管": "圓管",
  "双角钢": "雙角鋼",
  "截面名称（留空自动命名）": "截面名稱（留空自動命名）",
  "肢宽 b": "肢寬 b",
  "另一肢宽/外径 d": "另一肢寬/外徑 d",
  "厚度 t": "厚度 t",
  "双角钢净距 g": "雙角鋼淨距 g",
  "生成并加入截面库": "產生並加入截面庫",
  "截面几何预览": "截面幾何預覽",
  "截面积 A": "截面積 A",
  "惯性矩 I11": "慣性矩 I11",
  "惯性矩 I22": "慣性矩 I22",
  "扭转常数 J": "扭轉常數 J",
  "回转半径 r1 / r2": "迴轉半徑 r1 / r2",
  "线密度": "線密度",
  "截面预览视图控制": "截面預覽視圖控制",
  "缩小": "縮小",
  "放大": "放大",
  "复位": "復位",
  "滚轮缩放；按住并拖动可平移视图；双击复位。视图交互不会修改截面尺寸。": "滾輪縮放；按住並拖動可平移視圖；雙擊復位。視圖互動不會修改截面尺寸。",
  "选择节点或杆件后点击“删除”；边界关键点不可删除。精确分点：选择参考杆件并输入分子/分母，可插入并自动切割杆件，或约束当前选中节点。": "選擇節點或桿件後點擊「刪除」；邊界關鍵點不可刪除。精確分點：選擇參考桿件並輸入分子/分母，可插入並自動切割桿件，或約束目前選取節點。",
  "选择节点或杆件后点击“删除”；边界关键点不可删除。“撤回”恢复当前拓扑最近一次编辑。精确分点仅用于约束当前选中节点。": "選擇節點或桿件後點擊「刪除」；邊界關鍵點不可刪除。「復原」恢復目前拓撲最近一次編輯。精確分點僅用於約束目前選取節點。",
  "选择节点或杆件后点击“删除”；边界关键点不可删除。“撤回”恢复当前拓扑最近一次编辑。精确分点可插入并自动切割杆件，也可约束当前选中节点。": "選擇節點或桿件後點擊「刪除」；邊界關鍵點不可刪除。「復原」恢復目前拓撲最近一次編輯。精確分點可插入並自動切割桿件，也可約束目前選取節點。"
});

Object.assign(EN, {
  "07 文件与运行日志": "07 Files and Runtime Logs",
  "统一查看任务状态和运行日志；结果文件与结果位置在对应功能界面中管理。": "View task status and runtime logs; result files and locations are managed in their corresponding functional modules.",
  "建模结果": "Modeling Results",
  "线路与塔线体系模型、静力 INP 和建模配置文件。": "Line and tower-line models, static INP files, and modeling configuration files.",
  "风荷载模拟结果": "Wind-Load Simulation Results",
  "等效荷载点、风场时程、风荷载和荷载 INP。": "Equivalent load points, wind-field histories, wind loads, and load INP files.",
  "地震动时程、谱文件、计算配置和 MATLAB 输出。": "Ground-motion histories, spectrum files, calculation configurations, and MATLAB outputs.",
  "地震动时程、谱文件、计算配置和 Python 数值结果。": "Ground-motion histories, spectrum files, calculation configurations, and Python numerical results.",
  "有限元分析结果": "Finite-Element Analysis Results",
  "模态、风振、地震分析 INP、作业文件和 ODB。": "Modal, wind-dynamic, and earthquake-analysis INP, job files, and ODB files.",
  "模态、风振和地震分析 INP 文件。": "Modal, wind-dynamic, and earthquake-analysis INP files.",
  "分析 INP 结果": "Analysis INP results",
  "标准响应表、关键位置、易损性数据和韧性输入。": "Standard response tables, critical locations, fragility data, and resilience inputs.",
  "计算结果": "Calculation Results",
  "当前模块生成的结果文件。": "Result files generated by the current module.",
  "集中查看建模、荷载模拟、有限元分析、后处理和地震激励的结果位置、文件与运行日志。": "Inspect result locations, files, and runtime logs for modeling, load simulation, finite-element analysis, postprocessing, and earthquake excitation.",
  "工程过程结果": "Engineering Process Results",
  "工程过程结果（含地震激励）": "Engineering Process Results (Including Earthquake Excitation)",
  "统一查看建模、风荷载、有限元分析、后处理和地震激励的结果文件、目录与运行日志。": "Inspect result files, directories, and runtime logs for modeling, wind loads, finite-element analysis, postprocessing, and earthquake excitation in one place.",
  "当前项目的线路与塔线体系建模、风荷载模拟、有限元分析及后处理结果会随任务进度同步。": "Line and tower-line modeling, wind-load simulation, finite-element analysis, and postprocessing results for the current project are synchronized with task progress.",
  "工程过程": "Process",
  "当前任务": "Current Task",
  "任务运行日志": "Task Runtime Log",
  "请先选择项目。": "Select a project first.",
  "暂无工程过程计算记录。": "No engineering-process records are available.",
  "计算中，结果位置待生成": "Running; result location pending",
  "结果文件尚未生成。": "Result files have not been generated.",
  "确认删除工程过程结果：": "Confirm deleting engineering-process result: ",
  "该操作会删除任务记录、日志及本任务新建且未被后续任务修改的结果文件。共享文件和已改写文件将保留。": "This deletes the task record, log, and result files created by this task that have not been modified later. Shared and overwritten files are preserved.",
  "已删除结果。保留的共享或已改写文件：": "Result deleted. Preserved shared or overwritten files: ",
  "地震激励结果": "Earthquake Excitation Results",
  "查看生成时程、结果目录和 MATLAB 运行日志。": "Inspect generated histories, result directories, and MATLAB runtime logs.",
  "刷新": "Refresh",
  "完成时间": "Completed",
  "计算路径": "Calculation Route",
  "任务号": "Job ID",
  "结果位置": "Result Location",
  "数据量": "Data Size",
  "操作": "Actions",
  "当前结果": "Current Result",
  "结果文件": "Result Files",
  "文件预览": "File Preview",
  "在新窗口打开": "Open in New Window",
  "MATLAB 运行日志": "MATLAB Runtime Log",
  "未读取运行日志。": "Runtime log has not been loaded.",
  "暂无地震激励计算记录。": "No earthquake-excitation records are available.",
  "查看": "View",
  "打开目录": "Open Folder",
  "删除数据": "Delete Data",
  "确认删除地震激励结果：": "Confirm deleting earthquake-excitation result: ",
  "该操作会永久删除该任务目录中的全部时程、谱、配置和日志文件。": "This permanently deletes every history, spectrum, configuration, and log file in the job directory.",
  "无法读取运行日志。": "Unable to read the runtime log.",
  "运行中": "Running",
  "已完成": "Completed",
  "失败": "Failed",
  "未知": "Unknown"
});

Object.assign(ZH_TW_PHRASES, {
  "07 文件与运行日志": "07 檔案與執行日誌",
  "统一查看任务状态和运行日志；结果文件与结果位置在对应功能界面中管理。": "統一查看任務狀態和執行日誌；結果檔案與結果位置在對應功能介面中管理。",
  "建模结果": "建模結果",
  "线路与塔线体系模型、静力 INP 和建模配置文件。": "線路與塔線體系模型、靜力 INP 和建模設定檔。",
  "风荷载模拟结果": "風荷載模擬結果",
  "等效荷载点、风场时程、风荷载和荷载 INP。": "等效荷載點、風場時程、風荷載和荷載 INP。",
  "地震动时程、谱文件、计算配置和 MATLAB 输出。": "地震動時程、譜檔案、計算設定和 MATLAB 輸出。",
  "有限元分析结果": "有限元素分析結果",
  "模态、风振、地震分析 INP、作业文件和 ODB。": "模態、風振、地震分析 INP、作業檔案和 ODB。",
  "标准响应表、关键位置、易损性数据和韧性输入。": "標準響應表、關鍵位置、易損性資料和韌性輸入。",
  "计算结果": "計算結果",
  "当前模块生成的结果文件。": "目前模組生成的結果檔案。",
  "集中查看建模、荷载模拟、有限元分析、后处理和地震激励的结果位置、文件与运行日志。": "集中查看建模、荷載模擬、有限元素分析、後處理和地震激勵的結果位置、檔案與執行日誌。",
  "工程过程结果": "工程過程結果",
  "工程过程结果（含地震激励）": "工程過程結果（含地震激勵）",
  "统一查看建模、风荷载、有限元分析、后处理和地震激励的结果文件、目录与运行日志。": "統一查看建模、風荷載、有限元素分析、後處理和地震激勵的結果檔案、目錄與執行日誌。",
  "当前项目的线路与塔线体系建模、风荷载模拟、有限元分析及后处理结果会随任务进度同步。": "目前專案的線路與塔線體系建模、風荷載模擬、有限元素分析及後處理結果會隨任務進度同步。",
  "工程过程": "工程過程",
  "当前任务": "目前任務",
  "任务运行日志": "任務執行日誌",
  "请先选择项目。": "請先選擇專案。",
  "暂无工程过程计算记录。": "暫無工程過程計算記錄。",
  "计算中，结果位置待生成": "計算中，結果位置待生成",
  "结果文件尚未生成。": "結果檔案尚未生成。",
  "确认删除工程过程结果：": "確認刪除工程過程結果：",
  "该操作会删除任务记录、日志及本任务新建且未被后续任务修改的结果文件。共享文件和已改写文件将保留。": "此操作會刪除任務記錄、日誌及本任務新建且未被後續任務修改的結果檔案。共享檔案和已改寫檔案將保留。",
  "已删除结果。保留的共享或已改写文件：": "已刪除結果。保留的共享或已改寫檔案：",
  "地震激励结果": "地震激勵結果",
  "查看生成时程、结果目录和 MATLAB 运行日志。": "查看生成時程、結果目錄和 MATLAB 執行日誌。",
  "刷新": "重新整理",
  "完成时间": "完成時間",
  "计算路径": "計算路徑",
  "任务号": "任務號",
  "结果位置": "結果位置",
  "数据量": "資料量",
  "操作": "操作",
  "当前结果": "目前結果",
  "结果文件": "結果檔案",
  "文件预览": "檔案預覽",
  "在新窗口打开": "在新視窗開啟",
  "MATLAB 运行日志": "MATLAB 執行日誌",
  "未读取运行日志。": "尚未讀取執行日誌。",
  "暂无地震激励计算记录。": "暫無地震激勵計算記錄。",
  "查看": "查看",
  "打开目录": "開啟目錄",
  "删除数据": "刪除資料",
  "确认删除地震激励结果：": "確認刪除地震激勵結果：",
  "该操作会永久删除该任务目录中的全部时程、谱、配置和日志文件。": "此操作會永久刪除該任務目錄中的全部時程、譜、設定和日誌檔案。",
  "无法读取运行日志。": "無法讀取執行日誌。",
  "运行中": "執行中",
  "已完成": "已完成",
  "失败": "失敗",
  "未知": "未知"
});

Object.assign(EN, {
  "第一列为 time；后续按荷载点顺序每 3 列给出一个荷载点的 Ux/Uy/Uz，格式为 time,Ux1,Uy1,Uz1,Ux2,Uy2,Uz2,...,UxN,UyN,UzN，单位 m/s。": "The first column is time; each following group of 3 columns gives Ux/Uy/Uz for one load point in load-point order: time,Ux1,Uy1,Uz1,Ux2,Uy2,Uz2,...,UxN,UyN,UzN, in m/s.",
  "点位来源": "Point Source",
  "点位自动采用等效荷载点文件中的顺序，请先生成等效荷载点。": "Point locations are automatically taken from the equivalent load point file order. Generate equivalent load points first.",
  "请上传 CFD 风速时程文件。点位自动采用等效荷载点文件中的顺序。": "Upload a CFD velocity time-history file. Point locations automatically follow the equivalent load point file order.",
  "CFD 风速文件格式无效：第一列应为 time，后续按荷载点顺序每 3 列给出一个荷载点的 Ux/Uy/Uz。": "Invalid CFD velocity file format: the first column must be time, followed by one Ux/Uy/Uz group per load point.",
  "请先在等效荷载点界面生成等效荷载点。": "Generate equivalent load points in the Equivalent Load Points panel first.",
  "等效荷载点": "Equivalent Load Points"
});

Object.assign(ZH_TW_PHRASES, {
  "第一列为 time；后续按荷载点顺序每 3 列给出一个荷载点的 Ux/Uy/Uz，格式为 time,Ux1,Uy1,Uz1,Ux2,Uy2,Uz2,...,UxN,UyN,UzN，单位 m/s。": "第一欄為 time；後續按荷載點順序每 3 欄給出一個荷載點的 Ux/Uy/Uz，格式為 time,Ux1,Uy1,Uz1,Ux2,Uy2,Uz2,...,UxN,UyN,UzN，單位 m/s。",
  "点位来源": "點位來源",
  "点位自动采用等效荷载点文件中的顺序，请先生成等效荷载点。": "點位自動採用等效荷載點檔案中的順序，請先生成等效荷載點。",
  "请上传 CFD 风速时程文件。点位自动采用等效荷载点文件中的顺序。": "請上傳 CFD 風速時程檔案。點位自動採用等效荷載點檔案中的順序。",
  "CFD 风速文件格式无效：第一列应为 time，后续按荷载点顺序每 3 列给出一个荷载点的 Ux/Uy/Uz。": "CFD 風速檔案格式無效：第一欄應為 time，後續按荷載點順序每 3 欄給出一個荷載點的 Ux/Uy/Uz。",
  "请先在等效荷载点界面生成等效荷载点。": "請先在等效荷載點介面生成等效荷載點。",
  "提交 Abaqus 作业": "提交 Abaqus 作業",
  "仅后处理": "僅後處理",
  "跳过 Abaqus 求解": "跳過 Abaqus 求解",
  "已有 ODB 且作业名一致时使用。": "已有 ODB 且作業名一致時使用。",
  "项目 INP": "專案 INP",
  "选择当前项目中生成的 INP。": "選擇目前專案中生成的 INP。",
  "选择项目 INP": "選擇專案 INP",
  "INP 路径": "INP 路徑",
  "绝对路径或项目相对路径。": "絕對路徑或專案相對路徑。",
  "上传 INP": "上傳 INP",
  "提交前上传到 analysis/uploaded_inp。": "提交前上傳到 analysis/uploaded_inp。",
  "作业名": "作業名",
  "留空时使用 INP 文件名。": "留空時使用 INP 檔案名。",
  "提交选中 INP": "提交選中 INP",
  "上传并提交": "上傳並提交",
  "请选择或输入 INP 文件后再提交。": "請選擇或輸入 INP 檔案後再提交。",
  "请选择 INP 文件后再提交。": "請選擇 INP 檔案後再提交。",
  "请选择 CFD 风速文件后再生成风荷载。": "請選擇 CFD 風速檔案後再生成風荷載。",
  "后处理": "後處理",
  "后处理输出": "後處理輸出",
  "从 Abaqus ODB 生成标准响应表、关键位置、易损性数据和韧性输入。": "從 Abaqus ODB 生成標準響應表、關鍵位置、易損性資料和韌性輸入。",
  "刷新结果": "刷新結果",
  "后处理设置": "後處理設定",
  "留空时使用项目最新作业。": "留空時使用專案最新作業。",
  "ODB 路径": "ODB 路徑",
  "留空时使用 manifest 中的 last_odb。": "留空時使用 manifest 中的 last_odb。",
  "舍弃初始时间": "捨棄初始時間",
  "统计汇总前忽略的秒数。": "統計彙總前忽略的秒數。",
  "生成标准后处理结果": "生成標準後處理結果",
  "刷新汇总": "刷新彙總",
  "关键位置 CSV": "關鍵位置 CSV",
  "易损性数据集": "易損性資料集",
  "韧性输入": "韌性輸入",
  "塔响应排序": "塔響應排序",
  "关键位置前 10 项": "關鍵位置前 10 項"
  ,"CSV 预览": "CSV 預覽"
  ,"CSV 预览区域不存在。": "CSV 預覽區域不存在。"
});

Object.assign(ZH_TW_PHRASES, {
  "荷载模块": "荷載模組",
  "加载荷载参数": "載入荷載參數",
  "保存荷载参数": "儲存荷載參數",
  "荷载参数未关联项目": "荷載參數未關聯專案",
  "风荷载按数值模拟风场的程序输入组织；规范性修正字段直接写入 cfg.terrain。": "風荷載按數值模擬風場的程式輸入組織；規範性修正欄位直接寫入 cfg.terrain。",
  "风场输入类型": "風場輸入類型",
  "地形规范": "地形規範",
  "随机风场参数": "隨機風場參數",
  "生成风荷载": "生成風荷載",
  "地形高程与规范性修正": "地形高程與規範性修正",
  "规范系数模型": "規範係數模型",
  "地形几何参数": "地形幾何參數",
  "塔身风荷载分段高程": "塔身風荷載分段高程",
  "输入局部 z 高程作为塔身风荷载分段边界；塔身等效荷载点固定在各分段顶端截面中心。": "輸入局部 z 高程作為塔身風荷載分段邊界；塔身等效荷載點固定在各分段頂端截面中心。",
  "增加一行": "增加一列",
  "适用范围": "適用範圍",
  "对象名称": "對象名稱",
  "分段高程 m": "分段高程 m",
  "全部塔": "全部塔",
  "指定塔": "指定塔",
  "指定塔型": "指定塔型",
  "填写规则": "填寫規則",
  "适用范围选择“全部塔”时，对所有塔使用同一组分段高程；选择“指定塔”时，对象名称填写塔位与端点表中的塔名，例如 T1、T2；选择“指定塔型”时，对象名称填写塔型名称，例如 tower_ref_liu。": "適用範圍選擇「全部塔」時，對所有塔使用同一組分段高程；選擇「指定塔」時，對象名稱填寫塔位與端點表中的塔名，例如 T1、T2；選擇「指定塔型」時，對象名稱填寫塔型名稱，例如 tower_ref_liu。",
  "分段高程使用塔局部 z 坐标，单位 m，可用空格、逗号或分号分隔。程序会自动加入塔底和塔顶，只需要填写内部控制高程也可以。": "分段高程使用塔局部 z 坐標，單位 m，可用空格、逗號或分號分隔。程式會自動加入塔底和塔頂，只需要填寫內部控制高程也可以。",
  "全部塔相同：适用范围=全部塔，对象名称留空，分段高程=10 20 35 50。": "全部塔相同：適用範圍=全部塔，對象名稱留空，分段高程=10 20 35 50。",
  "各塔不同：第一行指定塔 T1，高程=8 18 30 45；第二行指定塔 T2，高程=12 24 38 52。": "各塔不同：第一列指定塔 T1，高程=8 18 30 45；第二列指定塔 T2，高程=12 24 38 52。",
  "填写塔身风荷载分段高程后，请先保存建模参数，再生成风荷载。": "填寫塔身風荷載分段高程後，請先儲存建模參數，再生成風荷載。",
  "塔身风荷载分段高程当前仅支持 WebUI 生成的塔线体系工况。": "塔身風荷載分段高程目前僅支援 WebUI 生成的塔線體系工況。",
  "计算完成后，可用示意图读取风荷载点位；点大小固定。": "計算完成後，可用示意圖讀取風荷載點位；點大小固定。",
  "重算风速数据": "重算風速資料",
  "按当前随机风场和地形参数重新生成风速/风荷载数据，并覆盖本项目上一次风荷载输出。": "按目前隨機風場和地形參數重新生成風速/風荷載資料，並覆蓋本專案上一次風荷載輸出。",
  "高程模型": "高程模型",
  "解析形状": "解析形狀",
  "地表高程来源；平坦地形通过关闭地形修正表达。": "地表高程來源；平坦地形透過關閉地形修正表達。",
  "沿塔线控制点插值": "沿塔線控制點插值",
  "参数化解析地形": "參數化解析地形",
  "用户高程散点表": "使用者高程散點表",
  "高程散点 x y h": "高程散點 x y h",
  "custom_table 模式使用；每行三个数，行间使用分号或换行分隔。": "custom_table 模式使用；每列三個數，列間使用分號或換列分隔。",
  "高程散点插值方法": "高程散點插值方法",
  "预览和实际计算均采用所选空间插值；外部区域采用最近点外推。": "預覽和實際計算均採用所選空間插值；外部區域採用最近點外推。",
  "线性和最近点预览与计算一致；自然邻域预览采用平滑三角插值近似，正式计算仍采用 MATLAB 自然邻域插值；外部区域采用最近点外推。": "線性和最近點預覽與計算一致；自然鄰域預覽採用平滑三角插值近似，正式計算仍採用 MATLAB 自然鄰域插值；外部區域採用最近點外推。",
  "实时地形与塔线体系三维图": "即時地形與塔線體系三維圖",
  "实时地形—塔线体系图": "即時地形—塔線體系圖",
  "直接复用当前塔线节点、单元、导地线与地形高程函数；修改地形或建模参数后自动重建。": "直接重用目前塔線節點、單元、導地線與地形高程函數；修改地形或建模參數後自動重建。",
  "立即更新": "立即更新",
  "显示比例": "顯示比例",
  "显示方式": "顯示方式",
  "高程云图": "高程雲圖",
  "单色网格": "單色網格",
  "单色无网格": "單色無網格",
  "导出 JPG": "匯出 JPG",
  "物理比例 1:1": "物理比例 1:1",
  "视觉增强": "視覺增強",
  "显示维度": "顯示維度",
  "三维": "三維",
  "二维": "二維",
  "二维视图": "二維視圖",
  "正视": "正視",
  "侧视": "側視",
  "俯视": "俯視",
  "地形透明度": "地形透明度",
  "地形线框": "地形線框",
  "拖动旋转；右键平移；滚轮连续缩放；双击复位。": "拖動旋轉；右鍵平移；滾輪連續縮放；雙擊復位。",
  "三维地形塔线体系实时示意图": "三維地形塔線體系即時示意圖",
  "地形高程面": "地形高程面",
  "塔基地形高差": "塔基地形高差",
  "等待读取当前参数。": "等待讀取目前參數。",
  "地形坐标高程查询": "地形坐標高程查詢",
  "预览地表": "預覽地表",
  "原始地形": "原始地形",
  "平台整平后地表": "平台整平後地表",
  "原始地形 z (m)": "原始地形 z (m)",
  "整平后地表 z (m)": "整平後地表 z (m)",
  "按塔底高程整平，仅在启用时影响离地高度与风荷载；原始地形高程保持独立。": "按塔底高程整平，僅在啟用時影響離地高度與風荷載；原始地形高程保持獨立。",
  "查询 z": "查詢 z",
  "输入坐标后自动查询，并在三维图中标记查询点。": "輸入坐標後自動查詢，並在三維圖中標記查詢點。",
  "高程查询点": "高程查詢點",
  "三维钟形山体": "三維鐘形山體",
  "三维高斯山体": "三維高斯山體",
  "三维余弦平方山体": "三維餘弦平方山體",
  "二维钟形山脊": "二維鐘形山脊",
  "二维正弦起伏地形": "二維正弦起伏地形",
  "阶坎/陡坎地形": "階坎/陡坎地形",
  "选择规范性地形修正模型；不采用修正时选择“不采用规范修正”。": "選擇規範性地形修正模型；不採用修正時選擇「不採用規範修正」。",
  "中国规范 GB 50009": "中國規範 GB 50009",
  "香港风效应规范 2019": "香港風效應規範 2019",
  "欧洲规范 EN 1991-1-4": "歐洲規範 EN 1991-1-4",
  "ASCE 7 地形因子": "ASCE 7 地形因子",
  "AIJ 地形系数": "AIJ 地形係數",
  "手动输入系数": "手動輸入係數",
  "自定义系数散点表": "自訂係數散點表",
  "不采用规范修正": "不採用規範修正",
  "风压系数修正": "風壓係數修正",
  "平均风速系数修正": "平均風速係數修正",
  "山峰/孤立山丘": "山峰/孤立山丘",
  "山脊": "山脊",
  "丘陵": "丘陵",
  "斜坡": "斜坡",
  "陡坎": "陡坎",
  "盆地": "盆地",
  "峡谷风口": "峽谷風口",
  "平坦地形": "平坦地形",
  "平地": "平地",
  "平地（不放大）": "平地（不放大）",
  "线性插值": "線性插值",
  "最近点插值": "最近點插值",
  "自然邻域插值": "自然鄰域插值",
  "自定义系数散点 x y MU Kq KI": "自訂係數散點 x y MU Kq KI",
  "custom_table 模式使用。每行 5 列；按系数类型只采用 MU 或 Kq 主列，另一列由平方关系推导，KI 直接修正湍流强度。": "custom_table 模式使用。每列 5 個數；按係數類型只採用 MU 或 Kq 主列，另一列由平方關係推導，KI 直接修正湍流強度。",
  "custom_table 模式使用；超出凸包时自动采用最近点补值。": "custom_table 模式使用；超出凸包時自動採用最近點補值。",
  "手动 MU/Kq/KI": "手動 MU/Kq/KI",
  "manual 模式按“地形系数类型”只启用 MU 或 Kq；不得同时相乘。KI 乘入湍流强度。": "manual 模式按「地形係數類型」只啟用 MU 或 Kq；不得同時相乘。KI 乘入湍流強度。",
  "仅用于手动或自定义表模式。风压模式以 Kq 为唯一输入并取 MU=sqrt(Kq)；风速模式以 MU 为唯一输入并取 Kq=MU²。": "僅用於手動或自訂表模式。風壓模式以 Kq 為唯一輸入並取 MU=sqrt(Kq)；風速模式以 MU 為唯一輸入並取 Kq=MU²。",
  "CFD风场": "CFD風場",
  "数值模拟风场": "數值模擬風場",
  "基本风": "基本風",
  "风速文件": "風速檔案",
  "点位选择": "點位選擇",
  "示意图": "示意圖",
  "荷载公式": "荷載公式",
  "阵风系数": "陣風係數",
  "分类阻力系数": "分類阻力係數",
  "预留": "預留",
  "线类型": "線類型",
  "是否生成": "是否生成",
  "离散节点数": "離散節點數",
  "水平张力 N": "水平張力 N",
  "单位重力 N/m": "單位重力 N/m",
  "材料": "材料",
  "截面": "截面",
  "单元类型": "單元類型",
  "跨段名称": "跨段名稱",
  "起点": "起點",
  "终点": "終點",
  "导线离散节点数": "導線離散節點數",
  "导线水平张力 N": "導線水平張力 N",
  "导线单位重力 N/m": "導線單位重力 N/m",
  "地线离散节点数": "地線離散節點數",
  "地线水平张力 N": "地線水平張力 N",
  "地线单位重力 N/m": "地線單位重力 N/m",
  "是否设置绝缘子": "是否設定絕緣子",
  "绝缘子长度 m": "絕緣子長度 m",
  "部件名称": "部件名稱",
  "等效风荷载直径 m": "等效風荷載直徑 m",
  "等效截面面积 m2": "等效截面面積 m2",
  "约束对象": "約束對象",
  "X向平动约束": "X 向平動約束",
  "Y向平动约束": "Y 向平動約束",
  "Z向平动约束": "Z 向平動約束",
  "绕X转动约束": "繞 X 轉動約束",
  "绕Y转动约束": "繞 Y 轉動約束",
  "绕Z转动约束": "繞 Z 轉動約束",
  "塔线体系三维示意图": "塔線體系三維示意圖",
  "塔线体系示意图": "塔線體系示意圖",
  "基于当前表格生成临时数据文件，并在本页重建三维塔线预览。": "基於目前表格生成臨時資料檔案，並在本頁重建三維塔線預覽。",
  "基于当前表格生成临时数据文件，并按所选比例与视图重建塔线体系。": "基於目前表格生成臨時資料檔案，並按所選比例與視圖重建塔線體系。",
  "可旋转、缩放和平移视图；导线沿线路方向压缩显示，塔身局部宽度保持不压缩。": "可旋轉、縮放和平移視圖；導線沿線路方向壓縮顯示，塔身局部寬度保持不壓縮。",
  "三维视图：拖动旋转；右键平移；滚轮连续缩放；双击复位。": "三維視圖：拖動旋轉；右鍵平移；滾輪連續縮放；雙擊復位。",
  "物理比例保持三个坐标方向 1:1；视觉增强仅压缩塔间线路跨距，塔身局部宽度保持不变，并适度放大竖向。二维模式提供正视、侧视和俯视正交投影。": "物理比例保持三個座標方向 1:1；視覺增強僅壓縮塔間線路跨距，塔身局部寬度保持不變，並適度放大豎向。二維模式提供正視、側視和俯視正交投影。"
});

Object.assign(ZH_TW_PHRASES, {
  "建模模块": "建模模組",
  "建模输入分区": "建模輸入分區",
  "写入 projectName。": "寫入 projectName。",
  "写入 modelName。": "寫入 modelName。",
  "塔线体系模式：塔线布置、跨段和边界参数全部生效。": "塔線體系模式：塔線布置、跨段和邊界參數全部生效。",
  "单塔模式：仅工程参数和边界条件生效，塔线与跨段参数不参与生成。": "單塔模式：僅工程參數和邊界條件生效，塔線與跨段參數不參與生成。",
  "单塔模式：所选塔形和塔脚边界生效，仅生成单塔静力 INP，不生成导线、地线、绝缘子或端点。": "單塔模式：所選塔形和塔腳邊界生效，僅生成單塔靜力 INP，不生成導線、地線、絕緣子或端點。",
  "单塔塔形选择": "單塔塔形選擇",
  "从输电塔库选择本算例采用的塔形。单塔模型仅包含所选塔体及塔脚边界，不生成导线、地线、绝缘子或端点。": "從輸電塔庫選擇本算例採用的塔形。單塔模型僅包含所選塔體及塔腳邊界，不生成導線、地線、絕緣子或端點。",
  "查看单塔示意图": "查看單塔示意圖",
  "塔形": "塔形",
  "单塔塔形": "單塔塔形",
  "塔形来自输电塔库。": "塔形來自輸電塔庫。",
  "输电塔库中没有可用塔形。": "輸電塔庫中沒有可用塔形。",
  "请选择单塔塔形。": "請選擇單塔塔形。",
  "单塔三维示意图": "單塔三維示意圖",
  "基于所选输电塔库数据重建单塔三维模型和塔脚边界。": "基於所選輸電塔庫資料重建單塔三維模型和塔腳邊界。",
  "正在读取所选塔形的节点、单元和塔脚约束。": "正在讀取所選塔形的節點、單元和塔腳約束。",
  "导入项目模式：使用项目文件，本页明细表不参与生成。": "匯入專案模式：使用專案檔案，本頁明細表不參與生成。",
  "仅在选择“导入项目”时生效。": "僅在選擇「匯入專案」時生效。",
  "塔型名称来自 batch_build/tower_types。": "塔型名稱來自 batch_build/tower_types。",
  "导线和地线在塔体或端点上的局部挂点坐标。": "導線和地線在塔體或端點上的局部掛點座標。",
  "决定 TERM_L、T1...Tn、TERM_R 的空间位置。": "決定 TERM_L、T1...Tn、TERM_R 的空間位置。",
  "定义线型、材料、截面、张力和单位重力。": "定義線型、材料、截面、張力和單位重力。",
  "逐跨覆盖导线和地线离散数、水平张力、单位重力。": "逐跨覆蓋導線和地線離散數、水平張力、單位重力。",
  "定义导线和地线绝缘子等效参数。": "定義導線和地線絕緣子等效參數。",
  "塔脚和端点位移/转角约束。": "塔腳和端點位移/轉角約束。",
  "设置所选单塔的塔脚位移/转角约束。": "設定所選單塔的塔腳位移/轉角約束。",
  "读取 batch_build/tower_types 中已有塔型目录。": "讀取 batch_build/tower_types 中已有塔型目錄。",
  "填表生成塔型预览；只有点击保存塔型才写入 tower_types 文件夹。": "填表生成塔型預覽；只有點擊儲存塔型才寫入 tower_types 資料夾。",
  "杆件表属于塔型库生成输入；实际建模仍读取塔型模板 static_dir。": "桿件表屬於塔型庫生成輸入；實際建模仍讀取塔型模板 static_dir。",
  "塔头几何和截面参数。": "塔頭幾何和截面參數。",
  "侧面、顶面、底面腹杆类型和跨段。": "側面、頂面、底面腹杆類型和跨段。",
  "编辑": "編輯",
  "确认删除塔型：": "確認刪除塔型：",
  "该操作会删除 batch_build/tower_types 中对应塔型目录，并从 WebUI 自动塔型配置中移除。": "該操作會刪除 batch_build/tower_types 中對應塔型目錄，並從 WebUI 自動塔型配置中移除。",
  "塔型已删除。": "塔型已刪除。"
});

Object.assign(ZH_TW_PHRASES, {
  "示例": "範例",
  "作用：": "作用：",
  "填写：": "填寫：",
  "示例：": "範例：",
  "风时程总时长 s": "風時程總時長 s",
  "生成脉动风速时程的总长度。": "生成脈動風速時程的總長度。",
  "时间步长 s": "時間步長 s",
  "风速和风荷载时程的离散时间间隔。": "風速和風荷載時程的離散時間間隔。",
  "导地线风荷载点合并数": "導地線風荷載點合併數",
  "每多少个导地线单元合并为一个等效风荷载点。": "每多少個導地線單元合併為一個等效風荷載點。",
  "空间相干模型": "空間相干模型",
  "Davenport 指数型各向异性相干": "Davenport 指數型各向異性相干",
  "竖向距离采用局部离地高度": "豎向距離採用局部離地高度",
  "采用": "採用",
  "相干衰减长度 m": "相干衰減長度 m",
  "主风向": "主風向",
  "横风向": "橫風向",
  "竖向": "豎向",
  "相干衰减系数": "相干衰減係數",
  "参考高度顺风向湍流强度": "參考高度順風向湍流強度",
  "湍流强度高度衰减指数": "湍流強度高度衰減指數",
  "竖向/顺风向湍流强度比": "豎向/順風向湍流強度比",
  "参考顺风向积分尺度 m": "參考順風向積分尺度 m",
  "积分尺度高度变化指数": "積分尺度高度變化指數",
  "竖向/顺风向积分尺度比": "豎向/順風向積分尺度比",
  "顺风向脉动风谱": "順風向脈動風譜",
  "Kaimal 谱": "Kaimal 譜",
  "台风修正 Kaimal 谱": "颱風修正 Kaimal 譜",
  "von Karman 谱": "von Karman 譜",
  "用户自定义谱": "使用者自訂譜",
  "竖向脉动风谱": "豎向脈動風譜",
  "台风谱低频能量增益": "颱風譜低頻能量增益",
  "台风谱积分尺度放大系数": "颱風譜積分尺度放大係數",
  "Davenport 指数型各向异性相干模型": "Davenport 指數型各向異性相干模型",
  "公式：": "公式：",
  "含义：": "含義：",
  "默认：": "預設：",
  "随机风场示意图": "隨機風場示意圖",
  "随机风场Schematic": "隨機風場示意圖",
  "等效荷载点": "等效荷載點",
  "等效荷载点定义": "等效荷載點定義",
  "先确定塔身、导地线和绝缘子的等效荷载点，再选择 CFD 风速文件或随机风场。": "先確定塔身、導地線和絕緣子的等效荷載點，再選擇 CFD 風速檔案或隨機風場。",
  "生成等效荷载点": "生成等效荷載點",
  "三维示意图": "三維示意圖",
  "导出CSV": "匯出CSV",
  "尚未生成等效荷载点。": "尚未生成等效荷載點。",
  "生成等效荷载点后，可用三维示意图读取点位；点大小固定。": "生成等效荷載點後，可用三維示意圖讀取點位；點大小固定。",
  "生成等效荷载点后，可在塔线结构上读取点位；点大小固定。": "生成等效荷載點後，可在塔線結構上讀取點位；點大小固定。",
  "每多少个导地线单元合并为一个等效风荷载点；绝缘子荷载点按建模模块绝缘子参数自动生成。": "每多少個導地線單元合併為一個等效風荷載點；絕緣子荷載點按建模模組絕緣子參數自動生成。",
  "每多少个导地线单元合并为一个等效风荷载点；荷载点取该组单元的中点节点，绝缘子取中点。": "每多少個導地線單元合併為一個等效風荷載點；荷載點取該組單元的中點節點，絕緣子取中點。",
  "没有找到等效荷载点 CSV，请先生成等效荷载点。": "沒有找到等效荷載點 CSV，請先生成等效荷載點。",
  "点位文件": "點位檔案",
  "未记录": "未記錄",
  "总点数": "總點數",
  "总投影面积 A_proj": "總投影面積 A_proj",
  "点": "點",
  "未知": "未知",
  "生成风速时程后，可查看该结果的功率谱对比。": "生成風荷載後，可查看目前工況對應的順風向 PSD 和指定點位風速時程。",
  "风荷载施加公式": "風荷載施加公式",
  "完整二次风荷载": "完整二次風荷載",
  "二次脉动增量风荷载": "二次脈動增量風荷載",
  "线性化脉动风荷载": "線性化脈動風荷載",
  "分类荷载修正系数": "分類荷載修正係數",
  "输电塔": "輸電塔",
  "导线": "導線",
  "地线": "地線",
  "绝缘子": "絕緣子",
  "塔身角钢阻力系数": "塔身角鋼阻力係數",
  "塔身圆管阻力系数": "塔身圓管阻力係數",
  "塔身默认阻力系数": "塔身預設阻力係數",
  "导线阻力系数": "導線阻力係數",
  "小直径导线阻力系数": "小直徑導線阻力係數",
  "地线阻力系数": "地線阻力係數",
  "绝缘子阻力系数": "絕緣子阻力係數",
  "小直径判定阈值 m": "小直徑判定閾值 m",
  "三维交互式风荷载加载位置示意图": "三維互動式風荷載載入位置示意圖",
  "输电塔风荷载点": "輸電塔風荷載點",
  "导线风荷载点": "導線風荷載點",
  "地线风荷载点": "地線風荷載點",
  "绝缘子风荷载点": "絕緣子風荷載點",
  "执行模态分析和动力响应分析。": "執行模態分析和動力響應分析。",
  "分析参数": "分析參數",
  "模态阶数": "模態階數",
  "单塔模态和体系模态共用。": "單塔模態和體系模態共用。",
  "作业名": "作業名",
  "留空时由后端按任务类型生成。": "留空時由後端按任務類型生成。",
  "已有 ODB": "已有 ODB",
  "用于已有计算结果时跳过 Abaqus 求解。": "用於已有計算結果時跳過 Abaqus 求解。",
  "单塔模态": "單塔模態",
  "体系模态": "體系模態",
  "查看现有 CSV 结果，并保留报告导出入口。": "查看現有 CSV 結果，並保留報告匯出入口。",
  "结果查看": "結果查看",
  "模型汇总": "模型彙總",
  "查看 CSV": "查看 CSV",
  "读取 batch_artifact_summary.csv。": "讀取 batch_artifact_summary.csv。",
  "模态频率": "模態頻率",
  "读取 modal_frequencies.csv。": "讀取 modal_frequencies.csv。",
  "响应摘要": "響應摘要",
  "读取 summary_metrics.csv。": "讀取 summary_metrics.csv。",
  "报告导出": "報告匯出",
  "报告导出预留": "報告匯出預留",
  "后续接入 HTML、Word 或 PDF 报告。": "後續接入 HTML、Word 或 PDF 報告。",
  "设置模态分析、单工况风振分析、批量风振分析和易损性样本分析参数。": "設定模態分析、單工況風振分析、批量風振分析和易損性樣本分析參數。",
  "保存分析设置": "儲存分析設定",
  "工况基本信息": "工況基本資訊",
  "分析类型": "分析類型",
  "模态分析": "模態分析",
  "单工况风振分析": "單工況風振分析",
  "批量风振分析": "批量風振分析",
  "易损性样本分析": "易損性樣本分析",
  "批量和易损性样本当前保存配置；计算入口沿用单工况风振任务。": "批量和易損性樣本目前儲存配置；計算入口沿用單工況風振任務。",
  "模态阶数": "模態階數",
  "用于 Frequency / Lanczos 模态提取。": "用於 Frequency / Lanczos 模態提取。",
  "留空时由后端按任务类型生成。": "留空時由後端按任務類型生成。",
  "用于已有计算结果时跳过 Abaqus 求解。": "用於已有計算結果時跳過 Abaqus 求解。",
  "风场与风荷载参数": "風場與風荷載參數",
  "Uref 参考风速 m/s": "Uref 參考風速 m/s",
  "写入 analysis_config.json。": "寫入 analysis_config.json。",
  "zref 参考高度 m": "zref 參考高度 m",
  "用于平均风剖面和结果记录。": "用於平均風剖面和結果記錄。",
  "theta 风向角 deg": "theta 風向角 deg",
  "保存 Fx(t)=F(t)cos(theta)，Fy(t)=F(t)sin(theta)。": "儲存 Fx(t)=F(t)cos(theta)，Fy(t)=F(t)sin(theta)。",
  "duration 总时长 s": "duration 總時長 s",
  "风速和风荷载时程长度。": "風速和風荷載時程長度。",
  "dt 采样间隔 s": "dt 採樣間隔 s",
  "风速和响应采样间隔。": "風速和響應採樣間隔。",
  "seed 随机种子": "seed 隨機種子",
  "用于可重复随机风场。": "用於可重複隨機風場。",
  "terrain_type 地形类型": "terrain_type 地形類型",
  "与荷载模块保持一致。": "與荷載模組保持一致。",
  "terrain_factor 地形修正系数": "terrain_factor 地形修正係數",
  "缺省为 1。": "預設為 1。",
  "spectrum_type 风速谱": "spectrum_type 風速譜",
  "保存到分析配置。": "儲存到分析配置。",
  "coherence_type 相干函数": "coherence_type 相干函數",
  "阻尼参数": "阻尼參數",
  "阻尼模式": "阻尼模式",
  "简化模式": "簡化模式",
  "高级模式": "進階模式",
  "高级模式保留分部件阻尼和连接阻尼。": "進階模式保留分部件阻尼和連接阻尼。",
  "整体阻尼比 xi_global": "整體阻尼比 xi_global",
  "简化模式默认 0.02。": "簡化模式預設 0.02。",
  "塔身/导线/地线阻尼比": "塔身/導線/地線阻尼比",
  "高级模式使用。": "進階模式使用。",
  "连接/绝缘子阻尼 c_connector": "連接/絕緣子阻尼 c_connector",
  "缺省为空，不伪造连接阻尼。": "預設為空，不偽造連接阻尼。",
  "Rayleigh 目标频率 f1/f2 Hz": "Rayleigh 目標頻率 f1/f2 Hz",
  "自动计算 alpha、beta。": "自動計算 alpha、beta。",
  "Abaqus 动力步参数与输出请求": "Abaqus 動力步參數與輸出請求",
  "动力步默认开启。": "動力步預設開啟。",
  "时间步 initial/min/max": "時間步 initial/min/max",
  "Dynamic / Implicit 时间步控制。": "Dynamic / Implicit 時間步控制。",
  "积分控制": "積分控制",
  "保存到 abaqus_job_config.json。": "儲存到 abaqus_job_config.json。",
  "求解器类型": "求解器類型",
  "默认 Standard。": "預設 Standard。",
  "风荷载平滑加载时间 s": "風荷載平滑載入時間 s",
  "用于风荷载幅值平滑。": "用於風荷載幅值平滑。",
  "场输出间隔": "場輸出間隔",
  "写入 output_request_config.json。": "寫入 output_request_config.json。",
  "历史输出间隔": "歷史輸出間隔",
  "剔除初始过渡段 s": "剔除初始過渡段 s",
  "从 Abaqus ODB 或已有 CSV 生成标准化响应、最不利位置、易损性和韧性输入表。": "從 Abaqus ODB 或已有 CSV 生成標準化響應、最不利位置、易損性和韌性輸入表。",
  "刷新结果": "重新整理結果",
  "Abaqus 作业名": "Abaqus 作業名",
  "留空时使用项目最近一次作业。": "留空時使用專案最近一次作業。",
  "ODB 路径": "ODB 路徑",
  "留空时使用 manifest 中的 last_odb；不存在时仍生成标准空表并记录原因。": "留空時使用 manifest 中的 last_odb；不存在時仍生成標準空表並記錄原因。",
  "统计 mean、RMS、峰值前先剔除该时段。": "統計 mean、RMS、峰值前先剔除該時段。",
  "最不利位置 CSV": "最不利位置 CSV",
  "易损性数据集": "易損性資料集",
  "韧性输入表": "韌性輸入表",
  "响应总览": "響應總覽",
  "塔级响应排名": "塔級響應排名",
  "最不利位置识别 Top 10": "最不利位置識別 Top 10",
  "标准结果表预览": "標準結果表預覽",
  "节点响应": "節點響應",
  "位移、速度、加速度统计。": "位移、速度、加速度統計。",
  "杆件响应": "桿件響應",
  "应力、应变、截面力、轴力和 DCR 接口。": "應力、應變、截面力、軸力和 DCR 介面。",
  "导线响应": "導線響應",
  "跨中位移、加速度、张力、摆角和净空接口。": "跨中位移、加速度、張力、擺角和淨空介面。",
  "地线响应": "地線響應",
  "地线对应响应。": "地線對應響應。",
  "连接点响应": "連接點響應",
  "横担端部、绝缘子或 coupling 点响应。": "橫擔端部、絕緣子或 coupling 點響應。",
  "基础/塔脚响应": "基礎/塔腳響應",
  "塔脚反力、拔起力、压力和倾覆矩。": "塔腳反力、拔起力、壓力和傾覆矩。",
  "暂无数据。": "暫無資料。",
  "状态": "狀態",
  "标准表数量": "標準表數量",
  "警告": "警告",
  "缺失变量": "缺失變數",
  "未生成": "未生成",
  "分析设置已保存到本机草稿；提交任务时会写入项目 input 目录。": "分析設定已儲存到本機草稿；提交任務時會寫入專案 input 目錄。",
  "台风修正 Kaimal": "颱風修正 Kaimal",
  "Davenport 各向异性相干": "Davenport 各向異性相干",
  "分析模块只设置生成分析 INP 需要的参数；风场、地形和风荷载由荷载模块生成结果继承。": "分析模組只設定生成分析 INP 需要的參數；風場、地形和風荷載由荷載模組生成結果繼承。",
  "风荷载来源": "風荷載來源",
  "来源": "來源",
  "继承荷载模块生成结果": "繼承荷載模組生成結果",
  "分析任务读取项目中的荷载配置、已保存的风荷载时程文件，不在本页重复输入风速、风向、地形、谱和相干参数。": "分析任務讀取專案中的荷載配置、已儲存的風荷載時程檔案，不在本頁重複輸入風速、風向、地形、譜和相干參數。",
  "风向分解": "風向分解",
  "X / Y 双向分量": "X / Y 雙向分量",
  "提交分析时在配置中记录 Fx(t)=F(t)cos(theta)，Fy(t)=F(t)sin(theta)，theta 取自荷载模块。": "提交分析時在配置中記錄 Fx(t)=F(t)cos(theta)，Fy(t)=F(t)sin(theta)，theta 取自荷載模組。",
  "切换模式后，仅对应参数可以编辑。": "切換模式後，僅對應參數可以編輯。",
  "整体阻尼比": "整體阻尼比",
  "简化模式使用。": "簡化模式使用。",
  "塔身阻尼比": "塔身阻尼比",
  "导线阻尼比": "導線阻尼比",
  "地线阻尼比": "地線阻尼比",
  "连接或绝缘子阻尼": "連接或絕緣子阻尼",
  "高级模式使用；留空表示不施加附加连接阻尼。": "進階模式使用；留空表示不施加附加連接阻尼。",
  "目标频率": "目標頻率",
  "频率 1": "頻率 1",
  "频率 2": "頻率 2",
  "用于自动计算 Rayleigh 阻尼系数。": "用於自動計算 Rayleigh 阻尼係數。",
  "总时长": "總時長",
  "动力时程分析总时长。": "動力時程分析總時長。",
  "时间步": "時間步",
  "初始": "初始",
  "最小": "最小",
  "最大": "最大",
  "仅保留必要的时间步输入，其余求解控制采用 Abaqus 默认。": "僅保留必要的時間步輸入，其餘求解控制採用 Abaqus 預設。",
  "剔除初始过渡段": "剔除初始過渡段",
  "生成单塔模态 INP": "生成單塔模態 INP",
  "生成体系模态 INP": "生成體系模態 INP",
  "生成风振分析 INP": "生成風振分析 INP",
  "项目 INP 文件": "專案 INP 檔案",
  "可选择本界面生成的 INP 或项目目录下已有 INP。": "可選擇本介面生成的 INP 或專案目錄下已有 INP。",
  "上传 INP 文件": "上傳 INP 檔案",
  "上传后保存到当前项目 analysis/uploaded_inp 目录。": "上傳後儲存到目前專案 analysis/uploaded_inp 目錄。",
  "计算作业名": "計算作業名",
  "留空时使用 INP 文件名。": "留空時使用 INP 檔名。",
  "提交 Abaqus 计算": "提交 Abaqus 計算",
  "选择项目中的 INP 文件": "選擇專案中的 INP 檔案",
  "文件读取失败。": "檔案讀取失敗。",
  "只能上传 .inp 文件。": "只能上傳 .inp 檔案。",
  "请先选择或上传 INP 文件。": "請先選擇或上傳 INP 檔案。"
});

const ZH_TW_CHARS = {
  项: "項", 目: "目", 管: "管", 理: "理", 数: "數", 据: "據", 库: "庫", 简: "簡", 体: "體", 繁: "繁",
  语: "語", 言: "言", 刷: "刷", 新: "新", 建: "建", 模: "模", 荷: "荷", 载: "載", 后: "後",
  处: "處", 输: "輸", 出: "出", 文: "檔", 件: "案", 日: "日", 志: "誌", 创: "創", 选: "選",
  择: "擇", 查: "查", 看: "看", 当: "當", 前: "前", 算: "算", 例: "例", 状: "狀", 态: "態",
  名: "名", 称: "稱", 用: "用", 于: "於", 生: "生", 成: "成", 录: "錄", 尚: "尚", 未: "未",
  列: "列", 表: "表", 编: "編", 号: "號", 操: "操", 作: "作", 维: "維", 护: "護", 截: "截",
  面: "面", 材: "材", 料: "料", 构: "構", 类: "類", 型: "型", 读: "讀", 取: "取", 保: "保",
  存: "存", 密: "密", 弹: "彈", 性: "性", 泊: "泊", 松: "松", 比: "比", 增: "增", 加: "加",
  钢: "鋼", 线: "線", 缆: "纜", 塔: "塔", 绝: "絕", 缘: "緣", 子: "子", 默: "預", 认: "設",
  恢: "恢", 复: "復", 示: "示", 意: "意", 图: "圖", 关: "關", 闭: "閉", 对: "對", 应: "應",
  传: "傳", 电: "電", 身: "身", 头: "頭", 横: "橫", 隔: "隔", 源: "源", 范: "範", 围: "圍",
  分: "分", 类: "類", 删: "刪", 除: "除", 高: "高", 度: "度", 风: "風", 场: "場", 随: "隨",
  机: "機", 气: "氣", 动: "動", 结: "結", 果: "果", 错: "錯", 找: "找", 规: "規",
  参: "參", 块: "組", 拟: "擬", 点: "點", 预: "預", 留: "留", 时: "時", 程: "程",
  几: "幾", 何: "何", 与: "與", 修: "修", 正: "正", 字: "欄", 段: "位", 直: "直", 接: "接",
  写: "寫", 入: "入", 程: "程", 序: "式", 系: "係", 种: "種", 类: "類", 别: "別"
};

const ZH_TW_SIMPLE_CHARS = {
  页: "頁", 会: "會", 离: "離", 计: "計", 风: "風", 场: "場", 数: "數", 输: "輸", 读: "讀", 写: "寫",
  栏: "欄", 随: "隨", 机: "機", 区: "區", 据: "據", 项: "項", 显: "顯", 击: "擊", 删: "刪",
  态: "態", 类: "類", 号: "號", 径: "徑", 载: "載", 时: "時", 长: "長", 总: "總", 导: "導",
  线: "線", 并: "併", 间: "間", 为: "為", 衰: "衰", 减: "減", 强: "強", 纵: "縱", 竖: "豎",
  顺: "順", 谱: "譜", 台: "颱", 户: "戶", 义: "義", 认: "認", 默: "默", 复: "複", 处: "處",
  电: "電", 绝: "絕", 缘: "緣", 阈: "閾", 执: "執", 阶: "階", 业: "業", 仅: "僅", 动: "動",
  应: "應", 结: "結", 报: "報", 续: "續", 参: "參", 块: "組", 临: "臨", 准: "準", 脚: "腳",
  幂: "冪", 变: "變", 选: "選", 择: "擇", 设: "設", 启: "啟", 两: "兩", 过: "過", 异: "異",
  压: "壓", 开: "開", 定: "訂", 距: "距", 则: "則", 脉: "脈", 频: "頻", 转: "轉", 当: "當",
  础: "礎", 盖: "蓋", 专: "專", 于: "於", 励: "勵", 扩: "擴", 从: "從"
};

function toTraditional(text) {
  if (ZH_TW_PHRASES[text]) return ZH_TW_PHRASES[text];
  return [...text].map((ch) => ZH_TW_SIMPLE_CHARS[ch] || ZH_TW_CHARS[ch] || ch).join("");
}

function translateText(text) {
  const core = text.trim();
  if (!core) return text;
  const prefix = text.match(/^\s*/)[0];
  const suffix = text.match(/\s*$/)[0];
  if (currentLanguage === "zh-CN") return prefix + core + suffix;
  if (currentLanguage === "zh-TW") return prefix + toTraditional(core) + suffix;
  if (EN[core]) return prefix + EN[core] + suffix;
  const numberedHeading = core.match(/^(\d{2})\s+(.+)$/);
  if (numberedHeading && EN[numberedHeading[2]]) return prefix + numberedHeading[1] + " " + EN[numberedHeading[2]] + suffix;
  let translated = core;
  DYNAMIC_EN_REPLACEMENTS.forEach(([source, target]) => {
    translated = translated.replaceAll(source, target);
  });
  return prefix + translated + suffix;
}

Object.assign(EN, {
  "显示": "Show",
  "折段": "Folds",
  "塔线荷载视图": "Tower-Line Load View",
  "参数关系有效，三维图已同步。": "Parameters are valid and the 3D view is synchronized.",
  "参数关系有效，三个二维投影已同步。": "Parameters are valid and all three 2D projections are synchronized.",
  "二维示意图随表格输入实时更新；只有点击保存塔型才写入 tower_types 文件夹。": "The 2D schematic updates with the tables in real time; only Save Tower Type writes to the tower_types folder.",
  "生成精确三维预览": "Generate Exact 3D Preview",
  "实时参数化塔型示意": "Live Parametric Tower Schematic",
  "显示塔身节段、宽度分区、横隔和塔头的名义几何。精确节点吸附和杆件拓扑以三维预览为准。": "Shows nominal tower-body segments, width zones, diaphragms, and tower heads. Use the 3D preview for exact node snapping and member topology.",
  "塔身宽度分区": "Tower-Body Width Zones",
  "增加宽度分区": "Add Width Zone",
  "横隔": "Diaphragm",
  "增加横隔": "Add Diaphragm",
  "下口宽度 Bᵢ₋₁ m": "Bottom Width Bᵢ₋₁ m",
  "上口宽度 Bᵢ m": "Top Width Bᵢ m",
  "分区序号": "Zone No.",
  "起始节段": "Start Segment",
  "结束节段": "End Segment",
  "下端塔宽 m": "Bottom Tower Width m",
  "上端塔宽 m": "Top Tower Width m",
  "横隔序号": "Diaphragm No.",
  "所在节段顶面": "Segment Top",
  "横隔标高 z_d m": "Diaphragm Elevation z_d m",
  "横隔边长 B_d m": "Diaphragm Side B_d m",
  "根部目标高度 h_r m": "Target Root Height h_r m",
  "各折伸出 Lᵢ m": "Reach Lengths Lᵢ m",
  "末端截面宽度 bᵢ m": "End-Section Widths bᵢ m",
  "末端截面高度 hᵢ m": "End-Section Heights hᵢ m",
  "各折面板数 nᵢ": "Panel Counts nᵢ",
  "参数关系有效。": "Parameter relationships are valid.",
  "尚无塔身节段。": "No tower-body segments."
});

Object.assign(ZH_TW_PHRASES, {
  "二维示意图随表格输入实时更新；只有点击保存塔型才写入 tower_types 文件夹。": "二維示意圖隨表格輸入即時更新；只有點擊儲存塔型才寫入 tower_types 資料夾。",
  "生成精确三维预览": "生成精確三維預覽",
  "实时参数化塔型示意": "即時參數化塔型示意",
  "塔身宽度分区": "塔身寬度分區",
  "增加宽度分区": "增加寬度分區",
  "横隔": "橫隔",
  "增加横隔": "增加橫隔",
  "下口宽度 Bᵢ₋₁ m": "下口寬度 Bᵢ₋₁ m",
  "上口宽度 Bᵢ m": "上口寬度 Bᵢ m",
  "分区序号": "分區序號",
  "起始节段": "起始節段",
  "结束节段": "結束節段",
  "下端塔宽 m": "下端塔寬 m",
  "上端塔宽 m": "上端塔寬 m",
  "横隔序号": "橫隔序號",
  "所在节段顶面": "所在節段頂面",
  "横隔标高 z_d m": "橫隔標高 z_d m",
  "横隔边长 B_d m": "橫隔邊長 B_d m",
  "根部目标高度 h_r m": "根部目標高度 h_r m",
  "各折伸出 Lᵢ m": "各折伸出 Lᵢ m",
  "末端截面宽度 bᵢ m": "末端截面寬度 bᵢ m",
  "末端截面高度 hᵢ m": "末端截面高度 hᵢ m",
  "各折面板数 nᵢ": "各折面板數 nᵢ",
  "参数关系有效。": "參數關係有效。",
  "尚无塔身节段。": "尚無塔身節段。"
});



Object.assign(EN, {
  "塔材材料非线性": "Tower steel material nonlinearity",
  "塔材本构模型": "Tower steel constitutive model",
  "线弹性": "Linear elastic",
  "双线性随动硬化": "Bilinear kinematic hardening",
  "仅用于地震直接积分时程；按截面厚度自动选择Q235/Q345/Q420屈服强度。": "Available only for direct-integration seismic histories; Q235/Q345/Q420 yield stress is selected automatically from section thickness.",
  "塔材保持线弹性。": "Tower steel remains linear elastic.",
  "钢材": "Steel",
  "≤16 mm屈服强度": "Yield stress ≤16 mm",
  "16–40 mm屈服强度": "Yield stress 16–40 mm",
  "切线刚度比": "Tangent ratio",
  "已启用": "Enabled",
  "Abaqus将写入线性随动硬化，并输出PE、PEEQ。屈服强度来自材料库；默认Et/E=0.01属于工程假定，可在材料库修改。Q345为GB/T 1591-2008历史牌号。": "Abaqus will write linear kinematic hardening and request PE and PEEQ. Yield stress comes from the material library; the default Et/E=0.01 is an engineering assumption and remains editable. Q345 is the legacy GB/T 1591-2008 grade.",
  "加载模式": "Loading mode",
  "单向": "One component",
  "双向": "Two components",
  "三向": "Three components",
  "全局": "Global",
  "塔局部": "Tower local",
  "地震主轴": "Seismic principal axes",
  "主轴方位角 °": "Principal-axis azimuth °"
});

Object.assign(ZH_TW_PHRASES, {
  "塔材材料非线性": "塔材材料非線性",
  "塔材本构模型": "塔材本構模型",
  "线弹性": "線彈性",
  "双线性随动硬化": "雙線性隨動硬化",
  "仅用于地震直接积分时程；按截面厚度自动选择Q235/Q345/Q420屈服强度。": "僅用於地震直接積分時程；按截面厚度自動選擇Q235/Q345/Q420屈服強度。",
  "塔材保持线弹性。": "塔材保持線彈性。",
  "钢材": "鋼材",
  "≤16 mm屈服强度": "≤16 mm屈服強度",
  "16–40 mm屈服强度": "16–40 mm屈服強度",
  "切线刚度比": "切線剛度比",
  "已启用": "已啟用",
  "Abaqus将写入线性随动硬化，并输出PE、PEEQ。屈服强度来自材料库；默认Et/E=0.01属于工程假定，可在材料库修改。Q345为GB/T 1591-2008历史牌号。": "Abaqus將寫入線性隨動硬化，並輸出PE、PEEQ。屈服強度來自材料庫；預設Et/E=0.01屬工程假定，可在材料庫修改。Q345為GB/T 1591-2008歷史牌號。",
  "加载模式": "載入模式",
  "单向": "單向",
  "双向": "雙向",
  "三向": "三向",
  "全局": "全域",
  "塔局部": "塔局部",
  "地震主轴": "地震主軸",
  "主轴方位角 °": "主軸方位角 °"
});

Object.assign(EN, {
  "未定义": "Not defined",
  "导出 PNG": "Export PNG",
  "点击风荷载点查看编号和坐标。": "Click a wind-load point to view its number and coordinates.",
  "输电塔结构": "Tower Structure",
  "导线结构": "Conductors",
  "地线结构": "Ground Wires",
  "交互式塔线体系示意图": "Interactive Tower-Line System Schematic",
  "视图方向": "View Orientation",
  "塔线结构与等效荷载点交互视图": "Interactive tower-line structure and equivalent load-point view",
  "当前项目尚无荷载点结果。": "The current project has no load-point results.",
  "平坦地形 / 不启用地形修正": "Flat Terrain / Terrain Correction Disabled",
  "关闭“启用地形修正”后，程序内部按平地处理：h(x,y)=0，Topo_MU=Topo_Kq=Topo_KI=1。": "With terrain correction disabled, the program uses flat terrain: h(x,y)=0 and Topo_MU=Topo_Kq=Topo_KI=1.",
  "填写方式：": "Input Guidance: ",
  "不需要填写高程模型、解析形状或规范修正参数；平均风剖面直接使用全局高度 Z。": "No elevation model, analytical shape, or code-based correction parameters are required; the mean wind profile uses global height Z directly.",
  "平地普通风工况只需关闭地形修正，并填写基本风速、风向、平均风剖面和随机风场参数。": "For ordinary wind on flat terrain, disable terrain correction and specify the reference wind speed, wind direction, mean wind profile, and stochastic wind-field parameters.",
  "导出风谱 PNG": "Export Spectrum PNG",
  "执行方式": "Execution Mode",
  "仅生成 INP": "Generate INP Only",
  "便携版不执行 Abaqus 求解；选中后仅保留输入文件生成流程。": "The portable version does not run the Abaqus solver; only input-file generation is retained when selected.",
  "整个塔线体系": "Entire tower-line system",
  "生成模态分析 INP": "Generate Modal Analysis INP",
  "生成风振分析 INP": "Generate Wind Analysis INP",
  "生成地震分析 INP": "Generate Seismic Analysis INP"
});
Object.assign(ZH_TW_PHRASES, {
  "未定义": "未定義",
  "导出 PNG": "匯出 PNG",
  "点击风荷载点查看编号和坐标。": "點擊風荷載點查看編號和座標。",
  "输电塔结构": "輸電塔結構",
  "导线结构": "導線結構",
  "地线结构": "地線結構",
  "交互式塔线体系示意图": "互動式塔線體系示意圖",
  "视图方向": "視圖方向",
  "塔线结构与等效荷载点交互视图": "塔線結構與等效荷載點互動視圖",
  "当前项目尚无荷载点结果。": "目前專案尚無荷載點結果。",
  "平坦地形 / 不启用地形修正": "平坦地形 / 不啟用地形修正",
  "关闭“启用地形修正”后，程序内部按平地处理：h(x,y)=0，Topo_MU=Topo_Kq=Topo_KI=1。": "關閉「啟用地形修正」後，程式內部按平地處理：h(x,y)=0，Topo_MU=Topo_Kq=Topo_KI=1。",
  "填写方式：": "填寫方式：",
  "不需要填写高程模型、解析形状或规范修正参数；平均风剖面直接使用全局高度 Z。": "不需要填寫高程模型、解析形狀或規範修正參數；平均風剖面直接使用全局高度 Z。",
  "平地普通风工况只需关闭地形修正，并填写基本风速、风向、平均风剖面和随机风场参数。": "平地普通風工況只需關閉地形修正，並填寫基本風速、風向、平均風剖面和隨機風場參數。",
  "导出风谱 PNG": "匯出風譜 PNG",
  "执行方式": "執行方式",
  "仅生成 INP": "僅產生 INP",
  "便携版不执行 Abaqus 求解；选中后仅保留输入文件生成流程。": "便攜版不執行 Abaqus 求解；選中後僅保留輸入檔案產生流程。",
  "整个塔线体系": "整個塔線體系",
  "生成模态分析 INP": "產生模態分析 INP",
  "生成风振分析 INP": "產生風振分析 INP",
  "生成地震分析 INP": "產生地震分析 INP"
});

DYNAMIC_EN_REPLACEMENTS.push(["已加载项目参数：", "Project inputs loaded: "]);

function languageText(zhCN, en, zhTW = "") {
  if (currentLanguage === "en") return en;
  if (currentLanguage === "zh-TW") return zhTW || toTraditional(zhCN);
  return zhCN;
}

Object.assign(EN, {
  "三个二维正交投影随表格输入实时更新；只有点击保存塔型才写入 tower_types 文件夹。": "The three 2D orthographic projections update with the tables in real time; only Save Tower Type writes to the tower_types folder.",
  "实时参数化塔型二维投影": "Live Parametric Tower 2D Projections",
  "基于当前参数化节点和单元实时生成 y-z、x-z、x-y 三个正交投影；三个视图采用相同物理比例尺，横纵坐标等比例显示，参数修改后自动更新。": "Generates y-z, x-z, and x-y orthographic projections from the current parametric nodes and elements in real time. All three views use the same physical scale, preserve equal horizontal and vertical axis scaling, and update automatically when parameters change.",
  "新增塔型三个实时二维正交投影": "Three Live 2D Orthographic Projections of the New Tower Type",
  "y-z 平面投影": "y-z Plane Projection",
  "x-z 平面投影": "x-z Plane Projection",
  "x-y 平面投影": "x-y Plane Projection",
  "新增塔型 y-z 平面实时投影": "Live y-z Plane Projection of the New Tower Type",
  "新增塔型 x-z 平面实时投影": "Live x-z Plane Projection of the New Tower Type",
  "新增塔型 x-y 平面实时投影": "Live x-y Plane Projection of the New Tower Type",
  "塔头模块几何与材料": "Tower-Head Module Geometry and Materials",
  "增加塔头模块": "Add Tower-Head Module",
  "塔头模块腹杆": "Tower-Head Module Bracing",
  "侧面、顶面和底面腹杆均属于同一塔头模块。type 直接对应输电塔构件类型库拓扑，span 表示该类型连续覆盖的面板数；每组 span 之和必须等于各折面板数之和。": "Side, top, and bottom bracing belong to the same tower-head module. Each type directly selects a topology from the member-type library; span is the number of consecutive panels covered, and each span sequence must sum to the total panel count across all folds.",
  "塔头多折参数": "Multi-Fold Tower-Head Parameters",
  "增加一折": "Add Fold"
});

Object.assign(ZH_TW_PHRASES, {
  "三个二维正交投影随表格输入实时更新；只有点击保存塔型才写入 tower_types 文件夹。": "三個二維正交投影隨表格輸入即時更新；只有點擊儲存塔型才寫入 tower_types 資料夾。",
  "实时参数化塔型二维投影": "即時參數化塔型二維投影",
  "基于当前参数化节点和单元实时生成 y-z、x-z、x-y 三个正交投影；三个视图采用相同物理比例尺，横纵坐标等比例显示，参数修改后自动更新。": "基於目前參數化節點和單元即時生成 y-z、x-z、x-y 三個正交投影；三個視圖採用相同物理比例尺，橫縱坐標等比例顯示，參數修改後自動更新。",
  "新增塔型三个实时二维正交投影": "新增塔型三個即時二維正交投影",
  "新增塔型 y-z 平面实时投影": "新增塔型 y-z 平面即時投影",
  "新增塔型 x-z 平面实时投影": "新增塔型 x-z 平面即時投影",
  "新增塔型 x-y 平面实时投影": "新增塔型 x-y 平面即時投影",
  "塔头模块几何与材料": "塔頭模組幾何與材料",
  "增加塔头模块": "增加塔頭模組",
  "塔头模块腹杆": "塔頭模組腹桿",
  "塔头多折参数": "塔頭多折參數"
});

function localizedHtml(zhCN, en, zhTW = "") {
  return languageText(zhCN, en, zhTW || toTraditional(zhCN));
}

const TOWER_EDITOR_COLUMN_EN = Object.freeze({
  "towerWidthProfileRows.control_no": "Control No. <i>k</i>",
  "towerWidthProfileRows.z_level": "Elevation <i>z</i><sub>k</sub> m",
  "towerWidthProfileRows.width": "Full Tower-Body Width <i>B</i><sub>k</sub> m",
  "towerBodyRows.height": "Segment Height <i>H</i><sub>i</sub> m",
  "towerBodyRows.z_top": "Top Elevation <i>z</i><sub>i</sub> m",
  "towerBodyRows.width_bottom": "Bottom Width <i>B</i><sub>i−1</sub> m",
  "towerBodyRows.width_top": "Top Width <i>B</i><sub>i</sub> m",
  "towerDiaphragmRows.z_level": "Diaphragm Elevation <i>z</i><sub>d</sub> m",
  "towerDiaphragmRows.panel_width": "Diaphragm Side Length <i>B</i><sub>d</sub> m",
  "towerHeadRows.z_ref": "Root Reference Elevation <i>z</i><sub>ref</sub> m",
  "towerHeadRows.root_height": "Target Root Height <i>h</i><sub>r</sub> m",
  "towerHeadRows.reach_segments": "Fold Reaches <i>L</i><sub>i</sub> m",
  "towerHeadRows.tip_widths": "End-Section Widths <i>b</i><sub>i</sub> m",
  "towerHeadRows.tip_heights": "End-Section Heights <i>h</i><sub>i</sub> m",
  "towerHeadRows.nseg_per_reach": "Panel Counts <i>n</i><sub>i</sub>"
});

function towerEditorColumnHtml(tableId, column) {
  const english = TOWER_EDITOR_COLUMN_EN[`${tableId}.${column[0]}`];
  return english ? localizedHtml(column[1], english) : column[1];
}

function refreshTowerEditorTableHeaders() {
  Object.entries(TABLES).forEach(([tableId, spec]) => {
    const head = $(spec.head);
    if (!head) return;
    const dragHead = tableId === "towerBodyRows" ? `<th class="row-drag-head"></th>` : "";
    head.innerHTML = `<tr>${dragHead}${spec.columns.map((column) => `<th>${towerEditorColumnHtml(tableId, column)}</th>`).join("")}<th>${languageText("操作", "Actions", "操作")}</th></tr>`;
    translateElement(head);
  });
}

function refreshTowerEditorLocalizedHtml() {
  const setHtml = (id, zhCN, en, zhTW = "") => {
    const node = $(id);
    if (node) node.innerHTML = localizedHtml(zhCN, en, zhTW);
  };
  setHtml("towerWidthGuideHelp", "点击表格行末“显示”选择控制点；图形和 <i>z</i><sub>k</sub>、<i>B</i><sub>k</sub> 随当前输入实时更新。", "Click “Show” at the end of a table row to select a control point; the diagram and <i>z</i><sub>k</sub>, <i>B</i><sub>k</sub> update in real time with the current inputs.");
  setHtml("towerBodyHelp", "在宽度控制点定义完成后划分节段。<i>H</i><sub>i</sub> 为节段高度，<i>z</i><sub>i</sub> 为累计顶面标高，节段上下口宽度自动插值。", "Define the width control points before dividing the tower body into segments. <i>H</i><sub>i</sub> is the segment height, <i>z</i><sub>i</sub> is the cumulative top elevation, and the bottom and top widths are interpolated automatically.");
  setHtml("towerDiaphragmHelp", "横隔独立于塔身节段设置；<i>z</i><sub>d</sub> 自动取指定节段顶面标高，<i>B</i><sub>d</sub> 自动取该处塔身宽度。", "The diaphragm is defined independently of the tower-body segments; <i>z</i><sub>d</sub> is taken automatically from the selected segment top elevation, and <i>B</i><sub>d</sub> from the tower-body width at that elevation.");
  setHtml("towerHeadHelp", "塔头横担与腹杆共同组成塔头模块。使用行末“折段”逐折输入：第一折 <i>L</i><sub>1</sub> 为塔中心线至折点的总伸出距离，后续 <i>L</i><sub>i</sub> 为相对上一折点的增量。", "The crossarm and bracing form one tower-head module. Use “Folds” at the end of the row to enter each fold: <i>L</i><sub>1</sub> is the total reach from the tower centerline to the first fold endpoint; each subsequent <i>L</i><sub>i</sub> is an increment from the preceding fold endpoint.");
  setHtml("towerHeadFoldHelp", "每行代表一折。第一折的 <i>L</i><sub>1</sub> 是塔中心线至第一折末端的总距离；第 2 折起的 <i>L</i><sub>i</sub> 是增量长度。修改后立即回写塔头模块并刷新二维示意。", "Each row represents one fold. <i>L</i><sub>1</sub> is the total distance from the tower centerline to the endpoint of the first fold; from the second fold onward, <i>L</i><sub>i</sub> is an incremental length. Changes immediately update the tower-head module and refresh the 2D guides.");
  const foldHead = $("towerHeadFoldHead");
  if (foldHead) foldHead.innerHTML = `<tr><th>${languageText("折序号", "Fold No.", "折序號")}</th><th>${localizedHtml("伸出 <i>L</i><sub>i</sub> m", "Reach <i>L</i><sub>i</sub> m")}</th><th>${localizedHtml("末端宽度 <i>b</i><sub>i</sub> m", "End Width <i>b</i><sub>i</sub> m")}</th><th>${localizedHtml("末端高度 <i>h</i><sub>i</sub> m", "End Height <i>h</i><sub>i</sub> m")}</th><th>${localizedHtml("面板数 <i>n</i><sub>i</sub>", "Panel Count <i>n</i><sub>i</sub>")}</th><th>${languageText("操作", "Actions", "操作")}</th></tr>`;
  setLocalizedElementText($("closeTowerHeadFold"), "完成", "Done", "完成");
  $("towerInteractive3d")?.setAttribute("aria-label", languageText("三维交互式塔型示意图", "Interactive 3D Tower-Type Diagram", "三維互動式塔型示意圖"));
  $("newTowerName")?.setAttribute("aria-label", languageText("新增塔型名称", "New Tower-Type Name", "新增塔型名稱"));
}

// Keep explicit translations with dynamic controls and messages, rather than
// caching whichever language happened to be active when they were created.
function refreshLocalizedElementText(root = document) {
  const elements = (selector) => [
    ...(root.matches?.(selector) ? [root] : []), ...root.querySelectorAll(selector)
  ];
  elements("[data-localized-zh-cn][data-localized-en]").forEach((node) => {
    node.textContent = languageText(node.dataset.localizedZhCn, node.dataset.localizedEn, node.dataset.localizedZhTw || "");
  });
  ["placeholder", "aria-label", "title", "alt"].forEach((attr) => {
    elements(`[data-localized-${attr}-zh-cn][data-localized-${attr}-en]`).forEach((node) => {
      node.setAttribute(attr, languageText(node.getAttribute(`data-localized-${attr}-zh-cn`),
        node.getAttribute(`data-localized-${attr}-en`), node.getAttribute(`data-localized-${attr}-zh-tw`) || ""));
    });
  });
}

function setLocalizedElementText(node, zhCN, en, zhTW = "") {
  if (!node) return;
  node.dataset.localizedZhCn = zhCN;
  node.dataset.localizedEn = en;
  node.dataset.localizedZhTw = zhTW || toTraditional(zhCN);
  node.textContent = languageText(zhCN, en, node.dataset.localizedZhTw);
}

function setModuleSaveText(node, message, defaults) {
  if (Array.isArray(message) || !message) {
    setLocalizedElementText(node, ...(message || defaults));
  } else {
    delete node.dataset.localizedZhCn;
    delete node.dataset.localizedEn;
    delete node.dataset.localizedZhTw;
    node.textContent = message;
    translateElement(node);
  }
}

function sourceTextFromTranslated(text) {
  const core = String(text ?? "").trim();
  if (!core) return text;
  if (EN[core] || ZH_TW_PHRASES[core]) return text;
  const enHit = Object.entries(EN).find(([, value]) => value === core);
  if (enHit) return text.replace(core, enHit[0]);
  const twHit = Object.entries(ZH_TW_PHRASES).find(([, value]) => value === core);
  if (twHit) return text.replace(core, twHit[0]);
  let source = core;
  DYNAMIC_EN_REPLACEMENTS.forEach(([from, to]) => {
    source = source.replaceAll(to, from);
  });
  if (source !== core) return text.replace(core, source);
  return text;
}

function translateElement(root = document.body) {
  if (!root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || parent.closest("[data-localized-zh-cn][data-localized-en]") || ["SCRIPT", "STYLE", "INPUT", "TEXTAREA"].includes(parent.tagName)) return NodeFilter.FILTER_REJECT;
      return node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((node) => {
    if (!originalText.has(node)) originalText.set(node, sourceTextFromTranslated(node.nodeValue));
    node.nodeValue = translateText(originalText.get(node));
  });
  root.querySelectorAll("[placeholder], [aria-label], [title], [alt]").forEach((el) => {
    ["placeholder", "aria-label", "title", "alt"].forEach((attr) => {
      if (!el.hasAttribute(attr) || el.hasAttribute(`data-localized-${attr}-en`)) return;
      const key = `data-original-${attr}`;
      if (!el.hasAttribute(key)) el.setAttribute(key, sourceTextFromTranslated(el.getAttribute(attr)));
      el.setAttribute(attr, translateText(el.getAttribute(key)));
    });
  });
}

function applyLanguage() {
  document.documentElement.lang = currentLanguage;
  document.title = languageText(
    "输电塔线体系多灾害响应分析平台",
    "Multi-Hazard Response Analysis Platform for Transmission Tower-Line Systems",
    "輸電塔線體系多災害響應分析平台"
  );
  translateElement(document.body);
  refreshLocalizedElementText(document);
  refreshTowerEditorTableHeaders();
  refreshTowerEditorLocalizedHtml();
  if ($("languageSelect")) $("languageSelect").value = currentLanguage;
  if ($("themeSelect")) $("themeSelect").value = currentTheme;
  updateNotApplicableControls();
  updateAnalysisTypeState();
  updateSchematicModalLanguage();
  updateSidebarDashboard();
  refreshLocalizedMemberTypeRows();
  renderTopologyEditor();
  updateParameterizedSectionPreview();
  updateSingleTowerTypeSummary();
  if (lastLoadPointSummary) updateLoadPointSummary(lastLoadPointSummary, lastLoadPointFile);
  if (windPreviewMeta && Object.keys(windPreviewMeta).length && $("windLoadPreviewInfo")) {
    $("windLoadPreviewInfo").textContent = windPreviewInfoText(windPreviewMeta, windPreviewPoints.length);
  }
  if (currentProject) {
    translateElement($("taskRows"));
    if ($("fileRows")) translateElement($("fileRows"));
    renderProjectDetail(currentProjectData);
  }
  renderEarthquakeResultRows();
  refreshLoadSaveStateLanguage();
  if ($("towerBodyRows")) renderTowerEditorDimensionGuides();
  const earthquakeFrame = $("earthquakeModuleFrame");
  earthquakeFrame?.contentWindow?.postMessage({type: "tls-language", language: currentLanguage}, window.location.origin);
}

function setLanguage(language) {
  currentLanguage = language;
  localStorage.setItem("tlsLanguage", language);
  applyLanguage();
  renderSavedSeismicLoadingSummary();
  renderSeismicAssignmentRows();
  const diagnosticPanel = $("windDiagnosticPanel");
  if (currentProject && diagnosticPanel && diagnosticPanel.style.display !== "none") {
    previewWindDiagnostics().catch((err) => console.error(err));
  }
  updateTerrainPreviewText();
  updateTerrainQueryText();
  window.TLSTerrain2D?.redraw();
  window.TLSTerrainWind?.redraw();
}

function normalizeTheme(theme) {
  const aliases = {
    cyan: "dark",
    graphite: "dark",
    amber: "light"
  };
  const normalized = aliases[theme] || theme;
  return new Set(["dark", "light", "white", "emerald"]).has(normalized) ? normalized : "dark";
}

function themeVar(name, fallback = "") {
  if (!document.body) return fallback;
  return getComputedStyle(document.body).getPropertyValue(name).trim() || fallback;
}

function chartPalette() {
  return {
    background: themeVar("--scene-bg", "#071625"),
    grid: themeVar("--chart-grid", "rgba(107, 184, 215, 0.32)"),
    gridSoft: themeVar("--chart-grid-soft", "rgba(107, 184, 215, 0.16)"),
    text: themeVar("--chart-text", "#e7f6ff"),
    muted: themeVar("--chart-muted", "#9bb4c8"),
    readout: themeVar("--readout-bg", "rgba(5,17,31,0.92)")
  };
}

function towerInteractiveLineColor() {
  return ["light", "white", "amber"].includes(currentTheme) ? 0x1f2937 : 0xdbe7ee;
}

function syncThemeBoundViews() {
  const sceneBackground = themeVar("--scene-bg", "#071625");
  [towerPreview3dState, towerLiveParametric3dState, towerLinePreview3dState, windLoadPreview3dState, terrainTowerPreview3dState].forEach((state) => {
    if (!state?.scene?.background?.set) return;
    state.scene.background.set(sceneBackground);
    state.scene.traverse?.((object) => {
      if (object.userData?.towerModelLine && object.material?.color?.setHex) object.material.color.setHex(towerInteractiveLineColor());
    });
    if (state.renderer && state.camera) state.renderer.render(state.scene, state.camera);
  });
}

function applyTheme() {
  currentTheme = normalizeTheme(currentTheme);
  document.body.dataset.theme = currentTheme;
  if ($("themeSelect")) $("themeSelect").value = currentTheme;
  syncThemeBoundViews();
  window.TLSTerrain2D?.redraw();
  window.TLSTerrainWind?.redraw();
  $("earthquakeModuleFrame")?.contentWindow?.postMessage({type: "tls-theme", theme: currentTheme}, window.location.origin);
}

function setTheme(theme) {
  currentTheme = normalizeTheme(theme);
  localStorage.setItem("tlsTheme", currentTheme);
  applyTheme();
}

function notApplicableText() {
  return translateText("不适用");
}

function storedControlValue(value) {
  const text = String(value ?? "");
  return ["不适用", "不適用", "N/A", "Not applicable"].includes(text.trim()) ? "" : text;
}

function canDisplayNotApplicable(node) {
  if (!node) return false;
  if (!["INPUT", "TEXTAREA"].includes(node.tagName)) return false;
  if (node.type && ["hidden", "checkbox", "radio", "file", "button", "submit"].includes(node.type)) return false;
  return true;
}

function setControlDisabledState(node, disabled, displayNotApplicable = true) {
  if (!node) return;
  const shouldDisplay = disabled && displayNotApplicable && canDisplayNotApplicable(node);
  if (shouldDisplay && node.dataset.notApplicable !== "1") {
    node.dataset.notApplicable = "1";
    node.dataset.originalValue = storedControlValue(node.value);
    node.dataset.originalType = node.type || "";
    node.dataset.originalPlaceholder = node.getAttribute("placeholder") || "";
    if (node.tagName === "INPUT" && node.type !== "text") node.type = "text";
    node.value = notApplicableText();
    node.setAttribute("aria-label", notApplicableText());
  } else if (!disabled && node.dataset.notApplicable === "1") {
    const originalType = node.dataset.originalType || "";
    if (node.tagName === "INPUT" && originalType && node.type !== originalType) node.type = originalType;
    node.value = storedControlValue(node.dataset.originalValue);
    if (node.dataset.originalPlaceholder) node.setAttribute("placeholder", node.dataset.originalPlaceholder);
    else node.removeAttribute("placeholder");
    delete node.dataset.notApplicable;
    delete node.dataset.originalValue;
    delete node.dataset.originalType;
    delete node.dataset.originalPlaceholder;
  } else if (node.dataset.notApplicable === "1") {
    node.value = notApplicableText();
  }
  node.disabled = !!disabled;
}

function updateNotApplicableControls() {
  document.querySelectorAll("[data-not-applicable='1']").forEach((node) => {
    node.value = notApplicableText();
    node.setAttribute("aria-label", notApplicableText());
  });
}

const LIBRARY_TABLES = {
  sections: {
    head: "sectionLibraryHead",
    body: "sectionLibraryRows",
    columns: [
      ["sec_id", "SecID", "number"],
      ["name", "截面名称", "text"],
      ["type", "类型", "text"],
      ["mat_name", "默认材料", "select:materials"],
      ["role", "对象", "text"],
      ["b", "b m", "number"],
      ["d", "d m", "number"],
      ["t", "t m", "number"],
      ["area", "面积 m2", "number"]
    ]
  },
  materials: {
    head: "materialLibraryHead",
    body: "materialLibraryRows",
    columns: [
      ["name", "材料名称", "text"],
      ["density", "密度 kg/m3", "number"],
      ["elastic_modulus", "弹性模量 Pa", "number"],
      ["nu", "泊松比", "number"],
      ["nonlinear_model", "非线性模型", "material-model"],
      ["yield_le_16_mpa", "屈服强度 ≤16 mm / MPa", "number"],
      ["yield_16_40_mpa", "屈服强度 16–40 mm / MPa", "number"],
      ["tangent_ratio", "屈服后切线刚度比", "number"],
      ["reference_plastic_strain", "参考塑性应变", "number"],
      ["parameter_source", "参数来源", "text"]
    ]
  },
  memberTypes: {
    key: "member_types",
    head: "memberTypeLibraryHead",
    body: "memberTypeLibraryRows",
    columns: [
      ["code", "类型代码", "text"],
      ["family", "分类", "text"],
      ["name", "名称", "text"],
      ["description", "示意图", "schematic"]
    ]
  }
};

const TABLES = {
  towerBodyRows: {
    head: "towerBodyHead",
    columns: [
      ["segment_no", "节段序号", "number", {readonly: true, derived: true}],
      ["height", "节段高度 <i>H</i><sub>i</sub> m", "number"],
      ["z_top", "顶面标高 <i>z</i><sub>i</sub> m", "number", {readonly: true, derived: true}],
      ["body_type", "塔身腹杆类型", "select:memberTypes:tower_body"],
      ["width_bottom", "下口宽度 <i>B</i><sub>i−1</sub> m", "number", {readonly: true, derived: true}],
      ["width_top", "上口宽度 <i>B</i><sub>i</sub> m", "number", {readonly: true, derived: true}],
      ["main_mat", "主材材料", "select:materials"],
      ["main_sec", "主材截面", "select:sections"],
      ["diag_mat", "斜材材料", "select:materials"],
      ["diag_sec", "斜材截面", "select:sections"],
      ["sec_mat", "辅材材料", "select:materials"],
      ["sec_sec", "辅材截面", "select:sections"]
    ],
    rows: [
      {segment_no: 1, height: 9, z_top: 9, body_type: 1002, width_bottom: 7.14, width_top: 4.22, main_mat: "Q420", main_sec: "L160X12", diag_mat: "Q345", diag_sec: "L180X6", sec_mat: "Q345", sec_sec: "L180X6"},
      {segment_no: 2, height: 4.05, z_top: 13.05, body_type: 2, width_bottom: 4.22, width_top: 2.91, main_mat: "Q420", main_sec: "L140X12", diag_mat: "Q345", diag_sec: "L63X5", sec_mat: "Q345", sec_sec: "L63X5"},
      {segment_no: 3, height: 3, z_top: 16.05, body_type: 5, width_bottom: 2.91, width_top: 2, main_mat: "Q420", main_sec: "L140X12", diag_mat: "Q345", diag_sec: "L63X5", sec_mat: "Q345", sec_sec: "L63X5"}
    ]
  },
  towerWidthProfileRows: {
    head: "towerWidthProfileHead",
    columns: [
      ["control_no", "控制点序号 <i>k</i>", "number", {readonly: true, derived: true}],
      ["z_level", "标高 <i>z</i><sub>k</sub> m", "number"],
      ["width", "塔身全宽 <i>B</i><sub>k</sub> m", "number"]
    ],
    rows: [
      {control_no: 1, z_level: 0, width: 7.14},
      {control_no: 2, z_level: 9, width: 4.22},
      {control_no: 3, z_level: 13.05, width: 2.91},
      {control_no: 4, z_level: 16.05, width: 2}
    ]
  },
  towerDiaphragmRows: {
    head: "towerDiaphragmHead",
    columns: [
      ["diaphragm_no", "横隔序号", "number", {readonly: true, derived: true}],
      ["segment_top_index", "所在节段顶面", "number"],
      ["z_level", "横隔标高 <i>z</i><sub>d</sub> m", "number", {readonly: true, derived: true}],
      ["panel_width", "横隔边长 <i>B</i><sub>d</sub> m", "number", {readonly: true, derived: true}],
      ["diaphragm_type", "横隔类型", "select:memberTypes:diaphragm"],
      ["diag_mat", "斜材材料", "select:materials"], ["diag_sec", "斜材截面", "select:sections"],
      ["sec_mat", "辅材材料", "select:materials"], ["sec_sec", "辅材截面", "select:sections"]
    ],
    rows: [{diaphragm_no: 1, segment_top_index: 1, z_level: 9, panel_width: 4.22, diaphragm_type: 3, diag_mat: "Q345", diag_sec: "L180X6", sec_mat: "Q345", sec_sec: "L180X6"}]
  },
  towerHeadRows: {
    head: "towerHeadHead",
    columns: [
      ["head_no", "塔头序号", "number"],
      ["head_type", "塔头类型", "number"],
      ["z_ref", "根部参考标高 <i>z</i><sub>ref</sub> m", "number"],
      ["root_height", "根部目标高度 <i>h</i><sub>r</sub> m", "number"],
      ["reach_segments", "各折伸出 <i>L</i><sub>i</sub> m", "text", {readonly: true, derived: true}],
      ["tip_widths", "末端截面宽度 <i>b</i><sub>i</sub> m", "text", {readonly: true, derived: true}],
      ["tip_heights", "末端截面高度 <i>h</i><sub>i</sub> m", "text", {readonly: true, derived: true}],
      ["nseg_per_reach", "各折面板数 <i>n</i><sub>i</sub>", "text", {readonly: true, derived: true}],
      ["main_mat", "主材材料", "select:materials"],
      ["main_sec", "主材截面", "select:sections"],
      ["aux_mat", "腹/辅材材料", "select:materials"],
      ["aux_sec", "腹/辅材截面", "select:sections"]
    ],
    rows: [
      {head_no: 1, head_type: 1, z_ref: 9, root_height: 4.05, reach_segments: "4.9", tip_widths: "0.8", tip_heights: "1.5", nseg_per_reach: "3", main_mat: "Q345", main_sec: "L70X5", aux_mat: "Q345", aux_sec: "L70X5"},
      {head_no: 2, head_type: 2, z_ref: 16.05, root_height: 3, reach_segments: "4.35", tip_widths: "0.4", tip_heights: "0.8", nseg_per_reach: "3", main_mat: "Q235", main_sec: "L56X5", aux_mat: "Q235", aux_sec: "L56X5"}
    ]
  },
  towerBracingRows: {
    head: "towerBracingHead",
    columns: [
      ["head_no", "塔头序号", "number"],
      ["side_type", "侧面腹杆类型序列", "text"],
      ["side_span", "侧面腹杆跨段序列", "text"],
      ["top_type", "顶面腹杆类型序列", "text"],
      ["top_span", "顶面腹杆跨段序列", "text"],
      ["bot_type", "底面腹杆类型序列", "text"],
      ["bot_span", "底面腹杆跨段序列", "text"]
    ],
    rows: [
      {head_no: 1, side_type: "2 2 0", side_span: "1 1 1", top_type: "0 0 0", top_span: "1 1 1", bot_type: "6 6 5", bot_span: "1 1 1"},
      {head_no: 2, side_type: "2 2 0", side_span: "1 1 1", top_type: "0 0 0", top_span: "1 1 1", bot_type: "6 6 5", bot_span: "1 1 1"}
    ]
  },
  templateRows: {
    head: "templateHead",
    columns: [
      ["template_name", "塔型名称", "select:towerTypes"],
      ["tower_part_name", "tower_part_name", "text"],
      ["base_x", "base_x", "number"],
      ["base_y", "base_y", "number"],
      ["base_z", "base_z", "number"]
    ],
    rows: [
      ["tower_ref_liu", "P_TOWER_REF_LIU", 3.57, -3.57, 0],
      ["tower_ref_liu", "P_TOWER_REF_LIU", -3.57, 3.57, 0],
      ["tower_ref_liu", "P_TOWER_REF_LIU", 3.57, 3.57, 0],
      ["tower_ref_liu", "P_TOWER_REF_LIU", -3.57, -3.57, 0]
    ]
  },
  chainPointRows: {
    head: "chainPointHead",
    columns: [
      ["point_name", "point_name", "text"],
      ["kind", "kind", "text"],
      ["x", "x", "number"],
      ["y", "y", "number"],
      ["z", "z", "number"],
      ["template_name", "template_name", "text"],
      ["tower_direction_deg", "tower_direction_deg", "text"],
      ["slot_group", "slot_group", "text"]
    ],
    rows: [
      ["TERM_L", "terminal", -400, 0, 0, "", "auto", "ref_liu_6c2g"],
      ["T1", "tower", 0, 0, 0, "tower_ref_liu", "auto", "ref_liu_6c2g"],
      ["T2", "tower", 400, 0, 0, "tower_ref_liu", "auto", "ref_liu_6c2g"],
      ["T3", "tower", 800, 0, 0, "tower_ref_liu", "auto", "ref_liu_6c2g"],
      ["TERM_R", "terminal", 1200, 0, 0, "", "auto", "ref_liu_6c2g"]
    ]
  },
  slotRows: {
    head: "slotHead",
    columns: [
      ["slot_group", "slot_group", "text"],
      ["wire_kind", "wire_kind", "text"],
      ["slot_name", "slot_name", "text"],
      ["x", "x", "number"],
      ["y", "y", "number"],
      ["z", "z", "number"]
    ],
    rows: [
      ["ref_liu_6c2g", "conductor", "COND_01", 0, -4.7, 42.55],
      ["ref_liu_6c2g", "conductor", "COND_02", 0, -4.8, 37.05],
      ["ref_liu_6c2g", "conductor", "COND_03", 0, -4.9, 31.55],
      ["ref_liu_6c2g", "conductor", "COND_04", 0, 4.7, 42.55],
      ["ref_liu_6c2g", "conductor", "COND_05", 0, 4.8, 37.05],
      ["ref_liu_6c2g", "conductor", "COND_06", 0, 4.9, 31.55],
      ["ref_liu_6c2g", "ground", "GND_01", 0, -4.35, 46.05],
      ["ref_liu_6c2g", "ground", "GND_02", 0, 4.35, 46.05]
    ]
  },
  wireDefaultRows: {
    head: "wireDefaultHead",
    columns: [
      ["wire_kind", "线类型", "text"],
      ["enabled", "是否生成", "number"],
      ["t_horizontal_n", "水平张力 N", "number"],
      ["w_npm", "单位重力 N/m", "number"],
      ["mat_tag", "材料", "select:materials"],
      ["sec_tag", "截面", "select:sections"],
      ["elem_type", "单元类型", "select:memberTypes:element"]
    ],
    rows: [
      ["conductor", 1, 34504, 20.01, "ACSR_GA_EQ", "ACSR_GA", "T3D2"],
      ["ground", 1, 20751, 5.4, "OPGW24_EQ", "OPGW24", "T3D2"]
    ]
  },
  spanRows: {
    head: "spanHead",
    columns: [
      ["span_name", "跨段名称", "text"],
      ["from_point", "起点", "text"],
      ["to_point", "终点", "text"],
      ["conductor_nseg", "导线离散节点数", "number"],
      ["conductor_t_horizontal_n", "导线水平张力 N", "number"],
      ["conductor_w_npm", "导线单位重力 N/m", "number"],
      ["ground_nseg", "地线离散节点数", "number"],
      ["ground_t_horizontal_n", "地线水平张力 N", "number"],
      ["ground_w_npm", "地线单位重力 N/m", "number"]
    ],
    rows: [
      ["SPAN_01", "TERM_L", "T1", 81, 34504, 20.01, 81, 20751, 5.4],
      ["SPAN_02", "T1", "T2", 81, 34504, 20.01, 81, 20751, 5.4],
      ["SPAN_03", "T2", "T3", 81, 34504, 20.01, 81, 20751, 5.4],
      ["SPAN_04", "T3", "TERM_R", 81, 34504, 20.01, 81, 20751, 5.4]
    ]
  },
  insulatorRows: {
    head: "insulatorHead",
    columns: [
      ["wire_kind", "线类型", "text"],
      ["enable", "是否设置绝缘子", "number"],
      ["length", "绝缘子长度 m", "number"],
      ["part_name", "部件名称", "text"],
      ["mat_tag", "材料", "select:materials"],
      ["sec_tag", "截面", "select:sections"],
      ["wind_diameter_m", "等效风荷载直径 m", "number"],
      ["section_area_m2", "等效截面面积 m2", "number"]
    ],
    rows: [
      ["conductor", 1, 2, "P_INS_SUS_COND", "INSULATOR_EQ", "INS_SUS_EQ", 0.25, 0.0001],
      ["ground", 0, 0, "P_INS_SUS_GND", "INSULATOR_EQ", "INS_SUS_EQ", 0.25, 0.0001]
    ]
  },
  bcRows: {
    head: "bcHead",
    columns: [
      ["target", "约束对象", "text"],
      ["u1", "X向平动约束", "number"],
      ["u2", "Y向平动约束", "number"],
      ["u3", "Z向平动约束", "number"],
      ["ur1", "绕X转动约束", "number"],
      ["ur2", "绕Y转动约束", "number"],
      ["ur3", "绕Z转动约束", "number"]
    ],
    rows: [
      ["tower_base_bc", 1, 1, 1, 1, 1, 1],
      ["terminal_bc", 1, 1, 1, 0, 0, 0]
    ]
  }
};

delete TABLES.templateRows;
delete TABLES.slotRows;
TABLES.chainPointRows.columns = [
  ["point_name", "控制点名称", "text"],
  ["kind", "类型", "text"],
  ["x", "全局 X 坐标 m", "number"],
  ["y", "全局 Y 坐标 m", "number"],
  ["z", "全局 Z 坐标 m", "number"],
  ["template_name", "塔型", "select:towerTypes"],
  ["tower_direction_deg", "塔方向角 °（auto=沿线路）", "text"]
];
TABLES.chainPointRows.rows = [
  ["TERM_L", "terminal", -400, 0, 0, "", "auto"],
  ["T1", "tower", 0, 0, 0, "tower_ref_liu", "auto"],
  ["T2", "tower", 400, 0, 0, "tower_ref_liu", "auto"],
  ["T3", "tower", 800, 0, 0, "tower_ref_liu", "auto"],
  ["TERM_R", "terminal", 1200, 0, 0, "", "auto"]
];
TABLES.wireDefaultRows.columns = [
  ["wire_kind", "线类型", "text"],
  ["enabled", "是否生成", "number"],
  ["t_horizontal_n", "水平张力 N", "number"],
  ["w_npm", "单位重力 N/m", "number"],
  ["mat_tag", "材料", "select:materials"],
  ["sec_tag", "截面", "select:sections"]
];
TABLES.wireDefaultRows.rows = [
  ["conductor", 1, 34504, 20.01, "ACSR_GA_EQ", "ACSR_GA"],
  ["ground", 1, 20751, 5.4, "OPGW24_EQ", "OPGW24"]
];
TABLES.insulatorRows.columns = [
  ["wire_kind", "线类型", "text"],
  ["enable", "是否设置绝缘子", "number"],
  ["length", "绝缘子长度 m", "number"],
  ["part_name", "部件名称", "text"],
  ["mat_tag", "材料", "select:materials"],
  ["sec_tag", "截面", "select:sections"]
];
TABLES.insulatorRows.rows = [
  ["conductor", 1, 2, "P_INS_SUS_COND", "INSULATOR_EQ", "INS_SUS_EQ"],
  ["ground", 0, 0, "P_INS_SUS_GND", "INSULATOR_EQ", "INS_SUS_EQ"]
];

const DEFAULT_TOWER_EDIT_ROWS = {
  towerBodyRows: JSON.parse(JSON.stringify(TABLES.towerBodyRows.rows)),
  towerWidthProfileRows: JSON.parse(JSON.stringify(TABLES.towerWidthProfileRows.rows)),
  towerDiaphragmRows: JSON.parse(JSON.stringify(TABLES.towerDiaphragmRows.rows)),
  towerHeadRows: JSON.parse(JSON.stringify(TABLES.towerHeadRows.rows)),
  towerBracingRows: JSON.parse(JSON.stringify(TABLES.towerBracingRows.rows))
};

async function api(path, options = {}) {
  const res = await fetch(path, {headers: {"Content-Type": "application/json"}, ...options});
  const data = await res.json();
  if (!res.ok) throw new Error(localizeRuntimeMessage(data.error || data.message || res.statusText, res.status));
  return data;
}

function localizeApiError(message, status) {
  const text = String(message || "").trim();
  if (!text) return translateText(status === 404 ? "接口不存在或当前服务版本过旧。" : "请求失败。");
  if (text === "not found") return translateText("接口不存在或当前服务版本过旧。");
  if (text.startsWith("Project not found:")) return translateText("项目不存在：") + text.slice("Project not found:".length).trim();
  if (text === "task not found") return translateText("任务不存在。");
  if (text === "invalid path") return translateText("文件路径无效。");
  if (text === "Tower type has no complete editable modeling parameters.") return towerEditParametersMessage();
  if (text.includes("wind force point file not found")) return translateText("未找到风荷载点文件，请先生成风荷载。");
  if (text.includes("wind diagnostic files not found")) return translateText("未找到风场诊断文件，请先生成风荷载。");
  const translated = translateText(text);
  if (currentLanguage === "en" && /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(translated)) {
    return `Request failed${status ? ` (${status})` : ""}. Check the current inputs and runtime log.`;
  }
  return translated;
}

function localizeRuntimeMessage(message, status = 0) {
  const matching=matchingErrorText(message);if(matching)return matching;
  return localizedPreviewMessage(message, status);
}

function syncNavigationUrl() {
  if (!navigationUrlReady) return;
  const url = new URL(window.location.href);
  const page = document.querySelector(".page.active")?.dataset.page || "projects";
  url.searchParams.set("page", page);
  const values = {
    project: currentProject || "",
    "model-section": page === "modeling" ? document.querySelector("[data-model-section].active")?.dataset.modelSection : "",
    "load-category": page === "loads" ? document.querySelector("[data-load-category-target].active")?.dataset.loadCategoryTarget : "",
    "load-section": page === "loads" ? document.querySelector("[data-load-section].active")?.dataset.loadSection : "",
    "seismic-mode": page === "loads" && document.querySelector('[data-load-category-target="seismic"].active') ? document.querySelector("[data-seismic-mode-target].active")?.dataset.seismicModeTarget : ""
  };
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url.href);
}

function showPage(page) {
  document.querySelectorAll(".page").forEach((section) => {
    section.classList.toggle("active", section.dataset.page === page);
  });
  document.querySelectorAll("[data-page-target]").forEach((button) => {
    button.classList.toggle("active", button.dataset.pageTarget === page);
  });
  if (page === "modeling") showModelSection(document.querySelector("[data-model-section].active")?.dataset.modelSection || "model-project");
  if (page === "loads") {
    const category = document.querySelector("[data-load-category-target].active")?.dataset.loadCategoryTarget || "wind";
    showLoadCategory(category);
    scheduleTerrainTowerPreview(0);
    scheduleTerrainElevationQuery(0);
  }
  if (page === "files") {
    loadProjectProcessResults();
    loadEarthquakeAnalysisRecords();
  }
  if (["modeling", "loads", "analysis"].includes(page)) renderModuleResultPanels();
  syncNavigationUrl();
}

function showModelSection(section) {
  document.querySelectorAll("[data-model-section]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.modelSection === section);
  });
  document.querySelectorAll("[data-model-target]").forEach((button) => {
    button.classList.toggle("active", button.dataset.modelTarget === section);
  });
  syncNavigationUrl();
}

function showLoadSection(section) {
  document.querySelectorAll("[data-load-section]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.loadSection === section);
  });
  document.querySelectorAll("[data-load-target]").forEach((button) => {
    button.classList.toggle("active", button.dataset.loadTarget === section);
  });
  syncNavigationUrl();
  window.TLSTerrainWind?.scheduleWind();
  window.TLSTerrainWind?.scheduleFactors();
}

function showSeismicMode(mode) {
  const selected = ["response", "psd", "imported"].includes(mode) ? mode : "response";
  const manualPanel = document.querySelector(".seismic-assignment-panel");
  if (manualPanel) manualPanel.hidden = selected !== "imported";
  document.querySelectorAll("[data-seismic-mode-target]").forEach((button) => {
    const active = button.dataset.seismicModeTarget === selected;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  syncNavigationUrl();
  const frame = $("earthquakeModuleFrame");
  if (!frame) return;
  frame.dataset.activeMode = selected;
  if (!frame.getAttribute("src")) {
    seismicFrameReady = false;
    const parameters = new URLSearchParams({
      embedded: "1",
      mode: selected,
      theme: currentTheme,
      lang: currentLanguage,
      v: "20260723-load-theme-lang-fix-3",
    });
    frame.setAttribute("src", `/earthquake/?${parameters.toString()}`);
    return;
  }
  frame.contentWindow?.postMessage({type: "tls-seismic-mode", mode: selected}, window.location.origin);
}

function showLoadCategory(category) {
  const selected = category === "seismic" ? "seismic" : "wind";
  document.querySelectorAll("[data-load-category-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.loadCategoryPanel !== selected;
  });
  document.querySelectorAll("[data-load-category-target]").forEach((button) => {
    button.classList.toggle("active", button.dataset.loadCategoryTarget === selected);
  });
  document.querySelectorAll("[data-sidebar-load-methods]").forEach((nav) => {
    nav.hidden = nav.dataset.sidebarLoadMethods !== selected;
  });
  const saveButton = $("saveLoadPage");
  if (saveButton) saveButton.hidden = selected !== "wind";
  if (selected === "wind") {
    showLoadSection(document.querySelector("[data-load-section].active")?.dataset.loadSection || "load-points");
  } else {
    showSeismicMode(document.querySelector("[data-seismic-mode-target].active")?.dataset.seismicModeTarget || "response");
  }
  syncNavigationUrl();
}

function libraryKey(name) {
  if (name === "memberTypes") return "member_types";
  return name;
}

function libraryOptionValue(row, source) {
  if (source === "memberTypes") return row.code ?? "";
  return row.name ?? "";
}

function libraryOptions(source, scope = "") {
  if (source === "towerTypes") {
    return towerTypes.map((row) => ({value: row.name, label: row.name}));
  }
  const rows = libraryData[libraryKey(source)] || [];
  return rows.filter((row) => !scope || row.scope === scope).map((row) => ({
    value: String(libraryOptionValue(row, source)),
    label: source === "memberTypes"
      ? `${row.code ?? ""}${row.name ? " - " + memberTypeDisplayName(row.scope, row.code, row.name) : ""}`
      : `${row.name ?? ""}${row.role ? " - " + row.role : ""}`
  })).filter((item) => item.value !== "");
}

function escapeAttr(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function columnOptions(col) {
  return col?.[3] || {};
}

function roundTowerDimension(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 1000000) / 1000000;
}

const TOWER_EDITOR_GUIDE_TABLES = new Set(["towerWidthProfileRows", "towerBodyRows", "towerDiaphragmRows", "towerHeadRows", "towerBracingRows"]);
const TOWER_EDITOR_GUIDE_SCOPES = {
  towerWidthProfileRows: "width",
  towerBodyRows: "body",
  towerDiaphragmRows: "diaphragm",
  towerHeadRows: "head",
  towerBracingRows: "head"
};
const towerEditorGuideSelection = {
  towerWidthProfileRows: 0,
  towerBodyRows: 0,
  towerDiaphragmRows: 0,
  towerHeadRows: 0,
  towerBracingRows: 0
};

function towerEditorGuideSelectedIndex(tableId) {
  const rows = [...($(tableId)?.querySelectorAll("tr") || [])];
  if (!rows.length) return -1;
  const marked = rows.findIndex((row) => row.dataset.guideSelected === "1");
  if (marked >= 0) towerEditorGuideSelection[tableId] = marked;
  const selected = Math.max(0, Math.min(rows.length - 1, Number(towerEditorGuideSelection[tableId]) || 0));
  towerEditorGuideSelection[tableId] = selected;
  return selected;
}

function markTowerEditorGuideRows() {
  TOWER_EDITOR_GUIDE_TABLES.forEach((tableId) => {
    const rows = [...($(tableId)?.querySelectorAll("tr") || [])];
    const selected = towerEditorGuideSelectedIndex(tableId);
    rows.forEach((row, index) => {
      const active = index === selected;
      row.dataset.guideSelected = active ? "1" : "0";
      row.classList.toggle("tower-guide-selected", active);
      row.querySelector("[data-show-tower-guide]")?.classList.toggle("active", active);
    });
  });
}

function showTowerEditorRowGuide(tableId, row) {
  const rows = [...($(tableId)?.querySelectorAll("tr") || [])];
  const index = rows.indexOf(row);
  if (index < 0) return;
  rows.forEach((item) => { item.dataset.guideSelected = item === row ? "1" : "0"; });
  towerEditorGuideSelection[tableId] = index;
  if (["towerHeadRows", "towerBracingRows"].includes(tableId)) {
    const headNo = Number(row.querySelector('[data-field="head_no"]')?.value);
    const companionId = tableId === "towerHeadRows" ? "towerBracingRows" : "towerHeadRows";
    const companionRows = [...($(companionId)?.querySelectorAll("tr") || [])];
    const companionIndex = companionRows.findIndex((item) => Number(item.querySelector('[data-field="head_no"]')?.value) === headNo);
    if (companionIndex >= 0) {
      companionRows.forEach((item, rowIndex) => { item.dataset.guideSelected = rowIndex === companionIndex ? "1" : "0"; });
      towerEditorGuideSelection[companionId] = companionIndex;
    }
  }
  renderTowerEditorDimensionGuides();
  const scope = TOWER_EDITOR_GUIDE_SCOPES[tableId];
  document.querySelector(`[data-tower-dimension-guide="${scope}"]`)?.scrollIntoView({block: "nearest", behavior: "smooth"});
}

function normalizeTowerBodyRows(rows) {
  let zTop = 0;
  return (rows || []).map((row, index) => {
    const source = Array.isArray(row)
      ? Object.fromEntries(TABLES.towerBodyRows.columns.map(([field], colIndex) => [field, row[colIndex]]))
      : {...(row || {})};
    const height = Number(source.height);
    zTop += Number.isFinite(height) ? height : 0;
    return {
      ...source,
      segment_no: index + 1,
      z_top: roundTowerDimension(zTop)
    };
  });
}

function normalizeTowerWidthProfileRows(rows) {
  return (rows || []).map((row, index) => ({...(row || {}), control_no: index + 1}));
}

function normalizeTowerDiaphragmRows(rows) {
  return (rows || []).map((row, index) => ({...(row || {}), diaphragm_no: index + 1}));
}

function numberSequence(value) {
  return String(value ?? "").match(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi)?.map(Number).filter(Number.isFinite) || [];
}

let towerHeadFoldEditorRow = null;

function towerHeadFoldValues(row) {
  const sequences = ["reach_segments", "tip_widths", "tip_heights", "nseg_per_reach"].map((field) => numberSequence(row?.querySelector(`[data-field="${field}"]`)?.value));
  const count = Math.max(...sequences.map((values) => values.length), 1);
  return Array.from({length: count}, (_, index) => ({
    reach: sequences[0][index] ?? "",
    width: sequences[1][index] ?? "",
    height: sequences[2][index] ?? "",
    panels: sequences[3][index] ?? ""
  }));
}

function updateTowerHeadFoldSummary() {
  const summary = $("towerHeadFoldSummary");
  if (!summary || !towerHeadFoldEditorRow) return;
  const headNo = towerHeadFoldEditorRow.querySelector('[data-field="head_no"]')?.value || "";
  const count = $("towerHeadFoldRows")?.querySelectorAll("tr").length || 0;
  summary.textContent = languageText(`塔头模块 ${headNo} · 当前 ${count} 折`, `Tower-head module ${headNo} · ${count} folds`, `塔頭模組 ${headNo} · 目前 ${count} 折`);
}

function writeTowerHeadFoldValues() {
  if (!towerHeadFoldEditorRow) return;
  const foldRows = [...($("towerHeadFoldRows")?.querySelectorAll("tr") || [])];
  const values = {
    reach_segments: foldRows.map((row) => row.querySelector('[data-fold-field="reach"]')?.value.trim() || ""),
    tip_widths: foldRows.map((row) => row.querySelector('[data-fold-field="width"]')?.value.trim() || ""),
    tip_heights: foldRows.map((row) => row.querySelector('[data-fold-field="height"]')?.value.trim() || ""),
    nseg_per_reach: foldRows.map((row) => row.querySelector('[data-fold-field="panels"]')?.value.trim() || "")
  };
  Object.entries(values).forEach(([field, sequence]) => {
    const input = towerHeadFoldEditorRow.querySelector(`[data-field="${field}"]`);
    if (input) input.value = sequence.join(" ").trim();
  });
  updateTowerHeadFoldSummary();
  refreshTowerDerivedRows(false);
  setModelDirty(true);
  updateModelModeState();
}

function appendTowerHeadFoldEditorRow(values = {}) {
  const body = $("towerHeadFoldRows");
  if (!body) return;
  const row = document.createElement("tr");
  row.innerHTML = `<td data-fold-index></td><td><input type="number" step="any" data-fold-field="reach" value="${escapeAttr(values.reach ?? "")}"></td><td><input type="number" step="any" data-fold-field="width" value="${escapeAttr(values.width ?? "")}"></td><td><input type="number" step="any" data-fold-field="height" value="${escapeAttr(values.height ?? "")}"></td><td><input type="number" step="1" min="1" data-fold-field="panels" value="${escapeAttr(values.panels ?? "")}"></td><td><button type="button" class="secondary compact" data-remove-head-fold>${escapeHtml(languageText("删除", "Delete", "刪除"))}</button></td>`;
  body.appendChild(row);
  row.querySelectorAll("input").forEach((input) => {
    input.addEventListener("input", writeTowerHeadFoldValues);
    input.addEventListener("change", writeTowerHeadFoldValues);
  });
  row.querySelector("[data-remove-head-fold]")?.addEventListener("click", () => {
    if ((body.querySelectorAll("tr").length || 0) <= 1) return;
    row.remove();
    [...body.querySelectorAll("tr")].forEach((item, index) => { item.querySelector("[data-fold-index]").textContent = index + 1; });
    writeTowerHeadFoldValues();
  });
  [...body.querySelectorAll("tr")].forEach((item, index) => { item.querySelector("[data-fold-index]").textContent = index + 1; });
  updateTowerHeadFoldSummary();
}

function openTowerHeadFoldEditor(row) {
  towerHeadFoldEditorRow = row;
  showTowerEditorRowGuide("towerHeadRows", row);
  const body = $("towerHeadFoldRows");
  if (!body) return;
  body.innerHTML = "";
  towerHeadFoldValues(row).forEach((values) => appendTowerHeadFoldEditorRow(values));
  const modal = $("towerHeadFoldModal");
  modal?.classList.add("active");
  modal?.setAttribute("aria-hidden", "false");
  updateTowerHeadFoldSummary();
}

function closeTowerHeadFoldEditor() {
  const modal = $("towerHeadFoldModal");
  modal?.classList.remove("active");
  modal?.setAttribute("aria-hidden", "true");
  towerHeadFoldEditorRow = null;
}
function legacyWidthZonesFromBodyRows(bodyRows) {
  const count = bodyRows.length;
  const controls = bodyRows.map((row, index) => ({
    segment: Number(row.segment_no) || index + 1,
    width: Number(row.width_control)
  })).filter((item) => Number.isFinite(item.width) && item.width > 0);
  if (!controls.length) return count ? [{zone_no: 1, start_segment: 1, end_segment: count, bottom_width: 1, top_width: 1}] : [];
  if (controls.length === 1) return [{zone_no: 1, start_segment: 1, end_segment: count, bottom_width: controls[0].width, top_width: controls[0].width}];
  const zones = [];
  for (let index = 0; index < controls.length - 1; index += 1) {
    const current = controls[index];
    const next = controls[index + 1];
    const end = index === controls.length - 2 ? count : Math.max(current.segment, next.segment - 1);
    zones.push({zone_no: zones.length + 1, start_segment: current.segment, end_segment: end, bottom_width: current.width, top_width: next.width});
  }
  return zones;
}

function legacyWidthProfileFromRows(bodyRows, widthZoneRows = null) {
  const rows = normalizeTowerBodyRows(bodyRows || []);
  const zLevels = [0, ...rows.map((row) => Number(row.z_top) || 0)];
  const zones = Array.isArray(widthZoneRows) && widthZoneRows.length
    ? widthZoneRows
    : legacyWidthZonesFromBodyRows(rows);
  const points = [];
  const addPoint = (zLevel, width) => {
    if (!Number.isFinite(zLevel) || !(Number(width) > 0)) return;
    const last = points[points.length - 1];
    if (last && Math.abs(Number(last.z_level) - zLevel) <= 1e-6) {
      last.width = Number(width);
    } else {
      points.push({control_no: points.length + 1, z_level: roundTowerDimension(zLevel), width: Number(width)});
    }
  };
  zones.forEach((zone) => {
    const start = Number(zone.start_segment);
    const end = Number(zone.end_segment);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end >= zLevels.length) return;
    addPoint(zLevels[start - 1], zone.bottom_width);
    addPoint(zLevels[end], zone.top_width);
  });
  if (points.length < 2 && rows.length) {
    const width = Number(points[0]?.width) || 1;
    return normalizeTowerWidthProfileRows([
      {z_level: 0, width},
      {z_level: zLevels[zLevels.length - 1], width}
    ]);
  }
  return normalizeTowerWidthProfileRows(points);
}

function legacyDiaphragmsFromBodyRows(bodyRows) {
  const rows = [];
  bodyRows.forEach((row, index) => {
    if (row.diaphragm_type === "" || row.diaphragm_type == null) return;
    rows.push({
      diaphragm_no: rows.length + 1,
      segment_top_index: Number(row.segment_no) || index + 1,
      z_level: row.z_top ?? "",
      panel_width: row.width_top ?? "",
      diaphragm_type: row.diaphragm_type,
      diag_mat: row.diaphragm_diag_mat ?? "",
      diag_sec: row.diaphragm_diag_sec ?? "",
      sec_mat: row.diaphragm_sec_mat ?? "",
      sec_sec: row.diaphragm_sec_sec ?? ""
    });
  });
  return rows;
}

function towerWidthAtElevation(points, zLevel) {
  if (!points.length || !Number.isFinite(zLevel)) return NaN;
  if (zLevel < points[0].z - 1e-6 || zLevel > points[points.length - 1].z + 1e-6) return NaN;
  for (let index = 0; index < points.length - 1; index += 1) {
    const lower = points[index];
    const upper = points[index + 1];
    if (zLevel < lower.z - 1e-6 || zLevel > upper.z + 1e-6) continue;
    const ratio = upper.z > lower.z ? (zLevel - lower.z) / (upper.z - lower.z) : 0;
    return lower.width + (upper.width - lower.width) * ratio;
  }
  return points[points.length - 1].width;
}

function towerWidthState(bodyRows, profileRows) {
  const errors = [];
  const count = bodyRows.length;
  const levels = Array(count + 1).fill(NaN);
  const heights = bodyRows.map((row) => Number(row.height));
  const points = normalizeTowerWidthProfileRows(profileRows).map((row) => ({
    z: Number(row.z_level), width: Number(row.width)
  }));
  if (!count) errors.push("至少需要一个塔身节段。");
  heights.forEach((height, index) => {
    if (!(height > 0)) errors.push(`第 ${index + 1} 节段高度必须大于 0。`);
  });
  if (points.length < 2) errors.push("至少需要两个塔身宽度控制点。");
  points.forEach((point, index) => {
    if (!Number.isFinite(point.z) || point.z < 0) errors.push(`第 ${index + 1} 个宽度控制点标高无效。`);
    if (!(point.width > 0)) errors.push(`第 ${index + 1} 个宽度控制点的塔宽必须大于 0。`);
    if (index === 0 && Math.abs(point.z) > 1e-6) errors.push("第一个宽度控制点标高必须为 0。");
    if (index > 0 && !(point.z > points[index - 1].z)) errors.push(`第 ${index + 1} 个宽度控制点标高必须严格递增。`);
  });
  const zLevels = [0];
  heights.forEach((height) => zLevels.push(zLevels[zLevels.length - 1] + (Number.isFinite(height) ? height : 0)));
  const bodyHeight = zLevels[zLevels.length - 1] || 0;
  const profileHeight = points.length ? points[points.length - 1].z : 0;
  if (count && Number.isFinite(profileHeight) && Math.abs(bodyHeight - profileHeight) > 1e-6) {
    errors.push(`塔身节段累计高度 ${roundTowerDimension(bodyHeight)} m 必须等于最高宽度控制点标高 ${roundTowerDimension(profileHeight)} m。`);
  }
  if (count) {
    points.slice(1, -1).forEach((point) => {
      if (!zLevels.slice(1, -1).some((boundary) => Math.abs(boundary - point.z) <= 1e-6)) {
        errors.push(`宽度控制点标高 ${roundTowerDimension(point.z)} m 必须与一个塔身节段边界重合。`);
      }
    });
  }
  zLevels.forEach((zLevel, index) => {
    levels[index] = towerWidthAtElevation(points, zLevel);
  });
  return {levels, errors, points, zLevels, bodyHeight, profileHeight};
}

function renderTowerWidthProfileGuide(state = null) {
  const svg = $("towerWidthProfileGuide");
  if (!svg) return;
  const widthState = state || towerWidthState(
    $("towerBodyRows") ? collectTable("towerBodyRows") : [],
    $("towerWidthProfileRows") ? collectTable("towerWidthProfileRows") : []
  );
  const points = (widthState.points || []).map((point, rowIndex) => ({...point, rowIndex})).filter((point) => Number.isFinite(point.z) && point.width > 0);
  if (points.length < 2) {
    svg.innerHTML = `<text x="310" y="150" text-anchor="middle" class="tower-live-empty">${escapeHtml(languageText("至少输入两个宽度控制点。", "Enter at least two width control points.", "至少輸入兩個寬度控制點。"))}</text>`;
    return;
  }
  const maxZ = Math.max(points[points.length - 1].z, 1);
  const maxWidth = Math.max(...points.map((point) => point.width), 1);
  const centerX = 270;
  const yAt = (z) => 260 - (z / maxZ) * 220;
  const halfAt = (width) => (width / maxWidth) * 135;
  const left = points.map((point) => `${centerX - halfAt(point.width)},${yAt(point.z)}`);
  const right = [...points].reverse().map((point) => `${centerX + halfAt(point.width)},${yAt(point.z)}`);
  const zones = points.slice(0, -1).map((point, index) => {
    const next = points[index + 1];
    const y0 = yAt(point.z);
    const y1 = yAt(next.z);
    const x0 = halfAt(point.width);
    const x1 = halfAt(next.width);
    return `<path class="width-profile-zone zone-${index % 2}" d="M ${centerX - x0} ${y0} L ${centerX + x0} ${y0} L ${centerX + x1} ${y1} L ${centerX - x1} ${y1} Z"/>`;
  }).join("");
  const selectedRowIndex = towerEditorGuideSelectedIndex("towerWidthProfileRows");
  const selectedPoint = points.find((point) => point.rowIndex === selectedRowIndex) || points[0];
  const controls = points.map((point) => {
    const y = yAt(point.z);
    const half = halfAt(point.width);
    const active = point === selectedPoint ? " selected" : "";
    return `<circle class="width-profile-control${active}" cx="${centerX - half}" cy="${y}" r="${point === selectedPoint ? 5 : 3}"/><circle class="width-profile-control${active}" cx="${centerX + half}" cy="${y}" r="${point === selectedPoint ? 5 : 3}"/>`;
  }).join("");
  const selectedY = yAt(selectedPoint.z);
  const selectedHalf = halfAt(selectedPoint.width);
  const baseY = yAt(0);
  const selectedGuide = `<line class="width-profile-dimension selected" x1="${centerX - selectedHalf}" y1="${selectedY}" x2="${centerX + selectedHalf}" y2="${selectedY}" marker-start="url(#widthProfileArrow)" marker-end="url(#widthProfileArrow)"/>
    <line class="width-profile-leader" x1="${centerX + selectedHalf + 7}" y1="${selectedY}" x2="470" y2="${selectedY}"/><text class="width-profile-label" x="480" y="${selectedY + 4}">${towerGuideSubscript("B", selectedPoint.rowIndex)} = ${roundTowerDimension(selectedPoint.width)} m</text>
    <line class="width-profile-dimension selected" x1="72" y1="${baseY}" x2="72" y2="${selectedY}" marker-start="url(#widthProfileArrow)" marker-end="url(#widthProfileArrow)"/><text class="width-profile-label" x="60" y="${(baseY + selectedY) / 2}" text-anchor="middle" transform="rotate(-90 60 ${(baseY + selectedY) / 2})">${towerGuideSubscript("z", selectedPoint.rowIndex)} = ${roundTowerDimension(selectedPoint.z)} m</text>`;
  svg.innerHTML = `<defs><marker id="widthProfileArrow" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs>
    ${zones}<path class="width-profile-outline" d="M ${left.join(" L ")} L ${right.join(" L ")} Z"/>${controls}${selectedGuide}
    <line class="width-profile-axis" x1="${centerX}" y1="26" x2="${centerX}" y2="270"/>
    <text class="width-profile-caption" x="24" y="286">${escapeHtml(languageText(`当前显示第 ${selectedPoint.rowIndex + 1} 个控制点；相邻控制点构成线性宽度分区`, `Showing control point ${selectedPoint.rowIndex + 1}; adjacent controls define linear width zones`, `目前顯示第 ${selectedPoint.rowIndex + 1} 個控制點；相鄰控制點構成線性寬度分區`))}</text>`;
}

let towerLivePreviewFrame = 0;
let towerLivePreviewRevision = 0;

function scheduleTowerLivePreview() {
  if (towerLivePreviewFrame) cancelAnimationFrame(towerLivePreviewFrame);
  towerLivePreviewRevision += 1;
  const revision = towerLivePreviewRevision;
  towerLivePreviewFrame = requestAnimationFrame(() => {
    towerLivePreviewFrame = 0;
    renderTowerLivePreview(revision);
  });
}

function refreshTowerDerivedRows(markDirty = false) {
  const body = $("towerBodyRows");
  if (!body) return;
  let zTop = 0;
  const bodyRows = [];
  body.querySelectorAll("tr").forEach((tr, index) => {
    const height = Number(tr.querySelector('[data-field="height"]')?.value);
    zTop += Number.isFinite(height) ? height : 0;
    const segmentInput = tr.querySelector('[data-field="segment_no"]');
    const zTopInput = tr.querySelector('[data-field="z_top"]');
    if (segmentInput) segmentInput.value = index + 1;
    if (zTopInput) zTopInput.value = roundTowerDimension(zTop);
    bodyRows.push({height});
  });
  const profileRows = collectTable("towerWidthProfileRows");
  const widthState = towerWidthState(bodyRows, profileRows);
  body.querySelectorAll("tr").forEach((tr, index) => {
    const bottom = tr.querySelector('[data-field="width_bottom"]');
    const top = tr.querySelector('[data-field="width_top"]');
    if (bottom) bottom.value = Number.isFinite(widthState.levels[index]) ? roundTowerDimension(widthState.levels[index]) : "";
    if (top) top.value = Number.isFinite(widthState.levels[index + 1]) ? roundTowerDimension(widthState.levels[index + 1]) : "";
  });
  $("towerWidthProfileRows")?.querySelectorAll("tr").forEach((tr, index) => {
    const controlNo = tr.querySelector('[data-field="control_no"]');
    if (controlNo) controlNo.value = index + 1;
  });
  $("towerDiaphragmRows")?.querySelectorAll("tr").forEach((tr, index) => {
    const diaphragmNo = tr.querySelector('[data-field="diaphragm_no"]');
    const segmentIndex = Number(tr.querySelector('[data-field="segment_top_index"]')?.value);
    const zLevel = tr.querySelector('[data-field="z_level"]');
    const panelWidth = tr.querySelector('[data-field="panel_width"]');
    if (diaphragmNo) diaphragmNo.value = index + 1;
    if (zLevel) zLevel.value = Number.isInteger(segmentIndex) && segmentIndex >= 1 && segmentIndex <= bodyRows.length
      ? roundTowerDimension(bodyRows.slice(0, segmentIndex).reduce((sum, row) => sum + (Number(row.height) || 0), 0)) : "";
    if (panelWidth) panelWidth.value = Number.isInteger(segmentIndex) && Number.isFinite(widthState.levels[segmentIndex])
      ? roundTowerDimension(widthState.levels[segmentIndex]) : "";
  });
  renderTowerEditorDimensionGuides(widthState);
  scheduleTowerLivePreview();
  if (markDirty) {
    setModelDirty(true);
    updateModelModeState();
  }
}

function towerEditorValidation(bodyRows, profileRows, diaphragmRows, headRows, bracingRows) {
  const state = towerWidthState(bodyRows, profileRows);
  const errors = [...state.errors];
  const segmentCount = bodyRows.length;
  const bodyHeight = state.bodyHeight;
  const elevationTolerance = Math.max(1.0e-6, Math.abs(bodyHeight) * 1.0e-9);
  const diaphragmSegments = new Set();
  diaphragmRows.forEach((row, index) => {
    const segment = Number(row.segment_top_index);
    if (!Number.isInteger(segment) || segment < 1 || segment > segmentCount) errors.push(`第 ${index + 1} 个横隔的节段编号无效。`);
    if (diaphragmSegments.has(segment)) errors.push(`节段 ${segment} 顶面重复设置横隔。`);
    diaphragmSegments.add(segment);
  });
  const headByNo = new Map();
  headRows.forEach((row, index) => {
    const headNo = Number(row.head_no) || index + 1;
    headByNo.set(headNo, row);
    const headType = Number(row.head_type);
    const zRef = Number(row.z_ref);
    const rootHeight = Number(row.root_height);
    if (![1, 2].includes(headType)) errors.push(`塔头 ${headNo} 类型必须为 1 或 2。`);
    if (!(rootHeight > 0)) errors.push(`塔头 ${headNo} 的根部目标高度必须大于 0。`);
    if (headType === 1 && !(zRef >= -elevationTolerance && zRef < bodyHeight - elevationTolerance)) errors.push(`塔头 ${headNo} 的导线横担 z_ref 必须低于塔身顶面 ${roundTowerDimension(bodyHeight)} m。`);
    if (headType === 2 && !(zRef > elevationTolerance && zRef <= bodyHeight + elevationTolerance)) errors.push(`塔头 ${headNo} 的地线支架 z_ref 必须位于塔身高度范围内。`);
    const arrays = [numberSequence(row.reach_segments), numberSequence(row.tip_widths), numberSequence(row.tip_heights), numberSequence(row.nseg_per_reach)];
    if (!arrays[0].length || arrays.some((values) => values.length !== arrays[0].length)) errors.push(`塔头 ${headNo} 的 Lᵢ、bᵢ、hᵢ、nᵢ 数量必须一致。`);
    if (arrays[3].some((value) => !Number.isInteger(value) || value < 1)) errors.push(`塔头 ${headNo} 的各折面板数必须为正整数。`);
  });
  bracingRows.forEach((row, index) => {
    const headNo = Number(row.head_no) || index + 1;
    const head = headByNo.get(headNo);
    if (!head) {
      errors.push(`腹杆组 ${headNo} 没有对应塔头。`);
      return;
    }
    const totalPanels = numberSequence(head.nseg_per_reach).reduce((sum, value) => sum + value, 0);
    [["侧面", row.side_type, row.side_span], ["顶面", row.top_type, row.top_span], ["底面", row.bot_type, row.bot_span]].forEach(([label, types, spans]) => {
      const typeValues = numberSequence(types);
      const spanValues = numberSequence(spans);
      if (spanValues.some((value) => !Number.isInteger(value) || value < 1) || typeValues.length !== spanValues.length || spanValues.reduce((sum, value) => sum + value, 0) !== totalPanels) {
        errors.push(`塔头 ${headNo} 的${label}腹杆 type/span 不匹配总面板数 ${totalPanels}。`);
      }
    });
  });
  return {...state, errors: [...new Set(errors)]};
}

function assertTowerEditorValid() {
  const validation = towerEditorValidation(
    collectTable("towerBodyRows"), collectTable("towerWidthProfileRows"), collectTable("towerDiaphragmRows"),
    collectTable("towerHeadRows"), collectTable("towerBracingRows")
  );
  if (validation.errors.length) throw new Error(validation.errors.join("\n"));
}

function renderTowerLivePreview2dLegacy() {
  const svg = $("towerLivePreview");
  const validationNode = $("towerLiveValidation");
  if (!svg || !validationNode || !$("towerBodyRows")) return;
  let bodyRows = [];
  let zoneRows = [];
  let diaphragmRows = [];
  let headRows = [];
  let bracingRows = [];
  try {
    bodyRows = collectTable("towerBodyRows");
    zoneRows = collectTable("towerWidthZoneRows");
    diaphragmRows = collectTable("towerDiaphragmRows");
    headRows = collectTable("towerHeadRows");
    bracingRows = collectTable("towerBracingRows");
  } catch (error) {
    validationNode.className = "tower-live-validation invalid";
    validationNode.textContent = localizeRuntimeMessage(error.message);
    svg.innerHTML = "";
    return;
  }
  const validation = towerEditorValidation(bodyRows, zoneRows, diaphragmRows, headRows, bracingRows);
  validationNode.className = `tower-live-validation ${validation.errors.length ? "invalid" : "valid"}`;
  validationNode.innerHTML = validation.errors.length
    ? validation.errors.slice(0, 4).map((error) => `<div>${escapeHtml(error)}</div>`).join("")
    : `<div>${escapeHtml(languageText("参数关系有效。", "Parameter relationships are valid.", "參數關係有效。"))}</div>`;
  if (!bodyRows.length) {
    svg.innerHTML = `<text x="380" y="260" text-anchor="middle" class="tower-live-empty">${escapeHtml(languageText("尚无塔身节段。", "No tower-body segments.", "尚無塔身節段。"))}</text>`;
    return;
  }
  const zLevels = [0];
  bodyRows.forEach((row) => zLevels.push(zLevels[zLevels.length - 1] + Math.max(Number(row.height) || 0, 0)));
  const bodyHeight = zLevels[zLevels.length - 1] || 1;
  const headTop = headRows.reduce((top, row) => Math.max(top, Number(row.z_ref) || 0, (Number(row.z_ref) || 0) + (Number(row.root_height) || 0)), bodyHeight);
  const totalHeight = Math.max(bodyHeight, headTop, 1);
  const reachValues = headRows.flatMap((row) => numberSequence(row.reach_segments));
  const maxReach = Math.max(...reachValues, ...validation.levels.filter(Number.isFinite).map((value) => value / 2), 1);
  const plot = {left: 80, right: 680, top: 34, bottom: 470};
  const centerX = (plot.left + plot.right) / 2;
  const yScale = (plot.bottom - plot.top) / totalHeight;
  const xScale = Math.min((plot.right - plot.left) * 0.43 / maxReach, 42);
  const yAt = (z) => plot.bottom - z * yScale;
  const widthAt = (index) => Number.isFinite(validation.levels[index]) ? validation.levels[index] : 1;
  const bodyMembers = [];
  const segmentLabels = [];
  bodyRows.forEach((row, index) => {
    const y0 = yAt(zLevels[index]);
    const y1 = yAt(zLevels[index + 1]);
    const x0 = widthAt(index) * xScale / 2;
    const x1 = widthAt(index + 1) * xScale / 2;
    const type = Number(row.body_type) || 0;
    bodyMembers.push(`<path d="M ${centerX - x0} ${y0} L ${centerX - x1} ${y1} M ${centerX + x0} ${y0} L ${centerX + x1} ${y1} M ${centerX - x0} ${y0} L ${centerX + x0} ${y0} M ${centerX - x1} ${y1} L ${centerX + x1} ${y1}" class="tower-live-main"/>`);
    const brace = type % 3 === 0
      ? `M ${centerX - x0} ${y0} L ${centerX} ${y1} L ${centerX + x0} ${y0}`
      : type % 2 === 0
        ? `M ${centerX + x0} ${y0} L ${centerX - x1} ${y1}`
        : `M ${centerX - x0} ${y0} L ${centerX + x1} ${y1}`;
    bodyMembers.push(`<path d="${brace}" class="tower-live-brace"/>`);
    segmentLabels.push(`<text x="${centerX + Math.max(x0, x1) + 12}" y="${(y0 + y1) / 2 + 4}" class="tower-live-label">H${index + 1}=${escapeHtml(row.height)}</text>`);
  });
  const diaphragms = diaphragmRows.map((row) => {
    const segment = Number(row.segment_top_index);
    if (!Number.isInteger(segment) || segment < 1 || segment >= zLevels.length) return "";
    const y = yAt(zLevels[segment]);
    const half = widthAt(segment) * xScale / 2;
    return `<line x1="${centerX - half}" y1="${y}" x2="${centerX + half}" y2="${y}" class="tower-live-diaphragm"/><text x="${centerX - half - 10}" y="${y - 6}" text-anchor="end" class="tower-live-dia-label">D${escapeHtml(row.diaphragm_no || "")}</text>`;
  }).join("");
  const heads = headRows.map((row, index) => {
    const zRef = Number(row.z_ref) || 0;
    const rootHeight = Math.max(Number(row.root_height) || 0, 0);
    const reaches = numberSequence(row.reach_segments);
    if (!reaches.length) return "";
    const totalReach = reaches.reduce((sum, value, reachIndex) => reachIndex === 0 ? value : sum + value, 0);
    const rootHalf = Math.max(widthAt(Math.min(zLevels.findIndex((z) => z >= zRef), bodyRows.length)) * xScale / 2, 4);
    const y0 = yAt(zRef);
    const y1 = yAt(Number(row.head_type) === 2 ? zRef - rootHeight : zRef + rootHeight);
    const tip = totalReach * xScale;
    return `<g class="tower-live-head"><path d="M ${centerX - rootHalf} ${y0} L ${centerX - tip} ${y0} M ${centerX + rootHalf} ${y0} L ${centerX + tip} ${y0} M ${centerX - rootHalf} ${y1} L ${centerX - tip} ${y0} M ${centerX + rootHalf} ${y1} L ${centerX + tip} ${y0}"/><text x="${centerX + tip + 8}" y="${y0 - 7}" class="tower-live-label">L${index + 1}=${roundTowerDimension(totalReach)} m</text></g>`;
  }).join("");
  const totalDimension = `<line x1="48" y1="${plot.bottom}" x2="48" y2="${yAt(totalHeight)}" class="tower-live-dimension"/><text x="38" y="${(plot.bottom + yAt(totalHeight)) / 2}" transform="rotate(-90 38 ${(plot.bottom + yAt(totalHeight)) / 2})" text-anchor="middle" class="tower-live-label">H=${roundTowerDimension(totalHeight)} m</text>`;
  svg.innerHTML = `<defs><marker id="towerLiveArrow" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs><line x1="${centerX}" y1="${plot.top}" x2="${centerX}" y2="${plot.bottom}" class="tower-live-axis"/>${bodyMembers.join("")}${diaphragms}${heads}${segmentLabels.join("")}${totalDimension}<text x="${centerX}" y="505" text-anchor="middle" class="tower-live-caption">${escapeHtml($("newTowerName")?.value || "web_tower_type")}</text>`;
}

function addTowerLiveSegment(groups, kind, a, b) {
  if (![...a, ...b].every(Number.isFinite)) return;
  if ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 < 1.0e-12) return;
  groups[kind].push(a[0], a[2], a[1], b[0], b[2], b[1]);
}

function towerLiveGeometryLegacy(bodyRows, widthState, diaphragmRows, headRows) {
  const groups = {main: [], brace: [], diaphragm: [], head: []};
  const zLevels = widthState.zLevels || [0];
  const widths = widthState.levels || [];
  const cornersAt = (level) => {
    const half = Math.max(Number(widths[level]) || 0, 0) / 2;
    const z = zLevels[level] || 0;
    return [[-half, -half, z], [half, -half, z], [half, half, z], [-half, half, z]];
  };
  bodyRows.forEach((row, index) => {
    const lower = cornersAt(index);
    const upper = cornersAt(index + 1);
    for (let corner = 0; corner < 4; corner += 1) {
      addTowerLiveSegment(groups, "main", lower[corner], upper[corner]);
      addTowerLiveSegment(groups, "main", lower[corner], lower[(corner + 1) % 4]);
      addTowerLiveSegment(groups, "main", upper[corner], upper[(corner + 1) % 4]);
    }
    for (let face = 0; face < 4; face += 1) {
      const next = (face + 1) % 4;
      if ((Number(row.body_type) + index + face) % 2 === 0) {
        addTowerLiveSegment(groups, "brace", lower[face], upper[next]);
      } else {
        addTowerLiveSegment(groups, "brace", lower[next], upper[face]);
      }
    }
  });
  diaphragmRows.forEach((row) => {
    const level = Number(row.segment_top_index);
    if (!Number.isInteger(level) || level < 1 || level >= zLevels.length) return;
    const corners = cornersAt(level);
    for (let corner = 0; corner < 4; corner += 1) addTowerLiveSegment(groups, "diaphragm", corners[corner], corners[(corner + 1) % 4]);
    addTowerLiveSegment(groups, "diaphragm", corners[0], corners[2]);
    addTowerLiveSegment(groups, "diaphragm", corners[1], corners[3]);
  });
  headRows.forEach((row) => {
    const zRef = Number(row.z_ref);
    const rootHeight = Math.max(Number(row.root_height) || 0, 0);
    const reaches = numberSequence(row.reach_segments);
    const tipWidths = numberSequence(row.tip_widths);
    const tipHeights = numberSequence(row.tip_heights);
    if (!Number.isFinite(zRef) || !reaches.length) return;
    const cumulative = [];
    reaches.forEach((reach, index) => cumulative.push(index === 0 ? reach : cumulative[index - 1] + reach));
    const rootWidth = towerWidthAtElevation(widthState.points || [], zRef);
    const rootHalf = Math.max((Number(rootWidth) || 0) / 2, 0.1);
    [-1, 1].forEach((direction) => {
      const rail = [[direction * rootHalf, 0, zRef]];
      cumulative.forEach((reach, index) => rail.push([
        direction * Math.max(reach, rootHalf),
        (Number(tipWidths[index]) || 0.4) / 2,
        zRef + (Number(row.head_type) === 2 ? -1 : 1) * (Number(tipHeights[index]) || 0) / 2
      ]));
      for (let index = 0; index < rail.length - 1; index += 1) {
        const a = rail[index];
        const b = rail[index + 1];
        addTowerLiveSegment(groups, "head", a, b);
        addTowerLiveSegment(groups, "head", [a[0], -a[1], a[2]], [b[0], -b[1], b[2]]);
        addTowerLiveSegment(groups, "head", b, [b[0], -b[1], b[2]]);
      }
      const rootTop = [direction * rootHalf, 0, Number(row.head_type) === 2 ? zRef - rootHeight : zRef + rootHeight];
      addTowerLiveSegment(groups, "head", rootTop, rail[rail.length - 1]);
    });
  });
  return groups;
}

function towerLiveGeometry(bodyRows, widthState, diaphragmRows, headRows) {
  const groups = {main: [], brace: [], diaphragm: [], head: []};
  const zLevels = widthState.zLevels || [0];
  const profile = widthState.points || [];
  const stationCorners = (z) => {
    const half = Math.max(Number(towerWidthAtElevation(profile, z)) || 0, 0.02) / 2;
    return [[-half, -half, z], [half, -half, z], [half, half, z], [-half, half, z]];
  };
  const addPerimeter = (station, kind = "main") => {
    for (let corner = 0; corner < 4; corner += 1) {
      addTowerLiveSegment(groups, kind, station[corner], station[(corner + 1) % 4]);
    }
  };

  bodyRows.forEach((row, segmentIndex) => {
    const z0 = Number(zLevels[segmentIndex]) || 0;
    const z1 = Number(zLevels[segmentIndex + 1]) || z0;
    const height = Math.max(z1 - z0, 0);
    const panelCount = Math.max(1, Math.min(10, Math.round(height / 2.4)));
    const stations = Array.from({length: panelCount + 1}, (_, panel) => stationCorners(z0 + height * panel / panelCount));
    stations.forEach((station) => addPerimeter(station));
    for (let panel = 0; panel < panelCount; panel += 1) {
      const lower = stations[panel];
      const upper = stations[panel + 1];
      for (let corner = 0; corner < 4; corner += 1) addTowerLiveSegment(groups, "main", lower[corner], upper[corner]);
      for (let face = 0; face < 4; face += 1) {
        const next = (face + 1) % 4;
        const mode = Math.abs(Number(row.body_type) || 0) % 3;
        if (mode === 0) {
          const center = [0, 1, 2].map((axis) => (lower[face][axis] + lower[next][axis] + upper[face][axis] + upper[next][axis]) / 4);
          [lower[face], lower[next], upper[face], upper[next]].forEach((point) => addTowerLiveSegment(groups, "brace", point, center));
        } else if ((panel + face + mode) % 2 === 0) {
          addTowerLiveSegment(groups, "brace", lower[face], upper[next]);
        } else {
          addTowerLiveSegment(groups, "brace", lower[next], upper[face]);
        }
      }
    }
  });

  diaphragmRows.forEach((row) => {
    const level = Number(row.segment_top_index);
    if (!Number.isInteger(level) || level < 1 || level >= zLevels.length) return;
    const corners = stationCorners(Number(zLevels[level]));
    addPerimeter(corners, "diaphragm");
    addTowerLiveSegment(groups, "diaphragm", corners[0], corners[2]);
    addTowerLiveSegment(groups, "diaphragm", corners[1], corners[3]);
  });

  headRows.forEach((row) => {
    const zRef = Number(row.z_ref);
    const rootHeight = Math.max(Number(row.root_height) || 0, 0.02);
    const reaches = numberSequence(row.reach_segments);
    const tipWidths = numberSequence(row.tip_widths);
    const tipHeights = numberSequence(row.tip_heights);
    const panelCounts = numberSequence(row.nseg_per_reach);
    if (!Number.isFinite(zRef) || !reaches.length) return;
    const bodyWidth = Math.max(Number(towerWidthAtElevation(profile, zRef)) || 0.2, 0.2);
    const rootHalf = bodyWidth / 2;
    const endpoints = [];
    let cumulativeReach = 0;
    reaches.forEach((reach, index) => {
      cumulativeReach = index === 0 ? Math.max(Number(reach) || 0, rootHalf) : cumulativeReach + Math.max(Number(reach) || 0, 0);
      endpoints.push({
        distance: cumulativeReach,
        halfWidth: Math.max((Number(tipWidths[index]) || 0.2) / 2, 0.02),
        height: Math.max(Number(tipHeights[index]) || 0, 0),
        panels: Math.max(1, Math.round(Number(panelCounts[index]) || 1))
      });
    });
    [-1, 1].forEach((direction) => {
      const stations = [{distance: rootHalf, halfWidth: rootHalf, height: rootHeight}];
      let previous = stations[0];
      endpoints.forEach((endpoint) => {
        for (let panel = 1; panel <= endpoint.panels; panel += 1) {
          const ratio = panel / endpoint.panels;
          stations.push({
            distance: previous.distance + (endpoint.distance - previous.distance) * ratio,
            halfWidth: previous.halfWidth + (endpoint.halfWidth - previous.halfWidth) * ratio,
            height: previous.height + (endpoint.height - previous.height) * ratio
          });
        }
        previous = endpoint;
      });
      const section = (station) => {
        const lowerZ = Number(row.head_type) === 2 ? zRef - station.height : zRef;
        const upperZ = Number(row.head_type) === 2 ? zRef : zRef + station.height;
        const y = direction * station.distance;
        return [
          [-station.halfWidth, y, lowerZ], [station.halfWidth, y, lowerZ],
          [station.halfWidth, y, upperZ], [-station.halfWidth, y, upperZ]
        ];
      };
      const sections = stations.map(section);
      sections.forEach((points) => addPerimeter(points, "head"));
      for (let panel = 0; panel < sections.length - 1; panel += 1) {
        const inner = sections[panel];
        const outer = sections[panel + 1];
        for (let corner = 0; corner < 4; corner += 1) addTowerLiveSegment(groups, "head", inner[corner], outer[corner]);
        addTowerLiveSegment(groups, "head", inner[0], outer[3]);
        addTowerLiveSegment(groups, "head", inner[3], outer[0]);
        addTowerLiveSegment(groups, "head", inner[1], outer[2]);
        addTowerLiveSegment(groups, "head", inner[2], outer[1]);
        if (panel % 2 === 0) {
          addTowerLiveSegment(groups, "head", inner[0], outer[1]);
          addTowerLiveSegment(groups, "head", inner[3], outer[2]);
        } else {
          addTowerLiveSegment(groups, "head", inner[1], outer[0]);
          addTowerLiveSegment(groups, "head", inner[2], outer[3]);
        }
      }
    });
  });
  return groups;
}

async function obsoleteTowerLiveParametricView() {
  const container = $("towerLivePreview");
  if (!container) return null;
  if (towerLiveParametric3dState?.container === container) return towerLiveParametric3dState;
  const {THREE, OrbitControls} = await loadThreeModules();
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.innerHTML = "";
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(themeVar("--scene-bg", "#071625"));
  const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 10000);
  const controls = new OrbitControls(camera, renderer.domElement);
  configureSafeOrbitControls(controls, 1);
  const group = new THREE.Group();
  scene.add(group);
  const axisWidget = document.createElement("div");
  axisWidget.className = "axis-widget";
  axisWidget.innerHTML = `<svg viewBox="0 0 92 82" aria-hidden="true"><line class="axis-line axis-x-line" data-axis-line="x" x1="46" y1="44" x2="74" y2="44"></line><line class="axis-line axis-y-line" data-axis-line="y" x1="46" y1="44" x2="20" y2="28"></line><line class="axis-line axis-z-line" data-axis-line="z" x1="46" y1="44" x2="46" y2="16"></line><text class="axis-x-text" data-axis-text="x" x="80" y="48">X</text><text class="axis-y-text" data-axis-text="y" x="12" y="25">Y</text><text class="axis-z-text" data-axis-text="z" x="42" y="12">Z</text></svg>`;
  container.appendChild(axisWidget);
  const resize = () => {
    const rect = container.getBoundingClientRect();
    const width = Math.max(Math.floor(rect.width), 320);
    const height = Math.max(Math.floor(rect.height), 420);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const state = {THREE, container, renderer, scene, camera, controls, group, axisWidget, resize, animation: null, maxDim: 1, center: new THREE.Vector3(), hasFit: false, contextLost: false, smoothZoom: null};
  state.smoothZoom = installSmoothOrbitZoom(camera, controls, renderer.domElement, 1);
  const reset = () => {
    const maxDim = Math.max(state.maxDim, 1);
    controls.target.copy(state.center);
    camera.position.set(state.center.x + maxDim * 1.2, state.center.y + maxDim * 0.85, state.center.z + maxDim * 1.35);
    camera.near = Math.max(maxDim / 1000, 0.01);
    camera.far = Math.max(maxDim * 30, 100);
    camera.updateProjectionMatrix();
    controls.update();
    syncSmoothOrbitZoom(state.smoothZoom);
    state.hasFit = true;
  };
  state.reset = reset;
  renderer.domElement.addEventListener("dblclick", reset);
  renderer.domElement.addEventListener("webglcontextlost", (event) => { event.preventDefault(); state.contextLost = true; });
  renderer.domElement.addEventListener("webglcontextrestored", () => { state.contextLost = false; });
  const animate = () => {
    if (towerLiveParametric3dState !== state) return;
    if (skipHiddenInteractiveFrame(state, animate)) return;
    const distance = camera.position.distanceTo(controls.target);
    if (!Number.isFinite(distance) || ![camera.position.x, camera.position.y, camera.position.z].every(Number.isFinite)) reset();
    updateSmoothOrbitZoom(state.smoothZoom);
    controls.update();
    if (!state.contextLost) renderer.render(scene, camera);
    updateAxisWidget(THREE, axisWidget, camera, state.center, Math.max(state.maxDim * 0.25, 1));
    state.animation = requestAnimationFrame(animate);
  };
  window.addEventListener("resize", resize);
  resize();
  towerLiveParametric3dState = state;
  animate();
  return state;
}

async function renderTowerLivePreview(revision = towerLivePreviewRevision) {
  const container = $("towerLivePreview");
  const validationNode = $("towerLiveValidation");
  if (!container || !validationNode || !$("towerBodyRows")) return;
  try {
    const bodyRows = collectTable("towerBodyRows");
    const profileRows = collectTable("towerWidthProfileRows");
    const diaphragmRows = collectTable("towerDiaphragmRows");
    const headRows = collectTable("towerHeadRows");
    const bracingRows = collectTable("towerBracingRows");
    const validation = towerEditorValidation(bodyRows, profileRows, diaphragmRows, headRows, bracingRows);
    validationNode.className = `tower-live-validation ${validation.errors.length ? "invalid" : "valid"}`;
    validationNode.innerHTML = validation.errors.length
      ? validation.errors.slice(0, 5).map((error) => `<div>${escapeHtml(error)}</div>`).join("")
      : `<div>${escapeHtml(languageText("参数关系有效，三维图已同步。", "Parameters are valid and the 3D view is synchronized.", "參數關係有效，三維圖已同步。"))}</div>`;
    renderTowerEditorDimensionGuides(validation);
    if (!bodyRows.length || validation.levels.some((value) => !Number.isFinite(value))) return;
    const state = await obsoleteTowerLiveParametricView();
    if (revision !== towerLivePreviewRevision) return;
    if (!state) return;
    const {THREE} = state;
    while (state.group.children.length) {
      const child = state.group.children[0];
      state.group.remove(child);
      child.geometry?.dispose();
      child.material?.dispose();
    }
    const groups = towerLiveGeometry(bodyRows, validation, diaphragmRows, headRows);
    const positions = Object.values(groups).flat();
    if (positions.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      const material = new THREE.LineBasicMaterial({color: towerInteractiveLineColor()});
      const lines = new THREE.LineSegments(geometry, material);
      lines.userData.towerModelLine = true;
      state.group.add(lines);
    }
    const box = new THREE.Box3().setFromObject(state.group);
    if (!box.isEmpty()) {
      box.getCenter(state.center);
      const size = box.getSize(new THREE.Vector3());
      const nextMaxDim = Math.max(size.x, size.y, size.z, 1);
      const ratio = nextMaxDim / Math.max(state.maxDim, 1e-6);
      state.maxDim = nextMaxDim;
      configureSmoothOrbitZoom(state.smoothZoom, nextMaxDim);
      if (!state.hasFit || ratio > 1.8 || ratio < 0.55) state.reset();
    }
  } catch (error) {
    validationNode.className = "tower-live-validation invalid";
    validationNode.textContent = localizeRuntimeMessage(error.message);
  }
}

function towerGuideSubscript(base, subscript) {
  return `<tspan font-style="italic">${base}</tspan><tspan baseline-shift="sub" font-size="70%">${subscript}</tspan>`;
}

function towerReferenceProjectionLegacy(node) {
  return {
    x: (Number(node.x) - Number(node.y)) * 0.72,
    y: -Number(node.z) + (Number(node.x) + Number(node.y)) * 0.24
  };
}

function towerReferenceFit(points, frame) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const scale = Math.min(frame.width / Math.max(maxX - minX, 1e-6), frame.height / Math.max(maxY - minY, 1e-6));
  return (point) => ({
    x: frame.x + (frame.width - (maxX - minX) * scale) / 2 + (point.x - minX) * scale,
    y: frame.y + (frame.height - (maxY - minY) * scale) / 2 + (point.y - minY) * scale
  });
}

function towerReferenceTargetLegacy(geometry, scope) {
  const nodeById = new Map((geometry.nodes || []).map((node) => [node.id, node]));
  const midpointZ = (elem) => ((Number(nodeById.get(elem.ni)?.z) || 0) + (Number(nodeById.get(elem.nj)?.z) || 0)) / 2;
  const bodyElems = (geometry.elems || []).filter((elem) => elem.part === "body");
  if (scope === "body") {
    const zValues = [...new Set(bodyElems.flatMap((elem) => [nodeById.get(elem.ni)?.z, nodeById.get(elem.nj)?.z]).filter(Number.isFinite).map(Number))].sort((a, b) => a - b);
    const zMax = zValues[zValues.length - 1] || 1;
    const lower = zValues.reduce((best, value) => Math.abs(value - zMax * 0.34) < Math.abs(best - zMax * 0.34) ? value : best, zValues[0] || 0);
    const upperCandidates = zValues.filter((value) => value > lower + 1e-6);
    const upper = upperCandidates.reduce((best, value) => Math.abs(value - zMax * 0.49) < Math.abs(best - zMax * 0.49) ? value : best, upperCandidates[0] || zMax);
    const elems = bodyElems.filter((elem) => midpointZ(elem) >= lower - 1e-6 && midpointZ(elem) <= upper + 1e-6);
    return {elems: elems.length ? elems : bodyElems, zLevel: lower};
  }
  if (scope === "diaphragm") {
    const diaElems = (geometry.elems || []).filter((elem) => elem.part === "dia");
    const levels = [...new Set(diaElems.map((elem) => roundTowerDimension(midpointZ(elem))))].sort((a, b) => a - b);
    const level = levels[Math.floor(levels.length / 2)] || 0;
    const elems = diaElems.filter((elem) => Math.abs(midpointZ(elem) - level) <= 1e-5);
    return {elems: elems.length ? elems : diaElems, zLevel: level};
  }
  const headElems = (geometry.elems || []).filter((elem) => /^head1_/.test(String(elem.part || "")));
  const zLevel = Math.min(...headElems.flatMap((elem) => [nodeById.get(elem.ni)?.z, nodeById.get(elem.nj)?.z]).filter(Number.isFinite).map(Number));
  return {elems: headElems, zLevel: Number.isFinite(zLevel) ? zLevel : 0};
}

function towerReferencePath(elems, projected) {
  return elems.map((elem) => {
    const a = projected.get(elem.ni);
    const b = projected.get(elem.nj);
    return a && b ? `M${a.x.toFixed(2)},${a.y.toFixed(2)}L${b.x.toFixed(2)},${b.y.toFixed(2)}` : "";
  }).join("");
}

function towerReferenceGuideSvgLegacy(geometry, scope) {
  const nodes = geometry.nodes || [];
  const elems = geometry.elems || [];
  if (!nodes.length || !elems.length) return "";
  const projectedRaw = new Map(nodes.map((node) => [node.id, towerReferenceProjection(node)]));
  const fullFit = towerReferenceFit([...projectedRaw.values()], {x: 18, y: 28, width: 165, height: 215});
  const fullProjected = new Map([...projectedRaw].map(([id, point]) => [id, fullFit(point)]));
  const target = towerReferenceTarget(geometry, scope);
  const targetNodeIds = new Set(target.elems.flatMap((elem) => [elem.ni, elem.nj]));
  const targetRaw = [...targetNodeIds].map((id) => projectedRaw.get(id)).filter(Boolean);
  if (!targetRaw.length) return "";
  const zoomFit = towerReferenceFit(targetRaw, {x: 245, y: 42, width: 245, height: 165});
  const zoomProjected = new Map([...projectedRaw].map(([id, point]) => [id, zoomFit(point)]));
  const zoomPoints = [...targetNodeIds].map((id) => zoomProjected.get(id)).filter(Boolean);
  const minX = Math.min(...zoomPoints.map((point) => point.x));
  const maxX = Math.max(...zoomPoints.map((point) => point.x));
  const minY = Math.min(...zoomPoints.map((point) => point.y));
  const maxY = Math.max(...zoomPoints.map((point) => point.y));
  const markerId = `towerGuideArrow-${scope}-${String(geometry.name || "tower").replace(/[^A-Za-z0-9_-]/g, "")}`;
  let dimensions = "";
  if (scope === "body") {
    dimensions = `<line class="reference-guide-dimension" x1="${minX}" y1="224" x2="${maxX}" y2="224" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(minX + maxX) / 2}" y="242" text-anchor="middle">${towerGuideSubscript("B", "i−1")}</text><line class="reference-guide-dimension" x1="${minX}" y1="28" x2="${maxX}" y2="28" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(minX + maxX) / 2}" y="22" text-anchor="middle">${towerGuideSubscript("B", "i")}</text><line class="reference-guide-dimension" x1="218" y1="${minY}" x2="218" y2="${maxY}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="207" y="${(minY + maxY) / 2}" text-anchor="middle" transform="rotate(-90 207 ${(minY + maxY) / 2})">${towerGuideSubscript("H", "i")}</text>`;
  } else if (scope === "diaphragm") {
    dimensions = `<line class="reference-guide-dimension" x1="${minX}" y1="224" x2="${maxX}" y2="224" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(minX + maxX) / 2}" y="242" text-anchor="middle">${towerGuideSubscript("B", "d")}</text><line class="reference-guide-leader" x1="185" y1="210" x2="${Math.min(...[...targetNodeIds].map((id) => fullProjected.get(id)?.x).filter(Number.isFinite))}" y2="${Math.min(...[...targetNodeIds].map((id) => fullProjected.get(id)?.y).filter(Number.isFinite))}"/><text class="reference-guide-label" x="188" y="204">${towerGuideSubscript("z", "d")}</text>`;
  } else {
    dimensions = `<line class="reference-guide-dimension" x1="${minX}" y1="224" x2="${maxX}" y2="224" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(minX + maxX) / 2}" y="242" text-anchor="middle">${towerGuideSubscript("L", "i")}</text><line class="reference-guide-dimension" x1="505" y1="${minY}" x2="505" y2="${maxY}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="516" y="${(minY + maxY) / 2}">${towerGuideSubscript("h", "i")}</text><line class="reference-guide-dimension" x1="${minX}" y1="28" x2="${Math.min(maxX, minX + Math.max((maxX - minX) * 0.35, 26))}" y2="28" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${minX}" y="20">${towerGuideSubscript("b", "i")}</text><text class="reference-guide-label" x="188" y="204">${towerGuideSubscript("z", "ref")}</text>`;
  }
  return `<svg viewBox="0 0 540 270" role="img" aria-label="${escapeAttr(geometry.name)} ${escapeAttr(scope)} 三维尺寸示意"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs><path class="reference-tower-context" d="${towerReferencePath(elems, fullProjected)}"/><path class="reference-tower-location" d="${towerReferencePath(target.elems, fullProjected)}"/><line class="reference-guide-separator" x1="205" y1="18" x2="205" y2="252"/><path class="reference-tower-highlight" d="${towerReferencePath(target.elems, zoomProjected)}"/>${dimensions}<text class="reference-guide-name" x="18" y="18">${escapeHtml(geometry.name)}</text><text class="reference-guide-caption" x="370" y="262" text-anchor="middle">${escapeHtml(languageText("目标位置放大", "Target location enlarged", "目標位置放大"))}</text></svg>`;
}

async function loadTowerReferenceGeometriesLegacy() {
  if (!towerReferenceGeometryPromise) {
    towerReferenceGeometryPromise = Promise.all(["tower_ref_liu", "tower_std_generated"].map((name) =>
      api(`/api/tower-types/${encodeURIComponent(name)}/geometry`).catch(() => null)
    )).then((items) => items.filter(Boolean));
  }
  return towerReferenceGeometryPromise;
}

function towerReferenceProjection(node, plane) {
  const x = Number(node.x) || 0;
  const y = Number(node.y) || 0;
  const z = Number(node.z) || 0;
  if (plane === "xy") return {x, y: -y};
  if (plane === "xz") return {x, y: -z};
  return {x: y, y: -z};
}

function towerReferenceUniqueLevels(values) {
  return [...new Set(values.filter(Number.isFinite).map((value) => roundTowerDimension(Number(value))))].sort((a, b) => a - b);
}

function towerReferenceElementLevel(elem, nodeById) {
  return ((Number(nodeById.get(elem.ni)?.z) || 0) + (Number(nodeById.get(elem.nj)?.z) || 0)) / 2;
}

function towerReferenceNodeIds(elems) {
  return new Set((elems || []).flatMap((elem) => [elem.ni, elem.nj]));
}

function towerReferenceBounds(points) {
  return {
    minX: Math.min(...points.map((point) => point.x)),
    maxX: Math.max(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxY: Math.max(...points.map((point) => point.y))
  };
}

function towerReferenceDimensionText(base, subscript, value) {
  const numeric = Number.isFinite(value) ? ` = ${roundTowerDimension(value)} m` : "";
  return `${towerGuideSubscript(base, subscript)}${numeric}`;
}

function towerReferenceBodyGuideSvg(geometry) {
  const nodes = geometry.nodes || [];
  const elems = geometry.elems || [];
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const bodyElems = elems.filter((elem) => elem.part === "body");
  const diaElems = elems.filter((elem) => elem.part === "dia");
  const bodyIds = towerReferenceNodeIds(bodyElems);
  const bodyNodes = nodes.filter((node) => bodyIds.has(node.id));
  const bodyMinZ = Math.min(...bodyNodes.map((node) => Number(node.z)).filter(Number.isFinite));
  const levels = towerReferenceUniqueLevels([bodyMinZ, ...diaElems.map((elem) => towerReferenceElementLevel(elem, nodeById))]);
  if (levels.length < 2) return "";
  const intervalIndex = Math.min(levels.length - 2, Math.max(0, Math.floor((levels.length - 1) * 0.35)));
  const lowerZ = levels[intervalIndex];
  const upperZ = levels[intervalIndex + 1];
  const targetElems = bodyElems.filter((elem) => {
    const level = towerReferenceElementLevel(elem, nodeById);
    return level >= lowerZ - 1.0e-6 && level <= upperZ + 1.0e-6;
  });
  const targetIds = towerReferenceNodeIds(targetElems);
  const targetNodes = nodes.filter((node) => targetIds.has(node.id));
  const raw = new Map(bodyNodes.map((node) => [node.id, towerReferenceProjection(node, "yz")]));
  const fullFit = towerReferenceFit([...raw.values()], {x: 18, y: 42, width: 178, height: 225});
  const fullProjected = new Map([...raw].map(([id, point]) => [id, fullFit(point)]));
  const targetRaw = new Map(targetNodes.map((node) => [node.id, towerReferenceProjection(node, "yz")]));
  const zoomFit = towerReferenceFit([...targetRaw.values()], {x: 292, y: 62, width: 320, height: 172});
  const zoomProjected = new Map([...targetRaw].map(([id, point]) => [id, zoomFit(point)]));
  const lowerNodes = targetNodes.filter((node) => Math.abs(Number(node.z) - lowerZ) <= 1.0e-5);
  const upperNodes = targetNodes.filter((node) => Math.abs(Number(node.z) - upperZ) <= 1.0e-5);
  const lowerPoints = lowerNodes.map((node) => zoomProjected.get(node.id)).filter(Boolean);
  const upperPoints = upperNodes.map((node) => zoomProjected.get(node.id)).filter(Boolean);
  const lowerBounds = towerReferenceBounds(lowerPoints);
  const upperBounds = towerReferenceBounds(upperPoints);
  const widthLower = Math.max(...lowerNodes.map((node) => Number(node.y))) - Math.min(...lowerNodes.map((node) => Number(node.y)));
  const widthUpper = Math.max(...upperNodes.map((node) => Number(node.y))) - Math.min(...upperNodes.map((node) => Number(node.y)));
  const markerId = "towerGuideArrow-body-std";
  const lowerDimY = 263;
  const upperDimY = 35;
  return `<svg viewBox="0 0 680 315" role="img" aria-label="tower_std_generated 塔身 y-z 正视尺寸示意"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs>
    <path class="reference-tower-context" d="${towerReferencePath(bodyElems, fullProjected)}"/><path class="reference-tower-location" d="${towerReferencePath(targetElems, fullProjected)}"/><line class="reference-guide-separator" x1="225" y1="28" x2="225" y2="286"/><path class="reference-tower-highlight" d="${towerReferencePath(targetElems, zoomProjected)}"/>
    <line class="reference-guide-leader" x1="${lowerBounds.minX}" y1="${lowerBounds.maxY}" x2="${lowerBounds.minX}" y2="${lowerDimY}"/><line class="reference-guide-leader" x1="${lowerBounds.maxX}" y1="${lowerBounds.maxY}" x2="${lowerBounds.maxX}" y2="${lowerDimY}"/><line class="reference-guide-dimension" x1="${lowerBounds.minX}" y1="${lowerDimY}" x2="${lowerBounds.maxX}" y2="${lowerDimY}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(lowerBounds.minX + lowerBounds.maxX) / 2}" y="282" text-anchor="middle">${towerReferenceDimensionText("B", "i−1", widthLower)}</text>
    <line class="reference-guide-leader" x1="${upperBounds.minX}" y1="${upperBounds.minY}" x2="${upperBounds.minX}" y2="${upperDimY}"/><line class="reference-guide-leader" x1="${upperBounds.maxX}" y1="${upperBounds.minY}" x2="${upperBounds.maxX}" y2="${upperDimY}"/><line class="reference-guide-dimension" x1="${upperBounds.minX}" y1="${upperDimY}" x2="${upperBounds.maxX}" y2="${upperDimY}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(upperBounds.minX + upperBounds.maxX) / 2}" y="25" text-anchor="middle">${towerReferenceDimensionText("B", "i", widthUpper)}</text>
    <line class="reference-guide-dimension" x1="260" y1="${upperBounds.minY}" x2="260" y2="${lowerBounds.maxY}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="250" y="${(upperBounds.minY + lowerBounds.maxY) / 2}" text-anchor="middle" transform="rotate(-90 250 ${(upperBounds.minY + lowerBounds.maxY) / 2})">${towerReferenceDimensionText("H", "i", upperZ - lowerZ)}</text>
    <text class="reference-guide-name" x="18" y="20">${escapeHtml(geometry.name)} · y-z 正视图</text><text class="reference-guide-caption" x="116" y="304" text-anchor="middle">塔身位置</text><text class="reference-guide-caption" x="455" y="304" text-anchor="middle">节段实际杆系放大</text></svg>`;
}

function towerReferenceDiaphragmGuideSvg(geometry) {
  const nodes = geometry.nodes || [];
  const elems = geometry.elems || [];
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const diaElems = elems.filter((elem) => elem.part === "dia");
  const levels = towerReferenceUniqueLevels(diaElems.map((elem) => towerReferenceElementLevel(elem, nodeById)));
  if (!levels.length) return "";
  const level = levels[Math.floor(levels.length / 2)];
  const targetElems = diaElems.filter((elem) => Math.abs(towerReferenceElementLevel(elem, nodeById) - level) <= 1.0e-5);
  const ids = towerReferenceNodeIds(targetElems);
  const targetNodes = nodes.filter((node) => ids.has(node.id));
  const raw = new Map(targetNodes.map((node) => [node.id, towerReferenceProjection(node, "xy")]));
  const fit = towerReferenceFit([...raw.values()], {x: 115, y: 48, width: 365, height: 238});
  const projected = new Map([...raw].map(([id, point]) => [id, fit(point)]));
  const bounds = towerReferenceBounds([...projected.values()]);
  const widthX = Math.max(...targetNodes.map((node) => Number(node.x))) - Math.min(...targetNodes.map((node) => Number(node.x)));
  const widthY = Math.max(...targetNodes.map((node) => Number(node.y))) - Math.min(...targetNodes.map((node) => Number(node.y)));
  const markerId = "towerGuideArrow-dia-std";
  return `<svg viewBox="0 0 600 355" role="img" aria-label="tower_std_generated 横隔 x-y 俯视尺寸示意"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs><path class="reference-tower-highlight" d="${towerReferencePath(targetElems, projected)}"/><line class="reference-guide-leader" x1="${bounds.minX}" y1="${bounds.maxY}" x2="${bounds.minX}" y2="315"/><line class="reference-guide-leader" x1="${bounds.maxX}" y1="${bounds.maxY}" x2="${bounds.maxX}" y2="315"/><line class="reference-guide-dimension" x1="${bounds.minX}" y1="315" x2="${bounds.maxX}" y2="315" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(bounds.minX + bounds.maxX) / 2}" y="337" text-anchor="middle">${towerReferenceDimensionText("B", "d", widthX)}</text><line class="reference-guide-leader" x1="${bounds.minX}" y1="${bounds.minY}" x2="76" y2="${bounds.minY}"/><line class="reference-guide-leader" x1="${bounds.minX}" y1="${bounds.maxY}" x2="76" y2="${bounds.maxY}"/><line class="reference-guide-dimension" x1="76" y1="${bounds.minY}" x2="76" y2="${bounds.maxY}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="64" y="${(bounds.minY + bounds.maxY) / 2}" text-anchor="middle" transform="rotate(-90 64 ${(bounds.minY + bounds.maxY) / 2})">${towerReferenceDimensionText("B", "d", widthY)}</text><text class="reference-guide-name" x="18" y="22">${escapeHtml(geometry.name)} · x-y 俯视图</text><text class="reference-guide-caption" x="520" y="337" text-anchor="end">${towerReferenceDimensionText("z", "d", level)}</text></svg>`;
}

function towerReferenceHeadGuideSvg(geometry) {
  const nodes = geometry.nodes || [];
  const elems = geometry.elems || [];
  const part = elems.some((elem) => elem.part === "head1_front") ? "head1_front" : String(elems.find((elem) => /^head\d+_front$/.test(String(elem.part || "")))?.part || "");
  const targetElems = elems.filter((elem) => elem.part === part);
  const ids = towerReferenceNodeIds(targetElems);
  const targetNodes = nodes.filter((node) => ids.has(node.id));
  if (!targetNodes.length) return "";
  const minY = Math.min(...targetNodes.map((node) => Number(node.y)));
  const maxY = Math.max(...targetNodes.map((node) => Number(node.y)));
  const zRef = Math.min(...targetNodes.map((node) => Number(node.z)));
  const rootTopZ = Math.max(...targetNodes.map((node) => Number(node.z)));
  const rootTopCandidates = targetNodes.filter((node) => Math.abs(Number(node.z) - rootTopZ) <= 1.0e-5);
  const rootBottomCandidates = targetNodes.filter((node) => Math.abs(Number(node.z) - zRef) <= 1.0e-5);
  const rootTopY = Math.min(...rootTopCandidates.map((node) => Number(node.y)));
  const rootBottomY = Math.min(...rootBottomCandidates.map((node) => Number(node.y)));
  const rootNodes = [
    ...rootTopCandidates.filter((node) => Math.abs(Number(node.y) - rootTopY) <= 1.0e-5),
    ...rootBottomCandidates.filter((node) => Math.abs(Number(node.y) - rootBottomY) <= 1.0e-5)
  ];
  const tipNodes = targetNodes.filter((node) => Math.abs(Number(node.y) - maxY) <= 1.0e-5);
  const rootHeight = rootTopZ - zRef;
  const tipHeight = Math.max(...tipNodes.map((node) => Number(node.z))) - Math.min(...tipNodes.map((node) => Number(node.z)));
  const tipWidth = Math.max(...tipNodes.map((node) => Number(node.x))) - Math.min(...tipNodes.map((node) => Number(node.x)));
  const yzRaw = new Map(targetNodes.map((node) => [node.id, towerReferenceProjection(node, "yz")]));
  const yzFit = towerReferenceFit([...yzRaw.values(), {x: 0, y: -zRef}], {x: 62, y: 58, width: 330, height: 205});
  const yzProjected = new Map([...yzRaw].map(([id, point]) => [id, yzFit(point)]));
  const xzRaw = new Map(targetNodes.map((node) => [node.id, towerReferenceProjection(node, "xz")]));
  const xzFit = towerReferenceFit([...xzRaw.values()], {x: 510, y: 58, width: 270, height: 205});
  const xzProjected = new Map([...xzRaw].map(([id, point]) => [id, xzFit(point)]));
  const centerPoint = yzFit({x: 0, y: -zRef});
  const tipYZ = tipNodes.map((node) => yzProjected.get(node.id)).filter(Boolean);
  const rootYZ = rootNodes.map((node) => yzProjected.get(node.id)).filter(Boolean);
  const tipXZ = tipNodes.map((node) => xzProjected.get(node.id)).filter(Boolean);
  const rootYZBounds = towerReferenceBounds(rootYZ);
  const tipXZBounds = towerReferenceBounds(tipXZ);
  const tipYCenter = tipYZ.reduce((sum, point) => sum + point.x, 0) / tipYZ.length;
  const markerId = "towerGuideArrow-head-std";
  return `<svg viewBox="0 0 850 335" role="img" aria-label="tower_std_generated 单侧塔头 y-z 与 x-z 正视尺寸示意"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs><path class="reference-tower-highlight" d="${towerReferencePath(targetElems, yzProjected)}"/><line class="reference-guide-axis" x1="${centerPoint.x}" y1="48" x2="${centerPoint.x}" y2="275"/><line class="reference-guide-dimension" x1="${centerPoint.x}" y1="292" x2="${tipYCenter}" y2="292" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(centerPoint.x + tipYCenter) / 2}" y="313" text-anchor="middle">${towerReferenceDimensionText("L", "i", maxY)}</text><line class="reference-guide-dimension" x1="42" y1="${rootYZBounds.minY}" x2="42" y2="${rootYZBounds.maxY}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="31" y="${(rootYZBounds.minY + rootYZBounds.maxY) / 2}" text-anchor="middle" transform="rotate(-90 31 ${(rootYZBounds.minY + rootYZBounds.maxY) / 2})">${towerReferenceDimensionText("h", "r", rootHeight)}</text><text class="reference-guide-label" x="${centerPoint.x + 6}" y="277">${towerReferenceDimensionText("z", "ref", zRef)}</text><line class="reference-guide-separator" x1="438" y1="30" x2="438" y2="314"/><path class="reference-tower-highlight" d="${towerReferencePath(targetElems, xzProjected)}"/><line class="reference-guide-leader" x1="${tipXZBounds.minX}" y1="${tipXZBounds.maxY}" x2="${tipXZBounds.minX}" y2="292"/><line class="reference-guide-leader" x1="${tipXZBounds.maxX}" y1="${tipXZBounds.maxY}" x2="${tipXZBounds.maxX}" y2="292"/><line class="reference-guide-dimension" x1="${tipXZBounds.minX}" y1="292" x2="${tipXZBounds.maxX}" y2="292" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(tipXZBounds.minX + tipXZBounds.maxX) / 2}" y="313" text-anchor="middle">${towerReferenceDimensionText("b", "i", tipWidth)}</text><text class="reference-guide-label" x="800" y="${(tipXZBounds.minY + tipXZBounds.maxY) / 2}">${towerReferenceDimensionText("h", "i", tipHeight)}</text><text class="reference-guide-name" x="18" y="22">${escapeHtml(geometry.name)} · ${part}（仅绘一侧）</text><text class="reference-guide-caption" x="225" y="44" text-anchor="middle">y-z 正视图</text><text class="reference-guide-caption" x="645" y="44" text-anchor="middle">x-z 正视图</text></svg>`;
}

function towerReferenceGuideSvg(geometry, scope) {
  if (scope === "body") return towerReferenceBodyGuideSvg(geometry);
  if (scope === "diaphragm") return towerReferenceDiaphragmGuideSvg(geometry);
  return towerReferenceHeadGuideSvg(geometry);
}
function towerEditorGuideEmptySvg(message) {
  return `<svg viewBox="0 0 680 300" role="img" aria-label="${escapeAttr(message)}"><text class="reference-guide-caption" x="340" y="150" text-anchor="middle">${escapeHtml(message)}</text></svg>`;
}

function towerEditorBodyBraceSvg(bodyType, points) {
  const {bl, br, tl, tr} = points;
  const bc = [(bl[0] + br[0]) / 2, bl[1]];
  const tc = [(tl[0] + tr[0]) / 2, tl[1]];
  const lc = [(bl[0] + tl[0]) / 2, (bl[1] + tl[1]) / 2];
  const rc = [(br[0] + tr[0]) / 2, (br[1] + tr[1]) / 2];
  const line = (a, b) => `M${a[0]},${a[1]}L${b[0]},${b[1]}`;
  const mode = Math.abs(Math.round(Number(bodyType) || 0)) % 6;
  if (mode === 3) return line(bl, tc) + line(br, tc);
  if (mode === 4) return line(tl, bc) + line(tr, bc);
  if (mode === 5) return line(bl, rc) + line(tl, rc);
  if (mode === 0) return line(br, lc) + line(tr, lc);
  return mode === 1 ? line(bl, tr) : line(br, tl);
}

function towerEditorBodyGuideSvg(bodyRows, widthState, selectedIndex) {
  const row = bodyRows[selectedIndex];
  const z0 = Number(widthState.zLevels?.[selectedIndex]);
  const z1 = Number(widthState.zLevels?.[selectedIndex + 1]);
  const b0 = Number(widthState.levels?.[selectedIndex]);
  const b1 = Number(widthState.levels?.[selectedIndex + 1]);
  if (!row || ![z0, z1, b0, b1].every(Number.isFinite) || !(z1 > z0) || !(b0 > 0) || !(b1 > 0)) {
    return towerEditorGuideEmptySvg(languageText("当前塔身节段参数不足。", "The selected body segment is incomplete.", "目前塔身節段參數不足。"));
  }
  const profile = (widthState.points || []).filter((point) => Number.isFinite(point.z) && point.width > 0);
  const bodyHeight = Math.max(Number(widthState.bodyHeight) || z1, 1);
  const maxWidth = Math.max(...profile.map((point) => point.width), b0, b1, 1);
  const fullX = (width, side) => 116 + side * (width / maxWidth) * 76;
  const fullY = (z) => 270 - (z / bodyHeight) * 225;
  const left = profile.map((point) => `${fullX(point.width, -1)},${fullY(point.z)}`);
  const right = [...profile].reverse().map((point) => `${fullX(point.width, 1)},${fullY(point.z)}`);
  const location = `M${fullX(b0, -1)},${fullY(z0)}L${fullX(b0, 1)},${fullY(z0)}L${fullX(b1, 1)},${fullY(z1)}L${fullX(b1, -1)},${fullY(z1)}Z`;
  const scale = 140 / Math.max(b0, b1);
  const cx = 485;
  const bl = [cx - b0 * scale, 245];
  const br = [cx + b0 * scale, 245];
  const tl = [cx - b1 * scale, 62];
  const tr = [cx + b1 * scale, 62];
  const markerId = "towerEditorBodyArrow";
  const brace = towerEditorBodyBraceSvg(row.body_type, {bl, br, tl, tr});
  return `<svg viewBox="0 0 680 315" role="img" aria-label="第 ${selectedIndex + 1} 个塔身节段实时尺寸示意"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs>
    <path class="reference-tower-context" d="M${left.join("L")}L${right.join("L")}Z"/><path class="reference-tower-location" d="${location}"/><line class="reference-guide-separator" x1="225" y1="28" x2="225" y2="286"/>
    <path class="reference-tower-highlight" d="M${bl[0]},${bl[1]}L${br[0]},${br[1]}L${tr[0]},${tr[1]}L${tl[0]},${tl[1]}Z${brace}"/>
    <line class="reference-guide-dimension" x1="${bl[0]}" y1="278" x2="${br[0]}" y2="278" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${cx}" y="300" text-anchor="middle">${towerReferenceDimensionText("B", `${selectedIndex}`, b0)}</text>
    <line class="reference-guide-dimension" x1="${tl[0]}" y1="34" x2="${tr[0]}" y2="34" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${cx}" y="23" text-anchor="middle">${towerReferenceDimensionText("B", `${selectedIndex + 1}`, b1)}</text>
    <line class="reference-guide-dimension" x1="302" y1="${tl[1]}" x2="302" y2="${bl[1]}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="291" y="153" text-anchor="middle" transform="rotate(-90 291 153)">${towerReferenceDimensionText("H", `${selectedIndex + 1}`, z1 - z0)}</text>
    <text class="reference-guide-name" x="18" y="20">${escapeHtml(languageText(`第 ${selectedIndex + 1} 节段 · y-z 正视图`, `Segment ${selectedIndex + 1} · y-z front view`, `第 ${selectedIndex + 1} 節段 · y-z 正視圖`))}</text><text class="reference-guide-caption" x="116" y="304" text-anchor="middle">${towerReferenceDimensionText("z", `${selectedIndex + 1}`, z1)}</text><text class="reference-guide-caption" x="485" y="312" text-anchor="middle">body type = ${escapeHtml(row.body_type ?? "")}</text></svg>`;
}

function towerEditorDiaphragmGuideSvg(rows, selectedIndex) {
  const row = rows[selectedIndex];
  const width = Number(row?.panel_width);
  const level = Number(row?.z_level);
  const type = Math.round(Number(row?.diaphragm_type) || 0);
  if (!row || !(width > 0) || !Number.isFinite(level)) {
    return towerEditorGuideEmptySvg(languageText("当前横隔参数不足。", "The selected diaphragm is incomplete.", "目前橫隔參數不足。"));
  }
  const x0 = 160, x1 = 440, y0 = 42, y1 = 282, cx = 300, cy = 162;
  const mids = {top: [cx, y0], right: [x1, cy], bottom: [cx, y1], left: [x0, cy]};
  let pattern = "";
  if (type === 1) pattern = `M${mids.top}L${mids.right}L${mids.bottom}L${mids.left}Z M${x0},${y0}L${cx},${cy}L${x1},${y1} M${x1},${y0}L${cx},${cy}L${x0},${y1}`;
  else if (type === 3) pattern = `M225,98L375,98L375,226L225,226Z M${x0},${y0}L225,98 M${x1},${y0}L375,98 M${x1},${y1}L375,226 M${x0},${y1}L225,226 M225,98L375,226 M375,98L225,226`;
  else if (type === 4) pattern = `M${mids.top}L${cx},${cy}L${mids.bottom} M${mids.left}L${cx},${cy}L${mids.right}`;
  else pattern = `M${x0},${y0}L${x1},${y1} M${x1},${y0}L${x0},${y1}`;
  const markerId = "towerEditorDiaArrow";
  return `<svg viewBox="0 0 600 355" role="img" aria-label="第 ${selectedIndex + 1} 个横隔实时尺寸示意"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs>
    <path class="reference-tower-highlight" d="M${x0},${y0}L${x1},${y0}L${x1},${y1}L${x0},${y1}Z ${pattern}"/>
    <line class="reference-guide-leader" x1="${x0}" y1="${y1}" x2="${x0}" y2="318"/><line class="reference-guide-leader" x1="${x1}" y1="${y1}" x2="${x1}" y2="318"/><line class="reference-guide-dimension" x1="${x0}" y1="318" x2="${x1}" y2="318" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${cx}" y="340" text-anchor="middle">${towerReferenceDimensionText("B", "d", width)}</text>
    <line class="reference-guide-leader" x1="${x0}" y1="${y0}" x2="112" y2="${y0}"/><line class="reference-guide-leader" x1="${x0}" y1="${y1}" x2="112" y2="${y1}"/><line class="reference-guide-dimension" x1="112" y1="${y0}" x2="112" y2="${y1}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="99" y="${cy}" text-anchor="middle" transform="rotate(-90 99 ${cy})">${towerReferenceDimensionText("B", "d", width)}</text>
    <text class="reference-guide-name" x="18" y="22">${escapeHtml(languageText(`第 ${selectedIndex + 1} 个横隔 · x-y 俯视图`, `Diaphragm ${selectedIndex + 1} · x-y top view`, `第 ${selectedIndex + 1} 個橫隔 · x-y 俯視圖`))}</text><text class="reference-guide-caption" x="510" y="340" text-anchor="end">${towerReferenceDimensionText("z", "d", level)}</text><text class="reference-guide-caption" x="510" y="22" text-anchor="end">type = ${escapeHtml(row.diaphragm_type ?? "")}</text></svg>`;
}

function towerEditorHeadGuideSvg(rows, widthState, selectedIndex) {
  const row = rows[selectedIndex];
  const zRef = Number(row?.z_ref);
  const rootHeight = Number(row?.root_height);
  const reaches = numberSequence(row?.reach_segments);
  const widths = numberSequence(row?.tip_widths);
  const heights = numberSequence(row?.tip_heights);
  const panels = numberSequence(row?.nseg_per_reach);
  if (!row || !Number.isFinite(zRef) || !(rootHeight > 0) || !reaches.length || [widths, heights, panels].some((values) => values.length !== reaches.length)) {
    return towerEditorGuideEmptySvg(languageText("当前塔头参数不足。", "The selected tower head is incomplete.", "目前塔頭參數不足。"));
  }
  const headType = Number(row.head_type) === 2 ? 2 : 1;
  const rootWidth = Math.max(Number(towerWidthAtElevation(widthState.points || [], zRef)) || Number(widths[0]) || 0.4, 0.2);
  const endpoints = [];
  let cumulative = 0;
  reaches.forEach((reach, index) => {
    cumulative = index === 0 ? Math.max(Number(reach) || 0, rootWidth / 2) : cumulative + Math.max(Number(reach) || 0, 0);
    endpoints.push({distance: cumulative, halfWidth: Math.max((Number(widths[index]) || 0.2) / 2, 0.02), height: Math.max(Number(heights[index]) || 0, 0), panels: Math.max(1, Math.round(Number(panels[index]) || 1))});
  });
  const stations = [{distance: rootWidth / 2, halfWidth: rootWidth / 2, height: rootHeight}];
  let previous = stations[0];
  endpoints.forEach((endpoint) => {
    for (let panel = 1; panel <= endpoint.panels; panel += 1) {
      const ratio = panel / endpoint.panels;
      stations.push({distance: previous.distance + (endpoint.distance - previous.distance) * ratio, halfWidth: previous.halfWidth + (endpoint.halfWidth - previous.halfWidth) * ratio, height: previous.height + (endpoint.height - previous.height) * ratio});
    }
    previous = endpoint;
  });
  const section = (station) => ({lower: headType === 2 ? zRef - station.height : zRef, upper: headType === 2 ? zRef : zRef + station.height, distance: station.distance, halfWidth: station.halfWidth});
  const sections = stations.map(section);
  const yzRaw = sections.flatMap((item) => [{x: item.distance, y: -item.lower}, {x: item.distance, y: -item.upper}]);
  yzRaw.push({x: 0, y: -zRef});
  const yzFit = towerReferenceFit(yzRaw, {x: 60, y: 58, width: 335, height: 205});
  const lower = sections.map((item) => yzFit({x: item.distance, y: -item.lower}));
  const upper = sections.map((item) => yzFit({x: item.distance, y: -item.upper}));
  const railPath = `M${lower.map((point) => `${point.x},${point.y}`).join("L")} M${upper.map((point) => `${point.x},${point.y}`).join("L")}`;
  const panelPath = sections.map((item, index) => {
    const a = lower[index], b = upper[index];
    const vertical = `M${a.x},${a.y}L${b.x},${b.y}`;
    if (!index) return vertical;
    const diagonal = index % 2 ? `M${lower[index - 1].x},${lower[index - 1].y}L${b.x},${b.y}` : `M${upper[index - 1].x},${upper[index - 1].y}L${a.x},${a.y}`;
    return vertical + diagonal;
  }).join("");
  const centerPoint = yzFit({x: 0, y: -zRef});
  const rootLower = lower[0], rootUpper = upper[0];
  const tip = sections[sections.length - 1];
  const xzRaw = [{x: -tip.halfWidth, y: -tip.lower}, {x: tip.halfWidth, y: -tip.lower}, {x: tip.halfWidth, y: -tip.upper}, {x: -tip.halfWidth, y: -tip.upper}];
  const xzFit = towerReferenceFit(xzRaw, {x: 520, y: 65, width: 250, height: 190});
  const xz = xzRaw.map(xzFit);
  const xzBounds = towerReferenceBounds(xz);
  const markerId = "towerEditorHeadArrow";
  const reachDimensions = endpoints.map((endpoint, index) => {
    const startDistance = index ? endpoints[index - 1].distance : 0;
    const start = yzFit({x: startDistance, y: -zRef});
    const end = yzFit({x: endpoint.distance, y: -zRef});
    return `<line class="reference-guide-dimension" x1="${start.x}" y1="292" x2="${end.x}" y2="292" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(start.x + end.x) / 2}" y="314" text-anchor="middle">${towerReferenceDimensionText("L", `${index + 1}`, Number(reaches[index]))}</text>`;
  }).join("");
  return `<svg viewBox="0 0 850 350" role="img" aria-label="第 ${selectedIndex + 1} 个单侧塔头实时尺寸示意"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs>
    <path class="reference-tower-highlight" d="${railPath}${panelPath}"/><line class="reference-guide-axis" x1="${centerPoint.x}" y1="46" x2="${centerPoint.x}" y2="276"/>${reachDimensions}
    <line class="reference-guide-dimension" x1="42" y1="${rootUpper.y}" x2="42" y2="${rootLower.y}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="31" y="${(rootUpper.y + rootLower.y) / 2}" text-anchor="middle" transform="rotate(-90 31 ${(rootUpper.y + rootLower.y) / 2})">${towerReferenceDimensionText("h", "r", rootHeight)}</text><text class="reference-guide-label" x="${centerPoint.x + 5}" y="276">${towerReferenceDimensionText("z", "ref", zRef)}</text>
    <line class="reference-guide-separator" x1="438" y1="30" x2="438" y2="326"/><path class="reference-tower-highlight" d="M${xz.map((point) => `${point.x},${point.y}`).join("L")}Z M${xz[0].x},${xz[0].y}L${xz[2].x},${xz[2].y} M${xz[1].x},${xz[1].y}L${xz[3].x},${xz[3].y}"/>
    <line class="reference-guide-dimension" x1="${xzBounds.minX}" y1="292" x2="${xzBounds.maxX}" y2="292" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(xzBounds.minX + xzBounds.maxX) / 2}" y="314" text-anchor="middle">${towerReferenceDimensionText("b", `${widths.length}`, Number(widths[widths.length - 1]))}</text><line class="reference-guide-dimension" x1="800" y1="${xzBounds.minY}" x2="800" y2="${xzBounds.maxY}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="812" y="${(xzBounds.minY + xzBounds.maxY) / 2}">${towerReferenceDimensionText("h", `${heights.length}`, Number(heights[heights.length - 1]))}</text>
    <text class="reference-guide-name" x="18" y="22">${escapeHtml(languageText(`第 ${selectedIndex + 1} 个塔头 · type ${headType}（仅绘一侧）`, `Tower head ${selectedIndex + 1} · type ${headType} (one side)`, `第 ${selectedIndex + 1} 個塔頭 · type ${headType}（僅繪一側）`))}</text><text class="reference-guide-caption" x="225" y="44" text-anchor="middle">y-z 正视图</text><text class="reference-guide-caption" x="645" y="44" text-anchor="middle">x-z 正视图</text><text class="reference-guide-caption" x="645" y="338" text-anchor="middle">n = [${escapeHtml(panels.join(", "))}]</text></svg>`;
}

function renderTowerEditorDimensionGuides(widthState = null) {
  const bodyRows = $("towerBodyRows") ? collectTable("towerBodyRows") : [];
  const profileRows = $("towerWidthProfileRows") ? collectTable("towerWidthProfileRows") : [];
  const diaphragmRows = $("towerDiaphragmRows") ? collectTable("towerDiaphragmRows") : [];
  const headRows = $("towerHeadRows") ? collectTable("towerHeadRows") : [];
  const state = widthState || towerWidthState(bodyRows, profileRows);
  renderTowerWidthProfileGuide(state);
  const guides = {
    body: ["towerBodyRows", bodyRows, (rows, index) => towerEditorBodyGuideSvg(rows, state, index)],
    diaphragm: ["towerDiaphragmRows", diaphragmRows, towerEditorDiaphragmGuideSvg],
    head: ["towerHeadRows", headRows, (rows, index) => towerEditorHeadGuideSvg(rows, state, index)]
  };
  Object.entries(guides).forEach(([scope, [tableId, rows, renderer]]) => {
    const container = document.querySelector(`[data-tower-dimension-guide="${scope}"]`);
    if (!container) return;
    const index = towerEditorGuideSelectedIndex(tableId);
    const svg = index >= 0 ? renderer(rows, index) : towerEditorGuideEmptySvg(languageText("当前表格没有可显示行。", "There is no row to display.", "目前表格沒有可顯示列。"));
    const caption = index >= 0 ? languageText(`当前显示第 ${index + 1} 行；修改参数后自动更新`, `Showing row ${index + 1}; edits update automatically`, `目前顯示第 ${index + 1} 列；修改參數後自動更新`) : languageText("增加一行后显示尺寸图", "Add a row to display its dimensions", "增加一列後顯示尺寸圖");
    container.innerHTML = `<div class="reference-tower-guide-grid"><figure>${svg}<figcaption>${escapeHtml(caption)}</figcaption></figure></div>`;
  });
  markTowerEditorGuideRows();
}


async function loadTowerReferenceGeometries() {
  if (!towerReferenceGeometryPromise) {
    towerReferenceGeometryPromise = api("/api/tower-types/tower_std_generated/geometry").then((geometry) => geometry ? [geometry] : []).catch(() => []);
  }
  return towerReferenceGeometryPromise;
}

async function renderTowerReferenceDimensionGuides() {
  renderTowerEditorDimensionGuides();
}

function towerLiveVectorAdd(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function towerLiveVectorScale(a, scale) {
  return [a[0] * scale, a[1] * scale, a[2] * scale];
}

function towerLiveVectorSubtract(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function towerLiveVectorDot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function towerLiveLineIntersection3d(a, b, c, d) {
  const u = towerLiveVectorSubtract(b, a);
  const v = towerLiveVectorSubtract(d, c);
  const w = towerLiveVectorSubtract(a, c);
  const uu = towerLiveVectorDot(u, u);
  const uv = towerLiveVectorDot(u, v);
  const vv = towerLiveVectorDot(v, v);
  const uw = towerLiveVectorDot(u, w);
  const vw = towerLiveVectorDot(v, w);
  const denominator = uu * vv - uv * uv;
  if (Math.abs(denominator) < 1.0e-14) return null;
  const t = (uv * vw - vv * uw) / denominator;
  return towerLiveVectorAdd(a, towerLiveVectorScale(u, t));
}

function towerLiveTopologyInstance(scope, code, anchors) {
  const topology = towerEditorMemberTopology(scope, code);
  if (!topology) return null;
  const cache = new Map();
  const visiting = new Set();
  const bilinearPoint = (uValue, vValue) => {
    const u = Number(uValue);
    const v = Number(vValue);
    const bottom = towerLiveVectorAdd(anchors.BL, towerLiveVectorScale(towerLiveVectorSubtract(anchors.BR, anchors.BL), Number.isFinite(u) ? u : 0));
    const top = towerLiveVectorAdd(anchors.TL, towerLiveVectorScale(towerLiveVectorSubtract(anchors.TR, anchors.TL), Number.isFinite(u) ? u : 0));
    return towerLiveVectorAdd(bottom, towerLiveVectorScale(towerLiveVectorSubtract(top, bottom), Number.isFinite(v) ? v : 0));
  };
  const nodeById = new Map((topology.nodes || []).map((node) => [String(node.id), node]));
  const resolve = (nodeId) => {
    const key = String(nodeId);
    if (cache.has(key)) return cache.get(key);
    const node = nodeById.get(key);
    if (!node) return null;
    if (node.kind === "anchor" && anchors[node.anchor]) {
      const point = [...anchors[node.anchor]];
      cache.set(key, point);
      return point;
    }
    const fallback = bilinearPoint(node.u, node.v);
    if (visiting.has(key)) return fallback;
    visiting.add(key);
    const mode = topologyPositionMode(node);
    let point = fallback;
    if (mode === "member_fraction") {
      const start = resolve(node.ref_ni);
      const end = resolve(node.ref_nj);
      const numerator = Number(node.fraction_num);
      const denominator = Number(node.fraction_den);
      if (start && end && Number.isFinite(numerator) && Number.isFinite(denominator) && denominator !== 0) {
        point = towerLiveVectorAdd(start, towerLiveVectorScale(towerLiveVectorSubtract(end, start), numerator / denominator));
      }
    } else if (mode === "line_intersection") {
      const a = resolve(node.line_a1);
      const b = resolve(node.line_a2);
      const c = resolve(node.line_b1);
      const d = resolve(node.line_b2);
      if (a && b && c && d) point = towerLiveLineIntersection3d(a, b, c, d) || fallback;
    }
    visiting.delete(key);
    cache.set(key, point);
    return point;
  };
  (topology.nodes || []).forEach((node) => resolve(node.id));
  return {
    nodes: cache,
    members: (topology.members || []).map((member) => ({...member, a: cache.get(String(member.ni)), b: cache.get(String(member.nj))})).filter((member) => member.a && member.b)
  };
}

function towerLiveAddTopology(groups, instance, kindForRole, transform = (point) => point, collectNode = null, uniqueSegments = null) {
  if (!instance) return;
  if (collectNode) instance.nodes.forEach((point) => collectNode(transform(point)));
  instance.members.forEach((member) => {
    const a = transform(member.a);
    const b = transform(member.b);
    if (uniqueSegments) {
      const pointKey = (point) => point.map((value) => Math.round(value * 1.0e8)).join(",");
      const endpoints = [pointKey(a), pointKey(b)].sort();
      const key = `${endpoints[0]}|${endpoints[1]}`;
      if (uniqueSegments.has(key)) return;
      uniqueSegments.add(key);
    }
    addTowerLiveSegment(groups, kindForRole(member.role), a, b);
  });
}

function towerLiveNearestRootSection(bodyPoints, profile, zLevels, headType, zRef, rootHeight) {
  const available = [...new Set(bodyPoints.map((point) => Math.round(point[2] * 1.0e6) / 1.0e6))].sort((a, b) => a - b);
  const nearest = (values, target, fallback) => values.length
    ? values.reduce((best, value) => Math.abs(value - target) < Math.abs(best - target) ? value : best, values[0])
    : fallback;
  const zRefLayer = nearest(available, zRef, zRef);
  const zBottom = Number(headType) === 2
    ? nearest(available.filter((value) => value < zRefLayer - 1.0e-8), zRefLayer - rootHeight, zRefLayer - rootHeight)
    : zRefLayer;
  const zTop = Number(headType) === 2
    ? zRefLayer
    : nearest(available.filter((value) => value > zRefLayer + 1.0e-8), zRefLayer + rootHeight, zRefLayer + rootHeight);
  const section = (z) => {
    const atLevel = bodyPoints.filter((point) => Math.abs(point[2] - z) <= 1.0e-5);
    const frontY = atLevel.length ? Math.max(...atLevel.map((point) => point[1])) : Math.max((Number(towerWidthAtElevation(profile, z)) || 0.2) / 2, 0.1);
    const front = atLevel.filter((point) => Math.abs(point[1] - frontY) <= 1.0e-5);
    const half = Math.max((Number(towerWidthAtElevation(profile, z)) || 0.2) / 2, 0.1);
    return {
      left: [front.length ? Math.min(...front.map((point) => point[0])) : -half, frontY, z],
      right: [front.length ? Math.max(...front.map((point) => point[0])) : half, frontY, z],
      frontY
    };
  };
  return {bottom: section(zBottom), top: section(zTop)};
}

function towerLiveGeometry(bodyRows, widthState, diaphragmRows, headRows, bracingRows = []) {
  const groups = {main: [], brace: [], diaphragm: [], head: []};
  const zLevels = widthState.zLevels || [0];
  const profile = widthState.points || [];
  const bodyPoints = [];

  bodyRows.forEach((row, segmentIndex) => {
    const z0 = Number(zLevels[segmentIndex]) || 0;
    const z1 = Number(zLevels[segmentIndex + 1]) || z0;
    const w0 = Math.max(Number(widthState.levels?.[segmentIndex]) || Number(towerWidthAtElevation(profile, z0)) || 0.04, 0.04);
    const w1 = Math.max(Number(widthState.levels?.[segmentIndex + 1]) || Number(towerWidthAtElevation(profile, z1)) || 0.04, 0.04);
    const reference = towerLiveTopologyInstance("tower_body", row.body_type, {
      BL: [-w0 / 2, -w0 / 2, z0], BR: [w0 / 2, -w0 / 2, z0],
      TL: [-w1 / 2, -w1 / 2, z1], TR: [w1 / 2, -w1 / 2, z1]
    });
    for (let face = 0; face < 4; face += 1) {
      const angle = face * Math.PI / 2;
      const rotate = (point) => [
        Math.cos(angle) * point[0] - Math.sin(angle) * point[1],
        Math.sin(angle) * point[0] + Math.cos(angle) * point[1],
        point[2]
      ];
      towerLiveAddTopology(groups, reference, (role) => role === "main" ? "main" : "brace", rotate, (point) => bodyPoints.push(point));
    }
  });

  diaphragmRows.forEach((row) => {
    const level = Number(row.segment_top_index);
    if (!Number.isInteger(level) || level < 1 || level >= zLevels.length) return;
    const z = Number(zLevels[level]);
    const width = Math.max(Number(widthState.levels?.[level]) || Number(towerWidthAtElevation(profile, z)) || 0.04, 0.04);
    const instance = towerLiveTopologyInstance("diaphragm", row.diaphragm_type, {
      BL: [-width / 2, -width / 2, z], BR: [width / 2, -width / 2, z],
      TL: [-width / 2, width / 2, z], TR: [width / 2, width / 2, z]
    });
    towerLiveAddTopology(groups, instance, () => "diaphragm");
  });

  const bracingByHead = new Map(bracingRows.map((row, index) => [Number(row.head_no) || index + 1, row]));
  headRows.forEach((row, headIndex) => {
    const zRef = Number(row.z_ref);
    const rootHeight = Math.max(Number(row.root_height) || 0, 0.02);
    const reaches = numberSequence(row.reach_segments);
    const tipWidths = numberSequence(row.tip_widths);
    const tipHeights = numberSequence(row.tip_heights);
    const panelCounts = numberSequence(row.nseg_per_reach);
    if (!Number.isFinite(zRef) || !reaches.length || reaches.length !== tipWidths.length || reaches.length !== tipHeights.length) return;
    const root = towerLiveNearestRootSection(bodyPoints, profile, zLevels, Number(row.head_type), zRef, rootHeight);
    const rootAxisDistance = (root.bottom.frontY + root.top.frontY) / 2;
    const sections = [{BL: root.bottom.left, BR: root.bottom.right, TL: root.top.left, TR: root.top.right}];
    let foldStart = sections[0];
    let previousEndDistance = rootAxisDistance;
    reaches.forEach((reach, foldIndex) => {
      const foldLength = foldIndex === 0 ? Number(reach) - rootAxisDistance : Number(reach);
      const panels = Math.max(1, Math.round(Number(panelCounts[foldIndex]) || 1));
      const endDistance = previousEndDistance + Math.max(foldLength, 0);
      const halfWidth = Math.max(Number(tipWidths[foldIndex]) / 2, 0.01);
      const height = Math.max(Number(tipHeights[foldIndex]), 0);
      const lowerZ = Number(row.head_type) === 2 ? root.top.left[2] - height : root.bottom.left[2];
      const upperZ = Number(row.head_type) === 2 ? root.top.left[2] : root.bottom.left[2] + height;
      const foldEnd = {
        BL: [-halfWidth, endDistance, lowerZ], BR: [halfWidth, endDistance, lowerZ],
        TL: [-halfWidth, endDistance, upperZ], TR: [halfWidth, endDistance, upperZ]
      };
      for (let panel = 1; panel <= panels; panel += 1) {
        const t = panel / panels;
        const interpolate = (a, b) => towerLiveVectorAdd(a, towerLiveVectorScale(towerLiveVectorSubtract(b, a), t));
        sections.push({BL: interpolate(foldStart.BL, foldEnd.BL), BR: interpolate(foldStart.BR, foldEnd.BR), TL: interpolate(foldStart.TL, foldEnd.TL), TR: interpolate(foldStart.TR, foldEnd.TR)});
      }
      foldStart = foldEnd;
      previousEndDistance = endDistance;
    });
    const bracing = bracingByHead.get(Number(row.head_no) || headIndex + 1) || {};
    const layouts = [
      ["head_side_rib", numberSequence(bracing.side_type), numberSequence(bracing.side_span), [["BL", "BL", "TL", "TL"], ["BR", "BR", "TR", "TR"]]],
      ["head_plan_rib", numberSequence(bracing.top_type), numberSequence(bracing.top_span), [["TR", "TR", "TL", "TL"]]],
      ["head_plan_rib", numberSequence(bracing.bot_type), numberSequence(bracing.bot_span), [["BR", "BR", "BL", "BL"]]]
    ];
    [-1, 1].forEach((direction) => {
      const mirror = (point) => [point[0], direction * point[1], point[2]];
      const uniqueSegments = new Set();
      for (let panel = 0; panel < sections.length - 1; panel += 1) {
        ["BL", "BR", "TL", "TR"].forEach((corner) => addTowerLiveSegment(groups, "head", mirror(sections[panel][corner]), mirror(sections[panel + 1][corner])));
      }
      layouts.forEach(([scope, types, spans, faces]) => {
        let start = 0;
        types.forEach((type, layoutIndex) => {
          const span = Math.max(1, Math.round(Number(spans[layoutIndex]) || 1));
          const end = Math.min(start + span, sections.length - 1);
          faces.forEach(([bottomStart, bottomEnd, topStart, topEnd]) => {
            const instance = towerLiveTopologyInstance(scope, type, {
              BL: sections[start][bottomStart], BR: sections[end][bottomEnd],
              TL: sections[start][topStart], TR: sections[end][topEnd]
            });
            towerLiveAddTopology(groups, instance, () => "head", mirror, null, uniqueSegments);
          });
          start = end;
        });
      });
    });
  });
  return groups;
}
function towerLiveProjectionSegments(groups) {
  const segments = [];
  Object.entries(groups || {}).forEach(([kind, positions]) => {
    for (let index = 0; index + 5 < positions.length; index += 6) {
      segments.push({
        kind,
        a: [Number(positions[index]), Number(positions[index + 2]), Number(positions[index + 1])],
        b: [Number(positions[index + 3]), Number(positions[index + 5]), Number(positions[index + 4])]
      });
    }
  });
  return segments.filter((segment) => [...segment.a, ...segment.b].every(Number.isFinite));
}

function towerLiveProjectionModels(groups) {
  const width = 560;
  const height = 640;
  const frame = {left: 34, right: 526, top: 30, bottom: 570};
  const definitions = {
    yz: {elementId: "towerLiveProjectionYZ", axes: ["y", "z"], values: (point) => [point[1], point[2]]},
    xz: {elementId: "towerLiveProjectionXZ", axes: ["x", "z"], values: (point) => [point[0], point[2]]},
    xy: {elementId: "towerLiveProjectionXY", axes: ["x", "y"], values: (point) => [point[0], point[1]]}
  };
  const segments = towerLiveProjectionSegments(groups);
  const models = Object.fromEntries(Object.entries(definitions).map(([plane, definition]) => {
    const points = segments.flatMap((segment) => [definition.values(segment.a), definition.values(segment.b)]);
    const us = points.map((point) => point[0]);
    const vs = points.map((point) => point[1]);
    const bounds = points.length ? {
      minU: Math.min(...us), maxU: Math.max(...us), minV: Math.min(...vs), maxV: Math.max(...vs)
    } : {minU: -0.5, maxU: 0.5, minV: -0.5, maxV: 0.5};
    return [plane, {...definition, plane, bounds, segments}];
  }));
  const availableWidth = frame.right - frame.left;
  const availableHeight = frame.bottom - frame.top;
  const sharedScale = Math.min(...Object.values(models).flatMap((model) => {
    const extentU = Math.max(model.bounds.maxU - model.bounds.minU, 1.0e-6);
    const extentV = Math.max(model.bounds.maxV - model.bounds.minV, 1.0e-6);
    return [availableWidth / (extentU * 1.08), availableHeight / (extentV * 1.08)];
  }), 1.0e6);
  Object.values(models).forEach((model) => {
    model.width = width;
    model.height = height;
    model.frame = frame;
    model.scale = Number.isFinite(sharedScale) && sharedScale > 0 ? sharedScale : 1;
    model.centerU = (model.bounds.minU + model.bounds.maxU) / 2;
    model.centerV = (model.bounds.minV + model.bounds.maxV) / 2;
    model.project = (point) => {
      const [u, v] = model.values(point);
      return {
        x: (frame.left + frame.right) / 2 + (u - model.centerU) * model.scale,
        y: (frame.top + frame.bottom) / 2 - (v - model.centerV) * model.scale
      };
    };
  });
  return {segments, models, sharedScale: Object.values(models)[0]?.scale || 1};
}

function towerLiveProjectionScaleLength(scale) {
  const target = 92 / Math.max(scale, 1.0e-9);
  const exponent = 10 ** Math.floor(Math.log10(Math.max(target, 1.0e-9)));
  const candidates = [1, 2, 5, 10].map((value) => value * exponent);
  return candidates.filter((value) => value <= target).pop() || exponent;
}

function towerLiveProjectionMarkup(model) {
  if (!model.segments.length) {
    return `<text class="tower-live-projection-empty" x="280" y="320" text-anchor="middle">${escapeHtml(languageText("参数不足，暂无投影。", "Insufficient parameters for a projection.", "參數不足，暫無投影。"))}</text>`;
  }
  const pathByKind = {main: [], brace: [], diaphragm: [], head: []};
  const seenByKind = Object.fromEntries(Object.keys(pathByKind).map((kind) => [kind, new Set()]));
  model.segments.forEach((segment) => {
    const a = model.project(segment.a);
    const b = model.project(segment.b);
    if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 < 1.0e-8) return;
    const pointKey = (point) => `${Math.round(point.x * 1000)},${Math.round(point.y * 1000)}`;
    const endpoints = [pointKey(a), pointKey(b)].sort();
    const key = `${endpoints[0]}|${endpoints[1]}`;
    const kind = pathByKind[segment.kind] ? segment.kind : "brace";
    if (seenByKind[kind].has(key)) return;
    seenByKind[kind].add(key);
    pathByKind[kind].push(`M${a.x.toFixed(3)},${a.y.toFixed(3)}L${b.x.toFixed(3)},${b.y.toFixed(3)}`);
  });
  const members = Object.entries(pathByKind).map(([kind, paths]) => paths.length
    ? `<path class="tower-live-projection-member tower-live-projection-${kind}" d="${paths.join("")}"/>`
    : "").join("");
  const origin = model.project([0, 0, 0]);
  const [horizontalAxis, verticalAxis] = model.axes;
  const verticalOriginVisible = origin.x >= model.frame.left && origin.x <= model.frame.right;
  const horizontalOriginVisible = origin.y >= model.frame.top && origin.y <= model.frame.bottom;
  const axes = `${verticalOriginVisible ? `<line class="tower-live-projection-axis" x1="${origin.x}" y1="${model.frame.top}" x2="${origin.x}" y2="${model.frame.bottom}"/>` : ""}
    ${horizontalOriginVisible ? `<line class="tower-live-projection-axis" x1="${model.frame.left}" y1="${origin.y}" x2="${model.frame.right}" y2="${origin.y}"/>` : ""}
    <text class="tower-live-projection-axis-label" x="${model.frame.right - 4}" y="${Math.min(Math.max(origin.y - 8, model.frame.top + 18), model.frame.bottom - 8)}" text-anchor="end">${horizontalAxis}</text>
    <text class="tower-live-projection-axis-label" x="${Math.min(Math.max(origin.x + 9, model.frame.left + 9), model.frame.right - 12)}" y="${model.frame.top + 18}">${verticalAxis}</text>`;
  const scaleLength = towerLiveProjectionScaleLength(model.scale);
  const scalePixels = scaleLength * model.scale;
  const scaleX = 48;
  const scaleY = 610;
  const scaleLabel = `${roundTowerDimension(scaleLength)} m`;
  const ratioLabel = `${horizontalAxis}:${verticalAxis} = 1:1`;
  return `<rect class="tower-live-projection-frame" x="${model.frame.left}" y="${model.frame.top}" width="${model.frame.right - model.frame.left}" height="${model.frame.bottom - model.frame.top}"/>${axes}${members}
    <g><line class="tower-live-projection-scale" x1="${scaleX}" y1="${scaleY}" x2="${scaleX + scalePixels}" y2="${scaleY}"/><line class="tower-live-projection-scale" x1="${scaleX}" y1="${scaleY - 6}" x2="${scaleX}" y2="${scaleY + 6}"/><line class="tower-live-projection-scale" x1="${scaleX + scalePixels}" y1="${scaleY - 6}" x2="${scaleX + scalePixels}" y2="${scaleY + 6}"/><text class="tower-live-projection-scale-label" x="${scaleX + scalePixels / 2}" y="${scaleY - 10}" text-anchor="middle">${escapeHtml(scaleLabel)}</text></g>
    <text class="tower-live-projection-scale-label" x="512" y="616" text-anchor="end">${escapeHtml(ratioLabel)}</text>`;
}

function renderTowerLiveProjections(groups) {
  const projectionData = towerLiveProjectionModels(groups);
  Object.values(projectionData.models).forEach((model) => {
    const svg = $(model.elementId);
    if (!svg) return;
    svg.dataset.physicalScale = String(model.scale);
    svg.dataset.projectionPlane = model.plane;
    svg.innerHTML = towerLiveProjectionMarkup(model);
  });
  return projectionData;
}

function renderTowerLivePreview(revision = towerLivePreviewRevision) {
  const container = $("towerLivePreview");
  const validationNode = $("towerLiveValidation");
  if (!container || !validationNode || !$("towerBodyRows")) return;
  try {
    const bodyRows = collectTable("towerBodyRows");
    const profileRows = collectTable("towerWidthProfileRows");
    const diaphragmRows = collectTable("towerDiaphragmRows");
    const headRows = collectTable("towerHeadRows");
    const bracingRows = collectTable("towerBracingRows");
    const validation = towerEditorValidation(bodyRows, profileRows, diaphragmRows, headRows, bracingRows);
    validationNode.className = `tower-live-validation ${validation.errors.length ? "invalid" : "valid"}`;
    validationNode.innerHTML = validation.errors.length
      ? validation.errors.slice(0, 5).map((error) => `<div>${escapeHtml(error)}</div>`).join("")
      : `<div>${escapeHtml(languageText("参数关系有效，三个二维投影已同步。", "Parameters are valid and all three 2D projections are synchronized.", "參數關係有效，三個二維投影已同步。"))}</div>`;
    renderTowerEditorDimensionGuides(validation);
    if (!bodyRows.length || validation.levels.some((value) => !Number.isFinite(value))) {
      renderTowerLiveProjections({main: [], brace: [], diaphragm: [], head: []});
      return;
    }
    if (revision !== towerLivePreviewRevision) return;
    const groups = towerLiveGeometry(bodyRows, validation, diaphragmRows, headRows, bracingRows);
    renderTowerLiveProjections(groups);
  } catch (error) {
    validationNode.className = "tower-live-validation invalid";
    validationNode.textContent = localizeRuntimeMessage(error.message);
    renderTowerLiveProjections({main: [], brace: [], diaphragm: [], head: []});
  }
}
function towerEditorGuideEmptySvg(message) {
  return `<svg viewBox="0 0 680 300" role="img" aria-label="${escapeAttr(message)}"><text class="reference-guide-caption" x="340" y="150" text-anchor="middle">${escapeHtml(message)}</text></svg>`;
}

function towerEditorMemberTopology(scope, code) {
  const custom = (libraryData.component_topologies || []).find((row) => !row._draft && row.scope === scope && String(row.code) === String(code));
  const topology = custom || builtinTopologyTemplate(scope, code);
  return topology ? JSON.parse(JSON.stringify(topology)) : null;
}

function towerEditorTopologyMarkup(scope, code, targetFrame, options = {}) {
  const topology = towerEditorMemberTopology(scope, code);
  if (!topology) return `<polygon class="reference-topology-frame" points="${[targetFrame.BL, targetFrame.BR, targetFrame.TR, targetFrame.TL].map((point) => `${point.x},${point.y}`).join(" ")}"/>`;
  syncTopologyDerivedCoordinates(topology);
  const sourceCache = new Map();
  const targetPoint = (sourcePoint) => {
    const {u, v} = topologyPointUv(topology, sourcePoint.x, sourcePoint.y);
    const bottom = {
      x: targetFrame.BL.x + u * (targetFrame.BR.x - targetFrame.BL.x),
      y: targetFrame.BL.y + u * (targetFrame.BR.y - targetFrame.BL.y)
    };
    const top = {
      x: targetFrame.TL.x + u * (targetFrame.TR.x - targetFrame.TL.x),
      y: targetFrame.TL.y + u * (targetFrame.TR.y - targetFrame.TL.y)
    };
    return {x: bottom.x + v * (top.x - bottom.x), y: bottom.y + v * (top.y - bottom.y)};
  };
  const points = Object.fromEntries((topology.nodes || []).map((node) => {
    const source = topologyNodePoint(topology, node, sourceCache, new Set());
    return [String(node.id), targetPoint(source)];
  }));
  const members = (topology.members || []).map((member) => {
    const a = points[String(member.ni)];
    const b = points[String(member.nj)];
    if (!a || !b) return "";
    const role = ["main", "diag", "sec"].includes(member.role) ? member.role : "diag";
    return `<line class="reference-topology-member reference-topology-${role}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
  }).join("");
  const nodes = options.nodes === false ? "" : Object.values(points).map((point) => `<circle class="reference-topology-node" cx="${point.x}" cy="${point.y}" r="2.2"/>`).join("");
  const frame = [targetFrame.BL, targetFrame.BR, targetFrame.TR, targetFrame.TL].map((point) => `${point.x},${point.y}`).join(" ");
  const frameMarkup = options.frame === false ? "" : `<polygon class="reference-topology-frame" points="${frame}"/>`;
  return `${frameMarkup}${members}${nodes}`;
}

function towerEditorBodyGuideSvg(bodyRows, widthState, selectedIndex) {
  const row = bodyRows[selectedIndex];
  const z0 = Number(widthState.zLevels?.[selectedIndex]);
  const z1 = Number(widthState.zLevels?.[selectedIndex + 1]);
  const b0 = Number(widthState.levels?.[selectedIndex]);
  const b1 = Number(widthState.levels?.[selectedIndex + 1]);
  if (!row || ![z0, z1, b0, b1].every(Number.isFinite) || !(z1 > z0) || !(b0 > 0) || !(b1 > 0)) {
    return towerEditorGuideEmptySvg(languageText("当前塔身节段参数不足。", "The selected body segment is incomplete.", "目前塔身節段參數不足。"));
  }
  const profile = (widthState.points || []).filter((point) => Number.isFinite(point.z) && point.width > 0);
  const bodyHeight = Math.max(Number(widthState.bodyHeight) || z1, 1);
  const maxWidth = Math.max(...profile.map((point) => point.width), b0, b1, 1);
  const fullX = (width, side) => 116 + side * (width / maxWidth) * 76;
  const fullY = (z) => 270 - (z / bodyHeight) * 225;
  const left = profile.map((point) => `${fullX(point.width, -1)},${fullY(point.z)}`);
  const right = [...profile].reverse().map((point) => `${fullX(point.width, 1)},${fullY(point.z)}`);
  const location = `M${fullX(b0, -1)},${fullY(z0)}L${fullX(b0, 1)},${fullY(z0)}L${fullX(b1, 1)},${fullY(z1)}L${fullX(b1, -1)},${fullY(z1)}Z`;
  const scale = 140 / Math.max(b0, b1);
  const cx = 485;
  const bl = {x: cx - b0 * scale, y: 245};
  const br = {x: cx + b0 * scale, y: 245};
  const tl = {x: cx - b1 * scale, y: 62};
  const tr = {x: cx + b1 * scale, y: 62};
  const markerId = "towerEditorBodyArrow";
  const topology = towerEditorTopologyMarkup("tower_body", row.body_type, {BL: bl, BR: br, TL: tl, TR: tr});
  const ariaLabel = languageText(`第 ${selectedIndex + 1} 个塔身节段实时尺寸示意`, `Live dimension schematic for tower-body segment ${selectedIndex + 1}`, `第 ${selectedIndex + 1} 個塔身節段即時尺寸示意`);
  const typeLabel = languageText("塔身类型", "body type", "塔身類型");
  return `<svg viewBox="0 0 680 315" role="img" aria-label="${escapeAttr(ariaLabel)}"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs>
    <path class="reference-tower-context" d="M${left.join("L")}L${right.join("L")}Z"/><path class="reference-tower-location" d="${location}"/><line class="reference-guide-separator" x1="225" y1="28" x2="225" y2="286"/>
    ${topology}
    <line class="reference-guide-dimension" x1="${bl.x}" y1="278" x2="${br.x}" y2="278" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${cx}" y="300" text-anchor="middle">${towerReferenceDimensionText("B", `${selectedIndex}`, b0)}</text>
    <line class="reference-guide-dimension" x1="${tl.x}" y1="34" x2="${tr.x}" y2="34" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${cx}" y="23" text-anchor="middle">${towerReferenceDimensionText("B", `${selectedIndex + 1}`, b1)}</text>
    <line class="reference-guide-dimension" x1="302" y1="${tl.y}" x2="302" y2="${bl.y}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="291" y="153" text-anchor="middle" transform="rotate(-90 291 153)">${towerReferenceDimensionText("H", `${selectedIndex + 1}`, z1 - z0)}</text>
    <text class="reference-guide-name" x="18" y="20">${escapeHtml(languageText(`第 ${selectedIndex + 1} 节段 · y-z 正视图`, `Segment ${selectedIndex + 1} · y-z front view`, `第 ${selectedIndex + 1} 節段 · y-z 正視圖`))}</text><text class="reference-guide-caption" x="116" y="304" text-anchor="middle">${towerReferenceDimensionText("z", `${selectedIndex + 1}`, z1)}</text><text class="reference-guide-caption" x="485" y="312" text-anchor="middle">${escapeHtml(typeLabel)} = ${escapeHtml(row.body_type ?? "")}</text></svg>`;
}

function towerEditorDiaphragmGuideSvg(rows, selectedIndex) {
  const row = rows[selectedIndex];
  const width = Number(row?.panel_width);
  const level = Number(row?.z_level);
  const type = Math.round(Number(row?.diaphragm_type) || 0);
  if (!row || !(width > 0) || !Number.isFinite(level)) {
    return towerEditorGuideEmptySvg(languageText("当前横隔参数不足。", "The selected diaphragm is incomplete.", "目前橫隔參數不足。"));
  }
  const x0 = 160, x1 = 440, y0 = 42, y1 = 282, cx = 300, cy = 162;
  const topology = towerEditorTopologyMarkup("diaphragm", type, {
    BL: {x: x0, y: y1}, BR: {x: x1, y: y1}, TL: {x: x0, y: y0}, TR: {x: x1, y: y0}
  });
  const markerId = "towerEditorDiaArrow";
  const ariaLabel = languageText(`第 ${selectedIndex + 1} 个横隔实时尺寸示意`, `Live dimension schematic for diaphragm ${selectedIndex + 1}`, `第 ${selectedIndex + 1} 個橫隔即時尺寸示意`);
  const typeLabel = languageText("横隔类型", "diaphragm type", "橫隔類型");
  return `<svg viewBox="0 0 600 355" role="img" aria-label="${escapeAttr(ariaLabel)}"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs>
    ${topology}
    <line class="reference-guide-leader" x1="${x0}" y1="${y1}" x2="${x0}" y2="318"/><line class="reference-guide-leader" x1="${x1}" y1="${y1}" x2="${x1}" y2="318"/><line class="reference-guide-dimension" x1="${x0}" y1="318" x2="${x1}" y2="318" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${cx}" y="340" text-anchor="middle">${towerReferenceDimensionText("B", "d", width)}</text>
    <line class="reference-guide-leader" x1="${x0}" y1="${y0}" x2="112" y2="${y0}"/><line class="reference-guide-leader" x1="${x0}" y1="${y1}" x2="112" y2="${y1}"/><line class="reference-guide-dimension" x1="112" y1="${y0}" x2="112" y2="${y1}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="99" y="${cy}" text-anchor="middle" transform="rotate(-90 99 ${cy})">${towerReferenceDimensionText("B", "d", width)}</text>
    <text class="reference-guide-name" x="18" y="22">${escapeHtml(languageText(`第 ${selectedIndex + 1} 个横隔 · x-y 俯视图`, `Diaphragm ${selectedIndex + 1} · x-y top view`, `第 ${selectedIndex + 1} 個橫隔 · x-y 俯視圖`))}</text><text class="reference-guide-caption" x="510" y="340" text-anchor="end">${towerReferenceDimensionText("z", "d", level)}</text><text class="reference-guide-caption" x="510" y="22" text-anchor="end">${escapeHtml(typeLabel)} = ${escapeHtml(row.diaphragm_type ?? "")}</text></svg>`;
}

function towerEditorExpandedRibTypes(typeValue, spanValue, totalPanels) {
  const types = numberSequence(typeValue).map((value) => Math.round(value));
  const spans = numberSequence(spanValue).map((value) => Math.max(0, Math.round(value)));
  const expanded = [];
  types.forEach((type, index) => {
    const span = spans[index] || 0;
    for (let panel = 0; panel < span && expanded.length < totalPanels; panel += 1) expanded.push(type);
  });
  while (expanded.length < totalPanels) expanded.push(0);
  return expanded.slice(0, totalPanels);
}

function towerEditorRibSpanMarkup(scope, typeValue, spanValue, totalPanels, targetFrame) {
  const types = numberSequence(typeValue).map((value) => Math.round(value));
  const spans = numberSequence(spanValue).map((value) => Math.max(1, Math.round(value)));
  const groups = [];
  let start = 0;
  types.forEach((type, index) => {
    if (start >= totalPanels) return;
    const end = Math.min(start + (spans[index] || 1), totalPanels);
    if (end <= start) return;
    groups.push(`<g data-rib-type="${type}" data-panel-start="${start + 1}" data-panel-end="${end}">${towerEditorTopologyMarkup(scope, type, targetFrame(start, end), {frame: false, nodes: true})}</g>`);
    start = end;
  });
  return groups.join("");
}

function towerEditorHeadGuideSvg(rows, bracingRows, widthState, selectedIndex) {
  const row = rows[selectedIndex];
  const zRef = Number(row?.z_ref);
  const rootHeight = Number(row?.root_height);
  const reaches = numberSequence(row?.reach_segments);
  const widths = numberSequence(row?.tip_widths);
  const heights = numberSequence(row?.tip_heights);
  const panels = numberSequence(row?.nseg_per_reach);
  if (!row || !Number.isFinite(zRef) || !(rootHeight > 0) || !reaches.length || [widths, heights, panels].some((values) => values.length !== reaches.length)) {
    return towerEditorGuideEmptySvg(languageText("当前塔头参数不足。", "The selected tower head is incomplete.", "目前塔頭參數不足。"));
  }
  const headType = Number(row.head_type) === 2 ? 2 : 1;
  const rootWidth = Math.max(Number(towerWidthAtElevation(widthState.points || [], zRef)) || Number(widths[0]) || 0.4, 0.2);
  const endpoints = [];
  let cumulative = 0;
  reaches.forEach((reach, index) => {
    cumulative = index === 0 ? Math.max(Number(reach) || 0, rootWidth / 2) : cumulative + Math.max(Number(reach) || 0, 0);
    endpoints.push({distance: cumulative, halfWidth: Math.max((Number(widths[index]) || 0.2) / 2, 0.02), height: Math.max(Number(heights[index]) || 0, 0), panels: Math.max(1, Math.round(Number(panels[index]) || 1))});
  });
  const stations = [{distance: rootWidth / 2, halfWidth: rootWidth / 2, height: rootHeight}];
  const foldEndStationIndices = [];
  let previous = stations[0];
  endpoints.forEach((endpoint) => {
    for (let panel = 1; panel <= endpoint.panels; panel += 1) {
      const ratio = panel / endpoint.panels;
      stations.push({distance: previous.distance + (endpoint.distance - previous.distance) * ratio, halfWidth: previous.halfWidth + (endpoint.halfWidth - previous.halfWidth) * ratio, height: previous.height + (endpoint.height - previous.height) * ratio});
    }
    previous = endpoint;
    foldEndStationIndices.push(stations.length - 1);
  });
  const section = (station) => ({lower: headType === 2 ? zRef - station.height : zRef, upper: headType === 2 ? zRef : zRef + station.height, distance: station.distance, halfWidth: station.halfWidth});
  const sections = stations.map(section);
  const yzRaw = sections.flatMap((item) => [{x: item.distance, y: -item.lower}, {x: item.distance, y: -item.upper}]);
  yzRaw.push({x: 0, y: -zRef});
  const yzFit = towerReferenceFit(yzRaw, {x: 60, y: 58, width: 335, height: 205});
  const lower = sections.map((item) => yzFit({x: item.distance, y: -item.lower}));
  const upper = sections.map((item) => yzFit({x: item.distance, y: -item.upper}));
  const headNo = Number(row.head_no) || selectedIndex + 1;
  const bracing = (bracingRows || []).find((item, index) => (Number(item.head_no) || index + 1) === headNo) || null;
  const totalPanels = sections.length - 1;
  const sidePanels = towerEditorRibSpanMarkup("head_side_rib", bracing?.side_type, bracing?.side_span, totalPanels, (start, end) => ({
    BL: lower[start], BR: lower[end], TL: upper[start], TR: upper[end]
  }));
  const rails = `<polyline class="reference-topology-member reference-topology-main" points="${lower.map((point) => `${point.x},${point.y}`).join(" ")}"/><polyline class="reference-topology-member reference-topology-main" points="${upper.map((point) => `${point.x},${point.y}`).join(" ")}"/>${sections.map((item, index) => `<line class="reference-head-panel-guide" x1="${lower[index].x}" y1="${lower[index].y}" x2="${upper[index].x}" y2="${upper[index].y}"/>`).join("")}`;
  const centerPoint = yzFit({x: 0, y: -zRef});
  const rootLower = lower[0], rootUpper = upper[0];
  const markerId = "towerEditorHeadArrow";
  const reachDimensions = endpoints.map((endpoint, index) => {
    const startDistance = index ? endpoints[index - 1].distance : 0;
    const start = yzFit({x: startDistance, y: -zRef});
    const end = yzFit({x: endpoint.distance, y: -zRef});
    return `<line class="reference-guide-dimension" x1="${start.x}" y1="292" x2="${end.x}" y2="292" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(start.x + end.x) / 2}" y="314" text-anchor="middle">${towerReferenceDimensionText("L", `${index + 1}`, Number(reaches[index]))}</text>`;
  }).join("");
  const xzRaw = sections.flatMap((item) => [
    {x: -item.halfWidth, y: -item.lower}, {x: item.halfWidth, y: -item.lower},
    {x: -item.halfWidth, y: -item.upper}, {x: item.halfWidth, y: -item.upper}
  ]);
  const xzFit = towerReferenceFit(xzRaw, {x: 505, y: 58, width: 340, height: 195});
  const xz = sections.map((item) => ({
    BL: xzFit({x: -item.halfWidth, y: -item.lower}),
    BR: xzFit({x: item.halfWidth, y: -item.lower}),
    TL: xzFit({x: -item.halfWidth, y: -item.upper}),
    TR: xzFit({x: item.halfWidth, y: -item.upper})
  }));
  const xzChords = ["BL", "BR", "TL", "TR"].map((corner) => `<polyline class="reference-topology-member reference-topology-main" points="${xz.map((item) => `${item[corner].x},${item[corner].y}`).join(" ")}"/>`).join("");
  const xzPanelGuides = xz.map((item) => `<polygon class="reference-head-panel-guide" points="${[item.BL, item.BR, item.TR, item.TL].map((point) => `${point.x},${point.y}`).join(" ")}"/>`).join("");
  const xzSideLeft = towerEditorRibSpanMarkup("head_side_rib", bracing?.side_type, bracing?.side_span, totalPanels, (start, end) => ({
    BL: xz[start].BL, BR: xz[end].BL, TL: xz[start].TL, TR: xz[end].TL
  }), {nodes: false});
  const xzSideRight = towerEditorRibSpanMarkup("head_side_rib", bracing?.side_type, bracing?.side_span, totalPanels, (start, end) => ({
    BL: xz[start].BR, BR: xz[end].BR, TL: xz[start].TR, TR: xz[end].TR
  }), {nodes: false});
  const xzTop = towerEditorRibSpanMarkup("head_plan_rib", bracing?.top_type, bracing?.top_span, totalPanels, (start, end) => ({
    BL: xz[start].TR, BR: xz[end].TR, TL: xz[start].TL, TR: xz[end].TL
  }), {nodes: false});
  const xzBottom = towerEditorRibSpanMarkup("head_plan_rib", bracing?.bot_type, bracing?.bot_span, totalPanels, (start, end) => ({
    BL: xz[start].BR, BR: xz[end].BR, TL: xz[start].BL, TR: xz[end].BL
  }), {nodes: false});
  const xzRoot = xz[0];
  const xzOverall = `<g data-head-front-view="overall">${xzPanelGuides}${xzChords}${xzSideLeft}${xzSideRight}${xzTop}${xzBottom}
    <line class="reference-guide-dimension" x1="${xzRoot.BL.x}" y1="286" x2="${xzRoot.BR.x}" y2="286" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="${(xzRoot.BL.x + xzRoot.BR.x) / 2}" y="307" text-anchor="middle">${towerReferenceDimensionText("b", "r", rootWidth)}</text>
    <line class="reference-guide-dimension" x1="866" y1="${xzRoot.TL.y}" x2="866" y2="${xzRoot.BL.y}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="878" y="${(xzRoot.TL.y + xzRoot.BL.y) / 2}" text-anchor="middle" transform="rotate(-90 878 ${(xzRoot.TL.y + xzRoot.BL.y) / 2})">${towerReferenceDimensionText("h", "r", rootHeight)}</text></g>`;
  const foldBreaks = foldEndStationIndices.slice(0, -1).map((stationIndex) => `<line class="reference-fold-boundary" x1="${lower[stationIndex].x}" y1="${Math.min(lower[stationIndex].y, upper[stationIndex].y) - 9}" x2="${lower[stationIndex].x}" y2="${Math.max(lower[stationIndex].y, upper[stationIndex].y) + 9}"/>`).join("");
  const planMarkup = (typeValue, spanValue, frame, face) => {
    const planRaw = sections.flatMap((item) => [{x: item.distance, y: item.halfWidth}, {x: item.distance, y: -item.halfWidth}]);
    const fit = towerReferenceFit(planRaw, frame);
    const positive = sections.map((item) => fit({x: item.distance, y: item.halfWidth}));
    const negative = sections.map((item) => fit({x: item.distance, y: -item.halfWidth}));
    const ribs = towerEditorRibSpanMarkup("head_plan_rib", typeValue, spanValue, totalPanels, (start, end) => ({
      BL: positive[start], BR: positive[end], TL: negative[start], TR: negative[end]
    }));
    const planRails = `<polyline class="reference-topology-member reference-topology-main" points="${positive.map((point) => `${point.x},${point.y}`).join(" ")}"/><polyline class="reference-topology-member reference-topology-main" points="${negative.map((point) => `${point.x},${point.y}`).join(" ")}"/>${sections.map((item, index) => `<line class="reference-head-panel-guide" x1="${positive[index].x}" y1="${positive[index].y}" x2="${negative[index].x}" y2="${negative[index].y}"/>`).join("")}`;
    const boundaries = foldEndStationIndices.slice(0, -1).map((stationIndex) => `<line class="reference-fold-boundary" x1="${positive[stationIndex].x}" y1="${positive[stationIndex].y}" x2="${negative[stationIndex].x}" y2="${negative[stationIndex].y}"/>`).join("");
    return `<g data-head-plan-face="${face}">${planRails}${ribs}${boundaries}</g>`;
  };
  const topPlan = planMarkup(bracing?.top_type, bracing?.top_span, {x: 50, y: 398, width: 350, height: 195}, "top");
  const bottomPlan = planMarkup(bracing?.bot_type, bracing?.bot_span, {x: 500, y: 398, width: 350, height: 195}, "bottom");
  const typeSpanText = (faceZh, faceEn, faceTw, typeValue, spanValue) => bracing
    ? languageText(
      `${faceZh} type/span = [${escapeHtml(typeValue || "")}]/[${escapeHtml(spanValue || "")}]`,
      `${faceEn} type/span = [${escapeHtml(typeValue || "")}]/[${escapeHtml(spanValue || "")}]`,
      `${faceTw} type/span = [${escapeHtml(typeValue || "")}]/[${escapeHtml(spanValue || "")}]`
    )
    : languageText("尚未定义对应腹杆组", "No matching bracing row", "尚未定義對應腹桿組");
  const sideSummary = typeSpanText("侧面", "side", "側面", bracing?.side_type, bracing?.side_span);
  const topSummary = typeSpanText("顶面", "top", "頂面", bracing?.top_type, bracing?.top_span);
  const bottomSummary = typeSpanText("底面", "bottom", "底面", bracing?.bot_type, bracing?.bot_span);
  const ariaLabel = languageText(`第 ${selectedIndex + 1} 个单侧塔头模块侧面、顶面和底面实时示意`, `Live side-, top-, and bottom-face schematic for one side of tower-head module ${selectedIndex + 1}`, `第 ${selectedIndex + 1} 個單側塔頭模組側面、頂面和底面即時示意`);
  const sideCaption = languageText("y-z 正视图 · 侧面腹杆按构件类型库拓扑", "y-z front view · side bracing uses the member-type library topology", "y-z 正視圖 · 側面腹桿按構件類型庫拓撲");
  const frontCaption = languageText("x-z 正视图 · 整体杆系投影", "x-z front view · complete member projection", "x-z 正視圖 · 整體桿系投影");
  const topCaption = languageText("x-y 俯视图 · 顶面腹杆组合", "x-y top view · top-face bracing combination", "x-y 俯視圖 · 頂面腹桿組合");
  const bottomCaption = languageText("x-y 俯视图 · 底面腹杆组合", "x-y top view · bottom-face bracing combination", "x-y 俯視圖 · 底面腹桿組合");
  return `<svg class="tower-head-guide-svg" viewBox="0 0 900 655" role="img" aria-label="${escapeAttr(ariaLabel)}"><defs><marker id="${markerId}" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z"/></marker></defs>
    ${rails}${sidePanels}${foldBreaks}<line class="reference-guide-axis" x1="${centerPoint.x}" y1="46" x2="${centerPoint.x}" y2="276"/>${reachDimensions}
    <line class="reference-guide-dimension" x1="42" y1="${rootUpper.y}" x2="42" y2="${rootLower.y}" marker-start="url(#${markerId})" marker-end="url(#${markerId})"/><text class="reference-guide-label" x="31" y="${(rootUpper.y + rootLower.y) / 2}" text-anchor="middle" transform="rotate(-90 31 ${(rootUpper.y + rootLower.y) / 2})">${towerReferenceDimensionText("h", "r", rootHeight)}</text><text class="reference-guide-label" x="${centerPoint.x + 5}" y="276">${towerReferenceDimensionText("z", "ref", zRef)}</text>
    <line class="reference-guide-separator" x1="450" y1="30" x2="450" y2="342"/>${xzOverall}
    <line class="reference-guide-separator" x1="20" y1="350" x2="880" y2="350"/><line class="reference-guide-separator" x1="450" y1="366" x2="450" y2="642"/>${topPlan}${bottomPlan}
    <text class="reference-guide-name" x="18" y="22">${escapeHtml(languageText(`第 ${selectedIndex + 1} 个塔头模块 · type ${headType}（仅绘一侧）`, `Tower-head module ${selectedIndex + 1} · type ${headType} (one side)`, `第 ${selectedIndex + 1} 個塔頭模組 · type ${headType}（僅繪一側）`))}</text><text class="reference-guide-caption" x="225" y="44" text-anchor="middle">${escapeHtml(sideCaption)}</text><text class="reference-guide-caption" x="675" y="44" text-anchor="middle">${escapeHtml(frontCaption)}</text><text class="reference-guide-caption" x="225" y="336" text-anchor="middle">${sideSummary}</text>
    <text class="reference-guide-caption" x="225" y="378" text-anchor="middle">${escapeHtml(topCaption)}</text><text class="reference-guide-caption" x="675" y="378" text-anchor="middle">${escapeHtml(bottomCaption)}</text><text class="reference-guide-caption" x="225" y="632" text-anchor="middle">${topSummary}</text><text class="reference-guide-caption" x="675" y="632" text-anchor="middle">${bottomSummary}</text></svg>`;
}

function renderTowerEditorDimensionGuides(widthState = null) {
  const bodyRows = $("towerBodyRows") ? collectTable("towerBodyRows") : [];
  const profileRows = $("towerWidthProfileRows") ? collectTable("towerWidthProfileRows") : [];
  const diaphragmRows = $("towerDiaphragmRows") ? collectTable("towerDiaphragmRows") : [];
  const headRows = $("towerHeadRows") ? collectTable("towerHeadRows") : [];
  const bracingRows = $("towerBracingRows") ? collectTable("towerBracingRows") : [];
  const state = widthState || towerWidthState(bodyRows, profileRows);
  renderTowerWidthProfileGuide(state);
  const guides = {
    body: ["towerBodyRows", bodyRows, (rows, index) => towerEditorBodyGuideSvg(rows, state, index)],
    diaphragm: ["towerDiaphragmRows", diaphragmRows, towerEditorDiaphragmGuideSvg],
    head: ["towerHeadRows", headRows, (rows, index) => towerEditorHeadGuideSvg(rows, bracingRows, state, index)]
  };
  Object.entries(guides).forEach(([scope, [tableId, rows, renderer]]) => {
    const container = document.querySelector(`[data-tower-dimension-guide="${scope}"]`);
    if (!container) return;
    const index = towerEditorGuideSelectedIndex(tableId);
    const svg = index >= 0 ? renderer(rows, index) : towerEditorGuideEmptySvg(languageText("当前表格没有可显示行。", "There is no row to display.", "目前表格沒有可顯示列。"));
    const caption = index >= 0 ? languageText(`当前显示第 ${index + 1} 行；修改参数后自动更新`, `Showing row ${index + 1}; edits update automatically`, `目前顯示第 ${index + 1} 列；修改參數後自動更新`) : languageText("增加一行后显示尺寸图", "Add a row to display its dimensions", "增加一列後顯示尺寸圖");
    container.innerHTML = `<div class="reference-tower-guide-grid"><figure>${svg}<figcaption>${escapeHtml(caption)}</figcaption></figure></div>`;
  });
  markTowerEditorGuideRows();
}
function towerWidthState(bodyRows, profileRows) {
  const errors = [];
  const count = bodyRows.length;
  const levels = Array(count + 1).fill(NaN);
  const heights = bodyRows.map((row) => Number(row.height));
  const points = normalizeTowerWidthProfileRows(profileRows).map((row) => ({
    z: Number(row.z_level), width: Number(row.width)
  }));
  if (!count) errors.push(languageText("至少需要一个塔身节段。", "At least one tower-body segment is required.", "至少需要一個塔身節段。"));
  heights.forEach((height, index) => {
    if (!(height > 0)) errors.push(languageText(`第 ${index + 1} 节段高度必须大于 0。`, `Segment ${index + 1} height must be greater than 0.`, `第 ${index + 1} 節段高度必須大於 0。`));
  });
  if (points.length < 2) errors.push(languageText("至少需要两个塔身宽度控制点。", "At least two tower-body width controls are required.", "至少需要兩個塔身寬度控制點。"));
  points.forEach((point, index) => {
    if (!Number.isFinite(point.z) || point.z < 0) errors.push(languageText(`第 ${index + 1} 个宽度控制点标高无效。`, `Width control ${index + 1} has an invalid elevation.`, `第 ${index + 1} 個寬度控制點標高無效。`));
    if (!(point.width > 0)) errors.push(languageText(`第 ${index + 1} 个宽度控制点的塔宽必须大于 0。`, `Width control ${index + 1} must have a tower width greater than 0.`, `第 ${index + 1} 個寬度控制點的塔寬必須大於 0。`));
    if (index === 0 && Math.abs(point.z) > 1e-6) errors.push(languageText("第一个宽度控制点标高必须为 0。", "The first width-control elevation must be 0.", "第一個寬度控制點標高必須為 0。"));
    if (index > 0 && !(point.z > points[index - 1].z)) errors.push(languageText(`第 ${index + 1} 个宽度控制点标高必须严格递增。`, `Width-control elevation ${index + 1} must be strictly greater than the preceding value.`, `第 ${index + 1} 個寬度控制點標高必須嚴格遞增。`));
  });
  const zLevels = [0];
  heights.forEach((height) => zLevels.push(zLevels[zLevels.length - 1] + (Number.isFinite(height) ? height : 0)));
  const bodyHeight = zLevels[zLevels.length - 1] || 0;
  const profileHeight = points.length ? points[points.length - 1].z : 0;
  if (count && Number.isFinite(profileHeight) && Math.abs(bodyHeight - profileHeight) > 1e-6) {
    errors.push(languageText(
      `塔身节段累计高度 ${roundTowerDimension(bodyHeight)} m 必须等于最高宽度控制点标高 ${roundTowerDimension(profileHeight)} m。`,
      `The cumulative tower-body segment height ${roundTowerDimension(bodyHeight)} m must equal the highest width-control elevation ${roundTowerDimension(profileHeight)} m.`,
      `塔身節段累計高度 ${roundTowerDimension(bodyHeight)} m 必須等於最高寬度控制點標高 ${roundTowerDimension(profileHeight)} m。`
    ));
  }
  if (count) {
    points.slice(1, -1).forEach((point) => {
      if (!zLevels.slice(1, -1).some((boundary) => Math.abs(boundary - point.z) <= 1e-6)) {
        errors.push(languageText(
          `宽度控制点标高 ${roundTowerDimension(point.z)} m 必须与一个塔身节段边界重合。`,
          `Width-control elevation ${roundTowerDimension(point.z)} m must coincide with a tower-body segment boundary.`,
          `寬度控制點標高 ${roundTowerDimension(point.z)} m 必須與一個塔身節段邊界重合。`
        ));
      }
    });
  }
  zLevels.forEach((zLevel, index) => {
    levels[index] = towerWidthAtElevation(points, zLevel);
  });
  return {levels, errors, points, zLevels, bodyHeight, profileHeight};
}
function towerEditorValidation(bodyRows, profileRows, diaphragmRows, headRows, bracingRows) {
  const state = towerWidthState(bodyRows, profileRows);
  const errors = [...state.errors];
  const segmentCount = bodyRows.length;
  const bodyHeight = state.bodyHeight;
  const elevationTolerance = Math.max(1.0e-6, Math.abs(bodyHeight) * 1.0e-9);
  const diaphragmSegments = new Set();
  diaphragmRows.forEach((row, index) => {
    const segment = Number(row.segment_top_index);
    if (!Number.isInteger(segment) || segment < 1 || segment > segmentCount) errors.push(languageText(`第 ${index + 1} 个横隔的节段编号无效。`, `Diaphragm ${index + 1} has an invalid segment number.`, `第 ${index + 1} 個橫隔的節段編號無效。`));
    if (diaphragmSegments.has(segment)) errors.push(languageText(`节段 ${segment} 顶面重复设置横隔。`, `A diaphragm is assigned more than once to the top of segment ${segment}.`, `節段 ${segment} 頂面重複設定橫隔。`));
    diaphragmSegments.add(segment);
  });
  const headByNo = new Map();
  headRows.forEach((row, index) => {
    const headNo = Number(row.head_no) || index + 1;
    headByNo.set(headNo, row);
    const headType = Number(row.head_type);
    const zRef = Number(row.z_ref);
    const rootHeight = Number(row.root_height);
    if (![1, 2].includes(headType)) errors.push(languageText(`塔头 ${headNo} 类型必须为 1 或 2。`, `Tower head ${headNo} type must be 1 or 2.`, `塔頭 ${headNo} 類型必須為 1 或 2。`));
    if (!(rootHeight > 0)) errors.push(languageText(`塔头 ${headNo} 的根部目标高度必须大于 0。`, `Tower head ${headNo} target root height must be greater than 0.`, `塔頭 ${headNo} 的根部目標高度必須大於 0。`));
    if (headType === 1 && !(zRef >= -elevationTolerance && zRef < bodyHeight - elevationTolerance)) errors.push(languageText(`塔头 ${headNo} 的导线横担 z_ref 必须低于塔身顶面 ${roundTowerDimension(bodyHeight)} m。`, `Tower head ${headNo} conductor-crossarm z_ref must be below the tower-body top at ${roundTowerDimension(bodyHeight)} m.`, `塔頭 ${headNo} 的導線橫擔 z_ref 必須低於塔身頂面 ${roundTowerDimension(bodyHeight)} m。`));
    if (headType === 2 && !(zRef > elevationTolerance && zRef <= bodyHeight + elevationTolerance)) errors.push(languageText(`塔头 ${headNo} 的地线支架 z_ref 必须位于塔身高度范围内。`, `Tower head ${headNo} ground-wire-support z_ref must be within the tower-body height range.`, `塔頭 ${headNo} 的地線支架 z_ref 必須位於塔身高度範圍內。`));
    const arrays = [numberSequence(row.reach_segments), numberSequence(row.tip_widths), numberSequence(row.tip_heights), numberSequence(row.nseg_per_reach)];
    if (!arrays[0].length || arrays.some((values) => values.length !== arrays[0].length)) errors.push(languageText(`塔头 ${headNo} 的 Lᵢ、bᵢ、hᵢ、nᵢ 数量必须一致。`, `Tower head ${headNo} must have equal counts of Lᵢ, bᵢ, hᵢ, and nᵢ values.`, `塔頭 ${headNo} 的 Lᵢ、bᵢ、hᵢ、nᵢ 數量必須一致。`));
    if (arrays[3].some((value) => !Number.isInteger(value) || value < 1)) errors.push(languageText(`塔头 ${headNo} 的各折面板数必须为正整数。`, `Every fold panel count for tower head ${headNo} must be a positive integer.`, `塔頭 ${headNo} 的各折面板數必須為正整數。`));
  });
  bracingRows.forEach((row, index) => {
    const headNo = Number(row.head_no) || index + 1;
    const head = headByNo.get(headNo);
    if (!head) {
      errors.push(languageText(`腹杆组 ${headNo} 没有对应塔头。`, `Bracing group ${headNo} has no matching tower head.`, `腹桿組 ${headNo} 沒有對應塔頭。`));
      return;
    }
    const totalPanels = numberSequence(head.nseg_per_reach).reduce((sum, value) => sum + value, 0);
    [["侧面", row.side_type, row.side_span], ["顶面", row.top_type, row.top_span], ["底面", row.bot_type, row.bot_span]].forEach(([label, types, spans]) => {
      const typeValues = numberSequence(types);
      const spanValues = numberSequence(spans);
      if (spanValues.some((value) => !Number.isInteger(value) || value < 1) || typeValues.length !== spanValues.length || spanValues.reduce((sum, value) => sum + value, 0) !== totalPanels) {
        const labelText = currentLanguage === "en" ? {侧面: "side", 顶面: "top", 底面: "bottom"}[label] : currentLanguage === "zh-TW" ? {侧面: "側面", 顶面: "頂面", 底面: "底面"}[label] : label;
        errors.push(languageText(`塔头 ${headNo} 的${label}腹杆 type/span 不匹配总面板数 ${totalPanels}。`, `Tower head ${headNo} ${labelText} bracing type/span does not match the total panel count ${totalPanels}.`, `塔頭 ${headNo} 的${labelText}腹桿 type/span 不匹配總面板數 ${totalPanels}。`));
      }
    });
  });
  return {...state, errors: [...new Set(errors)]};
}
function fieldControlHtml(field, type, value, options = {}) {
  const safeValue = escapeAttr(value);
  if (type === "material-model") {
    const labels = [
      ["", languageText("未定义", "Not defined", "未定義")],
      ["elastic", languageText("线弹性", "Linear elastic", "線彈性")],
      ["bilinear_kinematic", languageText("双线性随动硬化", "Bilinear kinematic hardening", "雙線性隨動硬化")]
    ];
    return `<select data-field="${field}" data-type="${type}">${labels.map(([optionValue, label]) => `<option value="${optionValue}"${optionValue === String(value || "") ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select>`;
  }
  if (type === "schematic") {
    return `<input data-field="${field}" data-type="text" type="hidden" value="${safeValue}"><button type="button" class="secondary compact schematic-button" data-schematic-button>查看示意图</button>`;
  }
  if (type.startsWith("select:")) {
    const [, source, scope] = type.split(":");
    const options = libraryOptions(source, scope || "");
    const hasValue = options.some((item) => item.value === String(value));
    const extra = value !== "" && value != null && !hasValue ? `<option value="${safeValue}" selected>${safeValue}</option>` : "";
    return `<select data-field="${field}" data-type="${type}"><option value=""></option>${extra}${options.map((item) => `<option value="${escapeAttr(item.value)}"${item.value === String(value) ? " selected" : ""}>${escapeAttr(item.label)}</option>`).join("")}</select>`;
  }
  const inputType = type === "number" ? "number" : "text";
  const step = type === "number" ? " step=\"any\"" : "";
  const readonly = options.readonly ? " readonly" : "";
  const derived = options.derived ? " data-derived=\"true\" class=\"derived-input\"" : "";
  return `<input data-field="${field}" data-type="${type}" type="${inputType}"${step}${readonly}${derived} value="${safeValue}">`;
}

function refreshTowerBodyDerivedRows(markDirty = false) {
  refreshTowerDerivedRows(markDirty);
}

let draggedTowerBodyRow = null;
let pointerTowerBodyDragCleanup = null;

function stopTowerBodyPointerDrag(event, row, movedRef) {
  const targetRow = document.elementFromPoint(event.clientX, event.clientY)?.closest("#towerBodyRows tr");
  if (targetRow && targetRow !== row) {
    const rect = targetRow.getBoundingClientRect();
    if (event.clientY > rect.top + rect.height / 2) {
      targetRow.after(row);
    } else {
      targetRow.before(row);
    }
    movedRef.value = true;
  }
  row.classList.remove("dragging-row");
  document.body.classList.remove("is-row-dragging");
  if (pointerTowerBodyDragCleanup) {
    pointerTowerBodyDragCleanup();
    pointerTowerBodyDragCleanup = null;
  }
  if (movedRef.value) {
    refreshTowerBodyDerivedRows(true);
  }
}

function attachTowerBodyDragHandlers(tr) {
  const handle = tr.querySelector("[data-row-drag-handle]");
  if (!handle) return;
  handle.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (pointerTowerBodyDragCleanup) pointerTowerBodyDragCleanup();
    const movedRef = {value: false};
    const onMouseMove = (moveEvent) => {
      const targetRow = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest("#towerBodyRows tr");
      if (!targetRow || targetRow === tr) return;
      const rect = targetRow.getBoundingClientRect();
      if (moveEvent.clientY > rect.top + rect.height / 2) {
        targetRow.after(tr);
      } else {
        targetRow.before(tr);
      }
      movedRef.value = true;
      refreshTowerBodyDerivedRows(false);
    };
    const onMouseUp = (upEvent) => stopTowerBodyPointerDrag(upEvent, tr, movedRef);
    pointerTowerBodyDragCleanup = () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };
    tr.classList.add("dragging-row");
    document.body.classList.add("is-row-dragging");
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  });
  handle.addEventListener("dragstart", (event) => {
    draggedTowerBodyRow = tr;
    tr.classList.add("dragging-row");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", "towerBodyRows");
  });
  handle.addEventListener("dragend", () => {
    tr.classList.remove("dragging-row");
    draggedTowerBodyRow = null;
  });
  tr.addEventListener("dragover", (event) => {
    if (!draggedTowerBodyRow || draggedTowerBodyRow === tr) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  });
  tr.addEventListener("drop", (event) => {
    if (!draggedTowerBodyRow || draggedTowerBodyRow === tr) return;
    event.preventDefault();
    const rect = tr.getBoundingClientRect();
    const insertAfter = event.clientY > rect.top + rect.height / 2;
    if (insertAfter) {
      tr.after(draggedTowerBodyRow);
    } else {
      tr.before(draggedTowerBodyRow);
    }
    refreshTowerBodyDerivedRows(true);
  });
}

function renderEditableTable(tableId) {
  const spec = TABLES[tableId];
  if (!spec) return;
  const head = $(spec.head);
  const body = $(tableId);
  if (!head || !body) return;
  if (tableId === "towerBodyRows") {
    spec.rows = normalizeTowerBodyRows(spec.rows);
  } else if (tableId === "towerWidthProfileRows") {
    spec.rows = normalizeTowerWidthProfileRows(spec.rows);
  } else if (tableId === "towerDiaphragmRows") {
    spec.rows = normalizeTowerDiaphragmRows(spec.rows);
  }
  const dragHead = tableId === "towerBodyRows" ? `<th class="row-drag-head"></th>` : "";
  head.innerHTML = `<tr>${dragHead}${spec.columns.map((col) => `<th>${towerEditorColumnHtml(tableId, col)}</th>`).join("")}<th>${languageText("操作", "Actions", "操作")}</th></tr>`;
  body.innerHTML = "";
  spec.rows.forEach((row) => appendEditableRow(tableId, row));
  translateElement(head);
  translateElement(body);
}

function appendEditableRow(tableId, row = null) {
  const spec = TABLES[tableId];
  const body = $(tableId);
  if (!spec || !body) return;
  const values = row || spec.columns.map(() => "");
  const tr = document.createElement("tr");
  const dragCell = tableId === "towerBodyRows"
    ? `<td class="row-drag-cell"><button type="button" class="row-drag-handle" data-row-drag-handle title="Drag row" aria-label="Drag row">↕</button></td>`
    : "";
  const showGuideButton = TOWER_EDITOR_GUIDE_TABLES.has(tableId)
    ? `<button type="button" class="secondary compact" data-show-tower-guide>${escapeHtml(languageText("显示", "Show", "顯示"))}</button>` : "";
  const foldEditorButton = tableId === "towerHeadRows"
    ? `<button type="button" class="secondary compact" data-edit-head-folds>${escapeHtml(languageText("折段", "Folds", "折段"))}</button>` : "";
  tr.innerHTML = dragCell + spec.columns.map((col, index) => {
    const [field, , type] = col;
    const value = Array.isArray(values) ? values[index] : values[field];
    return `<td>${fieldControlHtml(field, type, value ?? "", columnOptions(col))}</td>`;
  }).join("") + `<td><div class="tower-row-actions"><button type="button" class="secondary compact" data-remove-row>删除</button>${showGuideButton}${foldEditorButton}</div></td>`;
  body.appendChild(tr);
  if (tableId === "towerBodyRows") {
    attachTowerBodyDragHandlers(tr);
  }
  tr.querySelector("[data-show-tower-guide]")?.addEventListener("click", () => showTowerEditorRowGuide(tableId, tr));
  tr.querySelector("[data-edit-head-folds]")?.addEventListener("click", () => openTowerHeadFoldEditor(tr));
  tr.querySelector("[data-remove-row]").onclick = () => {
    if (towerHeadFoldEditorRow === tr) closeTowerHeadFoldEditor();
    tr.remove();
    if (["towerBodyRows", "towerWidthProfileRows", "towerDiaphragmRows", "towerHeadRows", "towerBracingRows"].includes(tableId)) refreshTowerDerivedRows(false);
    setModelDirty(true);
    updateModelModeState();
  };
  tr.querySelectorAll("input, select").forEach((input) => {
    input.addEventListener("input", () => {
      if (["towerBodyRows", "towerWidthProfileRows", "towerDiaphragmRows", "towerHeadRows", "towerBracingRows"].includes(tableId)) refreshTowerDerivedRows(false);
      setModelDirty(true);
    });
    input.addEventListener("change", () => {
      if (["towerBodyRows", "towerWidthProfileRows", "towerDiaphragmRows", "towerHeadRows", "towerBracingRows"].includes(tableId)) refreshTowerDerivedRows(false);
      setModelDirty(true);
      updateModelModeState();
    });
  });
  translateElement(tr);
}

function renderLibraryTable(tableId) {
  const spec = LIBRARY_TABLES[tableId];
  const head = $(spec.head);
  const body = $(spec.body);
  head.innerHTML = `<tr>${spec.columns.map((col) => `<th>${col[1]}</th>`).join("")}<th>操作</th></tr>`;
  body.innerHTML = "";
  const rows = libraryData[spec.key || tableId] || [];
  rows.forEach((row) => appendLibraryRow(tableId, row));
  translateElement(head);
  translateElement(body);
}

function appendLibraryRow(tableId, row = null) {
  const spec = LIBRARY_TABLES[tableId];
  const values = row || {};
  const tr = document.createElement("tr");
  tr.innerHTML = spec.columns.map(([field, , type]) => {
    return `<td>${fieldControlHtml(field, type, values[field] ?? "")}</td>`;
  }).join("") + `<td><button class="secondary compact" data-remove-row>删除</button></td>`;
  if (tableId === "memberTypes") {
    const hidden = [
      `<input type="hidden" data-field="scope" value="${escapeAttr(values.scope || "tower_body")}">`,
      values.source ? `<input type="hidden" data-field="source" value="${escapeAttr(values.source)}">` : ""
    ].join("");
    tr.querySelector("td")?.insertAdjacentHTML("beforeend", hidden);
  }
  if (tableId === "sections") {
    const extraFields = ["spacing", "i11", "i12", "i22", "j", "gamma_o", "gamma_w", "perimeter", "r1", "r2"];
    const hidden = extraFields.map((field) => `<input type="hidden" data-field="${field}" data-type="number" value="${escapeAttr(values[field] ?? "")}">`).join("");
    tr.querySelector("td")?.insertAdjacentHTML("beforeend", hidden);
  }
  if (tableId === "memberTypes") prepareLocalizedMemberTypeRow(tr, values);
  $(spec.body).appendChild(tr);
  tr.querySelector("[data-remove-row]").onclick = () => {
    tr.remove();
    setLibraryDirty(true);
  };
  tr.querySelectorAll("[data-schematic-button]").forEach((button) => {
    button.onclick = () => openSchematicFromRow(tr);
  });
  tr.querySelectorAll("input, select").forEach((input) => {
    input.addEventListener("input", () => {
      if (tableId === "memberTypes" && input.dataset.localizedMemberTypeField) {
        const scope = tr.querySelector('[data-field="scope"]')?.value || "";
        const code = tr.querySelector('[data-field="code"]')?.value || "";
        input.dataset.canonicalValue = canonicalMemberTypeValue(scope, code, input.dataset.localizedMemberTypeField, input.value);
      }
      if (tableId === "memberTypes" && ["scope", "code"].includes(input.dataset.field)) {
        syncLocalizedMemberTypeCanonicalContext(tr);
        refreshLocalizedMemberTypeRow(tr);
      }
      setLibraryDirty(true);
    });
    input.addEventListener("change", () => {
      if (tableId === "memberTypes") refreshLocalizedMemberTypeRow(tr);
      setLibraryDirty(true);
    });
  });
  if (tableId === "materials") syncParameterizedSectionMaterialOptions();
  translateElement(tr);
}

function schematicPath(scope, code) {
  const safeCode = String(code || "").trim();
  if (!safeCode) return "";
  if (scope === "tower_body") return `/docs/tower_body_schematics/tower_body_type_${safeCode}.png`;
  if (scope === "diaphragm") return `/docs/tower_diaphragm_schematics/tower_diaphragm_type_${safeCode}.png`;
  if (scope === "head_side_rib") return `/docs/tower_head_schematics/tower_head_side_type_${safeCode}.png`;
  if (scope === "head_plan_rib") return `/docs/tower_head_schematics/tower_head_plan_type_${safeCode}.png`;
  return "";
}

function towerHeadBuiltinTemplate(code) {
  const type = Number(code);
  if (type === 1) {
    return topologyTemplateFromParts("tower_head", {
      5: [.5, 0], 6: [.5, .38], 7: [.5, .72], 8: [.12, .38], 9: [.88, .38],
      10: [.26, .55], 11: [.74, .55]
    }, {
      main: "5-6 6-7 7-4",
      diag: "1-8 8-6 6-9 9-2 8-10 10-7 7-11 11-9",
      sec: "3-7"
    }, {});
  }
  if (type === 2) {
    return topologyTemplateFromParts("tower_head", {
      5: [.5, 0], 6: [.5, .42], 7: [.5, .74], 8: [.27, .62], 9: [.73, .62]
    }, {
      main: "5-6 6-7 7-4",
      diag: "1-6 6-2 6-8 8-3 6-9 9-4",
      sec: "8-7 7-9"
    }, {});
  }
  return null;
}

function memberTypeFamilyDisplayName(scope, family) {
  const raw = String(family || "").trim();
  if (!raw && !scope) return "";
  const isLeg = /塔腿|tower\s*leg/i.test(raw);
  if (currentLanguage === "en") {
    return {
      tower_body: isLeg ? "Tower Leg" : "Tower Body",
      tower_head: "Tower Head",
      head_side_rib: "Side Rib",
      head_plan_rib: "Top/Bottom Rib",
      diaphragm: "Diaphragm"
    }[scope] || translateText(raw || "构件类型");
  }
  if (currentLanguage === "zh-TW") {
    return {
      tower_body: isLeg ? "塔腿" : "塔身",
      tower_head: "塔頭",
      head_side_rib: "側面肋桿",
      head_plan_rib: "頂面/底面肋桿",
      diaphragm: "橫隔"
    }[scope] || toTraditional(raw || "构件类型");
  }
  return {
    tower_body: isLeg ? "塔腿" : "塔身",
    tower_head: "塔头",
    head_side_rib: "侧面肋杆",
    head_plan_rib: "顶面/底面肋杆",
    diaphragm: "横隔"
  }[scope] || raw || "构件类型";
}

function generatedTopologyNameDisplay(scope, code, name) {
  const raw = String(name || "").trim();
  if (!raw) return null;
  const copyMatch = raw.match(/(?:副本)+$/);
  const copyCount = copyMatch ? (copyMatch[0].match(/副本/g) || []).length : 0;
  const base = copyMatch ? raw.slice(0, -copyMatch[0].length) : raw;
  const basedOn = base.match(/^基于(.+)的自定义类型([^\s]+)$/);
  const scoped = base.match(/^(.+)自定义类型([^\s]+)$/);
  if (!basedOn && !scoped) return null;
  if (currentLanguage === "zh-CN") return raw;
  let display = null;
  if (basedOn) {
    const sourceName = basedOn[1];
    const sourceCode = sourceName.match(/\d+$/)?.[0] || "";
    const sourceDisplay = memberTypeDisplayName(scope, sourceCode, sourceName);
    display = languageText(
      base,
      `Custom Type ${basedOn[2]} Based on ${sourceDisplay}`,
      `以${sourceDisplay}為基礎的自訂類型${basedOn[2]}`
    );
  } else if (scoped) {
    display = languageText(
      base,
      `${topologyScopeLabel(scope)} Custom Type ${scoped[2] || code}`,
      `${topologyScopeLabel(scope)}自訂類型${scoped[2] || code}`
    );
  }
  if (!display) return null;
  const suffix = currentLanguage === "en" ? " Copy" : "副本";
  return display + suffix.repeat(copyCount);
}

function memberTypeDisplayName(scope, code, name) {
  const raw = String(name || "").trim();
  if (!raw && !scope) return "";
  const safeCode = String(code || raw.match(/\d+$/)?.[0] || "").trim();
  const typeNumber = safeCode ? ` ${safeCode}` : "";
  const generated = generatedTopologyNameDisplay(scope, safeCode, raw);
  if (generated) return generated;
  const towerLeg = /塔腿(?:类型|類型)|tower\s*leg\s*type/i.test(raw);
  const towerBody = /塔身(?:类型|類型)|tower\s*body\s*type/i.test(raw);
  const sideRib = /侧面类型|側面類型|side\s*rib\s*type/i.test(raw);
  const planRib = /平面类型|平面類型|plan\s*rib\s*type/i.test(raw);
  const diaphragm = /^type\d+$/i.test(raw) || /横隔类型|橫隔類型|diaphragm\s*type/i.test(raw);
  if (currentLanguage === "en") {
    if (scope === "tower_body" && towerLeg) return `Tower Leg Type${typeNumber}`;
    if (scope === "tower_body" && towerBody) return `Tower Body Type${typeNumber}`;
    if (scope === "head_side_rib" && sideRib) return `Side Rib Type${typeNumber}`;
    if (scope === "head_plan_rib" && planRib) return `Plan Rib Type${typeNumber}`;
    if (scope === "diaphragm" && diaphragm) return `Diaphragm Type${typeNumber}`;
    if (["导线横担", "導線橫擔", "Conductor Crossarm"].includes(raw)) return "Conductor Crossarm";
    if (["地线支架", "地線支架", "Ground-Wire Support"].includes(raw)) return "Ground-Wire Support";
    return translateText(raw || "构件类型");
  }
  if (currentLanguage === "zh-TW") {
    if (scope === "tower_body" && towerLeg) return `塔腿類型${safeCode}`;
    if (scope === "tower_body" && towerBody) return `塔身類型${safeCode}`;
    if (scope === "head_side_rib" && sideRib) return `側面類型${safeCode}`;
    if (scope === "head_plan_rib" && planRib) return `平面類型${safeCode}`;
    if (scope === "diaphragm" && diaphragm) return `橫隔類型${safeCode}`;
    if (["导线横担", "導線橫擔", "Conductor Crossarm"].includes(raw)) return "導線橫擔";
    if (["地线支架", "地線支架", "Ground-Wire Support"].includes(raw)) return "地線支架";
    return translateText(raw || "构件类型");
  }
  if (scope === "tower_body" && towerLeg) return `塔腿类型${safeCode}`;
  if (scope === "tower_body" && towerBody) return `塔身类型${safeCode}`;
  if (scope === "head_side_rib" && sideRib) return `侧面类型${safeCode}`;
  if (scope === "head_plan_rib" && planRib) return `平面类型${safeCode}`;
  if (scope === "diaphragm" && diaphragm) return `横隔类型${safeCode}`;
  if (["導線橫擔", "Conductor Crossarm"].includes(raw)) return "导线横担";
  if (["地線支架", "Ground-Wire Support"].includes(raw)) return "地线支架";
  return raw || "构件类型";
}

function canonicalMemberTypeValue(scope, code, field, value) {
  const raw = String(value || "").trim();
  if (field === "family") {
    const family = memberTypeFamilyDisplayName(scope, raw);
    const previousLanguage = currentLanguage;
    if (previousLanguage === "zh-CN") return family;
    if (scope === "tower_body") return /leg|塔腿/i.test(raw) ? "塔腿" : "塔身";
    return {tower_head: "塔头", head_side_rib: "侧面肋杆", head_plan_rib: "顶面/底面肋杆", diaphragm: "横隔"}[scope] || raw;
  }
  const safeCode = String(code || raw.match(/\d+$/)?.[0] || "").trim();
  if (/tower\s*leg\s*type|塔腿類型|塔腿类型/i.test(raw)) return `塔腿类型${safeCode}`;
  if (/tower\s*body\s*type|塔身類型|塔身类型/i.test(raw)) return `塔身类型${safeCode}`;
  if (/side\s*rib\s*type|側面類型|侧面类型/i.test(raw)) return `侧面类型${safeCode}`;
  if (/plan\s*rib\s*type|平面類型|平面类型/i.test(raw)) return `平面类型${safeCode}`;
  if (/diaphragm\s*type|橫隔類型|横隔类型|^type\d+$/i.test(raw)) return `横隔类型${safeCode}`;
  if (["導線橫擔", "Conductor Crossarm"].includes(raw)) return "导线横担";
  if (["地線支架", "Ground-Wire Support"].includes(raw)) return "地线支架";
  return raw;
}

function refreshLocalizedMemberTypeRow(tr) {
  if (!tr) return;
  const scope = tr.querySelector('[data-field="scope"]')?.value || "";
  const code = tr.querySelector('[data-field="code"]')?.value || "";
  const family = tr.querySelector('[data-field="family"]');
  const name = tr.querySelector('[data-field="name"]');
  if (family?.dataset.canonicalValue != null) family.value = memberTypeFamilyDisplayName(scope, family.dataset.canonicalValue);
  if (name?.dataset.canonicalValue != null) name.value = memberTypeDisplayName(scope, code, name.dataset.canonicalValue);
}

function syncLocalizedMemberTypeCanonicalContext(tr) {
  if (!tr) return;
  const scope = tr.querySelector('[data-field="scope"]')?.value || "";
  const code = tr.querySelector('[data-field="code"]')?.value || "";
  ["family", "name"].forEach((field) => {
    const input = tr.querySelector(`[data-field="${field}"]`);
    if (!input || input.dataset.canonicalValue == null) return;
    input.dataset.canonicalValue = canonicalMemberTypeValue(scope, code, field, input.dataset.canonicalValue);
  });
}

function prepareLocalizedMemberTypeRow(tr, values) {
  ["family", "name"].forEach((field) => {
    const input = tr.querySelector(`[data-field="${field}"]`);
    if (!input) return;
    input.dataset.canonicalValue = String(values?.[field] ?? input.value ?? "");
    input.dataset.localizedMemberTypeField = field;
  });
  refreshLocalizedMemberTypeRow(tr);
}

function refreshLocalizedMemberTypeRows() {
  $("memberTypeLibraryRows")?.querySelectorAll("tr").forEach(refreshLocalizedMemberTypeRow);
}

function setSchematicModalTitle(scope, code, name) {
  const title = memberTypeDisplayName(scope, code, name);
  $("schematicTitle").textContent = title;
  $("schematicImage").alt = title;
}

function updateSchematicModalLanguage() {
  const modal = $("schematicModal");
  if (!modal?.classList.contains("active")) return;
  if (modal.dataset.schematicKind !== "member") return;
  setSchematicModalTitle(
    modal.dataset.schematicScope || "",
    modal.dataset.schematicCode || "",
    modal.dataset.schematicName || ""
  );
}

function openSchematicFromRow(tr) {
  const code = tr.querySelector('[data-field="code"]')?.value || "";
  const scope = tr.querySelector('[data-field="scope"]')?.value || "";
  const name = tr.querySelector('[data-field="name"]')?.value || "";
  const customTopology = (libraryData.component_topologies || []).find((row) => row.scope === scope && String(row.code) === String(code));
  const builtinTopology = customTopology ? null : builtinTopologyTemplate(scope, code);
  const topology = customTopology || builtinTopology;
  if (topology) {
    topology.scope = scope;
    topology.code = code;
    topology.name = name;
  }
  const path = topology ? topologyDataUrl(topology) : schematicPath(scope, code);
  const modal = $("schematicModal");
  modal.dataset.schematicScope = scope;
  modal.dataset.schematicCode = code;
  modal.dataset.schematicName = name;
  modal.dataset.schematicKind = "member";
  setSchematicModalTitle(scope, code, name);
  $("schematicModal").classList.add("active");
  $("schematicModal").setAttribute("aria-hidden", "false");
  $("schematicImage").style.display = "none";
  $("schematicEmpty").style.display = "grid";
  if (!path) return;
  $("schematicImage").onload = () => {
    $("schematicImage").style.display = "block";
    $("schematicEmpty").style.display = "none";
  };
  $("schematicImage").onerror = () => {
    $("schematicImage").style.display = "none";
    $("schematicEmpty").style.display = "grid";
  };
  $("schematicImage").src = path;
}

function closeSchematic() {
  const modal = $("schematicModal");
  modal.classList.remove("active");
  modal.setAttribute("aria-hidden", "true");
  delete modal.dataset.schematicScope;
  delete modal.dataset.schematicCode;
  delete modal.dataset.schematicName;
  delete modal.dataset.schematicKind;
  $("schematicImage").removeAttribute("src");
}

function nextSectionId() {
  const ids = collectLibraryTable("sections").map((row) => Number(row.sec_id)).filter(Number.isFinite);
  return ids.length ? Math.max(...ids) + 1 : 1;
}

function sectionInputNumber(id) {
  const value = Number($(id)?.value);
  return Number.isFinite(value) ? value : NaN;
}

function angleSectionProperties(b, d, t) {
  const aHorizontal = b * t;
  const aVertical = t * d;
  const aOverlap = t * t;
  const area = aHorizontal + aVertical - aOverlap;
  const xbar = (aHorizontal * b / 2 + aVertical * t / 2 - aOverlap * t / 2) / area;
  const ybar = (aHorizontal * t / 2 + aVertical * d / 2 - aOverlap * t / 2) / area;
  const i11 = b * Math.pow(t, 3) / 12 + aHorizontal * Math.pow(t / 2 - ybar, 2)
    + t * Math.pow(d, 3) / 12 + aVertical * Math.pow(d / 2 - ybar, 2)
    - Math.pow(t, 4) / 12 - aOverlap * Math.pow(t / 2 - ybar, 2);
  const i22 = t * Math.pow(b, 3) / 12 + aHorizontal * Math.pow(b / 2 - xbar, 2)
    + d * Math.pow(t, 3) / 12 + aVertical * Math.pow(t / 2 - xbar, 2)
    - Math.pow(t, 4) / 12 - aOverlap * Math.pow(t / 2 - xbar, 2);
  const i12 = aHorizontal * (b / 2 - xbar) * (t / 2 - ybar)
    + aVertical * (t / 2 - xbar) * (d / 2 - ybar)
    - aOverlap * (t / 2 - xbar) * (t / 2 - ybar);
  const j = (b + d - t) * Math.pow(t, 3) / 3;
  return {area, xbar, ybar, i11, i12, i22, j, perimeter: 2 * (b + d)};
}

function parameterizedSectionProperties() {
  const shape = $("sectionShapeType")?.value || "equal_angle";
  let bMm = sectionInputNumber("sectionParamB");
  let dMm = sectionInputNumber("sectionParamD");
  let tMm = sectionInputNumber("sectionParamT");
  let spacingMm = sectionInputNumber("sectionParamSpacing");
  if (shape === "equal_angle") dMm = bMm;
  if (shape === "solid_circle") {
    bMm = NaN;
    tMm = NaN;
    spacingMm = NaN;
  }
  if (shape === "circular_tube") {
    bMm = NaN;
    spacingMm = NaN;
  }
  if (shape !== "double_angle") spacingMm = NaN;
  const positive = (value) => Number.isFinite(value) && value > 0;
  let error = "";
  if (["equal_angle", "unequal_angle", "double_angle"].includes(shape)) {
    if (!positive(bMm) || !positive(dMm) || !positive(tMm)) error = languageText("角钢尺寸必须为正数。", "Angle dimensions must be positive.", "角鋼尺寸必須為正數。");
    else if (tMm >= Math.min(bMm, dMm)) error = languageText("角钢厚度必须小于两肢宽度。", "Angle thickness must be smaller than both leg widths.", "角鋼厚度必須小於兩肢寬度。");
    else if (shape === "double_angle" && (!Number.isFinite(spacingMm) || spacingMm < 0)) error = languageText("双角钢净距不能为负数。", "Double-angle clear spacing cannot be negative.", "雙角鋼淨距不能為負數。");
  } else if (!positive(dMm)) {
    error = languageText("外径必须为正数。", "Outer diameter must be positive.", "外徑必須為正數。");
  } else if (shape === "circular_tube" && (!positive(tMm) || 2 * tMm >= dMm)) {
    error = languageText("圆管厚度必须为正数且小于外半径。", "Tube thickness must be positive and smaller than the outer radius.", "圓管厚度必須為正數且小於外半徑。");
  }
  if (error) return {shape, bMm, dMm, tMm, spacingMm, error};

  const b = Number.isFinite(bMm) ? bMm / 1000 : 0;
  const d = Number.isFinite(dMm) ? dMm / 1000 : 0;
  const t = Number.isFinite(tMm) ? tMm / 1000 : 0;
  const spacing = Number.isFinite(spacingMm) ? spacingMm / 1000 : 0;
  let properties;
  let type;
  let profile;
  if (["equal_angle", "unequal_angle", "double_angle"].includes(shape)) {
    const single = angleSectionProperties(b, d, t);
    if (shape === "double_angle") {
      const centroidOffset = spacing / 2 + single.xbar;
      properties = {
        area: 2 * single.area,
        xbar: 0,
        ybar: single.ybar,
        i11: 2 * single.i11,
        i12: 0,
        i22: 2 * (single.i22 + single.area * centroidOffset * centroidOffset),
        j: 2 * single.j,
        perimeter: 2 * single.perimeter
      };
      type = "DoubleAngle";
      profile = "Abaqus GeneralizedProfile";
    } else {
      properties = single;
      type = "Angle";
      profile = "Abaqus LProfile";
    }
  } else if (shape === "solid_circle") {
    const radius = d / 2;
    const area = Math.PI * radius * radius;
    const inertia = Math.PI * Math.pow(radius, 4) / 4;
    properties = {area, xbar: radius, ybar: radius, i11: inertia, i12: 0, i22: inertia, j: 2 * inertia, perimeter: 2 * Math.PI * radius};
    type = "Circle";
    profile = "Abaqus CircularProfile";
  } else {
    const outerRadius = d / 2;
    const innerRadius = outerRadius - t;
    const area = Math.PI * (outerRadius * outerRadius - innerRadius * innerRadius);
    const inertia = Math.PI * (Math.pow(outerRadius, 4) - Math.pow(innerRadius, 4)) / 4;
    properties = {area, xbar: outerRadius, ybar: outerRadius, i11: inertia, i12: 0, i22: inertia, j: 2 * inertia, perimeter: 2 * Math.PI * (outerRadius + innerRadius)};
    type = "Pipe";
    profile = "Abaqus PipeProfile";
  }
  properties.r1 = Math.sqrt(properties.i11 / properties.area);
  properties.r2 = Math.sqrt(properties.i22 / properties.area);
  return {shape, type, profile, b, d, t, spacing, bMm, dMm, tMm, spacingMm, ...properties, gamma_o: 0, gamma_w: 0, error: ""};
}

function sectionDimensionLabel(value) {
  return Number(value).toLocaleString(undefined, {maximumFractionDigits: 3, useGrouping: false});
}

function defaultParameterizedSectionName(data) {
  if (data.shape === "equal_angle") return `L${sectionDimensionLabel(data.bMm)}X${sectionDimensionLabel(data.tMm)}`;
  if (data.shape === "unequal_angle") return `L${sectionDimensionLabel(data.bMm)}X${sectionDimensionLabel(data.dMm)}X${sectionDimensionLabel(data.tMm)}`;
  if (data.shape === "solid_circle") return `R${sectionDimensionLabel(data.dMm)}`;
  if (data.shape === "circular_tube") return `P${sectionDimensionLabel(data.dMm)}X${sectionDimensionLabel(data.tMm)}`;
  return `2L${sectionDimensionLabel(data.bMm)}X${sectionDimensionLabel(data.dMm)}X${sectionDimensionLabel(data.tMm)}-G${sectionDimensionLabel(data.spacingMm)}`;
}

function sectionScientific(value, unit) {
  return Number.isFinite(value) ? `${value.toExponential(4)} ${unit}` : "—";
}

function anglePreviewPolygon(data, mirrored = false, offset = 0) {
  const scale = Math.min(150 / Math.max(data.bMm, data.dMm), 3.2);
  const bw = data.bMm * scale;
  const dh = data.dMm * scale;
  const tw = Math.max(data.tMm * scale, 4);
  const baseY = 210;
  const heelX = mirrored ? 280 - offset : 280 + offset;
  const points = mirrored
    ? [[heelX, baseY], [heelX - bw, baseY], [heelX - bw, baseY - tw], [heelX - tw, baseY - tw], [heelX - tw, baseY - dh], [heelX, baseY - dh]]
    : [[heelX, baseY], [heelX + bw, baseY], [heelX + bw, baseY - tw], [heelX + tw, baseY - tw], [heelX + tw, baseY - dh], [heelX, baseY - dh]];
  return points.map((point) => point.join(",")).join(" ");
}

function parameterizedSectionPreviewSvg(data) {
  const axes = '<line class="section-preview-axis" x1="34" y1="130" x2="526" y2="130"/><line class="section-preview-axis" x1="280" y1="24" x2="280" y2="236"/>';
  if (data.error) return `${axes}<text class="section-preview-label" x="280" y="136" text-anchor="middle">${escapeHtml(data.error)}</text>`;
  let shape = "";
  if (["equal_angle", "unequal_angle"].includes(data.shape)) {
    const shift = data.bMm * Math.min(150 / Math.max(data.bMm, data.dMm), 3.2) / 2;
    shape = `<polygon class="section-preview-shape" points="${anglePreviewPolygon(data, false, -shift)}"/>`;
  } else if (data.shape === "double_angle") {
    const scale = Math.min(150 / Math.max(data.bMm, data.dMm), 3.2);
    const offset = Math.max(data.spacingMm * scale / 2, 5);
    shape = `<polygon class="section-preview-shape" points="${anglePreviewPolygon(data, true, offset)}"/><polygon class="section-preview-shape" points="${anglePreviewPolygon(data, false, offset)}"/>`;
  } else {
    const outerRadius = 82;
    if (data.shape === "solid_circle") {
      shape = `<circle class="section-preview-shape" cx="280" cy="130" r="${outerRadius}"/>`;
    } else {
      const innerRadius = Math.max(outerRadius * (1 - 2 * data.tMm / data.dMm), 1);
      shape = `<circle class="section-preview-shape" cx="280" cy="130" r="${outerRadius}"/><circle cx="280" cy="130" r="${innerRadius}" fill="var(--panel-plain)" stroke="var(--accent)" stroke-width="3"/>`;
    }
  }
  return `${axes}${shape}<circle class="section-preview-centroid" cx="280" cy="130" r="5"/><text class="section-preview-label" x="292" y="122">C</text>`;
}

function applySectionPreviewViewport() {
  const svg = $("sectionTopologyPreview");
  if (!svg) return;
  const baseWidth = 560;
  const baseHeight = 260;
  sectionPreviewViewport.scale = Math.max(0.6, Math.min(4, sectionPreviewViewport.scale));
  sectionPreviewViewport.panX = Math.max(-baseWidth * 0.75, Math.min(baseWidth * 0.75, sectionPreviewViewport.panX));
  sectionPreviewViewport.panY = Math.max(-baseHeight * 0.75, Math.min(baseHeight * 0.75, sectionPreviewViewport.panY));
  const width = baseWidth / sectionPreviewViewport.scale;
  const height = baseHeight / sectionPreviewViewport.scale;
  const x = (baseWidth - width) / 2 + sectionPreviewViewport.panX;
  const y = (baseHeight - height) / 2 + sectionPreviewViewport.panY;
  svg.setAttribute("viewBox", `${x} ${y} ${width} ${height}`);
  if ($("sectionPreviewZoomValue")) $("sectionPreviewZoomValue").textContent = `${Math.round(sectionPreviewViewport.scale * 100)}%`;
}

function zoomSectionPreview(factor) {
  sectionPreviewViewport.targetScale = Math.max(0.6, Math.min(4, sectionPreviewViewport.targetScale * factor));
  if (sectionPreviewViewport.zoomFrame !== null) return;
  sectionPreviewViewport.zoomTime = performance.now();
  const animateZoom = () => {
    const now = performance.now();
    const dt = Math.max(0, (now - sectionPreviewViewport.zoomTime) / 1000);
    sectionPreviewViewport.zoomTime = now;
    const current = sectionPreviewViewport.scale, target = sectionPreviewViewport.targetScale;
    sectionPreviewViewport.scale = current * Math.exp(Math.log(target / current) * (1 - Math.exp(-dt / 0.09)));
    if (Math.abs(Math.log(target / sectionPreviewViewport.scale)) < 1e-4) sectionPreviewViewport.scale = target;
    applySectionPreviewViewport();
    sectionPreviewViewport.zoomFrame = sectionPreviewViewport.scale === target ? null : requestAnimationFrame(animateZoom);
  };
  sectionPreviewViewport.zoomFrame = requestAnimationFrame(animateZoom);
}

function resetSectionPreviewViewport() {
  if (sectionPreviewViewport.zoomFrame !== null) cancelAnimationFrame(sectionPreviewViewport.zoomFrame);
  sectionPreviewViewport.zoomFrame = null;
  sectionPreviewViewport.scale = 1;
  sectionPreviewViewport.targetScale = 1;
  sectionPreviewViewport.panX = 0;
  sectionPreviewViewport.panY = 0;
  applySectionPreviewViewport();
}

function bindSectionPreviewInteraction() {
  const svg = $("sectionTopologyPreview");
  if (!svg) return;
  svg.onwheel = (event) => {
    event.preventDefault();
    const delta = normalizedZoomWheelDelta(event, svg);
    if (delta) zoomSectionPreview(Math.exp(-delta * 0.00135));
  };
  svg.onpointerdown = (event) => {
    if (event.button !== 0) return;
    if (sectionPreviewViewport.zoomFrame !== null) cancelAnimationFrame(sectionPreviewViewport.zoomFrame);
    sectionPreviewViewport.zoomFrame = null;
    sectionPreviewViewport.targetScale = sectionPreviewViewport.scale;
    sectionPreviewViewport.dragging = true;
    sectionPreviewViewport.startX = event.clientX;
    sectionPreviewViewport.startY = event.clientY;
    sectionPreviewViewport.startPanX = sectionPreviewViewport.panX;
    sectionPreviewViewport.startPanY = sectionPreviewViewport.panY;
    svg.classList.add("dragging");
    try { svg.setPointerCapture?.(event.pointerId); } catch (_) { /* Synthetic pointer events have no active capture target. */ }
  };
  svg.onpointermove = (event) => {
    if (!sectionPreviewViewport.dragging) return;
    const rect = svg.getBoundingClientRect();
    const viewWidth = 560 / sectionPreviewViewport.scale;
    const viewHeight = 260 / sectionPreviewViewport.scale;
    sectionPreviewViewport.panX = sectionPreviewViewport.startPanX - (event.clientX - sectionPreviewViewport.startX) * viewWidth / Math.max(rect.width, 1);
    sectionPreviewViewport.panY = sectionPreviewViewport.startPanY - (event.clientY - sectionPreviewViewport.startY) * viewHeight / Math.max(rect.height, 1);
    applySectionPreviewViewport();
  };
  const endDrag = (event) => {
    sectionPreviewViewport.dragging = false;
    svg.classList.remove("dragging");
    try {
      if (event?.pointerId != null && svg.hasPointerCapture?.(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    } catch (_) { /* Pointer capture may already be released by the browser. */ }
  };
  svg.onpointerup = endDrag;
  svg.onpointercancel = endDrag;
  svg.ondblclick = resetSectionPreviewViewport;
  $("sectionPreviewZoomOut").onclick = () => zoomSectionPreview(1 / 1.2);
  $("sectionPreviewZoomIn").onclick = () => zoomSectionPreview(1.2);
  $("sectionPreviewReset").onclick = resetSectionPreviewViewport;
  applySectionPreviewViewport();
}

function syncParameterizedSectionMaterialOptions() {
  const select = $("sectionParamMaterial");
  if (!select || !$("materialLibraryRows")) return;
  const previous = select.value;
  const names = collectLibraryTable("materials").map((row) => String(row.name || "").trim()).filter(Boolean);
  select.innerHTML = names.map((name) => `<option value="${escapeAttr(name)}">${escapeHtml(name)}</option>`).join("");
  if (names.includes(previous)) select.value = previous;
  else if (names.includes("Q420")) select.value = "Q420";
  else if (names.length) select.value = names[0];
}

function updateParameterizedSectionPreview() {
  if (!$("sectionTopologyPreview")) return;
  const data = parameterizedSectionProperties();
  const shape = data.shape;
  $("sectionParamBField").style.display = ["equal_angle", "unequal_angle", "double_angle"].includes(shape) ? "grid" : "none";
  $("sectionParamDField").style.display = shape === "equal_angle" ? "none" : "grid";
  $("sectionParamTField").style.display = shape === "solid_circle" ? "none" : "grid";
  $("sectionParamSpacingField").style.display = shape === "double_angle" ? "grid" : "none";
  $("sectionTopologyPreview").innerHTML = parameterizedSectionPreviewSvg(data);
  applySectionPreviewViewport();
  $("sectionAbaqusProfile").textContent = data.error ? languageText("尺寸待校核", "Check Dimensions", "尺寸待校核") : data.profile;
  $("sectionPreviewDimensions").textContent = data.error ? "" : defaultParameterizedSectionName(data);
  $("sectionDerivedArea").textContent = sectionScientific(data.area, "m²");
  $("sectionDerivedI11").textContent = sectionScientific(data.i11, "m⁴");
  $("sectionDerivedI22").textContent = sectionScientific(data.i22, "m⁴");
  $("sectionDerivedJ").textContent = sectionScientific(data.j, "m⁴");
  $("sectionDerivedRadii").textContent = data.error ? "—" : `${sectionScientific(data.r1, "m")} / ${sectionScientific(data.r2, "m")}`;
  const material = collectLibraryTable("materials").find((row) => String(row.name) === $("sectionParamMaterial")?.value);
  const density = Number(material?.density);
  $("sectionDerivedMass").textContent = !data.error && Number.isFinite(density) ? sectionScientific(data.area * density, "kg/m") : "—";
  const status = $("sectionParamStatus");
  status.textContent = data.error || languageText("尺寸有效，可加入截面库。", "Dimensions are valid and ready to add.", "尺寸有效，可加入截面庫。");
  status.className = `section-param-status ${data.error ? "invalid" : "valid"}`;
  $("addParameterizedSection").disabled = !!data.error || !$("sectionParamMaterial")?.value;
}

function addParameterizedSection() {
  const data = parameterizedSectionProperties();
  if (data.error) {
    updateParameterizedSectionPreview();
    return;
  }
  const name = $("sectionParamName")?.value.trim() || defaultParameterizedSectionName(data);
  appendLibraryRow("sections", {
    sec_id: nextSectionId(),
    name,
    type: data.type,
    mat_name: $("sectionParamMaterial").value,
    role: "tower",
    b: data.b || "",
    d: data.d || "",
    t: data.t || "",
    area: data.area,
    spacing: data.spacing || "",
    i11: data.i11,
    i12: data.i12,
    i22: data.i22,
    j: data.j,
    gamma_o: data.gamma_o,
    gamma_w: data.gamma_w,
    perimeter: data.perimeter,
    r1: data.r1,
    r2: data.r2
  });
  $("sectionParamName").value = "";
  setLibraryDirty(true, [`截面 ${name} 已加入，保存数据库后生效。`, `Section ${name} was added; save the database to apply it.`, `截面 ${name} 已加入，儲存資料庫後生效。`]);
  $("sectionParamStatus").textContent = languageText(`已生成截面 ${name}。`, `Generated section ${name}.`, `已產生截面 ${name}。`);
  $("sectionParamStatus").className = "section-param-status valid";
}

function bindParameterizedSectionHandlers() {
  if (!$("parametricSectionBuilder")) return;
  ["sectionShapeType", "sectionParamB", "sectionParamD", "sectionParamT", "sectionParamSpacing", "sectionParamMaterial"].forEach((id) => {
    const node = $(id);
    node.oninput = updateParameterizedSectionPreview;
    node.onchange = updateParameterizedSectionPreview;
  });
  $("addParameterizedSection").onclick = addParameterizedSection;
  bindSectionPreviewInteraction();
  syncParameterizedSectionMaterialOptions();
  updateParameterizedSectionPreview();
}

function appendLibraryExample(kind) {
  const [tableId, variant] = kind.split(":");
  const examples = {
    "sections:tower": {sec_id: nextSectionId(), name: "L200X16", type: "Angle", mat_name: "Q420", role: "tower", b: 0.2, d: 0.2, t: 0.016, area: ""},
    "sections:wire": {sec_id: nextSectionId(), name: "ACSR500_65", type: "Cable", mat_name: "ACSR_EQ", role: "wire", b: "", d: "", t: "", area: 0.00056},
    "sections:insulator": {sec_id: nextSectionId(), name: "INS_LONG_EQ", type: "Cable", mat_name: "INSULATOR_EQ", role: "insulator", b: "", d: "", t: "", area: 0.012},
    "materials:steel": {name: "Q460", density: 7850, elastic_modulus: 206000000000, nu: 0.3, nonlinear_model: "elastic", yield_le_16_mpa: "", yield_16_40_mpa: "", tangent_ratio: "", reference_plastic_strain: "", parameter_source: ""},
    "materials:wire": {name: "ACSR500_EQ", density: 3300, elastic_modulus: 70000000000, nu: 0.3},
    "memberTypes:body": {code: "8", scope: "tower_body", family: "塔身", name: "塔身类型8", description: "新增塔身拓扑示例；需同步实现 build_tower_body_parametric 中的几何分支。"},
    "memberTypes:head": {code: "7", scope: "head_plan_rib", family: "顶面/底面肋杆", name: "平面类型7", description: "新增塔头肋杆示例；需同步实现 build_tower_head_parametric 中的布置分支。"},
    "memberTypes:diaphragm": {code: "5", scope: "diaphragm", family: "横隔", name: "type5", description: "新增横隔类型示例；需同步实现 build_tower_diaphragm_parametric 中的几何分支。"}
  };
  if (!examples[kind]) return;
  appendLibraryRow(tableId, examples[kind]);
  setLibraryDirty(true);
}

function rawValueFromInput(input) {
  if (input.dataset.canonicalValue != null) return input.dataset.canonicalValue;
  if (input.dataset.notApplicable === "1") return input.dataset.originalValue ?? "";
  return input.value ?? "";
}

function valueFromInput(input) {
  const raw = String(rawValueFromInput(input)).trim();
  if (raw === "") return "";
  if (input.dataset.type === "number") {
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(translateText(`数值格式错误：${raw}`));
    return n;
  }
  return raw;
}

function collectTable(tableId) {
  const rows = [];
  const body = $(tableId);
  if (!body) return rows;
  body.querySelectorAll("tr").forEach((tr) => {
    const item = {};
    tr.querySelectorAll("[data-field]").forEach((input) => {
      item[input.dataset.field] = valueFromInput(input);
    });
    if (Object.values(item).some((value) => value !== "")) rows.push(item);
  });
  if (tableId === "towerBodyRows") return normalizeTowerBodyRows(rows);
  if (tableId === "towerWidthProfileRows") return normalizeTowerWidthProfileRows(rows);
  if (tableId === "towerDiaphragmRows") return normalizeTowerDiaphragmRows(rows);
  return rows;
}

function collectModelDetails() {
  return Object.fromEntries(Object.keys(TABLES).map((id) => [id, collectTable(id)]));
}

function collectLibraryTable(tableId) {
  const spec = LIBRARY_TABLES[tableId];
  const rows = [];
  $(spec.body).querySelectorAll("tr").forEach((tr) => {
    const item = {};
    tr.querySelectorAll("[data-field]").forEach((input) => {
      item[input.dataset.field] = valueFromInput(input);
    });
    if (Object.values(item).some((value) => value !== "")) rows.push(item);
  });
  return rows;
}

function collectLibrary() {
  syncTopologyMetadata();
  const confirmedTopologies = (libraryData.component_topologies || []).filter((row) => !row._draft).map((row) => {
    syncTopologyDerivedCoordinates(row);
    const copy = JSON.parse(JSON.stringify(row));
    delete copy._draft;
    return copy;
  });
  return {
    sections: collectLibraryTable("sections"),
    materials: collectLibraryTable("materials"),
    member_types: collectLibraryTable("memberTypes"),
    component_topologies: confirmedTopologies
  };
}

const TOPOLOGY_SCOPES = ["tower_body", "diaphragm", "head_side_rib", "head_plan_rib"];
const TOPOLOGY_ANCHORS = ["BL", "BR", "TL", "TR"];

function topologyScopeLabel(scope) {
  const labels = {
    tower_body: ["塔身节段", "Tower-Body Segment", "塔身節段"],
    diaphragm: ["横隔", "Diaphragm", "橫隔"],
    head_side_rib: ["塔头侧面肋杆", "Tower-Head Side Rib", "塔頭側面肋桿"],
    head_plan_rib: ["塔头顶面/底面肋杆", "Tower-Head Top/Bottom Rib", "塔頭頂面/底面肋桿"]
  }[scope];
  return labels ? languageText(labels[0], labels[1], labels[2]) : scope;
}

function topologyCanonicalScopeLabel(scope) {
  return {
    tower_body: "塔身节段",
    diaphragm: "横隔",
    head_side_rib: "塔头侧面肋杆",
    head_plan_rib: "塔头顶面/底面肋杆"
  }[scope] || scope;
}

function topologyDisplayName(topology) {
  if (!topology) return "";
  return generatedTopologyNameDisplay(topology.scope, topology.code, topology.name) || String(topology.name || "");
}

function topologyDisplayDescription(topology) {
  if (!topology) return "";
  const raw = String(topology.description || "").trim();
  if (!raw || currentLanguage === "zh-CN") return raw;
  if (raw === "WebUI参数化拓扑类型。") {
    return languageText(raw, "WebUI parametric topology type.", "WebUI 參數化拓撲類型。");
  }
  const template = raw.match(/^以.+?\s+([^\s]+)\s+-\s+(.+)为模板创建。$/);
  if (!template) return raw;
  const sourceCode = template[1];
  const sourceName = memberTypeDisplayName(topology.scope, sourceCode, template[2]);
  return languageText(
    raw,
    `Created from ${topologyScopeLabel(topology.scope)} ${sourceCode} - ${sourceName}.`,
    `依${topologyScopeLabel(topology.scope)} ${sourceCode} - ${sourceName}範本建立。`
  );
}

function topologyRoleLabel(role) {
  return {
    main: languageText("主材", "Main Member", "主材"),
    diag: languageText("斜材", "Diagonal Member", "斜材"),
    sec: languageText("辅材", "Secondary Member", "輔材")
  }[role] || role;
}

function topologyFrame(scope) {
  if (scope === "tower_body") {
    return {BL: {x: 150, y: 345}, BR: {x: 570, y: 345}, TL: {x: 225, y: 95}, TR: {x: 495, y: 95}};
  }
  if (scope === "head_side_rib") {
    return {BL: {x: 150, y: 345}, BR: {x: 570, y: 345}, TL: {x: 215, y: 95}, TR: {x: 505, y: 95}};
  }
  return {BL: {x: 160, y: 345}, BR: {x: 560, y: 345}, TL: {x: 160, y: 95}, TR: {x: 560, y: 95}};
}

function topologyUvPoint(topology, uValue, vValue) {
  const frame = topologyFrame(topology.scope);
  const u = Math.max(0, Math.min(1, Number(uValue) || 0));
  const v = Math.max(0, Math.min(1, Number(vValue) || 0));
  const bottom = {
    x: frame.BL.x + u * (frame.BR.x - frame.BL.x),
    y: frame.BL.y + u * (frame.BR.y - frame.BL.y)
  };
  const top = {
    x: frame.TL.x + u * (frame.TR.x - frame.TL.x),
    y: frame.TL.y + u * (frame.TR.y - frame.TL.y)
  };
  return {x: bottom.x + v * (top.x - bottom.x), y: bottom.y + v * (top.y - bottom.y)};
}

function topologyLineIntersection(a, b, c, d) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const cdx = d.x - c.x;
  const cdy = d.y - c.y;
  const denominator = abx * cdy - aby * cdx;
  if (Math.abs(denominator) < 1e-10) return null;
  const t = ((c.x - a.x) * cdy - (c.y - a.y) * cdx) / denominator;
  return {x: a.x + t * abx, y: a.y + t * aby};
}

function topologyPositionMode(node) {
  if (node?.kind === "anchor") return "anchor";
  return String(node?.position_mode || "uv").toLowerCase();
}

function topologyNodePoint(topology, node, cache = new Map(), visiting = new Set()) {
  const frame = topologyFrame(topology.scope, topology);
  if (node.kind === "anchor" && frame[node.anchor]) return frame[node.anchor];
  const nodeId = String(node.id);
  if (cache.has(nodeId)) return cache.get(nodeId);
  const fallback = topologyUvPoint(topology, node.u, node.v);
  if (visiting.has(nodeId)) return fallback;
  visiting.add(nodeId);
  const findPoint = (id) => {
    const reference = (topology.nodes || []).find((item) => String(item.id) === String(id));
    return reference ? topologyNodePoint(topology, reference, cache, visiting) : null;
  };
  const mode = topologyPositionMode(node);
  let point = fallback;
  if (mode === "member_fraction") {
    const start = findPoint(node.ref_ni);
    const end = findPoint(node.ref_nj);
    const numerator = Number(node.fraction_num);
    const denominator = Number(node.fraction_den);
    if (start && end && Number.isFinite(numerator) && Number.isFinite(denominator) && denominator !== 0) {
      const t = numerator / denominator;
      point = {x: start.x + t * (end.x - start.x), y: start.y + t * (end.y - start.y)};
    }
  } else if (mode === "line_intersection") {
    const a = findPoint(node.line_a1);
    const b = findPoint(node.line_a2);
    const c = findPoint(node.line_b1);
    const d = findPoint(node.line_b2);
    point = a && b && c && d ? (topologyLineIntersection(a, b, c, d) || fallback) : fallback;
  }
  visiting.delete(nodeId);
  cache.set(nodeId, point);
  return point;
}

function syncTopologyDerivedCoordinates(topology) {
  if (!topology) return;
  const cache = new Map();
  const updates = [];
  (topology.nodes || []).forEach((node) => {
    if (node.kind !== "uv" || topologyPositionMode(node) === "uv") return;
    const point = topologyNodePoint(topology, node, cache, new Set());
    updates.push([node, topologyPointUv(topology, point.x, point.y)]);
  });
  updates.forEach(([node, uv]) => {
    node.u = uv.u;
    node.v = uv.v;
  });
}

function clearTopologyNodeConstraint(node) {
  if (!node || node.kind !== "uv") return;
  node.position_mode = "uv";
  node.ref_ni = "";
  node.ref_nj = "";
  node.fraction_num = "";
  node.fraction_den = "";
  node.line_a1 = "";
  node.line_a2 = "";
  node.line_b1 = "";
  node.line_b2 = "";
}

function topologyFractionPosition(ni, nj, numerator, denominator) {
  return {
    position_mode: "member_fraction",
    ref_ni: String(ni),
    ref_nj: String(nj),
    fraction_num: Number(numerator),
    fraction_den: Number(denominator),
    line_a1: "", line_a2: "", line_b1: "", line_b2: ""
  };
}

function topologyIntersectionPosition(a1, a2, b1, b2) {
  return {
    position_mode: "line_intersection",
    ref_ni: "", ref_nj: "", fraction_num: "", fraction_den: "",
    line_a1: String(a1), line_a2: String(a2), line_b1: String(b1), line_b2: String(b2)
  };
}

function topologyPointUv(topology, x, y) {
  const frame = topologyFrame(topology.scope, topology);
  const v = Math.max(0, Math.min(1, (frame.BL.y - y) / Math.max(frame.BL.y - frame.TL.y, 1)));
  const xLeft = frame.BL.x + v * (frame.TL.x - frame.BL.x);
  const xRight = frame.BR.x + v * (frame.TR.x - frame.BR.x);
  const u = Math.max(0, Math.min(1, (x - xLeft) / Math.max(xRight - xLeft, 1)));
  return {u: Math.round(u * 1000000) / 1000000, v: Math.round(v * 1000000) / 1000000};
}

function topologyRoleColor(role) {
  return role === "main" ? "#1f2937" : role === "sec" ? "#c46a10" : "#0877b9";
}

function topologyDimensionMarkup(topology, frame, standalone = false) {
  const color = standalone ? "#475569" : "currentColor";
  const labels = topology.scope === "tower_body"
    ? {bottom: towerGuideSubscript("B", "i−1"), top: towerGuideSubscript("B", "i"), vertical: towerGuideSubscript("H", "i")}
    : topology.scope === "diaphragm"
      ? {bottom: towerGuideSubscript("B", "d"), top: towerGuideSubscript("B", "d"), vertical: towerGuideSubscript("B", "d")}
      : topology.scope === "head_side_rib"
        ? {bottom: towerGuideSubscript("L", "p"), top: towerGuideSubscript("L", "p"), vertical: towerGuideSubscript("h", "p")}
        : topology.scope === "head_plan_rib"
          ? {bottom: towerGuideSubscript("L", "p"), top: towerGuideSubscript("L", "p"), vertical: towerGuideSubscript("b", "p")}
          : {bottom: towerGuideSubscript("L", "i"), top: towerGuideSubscript("L", "i"), vertical: `${towerGuideSubscript("h", "r")} ${topology.frame_orientation === "ground_wire_support" ? "↓" : "↑"}`};
  const bottomY = 392;
  const topY = 34;
  const leftX = 72;
  const middle = (a, b) => (a + b) / 2;
  return `<defs><marker id="topologyDimensionArrow" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z" fill="${color}"/></marker></defs>
    <g class="topology-dimensions" fill="${color}" stroke="${color}">
      <line class="topology-dimension-guide" x1="${frame.BL.x}" y1="${frame.BL.y + 5}" x2="${frame.BL.x}" y2="${bottomY}"/><line class="topology-dimension-guide" x1="${frame.BR.x}" y1="${frame.BR.y + 5}" x2="${frame.BR.x}" y2="${bottomY}"/>
      <line x1="${frame.BL.x}" y1="${bottomY}" x2="${frame.BR.x}" y2="${bottomY}" marker-start="url(#topologyDimensionArrow)" marker-end="url(#topologyDimensionArrow)"/>
      <text x="${middle(frame.BL.x, frame.BR.x)}" y="${bottomY - 6}" text-anchor="middle">${labels.bottom}</text>
      <line class="topology-dimension-guide" x1="${frame.TL.x}" y1="${topY}" x2="${frame.TL.x}" y2="${frame.TL.y - 5}"/><line class="topology-dimension-guide" x1="${frame.TR.x}" y1="${topY}" x2="${frame.TR.x}" y2="${frame.TR.y - 5}"/>
      <line x1="${frame.TL.x}" y1="${topY}" x2="${frame.TR.x}" y2="${topY}" marker-start="url(#topologyDimensionArrow)" marker-end="url(#topologyDimensionArrow)"/>
      <text x="${middle(frame.TL.x, frame.TR.x)}" y="${topY - 8}" text-anchor="middle">${labels.top}</text>
      <line class="topology-dimension-guide" x1="${leftX}" y1="${frame.BL.y}" x2="${frame.BL.x - 5}" y2="${frame.BL.y}"/><line class="topology-dimension-guide" x1="${leftX}" y1="${frame.TL.y}" x2="${frame.TL.x - 5}" y2="${frame.TL.y}"/>
      <line x1="${leftX}" y1="${frame.BL.y}" x2="${leftX}" y2="${frame.TL.y}" marker-start="url(#topologyDimensionArrow)" marker-end="url(#topologyDimensionArrow)"/>
      <text x="${leftX - 8}" y="${middle(frame.BL.y, frame.TL.y)}" text-anchor="middle" transform="rotate(-90 ${leftX - 8} ${middle(frame.BL.y, frame.TL.y)})">${labels.vertical}</text>
    </g>`;
}



function topologySvgMarkup(topology, standalone = false) {
  if (!topology) return "";
  syncTopologyDerivedCoordinates(topology);
  const frame = topologyFrame(topology.scope, topology);
  const pointCache = new Map();
  const points = Object.fromEntries((topology.nodes || []).map((node) => [String(node.id), topologyNodePoint(topology, node, pointCache, new Set())]));
  const polygon = [frame.BL, frame.BR, frame.TR, frame.TL].map((point) => `${point.x},${point.y}`).join(" ");
  const members = (topology.members || []).map((member, index) => {
    const p1 = points[String(member.ni)];
    const p2 = points[String(member.nj)];
    if (!p1 || !p2) return "";
    const width = member.role === "main" ? 4 : member.role === "sec" ? 2.5 : 3;
    const selectedClass = index === topologySelectedMember && !standalone ? " selected" : "";
    const hitLine = standalone ? "" : `<line class="topology-member-hit" data-topology-member="${index}" x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}"/>`;
    return `${hitLine}<line class="topology-member role-${escapeAttr(member.role)}${selectedClass}" data-topology-member="${index}" x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${topologyRoleColor(member.role)}" stroke-width="${width}"/>`;
  }).join("");
  const nodes = (topology.nodes || []).map((node) => {
    const point = points[String(node.id)];
    const anchorClass = node.kind === "anchor" ? " anchor" : "";
    const selectedClass = String(node.id) === topologySelectedNode && !standalone ? " selected" : "";
    const fill = standalone ? "#dc2626" : node.kind === "anchor" ? "#0f766e" : "currentColor";
    const visibleRadius = standalone ? 3.5 : 5;
    const hitTarget = standalone ? "" : `<circle class="topology-node-hit" data-topology-node="${escapeAttr(node.id)}" cx="${point.x}" cy="${point.y}" r="12"/>`;
    const isTop = point.y < 125;
    const isRight = point.x > 535;
    const labelX = isRight ? point.x - 9 : point.x + 9;
    const labelY = isTop ? point.y + 19 : point.y - 9;
    const anchor = isRight ? "end" : "start";
    return `<g>${hitTarget}<circle class="topology-node${anchorClass}${selectedClass}" data-topology-node="${escapeAttr(node.id)}" cx="${point.x}" cy="${point.y}" r="${visibleRadius}" fill="${fill}"/><text class="topology-node-label" x="${labelX}" y="${labelY}" text-anchor="${anchor}" fill="${standalone ? "#0f172a" : "currentColor"}">${escapeHtml(node.id)}${node.kind === "anchor" ? ` ${node.anchor}` : ""}</text></g>`;
  }).join("");
  const legend = `<g font-size="12" fill="${standalone ? "#334155" : "currentColor"}"><text x="380" y="430">${escapeHtml(languageText("主材", "Main", "主材"))}</text><line x1="430" y1="426" x2="464" y2="426" stroke="#1f2937" stroke-width="4"/><text x="482" y="430">${escapeHtml(languageText("斜材", "Diagonal", "斜材"))}</text><line x1="546" y1="426" x2="580" y2="426" stroke="#0877b9" stroke-width="3"/><text x="598" y="430">${escapeHtml(languageText("辅材", "Secondary", "輔材"))}</text><line x1="660" y1="426" x2="694" y2="426" stroke="#c46a10" stroke-width="2.5"/></g>`;
  return `${standalone ? '<rect width="720" height="440" fill="#ffffff"/>' : ""}<polygon class="topology-frame" points="${polygon}" fill="none" stroke="#6b9baa" stroke-width="2" stroke-dasharray="7 5"/>${members}${nodes}${topologyDimensionMarkup(topology, frame, standalone)}${legend}`;
}

function topologyDataUrl(topology) {
  const title = escapeHtml(`${topologyScopeLabel(topology.scope)} ${topology.code} - ${topology.name}`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="440" viewBox="0 0 720 440"><title>${title}</title>${topologySvgMarkup(topology, true)}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function activeTopology() {
  const rows = libraryData.component_topologies || [];
  return currentTopologyIndex >= 0 && currentTopologyIndex < rows.length ? rows[currentTopologyIndex] : null;
}

function topologySnapshot(topology) {
  return topology ? JSON.stringify(topology) : "";
}

function ensureTopologyHistory(topology) {
  if (!topology) return;
  if (!topologyUndoStacks.has(topology)) topologyUndoStacks.set(topology, []);
  if (!topologyHistorySnapshots.has(topology)) topologyHistorySnapshots.set(topology, topologySnapshot(topology));
  if (!topologyHistoryGroups.has(topology)) topologyHistoryGroups.set(topology, "");
}

function renderTopologyUndoState(topology = activeTopology()) {
  const button = $("undoTopologyEdit");
  if (!button) return;
  const count = topology ? (topologyUndoStacks.get(topology)?.length || 0) : 0;
  button.disabled = !topology || count === 0;
  button.title = count
    ? languageText(`可撤回${count}步`, `${count} undo step${count === 1 ? "" : "s"} available`, `可復原${count}步`)
    : languageText("没有可撤回的编辑。", "No edit is available to undo.", "沒有可復原的編輯。");
}

function commitTopologyHistory(topology, group = "") {
  if (!topology) return;
  ensureTopologyHistory(topology);
  const previous = topologyHistorySnapshots.get(topology);
  const current = topologySnapshot(topology);
  if (previous === current) {
    renderTopologyUndoState(topology);
    return;
  }
  const stack = topologyUndoStacks.get(topology);
  const previousGroup = topologyHistoryGroups.get(topology) || "";
  if (!group || previousGroup !== group) {
    stack.push(previous);
    if (stack.length > 50) stack.shift();
  }
  topologyHistorySnapshots.set(topology, current);
  topologyHistoryGroups.set(topology, group);
  renderTopologyUndoState(topology);
}

function resetTopologyHistory(topology) {
  if (!topology) return;
  topologyUndoStacks.set(topology, []);
  topologyHistorySnapshots.set(topology, topologySnapshot(topology));
  topologyHistoryGroups.set(topology, "");
  renderTopologyUndoState(topology);
}

function undoTopologyEdit() {
  const topology = activeTopology();
  const stack = topology ? topologyUndoStacks.get(topology) : null;
  if (!topology || !stack?.length) {
    renderTopologyUndoState(topology);
    return;
  }
  const restored = JSON.parse(stack.pop());
  Object.keys(topology).forEach((key) => delete topology[key]);
  Object.assign(topology, restored);
  syncTopologyDerivedCoordinates(topology);
  topologyHistorySnapshots.set(topology, topologySnapshot(topology));
  topologyHistoryGroups.set(topology, "");
  topologySelectedNode = "";
  topologySelectedMember = -1;
  topologyReferenceMember = "";
  topologyTool = "select";
  setLibraryDirty(true, ["已撤回当前拓扑的最近一次编辑。", "The most recent edit to the current topology was undone.", "已復原目前拓撲最近一次編輯。"]);
  renderTopologyEditor();
  setTopologyFractionStatus(languageText("已撤回当前拓扑的最近一次编辑。", "The most recent edit to the current topology was undone.", "已復原目前拓撲最近一次編輯。"), "valid");
}

function nextTopologyCode(scope) {
  const values = [
    ...(libraryData.member_types || []).filter((row) => row.scope === scope).map((row) => Number(row.code)),
    ...(libraryData.component_topologies || []).filter((row) => row.scope === scope).map((row) => Number(row.code))
  ].filter((value) => Number.isInteger(value) && value > 0);
  return String((values.length ? Math.max(...values) : 0) + 1);
}

function defaultTopology(scope = "tower_body") {
  const code = nextTopologyCode(scope);
  const nodes = [
    {id: "1", kind: "anchor", anchor: "BL", u: "", v: ""},
    {id: "2", kind: "anchor", anchor: "BR", u: "", v: ""},
    {id: "3", kind: "anchor", anchor: "TL", u: "", v: ""},
    {id: "4", kind: "anchor", anchor: "TR", u: "", v: ""},
    {id: "5", kind: "uv", anchor: "", u: 0.5, v: 0.5, ...topologyIntersectionPosition("1", "4", "2", "3")}
  ];
  let members;
  if (scope === "tower_body") {
    members = [
      {ni: "1", nj: "3", role: "main"}, {ni: "2", nj: "4", role: "main"},
      {ni: "1", nj: "5", role: "diag"}, {ni: "5", nj: "4", role: "diag"},
      {ni: "2", nj: "5", role: "diag"}, {ni: "5", nj: "3", role: "diag"}
    ];
  } else if (scope === "diaphragm") {
    members = [
      {ni: "1", nj: "2", role: "diag"}, {ni: "1", nj: "3", role: "diag"},
      {ni: "3", nj: "4", role: "diag"}, {ni: "2", nj: "4", role: "diag"},
      {ni: "1", nj: "5", role: "sec"}, {ni: "5", nj: "4", role: "sec"},
      {ni: "2", nj: "5", role: "sec"}, {ni: "5", nj: "3", role: "sec"}
    ];
  } else {
    members = [
      {ni: "1", nj: "5", role: "diag"}, {ni: "5", nj: "4", role: "diag"},
      {ni: "2", nj: "5", role: "diag"}, {ni: "5", nj: "3", role: "diag"}
    ];
  }
  return {code, scope, name: `${topologyCanonicalScopeLabel(scope)}自定义类型${code}`, description: "WebUI参数化拓扑类型。", version: 1, nodes, members};
}

function topologyMembersFromText(role, text) {
  return String(text || "").trim().split(/\s+/).filter(Boolean).map((pair) => {
    const [ni, nj] = pair.split("-");
    return {ni, nj, role};
  });
}

function topologyTemplateFromParts(scope, coordinates = {}, rolePairs = {}, positions = {}) {
  const nodes = [
    {id: "1", kind: "anchor", anchor: "BL", u: "", v: ""},
    {id: "2", kind: "anchor", anchor: "BR", u: "", v: ""},
    {id: "3", kind: "anchor", anchor: "TL", u: "", v: ""},
    {id: "4", kind: "anchor", anchor: "TR", u: "", v: ""}
  ];
  Object.entries(coordinates).sort((a, b) => Number(a[0]) - Number(b[0])).forEach(([id, uv]) => {
    const position = positions[id] || {
      position_mode: "uv", ref_ni: "", ref_nj: "", fraction_num: "", fraction_den: "",
      line_a1: "", line_a2: "", line_b1: "", line_b2: ""
    };
    nodes.push({id: String(id), kind: "uv", anchor: "", u: uv[0], v: uv[1], ...position});
  });
  const members = [
    ...topologyMembersFromText("main", rolePairs.main),
    ...topologyMembersFromText("diag", rolePairs.diag),
    ...topologyMembersFromText("sec", rolePairs.sec)
  ];
  return {scope, nodes, members};
}

function towerBodyBuiltinTemplate(code) {
  const type = Number(code);
  if (type === 1001) {
    return topologyTemplateFromParts("tower_body", {
      5: [.5, 1], 6: [0, .5], 7: [.25, .5], 8: [.75, .5], 9: [1, .5],
      10: [0, .25], 11: [.125, .25], 12: [.875, .25], 13: [1, .25],
      14: [0, .75], 15: [.125, .75], 16: [.875, .75], 17: [1, .75]
    }, {
      main: "1-10 10-6 6-14 14-3 4-17 17-9 9-13 13-2",
      diag: "1-11 11-7 7-5 5-8 8-12 12-2",
      sec: "10-11 6-11 6-7 6-15 14-15 3-15 15-7 12-13 12-9 8-9 8-16 16-4 16-9 16-17"
    }, {
      5: topologyFractionPosition("3", "4", 1, 2),
      6: topologyFractionPosition("1", "3", 1, 2),
      7: topologyFractionPosition("1", "5", 1, 2),
      8: topologyFractionPosition("2", "5", 1, 2),
      9: topologyFractionPosition("2", "4", 1, 2),
      10: topologyFractionPosition("1", "6", 1, 2),
      11: topologyFractionPosition("1", "7", 1, 2),
      12: topologyFractionPosition("2", "8", 1, 2),
      13: topologyFractionPosition("2", "9", 1, 2),
      14: topologyFractionPosition("6", "3", 1, 2),
      15: topologyFractionPosition("7", "3", 1, 2),
      16: topologyFractionPosition("8", "4", 1, 2),
      17: topologyFractionPosition("9", "4", 1, 2)
    });
  }
  if (type === 1002) {
    const coordinates = {5: [.5, 1]};
    const positions = {5: topologyFractionPosition("3", "4", 1, 2)};
    [1, 2, 3, 4, 5].forEach((k, index) => {
      const t = k / 6;
      const leftOuter = [6, 10, 14, 18, 22][index];
      const leftInner = [7, 11, 15, 19, 23][index];
      const rightInner = [8, 12, 16, 20, 24][index];
      const rightOuter = [9, 13, 17, 21, 25][index];
      coordinates[leftOuter] = [0, t];
      coordinates[leftInner] = [.5 * t, t];
      coordinates[rightInner] = [1 - .5 * t, t];
      coordinates[rightOuter] = [1, t];
      positions[leftOuter] = topologyFractionPosition("1", "3", k, 6);
      positions[leftInner] = topologyFractionPosition("1", "5", k, 6);
      positions[rightInner] = topologyFractionPosition("2", "5", k, 6);
      positions[rightOuter] = topologyFractionPosition("2", "4", k, 6);
    });
    return topologyTemplateFromParts("tower_body", coordinates, {
      main: "1-6 6-10 10-14 14-18 18-22 22-3 4-25 25-21 21-17 17-13 13-9 9-2",
      diag: "1-7 7-11 11-15 15-19 19-23 23-5 5-24 24-20 20-16 16-12 12-8 8-2",
      sec: "6-7 10-11 14-15 18-19 22-23 10-7 14-11 18-15 22-19 3-23 8-9 12-13 16-17 20-21 24-25 13-8 17-12 21-16 25-20 4-24"
    }, positions);
  }
  const templates = {
    1: [{5: [.5, 0], 6: [0, .5], 7: [.25, .5], 8: [.75, .5], 9: [1, .5]}, {main: "1-6 6-3 4-9 9-2", diag: "3-7 7-5 5-8 8-4", sec: "1-7 6-7 8-2 8-9"}, {
      5: topologyFractionPosition("1", "2", 1, 2), 6: topologyFractionPosition("1", "3", 1, 2),
      7: topologyFractionPosition("5", "3", 1, 2), 8: topologyFractionPosition("5", "4", 1, 2), 9: topologyFractionPosition("2", "4", 1, 2)
    }],
    2: [{5: [.5, .5], 6: [.25, .25], 7: [.75, .25], 8: [.25, .75], 9: [.75, .75], 10: [0, 1 / 3], 11: [0, 2 / 3], 12: [1, 1 / 3], 13: [1, 2 / 3]}, {main: "1-10 10-11 11-3 4-13 13-12 12-2", diag: "1-6 6-5 5-9 9-4 3-8 8-5 5-7 7-2", sec: "10-6 11-6 6-8 11-8 7-12 7-13 9-7 9-13"}, {
      5: topologyIntersectionPosition("1", "4", "2", "3"),
      6: topologyFractionPosition("1", "5", 1, 2), 7: topologyFractionPosition("5", "2", 1, 2),
      8: topologyFractionPosition("3", "5", 1, 2), 9: topologyFractionPosition("5", "4", 1, 2),
      10: topologyFractionPosition("1", "3", 1, 3), 11: topologyFractionPosition("1", "3", 2, 3),
      12: topologyFractionPosition("2", "4", 1, 3), 13: topologyFractionPosition("2", "4", 2, 3)
    }],
    3: [{5: [.5, .5]}, {main: "1-3 4-2", diag: "1-5 5-4 3-5 5-2"}, {5: topologyIntersectionPosition("1", "4", "2", "3")}],
    4: [{5: [.5, 1], 6: [.25, .5], 7: [.75, .5]}, {main: "1-3 4-2", diag: "1-6 6-5 5-7 7-2", sec: "3-6 7-4"}, {
      5: topologyFractionPosition("3", "4", 1, 2), 6: topologyFractionPosition("1", "5", 1, 2), 7: topologyFractionPosition("5", "2", 1, 2)
    }],
    5: [{5: [.5, .5], 6: [.25, .25], 7: [.75, .25], 8: [.25, .75], 9: [.75, .75], 10: [0, .5], 11: [1, .5]}, {main: "1-10 10-3 4-11 11-2", diag: "1-6 6-5 5-9 9-4 3-8 8-5 5-7 7-2", sec: "10-6 6-8 10-8 7-11 9-7 9-11"}, {
      5: topologyIntersectionPosition("1", "4", "2", "3"), 6: topologyFractionPosition("1", "5", 1, 2),
      7: topologyFractionPosition("5", "2", 1, 2), 8: topologyFractionPosition("3", "5", 1, 2),
      9: topologyFractionPosition("5", "4", 1, 2), 10: topologyFractionPosition("1", "3", 1, 2), 11: topologyFractionPosition("2", "4", 1, 2)
    }],
    6: [{5: [.5, .5], 6: [.25, .25], 7: [.75, .25], 8: [.25, .75], 9: [.75, .75], 10: [0, .5], 11: [1, .5], 12: [.5, 0]}, {main: "1-10 10-3 4-11 11-2", diag: "1-6 6-5 5-9 9-4 3-8 8-5 5-7 7-2", sec: "10-6 6-8 10-8 7-11 9-7 9-11 12-5"}, {
      5: topologyIntersectionPosition("1", "4", "2", "3"), 6: topologyFractionPosition("1", "5", 1, 2),
      7: topologyFractionPosition("5", "2", 1, 2), 8: topologyFractionPosition("3", "5", 1, 2),
      9: topologyFractionPosition("5", "4", 1, 2), 10: topologyFractionPosition("1", "3", 1, 2),
      11: topologyFractionPosition("2", "4", 1, 2), 12: topologyFractionPosition("1", "2", 1, 2)
    }],
    7: [{5: [.5, 1], 6: [.25, .5], 7: [.75, .5]}, {main: "1-3 4-2", diag: "1-6 6-5 5-7 7-2"}, {
      5: topologyFractionPosition("3", "4", 1, 2), 6: topologyFractionPosition("1", "5", 1, 2), 7: topologyFractionPosition("5", "2", 1, 2)
    }]
  };
  return templates[type] ? topologyTemplateFromParts("tower_body", templates[type][0], templates[type][1], templates[type][2]) : null;
}

function diaphragmBuiltinTemplate(code) {
  const edgeMidpoints = {5: [.5, 0], 6: [0, .5], 7: [1, .5], 8: [.5, 1]};
  const edgePositions = {
    5: topologyFractionPosition("1", "2", 1, 2), 6: topologyFractionPosition("1", "3", 1, 2),
    7: topologyFractionPosition("2", "4", 1, 2), 8: topologyFractionPosition("3", "4", 1, 2)
  };
  const type = Number(code);
  if (type === 1) {
    return topologyTemplateFromParts("diaphragm", {...edgeMidpoints, 9: [.25, .25], 10: [.75, .25], 11: [.25, .75], 12: [.75, .75]}, {
      diag: "1-6 6-3 1-5 5-2 3-8 8-4 2-7 7-4",
      sec: "1-9 3-11 12-4 10-2 6-9 9-5 6-11 11-8 5-10 10-7 8-12 12-7 9-10 9-11 10-12 11-12"
    }, {...edgePositions,
      9: topologyFractionPosition("5", "6", 1, 2), 10: topologyFractionPosition("5", "7", 1, 2),
      11: topologyFractionPosition("6", "8", 1, 2), 12: topologyFractionPosition("7", "8", 1, 2)
    });
  }
  if (type === 2) {
    return topologyTemplateFromParts("diaphragm", {...edgeMidpoints, 9: [.5, .5]}, {
      diag: "1-6 6-3 1-5 5-2 3-8 8-4 2-7 7-4",
      sec: "6-5 6-8 5-7 8-7 6-9 9-7 5-9 9-8"
    }, {...edgePositions, 9: topologyFractionPosition("6", "7", 1, 2)});
  }
  if (type === 3) {
    return topologyTemplateFromParts("diaphragm", {
      5: [.25, 0], 6: [.5, 0], 7: [.75, 0], 8: [0, .25], 9: [0, .5], 10: [0, .75],
      11: [.25, 1], 12: [.5, 1], 13: [.75, 1], 14: [1, .25], 15: [1, .5], 16: [1, .75],
      17: [1 / 6, 1 / 6], 18: [1 / 3, 1 / 12], 19: [2 / 3, 1 / 12], 20: [5 / 6, 1 / 6],
      21: [11 / 12, 1 / 3], 22: [11 / 12, 2 / 3], 23: [5 / 6, 5 / 6], 24: [2 / 3, 11 / 12],
      25: [1 / 3, 11 / 12], 26: [1 / 6, 5 / 6], 27: [1 / 12, 2 / 3], 28: [1 / 12, 1 / 3]
    }, {
      diag: "1-5 5-6 6-7 7-2 1-8 8-9 9-10 10-3 3-11 11-12 12-13 13-4 2-14 14-15 15-16 16-4",
      sec: "8-17 17-18 18-6 6-19 19-20 20-14 7-20 20-21 21-15 15-22 22-23 23-13 16-23 23-24 24-12 12-25 25-26 26-10 11-26 26-27 27-9 9-28 28-17 17-5 1-17 5-18 18-19 7-19 2-20 14-21 21-22 16-22 4-23 13-24 24-25 11-25 3-26 10-27 27-28 8-28"
    }, {
      5: topologyFractionPosition("1", "2", 1, 4), 6: topologyFractionPosition("1", "2", 2, 4), 7: topologyFractionPosition("1", "2", 3, 4),
      8: topologyFractionPosition("1", "3", 1, 4), 9: topologyFractionPosition("1", "3", 2, 4), 10: topologyFractionPosition("1", "3", 3, 4),
      11: topologyFractionPosition("3", "4", 1, 4), 12: topologyFractionPosition("3", "4", 2, 4), 13: topologyFractionPosition("3", "4", 3, 4),
      14: topologyFractionPosition("2", "4", 1, 4), 15: topologyFractionPosition("2", "4", 2, 4), 16: topologyFractionPosition("2", "4", 3, 4),
      17: topologyFractionPosition("8", "6", 1, 3), 18: topologyFractionPosition("8", "6", 2, 3),
      19: topologyFractionPosition("6", "14", 1, 3), 20: topologyFractionPosition("6", "14", 2, 3),
      21: topologyFractionPosition("7", "15", 2, 3), 22: topologyFractionPosition("15", "13", 1, 3),
      23: topologyFractionPosition("15", "13", 2, 3), 24: topologyFractionPosition("16", "12", 2, 3),
      25: topologyFractionPosition("12", "10", 1, 3), 26: topologyFractionPosition("12", "10", 2, 3),
      27: topologyFractionPosition("11", "9", 2, 3), 28: topologyFractionPosition("9", "5", 1, 3)
    });
  }
  if (type === 4) {
    return topologyTemplateFromParts("diaphragm", {...edgeMidpoints, 9: [.5, .5]}, {
      diag: "1-5 5-2 1-6 6-3 3-8 8-4 2-7 7-4",
      sec: "1-9 9-4 2-9 9-3"
    }, {...edgePositions, 9: topologyFractionPosition("1", "4", 1, 2)});
  }
  return null;
}

function headRibBuiltinTemplate(scope, code) {
  const type = Number(code);
  if (scope === "head_side_rib") {
    const templates = {
      0: [{}, {}, {}],
      1: [{5: [.5, 0], 6: [.5, .5]}, {diag: "1-6 6-4 2-4", sec: "5-6 6-2"}, {
        5: topologyFractionPosition("1", "2", 1, 2), 6: topologyFractionPosition("1", "4", 1, 2)
      }],
      2: [{}, {diag: "1-4 2-4"}, {}],
      3: [{5: [.5, .5]}, {diag: "3-5 5-2 1-5 5-4"}, {5: topologyIntersectionPosition("3", "2", "1", "4")}]
    };
    return templates[type] ? topologyTemplateFromParts(scope, templates[type][0], templates[type][1], templates[type][2]) : null;
  }
  if (scope === "head_plan_rib") {
    const templates = {
      0: [{}, {}, {}],
      1: [{5: [.5, .5], 6: [.5, 0], 7: [.25, .25], 8: [.75, .25], 9: [.25, .75], 10: [.75, .75], 11: [.5, 1]}, {diag: "1-7 7-5 5-10 10-4 3-9 9-5 5-8 8-2", sec: "7-6 7-8 6-8 9-11 9-10 11-10"}, {
        5: topologyIntersectionPosition("1", "4", "2", "3"), 6: topologyFractionPosition("1", "2", 1, 2),
        7: topologyFractionPosition("1", "5", 1, 2), 8: topologyFractionPosition("5", "2", 1, 2),
        9: topologyFractionPosition("5", "3", 1, 2), 10: topologyFractionPosition("5", "4", 1, 2),
        11: topologyFractionPosition("3", "4", 1, 2)
      }],
      2: [{5: [1, .5]}, {main: "2-5 5-4", diag: "1-5 3-5"}, {5: topologyFractionPosition("2", "4", 1, 2)}],
      3: [{5: [.5, .5]}, {diag: "3-5 5-2 1-5 5-4"}, {5: topologyIntersectionPosition("1", "4", "2", "3")}],
      4: [{5: [.5, .5], 6: [1, .5]}, {main: "2-6 6-4", diag: "1-5 5-4 3-5 5-2 2-4"}, {
        5: topologyIntersectionPosition("1", "4", "2", "3"), 6: topologyFractionPosition("2", "4", 1, 2)
      }],
      5: [{5: [1, .5]}, {main: "2-5 5-4"}, {5: topologyFractionPosition("2", "4", 1, 2)}],
      6: [{}, {diag: "1-4 2-4"}, {}]
    };
    return templates[type] ? topologyTemplateFromParts(scope, templates[type][0], templates[type][1], templates[type][2]) : null;
  }
  return null;
}

function builtinTopologyTemplate(scope, code) {
  if (scope === "tower_body") return towerBodyBuiltinTemplate(code);
  if (scope === "tower_head") return towerHeadBuiltinTemplate(code);
  if (scope === "diaphragm") return diaphragmBuiltinTemplate(code);
  return headRibBuiltinTemplate(scope, code);
}

function renderTopologyTemplateSelect() {
  const select = $("topologyTemplateSelect");
  if (!select) return;
  const previous = select.value;
  const rows = (libraryData.member_types || []).filter((row) => TOPOLOGY_SCOPES.includes(row.scope));
  select.innerHTML = rows.length ? rows.map((row) => {
    const displayName = memberTypeDisplayName(row.scope, row.code, row.name);
    return `<option value="${escapeAttr(`${row.scope}|${row.code}`)}">${escapeHtml(topologyScopeLabel(row.scope))} ${escapeHtml(row.code)} - ${escapeHtml(displayName)}</option>`;
  }).join("") : `<option value="">${escapeHtml(languageText("无可用构件模板", "No component template available", "無可用構件範本"))}</option>`;
  if ([...select.options].some((option) => option.value === previous)) select.value = previous;
}

function createTopologyFromExistingTemplate() {
  const key = $("topologyTemplateSelect")?.value || "";
  const split = key.indexOf("|");
  if (split < 0) return;
  const scope = key.slice(0, split);
  const sourceCode = key.slice(split + 1);
  const sourceRow = (libraryData.member_types || []).find((row) => row.scope === scope && String(row.code) === sourceCode);
  const savedTopology = (libraryData.component_topologies || []).find((row) => !row._draft && row.scope === scope && String(row.code) === sourceCode);
  const template = savedTopology ? JSON.parse(JSON.stringify(savedTopology)) : builtinTopologyTemplate(scope, sourceCode);
  if (!template || !sourceRow) return;
  const code = nextTopologyCode(scope);
  template.code = code;
  template.scope = scope;
  template.name = `基于${sourceRow.name}的自定义类型${code}`;
  template.description = `以${topologyCanonicalScopeLabel(scope)} ${sourceCode} - ${sourceRow.name}为模板创建。`;
  template.version = 1;
  template._draft = true;
  libraryData.component_topologies.push(template);
  currentTopologyIndex = libraryData.component_topologies.length - 1;
  topologySelectedNode = "";
  topologySelectedMember = -1;
  topologyReferenceMember = "";
  topologyTool = "select";
  setLibraryDirty(true, [
    "拓扑草稿尚未确认加入构件库",
    "The topology draft has not been confirmed in the component library.",
    "拓撲草稿尚未確認加入構件庫"
  ]);
  renderTopologyEditor();
}

function syncConfirmedTopologyMemberTypes() {
  const builtin = (libraryData.member_types || []).filter((row) => row.source !== "custom_topology");
  const custom = (libraryData.component_topologies || []).filter((row) => !row._draft).map((topology) => ({
    code: topology.code,
    scope: topology.scope,
    family: topologyCanonicalScopeLabel(topology.scope),
    name: topology.name,
    description: topology.description || "WebUI参数化拓扑类型。",
    source: "custom_topology"
  }));
  libraryData.member_types = [...builtin, ...custom];
}

function confirmTopologyToLibrary() {
  syncTopologyMetadata();
  const topology = activeTopology();
  if (!topology || validateTopologyDefinition(topology).length) {
    renderTopologyValidation(topology, true);
    return;
  }
  delete topology._draft;
  resetTopologyHistory(topology);
  syncConfirmedTopologyMemberTypes();
  setLibraryDirty(true, [
    "拓扑已加入构件库，数据库尚未保存",
    "The topology has been added to the component library but not saved to the database.",
    "拓撲已加入構件庫，資料庫尚未儲存"
  ]);
  renderLibraryTable("memberTypes");
  renderTopologyTemplateSelect();
  renderTopologyEditor();
}

function syncTopologyMetadata() {
  const topology = activeTopology();
  if (!topology) return;
  topology.scope = $("topologyScope")?.value || topology.scope;
  topology.code = $("topologyCode")?.value.trim() || topology.code;
  const nameInput = $("topologyName");
  const descriptionInput = $("topologyDescription");
  if (nameInput) {
    const value = nameInput.value.trim();
    const unchangedDisplay = value === String(nameInput.dataset.displayValue || "").trim();
    topology.name = unchangedDisplay ? (nameInput.dataset.canonicalValue || topology.name) : (value || topology.name);
  }
  if (descriptionInput) {
    const value = descriptionInput.value.trim();
    const unchangedDisplay = value === String(descriptionInput.dataset.displayValue || "").trim();
    topology.description = unchangedDisplay ? (descriptionInput.dataset.canonicalValue || "") : value;
  }
  topology.version = Math.max(Number(topology.version) || 1, 1);
}

function validateTopologyDefinition(topology) {
  const errors = [];
  if (!topology) return [languageText("未选择拓扑类型。", "No topology type is selected.", "未選擇拓撲類型。")];
  if (!TOPOLOGY_SCOPES.includes(topology.scope)) errors.push(languageText("构件范围无效。", "The component scope is invalid.", "構件範圍無效。"));
  if (!/^[1-9][0-9]*$/.test(String(topology.code || ""))) errors.push(languageText("类型代码必须为正整数。", "The type code must be a positive integer.", "類型代碼必須為正整數。"));
  if (!String(topology.name || "").trim()) errors.push(languageText("类型名称不能为空。", "The type name cannot be empty.", "類型名稱不能為空。"));
  const duplicateType = (libraryData.component_topologies || []).some((row, index) => index !== currentTopologyIndex && row.scope === topology.scope && String(row.code) === String(topology.code));
  if (duplicateType) errors.push(languageText("同一构件范围内的类型代码必须唯一。", "The type code must be unique within the component scope.", "同一構件範圍內的類型代碼必須唯一。"));
  const reservedType = (libraryData.member_types || []).some((row) => row.scope === topology.scope && String(row.code) === String(topology.code) && row.source !== "custom_topology");
  if (reservedType) errors.push(languageText("类型代码与内置构件类型冲突。", "The type code conflicts with a built-in component type.", "類型代碼與內建構件類型衝突。"));

  const ids = new Set();
  const anchors = new Set();
  (topology.nodes || []).forEach((node) => {
    const id = String(node.id || "").trim();
    if (!id || ids.has(id)) errors.push(languageText("节点ID必须非空且唯一。", "Node IDs must be nonempty and unique.", "節點ID必須非空且唯一。"));
    ids.add(id);
    if (node.kind === "anchor") anchors.add(node.anchor);
    if (node.kind === "uv") {
      const u = Number(node.u);
      const v = Number(node.v);
      if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) errors.push(languageText(`节点${id}的u、v必须在0～1范围内。`, `Node ${id}: u and v must be within [0, 1].`, `節點${id}的u、v必須在0～1範圍內。`));
    }
  });
  TOPOLOGY_ANCHORS.forEach((anchor) => {
    if (!anchors.has(anchor)) errors.push(languageText(`缺少${anchor}边界关键点。`, `Boundary anchor ${anchor} is missing.`, `缺少${anchor}邊界關鍵點。`));
  });

  const dependencyMap = new Map();
  (topology.nodes || []).filter((node) => node.kind === "uv").forEach((node) => {
    const id = String(node.id || "");
    const mode = topologyPositionMode(node);
    let references = [];
    if (mode === "member_fraction") {
      const ni = String(node.ref_ni || "");
      const nj = String(node.ref_nj || "");
      const numerator = Number(node.fraction_num);
      const denominator = Number(node.fraction_den);
      references = [ni, nj];
      if (!ids.has(ni) || !ids.has(nj) || ni === nj) errors.push(languageText(`节点${id}的参考杆件无效。`, `Node ${id} has an invalid reference member.`, `節點${id}的參考桿件無效。`));
      if (ni === id || nj === id) errors.push(languageText(`节点${id}不能引用包含自身的杆件。`, `Node ${id} cannot reference a member containing itself.`, `節點${id}不能引用包含自身的桿件。`));
      if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || numerator <= 0 || denominator <= 1 || numerator >= denominator) {
        errors.push(languageText(`节点${id}的分点必须满足0＜分子＜分母，且均为整数。`, `Node ${id}: the fraction must satisfy 0 < numerator < denominator, with integer values.`, `節點${id}的分點必須滿足0＜分子＜分母，且均為整數。`));
      }
    } else if (mode === "line_intersection") {
      references = [node.line_a1, node.line_a2, node.line_b1, node.line_b2].map((value) => String(value || ""));
      if (references.some((value) => !ids.has(value)) || references[0] === references[1] || references[2] === references[3]) {
        errors.push(languageText(`节点${id}的交点参考线无效。`, `Node ${id} has invalid intersection reference lines.`, `節點${id}的交點參考線無效。`));
      }
      if (references.includes(id)) errors.push(languageText(`节点${id}的交点参考线不能包含自身。`, `Node ${id} cannot be included in its own intersection reference lines.`, `節點${id}的交點參考線不能包含自身。`));
    } else if (mode !== "uv") {
      errors.push(languageText(`节点${id}的定位方式无效。`, `Node ${id} has an invalid positioning method.`, `節點${id}的定位方式無效。`));
    }
    dependencyMap.set(id, references.filter(Boolean));
  });
  const dependencyState = new Map();
  const hasDependencyCycle = (id) => {
    const state = dependencyState.get(id) || 0;
    if (state === 1) return true;
    if (state === 2) return false;
    dependencyState.set(id, 1);
    const cyclic = (dependencyMap.get(id) || []).some((reference) => dependencyMap.has(reference) && hasDependencyCycle(reference));
    dependencyState.set(id, 2);
    return cyclic;
  };
  if ([...dependencyMap.keys()].some((id) => hasDependencyCycle(id))) errors.push(languageText("节点定位约束存在循环引用。", "Node-position constraints contain a cyclic reference.", "節點定位約束存在循環引用。"));

  const adjacency = Object.fromEntries([...ids].map((id) => [id, new Set()]));
  const pairs = new Set();
  (topology.members || []).forEach((member) => {
    const ni = String(member.ni || "");
    const nj = String(member.nj || "");
    const key = [ni, nj].sort().join("|");
    if (!ids.has(ni) || !ids.has(nj)) errors.push(languageText(`杆件${ni}-${nj}引用了不存在的节点。`, `Member ${ni}-${nj} references a nonexistent node.`, `桿件${ni}-${nj}引用了不存在的節點。`));
    if (ni === nj) errors.push(languageText(`杆件${ni}-${nj}不能自连接。`, `Member ${ni}-${nj} cannot connect a node to itself.`, `桿件${ni}-${nj}不能自連接。`));
    if (pairs.has(key)) errors.push(languageText(`杆件${ni}-${nj}重复。`, `Member ${ni}-${nj} is duplicated.`, `桿件${ni}-${nj}重複。`));
    pairs.add(key);
    const allowedRoles = topology.scope === "diaphragm" ? ["diag", "sec"] : ["main", "diag", "sec"];
    if (!allowedRoles.includes(member.role)) errors.push(languageText(`杆件${ni}-${nj}的角色无效。`, `Member ${ni}-${nj} has an invalid role.`, `桿件${ni}-${nj}的角色無效。`));
    if (adjacency[ni] && adjacency[nj]) {
      adjacency[ni].add(nj);
      adjacency[nj].add(ni);
    }
  });
  if (!(topology.members || []).length && ["tower_body", "diaphragm"].includes(topology.scope)) errors.push(languageText("至少需要一根杆件。", "At least one member is required.", "至少需要一根桿件。"));
  const internalIds = new Set((topology.nodes || []).filter((node) => node.kind === "uv").map((node) => String(node.id)));
  const isolated = Object.entries(adjacency).filter(([id, linked]) => internalIds.has(id) && linked.size === 0).map(([id]) => id);
  if (isolated.length) errors.push(languageText(`存在孤立节点：${isolated.join("、")}。`, `Isolated nodes: ${isolated.join(", ")}.`, `存在孤立節點：${isolated.join("、")}。`));
  const usedIds = new Set(Object.entries(adjacency).filter(([, linked]) => linked.size > 0).map(([id]) => id));
  if (usedIds.size && ["tower_body", "diaphragm"].includes(topology.scope)) {
    const visited = new Set();
    const pending = [[...usedIds][0]];
    while (pending.length) {
      const id = pending.pop();
      if (visited.has(id)) continue;
      visited.add(id);
      (adjacency[id] || []).forEach((linked) => pending.push(linked));
    }
    if (visited.size !== ids.size) errors.push(languageText("拓扑图不连通。", "The topology graph is disconnected.", "拓撲圖不連通。"));
  } else if (usedIds.size) {
    const anchorIds = new Set((topology.nodes || []).filter((node) => node.kind === "anchor").map((node) => String(node.id)));
    const remaining = new Set(usedIds);
    while (remaining.size) {
      const pending = [[...remaining][0]];
      const component = new Set();
      while (pending.length) {
        const id = pending.pop();
        if (component.has(id)) continue;
        component.add(id);
        (adjacency[id] || []).forEach((linked) => pending.push(linked));
      }
      if (![...component].some((id) => anchorIds.has(id))) errors.push(languageText("塔头肋杆的每个子图必须连接至少一个边界关键点。", "Each tower-head rib subgraph must connect to at least one boundary anchor.", "塔頭肋桿的每個子圖必須連接至少一個邊界關鍵點。"));
      component.forEach((id) => remaining.delete(id));
    }
  }
  return [...new Set(errors)];
}

function renderTopologySummary(topology) {
  const summary = $("topologySummary");
  if (!summary) return;
  if (!topology) {
    summary.textContent = languageText("尚未定义自定义拓扑。", "No custom topology has been defined.", "尚未定義自訂拓撲。");
    return;
  }
  const roleCounts = {main: 0, diag: 0, sec: 0};
  (topology.members || []).forEach((member) => { if (roleCounts[member.role] != null) roleCounts[member.role] += 1; });
  const positionCounts = {member_fraction: 0, line_intersection: 0};
  (topology.nodes || []).forEach((node) => { if (positionCounts[topologyPositionMode(node)] != null) positionCounts[topologyPositionMode(node)] += 1; });
  summary.textContent = languageText(
    `${topology._draft ? "草稿；" : "已加入构件库；"}${topologyScopeLabel(topology.scope)}；${topology.nodes.length}个节点（分点约束${positionCounts.member_fraction}、交点约束${positionCounts.line_intersection}）；${topology.members.length}根杆件（主材${roleCounts.main}、斜材${roleCounts.diag}、辅材${roleCounts.sec}）。`,
    `${topology._draft ? "Draft; " : "Added to component library; "}${topologyScopeLabel(topology.scope)}; ${topology.nodes.length} nodes (${positionCounts.member_fraction} member-fraction constraints, ${positionCounts.line_intersection} intersection constraints); ${topology.members.length} members (${roleCounts.main} main, ${roleCounts.diag} diagonal, ${roleCounts.sec} secondary).`,
    `${topology._draft ? "草稿；" : "已加入構件庫；"}${topologyScopeLabel(topology.scope)}；${topology.nodes.length}個節點（分點約束${positionCounts.member_fraction}、交點約束${positionCounts.line_intersection}）；${topology.members.length}根桿件（主材${roleCounts.main}、斜材${roleCounts.diag}、輔材${roleCounts.sec}）。`
  );
}

function renderTopologyValidation(topology, force = false) {
  const node = $("topologyValidation");
  if (!node) return;
  if (!topology) {
    node.className = "topology-validation";
    node.textContent = languageText("新建拓扑后显示校核结果。", "Validation results appear after a topology is created.", "新增拓撲後顯示校核結果。");
    if ($("confirmTopology")) $("confirmTopology").disabled = true;
    return;
  }
  const errors = validateTopologyDefinition(topology);
  node.className = `topology-validation ${errors.length ? "invalid" : "valid"}`;
  node.textContent = errors.length ? errors.join(" ") : languageText("拓扑校核通过。", "Topology validation passed.", "拓撲校核通過。");
  if ($("confirmTopology")) $("confirmTopology").disabled = errors.length > 0;
  if (force) node.scrollIntoView({block: "nearest"});
}

function renderTopologyCanvas(topology) {
  const svg = $("topologyCanvas");
  if (!svg) return;
  svg.innerHTML = topology ? topologySvgMarkup(topology) : "";
}

function topologyNodeOptions(topology, selected) {
  return (topology.nodes || []).map((node) => `<option value="${escapeAttr(node.id)}"${String(node.id) === String(selected) ? " selected" : ""}>${escapeHtml(node.id)}${node.kind === "anchor" ? ` ${node.anchor}` : ""}</option>`).join("");
}

function topologyNodePositionLabel(node) {
  const mode = topologyPositionMode(node);
  if (mode === "anchor") return languageText(`固定边界 ${escapeHtml(node.anchor)}`, `Fixed boundary ${escapeHtml(node.anchor)}`, `固定邊界 ${escapeHtml(node.anchor)}`);
  if (mode === "member_fraction") {
    return languageText(
      `${escapeHtml(node.ref_ni)}→${escapeHtml(node.ref_nj)} 的 ${escapeHtml(node.fraction_num)}/${escapeHtml(node.fraction_den)} 分点`,
      `${escapeHtml(node.fraction_num)}/${escapeHtml(node.fraction_den)} point on ${escapeHtml(node.ref_ni)}→${escapeHtml(node.ref_nj)}`,
      `${escapeHtml(node.ref_ni)}→${escapeHtml(node.ref_nj)} 的 ${escapeHtml(node.fraction_num)}/${escapeHtml(node.fraction_den)} 分點`
    );
  }
  if (mode === "line_intersection") {
    return languageText(
      `${escapeHtml(node.line_a1)}-${escapeHtml(node.line_a2)} 与 ${escapeHtml(node.line_b1)}-${escapeHtml(node.line_b2)} 交点`,
      `Intersection of ${escapeHtml(node.line_a1)}-${escapeHtml(node.line_a2)} and ${escapeHtml(node.line_b1)}-${escapeHtml(node.line_b2)}`,
      `${escapeHtml(node.line_a1)}-${escapeHtml(node.line_a2)} 與 ${escapeHtml(node.line_b1)}-${escapeHtml(node.line_b2)} 交點`
    );
  }
  return languageText("自由 u、v", "Free u/v", "自由 u、v");
}

function renameTopologyNode(oldId, newId) {
  const topology = activeTopology();
  const normalized = String(newId || "").trim();
  const node = topology?.nodes.find((item) => String(item.id) === String(oldId));
  if (!node || !normalized || topology.nodes.some((item) => item !== node && String(item.id) === normalized)) {
    renderTopologyNodeRows(topology);
    renderTopologyValidation(topology);
    return;
  }
  topology.members.forEach((member) => {
    if (String(member.ni) === String(oldId)) member.ni = normalized;
    if (String(member.nj) === String(oldId)) member.nj = normalized;
  });
  const referenceFields = ["ref_ni", "ref_nj", "line_a1", "line_a2", "line_b1", "line_b2"];
  topology.nodes.forEach((item) => referenceFields.forEach((field) => {
    if (String(item[field] || "") === String(oldId)) item[field] = normalized;
  }));
  node.id = normalized;
  if (topologySelectedNode === String(oldId)) topologySelectedNode = normalized;
  topologyMutation(true);
}

function renumberTopologyNodes() {
  const topology = activeTopology();
  if (!topology) return;
  const mapping = new Map(topology.nodes.map((node, index) => [String(node.id), String(index + 1)]));
  topology.members.forEach((member) => {
    member.ni = mapping.get(String(member.ni)) || String(member.ni);
    member.nj = mapping.get(String(member.nj)) || String(member.nj);
  });
  const referenceFields = ["ref_ni", "ref_nj", "line_a1", "line_a2", "line_b1", "line_b2"];
  topology.nodes.forEach((node) => referenceFields.forEach((field) => {
    if (node[field] !== "" && node[field] != null) node[field] = mapping.get(String(node[field])) || String(node[field]);
  }));
  topology.nodes.forEach((node, index) => { node.id = String(index + 1); });
  topologySelectedNode = mapping.get(topologySelectedNode) || "";
  topologyMutation(true);
}

function renderTopologyNodeRows(topology) {
  const body = $("topologyNodeRows");
  if (!body) return;
  syncTopologyDerivedCoordinates(topology);
  body.innerHTML = topology ? (topology.nodes || []).map((node) => {
    const fixed = node.kind === "anchor";
    const constrained = !fixed && topologyPositionMode(node) !== "uv";
    const selected = String(node.id) === topologySelectedNode ? ' class="selected-row"' : "";
    const unlock = constrained ? `<button type="button" class="secondary compact" data-unlock-topology-node="${escapeAttr(node.id)}">${escapeHtml(languageText("解除约束", "Release Constraint", "解除約束"))}</button>` : "";
    const ariaLabel = languageText(`节点${node.id}标号`, `Node ${node.id} ID`, `節點${node.id}編號`);
    return `<tr data-topology-node-row="${escapeAttr(node.id)}"${selected}><td><div class="topology-id-editor"><input data-topology-node-id="${escapeAttr(node.id)}" type="text" value="${escapeAttr(node.id)}" aria-label="${escapeAttr(ariaLabel)}"><button type="button" class="secondary compact" data-apply-topology-node-id="${escapeAttr(node.id)}">${escapeHtml(languageText("应用", "Apply", "套用"))}</button></div></td><td>${escapeHtml(fixed ? languageText("边界关键点", "Boundary Anchor", "邊界關鍵點") : languageText("内部节点", "Internal Node", "內部節點"))}</td><td>${topologyNodePositionLabel(node)}</td><td><input data-topology-node-u="${escapeAttr(node.id)}" type="number" min="0" max="1" step="0.01" value="${fixed ? "" : escapeAttr(node.u)}"${fixed || constrained ? " disabled" : ""}></td><td><input data-topology-node-v="${escapeAttr(node.id)}" type="number" min="0" max="1" step="0.01" value="${fixed ? "" : escapeAttr(node.v)}"${fixed || constrained ? " disabled" : ""}></td><td>${fixed ? escapeHtml(languageText("固定", "Fixed", "固定")) : `${unlock}<button type="button" class="secondary compact" data-delete-topology-node="${escapeAttr(node.id)}">${escapeHtml(languageText("删除", "Delete", "刪除"))}</button>`}</td></tr>`;
  }).join("") : "";
  body.querySelectorAll("[data-topology-node-id]").forEach((input) => {
    input.onchange = () => renameTopologyNode(input.dataset.topologyNodeId, input.value);
    input.onkeydown = (event) => {
      if (event.key === "Enter") renameTopologyNode(input.dataset.topologyNodeId, input.value);
    };
  });
  body.querySelectorAll("[data-apply-topology-node-id]").forEach((button) => {
    button.onclick = () => {
      const oldId = button.dataset.applyTopologyNodeId;
      const input = body.querySelector(`[data-topology-node-id="${CSS.escape(oldId)}"]`);
      renameTopologyNode(oldId, input?.value || "");
    };
  });
  body.querySelectorAll("[data-topology-node-u], [data-topology-node-v]").forEach((input) => {
    input.oninput = () => {
      const id = input.dataset.topologyNodeU || input.dataset.topologyNodeV;
      const item = topology.nodes.find((node) => String(node.id) === String(id));
      if (!item) return;
      const field = input.dataset.topologyNodeU ? "u" : "v";
      clearTopologyNodeConstraint(item);
      item[field] = Math.max(0, Math.min(1, Number(input.value)));
      commitTopologyHistory(topology, `node:${id}:${field}`);
      setLibraryDirty(true);
      renderTopologyCanvas(topology);
      renderTopologyFractionControls(topology);
      renderTopologyValidation(topology);
    };
  });
  body.querySelectorAll("[data-topology-node-row]").forEach((row) => {
    row.onclick = (event) => {
      if (event.target.closest("button, select, input")) return;
      topologySelectedNode = String(row.dataset.topologyNodeRow);
      topologySelectedMember = -1;
      topologyReferenceMember = "";
      renderTopologyCanvas(topology);
      renderTopologyNodeRows(topology);
      renderTopologyMemberRows(topology);
      renderTopologyFractionControls(topology);
    };
  });
  body.querySelectorAll("[data-unlock-topology-node]").forEach((button) => {
    button.onclick = () => {
      const item = topology.nodes.find((node) => String(node.id) === String(button.dataset.unlockTopologyNode));
      clearTopologyNodeConstraint(item);
      topologyMutation(true);
    };
  });
  body.querySelectorAll("[data-delete-topology-node]").forEach((button) => {
    button.onclick = () => deleteTopologyNode(button.dataset.deleteTopologyNode);
  });
}

function topologyRoleOptions(topology, selected) {
  const roles = topology.scope === "diaphragm" ? ["diag", "sec"] : ["main", "diag", "sec"];
  return roles.map((value) => `<option value="${value}"${value === selected ? " selected" : ""}>${escapeHtml(topologyRoleLabel(value))}</option>`).join("");
}

function renderTopologyMemberRows(topology) {
  const body = $("topologyMemberRows");
  if (!body) return;
  body.innerHTML = topology ? (topology.members || []).map((member, index) => `<tr data-topology-member-row="${index}"${index === topologySelectedMember ? ' class="selected-row"' : ""}><td><select data-topology-member-ni="${index}">${topologyNodeOptions(topology, member.ni)}</select></td><td><select data-topology-member-nj="${index}">${topologyNodeOptions(topology, member.nj)}</select></td><td><select data-topology-member-role="${index}">${topologyRoleOptions(topology, member.role)}</select></td><td><button type="button" class="secondary compact" data-delete-topology-member="${index}">${escapeHtml(languageText("删除", "Delete", "刪除"))}</button></td></tr>`).join("") : "";
  body.querySelectorAll("[data-topology-member-ni], [data-topology-member-nj], [data-topology-member-role]").forEach((select) => {
    select.onchange = () => {
      const index = Number(select.dataset.topologyMemberNi ?? select.dataset.topologyMemberNj ?? select.dataset.topologyMemberRole);
      const member = topology.members[index];
      if (!member) return;
      if (select.dataset.topologyMemberNi != null) member.ni = select.value;
      if (select.dataset.topologyMemberNj != null) member.nj = select.value;
      if (select.dataset.topologyMemberRole != null) member.role = select.value;
      topologySelectedMember = index;
      topologyReferenceMember = `member:${index}`;
      if ($("topologyMemberRole")) $("topologyMemberRole").value = member.role;
      topologyMutation(false);
    };
  });
  body.querySelectorAll("[data-topology-member-row]").forEach((row) => {
    row.onclick = (event) => {
      if (event.target.closest("button, select, input")) return;
      topologySelectedMember = Number(row.dataset.topologyMemberRow);
      topologyReferenceMember = `member:${topologySelectedMember}`;
      const member = topology.members[topologySelectedMember];
      if (member && $("topologyMemberRole")) $("topologyMemberRole").value = member.role;
      renderTopologyCanvas(topology);
      renderTopologyMemberRows(topology);
      renderTopologyNodeRows(topology);
      renderTopologyFractionControls(topology);
    };
  });
  body.querySelectorAll("[data-delete-topology-member]").forEach((button) => {
    button.onclick = () => deleteTopologyMember(Number(button.dataset.deleteTopologyMember));
  });
}

function topologyReferenceEndpoints(topology, value = topologyReferenceMember) {
  if (!topology || !value) return null;
  if (value.startsWith("member:")) {
    const index = Number(value.slice(7));
    const member = topology.members?.[index];
    return member ? {ni: String(member.ni), nj: String(member.nj), memberIndex: index} : null;
  }
  if (value === "saved") {
    const node = topology.nodes?.find((item) => String(item.id) === topologySelectedNode);
    if (topologyPositionMode(node) === "member_fraction") return {ni: String(node.ref_ni), nj: String(node.ref_nj), memberIndex: -1};
  }
  return null;
}

function setTopologyFractionStatus(message, state = "") {
  const status = $("topologyFractionStatus");
  if (!status) return;
  status.textContent = message;
  status.className = `topology-fraction-status${state ? ` ${state}` : ""}`;
}

function renderTopologyFractionControls(topology) {
  const select = $("topologyReferenceMember");
  if (!select) return;
  const options = (topology?.members || []).map((member, index) => ({
    value: `member:${index}`,
    label: `${member.ni}→${member.nj} (${topologyRoleLabel(member.role)})`
  }));
  const selectedNode = topology?.nodes?.find((node) => String(node.id) === topologySelectedNode);
  if (topologyPositionMode(selectedNode) === "member_fraction") {
    const exactActive = options.find((option) => {
      const endpoints = topologyReferenceEndpoints(topology, option.value);
      return endpoints?.ni === String(selectedNode.ref_ni) && endpoints?.nj === String(selectedNode.ref_nj);
    });
    if (!exactActive) options.push({
      value: "saved",
      label: languageText(
        `${selectedNode.ref_ni}→${selectedNode.ref_nj}（节点${selectedNode.id}原参考杆件）`,
        `${selectedNode.ref_ni}→${selectedNode.ref_nj} (original reference for node ${selectedNode.id})`,
        `${selectedNode.ref_ni}→${selectedNode.ref_nj}（節點${selectedNode.id}原參考桿件）`
      )
    });
  }
  select.innerHTML = options.length ? options.map((option) => `<option value="${escapeAttr(option.value)}">${escapeHtml(option.label)}</option>`).join("") : `<option value="">${escapeHtml(languageText("无可用杆件", "No member available", "無可用桿件"))}</option>`;
  const preferred = topologySelectedMember >= 0 ? `member:${topologySelectedMember}` : topologyReferenceMember;
  if (options.some((option) => option.value === preferred)) topologyReferenceMember = preferred;
  else if (topologyPositionMode(selectedNode) === "member_fraction") {
    const active = options.find((option) => {
      const endpoints = topologyReferenceEndpoints(topology, option.value);
      return endpoints?.ni === String(selectedNode.ref_ni) && endpoints?.nj === String(selectedNode.ref_nj);
    });
    topologyReferenceMember = active?.value || (options.some((option) => option.value === "saved") ? "saved" : "");
  } else topologyReferenceMember = options[0]?.value || "";
  select.value = topologyReferenceMember;
  select.disabled = !options.length;
  const applyButton = $("applyTopologyFractionNode");
  if (applyButton) applyButton.disabled = !selectedNode || selectedNode.kind !== "uv" || !topologyReferenceMember;
  const addButton = $("addTopologyFractionNode");
  if (addButton) addButton.disabled = !topology || !topologyReferenceMember.startsWith("member:");
  if (!topology) setTopologyFractionStatus(languageText("新建或选择拓扑后设置杆件分点。", "Create or select a topology before setting a member fraction.", "新增或選擇拓撲後設定桿件分點。"), "");
  else if (topologyPositionMode(selectedNode) === "member_fraction") {
    $("topologyFractionNumerator").value = selectedNode.fraction_num;
    $("topologyFractionDenominator").value = selectedNode.fraction_den;
    setTopologyFractionStatus(languageText(
      `节点${selectedNode.id}受${selectedNode.ref_ni}→${selectedNode.ref_nj}的${selectedNode.fraction_num}/${selectedNode.fraction_den}分点约束。`,
      `Node ${selectedNode.id} is constrained to the ${selectedNode.fraction_num}/${selectedNode.fraction_den} point on ${selectedNode.ref_ni}→${selectedNode.ref_nj}.`,
      `節點${selectedNode.id}受${selectedNode.ref_ni}→${selectedNode.ref_nj}的${selectedNode.fraction_num}/${selectedNode.fraction_den}分點約束。`
    ), "valid");
  } else if (topologyPositionMode(selectedNode) === "line_intersection") {
    setTopologyFractionStatus(languageText(`节点${selectedNode.id}由两条参考线交点确定；改用分点会替换该约束。`, `Node ${selectedNode.id} is defined by a line intersection; applying a member fraction will replace that constraint.`, `節點${selectedNode.id}由兩條參考線交點確定；改用分點會取代該約束。`), "valid");
  } else setTopologyFractionStatus(languageText("选择杆件并输入精确分数；分数方向由起点指向终点。", "Select a member and enter an exact fraction; the direction runs from the start node to the end node.", "選擇桿件並輸入精確分數；分數方向由起點指向終點。"), "");
}

function topologyFractionInput() {
  const numerator = Number($("topologyFractionNumerator")?.value);
  const denominator = Number($("topologyFractionDenominator")?.value);
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || numerator <= 0 || denominator <= 1 || numerator >= denominator) {
    setTopologyFractionStatus(languageText("分点必须满足0＜分子＜分母，且分子、分母均为整数。", "The fraction must satisfy 0 < numerator < denominator, and both values must be integers.", "分點必須滿足0＜分子＜分母，且分子、分母均為整數。"), "invalid");
    return null;
  }
  return {numerator, denominator};
}

function topologyFractionUv(topology, ni, nj, numerator, denominator) {
  const nodeI = topology.nodes.find((node) => String(node.id) === String(ni));
  const nodeJ = topology.nodes.find((node) => String(node.id) === String(nj));
  if (!nodeI || !nodeJ) return null;
  const cache = new Map();
  const start = topologyNodePoint(topology, nodeI, cache, new Set());
  const end = topologyNodePoint(topology, nodeJ, cache, new Set());
  const t = numerator / denominator;
  return topologyPointUv(topology, start.x + t * (end.x - start.x), start.y + t * (end.y - start.y));
}

function nextTopologyNodeId(topology) {
  const ids = new Set((topology?.nodes || []).map((node) => String(node.id)));
  let candidate = 1;
  while (ids.has(String(candidate))) candidate += 1;
  return String(candidate);
}

function addTopologyFractionNodeFromControls() {
  const topology = activeTopology();
  const fraction = topologyFractionInput();
  const endpoints = topologyReferenceEndpoints(topology);
  const memberIndex = endpoints?.memberIndex;
  const member = Number.isInteger(memberIndex) && memberIndex >= 0 ? topology?.members?.[memberIndex] : null;
  if (!topology || !fraction || !endpoints || !member) {
    setTopologyFractionStatus(languageText(
      "请选择当前拓扑中的实际杆件后再插入分点。",
      "Select an actual member in the current topology before inserting a fraction node.",
      "請選擇目前拓撲中的實際桿件後再插入分點。"
    ), "invalid");
    return;
  }
  const uv = topologyFractionUv(topology, endpoints.ni, endpoints.nj, fraction.numerator, fraction.denominator);
  if (!uv) return;
  const newId = nextTopologyNodeId(topology);
  topology.nodes.push({
    id: newId,
    kind: "uv",
    u: uv.u,
    v: uv.v,
    ...topologyFractionPosition(endpoints.ni, endpoints.nj, fraction.numerator, fraction.denominator)
  });
  topology.members.splice(memberIndex, 1,
    {...member, ni: String(endpoints.ni), nj: newId},
    {...member, ni: newId, nj: String(endpoints.nj)}
  );
  topologySelectedNode = newId;
  topologySelectedMember = -1;
  topologyReferenceMember = "saved";
  topologyTool = "select";
  topologyMutation(true);
  renderTopologyToolState();
  setTopologyFractionStatus(languageText(
    `已在杆件${endpoints.ni}→${endpoints.nj}的${fraction.numerator}/${fraction.denominator}位置插入节点${newId}，原杆件已切分。`,
    `Node ${newId} was inserted at ${fraction.numerator}/${fraction.denominator} on member ${endpoints.ni}→${endpoints.nj}; the original member was split.`,
    `已在桿件${endpoints.ni}→${endpoints.nj}的${fraction.numerator}/${fraction.denominator}位置插入節點${newId}，原桿件已切分。`
  ), "valid");
}

function applyTopologyFractionToSelectedNode() {
  const topology = activeTopology();
  const node = topology?.nodes?.find((item) => String(item.id) === topologySelectedNode && item.kind === "uv");
  const fraction = topologyFractionInput();
  const endpoints = topologyReferenceEndpoints(topology);
  if (!topology || !node || !fraction || !endpoints) return;
  if ([endpoints.ni, endpoints.nj].includes(String(node.id))) {
    setTopologyFractionStatus(languageText(`节点${node.id}不能引用包含自身的杆件。`, `Node ${node.id} cannot reference a member containing itself.`, `節點${node.id}不能引用包含自身的桿件。`), "invalid");
    return;
  }
  const uv = topologyFractionUv(topology, endpoints.ni, endpoints.nj, fraction.numerator, fraction.denominator);
  if (!uv) return;
  Object.assign(node, topologyFractionPosition(endpoints.ni, endpoints.nj, fraction.numerator, fraction.denominator), uv);
  topologySelectedMember = -1;
  topologyReferenceMember = "saved";
  topologyMutation(true);
  setTopologyFractionStatus(languageText(`节点${node.id}已约束为${endpoints.ni}→${endpoints.nj}的${fraction.numerator}/${fraction.denominator}分点。`, `Node ${node.id} is constrained to the ${fraction.numerator}/${fraction.denominator} point on ${endpoints.ni}→${endpoints.nj}.`, `節點${node.id}已約束為${endpoints.ni}→${endpoints.nj}的${fraction.numerator}/${fraction.denominator}分點。`), "valid");
}

function renderTopologySelect() {
  const select = $("topologySelect");
  if (!select) return;
  const rows = libraryData.component_topologies || [];
  const placeholder = rows.length
    ? languageText("选择拓扑", "Select Topology", "選擇拓撲")
    : languageText("尚无自定义拓扑", "No custom topology", "尚無自訂拓撲");
  const draftLabel = languageText("[草稿] ", "[Draft] ", "[草稿] ");
  select.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>` + rows.map((row, index) => `<option value="${index}"${index === currentTopologyIndex ? " selected" : ""}>${row._draft ? draftLabel : ""}${escapeHtml(topologyScopeLabel(row.scope))} ${escapeHtml(row.code)} - ${escapeHtml(topologyDisplayName(row))}</option>`).join("");
}

function renderTopologyEditor() {
  if (!Array.isArray(libraryData.component_topologies)) libraryData.component_topologies = [];
  if (currentTopologyIndex >= libraryData.component_topologies.length) currentTopologyIndex = libraryData.component_topologies.length - 1;
  renderTopologyTemplateSelect();
  renderTopologySelect();
  const topology = activeTopology();
  const fields = ["topologyScope", "topologyCode", "topologyName", "topologyDescription"];
  fields.forEach((id) => { if ($(id)) $(id).disabled = !topology; });
  if (topology) {
    $("topologyScope").value = topology.scope;
    $("topologyCode").value = topology.code;
    const displayName = topologyDisplayName(topology);
    const displayDescription = topologyDisplayDescription(topology);
    $("topologyName").value = displayName;
    $("topologyName").dataset.canonicalValue = topology.name || "";
    $("topologyName").dataset.displayValue = displayName;
    $("topologyDescription").value = displayDescription;
    $("topologyDescription").dataset.canonicalValue = topology.description || "";
    $("topologyDescription").dataset.displayValue = displayDescription;
  } else {
    fields.forEach((id) => {
      if (!$(id) || id === "topologyScope") return;
      $(id).value = "";
      delete $(id).dataset.canonicalValue;
      delete $(id).dataset.displayValue;
    });
  }
  const roleSelect = $("topologyMemberRole");
  if (roleSelect) {
    roleSelect.querySelector('option[value="main"]').disabled = topology?.scope === "diaphragm";
    const selectedMember = topology?.members?.[topologySelectedMember];
    if (selectedMember) roleSelect.value = selectedMember.role;
    if (topology?.scope === "diaphragm" && roleSelect.value === "main") roleSelect.value = "diag";
  }
  if (topology) {
    syncTopologyDerivedCoordinates(topology);
    ensureTopologyHistory(topology);
  }
  if ($("confirmTopology")) $("confirmTopology").textContent = !topology || topology._draft
    ? languageText("确认添加到构件库", "Confirm Add to Component Library", "確認加入構件庫")
    : languageText("确认更新构件库", "Confirm Component Library Update", "確認更新構件庫");
  renderTopologyCanvas(topology);
  renderTopologyNodeRows(topology);
  renderTopologyMemberRows(topology);
  renderTopologyFractionControls(topology);
  renderTopologyToolState();
  renderTopologyUndoState(topology);
  renderTopologySummary(topology);
  renderTopologyValidation(topology);
  bindTopologyEditorHandlers();
}

function topologyMutation(renderTables = true, historyGroup = "") {
  const topology = activeTopology();
  syncTopologyDerivedCoordinates(topology);
  commitTopologyHistory(topology, historyGroup);
  setLibraryDirty(true);
  renderTopologyCanvas(topology);
  if (renderTables) {
    renderTopologyNodeRows(topology);
    renderTopologyMemberRows(topology);
  }
  renderTopologyFractionControls(topology);
  renderTopologySummary(topology);
  renderTopologyValidation(topology);
}

function createTopology() {
  if (!Array.isArray(libraryData.component_topologies)) libraryData.component_topologies = [];
  const scope = $("topologyScope")?.value || "tower_body";
  const topology = defaultTopology(scope);
  topology._draft = true;
  libraryData.component_topologies.push(topology);
  currentTopologyIndex = libraryData.component_topologies.length - 1;
  topologySelectedNode = "";
  topologySelectedMember = -1;
  topologyReferenceMember = "";
  topologyTool = "select";
  setLibraryDirty(true, [
    "拓扑草稿尚未确认加入构件库",
    "The topology draft has not been confirmed in the component library.",
    "拓撲草稿尚未確認加入構件庫"
  ]);
  renderTopologyEditor();
}

function duplicateTopology() {
  syncTopologyMetadata();
  const topology = activeTopology();
  if (!topology) return;
  const copy = JSON.parse(JSON.stringify(topology));
  copy.code = nextTopologyCode(copy.scope);
  copy.name = `${copy.name}副本`;
  copy.version = 1;
  copy._draft = true;
  libraryData.component_topologies.push(copy);
  currentTopologyIndex = libraryData.component_topologies.length - 1;
  topologySelectedNode = "";
  topologySelectedMember = -1;
  topologyReferenceMember = "";
  setLibraryDirty(true, [
    "拓扑草稿尚未确认加入构件库",
    "The topology draft has not been confirmed in the component library.",
    "拓撲草稿尚未確認加入構件庫"
  ]);
  renderTopologyEditor();
}

function removeCurrentTopology() {
  const topology = activeTopology();
  if (!topology) return;
  if (!window.confirm(languageText(
    `确认删除拓扑：${topology.name}？`,
    `Delete topology: ${topologyDisplayName(topology)}?`,
    `確認刪除拓撲：${topologyDisplayName(topology)}？`
  ))) return;
  const key = `${topology.scope}|${topology.code}`;
  libraryData.component_topologies.splice(currentTopologyIndex, 1);
  libraryData.member_types = (libraryData.member_types || []).filter((row) => `${row.scope}|${row.code}` !== key || row.source !== "custom_topology");
  currentTopologyIndex = Math.min(currentTopologyIndex, libraryData.component_topologies.length - 1);
  topologySelectedNode = "";
  topologySelectedMember = -1;
  topologyReferenceMember = "";
  syncConfirmedTopologyMemberTypes();
  setLibraryDirty(true);
  renderTopologyEditor();
  renderLibraryTable("memberTypes");
}

function deleteTopologyNode(id) {
  const topology = activeTopology();
  if (!topology) return;
  syncTopologyDerivedCoordinates(topology);
  topology.nodes = topology.nodes.filter((node) => String(node.id) !== String(id) || node.kind === "anchor");
  topology.members = topology.members.filter((member) => String(member.ni) !== String(id) && String(member.nj) !== String(id));
  const referenceFields = ["ref_ni", "ref_nj", "line_a1", "line_a2", "line_b1", "line_b2"];
  topology.nodes.forEach((node) => {
    if (referenceFields.some((field) => String(node[field] || "") === String(id))) clearTopologyNodeConstraint(node);
  });
  if (topologySelectedNode === String(id)) topologySelectedNode = "";
  topologySelectedMember = -1;
  topologyReferenceMember = "";
  topologyMutation(true);
}

function deleteTopologyMember(index) {
  const topology = activeTopology();
  if (!topology || !topology.members?.[index]) return;
  topology.members.splice(index, 1);
  if (topologySelectedMember === index) topologySelectedMember = -1;
  else if (topologySelectedMember > index) topologySelectedMember -= 1;
  topologyReferenceMember = "";
  topologyMutation(true);
}

function deleteSelectedTopologyItem() {
  const topology = activeTopology();
  if (!topology) return;
  if (topologySelectedNode) {
    const id = String(topologySelectedNode);
    const node = topology.nodes.find((item) => String(item.id) === id);
    if (node?.kind === "anchor") {
      setTopologyFractionStatus(languageText("边界关键点不能删除。", "Boundary anchors cannot be deleted.", "邊界關鍵點不能刪除。"), "invalid");
      return;
    }
    deleteTopologyNode(id);
    setTopologyFractionStatus(languageText(`节点${id}已删除。`, `Node ${id} was deleted.`, `節點${id}已刪除。`), "valid");
    return;
  }
  if (topologySelectedMember >= 0) {
    const index = topologySelectedMember;
    const member = topology.members[index];
    if (!member) return;
    const label = `${member.ni}–${member.nj}`;
    deleteTopologyMember(index);
    setTopologyFractionStatus(languageText(`杆件${label}已删除。`, `Member ${label} was deleted.`, `桿件${label}已刪除。`), "valid");
    return;
  }
  setTopologyFractionStatus(languageText("请先选择需要删除的节点或杆件。", "Select a node or member to delete first.", "請先選擇需要刪除的節點或桿件。"), "invalid");
}

function addTopologyMember(ni, nj, role = null) {
  const topology = activeTopology();
  if (!topology || !ni || !nj || String(ni) === String(nj)) return;
  const duplicate = topology.members.some((member) => new Set([String(member.ni), String(member.nj)]).has(String(ni)) && new Set([String(member.ni), String(member.nj)]).has(String(nj)));
  if (duplicate) return;
  let selectedRole = role || $("topologyMemberRole")?.value || "diag";
  if (topology.scope === "diaphragm" && selectedRole === "main") selectedRole = "diag";
  topology.members.push({ni: String(ni), nj: String(nj), role: selectedRole});
  topologySelectedMember = topology.members.length - 1;
  topologyReferenceMember = `member:${topologySelectedMember}`;
  topologyMutation(true);
}

function renderTopologyToolState() {
  ["topologySelectTool", "topologyDeleteNodeTool", "topologyAddMemberTool"].forEach((id) => $(id)?.classList.remove("active"));
  const id = topologyTool === "member" ? "topologyAddMemberTool" : "topologySelectTool";
  $(id)?.classList.add("active");
  $("topologyEditorPanel")?.setAttribute("data-topology-tool", topologyTool);
}

function setTopologyTool(tool) {
  topologyTool = tool;
  topologySelectedNode = "";
  if (tool !== "select") topologySelectedMember = -1;
  renderTopologyToolState();
  renderTopologyFractionControls(activeTopology());
  renderTopologyCanvas(activeTopology());
  renderTopologyNodeRows(activeTopology());
}

function topologyCanvasPointerDown(event) {
  const topology = activeTopology();
  if (!topology) return;
  const nodeElement = event.target.closest?.("[data-topology-node]");
  if (nodeElement) {
    const id = String(nodeElement.dataset.topologyNode);
    if (topologyTool === "member") {
      if (!topologySelectedNode) topologySelectedNode = id;
      else if (topologySelectedNode !== id) {
        addTopologyMember(topologySelectedNode, id);
        topologySelectedNode = "";
      }
      renderTopologyCanvas(topology);
      return;
    }
    if (topologyTool === "select") {
      topologySelectedNode = id;
      topologySelectedMember = -1;
      topologyReferenceMember = "";
      renderTopologyCanvas(topology);
      renderTopologyNodeRows(topology);
      renderTopologyMemberRows(topology);
      renderTopologyFractionControls(topology);
    }
    return;
  }
  const memberElement = event.target.closest?.("[data-topology-member]");
  if (memberElement) {
    const memberIndex = Number(memberElement.dataset.topologyMember);
    topologySelectedMember = memberIndex;
    topologySelectedNode = "";
    topologyReferenceMember = `member:${memberIndex}`;
    const member = topology.members[memberIndex];
    if (member && $("topologyMemberRole")) $("topologyMemberRole").value = member.role;
    renderTopologyCanvas(topology);
    renderTopologyMemberRows(topology);
    renderTopologyNodeRows(topology);
    renderTopologyFractionControls(topology);
    return;
  }
  if (topologyTool === "select") {
    topologySelectedNode = "";
    topologySelectedMember = -1;
    topologyReferenceMember = "";
    renderTopologyCanvas(topology);
    renderTopologyMemberRows(topology);
    renderTopologyNodeRows(topology);
    renderTopologyFractionControls(topology);
  }
}

function bindTopologyEditorHandlers() {
  if (!$("topologyEditorPanel")) return;
  $("newTopology").onclick = createTopology;
  $("createTopologyFromTemplate").onclick = createTopologyFromExistingTemplate;
  $("duplicateTopology").onclick = duplicateTopology;
  $("deleteTopology").onclick = removeCurrentTopology;
  $("confirmTopology").onclick = confirmTopologyToLibrary;
  $("renumberTopologyNodes").onclick = renumberTopologyNodes;
  $("addTopologyFractionNode").onclick = addTopologyFractionNodeFromControls;
  $("applyTopologyFractionNode").onclick = applyTopologyFractionToSelectedNode;
  $("topologyReferenceMember").onchange = () => {
    topologyReferenceMember = $("topologyReferenceMember").value;
    if (topologyReferenceMember.startsWith("member:")) topologySelectedMember = Number(topologyReferenceMember.slice(7));
    renderTopologyCanvas(activeTopology());
    renderTopologyMemberRows(activeTopology());
    renderTopologyFractionControls(activeTopology());
  };
  ["topologyFractionNumerator", "topologyFractionDenominator"].forEach((id) => {
    $(id).oninput = () => {
      const fraction = topologyFractionInput();
      if (fraction) setTopologyFractionStatus(languageText(`当前分点：从参考杆件起点向终点的${fraction.numerator}/${fraction.denominator}位置。`, `Current fraction: ${fraction.numerator}/${fraction.denominator} from the reference-member start node toward its end node.`, `目前分點：從參考桿件起點向終點的${fraction.numerator}/${fraction.denominator}位置。`), "valid");
    };
  });
  $("topologySelect").onchange = () => {
    currentTopologyIndex = $("topologySelect").value === "" ? -1 : Number($("topologySelect").value);
    topologySelectedNode = "";
    topologySelectedMember = -1;
    topologyReferenceMember = "";
    renderTopologyEditor();
  };
  ["topologyCode", "topologyName", "topologyDescription"].forEach((id) => {
    $(id).oninput = () => {
      syncTopologyMetadata();
      commitTopologyHistory(activeTopology(), `metadata:${id}`);
      setLibraryDirty(true);
      renderTopologySelect();
      renderTopologySummary(activeTopology());
      renderTopologyValidation(activeTopology());
    };
  });
  $("topologyScope").onchange = () => {
    const topology = activeTopology();
    if (!topology) return;
    const scope = $("topologyScope").value;
    const nextCode = topology._draft && topology.scope !== scope ? nextTopologyCode(scope) : topology.code;
    topology.scope = scope;
    topology.code = nextCode;
    if (topology.scope === "diaphragm") topology.members.forEach((member) => { if (member.role === "main") member.role = "diag"; });
    if (!topology.code) topology.code = nextTopologyCode(topology.scope);
    topologySelectedMember = -1;
    topologyReferenceMember = "";
    commitTopologyHistory(topology);
    setLibraryDirty(true);
    renderTopologyEditor();
  };
  $("undoTopologyEdit").onclick = undoTopologyEdit;
  $("topologySelectTool").onclick = () => setTopologyTool("select");
  $("topologyDeleteNodeTool").onclick = deleteSelectedTopologyItem;
  $("topologyAddMemberTool").onclick = () => setTopologyTool("member");
  $("validateTopology").onclick = () => renderTopologyValidation(activeTopology(), true);
  $("topologyMemberRole").onchange = () => {
    const topology = activeTopology();
    const member = topology?.members?.[topologySelectedMember];
    if (!member) return;
    let role = $("topologyMemberRole").value;
    if (topology.scope === "diaphragm" && role === "main") role = "diag";
    member.role = role;
    topologyMutation(true);
  };
  $("addTopologyMemberRow").onclick = () => {
    const topology = activeTopology();
    if (!topology || topology.nodes.length < 2) return;
    const linked = new Set(topology.members.map((member) => [String(member.ni), String(member.nj)].sort().join("|")));
    for (let i = 0; i < topology.nodes.length - 1; i += 1) {
      for (let j = i + 1; j < topology.nodes.length; j += 1) {
        const ni = String(topology.nodes[i].id);
        const nj = String(topology.nodes[j].id);
        if (!linked.has([ni, nj].sort().join("|"))) {
          addTopologyMember(ni, nj);
          return;
        }
      }
    }
  };
  const svg = $("topologyCanvas");
  svg.onpointerdown = topologyCanvasPointerDown;
}

function setLibraryDirty(dirty, message = "") {
  libraryDirty = dirty;
  const node = $("librarySaveState");
  if (!node) return;
  node.classList.toggle("dirty", dirty);
  setModuleSaveText(node, message, dirty
    ? ["有未保存修改", "Unsaved changes", "有未儲存修改"]
    : ["数据库未修改", "Database unchanged", "資料庫未修改"]);
}

function setModelDirty(dirty, message = "") {
  modelDirty = dirty;
  scheduleTerrainTowerPreview();
  scheduleTerrainElevationQuery();
  if (dirty) dispatchSeismicContext();
  const node = $("modelSaveState");
  if (!node) return;
  node.classList.toggle("dirty", dirty);
  setModuleSaveText(node, message, dirty
    ? ["有未保存修改", "Unsaved changes", "有未儲存修改"]
    : ["建模参数未修改", "Modeling parameters unchanged", "建模參數未修改"]);
}

function collectModelConfig() {
  const details = collectModelDetails();
  const mode = document.querySelector("input[name='caseMode']:checked")?.value || "system";
  return {
    case_mode: mode,
    case_file: $("caseFile").value,
    project_name: $("modelProjectName").value,
    model_name: $("modelName").value,
    single_tower_type: $("singleTowerType")?.value || "",
    model_detail: details
  };
}

function applyModelDraft(data) {
  if (!data || !Object.keys(data).length) return;
  const mode = data.case_mode || "system";
  const radio = document.querySelector(`input[name='caseMode'][value="${mode}"]`);
  if (radio) radio.checked = true;
  if (Object.prototype.hasOwnProperty.call(data, "case_file") && $("caseFile")) $("caseFile").value = data.case_file || "";
  if (Object.prototype.hasOwnProperty.call(data, "project_name")) $("modelProjectName").value = data.project_name || "";
  if (Object.prototype.hasOwnProperty.call(data, "model_name")) $("modelName").value = data.model_name || "";
  renderSingleTowerTypeOptions(data.single_tower_type || "");
  const detail = data.model_detail || {};
  if (Array.isArray(detail.towerBodyRows)) {
    if (!Array.isArray(detail.towerWidthProfileRows)) {
      detail.towerWidthProfileRows = legacyWidthProfileFromRows(detail.towerBodyRows, detail.towerWidthZoneRows);
    }
    if (!Array.isArray(detail.towerDiaphragmRows)) detail.towerDiaphragmRows = legacyDiaphragmsFromBodyRows(detail.towerBodyRows);
  }
  Object.keys(TABLES).forEach((id) => {
    if (Array.isArray(detail[id])) {
      TABLES[id].rows = id === "towerBodyRows" ? normalizeTowerBodyRows(detail[id])
        : id === "towerWidthProfileRows" ? normalizeTowerWidthProfileRows(detail[id])
          : id === "towerDiaphragmRows" ? normalizeTowerDiaphragmRows(detail[id]) : detail[id];
    }
  });
}

function singleTowerModelDetail(baseDetail = {}, towerName = "") {
  const selectedTower = String(towerName || "").trim();
  if (!selectedTower) throw new Error(languageText("请选择单塔塔形。", "Select a single-tower shape.", "請選擇單塔塔形。"));
  return {
    chainPointRows: [{
      point_name: "T1",
      kind: "tower",
      x: 0,
      y: 0,
      z: 0,
      template_name: selectedTower,
      slot_group: ""
    }],
    wireDefaultRows: [
      {wire_kind: "conductor", enabled: false},
      {wire_kind: "ground", enabled: false}
    ],
    spanRows: [],
    insulatorRows: [
      {wire_kind: "conductor", enable: false, length: 0},
      {wire_kind: "ground", enable: false, length: 0}
    ],
    bcRows: Array.isArray(baseDetail.bcRows) ? baseDetail.bcRows : [],
    towerWindLevelRows: Array.isArray(baseDetail.towerWindLevelRows) ? baseDetail.towerWindLevelRows : []
  };
}

async function loadModelDraft() {
  modelDraft = await api("/api/model-draft");
  defaultModelDraft = JSON.parse(JSON.stringify(modelDraft || {}));
  applyModelDraft(modelDraft);
}

function projectModelSource(project) {
  const source = project?.input_state?.model_config?.source;
  return source && typeof source === "object" && Object.keys(source).length ? source : null;
}

function applyProjectModelInputState(project, {fallbackToDefault = true} = {}) {
  const source = projectModelSource(project);
  const effective = source || (fallbackToDefault ? defaultModelDraft : null);
  if (effective && Object.keys(effective).length) {
    modelDraft = JSON.parse(JSON.stringify(effective));
    applyModelDraft(modelDraft);
    renderAllTables();
    updateModelModeState();
  }
  if (source) {
    const label = project?.project_name || project?.project_id || "";
    setModelDirty(false, [`已加载项目参数：${label}`, `Project inputs loaded: ${label}`, `已載入專案參數：${label}`]);
    return true;
  }
  setModelDirty(false, ["当前项目尚无已保存建模参数", "The current project has no saved modeling parameters", "目前專案尚無已儲存建模參數"]);
  return false;
}

async function loadSelectedProjectModelInputs() {
  if (!currentProject) {
    alert(languageText("请先选择项目，再加载建模参数。", "Select a project before loading modeling parameters.", "請先選擇專案，再載入建模參數。"));
    return;
  }
  const record = await api(`/api/projects/${currentProject}/model-input`);
  if (!currentProjectData) currentProjectData = {project_id: currentProject};
  currentProjectData.input_state = currentProjectData.input_state || {};
  currentProjectData.input_state.model_config = record;
  applyProjectModelInputState(currentProjectData, {fallbackToDefault: false});
}

async function saveModelDraft() {
  try {
    const config = collectModelConfig();
    let savedText = ["已保存为默认建模参数（未关联项目）", "Saved as default modeling parameters (not linked to a project)", "已儲存為預設建模參數（未關聯專案）"];
    if (currentProject) {
      const record = await api(`/api/projects/${currentProject}/model-input`, {
        method: "POST",
        body: JSON.stringify(config)
      });
      modelDraft = JSON.parse(JSON.stringify(record.source || config));
      if (!currentProjectData) currentProjectData = {project_id: currentProject};
      currentProjectData.input_state = currentProjectData.input_state || {};
      currentProjectData.input_state.model_config = record;
      const label = currentProjectData.project_name || currentProject;
      savedText = [`已保存至项目：${label}`, `Saved to project: ${label}`, `已儲存至專案：${label}`];
    } else {
      modelDraft = await api("/api/model-draft", {
        method: "POST",
        body: JSON.stringify(config)
      });
      defaultModelDraft = JSON.parse(JSON.stringify(modelDraft || {}));
    }
    setModelDirty(false, savedText);
  } catch (err) {
    setModelDirty(true, ["保存失败", "Save failed", "儲存失敗"]);
    alert(localizeRuntimeMessage(err.message));
  }
}

async function previewModelGeometry() {
  const mode = document.querySelector("input[name='caseMode']:checked")?.value || "system";
  const collected = collectModelDetails();
  const detail = mode === "single"
    ? singleTowerModelDetail(collected, $("singleTowerType")?.value)
    : collected;
  const points = detail.chainPointRows || [];
  if (!points.length) {
    alert(languageText("塔线体系模式下需要塔位与端点参数。", "Tower-line system mode requires tower-position and terminal parameters.", "塔線體系模式下需要塔位與端點參數。"));
    return;
  }
  try {
    const panel = $("modelLinePreviewPanel");
    const info = $("modelLinePreviewInfo");
    const title = $("modelLinePreviewTitle");
    const meta = $("modelLinePreviewMeta");
    const legend = $("modelLinePreviewLegend");
    if (panel) panel.style.display = "block";
    if (title) title.textContent = mode === "single" ? "单塔示意图" : "塔线体系示意图";
    if (meta) meta.textContent = mode === "single"
      ? "基于所选输电塔库数据重建单塔模型和塔脚边界，并按所选比例与视图显示。"
      : "基于当前表格生成临时数据文件，并按所选比例与视图重建塔线体系。";
    if (legend) legend.style.display = mode === "single" ? "none" : "";
    if (info) {
      info.textContent = mode === "single"
        ? "正在读取所选塔形的节点、单元和塔脚约束。"
        : "正在根据当前表格生成临时塔线预览数据。";
      if (originalText.has(info.firstChild)) originalText.delete(info.firstChild);
      translateElement(info);
    }
    const geometry = await api("/api/model-preview", {
      method: "POST",
      body: JSON.stringify({model_detail: detail})
    });
    modelLinePreviewGeometry = geometry;
    await renderTowerLineInteractive3d(geometry);
    translateElement(panel);
  } catch (err) {
    alert(localizeRuntimeMessage(err.message));
  }
}

async function previewNewTower() {
  const name = $("newTowerName").value.trim() || "web_tower_type";
  const view3d = $("towerInteractive3d");
  const image = $("towerInlinePreviewImage");
  const empty = $("towerInlinePreviewEmpty");
  const title = $("towerPreviewTitle");
  const meta = $("towerPreviewMeta");
  try {
    assertTowerEditorValid();
    title.textContent = `${name} 临时塔型图`;
    meta.textContent = "正在调用 tower_type_config_temp.m 生成临时塔型数据。";
    image.style.display = "none";
    view3d.style.display = "none";
    empty.style.display = "grid";
    disposeTowerPreview3d();
    setTowerPreviewCloseVisible(true);
    translateElement(title.closest(".tower-preview-panel"));
    const geometry = await api("/api/tower-types/preview", {
      method: "POST",
      body: JSON.stringify({
        name,
        body_rows: collectTable("towerBodyRows"),
        width_profile_rows: collectTable("towerWidthProfileRows"),
        diaphragm_rows: collectTable("towerDiaphragmRows"),
        head_rows: collectTable("towerHeadRows"),
        bracing_rows: collectTable("towerBracingRows")
      })
    });
    await renderTowerInteractive3d(geometry);
    empty.style.display = "none";
    meta.textContent = "已基于 tower_type_config_temp.m 生成临时三维交互图；未写入 tower_types。";
    if (originalText.has(title.firstChild)) originalText.delete(title.firstChild);
    if (originalText.has(meta.firstChild)) originalText.delete(meta.firstChild);
    translateElement(title.closest(".tower-preview-panel"));
    view3d.scrollIntoView({block: "nearest", behavior: "smooth"});
  } catch (err) {
    alert(localizeRuntimeMessage(err.message));
  }
}

async function saveNewTowerType() {
  try {
    assertTowerEditorValid();
    const name = $("newTowerName").value.trim() || "web_tower_type";
    if (towerNameExists(name)) {
      const overwrite = window.confirm(overwriteTowerMessage(name));
      if (!overwrite) return;
    }
    const data = await api("/api/tower-types", {
      method: "POST",
      body: JSON.stringify({
        name,
        body_rows: collectTable("towerBodyRows"),
        width_profile_rows: collectTable("towerWidthProfileRows"),
        diaphragm_rows: collectTable("towerDiaphragmRows"),
        head_rows: collectTable("towerHeadRows"),
        bracing_rows: collectTable("towerBracingRows")
      })
    });
    await loadTowerTypes();
    renderAllTables();
    openImageModal("新增塔型已保存", data.preview);
  } catch (err) {
    alert(localizeRuntimeMessage(err.message));
  }
}

function setTableDisabled(tableId, disabled) {
  const table = $(tableId)?.closest("table");
  const panel = table?.closest(".panel");
  if (panel) panel.classList.toggle("is-disabled", disabled);
  $(tableId)?.querySelectorAll("input, select, button").forEach((el) => {
    setControlDisabledState(el, disabled);
  });
}

function updateModelModeState() {
  const mode = document.querySelector("input[name='caseMode']:checked")?.value || "system";
  setControlDisabledState($("caseFile"), mode !== "import", false);
  const systemEnabled = mode === "system";
  const singleEnabled = mode === "single";
  const boundaryEnabled = mode === "system" || mode === "single";
  ["chainPointRows"].forEach((id) => setTableDisabled(id, !systemEnabled));
  ["wireDefaultRows", "spanRows", "insulatorRows"].forEach((id) => setTableDisabled(id, !systemEnabled));
  setTableDisabled("bcRows", !boundaryEnabled);
  $("bcRows")?.querySelectorAll("tr").forEach((row) => {
    const target = row.querySelector("[data-field='target']");
    const value = target?.dataset.canonicalValue
      ?? (target?.dataset.notApplicable === "1" ? target.dataset.originalValue : target?.value)
      ?? "";
    row.style.display = singleEnabled && value === "terminal_bc" ? "none" : "";
  });
  const boundaryDescription = $("modelBoundaryDescription");
  if (boundaryDescription) {
    boundaryDescription.textContent = singleEnabled ? "设置所选单塔的塔脚位移/转角约束。" : "塔脚和端点位移/转角约束。";
    if (originalText.has(boundaryDescription.firstChild)) originalText.delete(boundaryDescription.firstChild);
    translateElement(boundaryDescription);
  }
  const singlePanel = $("singleTowerSelectionPanel");
  if (singlePanel) singlePanel.style.display = singleEnabled ? "" : "none";
  document.querySelectorAll("[data-system-model-only]").forEach((panel) => {
    panel.style.display = systemEnabled ? "" : "none";
  });
  setControlDisabledState($("singleTowerType"), !singleEnabled);
  setControlDisabledState($("previewSingleTowerGeometry"), !singleEnabled);
  const note = $("modelModeNote");
  if (note) {
    note.textContent = mode === "system"
      ? "塔线体系模式：塔线布置、跨段和边界参数全部生效。"
      : mode === "single"
        ? "单塔模式：所选塔形和塔脚边界生效，仅生成单塔静力 INP，不生成导线、地线、绝缘子或端点。"
        : "导入项目模式：使用项目文件，本页明细表不参与生成。";
    if (originalText.has(note.firstChild)) originalText.delete(note.firstChild);
    translateElement(note);
  }
}

function renderAllTables() {
  Object.keys(TABLES).forEach(renderEditableTable);
  Object.keys(LIBRARY_TABLES).forEach(renderLibraryTable);
  syncParameterizedSectionMaterialOptions();
  updateParameterizedSectionPreview();
  renderTopologyEditor();
  refreshTowerDerivedRows(false);
  renderTowerReferenceDimensionGuides();
  applyLanguage();
}

function numberValue(id) {
  const node = $(id);
  if (!node || node.dataset.notApplicable === "1") return "";
  const raw = node.value.trim();
  if (raw === "") return "";
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(translateText(`数值格式错误：${id}`));
  return value;
}

function textValue(id) {
  const node = $(id);
  if (!node || node.dataset.notApplicable === "1") return "";
  return node.value.trim();
}

function checkedValue(id) {
  return $(id).checked;
}

function numericInputText(value) {
  return String(value ?? "").trim().replace(/^\[([\s\S]*)\]$/, "$1").trim();
}

function positiveIntegerValue(id, fallback = 6) {
  const value = numberValue(id);
  if (value === "") return fallback;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(languageText("导地线单元合并数必须为正整数。", "The line element group size must be a positive integer.", "導地線單元合併數必須為正整數。"));
  }
  return value;
}

function vectorValue(id) {
  const node = $(id);
  if (!node || node.dataset.notApplicable === "1") return "";
  const raw = numericInputText(node.value);
  if (!raw) return "";
  const values = raw.split(/[\s,;]+/).filter(Boolean).map(Number);
  if (values.length !== 2 || values.some((value) => !Number.isFinite(value))) throw new Error(translateText(`数值格式错误：${id}`));
  return "[" + values.join(" ") + "]";
}

function matrixValue(id, columns = 3) {
  const node = $(id);
  if (!node || node.dataset.notApplicable === "1") return "";
  const raw = numericInputText(node.value);
  if (!raw) return "";
  const rows = raw.split(/[;\n]+/).map((row) => row.trim()).filter(Boolean);
  const parsed = rows.map((row) => row.split(/[\s,]+/).filter(Boolean).map(Number));
  if (!parsed.length || parsed.some((row) => row.length !== columns || row.some((value) => !Number.isFinite(value)))) {
    throw new Error(translateText(`数值格式错误：${id}`));
  }
  return `[${parsed.map((row) => row.join(" ")).join("; ")}]`;
}

function setControlValue(id, value) {
  const node = $(id);
  if (!node) return;
  const text = storedControlValue(value);
  if (node.dataset.notApplicable === "1") {
    node.dataset.originalValue = text;
    node.value = notApplicableText();
  } else {
    node.value = text;
  }
}

function setControlChecked(id, value) {
  const node = $(id);
  if (node) node.checked = value;
}

const TERRAIN_CONTROL_IDS = [
  "elevationModel", "terrainShape", "terrainOrigin", "terrainRidgeAxisDeg", "terrainZMin",
  "terrainFoundationPadsEnabled", "terrainFoundationPadHalfWidth", "terrainFoundationTransitionWidth",
  "terrainH", "terrainLu", "terrainLd", "terrainSlope", "terrainCrest", "terrainLx", "terrainLy",
  "terrainCodeModel", "terrainFactorType", "terrainType", "basinKq", "valleyPassKq",
  "terrainSLocation", "hkIvZ", "euS", "asceExposure", "asceK1", "asceGamma",
  "asceMuUpwind", "asceMuDownwind", "aijC1", "aijC2", "aijC3", "aijEI",
  "customElevationPoints", "customElevationMethod",
  "customFactorPoints", "customFactorMethod", "manualMU", "manualKq", "manualKI"
];

const SIM_WIND_CONTROL_IDS = [
  "windCaseType", "normalWindCase", "typhoonWindCase", "typhoonFullProcessWindCase",
  "windConfig", "thetaDeg", "windURef", "meanProfile", "zRef", "z0", "kappa", "alphaPower",
  "tsim", "dt", "fmax", "seed", "coherenceType", "coherenceCoord", "useZrel",
  "lambdaX", "lambdaY", "lambdaZ", "cohAlpha", "iuRef", "iuAlpha", "iwRatio", "luRef",
  "luAlpha", "lwRatio", "spectrumU", "typhoonGain", "typhoonLuFactor",
  "typhoonStage", "typhoonTsimStage", "typhoonDt", "typhoonFmax", "typhoonMaxNFreq",
  "typhoonProfileModel", "typhoonIuSource", "typhoonIvRatio", "typhoonIwRatio",
  "typhoonCy", "typhoonCz", "typhoonSeed", "typhoonZMin",
  "hollandTotalHours", "hollandDt", "hollandWindowSec", "hollandRampSec",
  "hollandFmax", "hollandMaxNFreq", "hollandTrackMode", "hollandTrackCsv", "hollandCenter0XY",
  "hollandTrackDirectionDeg", "hollandForwardSpeedKmh", "hollandPcHpa", "hollandPnHpa",
  "hollandLatitudeDeg", "hollandSurfaceFactor", "hollandIncludeForwardSpeed",
  "hollandProfileModel", "hollandIvRatio", "hollandIwRatio", "hollandCy", "hollandCz",
  "hollandSeed", "hollandZMin", "hollandTrackOutputDt",
  "loadFormula",
  "recalculateWindField", "previewWindDiagnostics", "windDiagnosticPoint"
];

const TERRAIN_DEFAULTS = {
  elevationModel: "case_linear",
  terrainShape: "bell3d",
  terrainOrigin: "410 8",
  terrainRidgeAxisDeg: "90",
  terrainZMin: "1",
  terrainFoundationPadHalfWidth: "6",
  terrainFoundationTransitionWidth: "4",
  terrainCodeModel: "CN_GB50009",
  terrainFactorType: "pressure_multiplier",
  terrainType: "peak",
  basinKq: "0.85",
  valleyPassKq: "1.35",
  hkIvZ: "0.16",
  asceExposure: "C",
  customElevationPoints: "[-400 -120 0; -400 120 0; 0 -120 20; 0 120 20; 350 -120 80; 350 120 80; 700 -120 40; 700 120 40; 1100 -120 0; 1100 120 0]",
  customElevationMethod: "linear",
  customFactorPoints: "",
  customFactorMethod: "linear",
  manualMU: "1",
  manualKq: "1",
  manualKI: "1"
};

const TERRAIN_HELP = {
  elevation: {
    case_linear: {
      title: "沿塔线控制点插值",
      role: "使用塔线布置中的端点和塔位高程作为地表控制点，程序把风点投影到线路折线后按沿线距离插值得到地面高程 h(x,y)。",
      fields: "填写塔线布置中的 TERM_L、各塔位、TERM_R 的 x、y、z；其中 z 表示该控制点地面高程。若启用规范修正，再填写山顶/坡顶控制点、H、Lu、Ld、slope。",
      example: "TERM_L(-400,0,0)，T1(0,0,20)，T2(350,0,80)，T3(700,0,40)，TERM_R(1100,0,0)。若风点全局高度 Z=120 m，插值得 h=60 m，则 z_rel=60 m。"
    },
    analytic: {
      title: "参数化解析地形",
      role: "用理想山体函数直接生成 h(x,y)，不依赖塔位高程，适合山高、坡长、山脊方向等参数分析。",
      fields: "填写解析形状、解析原点 x y、山脊轴角、H、Lx、Ly 和 z_min。解析原点通常取山体中心、山脊中心或陡坎过渡位置。",
      example: "三维高斯山体：原点 350 0，H=80，Lx=250，Ly=150，山脊轴角=0，z_min=1，表示局部集中突起的孤立山丘。"
    },
    custom_table: {
      title: "用户高程散点表",
      role: "用用户提供的 [x y h] 散点表插值地表高程，适合实测地形、DEM 或 GIS 抽取点。",
      fields: "在高程散点输入框中逐行填写 x、y、h，行间用分号或换行分隔，并选择线性、最近点或自然邻域插值。",
      example: "散点表：[ -400 0 0; 0 0 20; 350 0 80; 700 0 40; 1100 0 0 ]，每行表示 x、y、地面高程 h。"
    }
  },
  shape: {
    bell3d: {
      title: "三维钟形山体",
      role: "中心最高，向四周缓慢衰减，远处仍有尾部影响。",
      fields: "填写 H、Lx、Ly、解析原点和山脊轴角。Lx/Ly 越大，山体影响范围越宽。",
      example: "原点 350 0，H=80，Lx=300，Ly=200，用于平滑椭圆形孤立山丘。"
    },
    gaussian3d: {
      title: "三维高斯山体",
      role: "中心最高，远离中心后快速衰减，影响范围比钟形山体更集中。",
      fields: "填写 H、Lx、Ly、解析原点和山脊轴角。",
      example: "原点 350 0，H=80，Lx=250，Ly=150，用于局部突起山包。"
    },
    cos2_3d: {
      title: "三维余弦平方山体",
      role: "山体有明确影响边界，超出约 2 倍特征长度后高程为 0。",
      fields: "填写 H、Lx、Ly、解析原点和山脊轴角。",
      example: "原点 350 0，H=80，Lx=300，Ly=200，用于控制有限范围内的山体影响。"
    },
    ridge_bell2d: {
      title: "二维钟形山脊",
      role: "高程只沿一个方向变化，横向近似不变，表示沿山脊方向延伸的长山梁。",
      fields: "填写 H、Lx、解析原点和山脊轴角；Ly 对该模型基本不起控制作用。",
      example: "原点 350 0，H=80，Lx=300，山脊轴角=0 或 90，用于塔线穿越长山脊。"
    },
    sinusoidal2d: {
      title: "二维正弦起伏地形",
      role: "形成平滑有限范围起伏，适合规则缓坡或参数敏感性分析。",
      fields: "填写 H、Lx、解析原点和山脊轴角。",
      example: "原点 350 0，H=60，Lx=400，表示平滑起伏，超过约 2Lx 后回到平地。"
    },
    escarpment: {
      title: "阶坎/陡坎地形",
      role: "表示从低地到高地的快速过渡，一侧低、一侧高，不是孤立山峰。",
      fields: "填写 H、Lx、解析原点和山脊轴角。原点通常取陡坎过渡位置。",
      example: "原点 350 0，H=50，Lx=200，用于塔线跨越台地边缘或陡坎。"
    }
  }
};

const WIND_MODEL_HELP = {
  coherence: {
    ma2020_davenport: {
      title: "Davenport 指数相干模型",
      formula: "Coh_ij(f)=exp[-C*f*d_ij/Ubar_ij]，d_ij 为风点三维物理距离，C=16",
      formulaHtml: `
        <div class="paper-equation">
          <span>Coh<sub>ij</sub>(f)</span>
          <span>=</span>
          <span>exp&nbsp;[ - C f d<sub>ij</sub> / U&#772;<sub>ij</sub> ]</span>
        </div>
        <div class="paper-equation">
          <span>d<sub>ij</sub></span>
          <span>=</span>
          <span>{ [(X<sub>i</sub> - X<sub>j</sub>)<sup>2</sup> + (Y<sub>i</sub> - Y<sub>j</sub>)<sup>2</sup> + (Z<sub>i</sub> - Z<sub>j</sub>)<sup>2</sup>] }<sup>1/2</sup></span>
        </div>`,
      note: "C = 16，Ūij = (Ui + Uj) / 2。",
      meaning: "按等效风荷载点的三维物理距离计算空间相干衰减；随机风谱分支只生成顺风向标量风。",
      defaults: "默认 C=16。"
    },
    davenport_anisotropic_zrel: {
      title: "旧版 Davenport 各向异性相干模型",
      formula: "Coh_ij(f)=exp[-alpha*f*D_ij/Ubar_ij]，D_ij=sqrt((dx_w/lambda_x)^2+(dy_w/lambda_y)^2+(dz_rel/lambda_z)^2)",
      formulaHtml: "Coh<sub>ij</sub>(f) = exp[-α f D<sub>ij</sub> / U&#772;<sub>ij</sub>]<br>D<sub>ij</sub> = sqrt[(dx<sub>w</sub>/λ<sub>x</sub>)<sup>2</sup> + (dy<sub>w</sub>/λ<sub>y</sub>)<sup>2</sup> + (dz<sub>rel</sub>/λ<sub>z</sub>)<sup>2</sup>]",
      meaning: "旧版经验距离缩放模型；仅用于历史配置复算。",
      defaults: "旧版默认 lambda_x=16，lambda_y=8，lambda_z=10，alpha=12。"
    }
  },
  spectrumU: {
    kaimal: {
      title: "Kaimal 顺风向风速谱",
      formula: "f*S_u(f)/u_*^2=200*(f*z/U)/(1+50*f*z/U)^(5/3)",
      formulaHtml: `
        <div class="paper-equation">
          <span class="frac"><span class="num">f S<sub>u</sub>(f)</span><span class="den">u<sub>*</sub><sup>2</sup></span></span>
          <span>=</span>
          <span class="frac"><span class="num">200 n</span><span class="den">(1 + 50 n)<sup>5/3</sup></span></span>
        </div>
        <div class="paper-equation">
          <span>n</span>
          <span>=</span>
          <span>f z / U(z)</span>
        </div>`,
      note: "u* 由参考风速、参考高度、粗糙度和 von Karman 常数按对数律反算。",
      meaning: "地表层 Kaimal 谱，适合普通强风随机风场工程近似。",
      defaults: "默认 z0=0.05 m，kappa=0.4，Davenport C=16；不是台风路径或阶段模型。"
    },
    legacy_kaimal: {
      title: "旧版 Iu/Lu Kaimal 谱",
      formula: "S_u(f)=4*sigma_u^2*(L_u/U)/(1+6*f*L_u/U)^(5/3)",
      formulaHtml: "S<sub>u</sub>(f) = 4 σ<sub>u</sub><sup>2</sup>(L<sub>u</sub>/U) / [1 + 6 f L<sub>u</sub>/U]<sup>5/3</sup>",
      meaning: "旧版经验谱，保留给历史配置复算。",
      defaults: "使用当前 Iu、Lu 和平均风速 U_mean。"
    },
    typhoon_kaimal: {
      title: "旧版低频增强 Kaimal 谱",
      formula: "S_u(f)=gain*4*sigma_u^2*(L_u,eff/U)/(1+6*f*L_u,eff/U)^(5/3)，L_u,eff=factor*L_u",
      formulaHtml: "S<sub>u</sub>(f) = gain · 4 σ<sub>u</sub><sup>2</sup>(L<sub>u,eff</sub>/U) / [1 + 6 f L<sub>u,eff</sub>/U]<sup>5/3</sup><br>L<sub>u,eff</sub> = factor · L<sub>u</sub>",
      meaning: "历史兼容分支。它只做低频能量放大，不是台风路径、气压场或阶段演化模型。",
      defaults: "当前默认增益=1，积分尺度系数=1。"
    },
    von_karman: {
      title: "顺风向 von Karman 谱",
      formula: "S_u(f)=4*sigma_u^2*(L_u/U)/(1+70.8*(f*L_u/U)^2)^(5/6)",
      formulaHtml: "S<sub>u</sub>(f) = 4 σ<sub>u</sub><sup>2</sup>(L<sub>u</sub>/U) / [1 + 70.8(fL<sub>u</sub>/U)<sup>2</sup>]<sup>5/6</sup>",
      meaning: "另一类常用连续湍流谱，低频和高频衰减形式与 Kaimal 不同。",
      defaults: "使用当前 Iu、Lu 和平均风速 U_mean。"
    },
    custom: {
      title: "用户自定义顺风向谱",
      formula: "S_u(f)=interp1(custom_u_freq, custom_u_su, f)",
      formulaHtml: "S<sub>u</sub>(f) = interp1(custom_u_freq, custom_u_su, f)",
      meaning: "按用户频率-谱值表插值。当前 WebUI 尚未开放自定义谱表输入。",
      defaults: "未提供自定义谱表时不建议选择。"
    }
  }
};

const LOAD_FORMULA_HELP = {
  full_quadratic: {
    title: "总风荷载",
    formula: "F_applied(t)=F_total(t)=0.5*rho*V(t)^2*K",
    formulaHtml: "F<sub>applied</sub>(t) = F<sub>total</sub>(t) = 0.5 rho V(t)<sup>2</sup> K",
    meaning: "随机风谱分支固定写入总风荷载；地形影响只进入平均风速和湍流强度，不再乘到最终荷载。"
  }
};

function clearAndDisableControl(id) {
  const node = $(id);
  if (!node) return;
  setControlDisabledState(node, true);
}

function enableTerrainControl(id, defaultValue = undefined) {
  const node = $(id);
  if (!node) return;
  setControlDisabledState(node, false);
  const hasNoValue = node.tagName === "SELECT" ? node.selectedIndex < 0 || node.value === "" : node.value === "";
  if (hasNoValue && defaultValue !== undefined) setControlValue(id, defaultValue);
}

function setControlsDisabled(ids, disabled) {
  ids.forEach((id) => {
    const node = $(id);
    if (node) setControlDisabledState(node, disabled);
  });
}

function markLoadSectionDisabled(sectionName, disabled) {
  const section = document.querySelector(`[data-load-section="${sectionName}"]`);
  if (section) section.classList.toggle("is-readonly-section", disabled);
}

function renderTerrainHelp() {
  const panel = $("terrainHelpPanel");
  if (!panel) return;
  const enabled = checkedValue("terrainEnabled");
  const elevation = enabled ? ($("elevationModel").value || TERRAIN_DEFAULTS.elevationModel) : "disabled";
  const shape = enabled ? ($("terrainShape").value || TERRAIN_DEFAULTS.terrainShape) : "";
  if (!enabled) {
    panel.innerHTML = `
      <h4>平坦地形 / 不启用地形修正</h4>
      <p>关闭“启用地形修正”后，程序内部按平地处理：h(x,y)=0，Topo_MU=Topo_Kq=Topo_KI=1。</p>
      <p><strong>填写方式：</strong>不需要填写高程模型、解析形状或规范修正参数；平均风剖面直接使用全局高度 Z。</p>
      <p><strong>示例：</strong>平地普通风工况只需关闭地形修正，并填写基本风速、风向、平均风剖面和随机风场参数。</p>
    `;
    translateElement(panel);
    return;
  }
  const elevationHelp = TERRAIN_HELP.elevation[elevation] || TERRAIN_HELP.elevation.case_linear;
  const shapeHelp = TERRAIN_HELP.shape[shape] || TERRAIN_HELP.shape.bell3d;
  const shapeBlock = elevation === "analytic" ? `
    <div class="terrain-help-block">
      <h5>${shapeHelp.title}</h5>
      <p><strong>作用：</strong>${shapeHelp.role}</p>
      <p><strong>填写：</strong>${shapeHelp.fields}</p>
      <p><strong>示例：</strong>${shapeHelp.example}</p>
    </div>
  ` : "";
  panel.innerHTML = `
    <div class="terrain-help-block">
      <h4>${elevationHelp.title}</h4>
      <p><strong>作用：</strong>${elevationHelp.role}</p>
      <p><strong>填写：</strong>${elevationHelp.fields}</p>
      <p><strong>示例：</strong>${elevationHelp.example}</p>
    </div>
    ${shapeBlock}
  `;
  translateElement(panel);
}

function renderWindModelHelp() {
  const panel = $("windModelHelpPanel");
  if (!panel) return;
  const model=canonicalWindCoherence($("coherenceType").value);
  const helpKey={davenport_physical_3d:"ma2020_davenport",davenport_weighted_wind_axes:"davenport_3d_root_coherence",anisotropic_length_scale:"davenport_anisotropic_zrel"}[model];
  const coh = model==="davenport_physical_3d" ? {
    title:languageText("Davenport 三维物理距离相干模型","Davenport physical three-dimensional distance coherence","Davenport 三維物理距離相干模型"),
    formulaHtml:"Γ<sub>ij</sub>(f)=exp[-α f r<sub>ij</sub>/Ū<sub>ij</sub>], r<sub>ij</sub>=‖x<sub>i</sub>−x<sub>j</sub>‖<sub>2</sub>",
    meaning:languageText("采用全局物理坐标的欧氏距离，不采用加权风轴距离。","Uses Euclidean separation in global physical coordinates, not weighted wind-axis distance.","採用全域物理座標的歐氏距離，不採用加權風軸距離。"),
    defaults:"α = "+$("cohAlpha").value
  } : WIND_MODEL_HELP.coherence[helpKey];
  if (!coh) throw new Error("Missing coherence formula documentation: "+model);
  const su = WIND_MODEL_HELP.spectrumU[$("spectrumU").value] || WIND_MODEL_HELP.spectrumU.kaimal;
  panel.innerHTML = [coh, su].map((item) => `
    <div class="terrain-help-block">
      <h5>${item.title}</h5>
      <p><strong>公式：</strong></p>${formulaBlock((item.formulaHtml || escapeHtml(item.formula)) + (item.note ? `<div class="paper-note">${item.note}</div>` : ""))}
      <p><strong>含义：</strong>${item.meaning}</p>
      <p><strong>默认：</strong>${item.defaults}</p>
    </div>
  `).join("");
  translateElement(panel);
}

function renderLoadFormulaHelp() {
  const panel = $("loadFormulaHelpPanel");
  if (!panel) return;
  const item = LOAD_FORMULA_HELP[$("loadFormula").value] || LOAD_FORMULA_HELP.full_quadratic;
  panel.innerHTML = `
    <h4>${item.title}</h4>
    <p><strong>公式：</strong></p>${formulaBlock(item.formulaHtml || escapeHtml(item.formula))}
    <p><strong>含义：</strong>${item.meaning}</p>
  `;
  translateElement(panel);
}

function readShieldingSettings() {
  return {
    shielding_mode: "none",
    shielding_front_factor: 1,
    shielding_middle_factor: 1,
    shielding_rear_factor: 1,
    shielding_apply_to: "tower_only"
  };
}

function updateTerrainControlState() {
  if ($("sourceType")?.value === "cfd_velocity") {
    setControlsDisabled(["terrainEnabled", ...TERRAIN_CONTROL_IDS], true);
    markLoadSectionDisabled("load-terrain", true);
    window.TLSTerrainWind?.sync();
  renderTerrainHelp();
    scheduleTerrainTowerPreview();
    return;
  }
  setControlsDisabled(["terrainEnabled"], false);
  markLoadSectionDisabled("load-terrain", false);
  const enabled = checkedValue("terrainEnabled");
  const foundationPadsChecked = $("terrainFoundationPadsEnabled")?.checked ?? false;
  const previous = {};
  TERRAIN_CONTROL_IDS.forEach((id) => {
    const node = $(id);
    if (!node) return;
    previous[id] = node.tagName === "SELECT" && node.selectedIndex < 0 ? "" : storedControlValue(rawValueFromInput(node));
  });
  const terrainDefault = (id) => previous[id] || TERRAIN_DEFAULTS[id];

  TERRAIN_CONTROL_IDS.forEach(clearAndDisableControl);
  if (!enabled) {
    window.TLSTerrainWind?.sync();
  renderTerrainHelp();
    scheduleTerrainTowerPreview();
    return;
  }

  enableTerrainControl("elevationModel", terrainDefault("elevationModel"));
  enableTerrainControl("terrainCodeModel", terrainDefault("terrainCodeModel"));
  enableTerrainControl("terrainZMin", "");
  enableTerrainControl("terrainFoundationPadsEnabled");
  setControlChecked("terrainFoundationPadsEnabled", foundationPadsChecked);
  if (foundationPadsChecked) {
    enableTerrainControl("terrainFoundationPadHalfWidth", terrainDefault("terrainFoundationPadHalfWidth"));
    enableTerrainControl("terrainFoundationTransitionWidth", terrainDefault("terrainFoundationTransitionWidth"));
  }

  const elevationModel = $("elevationModel").value || TERRAIN_DEFAULTS.elevationModel;
  const codeModel = $("terrainCodeModel").value || TERRAIN_DEFAULTS.terrainCodeModel;
  const usesNormGeometry = ["CN_GB50009", "HK2019", "EU_EN1991", "ASCE7", "AIJ"].includes(codeModel);

  if (elevationModel === "analytic") {
    enableTerrainControl("terrainShape", terrainDefault("terrainShape"));
    enableTerrainControl("terrainOrigin", terrainDefault("terrainOrigin"));
    enableTerrainControl("terrainRidgeAxisDeg", terrainDefault("terrainRidgeAxisDeg"));
    enableTerrainControl("terrainH", previous.terrainH);
    enableTerrainControl("terrainLx", previous.terrainLx);
    enableTerrainControl("terrainLy", previous.terrainLy);
  } else if (elevationModel === "custom_table") {
    enableTerrainControl("customElevationPoints", terrainDefault("customElevationPoints"));
    enableTerrainControl("customElevationMethod", terrainDefault("customElevationMethod"));
  }

  if (usesNormGeometry) {
    enableTerrainControl("terrainH", previous.terrainH);
    enableTerrainControl("terrainLu", previous.terrainLu);
    enableTerrainControl("terrainLd", previous.terrainLd);
    enableTerrainControl("terrainSlope", previous.terrainSlope);
    enableTerrainControl("terrainCrest", previous.terrainCrest);
  }

  if (codeModel === "CN_GB50009") {
    enableTerrainControl("terrainType", terrainDefault("terrainType"));
    enableTerrainControl("basinKq", terrainDefault("basinKq"));
    enableTerrainControl("valleyPassKq", terrainDefault("valleyPassKq"));
  } else if (codeModel === "HK2019") {
    enableTerrainControl("terrainSLocation", previous.terrainSLocation);
    enableTerrainControl("hkIvZ", terrainDefault("hkIvZ"));
  } else if (codeModel === "EU_EN1991") {
    enableTerrainControl("euS", previous.euS);
  } else if (codeModel === "ASCE7") {
    enableTerrainControl("asceExposure", terrainDefault("asceExposure"));
    enableTerrainControl("asceK1", previous.asceK1);
    enableTerrainControl("asceGamma", previous.asceGamma);
    enableTerrainControl("asceMuUpwind", previous.asceMuUpwind);
    enableTerrainControl("asceMuDownwind", previous.asceMuDownwind);
  } else if (codeModel === "AIJ") {
    enableTerrainControl("aijC1", previous.aijC1);
    enableTerrainControl("aijC2", previous.aijC2);
    enableTerrainControl("aijC3", previous.aijC3);
    enableTerrainControl("aijEI", previous.aijEI);
  } else if (codeModel === "manual") {
    enableTerrainControl("terrainFactorType", terrainDefault("terrainFactorType"));
    const factorType = $("terrainFactorType").value || TERRAIN_DEFAULTS.terrainFactorType;
    if (factorType === "mean_speed_multiplier") enableTerrainControl("manualMU", terrainDefault("manualMU"));
    else enableTerrainControl("manualKq", terrainDefault("manualKq"));
    enableTerrainControl("manualKI", terrainDefault("manualKI"));
  } else if (codeModel === "custom_table") {
    enableTerrainControl("terrainFactorType", terrainDefault("terrainFactorType"));
    enableTerrainControl("customFactorPoints", previous.customFactorPoints);
    enableTerrainControl("customFactorMethod", terrainDefault("customFactorMethod"));
  }
  window.TLSTerrainWind?.sync();
  renderTerrainHelp();
  scheduleTerrainTowerPreview();
}

function applyLoadPreset(preset) {
  if (preset === "plain-wind") {
    setControlChecked("terrainEnabled", false);
    setControlValue("elevationModel", "flat");
    setControlValue("terrainCodeModel", "none");
    setControlValue("terrainFactorType", "pressure_multiplier");
    setControlValue("terrainType", "flat");
    setControlValue("windConfig", "wind_config_demo_flat_cn.m");
    updateTerrainControlState();
    return;
  }
  if (preset === "mountain-wind") {
    setControlChecked("terrainEnabled", true);
    setControlValue("elevationModel", "case_linear");
    setControlValue("terrainCodeModel", "CN_GB50009");
    setControlValue("terrainFactorType", "pressure_multiplier");
    setControlValue("terrainType", "peak");
    setControlValue("windConfig", "wind_config_demo_mountain_cn.m");
    updateTerrainControlState();
  }
}

function setTranslatedElementText(node, text) {
  if (!node) return;
  node.textContent = text;
  if (node.firstChild && originalText.has(node.firstChild)) originalText.delete(node.firstChild);
  translateElement(node);
}

function setRowVisible(id, visible) {
  const row = $(id);
  if (row) row.style.display = visible ? "" : "none";
}

function setControlsReadonly(ids, readonly) {
  ids.forEach((id) => {
    const node = $(id);
    if (!node) return;
    setControlDisabledState(node, !!readonly);
  });
}

function updateLoadActionParameterState() {
  const isCfd = $("sourceType")?.value === "cfd_velocity";
  ["loadFormulaRow"].forEach((id) => {
    setRowVisible(id, !isCfd);
  });
  setControlsReadonly([
    "gustTower", "gustConductor", "gustGround", "gustInsulator",
    "conductorCd", "smallDiameterCd", "groundCd", "insulatorCd", "smallDiameterLimit"
  ], false);
  setTranslatedElementText(
    $("loadBranchParameterHelp"),
    "两种风速来源共用所选气动参数集。规范系数仍使用研究面积近似；完整逐杆截面方向投影尚未实现。"
  );
}

function setWindSourceType(type) {
  const isCfd = type === "cfd_velocity";
  setControlValue("sourceType", isCfd ? "cfd_velocity" : "stochastic_code");
  const cfdLoadMode = $("cfdLoadMode");
  if (cfdLoadMode && !["code_equivalent_instant_horizontal", "code_equivalent_instant_3d"].includes(cfdLoadMode.value)) {
    cfdLoadMode.value = "code_equivalent_instant_horizontal";
  }
  const cfdPanel = $("cfdWindPanel");
  const simPanel = $("simWindPanel");
  if (cfdPanel) cfdPanel.style.display = isCfd ? "" : "none";
  if (simPanel) simPanel.style.display = isCfd ? "none" : "";
  $("chooseCfdWind")?.classList.toggle("active", isCfd);
  $("chooseSimWind")?.classList.toggle("active", !isCfd);
  setControlsDisabled(SIM_WIND_CONTROL_IDS, isCfd);
  setControlsDisabled(["cfdWindFile", "cfdPointSelect", "cfdLoadMode"], !isCfd);
  document.querySelectorAll("[data-load-preset]").forEach((button) => {
    setControlDisabledState(button, isCfd, false);
  });
  markLoadSectionDisabled("load-random", isCfd);
  updateTerrainControlState();
  const info = $("cfdPointInfo");
  if (info && isCfd && !cfdWindPoints.length) {
    setTranslatedElementText(info, "请上传 CFD 风速时程文件。点位自动采用等效荷载点文件中的顺序。");
  }
  updateStochasticWindModeState();
  updateLoadActionParameterState();
}

function setRandomWindCaseType(type) {
  window.TLSTerrainWind?.rememberWindDirection();
  const allowed = new Set(["normal_strong_wind", "typhoon", "typhoon_full_process"]);
  const selected = allowed.has(type) ? type : "normal_strong_wind";
  setControlValue("windCaseType", selected);
  document.querySelectorAll("[data-wind-case]").forEach((button) => {
    button.classList.toggle("active", button.dataset.windCase === selected);
  });
  document.querySelectorAll("[data-wind-case-panel]").forEach((panel) => {
    panel.style.display = panel.dataset.windCasePanel === selected ? "" : "none";
  });
  if (selected === "normal_strong_wind") {
    setControlValue("coherenceType", "davenport");
    setControlValue("spectrumU", "kaimal");
    setControlValue("lambdaX", "1");
    setControlValue("lambdaY", "1");
    setControlValue("lambdaZ", "1");
    setControlValue("typhoonGain", "1");
    setControlValue("typhoonLuFactor", "1");
  }
  updateBasicWindPanelState();
  updateHollandTrackModeState();
  renderWindModelHelp();
  window.TLSTerrainWind?.switchWindDirection(selected);
}

function updateBasicWindPanelState() {
  const type = $("windCaseType")?.value || "normal_strong_wind";
  const normal = type === "normal_strong_wind";
  const typhoonLoglaw = type === "typhoon" && ($("typhoonProfileModel")?.value || "") === "loglaw_scaled";
  const hollandLoglaw = type === "typhoon_full_process" && ($("hollandProfileModel")?.value || "") === "loglaw_scaled";
  const meanProfile = $("meanProfile")?.value || "loglaw";
  const visibleRows = {
    theta: true,
    u_ref: normal,
    mean_profile: normal,
    z_ref: normal || typhoonLoglaw || hollandLoglaw,
    z0: normal || typhoonLoglaw || hollandLoglaw,
    kappa: normal,
    alpha_power: normal && meanProfile === "powerlaw"
  };
  document.querySelectorAll("[data-basic-wind-row]").forEach((row) => {
    const key = row.dataset.basicWindRow;
    row.style.display = visibleRows[key] ? "" : "none";
  });
  const label = $("thetaDegLabel");
  const help = $("thetaDegHelp");
  if (label && help) {
    if (type === "typhoon") {
      label.textContent = "阶段风向 deg";
      help.textContent = "五阶段台风当前阶段的固定风向角。";
    } else if (type === "typhoon_full_process") {
      label.textContent = "初始风点方向 deg";
      help.textContent = "台风全过程用于生成等效风点和初始方向标识；实际平均风向由路径模型随时间计算。";
    } else {
      label.textContent = "风向 deg";
      help.textContent = languageText("风吹向角 θ：从全局 +X 逆时针计量；0° 沿 +X，90° 沿 +Y。", "Flow-to angle θ: counterclockwise from global +X; 0° along +X, 90° along +Y.", "風吹向角 θ：從全域 +X 逆時針計量；0° 沿 +X，90° 沿 +Y。");
    }
    if (originalText.has(label.firstChild)) originalText.delete(label.firstChild);
    if (originalText.has(help.firstChild)) originalText.delete(help.firstChild);
    translateElement(label);
    translateElement(help);
  }
}

function updateHollandTrackModeState() {
  const mode = $("hollandTrackMode")?.value || "straight";
  document.querySelectorAll("[data-holland-track-row='straight']").forEach((row) => {
    row.style.display = mode === "straight" ? "" : "none";
  });
  document.querySelectorAll("[data-holland-track-row='csv']").forEach((row) => {
    row.style.display = mode === "csv" ? "" : "none";
  });
}

function renderTowerWindLevelHelp() {
  const panel = $("towerWindLevelHelp");
  if (!panel) return;
  panel.innerHTML = `
    <div class="terrain-help-block">
      <h4>填写规则</h4>
      <p>适用范围选择“全部塔”时，对所有塔使用同一组分段高程；选择“指定塔”时，对象名称填写塔位与端点表中的塔名，例如 T1、T2；选择“指定塔型”时，对象名称填写塔型名称，例如 tower_ref_liu。</p>
      <p>分段高程使用塔局部 z 坐标，单位 m，可用空格、逗号或分号分隔。程序会自动加入塔底和塔顶，只需要填写内部控制高程也可以。</p>
      <h5>示例</h5>
      <p>全部塔相同：适用范围=全部塔，对象名称留空，分段高程=10 20 35 50。</p>
      <p>各塔不同：第一行指定塔 T1，高程=8 18 30 45；第二行指定塔 T2，高程=12 24 38 52。</p>
    </div>`;
  translateElement(panel);
}

function towerWindLevelOptionLists() {
  const detail = modelDraft?.model_detail || collectModelDetails();
  const towerNames = [...new Set((detail.chainPointRows || [])
    .filter((row) => row.kind === "tower")
    .map((row) => String(row.point_name || "").trim())
    .filter(Boolean))];
  const templateNames = [...new Set([
    ...(detail.templateRows || []).map((row) => String(row.template_name || "").trim()),
    ...(detail.chainPointRows || []).filter((row) => row.kind === "tower").map((row) => String(row.template_name || "").trim()),
    ...towerTypes.map((row) => String(row.name || "").trim())
  ].filter(Boolean))];
  return {towerNames, templateNames};
}

function setTowerWindTargetControl(tr, value = "") {
  const scope = tr.querySelector('[data-field="scope"]')?.value || "all";
  const targetCell = tr.querySelector("[data-target-cell]");
  if (!targetCell) return;
  if (scope === "all") {
    targetCell.innerHTML = `<input data-field="target" value="" placeholder="全部塔" disabled>`;
  } else {
    const {towerNames, templateNames} = towerWindLevelOptionLists();
    const options = scope === "tower" ? towerNames : templateNames;
    const label = scope === "tower" ? "选择塔名" : "选择塔型";
    const current = value || options[0] || "";
    targetCell.innerHTML = `
      <select data-field="target" aria-label="${label}">
        ${options.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("")}
      </select>`;
    const select = targetCell.querySelector("select");
    if (current && !options.includes(current)) {
      select.insertAdjacentHTML("afterbegin", `<option value="${escapeHtml(current)}">${escapeHtml(current)}</option>`);
    }
    select.value = current;
  }
  targetCell.querySelectorAll("input, select").forEach((node) => {
    node.addEventListener("focus", renderTowerWindLevelHelp);
    node.addEventListener("click", renderTowerWindLevelHelp);
  });
  translateElement(targetCell);
}

function addTowerWindLevelRow(row = {}) {
  const body = $("towerWindLevelBody");
  if (!body) return;
  const tr = document.createElement("tr");
  const scope = row.scope || "all";
  tr.innerHTML = `
    <td>
      <select data-field="scope">
        <option value="all">全部塔</option>
        <option value="tower">指定塔</option>
        <option value="template">指定塔型</option>
      </select>
    </td>
    <td data-target-cell></td>
    <td><input data-field="levels" value="${escapeHtml(row.levels || "")}" placeholder="10 20 35 50"></td>
    <td><button class="secondary compact" type="button" data-remove-row>删除</button></td>`;
  body.appendChild(tr);
  const scopeSelect = tr.querySelector('[data-field="scope"]');
  scopeSelect.value = scope;
  setTowerWindTargetControl(tr, row.target || "");
  scopeSelect.onchange = () => setTowerWindTargetControl(tr);
  tr.querySelectorAll("input, select").forEach((node) => {
    node.addEventListener("focus", renderTowerWindLevelHelp);
    node.addEventListener("click", renderTowerWindLevelHelp);
  });
  tr.querySelector("[data-remove-row]").onclick = () => {
    tr.remove();
    if (!body.children.length) addTowerWindLevelRow();
  };
  renderTowerWindLevelHelp();
  translateElement(tr);
}

function collectTowerWindLevelRows() {
  const body = $("towerWindLevelBody");
  if (!body) return [];
  const rows = [];
  body.querySelectorAll("tr").forEach((tr) => {
    const scope = tr.querySelector('[data-field="scope"]')?.value || "all";
    const target = tr.querySelector('[data-field="target"]')?.value.trim() || "";
    const levels = tr.querySelector('[data-field="levels"]')?.value.trim() || "";
    if (!levels) return;
    rows.push({scope, target, levels});
  });
  return rows;
}

function buildCaseOverrideForTowerWindLevels(rows) {
  if (!rows.length) return null;
  if (!modelDraft || !Object.keys(modelDraft).length || modelDirty) {
    throw new Error(translateText("填写塔身风荷载分段高程后，请先保存建模参数，再生成风荷载。"));
  }
  const mode = modelDraft.case_mode || "system";
  if (!["system", "generated"].includes(mode)) {
    throw new Error(translateText("塔身风荷载分段高程当前仅支持 WebUI 生成的塔线体系工况。"));
  }
  const detail = {...(modelDraft.model_detail || {}), towerWindLevelRows: rows};
  const payload = {
    case_mode: "generated",
    project_name: modelDraft.project_name,
    model_name: modelDraft.model_name,
    model_detail: detail
  };
  Object.assign(payload, deriveGeometry(detail));
  return payload;
}

function parseNumericTable(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return [];
  const splitLine = (line) => line.split(/[,\t ]+/).map((cell) => cell.trim()).filter(Boolean);
  const first = splitLine(lines[0]);
  const hasHeader = first.some((cell) => Number.isNaN(Number(cell)));
  const headers = hasHeader ? first.map((h) => h.toLowerCase()) : [];
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const indexOf = (names, fallback) => {
    for (const name of names) {
      const idx = headers.indexOf(name);
      if (idx >= 0) return idx;
    }
    return fallback;
  };
  const ix = indexOf(["x", "coord_x", "px"], 0);
  const iy = indexOf(["y", "coord_y", "py"], 1);
  const iz = indexOf(["z", "coord_z", "height"], 2);
  const iu = indexOf(["u", "ux", "vx", "speed_x"], 3);
  const iv = indexOf(["v", "uy", "vy", "speed_y"], 4);
  const iw = indexOf(["w", "uz", "vz", "speed_z"], 5);
  return dataLines.map((line, i) => {
    const cells = splitLine(line).map(Number);
    if (cells.length < 3 || cells.some((value) => Number.isNaN(value))) return null;
    const u = cells[iu] || 0;
    const v = cells[iv] || 0;
    const w = cells[iw] || 0;
    return {id: i + 1, x: cells[ix] || 0, y: cells[iy] || 0, z: cells[iz] || 0, u, v, w, speed: Math.hypot(u, v, w)};
  }).filter(Boolean);
}

function parseCfdVelocityTimeseries(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return {times: [], pointCount: 0, sampleCount: 0, columns: [], valid: false};
  const splitLine = (line) => line.split(/[,\t ]+/).map((cell) => cell.trim()).filter(Boolean);
  const first = splitLine(lines[0]);
  const hasHeader = first.some((cell) => Number.isNaN(Number(cell)));
  const columns = hasHeader ? first : ["time", ...first.slice(1).map((_, i) => `P${String(Math.floor(i / 3) + 1).padStart(3, "0")}_${["u", "v", "w"][i % 3]}`)];
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const rows = dataLines.map((line) => splitLine(line).map(Number)).filter((row) => row.length && row.every(Number.isFinite));
  const velocityColumnCount = Math.max(columns.length - 1, 0);
  const pointCount = Math.floor(velocityColumnCount / 3);
  const times = rows.map((row) => row[0]).filter(Number.isFinite);
  return {
    times,
    pointCount,
    sampleCount: rows.length,
    columns,
    valid: rows.length > 0 && velocityColumnCount > 0 && velocityColumnCount % 3 === 0,
    dt: times.length > 1 ? times[1] - times[0] : 0,
    duration: times.length ? times[times.length - 1] - times[0] : 0
  };
}

function parseCfdVelocityHeader(text) {
  const firstLine = String(text || "").split(/\r?\n/).find((line) => line.trim());
  if (!firstLine) return {pointCount: 0, columns: [], valid: false};
  const splitLine = (line) => line.split(/[,\t ]+/).map((cell) => cell.trim()).filter(Boolean);
  const first = splitLine(firstLine);
  const hasHeader = first.some((cell) => Number.isNaN(Number(cell)));
  const columns = hasHeader ? first : ["time", ...first.slice(1).map((_, i) => `P${String(Math.floor(i / 3) + 1).padStart(3, "0")}_${["u", "v", "w"][i % 3]}`)];
  const velocityColumnCount = Math.max(columns.length - 1, 0);
  return {
    pointCount: Math.floor(velocityColumnCount / 3),
    columns,
    valid: velocityColumnCount > 0 && velocityColumnCount % 3 === 0
  };
}

async function uploadCfdWindFile(file) {
  ensureProject();
  const res = await fetch(`/api/projects/${currentProject}/loads/cfd-file?filename=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: {"Content-Type": "application/octet-stream"},
    body: file
  });
  const data = await res.json();
  if (!res.ok) throw new Error(localizeApiError(data.error || data.message || res.statusText, res.status));
  return data;
}

function restoreProjectCfdWindFile(project) {
  const record = project?.last_cfd_file;
  const savedPath = String(record?.saved_path || record?.path || "").trim();
  cfdWindFileData = savedPath ? {
    filename: record.filename || savedPath.split(/[\\/]/).pop() || "cfd_velocity.csv",
    saved_path: savedPath,
    size: Number(record.size) || 0,
    point_count: Number(record.point_count) || 0
  } : null;
  const fileName = $("cfdWindFileName");
  if (fileName) fileName.textContent = cfdWindFileData?.filename || translateText("未选择文件");
  const info = $("cfdPointInfo");
  if (info && cfdWindFileData) {
    setLocalizedElementText(
      info,
      `已恢复当前项目中的 CFD 风速文件：${cfdWindFileData.filename}。`,
      `Restored the CFD velocity file saved in this project: ${cfdWindFileData.filename}.`
    );
  }
}

function setCfdWindUploadBusy(busy) {
  document.querySelectorAll('[data-action="load-wind"]').forEach((button) => {
    button.disabled = Boolean(busy);
  });
  setControlDisabledState($("cfdWindFile"), Boolean(busy), false);
}

async function loadEquivalentLoadPointsForCfd() {
  ensureProject();
  const data = await api(`/api/projects/${currentProject}/wind-preview?geometry_only=1`);
  try {
    if (!(data.geometry?.towers?.length || data.geometry?.wires?.length) && modelDraft && Object.keys(modelDraft).length && !modelDirty) {
      data.geometry = await api("/api/model-preview", {
        method: "POST",
        body: JSON.stringify(modelPayload())
      });
    }
  } catch (err) {
    console.warn("CFD equivalent load point geometry preview skipped:", err.message);
  }
  const points = data.points || [];
  const sourceGroupSize = Number(data.point_config?.ne_per_group ?? data.point_config?.wind_detail?.ne_per_group);
  if (Number.isInteger(sourceGroupSize) && sourceGroupSize > 0) {
    setControlValue("nePerGroup", String(sourceGroupSize));
  }
  const select = $("cfdPointSelect");
  if (select) {
    select.innerHTML = "";
    points.slice(0, 1000).forEach((point, index) => {
      const option = document.createElement("option");
      option.value = String(index + 1);
      option.textContent = `${formatLoadPointLabel(point, index)} ${point.type || ""} x=${formatNumber(point.x)} y=${formatNumber(point.y)} z=${formatNumber(point.z)}`;
      select.appendChild(option);
    });
  }
  await renderWindLoadPreview3d(points, {...data, container_id: "cfdLoadPointPreview3d", info_id: ""});
  return {points, pointFile: data.point_file || ""};
}

function formatLoadPointLabel(point, index = 0) {
  const raw = String(point?.label ?? point?.PointID ?? point?.id ?? index + 1).trim();
  if (/^p\d+$/i.test(raw)) return raw.toUpperCase().replace(/^P(\d+)$/i, (_, n) => `P${String(Number(n)).padStart(3, "0")}`);
  if (/^\d+$/.test(raw)) return `P${String(Number(raw)).padStart(3, "0")}`;
  return raw || `P${String(index + 1).padStart(3, "0")}`;
}

function formatNumber(value, digits = 4) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "";
  if (Math.abs(num) >= 1000 || (Math.abs(num) > 0 && Math.abs(num) < 0.001)) return num.toExponential(3);
  return num.toFixed(digits).replace(/\.?0+$/, "");
}

function chartReadout(canvas) {
  const panel = canvas?.closest?.(".chart-panel");
  if (!panel) return null;
  let readout = panel.querySelector(".chart-readout");
  if (!readout) {
    readout = document.createElement("div");
    readout.className = "chart-readout";
    readout.textContent = translateText("点击图中数据点查看数值。");
    panel.appendChild(readout);
  }
  return readout;
}

function setChartReadout(canvas, text) {
  const readout = chartReadout(canvas);
  if (readout) readout.textContent = text;
}

function drawPointCanvas(canvas, points, options = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const palette = chartPalette();
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);
  if (!points.length) {
    ctx.fillStyle = palette.muted;
    ctx.font = "14px sans-serif";
    ctx.fillText(translateText(options.emptyText || "没有可显示的数据。"), 24, 32);
    return;
  }
  const xs = points.map((p) => Number(p.x) || 0);
  const zs = points.map((p) => Number(p.z) || 0);
  const values = points.map((p) => Number(options.value ? p[options.value] : p.speed) || 0);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const maxV = Math.max(...values, 1);
  const pad = 42;
  const xAt = (x) => pad + ((x - minX) / Math.max(maxX - minX, 1)) * (width - pad * 2);
  const yAt = (z) => height - pad - ((z - minZ) / Math.max(maxZ - minZ, 1)) * (height - pad * 2);
  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, height - pad);
  ctx.lineTo(width - pad, height - pad);
  ctx.moveTo(pad, height - pad);
  ctx.lineTo(pad, pad);
  ctx.stroke();
  const hits = [];
  points.forEach((point, i) => {
    const value = values[i];
    const ratio = Math.min(Math.max(value / maxV, 0), 1);
    const r = 4 + ratio * 10;
    const cx = xAt(Number(point.x) || 0);
    const cy = yAt(Number(point.z) || 0);
    ctx.beginPath();
    ctx.fillStyle = `rgb(${Math.round(30 + ratio * 210)}, ${Math.round(120 - ratio * 60)}, ${Math.round(180 - ratio * 100)})`;
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    hits.push({x: cx, y: cy, r: Math.max(r + 4, 9), point, value});
  });
  ctx.fillStyle = palette.text;
  ctx.font = "13px sans-serif";
  ctx.fillText(translateText(options.title || "点位示意图"), pad, 24);
  ctx.fillStyle = palette.muted;
  ctx.fillText("X", width - pad + 12, height - pad + 4);
  ctx.fillText("Z", pad - 4, pad - 14);
  setChartReadout(canvas, translateText("点击图中数据点查看数值。"));
  canvas.onclick = (event) => {
    const rect = canvas.getBoundingClientRect();
    const mx = (event.clientX - rect.left) * (canvas.width / Math.max(rect.width, 1));
    const my = (event.clientY - rect.top) * (canvas.height / Math.max(rect.height, 1));
    let best = null;
    hits.forEach((hit) => {
      const d = Math.hypot(mx - hit.x, my - hit.y);
      if (d <= hit.r && (!best || d < best.d)) best = {...hit, d};
    });
    if (!best) return;
    const p = best.point;
    setChartReadout(canvas, `P${p.id ?? ""}  X=${formatNumber(p.x)}  Y=${formatNumber(p.y)}  Z=${formatNumber(p.z)}  ${options.value || "value"}=${formatNumber(best.value)}`);
  };
}

function drawLineChart(canvas, series, options = {}) {
  const ctx = canvas.getContext("2d");
  const palette = chartPalette();
  const width = canvas.width = canvas.clientWidth || canvas.width;
  const height = canvas.height = canvas.clientHeight || canvas.height;
  ctx.clearRect(0, 0, width, height);
  const pad = 46;
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = palette.grid;
  ctx.strokeRect(pad, 24, width - pad - 18, height - pad - 28);
  const all = series.flatMap((s) => s.data).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!all.length) {
    ctx.fillStyle = palette.muted;
    ctx.fillText(translateText(options.emptyText || "没有可显示的数据。"), pad, 36);
    return;
  }
  let xMin = Math.min(...all.map((p) => p.x));
  let xMax = Math.max(...all.map((p) => p.x));
  const logY = Boolean(options.logY);
  const yValues = all.map((p) => p.y).filter((value) => !logY || value > 0);
  let yMin = Math.min(...yValues);
  let yMax = Math.max(...yValues);
  if (xMax === xMin) xMax = xMin + 1;
  if (yMax === yMin) { yMax += 1; yMin -= 1; }
  const sx = (x) => pad + (x - xMin) / (xMax - xMin) * (width - pad - 18);
  const yScale = (y) => logY ? Math.log10(Math.max(y, 1.0e-16)) : y;
  const yMinScaled = yScale(yMin);
  const yMaxScaled = yScale(yMax);
  const sy = (y) => height - pad - (yScale(y) - yMinScaled) / Math.max(yMaxScaled - yMinScaled, 1.0e-12) * (height - pad - 28);
  const hits = [];
  series.forEach((s) => {
    ctx.strokeStyle = s.color || "#2563eb";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    const hitStep = Math.max(1, Math.ceil(s.data.length / 260));
    s.data.forEach((p, i) => {
      const x = sx(p.x), y = sy(p.y);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      if (i % hitStep === 0) hits.push({x, y, point: p, series: s});
    });
    ctx.stroke();
  });
  ctx.fillStyle = palette.text;
  ctx.font = "13px sans-serif";
  ctx.fillText(translateText(options.title || ""), pad, 16);
  let lx = pad;
  series.forEach((s) => {
    ctx.fillStyle = s.color || "#2563eb";
    ctx.fillRect(lx, height - 18, 12, 3);
    ctx.fillStyle = palette.muted;
    ctx.fillText(translateText(s.name || ""), lx + 16, height - 14);
    lx += 120;
  });
  setChartReadout(canvas, translateText("点击曲线查看最近数据点。"));
  canvas.onclick = (event) => {
    const rect = canvas.getBoundingClientRect();
    const mx = (event.clientX - rect.left) * (canvas.width / Math.max(rect.width, 1));
    const my = (event.clientY - rect.top) * (canvas.height / Math.max(rect.height, 1));
    let best = null;
    hits.forEach((hit) => {
      const d = Math.hypot(mx - hit.x, my - hit.y);
      if (!best || d < best.d) best = {...hit, d};
    });
    if (!best || best.d > 24) return;
    const p = best.point;
    setChartReadout(canvas, `${translateText(best.series.name || "")}: x=${formatNumber(p.x)}  y=${formatNumber(p.y)}`);
  };
}

function drawWindDiagnosticChart(canvas, series, options = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const palette = chartPalette();
  const width = canvas.width = canvas.clientWidth || canvas.width;
  const height = canvas.height = canvas.clientHeight || canvas.height;
  const title = translateText(String(options.title || ""));
  const xLabel = translateText(String(options.xLabel || "x"));
  const yLabel = translateText(String(options.yLabel || "y"));
  const xName = translateText(String(options.xName || "x"));
  const yName = translateText(String(options.yName || "y"));
  const xUnit = String(options.xUnit || "");
  const yUnit = String(options.yUnit || "");
  const all = series.flatMap((s) => s.data || []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);
  if (!all.length) {
    ctx.fillStyle = palette.muted;
    ctx.font = "13px sans-serif";
    ctx.fillText(translateText("没有可显示的数据。"), 24, 34);
    setChartReadout(canvas, translateText("没有可显示的数据。"));
    return;
  }

  const legendHeight = 22 * Math.max(series.length, 1) + 14;
  const right = 24;
  const top = 34;
  const bottom = 54 + legendHeight;
  let xMin = Number.isFinite(Number(options.xMin)) ? Number(options.xMin) : Math.min(...all.map((p) => p.x));
  let xMax = Number.isFinite(Number(options.xMax)) ? Number(options.xMax) : Math.max(...all.map((p) => p.x));
  const logY = Boolean(options.logY);
  const yValues = all.map((p) => p.y).filter((value) => !logY || value > 0);
  let yMin = Math.min(...yValues);
  let yMax = Math.max(...yValues);
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
    yMin = 1.0e-16;
    yMax = 1;
  }
  if (xMax === xMin) xMax = xMin + 1;
  if (yMax === yMin) {
    yMax += Math.abs(yMax || 1) * 0.05;
    yMin -= Math.abs(yMin || 1) * 0.05;
  }
  if (logY) yMin = Math.max(yMin, 1.0e-16);
  const yScale = (value) => logY ? Math.log10(Math.max(value, 1.0e-16)) : value;
  const yMinScaled = yScale(yMin);
  const yMaxScaled = yScale(yMax);
  ctx.font = "11px sans-serif";
  const yTickLabels = Array.from({length: 5}, (_, i) => {
    const scaled = yMinScaled + ((yMaxScaled - yMinScaled) * i) / 4;
    const yValue = logY ? Math.pow(10, scaled) : scaled;
    return formatNumber(yValue, 3);
  });
  const yTickWidth = Math.max(...yTickLabels.map((label) => ctx.measureText(label).width), 0);
  const requestedLeft = Number(options.padLeft || 0);
  const left = Math.max(requestedLeft, Math.ceil(yTickWidth) + 58, 92);
  const plotLeft = left;
  const plotTop = top;
  const plotRight = width - right;
  const plotBottom = height - bottom;
  const plotWidth = Math.max(plotRight - plotLeft, 1);
  const plotHeight = Math.max(plotBottom - plotTop, 1);
  const sx = (x) => plotLeft + ((x - xMin) / (xMax - xMin)) * plotWidth;
  const sy = (y) => plotBottom - ((yScale(y) - yMinScaled) / Math.max(yMaxScaled - yMinScaled, 1.0e-12)) * plotHeight;

  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1;
  ctx.strokeRect(plotLeft, plotTop, plotWidth, plotHeight);
  ctx.font = "11px sans-serif";
  ctx.fillStyle = palette.muted;
  ctx.textAlign = "center";
  for (let i = 0; i <= 4; i++) {
    const x = plotLeft + (plotWidth * i) / 4;
    const xValue = xMin + ((xMax - xMin) * i) / 4;
    ctx.strokeStyle = palette.gridSoft;
    ctx.beginPath();
    ctx.moveTo(x, plotTop);
    ctx.lineTo(x, plotBottom);
    ctx.stroke();
    ctx.fillStyle = palette.muted;
    ctx.fillText(formatNumber(xValue, 3), x, plotBottom + 16);
  }
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const y = plotBottom - (plotHeight * i) / 4;
    ctx.strokeStyle = palette.gridSoft;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.fillStyle = palette.muted;
    ctx.fillText(yTickLabels[i], plotLeft - 10, y + 4);
  }
  ctx.textAlign = "left";

  const hits = [];
  series.forEach((s) => {
    const data = (s.data || []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    ctx.strokeStyle = s.color || "#2563eb";
    ctx.lineWidth = 1.7;
    ctx.setLineDash(s.dash || []);
    ctx.beginPath();
    const hitStep = Math.max(1, Math.ceil(data.length / 300));
    data.forEach((p, i) => {
      const x = sx(p.x);
      const y = sy(p.y);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      if (i % hitStep === 0) hits.push({x, y, point: p, series: s});
    });
    ctx.stroke();
  });
  ctx.setLineDash([]);

  ctx.fillStyle = palette.text;
  ctx.font = "13px sans-serif";
  ctx.fillText(title, plotLeft, 20);
  ctx.fillStyle = palette.muted;
  ctx.font = "12px sans-serif";
  ctx.fillText(xLabel, plotLeft + Math.max(plotWidth / 2 - 48, 0), height - legendHeight - 18);
  ctx.save();
  ctx.translate(18, plotTop + plotHeight / 2 + 18);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.fillText(yLabel, 0, 0);
  ctx.restore();
  ctx.textAlign = "left";

  const legendTop = height - legendHeight + 4;
  ctx.fillStyle = palette.readout;
  ctx.fillRect(plotLeft - 6, legendTop, Math.max(plotWidth, 1), legendHeight - 8);
  series.forEach((s, index) => {
    const y = legendTop + 18 + index * 20;
    ctx.strokeStyle = s.color || "#2563eb";
    ctx.lineWidth = 2;
    ctx.setLineDash(s.dash || []);
    ctx.beginPath();
    ctx.moveTo(plotLeft, y - 4);
    ctx.lineTo(plotLeft + 16, y - 4);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = palette.muted;
    ctx.font = "12px sans-serif";
    ctx.fillText(translateText(String(s.name || "")), plotLeft + 22, y);
  });

  setChartReadout(canvas, translateText("点击曲线查看最近数据点。"));
  canvas.onclick = (event) => {
    const rect = canvas.getBoundingClientRect();
    const mx = (event.clientX - rect.left) * (canvas.width / Math.max(rect.width, 1));
    const my = (event.clientY - rect.top) * (canvas.height / Math.max(rect.height, 1));
    let best = null;
    hits.forEach((hit) => {
      const d = Math.hypot(mx - hit.x, my - hit.y);
      if (!best || d < best.d) best = {...hit, d};
    });
    if (!best || best.d > 24) return;
    const p = best.point;
    setChartReadout(canvas, `${translateText(String(best.series.name || ""))}: ${xName}=${formatNumber(p.x)}${xUnit ? " " + xUnit : ""}  ${yName}=${formatNumber(p.y)}${yUnit ? " " + yUnit : ""}`);
  };
}

function nextLowerPow2(n) {
  return 2 ** Math.floor(Math.log2(Math.max(1, n)));
}

function hannWindow(n) {
  return Array.from({length: n}, (_, i) => 0.5 * (1 - Math.cos(2 * Math.PI * i / Math.max(n - 1, 1))));
}

function meanOf(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function estimatePsd(values, dt, maxBins = 160) {
  const clean = values.map(Number).filter(Number.isFinite);
  if (clean.length < 16 || !(dt > 0)) return [];
  const segmentLength = Math.min(512, nextLowerPow2(clean.length));
  if (segmentLength < 16) return [];
  const step = Math.max(Math.floor(segmentLength / 2), 1);
  const win = hannWindow(segmentLength);
  const winScale = win.reduce((sum, value) => sum + value * value, 0);
  const sums = Array.from({length: Math.min(maxBins, Math.floor(segmentLength / 2)) + 1}, () => 0);
  let count = 0;
  for (let start = 0; start + segmentLength <= clean.length; start += step) {
    const segment = clean.slice(start, start + segmentLength);
    const mean = meanOf(segment);
    for (let k = 1; k < sums.length; k++) {
      let re = 0, im = 0;
      for (let t = 0; t < segmentLength; t++) {
        const angle = -2 * Math.PI * k * t / segmentLength;
        const v = (segment[t] - mean) * win[t];
        re += v * Math.cos(angle);
        im += v * Math.sin(angle);
      }
      sums[k] += (2 * dt / Math.max(winScale, 1.0e-12)) * (re * re + im * im);
    }
    count += 1;
  }
  if (!count) return [];
  const out = [];
  for (let k = 1; k < sums.length; k++) {
    out.push({x: k / (segmentLength * dt), y: Math.max(sums[k] / count, 1.0e-16)});
  }
  return out;
}

function estimateCoherence(aValues, bValues, dt, maxBins = 160) {
  const nClean = Math.min(aValues.length, bValues.length);
  const aClean = aValues.slice(0, nClean).map(Number);
  const bClean = bValues.slice(0, nClean).map(Number);
  if (nClean < 16 || !(dt > 0)) return [];
  const segmentLength = Math.min(512, nextLowerPow2(nClean));
  if (segmentLength < 16) return [];
  const step = Math.max(Math.floor(segmentLength / 2), 1);
  const win = hannWindow(segmentLength);
  const nBins = Math.min(maxBins, Math.floor(segmentLength / 2));
  const saa = Array(nBins + 1).fill(0);
  const sbb = Array(nBins + 1).fill(0);
  const sabRe = Array(nBins + 1).fill(0);
  const sabIm = Array(nBins + 1).fill(0);
  let count = 0;
  for (let start = 0; start + segmentLength <= nClean; start += step) {
    const segA = aClean.slice(start, start + segmentLength);
    const segB = bClean.slice(start, start + segmentLength);
    const meanA = meanOf(segA);
    const meanB = meanOf(segB);
    for (let k = 1; k <= nBins; k++) {
      let ar = 0, ai = 0, br = 0, bi = 0;
      for (let t = 0; t < segmentLength; t++) {
        const angle = -2 * Math.PI * k * t / segmentLength;
        const ca = Math.cos(angle), sa = Math.sin(angle);
        const av = (segA[t] - meanA) * win[t];
        const bv = (segB[t] - meanB) * win[t];
        ar += av * ca; ai += av * sa;
        br += bv * ca; bi += bv * sa;
      }
      saa[k] += ar * ar + ai * ai;
      sbb[k] += br * br + bi * bi;
      sabRe[k] += ar * br + ai * bi;
      sabIm[k] += ai * br - ar * bi;
    }
    count += 1;
  }
  const out = [];
  for (let k = 1; k <= nBins; k++) {
    const coh = (sabRe[k] * sabRe[k] + sabIm[k] * sabIm[k]) / Math.max(saa[k] * sbb[k], 1.0e-20);
    // MATLAB's WebUI compares coherency magnitude with sqrt(mscohere).
    out.push({x: k / (segmentLength * dt), y: Math.sqrt(Math.max(0, Math.min(1, coh)))});
  }
  return out;
}

function generatedWindDetail(diagnostics) {
  return diagnostics?.load_config?.wind_detail || diagnostics?.load_config || {};
}

function theoreticalSpectrum(points, point, component, diagnostics = {}) {
  const detail = generatedWindDetail(diagnostics);
  const U = Math.max(Number(point.U_mean || point.U_flat || 1), 1.0e-6);
  const isU = component === "u";
  const topoKI = Math.max(Number(point.Topo_KI || 1), 1.0e-6);
  const iTopo = Number(isU ? point.Iu : point.Iw);
  const I = Math.max((Number.isFinite(iTopo) ? iTopo / topoKI : (isU ? Number($("iuRef")?.value || 0.16) : Number($("iwRatio")?.value || 0.5) * Number($("iuRef")?.value || 0.16))), 0.001);
  const L = Math.max(Number(isU ? point.Lu : point.Lw) || (isU ? 120 : 30), 1.0e-6);
  if (!isU) return points.map((p) => ({x: p.x, y: 1.0e-16}));
  const model = detail.spectrum_u || detail.spectrumU || $("spectrumU").value;
  const gain = isU && model === "typhoon_kaimal" ? Number(detail.typhoon_gain ?? detail.typhoonGain ?? $("typhoonGain").value ?? 1) : 1;
  const factor = isU && model === "typhoon_kaimal" ? Number(detail.typhoon_lu_factor ?? detail.typhoonLuFactor ?? $("typhoonLuFactor").value ?? 1) : 1;
  const z = Math.max(Number(point.z_rel || point.Z || 1), 1.0e-6);
  const uRef = Math.max(Number(detail.u_ref ?? detail.uRef ?? $("windURef")?.value ?? 18), 1.0e-6);
  const z0 = Math.max(Number(detail.z0 ?? $("z0")?.value ?? 0.05), 1.0e-6);
  const zRef = Math.max(Number(detail.z_ref ?? detail.zRef ?? $("zRef")?.value ?? 10), z0 * (1 + 1.0e-6));
  const kappa = Math.max(Number(detail.kappa ?? $("kappa")?.value ?? 0.4), 1.0e-6);
  const uStar = uRef * kappa / Math.log(zRef / z0);
  const sigma = I * U;
  return points.map((p) => {
    const f = Math.max(p.x, 1.0e-12);
    const x = f * L / U;
    let y;
    if (["kaimal", "ma2020_kaimal", "ma_kaimal", "kaimal_ma2020"].includes(model)) {
      const n = f * z / U;
      y = (uStar * uStar / f) * (200 * n) / Math.pow(1 + 50 * n, 5 / 3);
    } else if (model === "von_karman") {
      y = 4 * sigma * sigma * (L / U) / Math.pow(1 + 70.8 * x * x, 5 / 6);
    } else {
      const le = L * factor;
      y = gain * 4 * sigma * sigma * (le / U) / Math.pow(1 + 6 * f * le / U, 5 / 3);
    }
    return {x: f, y: Math.max(y, 1.0e-16)};
  });
}

function removeAutoDerivedModelPanels() {
  ["templateRows", "slotRows"].forEach((id) => {
    const body = $(id);
    const panel = body?.closest(".panel");
    if (panel) panel.remove();
  });
}

function theoreticalCoherence(points, diagnostics) {
  const alpha = Number(diagnostics.coherence?.alpha || diagnostics.coherence?.C || 16);
  const dMetric = Number(diagnostics.coherence_distance_metric || 0);
  const a = diagnostics.point || {};
  const b = diagnostics.pair_point || {};
  const ubar = Math.max(0.5 * (Number(a.U_flat || a.U_mean || 0) + Number(b.U_flat || b.U_mean || 0)) || Number(diagnostics.ubar_pair || 1), 1.0e-6);
  return points.map((p) => ({x: p.x, y: Math.exp(-alpha * p.x * dMetric / ubar)}));
}

async function handleCfdWindFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const fileName = $("cfdWindFileName");
  if (fileName) fileName.textContent = file.name;
  cfdWindFileData = null;
  const headText = await file.slice(0, Math.min(file.size, 1024 * 1024)).text();
  const table = parseCfdVelocityHeader(headText);
  let source = {points: [], pointFile: ""};
  try {
    source = await loadEquivalentLoadPointsForCfd();
  } catch (err) {
    const preview = $("cfdLoadPointPreview3d");
    if (preview) preview.innerHTML = `<div class="detail-empty">${translateText("请先生成等效荷载点。")}</div>`;
  }
  cfdWindPoints = source.points;
  const info = $("cfdPointInfo");
  if (!info) return;
  if (!table.valid) {
    setLocalizedElementText(
      info,
      "CFD 风速文件格式无效：第一列应为 time，后续按荷载点顺序每 3 列给出一个荷载点的 Ux/Uy/Uz。",
      "Invalid CFD velocity file: the first column must be time; subsequent columns must be Ux1, Uy1, Uz1, ..., UxN, UyN, UzN in load-point order."
    );
    return;
  }
  if (source.points.length && table.pointCount !== source.points.length) {
    setLocalizedElementText(
      info,
      `CFD 文件包含 ${table.pointCount} 个风速点，但当前等效荷载点为 ${source.points.length} 个。`,
      `The CFD file contains ${table.pointCount} wind-speed points, while the current equivalent load point count is ${source.points.length}.`
    );
    return;
  }
  const sizeMb = (file.size / 1024 / 1024).toFixed(2);
  setLocalizedElementText(
    info,
    `正在上传 CFD 风速文件：${table.pointCount} 个点，${sizeMb} MB。`,
    `Uploading CFD velocity file: ${table.pointCount} points, ${sizeMb} MB.`
  );
  const uploadPromise = uploadCfdWindFile(file);
  cfdWindUploadPromise = uploadPromise;
  setCfdWindUploadBusy(true);
  let uploaded;
  try {
    uploaded = await uploadPromise;
  } finally {
    if (cfdWindUploadPromise === uploadPromise) cfdWindUploadPromise = null;
    setCfdWindUploadBusy(false);
  }
  cfdWindFileData = {
    filename: uploaded.filename || file.name,
    saved_path: uploaded.saved_path,
    size: uploaded.size || file.size,
    point_count: table.pointCount
  };
  const sourceZh = source.pointFile || "当前等效荷载点";
  const sourceEn = source.pointFile || "current equivalent load points";
  setLocalizedElementText(
    info,
    `CFD 风速文件上传完成：${table.pointCount} 个点；点位来源：${sourceZh}。`,
    `CFD velocity file uploaded: ${table.pointCount} points; source: ${sourceEn}.`
  );
}

function firstLoadValue(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

function loadVectorText(value) {
  if (Array.isArray(value)) return value.join(" ");
  return numericInputText(value);
}

function loadMatrixText(value) {
  if (!Array.isArray(value)) return numericInputText(value);
  return value.map((row) => Array.isArray(row) ? row.join(" ") : String(row)).join("; ");
}

function loadBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "string") return ["1", "true", "yes", "on"].includes(value.toLowerCase());
  return Boolean(value);
}

function setLoadControlValue(id, value) {
  const node = $(id);
  if (!node || value === undefined || value === null) return;
  const text = String(value);
  if (node.tagName === "SELECT" && !Array.from(node.options).some((option) => option.value === text)) return;
  setControlValue(id, text);
}

function setLoadSaveState(message, isError = false, state = "") {
  const node = $("loadSaveState");
  if (!node) return;
  node.classList.toggle("dirty", isError);
  node.dataset.state = state;
  node.textContent = message;
}

function refreshLoadSaveStateLanguage() {
  const node = $("loadSaveState");
  if (!node) return;
  const label = currentProjectData?.project_name || currentProject || "";
  const messages = {
    loaded: languageText(`已加载项目荷载参数：${label}`, `Project load parameters loaded: ${label}`, `已載入專案荷載參數：${label}`),
    missing: languageText("当前项目尚无已保存荷载参数", "The current project has no saved load parameters", "目前專案尚無已儲存荷載參數"),
    "saved-project": languageText(`已保存至项目：${label}`, `Saved to project: ${label}`, `已儲存至專案：${label}`),
    "saved-default": languageText("已保存为默认荷载参数（未关联项目）", "Saved as default load parameters (not linked to a project)", "已儲存為預設荷載參數（未關聯專案）"),
    error: languageText("荷载参数保存失败", "Failed to save load parameters", "荷載參數儲存失敗")
  };
  if (messages[node.dataset.state]) node.textContent = messages[node.dataset.state];
}

function replaceTowerWindLevelRows(rows) {
  const body = $("towerWindLevelBody");
  if (!body) return;
  body.innerHTML = "";
  const values = Array.isArray(rows) ? rows : [];
  if (values.length) values.forEach((row) => addTowerWindLevelRow(row));
  else addTowerWindLevelRow({scope: "all", target: "", levels: ""});
}

function applyLoadPointConfig(config) {
  if (!config || typeof config !== "object") return false;
  const detail = config.wind_detail || config.windDetail || {};
  setLoadControlValue("nePerGroup", firstLoadValue(config.ne_per_group, config.nePerGroup, detail.ne_per_group));
  const rows = firstLoadValue(detail.tower_wind_level_rows, detail.towerWindLevelRows);
  if (rows !== undefined) replaceTowerWindLevelRows(rows);
  return true;
}

function applyLoadConfig(config) {
  if (!config || typeof config !== "object" || !Object.keys(config).length) return false;
  if (config.load_mode === "force_point_geometry" || config.wind_detail?.source_type === "geometry") return applyLoadPointConfig(config);
  const detail = normalizeLoadedWindDetail(config.wind_detail && typeof config.wind_detail === "object" ? config.wind_detail : config);
  const sourceType = firstLoadValue(detail.source_type, config.source_type, "stochastic_code");
  setWindSourceType(sourceType === "cfd_velocity" ? "cfd_velocity" : "stochastic_code");
  setRandomWindCaseType(firstLoadValue(detail.wind_case_type, config.wind_case_type, "normal_strong_wind"));

  const controls = {
    windConfig: "wind_config", thetaDeg: "theta_deg", windURef: "u_ref", meanProfile: "mean_profile",
    zRef: "z_ref", z0: "z0", kappa: "kappa", alphaPower: "alpha_power",
    tsim: "tsim", dt: "dt", fmax: "fmax", seed: "seed", nePerGroup: "ne_per_group",
    coherenceType: "coherence_type", coherenceCoord: "coherence_coord",
    lambdaX: "lambda_x", lambdaY: "lambda_y", lambdaZ: "lambda_z",
    cohCx: "coh_cx", cohCy: "coh_cy", cohCz: "coh_cz", cohAlpha: "coh_alpha",
    iuRef: "iu_ref", iuAlpha: "iu_alpha", iwRatio: "iw_ratio",
    luRef: "lu_ref", luAlpha: "lu_alpha", lwRatio: "lw_ratio", spectrumU: "spectrum_u",
    typhoonGain: "typhoon_gain", typhoonLuFactor: "typhoon_lu_factor", cfdLoadMode: "cfd_load_mode",
    loadFormula: "load_formula", towerLoadModel: "tower_model", oversampleFactor: "oversample_factor", towerShapeCoeff: "tower_shape_coeff",
    towerLeewardPhi: "tower_leeward_phi", towerLeewardPhiTable: "tower_leeward_phi_table",
    towerLeewardEtaTable: "tower_leeward_eta_table", rhoAir: "rho_air",
    gustTower: "gust_tower", gustConductor: "gust_conductor", gustGround: "gust_ground", gustInsulator: "gust_insulator",
    towerAngleCd: "tower_angle_cd", towerRoundCd: "tower_round_cd", towerDefaultCd: "tower_default_cd",
    conductorCd: "conductor_cd", smallDiameterCd: "small_diameter_cd", groundCd: "ground_cd",
    insulatorCd: "insulator_cd", smallDiameterLimit: "small_diameter_limit_m",
    elevationModel: "elevation_model", terrainShape: "terrain_shape", customElevationMethod: "custom_elevation_method",
    terrainRidgeAxisDeg: "terrain_ridge_axis_deg", terrainFoundationPadHalfWidth: "terrain_foundation_pad_half_width",
    terrainFoundationTransitionWidth: "terrain_foundation_transition_width", terrainCodeModel: "terrain_code_model",
    terrainFactorType: "terrain_factor_type", terrainType: "terrain_type", terrainH: "terrain_h",
    terrainLx: "terrain_lx", terrainLy: "terrain_ly", terrainZMin: "terrain_z_min", terrainLu: "terrain_lu",
    terrainLd: "terrain_ld", terrainSlope: "terrain_slope", terrainSLocation: "s_location",
    basinKq: "basin_kq", valleyPassKq: "valley_pass_kq", hkIvZ: "hk_iv_z", euS: "eu_s",
    asceExposure: "asce_exposure", asceK1: "asce_k1", asceGamma: "asce_gamma",
    asceMuUpwind: "asce_mu_upwind", asceMuDownwind: "asce_mu_downwind",
    aijC1: "aij_c1", aijC2: "aij_c2", aijC3: "aij_c3", aijEI: "aij_ei",
    customFactorMethod: "custom_factor_method", manualMU: "manual_mu", manualKq: "manual_kq", manualKI: "manual_ki",
    typhoonStage: "typhoon_stage", typhoonTsimStage: "typhoon_tsim_stage", typhoonDt: "typhoon_dt",
    typhoonFmax: "typhoon_fmax", typhoonMaxNFreq: "typhoon_max_nfreq", typhoonProfileModel: "typhoon_profile_model",
    typhoonIuSource: "typhoon_iu_source", typhoonIvRatio: "typhoon_iv_ratio", typhoonIwRatio: "typhoon_iw_ratio",
    typhoonCy: "typhoon_cy", typhoonCz: "typhoon_cz", typhoonSeed: "typhoon_seed", typhoonZMin: "typhoon_z_min",
    hollandTotalHours: "holland_total_hours", hollandDt: "holland_dt", hollandWindowSec: "holland_window_sec",
    hollandRampSec: "holland_ramp_sec", hollandFmax: "holland_fmax", hollandMaxNFreq: "holland_max_nfreq",
    hollandTrackMode: "holland_track_mode", hollandTrackCsv: "holland_track_csv",
    hollandTrackDirectionDeg: "holland_track_direction_deg", hollandForwardSpeedKmh: "holland_forward_speed_kmh",
    hollandPcHpa: "holland_pc_hpa", hollandPnHpa: "holland_pn_hpa", hollandLatitudeDeg: "holland_latitude_deg",
    hollandSurfaceFactor: "holland_surface_factor", hollandProfileModel: "holland_profile_model",
    hollandIvRatio: "holland_iv_ratio", hollandIwRatio: "holland_iw_ratio", hollandCy: "holland_cy",
    hollandCz: "holland_cz", hollandSeed: "holland_seed", hollandZMin: "holland_z_min",
    hollandTrackOutputDt: "holland_track_output_dt"
  };
  Object.entries(controls).forEach(([id, key]) => {
    let value = firstLoadValue(detail[key], config[key]);
    if (id === "coherenceType" && value !== undefined && value !== "") value = canonicalWindCoherence(value);
    if (id === "cfdLoadMode" && value !== undefined) value = normalizeCfdLoadMode(value);
    setLoadControlValue(id, value);
  });

  const vectors = {terrainOrigin: "terrain_origin", terrainCrest: "terrain_crest", hollandCenter0XY: "holland_center0_xy"};
  Object.entries(vectors).forEach(([id, key]) => {
    const value = firstLoadValue(detail[key], config[key]);
    if (value !== undefined) setControlValue(id, loadVectorText(value));
  });
  const matrices = {customElevationPoints: "custom_elevation_points", customFactorPoints: "custom_factor_points"};
  Object.entries(matrices).forEach(([id, key]) => {
    const value = firstLoadValue(detail[key], config[key]);
    if (value !== undefined) setControlValue(id, loadMatrixText(value));
  });
  setControlChecked("useZrel", loadBoolean(firstLoadValue(detail.use_zrel, config.use_zrel), true));
  setControlChecked("terrainEnabled", loadBoolean(firstLoadValue(detail.terrain_enabled, config.terrain_enabled), false));
  setControlChecked("terrainFoundationPadsEnabled", loadBoolean(firstLoadValue(detail.terrain_foundation_pads_enabled, config.terrain_foundation_pads_enabled), false));
  setControlChecked("hollandIncludeForwardSpeed", loadBoolean(firstLoadValue(detail.holland_include_forward_speed, config.holland_include_forward_speed), true));
  replaceTowerWindLevelRows(firstLoadValue(detail.tower_wind_level_rows, config.tower_wind_level_rows, []));

  window.TLSTerrainWind?.restore(detail);
  updateTerrainControlState();
  updateBasicWindPanelState();
  updateHollandTrackModeState();
  renderWindModelHelp();
  renderLoadFormulaHelp();
  scheduleTerrainTowerPreview();
  scheduleTerrainElevationQuery();
  return true;
}

function initializeDefaultLoadDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem("tlsLoadDraft") || "null");
    if (saved && typeof saved === "object") {
      defaultLoadDraft = saved;
      applyLoadConfig(saved);
      return;
    }
  } catch (_error) {
    localStorage.removeItem("tlsLoadDraft");
  }
  defaultLoadDraft = JSON.parse(JSON.stringify(windPayload("custom", {includeCaseOverride: false})));
}

function applyProjectLoadInputState(project, {fallbackToDefault = true} = {}) {
  const state = project?.input_state || {};
  const loadConfig = state.load_config;
  const loadPointConfig = state.load_point_config;
  const config = loadConfig && typeof loadConfig === "object" && Object.keys(loadConfig).length
    ? {
        ...(loadPointConfig || {}),
        ...loadConfig,
        wind_detail: {...(loadPointConfig?.wind_detail || {}), ...(loadConfig.wind_detail || {})}
      }
    : null;
  if (config && typeof config === "object" && Object.keys(config).length) {
    applyLoadConfig(config);
    if (loadPointConfig) applyLoadPointConfig(loadPointConfig);
    const label = project?.project_name || project?.project_id || "";
    setLoadSaveState(languageText(`已加载项目荷载参数：${label}`, `Project load parameters loaded: ${label}`, `已載入專案荷載參數：${label}`), false, "loaded");
    return true;
  }
  if (loadPointConfig && typeof loadPointConfig === "object" && Object.keys(loadPointConfig).length) {
    if (fallbackToDefault && defaultLoadDraft) applyLoadConfig(defaultLoadDraft);
    applyLoadPointConfig(loadPointConfig);
    setLoadSaveState(languageText("已加载等效荷载点参数", "Load point parameters loaded", "已載入等效荷載點參數"), false, "loaded");
    return true;
  }
  const seismicConfig = state.earthquake_config;
  if (seismicConfig && typeof seismicConfig === "object" && Object.keys(seismicConfig).length) {
    const label = project?.project_name || project?.project_id || "";
    setLoadSaveState(languageText(`已加载项目地震参数：${label}`, `Project earthquake parameters loaded: ${label}`, `已載入專案地震參數：${label}`), false, "loaded");
    return true;
  }
  if (fallbackToDefault && defaultLoadDraft) applyLoadConfig(defaultLoadDraft);
  setLoadSaveState(languageText("当前项目尚无已保存荷载参数", "The current project has no saved load parameters", "目前專案尚無已儲存荷載參數"), false, "missing");
  return false;
}

async function loadSelectedProjectLoadInputs() {
  if (!currentProject) {
    alert(languageText("请先选择项目，再加载荷载参数。", "Select a project before loading load parameters.", "請先選擇專案，再載入荷載參數。"));
    return;
  }
  currentProjectData = await api(`/api/projects/${currentProject}`);
  applyProjectInputState(currentProjectData);
  await loadEarthquakeAnalysisRecords({restoreResult: true});
  await restoreSelectedProjectLoadResults({refreshRecords: true});
}

async function saveLoadDraft() {
  try {
    const draft = windPayload("custom", {includeCaseOverride: false});
    if (draft.cfd_file) {
      draft.cfd_file = {
        filename: draft.cfd_file.filename,
        saved_path: draft.cfd_file.saved_path,
        size: draft.cfd_file.size,
        point_count: draft.cfd_file.point_count
      };
    }
    if (currentProject) {
      const record = await api(`/api/projects/${currentProject}/load-input`, {method: "POST", body: JSON.stringify(draft)});
      if (!currentProjectData) currentProjectData = {project_id: currentProject};
      currentProjectData.input_state = currentProjectData.input_state || {};
      currentProjectData.input_state.load_config = record;
      const label = currentProjectData.project_name || currentProject;
      setLoadSaveState(languageText(`已保存至项目：${label}`, `Saved to project: ${label}`, `已儲存至專案：${label}`), false, "saved-project");
    } else {
      defaultLoadDraft = JSON.parse(JSON.stringify(draft));
      localStorage.setItem("tlsLoadDraft", JSON.stringify(draft));
      setLoadSaveState(languageText("已保存为默认荷载参数（未关联项目）", "Saved as default load parameters (not linked to a project)", "已儲存為預設荷載參數（未關聯專案）"), false, "saved-default");
    }
  } catch (error) {
    setLoadSaveState(languageText("荷载参数保存失败", "Failed to save load parameters", "荷載參數儲存失敗"), true, "error");
    alert(localizeRuntimeMessage(error.message));
  }
}

function closeWindLoadPreview() {
  const panel = $("windLoadPreviewPanel");
  const toolbar = $("windLoadPreviewToolbar");
  disposeWindLoadPreview3d();
  if (panel) panel.style.display = "none";
  if (toolbar) toolbar.style.display = "none";
}

function selectedWindLoadPreviewView() {
  return document.querySelector("[data-wind-load-view].active")?.dataset.windLoadView || "3d";
}

function setWindLoadPreviewView(viewMode) {
  const allowed = new Set(["3d", "front", "side", "top"]);
  const selected = allowed.has(viewMode) ? viewMode : "3d";
  document.querySelectorAll("[data-wind-load-view]").forEach((button) => {
    const active = button.dataset.windLoadView === selected;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  if (windPreviewPoints.length) {
    renderWindLoadPreview3d(windPreviewPoints, windPreviewMeta).catch((error) => alert(localizeRuntimeMessage(error.message)));
  }
}

function disposeWindLoadPreview3d() {
  if (!windLoadPreview3dState) return;
  window.removeEventListener("resize", windLoadPreview3dState.resize);
  if (windLoadPreview3dState.resetCamera) windLoadPreview3dState.renderer.domElement.removeEventListener("dblclick", windLoadPreview3dState.resetCamera);
  disposeSmoothOrbitZoom(windLoadPreview3dState.smoothZoom);
  if (windLoadPreview3dState.click) windLoadPreview3dState.renderer.domElement.removeEventListener("click", windLoadPreview3dState.click);
  if (windLoadPreview3dState.animation) cancelAnimationFrame(windLoadPreview3dState.animation);
  windLoadPreview3dState.controls.dispose();
  windLoadPreview3dState.disposables.forEach((item) => item.dispose?.());
  windLoadPreview3dState.renderer.dispose();
  windLoadPreview3dState.container.innerHTML = "";
  windLoadPreview3dState = null;
  delete window.tlsWindLoadPreview3dDiagnostics;
}

function windLoadTypeColor(typeText) {
  const text = String(typeText || "").toLowerCase();
  if (text.includes("tower")) return 0xd946ef;
  if (text.includes("conductor")) return 0xdc2626;
  if (text.includes("ground")) return 0x16a34a;
  if (text.includes("insulator")) return 0xf97316;
  return 0x64748b;
}

function windLoadPointToVector(THREE, point, center, scale) {
  return new THREE.Vector3(
    (Number(point.x) - center.x) * scale.x,
    (Number(point.z) - center.z) * scale.z,
    (Number(point.y) - center.y) * scale.y
  );
}

function describeWindLoadPoint(point) {
  return languageText(
    `荷载点 P${point.id ?? ""}；坐标：X=${formatNumber(point.x)} m，Y=${formatNumber(point.y)} m，Z=${formatNumber(point.z)} m`,
    `Load point P${point.id ?? ""}; coordinates: X=${formatNumber(point.x)} m, Y=${formatNumber(point.y)} m, Z=${formatNumber(point.z)} m`,
    `荷載點 P${point.id ?? ""}；座標：X=${formatNumber(point.x)} m，Y=${formatNumber(point.y)} m，Z=${formatNumber(point.z)} m`
  );
}

function windLoadPreviewDirection(THREE, points, meta = {}) {
  const source = `${meta.point_file || ""} ${meta.force_file || ""}`;
  const thetaMatch = source.match(/(?:theta_|force_points_)([-+]?\d+(?:\.\d+)?)/i);
  if (thetaMatch) {
    const theta = Number(thetaMatch[1]) * Math.PI / 180;
    return new THREE.Vector3(Math.cos(theta), 0, Math.sin(theta)).normalize();
  }
  const sum = new THREE.Vector3(0, 0, 0);
  (points || []).forEach((point) => {
    const fx = Number(point.fx) || 0;
    const fy = Number(point.fy) || 0;
    const len = Math.hypot(fx, fy);
    if (len > 1.0e-9) sum.add(new THREE.Vector3(fx / len, 0, fy / len));
  });
  if (sum.lengthSq() < 1.0e-12) return new THREE.Vector3(1, 0, 0);
  return sum.normalize();
}

function towerPreviewGlobalNode(tower, node) {
  const directionRad = Number(tower?.tower_direction_deg || 0) * Math.PI / 180;
  const cosine = Math.cos(directionRad);
  const sine = Math.sin(directionRad);
  const localX = Number(node?.x || 0);
  const localY = Number(node?.y || 0);
  return {
    x: Number(tower?.base?.x || 0) + cosine * localX - sine * localY,
    y: Number(tower?.base?.y || 0) + sine * localX + cosine * localY,
    z: Number(tower?.base?.z || 0) + Number(node?.z || 0)
  };
}

function windPreviewGeometrySegments(geometry = {}) {
  const segments = [];
  (geometry.towers || []).forEach((tower) => {
    const nodeById = new Map((tower.nodes || []).map((node) => [node.id, node]));
    (tower.elems || []).forEach((elem) => {
      const ni = nodeById.get(elem.ni);
      const nj = nodeById.get(elem.nj);
      if (!ni || !nj) return;
      segments.push({
        kind: "tower",
        a: towerPreviewGlobalNode(tower, ni),
        b: towerPreviewGlobalNode(tower, nj)
      });
    });
  });
  (geometry.wires || []).forEach((wire) => {
    const points = wire.points || [];
    for (let i = 1; i < points.length; i += 1) {
      segments.push({kind: wire.wire_kind === "ground" ? "ground" : "conductor", a: points[i - 1], b: points[i]});
    }
  });
  (geometry.insulators || []).forEach((insulator) => {
    if (insulator.from && insulator.to) segments.push({kind: "insulator", a: insulator.from, b: insulator.to});
  });
  return segments;
}

function windPreviewInfoText(meta = {}, count = 0) {
  const pointFile = meta.point_file || languageText("未记录", "Not recorded", "未記錄");
  const forceFile = meta.force_file || languageText("未记录", "Not recorded", "未記錄");
  return languageText(
    `点位文件：${pointFile}；荷载时程：${forceFile}；点位数：${count}`,
    `Point file: ${pointFile}; load time history: ${forceFile}; point count: ${count}`,
    `點位檔案：${pointFile}；荷載時程：${forceFile}；點位數：${count}`
  );
}

async function renderWindLoadPreview3d(points, meta = {}) {
  const container = $(meta.container_id || "windLoadPreview3d");
  const info = meta.info_id === "" ? null : $(meta.info_id || "windLoadPreviewInfo");
  if (!container) return;
  const renderProject=currentProject||'';
  const renderRevision=beginInteractiveRender('wind');
  const {THREE, OrbitControls} = await loadThreeModules();
  if(!interactiveRenderIsCurrent('wind',renderRevision)||renderProject!==(currentProject||''))return;
  const previousViewport=captureInteractiveViewport(windLoadPreview3dState,container,'wind:'+(meta.view_mode||(container.id==='windLoadPreview3d'?selectedWindLoadPreviewView():'3d')));
  disposeWindLoadPreview3d();
  container.innerHTML = "";

  const finitePoints = (points || []).filter((point) =>
    Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)) && Number.isFinite(Number(point.z))
  );
  if (!finitePoints.length) {
    if (info) info.textContent = translateText("没有可显示的风荷载点。");
    return;
  }
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.appendChild(renderer.domElement);
  const axisWidget = document.createElement("div");
  axisWidget.className = "axis-widget";
  axisWidget.innerHTML = `
    <svg viewBox="0 0 92 82" aria-hidden="true">
      <line class="axis-line axis-x-line" data-axis-line="x" x1="46" y1="44" x2="74" y2="44"></line>
      <line class="axis-line axis-y-line" data-axis-line="y" x1="46" y1="44" x2="28" y2="60"></line>
      <line class="axis-line axis-z-line" data-axis-line="z" x1="46" y1="44" x2="46" y2="16"></line>
      <text class="axis-x-text" data-axis-text="x" x="78" y="48">X</text>
      <text class="axis-y-text" data-axis-text="y" x="18" y="68">Y</text>
      <text class="axis-z-text" data-axis-text="z" x="50" y="14">Z</text>
    </svg>
  `;
  container.appendChild(axisWidget);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(themeVar("--scene-bg", "#071625"));
  const viewMode = meta.view_mode || (container.id === "windLoadPreview3d" ? selectedWindLoadPreviewView() : "3d");
  const isOrthographic = viewMode !== "3d";
  const camera = isOrthographic
    ? new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100000)
    : new THREE.PerspectiveCamera(45, 1, 0.1, 100000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.screenSpacePanning = true;
  controls.enableRotate = !isOrthographic;
  const disposables = [];

  const scaleMode = $("windLoadPreviewScaleMode")?.value === "enhanced" ? "enhanced" : "physical";
  const xCompression = scaleMode === "enhanced" ? 0.28 : 1.0;
  const zStretch = scaleMode === "enhanced" ? 1.35 : 1.0;
  const structure = addTowerLineStructureToScene(THREE, scene, meta.geometry || {}, disposables, finitePoints, {
    xCompression,
    zStretch,
    showRouteCenterline: false,
    compactMarkers: scaleMode === "enhanced"
  });
  const pointVectors = [];
  const pickMeshes = [];
  const pointGroup = new THREE.Group();
  const baseSize = Math.max(Math.min(structure.maxDim * 0.012, 4), 0.8);
  const markerRadius = scaleMode === "enhanced"
    ? structure.wireEndpointRadius
    : baseSize * 1.05;

  finitePoints.forEach((point) => {
    const tower = towerForWindLoadPoint(point, meta.geometry || {});
    const vector = tower
      ? transformTowerAnchoredPoint(THREE, point, tower.base, structure.centerX, structure.xCompression, structure.zStretch)
      : transformTowerLinePoint(THREE, point, structure.centerX, structure.xCompression, structure.zStretch);
    pointVectors.push(vector);
    const geometry = new THREE.SphereGeometry(markerRadius, 16, 12);
    const material = new THREE.MeshBasicMaterial({color: windLoadTypeColor(point.type), transparent: true, opacity: 0.84});
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(vector);
    mesh.userData.point = point;
    pointGroup.add(mesh);
    pickMeshes.push(mesh);
    disposables.push(geometry, material);
  });
  scene.add(pointGroup);

  const box = new THREE.Box3().setFromObject(scene);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 1);
  configureSafeOrbitControls(controls, maxDim);
  if (isOrthographic) {
    controls.minZoom = 0.2;
    controls.maxZoom = 40;
    controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
    controls.touches.ONE = THREE.TOUCH.PAN;
  }
  const smoothZoom = installSmoothOrbitZoom(camera, controls, renderer.domElement, maxDim);
  const orthographicExtents = viewMode === "side"
    ? {width: Math.max(size.z, 1), height: Math.max(size.y, 1)}
    : viewMode === "top"
      ? {width: Math.max(size.x, 1), height: Math.max(size.z, 1)}
      : {width: Math.max(size.x, 1), height: Math.max(size.y, 1)};
  const updateProjectionForSize = (width, height) => {
    const aspect = Math.max(width, 1) / Math.max(height, 1);
    if (isOrthographic) {
      const halfHeight = Math.max(orthographicExtents.height / 2, orthographicExtents.width / (2 * aspect), 1) * 1.12;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
    } else {
      camera.aspect = aspect;
    }
    camera.updateProjectionMatrix();
  };
  const resetCamera = () => {
    controls.target.copy(center);
    if (isOrthographic) {
      const distance = maxDim * 2.5;
      camera.up.set(0, 1, 0);
      if (viewMode === "side") camera.position.set(center.x + distance, center.y, center.z);
      else if (viewMode === "top") {
        camera.position.set(center.x, center.y + distance, center.z);
        camera.up.set(0, 0, -1);
      } else camera.position.set(center.x, center.y, center.z + distance);
      camera.near = Math.max(maxDim / 10000, 0.001);
      camera.far = maxDim * 10;
      camera.zoom = 1;
      const rect = container.getBoundingClientRect();
      updateProjectionForSize(rect.width, rect.height);
      camera.lookAt(center);
    } else {
      camera.position.set(center.x + maxDim * 0.75, center.y + maxDim * 0.45, center.z + maxDim * 1.05);
      camera.near = Math.max(maxDim / 1000, 0.01);
      camera.far = maxDim * 30;
    }
    camera.updateProjectionMatrix();
    controls.update();
    syncSmoothOrbitZoom(smoothZoom);
  };
  resetCamera();
  restoreInteractiveViewport(previousViewport,camera,controls,smoothZoom);
  renderer.domElement.addEventListener("dblclick", resetCamera);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const readout = $("windLoadPointReadout");
  if (readout) readout.textContent = languageText(
    "点击风荷载点查看编号和坐标。",
    "Click a wind-load point to view its number and coordinates.",
    "點擊風荷載點查看編號和座標。"
  );
  let selectedMesh = null;
  const click = (event) => {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(pickMeshes, false)[0];
    if (!hit?.object?.userData?.point) return;
    if (selectedMesh) selectedMesh.scale.setScalar(1);
    selectedMesh = hit.object;
    selectedMesh.scale.setScalar(1.65);
    if (readout) readout.textContent = describeWindLoadPoint(selectedMesh.userData.point);
  };
  renderer.domElement.addEventListener("click", click);

  const resize = () => {
    const rect = container.getBoundingClientRect();
    const width = Math.max(Math.floor(rect.width), 1);
    const height = Math.max(Math.floor(rect.height), 1);
    renderer.setSize(width, height, false);
    updateProjectionForSize(width, height);
  };
  const animate = () => {
    if (!windLoadPreview3dState || windLoadPreview3dState.renderer !== renderer) return;
    if (skipHiddenInteractiveFrame(windLoadPreview3dState, animate)) return;
    if (!orbitCameraIsFinite(camera, controls)) resetCamera();
    updateSmoothOrbitZoom(smoothZoom);
    controls.update();
    updateAxisWidget(THREE, axisWidget, camera, center, Math.max(maxDim * 0.25, 1));
    renderer.render(scene, camera);
    windLoadPreview3dState.animation = requestAnimationFrame(animate);
  };
  windLoadPreview3dState = {
    container, renderer, scene, camera, controls, smoothZoom, resize, resetCamera, click,
    animation: null, disposables, updateProjectionForSize, viewMode, isOrthographic, maxDim
  };
  stampInteractiveViewport(windLoadPreview3dState,'wind:'+(meta.view_mode||(container.id==='windLoadPreview3d'?selectedWindLoadPreviewView():'3d')));
  window.addEventListener("resize", resize);
  resize();
  animate();
  window.tlsWindLoadPreview3dDiagnostics = () => ({
    points: finitePoints.length,
    pickMeshes: pickMeshes.length,
    axisWidget: Boolean(container.querySelector(".axis-widget")),
    xCompression: structure.xCompression,
    zStretch: structure.zStretch,
    scaleMode,
    markerRadius,
    boundarySize: structure.boundarySize,
    wireEndpointRadius: structure.wireEndpointRadius,
    viewMode,
    cameraType: isOrthographic ? "orthographic" : "perspective",
    selectedPoint: selectedMesh?.userData?.point?.id ?? null,
    towers: structure.towers,
    wires: structure.wires,
    insulators: structure.insulators,
    sourcePointFile: meta.point_file || "",
    sourceForceFile: meta.force_file || ""
  });
  if (info) {
    info.textContent = windPreviewInfoText(meta, finitePoints.length);
    if (originalText.has(info.firstChild)) originalText.delete(info.firstChild);
    translateElement(info);
  }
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
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCanvasElementPng(canvas, filename, status = null) {
  if (!canvas || !canvas.width || !canvas.height) {
    alert(translateText("图表尚未生成。"));
    return;
  }
  const maxDimension = Math.max(canvas.width, canvas.height, 1);
  const scale = Math.max(1, Math.min(3, 4096 / maxDimension));
  const output = document.createElement("canvas");
  output.width = Math.max(1, Math.round(canvas.width * scale));
  output.height = Math.max(1, Math.round(canvas.height * scale));
  const context = output.getContext("2d");
  context.fillStyle = chartPalette().background;
  context.fillRect(0, 0, output.width, output.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, 0, 0, output.width, output.height);
  output.toBlob((blob) => {
    triggerPngDownload(blob, filename);
    if (status) status.textContent = `${translateText("已导出：")}${filename}`;
  }, "image/png");
}

function exportWindLoadPreviewPng() {
  const state = windLoadPreview3dState;
  if (!state || state.container.id !== "windLoadPreview3d") {
    alert(translateText("图表尚未生成。"));
    return;
  }
  const button = $("exportWindLoadPreviewPng");
  if (button) button.disabled = true;
  const rect = state.container.getBoundingClientRect();
  const width = Math.max(Math.round(rect.width), 640);
  const height = Math.max(Math.round(rect.height), 480);
  const exportPixelRatio = Math.max(1, Math.min(3, 4096 / Math.max(width, height)));
  const originalPixelRatio = state.renderer.getPixelRatio();
  state.renderer.setPixelRatio(exportPixelRatio);
  state.renderer.setSize(width, height, false);
  state.updateProjectionForSize(width, height);
  state.controls.update();
  state.renderer.render(state.scene, state.camera);
  const projectName = safeWindDiagnosticToken(currentProjectData?.project_name || currentProject, "TLS");
  const filename = `${projectName}_equivalent_load_points_${state.viewMode}_${windDiagnosticTimestamp()}.png`;
  state.renderer.domElement.toBlob((blob) => {
    state.renderer.setPixelRatio(originalPixelRatio);
    state.resize();
    state.controls.update();
    state.renderer.render(state.scene, state.camera);
    if (button) button.disabled = false;
    triggerPngDownload(blob, filename);
    const status = $("windLoadPreviewExportStatus");
    if (status) status.textContent = `${translateText("已导出：")}${filename}`;
  }, "image/png");
}

function windDiagnosticTimestamp() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "_",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0")
  ].join("");
}

function safeWindDiagnosticToken(value, fallback = "TLS") {
  const token = String(value || fallback).trim().replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "");
  return token || fallback;
}

function downloadWindDiagnosticCanvas(canvas, chartKind, pairToken = "") {
  if (!canvas || !canvas.width || !canvas.height || !canvas.dataset.chartTitle) {
    alert(translateText("图表尚未生成。"));
    return;
  }
  const projectName = safeWindDiagnosticToken(currentProjectData?.project_name || currentProject, "TLS");
  const pointId = safeWindDiagnosticToken($("windDiagnosticPoint")?.value || "1", "1");
  const filename = `${projectName}_P${pointId}${pairToken}_${chartKind}_${windDiagnosticTimestamp()}.png`;
  exportCanvasElementPng(canvas, filename, $("windDiagnosticExportStatus"));
}

function exportWindDiagnosticCanvas(canvasId, chartKind) {
  downloadWindDiagnosticCanvas($(canvasId), chartKind);
}

function closeWindDiagnostics() {
  const panel = $("windDiagnosticPanel");
  const toolbar = $("windDiagnosticToolbar");
  if (panel) panel.style.display = "none";
  if (toolbar) toolbar.style.display = "none";
}

async function previewWindLoadPoints() {
  try {
    ensureProject();
    const data = await api(`/api/projects/${currentProject}/wind-preview?geometry_only=1`);
    try {
      if (!(data.geometry?.towers?.length || data.geometry?.wires?.length) && modelDraft && Object.keys(modelDraft).length && !modelDirty) {
        data.geometry = await api("/api/model-preview", {
          method: "POST",
          body: JSON.stringify(modelPayload())
        });
      }
    } catch (err) {
      console.warn("Tower-line geometry overlay skipped:", err.message);
    }
    windPreviewPoints = data.points || [];
    windPreviewMeta = data;
    $("windLoadPreviewPanel").style.display = "block";
    $("windLoadPreviewToolbar").style.display = "flex";
    $("windLoadPreviewInfo").textContent = windPreviewInfoText(data, windPreviewPoints.length);
    if (originalText.has($("windLoadPreviewInfo").firstChild)) originalText.delete($("windLoadPreviewInfo").firstChild);
    translateElement($("windLoadPreviewInfo"));
    updateLoadPointSummary(data.point_summary || summarizeLoadPoints(windPreviewPoints), data.point_file || "");
    await renderWindLoadPreview3d(windPreviewPoints, data);
  } catch (err) {
    alert(localizeRuntimeMessage(err.message));
  }
}

function summarizeLoadPoints(points = []) {
  const summary = {count: 0, area_proj: 0, by_type: {}};
  points.forEach((point) => {
    const type = String(point.type || "UNKNOWN").toUpperCase();
    const area = Number(point.area || 0);
    summary.count += 1;
    summary.area_proj += Number.isFinite(area) ? area : 0;
    const bucket = summary.by_type[type] || {count: 0, area_proj: 0};
    bucket.count += 1;
    bucket.area_proj += Number.isFinite(area) ? area : 0;
    summary.by_type[type] = bucket;
  });
  return summary;
}

function updateLoadPointSummary(summary, pointFile = "") {
  const target = $("loadPointSummary");
  if (!target || !summary) return;
  lastLoadPointSummary = summary;
  lastLoadPointFile = pointFile;
  const labels = {
    TOWER: languageText("塔身", "Tower body", "塔身"),
    CONDUCTOR: languageText("导线", "Conductor", "導線"),
    GROUND: languageText("地线", "Ground wire", "地線"),
    INSULATOR: languageText("绝缘子", "Insulator", "絕緣子"),
    UNKNOWN: languageText("未知", "Unknown", "未知")
  };
  const colon = languageText("：", ": ", "：");
  const separator = languageText("，", ", ", "，");
  const recordedFile = pointFile || languageText("未记录", "Not recorded", "未記錄");
  const lines = [
    `${languageText("点位文件", "Point file", "點位檔案")}${colon}${recordedFile}`,
    `${languageText("总点数", "Total point count", "總點數")}${colon}${summary.count || 0}`,
    `${languageText("总投影面积 A_proj", "Total projected area A_proj", "總投影面積 A_proj")}${colon}${formatNumber(summary.area_proj)} m²`
  ];
  Object.entries(summary.by_type || {}).forEach(([type, item]) => {
    const count = Number(item.count || 0);
    const unit = languageText("点", count === 1 ? "point" : "points", "點");
    lines.push(`${labels[type] || type}${colon}${count} ${unit}${separator}A_proj=${formatNumber(item.area_proj)} m²`);
  });
  target.textContent = lines.join("\n");
  if (originalText.has(target.firstChild)) originalText.delete(target.firstChild);
}

function latestForcePointFile() {
  const geometry = filesCache
    .filter((file) => /force_point_geometry\.csv$/i.test(file.path || ""))
    .sort((a, b) => String(b.path).localeCompare(String(a.path)))[0];
  if (geometry) return geometry;
  return filesCache
    .filter((file) => /simulation_force_points_.*\.csv$/i.test(file.path || ""))
    .sort((a, b) => String(b.path).localeCompare(String(a.path)))[0];
}

async function exportForcePointsCsv() {
  try {
    ensureProject();
    await loadFiles();
    const hit = latestForcePointFile();
    if (!hit) throw new Error(translateText("没有找到等效荷载点 CSV，请先生成等效荷载点。"));
    window.location.href = `/api/projects/${currentProject}/download?path=${encodeURIComponent(hit.path)}`;
  } catch (err) {
    alert(localizeRuntimeMessage(err.message));
  }
}

async function previewWindDiagnostics(options = {}) {
  return window.TLSWindDiagnostics.preview(options);
}

window.previewWindDiagnostics = previewWindDiagnostics;

function deriveGeometry(detail) {
  const points = detail.chainPointRows;
  const left = points.find((p) => p.kind === "terminal") || points[0];
  const right = [...points].reverse().find((p) => p.kind === "terminal") || points[points.length - 1];
  const towers = points.filter((p) => p.kind === "tower");
  const spans = detail.spanRows;
  if (!left || !right || towers.length === 0) throw new Error(translateText("塔位与端点表至少需要左端点、右端点和一基塔。"));
  return {
    term_left: [left.x, left.y, left.z],
    term_right: [right.x, right.y, right.z],
    tower_xyz: towers.map((p) => [p.x, p.y, p.z]),
    span_conductor: spans.map((s) => [s.conductor_nseg, s.conductor_t_horizontal_n, s.conductor_w_npm]),
    span_ground: spans.map((s) => [s.ground_nseg, s.ground_t_horizontal_n, s.ground_w_npm])
  };
}

async function loadDefaults() {
  const data = await api("/api/defaults");
  $("rootDir").textContent = data.root_dir;

  $("caseFile").innerHTML = "";
  for (const item of data.case_files) {
    const opt = document.createElement("option");
    opt.value = item.path;
    opt.textContent = item.name;
    $("caseFile").appendChild(opt);
  }
  const importMode = document.querySelector('input[name="caseMode"][value="import"]');
  if (importMode) {
    importMode.disabled = true;
    if (importMode.closest("label")) importMode.closest("label").hidden = true;
  }
  if ($("caseFile")?.closest("tr")) $("caseFile").closest("tr").hidden = true;

  $("windConfig").innerHTML = "";
  for (const name of data.wind_configs) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    $("windConfig").appendChild(opt);
  }
}

async function loadLibrary() {
  libraryData = await api("/api/library");
}

async function loadTowerTypes() {
  const data = await api("/api/tower-types");
  towerTypes = data.tower_types || [];
  renderExistingTowerTypes();
  renderSingleTowerTypeOptions(modelDraft?.single_tower_type || $("singleTowerType")?.value || "");
}

function updateSingleTowerTypeSummary() {
  const select = $("singleTowerType");
  const summary = $("singleTowerTypeSummary");
  if (!select || !summary) return;
  const tower = towerTypes.find((item) => item.name === select.value);
  if (!tower) summary.textContent = translateText("输电塔库中没有可用塔形。");
  else if (currentLanguage === "en") {
    summary.textContent = `Height ${tower.height || "-"} m; ${tower.node_count || 0} nodes; ${tower.elem_count || 0} elements.`;
  } else if (currentLanguage === "zh-TW") {
    summary.textContent = `塔高 ${tower.height || "-"} m；節點 ${tower.node_count || 0}；單元 ${tower.elem_count || 0}。`;
  } else {
    summary.textContent = `塔高 ${tower.height || "-"} m；节点 ${tower.node_count || 0}；单元 ${tower.elem_count || 0}。`;
  }
  if (originalText.has(summary.firstChild)) originalText.delete(summary.firstChild);
  translateElement(summary);
}

function renderSingleTowerTypeOptions(preferred = "") {
  const select = $("singleTowerType");
  if (!select) return;
  const requested = String(preferred || select.value || "").trim();
  select.innerHTML = "";
  towerTypes.forEach((tower) => {
    const option = document.createElement("option");
    option.value = tower.name;
    option.textContent = tower.name;
    select.appendChild(option);
  });
  if (towerTypes.some((tower) => tower.name === requested)) select.value = requested;
  else if (towerTypes.length) select.value = towerTypes[0].name;
  select.disabled = towerTypes.length === 0;
  updateSingleTowerTypeSummary();
}

async function loadThreeModules() {
  if (!threeModulesPromise) {
    threeModulesPromise = Promise.all([
      import("three"),
      import("/vendor/OrbitControls.js")
    ]).then(([THREE, controls]) => ({THREE, OrbitControls: controls.OrbitControls}));
  }
  return threeModulesPromise;
}

function disposeTowerLinePreview3d() {
  if (!towerLinePreview3dState) return;
  window.removeEventListener("resize", towerLinePreview3dState.resize);
  if (towerLinePreview3dState.resetCamera) towerLinePreview3dState.renderer.domElement.removeEventListener("dblclick", towerLinePreview3dState.resetCamera);
  disposeSmoothOrbitZoom(towerLinePreview3dState.smoothZoom);
  if (towerLinePreview3dState.animation) cancelAnimationFrame(towerLinePreview3dState.animation);
  towerLinePreview3dState.controls.dispose();
  towerLinePreview3dState.disposables.forEach((item) => item.dispose?.());
  towerLinePreview3dState.renderer.dispose();
  towerLinePreview3dState.container.innerHTML = "";
  towerLinePreview3dState = null;
  delete window.tlsTowerLinePreview3dDiagnostics;
}

function closeModelLinePreview() {
  disposeTowerLinePreview3d();
  const panel = $("modelLinePreviewPanel");
  if (panel) panel.style.display = "none";
}

function transformTowerLinePoint(THREE, point, centerX, xCompression, zStretch) {
  return new THREE.Vector3((Number(point.x) - centerX) * xCompression, Number(point.z) * zStretch, Number(point.y));
}

function transformTowerAnchoredPoint(THREE, point, towerBase, centerX, xCompression, zStretch) {
  const baseX = Number(towerBase?.x) || 0;
  return new THREE.Vector3(
    (baseX - centerX) * xCompression + (Number(point?.x) - baseX),
    Number(point?.z) * zStretch,
    Number(point?.y)
  );
}

function transformTowerLineTowerNode(THREE, tower, node, centerX, xCompression, zStretch) {
  return transformTowerAnchoredPoint(
    THREE,
    towerPreviewGlobalNode(tower, node),
    tower?.base,
    centerX,
    xCompression,
    zStretch
  );
}

function towerForWindLoadPoint(point, geometry = {}) {
  if (!String(point?.type || "").toLowerCase().includes("tower")) return null;
  const towers = geometry.towers || [];
  const namedTower = String(point?.tower_name || "").trim();
  if (namedTower) {
    const match = towers.find((tower) => String(tower.name || "") === namedTower);
    if (match) return match;
  }
  if (!towers.length) return null;
  const px = Number(point?.x) || 0;
  const py = Number(point?.y) || 0;
  return towers.reduce((nearest, tower) => {
    const distance = Math.hypot(px - (Number(tower?.base?.x) || 0), py - (Number(tower?.base?.y) || 0));
    return !nearest || distance < nearest.distance ? {tower, distance} : nearest;
  }, null)?.tower || null;
}

function transformTowerLineMarker(THREE, marker, centerX, xCompression, zStretch) {
  if (marker.kind === "tower_base" && marker.base && marker.local) {
    return transformTowerAnchoredPoint(THREE, {
      x: Number(marker.base.x) + Number(marker.local.x),
      y: Number(marker.base.y) + Number(marker.local.y),
      z: Number(marker.base.z) + Number(marker.local.z)
    }, marker.base, centerX, xCompression, zStretch);
  }
  return transformTowerLinePoint(THREE, marker.point || marker, centerX, xCompression, zStretch);
}

function addTowerLineStructureToScene(THREE, scene, geometry = {}, disposables = [], fallbackPoints = [], options = {}) {
  const rawXs = (geometry.points || fallbackPoints || []).map((point) => Number(point.x) || 0);
  const minX = rawXs.length ? Math.min(...rawXs) : 0;
  const maxX = rawXs.length ? Math.max(...rawXs) : 1;
  const centerX = (minX + maxX) / 2;
  const xCompression = Number(options.xCompression ?? geometry.display?.chain_x_compression ?? 0.12);
  const zStretch = Number(options.zStretch ?? geometry.display?.z_stretch ?? 1.25);

  const towerMaterial = new THREE.LineBasicMaterial({color: 0x1d4ed8});
  const conductorMaterial = new THREE.LineBasicMaterial({color: 0x0f766e});
  const groundMaterial = new THREE.LineBasicMaterial({color: 0x7c3aed});
  const chainMaterial = new THREE.LineBasicMaterial({color: 0x94a3b8});
  const insulatorMaterial = new THREE.LineBasicMaterial({color: 0xf97316});
  const fixedBoundaryMaterial = new THREE.MeshBasicMaterial({color: 0xdc2626});
  const fixedBoundaryWireMaterial = new THREE.LineBasicMaterial({color: 0xdc2626});
  const hingeBoundaryMaterial = new THREE.MeshBasicMaterial({color: 0x06b6d4, depthTest: false, depthWrite: false});
  const hingeBoundaryWireMaterial = new THREE.LineBasicMaterial({color: 0x0e7490, depthTest: false, depthWrite: false});
  disposables.push(towerMaterial, conductorMaterial, groundMaterial, chainMaterial, insulatorMaterial, fixedBoundaryMaterial, fixedBoundaryWireMaterial, hingeBoundaryMaterial, hingeBoundaryWireMaterial);

  (geometry.towers || []).forEach((tower) => {
    const nodeById = new Map((tower.nodes || []).map((node) => [node.id, node]));
    const positions = [];
    (tower.elems || []).forEach((elem) => {
      const ni = nodeById.get(elem.ni);
      const nj = nodeById.get(elem.nj);
      if (!ni || !nj) return;
      const a = transformTowerLineTowerNode(THREE, tower, ni, centerX, xCompression, zStretch);
      const b = transformTowerLineTowerNode(THREE, tower, nj, centerX, xCompression, zStretch);
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    });
    if (!positions.length) return;
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const towerLines = new THREE.LineSegments(lineGeometry, towerMaterial);
    towerLines.userData.towerModelLine = true;
    scene.add(towerLines);
    disposables.push(lineGeometry);
  });

  (geometry.wires || []).forEach((wire) => {
    const points = (wire.points || []).map((point) => transformTowerLinePoint(THREE, point, centerX, xCompression, zStretch));
    if (points.length < 2) return;
    const wireGeometry = new THREE.BufferGeometry().setFromPoints(points);
    const wireLine = new THREE.Line(wireGeometry, wire.wire_kind === "ground" ? groundMaterial : conductorMaterial);
    wireLine.userData.towerLineWire = true;
    scene.add(wireLine);
    disposables.push(wireGeometry);
  });

  (geometry.insulators || []).forEach((insulator) => {
    if (!insulator.from || !insulator.to) return;
    const insulatorGeometry = new THREE.BufferGeometry().setFromPoints([
      transformTowerLinePoint(THREE, insulator.from, centerX, xCompression, zStretch),
      transformTowerLinePoint(THREE, insulator.to, centerX, xCompression, zStretch)
    ]);
    scene.add(new THREE.Line(insulatorGeometry, insulatorMaterial));
    disposables.push(insulatorGeometry);
  });

  const chainPoints = (geometry.points || []).map((point) => transformTowerLinePoint(THREE, point, centerX, xCompression, zStretch));
  const showRouteCenterline = options.showRouteCenterline !== false;
  if (showRouteCenterline && chainPoints.length > 1) {
    const chainGeometry = new THREE.BufferGeometry().setFromPoints(chainPoints);
    scene.add(new THREE.Line(chainGeometry, chainMaterial));
    disposables.push(chainGeometry);
  }

  const boundaryGroup = new THREE.Group();
  const structureBox = new THREE.Box3().setFromObject(scene);
  const structureSize = structureBox.getSize(new THREE.Vector3());
  const structureMaxDim = Math.max(structureSize.x, structureSize.y, structureSize.z, 1);
  const boundarySize = options.compactMarkers ? 0.9 : 2.2;
  const wireEndpointRadius = options.compactMarkers
    ? Math.max(Math.min(structureMaxDim * 0.01, 1.5), 1.0)
    : boundarySize * 0.75;
  const markerGeometry = new THREE.BoxGeometry(boundarySize, boundarySize, boundarySize);
  const hingeGeometry = new THREE.SphereGeometry(wireEndpointRadius, 18, 12);
  const hingeRingGeometry = new THREE.RingGeometry(wireEndpointRadius * 1.08, wireEndpointRadius * 1.28, 28);
  const crossGeometry = new THREE.BufferGeometry();
  crossGeometry.setAttribute("position", new THREE.Float32BufferAttribute([
    -boundarySize * 1.7, 0, 0, boundarySize * 1.7, 0, 0,
    0, -boundarySize * 1.7, 0, 0, boundarySize * 1.7, 0,
    0, 0, -boundarySize * 1.7, 0, 0, boundarySize * 1.7
  ], 3));
  disposables.push(markerGeometry, hingeGeometry, hingeRingGeometry, crossGeometry);
  (geometry.boundary_markers || []).forEach((marker) => {
    const position = transformTowerLineMarker(THREE, marker, centerX, xCompression, zStretch);
    if (marker.kind === "wire_hinge") {
      const hinge = new THREE.Mesh(hingeGeometry, hingeBoundaryMaterial);
      hinge.position.copy(position);
      hinge.userData.wireEndpointMarker = true;
      hinge.renderOrder = 20;
      boundaryGroup.add(hinge);
      const ring = new THREE.Mesh(hingeRingGeometry, hingeBoundaryMaterial);
      ring.position.copy(position);
      ring.rotation.x = Math.PI / 2;
      ring.renderOrder = 21;
      boundaryGroup.add(ring);
      const hingeCross = new THREE.LineSegments(crossGeometry, hingeBoundaryWireMaterial);
      hingeCross.position.copy(position);
      hingeCross.scale.set(0.38, 0.38, 0.38);
      hingeCross.renderOrder = 22;
      boundaryGroup.add(hingeCross);
      return;
    }
    const cube = new THREE.Mesh(markerGeometry, fixedBoundaryMaterial);
    cube.position.copy(position);
    boundaryGroup.add(cube);
    const cross = new THREE.LineSegments(crossGeometry, fixedBoundaryWireMaterial);
    cross.position.copy(position);
    boundaryGroup.add(cross);
  });
  scene.add(boundaryGroup);

  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  return {
    centerX,
    xCompression,
    zStretch,
    maxDim: Math.max(size.x, size.y, size.z, 1),
    towers: (geometry.towers || []).length,
    wires: (geometry.wires || []).length,
    insulators: (geometry.insulators || []).length,
    boundaryMarkers: (geometry.boundary_markers || []).length,
    boundarySize,
    wireEndpointRadius,
    routeCenterline: showRouteCenterline && chainPoints.length > 1
  };
}

function collectTerrainPreviewConfig() {
  const enabled = Boolean($("terrainEnabled")?.checked) && $("sourceType")?.value !== "cfd_velocity";
  const config = {
    enabled,
    elevation_model: enabled ? ($("elevationModel")?.value || "case_linear") : "flat",
    shape: $("terrainShape")?.value || "bell3d",
    origin: $("terrainOrigin")?.value || "0 0",
    ridge_axis_deg: numberInputValue("terrainRidgeAxisDeg", 90),
    H: numberInputValue("terrainH", ""),
    Lx: numberInputValue("terrainLx", ""),
    Ly: numberInputValue("terrainLy", ""),
    z_min: numberInputValue("terrainZMin", 1),
    custom_elevation_points: $("customElevationPoints")?.value || "",
    custom_elevation_method: $("customElevationMethod")?.value || "linear",
    foundation_pads_enabled: Boolean($("terrainFoundationPadsEnabled")?.checked),
    foundation_pad_half_width: numberInputValue("terrainFoundationPadHalfWidth", 6),
    foundation_transition_width: numberInputValue("terrainFoundationTransitionWidth", 4)
  };
  return window.TLSTerrainWind?.terrainConfig(config) || config;
}

function disposeTerrainTowerPreview3d() {
  if (!terrainTowerPreview3dState) return;
  window.removeEventListener("resize", terrainTowerPreview3dState.resize);
  terrainTowerPreview3dState.resizeObserver?.disconnect?.();
  if (terrainTowerPreview3dState.resetCamera) terrainTowerPreview3dState.renderer.domElement.removeEventListener("dblclick", terrainTowerPreview3dState.resetCamera);
  disposeSmoothOrbitZoom(terrainTowerPreview3dState.smoothZoom);
  if (terrainTowerPreview3dState.animation) cancelAnimationFrame(terrainTowerPreview3dState.animation);
  terrainTowerPreview3dState.controls.dispose();
  terrainTowerPreview3dState.queryDisposables?.forEach((item) => item.dispose?.());
  terrainTowerPreview3dState.disposables.forEach((item) => item.dispose?.());
  terrainTowerPreview3dState.renderer.dispose();
  terrainTowerPreview3dState.container.innerHTML = "";
  terrainTowerPreview3dState = null;
  delete window.tlsTerrainTowerPreview3dDiagnostics;
}

function renderTerrainElevationQueryMarker() {
  window.TLSTerrain2D?.redraw();
  window.TLSTerrainWind?.redraw();
  const state = terrainTowerPreview3dState;
  if (!state) return;
  if (state.queryMarkerGroup) state.scene.remove(state.queryMarkerGroup);
  state.queryDisposables?.forEach((item) => item.dispose?.());
  state.queryDisposables = [];
  state.queryMarkerGroup = null;
  const result = terrainElevationQueryResult;
  if (!result || !Number.isFinite(result.x) || !Number.isFinite(result.y) || !Number.isFinite(result.z)) return;
  const {THREE, centerX, xCompression, zStretch, maxDim} = state;
  const group = new THREE.Group();
  const markerZ = state.surfaceMode === "foundation" ? result.surface_z : result.z;
  const surface = new THREE.Vector3((result.x - centerX) * xCompression, markerZ * zStretch, result.y);
  const pinHeight = Math.max(6, maxDim * 0.035);
  const radius = Math.max(0.8, Math.min(5, maxDim * 0.0045));
  const lineGeometry = new THREE.BufferGeometry().setFromPoints([
    surface,
    surface.clone().add(new THREE.Vector3(0, pinHeight, 0))
  ]);
  const lineMaterial = new THREE.LineBasicMaterial({color: 0xfacc15, depthTest: false});
  const line = new THREE.Line(lineGeometry, lineMaterial);
  line.renderOrder = 40;
  group.add(line);
  const sphereGeometry = new THREE.SphereGeometry(radius, 24, 16);
  const sphereMaterial = new THREE.MeshBasicMaterial({color: 0xfacc15, depthTest: false});
  const sphere = new THREE.Mesh(sphereGeometry, sphereMaterial);
  sphere.position.copy(surface).add(new THREE.Vector3(0, pinHeight, 0));
  sphere.renderOrder = 41;
  group.add(sphere);
  state.scene.add(group);
  state.queryMarkerGroup = group;
  state.queryDisposables.push(lineGeometry, lineMaterial, sphereGeometry, sphereMaterial);
}

function clearTerrainElevationQuery(message = "") {
  terrainElevationQueryResult = null;
  if ($("terrainQueryZ")) $("terrainQueryZ").value = "";
  if ($("terrainQuerySurfaceZ")) $("terrainQuerySurfaceZ").value = "";
  if ($("terrainQueryInfo")) $("terrainQueryInfo").textContent = message;
  renderTerrainElevationQueryMarker();
}

function scheduleTerrainElevationQuery(delay = 280) {
  if (!$("terrainQueryX") || !$("terrainQueryY")) return;
  if (terrainElevationQueryTimer) window.clearTimeout(terrainElevationQueryTimer);
  const xValue = Number($("terrainQueryX").value);
  const yValue = Number($("terrainQueryY").value);
  if (!Number.isFinite(xValue) || !Number.isFinite(yValue) || $("terrainQueryX").value === "" || $("terrainQueryY").value === "") {
    terrainElevationQueryTimer = null;
    clearTerrainElevationQuery(languageText("输入有限的 x、y 坐标后自动查询。", "Enter finite x and y coordinates to query automatically.", "輸入有限的 x、y 坐標後自動查詢。"));
    return;
  }
  terrainElevationQueryTimer = window.setTimeout(() => {
    terrainElevationQueryTimer = null;
    queryTerrainElevation().catch((error) => console.error("Terrain elevation query failed", error));
  }, Math.max(0, delay));
}

async function queryTerrainElevation() {
  const xValue = Number($("terrainQueryX")?.value);
  const yValue = Number($("terrainQueryY")?.value);
  if (!Number.isFinite(xValue) || !Number.isFinite(yValue)) {
    clearTerrainElevationQuery(languageText("x 和 y 必须是有限数值。", "x and y must be finite numeric values.", "x 和 y 必須是有限數值。"));
    return;
  }
  const request = ++terrainElevationQueryRequest;
  if ($("terrainQueryInfo")) $("terrainQueryInfo").textContent = languageText("正在查询地形高程…", "Querying terrain elevation…", "正在查詢地形高程…");
  try {
    const data = await api("/api/wind-terrain-elevation", {
      method: "POST",
      body: JSON.stringify({model: collectModelConfig(), terrain: collectTerrainPreviewConfig(), query: {x: xValue, y: yValue}})
    });
    if (request !== terrainElevationQueryRequest) return;
    const result = data.query || {};
    const surfaceZ = Number(result.surface_z ?? result.z);
    const deltaZ = surfaceZ - Number(result.z);
    terrainElevationQueryResult = {x: Number(result.x), y: Number(result.y), z: Number(result.z), surface_z: surfaceZ};
    if ($("terrainQueryZ")) $("terrainQueryZ").value = Number(result.z).toFixed(6);
    if ($("terrainQuerySurfaceZ")) $("terrainQuerySurfaceZ").value = surfaceZ.toFixed(6);
    if ($("terrainQueryInfo")) {
      window.tlsTerrainQueryTextData={deltaZ,model:data.terrain?.elevation_model};
      $("terrainQueryInfo").textContent = languageText(
        `原始地形与整平后地表分别显示；整平改变量 ${deltaZ.toFixed(6)} m；高程模型 ${data.terrain?.elevation_model || "-"}。`,
        `Original terrain and graded surface are shown separately; grading change ${deltaZ.toFixed(6)} m; elevation model ${data.terrain?.elevation_model || "-"}.`,
        `原始地形與整平後地表分別顯示；整平改變量 ${deltaZ.toFixed(6)} m；高程模型 ${data.terrain?.elevation_model || "-"}。`
      );
    }
    renderTerrainElevationQueryMarker();
  } catch (error) {
    if (request !== terrainElevationQueryRequest) return;
    clearTerrainElevationQuery(languageText(
      `查询失败：${localizeRuntimeMessage(error.message)}`,
      `Query failed: ${localizeRuntimeMessage(error.message)}`,
      `查詢失敗：${localizeRuntimeMessage(error.message)}`
    ));
  }
}

function scheduleTerrainTowerPreview(delay = 320) {
  if (!$("terrainTowerPreview3d")) return;
  if (terrainTowerPreviewTimer) window.clearTimeout(terrainTowerPreviewTimer);
  terrainTowerPreviewTimer = window.setTimeout(() => {
    terrainTowerPreviewTimer = null;
    refreshTerrainTowerPreview().catch((error) => console.error("Terrain tower preview failed", error));
  }, Math.max(0, delay));
}

function terrainPreviewStatus(message, isError = false) {
  const node = $("terrainTowerPreviewStatus");
  if (!node) return;
  node.textContent = message;
  node.classList.toggle("error-text", isError);
}

function terrainHeightColor(THREE, value, minimum, maximum) {
  const span = Math.max(maximum - minimum, 1.0e-9);
  const ratio = Math.max(0, Math.min(1, (value - minimum) / span));
  const color = new THREE.Color();
  color.setHSL(0.57 - 0.48 * ratio, 0.64, 0.42 + 0.08 * ratio);
  return color;
}

async function renderTerrainTowerInteractive3d(data) {
  const container = $("terrainTowerPreview3d");
  if (!container) return;
  const renderProject=currentProject||'';
  const renderRevision=beginInteractiveRender('terrain');
  const {THREE, OrbitControls} = await loadThreeModules();
  if(!interactiveRenderIsCurrent('terrain',renderRevision)||renderProject!==(currentProject||''))return;
  if(data.__previewRequest&&data.__previewRequest!==terrainTowerPreviewRequest)return;
  const previousViewport=captureInteractiveViewport(terrainTowerPreview3dState,container,'terrain');
  disposeTerrainTowerPreview3d();
  container.innerHTML = "";

  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  const axisWidget = document.createElement("div");
  axisWidget.className = "axis-widget";
  axisWidget.innerHTML = `
    <svg viewBox="0 0 92 82" aria-hidden="true">
      <line class="axis-line axis-x-line" data-axis-line="x" x1="46" y1="44" x2="74" y2="44"></line>
      <line class="axis-line axis-y-line" data-axis-line="y" x1="46" y1="44" x2="28" y2="60"></line>
      <line class="axis-line axis-z-line" data-axis-line="z" x1="46" y1="44" x2="46" y2="16"></line>
      <text class="axis-x-text" data-axis-text="x" x="78" y="48">X</text>
      <text class="axis-y-text" data-axis-text="y" x="18" y="68">Y</text>
      <text class="axis-z-text" data-axis-text="z" x="50" y="14">Z</text>
    </svg>`;
  container.appendChild(axisWidget);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(themeVar("--scene-bg", "#071625"));
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100000);
  const controls = new OrbitControls(camera, renderer.domElement);
  const disposables = [];
  const geometry = data.geometry || {};
  const terrain = data.terrain || {};
  const mode = $("terrainPreviewScaleMode")?.value || "physical";
  const colorMode = $("terrainPreviewColorMode")?.value || "contour";
  const xCompression = mode === "enhanced" ? 0.28 : 1.0;
  const zStretch = mode === "enhanced" ? 1.35 : 1.0;
  const rawXs = (geometry.points || []).map((point) => Number(point.x) || 0);
  const centerX = rawXs.length ? (Math.min(...rawXs) + Math.max(...rawXs)) / 2 : 0;
  const bounds = terrain.bounds || {};
  const terrainGeometry = new THREE.BufferGeometry();
  const positions = [];
  const colors = [];
  const zMinimum = Number(bounds.z_min) || 0;
  const zMaximum = Number(bounds.z_max) || zMinimum;
  (terrain.vertices || []).forEach((vertex) => {
    positions.push((Number(vertex[0]) - centerX) * xCompression, Number(vertex[2]) * zStretch, Number(vertex[1]));
    const color = terrainHeightColor(THREE, Number(vertex[2]), zMinimum, zMaximum);
    colors.push(color.r, color.g, color.b);
  });
  terrainGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  terrainGeometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  terrainGeometry.setIndex(terrain.indices || []);
  terrainGeometry.computeVertexNormals();
  const opacity = Math.max(0.2, Math.min(1, Number($("terrainPreviewOpacity")?.value || 0.78)));
  let gridSegmentCount = 0;
  if (colorMode === "grid") {
    const nx = Math.max(0, Number(terrain.nx) || 0);
    const ny = Math.max(0, Number(terrain.ny) || 0);
    const gridPositions = [];
    const appendGridVertex = (index) => {
      const offset = index * 3;
      gridPositions.push(positions[offset], positions[offset + 1], positions[offset + 2]);
    };
    if (nx * ny === (terrain.vertices || []).length) {
      for (let row = 0; row < ny; row += 1) {
        for (let column = 0; column < nx - 1; column += 1) {
          appendGridVertex(row * nx + column);
          appendGridVertex(row * nx + column + 1);
          gridSegmentCount += 1;
        }
      }
      for (let column = 0; column < nx; column += 1) {
        for (let row = 0; row < ny - 1; row += 1) {
          appendGridVertex(row * nx + column);
          appendGridVertex((row + 1) * nx + column);
          gridSegmentCount += 1;
        }
      }
    }
    const gridGeometry = new THREE.BufferGeometry();
    gridGeometry.setAttribute("position", new THREE.Float32BufferAttribute(gridPositions, 3));
    const gridMaterial = new THREE.LineBasicMaterial({
      color: 0x6fa8a5,
      transparent: opacity < 1,
      opacity: Math.max(opacity, 0.45)
    });
    const terrainGrid = new THREE.LineSegments(gridGeometry, gridMaterial);
    terrainGrid.userData.terrainSquareGrid = true;
    scene.add(terrainGrid);
    disposables.push(gridGeometry, gridMaterial);
  } else {
    const terrainMaterialOptions = {
      side: THREE.DoubleSide,
      transparent: opacity < 1,
      opacity,
      shininess: 18,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1
    };
    if (colorMode === "contour") terrainMaterialOptions.vertexColors = true;
    else terrainMaterialOptions.color = 0x5f8f7f;
    const terrainMaterial = new THREE.MeshPhongMaterial(terrainMaterialOptions);
    const terrainMesh = new THREE.Mesh(terrainGeometry, terrainMaterial);
    terrainMesh.userData.terrainSurface = true;
    scene.add(terrainMesh);
    disposables.push(terrainMaterial);
  }
  disposables.push(terrainGeometry);

  if (colorMode === "contour" && $("terrainPreviewWireframe")?.checked !== false) {
    const wireGeometry = new THREE.WireframeGeometry(terrainGeometry);
    const wireMaterial = new THREE.LineBasicMaterial({color: 0xa7c7d9, transparent: true, opacity: 0.22});
    const terrainWire = new THREE.LineSegments(wireGeometry, wireMaterial);
    terrainWire.userData.terrainWireframe = true;
    scene.add(terrainWire);
    disposables.push(wireGeometry, wireMaterial);
  }

  const structureInfo = addTowerLineStructureToScene(
    THREE,
    scene,
    geometry,
    disposables,
    geometry.points || [],
    {xCompression, zStretch, showRouteCenterline: false}
  );
  const ambient = new THREE.HemisphereLight(0xd8f3ff, 0x23313d, 1.15);
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
  keyLight.position.set(1.2, 2.0, 1.0);
  scene.add(ambient, keyLight);

  const box = new THREE.Box3().setFromObject(scene);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 1);
  configureSafeOrbitControls(controls, maxDim);
  const smoothZoom = installSmoothOrbitZoom(camera, controls, renderer.domElement, maxDim);
  const resetCamera = () => {
    controls.target.copy(center);
    camera.position.set(center.x + maxDim * 0.82, center.y + maxDim * 0.55, center.z + maxDim * 1.05);
    camera.near = Math.max(maxDim / 1500, 0.01);
    camera.far = maxDim * 35;
    camera.updateProjectionMatrix();
    controls.update();
    syncSmoothOrbitZoom(smoothZoom);
  };
  resetCamera();
  restoreInteractiveViewport(previousViewport,camera,controls,smoothZoom);
  renderer.domElement.addEventListener("dblclick", resetCamera);

  const resize = () => {
    const rect = container.getBoundingClientRect();
    const width = Math.max(Math.floor(rect.width), 1);
    const height = Math.max(Math.floor(rect.height), 1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  resizeObserver?.observe(container);
  const animate = () => {
    if (!terrainTowerPreview3dState || terrainTowerPreview3dState.renderer !== renderer) return;
    if (skipHiddenInteractiveFrame(terrainTowerPreview3dState, animate)) return;
    if (!orbitCameraIsFinite(camera, controls)) resetCamera();
    updateSmoothOrbitZoom(smoothZoom);
    controls.update();
    updateAxisWidget(THREE, axisWidget, camera, center, Math.max(maxDim * 0.2, 1));
    renderer.render(scene, camera);
    terrainTowerPreview3dState.animation = requestAnimationFrame(animate);
  };
  terrainTowerPreview3dState = {
    container, renderer, scene, camera, controls, smoothZoom, resize, resizeObserver,
    resetCamera, animation: null, disposables, THREE, centerX, xCompression, zStretch, maxDim, colorMode,
    queryMarkerGroup: null, queryDisposables: [], surfaceMode: terrain.surface_mode || "raw"
  };
  stampInteractiveViewport(terrainTowerPreview3dState,'terrain');
  window.addEventListener("resize", resize);
  resize();
  renderTerrainElevationQueryMarker();
  animate();

  window.tlsTerrainTowerPreview3dDiagnostics = () => ({
    canvasCount: container.querySelectorAll("canvas").length,
    terrainVertices: (terrain.vertices || []).length,
    terrainTriangles: Math.floor((terrain.indices || []).length / 3),
    terrainZMin: Number(bounds.z_min) || 0,
    terrainZMax: Number(bounds.z_max) || 0,
    towers: structureInfo.towers,
    wires: structureInfo.wires,
    scaleMode: mode,
    surfaceMode: terrain.surface_mode || "raw",
    colorMode,
    routeCenterline: structureInfo.routeCenterline,
    terrainOffsetSegments: 0,
    gridNx: Number(terrain.nx) || 0,
    gridNy: Number(terrain.ny) || 0,
    gridSegmentCount,
    gridDiagonalSegments: 0,
    terrainSurfaceVisible: colorMode !== "grid",
    terrainWireframeVisible: colorMode === "contour" && $("terrainPreviewWireframe")?.checked !== false,
    xCompression,
    zStretch,
    queryMarker: Boolean(terrainTowerPreview3dState?.queryMarkerGroup),
    query: terrainElevationQueryResult ? {...terrainElevationQueryResult} : null,
    finiteCamera: orbitCameraIsFinite(camera, controls)
  });
}

async function exportTerrainTowerPreviewJpg() {
  const state = terrainTowerPreview3dState;
  if (!state?.renderer || !state?.scene || !state?.camera) {
    terrainPreviewStatus(languageText("当前没有可导出的联合视图。", "No terrain and tower-line view is available to export.", "目前沒有可匯出的聯合視圖。"), true);
    return;
  }
  state.renderer.render(state.scene, state.camera);
  const blob = await new Promise((resolve) => state.renderer.domElement.toBlob(resolve, "image/jpeg", 0.95));
  if (!blob) {
    terrainPreviewStatus(languageText("JPG 图像生成失败。", "Failed to generate the JPG image.", "JPG 圖像產生失敗。"), true);
    return;
  }
  const now = new Date();
  const stamp = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0"), "_", String(now.getHours()).padStart(2, "0"), String(now.getMinutes()).padStart(2, "0"), String(now.getSeconds()).padStart(2, "0")].join("");
  const filename = `terrain_tower_line_${stamp}.jpg`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  terrainPreviewStatus(languageText(`已导出 ${filename}。`, `Exported ${filename}.`, `已匯出 ${filename}。`));
}

async function refreshTerrainTowerPreview() {
  if (!$("terrainTowerPreview3d")) return;
  const request = ++terrainTowerPreviewRequest;
  const previewProject=currentProject;
  const terrainConfiguration = collectTerrainPreviewConfig();
  window.TLSTerrain2D?.pending();
  terrainPreviewStatus(languageText("正在根据当前地形与塔线参数重建视图…", "Rebuilding from the current terrain and tower-line parameters…", "正在根據目前地形與塔線參數重建視圖…"));
  try {
    const data = await api("/api/wind-terrain-preview", {
      method: "POST",
      body: JSON.stringify({
        model: collectModelConfig(), terrain: terrainConfiguration,
        view_bounds: window.TLSTerrainWind?.viewBounds(),
        wind: {theta_deg: window.TLSTerrainWind?window.TLSTerrainWind.windDirection():numberInputValue("thetaDeg", "")},
        surface_mode: $("terrainPreviewSurfaceMode")?.value || "raw",
        profile_x_cross: $("terrainProfileY")?.value || "",
        profile_y_cross: $("terrainProfileX")?.value || ""
      })
    });
    if (request !== terrainTowerPreviewRequest||previewProject!==currentProject) return;
    data.__previewRequest=request;
    window.TLSTerrain2D?.render(data, terrainConfiguration);
    window.TLSTerrainWind?.terrainUpdated(data);
    let threeDimensionalError = "";
    try {
      if (window.TLSTerrainWind) await window.TLSTerrainWind.render3dWhenVisible(data);
      else await renderTerrainTowerInteractive3d(data);
    } catch (error) {
      disposeTerrainTowerPreview3d();
      threeDimensionalError = languageText(
        " 三维视图不可用，二维预览仍可使用。",
        " The 3D view is unavailable; the 2D preview remains usable.",
        " 三維視圖不可用，二維預覽仍可使用。"
      );
    }
    if (request !== terrainTowerPreviewRequest||previewProject!==currentProject) return;
    window.tlsTerrainPreviewTextData=data;
    window.tlsTerrainPreview3dUnavailable=!!threeDimensionalError;
    updateTerrainPreviewText();
    scheduleTerrainElevationQuery(0);
  } catch (error) {
    if (request !== terrainTowerPreviewRequest||previewProject!==currentProject) return;
    window.TLSTerrain2D?.error(localizeRuntimeMessage(error.message));
    terrainPreviewStatus(languageText(
      `视图未生成：${localizeRuntimeMessage(error.message)}`,
      `Preview not generated: ${localizeRuntimeMessage(error.message)}`,
      `視圖未生成：${localizeRuntimeMessage(error.message)}`
    ), true);
  }
}


function updateModelLinePreviewControlState() {
  const dimension = $("modelLinePreviewDimension")?.value || "3d";
  const orientation = $("modelLinePreviewOrientation");
  if (orientation) orientation.disabled = dimension !== "2d";
  const interaction = $("modelLinePreviewInteraction");
  if (interaction) interaction.textContent = dimension === "2d"
    ? languageText("二维正交视图：拖动平移；滚轮缩放；双击复位。", "2D orthographic view: drag to pan; wheel to zoom; double-click to reset.", "二維正交視圖：拖動平移；滾輪縮放；雙擊復位。")
    : languageText("三维视图：拖动旋转；右键平移；滚轮连续缩放；双击复位。", "3D view: drag to rotate; right-drag to pan; wheel to zoom; double-click to reset.", "三維視圖：拖動旋轉；右鍵平移；滾輪連續縮放；雙擊復位。");
}

function refreshModelLinePreviewView() {
  updateModelLinePreviewControlState();
  if (!modelLinePreviewGeometry) return;
  renderTowerLineInteractive3d(modelLinePreviewGeometry).catch((error) => alert(localizeRuntimeMessage(error.message)));
}

async function renderTowerLineInteractive3d(geometry) {
  const container = $("modelLineInteractive3d");
  const panel = $("modelLinePreviewPanel");
  const info = $("modelLinePreviewInfo");
  if (!container || !panel) return;
  const renderProject=currentProject||'';
  const renderRevision=beginInteractiveRender('line');
  const {THREE, OrbitControls} = await loadThreeModules();
  if(!interactiveRenderIsCurrent('line',renderRevision)||renderProject!==(currentProject||''))return;
  const scaleMode = $("modelLinePreviewScaleMode")?.value || "physical";
  const viewDimension = $("modelLinePreviewDimension")?.value || "3d";
  const viewOrientation = $("modelLinePreviewOrientation")?.value || "front";
  const isOrthographic = viewDimension === "2d";
  updateModelLinePreviewControlState();
  const previousViewport=captureInteractiveViewport(towerLinePreview3dState,container,'line:'+viewDimension+':'+viewOrientation);
  disposeTowerLinePreview3d();
  panel.style.display = "block";
  container.innerHTML = "";

  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.appendChild(renderer.domElement);
  const axisWidget = document.createElement("div");
  axisWidget.className = "axis-widget";
  axisWidget.innerHTML = `
    <svg viewBox="0 0 92 82" aria-hidden="true">
      <line class="axis-line axis-x-line" data-axis-line="x" x1="46" y1="44" x2="74" y2="44"></line>
      <line class="axis-line axis-y-line" data-axis-line="y" x1="46" y1="44" x2="28" y2="60"></line>
      <line class="axis-line axis-z-line" data-axis-line="z" x1="46" y1="44" x2="46" y2="16"></line>
      <text class="axis-x-text" data-axis-text="x" x="78" y="48">X</text>
      <text class="axis-y-text" data-axis-text="y" x="18" y="68">Y</text>
      <text class="axis-z-text" data-axis-text="z" x="50" y="14">Z</text>
    </svg>
  `;
  container.appendChild(axisWidget);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(themeVar("--scene-bg", "#071625"));
  const camera = isOrthographic
    ? new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100000)
    : new THREE.PerspectiveCamera(45, 1, 0.1, 100000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.enableRotate = !isOrthographic;

  const rawXs = (geometry.points || []).map((point) => Number(point.x) || 0);
  const minX = rawXs.length ? Math.min(...rawXs) : 0;
  const maxX = rawXs.length ? Math.max(...rawXs) : 1;
  const centerX = (minX + maxX) / 2;
  const xCompression = scaleMode === "physical" ? 1 : Number(geometry.display?.chain_x_compression || 0.12);
  const zStretch = scaleMode === "physical" ? 1 : Number(geometry.display?.z_stretch || 1.25);
  const disposables = [];

  const towerMaterial = new THREE.LineBasicMaterial({color: 0x1d4ed8});
  const conductorMaterial = new THREE.LineBasicMaterial({color: 0x0f766e});
  const groundMaterial = new THREE.LineBasicMaterial({color: 0x7c3aed});
  const chainMaterial = new THREE.LineBasicMaterial({color: 0x94a3b8});
  const insulatorMaterial = new THREE.LineBasicMaterial({color: 0xf97316});
  const fixedBoundaryMaterial = new THREE.MeshBasicMaterial({color: 0xdc2626});
  const fixedBoundaryWireMaterial = new THREE.LineBasicMaterial({color: 0xdc2626});
  const hingeBoundaryMaterial = new THREE.MeshBasicMaterial({color: 0x06b6d4, depthTest: false, depthWrite: false});
  const hingeBoundaryWireMaterial = new THREE.LineBasicMaterial({color: 0x0e7490, depthTest: false, depthWrite: false});
  disposables.push(towerMaterial, conductorMaterial, groundMaterial, chainMaterial, insulatorMaterial, fixedBoundaryMaterial, fixedBoundaryWireMaterial, hingeBoundaryMaterial, hingeBoundaryWireMaterial);

  (geometry.towers || []).forEach((tower) => {
    const nodeById = new Map((tower.nodes || []).map((node) => [node.id, node]));
    const positions = [];
    (tower.elems || []).forEach((elem) => {
      const ni = nodeById.get(elem.ni);
      const nj = nodeById.get(elem.nj);
      if (!ni || !nj) return;
      const a = transformTowerLineTowerNode(THREE, tower, ni, centerX, xCompression, zStretch);
      const b = transformTowerLineTowerNode(THREE, tower, nj, centerX, xCompression, zStretch);
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    });
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const towerLines = new THREE.LineSegments(lineGeometry, towerMaterial);
    towerLines.userData.towerModelLine = true;
    scene.add(towerLines);
    disposables.push(lineGeometry);
  });

  (geometry.wires || []).forEach((wire) => {
    const points = (wire.points || []).map((point) => transformTowerLinePoint(THREE, point, centerX, xCompression, zStretch));
    if (points.length < 2) return;
    const wireGeometry = new THREE.BufferGeometry().setFromPoints(points);
    const wireLine = new THREE.Line(wireGeometry, wire.wire_kind === "ground" ? groundMaterial : conductorMaterial);
    wireLine.userData.towerLineWire = true;
    scene.add(wireLine);
    disposables.push(wireGeometry);
  });

  (geometry.insulators || []).forEach((insulator) => {
    if (!insulator.from || !insulator.to) return;
    const insulatorGeometry = new THREE.BufferGeometry().setFromPoints([
      transformTowerLinePoint(THREE, insulator.from, centerX, xCompression, zStretch),
      transformTowerLinePoint(THREE, insulator.to, centerX, xCompression, zStretch)
    ]);
    scene.add(new THREE.Line(insulatorGeometry, insulatorMaterial));
    disposables.push(insulatorGeometry);
  });

  const chainPoints = (geometry.points || []).map((point) => transformTowerLinePoint(THREE, point, centerX, xCompression, zStretch));
  if (chainPoints.length > 1) {
    const chainGeometry = new THREE.BufferGeometry().setFromPoints(chainPoints);
    scene.add(new THREE.Line(chainGeometry, chainMaterial));
    disposables.push(chainGeometry);
  }

  const boundaryGroup = new THREE.Group();
  const structureBox = new THREE.Box3().setFromObject(scene);
  const structureSize = structureBox.getSize(new THREE.Vector3());
  const structureMaxDim = Math.max(structureSize.x, structureSize.y, structureSize.z, 1);
  const boundarySize = scaleMode === "physical" ? 2.2 : 0.9;
  const wireEndpointRadius = scaleMode === "physical"
    ? boundarySize * 0.75
    : Math.max(Math.min(structureMaxDim * 0.01, 1.5), 1.0);
  const markerGeometry = new THREE.BoxGeometry(boundarySize, boundarySize, boundarySize);
  const hingeGeometry = new THREE.SphereGeometry(wireEndpointRadius, 18, 12);
  const hingeRingGeometry = new THREE.RingGeometry(wireEndpointRadius * 1.08, wireEndpointRadius * 1.28, 28);
  const crossGeometry = new THREE.BufferGeometry();
  crossGeometry.setAttribute("position", new THREE.Float32BufferAttribute([
    -boundarySize * 1.7, 0, 0, boundarySize * 1.7, 0, 0,
    0, -boundarySize * 1.7, 0, 0, boundarySize * 1.7, 0,
    0, 0, -boundarySize * 1.7, 0, 0, boundarySize * 1.7
  ], 3));
  disposables.push(markerGeometry, hingeGeometry, hingeRingGeometry, crossGeometry);
  (geometry.boundary_markers || []).forEach((marker) => {
    const position = transformTowerLineMarker(THREE, marker, centerX, xCompression, zStretch);
    if (marker.kind === "wire_hinge") {
      const hinge = new THREE.Mesh(hingeGeometry, hingeBoundaryMaterial);
      hinge.position.copy(position);
      hinge.userData.wireEndpointMarker = true;
      hinge.renderOrder = 20;
      boundaryGroup.add(hinge);
      const ring = new THREE.Mesh(hingeRingGeometry, hingeBoundaryMaterial);
      ring.position.copy(position);
      ring.rotation.x = Math.PI / 2;
      ring.renderOrder = 21;
      boundaryGroup.add(ring);
      const hingeCross = new THREE.LineSegments(crossGeometry, hingeBoundaryWireMaterial);
      hingeCross.position.copy(position);
      hingeCross.scale.set(0.38, 0.38, 0.38);
      hingeCross.renderOrder = 22;
      boundaryGroup.add(hingeCross);
      return;
    }
    const cube = new THREE.Mesh(markerGeometry, fixedBoundaryMaterial);
    cube.position.copy(position);
    boundaryGroup.add(cube);
    const cross = new THREE.LineSegments(crossGeometry, fixedBoundaryWireMaterial);
    cross.position.copy(position);
    boundaryGroup.add(cross);
  });
  scene.add(boundaryGroup);

  const box = new THREE.Box3().setFromObject(scene);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 1);
  configureSafeOrbitControls(controls, maxDim);
  if (isOrthographic) {
    controls.minZoom = 0.2;
    controls.maxZoom = 30;
    controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
    controls.touches.ONE = THREE.TOUCH.PAN;
  }
  const smoothZoom = installSmoothOrbitZoom(camera, controls, renderer.domElement, maxDim);
  const orthographicExtents = viewOrientation === "side"
    ? {width: Math.max(size.z, 1), height: Math.max(size.y, 1)}
    : viewOrientation === "top"
      ? {width: Math.max(size.x, 1), height: Math.max(size.z, 1)}
      : {width: Math.max(size.x, 1), height: Math.max(size.y, 1)};
  const updateOrthographicFrustum = (width, height) => {
    if (!isOrthographic) return;
    const aspect = Math.max(width, 1) / Math.max(height, 1);
    const halfHeight = Math.max(orthographicExtents.height / 2, orthographicExtents.width / (2 * aspect), 1) * 1.12;
    camera.left = -halfHeight * aspect;
    camera.right = halfHeight * aspect;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.updateProjectionMatrix();
  };
  const resetCamera = () => {
    controls.target.copy(center);
    if (isOrthographic) {
      const distance = maxDim * 2.5;
      camera.up.set(0, 1, 0);
      if (viewOrientation === "side") camera.position.set(center.x + distance, center.y, center.z);
      else if (viewOrientation === "top") {
        camera.position.set(center.x, center.y + distance, center.z);
        camera.up.set(0, 0, -1);
      } else camera.position.set(center.x, center.y, center.z + distance);
      camera.near = Math.max(maxDim / 10000, 0.001);
      camera.far = maxDim * 10;
      camera.zoom = 1;
      const rect = container.getBoundingClientRect();
      updateOrthographicFrustum(rect.width, rect.height);
      camera.lookAt(center);
    } else {
      camera.position.set(center.x + maxDim * 0.75, center.y + maxDim * 0.45, center.z + maxDim * 1.05);
      camera.near = Math.max(maxDim / 1000, 0.01);
      camera.far = maxDim * 30;
    }
    camera.updateProjectionMatrix();
    controls.update();
    syncSmoothOrbitZoom(smoothZoom);
  };
  resetCamera();
  restoreInteractiveViewport(previousViewport,camera,controls,smoothZoom);
  renderer.domElement.addEventListener("dblclick", resetCamera);

  const resize = () => {
    const rect = container.getBoundingClientRect();
    const width = Math.max(Math.floor(rect.width), 1);
    const height = Math.max(Math.floor(rect.height), 1);
    renderer.setSize(width, height, false);
    if (isOrthographic) updateOrthographicFrustum(width, height);
    else camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const animate = () => {
    if (!towerLinePreview3dState || towerLinePreview3dState.renderer !== renderer) return;
    if (skipHiddenInteractiveFrame(towerLinePreview3dState, animate)) return;
    if (!orbitCameraIsFinite(camera, controls)) resetCamera();
    updateSmoothOrbitZoom(smoothZoom);
    controls.update();
    updateAxisWidget(THREE, axisWidget, camera, center, Math.max(maxDim * 0.25, 1));
    renderer.render(scene, camera);
    towerLinePreview3dState.animation = requestAnimationFrame(animate);
  };
  towerLinePreview3dState = {container, renderer, scene, camera, controls, smoothZoom, resize, resetCamera, animation: null, disposables, scaleMode, viewDimension, viewOrientation};
  stampInteractiveViewport(towerLinePreview3dState,'line:'+viewDimension+':'+viewOrientation);
  window.addEventListener("resize", resize);
  resize();
  animate();
  window.tlsTowerLinePreview3dDiagnostics = () => ({
    towers: (geometry.towers || []).length,
    wires: (geometry.wires || []).length,
    insulators: (geometry.insulators || []).length,
    boundaryMarkers: (geometry.boundary_markers || []).length,
    wireHinges: (geometry.boundary_markers || []).filter((marker) => marker.kind === "wire_hinge").length,
    fixedTowerBases: (geometry.boundary_markers || []).filter((marker) => marker.kind === "tower_base").length,
    canvasCount: container.querySelectorAll("canvas").length,
    axisWidget: Boolean(container.querySelector(".axis-widget")),
    sourceFile: geometry.source_file || "",
    scaleMode,
    viewDimension,
    viewOrientation,
    cameraType: isOrthographic ? "orthographic" : "perspective",
    xCompression,
    zStretch,
    boundarySize,
    wireEndpointRadius
  });
  if (info) {
    const hingeCount = (geometry.boundary_markers || []).filter((marker) => marker.kind === "wire_hinge").length;
    const fixedCount = (geometry.boundary_markers || []).filter((marker) => marker.kind === "tower_base").length;
    const scaleLabel = scaleMode === "physical" ? languageText("物理比例 1:1", "Physical 1:1", "物理比例 1:1") : languageText("视觉增强", "Visual Enhancement", "視覺增強");
    const viewLabel = isOrthographic
      ? {front: languageText("正视", "Front", "正視"), side: languageText("侧视", "Side", "側視"), top: languageText("俯视", "Top", "俯視")}[viewOrientation]
      : languageText("三维", "3D", "三維");
    info.textContent = languageText(
      `${scaleLabel}；${viewLabel}视图。临时数据文件：${geometry.source_file || ""}；导线/地线自由端为铰接；仅塔脚按 tower_base_bc 显示固接；绝缘子 ${geometry.insulators?.length || 0} 个，自由端铰接 ${hingeCount} 个，固接塔脚 ${fixedCount} 个。`,
      `${scaleLabel}; ${viewLabel} view. Temporary data file: ${geometry.source_file || ""}; conductor and ground-wire free ends are hinged; only tower feet follow tower_base_bc as fixed. Insulators: ${geometry.insulators?.length || 0}; free-end hinges: ${hingeCount}; fixed tower feet: ${fixedCount}.`,
      `${scaleLabel}；${viewLabel}視圖。臨時資料檔案：${geometry.source_file || ""}；導線/地線自由端為鉸接；僅塔腳按 tower_base_bc 顯示固接；絕緣子 ${geometry.insulators?.length || 0} 個，自由端鉸接 ${hingeCount} 個，固接塔腳 ${fixedCount} 個。`
    );
    if (originalText.has(info.firstChild)) originalText.delete(info.firstChild);
    translateElement(info);
  }
  panel.scrollIntoView({block: "nearest", behavior: "smooth"});
}

function disposeTowerPreview3d() {
  if (!towerPreview3dState) return;
  window.removeEventListener("resize", towerPreview3dState.resize);
  towerPreview3dState.container.removeEventListener("click", towerPreview3dState.click);
  if (towerPreview3dState.resetCamera) towerPreview3dState.renderer.domElement.removeEventListener("dblclick", towerPreview3dState.resetCamera);
  disposeSmoothOrbitZoom(towerPreview3dState.smoothZoom);
  if (towerPreview3dState.animation) cancelAnimationFrame(towerPreview3dState.animation);
  towerPreview3dState.controls.dispose();
  towerPreview3dState.geometry.dispose();
  towerPreview3dState.material.dispose();
  towerPreview3dState.renderer.dispose();
  towerPreview3dState.container.innerHTML = "";
  towerPreview3dState = null;
  delete window.tlsTowerPreview3dDiagnostics;
}

function setTowerPreviewCloseVisible(visible) {
  const closeButton = $("closeTowerPreview");
  if (!closeButton) return;
  closeButton.style.display = visible ? "" : "none";
}

function closeTowerInlinePreview() {
  const image = $("towerInlinePreviewImage");
  const view3d = $("towerInteractive3d");
  const empty = $("towerInlinePreviewEmpty");
  const title = $("towerPreviewTitle");
  const meta = $("towerPreviewMeta");
  const nodeInfo = $("towerNodeInfo");
  const figLink = $("towerMatlabFigLink");
  disposeTowerPreview3d();
  if (image) {
    image.removeAttribute("src");
    image.style.display = "none";
  }
  if (view3d) view3d.style.display = "none";
  if (empty) empty.style.display = "grid";
  if (title) {
    title.textContent = "塔型示意图";
    if (originalText.has(title.firstChild)) originalText.delete(title.firstChild);
  }
  if (meta) {
    meta.textContent = "点击现有塔型中的“查看示意图”后在此处基于节点和单元 CSV 重建交互图。";
    if (originalText.has(meta.firstChild)) originalText.delete(meta.firstChild);
  }
  if (nodeInfo) {
    nodeInfo.textContent = "点击杆件交汇处查看节点坐标。";
    if (originalText.has(nodeInfo.firstChild)) originalText.delete(nodeInfo.firstChild);
  }
  if (figLink) {
    figLink.textContent = "尚未选择";
    figLink.href = "#";
    figLink.setAttribute("aria-disabled", "true");
    if (originalText.has(figLink.firstChild)) originalText.delete(figLink.firstChild);
  }
  setTowerPreviewCloseVisible(false);
  translateElement(title?.closest(".tower-preview-panel"));
}

function towerNodeToVector(THREE, node) {
  return new THREE.Vector3(node.x, node.z, node.y);
}

function describeTowerNode(node, linked) {
  const sample = linked.slice(0, 10).map((elem) => `${elem.id}(${elem.part}, ${elem.mat}/${elem.sec})`).join("; ");
  return `节点 ${node.id}: X=${node.x.toFixed(6)}, Y=${node.y.toFixed(6)}, Z=${node.z.toFixed(6)}；相连单元 ${linked.length} 个${sample ? "：" + sample : ""}`;
}

function findNearestProjectedNode(nodes, nodeVectors, camera, rect, clientX, clientY) {
  let best = null;
  let bestDistance = Infinity;
  const threshold = Math.max(24, Math.min(rect.width, rect.height) * 0.055);
  nodeVectors.forEach((vector, index) => {
    const projected = vector.clone().project(camera);
    if (projected.z < -1 || projected.z > 1) return;
    const sx = rect.left + (projected.x + 1) * 0.5 * rect.width;
    const sy = rect.top + (1 - (projected.y + 1) * 0.5) * rect.height;
    const distance = Math.hypot(clientX - sx, clientY - sy);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = nodes[index];
    }
  });
  return bestDistance <= threshold ? best : null;
}

function towerNameExists(name) {
  const normalized = String(name || "").trim().toLowerCase();
  return towerTypes.some((tower) => String(tower.name || "").trim().toLowerCase() === normalized);
}

function overwriteTowerMessage(name) {
  if (currentLanguage === "en") {
    return `Tower type "${name}" already exists. Saving will overwrite the existing tower type. Continue?`;
  }
  if (currentLanguage === "zh-TW") {
    return `塔型名稱「${name}」已存在。繼續儲存會覆蓋原有塔型。是否繼續？`;
  }
  return `塔型名称“${name}”已存在。继续保存会覆盖原有塔型。是否继续？`;
}

function skipHiddenInteractiveFrame(state, animate) {
  const rect=state.container.getBoundingClientRect();
  if (state.container.offsetWidth > 0 && state.container.offsetHeight > 0 && rect.bottom>0 && rect.top<innerHeight && rect.right>0 && rect.left<innerWidth) return false;
  if (state.smoothZoom) state.smoothZoom.lastUpdate = performance.now();
  state.animation = requestAnimationFrame(animate);
  return true;
}

function configureSafeOrbitControls(controls, maxDim) {
  const dimension = Math.max(Number(maxDim) || 1, 1);
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  controls.screenSpacePanning = true;
  controls.zoomToCursor = false;
  controls.enableZoom = true;
  controls.minDistance = Math.max(dimension * 0.018, 0.05);
  controls.maxDistance = Math.max(dimension * 24, controls.minDistance * 10);
}

function orbitCameraIsFinite(camera, controls) {
  return [camera.position.x, camera.position.y, camera.position.z, controls.target.x, controls.target.y, controls.target.z]
    .every(Number.isFinite) && Number.isFinite(camera.position.distanceTo(controls.target));
}

function smoothZoomLimits(maxDim) {
  const dimension = Math.max(Number(maxDim) || 1, 1);
  const minDistance = Math.max(dimension * 0.018, 0.05);
  return {minDistance, maxDistance: Math.max(dimension * 24, minDistance * 10)};
}

function syncSmoothOrbitZoom(state) {
  if (!state) return;
  state.lastUpdate = performance.now();
  if (state.camera.isOrthographicCamera) {
    state.targetZoom = Math.max(state.controls.minZoom, Math.min(state.controls.maxZoom, state.camera.zoom));
    return;
  }
  const distance = state.camera.position.distanceTo(state.controls.target);
  state.targetDistance = Math.max(state.minDistance, Math.min(state.maxDistance, Number.isFinite(distance) ? distance : state.minDistance));
}

function configureSmoothOrbitZoom(state, maxDim) {
  if (!state) return;
  const limits = smoothZoomLimits(maxDim);
  state.minDistance = limits.minDistance;
  state.maxDistance = limits.maxDistance;
  state.controls.minDistance = limits.minDistance;
  state.controls.maxDistance = limits.maxDistance;
  syncSmoothOrbitZoom(state);
}

function installSmoothOrbitZoom(camera, controls, domElement, maxDim) {
  const state = {camera, controls, domElement, minDistance: 0.05, maxDistance: 100, targetDistance: NaN, targetZoom: NaN, lastUpdate: performance.now(), interacting: false, wheel: null};
  configureSmoothOrbitZoom(state, maxDim);
  state.start = () => {state.interacting = true; syncSmoothOrbitZoom(state);};
  state.end = () => {state.interacting = false; syncSmoothOrbitZoom(state);};
  controls.addEventListener("start", state.start);
  controls.addEventListener("end", state.end);
  state.wheel = (event) => {
    if (!controls.enabled) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const delta = normalizedZoomWheelDelta(event, domElement);
    if (!delta) return;
    if (camera.isOrthographicCamera) {
      state.targetZoom = Math.max(controls.minZoom, Math.min(controls.maxZoom, state.targetZoom * Math.exp(-delta * 0.00135)));
      return;
    }
    const current = Number.isFinite(state.targetDistance)
      ? state.targetDistance
      : camera.position.distanceTo(controls.target);
    state.targetDistance = Math.max(state.minDistance, Math.min(state.maxDistance, current * Math.exp(delta * 0.00135)));
  };
  domElement.addEventListener("wheel", state.wheel, {passive: false, capture: true});
  return state;
}

function normalizedZoomWheelDelta(event, element) {
  const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? Math.max(element.clientHeight, 1) : 1;
  const delta = Number(event.deltaY) * scale;
  return Number.isFinite(delta) ? Math.max(-180, Math.min(180, delta)) : 0;
}

function updateSmoothOrbitZoom(state) {
  if (!state) return;
  if (state.interacting) {syncSmoothOrbitZoom(state); return;}
  const now = performance.now();
  const dt = Math.max(0, (now - state.lastUpdate) / 1000);
  state.lastUpdate = now;
  const alpha = 1 - Math.exp(-dt / 0.09);
  if (state.camera.isOrthographicCamera) {
    if (!Number.isFinite(state.targetZoom) || !(state.camera.zoom > 0)) return;
    const target = Math.max(state.controls.minZoom, Math.min(state.controls.maxZoom, state.targetZoom));
    state.camera.zoom *= Math.exp(Math.log(target / state.camera.zoom) * alpha);
    if (Math.abs(Math.log(target / state.camera.zoom)) < 1e-4) state.camera.zoom = target;
    state.camera.updateProjectionMatrix();
    return;
  }
  if (!Number.isFinite(state.targetDistance)) return;
  const offset = state.camera.position.clone().sub(state.controls.target);
  const distance = offset.length();
  if (!(distance > 1.0e-9) || !Number.isFinite(distance)) return;
  const target = Math.max(state.minDistance, Math.min(state.maxDistance, state.targetDistance));
  const tolerance = Math.max(target * 1.0e-4, 1.0e-4);
  const nextDistance = Math.abs(target - distance) <= tolerance ? target : distance * Math.exp(Math.log(target / distance) * alpha);
  state.camera.position.copy(state.controls.target).add(offset.multiplyScalar(nextDistance / distance));
}

function disposeSmoothOrbitZoom(state) {
  if (state?.wheel) state.domElement.removeEventListener("wheel", state.wheel, {capture: true});
  if (state?.start) state.controls.removeEventListener("start", state.start);
  if (state?.end) state.controls.removeEventListener("end", state.end);
}

function updateAxisWidget(THREE, widget, camera, origin, length) {
  const center = {x: 46, y: 44};
  const axisLength = 28;
  const axes = [
    {key: "x", vector: new THREE.Vector3(length, 0, 0)},
    {key: "y", vector: new THREE.Vector3(0, 0, length)},
    {key: "z", vector: new THREE.Vector3(0, length, 0)}
  ];
  const p0 = origin.clone().project(camera);
  axes.forEach((axis) => {
    const p1 = origin.clone().add(axis.vector).project(camera);
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const norm = Math.max(Math.hypot(dx, dy), 1.0e-6);
    const x2 = center.x + (dx / norm) * axisLength;
    const y2 = center.y - (dy / norm) * axisLength;
    const line = widget.querySelector(`[data-axis-line="${axis.key}"]`);
    const text = widget.querySelector(`[data-axis-text="${axis.key}"]`);
    line?.setAttribute("x1", center.x);
    line?.setAttribute("y1", center.y);
    line?.setAttribute("x2", x2);
    line?.setAttribute("y2", y2);
    text?.setAttribute("x", x2 + Math.sign(x2 - center.x || 1) * 7);
    text?.setAttribute("y", y2 + Math.sign(y2 - center.y || 1) * 7);
  });
}

async function renderTowerInteractive3d(geometry) {
  const container = $("towerInteractive3d");
  const info = $("towerNodeInfo");
  if (!container || !info) return;
  const nodes = geometry.nodes || [];
  const elems = geometry.elems || [];
  if (!nodes.length || !elems.length) return;
  const renderProject=currentProject||'';
  const renderRevision=beginInteractiveRender('tower');
  const {THREE, OrbitControls} = await loadThreeModules();
  if(!interactiveRenderIsCurrent('tower',renderRevision)||renderProject!==(currentProject||''))return;
  const previousViewport=captureInteractiveViewport(towerPreview3dState,container,'tower:'+(geometry.name||geometry.tower_name||''));
  disposeTowerPreview3d();

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const connected = new Map(nodes.map((node) => [node.id, []]));
  elems.forEach((elem) => {
    connected.get(elem.ni)?.push(elem);
    connected.get(elem.nj)?.push(elem);
  });

  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  container.innerHTML = "";
  container.appendChild(renderer.domElement);
  const axisWidget = document.createElement("div");
  axisWidget.className = "axis-widget";
  axisWidget.innerHTML = `
    <svg viewBox="0 0 92 82" aria-hidden="true">
      <line class="axis-line axis-x-line" data-axis-line="x" x1="46" y1="44" x2="74" y2="44"></line>
      <line class="axis-line axis-y-line" data-axis-line="y" x1="46" y1="44" x2="20" y2="28"></line>
      <line class="axis-line axis-z-line" data-axis-line="z" x1="46" y1="44" x2="46" y2="16"></line>
      <text class="axis-x-text" data-axis-text="x" x="80" y="48">X</text>
      <text class="axis-y-text" data-axis-text="y" x="12" y="25">Y</text>
      <text class="axis-z-text" data-axis-text="z" x="42" y="12">Z</text>
    </svg>
  `;
  container.appendChild(axisWidget);
  container.style.display = "block";
  setTowerPreviewCloseVisible(true);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(themeVar("--scene-bg", "#071625"));
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 10000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.screenSpacePanning = true;

  const nodeVectors = nodes.map((node) => towerNodeToVector(THREE, node));
  const box = new THREE.Box3().setFromPoints(nodeVectors);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 1);
  configureSafeOrbitControls(controls, maxDim);
  const smoothZoom = installSmoothOrbitZoom(camera, controls, renderer.domElement, maxDim);
  const resetCamera = () => {
    controls.target.copy(center);
    camera.position.set(center.x + maxDim * 1.15, center.y + maxDim * 0.85, center.z + maxDim * 1.35);
    camera.near = Math.max(maxDim / 1000, 0.01);
    camera.far = maxDim * 30;
    camera.updateProjectionMatrix();
    controls.update();
    syncSmoothOrbitZoom(smoothZoom);
  };
  resetCamera();
  restoreInteractiveViewport(previousViewport,camera,controls,smoothZoom);
  renderer.domElement.addEventListener("dblclick", resetCamera);

  const positions = [];

  elems.forEach((elem) => {
    const a = nodeById.get(elem.ni);
    const b = nodeById.get(elem.nj);
    if (!a || !b) return;
    positions.push(a.x, a.z, a.y, b.x, b.z, b.y);
  });
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const lineMaterial = new THREE.LineBasicMaterial({color: towerInteractiveLineColor()});
  const lines = new THREE.LineSegments(lineGeometry, lineMaterial);
  lines.userData.towerModelLine = true;
  scene.add(lines);

  const resize = () => {
    const rect = container.getBoundingClientRect();
    const width = Math.max(rect.width, 320);
    const height = Math.max(rect.height, 320);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };

  const click = (event) => {
    const rect = renderer.domElement.getBoundingClientRect();
    const node = findNearestProjectedNode(nodes, nodeVectors, camera, rect, event.clientX, event.clientY);
    if (!node) return;
    info.textContent = describeTowerNode(node, connected.get(node.id) || []);
    if (originalText.has(info.firstChild)) originalText.delete(info.firstChild);
    translateElement(info);
  };

  let diagnosticsCaptured = false;
  const capturePixelDiagnostics = () => {
    const gl = renderer.getContext();
    const width = renderer.domElement.width;
    const height = renderer.domElement.height;
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let nonWhite = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 245 || pixels[i + 1] < 245 || pixels[i + 2] < 245) nonWhite += 1;
    }
    container.dataset.nonWhitePixels = String(nonWhite);
    container.dataset.canvasPixels = String(width * height);
    diagnosticsCaptured = true;
  };

  const animate = () => {
    if (!towerPreview3dState || towerPreview3dState.renderer !== renderer) return;
    if (skipHiddenInteractiveFrame(towerPreview3dState, animate)) return;
    if (!orbitCameraIsFinite(camera, controls)) resetCamera();
    updateSmoothOrbitZoom(smoothZoom);
    controls.update();
    renderer.render(scene, camera);
    updateAxisWidget(THREE, axisWidget, camera, center, Math.max(maxDim * 0.25, 1));
    container.dataset.cameraDistance = String(camera.position.distanceTo(controls.target));
    container.dataset.cameraPosition = `${camera.position.x.toFixed(6)},${camera.position.y.toFixed(6)},${camera.position.z.toFixed(6)}`;
    if (!diagnosticsCaptured) capturePixelDiagnostics();
    towerPreview3dState.animation = requestAnimationFrame(animate);
  };

  resize();
  window.addEventListener("resize", resize);
  container.addEventListener("click", click);
  towerPreview3dState = {
    container,
    renderer,
    scene,
    camera,
    controls,
    smoothZoom,
    geometry: lineGeometry,
    material: lineMaterial,
    resize,
    resetCamera,
    click,
    animation: null
  };
  stampInteractiveViewport(towerPreview3dState,'tower:'+(geometry.name||geometry.tower_name||''));
  window.tlsTowerPreview3dDiagnostics = () => {
    return {
      width: renderer.domElement.width,
      height: renderer.domElement.height,
      nonWhite: Number(container.dataset.nonWhitePixels || 0),
      lineSegments: positions.length / 6,
      axisWidget: Boolean(container.querySelector(".axis-widget")),
      nodeMarkers: container.querySelectorAll("circle, .node-marker").length,
      cameraDistance: camera.position.distanceTo(controls.target)
    };
  };
  animate();

  info.textContent = "点击杆件交汇处查看节点坐标。";
  if (originalText.has(info.firstChild)) originalText.delete(info.firstChild);
  translateElement(info);
}

async function showTowerInlinePreview(tower) {
  const image = $("towerInlinePreviewImage");
  const view3d = $("towerInteractive3d");
  const empty = $("towerInlinePreviewEmpty");
  const title = $("towerPreviewTitle");
  const meta = $("towerPreviewMeta");
  const figLink = $("towerMatlabFigLink");
  if (!image || !view3d || !empty || !title || !meta || !figLink) return;
  title.textContent = `${tower.name} 示意图`;
  meta.textContent = tower.preview || "当前塔型没有可用示意图。";
  figLink.textContent = tower.matlab_fig || "无 MATLAB 图文件";
  figLink.href = tower.matlab_fig || "#";
  figLink.toggleAttribute("aria-disabled", !tower.matlab_fig);
  if (originalText.has(title.firstChild)) originalText.delete(title.firstChild);
  if (originalText.has(meta.firstChild)) originalText.delete(meta.firstChild);
  if (originalText.has(figLink.firstChild)) originalText.delete(figLink.firstChild);
  image.style.display = "none";
  view3d.style.display = "none";
  disposeTowerPreview3d();
  setTowerPreviewCloseVisible(true);
  empty.style.display = "grid";
  if (tower.preview) {
    image.onload = () => {
      image.style.display = "block";
      empty.style.display = "none";
    };
    image.onerror = () => {
      image.style.display = "none";
      empty.style.display = "grid";
      meta.textContent = "示意图加载失败。";
      if (originalText.has(meta.firstChild)) originalText.delete(meta.firstChild);
      translateElement(meta);
    };
    image.src = tower.preview;
  }
  try {
    const geometry = await api(`/api/tower-types/${encodeURIComponent(tower.name)}/geometry`);
    await renderTowerInteractive3d(geometry);
    image.style.display = "none";
    empty.style.display = "none";
    meta.textContent = "已基于 tower_parametric_nodes.csv 和 tower_parametric_elems.csv 重建三维交互图。";
    if (originalText.has(meta.firstChild)) originalText.delete(meta.firstChild);
    translateElement(meta);
  } catch (err) {
    console.warn(err);
  }
  translateElement(title.closest(".tower-preview-panel"));
  (view3d.style.display === "block" ? view3d : image).scrollIntoView({block: "nearest", behavior: "smooth"});
}


function replaceTableRows(tableId, rows) {
  const body = $(tableId);
  if (!body) return;
  body.innerHTML = "";
  const normalizedRows = tableId === "towerBodyRows" ? normalizeTowerBodyRows(rows)
    : tableId === "towerWidthProfileRows" ? normalizeTowerWidthProfileRows(rows)
      : tableId === "towerDiaphragmRows" ? normalizeTowerDiaphragmRows(rows) : rows;
  normalizedRows.forEach((row) => appendEditableRow(tableId, row));
}


function renderExistingTowerTypes() {
  const rows = $("existingTowerRows");
  if (!rows) return;
  rows.innerHTML = "";
  towerTypes.forEach((tower) => {
    const tr = document.createElement("tr");
    [tower.name, tower.height || "", tower.node_count || "", tower.elem_count || ""].forEach((value) => {
      const td = document.createElement("td");
      td.textContent = value;
      tr.appendChild(td);
    });

    const previewTd = document.createElement("td");
    if (tower.preview) {
      const previewButton = document.createElement("button");
      previewButton.type = "button";
      previewButton.className = "secondary compact";
      previewButton.textContent = "查看示意图";
      previewButton.onclick = () => showTowerInlinePreview(tower);
      previewTd.appendChild(previewButton);
    } else {
      previewTd.textContent = "无";
    }
    tr.appendChild(previewTd);

    const editTd = document.createElement("td");
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "secondary compact";
    editButton.textContent = "编辑";
    editButton.onclick = () => editExistingTower(tower.name);
    editTd.appendChild(editButton);
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "secondary compact danger";
    deleteButton.textContent = "删除";
    deleteButton.onclick = () => deleteExistingTower(tower.name);
    editTd.appendChild(deleteButton);
    tr.appendChild(editTd);
    rows.appendChild(tr);
  });
  translateElement(rows);
}

async function deleteExistingTower(name) {
  const label = name || "";
  if (!confirm(`${translateText("确认删除塔型：")}${label}？${translateText("该操作会删除 batch_build/tower_types 中对应塔型目录，并从 WebUI 自动塔型配置中移除。")}`)) return;
  try {
    await api(`/api/tower-types/${encodeURIComponent(name)}`, {method: "DELETE"});
    await loadTowerTypes();
    renderAllTables();
    alert(translateText("塔型已删除。"));
  } catch (err) {
    alert(localizeRuntimeMessage(err.message));
  }
}

function towerEditParametersMessage() {
  return languageText(
    "该塔型缺少完整的可编辑建模参数，不能载入编辑；原塔型和当前输入均未改变。",
    "This tower type has no complete editable modeling parameters. The original tower and current inputs are unchanged.",
    "該塔型缺少完整的可編輯建模參數，無法載入編輯；原塔型與目前輸入均未改變。"
  );
}

function prepareTowerEditRows(config) {
  const invalid = () => { throw new Error(towerEditParametersMessage()); };
  if (!config || !Array.isArray(config.body_rows) || !config.body_rows.length) invalid();
  for (const key of ["body_rows", "width_profile_rows", "width_zone_rows", "diaphragm_rows", "head_rows", "bracing_rows"]) {
    if (key in config && (!Array.isArray(config[key]) || config[key].some((row) => !row || typeof row !== "object" || Array.isArray(row)))) invalid();
  }
  const copy = (rows) => JSON.parse(JSON.stringify(rows));
  const bodyRows = normalizeTowerBodyRows(copy(config.body_rows));
  if (bodyRows.some((row) => !Number.isFinite(Number(row.height)) || !(Number(row.height) > 0))) invalid();
  let widthRows = config.width_profile_rows;
  if (!widthRows?.length) {
    // Legacy widths may be converted, but a missing width must not become a fictitious 1 m tower.
    const hasWidths = config.width_zone_rows?.some((row) =>
      Number.isFinite(Number(row.bottom_width)) && Number(row.bottom_width) > 0 &&
      Number.isFinite(Number(row.top_width)) && Number(row.top_width) > 0
    ) || bodyRows.some((row) => Number.isFinite(Number(row.width_control)) && Number(row.width_control) > 0);
    if (!hasWidths) invalid();
    widthRows = legacyWidthProfileFromRows(bodyRows, config.width_zone_rows);
  }
  const widthProfileRows = normalizeTowerWidthProfileRows(copy(widthRows));
  if (widthProfileRows.some((row) => !Number.isFinite(Number(row.width))) ||
      towerWidthState(bodyRows, widthProfileRows).errors.length) invalid();
  return {
    bodyRows, widthProfileRows,
    diaphragmRows: normalizeTowerDiaphragmRows(copy(config.diaphragm_rows ?? legacyDiaphragmsFromBodyRows(bodyRows))),
    headRows: copy(config.head_rows ?? []),
    bracingRows: copy(config.bracing_rows ?? [])
  };
}

async function editExistingTower(name) {
  try {
    const config = await api(`/api/tower-types/${encodeURIComponent(name)}`);
    // Validate and prepare every table before changing the current editor.
    const rows = prepareTowerEditRows(config);
    showModelSection("model-tower");
    $("newTowerName").value = config.name || name;
    TABLES.towerBodyRows.rows = rows.bodyRows;
    TABLES.towerWidthProfileRows.rows = rows.widthProfileRows;
    TABLES.towerDiaphragmRows.rows = rows.diaphragmRows;
    TABLES.towerHeadRows.rows = rows.headRows;
    TABLES.towerBracingRows.rows = rows.bracingRows;
    replaceTableRows("towerBodyRows", TABLES.towerBodyRows.rows);
    replaceTableRows("towerWidthProfileRows", TABLES.towerWidthProfileRows.rows);
    replaceTableRows("towerDiaphragmRows", TABLES.towerDiaphragmRows.rows);
    replaceTableRows("towerHeadRows", TABLES.towerHeadRows.rows);
    replaceTableRows("towerBracingRows", TABLES.towerBracingRows.rows);
    refreshTowerDerivedRows(false);
    setModelDirty(true, "有未保存修改");
    updateModelModeState();
    $("newTowerName").closest(".panel")?.scrollIntoView({block: "start", behavior: "smooth"});
  } catch (err) {
    alert(localizeRuntimeMessage(err.message));
  }
}

function openImageModal(title, src) {
  const modal = $("schematicModal");
  modal.dataset.schematicKind = "image";
  delete modal.dataset.schematicScope;
  delete modal.dataset.schematicCode;
  delete modal.dataset.schematicName;
  $("schematicTitle").textContent = title;
  modal.classList.add("active");
  modal.setAttribute("aria-hidden", "false");
  $("schematicEmpty").style.display = "none";
  $("schematicImage").style.display = "block";
  $("schematicImage").onload = () => {
    $("schematicImage").style.display = "block";
    $("schematicEmpty").style.display = "none";
  };
  $("schematicImage").onerror = () => {
    $("schematicImage").style.display = "none";
    $("schematicEmpty").style.display = "grid";
  };
  $("schematicImage").src = src;
  translateElement($("schematicTitle"));
}

async function saveLibrary() {
  try {
    libraryData = await api("/api/library", {
      method: "POST",
      body: JSON.stringify(collectLibrary())
    });
    renderAllTables();
    setLibraryDirty(false, ["已保存", "Saved", "已儲存"]);
  } catch (err) {
    setLibraryDirty(true, ["保存失败", "Save failed", "儲存失敗"]);
    alert(localizeRuntimeMessage(err.message));
  }
}

async function resetLibrary() {
  libraryData = await api("/api/library", {
    method: "POST",
    body: JSON.stringify({reset: true})
  });
  renderAllTables();
  setLibraryDirty(false);
}

async function loadProjects() {
  const data = await api("/api/projects");
  const rows = $("projectRows");
  rows.innerHTML = "";

  for (const p of data.projects) {
    const tr = document.createElement("tr");
    tr.className = currentProject === p.project_id ? "selected-row" : "";
    tr.innerHTML = `
      <td>${p.project_name}</td>
      <td class="mono">${p.project_id}</td>
      <td>${p.status}</td>
      <td class="inline-actions">
        <button class="compact" data-project-id="${p.project_id}">选择</button>
        <button class="secondary compact danger" data-delete-project-id="${p.project_id}" data-project-name="${p.project_name}">删除</button>
      </td>
    `;
    rows.appendChild(tr);
  }

  rows.querySelectorAll("[data-project-id]").forEach((button) => {
    button.onclick = () => selectProject(button.dataset.projectId);
  });
  rows.querySelectorAll("[data-delete-project-id]").forEach((button) => {
    button.onclick = () => deleteProject(button.dataset.deleteProjectId, button.dataset.projectName || "");
  });
  translateElement(rows);
  syncNavigationUrl();
}

async function deleteProject(projectId, projectName) {
  const label = projectName ? `${projectName} (${projectId})` : projectId;
  if (!confirm(`${translateText("确认删除项目：")}${label}？${translateText("该操作会删除该项目目录下的输入、模型、荷载、结果和日志文件。")}`)) return;
  await api(`/api/projects/${projectId}`, {method: "DELETE"});
  if (currentProject === projectId) {
    currentProject = "";
    currentProjectData = null;
    currentTask = "";
    $("projectDetail").textContent = translateText("尚未选择项目。");
    $("taskRows").innerHTML = "";
    $("logBox").textContent = "";
    projectProcessResults = [];
    if (selectedUnifiedResult.startsWith("project:")) selectedUnifiedResult = "";
    renderEarthquakeResultRows();
    updateSidebarDashboard();
  }
  await loadProjects();
}

function firstProjectValue(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "");
}

function setProjectControlValue(id, ...values) {
  const value = firstProjectValue(...values);
  const node = $(id);
  if (!node || value === undefined) return;
  const text = String(value);
  if (node.tagName === "SELECT" && !Array.from(node.options).some((option) => option.value === text)) return;
  setControlValue(id, text);
}

function nonemptyProjectConfig(...configs) {
  return configs.find((config) => config && typeof config === "object" && Object.keys(config).length) || {};
}

function applyProjectAnalysisInputState(state) {
  const config = nonemptyProjectConfig(state.analysis_config, state.wind_analysis_config, state.seismic_analysis_config);
  if (!Object.keys(config).length) return;
  const scalarControls = {
    analysisType: [config.analysis_type],
    modalTarget: [config.modal_target],
    numModes: [config.num_modes],
    jobName: [config.job_name],
    analysisDuration: [config.duration],
    outputIntervalField: [config.output_interval_field, config.output_requests?.output_interval_field],
    outputIntervalHistory: [config.output_interval_history, config.output_requests?.output_interval_history],
    discardInitialTime: [config.discard_initial_time],
    windInitialization: [config.wind_initialization,"ramp_mean_then_fluctuation"],
    meanRampDuration: [config.mean_ramp_duration_s,1],
    initialTimeStep: [config.initial_time_step],
    minTimeStep: [config.min_time_step],
    maxTimeStep: [config.max_time_step],
    dampingMode: [config.damping?.mode],
    xiGlobal: [config.damping?.xi_global],
    xiTower: [config.damping?.xi_tower],
    xiLine: [config.damping?.xi_line],
    dampingF1: [config.damping?.f1],
    dampingF2: [config.damping?.f2],
    materialNonlinearityModel: [config.material_nonlinearity?.model]
  };
  const seismicDirections = new Set((config.seismic_assignments || []).map((row) => String(row.direction || "").toUpperCase()).filter((value) => ["X", "Y", "Z"].includes(value)));
  if (seismicDirections.size) scalarControls.seismicDirectionMode = [seismicDirections.size];
  Object.entries(scalarControls).forEach(([id, values]) => setProjectControlValue(id, ...values));
  setControlChecked("skipRun", Boolean(config.skip_run));
  updateAnalysisTypeState();
  updateMaterialNonlinearityState();
  renderSeismicAssignmentRows();
}

function seismicProjectContext() {
  return {
    projectId: currentProject || "",
    towerRows: projectModelSource(currentProjectData) ? collectModelDetails().chainPointRows || [] : [],
    coordinateSystem: $("seismicCoordinateSystem")?.value || "global",
    principalAzimuth: numberInputValue("seismicPrincipalAzimuth", 0),
    componentDirections: selectedSeismicDirections(),
  };
}

function dispatchSeismicContext() {
  if (!currentProject || pendingProjectSeismicConfig?.projectId !== currentProject) return;
  $("earthquakeModuleFrame")?.contentWindow?.postMessage({type: "tls-seismic-context", context: seismicProjectContext()}, window.location.origin);
}

function dispatchProjectSeismicConfig() {
  const frame = $("earthquakeModuleFrame");
  if (!frame?.contentWindow || !pendingProjectSeismicConfig) return;
  frame.contentWindow.postMessage({type: "tls-seismic-config", projectId: pendingProjectSeismicConfig.projectId, config: pendingProjectSeismicConfig.config, context: seismicProjectContext()}, window.location.origin);
}

async function saveProjectModuleInput(module, config) {
  if (!currentProject) return null;
  const projectId = currentProject;
  const record = await api(`/api/projects/${projectId}/module-input`, {
    method: "POST",
    body: JSON.stringify({module, config})
  });
  if (currentProject === projectId && currentProjectData) {
    currentProjectData.input_state = currentProjectData.input_state || {};
    currentProjectData.input_state[`${module}_config`] = record;
  }
  return record;
}

function applyProjectInputState(project) {
  pendingSeismicResultRequest = null;
  window.clearTimeout(seismicResultDispatchTimer);
  const state = project?.input_state || {};
  applyProjectModelInputState(project);
  applyProjectLoadInputState(project);
  applyProjectAnalysisInputState(state);
  const seismicCommon = state.earthquake_config?.common || {};
  const loading = state.seismic_loading_config || {};
  const canonical = loading.settings_source === "loads";
  setProjectControlValue("seismicCoordinateSystem", canonical ? loading.coordinate_system : seismicCommon.coordinate_system, loading.coordinate_system, "global");
  setProjectControlValue("seismicPrincipalAzimuth", canonical ? loading.principal_azimuth_deg : seismicCommon.principal_azimuth_deg, loading.principal_azimuth_deg, 0);
  const directions = (canonical ? loading.component_directions : seismicCommon.component_directions) || (seismicCommon.component_mode ? ["X", "Y", "Z"].slice(0, seismicCommon.component_mode) : loading.component_directions) || ["X"];
  setSeismicDirections(directions);
  seismicAssignmentDraft = loading.assignments || [];
  seismicAssignmentProject = project?.project_id || "";
  earthquakeAnalysisRecords = [];
  renderSeismicAssignmentRows(false);
  renderSavedSeismicLoadingSummary();
  const projectLoadCategory = state.earthquake_config && Object.keys(state.earthquake_config).length ? "seismic" : "wind";
  showLoadCategory(projectLoadCategory);
  if (projectLoadCategory === "seismic") showSeismicMode(state.earthquake_config.mode || "response");
  pendingProjectSeismicConfig = {
    projectId: project?.project_id || "",
    config: state.earthquake_config && typeof state.earthquake_config === "object" ? state.earthquake_config : {}
  };
  dispatchProjectSeismicConfig();
  restoreProjectCfdWindFile(project);
}

function projectLoadSummary(project) {
  const config = project?.input_state?.earthquake_config || {};
  const tasks = project?.tasks || [];
  const seismic = Object.keys(config).length > 0;
  const task = [...tasks].reverse().find((item) => item.task_type === (seismic ? "load_seismic" : "load_wind"));
  const status = String(task?.display_status || task?.status || "").toLowerCase();
  const generated = seismic
    ? project?.load_states?.seismic?.status === "generated" || (!project?.load_states && ["success", "completed"].includes(status) && Boolean(project?.last_seismic_dir || task?.artifacts?.files?.length))
    : project?.load_states ? project.load_states.wind?.status === "generated" : Boolean(project?.wind_inp || project?.generated_wind_config);
  return {seismic, config, generated, status, task};
}

function renderProjectDetail(p) {
  if (!p || !$("projectDetail")) return;
  const load = projectLoadSummary(p);
  const row = (label, value) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`;
  const missing = translateText("未生成");
  const loadRows = load.seismic ? [
    row(languageText("地震动生成方式", "Earthquake History Source", "地震動生成方式"), earthquakeResultModeLabel(load.config.mode)),
    row(languageText("地震荷载时程", "Earthquake Load Histories", "地震荷載時程"), load.generated ? p.last_seismic_dir || translateText("已生成") : missing),
    row(languageText("地震荷载配置", "Earthquake Load Configuration", "地震荷載配置"), languageText("已加载", "Loaded", "已載入")),
    row(languageText("地震分析 INP", "Earthquake Analysis INP", "地震分析 INP"), (/[/\\]seismic[/\\]/i.test(p.last_analysis_inp || "") ? p.last_analysis_inp : "") || [...(p.tasks || [])].reverse().find((item) => String(item.task_type || "").startsWith("analysis_seismic"))?.output?.inp_file || missing),
  ] : [
    row(translateText("风荷载 INP"), p.wind_inp || missing),
    row(translateText("风配置脚本"), p.generated_wind_config || missing),
  ];
  $("projectDetail").innerHTML = `<table class="detail-table"><tbody>${[
    row(translateText("项目名称"), p.project_name),
    row(translateText("项目编号"), p.project_id),
    row(translateText("状态"), translateText(displayStatusLabel(p.status))),
    row(translateText("静力 INP"), p.static_inp || missing),
    ...loadRows,
    ...["wind_velocity", "wind", "seismic"].map((kind) => row(kind === "wind_velocity" ? languageText("风速状态", "Wind-Velocity Status", "風速狀態") : kind === "wind" ? languageText("风荷载状态", "Wind Load Status", "風荷載狀態") : languageText("地震荷载状态", "Earthquake Load Status", "地震荷載狀態"), ({generated: languageText("已生成", "Generated", "已生成"), missing: languageText("未生成", "Missing", "未生成"), stale: languageText("输入或源风速已更改，需重新生成", "Stale: inputs or source velocity changed; regenerate", "输入或源风速已更改，需重新生成")})[p.load_states?.[kind]?.status] || missing)),
    row(translateText("最近结果"), p.last_result_dir || translateText("无")),
  ].join("")}</tbody></table>`;
}

async function selectProject(projectId, {restoreInputs = true} = {}) {
  if (restoreInputs) currentProject = projectId;
  else if (currentProject !== projectId) return;
  const p = await api(`/api/projects/${projectId}`);
  if (currentProject !== projectId) return;
  currentProjectData = p;
  if (restoreInputs) applyProjectInputState(p);

  renderProjectDetail(p);

  await Promise.all([loadFiles(), loadProjectProcessResults()]);
  await loadEarthquakeAnalysisRecords({restoreResult: restoreInputs});
  renderTasks(p.tasks || []);
  const pointFile = p.last_geometry_force_points || p.last_force_points || "";
  if (restoreInputs || (pointFile && windPreviewMeta.point_file !== pointFile)) await restoreSelectedProjectLoadResults();
  await loadProjects();
  translateElement($("projectDetail"));
  syncNavigationUrl();
}

function renderTasks(tasks) {
  const rows = $("taskRows");
  rows.innerHTML = "";

  const projectRows = tasks.map((task) => ({
    source: "project",
    id: task.task_id,
    typeLabel: [
      projectProcessTypeLabel(task.task_type,task.output?.generation_stage),
      String(task.task_type || "") === "load_wind"
        ? (task.output?.wind_task_label || task.input?.wind_task_label || "")
        : ""
    ].filter(Boolean).join(" · "),
    status: task.display_status || task.status,
    rawStatus: task.status,
    runtime: task.runtime || {},
    modelRevisionText: task.model_revision
      ? `${languageText("提交模型版本", "Submitted model revision", "提交模型版本")}: ${task.model_revision.slice(0, 12)} · ${languageText("当前模型版本", "Current model revision", "目前模型版本")}: ${(task.current_model_revision || "").slice(0, 12)}`
      : task.dependency_verification_state === "legacy_dependency_snapshot_unverified"
        ? languageText("历史任务：提交时依赖未经验证", "Legacy task: submission dependencies unverified", "歷史任務：提交時依賴未經驗證") : "",
    errorMessage: task.runtime?.error_message || task.error_message || "",
    revisionText: task.input_revision ? `${languageText("提交版本", "Submitted revision", "提交版本")}: ${task.input_revision.slice(0, 12)}${task.current_input_revision ? ` · ${languageText("完成时当前版本", "Current revision at completion", "完成時目前版本")}: ${task.current_input_revision.slice(0, 12)}` : ""}${task.publication_state === "historical_only" ? ` · ${languageText("仅保留历史结果，不更新当前结果", "Historical result only; current result unchanged", "僅保留歷史結果，不更新目前結果")}` : ""}` : "",
    sortTime: task.end_time || task.start_time || ""
  }));
  const earthquakeRows = earthquakeAnalysisRecords.map((record) => ({
    source: "earthquake",
    id: record.job_id,
    typeLabel: languageText(
      `地震激励（${earthquakeResultModeLabel(record.mode)}）`,
      `Earthquake Excitation (${earthquakeResultModeLabel(record.mode)})`,
      `地震激勵（${earthquakeResultModeLabel(record.mode)}）`
    ),
    status: record.status,
    rawStatus: record.status,
    runtime: {},
    errorMessage: record.error_message || "",
    sortTime: record.completed_at || record.created_at || "",
    projectScoped: record.source === "project"
  })).filter((record) => !record.projectScoped);
  const allRows = [...projectRows, ...earthquakeRows].sort((left, right) =>
    String(right.sortTime).localeCompare(String(left.sortTime))
  );

  if (!allRows.length) {
    rows.innerHTML = `<tr><td colspan="4" class="muted">${escapeHtml(languageText("暂无任务记录。", "No task records are available.", "暫無任務記錄。"))}</td></tr>`;
  }
  for (const t of allRows) {
    const runtime = t.runtime;
    const displayStatus = t.status;
    const statusClass = taskStatusClass(displayStatus);
    const phaseText = runtime.phase_text || runtime.phase || "";
    const elapsedText = runtime.elapsed_text || "";
    const errorText = t.errorMessage;
    const tr = document.createElement("tr");
    tr.className = (t.source === "project" && currentTask === t.id) || (t.source === "earthquake" && currentEarthquakeLogJob === t.id) ? "selected-row" : "";
    tr.innerHTML = `
      <td>${escapeHtml(t.typeLabel)}${t.modelRevisionText ? `<div class="muted small-status-line">${escapeHtml(t.modelRevisionText)}</div>` : ""}${t.revisionText ? `<div class="muted small-status-line">${escapeHtml(t.revisionText)}</div>` : ""}</td>
      <td><span class="task-status ${statusClass}">${escapeHtml(earthquakeResultStatusLabel(displayStatus))}</span>${phaseText ? `<div class="muted small-status-line">${escapeHtml(phaseText)}</div>` : ""}${elapsedText ? `<div class="muted small-status-line">运行时长 ${escapeHtml(elapsedText)}</div>` : ""}${errorText ? `<div class="error">${escapeHtml(errorText)}</div>` : ""}</td>
      <td><button class="link-button mono" data-task-log-source="${t.source}" data-task-log-id="${escapeHtml(t.id)}">${escapeHtml(t.id)}</button></td>
      <td><button class="secondary compact danger" data-delete-task-source="${t.source}" data-delete-task-id="${escapeHtml(t.id)}" ${["queued", "running"].includes(String(t.rawStatus).toLowerCase()) ? "disabled" : ""}>删除</button></td>
    `;
    rows.appendChild(tr);
  }

  rows.querySelectorAll("[data-task-log-id]").forEach((button) => {
    button.onclick = () => button.dataset.taskLogSource === "earthquake"
      ? selectEarthquakeTaskLog(button.dataset.taskLogId)
      : selectTask(button.dataset.taskLogId);
  });
  rows.querySelectorAll("[data-delete-task-id]").forEach((button) => {
    button.onclick = () => button.dataset.deleteTaskSource === "earthquake"
      ? deleteEarthquakeResult(button.dataset.deleteTaskId)
      : deleteTask(button.dataset.deleteTaskId);
  });
  if (currentProjectData) currentProjectData.tasks = tasks;
  updateSidebarDashboard();
  translateElement(rows);
}

function taskStatusClass(status) {
  const value = String(status || "").toLowerCase();
  if (value === "running" || value === "queued") return "is-running";
  if (value === "success" || value === "completed") return "is-success";
  if (value === "failed") return "is-failed";
  return "";
}

function taskStateValue(status) {
  const value = String(status || "").toLowerCase();
  if (value === "success") return 1;
  if (value === "running") return 0.66;
  if (value === "queued") return 0.42;
  if (value === "failed") return 0.12;
  return 0.25;
}

function setSidebarMeter(barId, stateId, ratio, label) {
  const bar = $(barId);
  const state = $(stateId);
  if (bar) bar.style.width = `${Math.max(0, Math.min(1, ratio)) * 100}%`;
  if (state) state.textContent = translateText(label);
}

function displayStatusLabel(status, fallback = "已选择") {
  const value = String(status || "").toLowerCase();
  if (value === "success") return "已完成";
  if (value === "running") return "运行中";
  if (value === "queued") return "排队中";
  if (value === "failed") return "失败";
  return status || fallback;
}

function updateSidebarFlow(stageRatios) {
  const xs = [28, 75, 122, 168];
  const completed = stageRatios.filter((value) => value >= 1).length;
  const activeIndex = Math.min(completed, xs.length - 1);
  const progress = $("sidebarFlowProgress");
  if (progress) progress.setAttribute("d", `M28 36 H${xs[activeIndex]}`);
  [
    ["sidebarStepModel", 0],
    ["sidebarStepLoad", 1],
    ["sidebarStepAnalysis", 2],
    ["sidebarStepResult", 3]
  ].forEach(([id, index]) => {
    const node = $(id);
    if (!node) return;
    node.classList.toggle("done", stageRatios[index] >= 1);
    node.classList.toggle("current", stageRatios[index] > 0 && stageRatios[index] < 1 || index === activeIndex && stageRatios[index] < 1);
  });
}

function updateSidebarSparkline(tasks = []) {
  const spark = $("sidebarTaskSparkline");
  if (!spark) return;
  const recent = [...tasks].slice(-6);
  const values = recent.length ? recent.map((task) => taskStateValue(task.display_status || task.status)) : [0, 0, 0, 0, 0, 0];
  while (values.length < 6) values.unshift(0);
  const points = values.map((value, index) => {
    const x = 8 + index * 36;
    const y = 38 - Math.max(0, Math.min(1, value)) * 28;
    return `${x},${y.toFixed(1)}`;
  }).join(" ");
  spark.setAttribute("points", points);
}

function updateSidebarDashboard() {
  const p = currentProjectData;
  const tasks = p?.tasks || [];
  const hasProject = Boolean(p);
  const modelRatio = p?.static_inp ? 1 : 0;
  const load = projectLoadSummary(p);
  const loadRatio = load.generated ? 1 : taskStateValue(load.status);
  const analysisTask = tasks.find((task) => String(task.task_type || "").startsWith("analysis_"));
  const analysisRatio = analysisTask ? taskStateValue(analysisTask.display_status || analysisTask.status) : 0;
  const resultRatio = p?.last_result_dir ? 1 : 0;

  const projectState = $("sidebarProjectState");
  if (projectState) {
    const text = hasProject ? displayStatusLabel(p.status) : "未选择";
    projectState.textContent = translateText(text);
  }
  setSidebarMeter("sidebarModelBar", "sidebarModelState", modelRatio, modelRatio ? "已生成" : "待生成");
  const loadLabel = load.generated ? "已生成" : ["queued", "running"].includes(load.status) ? "运行中" : load.status === "failed" ? "失败" : "待生成";
  setSidebarMeter("sidebarLoadBar", "sidebarLoadState", loadRatio, loadLabel);
  let analysisLabel = "待生成";
  const analysisStatus = String(analysisTask?.display_status || analysisTask?.status || "").toLowerCase();
  if (analysisStatus === "success") analysisLabel = "已生成";
  else if (analysisStatus === "running" || analysisStatus === "queued") analysisLabel = "运行中";
  else if (analysisStatus === "failed") analysisLabel = "失败";
  setSidebarMeter("sidebarAnalysisBar", "sidebarAnalysisState", analysisRatio, analysisLabel);
  setSidebarMeter("sidebarResultBar", "sidebarResultState", resultRatio, resultRatio ? "已完成" : "待输出");
  updateSidebarFlow([modelRatio, loadRatio, analysisRatio >= 1 ? 1 : analysisRatio, resultRatio]);
  updateSidebarSparkline(tasks);
}

function ensureLogMonitorPanel() {
  if ($("taskLogMonitor")) return $("taskLogMonitor");
  const logBox = $("logBox");
  if (!logBox?.parentElement) return null;
  const panel = document.createElement("div");
  panel.id = "taskLogMonitor";
  panel.className = "task-log-monitor";
  panel.innerHTML = [
    "<div class=\"log-monitor-row\">",
    "<span id=\"taskLogStatus\" class=\"task-status\">No task</span>",
    "<span id=\"taskLogElapsed\">Elapsed --</span>",
    "<span id=\"taskLogHeartbeat\">Log not loaded</span>",
    "<span id=\"taskLogHint\">Select a task to refresh status.</span>",
    "</div>"
  ].join("");
  logBox.parentElement.insertBefore(panel, logBox);
  translateElement(panel);
  return panel;
}

function updateTaskLogMonitor(data) {
  ensureLogMonitorPanel();
  const task = data?.task || {};
  const runtime = task.runtime || {};
  const status = String(task.display_status || task.status || "unknown");
  const size = Number(data?.log_size || 0);
  const mtime = Number(data?.log_mtime || 0);
  const changed = size !== currentTaskLogMeta.size || mtime !== currentTaskLogMeta.mtime;
  currentTaskLogMeta.unchangedCount = changed ? 0 : currentTaskLogMeta.unchangedCount + 1;
  currentTaskLogMeta.size = size;
  currentTaskLogMeta.mtime = mtime;

  const statusNode = $("taskLogStatus");
  if (statusNode) {
    statusNode.className = "task-status " + taskStatusClass(status);
    statusNode.textContent = status;
  }
  const elapsed = $("taskLogElapsed");
  if (elapsed) {
    const phase = runtime.phase_text || runtime.phase || status;
    elapsed.textContent = "Phase " + phase + "; elapsed " + (runtime.elapsed_text || "--");
  }
  const heartbeat = $("taskLogHeartbeat");
  if (heartbeat) {
    const time = mtime ? new Date(mtime * 1000).toLocaleTimeString() : "no log file";
    heartbeat.textContent = "Log size " + size + " B; updated " + time;
  }
  const hint = $("taskLogHint");
  if (hint) {
    let text = "Log auto-refresh is active.";
    if (status === "running" && changed) text = "Running: log is still updating.";
    else if (status === "running" && currentTaskLogMeta.unchangedCount >= 4) text = "Running but log has not changed recently; external solver may be waiting or stalled.";
    else if (status === "failed" || data?.has_error) text = "Error detected: inspect the log, Abaqus .msg/.dat, or FAILURE_REASON.";
    else if (status === "success") text = "Task completed.";
    hint.textContent = text;
  }
}

async function deleteTask(taskId) {
  if (!taskId) return;
  const managedResult = projectProcessResults.find((record) => record.task_id === taskId && record.tracked);
  if (managedResult) {
    await deleteProjectProcessResult(taskId);
    return;
  }
  if (!confirm(`${translateText("确认删除任务：")}${taskId}？${translateText("该操作会删除任务记录和对应日志文件。")}`)) return;
  await api(`/api/tasks/${taskId}`, {method: "DELETE"});
  if (currentTask === taskId) {
    currentTask = "";
    $("logBox").textContent = "";
    currentTaskLogMeta = {size: 0, mtime: 0, unchangedCount: 0};
    updateTaskLogMonitor({task: {status: "未选择任务"}, log_size: 0, log_mtime: 0});
  }
  if (currentProject) {
    const p = await api(`/api/projects/${currentProject}`);
    renderTasks(p.tasks || []);
    await Promise.all([loadFiles(), loadProjectProcessResults()]);
  }
}

async function selectTask(taskId) {
  currentTask = taskId;
  currentEarthquakeLogJob = "";
  currentTaskLogMeta = {size: 0, mtime: 0, unchangedCount: 0};
  renderTasks(currentProjectData?.tasks || []);
  await refreshCurrentTaskLog();
}

async function selectEarthquakeTaskLog(jobId) {
  currentTask = "";
  currentEarthquakeLogJob = jobId;
  currentTaskLogMeta = {size: 0, mtime: 0, unchangedCount: 0};
  renderTasks(currentProjectData?.tasks || []);
  await refreshCurrentEarthquakeTaskLog();
}

async function refreshCurrentEarthquakeTaskLog() {
  if (!currentEarthquakeLogJob) return null;
  const record = earthquakeAnalysisRecords.find((item) => item.job_id === currentEarthquakeLogJob);
  if (!record) return null;
  let logText = "";
  try {
    if (record.log_url) {
      const response = await fetch(record.log_url, {cache: "no-store"});
      if (!response.ok) throw new Error(String(response.status));
      logText = await response.text();
    }
    $("logBox").textContent = logText || translateText("未读取运行日志。");
    updateTaskLogMonitor({
      task: {
        task_id: record.job_id,
        task_type: "earthquake_excitation",
        status: record.status,
        display_status: record.status,
        runtime: {phase: record.status, phase_text: earthquakeResultStatusLabel(record.status)}
      },
      log_size: new Blob([logText]).size,
      log_mtime: 0,
      has_error: String(record.status).toLowerCase() === "failed",
      log: logText
    });
    return record;
  } catch (error) {
    $("logBox").textContent = translateText("无法读取运行日志。");
    updateTaskLogMonitor({task: {status: "failed"}, log_size: 0, log_mtime: 0, has_error: true});
    return null;
  }
}

async function refreshCurrentTaskLog() {
  if (!currentTask) return;
  try {
    const log = await api(`/api/tasks/${currentTask}/logs`);
    $("logBox").textContent = log.log || "";
    updateTaskLogMonitor(log);
    return log;
  } catch (err) {
    $("logBox").textContent = localizeRuntimeMessage(err.message);
    updateTaskLogMonitor({task: {status: "failed"}, log_size: 0, log_mtime: 0, has_error: true});
    return null;
  }
}

async function loadFiles() {
  if (!currentProject) return;
  const data = await api(`/api/projects/${currentProject}/files`);
  filesCache = data.files || [];
  const rows = $("fileRows");
  if (rows) {
    rows.innerHTML = "";
    for (const f of filesCache) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td class="mono">${f.path}</td><td>${f.size} B</td>`;
      rows.appendChild(tr);
    }
    translateElement(rows);
  }
  refreshAnalysisInpOptions();
  refreshPostprocessOptions();
}

function ensureProject() {
  if (!currentProject) throw new Error(languageText("请先创建或选择项目。", "Create or select a project first.", "請先建立或選擇專案。"));
}

async function startProjectTask(path, payload) {
  ensureProject();
  const projectId = currentProject;
  const task = await api(`/api/projects/${projectId}/${path}`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
  if (currentProject !== projectId) return;
  currentTask = task.task_id;
  showPage("files");
  await selectProject(projectId, {restoreInputs: false});
  await refreshCurrentTaskLog();
  startPolling();
}

function modelPayload() {
  if (!modelDraft || !Object.keys(modelDraft).length || modelDirty) {
    throw new Error(languageText("请先保存建模页面参数，再生成静力 INP。", "Save the modeling-page parameters before generating the static INP.", "請先儲存建模頁面參數，再生成靜力 INP。"));
  }
  const details = modelDraft.model_detail || {};
  const mode = modelDraft.case_mode || "system";
  const singleTowerType = String(modelDraft.single_tower_type || "").trim();
  const payload = {
    case_mode: mode === "import" ? "existing" : "generated",
    case_file: modelDraft.case_file,
    project_name: modelDraft.project_name,
    model_name: modelDraft.model_name,
    single_tower_type: mode === "single" ? singleTowerType : "",
    model_detail: mode === "system"
      ? details
      : mode === "single"
        ? singleTowerModelDetail(details, singleTowerType)
        : {bcRows: details.bcRows || []}
  };
  if (mode === "system") Object.assign(payload, deriveGeometry(details));
  return payload;
}

function normalizeCfdLoadMode(value) {
  const allowed = new Set(["code_equivalent_instant_horizontal", "code_equivalent_instant_3d"]);
  return allowed.has(value) ? value : "code_equivalent_instant_horizontal";
}

function windPayload(loadMode = "custom", {includeCaseOverride = true, velocityOnly = false} = {}) {
  const towerWindLevelRows = collectTowerWindLevelRows();
  const shielding = readShieldingSettings();
  const isCfd = $("sourceType")?.value === "cfd_velocity";
  const coherenceType = isCfd ? "davenport_physical_3d" : canonicalWindCoherence(textValue("coherenceType"));
  const windCaseType = isCfd ? "normal_strong_wind" : ($("windCaseType")?.value || "normal_strong_wind");
  const detail = {
    schema_version:2, input_angle_convention:"global_x_ccw_flow_to",
    load_mode: loadMode,
    source_type: $("sourceType").value,
    wind_case_type: windCaseType,
    theta_deg: isCfd ? 0 : numberValue("thetaDeg"),
    u_ref: numberValue("windURef"),
    mean_profile: $("meanProfile").value,
    z_ref: numberValue("zRef"),
    z0: numberValue("z0"),
    kappa: numberValue("kappa"),
    alpha_power: numberValue("alphaPower"),
    terrain_enabled: checkedValue("terrainEnabled"),
    elevation_model: $("elevationModel").value,
    terrain_shape: $("terrainShape").value,
    custom_elevation_points: matrixValue("customElevationPoints", 3),
    custom_elevation_method: $("customElevationMethod")?.value || "linear",
    terrain_foundation_pads_enabled: checkedValue("terrainFoundationPadsEnabled"),
    terrain_foundation_pad_half_width: numberValue("terrainFoundationPadHalfWidth"),
    terrain_foundation_transition_width: numberValue("terrainFoundationTransitionWidth"),
    terrain_origin: vectorValue("terrainOrigin"),
    terrain_ridge_axis_deg: numberValue("terrainRidgeAxisDeg"),
    terrain_code_model: $("terrainCodeModel").value,
    terrain_factor_type: $("terrainFactorType").value,
    terrain_type: $("terrainType").value,
    terrain_crest: vectorValue("terrainCrest"),
    terrain_h: numberValue("terrainH"),
    terrain_lx: numberValue("terrainLx"),
    terrain_ly: numberValue("terrainLy"),
    terrain_z_min: numberValue("terrainZMin"),
    terrain_lu: numberValue("terrainLu"),
    terrain_ld: numberValue("terrainLd"),
    terrain_slope: numberValue("terrainSlope"),
    s_location: numberValue("terrainSLocation"),
    basin_kq: numberValue("basinKq"),
    valley_pass_kq: numberValue("valleyPassKq"),
    hk_iv_z: numberValue("hkIvZ"),
    eu_s: numberValue("euS"),
    asce_exposure: $("asceExposure").value,
    asce_k1: numberValue("asceK1"),
    asce_gamma: numberValue("asceGamma"),
    asce_mu_upwind: numberValue("asceMuUpwind"),
    asce_mu_downwind: numberValue("asceMuDownwind"),
    aij_c1: numberValue("aijC1"),
    aij_c2: numberValue("aijC2"),
    aij_c3: numberValue("aijC3"),
    aij_ei: numberValue("aijEI"),
    custom_factor_points: matrixValue("customFactorPoints", 5),
    custom_factor_method: $("customFactorMethod").value,
    manual_mu: numberValue("manualMU"),
    manual_kq: numberValue("manualKq"),
    manual_ki: numberValue("manualKI"),
    tsim: numberValue("tsim"),
    dt: numberValue("dt"),
    fmax: numberValue("fmax"),
    seed: numberValue("seed"),
    ne_per_group: positiveIntegerValue("nePerGroup"),
    coherence_type: canonicalWindCoherence(coherenceType),
    coherence_coord: textValue("coherenceCoord"),
    use_zrel: checkedValue("useZrel"),
    lambda_x: numberValue("lambdaX"),
    lambda_y: numberValue("lambdaY"),
    lambda_z: numberValue("lambdaZ"),
    coh_alpha: numberValue("cohAlpha"),
    iu_ref: numberValue("iuRef"),
    iu_alpha: numberValue("iuAlpha"),
    iw_ratio: numberValue("iwRatio"),
    lu_ref: numberValue("luRef"),
    lu_alpha: numberValue("luAlpha"),
    lw_ratio: numberValue("lwRatio"),
    spectrum_u: $("spectrumU").value,
    typhoon_gain: numberValue("typhoonGain"),
    typhoon_lu_factor: numberValue("typhoonLuFactor"),
    cfd_load_mode: normalizeCfdLoadMode($("cfdLoadMode")?.value),
    load_formula: $("loadFormula").value,
    tower_model: $("towerLoadModel")?.value || "code_equivalent_leeward",
    aerodynamic_parameter_set: $("towerLoadModel")?.value === "fragment_projection" ? "member_area_research_approximation" : "code_equivalent_parameters",
    oversample_factor: numberInputValue("oversampleFactor",4),
    tower_shape_coeff: (velocityOnly ? 1 : numberValue("towerShapeCoeff")),
    tower_leeward_phi: (velocityOnly ? 1 : numberValue("towerLeewardPhi")),
    tower_leeward_phi_table: $("towerLeewardPhiTable")?.value || "[0.10 0.20 0.30 0.40 0.50 0.60]",
    tower_leeward_eta_table: $("towerLeewardEtaTable")?.value || "[1.00 0.85 0.66 0.50 0.33 0.15]",
    rho_air: (velocityOnly && windCaseType!=="typhoon_full_process" ? 1.225 : numberValue("rhoAir")),
    gust_tower: (velocityOnly ? 1 : numberValue("gustTower")),
    gust_conductor: (velocityOnly ? 1 : numberValue("gustConductor")),
    gust_ground: (velocityOnly ? 1 : numberValue("gustGround")),
    gust_insulator: (velocityOnly ? 1 : numberValue("gustInsulator")),
    tower_angle_cd: (velocityOnly ? 1 : numberValue("towerAngleCd")),
    tower_round_cd: (velocityOnly ? 1 : numberValue("towerRoundCd")),
    tower_default_cd: (velocityOnly ? 1 : numberValue("towerDefaultCd")),
    conductor_cd: (velocityOnly ? 1 : numberValue("conductorCd")),
    small_diameter_cd: (velocityOnly ? 1 : numberValue("smallDiameterCd")),
    ground_cd: (velocityOnly ? 1 : numberValue("groundCd")),
    insulator_cd: (velocityOnly ? 1 : numberValue("insulatorCd")),
    small_diameter_limit_m: (velocityOnly ? 1 : numberValue("smallDiameterLimit")),
    shielding_mode: shielding.shielding_mode,
    shielding_front_factor: shielding.shielding_front_factor,
    shielding_middle_factor: shielding.shielding_middle_factor,
    shielding_rear_factor: shielding.shielding_rear_factor,
    shielding_apply_to: shielding.shielding_apply_to,
    tower_wind_level_rows: towerWindLevelRows,
    plot_enable: true,
    plot_visible: false,
    plot_keep_open: false,
    plot_save_png: true
  };
  if (windCaseType === "typhoon") {
    Object.assign(detail, {
      typhoon_stage: textValue("typhoonStage"),
      typhoon_tsim_stage: numberValue("typhoonTsimStage"),
      typhoon_dt: numberValue("typhoonDt"),
      typhoon_fmax: numberValue("typhoonFmax"),
      typhoon_max_nfreq: numberValue("typhoonMaxNFreq"),
      typhoon_profile_model: textValue("typhoonProfileModel"),
      typhoon_iu_source: textValue("typhoonIuSource"),
      typhoon_iv_ratio: numberValue("typhoonIvRatio"),
      typhoon_iw_ratio: numberValue("typhoonIwRatio"),
      typhoon_cy: numberValue("typhoonCy"),
      typhoon_cz: numberValue("typhoonCz"),
      typhoon_seed: numberValue("typhoonSeed"),
      typhoon_z_min: numberValue("typhoonZMin")
    });
    detail.tsim = detail.typhoon_tsim_stage;
    detail.dt = detail.typhoon_dt;
    detail.fmax = detail.typhoon_fmax;
    detail.seed = detail.typhoon_seed;
  } else if (windCaseType === "typhoon_full_process") {
    Object.assign(detail, {
      holland_total_hours: numberValue("hollandTotalHours"),
      holland_dt: numberValue("hollandDt"),
      holland_window_sec: numberValue("hollandWindowSec"),
      holland_ramp_sec: numberValue("hollandRampSec"),
      holland_fmax: numberValue("hollandFmax"),
      holland_max_nfreq: numberValue("hollandMaxNFreq"),
      holland_track_mode: textValue("hollandTrackMode"),
      holland_track_csv: textValue("hollandTrackCsv"),
      holland_center0_xy: vectorValue("hollandCenter0XY"),
      holland_track_direction_deg: numberValue("hollandTrackDirectionDeg"),
      holland_forward_speed_kmh: numberValue("hollandForwardSpeedKmh"),
      holland_pc_hpa: numberValue("hollandPcHpa"),
      holland_pn_hpa: numberValue("hollandPnHpa"),
      holland_latitude_deg: numberValue("hollandLatitudeDeg"),
      holland_surface_factor: numberValue("hollandSurfaceFactor"),
      holland_include_forward_speed: checkedValue("hollandIncludeForwardSpeed"),
      holland_profile_model: textValue("hollandProfileModel"),
      holland_iv_ratio: numberValue("hollandIvRatio"),
      holland_iw_ratio: numberValue("hollandIwRatio"),
      holland_cy: numberValue("hollandCy"),
      holland_cz: numberValue("hollandCz"),
      holland_seed: numberValue("hollandSeed"),
      holland_z_min: numberValue("hollandZMin"),
      holland_track_output_dt: numberValue("hollandTrackOutputDt")
    });
    detail.tsim = detail.holland_total_hours * 3600;
    detail.dt = detail.holland_dt;
    detail.fmax = detail.holland_fmax;
    detail.seed = detail.holland_seed;
    if (detail.holland_track_mode === "csv" && !detail.holland_track_csv) {
      throw new Error(translateText("CSV 路径模式必须填写路径文件。"));
    }
  }
  if (!isCfd) window.TLSTerrainWind?.augment(detail);
  if (loadMode === "plain_wind") {
    detail.terrain_enabled = false;
    detail.elevation_model = "flat";
    detail.terrain_code_model = "none";
    detail.terrain_type = "flat";
  }
  if (!detail.terrain_enabled) {
    detail.elevation_model = "flat";
    detail.terrain_code_model = "none";
    detail.terrain_factor_type = "pressure_multiplier";
    detail.terrain_type = "flat";
  }
  if (loadMode === "mountain_wind") {
    detail.terrain_enabled = true;
  }

  if (isCfd) {
    const applicable = new Set(["schema_version", "source_type", "load_mode", "wind_case_type", "theta_deg", "input_angle_convention", "coherence_type", "ne_per_group", "tower_wind_level_rows", "cfd_load_mode", "cfd_velocity_file", "load_formula", "tower_model", "aerodynamic_parameter_set", "aerodynamic_model", "oversample_factor", "tower_shape_coeff", "tower_leeward_phi", "tower_leeward_phi_table", "tower_leeward_eta_table", "rho_air", "gust_tower", "gust_conductor", "gust_ground", "gust_insulator", "tower_angle_cd", "tower_round_cd", "tower_default_cd", "conductor_cd", "small_diameter_cd", "ground_cd", "insulator_cd", "small_diameter_limit_m", "shielding_mode", "shielding_front_factor", "shielding_middle_factor", "shielding_rear_factor", "shielding_apply_to", "plot_enable", "plot_visible", "plot_keep_open", "plot_save_png"]);
    Object.keys(detail).forEach((key) => { if (!applicable.has(key)) delete detail[key]; });
  }

  const payload = {
    wind_config: $("windConfig").value,
    load_mode: loadMode,
    wind_case_type: detail.wind_case_type,
    theta_deg: detail.theta_deg,
    u_ref: detail.u_ref,
    tsim: detail.tsim,
    dt: detail.dt,
    seed: detail.seed,
    load_formula: detail.load_formula,
    mean_profile: detail.mean_profile,
    spectrum_u: detail.spectrum_u,
    ne_per_group: detail.ne_per_group,
    wind_detail: detail
  };
  const caseOverride = includeCaseOverride ? buildCaseOverrideForTowerWindLevels(towerWindLevelRows) : null;
  if (caseOverride) payload.case_override = caseOverride;
  if (detail.source_type === "cfd_velocity" && cfdWindFileData) {
    detail.cfd_velocity_file = cfdWindFileData.filename;
    payload.cfd_file = cfdWindFileData;
  }
  if (loadMode === "plain_wind") payload.wind_config = "wind_config_demo_flat_cn.m";
  if (loadMode === "mountain_wind") payload.wind_config = "wind_config_demo_mountain_cn.m";
  return payload;
}

function loadPointPayload() {
  const nePerGroup = positiveIntegerValue("nePerGroup");
  const rows = collectTowerWindLevelRows();
  const payload = {
    load_mode: "force_point_geometry",
    ne_per_group: nePerGroup,
    wind_detail: {
      schema_version: 2,
      load_mode: "force_point_geometry",
      source_type: "geometry",
      ne_per_group: nePerGroup,
      tower_wind_level_rows: rows
    }
  };
  const caseOverride = buildCaseOverrideForTowerWindLevels(rows);
  if (caseOverride) payload.case_override = caseOverride;
  return payload;
}

function numberInputValue(id, fallback = "") {
  const el = $(id);
  if (!el || el.dataset.notApplicable === "1" || el.value === "") return fallback;
  const value = Number(el.value);
  return Number.isFinite(value) ? value : fallback;
}

function rayleighDamping(f1, f2, xi) {
  const w1 = 2 * Math.PI * Number(f1 || 0);
  const w2 = 2 * Math.PI * Number(f2 || 0);
  const zeta = Number(xi || 0);
  if (!(w1 > 0 && w2 > 0 && w1 !== w2 && zeta >= 0)) return {alpha: "", beta: ""};
  return {
    alpha: 2 * zeta * w1 * w2 / (w1 + w2),
    beta: 2 * zeta / (w1 + w2)
  };
}

function updateDampingModeState() {
  const mode = $("dampingMode")?.value || "overall";
  const simpleIds = ["xiGlobal"];
  const advancedIds = ["xiTower", "xiLine"];
  simpleIds.forEach((id) => {
    const el = $(id);
    if (el) setControlDisabledState(el, mode !== "overall");
  });
  advancedIds.forEach((id) => {
    const el = $(id);
    if (el) setControlDisabledState(el, mode !== "separate");
  });
}

function updateStochasticWindModeState() {
  renderWindModelHelp();
}

function analysisTowerPoints() {
  const rows = modelDraft?.model_detail?.chainPointRows || [];
  return rows.filter((row) => String(row.kind || "").toLowerCase() === "tower");
}

function analysisTowerTargetOptions() {
  const system = `<option value="system">${escapeHtml(languageText("整个塔线体系", "Entire tower-line system", "整個塔線體系"))}</option>`;
  const towers = analysisTowerPoints().map((row) => {
    const name = String(row.point_name || "").trim();
    const template = String(row.template_name || "").trim();
    return `<option value="${escapeHtml(name)}" data-template="${escapeHtml(template)}">${escapeHtml(name)}${template ? ` · ${escapeHtml(template)}` : ""}</option>`;
  }).join("");
  return system;
}

function earthquakeHistoryFiles() {
  const rows = [];
  earthquakeAnalysisRecords.forEach((record) => {
    (record.files || []).forEach((file) => {
      rows.push({
        ...file,
        job_id: record.job_id,
        mode: record.mode,
        completed_at: record.completed_at
      });
    });
  });
  return rows;
}

function earthquakeHistoryFileOptions(selected = "") {
  const files = earthquakeHistoryFiles();
  const blank = `<option value="">${escapeHtml(languageText("选择荷载模块生成的地震动", "Select a ground motion generated by Loads", "選擇荷載模組產生的地震動"))}</option>`;
  return blank + files.map((file) => {
    const componentLabels = {
      response: languageText("加载分量加速度", "Loading-component acceleration", "載入分量加速度"),
      base_rock: languageText("基岩运动", "Bedrock motion", "基岩運動"),
      surface_sh: languageText("地表 SH", "Surface SH", "地表 SH"),
      surface_psv_horizontal: languageText("地表 P–SV 水平", "Surface P–SV horizontal", "地表 P–SV 水平"),
      surface_psv_vertical: languageText("地表 P–SV 竖向", "Surface P–SV vertical", "地表 P–SV 豎向")
    };
    const label = Number(file.site_index) > 0
      ? `${languageText("场点", "Support", "場點")} ${file.site_index} · ${componentLabels[file.component] || file.component} · ${file.job_id}`
      : `${file.job_id} · ${file.name}`;
    return `<option value="${escapeHtml(file.file_path)}"${file.file_path === selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
  }).join("");
}

function historyFileByPath(path) {
  return earthquakeHistoryFiles().find((file) => file.file_path === path) || null;
}

function updateSeismicColumnOptions(row, preferred = "") {
  const fileSelect = row?.querySelector(".seismic-history-file");
  const columnSelect = row?.querySelector(".seismic-history-column");
  if (!fileSelect || !columnSelect) return;
  const file = historyFileByPath(fileSelect.value);
  const columns = file?.columns || [];
  const direction = row.dataset.direction || row.querySelector(".seismic-direction")?.value || "X";
  const fallback = columns.find((column) => String(column).toUpperCase() === direction)
    || (direction === "X" && !columns.some(column => /^[XYZ]$/i.test(column)) ? columns[0] : "") || "";
  const selected = columns.includes(preferred) ? preferred : fallback;
  columnSelect.innerHTML = columns.length
    ? `<option value="">${escapeHtml(languageText("选择分量列", "Select a component column", "選擇分量欄"))}</option>` + columns.map((column) => `<option value="${escapeHtml(column)}"${column === selected ? " selected" : ""}>${escapeHtml(column)}</option>`).join("")
    : `<option value="">${escapeHtml(languageText("无可用场点列", "No site column available", "無可用場點欄"))}</option>`;
}

let seismicAssignmentDraft = [];
let seismicAssignmentProject = "";
let seismicSpatialSaveChain = Promise.resolve();
const seismicSpatialFlushes = new Map();

function flushSeismicSpatialSettings() {
  const frame = $("earthquakeModuleFrame");
  if (!frame?.contentWindow || !seismicFrameReady) return Promise.resolve();
  const token = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => { seismicSpatialFlushes.delete(token); reject(new Error(languageText("地震加载设置保存超时。", "Saving seismic loading settings timed out.", "地震載入設定儲存逾時。"))); }, 5000);
    seismicSpatialFlushes.set(token, {resolve, reject, timer});
    frame.contentWindow.postMessage({type:"tls-seismic-flush-config", token}, window.location.origin);
  });
}

function finishSeismicSpatialFlush(token, error = null) {
  const pending = seismicSpatialFlushes.get(token);
  if (!pending) return;
  window.clearTimeout(pending.timer); seismicSpatialFlushes.delete(token);
  if (error) pending.reject(error); else pending.resolve();
}

function selectedSeismicDirections() {
  const value = $("seismicDirectionMode")?.value || "1";
  return ({"1": "X", "2": "XY", "3": "XYZ"}[value] || value).split("");
}

function setSeismicDirections(directions) {
  const value = ["X", "Y", "Z"].filter(axis => directions.includes(axis)).join("");
  if ($("seismicDirectionMode")) $("seismicDirectionMode").value = ({X: "1", XY: "2", XYZ: "3"}[value] || value || "1");
}

function renderSavedSeismicLoadingSummary() {
  const root = $("savedSeismicLoadingSummary");
  if (!root) return;
  const saved = currentProjectData?.input_state?.seismic_loading_config || {};
  const rows = saved.assignments || [];
  const coordinate = {global: languageText("全局", "Global", "全域"), tower_local: languageText("塔局部", "Tower local", "塔局部"), seismic_principal: languageText("地震主轴", "Seismic principal axes", "地震主軸")}[saved.coordinate_system] || "—";
  root.innerHTML = rows.length
    ? `<p>${escapeHtml(languageText("已保存加载设置", "Saved loading settings", "已儲存載入設定"))}: ${escapeHtml((saved.component_directions || []).join(" / "))} · ${escapeHtml(coordinate)} · ${Number(saved.principal_azimuth_deg || 0)}°</p><div class="table-scroll"><table class="data-table"><thead><tr>${[languageText("塔位", "Tower", "塔位"), languageText("时程 / 分量列", "History / component column", "時程 / 分量欄"), languageText("加载方向", "Loading direction", "載入方向"), languageText("比例系数", "Scale factor", "比例係數")].map(label => `<th>${label}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHtml(row.tower_name)}</td><td>${escapeHtml(String(row.file_path).split(/[\\\\/]/).pop())} / ${escapeHtml(row.column)}</td><td>${escapeHtml(row.direction)}</td><td>${Number(row.scale)}</td></tr>`).join("")}</tbody></table></div>${saved.settings_source === "legacy_analysis" ? `<small>${languageText("兼容读取旧项目加载设置；修改后在荷载模块保存。", "Legacy project settings restored; save edits in Loads.", "相容讀取舊專案載入設定；修改後在荷載模組儲存。")}</small>` : ""}`
    : languageText("尚无完整的加载对应关系。在荷载模块核对空间布置和分量，并生成相应时程；真实记录需保存手工分配。", "No complete loading mapping. Check Spatial Layout and components in Loads and generate the required histories; real records require saved manual assignments.", "尚無完整的載入對應關係。在荷載模組核對空間佈置和分量，並產生相應時程；真實記錄需儲存手工分配。");
  if (rows.length && saved.assignment_mode === "automatic") root.insertAdjacentHTML("afterbegin", `<small>${languageText("检查信息：模拟时程按空间布置自动对应，逐塔加载系数为 1。", "Verification: simulated histories are mapped by Spatial Layout with unit tower loading scales.", "檢查資訊：模擬時程按空間佈置自動對應，逐塔載入係數為 1。")}</small>`);
}

async function saveSeismicLoadingSettings() {
  try {
    ensureProject();
    const record = await saveProjectModuleInput("seismic_loading", {
      component_directions: selectedSeismicDirections(),
      coordinate_system: $("seismicCoordinateSystem").value,
      principal_azimuth_deg: numberInputValue("seismicPrincipalAzimuth", 0),
      assignments: seismicAssignmentsPayload()
    });
    seismicAssignmentDraft = record.assignments;
    renderSavedSeismicLoadingSummary();
    $("seismicRecordStatus").textContent = languageText("地震加载设置已保存至当前项目。", "Seismic loading settings saved to this project.", "地震載入設定已儲存至目前專案。");
  } catch (error) { alert(localizeRuntimeMessage(error.message)); }
}

function renderSeismicAssignmentRows(preserveDraft = true) {
  const body = $("seismicAssignmentBody");
  if (!body) return;
  const towers = analysisTowerPoints();
  if (!towers.length) {
    body.innerHTML = `<tr><td colspan="5">${escapeHtml(languageText("当前模型没有塔位，请先完成塔线布置。", "The current model has no tower points. Complete the tower-line layout first.", "目前模型沒有塔位，請先完成塔線佈置。"))}</td></tr>`;
    return;
  }
  if (preserveDraft && seismicAssignmentProject === currentProject) {
    const current = seismicAssignmentsPayload();
    if (current.some(row => row.file_path)) seismicAssignmentDraft = current;
  }
  seismicAssignmentProject = currentProject;
  const directions = selectedSeismicDirections();
  const fileOptions = earthquakeHistoryFileOptions();
  body.innerHTML = towers.flatMap((tower, index) => directions.map((direction, directionIndex) => `
    <tr data-tower-name="${escapeHtml(tower.point_name)}" data-tower-index="${index}" data-direction="${direction}">
      <td>${directionIndex === 0 ? escapeHtml(tower.point_name) : "↳"}</td>
      <td><select class="seismic-history-file">${fileOptions}</select></td>
      <td><select class="seismic-history-column"><option value="">—</option></select></td>
      <td><select class="seismic-direction" disabled><option value="${direction}">${direction}</option></select></td>
      <td><input class="seismic-scale" type="number" value="1" step="any"></td>
    </tr>
  `)).join("");
  const allFiles = earthquakeHistoryFiles();
  body.querySelectorAll("tr[data-tower-name]").forEach((row) => {
    const fileSelect = row.querySelector(".seismic-history-file");
    const towerIndex = Number(row.dataset.towerIndex || 0);
    const preferredFile = allFiles.find((file) => Number(file.site_index) === towerIndex + 1 && file.component === "response") || allFiles.find((file) => Number(file.site_index) === towerIndex + 1) || allFiles[0];
    const saved = seismicAssignmentDraft.find(item => item.tower_name === row.dataset.towerName && item.direction === row.dataset.direction);
    const suffix = String(saved?.file_path || "").replace(/\\/g, "/").split(`/${currentProject}/`).pop();
    const savedFile = saved && allFiles.find(file => file.file_path === saved.file_path || String(file.file_path).replace(/\\/g, "/").endsWith("/" + suffix));
    if (fileSelect && (savedFile || preferredFile)) fileSelect.value = (savedFile || preferredFile).file_path;
    updateSeismicColumnOptions(row, saved?.column || row.dataset.direction);
    if (saved) row.querySelector(".seismic-scale").value = saved.scale ?? 1;
    fileSelect?.addEventListener("change", () => updateSeismicColumnOptions(row));
  });
  const status = $("seismicRecordStatus");
  if (status) {
    const usableCount = earthquakeAnalysisRecords.filter((record) => (record.files || []).length).length;
    status.textContent = usableCount
      ? languageText(`已读取 ${usableCount} 个地震激励结果。`, `${usableCount} earthquake result set(s) loaded.`, `已讀取 ${usableCount} 個地震激勵結果。`)
      : languageText("荷载模块尚未生成可用的地震动时程。", "No usable ground-motion history has been generated by the Loads module.", "荷載模組尚未產生可用的地震動時程。");
  }
}

function formatEarthquakeDataSize(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function projectProcessTypeLabel(taskType,stage="") {
  const labels = {
    case: languageText("线路与塔线体系建模", "Line and Tower-Line Modeling", "線路與塔線體系建模"),
    load_force_points: languageText("等效荷载点生成", "Equivalent Load-Point Generation", "等效荷載點生成"),
    load_wind_velocity: languageText("风速时程生成", "Wind-Velocity History Generation", "風速時程產生"),
    load_wind: stage==="force" ? languageText("风荷载时程生成", "Wind-Force History Generation", "風荷載時程產生") : languageText("风场与荷载联合生成（历史）", "Combined Wind and Load Generation (Legacy)", "風場與荷載聯合產生（歷史）"),
    load_seismic: languageText("地震荷载写入", "Earthquake-Load Generation", "地震荷載寫入"),
    analysis_system_modal: languageText("塔线体系模态分析", "System Modal Analysis", "塔線體系模態分析"),
    analysis_single_tower_modal: languageText("单塔模态分析", "Single-Tower Modal Analysis", "單塔模態分析"),
    analysis_wind_dynamic: languageText("风振有限元分析", "Wind-Dynamic FE Analysis", "風振有限元素分析"),
    analysis_seismic_dynamic: languageText("地震有限元分析", "Earthquake FE Analysis", "地震有限元素分析"),
    analysis_run_inp: languageText("Abaqus INP 有限元分析", "Abaqus INP FE Analysis", "Abaqus INP 有限元素分析"),
    postprocess_wind: languageText("风振结果后处理", "Wind-Response Postprocessing", "風振結果後處理"),
    postprocess_response: languageText("结构响应后处理", "Structural-Response Postprocessing", "結構響應後處理")
  };
  return labels[String(taskType || "")] || String(taskType || languageText("未知过程", "Unknown Process", "未知過程"));
}

async function openProjectProcessDirectory(taskId) {
  try {
    await api(`/api/projects/${encodeURIComponent(currentProject)}/tasks/${encodeURIComponent(taskId)}/open`, {method: "POST"});
  } catch (error) {
    alert(localizeRuntimeMessage(error.message));
  }
}

async function deleteProjectProcessResult(taskId) {
  const warning = `${translateText("确认删除工程过程结果：")}${taskId}？${translateText("该操作会删除任务记录、日志及本任务新建且未被后续任务修改的结果文件。共享文件和已改写文件将保留。")}`;
  if (!confirm(warning)) return;
  const result = await api(`/api/projects/${encodeURIComponent(currentProject)}/tasks/${encodeURIComponent(taskId)}/artifacts`, {method: "DELETE"});
  if (selectedUnifiedResult === `project:${taskId}`) {
    selectedUnifiedResult = "";
  }
  if (currentTask === taskId) {
    currentTask = "";
    $("logBox").textContent = "";
  }
  if ((result.preserved_files || []).length) {
    alert(`${translateText("已删除结果。保留的共享或已改写文件：")}${result.preserved_files.length}`);
  }
  await selectProject(currentProject);
}

async function loadProjectProcessResults() {
  if (!currentProject) {
    projectProcessResults = [];
    renderEarthquakeResultRows();
    return;
  }
  try {
    const data = await api(`/api/projects/${encodeURIComponent(currentProject)}/process-results`);
    projectProcessResults = Array.isArray(data.records) ? data.records : [];
  } catch (_error) {
    projectProcessResults = [];
  }
  renderEarthquakeResultRows();
  if (selectedUnifiedResult.startsWith("project:") && unifiedProcessResultRecords().some((record) => record.key === selectedUnifiedResult)) {
    renderModuleResultPanels();
  }
}

async function restoreSelectedProjectLoadResults({refreshRecords = false} = {}) {
  if (!currentProject) return;
  const projectId = currentProject;
  if (refreshRecords) await loadProjectProcessResults();
  if (currentProject !== projectId) return;
  const loadRecords = projectProcessResults
    .filter((record) => ["load_force_points", "load_wind_velocity", "load_wind", "load_seismic"].includes(String(record.task_type || "")))
    .sort((left, right) => String(right.completed_at || right.start_time || "").localeCompare(String(left.completed_at || left.start_time || "")));
  if (loadRecords.length) selectedUnifiedResult = `project:${loadRecords[0].task_id}`;
  else if (selectedUnifiedResult.startsWith("project:")) selectedUnifiedResult = "";
  renderEarthquakeResultRows();
  try {
    const data = await api(`/api/projects/${projectId}/wind-preview?geometry_only=1`);
    if (currentProject !== projectId) return;
    windPreviewPoints = data.points || [];
    windPreviewMeta = data;
    if ($("windLoadPreviewInfo")) $("windLoadPreviewInfo").textContent = windPreviewInfoText(data, windPreviewPoints.length);
    updateLoadPointSummary(data.point_summary || summarizeLoadPoints(windPreviewPoints), data.point_file || "");
    const panel = $("windLoadPreviewPanel");
    if (panel && panel.style.display !== "none" && windPreviewPoints.length) {
      await renderWindLoadPreview3d(windPreviewPoints, data);
    }
  } catch (_error) {
    if (currentProject !== projectId) return;
    windPreviewPoints = [];
    windPreviewMeta = {};
    lastLoadPointSummary = null;
    lastLoadPointFile = "";
    const summary = $("loadPointSummary");
    if (summary) summary.textContent = languageText("当前项目尚无荷载点结果。", "The current project has no load-point results.", "目前專案尚無荷載點結果。");
    closeWindLoadPreview();
  }
}

function earthquakeResultStatusLabel(status) {
  return {
    queued: languageText("排队中", "Queued", "排隊中"),
    running: translateText("运行中"),
    success: translateText("已完成"),
    completed: translateText("已完成"),
    failed: translateText("失败"),
    unknown: translateText("未知"),
  }[String(status || "unknown").toLowerCase()] || String(status || translateText("未知"));
}

function earthquakeResultModeLabel(mode) {
  if (mode === "imported") return languageText("实测记录", "Measured Records", "實測記錄");
  return String(mode || "").toLowerCase() === "psd"
    ? languageText("功率谱法", "PSD Route", "功率譜法")
    : languageText("反应谱法", "Response-Spectrum Route", "反應譜法");
}

function unifiedProcessResultRecords() {
  const projectRecords = projectProcessResults.map((record) => ({
    key: `project:${record.task_id}`,
    source: "project",
    id: record.task_id,
    status: record.status,
    processLabel: [
      projectProcessTypeLabel(record.task_type,record.generation_stage),
      String(record.task_type || "") === "load_wind" ? (record.task_label || "") : ""
    ].filter(Boolean).join(" · "),
    completedAt: record.completed_at || record.start_time || "",
    outputDirectory: record.output_directory || "",
    sizeBytes: record.size_bytes,
    fileCount: Number(record.file_count || 0),
    resultFiles: record.result_files || [],
    logUrl: record.log_url || "",
    canDelete: Boolean(record.can_delete),
    errorMessage: record.error_message || "",
    raw: record
  }));
  const earthquakeRecords = earthquakeAnalysisRecords.map((record) => ({
    key: `earthquake:${record.job_id}`,
    source: "earthquake",
    id: record.job_id,
    status: record.status,
    processLabel: languageText(
      `地震激励（${earthquakeResultModeLabel(record.mode)}）`,
      `Earthquake Excitation (${earthquakeResultModeLabel(record.mode)})`,
      `地震激勵（${earthquakeResultModeLabel(record.mode)}）`
    ),
    completedAt: record.completed_at || record.created_at || "",
    outputDirectory: record.output_directory || "",
    sizeBytes: record.size_bytes,
    fileCount: (record.result_files || []).length,
    resultFiles: record.result_files || [],
    logUrl: record.log_url || "",
    canDelete: record.can_delete !== false,
    errorMessage: record.error_message || "",
    raw: record
  }));
  return [...projectRecords, ...earthquakeRecords.filter((record) => record.raw?.source !== "project")].sort((left, right) =>
    String(right.completedAt || "").localeCompare(String(left.completedAt || ""))
  );
}

function moduleResultScope(record) {
  if (record.source === "earthquake") return "loads-seismic";
  const taskType = String(record.raw?.task_type || "");
  if (taskType === "case") return "modeling";
  if (["load_force_points", "load_wind_velocity", "load_wind"].includes(taskType)) return "loads-wind";
  if (taskType === "load_seismic") return "loads-seismic";
  if (taskType.startsWith("analysis_")) return "analysis";
  if (taskType.startsWith("postprocess_")) return "postprocess";
  return "";
}

function moduleResultPanelText(scope) {
  const values = {
    modeling: ["建模结果", "线路与塔线体系模型、静力 INP 和建模配置文件。"],
    "loads-wind": ["风速与风荷载结果", "分别记录风速时程（m/s）、风荷载时程（N）和各自来源。"],
    "loads-seismic": ["地震激励结果", "地震动时程、谱文件、计算配置和 Python 数值结果。"],
    analysis: ["分析 INP 结果", "模态、风振和地震分析 INP 文件。"],
    postprocess: ["后处理结果", "标准响应表、关键位置、易损性数据和韧性输入。"]
  };
  return values[scope] || ["计算结果", "当前模块生成的结果文件。"];
}

function moduleResultPanelMarkup(scope) {
  return `
    <div class="section-heading-row">
      <div><h3 data-module-result-title></h3><p data-module-result-description></p></div>
      <button type="button" class="secondary compact" data-module-result-refresh>${escapeHtml(translateText("刷新"))}</button>
    </div>
    <div class="table-scroll"><table class="data-table"><thead><tr>
      <th>${escapeHtml(translateText("完成时间"))}</th><th>${escapeHtml(translateText("状态"))}</th><th>${escapeHtml(translateText("工程过程"))}</th>
      <th>${escapeHtml(translateText("结果位置"))}</th><th>${escapeHtml(translateText("数据量"))}</th><th>${escapeHtml(translateText("操作"))}</th>
    </tr></thead><tbody data-module-result-rows></tbody></table></div>
    <div class="earthquake-result-detail" data-module-result-detail hidden>
      <div class="earthquake-result-detail-head">
        <div><span>${escapeHtml(translateText("当前结果"))}</span><strong class="mono" data-module-result-current>—</strong></div>
        <div><span>${escapeHtml(translateText("结果位置"))}</span><strong class="mono path-value" data-module-result-path>—</strong></div>
      </div>
      <section><h4>${escapeHtml(translateText("结果文件"))}</h4><div class="earthquake-result-files" data-module-result-files></div></section>
      <section class="module-result-file-preview" data-module-result-file-preview hidden>
        <div class="module-result-file-preview-head">
          <div><span>${escapeHtml(translateText("文件预览"))}</span><strong class="mono" data-module-result-file-name>—</strong></div>
          <a class="secondary compact button-link" data-module-result-file-open target="_blank" rel="noreferrer">${escapeHtml(translateText("在新窗口打开"))}</a>
        </div>
        <div class="module-result-file-preview-content" data-module-result-file-content></div>
      </section>
    </div>`;
}

function resultFileExtension(file) {
  const name = String(file?.name || file?.path || "").toLowerCase();
  const match = name.match(/\.([a-z0-9]+)$/);
  return match ? match[1] : "";
}

function splitDelimitedResultLine(line, delimiter) {
  if (delimiter !== ",") return line.split(delimiter).map((cell) => cell.trim());
  const cells = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parsedResultTable(text, file) {
  const lines = String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return {headers: [], tableRows: [], series: [], totalRows: 0};
  const extension = resultFileExtension(file);
  const delimiter = extension === "tsv" || lines[0].includes("\t") ? "\t" : (lines[0].includes(",") ? "," : /\s+/);
  const first = splitDelimitedResultLine(lines[0], delimiter);
  const hasHeader = first.some((cell) => cell !== "" && !Number.isFinite(Number(cell)));
  const width = Math.min(Math.max(first.length, 1), 24);
  const headers = (hasHeader ? first : Array.from({length: width}, (_, index) => languageText(`第 ${index + 1} 列`, `Column ${index + 1}`, `第 ${index + 1} 欄`))).slice(0, width);
  const dataLines = lines.slice(hasHeader ? 1 : 0);
  const tableRows = dataLines.slice(0, 240).map((line) => splitDelimitedResultLine(line, delimiter).slice(0, width));
  const sampleStep = Math.max(1, Math.ceil(dataLines.length / 2400));
  const sampledRows = dataLines.filter((_line, index) => index % sampleStep === 0).map((line) => splitDelimitedResultLine(line, delimiter).slice(0, width));
  const numericColumns = Array.from({length: width}, (_, column) => column).filter((column) => {
    const values = sampledRows.slice(0, 80).map((row) => Number(row[column])).filter(Number.isFinite);
    return values.length >= Math.min(3, sampledRows.length);
  });
  let xColumn = numericColumns[0];
  let yColumns = numericColumns.slice(1, 6);
  if (numericColumns.length === 1) {
    xColumn = -1;
    yColumns = [numericColumns[0]];
  }
  const colors = ["#38bdf8", "#f97316", "#22c55e", "#e879f9", "#facc15"];
  const series = yColumns.map((column, seriesIndex) => ({
    name: headers[column] || languageText(`第 ${column + 1} 列`, `Column ${column + 1}`, `第 ${column + 1} 欄`),
    color: colors[seriesIndex % colors.length],
    data: sampledRows.map((row, rowIndex) => ({
      x: xColumn >= 0 ? Number(row[xColumn]) : rowIndex * sampleStep,
      y: Number(row[column])
    })).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
  })).filter((item) => item.data.length > 1);
  return {headers, tableRows, series, totalRows: dataLines.length, truncated: dataLines.length > tableRows.length};
}

function renderDelimitedResultPreview(container, text, file) {
  const parsed = parsedResultTable(text, file);
  if (!parsed.headers.length) {
    container.innerHTML = `<pre class="module-result-text-preview">${escapeHtml(text || languageText("文件为空。", "The file is empty.", "檔案為空。"))}</pre>`;
    return;
  }
  const chart = parsed.series.length ? `<div class="chart-panel module-result-chart-panel"><div class="module-result-chart-toolbar"><button type="button" class="secondary compact" data-module-result-chart-export>${escapeHtml(languageText("导出 PNG", "Export PNG", "匯出 PNG"))}</button></div><canvas class="module-result-chart"></canvas></div>` : "";
  const truncated = parsed.truncated
    ? `<p class="muted">${escapeHtml(languageText(`表格显示前 ${parsed.tableRows.length} 行，共 ${parsed.totalRows} 行；曲线已均匀抽样。`, `The table shows the first ${parsed.tableRows.length} of ${parsed.totalRows} rows; the chart is uniformly sampled.`, `表格顯示前 ${parsed.tableRows.length} 列，共 ${parsed.totalRows} 列；曲線已均勻抽樣。`))}</p>`
    : "";
  container.innerHTML = `${chart}${truncated}<div class="table-scroll module-result-data-table"><table class="data-table"><thead><tr>${parsed.headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead><tbody>${parsed.tableRows.map((row) => `<tr>${parsed.headers.map((_header, index) => `<td class="mono">${escapeHtml(row[index] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const canvas = container.querySelector(".module-result-chart");
  if (canvas) window.requestAnimationFrame(() => drawLineChart(canvas, parsed.series, {title: file.label || file.name || ""}));
  const exportButton = container.querySelector("[data-module-result-chart-export]");
  if (canvas && exportButton) exportButton.onclick = () => {
    const projectName = safeWindDiagnosticToken(currentProjectData?.project_name || currentProject, "TLS");
    const chartName = safeWindDiagnosticToken(file.label || file.name || "response", "response");
    exportCanvasElementPng(canvas, `${projectName}_${chartName}_${windDiagnosticTimestamp()}.png`);
  };
}

async function previewWindModuleResultFile(record, file) {
  showPage("loads");
  showLoadCategory("wind");
  showLoadSection("load-random");
  await previewWindDiagnostics({taskId: record.id, filePath: file.path || ""});
  $("windDiagnosticPanel")?.scrollIntoView({behavior: "smooth", block: "center"});
}

function dispatchSeismicResultRequest() {
  const frame = $("earthquakeModuleFrame");
  if (!frame?.contentWindow || !pendingSeismicResultRequest) return;
  window.clearTimeout(seismicResultDispatchTimer);
  seismicResultDispatchTimer = null;
  seismicResultDispatchAttempts += 1;
  if (seismicFrameReady) {
    frame.contentWindow.postMessage({type: "tls-seismic-result", ...pendingSeismicResultRequest}, window.location.origin);
  } else {
    frame.contentWindow.postMessage({type: "tls-seismic-ping"}, window.location.origin);
  }
  if (seismicResultDispatchAttempts < 40) {
    seismicResultDispatchTimer = window.setTimeout(dispatchSeismicResultRequest, 300);
  }
}

function previewEarthquakeModuleResultFile(record, file) {
  pendingSeismicResultRequest = {
    jobId: record.id,
    filePath: file.path || file.name || ""
  };
  seismicResultDispatchAttempts = 0;
  showPage("loads");
  showLoadCategory("seismic");
  showSeismicMode(record.raw?.mode || "response");
  dispatchSeismicResultRequest();
  $("earthquakeModuleFrame")?.scrollIntoView({behavior: "smooth", block: "start"});
}

function moduleResultFileIsViewable(file) {
  return Boolean(file && file.exists!==false && file.viewable!==false && file.url);
}
function isWindDiagnosticResultFile(file, record=null) {
  const primary=record?.raw?.primary_wind_file;
  if(primary && String(file?.path||"").split("/").slice(0,-1).join("/")!==primary.split("/").slice(0,-1).join("/"))return false;
  return /(?:wind_u_timeseries_|wind_points_|wind_validation_summary|coherence_model_summary)/i.test(String(file?.name||file?.path||""));
}
function preferredModuleResultFile(record) {
  const files=(record?.resultFiles||[]).filter(moduleResultFileIsViewable);
  if(['load_wind_velocity','load_wind'].includes(record?.raw?.task_type)) {
    if(record.raw.generation_stage==='force')return files.find(f=>f.path===record.raw.primary_force_file)||null;
    if(record.raw.primary_wind_file)return files.find(f=>f.path===record.raw.primary_wind_file)||null;
    const histories=files.filter(f=>/wind_u_timeseries_.*\.txt$/i.test(f.name||f.path||''));
    return histories.length===1?histories[0]:null;
  }
  return files[0]||null;
}

async function previewModuleResultFile(panel, record, file) {
  if(record?.raw?.generation_stage==='force' && file.path===record.raw.primary_force_file)return window.TLSWindStage.showForces(record.id);
  if (record.source === "project" && record.raw?.task_type === "load_seismic") {
    const source = earthquakeAnalysisRecords.find((item) => item.task_id === record.id);
    if (source) {
      restoreProjectEarthquakeResult(source, file.path || file.name || "");
      return;
    }
  }
  if (record.source === "project" && ['load_wind_velocity','load_wind'].includes(record.raw?.task_type) && isWindDiagnosticResultFile(file,record)) {
    await previewWindModuleResultFile(record, file);
    return;
  }
  if (record.source === "earthquake") {
    previewEarthquakeModuleResultFile(record, file);
    return;
  }
  const preview = panel.querySelector("[data-module-result-file-preview]");
  const content = panel.querySelector("[data-module-result-file-content]");
  const nameNode = panel.querySelector("[data-module-result-file-name]");
  const openLink = panel.querySelector("[data-module-result-file-open]");
  if (!preview || !content || !nameNode || !openLink || !file?.url) return;
  preview.hidden = false;
  nameNode.textContent = file.label || file.name || file.path || "—";
  openLink.href = file.url;
  content.innerHTML = `<div class="muted module-result-preview-loading">${escapeHtml(languageText("正在读取文件…", "Reading file…", "正在讀取檔案…"))}</div>`;
  const extension = resultFileExtension(file);
  const imageExtensions = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"]);
  if (imageExtensions.has(extension)) {
    content.innerHTML = `<img class="module-result-image-preview" src="${escapeHtml(file.url)}" alt="${escapeHtml(file.name || "result")}">`;
    return;
  }
  if (extension === "pdf") {
    content.innerHTML = `<iframe class="module-result-document-preview" src="${escapeHtml(file.url)}" title="${escapeHtml(file.name || "PDF")}"></iframe>`;
    return;
  }
  if (["html", "htm"].includes(extension)) {
    content.innerHTML = `<iframe class="module-result-document-preview" src="${escapeHtml(file.url)}" sandbox title="${escapeHtml(file.name || "HTML")}"></iframe>`;
    return;
  }
  const textExtensions = new Set(["csv", "tsv", "txt", "log", "json", "m", "py", "inp", "dat", "sta", "msg", "md", "yaml", "yml"]);
  if (!textExtensions.has(extension)) {
    content.innerHTML = `<div class="module-result-unavailable"><p>${escapeHtml(languageText("浏览器无法直接预览此文件格式。", "This file format cannot be previewed directly in the browser.", "瀏覽器無法直接預覽此檔案格式。"))}</p><a href="${escapeHtml(file.url)}" target="_blank" rel="noreferrer">${escapeHtml(translateText("在新窗口打开"))}</a></div>`;
    return;
  }
  if (Number(file.size || 0) > 20 * 1024 * 1024) {
    content.innerHTML = `<div class="module-result-unavailable"><p>${escapeHtml(languageText("文件超过 20 MB，请在新窗口打开或使用专业软件读取。", "The file exceeds 20 MB. Open it in a new window or use the relevant application.", "檔案超過 20 MB，請在新視窗開啟或使用專業軟體讀取。"))}</p></div>`;
    return;
  }
  try {
    const response = await fetch(file.url, {cache: "no-store"});
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    const text = await response.text();
    if (extension === "json") {
      let formatted = text;
      try { formatted = JSON.stringify(JSON.parse(text), null, 2); } catch (_error) {}
      content.innerHTML = `<pre class="module-result-text-preview">${escapeHtml(formatted)}</pre>`;
    } else if (["csv", "tsv", "txt"].includes(extension)) {
      renderDelimitedResultPreview(content, text, file);
    } else {
      content.innerHTML = `<pre class="module-result-text-preview">${escapeHtml(text)}</pre>`;
    }
  } catch (error) {
    content.innerHTML = `<div class="error">${escapeHtml(languageText(`文件读取失败：${localizeRuntimeMessage(error.message)}`, `Failed to read the file: ${localizeRuntimeMessage(error.message)}`, `檔案讀取失敗：${localizeRuntimeMessage(error.message)}`))}</div>`;
  }
}

function ensureModuleResultPanels() {
  const targets = [
    ["modeling", document.querySelector('[data-page="modeling"]')],
    ["loads-wind", document.querySelector('[data-load-category-panel="wind"]')],
    ["loads-seismic", document.querySelector('[data-load-category-panel="seismic"]')],
    ["analysis", document.querySelector('[data-page="analysis"]')],
    ["postprocess", document.querySelector('[data-page="postprocess"]')]
  ];
  targets.forEach(([scope, host]) => {
    if (!host || host.querySelector(`:scope > [data-module-result-scope="${scope}"]`)) return;
    const panel = document.createElement("section");
    panel.className = "panel earthquake-result-manager module-result-panel";
    panel.dataset.moduleResultScope = scope;
    panel.innerHTML = moduleResultPanelMarkup(scope);
    panel.querySelector("[data-module-result-refresh]").onclick = () => scope === "loads-seismic"
      ? Promise.all([loadProjectProcessResults(), loadEarthquakeAnalysisRecords()])
      : loadProjectProcessResults();
    host.appendChild(panel);
  });
}

function populateModuleResultDetail(panel, record) {
  const detail = panel.querySelector("[data-module-result-detail]");
  if (!detail) return;
  detail.hidden = false;
  panel.querySelector("[data-module-result-current]").textContent = `${record.processLabel} · ${record.id}`;
  panel.querySelector("[data-module-result-path]").textContent = record.outputDirectory || translateText("计算中，结果位置待生成");
  const files = panel.querySelector("[data-module-result-files]");
  files.innerHTML = record.resultFiles.map((file, index) => `
    <div class="earthquake-file-item">
      <div>${file.exists === false ? `<span>${escapeHtml(file.name)}</span>` : `<a href="${escapeHtml(file.url)}" target="_blank" rel="noreferrer">${escapeHtml(file.name)}</a>`}<small class="mono">${escapeHtml(file.path || file.name)}${file.kind ? ` · ${escapeHtml(String(file.kind).toUpperCase())}` : ""}</small></div>
      <div class="inline-actions"><span>${escapeHtml(formatEarthquakeDataSize(file.size))}</span><button type="button" class="secondary compact" data-module-file-view="${index}" ${moduleResultFileIsViewable(file) ? "" : "disabled"}>${escapeHtml(["load_wind_velocity","load_wind"].includes(record.raw?.task_type) && isWindDiagnosticResultFile(file,record) ? languageText("加载到模块","Load in Module","載入模組") : translateText("查看"))}</button></div>
    </div>`).join("") || `<div class="muted">${escapeHtml(translateText("结果文件尚未生成。"))}</div>`;
  files.querySelectorAll("[data-module-file-view]").forEach((button) => {
    button.onclick = () => previewModuleResultFile(panel, record, record.resultFiles[Number(button.dataset.moduleFileView)]);
  });
}

function renderModuleResultPanels() {
  ensureModuleResultPanels();
  const allRecords = unifiedProcessResultRecords();
  document.querySelectorAll("[data-module-result-scope]").forEach((panel) => {
    const scope = panel.dataset.moduleResultScope;
    const [title, description] = moduleResultPanelText(scope);
    panel.querySelector("[data-module-result-title]").textContent = translateText(title);
    panel.querySelector("[data-module-result-description]").textContent = translateText(description);
    const records = allRecords.filter((record) => moduleResultScope(record) === scope);
    const rows = panel.querySelector("[data-module-result-rows]");
    rows.innerHTML = records.length ? records.map((record) => {
      const status = String(record.status || "unknown").toLowerCase();
      const resultPath = record.outputDirectory || (["queued", "running"].includes(status) ? translateText("计算中，结果位置待生成") : "—");
      return `<tr class="${selectedUnifiedResult === record.key ? "selected-row" : ""}">
        <td>${escapeHtml(record.completedAt || "—")}</td>
        <td><span class="task-status ${taskStatusClass(status)}">${escapeHtml(earthquakeResultStatusLabel(status))}</span>${record.errorMessage ? `<div class="error small-status-line">${escapeHtml(record.errorMessage)}</div>` : ""}</td>
        <td>${escapeHtml(record.processLabel)}</td><td class="mono path-cell">${escapeHtml(resultPath)}</td>
        <td>${escapeHtml(formatEarthquakeDataSize(record.sizeBytes))}<div class="muted small-status-line">${record.fileCount} ${escapeHtml(languageText("个文件", "files", "個檔案"))}</div></td>
        <td><div class="inline-actions">
          <button type="button" class="compact" data-module-result-view="${escapeHtml(record.key)}">${escapeHtml(["load_wind_velocity","load_wind"].includes(record.raw?.task_type) && preferredModuleResultFile(record) ? languageText("查看并加载","View and Load","查看並載入") : translateText("查看"))}</button>
          <button type="button" class="secondary compact" data-module-result-open="${escapeHtml(record.key)}" ${record.outputDirectory ? "" : "disabled"}>${escapeHtml(translateText("打开目录"))}</button>
          <button type="button" class="secondary compact danger" data-module-result-delete="${escapeHtml(record.key)}" ${record.canDelete ? "" : "disabled"}>${escapeHtml(translateText("删除数据"))}</button>
        </div></td></tr>`;
    }).join("") : `<tr><td colspan="6" class="muted">${escapeHtml(translateText("暂无工程过程计算记录。"))}</td></tr>`;
    rows.querySelectorAll("[data-module-result-view]").forEach((button) => {
      button.onclick = () => viewModuleProcessResult(button.dataset.moduleResultView);
    });
    rows.querySelectorAll("[data-module-result-open]").forEach((button) => {
      button.onclick = () => openUnifiedProcessResult(button.dataset.moduleResultOpen);
    });
    rows.querySelectorAll("[data-module-result-delete]").forEach((button) => {
      button.onclick = () => deleteUnifiedProcessResult(button.dataset.moduleResultDelete);
    });
    const selected = records.find((record) => record.key === selectedUnifiedResult);
    if (selected) populateModuleResultDetail(panel, selected);
    else panel.querySelector("[data-module-result-detail]").hidden = true;
  });
}

function renderEarthquakeResultRows() {
  renderModuleResultPanels();
  renderTasks(currentProjectData?.tasks || []);
}

async function viewModuleProcessResult(resultKey, loadPreferredFile = true) {
  const record = unifiedProcessResultRecords().find((item) => item.key === resultKey);
  if (!record) return;
  selectedUnifiedResult = resultKey;
  renderModuleResultPanels();
  if (record.source === "project" && record.raw?.task_type === "load_seismic") {
    const source = earthquakeAnalysisRecords.find((item) => item.task_id === record.id);
    if (source) restoreProjectEarthquakeResult(source);
  }
  if(loadPreferredFile && ['load_wind_velocity','load_wind'].includes(record?.raw?.task_type)) {
    const file=preferredModuleResultFile(record);
    if(file){if(record.raw.generation_stage==='force')await window.TLSWindStage.showForces(record.id);else await previewWindModuleResultFile(record,file);}
  }

}

async function openUnifiedProcessResult(resultKey) {
  const record = unifiedProcessResultRecords().find((item) => item.key === resultKey);
  if (!record) return;
  if (record.source === "project") await openProjectProcessDirectory(record.id);
  else await openEarthquakeResultDirectory(record.id);
}

async function deleteUnifiedProcessResult(resultKey) {
  const record = unifiedProcessResultRecords().find((item) => item.key === resultKey);
  if (!record) return;
  if (record.source === "project") await deleteProjectProcessResult(record.id);
  else await deleteEarthquakeResult(record.id);
}

async function viewEarthquakeResult(jobId) {
  return viewModuleProcessResult(`earthquake:${jobId}`);
}

async function openEarthquakeResultDirectory(jobId) {
  try {
    await api(`/api/earthquake/jobs/${encodeURIComponent(jobId)}/open`, {method: "POST"});
  } catch (error) {
    alert(localizeRuntimeMessage(error.message));
  }
}

async function deleteEarthquakeResult(jobId) {
  const warning = `${translateText("确认删除地震激励结果：")}${jobId}？${translateText("该操作会永久删除该任务目录中的全部时程、谱、配置和日志文件。")}`;
  if (!confirm(warning)) return;
  await api(`/api/earthquake/jobs/${encodeURIComponent(jobId)}`, {method: "DELETE"});
  if (selectedUnifiedResult === `earthquake:${jobId}`) {
    selectedUnifiedResult = "";
  }
  if (currentEarthquakeLogJob === jobId) {
    currentEarthquakeLogJob = "";
    $("logBox").textContent = "";
  }
  await loadEarthquakeAnalysisRecords();

}

function restoreProjectEarthquakeResult(record, filePath = "") {
  if (!record?.result_url) return;
  pendingSeismicResultRequest = {
    jobId: record.job_id, filePath,
    resultUrl: record.result_url + "?version=" + encodeURIComponent(record.task_id || ""),
  };
  seismicResultDispatchAttempts = 0;
  dispatchSeismicResultRequest();
}

async function registerSelectedProjectEarthquakeJob(jobId, projectId = currentProject) {
  if (!projectId || !jobId) return;
  const key = projectId + ":" + jobId;
  if (seismicProjectRegistrations.has(key)) return seismicProjectRegistrations.get(key);
  const registration = (async () => {
  let generated = await api(`/api/earthquake/jobs/${encodeURIComponent(jobId)}`);
  while (["queued", "running"].includes(generated.status)) {
    await new Promise((resolve) => window.setTimeout(resolve, 500));
    generated = await api(`/api/earthquake/jobs/${encodeURIComponent(jobId)}`);
  }
  if (generated.status !== "completed") throw new Error(generated.message || "Earthquake generation failed");
  const task = await api(`/api/projects/${encodeURIComponent(projectId)}/loads/seismic`, {
    method: "POST", body: JSON.stringify({job_id: jobId}),
  });
  let status = task;
  while (["queued", "running"].includes(status.status)) {
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    status = await api(`/api/tasks/${encodeURIComponent(task.task_id)}`);
  }
  if (!["completed", "success"].includes(status.status)) throw new Error(status.error_message || "Earthquake history registration failed");
  if (currentProject !== projectId) return;
  currentProjectData = await api(`/api/projects/${encodeURIComponent(projectId)}`);
  renderSavedSeismicLoadingSummary();
  await loadProjectProcessResults();
  await loadEarthquakeAnalysisRecords({restoreResult: true});
  })();
  seismicProjectRegistrations.set(key, registration);
  registration.catch(() => seismicProjectRegistrations.delete(key));
  return registration;
}

async function loadEarthquakeAnalysisRecords({restoreResult = false} = {}) {
  const projectId = currentProject;
  try {
    const endpoint = currentProject
      ? `/api/projects/${encodeURIComponent(currentProject)}/earthquake-records`
      : "/api/earthquake/records";
    const data = await api(endpoint);
    if (projectId !== currentProject) return;
    earthquakeAnalysisRecords = Array.isArray(data.records) ? data.records : [];
  } catch (_error) {
    earthquakeAnalysisRecords = [];
  }
  renderSeismicAssignmentRows();
  renderEarthquakeResultRows();
  if (restoreResult) {
    const record = earthquakeAnalysisRecords.find((item) => item.source === "project");
    if (record) restoreProjectEarthquakeResult(record);
  }
  if (selectedUnifiedResult.startsWith("earthquake:") && unifiedProcessResultRecords().some((record) => record.key === selectedUnifiedResult)) {
    viewModuleProcessResult(selectedUnifiedResult);
  }
}

function seismicAssignmentsPayload() {
  return [...document.querySelectorAll("#seismicAssignmentBody tr[data-tower-name]")].map((row) => ({
    tower_name: row.dataset.towerName,
    file_path: row.querySelector(".seismic-history-file")?.value || "",
    column: row.querySelector(".seismic-history-column")?.value || "",
    direction: row.querySelector(".seismic-direction")?.value || "X",
    scale: Number(row.querySelector(".seismic-scale")?.value || 1)
  }));
}

function updateAnalysisTypeState() {
  const type = $("analysisType")?.value || "wind_dynamic";
  document.querySelectorAll("[data-analysis-types]").forEach((section) => {
    const allowed = String(section.dataset.analysisTypes || "").split(/\s+/);
    section.hidden = !allowed.includes(type);
  });
  const button = $("generateAnalysisInp");
  if (button) {
    const labels = {
      modal: ["生成模态分析 INP", "Generate Modal Analysis INP", "產生模態分析 INP"],
      wind_dynamic: ["生成风振分析 INP", "Generate Wind Analysis INP", "產生風振分析 INP"],
      seismic_dynamic: ["生成地震分析 INP", "Generate Seismic Analysis INP", "產生地震分析 INP"]
    }[type];
    if (labels) setLocalizedElementText(button, ...labels);
  }
}

function towerSteelMaterialRows() {
  const wanted = new Set(["Q235", "Q345", "Q420"]);
  return (libraryData.materials || []).filter((row) => wanted.has(String(row.name || "").trim().toUpperCase()));
}

function renderMaterialNonlinearitySummary() {
  const body = $("materialNonlinearitySummary");
  if (!body) return;
  const rows = towerSteelMaterialRows();
  body.innerHTML = rows.map((row) => `<tr>
    <td>${escapeHtml(String(row.name || ""))}</td>
    <td>${escapeHtml(String(row.yield_le_16_mpa ?? ""))} MPa</td>
    <td>${escapeHtml(String(row.yield_16_40_mpa ?? ""))} MPa</td>
    <td>${escapeHtml(String(row.tangent_ratio ?? ""))}</td>
    <td>${escapeHtml(String(row.reference_plastic_strain ?? ""))}</td>
    <td>${escapeHtml(String(row.parameter_source || ""))}</td>
  </tr>`).join("");
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="6">${languageText("材料库中没有Q235/Q345/Q420参数。", "No Q235/Q345/Q420 parameters are available in the material library.", "材料庫中沒有Q235/Q345/Q420參數。")}</td></tr>`;
  }
}

function updateMaterialNonlinearityState() {
  const enabled = $("materialNonlinearityModel")?.value === "bilinear_kinematic";
  const help = $("materialNonlinearityHelp");
  if (help) {
    help.innerHTML = enabled
      ? `<b>${languageText("已启用", "Enabled", "已啟用")}</b>：${languageText("Abaqus将写入线性随动硬化，并输出PE、PEEQ。屈服强度来自材料库；默认Et/E=0.01属于工程假定，可在材料库修改。Q345为GB/T 1591-2008历史牌号。", "Abaqus will write linear kinematic hardening and request PE and PEEQ. Yield stress comes from the material library; the default Et/E=0.01 is an engineering assumption and remains editable. Q345 is the legacy GB/T 1591-2008 grade.", "Abaqus將寫入線性隨動硬化，並輸出PE、PEEQ。屈服強度來自材料庫；預設Et/E=0.01屬工程假定，可在材料庫修改。Q345為GB/T 1591-2008歷史牌號。")}`
      : languageText("塔材保持线弹性。", "Tower steel remains linear elastic.", "塔材保持線彈性。");
  }
  renderMaterialNonlinearitySummary();
}

function materialNonlinearityPayload() {
  const model = $("materialNonlinearityModel")?.value || "elastic";
  if (model !== "bilinear_kinematic") return {enabled: false, model: "elastic", materials: []};
  const materials = towerSteelMaterialRows().map((row) => {
    const name = String(row.name || "").trim().toUpperCase();
    const e = Number(row.elastic_modulus);
    const density = Number(row.density);
    const nu = Number(row.nu);
    const fy16 = Number(row.yield_le_16_mpa) * 1.0e6;
    const fy40 = Number(row.yield_16_40_mpa) * 1.0e6;
    const tangentRatio = Number(row.tangent_ratio);
    const referencePlasticStrain = Number(row.reference_plastic_strain);
    if (!(e > 0) || !(density > 0) || !Number.isFinite(nu) || !(fy16 > 0) || !(fy40 > 0) || !(tangentRatio >= 0 && tangentRatio < 1) || !(referencePlasticStrain > 0)) {
      throw new Error(languageText(`材料库中的${name}双线性随动硬化参数不完整或无效。`, `The bilinear kinematic parameters for ${name} in the material library are incomplete or invalid.`, `材料庫中的${name}雙線性隨動硬化參數不完整或無效。`));
    }
    return {
      name,
      density_kg_m3: density,
      elastic_modulus_pa: e,
      nu,
      tangent_ratio: tangentRatio,
      reference_plastic_strain: referencePlasticStrain,
      parameter_source: String(row.parameter_source || ""),
      yield_strength_bands: [
        {label: "t <= 16 mm", max_thickness_m: 0.016, yield_stress_pa: fy16},
        {label: "16 mm < t <= 40 mm", max_thickness_m: 0.04, yield_stress_pa: fy40}
      ],
      fallback_yield_stress_pa: fy40
    };
  });
  if (materials.length !== 3) {
    throw new Error(languageText("材料库必须同时包含Q235、Q345和Q420。", "The material library must contain Q235, Q345, and Q420.", "材料庫必須同時包含Q235、Q345和Q420。"));
  }
  return {
    enabled: true,
    model: "bilinear_kinematic",
    thickness_policy: "section_thickness",
    fallback_thickness_m: 0.04,
    materials
  };
}

function analysisPayload() {
  const dampingMode = $("dampingMode")?.value || "overall";
  const xiGlobal = numberInputValue("xiGlobal", 0.02);
  const xiTower = numberInputValue("xiTower", 0.02);
  const xiLine = numberInputValue("xiLine", 0.01);
  const dampingF1 = numberInputValue("dampingF1", 0.2);
  const dampingF2 = numberInputValue("dampingF2", 2.0);
  const rayleighGlobal = rayleighDamping(dampingF1, dampingF2, xiGlobal);
  const rayleighTower = rayleighDamping(dampingF1, dampingF2, xiTower);
  const rayleighLine = rayleighDamping(dampingF1, dampingF2, xiLine);
  return {
    analysis_type: $("analysisType")?.value || "wind_dynamic",
    modal_target: $("modalTarget")?.value || "system",
    num_modes: numberInputValue("numModes", 20),
    job_name: $("jobName")?.value || "",
    skip_run: Boolean($("skipRun")?.checked),
    duration: numberInputValue("analysisDuration", 300),
    output_interval_field: numberInputValue("outputIntervalField", 10),
    output_interval_history: numberInputValue("outputIntervalHistory", 1),
    discard_initial_time: numberInputValue("discardInitialTime", 30),
    wind_initialization: "auto_equilibrium",
    mean_ramp_duration_s: 1,
    wind_load_source: "inherit_from_load_module",
    nlgeom: true,
    initial_time_step: numberInputValue("initialTimeStep", 0.01),
    min_time_step: numberInputValue("minTimeStep", 1e-6),
    max_time_step: numberInputValue("maxTimeStep", 0.05),
    transient_scheme: "abaqus_default",
    solver: "Abaqus/Standard",
    damping: {
      mode: dampingMode,
      xi_global: dampingMode === "overall" ? xiGlobal : "",
      xi_tower: dampingMode === "separate" ? xiTower : "",
      xi_line: dampingMode === "separate" ? xiLine : "",
      xi_conductor: dampingMode === "separate" ? xiLine : "",
      xi_ground: dampingMode === "separate" ? xiLine : "",
      f1: dampingF1,
      f2: dampingF2,
      rayleigh_alpha: rayleighGlobal.alpha,
      rayleigh_beta: rayleighGlobal.beta,
      rayleigh_alpha_tower: rayleighTower.alpha,
      rayleigh_beta_tower: rayleighTower.beta,
      rayleigh_alpha_line: rayleighLine.alpha,
      rayleigh_beta_line: rayleighLine.beta
    },
    seismic_load_source: "saved_load_settings",
    material_nonlinearity: materialNonlinearityPayload(),
    output_requests: {
      node_sets: ["SET_TOWER_TOP", "SET_TOWER_HEAD", "SET_CROSSARM_LEFT", "SET_CROSSARM_RIGHT", "SET_TOWER_BODY", "SET_TOWER_BASE", "SET_WIRE_SUPPORTS", "SET_CONDUCTOR_MIDSPAN", "SET_GROUND_MIDSPAN", "SET_INSULATOR_OR_COUPLING", "SET_WIND_ALL", "SET_WIND_TOWER", "SET_WIND_LINE"],
      element_sets: ["ELSET_TOWER_LEGS", "ELSET_TOWER_BRACES", "ELSET_TOWER_CROSSARMS", "ELSET_TOWER_HEAD", "ELSET_CONDUCTORS", "ELSET_GROUND_WIRES", "ELSET_INSULATORS", "ELSET_CRITICAL_MEMBERS"],
      output_interval_field: numberInputValue("outputIntervalField", 10),
      output_interval_history: numberInputValue("outputIntervalHistory", 1)
    }
  };
}

async function saveAnalysisConfigOnly() {
  ensureProject();
  const record = await saveProjectModuleInput("analysis", analysisPayload());
  localStorage.setItem("tlsAnalysisDraft", JSON.stringify(record));
  alert(languageText("分析设置已保存到当前项目。", "Analysis settings were saved to the current project.", "分析設定已儲存到目前專案。"));
}

function refreshAnalysisInpOptions() {
  const select = $("analysisInpSelect");
  if (!select) return;
  const previous = select.value;
  const inpFiles = filesCache
    .filter((f) => String(f.path || "").toLowerCase().endsWith(".inp"))
    .sort((a, b) => String(a.path).localeCompare(String(b.path)));
  select.innerHTML = "";
  const blank = document.createElement("option");
  blank.value = "";
  blank.textContent = translateText("选择项目 INP");
  select.appendChild(blank);
  inpFiles.forEach((file) => {
    const option = document.createElement("option");
    option.value = file.path;
    option.textContent = file.path;
    select.appendChild(option);
  });
  if (previous && inpFiles.some((file) => file.path === previous)) select.value = previous;
}

function analysisJobOptions() {
  const jobs = new Map();
  const add = (name, source = "") => {
    const value = String(name || "").trim();
    if (!value || jobs.has(value)) return;
    jobs.set(value, source ? `${value} (${source})` : value);
  };
  (currentProjectData?.tasks || []).forEach((task) => {
    if (!String(task.task_type || "").startsWith("analysis_")) return;
    add(task.input?.job_name || task.output?.job_name, task.task_type);
  });
  add(currentProjectData?.last_job_name, "last");
  return [...jobs.entries()].map(([value, label]) => ({value, label}));
}

function refreshPostprocessOptions() {
  const jobSelect = $("postJobName");
  if (jobSelect) {
    const previous = jobSelect.value;
    jobSelect.innerHTML = "";
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = translateText("选择作业名");
    jobSelect.appendChild(blank);
    analysisJobOptions().forEach((job) => {
      const option = document.createElement("option");
      option.value = job.value;
      option.textContent = job.label;
      jobSelect.appendChild(option);
    });
    if (previous && [...jobSelect.options].some((option) => option.value === previous)) {
      jobSelect.value = previous;
    } else if (!previous && currentProjectData?.last_job_name) {
      jobSelect.value = currentProjectData.last_job_name;
    }
  }

  const odbSelect = $("postOdbSelect");
  if (odbSelect) {
    const previous = odbSelect.value;
    const odbPaths = new Set();
    filesCache
      .filter((file) => String(file.path || "").toLowerCase().endsWith(".odb"))
      .sort((a, b) => String(a.path).localeCompare(String(b.path)))
      .forEach((file) => odbPaths.add(file.path));
    if (currentProjectData?.last_odb) odbPaths.add(currentProjectData.last_odb);
    odbSelect.innerHTML = "";
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = translateText("选择 ODB");
    odbSelect.appendChild(blank);
    odbPaths.forEach((path) => {
      const option = document.createElement("option");
      option.value = path;
      option.textContent = path;
      odbSelect.appendChild(option);
    });
    if (previous && [...odbSelect.options].some((option) => option.value === previous)) {
      odbSelect.value = previous;
    } else if (!previous && currentProjectData?.last_odb) {
      odbSelect.value = currentProjectData.last_odb;
    }
  }
}

async function submitAnalysisInp() {
  const file = $("analysisInpUpload")?.files?.[0] || $("uploadInpFile")?.files?.[0];
  const selected = $("analysisInpSelect")?.value?.trim() || "";
  const job = $("analysisRunJobName")?.value?.trim() || $("jobName")?.value?.trim() || "";
  let inp = selected;
  if (file) {
    const content = await readTextFile(file);
    const uploaded = await api(`/api/projects/${currentProject}/analysis/upload-inp`, {
      method: "POST",
      body: JSON.stringify({filename: file.name, content})
    });
    await loadFiles();
    inp = uploaded.inp_file;
  }
  if (!inp) throw new Error(translateText("请选择或上传 INP 文件后再提交。"));
  return await startProjectTask("analysis/run-inp", {...analysisPayload(), write_only: false, inp_file: inp, job_name: job});
}

async function submitExistingInp() {
  return await submitAnalysisInp();
}

async function runStructuralPostprocess() {
  const odb = $("postOdbSelect")?.value?.trim() || $("postOdbPath")?.value?.trim() || $("postprocessOdbPath")?.value?.trim() || "";
  const job = $("postJobName")?.value?.trim() || $("jobName")?.value?.trim() || "";
  const hazard = $("postHazardType")?.value || "auto";
  if (!odb) throw new Error(languageText("请选择包含结构响应的 ODB 文件。", "Select an ODB containing structural responses.", "請選擇包含結構響應的 ODB 檔案。"));
  return await startProjectTask("postprocess/run", {odb_path: odb, job_name: job, hazard_type: hazard});
}

async function runWindPostprocess() {
  return await runStructuralPostprocess();
}

function formatPostprocessValue(value, unit = "") {
  if (value === undefined || value === null || value === "") return "—";
  const number = Number(value);
  const shown = Number.isFinite(number)
    ? ((Math.abs(number) >= 1e5 || (Math.abs(number) > 0 && Math.abs(number) < 1e-3)) ? number.toExponential(4) : number.toPrecision(6))
    : String(value);
  return unit ? `${shown} ${unit}` : shown;
}

function postprocessLocation(row = {}) {
  const parts = [];
  if (row.tower_id) parts.push(row.tower_id);
  if (row.span_id) parts.push(row.span_id);
  if (row.wire_id) parts.push(row.wire_id);
  if (row.element_id) parts.push(`E${row.element_id}`);
  if (row.top_node_id || row.midspan_node_id) parts.push(`N${row.top_node_id || row.midspan_node_id}`);
  if (row.material_role) parts.push(row.material_role);
  return parts.join(" · ") || "—";
}

function renderPostprocessKeySummary(data) {
  const statusTarget = $("postprocessSummary");
  const keyTarget = $("postprocessKeySummary");
  const status = data?.status || {};
  if (statusTarget) {
    statusTarget.innerHTML = "";
    const line = document.createElement("div");
    line.className = "postprocess-status-line";
    line.textContent = languageText(
      `状态：${status.status || "未生成"}；工况：${status.job_name || status.case_id || "—"}；分析步：${status.step_name || "—"}；帧数：${status.frame_count ?? "—"}`,
      `Status: ${status.status || "not generated"}; case: ${status.job_name || status.case_id || "—"}; step: ${status.step_name || "—"}; frames: ${status.frame_count ?? "—"}`,
      `狀態：${status.status || "未生成"}；工況：${status.job_name || status.case_id || "—"}；分析步：${status.step_name || "—"}；幀數：${status.frame_count ?? "—"}`
    );
    statusTarget.appendChild(line);
    if ((status.warnings || []).length) {
      const warnings = document.createElement("ul");
      warnings.className = "postprocess-warnings";
      status.warnings.forEach((warning) => {
        const item = document.createElement("li");
        item.textContent = warning;
        warnings.appendChild(item);
      });
      statusTarget.appendChild(warnings);
    }
  }
  if (!keyTarget) return;
  keyTarget.innerHTML = "";
  const points = data?.key_points || {};
  const groups = [
    {
      key: "tower",
      title: languageText("整塔响应", "Tower response", "整塔響應"),
      metrics: [
        ["displacement", "U_top_res_max", "time_at_U_top_res_max", languageText("最大塔顶位移", "Maximum top displacement", "最大塔頂位移"), "m"],
        ["acceleration", "A_top_res_max", "time_at_A_top_res_max", languageText("最大塔顶加速度", "Maximum top acceleration", "最大塔頂加速度"), "m/s²"],
        ["base_shear", "base_shear_res_max", "time_at_base_shear_max", languageText("最大基底剪力", "Maximum base shear", "最大基底剪力"), "N"],
        ["overturning_moment", "overturning_moment_res_max", "time_at_overturning_moment_max", languageText("最大倾覆力矩", "Maximum overturning moment", "最大傾覆力矩"), "N·m"]
      ]
    },
    {
      key: "member",
      title: languageText("塔身构件响应", "Tower member response", "塔身構件響應"),
      metrics: [
        ["axial_force", "axial_force_abs_max", "time_at_axial_force_abs_max", languageText("最大轴力", "Maximum axial force", "最大軸力"), "N"],
        ["bending_moment", "bending_moment_res_max", "time_at_bending_moment_res_max", languageText("最大弯矩", "Maximum bending moment", "最大彎矩"), "N·m"],
        ["stress", "stress_abs_max", "time_at_stress_abs_max", languageText("最大应力", "Maximum stress", "最大應力"), "Pa"],
        ["strain", "strain_abs_max", "time_at_strain_abs_max", languageText("最大应变", "Maximum strain", "最大應變"), ""]
      ]
    },
    ...["conductor", "groundwire"].map((key) => ({
      key,
      title: key === "conductor" ? languageText("导线响应", "Conductor response", "導線響應") : languageText("地线响应", "Groundwire response", "地線響應"),
      metrics: [
        ["displacement", "midspan_displacement_res_max", "time_at_displacement_max", languageText("最大跨中位移", "Maximum midspan displacement", "最大跨中位移"), "m"],
        ["acceleration", "midspan_acceleration_res_max", "time_at_acceleration_max", languageText("最大跨中加速度", "Maximum midspan acceleration", "最大跨中加速度"), "m/s²"],
        ["tension", "tension_max", "", languageText("最大张力", "Maximum tension", "最大張力"), "N"],
        ["minimum_deformed_z", "minimum_deformed_z", "time_at_minimum_deformed_z", languageText("最小变形后高程", "Minimum deformed elevation", "最小變形後高程"), "m"]
      ]
    }))
  ];
  groups.forEach((group) => {
    const values = points[group.key] || {};
    const card = document.createElement("section");
    card.className = "postprocess-key-card";
    const heading = document.createElement("h4");
    heading.textContent = `${group.title} (${values.count || 0})`;
    card.appendChild(heading);
    group.metrics.forEach(([key, field, timeField, label, unit]) => {
      const row = values[key] || {};
      const metric = document.createElement("div");
      metric.className = "postprocess-key-metric";
      const labelElement = document.createElement("span");
      labelElement.textContent = label;
      const valueElement = document.createElement("strong");
      valueElement.textContent = formatPostprocessValue(row[field], unit);
      const detail = document.createElement("small");
      const time = timeField && row[timeField] !== undefined && row[timeField] !== "" ? ` · t=${formatPostprocessValue(row[timeField], "s")}` : "";
      detail.textContent = `${postprocessLocation(row)}${time}`;
      metric.append(labelElement, valueElement, detail);
      card.appendChild(metric);
    });
    keyTarget.appendChild(card);
  });
}

async function refreshPostprocessSummary() {
  try {
    ensureProject();
    await loadFiles();
    const data = await api(`/api/projects/${currentProject}/postprocess-summary`);
    renderPostprocessKeySummary(data);
    renderCsvPreviewInto("towerRankingPreview", data.tables?.["tower_response_summary.csv"]?.preview || []);
    renderCsvPreviewInto("memberResponsePreview", data.tables?.["member_response_summary.csv"]?.preview || []);
    renderCsvPreviewInto("conductorResponsePreview", data.tables?.["conductor_response_summary.csv"]?.preview || []);
    renderCsvPreviewInto("groundwireResponsePreview", data.tables?.["groundwire_response_summary.csv"]?.preview || []);
    renderCsvPreviewInto("criticalLocationsPreview", data.tables?.["critical_locations.csv"]?.preview || []);
  } catch (err) {
    const target = $("postprocessSummary");
    if (target) target.textContent = localizeRuntimeMessage(err.message);
  }
}

async function findProjectCsv(suffix) {
  const lower = suffix.toLowerCase();
  let hit = filesCache.find((f) => String(f.path || "").toLowerCase().endsWith(lower));
  if (hit) return hit;
  await loadFiles();
  hit = filesCache.find((f) => String(f.path || "").toLowerCase().endsWith(lower));
  if (hit) return hit;
  if (currentProject) {
    const summary = await api(`/api/projects/${currentProject}/postprocess-summary`);
    const table = summary.tables?.[suffix];
    if (table?.path) return {path: table.path};
  }
  return null;
}

function readTextFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error(languageText("文件读取失败。", "Failed to read the file.", "檔案讀取失敗。")));
    reader.readAsText(file);
  });
}

async function handleAction(action) {
  try {
    if (["model-build", "load-force-points", "load-wind-velocity", "load-wind", "load-mountain", "generate-analysis-inp"].includes(action)) ensureProject();
    if (action === "wind-diagnostics") return await previewWindDiagnostics();
    if (action === "model-build") return await startProjectTask("model/build", modelPayload());
    if (action === "load-force-points") {
      return await startProjectTask("loads/force-points", loadPointPayload());
    }
    if (action === "load-wind-velocity") {
      ensureProject();
      if ($("sourceType")?.value === "cfd_velocity") {
        if(cfdWindUploadPromise)await cfdWindUploadPromise;
        if(!cfdWindFileData)throw new Error(translateText("请选择 CFD 风速文件后再生成风荷载。"));
      }
      return await startProjectTask("loads/wind-velocity",windPayload("custom",{includeCaseOverride:false,velocityOnly:true}));
    }
    if (action === "load-wind") {
      if ($("sourceType")?.value === "cfd_velocity") {
        if (cfdWindUploadPromise) await cfdWindUploadPromise;
        if (!cfdWindFileData) throw new Error(translateText("请选择 CFD 风速文件后再生成风荷载。"));
      }
      return await startProjectTask("loads/wind", windPayload("custom",{includeCaseOverride:false}));
    }
    if (action === "load-mountain") {
      return await startProjectTask("loads/mountain-wind", windPayload("mountain_wind"));
    }
    if (action === "generate-analysis-inp") {
      if ($("analysisType")?.value === "seismic_dynamic") {
        const projectId = currentProject;
        await Promise.all([...seismicProjectRegistrations.entries()].filter(([key]) => key.startsWith(projectId + ":")).map(([, promise]) => promise));
        await flushSeismicSpatialSettings();
        await seismicSpatialSaveChain;
        if (currentProject !== projectId) return;
        currentProjectData = await api(`/api/projects/${encodeURIComponent(projectId)}`);
        renderSavedSeismicLoadingSummary();
      }
      const payload = analysisPayload();
      if (payload.analysis_type === "modal") {
        if (payload.modal_target === "system") {
          return await startProjectTask("analysis/system-modal", {...payload, write_only: true, no_submit: true});
        }
        const tower = analysisTowerPoints().find((row) => row.point_name === payload.modal_target);
        if (!tower) throw new Error(languageText("所选塔位不存在。", "The selected tower does not exist.", "所選塔位不存在。"));
        return await startProjectTask("analysis/single-tower-modal", {
          ...payload,
          tower_name: tower.point_name,
          tower_dir: `batch_build/tower_types/${tower.template_name}`,
          write_only: true,
          no_submit: true
        });
      }
      if (payload.analysis_type === "seismic_dynamic") {
        if (!currentProjectData?.input_state?.seismic_loading_config?.assignments?.length) throw new Error(languageText("荷载模块的加载对应不完整；请核对空间布置、所选分量和生成时程。", "The Loads mapping is incomplete; check Spatial Layout, selected components and generated histories.", "荷載模組的載入對應不完整；請核對空間佈置、所選分量和產生時程。"));
        return await startProjectTask("analysis/seismic-dynamic", {...payload, write_only: true});
      }
      return await startProjectTask("analysis/wind-dynamic", {...payload, write_only: true});
    }
    if (action === "submit-existing-inp") return await submitExistingInp();
    if (action === "postprocess-wind" || action === "postprocess-run") return await runStructuralPostprocess();
    if (action === "postprocess-summary") return await refreshPostprocessSummary();
    if (action === "postprocess-theory") {
      window.open(currentLanguage === "en" ? "/postprocess-theory-en.html" : "/postprocess-theory.html", "_blank", "noopener");
      return;
    }
    if (action === "reserved-report") return await startProjectTask("report/export", {});
  } catch (err) {
    alert(localizeRuntimeMessage(err.message));
  }
}

async function previewCsv(suffix) {
  try {
    ensureProject();
    const target = $("csvPreview");
    if (!target) throw new Error(translateText("CSV 预览区域不存在。"));
    const hit = await findProjectCsv(suffix);
    if (!hit) {
      target.textContent = `${translateText("没有找到")} ${suffix}`;
      translateElement(target);
      return;
    }

    const data = await api(`/api/projects/${currentProject}/csv?path=${encodeURIComponent(hit.path)}`);
    const table = document.createElement("table");
    for (const row of data.rows) {
      const tr = document.createElement("tr");
      for (const cell of row) {
        const td = document.createElement("td");
        td.textContent = cell;
        tr.appendChild(td);
      }
      table.appendChild(tr);
    }
    target.innerHTML = "";
    target.appendChild(table);
    translateElement(target);
  } catch (err) {
    alert(localizeRuntimeMessage(err.message));
  }
}

function renderCsvPreviewInto(elementId, rows) {
  const target = $(elementId);
  if (!target) return;
  target.innerHTML = "";
  if (!rows || !rows.length) {
    target.textContent = languageText("暂无数据。", "No data available.", "暫無資料。");
    translateElement(target);
    return;
  }
  const table = document.createElement("table");
  rows.slice(0, 11).forEach((row) => {
    const tr = document.createElement("tr");
    row.forEach((cell) => {
      const td = document.createElement("td");
      td.textContent = cell;
      tr.appendChild(td);
    });
    table.appendChild(tr);
  });
  target.appendChild(table);
  translateElement(target);
}

async function createProject() {
  const p = await api("/api/projects", {
    method: "POST",
    body: JSON.stringify({project_name: $("projectName").value})
  });
  currentProject = p.project_id;
  await selectProject(p.project_id);
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    if (currentProject) await selectProject(currentProject, {restoreInputs: false});
    if (currentTask) {
      const log = await refreshCurrentTaskLog();
      const task = log?.task || {};
      if (task.status === "success" && String(task.task_type || "").startsWith("postprocess_") && lastPostprocessAutoRefreshTask !== task.task_id) {
        lastPostprocessAutoRefreshTask = task.task_id;
        await refreshPostprocessSummary();
      }
    }
    if (currentEarthquakeLogJob) {
      await loadEarthquakeAnalysisRecords();
      await refreshCurrentEarthquakeTaskLog();
    }
  }, 3000);
}

function renderLoadPageLayout() {
  const page = document.querySelector('[data-page="loads"]');
  if (!page) return;
  page.innerHTML = `
      <div class="page-title">
        <div>
          <h2>04 荷载模块</h2>
          <p>统一管理风场与风荷载、地震激励两类多灾害输入。</p>
        </div>
        <div class="page-actions">
          <button id="loadLoadPage" class="secondary">加载荷载参数</button>
          <button id="saveLoadPage" class="secondary">保存荷载参数</button>
          <span id="loadSaveState" class="save-state">荷载参数未关联项目</span>
        </div>
      </div>

      <div class="load-category-switch" role="tablist" aria-label="荷载模块分类">
        <button class="active" type="button" data-load-category-target="wind">风场与风荷载模块</button>
        <button type="button" data-load-category-target="seismic">地震激励模块</button>
      </div>

      <div class="load-category-panel" data-load-category-panel="wind">
        <section class="load-section active" data-load-section="load-points">
          <section class="panel">
            <div class="section-heading-row">
              <div>
                <h3>等效荷载点定义</h3>
                <p>先确定塔身、导地线和绝缘子的等效荷载点，再选择 CFD 风速文件或随机风场。</p>
              </div>
              <div class="actions tight-actions">
                <button type="button" data-action="load-force-points">生成等效荷载点</button>
                <button id="previewWindLoad" class="secondary compact" type="button">${languageText("塔线荷载视图", "Tower-Line Load View", "塔線荷載視圖")}</button>
                <button id="exportForcePointsCsv" class="secondary compact" type="button">导出CSV</button>
              </div>
            </div>
            <div class="stacked-panels">
              <div class="section-heading-row compact-heading">
                <div>
                  <h4>塔身风荷载分段高程</h4>
                  <p>输入局部 z 高程作为塔身风荷载分段边界；塔身等效荷载点固定在各分段顶端截面中心。</p>
                </div>
                <button id="addTowerWindLevelRow" class="secondary compact" type="button">增加一行</button>
              </div>
              <table class="param-table editable-table">
                <thead>
                  <tr><th>适用范围</th><th>对象名称</th><th>分段高程 m</th><th>操作</th></tr>
                </thead>
                <tbody id="towerWindLevelBody"></tbody>
              </table>
              <div id="towerWindLevelHelp" class="terrain-help-panel"></div>
              <table class="param-table"><tbody>
                <tr><th>导地线风荷载点合并数</th><td><input id="nePerGroup" type="number" min="1" step="1" value="6"></td><td>每多少个导地线单元合并为一个等效风荷载点；荷载点取该组单元的中点节点，绝缘子取中点。</td></tr>
              </tbody></table>
              <pre id="loadPointSummary" class="summary-box">尚未生成等效荷载点。</pre>
              <p id="windLoadPreviewInfo" class="muted">${languageText("生成等效荷载点后，可在塔线结构上读取点位；点大小固定。", "After generating equivalent load points, inspect their positions on the tower-line structure; marker sizes are fixed.", "生成等效荷載點後，可在塔線結構上讀取點位；點大小固定。")}</p>
              <div id="windLoadPreviewToolbar" class="chart-toolbar" style="display:none">
                <div class="segmented-control wind-load-view-switch" role="tablist" aria-label="${languageText("视图方向", "View Orientation", "視圖方向")}">
                  <button type="button" class="compact active" data-wind-load-view="3d" aria-selected="true">3D</button>
                  <button type="button" class="compact" data-wind-load-view="front" aria-selected="false">${languageText("正视", "Front", "正視")}</button>
                  <button type="button" class="compact" data-wind-load-view="side" aria-selected="false">${languageText("侧视", "Side", "側視")}</button>
                  <button type="button" class="compact" data-wind-load-view="top" aria-selected="false">${languageText("俯视", "Top", "俯視")}</button>
                </div>
                <label>${languageText("显示比例", "Display Scale", "顯示比例")}<select id="windLoadPreviewScaleMode" class="compact-select"><option value="physical">${languageText("物理比例 1:1", "Physical 1:1", "物理比例 1:1")}</option><option value="enhanced">${languageText("视觉增强", "Visual Enhancement", "視覺增強")}</option></select></label>
                <button id="exportWindLoadPreviewPng" class="secondary compact" type="button">${languageText("导出 PNG", "Export PNG", "匯出 PNG")}</button>
                <span id="windLoadPreviewExportStatus" class="muted"></span>
                <button id="closeWindLoadPreview" class="secondary compact" type="button">${languageText("关闭视图", "Close View", "關閉視圖")}</button>
              </div>
              <div id="windLoadPreviewPanel" class="wind-load-preview-panel" style="display:none">
                <div id="windLoadPreview3d" class="wind-load-interactive-3d" role="img" aria-label="${languageText("塔线结构与等效荷载点交互视图", "Interactive tower-line structure and equivalent load-point view", "塔線結構與等效荷載點互動視圖")}"></div>
                <div id="windLoadPointReadout" class="wind-load-point-readout" aria-live="polite">${languageText("点击风荷载点查看编号和坐标。", "Click a wind-load point to view its number and coordinates.", "點擊風荷載點查看編號和座標。")}</div>
                <div class="preview-legend wind-load-legend">
                  <span><i class="legend-line legend-tower-structure"></i>${languageText("输电塔结构", "Tower Structure", "輸電塔結構")}</span>
                  <span><i class="legend-line legend-conductor-wire"></i>${languageText("导线结构", "Conductors", "導線結構")}</span>
                  <span><i class="legend-line legend-ground-wire"></i>${languageText("地线结构", "Ground Wires", "地線結構")}</span>
                  <span><i class="legend-dot legend-load-tower"></i>${languageText("输电塔风荷载点", "Tower Wind Load Point", "輸電塔風荷載點")}</span>
                  <span><i class="legend-dot legend-load-conductor"></i>${languageText("导线风荷载点", "Conductor Wind Load Point", "導線風荷載點")}</span>
                  <span><i class="legend-dot legend-load-ground"></i>${languageText("地线风荷载点", "Ground-Wire Wind Load Point", "地線風荷載點")}</span>
                  <span><i class="legend-dot legend-load-insulator"></i>${languageText("绝缘子风荷载点", "Insulator Wind Load Point", "絕緣子風荷載點")}</span>
                </div>
              </div>
            </div>
          </section>
        </section>

        <section class="load-section" data-load-section="load-wind-source">
          <section class="panel">
            <div class="section-heading-row">
              <div>
                <h3>风场输入类型</h3>
                <p>CFD 风场用于读取已有风速文件；数值模拟风场使用本页参数生成随机风荷载。</p>
              </div>
              <div class="segmented-control" role="group" aria-label="风场输入类型">
                <button id="chooseCfdWind" class="wind-source-choice compact" type="button">CFD风场</button>
                <button id="chooseSimWind" class="wind-source-choice compact active" type="button">数值模拟风场</button>
              </div>
            </div>
            <input id="sourceType" type="hidden" value="stochastic_code">
            <div id="cfdWindPanel" class="sub-panel" style="display:none">
              <h4>CFD 风速文件</h4>
              <table class="param-table">
                <tbody>
                  <tr><th>风速文件</th><td><label class="file-picker-control"><span class="secondary compact file-picker-button">选择文件</span><span id="cfdWindFileName" class="file-picker-name">未选择文件</span><input id="cfdWindFile" class="visually-hidden-file-input" type="file" accept=".csv,.txt,.dat"></label></td><td>第一列为 time；后续按荷载点顺序每 3 列给出一个荷载点的 Ux/Uy/Uz，格式为 time,Ux1,Uy1,Uz1,Ux2,Uy2,Uz2,...,UxN,UyN,UzN，单位 m/s。</td></tr>
                  <tr><th>点位来源</th><td><select id="cfdPointSelect"></select></td><td id="cfdPointInfo">点位自动采用等效荷载点文件中的顺序，请先生成等效荷载点。</td></tr>
                  <tr><th>CFD 荷载计算模式</th><td><select id="cfdLoadMode"><option value="code_equivalent_instant_horizontal">塔身规范等效 + 瞬时水平风向</option><option value="code_equivalent_instant_3d">塔身规范等效 + 瞬时三维风向</option></select></td><td>该选择只作用于塔身规范等效荷载；导线和地线固定采用片段三维法向阻力模型，不再作为用户选项。</td></tr>
                </tbody>
              </table>
              <div id="cfdLoadPointPreview3d" class="wind-load-interactive-3d cfd-load-point-preview-3d" role="img" aria-label="三维交互式 CFD 等效荷载点来源示意图"></div>
              <div class="wind-load-legend preview-legend">
                <span><i class="legend-dot legend-load-tower"></i>${languageText("输电塔风荷载点", "Tower Wind Load Point", "輸電塔風荷載點")}</span>
                <span><i class="legend-dot legend-load-conductor"></i>${languageText("导线风荷载点", "Conductor Wind Load Point", "導線風荷載點")}</span>
                <span><i class="legend-dot legend-load-ground"></i>${languageText("地线风荷载点", "Ground-Wire Wind Load Point", "地線風荷載點")}</span>
                <span><i class="legend-dot legend-load-insulator"></i>${languageText("绝缘子风荷载点", "Insulator Wind Load Point", "絕緣子風荷載點")}</span>
              </div>
            </div>

            <div id="simWindPanel" class="sub-panel">
              <h4>数值模拟风场：地形高程与规范性修正</h4>
              <p>对应程序 cfg.terrain；用于计算 h(x,y)、z_rel、Topo_MU、Topo_Kq 和 Topo_KI。</p>
            </div>
          </section>
        </section>

        <section class="load-section" data-load-section="load-terrain">
          <section class="panel">
            <div class="section-heading-row">
              <div><h3>地形高程与规范性修正</h3><p>对应程序 cfg.terrain；用于计算 h(x,y)、z_rel、Topo_MU、Topo_Kq 和 Topo_KI。</p></div>
            </div>
            <div class="stacked-panels">
            <table class="param-table">
              <tbody>
                <tr><th>启用地形修正</th><td><label class="inline-choice"><input id="terrainEnabled" type="checkbox" checked> 启用</label></td><td>普通风可关闭；山区风建议启用。</td></tr>
                <tr><th>高程模型</th><td><select id="elevationModel"><option value="flat">平坦地形</option><option value="case_linear">沿塔线控制点插值</option><option value="analytic">参数化解析地形</option><option value="custom_table">用户高程散点表</option></select></td><td>地表高程来源；平坦地形通过关闭地形修正表达。</td></tr>
                <tr><th>解析形状</th><td><select id="terrainShape"><option value="bell3d">三维钟形山体</option><option value="gaussian3d">三维高斯山体</option><option value="cos2_3d">三维余弦平方山体</option><option value="ridge_bell2d">二维钟形山脊</option><option value="sinusoidal2d">二维正弦起伏地形</option><option value="escarpment">阶坎/陡坎地形</option></select></td><td>解析地形使用的理想山体形式。</td></tr>
                <tr><th>解析原点 x y</th><td><input id="terrainOrigin" value="410 8"></td><td>terrain.origin，两个数，用空格分隔。</td></tr>
                <tr><th>局部 x′ 轴角 β deg</th><td><input id="terrainRidgeAxisDeg" type="number" value="90" step="any"></td><td>terrain.ridge_axis_deg。</td></tr>
                <tr><th>最小离地高度 z_min m</th><td><input id="terrainZMin" type="number" value="1" step="any"></td><td>避免 z_rel 过小导致剖面奇异。</td></tr>
                <tr><th>塔脚基础平台</th><td><label class="inline-choice"><input id="terrainFoundationPadsEnabled" type="checkbox"> 启用</label></td><td>按塔底高程整平，仅在启用时影响离地高度与风荷载；原始地形高程保持独立。</td></tr>
                <tr><th>平台半宽/过渡宽度 m</th><td class="inline-inputs"><input id="terrainFoundationPadHalfWidth" type="number" value="6" min="0.01" step="any"><input id="terrainFoundationTransitionWidth" type="number" value="4" min="0" step="any"></td><td>平台半宽应大于最大塔脚半宽；外侧采用平滑过渡连接原地形。</td></tr>
                <tr><th>高程散点 x y h</th><td><textarea id="customElevationPoints" rows="5" spellcheck="false">${TERRAIN_DEFAULTS.customElevationPoints}</textarea></td><td>custom_table 模式使用；每行三个数，行间使用分号或换行分隔。</td></tr>
                <tr><th>高程散点插值方法</th><td><select id="customElevationMethod"><option value="linear">线性插值</option><option value="nearest">最近点插值</option><option value="natural">自然邻域插值</option></select></td><td>线性和最近点预览与计算一致；自然邻域预览采用平滑三角插值近似，正式计算仍采用 MATLAB 自然邻域插值；外部区域采用最近点外推。</td></tr>
              </tbody>
            </table>
            <table class="param-table">
              <tbody>
                <tr><th>地形几何参数</th><td class="inline-inputs"><input id="terrainH" type="number" value="" placeholder="H" step="any"><input id="terrainLu" type="number" value="" placeholder="Lu" step="any"><input id="terrainLd" type="number" value="" placeholder="Ld" step="any"><input id="terrainSlope" type="number" value="" placeholder="slope" step="any"></td><td>山体高度、上风坡距、背风影响距和迎风坡度；留空时程序自动估计。</td></tr>
                <tr><th>山顶/坡顶控制点 x y</th><td><input id="terrainCrest" value="" placeholder="NaN NaN"></td><td>terrain.crest；留空时程序自动取高程最大位置。</td></tr>
                <tr><th>解析长度 Lx/Ly m</th><td class="inline-inputs"><input id="terrainLx" type="number" value="" placeholder="Lx" step="any"><input id="terrainLy" type="number" value="" placeholder="Ly" step="any"></td><td>analytic 模型使用；留空时程序取默认或自动值。</td></tr>
              </tbody>
            </table>
            <table class="param-table">
              <tbody>
                <tr><th>规范系数模型</th><td><select id="terrainCodeModel"><option value="CN_GB50009">中国规范 GB 50009</option><option value="HK2019">香港风效应规范 2019</option><option value="EU_EN1991">欧洲规范 EN 1991-1-4</option><option value="ASCE7" hidden disabled>ASCE 7 地形因子</option><option value="AIJ" hidden disabled>AIJ 地形系数</option><option value="manual" hidden disabled>手动输入系数</option><option value="custom_table" hidden disabled>自定义系数散点表</option><option value="none">不采用规范修正</option></select></td><td>选择规范性地形修正模型；不采用修正时选择“不采用规范修正”。</td></tr>
                <tr><th>地形系数类型</th><td><select id="terrainFactorType"><option value="pressure_multiplier">风压系数修正</option><option value="mean_speed_multiplier">平均风速系数修正</option></select></td><td>仅用于手动或自定义表模式。风压模式以 Kq 为唯一输入并取 MU=sqrt(Kq)；风速模式以 MU 为唯一输入并取 Kq=MU²。</td></tr>
                <tr><th>GB 地形类型</th><td><select id="terrainType"><option value="peak">山峰/孤立山丘</option><option value="ridge">山脊</option><option value="hill">丘陵</option><option value="slope">斜坡</option><option value="escarpment">陡坎</option><option value="basin">盆地</option><option value="valley_pass">峡谷风口</option><option value="flat">平地（不放大）</option></select></td><td>CN_GB50009 下使用；basin 和 valley_pass 使用固定 Kq。</td></tr>
                <tr><th>GB 盆地/峡谷 Kq</th><td class="inline-inputs"><input id="basinKq" type="number" value="0.85" step="any"><input id="valleyPassKq" type="number" value="1.35" step="any"></td><td>分别用于 terrain_type=basin 和 valley_pass。</td></tr>
                <tr><th>位置因子 s_location</th><td><input id="terrainSLocation" type="number" value="" placeholder="NaN" step="any"></td><td>香港 St 位置因子；留空时按相对 crest 位置自动计算。</td></tr>
                <tr><th>HK 湍流强度 Iv(z)</th><td><input id="hkIvZ" type="number" value="0.16" step="any"></td><td>HK2019 St 公式使用。</td></tr>
                <tr><th>EN 位置因子 eu_s</th><td><input id="euS" type="number" value="" placeholder="NaN" step="any"></td><td>留空时按水平位置和高度自动衰减。</td></tr>
              </tbody>
            </table>
            <table class="param-table">
              <tbody>
                <tr><th>ASCE 暴露类别</th><td><select id="asceExposure"><option value="B">B</option><option value="C" selected>C</option><option value="D">D</option></select></td><td>ASCE7 地形因子默认参数选择。</td></tr>
                <tr><th>ASCE K1/gamma/mu</th><td class="inline-inputs"><input id="asceK1" type="number" value="" placeholder="K1" step="any"><input id="asceGamma" type="number" value="" placeholder="gamma" step="any"><input id="asceMuUpwind" type="number" value="" placeholder="mu_up" step="any"><input id="asceMuDownwind" type="number" value="" placeholder="mu_down" step="any"></td><td>留空时按暴露类别和地形几何自动取值。</td></tr>
                <tr><th>AIJ C1/C2/C3/EI</th><td class="inline-inputs"><input id="aijC1" type="number" value="" placeholder="C1" step="any"><input id="aijC2" type="number" value="" placeholder="C2" step="any"><input id="aijC3" type="number" value="" placeholder="C3" step="any"><input id="aijEI" type="number" value="" placeholder="EI" step="any"></td><td>AIJ 平均风速地形系数与湍流强度接口。</td></tr>
                <tr><th>自定义系数散点 x y MU Kq KI</th><td><textarea id="customFactorPoints" rows="4" placeholder="0 0 1.10 1.21 1.00; 500 0 1.20 1.44 1.10"></textarea></td><td>custom_table 模式使用。每行 5 列；按系数类型只采用 MU 或 Kq 主列，另一列由平方关系推导，KI 直接修正湍流强度。</td></tr>
                <tr><th>自定义系数插值方法</th><td><select id="customFactorMethod"><option value="linear">线性插值</option><option value="nearest">最近点插值</option><option value="natural">自然邻域插值</option></select></td><td>custom_table 模式使用；超出凸包时自动采用最近点补值。</td></tr>
                <tr><th>手动 MU/Kq/KI</th><td class="inline-inputs"><input id="manualMU" type="number" value="1" step="any"><input id="manualKq" type="number" value="1" step="any"><input id="manualKI" type="number" value="1" step="any"></td><td>manual 模式按“地形系数类型”只启用 MU 或 Kq；不得同时相乘。KI 乘入湍流强度。</td></tr>
              </tbody>
            </table>
            <section class="terrain-tower-preview-panel" aria-label="实时地形与塔线体系三维图">
              <div class="section-heading-row compact-heading terrain-preview-heading">
                <div>
                  <h4>实时地形—塔线体系图</h4>
                  <p>直接复用当前塔线节点、单元、导地线与地形高程函数；修改地形或建模参数后自动重建。</p>
                </div>
                <div class="inline-actions">
                  <button id="terrainPreviewRefresh" class="secondary compact" type="button">立即更新</button>
                  <button id="terrainPreviewExportJpg" class="secondary compact" type="button">导出 JPG</button>
                </div>
              </div>
              <div class="terrain-preview-toolbar">
                <label>预览地表<select id="terrainPreviewSurfaceMode"><option value="raw">原始地形</option><option value="foundation">平台整平后地表</option></select></label>
                <label>显示比例<select id="terrainPreviewScaleMode"><option value="physical">物理比例 1:1</option><option value="enhanced">视觉增强</option></select></label>
                <label>显示方式<select id="terrainPreviewColorMode"><option value="contour">高程云图</option><option value="grid">单色网格</option><option value="solid">单色无网格</option></select></label>
                <label>地形透明度<select id="terrainPreviewOpacity"><option value="0.55">55%</option><option value="0.78" selected>78%</option><option value="1">100%</option></select></label>
                <label class="inline-choice"><input id="terrainPreviewWireframe" type="checkbox" checked> 地形线框</label>
                <span>拖动旋转；右键平移；滚轮连续缩放；双击复位。</span>
              </div>
              <div class="terrain-coordinate-query">
                <strong>地形坐标高程查询</strong>
                <label>x (m)<input id="terrainQueryX" type="number" value="0" step="any"></label>
                <label>y (m)<input id="terrainQueryY" type="number" value="0" step="any"></label>
                <button id="terrainQueryButton" class="secondary compact" type="button">查询 z</button>
                <label>原始地形 z (m)<input id="terrainQueryZ" type="text" value="" readonly></label>
                <label>整平后地表 z (m)<input id="terrainQuerySurfaceZ" type="text" value="" readonly></label>
                <span id="terrainQueryInfo" aria-live="polite">输入坐标后自动查询，并在三维图中标记查询点。</span>
              </div>
              <div id="terrainPreview2d"></div>
              <div id="terrainTowerPreview3d" class="terrain-tower-interactive-3d" role="img" aria-label="三维地形塔线体系实时示意图"></div>
              <div class="preview-legend terrain-preview-legend">
                <span><i class="legend-line legend-terrain-surface"></i>地形高程面</span>
                <span><i class="legend-line legend-tower-structure"></i>输电塔</span>
                <span><i class="legend-line legend-conductor-wire"></i>导线</span>
                <span><i class="legend-line legend-ground-wire"></i>地线</span>
                <span><i class="legend-line legend-terrain-query"></i>高程查询点</span>
              </div>
              <p id="terrainTowerPreviewStatus" class="terrain-preview-status">等待读取当前参数。</p>
            </section>
            <div id="terrainHelpPanel" class="terrain-help-panel"></div>
            </div>
          </section>
        </section>

        <section class="load-section" data-load-section="load-random">
          <section class="panel">
            <div class="section-heading-row">
              <div>
                <h3>随机风场参数</h3>
                <p>按工况类型切换参数界面。</p>
              </div>
              <div class="segmented-control" role="group" aria-label="随机风场工况类型">
                <button id="normalWindCase" class="wind-source-choice compact active" type="button" data-wind-case="normal_strong_wind">普通强风</button>
                <button id="typhoonWindCase" class="wind-source-choice compact" type="button" data-wind-case="typhoon">台风</button>
                <button id="typhoonFullProcessWindCase" class="wind-source-choice compact" type="button" data-wind-case="typhoon_full_process">台风全过程</button>
              </div>
            </div>
            <div class="stacked-panels">
              <div id="randomBaseWindPanel" class="sub-panel">
                <h4>当前工况基础参数</h4>
                <select id="windConfig" style="display:none"></select>
                <table class="param-table">
                  <tbody>
                    <tr data-basic-wind-row="theta"><th id="thetaDegLabel">风向 deg</th><td><input id="thetaDeg" type="number" value="30"></td><td id="thetaDegHelp">当前工况风向角。</td></tr>
                    <tr data-basic-wind-row="u_ref"><th>参考风速 m/s</th><td><input id="windURef" type="number" value="18"></td><td>普通强风参考高度处平均风速。</td></tr>
                    <tr data-basic-wind-row="mean_profile"><th>平均风剖面</th><td><select id="meanProfile"><option value="loglaw">loglaw</option><option value="powerlaw">powerlaw</option></select></td><td>普通强风平均风速剖面类型。</td></tr>
                    <tr data-basic-wind-row="z_ref"><th>参考高度 z_ref m</th><td><input id="zRef" type="number" value="10"></td><td>普通强风剖面使用；台风仅在对数律缩放时使用。</td></tr>
                    <tr data-basic-wind-row="z0"><th>粗糙度 z0 m</th><td><input id="z0" type="number" value="0.05" step="any"></td><td>普通强风对数律和 Kaimal 谱使用；台风仅在对数律缩放时使用。</td></tr>
                    <tr data-basic-wind-row="kappa"><th>von Karman 常数</th><td><input id="kappa" type="number" value="0.4" step="any"></td><td>普通强风对数律和 Kaimal 谱使用。</td></tr>
                    <tr data-basic-wind-row="alpha_power"><th>幂律指数 alpha</th><td><input id="alphaPower" type="number" value="0.16" step="any"></td><td>普通强风选择 powerlaw 剖面时使用。</td></tr>
                  </tbody>
                </table>
              </div>
              <input id="windCaseType" type="hidden" value="normal_strong_wind">
              <input id="coherenceCoord" type="hidden" value="global_wind">
              <input id="coherenceType" type="hidden" value="davenport">
              <input id="useZrel" type="checkbox" checked style="display:none">
              <input id="lambdaX" type="hidden" value="1">
              <input id="lambdaY" type="hidden" value="1">
              <input id="lambdaZ" type="hidden" value="1">
              <input id="spectrumU" type="hidden" value="kaimal">
              <input id="iuRef" type="hidden" value="0.16">
              <input id="iuAlpha" type="hidden" value="0.15">
              <input id="iwRatio" type="hidden" value="0.5">
              <input id="luRef" type="hidden" value="120">
              <input id="luAlpha" type="hidden" value="0.2">
              <input id="lwRatio" type="hidden" value="0.25">
              <input id="typhoonGain" type="hidden" value="1">
              <input id="typhoonLuFactor" type="hidden" value="1">
              <input id="typhoonMaxNFreq" type="hidden" value="4096">
              <input id="typhoonZMin" type="hidden" value="1">
              <input id="hollandMaxNFreq" type="hidden" value="4096">
              <input id="hollandZMin" type="hidden" value="1">
              <input id="hollandTrackOutputDt" type="hidden" value="60">

              <div id="normalStrongWindPanel" class="wind-case-panel" data-wind-case-panel="normal_strong_wind">
                <h4>普通强风参数</h4>
                <table class="param-table"><tbody>
                  <tr><th>风时程总时长 s</th><td><input id="tsim" type="number" value="300"></td><td>生成脉动风速时程的总长度。</td></tr>
                  <tr><th>时间步长 s</th><td><input id="dt" type="number" value="0.05" step="any"></td><td>风速和风荷载时程的离散时间间隔。</td></tr>
                  <tr><th>截断频率 Hz</th><td><input id="fmax" type="number" value="10" step="any"></td><td>谱表示法最高频率。</td></tr>
                  <tr><th>随机种子</th><td><input id="seed" type="number" value="2025"></td><td>控制普通强风随机相位，可复现同一风速时程。</td></tr>
                  <tr><th>相干衰减系数 C</th><td><input id="cohAlpha" type="number" value="16" step="any"></td><td>Davenport 相干函数衰减参数。</td></tr>
                </tbody></table>
              </div>

              <div id="typhoonWindPanel" class="wind-case-panel" data-wind-case-panel="typhoon" style="display:none">
                <h4>台风参数</h4>
                <table class="param-table"><tbody>
                  <tr><th>用于 INP 的台风阶段</th><td><select id="typhoonStage"><option value="FOVS">FOVS</option><option value="FEWS">FEWS</option><option value="TES" selected>TES</option><option value="BEWS">BEWS</option><option value="BOVS">BOVS</option></select></td><td>multistage_typhoon.m 每次按选定阶段生成风速、风荷载和对应 INP。</td></tr>
                  <tr><th>单阶段时长 s</th><td><input id="typhoonTsimStage" type="number" value="600" step="any"></td><td>每一阶段平稳台风脉动风速时程长度。</td></tr>
                  <tr><th>时间步长 s</th><td><input id="typhoonDt" type="number" value="0.05" step="any"></td><td>风速和风荷载时程离散间隔。</td></tr>
                  <tr><th>截断频率 Hz</th><td><input id="typhoonFmax" type="number" value="5" step="any"></td><td>谱表示法最高频率。</td></tr>
                  <tr><th>随机种子</th><td><input id="typhoonSeed" type="number" value="2025"></td><td>控制三分量随机相位，可复现同一阶段风场。</td></tr>
                  <tr><th>均值剖面模式</th><td><select id="typhoonProfileModel"><option value="constant_stage" selected>阶段均值常数</option><option value="loglaw_scaled">对数律缩放</option></select></td><td>constant_stage 直接使用阶段平均风速；loglaw_scaled 按高度修正。</td></tr>
                </tbody></table>
                <table class="param-table"><tbody>
                  <tr><th>湍流强度来源</th><td><select id="typhoonIuSource"><option value="wang" selected>阶段默认表</option><option value="qin_table">阶段修正表</option></select></td><td>顺风向湍流强度 Iu 的来源。</td></tr>
                  <tr><th>横风/顺风湍流强度比</th><td><input id="typhoonIvRatio" type="number" value="0.75" step="any"></td><td>Iv/Iu。</td></tr>
                  <tr><th>竖向/顺风湍流强度比</th><td><input id="typhoonIwRatio" type="number" value="0.50" step="any"></td><td>Iw/Iu。</td></tr>
                  <tr><th>横向相干衰减 Cy</th><td><input id="typhoonCy" type="number" value="7" step="any"></td><td>阶段指数相干函数横向衰减系数。</td></tr>
                  <tr><th>竖向相干衰减 Cz</th><td><input id="typhoonCz" type="number" value="10" step="any"></td><td>阶段指数相干函数竖向衰减系数。</td></tr>
                </tbody></table>
              </div>

              <div id="typhoonFullProcessWindPanel" class="wind-case-panel" data-wind-case-panel="typhoon_full_process" style="display:none">
                <h4>台风全过程参数</h4>
                <table class="param-table"><tbody>
                  <tr><th>总时长 h</th><td><input id="hollandTotalHours" type="number" value="12" step="any"></td><td>holland_track.m 的全过程模拟时长。</td></tr>
                  <tr><th>时间步长 s</th><td><input id="hollandDt" type="number" value="0.05" step="any"></td><td>风速和风荷载时程离散间隔。</td></tr>
                  <tr><th>统计窗口 s</th><td><input id="hollandWindowSec" type="number" value="600" step="any"></td><td>慢变平均风速和湍流参数更新窗口。</td></tr>
                  <tr><th>窗口渐变时间 s</th><td><input id="hollandRampSec" type="number" value="60" step="any"></td><td>相邻准平稳窗口余弦拼接时间。</td></tr>
                  <tr><th>截断频率 Hz</th><td><input id="hollandFmax" type="number" value="5" step="any"></td><td>谱表示法最高频率。</td></tr>
                  <tr><th>随机种子</th><td><input id="hollandSeed" type="number" value="2025"></td><td>控制各窗口三分量随机相位，可复现全过程风场。</td></tr>
                </tbody></table>
                <table class="param-table"><tbody>
                  <tr><th>路径模式</th><td><select id="hollandTrackMode"><option value="straight" selected>直线路径</option><option value="csv">CSV 路径</option></select></td><td>直线路径使用界面参数；CSV 路径从文件读取中心位置、气压、移速和纬度时程。</td></tr>
                  <tr data-holland-track-row="csv"><th>CSV 路径文件</th><td><input id="hollandTrackCsv" value="" placeholder="I:\\path\\track.csv"></td><td>至少包含 time_s、center_x_m、center_y_m；可选 pc_hpa、vfmax_kmh、lat_deg。</td></tr>
                  <tr data-holland-track-row="straight"><th>初始中心 x y m</th><td><input id="hollandCenter0XY" value="-200000 -80000"></td><td>直线路径台风中心初始平面坐标。</td></tr>
                  <tr data-holland-track-row="straight"><th>路径方向 deg</th><td><input id="hollandTrackDirectionDeg" type="number" value="0" step="any"></td><td>直线路径中心移动方向角。</td></tr>
                  <tr><th>移速 km/h</th><td><input id="hollandForwardSpeedKmh" type="number" value="24" step="any"></td><td>直线路径使用；CSV 缺少 vfmax_kmh 列时作为缺省值。</td></tr>
                  <tr><th>中心气压 hPa</th><td><input id="hollandPcHpa" type="number" value="940" step="any"></td><td>直线路径使用；CSV 缺少 pc_hpa 列时作为缺省值。</td></tr>
                  <tr><th>环境气压 hPa</th><td><input id="hollandPnHpa" type="number" value="1010" step="any"></td><td>外围环境气压。</td></tr>
                  <tr><th>纬度 deg</th><td><input id="hollandLatitudeDeg" type="number" value="22" step="any"></td><td>直线路径使用；CSV 缺少 lat_deg 列时作为缺省值。</td></tr>
                  <tr><th>地表折减系数</th><td><input id="hollandSurfaceFactor" type="number" value="0.8" step="any"></td><td>梯度风到 10 m 风速的折减。</td></tr>
                  <tr><th>叠加平移风</th><td><label class="inline-choice"><input id="hollandIncludeForwardSpeed" type="checkbox" checked> 启用</label></td><td>将台风平移速度投影叠加到近地风。</td></tr>
                </tbody></table>
                <table class="param-table"><tbody>
                  <tr><th>均值剖面模式</th><td><select id="hollandProfileModel"><option value="loglaw_scaled" selected>对数律缩放</option><option value="constant_stage">10 m 常值</option></select></td><td>全过程平均风沿高度变化方式。</td></tr>
                  <tr><th>横风/顺风湍流强度比</th><td><input id="hollandIvRatio" type="number" value="0.75" step="any"></td><td>Iv/Iu。</td></tr>
                  <tr><th>竖向/顺风湍流强度比</th><td><input id="hollandIwRatio" type="number" value="0.50" step="any"></td><td>Iw/Iu。</td></tr>
                  <tr><th>横向相干衰减 Cy</th><td><input id="hollandCy" type="number" value="7" step="any"></td><td>区域窗口内指数相干函数横向衰减系数。</td></tr>
                  <tr><th>竖向相干衰减 Cz</th><td><input id="hollandCz" type="number" value="10" step="any"></td><td>区域窗口内指数相干函数竖向衰减系数。</td></tr>
                </tbody></table>
              </div>

              <div class="actions"><button id="recalculateWindField" type="button" data-action="load-wind-velocity">生成风速时程</button><button id="previewWindDiagnostics" class="secondary" type="button">随机风场示意图</button><select id="windDiagnosticPoint" class="compact-select"></select></div>
              <p class="muted">仅生成风速时程（m/s）；风荷载在下一页面由该风速结果换算。</p>
              <p id="windDiagnosticInfo" class="muted">生成风速时程后，可查看该结果的功率谱对比。</p>
              <div id="windDiagnosticToolbar" class="chart-toolbar wind-diagnostic-toolbar" style="display:none"><div class="wind-diagnostic-export-actions"><button id="exportWindSpectrumPng" class="secondary compact" type="button">导出风谱 PNG</button><span id="windDiagnosticExportStatus" class="muted"></span><button id="closeWindDiagnostics" class="secondary compact" type="button">关闭视图</button></div></div>
              <div id="windDiagnosticPanel" class="diagnostic-grid" style="display:none">
                <div class="chart-panel full wind-psd-chart-panel"><canvas id="windSpectrumCanvas" width="1200" height="632"></canvas></div>
                <div class="chart-panel full"><canvas id="windTimeCanvas" width="980" height="360"></canvas></div>
              </div>
            </div>
          </section>
        </section>

        <section class="load-section" data-load-section="load-actions">
          <section class="panel">
            <h3>生成风荷载</h3>
            <div class="stacked-panels">
              <table class="param-table"><tbody>
                <tr id="loadFormulaRow"><th>风荷载施加公式</th><td><select id="loadFormula"><option value="full_quadratic">总风荷载</option></select></td><td>随机风谱分支固定写入总风荷载。</td></tr>
                <tr id="rhoAirRow"><th>空气密度 kg/m3</th><td><input id="rhoAir" type="number" value="1.226" step="any"></td><td>算例默认参数。</td></tr>
                <tr id="gustFactorRow"><th>分类荷载修正系数</th><td class="inline-inputs"><input id="gustTower" type="number" value="1" step="any" placeholder="输电塔"><input id="gustConductor" type="number" value="1" step="any" placeholder="导线"><input id="gustGround" type="number" value="1" step="any" placeholder="地线"><input id="gustInsulator" type="number" value="1" step="any" placeholder="绝缘子"></td><td>分别作用于输电塔、导线、地线和绝缘子风荷载。</td></tr>
                <tr id="towerLoadModelRow"><th>塔身气动参数集</th><td><select id="towerLoadModel"><option value="code_equivalent_leeward">塔身规范等效参数集（研究面积近似）</option><option value="fragment_projection">构件面积与阻力系数研究近似</option></select></td><td>面积均为杆长乘截面宽度的研究近似，不是完整规范塔面投影。</td></tr>
                <tr><th>内部风力采样倍数</th><td><select id="oversampleFactor"><option value="2">2</option><option value="4" selected>4</option><option value="8">8</option></select></td><td>二次风力计算后抗混叠降采样；默认 4。</td></tr>
                <tr id="towerShapeCoeffRow"><th>塔身体型系数</th><td><input id="towerShapeCoeff" type="number" value="1.3" step="any"></td><td>规范等效模式中使用，默认 mu0=1.30。</td></tr>
                <tr id="towerLeewardPhiRow"><th>塔身挡风率 phi</th><td><input id="towerLeewardPhi" type="number" value="0.20" step="any"></td><td>用于背风面降低系数插值。</td></tr>
                <tr id="towerLeewardTableRow"><th>phi/eta 插值表</th><td class="inline-inputs"><input id="towerLeewardPhiTable" value="[0.10 0.20 0.30 0.40 0.50 0.60]"><input id="towerLeewardEtaTable" value="[1.00 0.85 0.66 0.50 0.33 0.15]"></td><td>规范等效模式中 mu = mu0 * (1 + eta)。</td></tr>
              </tbody></table>
              <div id="loadFormulaHelpPanel" class="terrain-help-panel"></div>
              <div id="loadBranchParameterHelp" class="terrain-help-panel"></div>
              <table class="param-table"><tbody>
                <tr id="towerAngleCdRow"><th>塔身角钢阻力系数</th><td><input id="towerAngleCd" type="number" value="1.6" step="any"></td><td>用于角钢塔身构件。</td></tr>
                <tr id="towerRoundCdRow"><th>塔身圆管阻力系数</th><td><input id="towerRoundCd" type="number" value="1" step="any"></td><td>用于圆管或圆钢构件。</td></tr>
                <tr id="towerDefaultCdRow"><th>塔身默认阻力系数</th><td><input id="towerDefaultCd" type="number" value="1.6" step="any"></td><td>无法识别截面类型时使用。</td></tr>
                <tr id="conductorCdRow"><th>导线阻力系数</th><td><input id="conductorCd" type="number" value="1" step="any"></td><td>用于一般导线。</td></tr>
                <tr id="smallDiameterCdRow"><th>小直径导线阻力系数</th><td><input id="smallDiameterCd" type="number" value="1.2" step="any"></td><td>导线直径小于阈值时使用。</td></tr>
                <tr id="groundCdRow"><th>地线阻力系数</th><td><input id="groundCd" type="number" value="1.2" step="any"></td><td>用于地线。</td></tr>
                <tr id="insulatorCdRow"><th>绝缘子阻力系数</th><td><input id="insulatorCd" type="number" value="1.2" step="any"></td><td>用于绝缘子串。</td></tr>
                <tr id="smallDiameterLimitRow"><th>小直径判定阈值 m</th><td><input id="smallDiameterLimit" type="number" value="0.015" step="any"></td><td>用于区分一般导线和小直径导线。</td></tr>
              </tbody></table>
            </div>
            <div class="actions"><button data-action="load-wind">生成风荷载时程</button></div>
          </section>
        </section>
      </div>
      <section class="load-category-panel earthquake-category-layout" data-load-category-panel="seismic" hidden>
        <div class="earthquake-module-panel">
          <iframe id="earthquakeModuleFrame" data-active-mode="response" title="地震激励模块" loading="lazy"></iframe>
        </div>
      </section>
  `;
  mergeTerrainIntoSimWindPanel();
}

function mergeTerrainIntoSimWindPanel() {
  const simPanel = $("simWindPanel");
  const terrainSection = document.querySelector('[data-load-section="load-terrain"]');
  if (!simPanel || !terrainSection) return;
  const terrainStack = terrainSection.querySelector(".stacked-panels");
  if (terrainStack) simPanel.appendChild(terrainStack);
  terrainSection.remove();
}

function renderFiniteElementAnalysisPageLayout() {
  const page = document.querySelector('[data-page="analysis"]');
  if (!page) return;
  page.innerHTML = `
    <div class="page-title">
      <div>
        <h2>分析 INP 生成</h2>
        <p>按分析类型生成独立 INP；风荷载与地震动时程均继承荷载模块的已生成结果。</p>
      </div>
      <button id="saveAnalysisConfig" class="secondary" type="button">保存分析设置</button>
    </div>
    <section class="panel analysis-case-panel">
      <h3>工况基本信息</h3>
      <table class="param-table"><tbody>
        <tr><th>分析类型</th><td><select id="analysisType"><option value="modal">模态分析</option><option value="wind_dynamic" selected>风振分析</option><option value="seismic_dynamic">地震分析</option></select></td><td>切换后仅显示当前分析所需参数。</td></tr>
        <tr><th>作业名</th><td><input id="jobName" value=""></td><td>留空时由后端按分析类型和源模型生成。</td></tr>
      </tbody></table>
    </section>

    <section class="panel" data-analysis-types="modal" hidden>
      <h3>模态分析参数</h3>
      <table class="param-table"><tbody>
        <tr><th>模态阶数</th><td><input id="numModes" type="number" value="20" min="1" step="1"></td><td>采用 Frequency / Lanczos 提取指定阶数。</td></tr>
        <tr><th>分析对象</th><td><select id="modalTarget">${analysisTowerTargetOptions()}</select></td><td>可生成整个塔线体系或指定塔位对应塔型的模态 INP。</td></tr>
      </tbody></table>
    </section>

    <section class="panel" data-analysis-types="wind_dynamic seismic_dynamic">
      <h3>阻尼参数</h3>
      <table class="param-table"><tbody>
        <tr><th>整体阻尼比</th><td><input id="xiGlobal" type="number" value="0.02" min="0" step="any"></td><td>整体统一阻尼模式使用。</td></tr>
      </tbody></table>
      <details id="advancedDamping"><summary>高级阻尼设置</summary>
      <table class="param-table"><tbody>
        <tr><th>阻尼设置方式</th><td><select id="dampingMode"><option value="overall">整体统一阻尼</option><option value="separate">塔线分开阻尼</option></select></td><td>可对整个塔线体系采用同一阻尼比，也可分别设置塔体与导地线阻尼。</td></tr>
        <tr><th>塔体阻尼比</th><td><input id="xiTower" type="number" value="0.02" min="0" step="any"></td><td>塔线分开阻尼模式使用；同时用于塔材和绝缘子材料。</td></tr>
        <tr><th>导地线阻尼比</th><td><input id="xiLine" type="number" value="0.01" min="0" step="any"></td><td>塔线分开阻尼模式使用；同时用于导线和地线材料。</td></tr>
        <tr><th>Rayleigh 标定频率</th><td class="inline-inputs analysis-two-inputs"><input id="dampingF1" type="number" value="0.2" min="0" step="any" placeholder="f1 / Hz"><input id="dampingF2" type="number" value="2.0" min="0" step="any" placeholder="f2 / Hz"></td><td>由阻尼比与两个参考频率自动计算 α、β。</td></tr>
      </tbody></table>
      <p class="muted">参考频率须依据分析频段设置，预设值并非当前模型计算结果；塔体组包含绝缘子。</p>
      </details>
    </section>

    <section class="panel" data-analysis-types="wind_dynamic seismic_dynamic">
      <h3>动力分析参数</h3>
      <table class="param-table"><tbody>
        <tr><th>总时长</th><td><input id="analysisDuration" type="number" value="300" step="any"></td><td>动力时程分析总时长。</td></tr>
        <tr><th>时间步</th><td class="inline-inputs"><input id="initialTimeStep" type="number" value="0.01" step="any" placeholder="初始"><input id="minTimeStep" type="number" value="1e-6" step="any" placeholder="最小"><input id="maxTimeStep" type="number" value="0.05" step="any" placeholder="最大"></td><td>满足最小时间步 ≤ 初始时间步 ≤ 最大时间步。</td></tr>
        <tr data-analysis-types="wind_dynamic"><th>风振初始平衡</th><td>初始风荷载平衡后开展时程分析<input id="windInitialization" type="hidden" value="auto_equilibrium"><input id="meanRampDuration" type="hidden" value="1"></td><td>自动建立重力与起始风荷载平衡；全过程台风采用初始局部窗口。</td></tr>
        <tr data-analysis-types="wind_dynamic"><th>动力统计起始时间 s</th><td><input id="discardInitialTime" type="number" value="0" min="0" step="any"></td><td>仅排除峰值及 RMS 统计的启动段，完整动力时程仍保留。</td></tr>
        <tr><th>场输出间隔</th><td><input id="outputIntervalField" type="number" value="10" step="1" min="1"></td><td>按增量频率写入场输出。</td></tr>
        <tr><th>历史输出间隔</th><td><input id="outputIntervalHistory" type="number" value="1" step="1" min="1"></td><td>按增量频率写入历史输出。</td></tr>
      </tbody></table>
    </section>

    <section class="panel" data-analysis-types="seismic_dynamic" hidden>
      <h3>${languageText("塔材材料非线性", "Tower steel material nonlinearity", "塔材材料非線性")}</h3>
      <table class="param-table"><tbody>
        <tr><th>${languageText("塔材本构模型", "Tower steel constitutive model", "塔材本構模型")}</th><td><select id="materialNonlinearityModel"><option value="elastic">${languageText("线弹性", "Linear elastic", "線彈性")}</option><option value="bilinear_kinematic">${languageText("双线性随动硬化", "Bilinear kinematic hardening", "雙線性隨動硬化")}</option></select></td><td>${languageText("仅用于地震直接积分时程；按截面厚度自动选择Q235/Q345/Q420屈服强度。", "Available only for direct-integration seismic histories; Q235/Q345/Q420 yield stress is selected automatically from section thickness.", "僅用於地震直接積分時程；按截面厚度自動選擇Q235/Q345/Q420屈服強度。")}</td></tr>
      </tbody></table>
      <div id="materialNonlinearityHelp" class="terrain-help-panel"></div>
      <div class="table-scroll"><table class="data-table"><thead><tr><th>${languageText("钢材", "Steel", "鋼材")}</th><th>${languageText("≤16 mm屈服强度", "Yield stress ≤16 mm", "≤16 mm屈服強度")}</th><th>${languageText("16–40 mm屈服强度", "Yield stress 16–40 mm", "16–40 mm屈服強度")}</th><th>${languageText("切线刚度比", "Tangent ratio", "切線剛度比")}</th><th>${languageText("参考塑性应变", "Reference plastic strain", "參考塑性應變")}</th><th>${languageText("参数来源", "Parameter source", "參數來源")}</th></tr></thead><tbody id="materialNonlinearitySummary"></tbody></table></div>
    </section>

    <section class="panel seismic-assignment-panel" data-analysis-types="seismic_dynamic" hidden>
      <div class="analysis-panel-heading">
        <div>
          <h3>逐塔地震动加载</h3>
          <p id="seismicRecordStatus">正在读取荷载模块的地震动结果。</p>
        </div>
        <div><label>${languageText("加载模式", "Loading mode", "載入模式")} <select id="seismicDirectionMode"><option value="1">${languageText("单向", "One component", "單向")}</option><option value="2">${languageText("双向", "Two components", "雙向")}</option><option value="3">${languageText("三向", "Three components", "三向")}</option></select></label><label>${languageText("坐标系", "Coordinate system", "座標系")} <select id="seismicCoordinateSystem"><option value="global">${languageText("全局", "Global", "全域")}</option><option value="tower_local">${languageText("塔局部", "Tower local", "塔局部")}</option><option value="seismic_principal">${languageText("地震主轴", "Seismic principal axes", "地震主軸")}</option></select></label><label>${languageText("主轴方位角 °", "Principal-axis azimuth °", "主軸方位角 °")} <input id="seismicPrincipalAzimuth" type="number" value="0" step="any"></label><button id="refreshSeismicRecords" class="secondary compact" type="button">刷新地震动</button></div>
      </div>
      <div class="table-scroll">
        <table class="data-table seismic-assignment-table">
          <thead><tr><th>塔位</th><th>地震动时程文件</th><th>场点列</th><th>加载方向</th><th>比例系数</th></tr></thead>
          <tbody id="seismicAssignmentBody"></tbody>
        </table>
      </div>
      <p class="analysis-note">加速度时程采用荷载模块输出的 SI 单位 m/s²，分别施加到各塔的 SET_BASE_&lt;塔名&gt; 节点集。</p>
    </section>

    <section class="panel analysis-generate-panel">
      <div class="analysis-generate-row">
        <div>
          <h3>生成分析 INP</h3>
          <p>仅生成输入文件，不自动提交求解；生成后可下载并转移到计算机上求解。</p>
        </div>
        <button id="generateAnalysisInp" data-action="generate-analysis-inp">生成风振分析 INP</button>
      </div>
    </section>
  `;

  const panel = document.createElement("section");
  panel.className = "panel";
  panel.innerHTML = `
    <h3>提交 Abaqus 作业</h3>
    <table class="param-table"><tbody>
      <tr><th>执行方式</th><td><label class="inline-choice"><input id="skipRun" type="checkbox"> 仅生成 INP</label></td><td>便携版不执行 Abaqus 求解；选中后仅保留输入文件生成流程。</td></tr>
      <tr><th>项目 INP</th><td><select id="analysisInpSelect"></select></td><td>选择模态、风振、地震分析生成的任一 INP。</td></tr>
      <tr><th>上传 INP</th><td><input id="analysisInpUpload" type="file" accept=".inp"><input id="uploadInpFile" type="file" accept=".inp" style="display:none"></td><td>可替代项目 INP，提交前保存到 analysis/uploaded_inp。</td></tr>
      <tr><th>作业名</th><td><input id="analysisRunJobName" value=""><input id="runInpJobName" value="" style="display:none"><input id="uploadInpJobName" value="" style="display:none"></td><td>留空时使用 INP 文件名。</td></tr>
    </tbody></table>
    <div class="actions"><button data-action="submit-existing-inp">提交 Abaqus 计算</button></div>
  `;
  panel.hidden = true;
  page.appendChild(panel);

  if ($("dampingMode")) $("dampingMode").onchange = updateDampingModeState;
  $("analysisType").onchange = () => {
    const type = $("analysisType").value;
    if (type === "seismic_dynamic" && Number($("analysisDuration")?.value || 0) === 300) {
      $("analysisDuration").value = "30";
      $("maxTimeStep").value = "0.02";
      $("outputIntervalField").value = "1";
    } else if (type === "wind_dynamic" && Number($("analysisDuration")?.value || 0) === 30) {
      $("analysisDuration").value = "300";
      $("maxTimeStep").value = "0.05";
      $("outputIntervalField").value = "10";
    }
    updateAnalysisTypeState();
  };
  const loadingPanel = page.querySelector(".seismic-assignment-panel");
  loadingPanel.insertAdjacentHTML("beforebegin", `<section class="panel" data-analysis-types="seismic_dynamic" hidden><h3>${languageText("地震加载设置（只读）", "Seismic loading settings (read-only)", "地震載入設定（唯讀）")}</h3><div id="savedSeismicLoadingSummary"></div><p>${languageText("仅读取荷载模块已保存设置；此处不修改分量、坐标系或逐塔分配。", "Reads saved Loads settings only; components, coordinates and tower assignments are not edited here.", "僅讀取荷載模組已儲存設定；此處不修改分量、座標系或逐塔分配。")}</p></section>`);
  loadingPanel.removeAttribute("data-analysis-types");
  loadingPanel.hidden = $("earthquakeModuleFrame")?.dataset.activeMode !== "imported";
  loadingPanel.querySelector("h3").textContent = languageText("真实记录逐塔分配", "Tower assignments for real records", "真實記錄逐塔分配");
  document.querySelector('[data-load-category-panel="seismic"]').appendChild(loadingPanel);
  loadingPanel.querySelector(".analysis-panel-heading > div:last-child").insertAdjacentHTML("beforeend", `<button id="saveSeismicLoading" type="button">${languageText("保存地震加载设置", "Save seismic loading settings", "儲存地震載入設定")}</button>`);
  const componentSelect = $("seismicDirectionMode");
  componentSelect.options[0].textContent = "X";
  componentSelect.options[1].textContent = "X / Y";
  componentSelect.options[2].textContent = "X / Y / Z";
  ["Y", "Z", "XZ", "YZ"].forEach(value => componentSelect.add(new Option(value.split("").join(" / "), value)));
  $("refreshSeismicRecords").onclick = () => loadEarthquakeAnalysisRecords();
  componentSelect.onchange = () => { renderSeismicAssignmentRows(); dispatchSeismicContext(); };
  $("saveSeismicLoading").onclick = saveSeismicLoadingSettings;
  renderSavedSeismicLoadingSummary();
  $("materialNonlinearityModel").onchange = updateMaterialNonlinearityState;
  const updateSeismicCoordinateSystem = () => {
    $("seismicPrincipalAzimuth").disabled = $("seismicCoordinateSystem").value !== "seismic_principal";
  };
  $("seismicCoordinateSystem").onchange = updateSeismicCoordinateSystem;
  updateSeismicCoordinateSystem();
  updateDampingModeState();
  updateAnalysisTypeState();
  updateMaterialNonlinearityState();
  loadEarthquakeAnalysisRecords();
  translateElement(page);
  refreshAnalysisInpOptions();
}

function renderPostprocessPageLayout() {
  const pageName = "post" + "process";
  const text = (zh, en, hk) => languageText(zh, en, hk);
  const nav = document.querySelector(".module-nav");
  if (nav && !document.querySelector(`[data-page-target="${pageName}"]`)) {
    const btn = document.createElement("button");
    btn.dataset.pageTarget = pageName;
    btn.textContent = translateText("后处理");
    nav.insertBefore(btn, document.querySelector('[data-page-target="files"]'));
  }
  const navButton = document.querySelector(`[data-page-target="${pageName}"]`);
  if (navButton) navButton.textContent = translateText("后处理");
  let page = document.querySelector(`[data-page="${pageName}"]`);
  if (!page) {
    page = document.createElement("section");
    page.className = "page";
    page.dataset.page = pageName;
    const filesPage = document.querySelector('[data-page="files"]');
    filesPage?.parentNode?.insertBefore(page, filesPage);
  }
  page.innerHTML = `
    <div class="page-title">
      <div>
        <h2>${text("后处理输出", "Postprocessing output", "後處理輸出")}</h2>
        <p>${text("从 Abaqus ODB 提取整塔、塔身构件、导线和地线响应，并定位各类控制位置。", "Extract tower, member, conductor, and groundwire responses from an Abaqus ODB and locate governing points.", "從 Abaqus ODB 提取整塔、塔身構件、導線和地線響應，並定位各類控制位置。")}</p>
      </div>
      <button id="refreshPostprocessSummary" class="secondary" type="button">${text("刷新结果", "Refresh results", "刷新結果")}</button>
    </div>
    <section class="panel">
      <h3>${text("后处理设置", "Postprocessing settings", "後處理設定")}</h3>
      <table class="param-table"><tbody>
        <tr><th>${text("工况类型", "Case type", "工況類型")}</th><td><select id="postHazardType"><option value="auto">${text("自动识别", "Auto detect", "自動識別")}</option><option value="seismic_dynamic">${text("地震响应", "Seismic response", "地震響應")}</option><option value="wind_dynamic">${text("风振响应", "Wind response", "風振響應")}</option><option value="structural_response">${text("其他结构响应", "Other structural response", "其他結構響應")}</option></select></td><td>${text("自动识别时根据作业名和 ODB 路径判断。", "Auto detection uses the job name and ODB path.", "自動識別時根據作業名和 ODB 路徑判斷。")}</td></tr>
        <tr><th>${text("作业名", "Job name", "作業名")}</th><td><select id="postJobName"></select></td><td>${text("来源于分析模块提交的 Abaqus 作业。", "Abaqus job submitted by the analysis module.", "來源於分析模組提交的 Abaqus 作業。")}</td></tr>
        <tr><th>${text("ODB 路径", "ODB path", "ODB 路徑")}</th><td><select id="postOdbSelect"></select><input id="postOdbPath" value="" style="display:none"><input id="postprocessOdbPath" value="" style="display:none"></td><td>${text("选择已完成求解并包含响应帧的 ODB。", "Select a completed ODB containing response frames.", "選擇已完成求解並包含響應幀的 ODB。")}</td></tr>
      </tbody></table>
      <div class="actions"><button data-action="postprocess-run">${text("提取结构响应", "Extract structural responses", "提取結構響應")}</button><button class="secondary" data-action="postprocess-summary">${text("刷新汇总", "Refresh summary", "刷新匯總")}</button><button class="secondary" data-action="postprocess-theory">${text("后处理理论框架", "Postprocessing theory", "後處理理論框架")}</button><button class="secondary" data-csv-find="tower_response_summary.csv">${text("整塔响应文件", "Tower response file", "整塔響應檔案")}</button><button class="secondary" data-csv-find="member_response_summary.csv">${text("构件响应文件", "Member response file", "構件響應檔案")}</button><button class="secondary" data-csv-find="conductor_response_summary.csv">${text("导线响应文件", "Conductor response file", "導線響應檔案")}</button><button class="secondary" data-csv-find="groundwire_response_summary.csv">${text("地线响应文件", "Groundwire response file", "地線響應檔案")}</button><button class="secondary" data-csv-find="critical_locations.csv">${text("关键位置文件", "Critical-location file", "關鍵位置檔案")}</button></div>
      <div id="postprocessSummary" class="postprocess-status"></div>
    </section>
    <section class="panel"><h3>${text("关键响应汇总", "Key-response summary", "關鍵響應匯總")}</h3><div id="postprocessKeySummary" class="postprocess-key-grid"></div></section>
    <section class="panel"><h3>${text("整塔响应排序", "Tower response ranking", "整塔響應排序")}</h3><div id="towerRankingPreview" class="csv"></div></section>
    <section class="panel"><h3>${text("塔身构件响应", "Tower member response", "塔身構件響應")}</h3><div id="memberResponsePreview" class="csv"></div></section>
    <section class="panel"><h3>${text("导线响应", "Conductor response", "導線響應")}</h3><div id="conductorResponsePreview" class="csv"></div></section>
    <section class="panel"><h3>${text("地线响应", "Groundwire response", "地線響應")}</h3><div id="groundwireResponsePreview" class="csv"></div></section>
    <section class="panel"><h3>${text("关键位置前 10 项", "Top 10 critical locations", "關鍵位置前 10 項")}</h3><div id="criticalLocationsPreview" class="csv"></div></section>
    <section class="panel"><h3>${text("响应文件预览", "Response-file preview", "響應檔案預覽")}</h3><div id="csvPreview" class="csv"></div></section>
  `;
  refreshPostprocessOptions();
}

function bindStaticHandlers() {
  if (document.body.dataset.tlsDelegatedHandlers === "1") return;
  document.body.dataset.tlsDelegatedHandlers = "1";
  document.addEventListener("click", (event) => {
    const target = event.target?.closest?.("button, a");
    if (!target) return;
    if (typeof target.onclick === "function") return;
    if (target.dataset.pageTarget) {
      event.preventDefault();
      showPage(target.dataset.pageTarget);
      return;
    }
    if (target.dataset.modelTarget) {
      event.preventDefault();
      showModelSection(target.dataset.modelTarget);
      return;
    }
    if (target.dataset.loadTarget) {
      event.preventDefault();
      showLoadSection(target.dataset.loadTarget);
      return;
    }
    if (target.dataset.loadPreset) {
      event.preventDefault();
      applyLoadPreset(target.dataset.loadPreset);
      return;
    }
    if (target.dataset.action) {
      event.preventDefault();
      handleAction(target.dataset.action);
      return;
    }
    if (target.dataset.csvFind) {
      event.preventDefault();
      previewCsv(target.dataset.csvFind);
      return;
    }
    if (target.dataset.deleteProjectId) {
      event.preventDefault();
      deleteProject(target.dataset.deleteProjectId, target.dataset.projectName || "");
      return;
    }
    if (target.dataset.deleteTaskId) {
      event.preventDefault();
      deleteTask(target.dataset.deleteTaskId);
      return;
    }
    switch (target.id) {
      case "chooseCfdWind":
        event.preventDefault();
        setWindSourceType("cfd_velocity");
        break;
      case "chooseSimWind":
        event.preventDefault();
        setWindSourceType("stochastic_code");
        break;
      case "addTowerWindLevelRow":
        event.preventDefault();
        addTowerWindLevelRow();
        break;
      case "previewWindDiagnostics":
        event.preventDefault();
        previewWindDiagnostics();
        break;
      case "closeWindDiagnostics":
        event.preventDefault();
        closeWindDiagnostics();
        break;
      case "saveLoadPage":
        event.preventDefault();
        saveLoadDraft();
        break;
      case "saveAnalysisConfig":
        event.preventDefault();
        saveAnalysisConfigOnly();
        break;
      case "refreshPostprocessSummary":
        event.preventDefault();
        refreshPostprocessSummary();
        break;
      case "previewWindLoad":
        event.preventDefault();
        previewWindLoadPoints();
        break;
      case "exportForcePointsCsv":
        event.preventDefault();
        exportForcePointsCsv();
        break;
      case "closeWindLoadPreview":
        event.preventDefault();
        closeWindLoadPreview();
        break;
      case "createProject":
        event.preventDefault();
        createProject();
        break;
      case "saveModelPage":
        event.preventDefault();
        saveModelDraft();
        break;
      case "previewModelGeometry":
        event.preventDefault();
        previewModelGeometry();
        break;
      case "previewSingleTowerGeometry":
        event.preventDefault();
        previewModelGeometry();
        break;
      case "closeModelLinePreview":
        event.preventDefault();
        closeModelLinePreview();
        break;
      case "previewNewTower":
        event.preventDefault();
        previewNewTower();
        break;
      case "saveNewTower":
        event.preventDefault();
        saveNewTowerType();
        break;
      case "closeTowerPreview":
        event.preventDefault();
        closeTowerInlinePreview();
        break;
      case "saveLibrary":
      case "saveLibraryTop":
        event.preventDefault();
        saveLibrary();
        break;
      case "resetLibrary":
        event.preventDefault();
        resetLibrary();
        break;
      case "closeSchematic":
        event.preventDefault();
        closeSchematic();
        break;
      case "refresh":
        event.preventDefault();
        refreshAllData();
        break;
    }
  });
  document.addEventListener("change", (event) => {
    const target = event.target;
    if (!target) return;
    if (typeof target.onchange === "function") return;
    if (target.id === "languageSelect") setLanguage(target.value);
    if (target.id === "themeSelect") setTheme(target.value);
    if (target.id === "cfdWindFile") handleCfdWindFile(event);
    if (target.id === "windDiagnosticPoint") previewWindDiagnostics();
    if (["terrainEnabled", "elevationModel", "terrainShape", "terrainCodeModel"].includes(target.id)) updateTerrainControlState();
    if (["coherenceType", "spectrumU"].includes(target.id)) renderWindModelHelp();
    if (["meanProfile", "typhoonProfileModel", "hollandProfileModel"].includes(target.id)) updateBasicWindPanelState();
    if (target.id === "hollandTrackMode") updateHollandTrackModeState();
    if (target.id === "loadFormula") renderLoadFormulaHelp();
    if (target.name === "caseMode") {
      setModelDirty(true);
      updateModelModeState();
    }
  });
}

async function refreshAllData() {
  await loadLibrary();
  await loadTowerTypes();
  renderAllTables();
  setLibraryDirty(false);
  if (currentProject) await selectProject(currentProject);
  await loadProjects();
  updateSidebarDashboard();
}


function observeAppHeaderLayout() {
  const header = document.querySelector(".app-header");
  if (!header || typeof ResizeObserver === "undefined") return;
  const update = () => document.documentElement.style.setProperty("--header-height", `${header.offsetHeight}px`);
  new ResizeObserver(update).observe(header);
  update();
}

async function init() {
  observeAppHeaderLayout();
  applyTheme();
  renderLoadPageLayout();
  removeAutoDerivedModelPanels();
  ensureLogMonitorPanel();
  bindStaticHandlers();
  await loadDefaults();
  await loadLibrary();
  await loadTowerTypes();
  await loadModelDraft();
  renderFiniteElementAnalysisPageLayout();
  ensureModuleResultPanels();
  renderAllTables();
  bindParameterizedSectionHandlers();
  bindStaticHandlers();
  document.querySelectorAll("[data-add-row]").forEach((button) => {
    button.onclick = () => {
      appendEditableRow(button.dataset.addRow);
      if (["towerBodyRows", "towerWidthProfileRows", "towerDiaphragmRows", "towerHeadRows", "towerBracingRows"].includes(button.dataset.addRow)) refreshTowerDerivedRows(false);
      setModelDirty(true);
      updateModelModeState();
    };
  });
  document.querySelectorAll("[data-add-library-row]").forEach((button) => {
    button.onclick = () => {
      appendLibraryRow(button.dataset.addLibraryRow);
      setLibraryDirty(true);
    };
  });
  document.querySelectorAll("[data-library-example]").forEach((button) => {
    button.onclick = () => appendLibraryExample(button.dataset.libraryExample);
  });
  document.querySelectorAll("[data-page-target]").forEach((button) => {
    button.onclick = () => showPage(button.dataset.pageTarget);
  });
  document.querySelectorAll("[data-model-target]").forEach((button) => {
    button.onclick = () => showModelSection(button.dataset.modelTarget);
  });
  document.querySelectorAll("[data-load-target]").forEach((button) => {
    button.onclick = () => showLoadSection(button.dataset.loadTarget);
  });
  document.querySelectorAll("[data-load-category-target]").forEach((button) => {
    button.onclick = () => {
      showPage("loads");
      showLoadCategory(button.dataset.loadCategoryTarget);
    };
  });
  document.querySelectorAll("[data-seismic-mode-target]").forEach((button) => {
    button.onclick = () => {
      showPage("loads");
      showLoadCategory("seismic");
      showSeismicMode(button.dataset.seismicModeTarget);
    };
  });
  const earthquakeFrame = $("earthquakeModuleFrame");
  if (earthquakeFrame) {
    ["seismicCoordinateSystem", "seismicPrincipalAzimuth"].forEach(id => $(id)?.addEventListener("input", () => {
      dispatchSeismicContext();
      if (!currentProjectData?.input_state?.earthquake_config) return;
      const config = structuredClone(currentProjectData.input_state.earthquake_config);
      config.common = {...(config.common || {}), coordinate_system: $("seismicCoordinateSystem").value, principal_azimuth_deg: numberInputValue("seismicPrincipalAzimuth", 0)};
      if (pendingProjectSeismicConfig) pendingProjectSeismicConfig.config = config;
      void saveProjectModuleInput("earthquake", config).catch(error => alert(localizeRuntimeMessage(error.message)));
    }));
    earthquakeFrame.addEventListener("load", () => {
      const mode = earthquakeFrame.dataset.activeMode || "response";
      earthquakeFrame.contentWindow?.postMessage({type: "tls-seismic-mode", mode}, window.location.origin);
      earthquakeFrame.contentWindow?.postMessage({type: "tls-language", language: currentLanguage}, window.location.origin);
      earthquakeFrame.contentWindow?.postMessage({type: "tls-theme", theme: currentTheme}, window.location.origin);
      dispatchProjectSeismicConfig();
      dispatchSeismicResultRequest();
    });
    window.addEventListener("message", async (event) => {
      if (event.origin !== window.location.origin || event.source !== earthquakeFrame.contentWindow) return;
      if (event.data?.type === "tls-seismic-ready") {
        seismicFrameReady = true;
        dispatchProjectSeismicConfig();
        dispatchSeismicResultRequest();
        return;
      }
      if (event.data?.type === "tls-seismic-config-changed" && event.data.config && typeof event.data.config === "object") {
        if (event.data.projectId && event.data.projectId !== currentProject) { finishSeismicSpatialFlush(event.data.token); return; }
        const projectId = currentProject, config = event.data.config;
        if (!projectId) return;
        if (pendingProjectSeismicConfig?.projectId === projectId) pendingProjectSeismicConfig.config = config;
        const common = config.common || {};
        setSeismicDirections(common.component_directions || ["X", "Y", "Z"].slice(0, common.component_mode || 1));
        setProjectControlValue("seismicCoordinateSystem", common.coordinate_system, "global");
        setProjectControlValue("seismicPrincipalAzimuth", common.principal_azimuth_deg, 0);
        renderSeismicAssignmentRows();
        seismicSpatialSaveChain = seismicSpatialSaveChain.catch(() => {}).then(async () => {
          await api(`/api/projects/${encodeURIComponent(projectId)}/module-input`, {method:"POST", body:JSON.stringify({module:"earthquake", config})});
          const project = await api(`/api/projects/${encodeURIComponent(projectId)}`);
          if (currentProject !== projectId || pendingProjectSeismicConfig?.config !== config) return;
          currentProjectData = project;
          renderSavedSeismicLoadingSummary();
        });
        try { await seismicSpatialSaveChain; finishSeismicSpatialFlush(event.data.token); }
        catch (error) { finishSeismicSpatialFlush(event.data.token, error); if (!event.data.token) alert(localizeRuntimeMessage(error.message)); }
        return;
      }
      if (event.data?.type === "tls-seismic-settings-flushed") {
        finishSeismicSpatialFlush(event.data.token);
        return;
      }
      if (event.data?.type === "tls-seismic-result-loaded") {
        const request = pendingSeismicResultRequest;
        if (request && String(event.data.jobId || "") === String(request.jobId || "")) {
          pendingSeismicResultRequest = null;
          seismicResultDispatchAttempts = 0;
          window.clearTimeout(seismicResultDispatchTimer);
          seismicResultDispatchTimer = null;
        }
        return;
      }
      if (event.data?.type === "tls-seismic-height") {
        const height = Math.max(720, Math.min(30000, Number(event.data.height) || 1120));
        if (Math.abs(earthquakeFrame.getBoundingClientRect().height - height) > 2) earthquakeFrame.style.height = `${height}px`;
        return;
      }
      if (event.data?.type === "tls-seismic-job") {
        const job = event.data.job || event.data;
        const jobId = job.id || job.jobId;
        if (["queued", "running", "completed"].includes(job.status) && currentProject && jobId) {
          try {
            await registerSelectedProjectEarthquakeJob(jobId, job.projectId || currentProject);
          } catch (error) {
            alert(localizeRuntimeMessage(error.message));
          }
        } else {
          await loadEarthquakeAnalysisRecords();
        }
      }
    });
  }
  document.querySelectorAll("[data-load-preset]").forEach((button) => {
    button.onclick = () => applyLoadPreset(button.dataset.loadPreset);
  });
  document.querySelectorAll("[data-wind-case]").forEach((button) => {
    button.onclick = () => setRandomWindCaseType(button.dataset.windCase);
  });
  $("chooseCfdWind").onclick = () => setWindSourceType("cfd_velocity");
  $("chooseSimWind").onclick = () => setWindSourceType("stochastic_code");
  $("cfdWindFile").onchange = (event) => handleCfdWindFile(event).catch((error) => {
    cfdWindFileData = null;
    alert(localizeRuntimeMessage(error.message));
  });
  $("addTowerWindLevelRow").onclick = () => addTowerWindLevelRow();
  addTowerWindLevelRow({scope: "all", target: "", levels: ""});
  ["terrainEnabled", "elevationModel", "terrainShape", "terrainCodeModel", "terrainFactorType", "terrainFoundationPadsEnabled"].forEach((id) => {
    const node = $(id);
    if (node) node.onchange = updateTerrainControlState;
  });
  ["terrainEnabled", ...TERRAIN_CONTROL_IDS].forEach((id) => {
    const node = $(id);
    if (!node) return;
    node.addEventListener("input", () => {
      scheduleTerrainTowerPreview();
      scheduleTerrainElevationQuery();
    });
    node.addEventListener("change", () => {
      scheduleTerrainTowerPreview();
      scheduleTerrainElevationQuery();
    });
  });
  ["terrainPreviewScaleMode", "terrainPreviewColorMode", "terrainPreviewOpacity", "terrainPreviewWireframe", "terrainPreviewSurfaceMode"].forEach((id) => {
    const node = $(id);
    if (node) node.onchange = () => scheduleTerrainTowerPreview(0);
  });
  if ($("terrainPreviewRefresh")) $("terrainPreviewRefresh").onclick = () => scheduleTerrainTowerPreview(0);
  if ($("terrainPreviewExportJpg")) $("terrainPreviewExportJpg").onclick = () => exportTerrainTowerPreviewJpg().catch((error) => {
    terrainPreviewStatus(localizeRuntimeMessage(error.message), true);
  });
  ["terrainQueryX", "terrainQueryY"].forEach((id) => {
    const node = $(id);
    if (!node) return;
    node.addEventListener("input", () => scheduleTerrainElevationQuery());
    node.addEventListener("keydown", (event) => {
      if (event.key === "Enter") scheduleTerrainElevationQuery(0);
    });
  });
  if ($("terrainQueryButton")) $("terrainQueryButton").onclick = () => scheduleTerrainElevationQuery(0);
  window.TLSTerrain2D?.mount();
  window.TLSTerrainWind?.mount();
  ["coherenceType", "spectrumU"].forEach((id) => {
    const node = $(id);
    if (node) node.onchange = renderWindModelHelp;
  });
  ["meanProfile", "typhoonProfileModel", "hollandProfileModel"].forEach((id) => {
    const node = $(id);
    if (node) node.onchange = updateBasicWindPanelState;
  });
  {
    const node = $("hollandTrackMode");
    if (node) node.onchange = updateHollandTrackModeState;
  }
  setRandomWindCaseType($("windCaseType")?.value || "normal_strong_wind");
  updateStochasticWindModeState();
  $("loadFormula").onchange = renderLoadFormulaHelp;
  $("previewWindDiagnostics").onclick = previewWindDiagnostics;
  $("windDiagnosticPoint").onchange = previewWindDiagnostics;
  $("closeWindDiagnostics").onclick = closeWindDiagnostics;
  $("saveLoadPage").onclick = saveLoadDraft;
  $("loadLoadPage").onclick = () => loadSelectedProjectLoadInputs().catch((error) => alert(localizeRuntimeMessage(error.message)));
  $("saveAnalysisConfig").onclick = saveAnalysisConfigOnly;
  $("previewWindLoad").onclick = previewWindLoadPoints;
  $("exportForcePointsCsv").onclick = exportForcePointsCsv;
  $("closeWindLoadPreview").onclick = closeWindLoadPreview;
  $("exportWindLoadPreviewPng").onclick = exportWindLoadPreviewPng;
  document.querySelectorAll("[data-wind-load-view]").forEach((button) => {
    button.onclick = () => setWindLoadPreviewView(button.dataset.windLoadView);
  });
  $("windLoadPreviewScaleMode").onchange = () => {
    if (windPreviewPoints.length) renderWindLoadPreview3d(windPreviewPoints, windPreviewMeta).catch((error) => alert(localizeRuntimeMessage(error.message)));
  };
  $("exportWindSpectrumPng").onclick = () => exportWindDiagnosticCanvas("windSpectrumCanvas", "wind_spectrum");
  setWindSourceType($("sourceType")?.value || "stochastic_code");
  initializeDefaultLoadDraft();

  await loadProjects();
  updateSidebarDashboard();

  $("createProject").onclick = createProject;
  $("loadModelPage").onclick = () => loadSelectedProjectModelInputs().catch((error) => alert(localizeRuntimeMessage(error.message)));
  $("saveModelPage").onclick = saveModelDraft;
  $("previewModelGeometry").onclick = previewModelGeometry;
  $("previewSingleTowerGeometry").onclick = previewModelGeometry;
  $("singleTowerType").onchange = () => {
    updateSingleTowerTypeSummary();
    setModelDirty(true);
  };
  $("closeModelLinePreview").onclick = closeModelLinePreview;
  ["modelLinePreviewScaleMode", "modelLinePreviewDimension", "modelLinePreviewOrientation"].forEach((id) => {
    const node = $(id);
    if (node) node.onchange = refreshModelLinePreviewView;
  });
  updateModelLinePreviewControlState();
  $("previewNewTower").onclick = previewNewTower;
  $("saveNewTower").onclick = saveNewTowerType;
  $("newTowerName").addEventListener("input", scheduleTowerLivePreview);
  $("closeTowerPreview").onclick = closeTowerInlinePreview;
  $("saveLibrary").onclick = saveLibrary;
  $("saveLibraryTop").onclick = saveLibrary;
  $("resetLibrary").onclick = resetLibrary;
  $("languageSelect").value = currentLanguage;
  $("languageSelect").onchange = () => setLanguage($("languageSelect").value);
  if ($("themeSelect")) {
    $("themeSelect").value = currentTheme;
    $("themeSelect").onchange = () => setTheme($("themeSelect").value);
  }
  $("closeSchematic").onclick = closeSchematic;
  $("schematicModal").onclick = (event) => {
    if (event.target === $("schematicModal")) closeSchematic();
  };
  $("closeTowerHeadFold").onclick = closeTowerHeadFoldEditor;
  $("addTowerHeadFold").onclick = () => {
    appendTowerHeadFoldEditorRow({reach: "", width: "", height: 0, panels: 1});
    writeTowerHeadFoldValues();
  };
  $("towerHeadFoldModal").onclick = (event) => {
    if (event.target === $("towerHeadFoldModal")) closeTowerHeadFoldEditor();
  };
  document.querySelectorAll("[data-action]").forEach((button) => {
    if (button.id === "previewWindDiagnostics") return;
    button.onclick = () => handleAction(button.dataset.action);
  });
  document.querySelectorAll("[data-csv-find]").forEach((button) => {
    button.onclick = () => previewCsv(button.dataset.csvFind);
  });
  document.querySelectorAll("input[name='caseMode']").forEach((radio) => {
    radio.onchange = () => {
      setModelDirty(true);
      updateModelModeState();
    };
  });
  document.querySelectorAll("#modeling input, #modeling select").forEach((input) => {
    input.addEventListener("input", () => setModelDirty(true));
    input.addEventListener("change", () => setModelDirty(true));
  });

  setLibraryDirty(false);
  setModelDirty(false);
  updateModelModeState();
  updateTerrainControlState();
  renderWindModelHelp();
  renderLoadFormulaHelp();
  const loadQuery = new URLSearchParams(window.location.search);
  const requestedProject = loadQuery.get("project");
  const requestedPage = loadQuery.get("page");
  const requestedTheme = loadQuery.get("theme");
  if (["dark", "light", "blue", "green", "purple"].includes(requestedTheme)) {
    setTheme(requestedTheme);
  }
  if (requestedProject) {
    await selectProject(requestedProject);
  }
  const requestedLoadCategory = loadQuery.get("load-category");
  const requestedSeismicMode = loadQuery.get("seismic-mode");
  if (["projects", "database", "modeling", "loads", "analysis", "files"].includes(requestedPage)) {
    showPage(requestedPage);
  } else if (["wind", "seismic"].includes(requestedLoadCategory)) {
    showPage("loads");
    showLoadCategory(requestedLoadCategory);
    if (requestedLoadCategory === "seismic" && ["response", "psd", "imported"].includes(requestedSeismicMode)) {
      showSeismicMode(requestedSeismicMode);
    }
  } else {
    showPage(document.querySelector(".page.active")?.dataset.page || "projects");
  }
  if (requestedPage === "modeling") {
    const section = loadQuery.get("model-section");
    if ([...document.querySelectorAll("[data-model-section]")].some(node => node.dataset.modelSection === section)) showModelSection(section);
  }
  if (requestedPage === "loads") {
    if (["wind", "seismic"].includes(requestedLoadCategory)) showLoadCategory(requestedLoadCategory);
    const section = loadQuery.get("load-section");
    if (requestedLoadCategory !== "seismic" && [...document.querySelectorAll("[data-load-section]")].some(node => node.dataset.loadSection === section)) showLoadSection(section);
    if (requestedLoadCategory === "seismic" && ["response", "psd", "imported"].includes(requestedSeismicMode)) showSeismicMode(requestedSeismicMode);
  }
  navigationUrlReady = true;
  syncNavigationUrl();
  applyLanguage();
  startPolling();
}

init().catch((err) => {
  console.error("TLS WebUI init failed", err);
  alert(localizeRuntimeMessage(err.message));
});

function beginInteractiveRender(kind) {
  const revisions=window.tlsInteractiveRenderRevisions ||= new Map();
  const revision=(revisions.get(kind)||0)+1;revisions.set(kind,revision);return revision;
}
function interactiveRenderIsCurrent(kind,revision){return window.tlsInteractiveRenderRevisions?.get(kind)===revision;}
function captureInteractiveViewport(state,container,mode) {
  if(!state||state.container!==container||state.viewportProject!==(currentProject||'')||state.viewportMode!==mode)return null;
  const vectors=[state.camera.position,state.camera.up,state.controls.target];
  if(!vectors.every(v=>[v.x,v.y,v.z].every(Number.isFinite))||!Number.isFinite(state.camera.zoom))return null;
  return {position:state.camera.position.toArray(),up:state.camera.up.toArray(),target:state.controls.target.toArray(),
    zoom:state.camera.zoom,orthographic:!!state.camera.isOrthographicCamera,
    targetDistance:state.smoothZoom?.targetDistance,targetZoom:state.smoothZoom?.targetZoom};
}
function restoreInteractiveViewport(saved,camera,controls,smoothZoom) {
  if(!saved||saved.orthographic!==!!camera.isOrthographicCamera)return false;
  camera.position.fromArray(saved.position);camera.up.fromArray(saved.up);controls.target.fromArray(saved.target);
  camera.zoom=saved.zoom;camera.updateProjectionMatrix();controls.update();syncSmoothOrbitZoom(smoothZoom);
  if(Number.isFinite(saved.targetDistance))smoothZoom.targetDistance=saved.targetDistance;
  if(Number.isFinite(saved.targetZoom))smoothZoom.targetZoom=saved.targetZoom;
  return true;
}
function stampInteractiveViewport(state,mode){state.viewportProject=currentProject||'';state.viewportMode=mode;}

function localizedPreviewMessage(message,status=0) {
  const value=String(message||'').trim(),say=(cn,en,tw)=>languageText(cn,en,tw);
  const numeric=value.match(/^(?:数值格式错误|數值格式錯誤|Invalid number format|Invalid numeric format)[：:]\s*(.+)$/);
  if(numeric){const field=numeric[1],control=document.getElementById(field),name=control?.closest('tr')?.cells?.[0]?.textContent.trim()||field;return say('数值格式错误：','Invalid numeric format: ','數值格式錯誤：')+name;}
  if(/Negative clearance|Negative ground clearance|负离地高度/.test(value)){
    const detail=value.startsWith('Negative ground clearance')?value.slice(value.indexOf(':')+1).trim():'';
    const translatedDetail=currentLanguage==='en'?detail:detail.replaceAll('ground=',currentLanguage==='zh-TW'?'地面=':'地面=').replaceAll('clearance=',currentLanguage==='zh-TW'?'淨空=':'净空=');
    return say('模型与地形相交，存在负离地高度；无法生成风荷载。','The model intersects the ground: negative clearance prevents wind-load generation.','模型與地形相交，存在負離地高度；無法產生風荷載。')+(detail?' '+translatedDetail:'');
  }
  const fixed=[
    [/No valid (wind-field )?frequencies|No valid frequencies for the current duration and cutoff/,'当前时长与截断频率没有可用频率，请核对这两个参数。','The duration and cutoff provide no valid frequencies; check both parameters.','目前時長與截斷頻率沒有可用頻率，請核對這兩個參數。'],
    [/duration is too short for the requested cutoff|window is too short for the requested cutoff/,'当前阶段或窗口过短，无法使用所设截断频率。','The stage or window is too short for the selected cutoff frequency.','目前階段或窗口過短，無法使用所設截斷頻率。'],
    [/Define the tower-line model before previewing/,'请先定义并保存塔线模型，再查看风场预览。','Define and save the tower-line model before previewing the wind field.','請先定義並儲存塔線模型，再查看風場預覽。'],
    [/No tower-base ground control|缺少塔底地面控制点/,'模型中没有可用于高程插值的塔底控制点。','The model has no tower-base controls for ground interpolation.','模型中沒有可用於高程插值的塔底控制點。'],
    [/Conflicting elevations at coincident/,'重合的地面控制点高程不一致。','Coincident ground controls have conflicting elevations.','重合的地面控制點高程不一致。'],
    [/Specified seed requires an integer/,'指定种子不能为空，需输入整数。','A specified seed is required and must be an integer.','指定種子不能為空，需輸入整數。'],
    [/Seed must be an integer from 0 to 4294967295/,'种子必须是 0～4294967295 的整数。','The seed must be an integer from 0 to 4294967295.','種子必須是 0～4294967295 的整數。'],
    [/Reference height must exceed roughness length/,'参考高度必须大于粗糙度长度。','Reference height must exceed the roughness length.','參考高度必須大於粗糙度長度。'],
    [/Invalid mean-profile parameters/,'平均风剖面参数无效，请核对参考风速、高度和粗糙度。','Invalid mean-profile parameters; check reference speed, height and roughness.','平均風剖面參數無效，請核對參考風速、高度和粗糙度。'],
    [/Preview time must lie within|Preview time must lie in/,'预览时刻必须位于台风总时长内。','Preview time must lie within the typhoon duration.','預覽時刻必須位於颱風總時長內。'],
    [/Positive profile height range/,'剖面显示高度必须为正数。','The displayed profile height must be positive.','剖面顯示高度必須為正數。'],
    [/Preview point is outside/,'所选荷载点已不在当前模型中。','The selected load point is outside the current model.','所選荷載點已不在目前模型中。'],
    [/Positive dt and oversample_factor|Positive dt and oversample|Positive dt.*duration and cutoff/,'时间步长、时长和截断频率必须为有效正数。','Time step, duration and cutoff frequency must be valid positive values.','時間步長、時長和截斷頻率必須為有效正數。'],
    [/Positive cutoff frequency/,'截断频率必须为正数。','Cutoff frequency must be positive.','截斷頻率必須為正數。'],
    [/Invalid terrain parameter/,'地形参数必须为有效非负数。','Terrain parameters must be valid nonnegative values.','地形參數必須為有效非負數。'],
    [/Holland track CSV does not exist/,'台风路径文件不存在，请核对路径。','The typhoon track file does not exist; check its path.','颱風路徑檔案不存在，請核對路徑。'],
    [/Holland track CSV is empty|Holland track CSV requires|Holland CSV needs/,'台风路径文件需要表头及至少两个不同时间的有效记录。','The track file needs a header and at least two valid, distinct time records.','颱風路徑檔案需要表頭及至少兩個不同時間的有效記錄。'],
    [/Holland track CSV is missing column/,'台风路径文件缺少必要列。','The typhoon track file is missing a required column.','颱風路徑檔案缺少必要欄。'],
    [/Preview case must belong to/,'预览模型必须位于当前程序的数据目录中。','The preview case must belong to the current application data directory.','預覽模型必須位於目前程式的資料目錄中。'],
    [/Overlapping terrain|Duplicate terrain zone|Invalid zone|Terrain zones must/,'已有地形分区配置无效或发生重叠，请核对原项目配置。','The saved terrain regions are invalid or overlap; check the original project configuration.','已有地形分區配置無效或發生重疊，請核對原專案配置。']
  ];
  for(const [pattern,cn,en,tw] of fixed)if(pattern.test(value))return say(cn,en,tw);
  return localizeApiError(value,status);
}

function updateTerrainPreviewText(){
  const data=window.tlsTerrainPreviewTextData;if(!data)return;
  const threeDimensionalError=window.tlsTerrainPreview3dUnavailable?languageText(' 三维视图不可用。',' The 3D view is unavailable.',' 三維視圖不可用。'):'';
    const bounds = data.terrain?.bounds || {};
    const modeLabel = ($("terrainPreviewScaleMode")?.value || "physical") === "physical"
      ? languageText("物理比例 1:1", "physical 1:1 scale", "物理比例 1:1")
      : languageText("视觉增强比例", "visually enhanced scale", "視覺增強比例");
    const surfaceLabel = data.terrain?.surface_mode === "foundation"
      ? languageText("平台整平后地表", "surface after foundation grading", "平台整平後地表")
      : languageText("原始地形", "original terrain", "原始地形");
    const offsets = data.terrain?.enabled ? (data.diagnostics?.tower_bases || []).filter((tower) => !tower.aligned) : [];
    const offsetText = offsets.map((tower) => `${tower.name}: Δz=${Number(tower.delta_z).toFixed(2)} m`).join("；");
    const mismatchText = offsets.length ? languageText(
      ` 塔底与原始地形高差（塔底减地形）：${offsetText}。`,
      ` Tower-base offsets from original terrain (base minus terrain): ${offsetText}.`,
      ` 塔底與原始地形高差（塔底減地形）：${offsetText}。`
    ) : "";
    const gradingText = data.terrain?.foundation_pads_enabled ? languageText(
      " 基础平台已启用：负高差代表开挖，正高差代表填筑；整平后地表用于风荷载离地高度。",
      " Foundation grading is enabled: negative offsets require cutting and positive offsets require filling; wind-load heights use the graded surface.",
      " 基礎平台已啟用：負高差代表開挖，正高差代表填築；整平後地表用於風荷載離地高度。"
    ) : languageText(" 基础平台未启用，风荷载使用原始地形。", " Foundation grading is disabled; wind loads use original terrain.", " 基礎平台未啟用，風荷載使用原始地形。");
    terrainPreviewStatus(languageText(
      `当前为${modeLabel}；显示${surfaceLabel}；高程 ${Number(bounds.z_min || 0).toFixed(2)}–${Number(bounds.z_max || 0).toFixed(2)} m。`,
      `Current view uses ${modeLabel}; showing ${surfaceLabel}; elevation ${Number(bounds.z_min || 0).toFixed(2)}–${Number(bounds.z_max || 0).toFixed(2)} m.`,
      `目前為${modeLabel}；顯示${surfaceLabel}；高程 ${Number(bounds.z_min || 0).toFixed(2)}–${Number(bounds.z_max || 0).toFixed(2)} m。`
    ) + mismatchText + gradingText + threeDimensionalError, Boolean(threeDimensionalError) || (data.diagnostics?.warnings || []).includes("tower_base_terrain_mismatch"));
}

function updateTerrainQueryText(){const data=window.tlsTerrainQueryTextData;if(!data||!$('terrainQueryInfo'))return;const model=$('elevationModel')?.selectedOptions[0]?.textContent||'';$('terrainQueryInfo').textContent=languageText('整平改变量','Grading change','整平改變量')+' Δz='+data.deltaZ.toFixed(6)+' m · '+model;}

Object.assign(EN,{'阶段修正表':'Stage-adjusted table'});
Object.assign(ZH_TW_PHRASES,{'阶段修正表':'階段修正表'});

function matchingErrorText(message){const text=String(message||'');for(const [prefix,cn,en,tw] of MATCHING_ERRORS)if(text.startsWith(prefix))return languageText(cn,en,tw)+(prefix.endsWith(':')?text.slice(prefix.length).trim():'');return null;}
const MATCHING_ERRORS=[["Invalid AIJ user-supplied coefficients", "AIJ 系数需满足 C1≥1、C2≥0、EI>0。", "AIJ coefficients must satisfy C1>=1, C2>=0 and EI>0.", "AIJ 係數需滿足 C1≥1、C2≥0、EI>0。"],["HK turbulence intensity must be nonnegative", "HK 湍流强度必须为非负值。", "HK turbulence intensity must be nonnegative.", "HK 湍流強度必須為非負值。"],["Terrain slope must be nonnegative", "人工坡比必须为非负值。", "The manual slope must be nonnegative.", "人工坡比必須為非負值。"],["Basin/pass empirical factors are supported only", "盆地和谷口经验系数仅适用于 GB 人工分支。", "Basin and pass empirical factors apply only to the GB manual branch.", "盆地和谷口經驗係數僅適用於 GB 人工分支。"],["Invalid ASCE exposure", "ASCE 暴露类别应为 B、C 或 D。", "ASCE exposure must be B, C or D.", "ASCE 暴露類別應為 B、C 或 D。"],["Unsupported manual terrain type", "人工等效地形类型无效。", "The manual equivalent terrain category is invalid.", "人工等效地形類型無效。"],["Unsupported analytical terrain match shape:", "解析地形形状不支持：", "Unsupported analytical terrain shape: ", "解析地形形狀不支援："],["Analytical terrain matching requires", "解析地形匹配要求 H≥0，Lx、Ly 为有效正值。", "Analytical matching requires H>=0 and positive Lx/Ly.", "解析地形匹配要求 H≥0，Lx、Ly 為有效正值。"],["Invalid terrain match parameter:", "地形匹配参数无效：", "Invalid terrain matching parameter: ", "地形匹配參數無效："],["Unsupported terrain match mode:", "地形匹配方式无效：", "Invalid terrain matching method: ", "地形匹配方式無效："],["Automatic terrain matching requires an analytical surface","自动匹配需要完整的解析地形；插值或高程表请定义人工等效几何。","Automatic matching requires an analytical surface; define manual equivalent geometry for interpolated/table elevations.","自動匹配需要完整的解析地形；插值或高程表請定義人工等效幾何。"],["Automatic escarpment matching requires uphill approach","当前风从阶坎高侧吹向低侧；自动迎风坡模型不适用，请定义人工等效几何。","The wind approaches from the high side of the escarpment; the automatic uphill model is inapplicable. Define manual equivalent geometry.","目前風從階坎高側吹向低側；自動迎風坡模型不適用，請定義人工等效幾何。"],["HK2019 automatic matching requires a 2D","HK2019 自动模式采用二维山脊/阶坎；三维山丘需确认人工等效剖面。","HK2019 automatic mode uses a 2D ridge/escarpment; confirm a manual equivalent section for 3D hills.","HK2019 自動模式採用二維山脊/階坎；三維山丘需確認人工等效剖面。"],["ASCE automatic 3D hill requires","ASCE 自动山丘模式需要轴对称地形（Lx=Ly）。","ASCE automatic hill mode requires an axisymmetric surface (Lx=Ly).","ASCE 自動山丘模式需要軸對稱地形（Lx=Ly）。"],["ASCE automatic ridge/escarpment requires","ASCE 自动山脊/阶坎模式要求风向垂直于地形轴。","ASCE automatic ridge/escarpment mode requires flow normal to the terrain axis.","ASCE 自動山脊/階坎模式要求風向垂直於地形軸。"],["Terrain match requires parameter:","人工几何或 AIJ 表系数不完整：","Manual geometry or AIJ table coefficients are incomplete: ","人工幾何或 AIJ 表係數不完整："],["Manual terrain geometry requires","人工等效几何的 H、Lu、Ld 必须为有效正值。","Manual equivalent geometry requires positive H, Lu and Ld.","人工等效幾何的 H、Lu、Ld 必須為有效正值。"],["Invalid terrain match crest/origin","人工山顶或解析原点需输入两个有效坐标。","Enter two valid coordinates for the manual crest or analytical origin.","人工山頂或解析原點需輸入兩個有效座標。"],["AIJ coefficient interface requires","AIJ 系数接口仅适用于二维山脊/阶坎。","The AIJ coefficient interface applies to 2D ridges/escarpments.","AIJ 係數介面僅適用於二維山脊/階坎。"],["GB basin/pass factor outside","GB 盆地系数应为 0.75～0.85，谷口系数应为 1.20～1.50。","GB basin factors must be 0.75–0.85; pass factors must be 1.20–1.50.","GB 盆地係數應為 0.75～0.85，谷口係數應為 1.20～1.50。"],["Automatic terrain matching does not support","当前系数模型不支持自动地形匹配。","This coefficient model does not support automatic terrain matching.","目前係數模型不支援自動地形匹配。"]];

MATCHING_ERRORS.unshift(["New terrain configuration supports only", "新配置仅支持 GB、EN 和 HK2019；请重新选择规范。", "New configurations support only GB, EN and HK2019; select a supported code.", "新設定僅支援 GB、EN 和 HK2019；請重新選擇規範。"],["HK2019 is unavailable for analytical 3D hills", "HK2019 不适用于解析三维山丘；请选择 GB 或 EN。", "HK2019 is unavailable for analytical 3D hills; select GB or EN.", "HK2019 不適用於解析三維山丘；請選擇 GB 或 EN。"]);

MATCHING_ERRORS.unshift(["Analytical and flat surfaces require automatic matching", "新配置的解析地形和平地采用自动匹配，不能独立更改规范地形类型。", "New analytical and flat configurations use automatic matching; the code terrain category cannot be changed independently.", "新設定的解析地形和平地採用自動匹配，不能獨立更改規範地形類型。"]);

MATCHING_ERRORS.unshift(["Enter the user-defined ordinary-wind direction angle", "请填写用户定义的普通强风风向角 θ。", "Enter the user-defined ordinary-wind direction angle θ.", "請填寫使用者定義的普通強風風向角 θ。"],["User-defined wind direction angle must be finite", "风向角 θ 必须是有限数值。", "Wind direction angle θ must be finite.", "風向角 θ 必須是有限數值。"]);

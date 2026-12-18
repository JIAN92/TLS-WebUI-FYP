(() => {
  const ZH = {
    "field.baselineMode":"加速度基线模式","baseline.none":"不修正","baseline.zeroV":"末速度为零","baseline.targetD":"末速度为零及目标位移","baseline.preserve":"保留基线修正前位移",
    "field.targetDisplacement":"目标末位移 (m)","field.spectrumDefinition":"加速度反应谱定义","spectrum.pseudo":"伪加速度 PSA","spectrum.absolute":"绝对加速度",
    "field.wavefieldMode":"PSD 入射随机场模式","wavefield.coupled":"耦合入射 SH / P-SV","wavefield.legacy":"旧版独立边缘谱模型",
    "support.implementedScope":"有限元支座假设：塔脚按分配时程运动，终端锚点固定。不是全支座一致输入；全支座地表/基岩传递模式尚未实现。",
    "app.title": "地震激励模块",
    "app.subtitle": "反应谱匹配 · 功率谱模拟 · 空间相干 · 层状场地",
    "nav.workspace": "工作区",
    "nav.parameters": "参数与计算",
    "nav.theory": "理论审查",
    "language.label": "语言",
    "runtime.checking": "检查数值内核",
    "runtime.ready": "Python/NumPy/SciPy 数值内核就绪",
    "runtime.unavailable": "数值内核不可用",
    "runtime.error": "服务异常",
    "setup.kicker": "计算设置",
    "setup.title": "计算参数",
    "action.reset": "恢复默认",
    "action.refresh": "刷新预览",
    "action.generate": "生成地震动时程",
    "action.exportPng": "导出 PNG",
    "action.loadTowers": "读取当前塔位",
    "action.importRecords": "导入真实记录",
    "action.chooseFiles": "选择文件",
    "state.noFilesSelected": "未选择文件",
    "method.label": "计算方法",
    "method.response": "反应谱法",
    "method.responseSub": "目标谱迭代匹配",
    "method.psd": "功率谱法",
    "method.psdSub": "基岩谱与场地传递",
    "section.geometry": "空间布置",
    "section.realRecords": "真实地震动记录",
    "section.sampling": "采样参数",
    "section.envelope": "非平稳包络",
    "field.distances": "相邻场点距离",
    "field.distancesHelp": "逗号分隔；n 个距离定义 n+1 个共线场点",
    "field.geometryMode": "场点来源",
    "field.propagationAzimuth": "传播方向角",
    "field.propagationAzimuthHelp": "从全局 X 轴逆时针量取；用于计算有符号传播时差",
    "field.towerCoordinates": "当前塔位坐标",
    "field.componentMode": "加载分量",
    "field.coordinateSystem": "加载坐标系",
    "field.ratioX": "X/纵向比例",
    "field.ratioY": "Y/横向比例",
    "field.ratioZ": "Z/竖向比例",
    "field.recordFiles": "X/Y/Z 方向记录文件",
    "field.recordFilesHelp": "按 X、Y、Z 顺序选择 1–3 个 CSV、TXT 或 AT2 文件",
    "field.recordDt": "无时间列时的 dt",
    "field.recordUnit": "输入加速度单位",
    "field.recordScale": "总比例系数",
    "field.baselineCorrection": "去均值基线修正",
    "field.coherence": "相干模型",
    "field.waveVelocity": "表观波速 vapp",
    "field.waveVelocityHelp": "用于强、中、弱相干及仅行波模型；控制场点间行波时差与互谱相位。",
    "geometry.manual": "手工填写相邻距离",
    "geometry.towers": "从当前塔位自动读取",
    "geometry.notLoaded": "尚未读取塔位",
    "component.one": "单向",
    "component.two": "双向",
    "component.three": "三向",
    "coordinate.global": "全局坐标系",
    "coordinate.tower": "塔局部坐标系",
    "coordinate.seismic": "地震主轴坐标系",
    "common.yes": "是",
    "common.no": "否",
    "field.seed": "随机种子",
    "field.duration": "持续时间",
    "field.samplingRate": "采样频率",
    "field.lowCutoff": "低截止频率",
    "field.highCutoff": "高截止频率",
    "field.riseEnd": "增长段终点",
    "field.strongEnd": "强震段终点",
    "field.decay": "衰减系数",
    "field.envelopePreview": "包络函数示意",
    "field.damping": "阻尼比",
    "field.overallDamping": "总体阻尼比",
    "field.probability": "不超越概率 p",
    "field.iterations": "谱修正迭代次数",
    "field.spectrumModel": "规范谱模型",
    "field.gpa": "GPA（PGA）/ g",
    "field.siteClass": "场地类别",
    "field.earthquakeType": "地震类型",
    "field.ec8Site": "EC8 场地",
    "field.psdInput": "基岩输入谱",
    "field.incidentAngle": "P / SV / SH 入射角 / °",
    "field.verticalRatio": "基岩竖向/水平比 r",
    "field.siteFrequency": "场地圆频率 ωg / rad·s⁻¹",
    "field.siteDamping": "场地阻尼比 ξg",
    "field.highpassFrequency": "高通圆频率 ωf / rad·s⁻¹",
    "field.highpassDamping": "高通阻尼比 ξf",
    "field.whiteNoise": "谱强度因子 Γ / m²·s⁻³",
    "field.psdSoilType": "基岩谱土质类别",
    "field.targetPga": "目标 PGA / g",
    "field.calibrationDuration": "标定持续时间 / s",
    "coherence.model1": "强相干",
    "coherence.model2": "中相干",
    "coherence.model3": "弱相干",
    "coherence.model4": "仅行波",
    "coherence.model5": "完全相干（不含时差）",
    "unit.sites": "个场点",
    "metric.timePoints": "时程点数",
    "metric.fftPoints": "FFT 点数",
    "metric.frequencyResolution": "频率分辨率",
    "metric.siteCount": "场点数量",
    "metric.spatialProcess": "空间相关过程",
    "metric.discretePoints": "离散点数",
    "metric.effectiveBand": "有效频带",
    "metric.kernel": "数值内核",
    "metric.fixed": "已修正",
    "metric.kernelSub": "SI 量纲 · 稳定分解",
    "validation.title": "参数校核未通过",
    "analysis.label": "分析内容",
    "analysis.preview": "输入预览",
    "analysis.results": "计算结果",
    "chart.targetDefinition": "目标定义",
    "chart.ktAfterRun": "KT 功率谱在完整计算后显示",
    "chart.spatialVariability": "空间变异性",
    "chart.coherency": "相干损失函数",
    "chart.modelAudit": "模型审查",
    "chart.precheck": "计算前诊断",
    "chart.algorithmPipeline": "算法流程",
    "chart.timeHistory": "时程",
    "chart.spectralCheck": "谱校核",
    "chart.targetSimulated": "目标 / 模拟",
    "chart.modelSimulated": "理论 / 模拟",
    "chart.dataExport": "数据导出",
    "chart.frequency": "频率 / Hz",
    "chart.time": "时间 / s",
    "chart.acceleration": "加速度 / m·s⁻²",
    "chart.spectralAcceleration": "谱加速度 / m·s⁻²",
    "chart.coherenceCoefficient": "相干系数",
    "chart.psd": "功率谱密度",
    "chart.psdRad": "功率谱密度 / (m²·s⁻³)",
    "chart.psdInputUnit": "PSD 输入单位",
    "result.component": "结果分量",
    "result.files": "结果文件",
    "result.accelerationHistory": "加速度时程",
    "result.spectrumMatch": "谱匹配结果",
    "result.horizontalAcceleration": "水平加速度",
    "result.horizontalHistory": "水平加速度时程",
    "result.targetSimSpectrum": "目标与模拟反应谱",
    "result.theoreticalPsd": "{name}理论功率谱",
    "result.theoreticalSimulatedPsd": "{name}理论与模拟功率谱",
    "result.visibleSites": "展示场点",
    "result.visiblePairs": "展示相干点对",
    "result.coherenceCheck": "相干性校核",
    "result.keepOneSite": "至少保留一个展示场点",
    "result.componentHistory": "{name}加速度时程",
    "result.method": "计算方法",
    "result.sitesPoints": "场点 / 时程点",
    "result.points": "{count} 点",
    "result.elapsed": "计算耗时",
    "result.gamma": "自动标定谱强度 Γ",
    "result.methodResponse": "目标反应谱迭代匹配（P_RS_V2 / Simu_RS_V2）",
    "result.methodPsd": "自动标定基岩功率谱—层状场地传递（calculate_gamma / Simu0_V2）",
    "job.idle": "尚未提交计算",
    "job.idleMessage": "完成参数校核后生成地震动时程。",
    "job.matlabLog": "计算日志",
    "job.queued": "任务已进入计算队列",
    "job.running": "Python/NumPy/SciPy 数值内核正在计算",
    "job.completed": "计算完成",
    "job.failed": "计算失败",
    "job.unknown": "任务状态未知",
    "job.status": "任务状态",
    "job.runningMessage": "计算可能持续数分钟。",
    "job.completeToast": "计算完成，结果文件已生成",
    "job.matlabFailed": "地震动计算失败",
    "response.section": "目标反应谱",
    "response.runLabel": "反应谱迭代匹配",
    "response.bridge": "中国桥梁抗震反应谱",
    "response.building": "中国建筑抗震反应谱",
    "response.ec8": "Eurocode 8 弹性反应谱",
    "response.nz": "澳新规范反应谱",
    "response.noteSi": "规范谱参数按 g 输入，进入数值内核前转换为 SI 加速度 m/s²。",
    "response.noteEc8": "EC8 阻尼系数已按小数阻尼比修正；5% 阻尼对应 η=1.0，输出为 m/s²。",
    "response.noteNz": "澳新谱重力加速度系数已由 981.0 修正为 9.81，输出为 m/s²。",
    "response.siteParams": "场点谱参数",
    "response.copyAll": "将场点 1 参数应用到全部",
    "response.fixedDefaults": "除 GPA（PGA）外，阻尼比、谱形参数、不超越概率和迭代次数采用 P_RS_V2 默认值。",
    "psd.section": "基岩功率谱与场地",
    "psd.runLabel": "功率谱与层状场地",
    "psd.kt": "改进 Kanai–Tajimi 功率谱（推荐）",
    "psd.bridge": "中国桥梁谱反演 PSD（兼容）",
    "psd.building": "中国建筑谱反演 PSD（兼容）",
    "psd.ec8": "EC8 谱反演 PSD（兼容）",
    "psd.nz": "澳新谱反演 PSD（兼容）",
    "psd.noteKt": "直接指定基岩功率谱，理论链闭合。Γ 已按土质、目标 PGA 和持续时间自动标定。",
    "psd.noteInverse": "反应谱反演功率谱并非唯一映射。该兼容路径必须通过目标谱误差独立验算。",
    "psd.layerParams": "场地分层参数",
    "psd.paperBedrock": "自定义基岩参数",
    "psd.calibrationTitle": "土质与强度标定",
    "psd.autoParameters": "自动填入的滤波 KT 参数",
    "psd.ktParameters": "滤波 KT 参数",
    "psd.soilHard": "硬土",
    "psd.soilMedium": "中硬土",
    "psd.soilSoft": "软土",
    "psd.soilCustom": "自定义",
    "psd.durationSource": "取自上方采样参数中的地震动持续时间；修改持续时间后 Γ 自动重算。",
    "psd.calibrationSummary": "峰值因子 {peak} · 有效峰值数 {count}",
    "psd.gammaGridError": "谱强度标定的 Simpson 积分网格无效。",
    "psd.notePaper": "硬土、中硬土和软土的 KT 参数自动填入且不可修改；选择自定义后可修改 ωf、ξf、ωg、ξg。Γ 使用采样参数中的持续时间自动计算。单条随机时程的实际 PGA 仍需结果验算。",
    "site.name": "场点 {index}",
    "site.pair": "场点 1–{index}",
    "site.profile": "场点 {index} 剖面",
    "site.lastBedrock": "x = {x} m · 末行为基岩",
    "site.copyFirst": "复制场点 1",
    "site.totalLength": "总长 {length} m",
    "site.case": "{count} 场点 · {duration} s · {fs} Hz",
    "diagram.responseLabel": "反应谱 {index}",
    "diagram.responseAria": "反应谱法空间布局示意图",
    "diagram.psdAria": "功率谱法场地土层空间布局示意图",
    "layer.position": "层位",
    "layer.name": "名称",
    "layer.bedrock": "基岩",
    "layer.soil": "土层 {index}",
    "layer.add": "在基岩上方增加土层",
    "layer.maximum": "每个场点最多 11 个土层和 1 行基岩",
    "layer.material.firmClay": "硬黏土",
    "layer.material.siltSand": "粉砂",
    "layer.material.softClay": "软黏土",
    "layer.material.sandyFill": "砂质填土",
    "layer.material.custom": "自定义",
    "nz.rock": "A/B 岩石",
    "nz.shallow": "C 浅层土",
    "nz.soft": "D 软土",
    "pipeline.responseTitle": "反应谱匹配计算链",
    "pipeline.psdTitle": "功率谱—场地传递计算链",
    "pipeline.target": "规范目标谱",
    "pipeline.siteParams": "逐场点参数",
    "pipeline.initialPsd": "初始 PSD",
    "pipeline.extreme": "极值概率近似",
    "pipeline.crossPsd": "互功率谱矩阵",
    "pipeline.coherenceWave": "相干 + 行波",
    "pipeline.synthesis": "谱表示合成",
    "pipeline.cholesky": "Cholesky + 随机相位",
    "pipeline.iteration": "谱误差迭代",
    "pipeline.tolerance": "5% 容限 + 限幅",
    "pipeline.bedrockPsd": "基岩功率谱",
    "pipeline.ktInverse": "土质 + PGA + 时长标定",
    "pipeline.transfer": "场地传递函数",
    "pipeline.shPsv": "SH 与 P–SV",
    "pipeline.spatialCoherence": "空间相干",
    "pipeline.fourComponents": "四分量合成",
    "pipeline.randomPhase": "随机相位",
    "pipeline.integration": "积分与校核",
    "pipeline.historyPsd": "时程 + PSD",
    "diagnostic.welch": "V2 使用固定 512 点 Welch 窗；当前输入已满足最小点数约束。",
    "diagnostic.cholesky": "互谱矩阵采用数值稳定 Cholesky 分解，兼容仅行波与一致激励。",
    "diagnostic.si": "规范谱与生成时程已统一采用 SI 加速度单位 m/s²。",
    "diagnostic.ec8": "EC8 阻尼调整系数按小数阻尼比计算；5% 阻尼时 η=1.0。",
    "diagnostic.building": "中国建筑谱长周期段已施加非负约束。",
    "diagnostic.inverse": "当前选择由反应谱近似反演功率谱；映射非唯一，必须检查最终目标谱误差。",
    "diagnostic.kt": "KT 谱直接定义基岩随机过程，是功率谱方法中理论闭合程度最高的路径。",
    "diagnostic.gamma": "谱强度因子已按所选土质、目标 PGA 和持续时间自动标定。",
    "diagnostic.waveVelocity": "仅行波模型的表观波速取自空间布置参数，并用于计算场点间行波时差与互谱相位。",
    "diagnostic.unknown": "计算前诊断信息",
    "series.default": "序列 {index}",
    "series.noData": "无可绘制数据",
    "series.target": "{site} 目标",
    "series.simulated": "{site} 模拟",
    "series.theoretical": "理论",
    "series.simulatedOnly": "模拟",
    "series.noSelection": "未选择展示对象",
    "component.base": "基岩运动",
    "component.sh": "地表 SH",
    "component.psvh": "地表 P–SV 水平",
    "component.psvv": "地表 P–SV 竖向",
    "file.acceleration": "加速度时程",
    "file.displacement": "位移时程",
    "file.spectrum": "目标与模拟反应谱",
    "file.gammaCalibration": "谱强度自动标定",
    "file.coherence": "空间相干性",
    "file.mat": "完整 MATLAB 结果",
    "file.config": "输入参数",
    "file.log": "计算日志",
    "file.theoreticalPsd": "理论功率谱",
    "file.simulatedPsd": "模拟功率谱",
    "file.quality": "地震动质量指标",
    "toast.reset": "已恢复 P_RS_V2、p_simu0_v2 与自定义基岩默认参数",
    "toast.recordsImported": "已导入 {count} 个方向的真实地震动记录",
    "error.recordCount": "请选择 1–3 个真实地震动文件",
    "error.towerCount": "当前模型必须包含 2–8 个有效塔位",
    "error.http": "请求失败：HTTP {status}"
  };

  const EN = {
    "field.baselineMode":"Acceleration baseline mode","baseline.none":"None","baseline.zeroV":"Zero final velocity","baseline.targetD":"Zero final velocity and target displacement","baseline.preserve":"Preserve pre-baseline displacement",
    "field.targetDisplacement":"Target final displacement (m)","field.spectrumDefinition":"Acceleration response-spectrum definition","spectrum.pseudo":"Pseudo-acceleration PSA","spectrum.absolute":"Absolute acceleration",
    "field.wavefieldMode":"PSD incident wavefield mode","wavefield.coupled":"Coupled incident SH / P-SV","wavefield.legacy":"Legacy independent marginal spectra",
    "support.implementedScope":"FE support assumption: assigned tower bases move and terminal anchors remain fixed. This is not uniform input of all supports; all-support surface/bedrock-transfer modes are not implemented.",
    "app.title": "Earthquake Excitation Module",
    "app.subtitle": "Response-spectrum matching · PSD simulation · Spatial coherency · Layered sites",
    "nav.workspace": "Workspace",
    "nav.parameters": "Parameters & Run",
    "nav.theory": "Theory Review",
    "language.label": "Language",
    "runtime.checking": "Checking numerical core",
    "runtime.ready": "Python/NumPy/SciPy numerical core ready",
    "runtime.unavailable": "Numerical core unavailable",
    "runtime.error": "Service error",
    "setup.kicker": "CALCULATION SETUP",
    "setup.title": "Input Parameters",
    "action.reset": "Reset defaults",
    "action.refresh": "Refresh preview",
    "action.generate": "Generate ground motions",
    "action.exportPng": "Export PNG",
    "action.loadTowers": "Load current towers",
    "action.importRecords": "Import real records",
    "action.chooseFiles": "Choose files",
    "state.noFilesSelected": "No files selected",
    "method.label": "Calculation method",
    "method.response": "Response spectrum",
    "method.responseSub": "Iterative target-spectrum matching",
    "method.psd": "Power spectrum",
    "method.psdSub": "Bedrock PSD and site transfer",
    "section.geometry": "Spatial layout",
    "section.realRecords": "Real ground-motion records",
    "section.sampling": "Sampling",
    "section.envelope": "Nonstationary envelope",
    "field.distances": "Adjacent support distances",
    "field.distancesHelp": "Comma-separated; n distances define n+1 collinear supports",
    "field.geometryMode": "Support source",
    "field.propagationAzimuth": "Propagation azimuth",
    "field.propagationAzimuthHelp": "Counter-clockwise from global X; used for signed wave-passage delay",
    "field.towerCoordinates": "Current tower coordinates",
    "field.componentMode": "Loading components",
    "field.coordinateSystem": "Loading coordinate system",
    "field.ratioX": "X/longitudinal ratio",
    "field.ratioY": "Y/transverse ratio",
    "field.ratioZ": "Z/vertical ratio",
    "field.recordFiles": "X/Y/Z record files",
    "field.recordFilesHelp": "Select 1–3 CSV, TXT, or AT2 files in X, Y, Z order",
    "field.recordDt": "dt when no time column exists",
    "field.recordUnit": "Input acceleration unit",
    "field.recordScale": "Overall scale factor",
    "field.baselineCorrection": "Mean-removal baseline correction",
    "field.coherence": "Coherency model",
    "field.waveVelocity": "Apparent wave velocity vapp",
    "field.waveVelocityHelp": "Used by strong, medium, weak, and wave-passage-only models to control delay and cross-spectrum phase.",
    "geometry.manual": "Manual adjacent distances",
    "geometry.towers": "Load from current towers",
    "geometry.notLoaded": "Tower coordinates not loaded",
    "component.one": "One component",
    "component.two": "Two components",
    "component.three": "Three components",
    "coordinate.global": "Global coordinates",
    "coordinate.tower": "Tower-local coordinates",
    "coordinate.seismic": "Seismic principal axes",
    "common.yes": "Yes",
    "common.no": "No",
    "field.seed": "Random seed",
    "field.duration": "Duration",
    "field.samplingRate": "Sampling frequency",
    "field.lowCutoff": "Lower cutoff",
    "field.highCutoff": "Upper cutoff",
    "field.riseEnd": "End of rise phase",
    "field.strongEnd": "End of strong-motion phase",
    "field.decay": "Decay coefficient",
    "field.envelopePreview": "Envelope-function preview",
    "field.damping": "Damping ratio",
    "field.overallDamping": "Overall damping ratio",
    "field.probability": "Non-exceedance probability p",
    "field.iterations": "Spectrum-correction iterations",
    "field.spectrumModel": "Code spectrum model",
    "field.gpa": "GPA (PGA) / g",
    "field.siteClass": "Site class",
    "field.earthquakeType": "Earthquake type",
    "field.ec8Site": "EC8 ground type",
    "field.psdInput": "Bedrock input spectrum",
    "field.incidentAngle": "P / SV / SH incident angle / °",
    "field.verticalRatio": "Bedrock vertical/horizontal ratio r",
    "field.siteFrequency": "Site circular frequency ωg / rad·s⁻¹",
    "field.siteDamping": "Site damping ratio ξg",
    "field.highpassFrequency": "High-pass circular frequency ωf / rad·s⁻¹",
    "field.highpassDamping": "High-pass damping ratio ξf",
    "field.whiteNoise": "Spectral intensity factor Γ / m²·s⁻³",
    "field.psdSoilType": "Bedrock-PSD soil class",
    "field.targetPga": "Target PGA / g",
    "field.calibrationDuration": "Calibration duration / s",
    "coherence.model1": "Strong coherency",
    "coherence.model2": "Intermediate coherency",
    "coherence.model3": "Weak coherency",
    "coherence.model4": "Wave passage only",
    "coherence.model5": "Fully coherent inputs (zero delay)",
    "unit.sites": "supports",
    "metric.timePoints": "Time-history points",
    "metric.fftPoints": "FFT points",
    "metric.frequencyResolution": "Frequency resolution",
    "metric.siteCount": "Support count",
    "metric.spatialProcess": "Spatially correlated process",
    "metric.discretePoints": "Discrete points",
    "metric.effectiveBand": "Effective band",
    "metric.kernel": "Numerical kernel",
    "metric.fixed": "Corrected",
    "metric.kernelSub": "SI units · Stable factorization",
    "validation.title": "Parameter validation failed",
    "analysis.label": "Analysis content",
    "analysis.preview": "Input preview",
    "analysis.results": "Results",
    "chart.targetDefinition": "TARGET DEFINITION",
    "chart.ktAfterRun": "The KT PSD is displayed after a complete run",
    "chart.spatialVariability": "SPATIAL VARIABILITY",
    "chart.coherency": "Coherency-loss function",
    "chart.modelAudit": "MODEL AUDIT",
    "chart.precheck": "Pre-run diagnostics",
    "chart.algorithmPipeline": "ALGORITHM PIPELINE",
    "chart.timeHistory": "TIME HISTORY",
    "chart.spectralCheck": "SPECTRAL CHECK",
    "chart.targetSimulated": "Target / simulated",
    "chart.modelSimulated": "Model / simulated",
    "chart.dataExport": "DATA EXPORT",
    "chart.frequency": "Frequency / Hz",
    "chart.time": "Time / s",
    "chart.acceleration": "Acceleration / m·s⁻²",
    "chart.spectralAcceleration": "Spectral acceleration / m·s⁻²",
    "chart.coherenceCoefficient": "Coherency",
    "chart.psd": "Power spectral density",
    "chart.psdRad": "PSD / (m²·s⁻³)",
    "chart.psdInputUnit": "PSD input units",
    "result.component": "Result component",
    "result.files": "Result files",
    "result.accelerationHistory": "Acceleration history",
    "result.spectrumMatch": "Spectrum matching",
    "result.horizontalAcceleration": "Horizontal acceleration",
    "result.horizontalHistory": "Horizontal acceleration history",
    "result.targetSimSpectrum": "Target and simulated response spectra",
    "result.theoreticalPsd": "{name} theoretical PSD",
    "result.theoreticalSimulatedPsd": "{name} theoretical and simulated PSD",
    "result.visibleSites": "Visible supports",
    "result.visiblePairs": "Visible coherency pairs",
    "result.coherenceCheck": "Coherency verification",
    "result.keepOneSite": "Keep at least one support visible",
    "result.componentHistory": "{name} acceleration history",
    "result.method": "Method",
    "result.sitesPoints": "Supports / time points",
    "result.points": "{count} points",
    "result.elapsed": "Elapsed time",
    "result.gamma": "Auto-calibrated spectral intensity Γ",
    "result.methodResponse": "Iterative target-response-spectrum matching (P_RS_V2 / Simu_RS_V2)",
    "result.methodPsd": "Auto-calibrated bedrock PSD and layered-site transfer (calculate_gamma / Simu0_V2)",
    "job.idle": "No calculation submitted",
    "job.idleMessage": "Validate the parameters before generating ground motions.",
    "job.matlabLog": "Calculation log",
    "job.queued": "Job queued",
    "job.running": "Python/NumPy/SciPy numerical core running",
    "job.completed": "Calculation completed",
    "job.failed": "Calculation failed",
    "job.unknown": "Unknown job state",
    "job.status": "Job status",
    "job.runningMessage": "The calculation may take several minutes.",
    "job.completeToast": "Calculation completed and result files generated",
    "job.matlabFailed": "Ground-motion calculation failed",
    "response.section": "Target response spectrum",
    "response.runLabel": "Response-spectrum iteration",
    "response.bridge": "Chinese bridge seismic response spectrum",
    "response.building": "Chinese building seismic response spectrum",
    "response.ec8": "Eurocode 8 elastic response spectrum",
    "response.nz": "Australian/New Zealand response spectrum",
    "response.noteSi": "Code-spectrum parameters are entered in g and converted to SI acceleration in m/s² before synthesis.",
    "response.noteEc8": "The EC8 damping factor uses a decimal damping ratio; 5% damping gives η=1.0. Output is in m/s².",
    "response.noteNz": "The NZ gravity factor has been corrected from 981.0 to 9.81. Output is in m/s².",
    "response.siteParams": "Support-specific spectrum parameters",
    "response.copyAll": "Apply support 1 parameters to all",
    "response.fixedDefaults": "Except for GPA (PGA), damping, spectrum-shape parameters, non-exceedance probability, and iterations use the P_RS_V2 defaults.",
    "psd.section": "Bedrock PSD & site profiles",
    "psd.runLabel": "PSD and layered-site transfer",
    "psd.kt": "Modified Kanai–Tajimi PSD (recommended)",
    "psd.bridge": "Chinese bridge spectrum-to-PSD inversion (compatibility)",
    "psd.building": "Chinese building spectrum-to-PSD inversion (compatibility)",
    "psd.ec8": "EC8 spectrum-to-PSD inversion (compatibility)",
    "psd.nz": "NZ spectrum-to-PSD inversion (compatibility)",
    "psd.noteKt": "The bedrock PSD is specified directly. Γ is automatically calibrated from soil class, target PGA, and duration.",
    "psd.noteInverse": "Response-spectrum-to-PSD inversion is non-unique. This compatibility path requires an independent final-spectrum error check.",
    "psd.layerParams": "Layered-site parameters",
    "psd.paperBedrock": "Custom bedrock parameters",
    "psd.calibrationTitle": "Soil class and intensity calibration",
    "psd.autoParameters": "Automatically populated filtered-KT parameters",
    "psd.ktParameters": "Filtered-KT parameters",
    "psd.soilHard": "Hard soil",
    "psd.soilMedium": "Medium soil",
    "psd.soilSoft": "Soft soil",
    "psd.soilCustom": "Custom",
    "psd.durationSource": "Uses the ground-motion duration in Sampling above; Γ is recalculated when duration changes.",
    "psd.calibrationSummary": "Peak factor {peak} · effective peak count {count}",
    "psd.gammaGridError": "The Simpson integration grid for spectral-intensity calibration is invalid.",
    "psd.notePaper": "The KT parameters for hard, medium, and soft soil are fixed. Select Custom to edit ωf, ξf, ωg, and ξg. Γ is calculated automatically using the duration in Sampling. The realized PGA of each random history still requires result verification.",
    "site.name": "Support {index}",
    "site.pair": "Supports 1–{index}",
    "site.profile": "Support {index} profile",
    "site.lastBedrock": "x = {x} m · last row is bedrock",
    "site.copyFirst": "Copy support 1",
    "site.totalLength": "Total length {length} m",
    "site.case": "{count} supports · {duration} s · {fs} Hz",
    "diagram.responseLabel": "Spectrum {index}",
    "diagram.responseAria": "Response-spectrum spatial-layout diagram",
    "diagram.psdAria": "Power-spectrum layered-site spatial-layout diagram",
    "layer.position": "Layer",
    "layer.name": "Name",
    "layer.bedrock": "Bedrock",
    "layer.soil": "Soil layer {index}",
    "layer.add": "Add a soil layer above bedrock",
    "layer.maximum": "Each support allows at most 11 soil layers plus one bedrock row",
    "layer.material.firmClay": "Firm clay",
    "layer.material.siltSand": "Silt sand",
    "layer.material.softClay": "Soft clay",
    "layer.material.sandyFill": "Sandy fill",
    "layer.material.custom": "Custom",
    "nz.rock": "A/B rock",
    "nz.shallow": "C shallow soil",
    "nz.soft": "D soft soil",
    "pipeline.responseTitle": "Response-spectrum matching chain",
    "pipeline.psdTitle": "PSD–site-transfer chain",
    "pipeline.target": "Code target spectrum",
    "pipeline.siteParams": "Support-specific parameters",
    "pipeline.initialPsd": "Initial PSD",
    "pipeline.extreme": "Peak-factor approximation",
    "pipeline.crossPsd": "Cross-PSD matrix",
    "pipeline.coherenceWave": "Coherency + wave passage",
    "pipeline.synthesis": "Spectral synthesis",
    "pipeline.cholesky": "Cholesky + random phase",
    "pipeline.iteration": "Spectrum-error iteration",
    "pipeline.tolerance": "5% tolerance + bounds",
    "pipeline.bedrockPsd": "Bedrock PSD",
    "pipeline.ktInverse": "Soil + PGA + duration calibration",
    "pipeline.transfer": "Site transfer functions",
    "pipeline.shPsv": "SH and P–SV",
    "pipeline.spatialCoherence": "Spatial coherency",
    "pipeline.fourComponents": "Four-component synthesis",
    "pipeline.randomPhase": "Random phase",
    "pipeline.integration": "Integration & checks",
    "pipeline.historyPsd": "Histories + PSD",
    "diagnostic.welch": "V2 uses a fixed 512-point Welch window; the current input satisfies the minimum-length requirement.",
    "diagnostic.cholesky": "A numerically stable Cholesky factorization supports the wave-passage-only and uniform-excitation cases.",
    "diagnostic.si": "Code spectra and generated acceleration histories use SI acceleration units (m/s²).",
    "diagnostic.ec8": "The EC8 damping factor uses a decimal damping ratio; η=1.0 at 5% damping.",
    "diagnostic.building": "The long-period branch of the Chinese building spectrum is constrained to nonnegative values.",
    "diagnostic.inverse": "The selected path approximately inverts a response spectrum to a PSD. The mapping is non-unique; verify final target-spectrum error.",
    "diagnostic.kt": "The KT spectrum directly defines the bedrock stochastic process and is the most theoretically closed PSD path.",
    "diagnostic.gamma": "The spectral intensity factor is automatically calibrated from soil class, target PGA, and duration.",
    "diagnostic.waveVelocity": "The apparent velocity for the wave-passage-only model comes from the spatial-layout input and controls support delay and cross-spectrum phase.",
    "diagnostic.unknown": "Pre-run diagnostic",
    "series.default": "Series {index}",
    "series.noData": "No plottable data",
    "series.target": "{site} target",
    "series.simulated": "{site} simulated",
    "series.theoretical": "Theoretical",
    "series.simulatedOnly": "Simulated",
    "series.noSelection": "No items selected",
    "component.base": "Bedrock motion",
    "component.sh": "Surface SH",
    "component.psvh": "Surface P–SV horizontal",
    "component.psvv": "Surface P–SV vertical",
    "file.acceleration": "Acceleration history",
    "file.displacement": "Displacement history",
    "file.spectrum": "Target and simulated response spectra",
    "file.gammaCalibration": "Spectral-intensity calibration",
    "file.coherence": "Spatial coherency",
    "file.mat": "Complete MATLAB results",
    "file.config": "Input parameters",
    "file.log": "Calculation log",
    "file.theoreticalPsd": "Theoretical PSD",
    "file.simulatedPsd": "Simulated PSD",
    "file.quality": "Ground-motion quality metrics",
    "toast.reset": "P_RS_V2, p_simu0_v2, and the custom bedrock defaults restored",
    "toast.recordsImported": "Imported real records for {count} component(s)",
    "error.recordCount": "Select 1–3 real ground-motion files",
    "error.towerCount": "The current model must contain 2–8 valid towers",
    "error.http": "Request failed: HTTP {status}"
  };

  Object.assign(ZH, {
    "method.imported": "真实地震动记录", "method.importedSub": "实测记录与频谱分析",
    "records.preview": "导入实测记录后，显示加速度时程、所选阻尼比下的加速度反应谱和傅里叶幅值谱。不生成模拟时程或理论相干曲线。",
    "field.recordDamping": "反应谱阻尼比",
    "result.measuredResponse": "{name} · 实测加速度反应谱（阻尼比 {damping}%）",
    "result.otherMethod": "当前项目未保存“{method}”的结果。已有结果仅在其对应的来源界面显示。",
    "source.loaded": "当前项目时程来源：{source}", "source.response": "模拟地震动（反应谱法）", "source.psd": "模拟地震动（功率谱法）", "source.imported": "实测地震记录",
    "source.savedFiles": "项目已保存：{names}", "series.measured": "实测", "result.measuredPsd": "{name} · 实测功率谱密度",
    "result.fourier": "傅里叶幅值谱", "result.estimatedPsd": "时程功率谱密度", "chart.fourierAmplitude": "傅里叶幅值 (m/s²)",
  });
  Object.assign(EN, {
    "method.imported": "Real earthquake records", "method.importedSub": "Measured records and spectral analysis",
    "records.preview": "Import measured records to display acceleration histories, acceleration response spectra at the selected damping ratio, and Fourier amplitude spectra. No simulated histories or theoretical coherence curves are generated.",
    "field.recordDamping": "Response-spectrum damping ratio",
    "result.measuredResponse": "{name} · Measured acceleration response spectrum ({damping}% damping)",
    "result.otherMethod": "The current project has no saved results for {method}. Existing results are displayed only under their corresponding source method.",
    "source.loaded": "Current project history source: {source}", "source.response": "Simulated ground motion (response spectrum)", "source.psd": "Simulated ground motion (PSD)", "source.imported": "Measured earthquake records",
    "source.savedFiles": "Saved in project: {names}", "series.measured": "Measured", "result.measuredPsd": "{name} · Measured PSD",
    "result.fourier": "Fourier amplitude spectrum", "result.estimatedPsd": "Time-history PSD", "chart.fourierAmplitude": "Fourier amplitude (m/s²)",
  });

  const TRADITIONAL_PHRASES = [
    ["源程序", "原始程式"], ["程序", "程式"], ["软件", "軟體"], ["文件", "檔案"],
    ["计算机", "電腦"], ["默认", "預設"], ["信息", "資訊"], ["支持", "支援"], ["文档", "文件"],
    ["水平比", "水平比"], ["场点", "場點"], ["场地", "場地"], ["反应谱", "反應譜"],
    ["功率谱", "功率譜"], ["时程", "時程"], ["相干", "同調"], ["随机", "隨機"],
    ["基岩", "基岩"], ["剖面", "剖面"], ["项目", "專案"], ["质量", "品質"],
    ["工作区", "工作區"], ["理论评估", "理論評估"], ["采用", "採用"], ["非均匀", "非均勻"],
    ["均匀", "均勻"], ["矩阵", "矩陣"], ["条件", "條件"], ["概率", "機率"],
    ["代码", "程式碼"], ["记录", "記錄"], ["数据", "資料"], ["对应", "對應"]
    ,["恢复", "恢復"], ["设置", "設定"], ["相邻", "相鄰"], ["采样", "取樣"],
    ["中国", "中國"], ["桥梁", "橋梁"], ["建筑", "建築"], ["浅层土", "淺層土"],
    ["软土", "軟土"], ["频率分辨率", "頻率解析度"], ["弹性", "彈性"], ["类型", "類型"],
    ["预览", "預覽"], ["量纲", "量綱"], ["诊断", "診斷"], ["当前", "目前"],
    ["算法", "演算法"], ["计算链", "計算鏈"], ["特征值", "特徵值"], ["约束", "約束"],
    ["确定性", "確定性"], ["兼容", "相容"], ["控制", "控制"], ["制造", "製造"],
    ["自定义", "自訂"], ["软黏土", "軟黏土"]
  ];
  const TRADITIONAL_CHARS = {
    "计":"計","算":"算","参":"參","数":"數","与":"與","应":"應","谱":"譜","拟":"擬","间":"間","层":"層","语":"語","简":"簡","体":"體","检":"檢","查":"查","连":"連","接":"接","设":"設","置":"置","恢":"恢","复":"復","默":"預","认":"認","标":"標","场":"場","输":"輸","频":"頻","带":"帶","长":"長","个":"個","总":"總","机":"機","强":"強","衰":"衰","减":"減","稳":"穩","增":"增","终":"終","络":"絡","结":"結","果":"果","离":"離","散":"散","值":"值","维":"維","点":"點","动":"動","时":"時","历":"歷","论":"論","审":"審","规":"規","范":"範","转":"轉","换":"換","误":"誤","差":"差","迭":"迭","径":"徑","线":"線","显":"顯","开":"開","闭":"閉","类":"類","别":"別","属":"屬","据":"據","导":"導","质":"質","围":"圍","优":"優","选":"選","议":"議","图":"圖","称":"稱","态":"態","务":"務","队":"隊","异":"異","载":"載","读":"讀","写":"寫","约":"約","独":"獨","实":"實","验":"驗","际":"際","极":"極","负":"負","从":"從","过":"過","滤":"濾","损":"損","函":"函","构":"構","传":"傳","递":"遞","学":"學","仅":"僅","为":"為","这":"這","还":"還","变":"變","发":"發","现":"現","项":"項","获":"獲","础":"礎","则":"則","边":"邊","对":"對","进":"進","处":"處","满":"滿","积":"積","断":"斷","证":"證","号":"號","较":"較","横":"橫","纵":"縱","竖":"豎","宽":"寬","启":"啟","录":"錄","残":"殘","节":"節","华":"華","产":"產","请":"請","错":"錯","热":"熱","测":"測","绘":"繪","广":"廣","义":"義","无":"無","专":"專","单":"單","毕":"畢","临":"臨","统":"統","区":"區","评":"評","采":"採","经":"經","阵":"陣","给":"給","条":"條","适":"適","弹":"彈","绕":"繞","码":"碼","两":"兩","阶":"階","刚":"剛","叠":"疊","轭":"軛","运":"運","继":"繼","续":"續","会":"會","内":"內","组":"組","装":"裝","将":"將","侧":"側","于":"於","补":"補","齐":"齊","后":"後","征":"徵","概":"概","并":"並","敛":"斂","环":"環","峡":"峽","释":"釋","关":"關","须":"須","记":"記","严":"嚴","赖":"賴","种":"種","该":"該","调":"調","复":"複","状":"狀","划":"劃","说":"說","众":"眾","虑":"慮","据":"據","权":"權","达":"達","达":"達","齐":"齊","产":"產"
  };

  function toTraditional(value) {
    let result = String(value);
    TRADITIONAL_PHRASES.forEach(([source, target]) => { result = result.split(source).join(target); });
    return Array.from(result).map((char) => TRADITIONAL_CHARS[char] || char).join("");
  }

  Object.assign(ZH, {
    "geometry.pair": "塔位对", "geometry.physical": "实际间距 / m",
    "geometry.projection": "投影距离 / m", "geometry.delay": "相邻到达时差 / s",
    "geometry.uniform": "完全相干：不采用时差",
    "geometry.projectionHelp": "自动填入沿传播方向的有符号投影距离；允许为零或负值。真实塔间距另用于相干衰减。",
    "geometry.totalProjection": "总投影 {length} m",
    "geometry.invalidNames": "塔位名称必须唯一",
    "coordinate.linked": "在本空间布置中设置并自动保存；加载坐标轴与传播方向角相互独立。",
    "loading.automatic": "模拟时程按场点与塔位自动分配，加载系数为 1，不重复施加目标谱比例。真实记录需手工对应。",
    "response.guideDescription": "独立 HTML 阅读页：分段公式、谱形示意、参数表、单位、输入步骤与适用边界；无需联网即可查看正文。",
    "field.principalAzimuth": "加载主轴方位角 / °",
    "field.characteristicPeriod": "特征周期 Tg / s", "field.importanceFactor": "重要性系数 Ci",
    "field.siteFactor": "场地系数 Cs", "field.alphaMax": "最大地震影响系数 αmax（无量纲）",
    "response.ratioHelp": "XYZ 比例只控制反应谱目标强度，不保证最终 PGA 比；功率谱法不再额外应用这组比例。",
    "response.horizontalTarget": "水平目标谱 / 基础谱",
    "response.verticalTarget": "独立竖向目标谱",
    "response.nationalAnnex": "手动覆盖国家附录谱形参数",
    "response.copyFirst": "复制第一场点参数",
    "response.verticalScaled": "水平谱比例（研究假设 / 旧版兼容）",
    "response.verticalEc8": "EC8 独立竖向弹性谱",
    "response.verticalCustom": "手动指定竖向目标谱",
    "response.verticalTemplate": "竖向谱参数模板",
    "response.verticalHelp": "XYZ 比例在匹配前作用于选定目标谱；独立竖向谱的 Z 比例默认取 1。必须根据工程依据确认竖向谱。",
    "response.matchingSettings": "匹配控制与统一阻尼",
    "response.uniformDamping": "统一设置各场点谱阻尼比（小数）",
    "field.probability": "不超越概率", "field.iterations": "匹配迭代次数",
    "response.definition1": "JTG/T 2231-01—2020 设计加速度反应谱：输入基本地震动加速度 A/g（当前 PGA 字段）、Tg、Ci、Cs 和阻尼比；桥梁分类不能直接套用于输电塔。",
    "response.definition2": "GB/T 50011-2010（2024年版）水平谱表达式：αmax 不是 PGA。根据设防地震水准、场地类别和设计地震分组确定 αmax 与 Tg；长周期超出规范范围需专门研究。",
    "response.definition3": "EN 1998-1:2004 弹性谱：ag 为已计入重要性系数的设计地震加速度，单位 g。场地类别和 Type 决定默认 S、TB、TC、TD；国家附录可覆盖。不是按 q 折减的设计谱。",
    "response.definition4": "历史澳新经验谱模板，不等同于完整 AS 1170.4 或 NZS 1170.5 规范实现；谱形按原算法固定为 5% 阻尼，不能仅凭 PGA 用于规范验算。",
    "response.nz": "历史澳新经验谱模板（非完整规范）",
    "result.parametersChanged": "参数已改变。下方仍为原已保存时程的结果；重新生成后才会更新。",
    "result.componentPga": "最终加载分量 PGA / g",
    "psd.componentBasis": "输出分量：X 为 P–SV 平面内水平分量，Y 为 SH 横向分量，Z 为 P–SV 竖向分量。加载轴在荷载模块指定并保存，传播方向角不自动旋转加载轴。",
    "response.codeGuidance": "规范与参数取值说明",
    "response.codeSource": "查看规范依据",
    "response.inputCaution": "提示不自动改写当前工程参数。ζ 用小数；加速度以 g 输入、以 m/s² 输出。目标谱阻尼与结构分析阻尼分别设置。XYZ 比例仅作用于反应谱目标，不再次用于逐塔加载；逐塔系数默认 1。长周期超出规范适用范围需专门研究。",
    "response.codeHint1": "JTG/T 2231-01—2020 §5.2：T0=0.1 s；Smax=2.5 Ci Cs Cd A；Cd=max[1+(0.05−ζ)/(0.08+1.6ζ),0.55]。Ci 按桥梁类别与 E1/E2 查表（A 类 1.0/1.7，普通 B 类 0.43/1.3；特定公路等级 B 类另有规定）。Cs、Tg 按场地、基本加速度、分区及水平/竖向查表；例如 II 类水平 Cs=1。PGA 字段表示 A/g，不是模拟时程峰值。水平谱上升段、平台段及 Tg/T 下降段适用于规范给定的 10 s 范围；竖向参数不能直接沿用水平参数。",
    "response.codeHint2": "GB/T 50011—2010（2024）§5.1：αmax 为无量纲地震影响系数，不等于 PGA/g。基本加速度为 0.05/0.10/0.15/0.20/0.30/0.40 g 时，多遇 αmax=0.04/0.08/0.12/0.16/0.24/0.32，罕遇=0.28/0.50/0.72/0.90/1.20/1.40。I0/I1/II/III/IV 场地的 Tg：第一组 0.20/0.25/0.35/0.45/0.65 s；第二组 0.25/0.30/0.40/0.55/0.75 s；第三组 0.30/0.35/0.45/0.65/0.90 s。罕遇计算 Tg 增加 0.05 s。基准 ζ=0.05；程序按实际 ζ 修正谱形并将 α 乘以重力加速度。通常谱段至 6 s；该水平谱不自动构成竖向规范谱。",
    "response.codeHint3": "EN 1998-1:2004 §3.2.2 弹性谱：ag=γI agR；η=max[sqrt(10/(5+100ζ)),0.55]，基准 ζ=0.05，水平平台系数 2.5。A–E 场地与 Type 1/2 的 S、TB、TC、TD 采用推荐表，已显示于各场点参数卡；国家附录可手动覆盖。Type 1/2 的推荐竖向 avg/ag=0.90/0.45，TBv=0.05 s、TCv=0.15 s、TDv=1.0 s，竖向平台系数 3.0，不乘水平土类 S。ag 不是地表 PGA；这里不是按 q 折减的设计谱。通常加速度表达式至 4 s；长周期需按位移谱规定处理。",
    "psd.legacyScaling": "当前旧结果保留原 XYZ 调幅。重新生成将采用场地传递的物理输出，不再重复应用 XYZ 比例。",
  });
  Object.assign(EN, {
    "geometry.pair": "Tower pair", "geometry.physical": "Physical spacing / m",
    "geometry.projection": "Projected spacing / m", "geometry.delay": "Adjacent arrival delay / s",
    "geometry.uniform": "Fully coherent: delay not applied",
    "geometry.projectionHelp": "Signed distances projected along propagation are filled automatically; zero and negative values are valid. Physical spacing separately controls incoherence decay.",
    "geometry.totalProjection": "Total projection {length} m",
    "geometry.invalidNames": "Tower names must be unique",
    "coordinate.linked": "Set and automatically save here in Spatial Layout; loading axes are independent of wave-propagation azimuth.",
    "loading.automatic": "Simulated supports are automatically assigned to towers with unit loading scales; target-spectrum ratios are not applied again. Real records require manual assignments.",
    "response.guideDescription": "Standalone HTML reader: piecewise equations, spectrum shape, parameter tables, units, input steps and limitations. The document works offline.",
    "field.principalAzimuth": "Loading principal-axis azimuth / deg",
    "field.characteristicPeriod": "Characteristic period Tg / s", "field.importanceFactor": "Importance factor Ci",
    "field.siteFactor": "Site factor Cs", "field.alphaMax": "Maximum seismic influence coefficient alpha_max (dimensionless)",
    "response.ratioHelp": "XYZ ratios scale response-spectrum targets, not guaranteed final PGA ratios. PSD generation does not apply these extra factors.",
    "response.horizontalTarget": "Horizontal / base target spectrum",
    "response.verticalTarget": "Separate vertical target spectrum",
    "response.nationalAnnex": "Override national-annex shape parameters",
    "response.copyFirst": "Copy first support parameters",
    "response.verticalScaled": "Scaled horizontal spectrum (research assumption / legacy)",
    "response.verticalEc8": "EC8 vertical elastic spectrum",
    "response.verticalCustom": "Specify a separate vertical target",
    "response.verticalTemplate": "Vertical-spectrum parameter template",
    "response.verticalHelp": "Ratios act on selected targets before matching. Use Z = 1 by default for a separate vertical target. Confirm the vertical spectrum against project requirements.",
    "response.matchingSettings": "Matching controls and common damping",
    "response.uniformDamping": "Set damping ratio for all support spectra (fraction)",
    "field.probability": "Non-exceedance probability", "field.iterations": "Matching iterations",
    "response.definition1": "JTG/T 2231-01-2020 acceleration spectrum: enter basic acceleration A/g in the PGA field, Tg, Ci, Cs and damping. Bridge classifications do not directly apply to transmission towers.",
    "response.definition2": "GB/T 50011-2010 (2024) horizontal formula: alpha_max is not PGA. Determine alpha_max and Tg from the seismic level, site class and design earthquake group. Periods beyond the code range need a dedicated study.",
    "response.definition3": "EN 1998-1:2004 elastic spectrum: ag in g includes the importance factor. Ground class and Type define default S, TB, TC and TD; national-annex overrides are available. This is not a q-reduced design spectrum.",
    "response.definition4": "Legacy AU/NZ empirical template, not a full AS 1170.4 or NZS 1170.5 implementation. Its original shape is fixed at 5% damping; PGA alone does not establish code compliance.",
    "response.nz": "Legacy AU/NZ empirical template (not full code)",
    "result.parametersChanged": "Parameters have changed. The plots still describe the original saved loading histories; regenerate to update them.",
    "result.componentPga": "Final loading-component PGA / g",
    "psd.componentBasis": "Output basis: X is in-plane P-SV horizontal motion, Y is transverse SH motion, and Z is P-SV vertical motion. Specify and save loading axes in Loads; propagation azimuth does not automatically rotate them.",
    "response.codeGuidance": "Code and parameter guidance",
    "response.codeSource": "Open code reference",
    "response.inputCaution": "Hints do not overwrite project inputs. Damping is a fraction; accelerations enter in g and export in m/s². Spectrum damping and structural damping are separate. XYZ ratios scale response targets only; tower assignment scales default to 1. Periods beyond code scope require a dedicated study.",
    "response.codeHint1": "JTG/T 2231-01-2020 §5.2: T0=0.1 s; Smax=2.5 Ci Cs Cd A; Cd=max[1+(0.05−ζ)/(0.08+1.6ζ),0.55]. Select Ci by bridge class and E1/E2: class A 1.0/1.7; ordinary B 0.43/1.3, with exceptions for specified highway classes. Select Cs and Tg by ground class, basic acceleration, seismic zone and horizontal/vertical direction; horizontal Cs=1 for class II. The PGA field is A/g, not the realized peak. The rising, plateau and Tg/T branches apply within the specified 10 s range. Vertical parameters require their own table values.",
    "response.codeHint2": "GB/T 50011-2010 (2024) §5.1: alpha_max is dimensionless, not PGA/g. For basic acceleration 0.05/0.10/0.15/0.20/0.30/0.40 g, frequent-event maxima are 0.04/0.08/0.12/0.16/0.24/0.32; rare-event maxima 0.28/0.50/0.72/0.90/1.20/1.40. Tg for ground I0/I1/II/III/IV: group 1 0.20/0.25/0.35/0.45/0.65 s; group 2 0.25/0.30/0.40/0.55/0.75 s; group 3 0.30/0.35/0.45/0.65/0.90 s. Add 0.05 s for rare events. Reference damping is 0.05; actual damping modifies the shape, and acceleration equals alpha times gravity. The usual expression ends at 6 s; this horizontal spectrum does not define a code vertical spectrum.",
    "response.codeHint3": "EN 1998-1:2004 §3.2.2 elastic spectrum: ag=γI agR; η=max[sqrt(10/(5+100ζ)),0.55]; reference damping 0.05 and horizontal plateau factor 2.5. Recommended S, TB, TC, TD for grounds A–E and Types 1/2 are shown in each support card; national-annex overrides are available. Recommended vertical avg/ag is 0.90/0.45 for Types 1/2, with TBv=0.05 s, TCv=0.15 s, TDv=1.0 s and plateau factor 3.0; horizontal soil factor S is not applied. ag is not surface PGA. This is not the q-reduced design spectrum. The usual acceleration expression ends at 4 s; longer periods need displacement-spectrum treatment.",
    "psd.legacyScaling": "Existing legacy results retain their XYZ scaling. Regeneration uses the physical site-transfer outputs without extra XYZ factors.",
  });

  const supported = ["zh-CN", "zh-TW", "en"];
  let current = supported.includes(localStorage.getItem("seismic-ui-language")) ? localStorage.getItem("seismic-ui-language") : "zh-CN";

  function interpolate(value, variables = {}) {
    return String(value).replace(/\{(\w+)\}/g, (_, key) => variables[key] ?? `{${key}}`);
  }

  function t(key, variables = {}) {
    const source = current === "en" ? (EN[key] ?? ZH[key]) : ZH[key];
    const value = current === "zh-TW" ? toTraditional(source ?? key) : (source ?? key);
    return interpolate(value, variables);
  }

  function locale() {
    return current === "en" ? "en-US" : current;
  }

  function applyStatic() {
    document.documentElement.lang = current;
    document.title = t("app.title");
    document.querySelectorAll("[data-i18n]").forEach((element) => {
      element.textContent = t(element.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-aria]").forEach((element) => {
      element.setAttribute("aria-label", t(element.dataset.i18nAria));
    });
    document.querySelectorAll("[data-i18n-title]").forEach((element) => {
      element.setAttribute("title", t(element.dataset.i18nTitle));
    });
    const select = document.querySelector("#languageSelect");
    if (select) select.value = current;
  }

  function setLanguage(language) {
    current = supported.includes(language) ? language : "zh-CN";
    localStorage.setItem("seismic-ui-language", current);
    applyStatic();
  }

  const THEORY_ZH = `
    <div class="theory-hero">
      <span class="eyebrow">理论评估</span>
      <h2>V2 多维多点地震动程序合理性审查</h2>
      <p>理论主线采用 Bi 与 Hao（2012）的非均匀场地空间变异地震动框架：基岩随机场经一维 SH/P–SV 波动传递形成地表互谱，再通过谱表示与 FFT 合成多点时程。</p>
      <div class="paper-reference"><b>主要理论依据</b><span>K. Bi and H. Hao, “Modelling and simulation of spatially varying earthquake ground motions at sites with varying conditions,” <i>Probabilistic Engineering Mechanics</i>, 29 (2012), 92–104.</span><a href="https://doi.org/10.1016/j.probengmech.2011.09.002" target="_blank" rel="noreferrer">DOI 10.1016/j.probengmech.2011.09.002 ↗</a></div>
      <div class="verdict-row">
        <div class="verdict valid"><span>成立</span><strong>互谱与谱表示</strong><p>Hermitian 正定互谱矩阵经 Cholesky 分解和独立随机相位合成，可保持给定自谱与互谱。</p></div>
        <div class="verdict conditional"><span>有条件成立</span><strong>一维场地传递</strong><p>适用于水平成层、线性黏弹、小应变传播；不包含不规则地表引起的三维散射与绕射。</p></div>
        <div class="verdict valid"><span>已对应</span><strong>论文—代码映射</strong><p>Simu0_V2 对应论文 PSD 路径，Simu_RS_V2 对应反应谱反演、谱表示和迭代路径。</p></div>
      </div>
    </div>
    <div class="theory-layout">
      <aside class="theory-index">
        <a href="#theory-paper">1. 论文计算框架</a><a href="#theory-wave">2. 波动与场地传递</a><a href="#theory-crosspsd">3. 地表互功率谱</a><a href="#theory-synthesis">4. 谱表示与时程合成</a><a href="#theory-response">5. 反应谱兼容路径</a><a href="#theory-mapping">6. 代码映射</a><a href="#theory-boundary">7. 假设与验算</a><a class="document-link" href="/earthquake/theory.html?lang=${current}" target="_blank">完整 HTML 理论文档 ↗</a>
      </aside>
      <div class="theory-document">
        <section id="theory-paper"><span class="section-number">01</span><h3>Bi–Hao 两阶段理论计算框架</h3>
          <div class="theory-flow"><div><b>1</b><strong>基岩随机场</strong><span>过滤 Tajimi–Kanai PSD 或其他随机衰减模型；经验相干函数描述基岩空间变异。</span></div><i>→</i><div><b>2</b><strong>局部场地传递</strong><span>对各场点剖面分别求解 SH 与耦合 P–SV 一维动力刚度方程。</span></div><i>→</i><div><b>3</b><strong>地表互谱矩阵</strong><span>以各场点传递函数共同修正自谱、互谱、相位差与地表相干性。</span></div><i>→</i><div><b>4</b><strong>谱表示合成</strong><span>逐频 Cholesky 分解、随机相位叠加、共轭对称和 IFFT。</span></div><i>→</i><div><b>5</b><strong>非平稳与校核</strong><span>乘确定性包络；检查 PSD/反应谱、相干性和强度指标，必要时迭代。</span></div></div>
          <p>论文强调：不同支承位置的土层条件不同时，地表运动不能继续假设具有相同 PSD 或相同反应谱。基岩输入可具有相同强度，但局部传递函数会使地表频谱和相位产生显著差异。</p>
        </section>
        <section id="theory-wave"><span class="section-number">02</span><h3>一维 SH 与 P–SV 波动传递</h3><p>论文采用 Wolf 的一维波动理论。入射波在基岩—土层界面具有给定入射角，进入土层后按水平成层模型传播。SH 波控制面外运动；P 与 SV 波耦合控制面内水平和竖向运动。各土层动力刚度与基岩边界组装为总体系：</p><div class="equation">[S<sub>SH</sub>(ω)]{u<sub>SH</sub>}={P<sub>SH</sub>}　；　[S<sub>P–SV</sub>(ω)]{u<sub>P–SV</sub>}={P<sub>P–SV</sub>}</div><p>逐频求解得到各场点地表/基岩复传递函数 H<sub>j</sub>(iω)。其幅值描述放大与滤波，其相角同时改变不同场点的相位差。</p></section>
        <section id="theory-crosspsd"><span class="section-number">03</span><h3>地表自谱与互功率谱矩阵</h3><p>论文式（5）将基岩 PSD、基岩相干函数和两侧局部场地传递函数组合：</p><div class="equation">S<sub>jj</sub>(ω)=|H<sub>j</sub>(iω)|²S<sub>g</sub>(ω)<br>S<sub>jk</sub>(iω)=H<sub>j</sub>(iω)H<sub>k</sub><sup>*</sup>(iω)S<sub>g</sub>(ω)γ<sub>j′k′</sub>(d,iω)</div><p>这一步是非均匀场地框架的核心。不同 H<sub>j</sub> 不仅改变各点强度与频率成分，也会使地表相干损失通常大于基岩相干损失。忽略场地效应时 H<sub>j</sub>=1，模型退化为仅由相干函数控制的均匀场地多点模拟。</p></section>
        <section id="theory-synthesis"><span class="section-number">04</span><h3>Cholesky 谱表示、FFT 与非平稳化</h3><p>论文式（6）—（14）构造 Hermitian 正定矩阵 S(iω)，并作分解：</p><div class="equation">S(iω<sub>n</sub>)=L(iω<sub>n</sub>)L<sup>H</sup>(iω<sub>n</sub>)</div><p>每个输出场点的 Fourier 系数由 L 的幅值、相角和相互独立的均匀随机相位组合。补齐共轭频率后 IFFT 得到实值平稳时程 u<sub>j</sub>(t)，再乘包络 ζ(t) 得到 f<sub>j</sub>(t)=ζ(t)u<sub>j</sub>(t)。修正版对半正定互谱矩阵增加特征值下限正则化，属于有限精度下的数值稳定措施。</p></section>
        <section id="theory-response"><span class="section-number">05</span><h3>设计反应谱到 PSD 及迭代匹配</h3><p>论文式（16）采用 Kaul 极值概率近似，由目标加速度反应谱估计初始 PSD：</p><div class="equation">S(ω)=−ξR<sub>SA</sub>²(ω) / {πω ln[−π ln(p)/(ωT)]}，p≥0.85</div><p>若模拟谱不满足目标，按 [R<sub>target</sub>/R<sub>sim</sub>]² 修正 PSD 并重新合成。论文算例通常经 2–3 次迭代得到较好匹配；这不是数学唯一映射。WebUI 使用 5% 频带内最大相对误差作为停止条件，并对修正因子限幅。</p></section>
        <section id="theory-mapping"><span class="section-number">06</span><h3>论文公式与 WebUI 数值内核映射</h3><table class="audit-table"><thead><tr><th>论文环节</th><th>WebUI / MATLAB 实现</th><th>状态</th></tr></thead><tbody><tr><td>过滤 Tajimi–Kanai 基岩 PSD，式（17）</td><td>Simu0_V2 / S00</td><td><span class="severity medium">对应</span></td></tr><tr><td>SH、P–SV 动力刚度与传递函数，式（2）—（4）</td><td>H_SH0、H_PSV</td><td><span class="severity medium">对应并修正组装</span></td></tr><tr><td>地表自谱/互谱，式（5）—（6）</td><td>S1–S4、Gama、HSH/HPSV</td><td><span class="severity medium">对应</span></td></tr><tr><td>Cholesky 谱表示和 FFT，式（7）—（13）</td><td>stable_chol、A0/U0、IFFT</td><td><span class="severity medium">对应并稳定化</span></td></tr><tr><td>包络非平稳化，式（14）</td><td>sai0</td><td><span class="severity medium">对应</span></td></tr><tr><td>反应谱—PSD 与迭代，式（16）</td><td>Simu_RS_V2 / spec / respec</td><td><span class="severity medium">对应并增加收敛控制</span></td></tr></tbody></table></section>
        <section id="theory-boundary"><span class="section-number">07</span><h3>论文假设、程序边界与必要验算</h3><ul class="boundary-list"><li>一维理论忽略不规则峡谷表面的三维散射、绕射和侧向非均匀性；不能将其解释为完整三维场地反应。</li><li>土层按线性黏弹、小应变和水平成层处理；不含模量退化、应变相关阻尼、液化和永久变形。</li><li>确定性包络使最终过程非平稳，乘包络后不再严格保持原平稳 PSD，必须对最终记录复核。</li><li>反应谱到 PSD 的反演依赖窄带极值近似、阻尼、持续时间和概率系数，映射非唯一。</li><li>工程使用前检查各场点 PSD/反应谱误差、互谱与相干性、PGA/PGV/PGD、Arias 强度、持续时间、基线和多随机种子稳定性。</li></ul></section>
      </div>
    </div>`;

  const THEORY_EN = `
    <div class="theory-hero"><span class="eyebrow">THEORETICAL ASSESSMENT</span><h2>Rationality review of the V2 multidimensional multi-support ground-motion model</h2><p>The theoretical chain follows Bi and Hao (2012): a bedrock random field is propagated through support-specific 1D SH/P–SV site models, assembled into a surface cross-PSD matrix, and synthesized by spectral representation and FFT.</p><div class="paper-reference"><b>Primary theoretical reference</b><span>K. Bi and H. Hao, “Modelling and simulation of spatially varying earthquake ground motions at sites with varying conditions,” <i>Probabilistic Engineering Mechanics</i>, 29 (2012), 92–104.</span><a href="https://doi.org/10.1016/j.probengmech.2011.09.002" target="_blank" rel="noreferrer">DOI 10.1016/j.probengmech.2011.09.002 ↗</a></div><div class="verdict-row"><div class="verdict valid"><span>Valid</span><strong>Cross spectra and spectral representation</strong><p>Cholesky factorization and independent random phases preserve the specified auto- and cross-spectral structure.</p></div><div class="verdict conditional"><span>Conditionally valid</span><strong>One-dimensional site transfer</strong><p>Applicable to horizontally layered, linear viscoelastic, small-strain propagation; it excludes 3D scattering and diffraction from irregular terrain.</p></div><div class="verdict valid"><span>Mapped</span><strong>Paper-to-code correspondence</strong><p>Simu0_V2 implements the PSD route; Simu_RS_V2 implements spectrum-to-PSD inversion, synthesis, and iteration.</p></div></div></div>
    <div class="theory-layout"><aside class="theory-index"><a href="#theory-paper">1. Paper framework</a><a href="#theory-wave">2. Wave and site transfer</a><a href="#theory-crosspsd">3. Surface cross PSD</a><a href="#theory-synthesis">4. Spectral synthesis</a><a href="#theory-response">5. Response-spectrum route</a><a href="#theory-mapping">6. Code mapping</a><a href="#theory-boundary">7. Assumptions & checks</a><a class="document-link" href="/earthquake/theory.html?lang=en" target="_blank">Full HTML theory document ↗</a></aside><div class="theory-document">
      <section id="theory-paper"><span class="section-number">01</span><h3>Bi–Hao two-stage calculation framework</h3><div class="theory-flow"><div><b>1</b><strong>Bedrock random field</strong><span>Filtered Tajimi–Kanai PSD or another stochastic attenuation model; empirical coherency describes bedrock spatial variation.</span></div><i>→</i><div><b>2</b><strong>Local site transfer</strong><span>Solve 1D SH and coupled P–SV dynamic-stiffness equations for each support profile.</span></div><i>→</i><div><b>3</b><strong>Surface cross-PSD matrix</strong><span>Support-specific transfer functions jointly modify spectra, phase differences, and surface coherency.</span></div><i>→</i><div><b>4</b><strong>Spectral synthesis</strong><span>Frequency-wise Cholesky factorization, random phases, conjugate symmetry, and IFFT.</span></div><i>→</i><div><b>5</b><strong>Nonstationarity & checks</strong><span>Apply an envelope; verify PSD/response spectra, coherency, and intensity measures; iterate when required.</span></div></div><p>When soil profiles vary between supports, surface motions cannot be assumed to share the same PSD or response spectrum. Equal-intensity bedrock inputs may produce materially different surface frequency contents and phases.</p></section>
      <section id="theory-wave"><span class="section-number">02</span><h3>One-dimensional SH and P–SV wave transfer</h3><p>The paper adopts Wolf’s 1D wave-propagation formulation. SH waves govern out-of-plane motion, while coupled P and SV waves govern in-plane horizontal and vertical motion. Layer and half-space dynamic stiffnesses are assembled as</p><div class="equation">[S<sub>SH</sub>(ω)]{u<sub>SH</sub>}={P<sub>SH</sub>}　;　[S<sub>P–SV</sub>(ω)]{u<sub>P–SV</sub>}={P<sub>P–SV</sub>}</div><p>Frequency-by-frequency solutions give the complex surface-to-bedrock transfer function H<sub>j</sub>(iω) for every support.</p></section>
      <section id="theory-crosspsd"><span class="section-number">03</span><h3>Surface auto- and cross-power spectra</h3><p>Equation (5) combines the bedrock PSD, bedrock coherency, and the two local transfer functions:</p><div class="equation">S<sub>jj</sub>(ω)=|H<sub>j</sub>(iω)|²S<sub>g</sub>(ω)<br>S<sub>jk</sub>(iω)=H<sub>j</sub>(iω)H<sub>k</sub><sup>*</sup>(iω)S<sub>g</sub>(ω)γ<sub>j′k′</sub>(d,iω)</div><p>Different transfer functions alter intensity, frequency content, phase differences, and surface coherency. If H<sub>j</sub>=1, the model reduces to uniform-site simulation controlled only by bedrock coherency.</p></section>
      <section id="theory-synthesis"><span class="section-number">04</span><h3>Cholesky spectral representation, FFT, and modulation</h3><p>Equations (6)–(14) form a Hermitian positive-definite matrix and factor it as</p><div class="equation">S(iω<sub>n</sub>)=L(iω<sub>n</sub>)L<sup>H</sup>(iω<sub>n</sub>)</div><p>Fourier coefficients combine the magnitude and phase of L with independent uniform random phases. Conjugate completion and IFFT produce real stationary histories u<sub>j</sub>(t); multiplication by ζ(t) gives f<sub>j</sub>(t)=ζ(t)u<sub>j</sub>(t). The corrected implementation adds an eigenvalue floor for finite-precision stability.</p></section>
      <section id="theory-response"><span class="section-number">05</span><h3>Design-response-spectrum inversion and iteration</h3><p>Equation (16), based on Kaul’s peak-factor approximation, estimates an initial PSD:</p><div class="equation">S(ω)=−ξR<sub>SA</sub>²(ω) / {πω ln[−π ln(p)/(ωT)]},　p≥0.85</div><p>If the simulated spectrum is unsatisfactory, the PSD is multiplied by [R<sub>target</sub>/R<sub>sim</sub>]² and regenerated. The paper reports good agreement after about 2–3 iterations in its examples; the mapping is not mathematically unique. The WebUI uses a 5% maximum in-band relative-error stopping rule and bounded corrections.</p></section>
      <section id="theory-mapping"><span class="section-number">06</span><h3>Mapping from paper equations to the numerical kernel</h3><table class="audit-table"><thead><tr><th>Paper stage</th><th>WebUI / MATLAB implementation</th><th>Status</th></tr></thead><tbody><tr><td>Filtered Tajimi–Kanai bedrock PSD, Eq. (17)</td><td>Simu0_V2 / S00</td><td><span class="severity medium">Mapped</span></td></tr><tr><td>SH and P–SV dynamic stiffness, Eqs. (2)–(4)</td><td>H_SH0, H_PSV</td><td><span class="severity medium">Mapped; assembly corrected</span></td></tr><tr><td>Surface auto/cross PSD, Eqs. (5)–(6)</td><td>S1–S4, Gama, HSH/HPSV</td><td><span class="severity medium">Mapped</span></td></tr><tr><td>Cholesky representation and FFT, Eqs. (7)–(13)</td><td>stable_chol, A0/U0, IFFT</td><td><span class="severity medium">Mapped and stabilized</span></td></tr><tr><td>Envelope modulation, Eq. (14)</td><td>sai0</td><td><span class="severity medium">Mapped</span></td></tr><tr><td>Spectrum-to-PSD and iteration, Eq. (16)</td><td>Simu_RS_V2 / spec / respec</td><td><span class="severity medium">Mapped; convergence control added</span></td></tr></tbody></table></section>
      <section id="theory-boundary"><span class="section-number">07</span><h3>Paper assumptions, implementation limits, and required checks</h3><ul class="boundary-list"><li>The 1D theory excludes 3D scattering, diffraction, and lateral heterogeneity caused by irregular canyon geometry.</li><li>Layers are linear viscoelastic, horizontally stratified, and small-strain; modulus degradation, strain-dependent damping, liquefaction, and permanent deformation are excluded.</li><li>Envelope modulation makes the final process nonstationary, so its final PSD and spectra must be rechecked.</li><li>Response-spectrum-to-PSD inversion depends on the narrow-band peak approximation, damping, duration, and probability coefficient and is non-unique.</li><li>Engineering use requires checks of support-specific PSD/response-spectrum error, cross spectra, coherency, PGA/PGV/PGD, Arias intensity, duration, baseline, and multi-seed stability.</li></ul></section>
    </div></div>`;

  function renderTheory(root) {
    if (!root) return;
    const html = current === "en" ? THEORY_EN : (current === "zh-TW" ? toTraditional(THEORY_ZH) : THEORY_ZH);
    root.innerHTML = html.replace(/\/earthquake\/theory\.html\?lang=[^\"']+/g, `/earthquake/theory.html?lang=${current}`);
  }

  function translateServerMessage(message) {
    const text = String(message || "");
    const chineseErrors = {
      "Iteration count must be an integer": "迭代次数必须为整数",
      "Response-spectrum parameters must be objects": "反应谱参数必须为对象",
      "EC8 periods must satisfy TB <= TC <= TD": "EC8 谱周期必须满足 TB ≤ TC ≤ TD",
      "Vertical periods must satisfy TB <= TC <= TD": "竖向谱周期必须满足 TB ≤ TC ≤ TD",
      "Invalid vertical response-spectrum mode": "竖向反应谱模式无效",
      "EC8 vertical spectrum requires the EC8 horizontal spectrum": "EC8 竖向谱要求选择 EC8 水平谱",
      "Custom vertical spectra must match the support count": "自定义竖向谱必须与场点数量一致",
      "The legacy AU/NZ template only defines a 5% damping target shape": "历史澳新模板仅定义了 5% 阻尼的目标谱形",
    };
    if (current === "zh-CN") return chineseErrors[text] || text;
    if (current === "zh-TW") return toTraditional(chineseErrors[text] || text);
    const exact = {
      "请求体必须为 JSON 对象": "The request body must be a JSON object.",
      "计算方法必须为 response 或 psd": "The calculation method must be response or psd.",
      "缺少公共参数": "Common parameters are missing.",
      "相邻场点距离必须包含 1–7 个数值": "Adjacent support distances must contain 1–7 numeric values.",
      "场点来源必须为手工距离或塔位坐标": "The support source must be manual distances or tower coordinates.",
      "自动塔位坐标必须包含 2–8 个场点": "Automatic tower coordinates must contain 2–8 supports.",
      "相邻塔位的平面距离必须大于 0.001 m": "The plan distance between adjacent towers must exceed 0.001 m.",
      "加载分量数必须为 1、2 或 3": "The loading component count must be 1, 2, or 3.",
      "方向强度比例格式错误": "The directional intensity-ratio format is invalid.",
      "加载坐标系必须为 global、tower_local 或 seismic_principal": "The loading coordinate system must be global, tower_local, or seismic_principal.",
      "真实地震动必须包含 1–3 个文件": "Real ground motion must contain 1–3 files.",
      "真实地震动单位仅支持 m/s²、g、cm/s² 或 Gal": "Real-record units are limited to m/s², g, cm/s², or Gal.",
      "真实地震动比例系数必须为非零有限数值": "The real-record scale factor must be finite and nonzero.",
      "V2 内核要求采样频率为整数": "The V2 kernel requires an integer sampling frequency.",
      "采样频率与持续时间的乘积必须为整数": "Sampling frequency multiplied by duration must be an integer.",
      "时程点数不得少于 512；原程序的相干分析窗长固定为 512": "At least 512 time-history points are required because the coherency-analysis window is fixed at 512.",
      "相干函数类型必须为 1–5": "The coherency-function type must be in the range 1–5.",
      "随机种子必须位于 [0, 2147483647]": "The random seed must lie in [0, 2147483647].",
      "缺少反应谱参数": "Response-spectrum parameters are missing.",
      "缺少功率谱参数": "PSD parameters are missing.",
      "自动谱强度标定采用 25 Hz 积分上限；功率谱法要求采样频率不低于 100 Hz": "Automatic spectral-intensity calibration integrates to 25 Hz; PSD mode requires a sampling frequency of at least 100 Hz.",
      "基岩谱参数格式错误": "The bedrock-spectrum parameter format is invalid.",
      "请求体为空或超过 5 MB": "The request body is empty or exceeds 5 MB.",
      "未检测到 MATLAB。设置 MATLAB_EXE 后重启服务。": "MATLAB was not detected. Set MATLAB_EXE and restart the service."
    };
    if (exact[text]) return exact[text];
    let result = text
      .replace(/反应谱参数必须与\s*(\d+)\s*个场点一一对应/g, "Response-spectrum parameters must correspond one-to-one with $1 supports")
      .replace(/场地剖面必须与\s*(\d+)\s*个场点一一对应/g, "Site profiles must correspond one-to-one with $1 supports")
      .replace(/场点\s*(\d+)\s*必须包含 1–11 个土层及末行基岩/g, "Support $1 must contain 1–11 soil layers followed by one bedrock row")
      .replace(/第\s*(\d+)\s*个相邻距离/g, "Adjacent distance $1")
      .replace(/场点\s*(\d+)\s*反应谱/g, "Support $1 response spectrum ")
      .replace(/场点\s*(\d+)\s*第\s*(\d+)\s*层/g, "Support $1 layer $2 ")
      .replace(/采样频率/g, "Sampling frequency")
      .replace(/加载主轴方位角/g, "Loading principal-axis azimuth")
      .replace(/传播方向角/g, "Propagation azimuth")
      .replace(/谱强度参考值/g, "Reference spectral intensity")
      .replace(/持续时间/g, "Duration")
      .replace(/低截止频率/g, "Lower cutoff frequency")
      .replace(/高截止频率/g, "Upper cutoff frequency")
      .replace(/强震起始时刻/g, "Strong-motion start time")
      .replace(/强震结束时刻/g, "Strong-motion end time")
      .replace(/衰减系数/g, "Decay coefficient")
      .replace(/相干函数类型/g, "Coherency-function type")
      .replace(/随机种子/g, "Random seed")
      .replace(/总体阻尼比/g, "Overall damping ratio")
      .replace(/不超越概率/g, "Non-exceedance probability")
      .replace(/迭代次数/g, "Iteration count")
      .replace(/入射角/g, "Incident angle")
      .replace(/竖向\/水平比/g, "Vertical/horizontal ratio")
      .replace(/剪切模量/g, "shear modulus")
      .replace(/重度/g, "unit weight")
      .replace(/厚度/g, "thickness")
      .replace(/泊松比/g, "Poisson ratio")
      .replace(/阻尼比/g, "damping ratio")
      .replace(/特征周期/g, "characteristic period")
      .replace(/重要性系数/g, "importance factor")
      .replace(/场地系数/g, "site factor")
      .replace(/最大影响系数/g, "maximum influence coefficient")
      .replace(/设计地震加速度/g, "design ground acceleration")
      .replace(/场地类别/g, "site class")
      .replace(/地震类型/g, "earthquake type")
      .replace(/KT 谱场地圆频率/g, "KT site circular frequency")
      .replace(/KT 谱场地阻尼比/g, "KT site damping ratio")
      .replace(/KT 谱高通圆频率/g, "KT high-pass circular frequency")
      .replace(/KT 谱高通阻尼比/g, "KT high-pass damping ratio")
      .replace(/KT 谱强度因子 Γ/g, "KT spectral intensity factor Γ")
      .replace(/必须为有限数值/g, " must be a finite number")
      .replace(/必须为数值/g, " must be numeric")
      .replace(/必须位于/g, " must lie in")
      .replace(/格式错误/g, "has an invalid format")
      .replace(/未知反应谱类型/g, "Unknown response-spectrum type")
      .replace(/未知基岩功率谱类型/g, "Unknown bedrock PSD type");
    return result;
  }

  window.I18n = { t, locale, current: () => current, setLanguage, applyStatic, renderTheory, translateServerMessage, toTraditional };
})();

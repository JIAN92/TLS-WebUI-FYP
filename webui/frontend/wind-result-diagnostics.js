/* Task-bound wind spectra. The backend performs every numerical estimate. */
(() => {
  let result=null,source={},sequence=0,controller=null;
  const el=id=>document.getElementById(id);
  const say=(cn,en,tw=cn)=>languageText(cn,en,tw);
  const n=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?Number(value).toPrecision(5):'—';
  const label=(id,cn,en,tw)=>`<span data-wd-label="${id}">${say(cn,en,tw)}</span>`;
  const labels={pair:['对比点','Comparison point','對比點'],start:['起始时间 s','Start time s','起始時間 s'],end:['结束时间 s','End time s','結束時間 s'],advanced:['谱诊断设置','Spectral diagnostic settings','譜診斷設定'],psdL:['PSD 分段点数（0：自动）','PSD segment samples (0: auto)','PSD 分段點數（0：自動）'],cohL:['相干分段点数（0：自动）','Coherence segment samples (0: auto)','相干分段點數（0：自動）'],method:['PSD 方法','PSD method','PSD 方法'],pmin:['PSD 下限 Hz（空：自动）','PSD minimum Hz (blank: auto)','PSD 下限 Hz（空：自動）'],pmax:['PSD 上限 Hz（空：自动）','PSD maximum Hz (blank: auto)','PSD 上限 Hz（空：自動）'],cmax:['相干上限 Hz（空：自动）','Coherence maximum Hz (blank: auto)','相干上限 Hz（空：自動）'],reset:['恢复自动设置','Reset automatic settings','恢復自動設定']};
  const messages={
    coherence_resolution_insufficient:['当前时长无法兼顾该点对的低频分辨能力与统计平均，相干定量评价不可用。','The record cannot resolve this pair’s low-frequency decay with adequate averaging; quantitative coherence assessment is unavailable.','目前時長無法兼顧此點對的低頻辨識能力與統計平均，相干定量評價不可用。'],
    coherence_averages_insufficient:['相干估计至少需要两个分段，不能用单段相干判定拟合。','Coherence requires at least two segments; a single segment cannot assess agreement.','相干估計至少需要兩個分段，不能用單段相干判定擬合。'],
    psd_averages_insufficient:['PSD 平均次数较少，估计波动较大。','Few PSD averages are available; estimation variability is high.','PSD 平均次數較少，估計波動較大。'],
    typhoon_metadata_missing:['该历史台风结果缺少局部均值或目标谱依据；仅展示实际时程与估计谱，不给出静态理论拟合评分。','This historical typhoon result lacks a local mean or target definition. Histories and estimated spectra are shown without a stationary-target score.','此歷史颱風結果缺少局部均值或目標譜依據；僅顯示實際時程與估計譜，不提供靜態理論擬合評分。'],
    nonstationary_interval:['所选时段跨越台风变化或窗口过渡，静态理论谱评分不可用；自动时段位于单个计算窗内部。','The interval crosses changing typhoon states or a window transition; stationary-target scoring is unavailable. The automatic interval lies within one calculation window.','所選時段跨越颱風變化或窗口過渡，靜態理論譜評分不可用；自動時段位於單一計算窗內部。'],
    aliased_output:['历史风速的合成频率超过输出奈奎斯特频率，无法可靠进行目标谱评价。','The historical synthesis exceeds the output Nyquist frequency; reliable target-spectrum assessment is unavailable.','歷史風速的合成頻率超過輸出奈奎斯特頻率，無法可靠進行目標譜評價。'],
    zero_mean:['所选点无有效平均风速或脉动能量，目标谱与相干评价不可用。','A selected point has no valid mean wind or fluctuation energy; target-spectrum and coherence assessment is unavailable.','所選點無有效平均風速或脈動能量，目標譜與相干評價不可用。']
  };
  function controls(){
    if(el('wdControls'))return;
    const toolbar=el('windDiagnosticToolbar');
    toolbar.querySelectorAll('.wind-frequency-settings').forEach(node=>node.hidden=true);
    const host=document.createElement('div');host.id='wdControls';host.className='wd-controls';
    host.innerHTML=`<div class="wd-main"><label>${label('start',...labels.start)}<input id="wdStart" type="number" step="any" placeholder="${say('自动','Automatic','自動')}"></label><label>${label('end',...labels.end)}<input id="wdEnd" type="number" step="any" placeholder="${say('自动','Automatic','自動')}"></label></div><details><summary>${label('advanced',...labels.advanced)}</summary><div class="wd-advanced">${[['wdPsdL','psdL','0'],['wdPsdMin','pmin',''],['wdPsdMax','pmax','']].map(([id,key,value])=>`<label>${label(key,...labels[key])}<input id="${id}" type="number" min="0" step="any" value="${value}"></label>`).join('')}<label>${label('method',...labels.method)}<select id="wdMethod"><option value="welch">Welch / Hann</option><option value="periodogram">${say('整段周期图','Full-record periodogram','整段週期圖')}</option></select></label><button id="wdReset" class="secondary compact">${label('reset',...labels.reset)}</button></div></details><p id="wdMethodInfo" class="muted"></p><p id="wdWarning" class="wd-warning"></p><div id="wdMetrics" class="muted"></div>`;
    toolbar.prepend(host);
    ['wdStart','wdEnd','wdPsdL','wdPsdMin','wdPsdMax','wdMethod'].forEach(id=>el(id).onchange=()=>preview());
    el('wdReset').onclick=()=>{['wdStart','wdEnd','wdPsdMin','wdPsdMax'].forEach(id=>el(id).value='');['wdPsdL'].forEach(id=>el(id).value='0');el('wdMethod').value='welch';preview();};
  }
  function setOptions(node,points,value,exclude){
    const signature=points.map(p=>p.id).join(',')+'|'+exclude;
    if(node.dataset.signature!==signature){node.replaceChildren(...points.filter(p=>p.id!==exclude).map(p=>{const option=document.createElement('option');option.value=p.id;option.textContent=p.label;return option;}));node.dataset.signature=signature;}
    node.value=String(value);
  }
  function series(xs,ys){return xs.slice(0,ys.length).map((x,i)=>({x:Number(x),y:Number(ys[i])}));}
  function render(){
    if(!result)return;
    for(const node of document.querySelectorAll('[data-wd-label]'))node.textContent=say(...labels[node.dataset.wdLabel]);
    const d=result,p=d.spectrum,blue=themeVar('--series-blue','#2563eb'),red=themeVar('--series-red','#dc2626');
    const pm=p.metadata;
    el('windDiagnosticInfo').textContent=say('任务','Task','任務')+`: ${d.task_id} · P${d.point_index} · ${n(d.start)}–${n(d.end)} s · ${d.sample_count}/${d.source_sample_count} ${say('分析/原始点数','analysis/source samples','分析/原始點數')} · fs=${n(d.fs)} Hz`;
    el('wdStart').placeholder=n(d.start);el('wdEnd').placeholder=n(d.end);
    el('wdMethodInfo').textContent=`PSD: ${pm.method}, L=${pm.segment_length}, ${say('分段数','segments','分段數')}=${pm.segment_count}, Δf=${n(pm.resolution_hz)} Hz. `+say('理论采用所选任务参数；显示原始估计，不进行拟合平滑。','Theory uses the selected task parameters. Raw estimates are displayed without fit smoothing.','理論採用所選任務參數；顯示原始估計，不進行擬合平滑。');
    el('wdWarning').textContent=d.warnings.filter(code=>!code.startsWith('coherence_')).map(code=>messages[code]?say(...messages[code]):code).join(' ');
    const m=d.metrics;
    el('wdMetrics').textContent=say('方差','Variance','方差')+`=${n(m.time_variance)} (m/s)²; `+say('有限频带理论方差比','Finite-band theoretical variance ratio','有限頻帶理論方差比')+`=${n(m.variance_ratio)}; Parseval ${say('相对误差','relative error','相對誤差')}=${n(m.parseval_relative_error)}. `+say('方差比与谱误差属于有限样本统计比较，不能要求单次实现完全一致。','Variance ratios and spectral errors are finite-sample comparisons; one realization need not match exactly.','方差比與譜誤差屬於有限樣本統計比較，不能要求單次實現完全一致。');
    const bands=(m.psd_bands||[]).map(b=>`${n(b.lower_hz)}–${n(b.upper_hz)} Hz: ${n(b.median_psd_ratio)}`).join('; ');
    if(bands)el('wdMetrics').append(document.createElement('br'),document.createTextNode(say('分频带 PSD 中位比（估计/理论同窗期望）：','Band PSD median ratios (estimate / same-window theoretical expectation): ','分頻帶 PSD 中位比（估計/理論同窗期望）：')+bands));
    if(pm.psd_95_factor_lower)el('wdMetrics').append(document.createElement('br'),document.createTextNode(say('PSD 近似 95% 置信区间：估计值 × ','Approximate PSD 95% confidence interval: estimate × ','PSD 近似 95% 信賴區間：估計值 × ')+`[${n(pm.psd_95_factor_lower)}, ${n(pm.psd_95_factor_upper)}]`));
    diagnosticChart(el('windSpectrumCanvas'),[
      {name:say('估计 PSD','Estimated PSD','估計 PSD'),color:blue,data:series(p.frequencies,p.estimated)},
      {name:say('目标 PSD','Target PSD','目標 PSD'),color:red,dash:[8,5],data:series(p.target_frequencies,p.target)}
    ],{title:say('实际风速功率谱对比','Generated wind PSD comparison','實際風速功率譜對比'),xLabel:say('频率 (Hz)','Frequency (Hz)','頻率 (Hz)'),yLabel:'PSD ((m/s)²/Hz)',xName:'f',yName:'PSD',xUnit:'Hz',logX:true,logY:true,xMin:Math.max(p.display_min,1e-8),xMax:p.display_max,fixedXRange:true,yTickFormatter:value=>Number(value).toExponential(1)});
    const fluctCanvas=el('windFluctuatingTimeCanvas')||el('windTimeCanvas');
    const unresolvedMean=d.warnings.includes('typhoon_metadata_missing');
    diagnosticChart(fluctCanvas,[{name:`P${d.point_index} u′`,color:blue,data:series(d.time,d.u)}],{title:unresolvedMean?say('去均值风速（局部均值缺失）','Demeaned wind (local mean unavailable)','去均值風速（局部均值缺失）'):say('所选时段脉动风速','Selected fluctuating wind history','所選時段脈動風速'),xLabel:say('时间 (s)','Time (s)','時間 (s)'),yLabel:unresolvedMean?'U−〈U〉 (m/s)':'u′ (m/s)',xName:'t',yName:'u′',xUnit:'s',showLegend:false});
    if(el('windTotalTimeCanvas'))diagnosticChart(el('windTotalTimeCanvas'),[{name:`P${d.point_index} U`,color:red,data:series(d.time,d.total_u)}],{title:say('所选时段总风速','Selected total wind history','所選時段總風速'),xLabel:say('时间 (s)','Time (s)','時間 (s)'),yLabel:'U (m/s)',xName:'t',yName:'U',xUnit:'s',showLegend:false});
  }
  async function preview(options={}){
    try{
      ensureProject();controls();
      if(options.taskId){source={taskId:options.taskId,filePath:options.filePath||''};el('windDiagnosticPoint').value='';['wdStart','wdEnd'].forEach(id=>el(id).value='');}
      else if(options?.currentTarget?.id==='previewWindDiagnostics'){source={};['wdStart','wdEnd'].forEach(id=>el(id).value='');}
      const requested=++sequence;if(controller)controller.abort();controller=new AbortController();
      el('windDiagnosticInfo').textContent=say('正在分析所选任务的完整记录…','Analyzing the selected task record…','正在分析所選任務的完整記錄…');
      const query=new URLSearchParams({point:el('windDiagnosticPoint').value||'1'});
      if(source.taskId)query.set('task',source.taskId);if(source.filePath)query.set('path',source.filePath);
      for(const [id,key] of [['wdStart','start'],['wdEnd','end'],['wdPsdL','psd_segment'],['wdMethod','psd_method'],['wdPsdMin','psd_min'],['wdPsdMax','psd_max']]){
        const value=el(id).value;if(value!==''&&value!=='0')query.set(key,value);
      }
      if(query.get('pair')===query.get('point'))query.delete('pair');
      const response=await fetch(`/api/projects/${encodeURIComponent(currentProject)}/wind-diagnostics?${query}`,{cache:'no-store',signal:controller.signal});
      const data=await response.json();if(!response.ok||data.error)throw new Error(data.error||response.statusText);
      if(requested!==sequence)return;result=data;source={taskId:data.task_id,filePath:data.files.u};
      windDiagnosticSource={...source};
      setOptions(el('windDiagnosticPoint'),data.points,data.point_index,0);
      el('windDiagnosticPanel').style.display='grid';el('windDiagnosticToolbar').style.display='flex';
      if(typeof activeWindResultContext!=='undefined'){activeWindResultContext={taskId:data.task_id,filePath:data.files.u,loadedFile:data.files.u,completedAt:data.task_completed_at,versionState:'immutable'};if(typeof renderWindLoadedResultContext==='function')renderWindLoadedResultContext();}
      render();
    }catch(error){if(error.name==='AbortError')return;el('windDiagnosticInfo').textContent=say('谱诊断失败：','Spectral diagnostic failed: ','譜診斷失敗：')+localizeRuntimeMessage(error.message);el('windDiagnosticPanel').style.display='none';console.error('Wind diagnostics',error);}
  }
function diagnosticChart(canvas, series, options = {}) {
  if (!canvas) return;
  delete canvas.dataset.xMin;
  delete canvas.dataset.xMax;
  delete canvas.dataset.chartTitle;
  delete canvas.dataset.seriesCount;
  delete canvas.dataset.xScale;
  delete canvas.dataset.yScale;
  delete canvas.dataset.xTicks;
  delete canvas.dataset.xLabel;
  delete canvas.dataset.yLabel;
  delete canvas.dataset.seriesNames;
  delete canvas.dataset.yMin;
  delete canvas.dataset.yMax;
  delete canvas.dataset.yTicks;
  delete canvas.dataset.yReferenceValues;
  delete canvas.dataset.showLegend;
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
  const logX = Boolean(options.logX);
  const requestedXMin = Number(options.xMin);
  const requestedXMax = Number(options.xMax);
  const fixedXRange = Boolean(options.fixedXRange)
    && Number.isFinite(requestedXMin) && Number.isFinite(requestedXMax) && requestedXMax > requestedXMin;
  const logY = Boolean(options.logY);
  const all = series.flatMap((s) => s.data || []).filter((p) =>
    Number.isFinite(p.x) && Number.isFinite(p.y) && (!logX || p.x > 0) && (!logY || p.y > 0)
      && (!fixedXRange || (p.x >= requestedXMin && p.x <= requestedXMax))
  );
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

  const showLegend = options.showLegend !== false;
  const legendColumns = series.length > 8 ? 3 : (series.length > 4 ? 2 : 1);
  const legendRows = showLegend ? Math.max(1, Math.ceil(series.length / legendColumns)) : 0;
  const legendHeight = showLegend ? 22 * legendRows + 14 : 0;
  const right = 24;
  const top = 34;
  const bottom = 54 + legendHeight;
  const dataXMin = Math.min(...all.map((p) => p.x));
  const dataXMax = Math.max(...all.map((p) => p.x));
  let xMin = fixedXRange ? requestedXMin : (Number.isFinite(requestedXMin) ? Math.min(dataXMin, requestedXMin) : dataXMin);
  let xMax = fixedXRange ? requestedXMax : (Number.isFinite(requestedXMax) ? Math.max(dataXMax, requestedXMax) : dataXMax);
  if (logX && !fixedXRange) {
    const dataPositiveMin = Math.min(...all.filter((p) => p.x > 0).map((p) => p.x));
    xMin = Number.isFinite(requestedXMin) && requestedXMin > 0 ? requestedXMin : dataPositiveMin;
  }
  const referenceValues = (options.yReferenceValues || []).map(Number).filter(Number.isFinite);
  const yValues = all.map((p) => p.y).concat(referenceValues).filter((value) => !logY || value > 0);
  const dataYMin = Math.min(...yValues);
  const dataYMax = Math.max(...yValues);
  const requestedYMin = Number(options.yMin);
  const requestedYMax = Number(options.yMax);
  let yMin = Number.isFinite(requestedYMin) ? Math.min(dataYMin, requestedYMin) : dataYMin;
  let yMax = Number.isFinite(requestedYMax) ? Math.max(dataYMax, requestedYMax) : dataYMax;
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
    yMin = 1.0e-16;
    yMax = 1;
  }
  if (xMax === xMin) xMax = xMin + 1;
  canvas.dataset.xMin = String(xMin);
  canvas.dataset.xMax = String(xMax);
  canvas.dataset.chartTitle = title;
  canvas.dataset.seriesCount = String(series.length);
  canvas.dataset.xScale = logX ? "log" : "linear";
  canvas.dataset.yScale = logY ? "log" : "linear";
  canvas.dataset.xLabel = xLabel;
  canvas.dataset.yLabel = yLabel;
  canvas.dataset.seriesNames = series.map((item) => translateText(String(item.name || ""))).join("|");
  canvas.dataset.yMin = String(yMin);
  canvas.dataset.yMax = String(yMax);
  canvas.dataset.showLegend = String(showLegend);
  if (yMax === yMin) {
    yMax += Math.abs(yMax || 1) * 0.05;
    yMin -= Math.abs(yMin || 1) * 0.05;
  }
  if (logY) yMin = Math.max(yMin, 1.0e-16);
  const yScale = (value) => logY ? Math.log10(Math.max(value, 1.0e-16)) : value;
  const yMinScaled = yScale(yMin);
  const yMaxScaled = yScale(yMax);
  const configuredYTicks = Array.isArray(options.yTicks)
    ? options.yTicks.map(Number).filter((value) => Number.isFinite(value) && value >= yMin && value <= yMax && (!logY || value > 0))
    : [];
  let yTickValues = configuredYTicks.length
    ? configuredYTicks
    : Array.from({length: 5}, (_, i) => {
      const scaled = yMinScaled + ((yMaxScaled - yMinScaled) * i) / 4;
      return logY ? Math.pow(10, scaled) : scaled;
    });
  if (referenceValues.length) {
    const separation = Math.max(Math.abs(yMax - yMin) * 0.04, 1.0e-12);
    referenceValues.forEach((reference) => {
      yTickValues = yTickValues.filter((tick) =>
        tick === yMin || tick === yMax || Math.abs(tick - reference) >= separation
      );
      if (!yTickValues.some((tick) => Math.abs(tick - reference) < 1.0e-12)) yTickValues.push(reference);
    });
    yTickValues.sort((left, right) => left - right);
  }
  const yTickFormatter = typeof options.yTickFormatter === "function"
    ? options.yTickFormatter
    : (value) => formatNumber(value, 3);
  ctx.font = "11px sans-serif";
  const yTickLabels = yTickValues.map((value) => yTickFormatter(value));
  canvas.dataset.yTicks = yTickValues.join(",");
  canvas.dataset.yReferenceValues = referenceValues.join(",");
  const yTickWidth = Math.max(...yTickLabels.map((label) => ctx.measureText(label).width), 0);
  const requestedLeft = Number(options.padLeft || 0);
  const left = Math.max(requestedLeft, Math.ceil(yTickWidth) + 58, 92);
  const plotLeft = left;
  const plotTop = top;
  const plotRight = width - right;
  const plotBottom = height - bottom;
  const plotWidth = Math.max(plotRight - plotLeft, 1);
  const plotHeight = Math.max(plotBottom - plotTop, 1);
  const xScale = (value) => logX ? Math.log10(Math.max(value, xMin)) : value;
  const xMinScaled = xScale(xMin);
  const xMaxScaled = xScale(xMax);
  const sx = (x) => plotLeft + ((xScale(x) - xMinScaled) / Math.max(xMaxScaled - xMinScaled, 1.0e-12)) * plotWidth;
  const sy = (y) => plotBottom - ((yScale(y) - yMinScaled) / Math.max(yMaxScaled - yMinScaled, 1.0e-12)) * plotHeight;

  ctx.strokeStyle = palette.grid;
  ctx.lineWidth = 1;
  ctx.strokeRect(plotLeft, plotTop, plotWidth, plotHeight);
  ctx.font = "11px sans-serif";
  ctx.fillStyle = palette.muted;
  ctx.textAlign = "center";
  const configuredXTicks = Array.isArray(options.xTicks)
    ? options.xTicks.map(Number).filter((value) => Number.isFinite(value) && value >= xMin && value <= xMax && (!logX || value > 0))
    : [];
  const xTickValues = configuredXTicks.length
    ? configuredXTicks
    : Array.from({length: 5}, (_, i) => {
      const xScaled = xMinScaled + ((xMaxScaled - xMinScaled) * i) / 4;
      return logX ? Math.pow(10, xScaled) : xScaled;
    });
  canvas.dataset.xTicks = xTickValues.join(",");
  xTickValues.forEach((xValue) => {
    const x = sx(xValue);
    ctx.strokeStyle = palette.gridSoft;
    ctx.beginPath();
    ctx.moveTo(x, plotTop);
    ctx.lineTo(x, plotBottom);
    ctx.stroke();
    ctx.fillStyle = palette.muted;
    ctx.fillText(formatNumber(xValue, 3), x, plotBottom + 16);
  });
  ctx.textAlign = "right";
  yTickValues.forEach((yValue, i) => {
    const y = sy(yValue);
    const isReference = referenceValues.some((reference) => Math.abs(reference - yValue) < 1.0e-12);
    ctx.strokeStyle = palette.gridSoft;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.font = isReference ? "700 11px sans-serif" : "11px sans-serif";
    ctx.fillStyle = isReference ? themeVar("--accent-strong", "#4cebff") : palette.muted;
    ctx.fillText(yTickLabels[i], plotLeft - 10, y + 4);
  });
  ctx.textAlign = "left";

  referenceValues.forEach((value) => {
    if (value < yMin || value > yMax) return;
    const y = sy(value);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = themeVar("--accent-strong", "#4cebff");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, y);
    ctx.lineTo(plotRight, y);
    ctx.stroke();
    ctx.restore();
  });

  const hits = [];
  series.forEach((s) => {
    const data = (s.data || []).filter((p) =>
      Number.isFinite(p.x) && Number.isFinite(p.y) && (!logX || p.x > 0) && (!logY || p.y > 0)
        && (!fixedXRange || (p.x >= xMin && p.x <= xMax))
    );
    ctx.save();
    ctx.strokeStyle = s.color || "#2563eb";
    ctx.lineWidth = Number(s.lineWidth) || 1.7;
    ctx.globalAlpha = Number.isFinite(Number(s.alpha)) ? Math.max(0, Math.min(1, Number(s.alpha))) : 1;
    ctx.setLineDash(Array.isArray(s.dash) ? s.dash : []);
    ctx.beginPath();
    const hitStep = Math.max(1, Math.ceil(data.length / 300));
    data.forEach((p, i) => {
      const x = sx(p.x);
      const y = sy(p.y);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      if (i % hitStep === 0) hits.push({x, y, point: p, series: s});
    });
    ctx.stroke();
    ctx.restore();
  });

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

  if (showLegend) {
    const legendTop = height - legendHeight + 4;
    ctx.fillStyle = palette.readout;
    ctx.fillRect(plotLeft - 6, legendTop, Math.max(plotWidth, 1), legendHeight - 8);
    const legendColumnWidth = Math.max(plotWidth / legendColumns, 1);
    series.forEach((s, index) => {
      const row = Math.floor(index / legendColumns);
      const column = index % legendColumns;
      const x = plotLeft + column * legendColumnWidth;
      const y = legendTop + 18 + row * 20;
      ctx.save();
      ctx.strokeStyle = s.color || "#2563eb";
      ctx.lineWidth = Number(s.lineWidth) || 1.7;
      ctx.globalAlpha = Number.isFinite(Number(s.alpha)) ? Math.max(0, Math.min(1, Number(s.alpha))) : 1;
      ctx.setLineDash(Array.isArray(s.dash) ? s.dash : []);
      ctx.beginPath();
      ctx.moveTo(x, y - 4);
      ctx.lineTo(x + 16, y - 4);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = palette.muted;
      ctx.font = "12px sans-serif";
      ctx.fillText(translateText(String(s.name || "")), x + 22, y);
    });
  }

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

  const previousLanguage=setLanguage;
  setLanguage=function(language){const answer=previousLanguage(language);render();return answer;};
  window.TLSWindDiagnostics={preview,refreshLanguage:render,diagnostics:()=>result};
  const previousRuntimeMessage=localizeRuntimeMessage;
  const errors=[
    ['Wind cutoff exceeds output Nyquist frequency','截断频率超过输出采样的奈奎斯特频率，需要减小截断频率或时间步长。','The cutoff exceeds the output Nyquist frequency; reduce the cutoff or time step.','截斷頻率超過輸出取樣的奈奎斯特頻率，需要減小截斷頻率或時間步長。'],
    ['No successful wind task matches','没有与所选结果匹配的成功风场任务。','No successful wind task matches the selected result.','沒有與所選結果匹配的成功風場任務。'],
    ['Segment length must be','分段长度应为 16 至所选时段样本数之间的整数。','Segment length must be an integer between 16 and the selected sample count.','分段長度應為 16 至所選時段樣本數之間的整數。'],
    ['Analysis end must exceed','结束时间必须大于起始时间。','Analysis end must exceed its start.','結束時間必須大於起始時間。'],
    ['At least 32 samples','所选时段至少需要 32 个样本。','The selected interval requires at least 32 samples.','所選時段至少需要 32 個樣本。'],
    ['Select two distinct wind points','需要选择两个不同的荷载点。','Select two distinct load points.','需要選擇兩個不同的荷載點。'],
    ['Selected wind point is outside','所选点不属于当前任务结果。','The selected point is outside this task result.','所選點不屬於目前任務結果。'],
    ['Wind history has missing or nonuniform','风速时程存在缺失或非均匀时间采样，不能直接计算频谱。','The wind history has missing or nonuniform samples and cannot be analyzed directly.','風速時程存在缺失或非均勻時間取樣，不能直接計算頻譜。'],
    ['Wind result file is missing:','所选任务的结果文件不存在：','A selected task result file is missing:','所選任務的結果檔案不存在：'],
    ['Wind result file was modified after generation:','所选结果文件与生成记录不一致：','A result file differs from its generation record:','所選結果檔案與產生記錄不一致：'],
    ['PSD frequency limits are invalid','PSD 频率下限应小于上限，且位于实际有效频带内。','PSD limits must be ordered and lie within the available frequency band.','PSD 頻率下限應小於上限，且位於實際有效頻帶內。']
    ,['Selected file is a dependency snapshot','所选文件属于依赖快照；本次结果应加载该任务生成的风速文件。','The selected file is a dependency snapshot; load this task’s generated velocity file.','所選檔案屬於依賴快照；本次結果應載入該任務產生的風速檔案。']
  ];
  localizeRuntimeMessage=function(message,...rest){const match=errors.find(row=>String(message).startsWith(row[0]));return match?say(...match.slice(1))+(match[0].endsWith(':')?String(message).slice(match[0].length):''):previousRuntimeMessage(message,...rest);};
  if(typeof MATCHING_ERRORS!=='undefined')MATCHING_ERRORS.push(errors[0]);
  Object.assign(EN,{'按当前工况生成新的风速与风荷载独立结果，保留已有结果。':'Generate independent wind-speed and wind-load results for the current case, preserving existing results.','谱诊断读取所选任务的完整分析时段；理论曲线采用该任务的模型和参数。':'Spectral diagnostics use the complete selected interval and the selected task model and parameters.'});
  Object.assign(ZH_TW_PHRASES,{'按当前工况生成新的风速与风荷载独立结果，保留已有结果。':'依目前工況產生新的風速與風荷載獨立結果，保留已有結果。','谱诊断读取所选任务的完整分析时段；理论曲线采用该任务的模型和参数。':'譜診斷讀取所選任務的完整分析時段；理論曲線採用該任務的模型和參數。'});
})();

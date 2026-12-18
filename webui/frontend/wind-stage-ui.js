/* Separate quantities, immutable source results, and compact analysis controls. */
(() => {
  const el=id=>document.getElementById(id),say=(a,b,c=a)=>languageText(a,b,c);
  const words=[
    ['生成风速时程','Generate Velocity Histories','產生風速時程'],
    ['生成风荷载时程','Generate Wind-Force Histories','產生風荷載時程'],
    ['仅生成风速时程（m/s）；风荷载在下一页面由该风速结果换算。','Generate velocity histories (m/s) only; the next page converts this result into wind forces.','僅產生風速時程（m/s）；下一頁由該風速結果換算風荷載。'],
    ['生成风速时程后，可查看该结果的功率谱对比。','After velocity generation, inspect the PSD comparison for that result.','產生風速時程後，可檢視該結果的功率譜對比。'],
    ['风速与风荷载结果','Wind Velocity and Wind-Force Results','風速與風荷載結果'],
    ['分别记录风速时程（m/s）、风荷载时程（N）和各自来源。','Velocity histories (m/s) and wind-force histories (N) have separate records and sources.','分別記錄風速時程（m/s）、風荷載時程（N）及各自來源。'],
    ['高级阻尼设置','Advanced Damping Settings','進階阻尼設定'],
    ['参考频率须依据分析频段设置，预设值并非当前模型计算结果；塔体组包含绝缘子。','Set reference frequencies for the analysis band; presets are not calculated model frequencies. The tower group includes insulators.','參考頻率須依分析頻段設定，預設值並非目前模型計算結果；塔體組包含絕緣子。'],
    ['风振初始平衡','Initial Wind Equilibrium','風振初始平衡'],
    ['初始风荷载平衡后开展时程分析','Time-history analysis after initial wind equilibrium','初始風荷載平衡後進行時程分析'],
    ['自动建立重力与起始风荷载平衡；全过程台风采用初始局部窗口。','Gravity and initial wind equilibrium are established automatically; moving typhoons use the initial local window.','自動建立重力與起始風荷載平衡；全過程颱風採用初始局部窗口。'],
    ['输入或源风速已更改，需重新生成','Inputs or source velocity changed; regenerate','輸入或來源風速已更改，需重新產生']
  ];
  for(const [cn,en,tw] of words){EN[cn]=en;ZH_TW_PHRASES[cn]=tw;}
  const errorWords=[
    ['Wind forces are stale;', '风荷载参数或来源风速已变化，请重新生成风荷载时程。', 'Force parameters or source velocity changed; regenerate wind-force histories.', '風荷載參數或來源風速已變更，請重新產生風荷載時程。'],
    ['Load-point grouping changed;', '荷载点分组已变化，请先重新生成等效荷载点。', 'Load-point grouping changed; regenerate equivalent load points first.', '荷載點分組已變更，請先重新產生等效荷載點。'],
    ['Generate the velocity history before generating wind forces','请先生成或保存风速时程，再生成风荷载。','Generate or save velocity histories before generating wind forces.','請先產生或儲存風速時程，再產生風荷載。'],
    ['Wind parameters changed;','风场参数已变化，需先重新生成风速时程；全过程台风的空气密度也参与风速计算。','Wind parameters changed; regenerate velocity histories first. Air density also affects the moving-typhoon wind model.','風場參數已變更，須先重新產生風速時程；全過程颱風的空氣密度也參與風速計算。'],
    ['Model changed;','模型已变化，需重新生成等效荷载点与风速时程。','The model changed; regenerate equivalent points and velocity histories.','模型已變更，須重新產生等效荷載點與風速時程。'],
    ['Generate wind-force histories before','请先生成风荷载时程，再查看荷载或生成分析 INP。','Generate wind-force histories before viewing forces or generating analysis INP.','請先產生風荷載時程，再檢視荷載或產生分析 INP。'],
    ['Velocity snapshot is missing or modified','风速快照缺失或被改动，需重新生成风速时程。','The velocity snapshot is missing or modified; regenerate it.','風速快照缺失或被改動，須重新產生風速時程。']
  ];
  const previousMessage=localizeRuntimeMessage;
  localizeRuntimeMessage=function(message,...rest){const match=errorWords.find(row=>String(message).startsWith(row[0]));return match?say(...match.slice(1)):previousMessage(message,...rest);};
  let forceData=null,forceTask='',forceProject='',sequence=0;
  function render(){
    const state=currentProjectData?.load_states||{};
    const label=value=>({generated:say('已生成','Generated','已產生'),stale:say('需更新','Needs update','須更新'),missing:say('未生成','Not generated','未產生')})[value]||say('未生成','Not generated','未產生');
    if(el('windStageSummary'))el('windStageSummary').textContent=say('风速时程','Velocity histories','風速時程')+' (m/s): '+label(state.wind_velocity?.status)+' · '+say('风荷载时程','Wind-force histories','風荷載時程')+' (N): '+label(state.wind?.status);
    if(!forceData||forceProject!==currentProject)return;
    el('forceHistoryTitle').textContent=say('风荷载时程','Wind-Force Histories','風荷載時程')+' (N)';
    el('forceHistoryInfo').textContent=say('荷载任务','Force task','荷載任務')+': '+forceData.task_id+' · '+say('来源风速任务','Source velocity task','來源風速任務')+': '+forceData.source_velocity_task_id+' · '+forceData.sample_count+' '+say('样本','samples','樣本');
    el('exportForceHistoryPng').textContent=say('导出荷载图 PNG','Export Force Plot PNG','匯出荷載圖 PNG');
    const colors=['#20a9ed','#ff9d25','#b47dff'];
    drawWindDiagnosticChart(el('forceHistoryCanvas'),['Fx','Fy','Fz'].map((name,j)=>({name,color:colors[j],data:forceData.time.map((x,i)=>({x,y:forceData.forces[i][j]}))})),
      {title:'P'+forceData.point_index+' · '+say('风荷载时程','Wind-force histories','風荷載時程'),xLabel:say('时间 (s)','Time (s)','時間 (s)'),yLabel:say('风力 (N)','Force (N)','風力 (N)'),xUnit:'s',yUnit:'N',xName:'t',yName:'F'});
    el('forceHistoryCanvas').dataset.quantity='wind_force';el('forceHistoryCanvas').dataset.unit='N';
  }
  function mount(){
    const host=document.querySelector('[data-load-section="load-actions"] .panel');
    if(!host||el('windStageSummary'))return;
    const status=document.createElement('p');status.id='windStageSummary';status.className='muted';host.querySelector('h3').after(status);
    const plot=document.createElement('div');plot.id='forceHistoryPanel';plot.hidden=true;plot.className='sub-panel';
    plot.innerHTML='<h4 id="forceHistoryTitle"></h4><div class="actions"><select id="forceHistoryPoint" aria-label="Load point"></select><button id="exportForceHistoryPng" type="button" class="secondary compact"></button></div><p id="forceHistoryInfo" class="muted"></p><canvas id="forceHistoryCanvas" style="width:100%;height:420px;display:block"></canvas>';
    host.append(plot);el('forceHistoryPoint').onchange=()=>showForces(forceTask,Number(el('forceHistoryPoint').value));
    el('exportForceHistoryPng').onclick=()=>exportCanvasElementPng(el('forceHistoryCanvas'),'wind_force_P'+forceData.point_index+'.png');
    const button=document.createElement('button');button.type='button';button.className='secondary';button.id='registerCfdVelocity';
    button.textContent=say('保存导入风速时程','Save Imported Velocity Histories','儲存匯入風速時程');button.onclick=()=>handleAction('load-wind-velocity');el('cfdWindPanel')?.append(button);
    new ResizeObserver(()=>{if(forceData)render();}).observe(plot);
    render();
  }
  async function showForces(task,point=1){
    mount();const request=++sequence,project=currentProject;
    const data=await api(`/api/projects/${encodeURIComponent(project)}/wind-force-history?task=${encodeURIComponent(task)}&point=${point}`);
    if(request!==sequence||project!==currentProject)return;
    forceData=data;forceTask=data.task_id;forceProject=project;
    showPage('loads');showLoadCategory('wind');showLoadSection('load-actions');
    el('forceHistoryPanel').hidden=false;el('forceHistoryPoint').replaceChildren(...data.points.map(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=p.label;return o;}));el('forceHistoryPoint').value=point;
    render();el('forceHistoryPanel').scrollIntoView({behavior:'smooth',block:'start'});
  }
  const priorDamping=updateDampingModeState;
  updateDampingModeState=function(...args){const result=priorDamping(...args);if(el('dampingMode')?.value==='separate'&&el('advancedDamping'))el('advancedDamping').open=true;return result;};
  const priorDetail=renderProjectDetail;
  renderProjectDetail=function(...args){const result=priorDetail(...args);if(forceProject&&forceProject!==currentProject){forceData=null;if(el('forceHistoryPanel'))el('forceHistoryPanel').hidden=true;}mount();render();return result;};
  const priorLanguage=setLanguage;
  setLanguage=function(...args){const result=priorLanguage(...args);mount();render();if(el('registerCfdVelocity'))el('registerCfdVelocity').textContent=say('保存导入风速时程','Save Imported Velocity Histories','儲存匯入風速時程');return result;};
  window.TLSWindStage={showForces,render,forceData:()=>forceData};mount();
})();

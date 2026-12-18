(function () {
  'use strict';
  const get=(id)=>document.getElementById(id);
  const loc=(cn,en,tw)=>languageText(cn,en,tw||cn);
  let mounted=false,terrainData=null,factors=null,windData=null,lockedBounds=null,savedZones=[];
  let windTimer=null,factorTimer=null,windRequest=0,factorRequest=0,restorePending=null,pending3d=null,windError=null,factorError=null;
  let lastFactorPayload=null,lastWindPayload=null;
  let factorInputKey=null,lastFactorDirection=null;
  const colors=['#46b4ed','#f6af4b','#be87e9','#71c59e'];
  const esc=(text)=>String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const label=(cn,en,tw,tag='span')=>`<${tag} data-localized-zh-cn="${esc(cn)}" data-localized-en="${esc(en)}" data-localized-zh-tw="${esc(tw||cn)}">${esc(loc(cn,en,tw))}</${tag}>`;
  const optional=(value)=>String(value??'').trim()===''?null:Number(value);
  const vector=(text)=>numericInputText(text).split(/[\s,]+/).filter(Boolean).map(Number);
  function parseVector(text,size=2){const a=vector(text);if(a.length!==size||!a.every(Number.isFinite))throw Error(loc('坐标格式错误','Invalid coordinate format','座標格式錯誤'));return a;}
  function button(id,cn,en,tw){return `<button id="${id}" type="button" class="secondary compact">${label(cn,en,tw)}</button>`;}
  const directionByCase={};let matchingMode='auto',directionMoving=false;
  function rememberWindDirection(){
    if(directionMoving)return;const kind=get('windCaseType')?.value,n=get('thetaDeg');if(!kind||!n)return;
    const raw=n.value.trim();if(raw!==''&&Number.isFinite(Number(raw)))directionByCase[kind]=Number(raw);else delete directionByCase[kind];
  }
  function switchWindDirection(kind){
    setControlValue('thetaDeg',Number.isFinite(directionByCase[kind])?directionByCase[kind]:kind==='normal_strong_wind'?'':30);updateWindDirectionLocation();
  }
  function updateWindDirectionLocation(){
    if(directionMoving)return;
    const row=get('thetaDeg')?.closest('tr'),normal=get('windCaseType')?.value==='normal_strong_wind';if(!row||!get('normalWindDirectionBody'))return;
    const destination=normal?get('normalWindDirectionBody'):get('randomBaseWindPanel')?.querySelector('tbody');if(destination&&row.parentElement!==destination){directionMoving=true;try{if(row.contains(document.activeElement))document.activeElement.blur();destination.prepend(row);}finally{directionMoving=false;}}
    get('normalWindDirectionPanel').hidden=!normal;
  }
  function matchingPolicy(){const code=get('terrainCodeModel')?.value;if(['manual','custom_table'].includes(code))return 'legacy';return matchingMode;}
  function mountMatchingControls(){
    const normal=document.createElement('section');normal.id='normalWindDirectionPanel';normal.className='sub-panel';normal.innerHTML=label('普通强风风向','Ordinary-wind direction','普通強風風向','h4')+'<table class="param-table"><tbody id="normalWindDirectionBody"></tbody></table>';
    if(get('windCaseType').value==='normal_strong_wind')setControlValue('thetaDeg','');
    get('simWindPanel').prepend(normal);
    const terrainIntroduction=get('simWindPanel').querySelector(':scope > p');if(terrainIntroduction)terrainIntroduction.innerHTML=label('地面高程决定离地高度；地形类型与风向决定规范修正。','Ground elevation determines height above ground; morphology and flow direction determine code correction.','地面高程決定離地高度；地形類型與風向決定規範修正。');
    const advanced=document.createElement('details');advanced.id='terrainManualSettings';advanced.className='terrain-manual-settings';
    advanced.innerHTML='<summary>'+label('等效几何与规范参数','Equivalent geometry and code parameters','等效幾何與規範參數')+'</summary><label class="terrain-manual-switch"><input id="terrainManualGeometry" type="checkbox">'+label('使用人工等效地形参数','Use manually defined equivalent geometry','使用人工等效地形參數')+'</label><table class="param-table"><tbody id="terrainManualBody"></tbody></table>';
    get('terrainCodeModel').closest('table').after(advanced);
    const body=get('terrainManualBody');
    for(const id of ['terrainCrest','terrainType','basinKq','terrainSLocation','hkIvZ','euS','asceExposure','asceK1','aijC1']){const row=get(id)?.closest('tr');if(row&&!body.contains(row))body.append(row);}
    const half=document.createElement('tr');half.id='terrainHalfHeightRow';half.innerHTML='<th>'+label('ASCE 半高迎风距离 Lh m','ASCE upwind half-height distance Lh m','ASCE 半高迎風距離 Lh m')+'</th><td><input id="terrainLh" type="number" step="any" min="0"></td>';body.append(half);
    const geometryRow=document.createElement('tr');geometryRow.innerHTML='<th>'+label('迎风/背风长度与坡比','Upwind/downwind length and slope','迎風/背風長度與坡比')+'</th><td class="inline-inputs"></td>';
    for(const id of ['terrainLu','terrainLd','terrainSlope'])geometryRow.cells[1].append(get(id));body.prepend(geometryRow);
    const typeHeading=get('terrainType').closest('tr').cells[0];typeHeading.innerHTML=label('人工等效地形类型','Manual equivalent terrain type','人工等效地形類型');
    const heading=get('terrainH').closest('tr').cells[0];heading.replaceChildren();heading.innerHTML=label('山体高度 H m','Surface height H m','山體高度 H m');
    const mapping=document.createElement('p');mapping.id='terrainShapeMatch';mapping.className='terrain-shape-match';mapping.setAttribute('aria-live','polite');get('terrainShape').after(mapping);
    for(const option of get('terrainShape').options){const shape=catalog.shapes[option.value];if(shape)setLocalizedElementText(option,...shape.labels);}
    const status=document.createElement('p');status.id='terrainMatchingStatus';status.className='terrain-parameter-effects';status.setAttribute('aria-live','polite');get('terrainCodeModel').closest('table').after(status);
    const key=get('terrainPreview2d').querySelector('.terrain-plan-key');if(key)get('terrainPlan2d').after(key);
    get('terrainManualGeometry').onchange=()=>{matchingMode=get('terrainManualGeometry').checked?'manual':'auto';updateTerrainControlState();scheduleTerrainTowerPreview(0);scheduleFactors();scheduleWind();};
    for(const id of ['terrainShape','elevationModel'])get(id)?.addEventListener('change',()=>{if(get('elevationModel').value==='analytic'||get('elevationModel').value==='flat'){matchingMode='auto';get('terrainManualGeometry').checked=false;}else{matchingMode='manual';get('terrainManualGeometry').checked=true;}updateTerrainControlState();});
    get('thetaDeg').addEventListener('input',rememberWindDirection);get('thetaDeg').addEventListener('change',rememberWindDirection);
    compactTerrainLayout();updateWindDirectionLocation();
  }
  function syncMatchingControls(){
    updateWindDirectionLocation();get('thetaDeg').required=get('windCaseType')?.value==='normal_strong_wind';get('thetaDeg').setAttribute('placeholder',get('thetaDeg').required?loc('必填：输入风吹向角 θ','Required: enter flow-to angle θ','必填：輸入風吹向角 θ'):'');const active=get('terrainEnabled')?.checked&&get('sourceType')?.value!=='cfd_velocity',normal=get('windCaseType')?.value==='normal_strong_wind',code=get('terrainCodeModel')?.value;
    get('terrainManualGeometry').checked=matchingMode!=='auto';
    const manual=matchingPolicy()!=='auto';
    if(active&&normal&&manual&&['CN_GB50009','HK2019','EU_EN1991','ASCE7','AIJ'].includes(code)){
      if(get('terrainType').disabled)enableTerrainControl('terrainType',storedControlValue(rawValueFromInput(get('terrainType')))||'peak');
    }else clearAndDisableControl('terrainType');
    if(!manual||!normal){for(const id of ['terrainLu','terrainLd','terrainSlope','terrainCrest','asceK1','asceGamma','asceMuUpwind','asceMuDownwind','terrainSLocation','euS'])clearAndDisableControl(id);}
    for(const id of ['basinKq','valleyPassKq'])if(!manual||code!=='CN_GB50009'||!normal)clearAndDisableControl(id);
    get('terrainManualSettings').hidden=!active||!normal;
    get('terrainHalfHeightRow').hidden=!manual||code!=='ASCE7';get('terrainLh').disabled=!manual||code!=='ASCE7'||!normal;
    const row=get('terrainCodeModel').closest('tr');row.hidden=!normal;
    get('terrainWindFactors').hidden=!normal||!active||['none','manual','custom_table'].includes(code);
    for(const id of ['terrainSLocation','euS','asceK1'])get(id).closest('tr').hidden=matchingPolicy()!=='legacy';
    const drawing=get('terrainWindFactors');drawing.previousElementSibling.hidden=drawing.hidden;const note=drawing.parentElement.querySelector('.terrain-factor-help');if(note)note.hidden=drawing.hidden;
    get('terrainWindFactorsLegend')?.toggleAttribute('hidden',get('terrainWindFactors').hidden);
    if(!normal)get('terrainMatchingStatus').textContent=loc('台风工况：保留地面高程，不叠加规范地形倍率。','Typhoon case: ground elevations retained; no code topographic multipliers.','颱風工況：保留地面高程，不疊加規範地形倍率。');
  }
  function refreshMatchingStatus(){refreshImmediateMatch();}

  const catalog=window.TLSTerrainCatalog;
  let policyVersion=2,historicalCode=null,selectionNotice='';
  const localizedName=(names)=>names?loc(...names):'';
  function morphology(){
    const elevation=get('elevationModel')?.value;
    return elevation==='flat'?{kind:'flat',equivalent:false}:elevation==='analytic'?catalog.shapes[get('terrainShape').value]:null;
  }
  function selectedCompatibility(){
    const physical=morphology(),code=get('terrainCodeModel')?.value;
    if(code==='none'||!physical)return {physical,allowed:true};
    return {physical,allowed:!!catalog.kinds[physical.kind].codes[code]};
  }
  function syncNormChoices(){
    const code=get('terrainCodeModel'),physical=morphology();
    for(const option of code.options){
      const historical=!catalog.codes.includes(option.value)&&option.value!=='none';
      option.hidden=historical&&option.value!==historicalCode;
      option.disabled=historical?option.value!==historicalCode:!!physical&&!catalog.kinds[physical.kind].codes[option.value]&&option.value!=='none';
    }
    // Keep an incompatible selected value visible until the user selects a supported code.
    // No substitute formula is silently applied.
    const invalid=code.value&&code.selectedOptions[0]?.disabled;
    code.setAttribute('aria-invalid',String(!!invalid));
    get('terrainShapeMatch').classList.toggle('error-text',!!invalid);
  }
  function refreshImmediateMatch(){
    syncNormChoices();
    const {physical,allowed}=selectedCompatibility(),code=get('terrainCodeModel').value,normal=get('windCaseType')?.value==='normal_strong_wind';
    const active=get('terrainEnabled')?.checked&&get('sourceType')?.value!=='cfd_velocity';
    let text='';
    if(physical){
      text=localizedName(catalog.kinds[physical.kind].labels);
      const branch=catalog.kinds[physical.kind].codes[code];
      if(!active||code==='none'||!normal)text+=' · '+loc('无附加规范修正','No additional code correction','無附加規範修正');
      else if(historicalCode===code)text+=' · '+code+' · '+loc('历史配置兼容','Historical compatibility','歷史設定相容');
      else if(!allowed)text+=' · '+(code==='HK2019'?loc('HK2019 不支持三维山丘；请选择 GB 或 EN。','HK2019 does not support 3D hills; select GB or EN.','HK2019 不支援三維山丘；請選擇 GB 或 EN。'):loc('请选择 GB、EN 或 HK2019。','Select GB, EN or HK2019.','請選擇 GB、EN 或 HK2019。'));
      else text+=' → '+(code==='CN_GB50009'?'GB':code==='EU_EN1991'?'EN':'HK2019')+' '+localizedName(branch);
      if(active&&normal&&allowed&&code!=='none'&&matchingPolicy()==='auto'){
        text+=' · '+loc(physical.equivalent||physical.kind==='ridge'&&code==='CN_GB50009'?'等效剖面匹配':'自动匹配',physical.equivalent||physical.kind==='ridge'&&code==='CN_GB50009'?'Equivalent-section match':'Automatic match',physical.equivalent||physical.kind==='ridge'&&code==='CN_GB50009'?'等效剖面匹配':'自動匹配');
      }
      const noDirection=get('thetaDeg').value.trim()==='';if(normal&&active&&noDirection)text+=' · '+loc('需输入风向后计算修正。','Enter the wind direction before calculating correction.','需輸入風向後計算修正。');
      if(!noDirection&&physical.kind==='escarpment'&&normal&&active&&code!=='none'&&matchingPolicy()==='auto'){
        const u=Math.cos(((Number(get('thetaDeg').value)||0)-(Number(get('terrainRidgeAxisDeg').value)||0))*Math.PI/180);
        if(u < -1e-8 && Number(get('terrainH').value)>0)text+=' · '+loc('高侧来风：当前迎风坡模型不适用。','Wind from the high side: uphill model unavailable.','高側來風：目前迎風坡模型不適用。');
        else if(Math.abs(u)<1e-8)text+=' · '+loc('风沿地形轴，无跨坡放大。','Flow parallel to the terrain axis; no cross-slope amplification.','風沿地形軸，無跨坡放大。');
      }
    }else text=loc('插值高程不能唯一确定地形类别；规范修正需定义等效几何。','Interpolated elevations do not uniquely determine morphology; code correction needs equivalent geometry.','插值高程不能唯一確定地形類別；規範修正需定義等效幾何。');
    get('terrainShapeMatch').textContent=text;
    let note='';
    if(!normal)note=loc('台风保留地面高程，不叠加规范地形倍率。','Typhoon cases retain ground elevations without code topographic multipliers.','颱風保留地面高程，不疊加規範地形倍率。');
    else if(historicalCode===code||policyVersion<2)note=loc('保留历史参数；更换解析形状或规范后采用当前匹配规则。','Historical parameters retained; changing the shape or code uses the current matching policy.','保留歷史參數；更換解析形狀或規範後採用目前匹配規則。');
    else if(physical?.equivalent&&active&&code!=='none')note=loc('按当前风向提取剖面，自动推导规范所需几何；无限尾部或平滑阶坎采用等效坡面。','Geometry is derived from the current flow-direction section; infinite tails or smooth escarpments use an equivalent slope.','按目前風向提取剖面，自動推導規範所需幾何；無限尾部或平滑階坎採用等效坡面。');
    get('terrainMatchingStatus').textContent=note;
  }
  function compactTerrainLayout(){
    const layout=get('simWindPanel').querySelector('.terrain-input-preview-layout'),left=layout.querySelector('.terrain-geometry-inputs'),panel=get('terrainPreview2d');
    const codeTable=get('terrainCodeModel').closest('table');left.append(codeTable,get('terrainMatchingStatus'),get('terrainManualSettings'));
    // A single common row for all sections keeps either top column from holding up the other.
    const lower=document.createElement('section');lower.className='terrain-profile-preview';
    const charts=document.createElement('div');charts.className='terrain-section-grid';
    lower.append(panel.querySelector('.terrain-2d-controls'),charts);
    charts.append(get('terrainSectionX2d').parentElement,get('terrainSectionY2d').parentElement);
    const correction=document.createElement('div');correction.id='terrainCorrectionPanel';
    const drawing=get('terrainWindFactors');correction.append(drawing.previousElementSibling,drawing,panel.querySelector('.terrain-factor-help'),get('terrainFactorStatus'));charts.append(correction);
    lower.append(panel.querySelector('.terrain-2d-legend'),panel.querySelector('.terrain-2d-help'));
    layout.after(lower);new ResizeObserver(()=>{window.TLSTerrain2D?.redraw();redrawTerrain();}).observe(lower);
  }
  function syncCompactRows(){
    const enabled=get('terrainEnabled')?.checked,normal=get('windCaseType')?.value==='normal_strong_wind',elevation=get('elevationModel')?.value,analytic=enabled&&elevation==='analytic',manual=matchingPolicy()!=='auto',code=get('terrainCodeModel').value;
    const show=(id,visible)=>{const n=get(id);if(n)n.closest('tr').hidden=!visible;};
    for(const id of ['terrainShape','terrainOrigin','terrainRidgeAxisDeg','terrainLx'])show(id,analytic);
    show('terrainCaseMethod',enabled&&elevation==='case_linear');
    for(const id of ['customElevationPoints','customElevationMethod'])show(id,enabled&&elevation==='custom_table');
    show('terrainH',analytic||enabled&&normal&&manual&&catalog.codes.includes(code));
    get('terrainLy').hidden=analytic&&['ridge_bell2d','sinusoidal2d','escarpment'].includes(get('terrainShape').value);
    const lengthLabel=get('terrainLx').closest('tr').cells[0].querySelector('button');if(lengthLabel)setLocalizedElementText(lengthLabel,get('terrainLy').hidden?'解析长度 Lx m':'解析长度 Lx/Ly m',get('terrainLy').hidden?'Analytical length Lx m':'Analytical lengths Lx/Ly m',get('terrainLy').hidden?'解析長度 Lx m':'解析長度 Lx/Ly m');
    const h=get('terrainH');h.classList.add('terrain-single-input');get('terrainLx').classList.toggle('terrain-single-input',get('terrainLy').hidden);
    show('terrainFactorType',historicalCode===code&&['manual','custom_table'].includes(code));
    const manualNorm=enabled&&normal&&manual&&catalog.codes.includes(code);
    for(const id of ['terrainCrest','terrainType','terrainLu'])show(id,manualNorm||historicalCode===code&&manual&&['ASCE7','AIJ'].includes(code));
    show('hkIvZ',enabled&&normal&&code==='HK2019');
    show('basinKq',manualNorm&&code==='CN_GB50009'&&['basin','valley_pass'].includes(get('terrainType').value));
    for(const id of ['asceExposure','asceK1','aijC1','terrainSLocation','euS','customFactorPoints','customFactorMethod','manualMU']){
      const visible=historicalCode===code&&({asceExposure:'ASCE7',asceK1:'ASCE7',aijC1:'AIJ',customFactorPoints:'custom_table',customFactorMethod:'custom_table',manualMU:'manual'}[id]===code||id==='terrainSLocation'&&code==='HK2019'||id==='euS'&&code==='EU_EN1991');show(id,enabled&&normal&&visible);
    }
    get('terrainManualSettings').hidden=!enabled||!normal||!manualNorm&&code!=='HK2019'&&!historicalCode;
    get('terrainManualGeometry').closest('label').hidden=!!morphology()&&policyVersion>=2;
    // Remove empty tables from flow, including obsolete coefficient input blocks.
    for(const table of get('simWindPanel').querySelectorAll('table.param-table')){
      if(table.closest('#normalWindDirectionPanel'))continue;
      table.hidden=![...table.querySelectorAll('tbody > tr')].some(row=>!row.hidden&&row.style.display!=='none');
    }
    if(morphology()&&policyVersion>=2){matchingMode='auto';get('terrainManualGeometry').checked=false;}
    refreshImmediateMatch();syncCorrectionVisibility();
  }
  function syncCorrectionVisibility(){
    const active=get('terrainEnabled')?.checked&&get('sourceType')?.value!=='cfd_velocity'&&get('windCaseType')?.value==='normal_strong_wind'&&!['none','manual','custom_table'].includes(get('terrainCodeModel').value);
    const drawing=get('terrainWindFactors'),valid=active&&!!factors&&!factorError;
    get('terrainCorrectionPanel').hidden=!active;
    drawing.hidden=!valid;get('terrainWindFactorsLegend')?.toggleAttribute('hidden',!valid);
    drawing.previousElementSibling.hidden=!active;
    get('terrainCorrectionPanel').querySelector('.terrain-factor-help').hidden=!valid;
    if(!valid){drawing.plotValues=[];get('terrainWindFactorsLegend')?.replaceChildren();}
    const grid=get('simWindPanel').querySelector('.terrain-section-grid');grid.classList.toggle('terrain-two-sections',!valid);
    get('terrainCorrectionPanel').classList.toggle('terrain-correction-empty',!valid);
  }

  function zones(){return structuredClone(savedZones);}
  function fields() {
    const caseType=get('windCaseType')?.value||'normal_strong_wind';
    const modeId=caseType==='typhoon'?'typhoonSeedMode':caseType==='typhoon_full_process'?'hollandSeedMode':'seedMode';
    rememberWindDirection();return {terrain_lh:numberInputValue('terrainLh',''),terrain_match_version:policyVersion,wind_direction_required:true,terrain_match_mode:matchingPolicy(),wind_direction_by_case:{...directionByCase},height_rule_version:2,terrain_case_interpolation_method:get('terrainCaseMethod')?.value||'linear',
      terrain_route_point_source:'tower_bases',terrain_zones:zones(),seed_mode:get(modeId)?.value||'random'};
  }
  function augment(detail){Object.assign(detail,fields());delete detail.terrain_z_min;delete detail.typhoon_z_min;delete detail.holland_z_min;return detail;}
  function terrainConfig(config){
    Object.assign(config,{case_interpolation_method:get('terrainCaseMethod')?.value||'linear',route_point_source:'tower_bases',zones:zones(),
      crest:storedControlValue(rawValueFromInput(get('terrainCrest')))||'',Lu:numberInputValue('terrainLu',''),Ld:numberInputValue('terrainLd',''),slope:numberInputValue('terrainSlope','')});
    if(config.elevation_model!=='analytic')config.origin=[0,0];
    delete config.z_min;return config;
  }
  function restore(detail={}) {
    if(!mounted){restorePending=detail;return;}
    policyVersion=detail.terrain_match_version||((detail.terrain_enabled||detail.terrain_zones?.length)?1:2);
    historicalCode=!catalog.codes.includes(detail.terrain_code_model)&&detail.terrain_code_model&&detail.terrain_code_model!=='none'?detail.terrain_code_model:null;
    matchingMode=detail.terrain_match_mode||((detail.terrain_enabled||detail.terrain_zones?.length)?'legacy':'auto');
    if(detail.wind_case_type==='normal_strong_wind'&&!Number.isFinite(Number(detail.theta_deg))||detail.wind_case_type==='normal_strong_wind'&&(detail.theta_deg===undefined||detail.theta_deg===null||String(detail.theta_deg).trim()===''))setControlValue('thetaDeg','');
    for(const key of Object.keys(directionByCase))delete directionByCase[key];Object.assign(directionByCase,detail.wind_direction_by_case||{});rememberWindDirection();
    setControlValue('terrainLh',detail.terrain_lh??'');
    get('terrainCaseMethod').value=detail.terrain_case_interpolation_method||'linear';
    savedZones=structuredClone(detail.terrain_zones||[]);
    for(const id of ['seedMode','typhoonSeedMode','hollandSeedMode'])get(id).value=detail.seed_mode||'fixed';
    get('terrainLegacyPads').hidden=!get('terrainFoundationPadsEnabled')?.checked;
    lockedBounds=null;terrainData=null;factors=null;windData=null;windError=null;factorError=null;
    sync();scheduleWind();scheduleFactors();
  }
  function sync() {
    if(!mounted)return;
    syncMatchingControls();
    const enabled=get('terrainEnabled')?.checked&&get('sourceType')?.value!=='cfd_velocity';
    get('terrainCaseMethod').disabled=!enabled||get('elevationModel')?.value!=='case_linear';
    const shape=get('terrainShape')?.value;
    if(enabled&&get('elevationModel')?.value==='analytic'&&['ridge_bell2d','sinusoidal2d','escarpment'].includes(shape))clearAndDisableControl('terrainLy');
    if(enabled&&!['CN_GB50009','HK2019'].includes(get('terrainCodeModel')?.value))clearAndDisableControl('terrainSlope');
    if(enabled&&get('terrainCodeModel')?.value==='ASCE7')clearAndDisableControl('terrainLd');
    syncCompactRows();
    for(const [id,seed] of [['seedMode','seed'],['typhoonSeedMode','typhoonSeed'],['hollandSeedMode','hollandSeed']]){
      if(!get(id))continue;const random=get(id).value==='random';get(seed).readOnly=random;get(seed).classList.toggle('seed-auto',random);
      get(seed).setAttribute('aria-label',loc(random?'自动分配随机种子':'指定随机种子',random?'Seed assigned at generation':'User-specified seed',random?'自動分配隨機種子':'指定隨機種子'));
    }
  }
  function mountTerrain() {
    const panel=get('terrainPreview2d');
    get('terrainZMin').closest('tr').hidden=true;
    const pads=document.createElement('details');pads.id='terrainLegacyPads';pads.className='terrain-legacy-pads';
    pads.innerHTML='<summary>'+label('已有项目的平台设置','Saved-project foundation settings','已有專案的平台設定')+'</summary><table class="param-table"><tbody></tbody></table>';
    const row=get('terrainFoundationPadsEnabled').closest('tr'),size=get('terrainFoundationPadHalfWidth').closest('tr');
    row.closest('table').after(pads);pads.querySelector('tbody').append(row,size);pads.hidden=!get('terrainFoundationPadsEnabled').checked;
    const option=(value,cn,en,tw)=>`<option value="${value}" data-localized-zh-cn="${cn}" data-localized-en="${en}" data-localized-zh-tw="${tw}">${loc(cn,en,tw)}</option>`;
    const method=document.createElement('tr');method.innerHTML='<th>'+label('塔底高程插值','Tower-base interpolation','塔底高程插值')+'</th><td><select id="terrainCaseMethod">'+option('linear','线性','Linear','線性')+option('pchip','保持形状的平滑插值','Shape-preserving smooth','保持形狀的平滑插值')+option('nearest','最近点','Nearest','最近點')+'</select></td><td>'+label('自动读取塔底坐标。','Tower-base coordinates are read automatically.','自動讀取塔底座標。')+'</td>';
    get('elevationModel').closest('tr').after(method);
    const extra=document.createElement('div');extra.className='terrain-simple-preview';
    extra.innerHTML='<div class="terrain-preview-options">'+button('terrainFitRange','适配显示范围','Fit display bounds','適配顯示範圍')+button('terrainInputGuide','地形填写帮助','Terrain input guide','地形填寫說明')+'</div>'+
      '<p class="terrain-parameter-effects">'+label('H 改变高度；Lx/Ly 改变宽度；原点和轴角改变位置与方向。','H changes height; Lx/Ly change width; origin and axis angle change position and orientation.','H 改變高度；Lx/Ly 改變寬度；原點和軸角改變位置與方向。')+'</p>'+
      '<div class="terrain-plan-key"><span class="terrain-origin-key">'+label('蓝色：解析原点与局部轴','Blue: analytical origin and local axes','藍色：解析原點與局部軸')+'</span><span class="terrain-factor-key">'+label('橙色：修正山顶与影响范围','Orange: factor crest and influence extent','橙色：修正山頂與影響範圍')+'</span></div>'+
      '<p id="terrainCompatibilityNote" class="terrain-compatibility-note" hidden></p>'+
      '<div class="wind-chart-actions">'+label('地形修正效果','Terrain correction effect','地形修正效果','h5')+button('terrainFactorsExport','导出倍率 Excel','Export multipliers to Excel','匯出倍率 Excel')+'</div><canvas id="terrainWindFactors"></canvas>'+
      '<p class="terrain-parameter-effects terrain-factor-help">'+label('山顶、Lu/Ld 和坡比改变修正范围与幅度。MU：风速；Kq：风压；KI：湍流强度。','Crest, Lu/Ld and slope change the correction extent and magnitude. MU: wind speed; Kq: pressure; KI: turbulence intensity.','山頂、Lu/Ld 和坡比改變修正範圍與幅度。MU：風速；Kq：風壓；KI：湍流強度。')+'</p>'+
      '<p id="terrainFactorStatus" class="muted" aria-live="polite"></p>';
    panel.append(extra);
    get('terrainFitRange').onclick=()=>{lockedBounds=null;scheduleTerrainTowerPreview(0);};
    get('terrainInputGuide').onclick=()=>window.open('/terrain-wind-guide.html?lang='+encodeURIComponent(currentLanguage),'_blank','noopener');
    get('terrainFactorsExport').disabled=true;
    get('terrainFactorsExport').onclick=()=>downloadPreview('terrain_factors');
  }

  function mountRandom() {
    const base=get('randomBaseWindPanel'),stack=base.parentElement,layout=document.createElement('div'),left=document.createElement('div'),right=document.createElement('aside');
    layout.className='wind-parameter-layout';left.className='wind-parameter-inputs';right.className='wind-parameter-preview';right.id='windParameterPreview';
    stack.insertBefore(layout,base);layout.append(left,right);
    for(const id of ['randomBaseWindPanel','normalStrongWindPanel','typhoonWindPanel','hollandWindPanel','typhoonFullProcessWindPanel'])if(get(id))left.append(get(id));
    for(const [input,id] of [['seed','seedMode'],['typhoonSeed','typhoonSeedMode'],['hollandSeed','hollandSeedMode']]){
      const select=document.createElement('select');select.id=id;
      for(const [value,...names] of [['random','自动随机','Automatic random','自動隨機'],['fixed','用户指定','User specified','使用者指定']]){
        const option=new Option('',value);setLocalizedElementText(option,...names);select.add(option);
      }
      get(input).before(select);
      select.onchange=()=>{sync();scheduleWind();};
    }
    right.innerHTML=label('风场参数实时预览','Live wind-parameter preview','風場參數即時預覽','h4')+
      '<div class="wind-preview-controls"><label>'+label('荷载点','Load point','荷載點')+'<select id="windParameterPoint"><option value="1">P1</option></select></label><label>'+label('剖面最高高度 m','Profile height limit m','剖面最高高度 m')+'<input id="windParameterHeight" type="number" step="any" min="1" data-localized-placeholder-zh-cn="自动" data-localized-placeholder-en="Auto" data-localized-placeholder-zh-tw="自動" placeholder="'+loc('自动','Auto','自動')+'"></label><label id="windParameterTimeLabel" hidden>'+label('预览时刻 h','Preview time h','預覽時刻 h')+'<input id="windParameterTime" type="number" step="any" min="0" data-localized-placeholder-zh-cn="过程中央时刻" data-localized-placeholder-en="Mid-process time" data-localized-placeholder-zh-tw="過程中央時刻" placeholder="'+loc('过程中央时刻','Mid-process time','過程中央時刻')+'"></label></div>'+
      '<div class="wind-preview-grid"><div>'+label('平均风速剖面','Mean-wind profile','平均風速剖面','h5')+'<canvas id="windMeanProfile"></canvas><p class="wind-preview-help">'+label('参考风速与剖面控制均值；地形改变离地高度与修正。','Reference speed and profile set the mean; terrain changes clearance and correction.','參考風速與剖面控制均值；地形改變離地高度與修正。')+'</p></div><div>'+label('目标功率谱','Target power spectra','目標功率譜','h5')+'<canvas id="windTargetSpectrum"></canvas><p class="wind-preview-help">'+label('谱幅值表示脉动强度，频率表示变化快慢。','Spectrum magnitude shows fluctuation strength; frequency shows variation rate.','譜幅值表示脈動強度，頻率表示變化快慢。')+'</p></div><div>'+label('空间相干曲线','Spatial coherence','空間相干曲線','h5')+'<canvas id="windCoherencePlot"></canvas><p class="wind-preview-help">'+label('相距 50 m 的示意点对；衰减系数越大，相干越低。','Illustrative points 50 m apart; larger decay coefficients reduce coherence.','相距 50 m 的示意點對；衰減係數越大，相干越低。')+'</p></div></div><div id="windStageComparison" hidden></div><div id="windTrackPanel" hidden>'+label('台风路径与当前空间状态','Typhoon track and current spatial state','颱風路徑與目前空間狀態','h5')+'<canvas id="windTrackMap"></canvas><p id="windTrackInfo" class="muted"></p><div id="windTrackLocations"></div></div><p id="windParameterSampling" class="muted"></p><p id="windParameterSeed" class="muted"></p><p id="windParameterStatus" class="muted" aria-live="polite"></p>';
    for(const row of left.querySelectorAll('tr')){
      if(row.cells.length<3)continue;const note=row.cells[2];if(note.querySelector('input,select,textarea'))continue;
      row.dataset.windHelp=note.textContent.trim();note.hidden=true;
      const trigger=document.createElement('button');trigger.type='button';trigger.className='terrain-help-trigger';while(row.cells[0].firstChild)trigger.append(row.cells[0].firstChild);row.cells[0].append(trigger);
      trigger.setAttribute('aria-describedby','terrainParameterTooltip');
      const show=(event)=>{const tooltip=get('terrainParameterTooltip');tooltip.textContent=localizeRuntimeMessage(row.dataset.windHelp);tooltip.hidden=false;const rect=(event.target||trigger).getBoundingClientRect();tooltip.style.left=Math.max(8,Math.min(rect.left,innerWidth-tooltip.offsetWidth-8))+'px';tooltip.style.top=Math.max(8,Math.min(rect.bottom+8,innerHeight-tooltip.offsetHeight-8))+'px';};
      row.addEventListener('pointerover',show);row.addEventListener('focusin',show);row.addEventListener('pointerleave',()=>get('terrainParameterTooltip').hidden=true);row.addEventListener('focusout',()=>get('terrainParameterTooltip').hidden=true);
    }
  }
  function mount() {
    if(mounted||!get('terrainPreview2d')||!get('randomBaseWindPanel'))return;
    mounted=true;mountTerrain();mountRandom();mountMatchingControls();
    const mean=get('windMeanProfile'),actions=document.createElement('div');actions.className='wind-chart-actions';mean.previousElementSibling.before(actions);actions.append(mean.previousElementSibling);
    actions.insertAdjacentHTML('beforeend',button('meanProfileExport','导出剖面 Excel','Export profile to Excel','匯出剖面 Excel'));get('meanProfileExport').disabled=true;get('meanProfileExport').onclick=()=>downloadPreview('mean_profile');
    document.addEventListener('input',changed);document.addEventListener('change',changed);
    document.addEventListener('click',(event)=>{if(event.target.closest('[data-load-target],[data-load-category-target],[data-page-target],[data-wind-case]'))setTimeout(()=>{sync();scheduleWind();scheduleFactors();},0);});
    new ResizeObserver(()=>redraw()).observe(get('windParameterPreview'));
    new IntersectionObserver(async(entries)=>{
      if(entries.some(e=>e.isIntersecting)&&pending3d){const data=pending3d;pending3d=null;try{await renderTerrainTowerInteractive3d(data);}catch(error){terrainPreviewStatus(localizeRuntimeMessage(error.message),true);}}
    }).observe(get('terrainTowerPreview3d'));
    if(restorePending){const detail=restorePending;restorePending=null;restore(detail);}else sync();
    scheduleWind();scheduleFactors();refreshLocalizedElementText(get('windParameterPreview'));
  }
  function changed(event) {
    if(!mounted)return;const n=event.target;
    if(['terrainShape','elevationModel','terrainCodeModel'].includes(n.id)){policyVersion=2;historicalCode=null;if(['analytic','flat'].includes(get('elevationModel').value)){matchingMode='auto';get('terrainManualGeometry').checked=false;}else matchingMode='manual';}
    if(n.closest('.wind-parameter-layout')||n.id==='thetaDeg'||n.id==='terrainCaseMethod'||n.id==='terrainLh'||TERRAIN_CONTROL_IDS.includes(n.id)||n.id==='terrainEnabled'){
      factors=null;factorError=null;get('terrainFactorStatus').textContent='';sync();scheduleWind();scheduleFactors();
      if(n.id==='terrainCaseMethod')scheduleTerrainTowerPreview();
    }
  }
  function factorDetail() {
    const terrain=collectTerrainPreviewConfig();const out={schema_version:2,source_type:'stochastic_code',coherence_type:canonicalWindCoherence(get('coherenceType').value),terrain_match_version:policyVersion,wind_direction_required:true,terrain_match_mode:matchingPolicy(),wind_case_type:get('windCaseType')?.value||'normal_strong_wind',theta_deg:optional(get('thetaDeg').value),
      ne_per_group:positiveIntegerValue('nePerGroup'),tower_wind_level_rows:collectTowerWindLevelRows(),terrain_enabled:terrain.enabled,terrain_zones:terrain.zones,
      elevation_model:terrain.elevation_model,terrain_shape:terrain.shape,terrain_origin:terrain.elevation_model==='analytic'?parseVector(terrain.origin||'0 0'):[0,0],terrain_h:terrain.H,terrain_lx:terrain.Lx,terrain_ly:terrain.Ly,
      terrain_ridge_axis_deg:terrain.ridge_axis_deg,terrain_case_interpolation_method:terrain.case_interpolation_method,terrain_route_point_source:terrain.route_point_source,
      custom_elevation_points:terrain.custom_elevation_points,custom_elevation_method:terrain.custom_elevation_method,terrain_foundation_pads_enabled:terrain.foundation_pads_enabled,
      terrain_foundation_pad_half_width:terrain.foundation_pad_half_width,terrain_foundation_transition_width:terrain.foundation_transition_width};
    const ids={terrain_code_model:'terrainCodeModel',terrain_type:'terrainType',terrain_factor_type:'terrainFactorType',terrain_lh:'terrainLh',terrain_lu:'terrainLu',terrain_ld:'terrainLd',terrain_slope:'terrainSlope',
      terrain_crest:'terrainCrest',s_location:'terrainSLocation',hk_iv_z:'hkIvZ',eu_s:'euS',asce_exposure:'asceExposure',asce_k1:'asceK1',asce_gamma:'asceGamma',asce_mu_upwind:'asceMuUpwind',asce_mu_downwind:'asceMuDownwind',
      aij_c1:'aijC1',aij_c2:'aijC2',aij_c3:'aijC3',aij_ei:'aijEI',manual_mu:'manualMU',manual_kq:'manualKq',manual_ki:'manualKI',basin_kq:'basinKq',valley_pass_kq:'valleyPassKq',custom_factor_points:'customFactorPoints',custom_factor_method:'customFactorMethod'};
    for(const [key,id] of Object.entries(ids)){
      const n=get(id);if(!n||n.disabled)continue;const value=n.value.trim();if(!value)continue;
      out[key]=id==='terrainCrest'?parseVector(value):n.type==='number'?Number(value):value;
    }
    if(get('windCaseType')?.value==='typhoon_full_process'){
      const current=windPayload('custom',{includeCaseOverride:false}).wind_detail;
      for(const [key,value] of Object.entries(current))if(key.startsWith('holland_'))out[key]=value;
      out.wind_case_type='typhoon_full_process';
    }
    return out;
  }
  function body(detail){return {edition:WIND_EDITION,project_id:currentProject,model:collectModelConfig(),case_override:buildCaseOverrideForTowerWindLevels(detail.tower_wind_level_rows||[]),wind_detail:detail,time_s:optional(get('windParameterTime')?.value)===null?null:Number(get('windParameterTime').value)*3600};}
  function scheduleFactors(){
    let changed=false;
    try{const key=JSON.stringify(body(factorDetail()));changed=key!==factorInputKey;if(changed){factorRequest++;factorInputKey=key;}}
    catch{factorRequest++;factorInputKey=null;changed=true;}
    if(factorTimer)clearTimeout(factorTimer);if(get('terrainFactorsExport')&&(changed||!factors||factorError))get('terrainFactorsExport').disabled=true;factorTimer=setTimeout(updateFactors,400);
  }
  async function updateFactors() {
    factorTimer=null;if(!mounted||!get('terrainPreview2d').offsetWidth)return;const request=++factorRequest;
    try{
      const payload=body(factorDetail());const data=await api('/api/terrain-factor-preview',{method:'POST',body:JSON.stringify(payload)});
      if(request!==factorRequest)return;const previous=lastFactorDirection;lastFactorDirection=data.parameters.theta_deg;factors=data;factorError=null;lastFactorPayload=structuredClone(payload);renderFactors();redrawTerrain();get('terrainFactorsExport').disabled=!data.correction_profile;
      syncCorrectionVisibility();if(previous!==data.parameters.theta_deg)scheduleTerrainTowerPreview();
      get('terrainFactorStatus').textContent=data.warnings.map(x=>localizeRuntimeMessage(x)).join('；');
      get('terrainFactorStatus').classList.toggle('error-text',!!data.warnings.length);
    }catch(error){if(request!==factorRequest)return;factorError=error.message;factors=null;get('terrainFactorsExport').disabled=true;syncCorrectionVisibility();refreshMatchingStatus();get('terrainFactorStatus').textContent=localizeRuntimeMessage(error.message);get('terrainFactorStatus').classList.add('error-text');}
  }
  function scheduleWind(){windRequest++;if(windTimer)clearTimeout(windTimer);if(get('meanProfileExport'))get('meanProfileExport').disabled=true;windTimer=setTimeout(updateWind,400);}
  async function updateWind() {
    windTimer=null;if(!mounted||!get('windParameterPreview').offsetWidth)return;const request=++windRequest;
    try{
      const detail=windPayload('custom',{includeCaseOverride:false}).wind_detail;
      if(detail.source_type==='cfd_velocity'){get('windParameterStatus').textContent=loc('CFD 模式采用导入风速。','CFD mode uses imported velocities.','CFD 模式採用匯入風速。');return;}
      const requestBody={...body(detail),point_id:Number(get('windParameterPoint').value)||1,height_max:optional(get('windParameterHeight').value),time_s:optional(get('windParameterTime').value)===null?null:Number(get('windParameterTime').value)*3600};
      get('windParameterStatus').textContent=loc('正在更新参数图…','Updating parameter plots…','正在更新參數圖…');
      const data=await api('/api/wind-parameter-preview',{method:'POST',body:JSON.stringify(requestBody)});
      if(request!==windRequest)return;windData=data;windError=null;
      lastWindPayload=structuredClone(requestBody);get('meanProfileExport').disabled=false;
      const selected=get('windParameterPoint').value;const options=data.points.map(p=>`<option value="${p.point_id}">P${p.point_id} · ${esc(p.part)}</option>`).join('');
      if(get('windParameterPoint').innerHTML!==options){get('windParameterPoint').innerHTML=options;get('windParameterPoint').value=selected||String(data.point_id);}
      get('windParameterTimeLabel').hidden=!data.track;get('windParameterTime').max=data.track?data.track.total_s/3600:'';
      redrawWind();get('windParameterStatus').textContent=data.warnings.length?data.warnings.map(x=>localizeRuntimeMessage(x)).join('；'):'';
      get('windParameterStatus').classList.toggle('error-text',!!data.warnings.length);
    }catch(error){if(request!==windRequest)return;windError=error.message;windData=null;get('meanProfileExport').disabled=true;get('windParameterStatus').textContent=localizeRuntimeMessage(error.message);get('windParameterStatus').classList.add('error-text');clearWindPlots();}
  }
  async function downloadPreview(kind){
    const terrain=kind==='terrain_factors',id=terrain?'terrainFactorsExport':'meanProfileExport',control=get(id),revision=terrain?factorRequest:windRequest;
    const request=terrain?lastFactorPayload:lastWindPayload;if(!request||control.disabled)return;control.disabled=true;
    try{
      const response=await fetch('/api/wind-preview-export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,language:currentLanguage,request})});
      if(!response.ok){const data=await response.json();throw Error(data.error||loc('导出失败','Export failed','匯出失敗'));}
      const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=terrain?'terrain_multipliers.xlsx':'mean_wind_profile.xlsx';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(error){get(terrain?'terrainFactorStatus':'windParameterStatus').textContent=loc('导出失败：','Export failed: ','匯出失敗：')+localizeRuntimeMessage(error.message);}
    finally{if(revision===(terrain?factorRequest:windRequest))control.disabled=false;}
  }
  function segmentedValues(coordinates,values,breaks,swap=false){
    return coordinates.flatMap((coordinate,i)=>[...(breaks?.[i]?[[NaN,NaN]]:[]),swap?[values[i],coordinate]:[coordinate,values[i]]]);
  }
  function prepare(id,height=250) {
    const c=get(id);if(!c)return null;const w=Math.max(c.getBoundingClientRect().width,120),ratio=devicePixelRatio||1;c.width=Math.round(w*ratio);c.height=Math.round(height*ratio);c.style.height=height+'px';
    const ctx=c.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,height);ctx.font='11px sans-serif';return {ctx,w,h:height};
  }
  function niceAxis(low,high,count=5,zero=false,minStep=0){
    if(zero){low=Math.min(low,0);high=Math.max(high,0);}
    const span=Math.max(high-low,1e-9),raw=span/count,base=10**Math.floor(Math.log10(raw));
    const step=Math.max(minStep,([1,2,2.5,5,10].find(v=>v*base>=raw)||10)*base);
    const min=Math.floor(low/step)*step,max=Math.ceil(high/step)*step;
    const values=[];for(let i=0;i<=Math.round((max-min)/step);i++)values.push(Number((min+i*step).toPrecision(12)));
    return {min,max:max>min?max:min+step,step,values};
  }

  function plot(id,series,xLabel,yLabel,options={}) {
    const view=prepare(id,options.height||245);if(!view)return;const {ctx,w,h}=view;
    const good=series.flatMap(s=>s.values).filter(([x,y])=>Number.isFinite(x)&&Number.isFinite(y)&&(!options.logX||x>0)&&(!options.logY||y>0));if(!good.length){get(id+'Legend')?.replaceChildren();get(id).plotValues=[];ctx.fillStyle=getComputedStyle(document.body).getPropertyValue('--text');ctx.textAlign='left';const clearance=windData?.profile?.actual_clearance;const noFrequency=windData?.spectrum?.frequencies?.length===0;const message=id==='windTargetSpectrum'?(noFrequency?loc('当前时长与频率上限没有有效频率。','No valid frequencies for the selected duration and cutoff.','目前時長與頻率上限沒有有效頻率。'):clearance<0?loc('所选点位于地面以下，谱不可用。','Selected point lies below ground; spectrum unavailable.','所選點位於地面以下，譜不可用。'):(windData?.profile?.actual_mean===0?loc('所选点平均风速为零，目标谱全零。','Selected point has zero mean wind; target spectrum is zero.','所選點平均風速為零，目標譜全零。'):loc('目标谱没有正值；当前湍流与谱参数未产生可显示的脉动能量。','The spectrum has no positive values; the turbulence and spectrum settings produce no plottable fluctuation energy.','目標譜沒有正值；目前湍流與譜參數未產生可顯示的脈動能量。'))):loc('无可绘制数据','No plottable data','無可繪製資料');ctx.fillText(message,12,30,w-24);get(id).emptyReason=message;return;}get(id).emptyReason='';
    const tx=x=>options.logX?Math.log10(x):x,ty=y=>options.logY?Math.log10(y):y;
    let xmin=Math.min(...good.map(p=>tx(p[0]))),xmax=Math.max(...good.map(p=>tx(p[0]))),ymin=Math.min(...good.map(p=>ty(p[1]))),ymax=Math.max(...good.map(p=>ty(p[1])));
    if(options.zeroY)ymin=0;if(options.ymax!==undefined)ymax=options.ymax;
    if(xmax===xmin)xmax=xmin+1;if(ymax===ymin){if(id==='terrainWindFactors'){ymin-=.05;ymax+=.05;}else ymax=ymin+1;}
    const xaxis=!options.logX?niceAxis(xmin,xmax,w<360?3:5,false,id==='terrainWindFactors'?5:0):null;if(xaxis){xmin=xaxis.min;xmax=xaxis.max;}
    const left=55,right=w-18,top=30,bottom=h-45;
    const sx=x=>left+(tx(x)-xmin)/(xmax-xmin)*(right-left),sy=y=>bottom-(ty(y)-ymin)/(ymax-ymin)*(bottom-top);
    const text=getComputedStyle(document.body).getPropertyValue('--text')||'#b7c7d8',grid=getComputedStyle(document.body).getPropertyValue('--border')||'#56616b';
    ctx.strokeStyle=grid;ctx.fillStyle=text;ctx.lineWidth=1;
    const ticks=w<360?2:4;
    for(let i=0;i<=ticks;i++){
      const px=left+(right-left)*i/ticks,py=bottom-(bottom-top)*i/ticks;
      ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke();
      const x=xmin+(xmax-xmin)*i/ticks,y=ymin+(ymax-ymin)*i/ticks;
      if(options.logX){ctx.textAlign='center';ctx.fillText(options.logX?Math.pow(10,x).toPrecision(2):x.toFixed(Math.abs(xmax-xmin)<5?2:0),px,bottom+17);}
      ctx.textAlign='right';ctx.fillText(options.logY?Math.pow(10,y).toExponential(1):y.toFixed(Math.abs(ymax-ymin)<5?2:0),left-5,py+3);
    }
    if(xaxis)for(const x of xaxis.values){ctx.textAlign='center';ctx.fillText(Number(x.toPrecision(6)).toString(),sx(x),bottom+17);}
    if(xmin<=0&&xmax>=0&&!options.logX){ctx.strokeStyle=text;ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(sx(0),top);ctx.lineTo(sx(0),bottom);ctx.stroke();}
    ctx.textAlign='left';ctx.fillText(yLabel,4,14,Math.max(w-8,1));ctx.textAlign='right';ctx.fillText(xLabel,right,h-5,Math.max(w-12,1));
    ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
    series.forEach((s,i)=>{
      ctx.strokeStyle=s.color||colors[i%colors.length];ctx.lineWidth=s.dash?1.5:2;ctx.setLineDash(s.dash||[]);ctx.beginPath();let open=false;
      for(const [x,y] of s.values){if(!Number.isFinite(x+y)||(options.logX&&x<=0)||(options.logY&&y<=0)){open=false;continue;}if(s.scatter){ctx.moveTo(sx(x)+2,sy(y));ctx.arc(sx(x),sy(y),2,0,2*Math.PI);}else if(open)ctx.lineTo(sx(x),sy(y));else{ctx.moveTo(sx(x),sy(y));open=true;}}
      ctx.stroke();ctx.setLineDash([]);
    });ctx.restore();
    if(options.boundaries){ctx.strokeStyle=grid;ctx.lineWidth=1;ctx.setLineDash([3,3]);for(const boundary of options.boundaries.filter(b=>b.discontinuous)){const x=boundary.coordinate;if(x<xmin||x>xmax)continue;ctx.beginPath();ctx.moveTo(sx(x),top);ctx.lineTo(sx(x),bottom);ctx.stroke();}ctx.setLineDash([]);}
    let legend=get(id+'Legend');if(!legend){legend=document.createElement('div');legend.id=id+'Legend';legend.className='wind-chart-legend';get(id).after(legend);}
    const legendHtml=series.map((s,i)=>'<span style="color:'+esc(s.color||colors[i%colors.length])+'"><i></i>'+esc(s.name||'')+'</span>').join('');if(legend.innerHTML!==legendHtml)legend.innerHTML=legendHtml;
    get(id).plotValues=series.map(s=>({name:s.name,values:s.values}));
  }
  function redrawTerrain() {
    const cfg=terrainData?.terrain?.parameters||{},p=factors?.parameters;
    const note=get('terrainCompatibilityNote');note.hidden=!savedZones.length;
    note.textContent=savedZones.length?loc('当前项目保留既有分区配置。','This project retains its saved region configuration.','目前專案保留既有分區配置。'):'';
    const canvas=get('terrainPlan2d'),t=canvas?.terrainTransform;
    if(t){
      const ctx=canvas.getContext('2d'),sx=x=>t.left+(x-t.xMin)*t.scale,sy=y=>t.top+(t.yMax-y)*t.scale;
      const origin=cfg.elevation_model==='analytic'?parseVector(cfg.origin||'0 0'):[0,0],crest=p?.crest||(cfg.crest?parseVector(cfg.crest):origin);
      ctx.save();ctx.beginPath();ctx.rect(t.left,t.top,t.right-t.left,t.bottom-t.top);ctx.clip();
      const mark=(xy,color)=>{ctx.strokeStyle=color;ctx.fillStyle=color;ctx.beginPath();ctx.arc(sx(xy[0]),sy(xy[1]),4,0,2*Math.PI);ctx.stroke();};
      if(cfg.elevation_model==='analytic'){
        mark(origin,colors[0]);const a=Number(cfg.ridge_axis_deg||0)*Math.PI/180;
        for(const [angle,length,text] of [[a,Number(cfg.Lx||300),'x′'],[a+Math.PI/2,Number(cfg.Ly||cfg.Lx||300),'y′']]){
          const end=[origin[0]+length*Math.cos(angle),origin[1]+length*Math.sin(angle)];ctx.strokeStyle=colors[0];ctx.beginPath();ctx.moveTo(sx(origin[0]),sy(origin[1]));ctx.lineTo(sx(end[0]),sy(end[1]));ctx.stroke();ctx.fillStyle=colors[0];
          ctx.fillText(text,Math.max(t.left+3,Math.min(sx(end[0])+4,t.right-18)),Math.max(t.top+13,Math.min(sy(end[1])-4,t.bottom-3)));
        }
      }
      if(p?.factor_active){
        mark(crest,colors[1]);const a=p.theta_deg*Math.PI/180,u=[Math.cos(a),Math.sin(a)],up=p.influence_up,down=p.influence_down;
        ctx.strokeStyle=colors[1];ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(sx(crest[0]-up*u[0]),sy(crest[1]-up*u[1]));ctx.lineTo(sx(crest[0]+down*u[0]),sy(crest[1]+down*u[1]));ctx.stroke();
      }
      ctx.restore();
    }
    refreshMatchingStatus();syncCorrectionVisibility();
    const profile=factors?.correction_profile;
    if(profile&&!get('terrainWindFactors').hidden){
      plot('terrainWindFactors',[['mu','MU'],['kq','Kq'],['ki','KI']].map(([key,name])=>({name,values:segmentedValues(profile.station,profile[key],profile.break_before)})),loc('沿风向距等效坡顶 m','Along-wind distance from equivalent crest m','沿風向距等效坡頂 m'),loc('倍率','Multiplier','倍率'),{height:240,boundaries:profile.boundaries});
      const help=get('terrainWindFactors').parentElement.querySelector('p.terrain-factor-help');if(help)help.textContent=loc('当前风向剖面，统一离地高度 ','Current flow-direction section, common height above ground ','目前風向剖面，統一離地高度 ')+profile.height+' m · MU: '+loc('风速倍率','speed multiplier','風速倍率')+' · Kq: '+loc('风压倍率','pressure multiplier','風壓倍率')+' · KI: '+loc('湍流强度附加倍率','additional turbulence-intensity multiplier','湍流強度附加倍率')+' · '+loc('倍率 1 表示无附加修正。','A multiplier of 1 means no additional correction.','倍率 1 表示無附加修正。');
      if(help&&profile.boundaries?.some(b=>b.discontinuous))help.textContent+=' '+loc('虚线为规范范围边界；曲线在此断开。','Dotted lines mark code-domain boundaries; curves are separated there.','虛線為規範範圍邊界；曲線在此斷開。');
    }else if(factors&&matchingPolicy()==='legacy'&&!get('terrainWindFactors').hidden){
      // Historical manual cases use markers; connecting unlike heights is misleading.
      const pts=factors.points.filter(p=>p.valid),a=factors.parameters.theta_deg*Math.PI/180,c=factors.parameters.crest;
      const along=p=>(p.x-c[0])*Math.cos(a)+(p.y-c[1])*Math.sin(a);
      plot('terrainWindFactors',[['mu','MU'],['kq','Kq'],['ki','KI']].map(([key,name])=>({name,scatter:true,values:pts.map(p=>[along(p),p[key]])})),loc('沿风向距山顶 m','Along-wind distance from crest m','沿風向距山頂 m'),loc('倍率','Multiplier','倍率'),{height:240});
    }

  }

  function table(columns,rows){return '<table class="compact-data-table"><thead><tr>'+columns.map(c=>'<th>'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(value=>'<td>'+esc(value)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';}
  function renderFactors(){}



  function refreshCachedStatus(){
    if(factorError)get('terrainFactorStatus').textContent=localizeRuntimeMessage(factorError);
    else if(factors)get('terrainFactorStatus').textContent=factors.warnings.map(x=>localizeRuntimeMessage(x)).join('；');
    if(windError)get('windParameterStatus').textContent=localizeRuntimeMessage(windError);
    else if(windData)get('windParameterStatus').textContent=windData.warnings.map(x=>localizeRuntimeMessage(x)).join('；');
    refreshLocalizedElementText(get('terrainLegacyPads'));
    refreshLocalizedElementText(get('terrainCaseMethod'));
  }
  function redrawWind() {
    if(!windData)return;const d=windData,p=d.profile;
    plot('windMeanProfile',[{name:loc('未修正','Base','未修正'),values:p.heights.map((z,i)=>[p.base[i],z]),dash:[4,3]},{name:loc('地形修正后','Terrain-corrected','地形修正後'),values:segmentedValues(p.heights,p.corrected,p.break_before,true)}],loc('平均风速 m/s','Mean wind m/s','平均風速 m/s'),loc('离地高度 m','Height above ground m','離地高度 m'),{zeroY:true});
    plot('windTargetSpectrum',Object.entries(d.spectrum.components).map(([key,values])=>({name:'S'+key,values:values.map((v,i)=>[d.spectrum.frequencies[i],v])})),loc('频率 Hz','Frequency Hz','頻率 Hz'),'PSD (m²/s)',{logX:true,logY:true});
    const names={longitudinal:loc('顺风','Along wind','順風'),lateral:loc('横风','Across wind','橫風'),vertical:loc('竖向','Vertical','豎向')};
    plot('windCoherencePlot',Object.entries(d.coherence.curves).map(([key,values])=>({name:names[key],values:values.map((v,i)=>[d.coherence.frequencies[i],v])})),loc('频率 Hz','Frequency Hz','頻率 Hz'),loc('相干度','Coherence','相干度'),{logX:true,zeroY:true,ymax:1});
    get('windStageComparison').hidden=!d.stages.length;
    get('windStageComparison').innerHTML=d.stages.length?label('台风阶段参数对比','Typhoon-stage comparison','颱風階段參數對比','h5')+table([loc('阶段','Stage','階段'),loc('均值 U m/s','Mean U m/s','均值 U m/s'),loc('均值 W m/s','Mean W m/s','均值 W m/s'),'Iu'],d.stages.map(s=>[s.stage+(s.selected?' *':''),s.mean_u,s.mean_w,s.iu])):'';
    get('windTrackPanel').hidden=!d.track;if(d.track)drawTrack(d.track);
    const s=d.sampling;get('windParameterSampling').textContent=`dt=${s.dt} s · Δf=${s.df.toPrecision(4)} Hz · ${loc('有效截断','Effective cutoff','有效截斷')}=${s.actual_fmax.toFixed(3)} Hz · ${loc('输出 Nyquist','Output Nyquist','輸出 Nyquist')}=${s.output_nyquist.toFixed(3)} Hz · ${loc('频率数','Frequency count','頻率數')}=${s.frequency_count}`;
    get('windParameterSeed').textContent=d.seed_mode==='random'?loc('自动随机：正式生成时分配并记录种子；理论剖面与谱不随种子改变。','Automatic random: assign and record a seed at generation; theoretical profiles and spectra do not depend on it.','自動隨機：正式產生時分配並記錄種子；理論剖面與譜不隨種子改變。'):loc('指定种子：','Specified seed: ','指定種子：')+d.seed;
  }
  function drawTrack(data) {
    const view=prepare('windTrackMap',320);if(!view)return;const {ctx,w,h}=view;
    const all=[...data.centers,...data.locations.map(p=>[p.x,p.y]),[data.center[0]-data.rmax,data.center[1]-data.rmax],[data.center[0]+data.rmax,data.center[1]+data.rmax]];
    const xmin=Math.min(...all.map(p=>p[0])),xmax=Math.max(...all.map(p=>p[0])),ymin=Math.min(...all.map(p=>p[1])),ymax=Math.max(...all.map(p=>p[1]));const scale=Math.min((w-90)/Math.max(xmax-xmin,1),(h-65)/Math.max(ymax-ymin,1));
    const sx=x=>50+(x-xmin)*scale,sy=y=>h-35-(y-ymin)*scale;ctx.strokeStyle=colors[0];ctx.lineWidth=2;ctx.beginPath();data.centers.forEach((p,i)=>i?ctx.lineTo(sx(p[0]),sy(p[1])):ctx.moveTo(sx(p[0]),sy(p[1])));ctx.stroke();
    ctx.strokeStyle=colors[1];ctx.beginPath();ctx.arc(sx(data.center[0]),sy(data.center[1]),data.rmax*scale,0,2*Math.PI);ctx.stroke();ctx.fillStyle=colors[1];ctx.beginPath();ctx.arc(sx(data.center[0]),sy(data.center[1]),5,0,2*Math.PI);ctx.fill();ctx.fillText(loc('台风中心','Typhoon centre','颱風中心'),Math.max(5,Math.min(sx(data.center[0])+7,w-ctx.measureText(loc('台风中心','Typhoon centre','颱風中心')).width-5)),Math.max(18,sy(data.center[1])-7));
    for(const p of data.locations){ctx.fillStyle=colors[3];ctx.beginPath();ctx.arc(sx(p.x),sy(p.y),3,0,2*Math.PI);ctx.fill();const a=p.theta_deg*Math.PI/180;ctx.strokeStyle=colors[3];ctx.beginPath();ctx.moveTo(sx(p.x),sy(p.y));ctx.lineTo(sx(p.x)+15*Math.cos(a),sy(p.y)-15*Math.sin(a));ctx.stroke();}
    ctx.fillStyle=getComputedStyle(document.body).getPropertyValue('--text');ctx.fillText('Y (km)',7,15);
    const ticks=w<360?2:4;for(let i=0;i<=ticks;i++){const x=xmin+(xmax-xmin)*i/ticks,y=ymin+(ymax-ymin)*i/ticks;ctx.textAlign='center';ctx.fillText((x/1000).toFixed(0),sx(x),h-17);ctx.textAlign='right';ctx.fillText((y/1000).toFixed(0),44,sy(y)+3);}ctx.fillText('X (km)',w-7,h-3);
    get('windTrackInfo').textContent=`t=${(data.time_s/3600).toFixed(3)} h · ${loc('计算窗口中点','Calculation window centre','計算窗口中點')}=${(data.calculation_window.center_s/3600).toFixed(3)} h · Rmax=${(data.rmax/1000).toFixed(2)} km · Pc=${data.pc.toFixed(1)} hPa · ${loc('计算基准风速','Reference-site speed','計算基準風速')}=${data.speed10.toFixed(2)} m/s · θ=${data.theta_deg.toFixed(1)}° · ${data.region}. `+loc('剖面采用正式计算基准位置；表中单列各线路位置的局部10 m风速。','Profiles use the production reference site; the table lists local 10 m winds at route locations.','剖面採用正式計算基準位置；表中單列各線路位置的局部10 m風速。');
    get('windTrackLocations').innerHTML=table([loc('线路位置','Route location','線路位置'),'U10 / m/s','θ / °'],data.locations.map(p=>[p.name,p.speed10.toFixed(3),p.theta_deg.toFixed(2)]));
    get('windTrackMap').trackValues=data;
  }
  function clearWindPlots(){for(const id of ['windMeanProfile','windTargetSpectrum','windCoherencePlot','windTrackMap']){prepare(id);get(id+'Legend')?.replaceChildren();}get('windTrackPanel').hidden=true;get('windStageComparison').hidden=true;}
  function redraw(){if(!mounted)return;refreshCachedStatus();sync();refreshLocalizedElementText(get('windParameterPreview').closest('.wind-parameter-layout'));refreshLocalizedElementText(get('terrainPreview2d'));refreshLocalizedElementText(get('simWindPanel').querySelector('.terrain-profile-preview'));refreshLocalizedElementText(get('terrainShape'));redrawTerrain();renderFactors();redrawWind();}
  window.TLSTerrainWind={mount,restore,sync,fields,augment,terrainConfig,redraw,scheduleWind,scheduleFactors,rememberWindDirection,switchWindDirection,
    async render3dWhenVisible(data){const n=get('terrainTowerPreview3d'),r=n.getBoundingClientRect();if(!n.offsetWidth||!n.offsetHeight||r.bottom<=0||r.top>=innerHeight){pending3d=data;return false;}pending3d=null;await renderTerrainTowerInteractive3d(data);return true;},
    windDirection(){if(get('windCaseType')?.value==='normal_strong_wind')return optional(get('thetaDeg')?.value);const type=get('windCaseType')?.value;return factors?.case===type?factors.parameters.theta_deg:windData?.case===type?windData.parameters.theta_deg:Number(get('thetaDeg')?.value)||0;},
    viewBounds(){return lockedBounds;},
    terrainUpdated(data){terrainData=data;if(!lockedBounds)lockedBounds={...data.terrain.bounds};redrawTerrain();scheduleFactors();},
    diagnostics(){return {terrain:terrainData,factors,wind:windData,legacyRegions:savedZones.length,lockedBounds,policyVersion,historicalCode,historyChartAdded:false};}
  };
})();

(function () {
  "use strict";
  let preview = null, configuration = null, observer = null, activeHelp = null;
  const get = (id) => document.getElementById(id);
  const local = (cn, en, tw) => languageText(cn, en, tw);
  const number = (value, digits = 2) => Number(value).toFixed(digits);
  const bounded = (value, low, high) => Math.max(low, Math.min(high, value));
  const localized = (tag, cn, en, tw, attributes = "") =>
    "<" + tag + " data-localized-zh-cn=\"" + cn + "\" data-localized-en=\"" + en +
    "\" data-localized-zh-tw=\"" + tw + "\"" + attributes + ">" + cn + "</" + tag + ">";

  const helpEnglish = {
    terrainEnabled:"Enable local ground elevation and terrain factors. It can be disabled for ordinary wind.",
    elevationModel:"Source of ground elevations: flat terrain, route interpolation, an analytical surface, or an elevation table.",
    terrainShape:"Ideal surface formula used only by the analytical elevation model.",
    terrainOrigin:"Analytical origin [x y] in model coordinates, in metres. Separate the two numbers with spaces.",
    terrainRidgeAxisDeg:"Counterclockwise angle of local x′ from global +X. A 2D ridge extends along local y′.",
    terrainZMin:"Lower bound for the computed height above ground. It does not move the terrain or structure.",
    terrainFoundationPadsEnabled:"Grade the ground to tower-base elevations only when enabled. Original terrain remains independent.",
    terrainFoundationPadHalfWidth:"Platform half-width and outer transition width, in metres. The full square platform width is twice the half-width.",
    customElevationPoints:"Used by the elevation-table model. Each row contains x, y, h; separate rows with semicolons or newlines.",
    customElevationMethod:"Linear and nearest previews match the calculation. Natural-neighbour preview uses a smooth triangulation approximation. Outside the data hull, use the nearest point.",
    terrainH:"Relative hill height H, upwind distance Lu, downwind influence length Ld, and dimensionless slope. H also controls the analytical surface.",
    terrainCrest:"Crest [x y] for code amplification. It does not move the analytical surface. Automatic mode uses the analytical crest; manual mode requires an explicit crest.",
    terrainLx:"Analytical length scales Lx/Ly, in metres. These are not the upwind/downwind influence distances.",
    terrainCodeModel:"Select the code-based terrain factor model, or choose none to apply no code amplification.",
    terrainFactorType:"For manual and factor-table models: pressure input uses Kq and derives MU=sqrt(Kq); speed input uses MU and derives Kq=MU².",
    terrainType:"Manual equivalent terrain category; automatic mode derives it from the analytical shape.",
    basinKq:"Pressure multipliers for the basin and valley-pass terrain types.",
    terrainSLocation:"HK2019 position factor. Empty values are estimated from position relative to the crest.",
    hkIvZ:"Turbulence intensity used by the HK2019 terrain-factor expression.",
    euS:"EN position factor. Empty values include automatic horizontal-position and height decay.",
    asceExposure:"ASCE exposure category used to select default terrain-factor parameters.",
    asceK1:"ASCE K1, gamma, upwind and downwind parameters. Empty values use exposure- and geometry-based defaults.",
    aijC1:"AIJ mean-speed coefficients C1/C2/C3 and turbulence-intensity multiplier EI.",
    customFactorPoints:"Each row contains x, y, MU, Kq, KI. Use the selected speed or pressure column as the primary factor; derive the other from the square relation.",
    customFactorMethod:"Factor-table interpolation. Outside the data hull, use the nearest point.",
    manualMU:"Read only the primary manual speed or pressure multiplier selected above. Do not multiply MU and Kq together; KI scales turbulence intensity."
  };
  const helpTraditional = {
    terrainEnabled:"啟用地面高程與地形係數；普通風場可關閉地形修正。",
    elevationModel:"地表高程來源：平地、沿線插值、解析地形或高程表。",
    terrainShape:"解析高程模型使用的理想地表公式。",
    terrainOrigin:"解析原點 [x y]，採用模型座標，單位為公尺；兩個數值以空格分隔。",
    terrainRidgeAxisDeg:"局部 x′ 相對全域 +X 逆時針旋轉的角度；二維山脊沿局部 y′ 延伸。",
    terrainZMin:"計算離地高度的下限；不移動地形或結構。",
    terrainFoundationPadsEnabled:"啟用時按塔底高程整平地面，影響離地高度與風荷載；原始地形保持獨立。",
    terrainFoundationPadHalfWidth:"平台半寬與外側過渡寬度，單位為公尺；方形平台全寬為半寬的兩倍。",
    customElevationPoints:"高程表模式使用；每列包含 x、y、h，以分號或換列分隔各列。",
    customElevationMethod:"線性與最近點預覽和計算一致；自然鄰域預覽採用平滑三角插值近似，正式計算採用 MATLAB 自然鄰域插值；資料凸包外採用最近點。",
    terrainH:"相對山高 H、迎風水平距離 Lu、背風影響距離 Ld 與無因次坡比；H 同時控制解析地形高度。",
    terrainCrest:"規範放大所用的山頂 [x y]；不移動解析地形。自動模式取解析山頂；人工模式需明確山頂座標。",
    terrainLx:"解析地形長度尺度 Lx/Ly，單位為公尺；與迎風、背風影響距離不同。",
    terrainCodeModel:"選擇規範地形係數模型；選擇不採用規範修正時，不施加規範放大。",
    terrainFactorType:"手動與係數表模式使用：風壓輸入 Kq 並推導 MU=sqrt(Kq)；風速輸入 MU 並推導 Kq=MU²。",
    terrainType:"人工等效地形類型；自動模式由解析形狀確定。",
    basinKq:"分別用於盆地與谷口地形類型的風壓倍率。",
    terrainSLocation:"HK2019 位置因子；留空時按相對山頂的位置估計。",
    hkIvZ:"HK2019 地形係數公式使用的湍流強度。",
    euS:"EN 位置因子；留空時自動計入水平位置與高度衰減。",
    asceExposure:"ASCE 暴露類別，用於選擇預設地形係數參數。",
    asceK1:"ASCE K1、gamma、迎風與背風參數；留空時按暴露類別與幾何採用預設值。",
    aijC1:"AIJ 平均風速係數 C1/C2/C3 與湍流強度倍率 EI。",
    customFactorPoints:"每列包含 x、y、MU、Kq、KI；按所選風速或風壓欄作為主係數，另一係數由平方關係推導。",
    customFactorMethod:"係數表插值；資料凸包外採用最近點。",
    manualMU:"只讀取所選的手動風速或風壓主倍率；MU 與 Kq 不得相乘，KI 用於縮放湍流強度。"
  };
  const labelTraditional = {
    terrainRidgeAxisDeg:"局部 x′ 軸角 β deg",
    terrainFoundationPadsEnabled:"塔腳基礎平台",
    terrainFoundationPadHalfWidth:"平台半寬/過渡寬度 m",
    terrainCrest:"山頂/坡頂控制點 x y",
    basinKq:"GB 盆地/峽谷 Kq"
  };
  const fieldHelp = {
    terrainOrigin:["解析原点 [x y]，采用模型坐标，单位为米；两个数值以空格分隔。", helpEnglish.terrainOrigin, helpTraditional.terrainOrigin],
    terrainH:["H 是相对山高（m）；解析模型用 H 改变地面高度，留空时原始解析地形高度为 0。其他高程模型中 H 仅用于规范几何。", "H is relative hill height (m). In the analytical model it sets ground height; an empty H gives zero analytical elevation. Other elevation models use H only for code geometry.", "H 是相對山高（m）；解析模型用 H 改變地面高度，留空時原始解析地形高度為 0。其他高程模型中 H 僅用於規範幾何。"],
    terrainLu:["Lu 是沿当前风向的迎风水平距离（m），不改变地表形状；slope 留空时取 H/Lu。", "Lu is the upwind horizontal distance along the current flow direction (m). It does not change the surface; an empty slope uses H/Lu.", "Lu 是沿目前風向的迎風水平距離（m），不改變地表形狀；slope 留空時取 H/Lu。"],
    terrainLd:["Ld 是沿当前风向的背风影响距离（m），不改变地表形状。", "Ld is the downwind influence distance along the current flow direction (m); it does not change the surface.", "Ld 是沿目前風向的背風影響距離（m），不改變地表形狀。"],
    terrainSlope:["slope 是无量纲坡比，不是角度；留空时取 H/Lu。", "Slope is a dimensionless rise/run ratio, not an angle. An empty value uses H/Lu.", "slope 是無因次坡比，不是角度；留空時取 H/Lu。"],
    terrainLx:["Lx 控制解析地形沿局部 x′方向的宽度（m），不等于 Lu 或 Ld。", "Lx controls analytical width along local x′ (m); it is not Lu or Ld.", "Lx 控制解析地形沿局部 x′ 方向的寬度（m），不等於 Lu 或 Ld。"],
    terrainLy:["Ly 控制三维解析地形沿局部 y′方向的宽度（m）；二维山脊、起伏和陡坎不使用 Ly。", "Ly controls 3D analytical width along local y′ (m). The 2D ridge, single-lobe and escarpment models do not use Ly.", "Ly 控制三維解析地形沿局部 y′ 方向的寬度（m）；二維山脊、起伏與陡坎不使用 Ly。"],
    terrainFoundationPadHalfWidth:["平台半宽 a（m）：水平平台全宽为 2a，范围沿全局 X、Y 方向布置。", "Platform half-width a (m): the full level width is 2a, aligned with global X/Y.", "平台半寬 a（m）：水平平台全寬為 2a，範圍沿全域 X、Y 方向布置。"],
    terrainFoundationTransitionWidth:["过渡宽度 t（m）：平台边缘向外衔接原地形的宽度；t=0 时直接截断。", "Transition width t (m): the outer blend from the platform edge to original ground. At t=0 the transition is abrupt.", "過渡寬度 t（m）：平台邊緣向外銜接原地形的寬度；t=0 時直接截斷。"],
    terrainRidgeAxisDeg:["局部 x′方向相对全局 +X 逆时针旋转的角度。二维山脊沿 y′延伸：输入 0° 时山脊沿 Y，90° 时沿 X。", "Counterclockwise local x′ angle from global +X. A 2D ridge extends along y′: 0° gives a Y-aligned ridge; 90° gives an X-aligned ridge.", "局部 x′ 方向相對全域 +X 逆時針旋轉的角度。二維山脊沿 y′ 延伸：輸入 0° 時山脊沿 Y，90° 時沿 X。"]
  };

  function helpText(row, control) {
    const special = fieldHelp[control?.id];
    return special ? local(...special) :
      local(row.dataset.terrainHelpCn, row.dataset.terrainHelpEn, row.dataset.terrainHelpTw);
  }
  function hideHelp() {
    activeHelp = null;
    const tooltip = get("terrainParameterTooltip");
    if (tooltip) tooltip.hidden = true;
  }
  function showHelp(row, control) {
    const tooltip = get("terrainParameterTooltip");
    if (!tooltip || !row) return;
    activeHelp = {row, control};
    tooltip.textContent = helpText(row, control);
    tooltip.hidden = false;
    const anchor = (control || row.cells[0]).getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    tooltip.style.left = bounded(anchor.left, 8, Math.max(8, innerWidth - box.width - 8)) + "px";
    const below = anchor.bottom + 8;
    tooltip.style.top = bounded(below + box.height < innerHeight ? below : anchor.top - box.height - 8, 8, Math.max(8, innerHeight - box.height - 8)) + "px";
  }
  function mountLayout(panel) {
    const stack = get("simWindPanel")?.querySelector(".stacked-panels");
    if (!stack || stack.querySelector(".terrain-input-preview-layout")) return;
    const tables = [...stack.children].filter((element) => element.matches("table.param-table"));
    if (tables.length < 2) return;
    const layout = document.createElement("div"), inputs = document.createElement("div"), aside = document.createElement("aside");
    layout.className = "terrain-input-preview-layout"; inputs.className = "terrain-geometry-inputs"; aside.className = "terrain-input-preview";
    aside.setAttribute("aria-label", local("纯地形实时预览", "Live terrain-only preview", "純地形即時預覽"));
    aside.dataset.terrainPreviewAside = "true";
    stack.insertBefore(layout, tables[0]); layout.append(inputs, aside);
    inputs.append(tables[0], tables[1]); aside.append(panel);
    const tooltip = document.createElement("div");
    tooltip.id = "terrainParameterTooltip"; tooltip.className = "terrain-parameter-tooltip"; tooltip.role = "tooltip"; tooltip.hidden = true;
    document.body.append(tooltip);
    tables.forEach((table) => {
      table.classList.add("terrain-compact-parameters");
      table.querySelectorAll("tbody > tr").forEach((row) => {
        if (row.cells.length < 3) return;
        const explanation = row.cells[2], first = row.cells[1].querySelector("input,select,textarea");
        const original = first?.id === "terrainOrigin" ? fieldHelp.terrainOrigin[0] : sourceTextFromTranslated(explanation.textContent.trim());
        row.dataset.terrainHelpCn = original;
        row.dataset.terrainHelpEn = helpEnglish[first?.id] || translateText(original);
        row.dataset.terrainHelpTw = helpTraditional[first?.id] || toTraditional(original);
        explanation.hidden = true; explanation.classList.add("terrain-explanation-cell");
        const button = document.createElement("button");
        button.type = "button"; button.className = "terrain-help-trigger"; button.setAttribute("aria-describedby", tooltip.id);
        while (row.cells[0].firstChild) button.append(row.cells[0].firstChild);
        row.cells[0].append(button);
        if (labelTraditional[first?.id]) {
          const label = sourceTextFromTranslated(button.textContent.trim());
          setLocalizedElementText(button, label, first.id === "terrainRidgeAxisDeg" ? "Local x′ axis angle β deg" : EN[label] || label, labelTraditional[first.id]);
        }
        row.cells[1].querySelectorAll("input,select,textarea").forEach((control) => control.setAttribute("aria-describedby", tooltip.id));
        row.addEventListener("pointerover", (event) => {
          if (event.target.closest(".terrain-explanation-cell")) return;
          showHelp(row, event.target.closest("input,select,textarea,button"));
        });
        row.addEventListener("pointermove", (event) => {
          const control = event.target.closest("input,select,textarea,button");
          if (!activeHelp || activeHelp.row !== row || activeHelp.control !== control) showHelp(row, control);
        });
        row.addEventListener("pointerleave", hideHelp);
        row.addEventListener("focusin", (event) => showHelp(row, event.target));
        row.addEventListener("focusout", (event) => {if (!row.contains(event.relatedTarget)) hideHelp();});
      });
    });
    document.addEventListener("keydown", (event) => {if (event.key === "Escape") hideHelp();});
    document.addEventListener("scroll", () => {
      if (activeHelp && (activeHelp.row.matches(":hover") || activeHelp.row.contains(document.activeElement))) {
        showHelp(activeHelp.row, activeHelp.control);
      } else hideHelp();
    }, true);
    const longHelp = get("terrainHelpPanel");
    if (longHelp) longHelp.hidden = true;
  }

  function mount() {
    const panel = get("terrainPreview2d");
    if (!panel || panel.dataset.mounted) return;
    panel.dataset.mounted = "true";
    panel.className = "terrain-2d-panel";
    panel.innerHTML =
      localized("h4", "纯地形实时预览", "Live terrain-only preview", "純地形即時預覽") +
      '<div class="terrain-2d-controls"><label>' +
      localized("span", "X 向剖面：固定 Y (m)", "X section: fixed Y (m)", "X 向剖面：固定 Y (m)") +
      '<input id="terrainProfileY" type="number" step="any"></label><label>' +
      localized("span", "Y 向剖面：固定 X (m)", "Y section: fixed X (m)", "Y 向剖面：固定 X (m)") +
      '<input id="terrainProfileX" type="number" step="any"></label></div>' +
      '<div class="terrain-2d-charts"><div class="terrain-2d-plan">' +
      localized("h5", "地面高程俯视图", "Terrain elevation plan", "地面高程俯視圖") +
      '<canvas id="terrainPlan2d" role="img"></canvas>' +
      '</div><div><h5 id="terrainProfileTitleX"></h5><canvas id="terrainSectionX2d" role="img"></canvas></div>' +
      '<div><h5 id="terrainProfileTitleY"></h5><canvas id="terrainSectionY2d" role="img"></canvas></div></div>' +
      '<div class="terrain-2d-legend">' +
      localized("span", "原始地形", "Original terrain", "原始地形", ' class="terrain-2d-raw"') +
      localized("span", "平台整平后地表", "Graded surface", "平台整平後地表", ' class="terrain-2d-graded"') +
      localized("span", "虚线：剖面位置", "Dashed lines: section positions", "虛線：剖面位置") +
      '</div>' +
      '<p id="terrain2dStatus" class="terrain-2d-status" aria-live="polite"></p>' +
      localized("p", "坐标留空时剖面经过解析原点或首个线路控制点。", "Empty coordinates use the analytical origin or first route point.", "座標留空時剖面經過解析原點或首個線路控制點。", ' class="muted terrain-2d-help"');
    mountLayout(panel);
    refreshLocalizedElementText(panel);
    ["terrainProfileX", "terrainProfileY"].forEach((id) => {
      get(id).addEventListener("input", () => {
        updateLabels();
        scheduleTerrainTowerPreview();
      });
    });
    get("terrainPlan2d").addEventListener("click", (event) => {
      const canvas = event.currentTarget, transform = canvas.terrainTransform;
      if (!transform || !preview) return;
      const rect = canvas.getBoundingClientRect(), px = event.clientX - rect.left, py = event.clientY - rect.top;
      if (px < transform.left || px > transform.right || py < transform.top || py > transform.bottom) return;
      get("terrainQueryX").value = number(transform.xMin + (px - transform.left) / transform.scale, 6);
      get("terrainQueryY").value = number(transform.yMax - (py - transform.top) / transform.scale, 6);
      scheduleTerrainElevationQuery(0);
      redraw();
    });
    observer = new ResizeObserver(() => {redraw();window.TLSTerrainWind?.redraw();});
    observer.observe(panel);
    updateLabels();
    pending();
  }

  function updateLabels() {
    if (!get("terrainProfileX")) return;
    ["X", "Y"].forEach((coordinate) => {
      get("terrainProfile" + coordinate).placeholder = local("留空：自动", "Empty: auto", "留空：自動");
      get("terrainProfile" + coordinate).setAttribute("aria-label", local("剖面固定 " + coordinate + " 坐标 (m)", "Fixed section " + coordinate + " coordinate (m)", "剖面固定 " + coordinate + " 座標 (m)"));
      get("terrainSection" + coordinate + "2d").setAttribute("aria-label", local(coordinate + " 向地形剖面", coordinate + " terrain section", coordinate + " 向地形剖面"));
    });
    get("terrainPlan2d").setAttribute("aria-label", local("地面高程俯视图", "Terrain elevation plan", "地面高程俯視圖"));
    get("terrainPreview2d").parentElement.setAttribute("aria-label", local("纯地形实时预览", "Live terrain-only preview", "純地形即時預覽"));
    refreshLocalizedElementText(get("terrainPreview2d"));
    if (activeHelp) showHelp(activeHelp.row, activeHelp.control);
  }

  function prepare(canvas, height) {
    const width = Math.max(canvas.getBoundingClientRect().width, 220);
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    const context = canvas.getContext("2d");
    context.scale(ratio, ratio);
    const palette = chartPalette();
    context.fillStyle = palette.background; context.fillRect(0, 0, width, height);
    context.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif';
    context.fillStyle = palette.text;
    return {context, width, height, palette};
  }

  function vector(value) {
    const values = Array.isArray(value) ? value.map(Number) : String(value || "").match(/[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/g)?.map(Number);
    return values && values.length >= 2 && values.slice(0, 2).every(Number.isFinite) ? values : null;
  }

  function niceAxis(low,high,count=5,zero=false,minStep=0){
    if(zero){low=Math.min(low,0);high=Math.max(high,0);}
    const span=Math.max(high-low,1e-9),raw=span/count,base=10**Math.floor(Math.log10(raw));
    const step=Math.max(minStep,([1,2,2.5,5,10].find(v=>v*base>=raw)||10)*base);
    const min=Math.floor(low/step)*step,max=Math.ceil(high/step)*step;
    const values=[];for(let i=0;i<=Math.round((max-min)/step);i++)values.push(Number((min+i*step).toPrecision(12)));
    return {min,max:max>min?max:min+step,step,values};
  }

  function plan(data) {
    const canvas = get("terrainPlan2d");
    const {context:ctx, width:W, height:H, palette} = prepare(canvas, 260);
    const terrain = data.terrain, bounds = terrain.bounds, vertices = terrain.vertices, nx = terrain.nx, ny = terrain.ny;
    const xSpan = Math.max(bounds.x_max - bounds.x_min, 1), ySpan = Math.max(bounds.y_max - bounds.y_min, 1);
    const scale = Math.min((W - 75) / xSpan, (H - 85) / ySpan);
    const plotW = scale * xSpan, plotH = scale * ySpan;
    const left = 52 + (W - 75 - plotW) / 2, top = 22 + (H - 85 - plotH) / 2;
    const sx = (x) => left + (x - bounds.x_min) * scale;
    const sy = (y) => top + (bounds.y_max - y) * scale;
    const lo = Number(bounds.z_min), hi = Number(bounds.z_max);
    for (let row = 0; row < ny - 1; row++) {
      for (let column = 0; column < nx - 1; column++) {
        const a = vertices[row * nx + column], b = vertices[(row + 1) * nx + column + 1];
        const ratio = bounded(((a[2] + b[2]) / 2 - lo) / Math.max(hi - lo, 1e-9), 0, 1);
        ctx.fillStyle = "hsl(" + (205.2 - 172.8 * ratio) + " 64% " + (42 + 8 * ratio) + "%)";
        ctx.fillRect(sx(a[0]), sy(b[1]), (b[0] - a[0]) * scale + .5, (b[1] - a[1]) * scale + .5);
      }
    }
    ctx.strokeStyle = palette.grid; ctx.lineWidth = 1; ctx.strokeRect(left, top, plotW, plotH);
    ctx.fillStyle = palette.text;
    const ax=niceAxis(bounds.x_min,bounds.x_max,W<400?3:5,false,5),ay=niceAxis(bounds.y_min,bounds.y_max,4,false,5);
    for(const x of ax.values){if(x<bounds.x_min||x>bounds.x_max)continue;ctx.textAlign="center";ctx.fillText(number(x,0),sx(x),top+plotH+18);}
    for(const y of ay.values){if(y<bounds.y_min||y>bounds.y_max)continue;ctx.textAlign="right";ctx.fillText(number(y,0),left-6,sy(y)+4);}
    ctx.strokeStyle=palette.text;ctx.lineWidth=1.5;ctx.beginPath();
    if(bounds.x_min<=0&&bounds.x_max>=0){ctx.moveTo(sx(0),top);ctx.lineTo(sx(0),top+plotH);}
    if(bounds.y_min<=0&&bounds.y_max>=0){ctx.moveTo(left,sy(0));ctx.lineTo(left+plotW,sy(0));}ctx.stroke();
    canvas.axisTicks={x:ax.values.filter(x=>x>=bounds.x_min&&x<=bounds.x_max),y:ay.values.filter(y=>y>=bounds.y_min&&y<=bounds.y_max)};
    ctx.textAlign = "left"; ctx.fillText("Y (m)", 7, 14);
    ctx.textAlign = "right"; ctx.fillText("X (m)", W - 7, H - 23);
    const gradient = ctx.createLinearGradient(left, 0, left + plotW, 0);
    gradient.addColorStop(0, "hsl(205.2 64% 42%)"); gradient.addColorStop(1, "hsl(32.4 64% 50%)");
    ctx.fillStyle = gradient; ctx.fillRect(left, H - 13, plotW, 5);
    ctx.fillStyle = palette.text; ctx.textAlign = "left"; ctx.fillText(number(lo) + " m", left, H - 18);
    ctx.textAlign = "right"; ctx.fillText(number(hi) + " m", left + plotW, H - 18);
    ctx.save(); ctx.beginPath(); ctx.rect(left, top, plotW, plotH); ctx.clip();
    ctx.strokeStyle = palette.text; ctx.setLineDash([5, 4]); ctx.beginPath();
    ctx.moveTo(left, sy(terrain.profiles.x.cross)); ctx.lineTo(left + plotW, sy(terrain.profiles.x.cross));
    ctx.moveTo(sx(terrain.profiles.y.cross), top); ctx.lineTo(sx(terrain.profiles.y.cross), top + plotH);
    ctx.stroke(); ctx.setLineDash([]);
    ctx.restore();
    canvas.terrainTransform = {left, right:left + plotW, top, bottom:top + plotH, scale, xMin:bounds.x_min, yMax:bounds.y_max};
  }

  function section(data, axis) {
    const profile = data.terrain.profiles[axis], samples = profile.samples, showGraded = data.terrain.foundation_pads_enabled;
    const {context:ctx, width:W, height:H, palette} = prepare(get("terrainSection" + axis.toUpperCase() + "2d"), 240);
    const xMin = samples[0][0], xMax = samples[samples.length - 1][0];
    const elevations = samples.flatMap((row) => showGraded ? row.slice(1, 3) : [row[1]]);
    const low = Math.min(...elevations), high = Math.max(...elevations), span = Math.max(high - low, 2);
    const vertical=niceAxis(low-.08*span,high+.12*span,4,true);const yMin=vertical.min,yMax=vertical.max;
    const m = {left:58, right:18, top:26, bottom:44};
    const sx = (x) => m.left + (x - xMin) / Math.max(xMax - xMin, 1) * (W - m.left - m.right);
    const sy = (z) => H - m.bottom - (z - yMin) / (yMax - yMin) * (H - m.top - m.bottom);
    ctx.strokeStyle = palette.gridSoft; ctx.lineWidth = 1; ctx.fillStyle = palette.text;
    const horizontal=niceAxis(xMin,xMax,W<400?3:5,false,5);
    for(const x of horizontal.values){if(x<xMin||x>xMax)continue;ctx.beginPath();ctx.moveTo(sx(x),m.top);ctx.lineTo(sx(x),H-m.bottom);ctx.stroke();ctx.textAlign="center";ctx.fillText(number(x,0),sx(x),H-m.bottom+20);}
    for(const z of vertical.values){ctx.beginPath();ctx.moveTo(m.left,sy(z));ctx.lineTo(W-m.right,sy(z));ctx.stroke();ctx.textAlign="right";ctx.fillText(number(z,Math.abs(vertical.step)<1?2:0),m.left-8,sy(z)+4);}
    ctx.strokeStyle=palette.text;ctx.lineWidth=1.5;ctx.beginPath();
    if(xMin<=0&&xMax>=0){ctx.moveTo(sx(0),m.top);ctx.lineTo(sx(0),H-m.bottom);}
    ctx.moveTo(m.left,sy(0));ctx.lineTo(W-m.right,sy(0));ctx.stroke();
    ctx.textAlign = "left"; ctx.fillText(local("高程 (m)", "Elevation (m)", "高程 (m)"), m.left, 15);
    ctx.textAlign = "right"; ctx.fillText(profile.axis.toUpperCase() + " (m)", W - m.right, H - 6);
    const line = (column, color, dash) => {
      ctx.strokeStyle = color; ctx.lineWidth = 2.3; ctx.setLineDash(dash); ctx.beginPath();
      samples.forEach((row, index) => index ? ctx.lineTo(sx(row[0]), sy(row[column])) : ctx.moveTo(sx(row[0]), sy(row[column])));
      ctx.stroke(); ctx.setLineDash([]);
    };
    line(1, themeVar("--accent-strong", "#46b4ed"), []);
    if (showGraded) line(2, themeVar("--warning", "#f6af4b"), [6, 4]);
    get("terrainProfileTitle" + axis.toUpperCase()).textContent = local(axis.toUpperCase() + " 向剖面", axis.toUpperCase() + " section", axis.toUpperCase() + " 向剖面") + " · " +
      (profile.axis === "x" ? "Y" : "X") + "=" + number(profile.cross) + " m";
    get("terrainPreview2d").classList.toggle("terrain-2d-no-grading", !showGraded);
  }

  function redraw() {
    if (!get("terrainPreview2d")?.dataset.mounted) return;
    updateLabels();
    if (!preview?.terrain?.profiles) return;
    plan(preview); section(preview, "x"); section(preview, "y");
    const terrain = preview.terrain, bounds = terrain.bounds;
    const surface = terrain.surface_mode === "foundation"
      ? local("平台整平后地表", "graded surface", "平台整平後地表")
      : local("原始地形", "original terrain", "原始地形");
    const models = {
      analytic:local("解析地形", "analytical terrain", "解析地形"),
      case_linear:local("沿线插值", "route interpolation", "沿線插值"),
      custom_table:local("高程散点", "elevation table", "高程散點"),
      flat:local("平地", "flat terrain", "平地")
    };
    get("terrain2dStatus").textContent = !terrain.enabled
      ? local("地形修正已关闭，当前预览地面高程为 0。", "Terrain correction is disabled; the preview ground elevation is zero.", "地形修正已關閉，目前預覽地面高程為 0。")
      : local("俯视图显示", "Plan shows ", "俯視圖顯示") + surface + " · " + (models[terrain.elevation_model] || terrain.elevation_model) +
        " · " + local("采样高程", "sampled elevations", "採樣高程") + " " + number(bounds.z_min) + "–" + number(bounds.z_max) + " m";
    get("terrain2dStatus").classList.remove("error-text");
    get("terrainPreview2d").setAttribute("aria-busy", "false");
  }

  function pending() {
    if (!get("terrain2dStatus")) return;
    get("terrainPreview2d").setAttribute("aria-busy", "true");
    get("terrain2dStatus").textContent = local("正在更新地形俯视图与剖面…", "Updating terrain plan and section…", "正在更新地形俯視圖與剖面…");
    get("terrain2dStatus").classList.remove("error-text");
  }

  function error(message) {
    if (!get("terrain2dStatus")) return;
    preview = null;
    for (const id of ["terrainPlan2d", "terrainSectionX2d", "terrainSectionY2d"]) {prepare(get(id), id === "terrainPlan2d" ? 260 : 240);delete get(id).terrainTransform;}
    get("terrain2dStatus").textContent = local("地形预览未生成：", "Terrain preview not generated: ", "地形預覽未生成：") + message;
    get("terrain2dStatus").classList.add("error-text");
    get("terrainPreview2d").setAttribute("aria-busy", "false");
  }

  window.TLSTerrain2D = {
    mount, redraw, pending, error,
    render(data, terrain) {preview = data; configuration = terrain; redraw();},
    diagnostics() {
      return preview ? {language:document.documentElement.lang, surface:preview.terrain.surface_mode,
        model:preview.terrain.elevation_model, bounds:preview.terrain.bounds, profiles:preview.terrain.profiles,
        canvasReady:Boolean(get("terrainPlan2d")?.terrainTransform), structureMarkers:false} : null;
    }
  };
})();

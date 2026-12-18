function cfg = tower_type_config_example()
%TOWER_TYPE_CONFIG_EXAMPLE 输电塔静态库参数输入示例。
% 本文件是塔型参数总入口。
%
% 运行示例：
%   matlab -batch "generate_tower_type_library('tower_type_config_example.m');"
%
% 生成结果：
%   batch_build/tower_types/<塔型名>/tower_parametric_nodes.csv
%   batch_build/tower_types/<塔型名>/tower_parametric_elems.csv
%   batch_build/tower_types/<塔型名>/matlib_tls.csv
%   batch_build/tower_types/<塔型名>/seclib_tls.csv
%
% 使用建议：
%   1. 先改“必填区”，保证塔身、横隔面、塔头参数完整。
%   2. 再按需要改“选填区”。
%   3. “一般不要改区”通常保持默认即可。
%
% 参数填写总原则：
%   - 一个塔型对应一个 make_xxx_tower_type(...) 函数。
%   - 新增塔型时，在 cfg.tower_types 中增加一个位置，并新增或复制一个塔型函数。
%   - t.body.heights、t.body.types、t.body.main_sec、t.body.diag_sec、t.body.sec_sec
%     的长度必须一致，均等于塔身节段数。
%   - t.diaphragm.segment_top_index、t.diaphragm.types、t.diaphragm.diag_sec、
%     t.diaphragm.sec_sec 的长度必须一致，均等于横隔面数量。
%   - 材料名和截面名必须能在 build_tower_material_section_library() 中找到。
%
% 与后续“输电塔-导线-地线整体模型”的关系：
%   - 本文件只生成单塔塔型静态库，重点是塔身、横隔面、塔头的几何、材料和截面。
%   - 导线/地线的档距、水平张力、单位长度重力、挂点组合、绝缘子参数等，
%     应在后续 case_*.m 或 case_generic_ntower.m 中填写。
%   - 本文件材料库/截面库中可以预置 ACSR、GND、绝缘子等条目，
%     只是为了后续整体模型引用同一套材料和截面名称，不代表在这里生成导线/地线。
%   - 因此不要在本文件重复填写导线/地线的力学和布置参数，避免与后续 case 配置不一致。

rootDir = fileparts(mfilename('fullpath'));
helperDir = fullfile(rootDir, 'tower_type_builder');
if exist(helperDir, 'dir') == 7
    addpath(helperDir);
end

cfg = struct();

%% ======================== 必填区：输出位置 ========================
% 一般不用改。
% 塔型静态库输出目录。
cfg.output_root = fullfile(rootDir, 'batch_build', 'tower_types');

%% ======================== 选填区：材料库和截面库 ========================

% 一般情况下直接使用默认库即可。
% 如果你的塔型需要新增材料或截面，修改 tower_type_builder/build_tower_material_section_library.m。
% 注意：
%   - Q420/Q345/Q235 等用于输电塔杆件。
%   - ACSR_EQ、SteelGroundWire、INSULATOR_EQ 等仅作为后续整体塔线模型的材料名预置。
%   - 导线/地线是否启用、采用哪种线型、档距和张力，不在本文件填写。
[cfg.materials, cfg.sections] = build_tower_material_section_library();

%% ======================== 必填区：塔型列表 ========================

% 这里定义要生成的塔型数量和名称。
% 示例1：只生成一个塔型：
%   cfg.tower_types = repmat(empty_tower_type(), 1, 1);
%   cfg.tower_types(1) = make_default_tower_type1('tower_std_generated');
%
% 示例2：生成两个塔型，扩展塔型数据库：
%   cfg.tower_types = repmat(empty_tower_type(), 1, 2);
%   cfg.tower_types(1) = make_default_tower_type1('tower_std_generated');
%   cfg.tower_types(2) = make_default_tower_type2('tower_ref_liu');
cfg.tower_types = repmat(empty_tower_type(), 1, 2);
cfg.tower_types(1) = make_default_tower_type1('tower_std_generated');
cfg.tower_types(2) = make_default_tower_type2('tower_ref_liu');
% 直接在 MATLAB 编辑器中点击“运行”本文件时：
%   1. 先返回本配置；
%   2. 再自动调用 generate_tower_type_library 生成塔型库；
%   3. 若 t.do_plot = true，则弹出塔型线框图，并保存 tower_preview.png and tower_preview.fig。
%
% 说明：
%   - 当本文件被 generate_tower_type_library(...) 作为配置函数调用时，
%     此处不会再次递归触发生成，因为那种情况下 nargout > 0。
if nargout == 0
    generate_tower_type_library(mfilename('fullpath'));
    clear cfg
end

end

function t = make_default_tower_type1(name)
%MAKE_DEFAULT_TOWER_TYPE1 默认示例塔型 tower_std_generated。
% 用户若要新建一种塔型，建议复制本函数并修改其中参数。
% 函数输入 name 是输出目录名，也是 tower_type_manifest.csv 中的塔型名。

t = empty_tower_type();

%% ======================== 必填区：塔型基本信息 ========================

t.name = name;
t.description = '参数化输电塔参考';

%% ======================== 必填区：塔身参数 ========================

% 每个塔身节段高度，单位 m；数组中第 i 个数对应第 i 个塔身节段。
% 示例：[10, 5, 5] 表示塔身自下而上有 3 个节段，高度分别为 10 m、5 m、5 m。
t.body.heights = [12.5, 3, 6, 5, 2.5, 4, 3.4, 4.4, 3.7, 3.5, 2.9, 2.9, 2.7, 2.5, 2, 2.5];

% 每个节段的侧面腹杆类型。
% 数组长度必须与 t.body.heights 一致。
% 取值说明：
%   1001 = 塔腿
%   1 = 单斜材，左下到右上
%   2 = 单斜材，右下到左上
%   3 = V 形斜材，汇交于上弦中点
%   4 = 倒 V 形斜材，汇交于下弦中点
%   5 = K 形斜材，汇交于左侧立杆中点
%   6 = K 形斜材，汇交于右侧立杆中点
t.body.types = [1001 1 2 5 4 5 6 6 5 6 6 5 5 6 5 5];

% 塔宽沿高度的变化分段。
% 每行格式：
%   [起始节段, 结束节段, 下端塔宽, 上端塔宽]
% 示例：
%   [1, 5, 16.0, 6.0] 表示第 1-5 节段范围内，塔宽由 16.0 m 线性收敛到 6.0 m。
% 多行应覆盖全部塔身节段，且相邻分区的连接宽度建议保持一致。
t.body.width_zones = [ ...
    1,  5, 16.0, 6.0; ...
    6, 16,  6.0, 2.2];

% 每个节段的主材、斜材、辅材材料和截面。
% 这些数组长度必须与节段数一致。
% main_mat/main_sec 对应塔身主材；diag_mat/diag_sec 对应塔身斜材；
% sec_mat/sec_sec 对应塔身辅材。截面名如 'L160X12' 必须在截面库中存在。
Ns = numel(t.body.heights);
t.body.main_mat = repmat({'Q420'}, 1, Ns);
t.body.diag_mat = repmat({'Q345'}, 1, Ns);
t.body.sec_mat  = repmat({'Q345'}, 1, Ns);

t.body.main_sec = { ...
    'L250X24','L250X24','L250X24','L220X24','L220X24','L220X20','L220X20','L200X20', ...
    'L200X20','L160X12','L160X12','L160X12','L140X10','L140X10','L140X10','L140X10'};
t.body.diag_sec = { ...
    'L200X20','L200X20','L200X20','L180X16','L180X16','L160X14','L160X14','L140X10', ...
    'L140X10','L125X10','L125X10','L110X8','L110X8','L100X8','L100X8','L90X7'};
t.body.sec_sec = { ...
    'L100X7','L100X7','L100X7','L90X6','L90X6','L70X5','L70X5','L63X6', ...
    'L63X6','L56X5','L56X5','L50X4','L50X4','L45X4','L45X4','L45X4'};

%% ======================== 必填区：横隔面参数 ========================

% 在哪些塔身节段顶面布置横隔面。
% 示例：[1, 5, 10] 表示在第 1、5、10 个塔身节段的顶面各生成一个横隔面。
t.diaphragm.segment_top_index = [1, 5, 6, 7, 9, 10, 13, 14, 15, 16];

% 横隔面类型。
% 取值说明：
%   1 = 12 节点横隔面，边界斜材 + 内部辅材
%   2 = 9 节点横隔面，边界斜材 + 中心连接辅材
%   3 = 28 节点横隔面，外边界四等分 + 内部折线链
%   4 = 9 节点横隔面，四边中点连接中心点
% t.diaphragm.types 的长度必须与 segment_top_index 一致。
t.diaphragm.types = [2, 2, 1, 2, 1, 2, 1, 2, 1, 2];

% 横隔面斜材和辅材的材料、截面。
t.diaphragm.diag_mat = 'Q345';
t.diaphragm.sec_mat  = 'Q345';
t.diaphragm.diag_sec = { ...
    'L160X12','L220X18','L220X18','L200X20','L140X10','L140X10','L100X8','L100X8','L100X8','L100X8'};
t.diaphragm.sec_sec = { ...
    'L100X7','L70X5','L70X5','L50X4','L50X4','L45X4','L45X4','L45X4','L45X4','L45X4'};

%% ======================== 必填区：塔头 / 横担参数 ========================

% head_type 说明：
%   1 = 导线横担，根部区间为 [z_ref, z_ref + root_height]
%   2 = 地线支架，根部区间为 [z_ref - root_height, z_ref]
%
% 其余参数说明：
%   reach_segments  = 每一折的水平伸出长度，单位 m
%   tip_widths      = 各折末端宽度，单位 m
%   tip_heights     = 各折末端高度，单位 m
%   nseg_per_reach  = 每一折离散成多少段
%
% tower_head(...) 参数顺序：
%   tower_head(head_type, z_ref, root_height, reach_segments, tip_widths,
%              tip_heights, nseg_per_reach, main_mat, aux_mat, main_sec, aux_sec)
%
% 示例：
%   tower_head(1, 33.0, 3.4, [14.5], [5.56], [0.0], [6], ...
%              'Q420', 'Q345', 'L220X20', 'L70X5')
% 表示一个导线横担：根部参考标高 33.0 m，根部识别高度 3.4 m，
% 水平伸出 14.5 m，端部宽度 5.56 m，端部相对高度 0 m，
% 沿伸出方向离散为 6 段，主材用 Q420/L220X20，斜材和辅材用 Q345/L70X5。
t.heads = [ ...
    tower_head(1, 33.0, 3.4, [14.5], [5.56], [0.0], [6], 'Q420', 'Q345', 'L220X20', 'L70X5'), ...
    tower_head(1, 44.5, 3.5, [14.5], [4.30], [0.0], [6], 'Q420', 'Q345', 'L160X12', 'L45X4'), ...
    tower_head(1, 56.5, 2.5, [12.5], [1.50], [0.0], [6], 'Q420', 'Q345', 'L140X10', 'L45X4'), ...
    tower_head(2, 63.5, 2.5, [12.5], [1.35], [0.0], [6], 'Q420', 'Q345', 'L140X10', 'L45X4')];

% 塔头腹杆布置参数；本配置显式填写，不依赖 build_tower_head_parametric.m 中的默认值。
% 如果要修改某个塔头的侧面、顶面、底面腹杆类型，可直接改下面的 type/span 数组。
%
% 侧面腹杆 side_type 取值：
%   1 = 分段斜撑并带局部辅助杆
%   2 = 单斜撑
%   3 = X 形交叉撑
% 顶面/底面腹杆 top_type、bot_type 取值：
%   1 = 复杂交叉撑并带辅助杆
%   2 = 两根斜撑并带中部主材
%   3 = X 形交叉撑
%   4 = X 形交叉撑并带中部主材
%   5 = 仅保留中部主材
%   6 = 单斜撑，外观与侧面 type=2 一致
% span 表示每种布置跨越的离散段数，sum(span) 必须等于 sum(nseg_per_reach)。
%
% 示例：第 1 个塔头共 6 段，侧面全部用 type=2，顶面用 type=6，底面前 3 段 type=3、后 3 段 type=4。
% t.heads(1).side_type = 2;      t.heads(1).side_span = 6;
% t.heads(1).top_type  = 6;      t.heads(1).top_span  = 6;
% t.heads(1).bot_type  = [3 4];  t.heads(1).bot_span  = [3 3];

for ih = 1:numel(t.heads)
    % 侧面共 6 段：前 2 段采用 type=1，后 4 段分别采用 type=2 单斜撑。
    t.heads(ih).side_type = [1 2 2 2 2];
    t.heads(ih).side_span = [2 1 1 1 1];

    % 顶面共 6 段：前 4 段采用两组 type=1，最后 2 段采用 type=4。
    t.heads(ih).top_type = [1 1 4];
    t.heads(ih).top_span = [2 2 2];

    % 底面共 6 段：前 4 段采用两组 type=1，第 5 段 type=3，第 6 段 type=4。
    t.heads(ih).bot_type = [1 1 3 4];
    t.heads(ih).bot_span = [2 2 1 1];
end

%% ======================== 选填区：构件角色名 ========================

% 这些角色名会写入 tower_parametric_elems.csv。
% 一般只在需要自定义导出标识时修改。
% 角色名仅影响导出标签，不影响几何形状。
t.roles = struct( ...
    'body_main', '塔身主材', ...
    'body_diag', '塔身斜材', ...
    'body_sec',  '塔身辅材', ...
    'dia_diag',  '横隔斜材', ...
    'dia_sec',   '横隔辅材', ...
    'head_main', '塔头主材', ...
    'head_diag', '塔头斜材', ...
    'head_sec',  '塔头辅材');

%% ======================== 一般不要改区：生成控制 ========================

% 节点合并容差。
t.merge_tol = 1.0e-6;

% 零长度单元清理阈值。
t.zero_length_tol = 1.0e-9;

% 是否在生成时绘制线框图。
% 开启后会在塔型输出目录下自动保存预览图 tower_preview.png。
t.do_plot = true;
t.save_matlab_fig = true;

% 是否显示预览窗口。
% 留空 [] 表示自动判断：
%   - 在交互式 MATLAB 桌面环境中自动显示
%   - 在 matlab -batch 中默认不显示
t.plot_visible = [];

% 是否让预览窗口保持打开，直到手动关闭。
% 留空 [] 表示自动判断：
%   - 可见窗口默认保持打开
%   - batch 模式默认不保持
t.plot_keep_open = [];

% 是否把生成结果复制到 batch_build/_static。
% 通常保持 false，避免覆盖默认库。
t.copy_to_default_static = false;

end

function t = make_default_tower_type2(name)
%MAKE_DEFAULT_TOWER_TYPE2 第二个示例塔型 tower_ref_liu。
% 本函数先继承 make_default_tower_type1 的全部默认参数，再覆盖需要变化的参数。
% 如果新增第三个塔型，可复制本函数为 make_default_tower_type3，并在 cfg.tower_types 中追加。
t.name = 'tower_ref_liu';
t.description = '参数化输电塔参考Liu';
%%% ======================== 必填区：塔身参数 ========================
% 每个塔身节段高度，单位 m；长度决定塔身节段数。
t.body.heights = [ ...
    9.0, 4.05, 3.0, 3.0, 2.5, 2.5, 2.0, 1.6, 0.9, ...
    1.5, 1.5, 1.5, 1.4, 1.3, 1.3, 1.5, 1.4, 1.4, ...
    1.2, 1.3, 1.0, 1.2];
% 每个节段的侧面腹杆类型；长度必须与 t.body.heights 一致。
% 类型编号见 make_default_tower_type1 中的说明。
t.body.types = [ ...
    1002, 2, 5, 5, 5, 5, 5, 3, 7, ...
    3, 3, 3, 3, 3, 3, 3, 3, 3, ...
    3, 3, 3, 3];
% 塔宽沿高度的变化分段。
% 每行格式：
%   [起始节段, 结束节段, 下端塔宽, 上端塔宽]
t.body.width_zones = [ ...
     1,  9, 7.14, 2.00; ...
     10, 22, 2.00, 1.10];
% 每个节段的主材、斜材、辅材材料和截面。
% 这些数组长度必须与节段数一致。
% 如果某一节段需要换截面，只改对应位置的字符串即可。
t.body.main_mat = { ...
    'Q420','Q420','Q420','Q420','Q420','Q420','Q420','Q420','Q420', ...
    'Q420','Q420','Q420','Q345','Q345','Q345','Q345','Q345','Q345', ...
    'Q345','Q345','Q345','Q345'};

t.body.main_sec = { ...
    'L160X12','L140X12','L140X12','L140X12','L140X12','L140X12','L140X12','L140X12','L140X12', ...
    'L140X10','L140X10','L140X10','L125X8','L125X8','L125X8','L125X8','L80X7','L80X7', ...
    'L80X7','L80X7','L80X7','L80X7'};

t.body.diag_mat = { ...
    'Q345','Q345','Q345','Q345','Q235','Q235','Q235','Q345','Q345', ...
    'Q345','Q345','Q345','Q345','Q345','Q345','Q235','Q235','Q235', ...
    'Q235','Q235','Q235','Q235'};

t.body.diag_sec = { ...
    'L180X6','L63X5','L63X5','L63X5','L56X5','L56X5','L56X5','L63X5','L70X5', ...
    'L70X5','L70X5','L70X5','L70X5','L70X5','L70X5','L56X5','L56X5','L56X5', ...
    'L56X5','L56X5','L56X5','L56X5'};

t.body.sec_mat = t.body.diag_mat;
t.body.sec_sec = t.body.diag_sec;

%%%======================== 必填区：横隔面参数 ========================

% 在哪些塔身节段顶面布置横隔面。
% 编号从塔脚向塔顶递增；数值不能超过塔身节段数。
t.diaphragm.segment_top_index = [1, 9, 11, 12, 15, 16, 19, 20, 21, 22];

% 横隔面类型。
% 类型编号见 make_default_tower_type1 中的横隔面说明。
t.diaphragm.types = [3, 2, 4, 4, 4, 4, 4, 4, 4, 4];

% 横隔面斜材和辅材的材料、截面；这里按 Excel 逐个横隔面指定材料。
t.diaphragm.diag_mat = { ...
    'Q345','Q345','Q345','Q345','Q345', ...
    'Q235','Q235','Q235','Q235','Q235'};
t.diaphragm.sec_mat = t.diaphragm.diag_mat;

t.diaphragm.diag_sec = { ...
    'L180X6','L70X5','L70X5','L70X5','L70X5', ...
    'L56X5','L56X5','L56X5','L56X5','L56X5'};

t.diaphragm.sec_sec = t.diaphragm.diag_sec;

%%% ======================== 必填区：塔头 / 横担参数 ========================

% head_type 说明：
%   1 = 导线横担，根部区间为 [z_ref, z_ref + root_height]
%   2 = 地线支架，根部区间为 [z_ref - root_height, z_ref]
%
% 其余参数说明：
%   reach_segments  = 每一折的水平伸出长度，单位 m，对于第一折输入的是从塔中心线到横担端部的总水平距离
%   tip_widths      = 各折末端宽度，单位 m
%   tip_heights     = 各折末端高度，单位 m
%   nseg_per_reach  = 每一折离散成多少段
% 多折塔头示例：
%   tower_head(1, 40.0, 3.0, [8.0 4.0], [4.0 2.0], [0.0 1.0], [4 2], ...)
% 表示横担先伸出 8 m，再伸出 4 m；两折分别离散为 4 段和 2 段。
t.heads = [ ...
    tower_head(1, 31.55, 1.5, [4.9], [0.223], [0.0], [3], 'Q345', 'Q345', 'L70X5', 'L70X5'), ...
    tower_head(1, 37.05, 1.3, [4.8], [0.205], [0.0], [3], 'Q235', 'Q235', 'L56X5', 'L56X5'), ...
    tower_head(1, 42.55, 1.3, [4.7], [0.188], [0.0], [3], 'Q235', 'Q235', 'L56X5', 'L56X5'), ...
    tower_head(2, 46.05, 1.2, [4.35], [0.000], [0.0], [3], 'Q235', 'Q235', 'L56X5', 'L56X5')];

for ih = 1:numel(t.heads)
    t.heads(ih).side_type = [2 2 0];
    t.heads(ih).side_span = [1 1 1];

    t.heads(ih).top_type = [0 0 0];
    t.heads(ih).top_span = [1 1 1];

    t.heads(ih).bot_type = [6 6 5];
    t.heads(ih).bot_span = [1 1 1];
end

%%% ======================== 选填区：构件角色名 ========================

% 这些角色名会写入 tower_parametric_elems.csv。
% 一般只在需要自定义导出标识时修改。
t.roles = struct( ...
    'body_main', '塔身主材', ...
    'body_diag', '塔身斜材', ...
    'body_sec',  '塔身辅材', ...
    'dia_diag',  '横隔斜材', ...
    'dia_sec',   '横隔辅材', ...
    'head_main', '塔头主材', ...
    'head_diag', '塔头斜材', ...
    'head_sec',  '塔头辅材');

%%% ======================== 一般不要改区：生成控制 ========================

% 节点合并容差。
t.merge_tol = 1.0e-6;

% 零长度单元清理阈值。
t.zero_length_tol = 1.0e-9;

% 是否在生成时绘制线框图。
% 开启后会在塔型输出目录下自动保存预览图 tower_preview.png。
t.do_plot = true;
t.save_matlab_fig = true;

% 是否显示预览窗口。
% 留空 [] 表示自动判断：
%   - 在交互式 MATLAB 桌面环境中自动显示
%   - 在 matlab -batch 中默认不显示
t.plot_visible = [];

% 是否让预览窗口保持打开，直到手动关闭。
% 留空 [] 表示自动判断：
%   - 可见窗口默认保持打开
%   - batch 模式默认不保持
t.plot_keep_open = [];

% 是否把生成结果复制到 batch_build/_static。
% 通常保持 false，避免覆盖默认库。
t.copy_to_default_static = false;

end


function t = empty_tower_type()
% 一般不要改：塔型结构体默认值。
t = struct();
t.name = '';
t.description = '';
t.body = struct();
t.diaphragm = struct();
t.heads = struct([]);
t.roles = struct();
t.merge_tol = 1.0e-6;
t.zero_length_tol = 1.0e-9;
t.do_plot = true;
t.save_matlab_fig = true;
t.plot_visible = [];
t.plot_keep_open = [];
t.copy_to_default_static = false;
end

function h = tower_head(head_type, z_ref, root_height, reach_segments, tip_widths, tip_heights, nseg_per_reach, ...
    main_mat, aux_mat, main_sec, aux_sec)
% 一般不要改：塔头参数辅助构造函数。
h = struct();
h.head_type = head_type;
h.z_ref = z_ref;
h.root_height = root_height;
h.reach_segments = reach_segments;
h.tip_widths = tip_widths;
h.tip_heights = tip_heights;
h.nseg_per_reach = nseg_per_reach;
h.main_mat = main_mat;
h.aux_mat = aux_mat;
h.main_sec = main_sec;
h.aux_sec = aux_sec;
end

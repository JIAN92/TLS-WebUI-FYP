# TLS WebUI FYP

[English](README.md) · **简体中文** · [功能图解](docs/features.zh-CN.md) · [Python 示例](demo.py)

TLS WebUI FYP 用于**输电塔线体系有限元建模与 Abaqus 输入文件生成**。用户可在本机浏览器或 Windows 桌面窗口中建立单塔或多塔多跨模型，检查塔线几何关系，并在同一模型上配置风荷载或地震动。

## 版本进展与使用反馈

TLS WebUI 的开发始于 **2025 年**，目前已迭代至 **第五版（V5）**。本仓库提供的是 **FYP 试用版**，最新版 V5 计划在适当时机公开。

欢迎试用后通过 [GitHub Issues](https://github.com/JIAN92/TLS-WebUI-FYP/issues) 分享使用体验。您可以介绍所研究的塔线模型、操作中遇到的困难，或最希望增加的功能。这些反馈将帮助我们确定后续改进的重点。

如果 TLS WebUI 对您的工作有所帮助，欢迎为本仓库点亮 **Star**，或将项目推荐给从事输电塔线体系研究的同行和同学。

![中文界面中的三塔四跨模型，显示三座格构式输电塔、导线、地线和支座约束](docs/screenshots/zh-CN/system.png)

*三塔四跨示例，每跨 400 m。图中采用“视觉增强”模式压缩档距以便查看塔身细节。核对几何比例时可切换至“物理比例 1:1”。*

## 主要功能

| 任务 | 输入与输出 |
| --- | --- |
| [塔线建模](docs/features.zh-CN.md#geometry) | 定义材料与截面、塔身几何、挂点及导地线初始张力，预览塔线体系，导出静力 `.inp` 文件。 |
| [风荷载计算](docs/features.zh-CN.md#wind) | 布置等效荷载点，设置地形参数，模拟风速或导入 CFD 数据，将已保存的风速时程（m/s）转换为风荷载时程（N）。 |
| [地震动输入](docs/features.zh-CN.md#seismic) | 按目标反应谱或功率谱生成地震动，也可导入实测记录。核对支座间距、行波时差与各塔加载分量。 |
| [分析文件导出](docs/features.zh-CN.md#export) | 生成整体模态、风振或地震分析输入文件，按工程查看文件和任务日志。 |

| 参数化塔型的三向投影 | 塔线体系的等效风荷载点 |
| --- | --- |
| [![塔身和横担在三个正交平面内的投影](docs/screenshots/zh-CN/tower.png)](docs/features.zh-CN.md#geometry) | [![塔身、导线、地线及绝缘子上的风荷载点](docs/screenshots/zh-CN/points.png)](docs/features.zh-CN.md#wind) |

**FYP 版的工作流程止于生成分析输入文件。** 启动浏览器界面和运行示例均无需安装 MATLAB 或 Abaqus。程序不提交求解任务，也不计算结构响应，后续求解需在独立的 Abaqus 环境中完成。

## 启动 WebUI

使用 **Windows 和 Python 3.12**。将源码放在可写目录中，在仓库根目录打开 PowerShell，执行以下命令。

```powershell
python --version
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe tls_webui_launcher.py --web
```

程序会自动打开浏览器。默认地址为 `http://127.0.0.2:8781`，端口被占用时以终端打印的地址为准。服务仅供本机使用，在终端按 `Ctrl+C` 停止。界面支持简体中文、繁体中文和英文。

### 建立第一个工程

1. 在“工程总览”中新建 `Demo_3T4S`。进入“线路与塔线体系”，保留默认的三座 `tower_ref_liu` 输电塔和四个跨段。
2. 核对“跨段与边界参数”，先点击“保存建模参数”，再点击“生成静力 INP”。
3. 进入“分析 INP 生成”，选择“模态分析”和“整个塔线体系”，将模态阶数设为 20，生成模态分析输入文件。
4. 在“文件与运行日志”中查看任务状态。[功能图解](docs/features.zh-CN.md)列出了文件核对方法，以及风振和地震分析的操作步骤。

### 不启动界面，直接生成示例

安装基础依赖后，在仓库根目录执行以下任一命令。

```powershell
.\.venv\Scripts\python.exe demo.py
.\.venv\Scripts\python.exe demo.py --single
```

第一条命令生成一塔两跨模型，两侧档距各为 300 m。第二条命令生成独立单塔模型。每次运行都会在 `demo_output/` 下新建目录并打印静力 `.inp` 文件路径。WebUI 工程另存于 `web_projects/`。

### 可选的 Windows 桌面模式

先停止浏览器服务。桌面模式还需要 Microsoft Edge WebView2 Runtime。

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-desktop.txt
.\.venv\Scripts\python.exe tls_webui_launcher.py
```

## 测试与适用范围

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests
```

本源码版基于 FYP 构建版本 `20261015-fyp-i18n-layout-1`，包含[参考塔型](batch_build/tower_types/tower_ref_liu/)、[材料与截面数据](webui/data/library.json)及[测试程序](tests/)。原便携版的可执行文件、8 个工程及预计算结果未随附。测试覆盖部分数值计算、本地服务与文件生成流程，未验证结构响应预测精度。

## 许可证

本项目的原创代码采用 [MIT 许可证](LICENSE)。随附组件的授权信息见[第三方组件说明](THIRD_PARTY_NOTICES.md)。

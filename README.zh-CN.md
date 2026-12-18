# TLS WebUI FYP

**输电塔线体系有限元建模与分析输入文件生成平台**

[English](README.md) · [一塔两跨示例](demo.py) · [第三方组件说明](THIRD_PARTY_NOTICES.md)

TLS WebUI FYP 是一款在本机运行的输电塔线体系有限元前处理工具。用户可在同一工程中设置塔身几何、档距、导地线参数和边界条件，配置风荷载或地震动时程，并生成 Abaqus 输入文件（`.inp`）。界面支持简体中文、繁体中文和英文。

例如，研究相邻档距对输电塔动力响应的影响时，可保持塔型和材料参数不变，分别建立等档距与不等档距模型，再导出各工况的分析输入文件。**FYP 版负责建模、荷载处理和输入文件生成，不提交 Abaqus 作业，也不计算结构响应。**

## 主要功能

| 任务 | 可执行的操作 |
| --- | --- |
| 结构建模 | 定义材料与截面，设置多塔多跨布置、导线与地线参数及边界条件，预览模型几何。 |
| 风荷载 | 布置等效荷载点，设置地形与风场参数，将模拟风速或导入的 CFD 风速时程转换为风荷载。 |
| 地震激励 | 采用反应谱法或功率谱法生成地震动，或导入实测记录，按塔位和方向指定支座激励。 |
| 分析输入 | 生成静力、模态、风振和地震分析输入文件，按工程保存参数、文件和任务日志。 |

## 从源码启动

在 Windows 上使用 Python 3.12。将源码放入可写目录，在仓库根目录打开 PowerShell。浏览器模式使用 Python、NumPy、SciPy 和 Pillow。生成示例输入文件无需安装 MATLAB 或 Abaqus。

```powershell
python --version
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe tls_webui_launcher.py --web
```

程序会自动打开浏览器。默认地址为 `http://127.0.0.2:8781`，端口被占用时以终端显示的地址为准。服务仅供本机使用。在终端按 `Ctrl+C` 停止服务。

1. 在“工程总览”中新建项目，在“线路与塔线体系”中选择 `tower_ref_liu` 塔型。
2. 设置塔位和端点坐标，核对跨段与边界参数，查看模型示意图。
3. 点击“生成静力 INP”。进行动力分析时，在“荷载模块”配置风荷载或分配地震动，再进入“分析 INP 生成”导出对应工况。
4. 在“文件与运行日志”或 `web_projects/` 下检查输出。后续求解需在独立的 Abaqus 环境中完成。

### 无界面生成首个输入文件

```powershell
.\.venv\Scripts\python.exe demo.py
.\.venv\Scripts\python.exe demo.py --single
```

第一条命令生成平地一塔两跨模型，塔位在原点，左右端点的横坐标分别为 −300 m 和 +300 m。第二条命令生成独立单塔模型。每次运行都会在 `demo_output/` 下新建目录，并打印 `.inp` 文件路径。两个示例用于检查导出流程，不包含实测响应或基准解。

### 可选的 Windows 桌面模式

先关闭浏览器模式的服务。桌面模式还需要 Microsoft Edge WebView2 Runtime。

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-desktop.txt
.\.venv\Scripts\python.exe tls_webui_launcher.py
```

## 测试与适用范围

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests
```

本源码版基于 FYP 构建版本 `20261015-fyp-i18n-layout-1`，包含参考塔型、材料与截面数据，以及由 `demo.py` 生成的两个示例。原便携包的 8 个工程、预计算结果和可执行文件均未随附。测试覆盖部分数值计算、本地服务和输入文件生成。开展具体研究前，需核对单位制、支座约束、初始张力、荷载方向和求解器兼容性。

## 许可证

本项目的原创代码采用 [MIT 许可证](LICENSE)。第三方组件保留各自的许可证，详见[第三方组件说明](THIRD_PARTY_NOTICES.md)。

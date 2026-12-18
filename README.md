# TLS WebUI FYP

**English** · [简体中文](README.zh-CN.md) · [Illustrated guide](docs/features.md) · [Python examples](demo.py)

TLS WebUI FYP prepares **Abaqus input files for transmission towers and overhead lines**. Build a tower or a multi-span line, inspect the geometry, and assign wind loads or ground motions to the same model. The interface runs locally in a browser or a Windows desktop window.

## Project status and feedback

Development of TLS WebUI began in **2025**. This repository contains the **FYP preview edition**. The latest version, **V5**, is still private. We plan to release it publicly when it is ready.

After trying the FYP edition, please share your experience in [GitHub Issues](https://github.com/JIAN92/TLS-WebUI-FYP/issues). Tell us what you were modeling, where you ran into difficulties, or which feature would help you most. Your feedback will guide future improvements.

If TLS WebUI helps with your work, please **star this repository** or share it with colleagues and students working on transmission tower–line systems.

![Three lattice towers and four spans with conductors, ground wires and support symbols in the English WebUI](docs/screenshots/en/system.png)

*Three towers, four 400 m spans. The enhanced view compresses the spans for inspection. Switch to physical scale to compare dimensions.*

## What you can do

| Task | Inputs and outputs |
| --- | --- |
| [Model the line](docs/features.md#geometry) | Define materials, sections, tower geometry, attachment points and initial wire tensions. Preview the system and export a static `.inp` file. |
| [Prepare wind loads](docs/features.md#wind) | Place equivalent load points, account for terrain, and simulate wind velocities or import CFD data. Convert the saved velocities in m/s to force histories in N. |
| [Assign ground motions](docs/features.md#seismic) | Use a target response spectrum, a power spectral density model or recorded motions. Check support spacing, wave passage and component assignments. |
| [Export analysis inputs](docs/features.md#export) | Prepare a whole-system modal, wind or seismic input file. Inspect the project files and task logs before transferring the model to the solver. |

| Tower geometry | Equivalent wind load points |
| --- | --- |
| [![Three orthographic projections of a parametric tower](docs/screenshots/en/tower.png)](docs/features.md#geometry) | [![Wind load points on the towers, conductors, ground wires and insulators](docs/screenshots/en/points.png)](docs/features.md#wind) |

**The FYP workflow ends at input generation.** It does not submit solver jobs or compute structural responses. The examples and the browser interface run without MATLAB or Abaqus. Solving a model requires a separate Abaqus installation.

## Start the WebUI

Use **Windows and Python 3.12**. From a writable copy of the repository, open PowerShell in the root directory and run the following commands.

```powershell
python --version
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe tls_webui_launcher.py --web
```

The browser opens automatically. The default address is `http://127.0.0.2:8781`. If that port is busy, use the address printed in the terminal. Keep the service on the local machine and press `Ctrl+C` to stop it. The language selector offers English, Simplified Chinese and Traditional Chinese.

### First project

1. In **Overview**, create `Demo_3T4S`. Under **Line and Tower-Line System**, keep the three default `tower_ref_liu` towers and four spans.
2. Review the span and boundary parameters. Select **Save Modeling Parameters**, then **Generate Static INP**.
3. In **Analysis INP generation**, select **Modal Analysis** and **Entire tower-line system**. Request 20 modes and generate the modal input file.
4. Open **Files and Runtime Logs** to check the task status. The [illustrated guide](docs/features.md) shows the expected file contents and the separate wind and seismic workflows.

### Run the examples without a browser

After installing the base dependencies, run either command from the repository root.

```powershell
.\.venv\Scripts\python.exe demo.py
.\.venv\Scripts\python.exe demo.py --single
```

The first command builds one tower with a 300 m span on either side. The second builds an isolated tower. Each run prints the path to a new static `.inp` file under `demo_output/`. The WebUI stores projects separately in `web_projects/`.

### Optional Windows desktop mode

Stop the browser service first. Desktop mode also requires the Microsoft Edge WebView2 Runtime.

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-desktop.txt
.\.venv\Scripts\python.exe tls_webui_launcher.py
```

## Tests and scope

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests
```

This source distribution is based on FYP build `20261015-fyp-i18n-layout-1`. It includes the [reference tower](batch_build/tower_types/tower_ref_liu/), [materials and sections](webui/data/library.json), and [tests](tests/). The packaged executable, eight original projects and precomputed results are excluded. The tests check selected numerical routines, local services and file generation. They do not validate structural response predictions.

## License

Original project code is distributed under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the bundled components.

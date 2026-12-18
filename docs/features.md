# From tower layout to Abaqus input files

[Back to README](../README.md) · [简体中文](features.zh-CN.md) · [Geometry](#geometry) · [Wind](#wind) · [Ground motion](#seismic) · [Export](#export)

The screenshots follow a new WebUI project, `Demo_3T4S`. Three lattice towers and two terminals form four equal spans on level ground. The same tower coordinates determine the span lengths, the locations of the wind loads and the spacing between seismic supports.

The [Python examples](../demo.py) use smaller models. To follow this guide, start the WebUI and create the project in **Overview**. The screenshots use the **White Engineering** theme. The local installation path is hidden.

<a name="geometry"></a>
## 1. Build and inspect the line

### Materials and tower geometry

Open **Material and Section Library**. Check the density and elastic modulus of each material and the section assigned to each member. The steel entries also include thickness-dependent yield strengths and hardening parameters for nonlinear seismic analysis.

![Material library with steel grades, elastic properties and yield strengths by thickness](screenshots/en/materials.png)

Under **Line and Tower-Line System → Transmission Tower Library**, select the existing `tower_ref_liu` template for inspection. Its reference geometry has **517 nodes and 1,220 elements**. The tower editor below shows how the body, crossarms and bracing change together in three orthographic views. Editing a new tower is optional for this example.

![Tower editor with y–z, x–z and x–y projections at the same scale](screenshots/en/tower.png)

### Route and supports

In **Project Parameters**, choose the tower-line system and set the project name to `Demo_3T4S`. In **Tower-Line Layout**, keep all Y and Z coordinates at zero. The X coordinates of `TERM_L`, `T1`, `T2`, `T3` and `TERM_R` are −400, 0, 400, 800 and 1,200 m. The distance between the terminals is 1,600 m.

![Table of terminal and tower coordinates for the four 400 m spans](screenshots/en/layout.png)

Review **Span and Boundary Parameters**. In this example each conductor and ground wire has 81 elements per span. Check the initial horizontal tensions, attachment points, hinged wire ends and fixed tower bases. In the preview, drag to rotate, use the wheel to zoom, and double-click to reset the view.

![Three towers, four spans and the symbols for supports and insulators](screenshots/en/system.png)

Select **Save Modeling Parameters** before **Generate Static INP**. The example writes `Demo_3T4S.inp`. From this point, the modal, wind and seismic workflows can be prepared separately.

<a name="wind"></a>
## 2. Convert wind velocities to forces

### Place the load points

In **Load Module → Wind Field and Wind Load Module**, keep the default tower segmentation and group six wire elements per equivalent load point. Select **Generate Equivalent Load Points**, then **Tower-Line Load View**. Select a marker to inspect its ID and coordinates.

![Equivalent load points superimposed on the three towers and four spans](screenshots/en/points.png)

For this geometry, `force_point_geometry_summary.json` reports **478 points**. Changing the mesh, tower segmentation or grouping changes the count.

| Tower | Conductor | Ground wire | Insulator | Total |
| ---: | ---: | ---: | ---: | ---: |
| 12 | 336 | 112 | 18 | 478 |

### Define the wind field

The short run below uses a stochastic wind field over level ground. Enter a **flow-to angle of 90°**, measured counterclockwise from global +X. Use the following settings to reproduce the inputs. For a CFD case, import the velocity histories in the order of the generated points.

| Setting | Example value |
| --- | --- |
| Reference speed and height | 18 m/s at 10 m |
| Mean profile and roughness length | Logarithmic, 0.05 m |
| Along-wind spectrum | Kaimal |
| Duration, output time step and cutoff | 20 s, 0.05 s, 10 Hz |
| Random seed | User specified, `2025` |

![Wind inputs beside the mean profile, target power spectrum and spatial coherence preview](screenshots/en/wind.png)

The preview shows the target properties of the wind field. Its coherence plot uses an illustrative 50 m separation. The tower spacing in the structural model remains 400 m.

### Inspect the force history

Generate the velocity histories in m/s. Once that task finishes, open **Generate Wind Load** and convert the saved velocities to forces in N. In the results, select tower point `P1`. The plot below contains **401 samples**, including both endpoints of the 20 s interval. The two task IDs above the plot identify the force record and its source velocity record.

![Three force components at tower point P1 over 20 seconds, with Fy dominant](screenshots/en/force.png)

This short record demonstrates the export procedure. Its duration and the software's default aerodynamic coefficients require independent assessment for a research application. After changing the geometry or load-point grouping, regenerate the points, velocities and forces in that order.

<a name="seismic"></a>
## 3. Assign excitation at the tower bases

In **Earthquake Excitation Module**, select a response spectrum, a power spectral density model or recorded motions. The example uses the response spectrum method. Load the current tower positions under **Spatial layout**, set the propagation azimuth to 0° and use an apparent wave velocity of 500 m/s.

![Three tower supports with 400 m projected spacing and a delay of 0.8 s between adjacent supports](screenshots/en/supports.png)

With propagation parallel to the line, adjacent towers are 400 m apart along the propagation direction. The wave arrives **0.8 s** later at each successive tower (400 m ÷ 500 m/s). The delay from T1 to T3 is 1.6 s. Changing the azimuth changes the projected distance. The physical distance still governs spatial coherence decay.

![Target response spectrum and coherency loss for tower pairs T1–T2 and T1–T3](screenshots/en/spectrum.png)

The left plot shows the target spectrum of the excitation. The right plot compares coherence for two support pairs. Both are input previews. Before export, check the assigned acceleration history, component, coordinate system and scale factor at every tower.

<a name="export"></a>
## 4. Export and check the input file

In **Analysis INP generation**, choose the analysis type. For the modal example, select **Entire tower-line system**, enter 20 modes and select **Generate Modal Analysis INP**. This build cannot extract an isolated tower from the assembled system for a separate modal job.

![Whole-system modal analysis configured to request 20 modes](screenshots/en/modal.png)

| Analysis | What to check in the exported file |
| --- | --- |
| Static | Verify nodes, elements, boundary conditions and gravity steps in `Demo_3T4S.inp`. |
| Modal | In `tls_system_modal.inp`, locate `*Frequency, eigensolver=LANCZOS, normalization=MASS` followed by `20,`. This requests 20 modes. |
| Wind | Set the analysis duration to 20 s for this example. In `wind_analysis.inp`, check the amplitudes and the `Step-Mean-Wind` and `Step-Wind` steps. |
| Seismic | Confirm that the selected histories and directions correspond to the base sets for all three towers. |

Use **Files and Runtime Logs** to locate the files for the current run. The screenshots document static, modal and wind input generation and the seismic input preview. No Abaqus solution was run. Natural frequencies, displacements and member forces must be obtained from the solver.

[Back to README](../README.md) · [View all English screenshots](screenshots/en/)

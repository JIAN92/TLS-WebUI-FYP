import unittest
from unittest.mock import patch

import numpy as np
from webui.backend.services import terrain_preview_service as service


class Terrain2DTests(unittest.TestCase):
    def setUp(self):
        self.terrain = dict(enabled=True, elevation_model="analytic", shape="gaussian3d",
                            origin="350 8", H=80, Lx=250, Ly=150, ridge_axis_deg=0,
                            foundation_pads_enabled=True, foundation_pad_half_width=6,
                            foundation_transition_width=4)
        self.geometry = dict(points=[dict(name="T1", kind="tower", x=350, y=8, z=10)],
                             towers=[dict(name="T1", base=dict(x=350, y=8, z=10), nodes=[], elems=[])],
                             wires=[], insulators=[], boundary_markers=[])
        self.stub = patch.object(service, "preview_model_geometry", return_value=self.geometry)
        self.stub.start()
        self.addCleanup(self.stub.stop)

    def preview(self, **changes):
        return service.preview_wind_terrain(dict(terrain=self.terrain, **changes))["terrain"]

    def test_default_section_hits_exact_peak_and_compares_original_and_graded(self):
        terrain = self.preview()
        profile = terrain["profile"]
        self.assertEqual(profile["cross"], 8)
        peak = next(row for row in profile["samples"] if row[0] == 350)
        self.assertEqual(peak[1:], [80, 10])
        self.assertEqual(terrain["bounds"]["z_max"], 80)
        center = next(row for row in terrain["vertices"] if row[:2] == [350, 8])
        self.assertEqual(center[2], 80)

    def test_rotated_y_section_uses_fixed_x_and_exposes_origin_and_platform_edges(self):
        self.terrain["ridge_axis_deg"] = 90
        profile = self.preview(profile_axis="y")["profile"]
        self.assertEqual(profile["cross"], 350)
        peak = next(row for row in profile["samples"] if row[0] == 8)
        self.assertEqual(peak[1:], [80, 10])
        edge = next(row for row in profile["samples"] if row[0] == 18)
        self.assertAlmostEqual(edge[1], 80 * np.exp(-(10 / 250) ** 2))
        self.assertEqual(edge[1], edge[2])

    def test_off_center_section_agrees_with_coordinate_query_in_transition(self):
        terrain = self.preview(profile_cross=8, surface_mode="foundation")
        row = next(row for row in terrain["profile"]["samples"] if row[0] == 356)
        self.assertEqual(row[2], 10)
        for row in terrain["profile"]["samples"][::7]:
            result = service.query_wind_terrain_elevation(dict(terrain=self.terrain, query=dict(x=row[0], y=8)))
            self.assertAlmostEqual(row[1], result["query"]["z"])
            self.assertAlmostEqual(row[2], result["query"]["surface_z"])

    def test_disabled_terrain_clears_both_curves_and_selected_surface(self):
        self.terrain["enabled"] = False
        terrain = self.preview(surface_mode="foundation")
        self.assertTrue(all(row[1:] == [0, 0] for row in terrain["profile"]["samples"]))
        self.assertEqual(terrain["bounds"]["z_min"], 0)
        self.assertEqual(terrain["bounds"]["z_max"], 0)

    def test_route_and_scatter_sections_use_existing_interpolation_contract(self):
        self.geometry["points"] = [dict(x=0,y=0,z=0),dict(x=100,y=0,z=50),dict(x=100,y=100,z=100)]
        self.terrain.update(elevation_model="case_linear", foundation_pads_enabled=False)
        profile = self.preview(profile_axis="y", profile_cross=100)["profile"]
        end = next(row for row in profile["samples"] if row[0] == 100)
        self.assertEqual(end[1:], [100, 100])
        self.terrain.update(elevation_model="custom_table",
            custom_elevation_points="0 0 0; 100 0 10; 0 100 20; 100 100 30")
        profile = self.preview(profile_axis="x", profile_cross=50)["profile"]
        for coordinate, raw, graded in profile["samples"]:
            if 0 <= coordinate <= 100:
                self.assertAlmostEqual(raw, .1 * coordinate + 10)
                self.assertEqual(raw, graded)

    def test_both_sections_disable_grading_with_terrain(self):
        self.terrain["enabled"] = False
        terrain = self.preview(surface_mode="foundation")
        for axis in ("x", "y"):
            self.assertTrue(all(row[1:] == [0, 0] for row in terrain["profiles"][axis]["samples"]))

    def test_both_global_directions_follow_anisotropic_terrain_rotation(self):
        self.geometry["points"].append(dict(kind="terminal", x=600, y=158, z=0))
        profiles = self.preview()["profiles"]
        self.assertEqual(profiles["x"]["cross"], 8)
        self.assertEqual(profiles["y"]["cross"], 350)
        x = next(row for row in profiles["x"]["samples"] if row[0] == 600)
        y = next(row for row in profiles["y"]["samples"] if row[0] == 158)
        self.assertAlmostEqual(x[1], 80 / np.e)
        self.assertAlmostEqual(y[1], 80 / np.e)
        self.terrain["ridge_axis_deg"] = 90
        profiles = self.preview()["profiles"]
        x = next(row for row in profiles["x"]["samples"] if row[0] == 600)
        y = next(row for row in profiles["y"]["samples"] if row[0] == 158)
        self.assertAlmostEqual(x[1], 80 * np.exp(-(250 / 150) ** 2))
        self.assertAlmostEqual(y[1], 80 * np.exp(-(150 / 250) ** 2))

    def test_two_manual_sections_are_independent_and_retain_both_ground_surfaces(self):
        self.geometry["points"].append(dict(kind="terminal", x=600, y=158, z=0))
        terrain = self.preview(profile_x_cross=158, profile_y_cross=600, surface_mode="foundation")
        self.assertEqual(terrain["profiles"]["x"]["cross"], 158)
        self.assertEqual(terrain["profiles"]["y"]["cross"], 600)
        x = next(row for row in terrain["profiles"]["x"]["samples"] if row[0] == 350)
        y = next(row for row in terrain["profiles"]["y"]["samples"] if row[0] == 8)
        self.assertAlmostEqual(x[1], 80 / np.e)
        self.assertAlmostEqual(y[1], 80 / np.e)
        self.assertEqual(x[1], x[2])
        self.assertEqual(y[1], y[2])
        default = self.preview()["profiles"]
        for axis, coordinate in (("x", 350), ("y", 8)):
            center = next(row for row in default[axis]["samples"] if row[0] == coordinate)
            self.assertEqual(center[1:], [80, 10])


if __name__ == "__main__":
    unittest.main()

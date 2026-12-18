"""Independent checks for original terrain, foundation grading, and diagnostics."""
import copy
import math
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
from webui.backend.services import terrain_preview_service as service
from webui.backend.portable import wind


class TerrainSurfaceTests(unittest.TestCase):
    def setUp(self):
        self.terrain = dict(enabled=True, elevation_model="analytic", shape="bell3d",
                            origin="400 8", H=120, Lx=100, Ly=100, ridge_axis_deg=90,
                            foundation_pads_enabled=True, foundation_pad_half_width=10,
                            foundation_transition_width=5)
        self.geometry = dict(points=[dict(name="T1", kind="tower", x=400, y=0, z=8)],
                             towers=[dict(name="T1", base=dict(x=400, y=0, z=8), nodes=[], elems=[])],
                             wires=[], insulators=[], boundary_markers=[])
        self.geometry_patch = patch.object(service, "preview_model_geometry", return_value=self.geometry)
        self.geometry_patch.start()
        self.addCleanup(self.geometry_patch.stop)

    def query(self, x, y, terrain=None):
        return service.query_wind_terrain_elevation(dict(model={}, terrain=terrain or self.terrain,
                                                       query=dict(x=x, y=y)))

    def test_query_returns_original_ground_and_separate_graded_height(self):
        result = self.query(400, 0)
        self.assertAlmostEqual(result["query"]["z"], 120 / 1.0064)
        self.assertEqual(result["query"]["surface_z"], 8)
        self.assertAlmostEqual(result["query"]["foundation_delta_z"], 8 - 120 / 1.0064)
        self.assertEqual(result["terrain"]["query_surface"], "raw")

    def test_mountain_peak_does_not_follow_tower_base_or_origin_y(self):
        for base_z in (8, 37, 120):
            self.geometry["points"][0]["z"] = base_z
            for y in (0, 4, 8, 10, 12, 15, 30, 1000):
                with self.subTest(base_z=base_z, origin_y=y):
                    result = self.query(400, y, {**self.terrain, "origin": f"400 {y}"})
                    self.assertEqual(result["query"]["z"], 120)
                    if y <= 10:
                        self.assertEqual(result["query"]["surface_z"], base_z)

    def test_all_analytic_shapes_translate_without_vertical_cross_coupling(self):
        for shape in ("bell3d", "gaussian3d", "cos2_3d", "ridge_bell2d", "sinusoidal2d", "escarpment"):
            for y in (-1000, -8, 0, 8, 1000):
                for origin in ([400, y], f"400 {y}"):
                    with self.subTest(shape=shape, origin=origin):
                        result = self.query(400, y, {**self.terrain, "shape": shape, "origin": origin})
                        self.assertEqual(result["query"]["z"], 60 if shape == "escarpment" else 120)

    def test_original_preview_mesh_is_independent_of_platform(self):
        payload = dict(terrain=self.terrain, nx=121, ny=81)
        raw = service.preview_wind_terrain(payload)
        no_pads = service.preview_wind_terrain({**payload, "terrain": {**self.terrain, "foundation_pads_enabled": False}})
        self.assertEqual(raw["terrain"]["surface_mode"], "raw")
        self.assertEqual(raw["terrain"]["vertices"], no_pads["terrain"]["vertices"])
        vertices = np.asarray(raw["terrain"]["vertices"])
        r2 = ((vertices[:, 0] - 400) / 100) ** 2 + ((vertices[:, 1] - 8) / 100) ** 2
        np.testing.assert_allclose(vertices[:, 2], 120 / (1 + r2), atol=1e-10)

    def test_explicit_graded_preview_and_query_agree_in_transition(self):
        graded = service.preview_wind_terrain(dict(terrain=self.terrain, surface_mode="foundation", nx=121, ny=81))
        vertices = np.asarray(graded["terrain"]["vertices"])
        distance = np.maximum(np.abs(vertices[:, 0] - 400), np.abs(vertices[:, 1]))
        inside = vertices[distance <= 10]
        self.assertGreater(len(inside), 0)
        np.testing.assert_allclose(inside[:, 2], 8)
        raw = 120 / (1 + .12**2 + .08**2)
        # At distance=12, the smoothstep weight is .648.
        result = self.query(412, 0)["query"]
        self.assertAlmostEqual(result["z"], raw)
        self.assertAlmostEqual(result["surface_z"], raw * .352 + 8 * .648)

    def test_platform_does_not_mask_original_ground_mismatch(self):
        result = service.preview_wind_terrain(dict(terrain=self.terrain))
        tower = result["diagnostics"]["tower_bases"][0]
        self.assertFalse(tower["aligned"])
        self.assertTrue(tower["surface_aligned"])
        self.assertAlmostEqual(tower["delta_z"], 8 - 120 / 1.0064)
        self.assertAlmostEqual(tower["cut_depth"], 120 / 1.0064 - 8)
        self.assertEqual(tower["fill_height"], 0)
        self.assertIn("tower_base_terrain_mismatch", result["diagnostics"]["warnings"])
        self.assertIn("foundation_grading_required", result["diagnostics"]["warnings"])

    def test_fill_height_and_flat_terrain_mismatch_are_reported(self):
        result = service.preview_wind_terrain(dict(terrain={**self.terrain, "elevation_model": "flat"}))
        tower = result["diagnostics"]["tower_bases"][0]
        self.assertEqual(tower["fill_height"], 8)
        self.assertEqual(tower["cut_depth"], 0)
        self.assertFalse(tower["aligned"])
        self.assertIn("tower_base_terrain_mismatch", result["diagnostics"]["warnings"])

    def test_custom_table_query_returns_original_surface(self):
        terrain = {**self.terrain, "elevation_model": "custom_table", "custom_elevation_method": "linear",
                   "custom_elevation_points": [[300, -100, 100], [500, -100, 100], [300, 100, 100], [500, 100, 100]]}
        result = self.query(400, 0, terrain)["query"]
        self.assertEqual(result["z"], 100)
        self.assertEqual(result["surface_z"], 8)

    def test_disabling_terrain_disables_grading_in_query_preview_and_loads(self):
        disabled = {**self.terrain, "enabled": False}
        result = self.query(400, 0, disabled)
        self.assertEqual(result["query"]["z"], 0)
        self.assertEqual(result["query"]["surface_z"], 0)
        preview = service.preview_wind_terrain(dict(terrain=disabled, surface_mode="foundation"))
        self.assertTrue(all(vertex[2] == 0 for vertex in preview["terrain"]["vertices"]))
        self.assertEqual(preview["diagnostics"]["warnings"], [])
        actual, _ = service.terrain_elevation(np.array([400]), np.array([0]), disabled, self.geometry["points"])
        self.assertEqual(actual[0], 0)

    def test_load_relative_height_keeps_explicit_grading_choice(self):
        config = SimpleNamespace(chain_points=[SimpleNamespace(x=400, y=0, z=8, kind="tower")])
        detail = dict(terrain_enabled=True, elevation_model="analytic", terrain_shape="bell3d",
                      terrain_origin=[400, 8], terrain_h=120, terrain_lx=100, terrain_ly=100,
                      terrain_foundation_pad_half_width=10, terrain_foundation_transition_width=5, terrain_z_min=1)
        for enabled, pads, ground in ((True, True, 8), (True, False, 120 / 1.0064), (False, True, 0)):
            point = dict(X=400, Y=0, Z=130)
            wind._attach_relative_heights([point], config, {**detail, "terrain_enabled": enabled,
                                                           "terrain_foundation_pads_enabled": pads}, {})
            self.assertAlmostEqual(point["h_terrain"], ground)
            self.assertAlmostEqual(point["z_rel"], 130 - ground)

    def test_case_linear_still_uses_route_control_point_elevations(self):
        result = self.query(400, 0, {**self.terrain, "elevation_model": "case_linear"})
        # One route point is intentionally insufficient for a route profile.
        self.assertEqual(result["query"]["z"], 0)
        self.geometry["points"].insert(0, dict(name="P0", kind="terminal", x=0, y=0, z=0))
        result = self.query(400, 0, {**self.terrain, "elevation_model": "case_linear"})
        self.assertEqual(result["query"]["z"], 8)

    def test_nonfinite_query_is_rejected(self):
        for value in ("NaN", "Infinity", None):
            with self.assertRaisesRegex(ValueError, "finite"):
                self.query(value, 0)


if __name__ == "__main__":
    unittest.main()

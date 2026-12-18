from __future__ import annotations

import copy
import sys
import unittest
from pathlib import Path


PROJECT_DIR = Path(__file__).resolve().parents[1]
if str(PROJECT_DIR) not in sys.path:
    sys.path.insert(0, str(PROJECT_DIR))

from input_earthquake.seismic_webui import calculate_gamma_parameters, validate_config


class GammaCalibrationTests(unittest.TestCase):
    MATLAB_REFERENCE = {
        "hard": (0.0446552094752, 1.5, 0.6, 15.0, 0.6),
        "medium": (0.0705843298472, 1.0, 0.6, 10.0, 0.4),
        "soft": (0.120150272739, 0.5, 0.6, 5.0, 0.2),
        "custom": (0.0211815249847, 0.5 * 3.141592653589793, 0.6, 10.0 * 3.141592653589793, 0.6),
    }

    def test_python_calibration_matches_calculate_gamma_matlab(self):
        for soil, expected in self.MATLAB_REFERENCE.items():
            with self.subTest(soil=soil):
                result = calculate_gamma_parameters(soil, 0.5, 20.0)
                params = result["parameters"]
                self.assertAlmostEqual(params["GAMA"], expected[0], places=11)
                self.assertAlmostEqual(params["wf"], expected[1], places=12)
                self.assertAlmostEqual(params["drf"], expected[2], places=12)
                self.assertAlmostEqual(params["wg"], expected[3], places=12)
                self.assertAlmostEqual(params["drg"], expected[4], places=12)

    def test_gamma_scales_with_target_pga_squared(self):
        half_g = calculate_gamma_parameters("hard", 0.5, 20.0)["parameters"]["GAMA"]
        one_g = calculate_gamma_parameters("hard", 1.0, 20.0)["parameters"]["GAMA"]
        self.assertAlmostEqual(one_g, 4.0 * half_g, places=12)

    def test_longer_duration_reduces_required_gamma(self):
        short = calculate_gamma_parameters("medium", 0.5, 20.0)["parameters"]["GAMA"]
        long = calculate_gamma_parameters("medium", 0.5, 40.0)["parameters"]["GAMA"]
        self.assertLess(long, short)

    def test_legacy_paper_alias_maps_to_custom_defaults(self):
        result = calculate_gamma_parameters("文献基岩", 0.5, 20.0)
        self.assertEqual(result["soil_type"], "custom")
        self.assertEqual(result["soil_label"], "自定义")
        self.assertAlmostEqual(result["parameters"]["GAMA"], self.MATLAB_REFERENCE["custom"][0], places=11)

    def test_custom_kt_parameters_change_gamma(self):
        custom = {"wf": 2.0, "drf": 0.45, "wg": 24.0, "drg": 0.35}
        result = calculate_gamma_parameters("custom", 0.5, 20.0, custom)
        self.assertEqual({key: result["parameters"][key] for key in custom}, custom)
        self.assertNotAlmostEqual(result["parameters"]["GAMA"], self.MATLAB_REFERENCE["custom"][0], places=6)

    def test_validation_derives_parameters_instead_of_trusting_client_gamma(self):
        layer = {"G": 3000, "W": 23, "h": 1500, "nu": 0.33, "damping": 0.05}
        raw = {
            "mode": "psd",
            "common": {
                "distances": [100],
                "duration": 20,
                "fs": 100,
                "coherence_type": 1,
            },
            "psd": {
                "soil_type": "soft",
                "target_pga": 0.5,
                "params": {"wf": 99, "drf": 99, "wg": 99, "drg": 99, "GAMA": 999},
                "sites": [
                    {"layers": [copy.deepcopy(layer), copy.deepcopy(layer)]},
                    {"layers": [copy.deepcopy(layer), copy.deepcopy(layer)]},
                ],
            },
        }
        config = validate_config(raw)
        self.assertEqual(config["psd"]["soil_type"], "soft")
        self.assertAlmostEqual(config["psd"]["params"]["wf"], 0.5)
        self.assertAlmostEqual(config["psd"]["params"]["wg"], 5.0)
        self.assertAlmostEqual(config["psd"]["params"]["GAMA"], self.MATLAB_REFERENCE["soft"][0], places=11)

    def test_validation_accepts_custom_kt_shape_and_recalculates_gamma(self):
        layer = {"G": 3000, "W": 23, "h": 1500, "nu": 0.33, "damping": 0.05}
        raw = {
            "mode": "psd",
            "common": {"distances": [100], "duration": 20, "fs": 100, "coherence_type": 1},
            "psd": {
                "soil_type": "custom",
                "target_pga": 0.5,
                "params": {"wf": 2.0, "drf": 0.45, "wg": 24.0, "drg": 0.35, "GAMA": 999},
                "sites": [
                    {"layers": [copy.deepcopy(layer), copy.deepcopy(layer)]},
                    {"layers": [copy.deepcopy(layer), copy.deepcopy(layer)]},
                ],
            },
        }
        config = validate_config(raw)
        expected = calculate_gamma_parameters("custom", 0.5, 20.0, raw["psd"]["params"])
        self.assertEqual(config["psd"]["soil_type"], "custom")
        self.assertAlmostEqual(config["psd"]["params"]["wf"], 2.0)
        self.assertAlmostEqual(config["psd"]["params"]["wg"], 24.0)
        self.assertNotEqual(config["psd"]["params"]["GAMA"], 999)
        self.assertAlmostEqual(config["psd"]["params"]["GAMA"], expected["parameters"]["GAMA"], places=12)

    def test_psd_calibration_rejects_frequency_band_below_25_hz(self):
        layer = {"G": 3000, "W": 23, "h": 1500, "nu": 0.33, "damping": 0.05}
        raw = {
            "mode": "psd",
            "common": {"distances": [100], "duration": 20, "fs": 50, "coherence_type": 1},
            "psd": {
                "soil_type": "hard",
                "target_pga": 0.5,
                "sites": [
                    {"layers": [copy.deepcopy(layer), copy.deepcopy(layer)]},
                    {"layers": [copy.deepcopy(layer), copy.deepcopy(layer)]},
                ],
            },
        }
        with self.assertRaisesRegex(ValueError, "25 Hz"):
            validate_config(raw)

    def test_psd_wave_passage_accepts_user_apparent_velocity(self):
        layer = {"G": 3000, "W": 23, "h": 1500, "nu": 0.33, "damping": 0.05}
        raw = {
            "mode": "psd",
            "common": {
                "distances": [100], "duration": 20, "fs": 100,
                "coherence_type": 4, "wave_velocity": 735.5,
            },
            "psd": {
                "soil_type": "hard", "target_pga": 0.5,
                "sites": [
                    {"layers": [copy.deepcopy(layer), copy.deepcopy(layer)]},
                    {"layers": [copy.deepcopy(layer), copy.deepcopy(layer)]},
                ],
            },
        }
        config = validate_config(raw)
        self.assertEqual(config["common"]["wave_velocity"], 735.5)

    def test_apparent_velocity_must_be_positive(self):
        raw = {
            "mode": "response",
            "common": {
                "distances": [100], "duration": 20, "fs": 100,
                "coherence_type": 1, "wave_velocity": 0,
            },
            "response": {"spectrum_type": 4, "pga": 0.24},
        }
        with self.assertRaisesRegex(ValueError, "表观波速"):
            validate_config(raw)

    def test_missing_apparent_velocity_uses_legacy_default(self):
        raw = {
            "mode": "response",
            "common": {"distances": [100], "duration": 20, "fs": 100, "coherence_type": 1},
            "response": {"spectrum_type": 4, "pga": 0.24},
        }
        self.assertEqual(validate_config(raw)["common"]["wave_velocity"], 500.0)


if __name__ == "__main__":
    unittest.main()

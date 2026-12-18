"""Method-specific diagnostics must use the original loading samples."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from webui.backend import main
from webui.backend.portable import seismic_matlab as kernel
from webui.backend.services import earthquake_result_service as service


class MethodDiagnosticsTests(unittest.TestCase):
    def test_psd_bundles_are_supports_not_separate_physical_channels(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            time = np.arange(601) / 100
            histories = []
            for site in range(3):
                values = np.sin(time * (6 + site))
                histories.append(values)
                for channel in ("psd", "base_rock", "surface_SH", "surface_PSV_horizontal", "surface_PSV_vertical"):
                    np.savetxt(directory / ("EQ_S%02d_%s_acceleration.csv" % (site + 1, channel)),
                               np.column_stack([time, values]), delimiter=",", header="time_s,X", comments="")
            originals = {path.name: path.read_bytes() for path in directory.glob("*.csv")}
            config = {"mode": "psd", "common": {"distances": [400, 400], "coherence_type": 5}}
            result = service.saved_history_result(directory, config)
            self.assertEqual(result["site_count"], 3)
            self.assertEqual([component["name"] for component in result["plot"]["components"]], ["X"])
            np.testing.assert_allclose(result["plot"]["components"][0]["acceleration"], histories)
            self.assertEqual({path.name: path.read_bytes() for path in directory.glob("*.csv")}, originals)

    def test_legacy_psd_bundle_is_supported_without_using_separate_channels(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            time = np.arange(601) / 100
            path = directory / "EQ_S01_response_acceleration.csv"
            np.savetxt(path, np.column_stack([time, np.sin(time * 6)]), delimiter=",", header="time_s,X", comments="")
            config = {"mode": "psd", "common": {"distances": []}}
            self.assertEqual(service.saved_history_result(directory, config)["site_count"], 1)
            path.rename(directory / "EQ_S01_base_rock_acceleration.csv")
            with self.assertRaisesRegex(FileNotFoundError, "PSD axis bundles"):
                service.saved_history_result(directory, config)

    def test_imported_record_has_response_spectrum_without_a_simulated_target(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            t = np.arange(601) / 100
            values = np.vstack([np.sin(t * 6), np.cos(t * 8), np.sin(t * 10) / 2])
            path = directory / "EQ_S01_response_acceleration.csv"
            np.savetxt(path, np.column_stack([t, values.T]), delimiter=",", header="time_s,X,Y,Z", comments="")
            original = path.read_bytes()
            config = {"mode": "imported", "record_import": {"damping": 0.05}}
            result = service.persist_saved_history_result(directory, config)
            self.assertEqual(result["mode"], "imported")
            self.assertEqual(result["response_damping"], 0.05)
            self.assertEqual(result["diagnostics_version"], service.DIAGNOSTICS_VERSION)
            self.assertEqual([c["name"] for c in result["plot"]["components"]], ["X", "Y", "Z"])
            expected = kernel._response_spectrum_exact(values, 100, 0.05, result["nfft"])
            indices = kernel._display_indices(np.fft.rfftfreq(result["nfft"], 0.01), 25, 800)
            for i, component in enumerate(result["plot"]["components"]):
                self.assertEqual(component["spectrum_kind"], "response")
                self.assertEqual(component["target_spectrum"], [])
                np.testing.assert_allclose(component["simulated_spectrum"][0], expected[i, indices], rtol=1e-9)
                self.assertEqual(component["coherence_model"], [])
                self.assertGreater(max(component["fourier_amplitude"][0]), 0)
            self.assertEqual(path.read_bytes(), original)
            self.assertEqual(service.load_saved_history_result(directory, config), result)
            # A cache written before the diagnostic schema change must be ignored.
            cached = dict(result, history_signature="old-format", mode="incorrect")
            (directory / "project_result.json").write_text(json.dumps(cached), encoding="utf-8")
            self.assertEqual(service.load_saved_history_result(directory, config)["mode"], "imported")
            changed = service.load_saved_history_result(directory, {"mode": "imported", "record_import": {"damping": 0.1}})
            self.assertEqual(changed["response_damping"], 0.1)
            self.assertNotEqual(changed["history_signature"], result["history_signature"])
            self.assertEqual(path.read_bytes(), original)

    def test_import_rejects_invalid_damping_before_creating_a_job(self):
        for damping in (0, 1, -0.05, float("nan")):
            with self.assertRaisesRegex(ValueError, "damping"):
                main.import_earthquake_records({"files": [{"name": "x.csv", "text": "0,0\n1,1"}], "damping": damping})


if __name__ == "__main__":
    unittest.main()

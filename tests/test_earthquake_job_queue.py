import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from input_earthquake import seismic_webui as api


class EarthquakeQueueTests(unittest.TestCase):
    def test_bounded_submission_and_recovery(self):
        callbacks = []
        with tempfile.TemporaryDirectory() as temp, patch.object(api, "OUTPUT_DIR", Path(temp)), \
                patch.object(api, "JOB_CAPACITY", threading.BoundedSemaphore(1)), \
                patch.object(api, "JOBS", {}), patch.object(api.JOB_POOL, "submit", side_effect=lambda f: callbacks.append(f)):
            job = api.submit_job({"schema_version": 2, "mode": "psd"})
            with self.assertRaisesRegex(ValueError, "capacity"):
                api.submit_job({"schema_version": 2, "mode": "psd"})
            self.assertEqual(len(list(Path(temp).iterdir())), 1)
            root = Path(temp) / job["id"]
            request = json.loads((root / "request.json").read_text())
            self.assertEqual(request["version"]["edition"], job["version"]["edition"])
            with patch.object(api, "generate_advanced_earthquake", return_value={"site_count": 2, "point_count": 10, "elapsed_seconds": .1}):
                callbacks[0]()
            saved = api.job_snapshot(job["id"])
            self.assertEqual(saved["status"], "completed")
            self.assertTrue((root / "result_manifest.json").is_file())
            api.JOBS.clear()
            self.assertEqual(api.job_snapshot(job["id"])["status"], "completed")
            status = json.loads((root / "job_status.json").read_text())
            status.update(status="running", owner_pid=2**32)
            (root / "job_status.json").write_text(json.dumps(status))
            before = (root / "job_status.json").read_bytes()
            self.assertEqual(api.job_snapshot(job["id"])["status"], "interrupted")
            self.assertEqual((root / "job_status.json").read_bytes(), before)
            api.submit_job({"schema_version": 2, "mode": "psd"})

    def test_worker_failure_is_persisted_and_capacity_released(self):
        callbacks = []
        with tempfile.TemporaryDirectory() as temp, patch.object(api, "OUTPUT_DIR", Path(temp)), \
                patch.object(api, "JOB_CAPACITY", threading.BoundedSemaphore(1)), \
                patch.object(api, "JOBS", {}), patch.object(api.JOB_POOL, "submit", side_effect=lambda f: callbacks.append(f)):
            job = api.submit_job({"schema_version": 2, "mode": "psd"})
            with patch.object(api, "generate_advanced_earthquake", side_effect=ValueError("reference failure")):
                callbacks[0]()
            self.assertEqual(api.job_snapshot(job["id"])["status"], "failed")
            root = Path(temp) / job["id"]
            self.assertIn("reference failure", (root / "python.log").read_text())
            record = json.loads((root / "result_manifest.json").read_text())
            self.assertEqual(record["job"]["status"], "failed")
            api.submit_job({"schema_version": 2, "mode": "psd"})

    def test_submission_failure_is_not_left_queued(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(api, "OUTPUT_DIR", Path(temp)), \
                patch.object(api, "JOB_CAPACITY", threading.BoundedSemaphore(1)), \
                patch.object(api, "JOBS", {}), patch.object(api.JOB_POOL, "submit", side_effect=RuntimeError("executor closed")):
            for _ in range(2):
                with self.assertRaisesRegex(RuntimeError, "executor closed"):
                    api.submit_job({"schema_version": 2, "mode": "psd"})
            for root in Path(temp).iterdir():
                self.assertEqual(json.loads((root / "job_status.json").read_text())["status"], "failed")


if __name__ == "__main__":
    unittest.main()

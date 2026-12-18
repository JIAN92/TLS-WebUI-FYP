from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import numpy as np

from webui.backend.portable.wind import _read_numeric_table
from webui.backend.services.workflow_service import _read_cfd_velocity_shape


class CfdPortableParserTests(unittest.TestCase):
    def test_header_and_small_incomplete_trailing_block_are_supported(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "cfd.csv"
            path.write_text(
                "time,Ux1,Uy1,Uz1,Ux2,Uy2,Uz2\n"
                "0,1,2,3,4,5,6\n"
                "0.1,7,8,9,10,11,12\n"
                "0.2,13,14,15,,,\n",
                encoding="utf-8",
            )
            data = _read_numeric_table(path)
            shape = _read_cfd_velocity_shape(path)

        self.assertEqual(data.shape, (2, 7))
        self.assertTrue(np.all(np.isfinite(data)))
        self.assertEqual(shape["point_count"], 2)
        self.assertEqual(shape["sample_count"], 2)
        self.assertEqual(shape["trimmed_trailing_rows"], 1)

    def test_incomplete_row_inside_history_is_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "cfd.csv"
            path.write_text(
                "time,Ux1,Uy1,Uz1,Ux2,Uy2,Uz2\n"
                "0,1,2,3,4,5,6\n"
                "0.1,7,8,9,10,,12\n"
                "0.2,13,14,15,16,17,18\n",
                encoding="utf-8",
            )
            with self.assertRaisesRegex(RuntimeError, "invalid numeric data"):
                _read_numeric_table(path)
            with self.assertRaisesRegex(RuntimeError, "invalid before later valid data"):
                _read_cfd_velocity_shape(path)


if __name__ == "__main__":
    unittest.main()

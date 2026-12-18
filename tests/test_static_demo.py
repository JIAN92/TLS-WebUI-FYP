import tempfile
import unittest
from pathlib import Path

from demo import generate


class StaticDemoTests(unittest.TestCase):
    def test_both_geometries_write_distinct_decks(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            single = generate(root, single=True)
            spans = generate(root)
            for deck in (single, spans):
                text = deck.read_text(encoding="utf-8").lower()
                for keyword in ("*node", "*element", "*step", "*end step"):
                    self.assertIn(keyword, text)
                self.assertTrue(deck.with_suffix(".portable.json").is_file())
            self.assertGreater(spans.stat().st_size, single.stat().st_size)

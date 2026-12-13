import copy
import hashlib
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BASE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE / "scripts"))
import update_averages as u


class AnnualUpdateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = u.workbook_rows((BASE / "tests/fixtures/nta-2025-table10.xlsx").read_bytes())
        cls.data = json.loads((BASE / "data/age-averages.json").read_text())

    def test_official_values_all_36(self):
        expected = [(1215,1393,1051),(2802,2938,2654),(4250,4596,3827),
                    (4619,5287,3756),(5027,5977,3623),(5312,6478,3701),
                    (5498,6826,3770),(5676,7148,3755),(5731,7341,3571),
                    (4811,6125,3068),(3749,4741,2380),(3077,3823,2097)]
        actual = [tuple(r[k] for k in ["total","male","female"]) for r in u.extract(self.rows, 2025)]
        self.assertEqual(actual, expected)

    def test_new_survey_year_is_read_from_workbook(self):
        rows = copy.deepcopy(self.rows)
        rows[0]["A"] = rows[0]["A"].replace("７年", "８年")
        self.assertEqual(len(u.extract(rows, 2026)), 12)
        with self.assertRaises(ValueError): u.extract(rows, 2025)

    def test_reject_wrong_unit_missing_duplicate_and_changed_population(self):
        for kind in ["unit", "missing", "duplicate", "population", "value"]:
            with self.subTest(kind=kind):
                rows = copy.deepcopy(self.rows)
                index = next(i for i,r in enumerate(rows) if r.get("A") == "合計")
                if kind == "unit":
                    next(r for r in rows if r.get("G") == "(千円)")["G"] = "(万円)"
                elif kind == "missing": rows.pop(index)
                elif kind == "duplicate": rows.append(copy.deepcopy(rows[index]))
                elif kind == "population": rows[index]["C"] += "（乙欄適用者を除く）"
                elif kind == "value": rows[index]["G"] = "99999"
                with self.assertRaises(ValueError): u.extract(rows, 2025)

    def test_latest_listing_and_changed_layout(self):
        page = (BASE / "tests/fixtures/listing.html").read_text()
        found = u.discover(page)
        self.assertEqual(found["year"], 2025)
        self.assertEqual(found["publishedAt"], "2026-09-29")
        self.assertIn("000040505075", found["downloadUrl"])
        with self.assertRaises(ValueError): u.discover("maintenance")
        with self.assertRaises(ValueError): u.discover(page.replace('data-value="20250"','data-value="20260"'))
        with self.assertRaises(ValueError): u.discover(page.replace("事業所規模別", "企業規模別"))

    def test_disallow_external_sources_and_xml_entities(self):
        for url in ["http://www.e-stat.go.jp/stat-search/files", "https://evil.test/stat-search/files", "https://www.e-stat.go.jp.evil.test/stat-search/files"]:
            with self.assertRaises(ValueError): u.allowed_url(url)
        with self.assertRaises(ValueError): u.xml(b'<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><x/>')

    def test_older_or_abnormal_dataset_not_accepted(self):
        for kind in ["year", "range", "count", "increase"]:
            with self.subTest(kind=kind):
                bad = copy.deepcopy(self.data)
                if kind == "year": bad["year"] = 2024
                if kind == "range": bad["rows"][0]["total"] = -1
                if kind == "count": bad["rows"].pop()
                if kind == "increase": bad["rows"][0]["total"] *= 4
                with self.assertRaises(ValueError): u.validate(bad, self.data)

    def test_generated_data_year_labels_are_consistent(self):
        for file, value in u.outputs(self.data).items():
            self.assertEqual(file.read_text(), value, str(file))
        self.assertIn(str(self.data["year"]) + "年分", (BASE / "index.html").read_text())
        self.assertNotIn("2024年分", (BASE / "method.html").read_text())

    def test_network_failure_leaves_all_existing_files_unchanged(self):
        files = [BASE / n for n in ["app.js", "index.html", "method.html", "data/age-averages.json"]]
        before = {p: hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
        with patch.object(sys, "argv", ["update_averages.py"]), patch.object(u, "download", side_effect=OSError("offline")):
            with self.assertRaises(OSError): u.main()
        self.assertEqual(before, {p:hashlib.sha256(p.read_bytes()).hexdigest() for p in files})


if __name__ == "__main__": unittest.main()

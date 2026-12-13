"""Generate and validate an import file using two entirely fictional exports."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from openpyxl import Workbook

ROOT = Path(__file__).resolve().parents[1]


class PrivatePilotTest(unittest.TestCase):
    def test_source_rows_to_local_envelope(self):
        with TemporaryDirectory() as folder:
            work = Path(folder)
            workbook = Workbook()
            sheet = workbook.active
            sheet.append(("Cod CIM", "Denumire comerciala", "DCI",
                          "Forma farmaceutica", "Concentratie"))
            sheet.append(("SYN-RO-0", "Fictional RO 0", "Fictionalin 0", None, "-"))
            sheet.append(("SYN-RO-0", "Duplicate ID", "Different label", "", ""))
            sheet.append(("SYN-RO-DUP", "Duplicate ingredient", "Fictionalin 0", "", ""))
            for index in range(1, 5):
                sheet.append((f"SYN-RO-{index}", f"Fictional RO {index}",
                              f"Fictionalin {index}", "Fictional form", "5 mg"))
            workbook.save(work / "ro.xlsx")
            def text(value):
                return [{"LanguageCode": "EN", "Text": value}]
            products = [
                {"EUNumber": f"SYN-EU-{index}", "Name": text(f"Fictional EU {index}"),
                 "ActiveSubstance": text(f"Eurolin {index}"), "Type": "Human",
                 "Status": "Active", "Category": "Centrally authorised"}
                for index in range(5)
            ]
            ignored = {**products[0], "Status": "Withdrawn", "EUNumber": "SYN-EU-OLD"}
            (work / "eu.json").write_text(json.dumps({"data": [ignored, *products]}),
                                          encoding="utf-8")
            selected = subprocess.check_output(
                [sys.executable, str(ROOT / "scripts/pilot-rows.py")], cwd=work, text=True,
            )
            ro, eu = json.loads(selected)
            self.assertEqual([row[0] for row in ro], [f"SYN-RO-{i}" for i in range(5)])
            self.assertEqual([row[0] for row in eu], [f"SYN-EU-{i}" for i in range(5)])

            bundled = work / "generator.mjs"
            subprocess.run(
                ["npx", "--no-install", "rolldown", "scripts/private-pilot.mjs",
                 "--platform", "node", "-f", "esm", "-o", str(bundled)],
                cwd=ROOT, check=True, capture_output=True, text=True,
            )
            subprocess.run(["node", str(bundled)], cwd=work, input=selected,
                           check=True, capture_output=True, text=True)
            envelope = json.loads((work / "pilot.json").read_text(encoding="utf-8"))
            self.assertEqual(envelope["format"], "intermed-pilot-1")
            self.assertEqual(envelope["manifest"]["dataset"], "intermed-pilot")
            catalogue = json.loads(envelope["text"])
            by_id = {row["sourceProductId"]: row for row in catalogue["products"]}
            self.assertEqual(set(by_id), {row[0] for row in ro + eu})
            self.assertNotEqual(by_id["SYN-RO-0"]["sourceId"],
                                by_id["SYN-EU-0"]["sourceId"])
            self.assertIn("value", by_id["SYN-RO-1"]["strengthText"])
            for key in ("SYN-RO-0", "SYN-EU-0"):
                self.assertNotIn("value", by_id[key]["strengthText"])
                self.assertNotIn("value", by_id[key]["dosageFormId"])


if __name__ == "__main__":
    unittest.main()

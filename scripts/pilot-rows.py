"""Read the two private downloads in the current directory. Never run in CI."""
import json
from openpyxl import load_workbook


def select(rows):
    # Prefer different ingredient labels over repeated presentations.
    selected = []
    labels = set()
    for product, name, ingredient, form, strength in rows:
        if not all(isinstance(s, str) and s.strip() not in ("", "-", "*")
                   for s in (product, name, ingredient)):
            continue
        if ingredient in labels or product in {row[0] for row in selected}:
            continue
        labels.add(ingredient)
        selected.append([product, name, ingredient, form, strength])
        if len(selected) == 5:
            return selected
    raise ValueError("Too few distinct records")


def english(values):
    return next((v["Text"] for v in values if v["LanguageCode"] == "EN"), None)


sheet = iter(load_workbook("ro.xlsx", read_only=True, data_only=True).active.values)
if next(sheet)[:5] != ("Cod CIM", "Denumire comerciala", "DCI",
                      "Forma farmaceutica", "Concentratie"):
    raise ValueError("Check workbook columns")
with open("eu.json", encoding="utf-8-sig") as source:
    products = json.load(source)["data"]
eu = select((p["EUNumber"], english(p["Name"]), english(p["ActiveSubstance"]), None, None)
            for p in products if p["Type"] == "Human" and p["Status"] == "Active"
            and p["Category"] == "Centrally authorised")
print(json.dumps([select(row[:5] for row in sheet), eu]))

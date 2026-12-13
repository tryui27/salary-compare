"""Fetch NTA annual salary statistics via e-Stat. Python standard library only.

Never fetch user input. A failed or changed source must leave the existing data intact.
"""
import argparse
import hashlib
import html
import io
import json
import posixpath
import re
import unicodedata
import urllib.parse
import urllib.request
import zipfile
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo
from xml.etree import ElementTree as ET

BASE = Path(__file__).resolve().parents[1]
HOST = "https://www.e-stat.go.jp"
LIST_URL = HOST + "/stat-search/files?" + urllib.parse.urlencode({
    "layout": "dataset", "toukei": "00351000", "tstat": "000001012969",
    "tclass1": "000001208680", "cycle": "7", "query": "第10表",
})
TITLE = "第10表事業所規模別及び年齢階層別の給与所得者数・給与額"
AGES = ["19歳以下"] + [f"{n}~{n+4}歳" for n in range(20, 70, 5)] + ["70歳以上"]
LABELS = [x.replace("~", "〜") for x in AGES]
DISPLAY_LABELS = ["19歳以下"] + [f"{n//10*10}代{'前半' if n%10 == 0 else '後半'}" for n in range(20, 70, 5)] + ["70歳以上"]
SEX = ["計", "男", "女"]
NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def normal(value):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(value))).replace("～", "~").replace("〜", "~")


def allowed_url(url):
    p = urllib.parse.urlsplit(url)
    if p.scheme != "https" or p.netloc != "www.e-stat.go.jp" or not p.path.startswith("/stat-search/"):
        raise ValueError("Unexpected source URL")
    return url


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        allowed_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url):
    req = urllib.request.Request(allowed_url(url), headers={"User-Agent": "salary-compare-statistics-updater/1.0"})
    with urllib.request.build_opener(SafeRedirect()).open(req, timeout=40) as response:
        allowed_url(response.url)
        data = response.read(8_000_001)
    if len(data) > 8_000_000:
        raise ValueError("Source exceeds download limit")
    return data


def discover(document):
    """Find the exact table and newest survey year; do not substitute a different table."""
    years = [int(y) for y in re.findall(r'data-key="year"\s+data-value="(\d{4})0"', document)]
    if not years:
        raise ValueError("Survey year list missing; source layout may have changed")
    newest = max(years)
    choices = []
    for block in re.findall(r"<article\b[^>]*>.*?</article>", document, re.S):
        text = normal(html.unescape(re.sub(r"<[^>]+>", "", block)))
        if TITLE not in text:
            continue
        year_match = re.search(r"調査年月(\d{4})年", text)
        released = re.search(r"公開\(更新\)日(\d{4}-\d{2}-\d{2})", text)
        urls = [html.unescape(u) for u in re.findall(r'href="([^\"]*file-download[^\"]*)"', block)]
        urls = [u for u in urls if urllib.parse.parse_qs(urllib.parse.urlsplit(u).query).get("fileKind") == ["0"]]
        if year_match and released and len(urls) == 1 and int(year_match[1]) == newest:
            url = allowed_url(urllib.parse.urljoin(HOST, urls[0]))
            identifier = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query).get("statInfId", [""])[0]
            if not re.fullmatch(r"\d{12}", identifier):
                raise ValueError("Unexpected statistical table identifier")
            choices.append({"year": newest, "publishedAt": released[1], "downloadUrl": url,
                            "sourceUrl": HOST + "/stat-search/files?layout=dataset&stat_infid=" + identifier})
    if len(choices) != 1:
        raise ValueError("Newest year table missing or ambiguous; retained previous data")
    return choices[0]


def xml(data):
    if b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
        raise ValueError("Unsupported XML declaration")
    return ET.fromstring(data)


def cell_text(node):
    # Excel's phonetic guides (rPh) are not part of the displayed cell value.
    return "".join(n.text or "" for n in list(node.findall("s:t", NS)) + list(node.findall("s:r/s:t", NS)))


def workbook_rows(content):
    with zipfile.ZipFile(io.BytesIO(content)) as z:
        entries = z.infolist()
        if len(entries) > 200 or sum(e.file_size for e in entries) > 20_000_000:
            raise ValueError("Workbook exceeds extraction limits")
        strings = []
        if "xl/sharedStrings.xml" in z.namelist():
            strings = [cell_text(n) for n in xml(z.read("xl/sharedStrings.xml")).findall("s:si", NS)]
        book = xml(z.read("xl/workbook.xml"))
        sheet = next((s for s in book.findall("s:sheets/s:sheet", NS) if s.get("name") == "10_01"), None)
        if sheet is None:
            raise ValueError("Expected sheet 10_01 missing")
        rid = sheet.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
        rels = xml(z.read("xl/_rels/workbook.xml.rels"))
        rel = next((r for r in rels if r.get("Id") == rid), None)
        if rel is None or rel.get("TargetMode") == "External":
            raise ValueError("Invalid worksheet relationship")
        target = rel.get("Target", "")
        path = posixpath.normpath(target.lstrip("/") if target.startswith("/") else "xl/" + target)
        if not path.startswith("xl/worksheets/"):
            raise ValueError("Unexpected worksheet path")
        rows = []
        for row in xml(z.read(path)).findall("s:sheetData/s:row", NS):
            cells = {}
            for cell in row.findall("s:c", NS):
                column = re.sub(r"\d", "", cell.get("r", ""))
                value = cell.find("s:v", NS)
                if cell.find("s:f", NS) is not None:
                    raise ValueError("Formula found in statistical sheet")
                if cell.get("t") == "s":
                    value = strings[int(value.text)]
                elif cell.get("t") == "inlineStr":
                    value = cell_text(cell.find("s:is", NS))
                elif value is not None:
                    value = value.text
                else:
                    value = ""
                cells[column] = value
            rows.append(cells)
        return rows


def extract(rows, year):
    heading = "".join(normal(r.get("A", "")) for r in rows[:5])
    if f"令和{year-2018}年分民間給与実態統計" not in heading or TITLE not in heading or "乙欄" in heading:
        raise ValueError("Workbook year, title or population differs")
    if not any(normal(r.get("G", "")) == "平均給与" for r in rows[:10]):
        raise ValueError("Average salary column missing")
    if not any(all(normal(r.get(c, "")) == t for c, t in {
        "A": "事業所規模", "B": "年齢階層", "C": "給与所得者区分", "D": "性別", "E": "(人)", "F": "(百万円)", "G": "(千円)"
    }.items()) for r in rows[:10]):
        raise ValueError("Column layout or units changed")
    values, totals = {}, {}
    for row in rows:
        if normal(row.get("A", "")) != "合計":
            continue
        if normal(row.get("C", "")) != "1年を通じて勤務した給与所得者":
            raise ValueError("Aggregate population changed")
        age, sex = normal(row.get("B", "")), normal(row.get("D", ""))
        if age not in AGES + ["合計"] or sex not in SEX or (age, sex) in values:
            raise ValueError("Unexpected or duplicate age/sex aggregate")
        numbers = [Decimal(row.get(c, "")) for c in ["E", "F", "G"]]
        if any(not v.is_finite() or v != v.to_integral_value() or v <= 0 for v in numbers):
            raise ValueError("Invalid statistical value")
        count, total, average = map(int, numbers)
        if not 100 <= average <= 100_000 or abs(total * 1000 / count - average) > 2:
            raise ValueError("Average does not match salary total and headcount")
        values[age, sex] = average
        totals[age, sex] = count
    if len(values) != 39:
        raise ValueError("Expected 12 age bands plus overall total, each for 3 sexes")
    for age in AGES + ["合計"]:
        if abs(totals[age, "計"] - totals[age, "男"] - totals[age, "女"]) > 2:
            raise ValueError("Headcount total is inconsistent")
        if not min(values[age, "男"], values[age, "女"]) <= values[age, "計"] <= max(values[age, "男"], values[age, "女"]):
            raise ValueError("Combined average is outside subgroup averages")
    return [{"label": label, "total": values[age, "計"], "male": values[age, "男"], "female": values[age, "女"]}
            for age, label in zip(AGES, LABELS)]


def validate(data, previous=None):
    today = datetime.now(ZoneInfo("Asia/Tokyo")).date()
    if data.get("schemaVersion") != 1 or not isinstance(data.get("year"), int) or not 2025 <= data["year"] < today.year:
        raise ValueError("Invalid survey year or schema")
    if data.get("unit") != "thousandJPY":
        raise ValueError("Unexpected units")
    for key in ["publishedAt", "checkedAt"]:
        d = date.fromisoformat(data[key])
        if d > today or d.year < data["year"]:
            raise ValueError("Invalid publication/check date")
    if data["checkedAt"] < data["publishedAt"]:
        raise ValueError("Check predates publication")
    for key in ["sourceUrl", "downloadUrl"]:
        allowed_url(data[key])
    if not re.fullmatch(r"[a-f0-9]{64}", data["sourceSha256"]):
        raise ValueError("Source checksum missing")
    if [r.get("label") for r in data["rows"]] != LABELS:
        raise ValueError("Age bands missing or reordered")
    if previous and data["year"] < previous["year"]:
        raise ValueError("Refusing to downgrade survey year")
    for i, row in enumerate(data["rows"]):
        for key in ["total", "male", "female"]:
            n = row[key]
            if type(n) is not int or not 100 <= n <= 100_000:
                raise ValueError("Invalid average")
            if previous and not 0.33 <= n / previous["rows"][i][key] <= 3:
                raise ValueError("Large change requires manual review")


def replace_block(text, name, value, javascript=False):
    start, end = (f"// BEGIN {name}", f"// END {name}") if javascript else (f"<!-- BEGIN {name} -->", f"<!-- END {name} -->")
    if text.count(start) != 1 or text.count(end) != 1:
        raise ValueError(f"Expected exactly one {name} marker pair")
    return re.sub(re.escape(start) + r".*?" + re.escape(end), lambda _: start + "\n" + value + "\n" + end, text, flags=re.S)


def outputs(data, base=BASE):
    validate(data)
    year = data["year"]
    source = html.escape(data["sourceUrl"], quote=True)
    rows = [[r["label"]] + [r[k] / 10 for k in ["total", "male", "female"]] for r in data["rows"]]
    array = "const ageAverages = " + json.dumps(rows, ensure_ascii=False) + ";\n"
    array += "const averageCheckedAt = " + json.dumps(data["checkedAt"]) + ";"
    app = replace_block((base / "app.js").read_text(), "AVERAGES_DATA", array, True)
    page = (base / "index.html").read_text()
    metadata = (f'<p class="sub">国税庁・{year}年分（令和{year-2018}年分）民間給与実態統計調査</p>'
                f'<p class="sub">公表日：{data["publishedAt"]} ／ 最終確認日：{data["checkedAt"]}</p>'
                '<p id="average-freshness" class="note" role="status" hidden></p>')
    page = replace_block(page, "AVERAGES_METADATA", metadata)
    table = f'<table><caption class="sr">{year}年分 年齢別平均給与</caption><thead><tr><th scope="col">年齢帯</th><th scope="col">男女計</th><th scope="col">男性</th><th scope="col">女性</th></tr></thead><tbody>'
    for i, row in enumerate(rows):
        table += f'<tr data-average-row="{i}"><th scope="row">{DISPLAY_LABELS[i]}</th>' + ''.join(f'<td>{n:,.1f}</td>' for n in row[1:]) + '</tr>'
    table += '</tbody></table>'
    page = replace_block(page, "AVERAGES_TABLE", table)
    source_text = f'<p class="note"><a href="{source}">出典：国税庁「{year}年分 民間給与実態統計調査」第10表（e-Stat）</a>。事業所規模「合計」・1年を通じて勤務した給与所得者の平均給与を使用。千円単位の公表値を万円に換算しています。</p>'
    page = replace_block(page, "AVERAGES_SOURCE", source_text)
    version = hashlib.sha256(app.encode()).hexdigest()[:12]
    page, count = re.subn(r'src="app\.js(?:\?v=[a-f0-9]+)?"', f'src="app.js?v={version}"', page)
    if count != 1:
        raise ValueError("Expected one application script")
    method = (base / "method.html").read_text()
    method = replace_block(method, "AVERAGES_METHOD", f'<p>国税庁の{year}年分民間給与実態統計調査・第10表を使用しています。入力年齢に対応する5歳階級（19歳以下・70歳以上を除く）の平均を表示します。例えば28歳は25〜29歳の集計を参照します。千円単位の公表値を万円へ換算し、平均年収一覧は小数1桁まで表示します。</p><p>統計の対象年と公表年は異なります。年齢別平均年収の欄に対象年・公表日・最終確認日を表示しています。新しい統計が取得・検証できるまで、直前に確認できた値を使用します。税率・保険料率はこの統計更新の対象外です。</p><p><a href="{source}">統計の出典：国税庁・e-Stat</a></p>')
    return {base / "data/age-averages.json": json.dumps(data, ensure_ascii=False, indent=2) + "\n",
            base / "app.js": app, base / "index.html": page, base / "method.html": method}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--render-only", action="store_true", help="Render existing validated local JSON without network")
    p.add_argument("--check", action="store_true", help="Check local JSON and generated files without writing/network")
    args = p.parse_args()
    path = BASE / "data/age-averages.json"
    previous = json.loads(path.read_text()) if path.exists() else None
    if args.render_only or args.check:
        if previous is None:
            raise ValueError("Local dataset is missing")
        data = previous
    else:
        meta = discover(download(LIST_URL).decode("utf-8"))
        content = download(meta["downloadUrl"])
        data = {"schemaVersion": 1, **meta, "checkedAt": datetime.now(ZoneInfo("Asia/Tokyo")).date().isoformat(),
                "unit": "thousandJPY", "sourceSha256": hashlib.sha256(content).hexdigest(),
                "rows": extract(workbook_rows(content), meta["year"])}
        validate(data, previous)
    # Prepare every output first. Any parse/validation/render error writes nothing.
    rendered = outputs(data)
    if args.check:
        for file, value in rendered.items():
            if not file.exists() or file.read_text() != value:
                raise ValueError(f"Generated file mismatch: {file.name}")
    else:
        for file, value in rendered.items():
            file.parent.mkdir(parents=True, exist_ok=True)
            temp = file.with_suffix(file.suffix + ".tmp")
            temp.write_text(value, encoding="utf-8")
            temp.replace(file)
    print(f"Verified {data['year']} survey: 12 age bands / 36 values; checked {data['checkedAt']}")


if __name__ == "__main__":
    main()

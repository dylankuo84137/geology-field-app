#!/usr/bin/env python3
"""產生 images/stop-01.jpg … stop-20.jpg 與 images/pool-01.jpg、pool-02.jpg。

來源：
  1. Google Doc「戶外教學大地羅盤定位_逐點配圖檢視稿」匯出 docx，
     依 word/document.xml 中 r:embed 出現順序取 20 張圖，第 N 張 = 尋寶 N。
  2. Drive 資料夾中的 S__4399111.jpg、S__4399115.jpg 作為備用照片 pool-01、pool-02。

下載檔屬於不受信任資料：一律放在新的系統暫存資料夾，結束時清除，不寫進專案。
docx 以 zipfile 直接讀取位元組，不解壓到磁碟。

用法（可重複執行，會覆蓋同名輸出）：
  python3 -I scripts/prepare-photos.py
"""
import io
import json
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from PIL import Image, ImageOps

DOC_ID = "<填入 Google Drive 的 ID>"
FOLDER_ID = "<填入 Google Drive 的 ID>"
POOL_NAMES = {"S__4399111.jpg": "pool-01.jpg", "S__4399115.jpg": "pool-02.jpg"}
DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

MAX_EDGE = 1200
QUALITY = 75
MIN_QUALITY = 60
MAX_BYTES = 400 * 1024  # 單張上限；超過就逐級降低品質（每級 5）直到符合
EXPECTED_STOPS = 20

R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"

IMAGES_DIR = Path(__file__).resolve().parent.parent / "images"


def gws(args, cwd):
    """執行 gws。gws 只允許輸出到目前目錄之下，所以以暫存資料夾為 cwd、輸出用相對檔名。"""
    proc = subprocess.run(
        ["gws", *args], cwd=cwd, capture_output=True, text=True, check=False
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"gws {' '.join(args[:3])} 失敗（{proc.returncode}）：{proc.stderr or proc.stdout}"
        )
    return proc.stdout


def download_docx(tmp):
    gws(
        ["drive", "files", "export", "--params",
         json.dumps({"fileId": DOC_ID, "mimeType": DOCX_MIME}),
         "-o", "doc.docx"],
        tmp,
    )
    return tmp / "doc.docx"


def docx_images_in_order(docx_path):
    """回傳依 r:embed 出現順序排列的圖檔位元組清單（不重複的 embed id）。"""
    with zipfile.ZipFile(docx_path) as z:
        doc_xml = z.read("word/document.xml").decode("utf-8")
        rels_xml = z.read("word/_rels/document.xml.rels")
        embeds = re.findall(r'r:embed="([^"]+)"', doc_xml)
        rel_target = {
            r.get("Id"): r.get("Target")
            for r in ET.fromstring(rels_xml).iter(f"{{{PKG_REL_NS}}}Relationship")
        }
        distinct = list(dict.fromkeys(embeds))
        if len(distinct) != len(embeds):
            print(f"注意：r:embed 共 {len(embeds)} 次，其中重複 id，去重後 {len(distinct)} 個。")
        if len(distinct) != EXPECTED_STOPS:
            raise SystemExit(
                f"停止：docx 內不重複圖片為 {len(distinct)} 張，預期 {EXPECTED_STOPS} 張（embed 共 {len(embeds)} 次）。"
            )
        result = []
        for rid in distinct:
            target = rel_target[rid]
            member = target.lstrip("/") if target.startswith("/") else "word/" + target
            result.append((rid, member, z.read(member)))
        return result


def download_pool(tmp):
    out = gws(
        ["drive", "files", "list", "--params",
         json.dumps({"q": f'"{FOLDER_ID}" in parents and trashed=false',
                     "fields": "files(id,name)", "pageSize": 1000})],
        tmp,
    )
    files = json.loads(out[out.index("{"):]).get("files", [])
    ids = {f["name"]: f["id"] for f in files}
    missing = [n for n in POOL_NAMES if n not in ids]
    if missing:
        raise SystemExit(f"停止：Drive 資料夾找不到 {missing}")
    result = {}
    for name, out_name in POOL_NAMES.items():
        local = f"pool-src-{out_name}"
        gws(["drive", "files", "get", "--params",
             json.dumps({"fileId": ids[name], "alt": "media"}), "-o", local], tmp)
        result[out_name] = (tmp / local).read_bytes()
    return result


def convert(raw, out_path):
    img = Image.open(io.BytesIO(raw))
    img = ImageOps.exif_transpose(img)
    if img.mode in ("RGBA", "LA", "P"):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[3])
        img = bg
    else:
        img = img.convert("RGB")
    w, h = img.size
    long_edge = max(w, h)
    if long_edge > MAX_EDGE:
        scale = MAX_EDGE / long_edge
        img = img.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    quality = QUALITY
    while True:
        img.save(out_path, "JPEG", quality=quality, optimize=True)
        if out_path.stat().st_size <= MAX_BYTES or quality <= MIN_QUALITY:
            break
        quality -= 5
    return img.size, quality


def main():
    IMAGES_DIR.mkdir(exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix="geology-photos-"))
    total = 0
    try:
        docx = download_docx(tmp)
        stop_images = docx_images_in_order(docx)
        pool_images = download_pool(tmp)

        jobs = [(f"stop-{i:02d}.jpg", raw, f"{rid} -> {member}")
                for i, (rid, member, raw) in enumerate(stop_images, start=1)]
        jobs += [(name, raw, "Drive 備用照片") for name, raw in pool_images.items()]

        print(f"{'檔名':<14}{'尺寸':<12}{'KB':>8}  {'品質':<4}來源")
        for name, raw, src in jobs:
            out = IMAGES_DIR / name
            (w, h), q = convert(raw, out)
            kb = out.stat().st_size / 1024
            total += out.stat().st_size
            print(f"{name:<14}{f'{w}x{h}':<12}{kb:>8.1f}  {q:<4}{src}")
        print(f"總計 {len(jobs)} 張，{total / 1024:.1f} KB（{total / 1024 / 1024:.2f} MB）")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""把挑好的 JPEG 轉成專案用的尺寸（去除 EXIF、JPEG 品質 80）。

用法：python3 scripts/process-art.py <來源資料夾> <輸出資料夾>
  來源資料夾放挑好的圖，檔名：
    hero.jpg           -> hero-compass.jpg（640×640）
    site-<地點id>.jpg  -> 同名（256×256）
  輸出資料夾通常是 images/art/。每個檔案打印位元組數。
"""
import sys
from pathlib import Path

from PIL import Image

QUALITY = 80


def convert(src: Path, dst: Path, size: int) -> int:
    with Image.open(src) as im:
        im = im.convert("RGB")
        if im.width != im.height:  # 取中央正方形，不拉伸
            side = min(im.size)
            left, top = (im.width - side) // 2, (im.height - side) // 2
            im = im.crop((left, top, left + side, top + side))
        im = im.resize((size, size), Image.LANCZOS)
        im.save(dst, "JPEG", quality=QUALITY, optimize=True, progressive=True)  # 不帶 EXIF
    return dst.stat().st_size


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    src_dir, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    done = 0
    for src in sorted(src_dir.glob("*.jpg")):
        if src.name == "hero.jpg":
            dst, size = out_dir / "hero-compass.jpg", 640
        elif src.name.startswith("site-"):
            dst, size = out_dir / src.name, 256
        else:
            print(f"略過 {src.name}（檔名不是 hero.jpg 或 site-<id>.jpg）", file=sys.stderr)
            continue
        print(f"{dst}: {convert(src, dst, size)} bytes")
        done += 1
    return 0 if done else 1


if __name__ == "__main__":
    sys.exit(main())

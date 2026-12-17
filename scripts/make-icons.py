#!/usr/bin/env python3
"""產生 App 圖示（192、512、apple-touch 180），輸出到 images/icons/。

用法：
  python3 scripts/make-icons.py --source images/art/hero-compass.jpg   # 由首頁主視覺置中裁切（目前使用）
  python3 scripts/make-icons.py                                        # 沒給 --source：用 PIL 畫簡單的羅盤
"""
import argparse
import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "images" / "icons"

GREEN = (59, 85, 48)       # 深綠底（css --green-dark）
CREAM = (246, 240, 226)    # 米色（css --cream）
CLAY = (181, 101, 58)      # 北針用的陶土色（css --clay）
SCALE = 4                  # 超取樣倍數，縮小後邊緣較平滑


def draw_icon(size: int) -> Image.Image:
    big = size * SCALE
    img = Image.new("RGB", (big, big), GREEN)
    d = ImageDraw.Draw(img)
    c = big / 2
    r = big * 0.36

    # 外圈與內圈（米色環）
    d.ellipse([c - r, c - r, c + r, c + r], outline=CREAM, width=int(big * 0.04))
    r_in = r * 0.80
    d.ellipse([c - r_in, c - r_in, c + r_in, c + r_in], outline=CREAM, width=max(1, int(big * 0.012)))

    # 四方位刻度
    for k in range(4):
        a = math.radians(90 * k)
        x1, y1 = c + math.sin(a) * r_in, c - math.cos(a) * r_in
        x2, y2 = c + math.sin(a) * (r * 0.62), c - math.cos(a) * (r * 0.62)
        d.line([x1, y1, x2, y2], fill=CREAM, width=int(big * 0.025))

    # 指針：北針陶土色、南針米色
    w = r * 0.20
    length = r * 0.62
    d.polygon([(c, c - length), (c - w, c), (c + w, c)], fill=CLAY)
    d.polygon([(c, c + length), (c - w, c), (c + w, c)], fill=CREAM)
    pin = big * 0.03
    d.ellipse([c - pin, c - pin, c + pin, c + pin], fill=GREEN)

    return img.resize((size, size), Image.LANCZOS)


def icon_from_art(source: Path, size: int) -> Image.Image:
    """由美術圖置中裁切（留約 4% 邊），縮成 size×size。"""
    with Image.open(source) as im:
        im = im.convert("RGB")
        side = min(im.size)
        crop = int(side * 0.92)
        left, top = (im.width - crop) // 2, (im.height - crop) // 2
        return im.crop((left, top, left + crop, top + crop)).resize((size, size), Image.LANCZOS)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", help="首頁主視覺圖（置中裁切成圖示）；不給就用 PIL 畫")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)):
        img = icon_from_art(Path(args.source), size) if args.source else draw_icon(size)
        img.save(OUT / name, optimize=True)
        print(f"wrote images/icons/{name} ({size}x{size})")


if __name__ == "__main__":
    main()

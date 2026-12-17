#!/usr/bin/env python3
"""從 Chiron GoRound TC（可變字型，OFL）做顯示字型子集，輸出 fonts/display-subset.woff2 與 fonts/charset.txt。

用法（在專案外的暫存虛擬環境裡跑，需要 fonttools 與 brotli）：
  python3 -I scripts/build-font.py --source /path/to/ChironGoRoundTC[wght].ttf

字元來源：data/stops.json 的地點名、主題名、定點名；js/、js/screens/、js/ui/ 內所有中文字串與全形標點；
ASCII 可見字元（數字、英文字母、常用標點）。老師改了資料、出現子集裡沒有的字時重跑這支腳本；
沒重跑也不會壞，那幾個字只是暫用系統字型（見 README）。
原字型檔與授權：https://github.com/google/fonts/tree/main/ofl/chirongoroundtc（不進專案；授權聲明放 fonts/OFL.txt）。
"""
import argparse
import json
import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parent.parent
# CJK 標點、中日韓字、全形字元、一般標點（… —）、間隔號與乘號
CJK = re.compile(r'[　-〿一-鿿＀-￯ -⁯·×]')
ASCII = ''.join(chr(c) for c in range(0x20, 0x7F))


def collect_chars():
    chars = set(ASCII)
    data = json.loads((ROOT / 'data' / 'stops.json').read_text(encoding='utf8'))
    for site in data['sites']:
        chars.update(site['name'])
    for stop in data['stops']:
        chars.update(stop['topic'])
        chars.update(stop['studentName'])
    for sub in ('js', 'js/screens', 'js/ui'):
        for path in sorted((ROOT / sub).glob('*.js')):
            chars.update(CJK.findall(path.read_text(encoding='utf8')))
    chars.discard('\n')
    return chars


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--source', required=True, help='Chiron GoRound TC 可變字型（.ttf）的路徑')
    ap.add_argument('--out-dir', default=str(ROOT / 'fonts'), help='輸出資料夾（預設 fonts/）')
    args = ap.parse_args()

    chars = collect_chars()
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)

    font = TTFont(args.source)
    cmap = font.getBestCmap()
    absent = sorted(c for c in chars if ord(c) not in cmap and c != ' ')
    if absent:
        print('原字型沒有這些字（會用系統字型）：' + ''.join(absent), file=sys.stderr)
    chars = {c for c in chars if ord(c) in cmap}

    opts = subset.Options()
    opts.flavor = None
    opts.layout_features = ['kern', 'locl', 'ccmp', 'liga', 'calt']
    opts.hinting = False
    opts.desubroutinize = True
    opts.notdef_outline = True
    opts.name_IDs = [0, 1, 2, 3, 4, 6, 13, 14]
    sub = subset.Subsetter(opts)
    sub.populate(text=''.join(sorted(chars)))
    sub.subset(font)

    # 只留 wght 700–900（標題、按鈕、大數字都是粗體）
    font = instancer.instantiateVariableFont(font, {'wght': (700, 900)})
    font.flavor = 'woff2'
    target = out / 'display-subset.woff2'
    font.save(target)
    (out / 'charset.txt').write_text(''.join(sorted(chars)) + '\n', encoding='utf8')
    print(f'{target}: {target.stat().st_size} bytes，{len(chars)} 個字元')


if __name__ == '__main__':
    main()

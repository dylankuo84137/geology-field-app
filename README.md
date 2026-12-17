# 大地羅盤：東北角地質踏查離線尋寶網頁

九年級地質學戶外教學用的手機網頁。學生用手機 GPS 找老師指定的定點（目前 20 個，總數跟著 `data/stops.json` 走）；順序自由，羅盤永遠指向最近、還沒收的寶物；靠近時顯示提示，到達（或按「GPS 卡住了？直接答題」，從清單選一個寶物）後回答一題地質比對題，答對領一張地質寶物卡，收進背包，並串起一段冒險故事；全部收齊會播一段破關動畫，再進終章。出發前在 Wi-Fi 下載入一次，之後完全離線可用。

目前狀態：介面為「探險隊儀表板」風格（深海藍綠底、羊皮紙面板、黃銅重點、岩層色帶）。手機返回鍵與畫面上的「回上一步」會依序退回走過的畫面（見下面「返回鍵怎麼運作」）。

## 檔案結構

```
index.html               唯一的網頁入口
manifest.webmanifest     加到主畫面用的設定
sw.js                    Service Worker（離線快取）；版本號由 npm run build 寫入，勿手改
precache.json            要存進手機的檔案清單與版本號；由 npm run build 產生
css/app.css              色票、共用元件（按鈕、面板、狀態膠囊、警告）
css/screens.css          各畫面的版面
js/                      程式（app.js 路由、geo.js 距離與方位、navstate.js 導航狀態、
                         locator.js 定位、compass.js 羅盤、progress.js 進度、quiz.js 選項、
                         story.js 故事、content.js 內容驗證、env.js 環境偵測、offline.js 離線狀態、
                         gamemodel.js 岩層色帶／路線圖／路線位置的純邏輯、trail.js 返回鍵的走過畫面串列、
                         target.js 目標選擇（最近的還沒收的寶物）、sim.js 模擬定位的網址參數解析）
js/ui/                   介面元件：hud 頂端儀表、dial 羅盤盤面、route 路線圖、art 美術、icons 圖示、theme 地點色
js/screens/              畫面：preflight 出發前檢查、seek 尋寶、pick 直接答題清單、quiz 比對題、
                         card 寶物卡、backpack 背包、finale 破關動畫、story 故事、help 說明
data/stops.json          全部內容：設定、故事、地點、全部定點（目前 20 個）
images/                  每個定點一張 stop-NN.jpg（目前 20 張）、2 張備用 pool-NN.jpg、images/icons/ 圖示、
                         images/art/ 首頁主視覺與五張地點徽章
fonts/                   顯示字型子集 display-subset.woff2（Chiron GoRound TC，SIL OFL）、
                         charset.txt（子集收了哪些字）、OFL.txt（授權聲明，勿刪）
scripts/                 build-precache.mjs（建置）、check-content.mjs（內容檢查）、
                         prepare-photos.py（照片處理）、
                         make-icons.py（圖示）、build-font.py（顯示字型子集）、
                         process-art.py（美術縮圖）、shoot-screens.mjs（各畫面截圖，不進快取）、
tests/                   單元測試（*.test.mjs）；tests/e2e/ 為瀏覽器端到端測試
LICENSE                  CC BY-NC-SA 4.0 授權全文
```

## 顯示字型

標題、按鈕與大數字用圓體顯示字型（`fonts/display-subset.woff2`），內文用系統字型。字型只收了地點名、主題名與畫面固定文字用到的字。老師改資料、出現子集裡沒有的新字時，重跑 `scripts/build-font.py`（需要原字型檔與 fonttools、brotli，用法見腳本開頭說明），否則那幾個字會暫用系統字型：不會壞，只是字體不統一。`tests/fonts.test.mjs` 會在字元表缺字時提醒。

## 各畫面截圖

```bash
NODE_PATH=/path/to/node_modules node scripts/shoot-screens.mjs <輸出資料夾>
```

在 360×740、390×844、430×932 三種手機尺寸下，各畫面各狀態截圖（出發前檢查、說明、尋寶的各模式、直接答題清單、答題、寶物卡、北關收齊的寶物卡、背包、故事、集滿、破關最後的靜止畫面），並回報有橫向捲動的畫面。

## 模擬定位（做操作說明用）

只在網址帶有 `gps` 參數時啟動；從主畫面圖示開啟的網址不帶參數，學生不會誤入。不給 `gps` 但給了其他參數，不會啟動模擬。可以在電腦或手機的瀏覽器上，不用走到現場就看到各種尋寶畫面，拿來截圖或做操作說明。

| 參數 | 意思 | 例子 |
|---|---|---|
| `gps=緯度,經度` | 站在這個座標 | `?gps=24.910519,121.876436` |
| `gps=stop:N` | 站在尋寶 N 的座標上 | `?gps=stop:5` |
| `dist=公尺`、`dir=方位角` | 與 `stop:N` 合用：從該寶物往 dir 方向（0＝北、90＝東，預設 0）移 dist 公尺 | `?gps=stop:5&dist=30&dir=90` |
| `acc=公尺` | 定位精度，預設 5 | `&acc=40`（看「定位不準」畫面） |
| `heading=方位角` | 模擬羅盤朝向，視為已授權，箭頭與盤面會畫出來；不給就當成沒有羅盤 | `&heading=0` |
| `got=清單` | 模擬模式開始時已收的寶物，可用逗號與區間 | `&got=1-7,9` |
| `start=seek` | 跳過出發前檢查，直接打開尋寶畫面（不給就和真的一樣，從出發前檢查開始） | `&start=seek` |

三個例子（前面接網站網址，例如 `http://localhost:8000/`）：

- 站在尋寶 5 往東 30 公尺、羅盤朝北、直接看尋寶畫面：`?gps=stop:5&dist=30&dir=90&heading=0&start=seek`
- 前 19 個都收了，站在尋寶 20 旁邊，答完最後一題就會播破關動畫：`?gps=stop:20&got=1-19&start=seek`
- 前 7 個收了，站在尋寶 8 南方 300 公尺、定位精度差（看「定位不準」）：`?gps=stop:8&dist=300&dir=180&acc=40&got=1-7&start=seek`

規則：

- 模擬模式的進度只存在記憶體：不讀也不寫 localStorage，所以不會碰到手機上真正的進度；重新整理就回到 `got` 設定的狀態。在畫面裡答題、領卡、看故事都照常運作。
- 位置固定不動；要換位置就改網址再重新整理。
- 檢查頁不跳出真的定位授權，定位項目直接顯示「可用」；有給 `got` 就顯示「繼續」，沒給就當全新開始。
- 畫面上不加任何模擬標記（截圖要乾淨）。參數格式錯誤時，忽略錯的那一項，並在瀏覽器主控台留一行中文說明；`gps` 本身看不懂時沒有定位，畫面會停在「定位中」。
- 解析規則的細節在 `js/sim.js`。

## 本機預覽

```bash
python3 -m http.server
```

再用瀏覽器打開 http://localhost:8000。Service Worker 在 localhost 可以運作，不需要 HTTPS。手機上則必須用 HTTPS 網址才能定位與離線。

## 測試指令

```bash
npm test            # 單元測試（node --test tests/*.test.mjs）
npm run e2e         # 端到端測試（node tests/e2e/flow.mjs）
npm run check       # 內容檢查（非 strict）
node scripts/check-content.mjs --strict   # 可發布檢查
```

端到端測試需要 Playwright。Playwright（本機已安裝）需能被 Node 找到；若找不到，請設定 NODE_PATH 指向含 playwright 的 node_modules，例如：

```bash
NODE_PATH=/path/to/node_modules node tests/e2e/flow.mjs
```

## 內容流程

每次改完內容的固定順序：改 `data/stops.json` → `npm run build` → `npm test` → `node scripts/check-content.mjs --strict`。

- 定點的 `status` 有 `placeholder`、`draft`、`approved` 三種；全部是 `approved`、所有文字填完、照片齊全，`--strict` 檢查才會通過。
- `data/stops.json` 會被網頁公開提供並存進手機快取，不要在裡面放備註欄位；`--strict` 會擋下還有內容的 `teacherNote`。
- 改了字型用到的字、換照片或調整距離時，注意事項見各檔案開頭的說明與 README 的「顯示字型」「建置與預快取規則」。

## 建置與預快取規則

- 改動 `index.html`、`manifest.webmanifest`、`css/`、`js/`、`data/`、`images/`、`fonts/` 任何檔案之後，都要執行 `npm run build`。它會重新產生 `precache.json`，並把新的版本號寫進 `sw.js`。
- 版本號是清單內所有檔案路徑與內容的雜湊。內容一變、版本就變，瀏覽器才會偵測到新版 Service Worker。
- `npm run build` 是依資料夾裡實際存在的檔案列清單，不是依 git。`css/`、`js/`、`data/`、`images/`、`fonts/` 裡若混進沒追蹤的雜檔（例如備份檔、`Thumbs.db`），或新放的檔案還沒 `git add`，也會被列入；發布版裡沒有的話，學生手機會因缺檔而裝不起來。`npm test` 有一項檢查會確認 `precache.json` 的每個檔案都已被 git 追蹤（沒有 git 時略過），失敗時以中文說明；新檔名一定要先 `git add`，測試才會通過。
- 所有路徑一律用相對路徑，才能放在 GitHub Pages 的子路徑。
- iPhone 的主畫面圖示很可能和 Safari 各自存一份資料（尚未用真機驗證）：學生加到主畫面後，要在 Wi-Fi 下從圖示打開一次、等到「離線資料已存好」並核對版本號，之後一律用圖示。
- 新版的 Service Worker 不會自動搶先啟用（`sw.js` 不呼叫 skipWaiting），但學生手機上的舊頁面全部關掉後，下次重新開啟也可能換成新版，所以不一定要按「更新」。

## 隱私

網頁不傳送任何資料：位置、答題、個人資料都不離開手機；沒有追蹤碼、沒有帳號。進度只存在手機瀏覽器的 localStorage。

## 地圖規則

網頁內不放任何地圖底圖。只提供一個連結「在 Google 地圖看位置」，開啟手機上的 Google 地圖 App 並帶出該定點的標記。離線地圖由學生自己在 Google 地圖 App 下載（步驟在出發前檢查頁的說明）。

## 返回鍵怎麼運作

`js/app.js` 的 `ctx.go()` 每次切換畫面都會依 `js/trail.js` 的規劃更新瀏覽器歷史紀錄，所以手機返回鍵會退回上一個畫面，而不是把 App 關掉。規則：

- 走過的畫面記成一串（trail）；在出發前檢查按返回鍵才會離開 App。
- 回到已走過的畫面（「繼續尋寶」「回背包」「回出發前檢查」）是「退回那一層」，不是再疊一層。
- 答題與剛領卡的畫面是暫時畫面，離開時取代自己那一層，返回鍵不會退回已答過的題目。
- 全部領完自動跳故事用取代的方式（`ctx.go('story', {}, { replace: true })`），返回鍵不會在尋寶與故事之間繞圈。
- 從答題按返回鍵或「回尋寶」退出後，同一個定點在「定位精度不差、而且離它 `nearHintMeters`（目前 10 公尺）以外」之前不再自動跳答題（`ctx.arrivalSuppressed`）；暫停只對那一個寶物有效，走到另一個寶物旁邊照樣自動跳答題；「GPS 卡住了？直接答題」仍可按。
- 走到 5 公尺內自動跳進來的答題，學生確定走開了（至少 2 次精度不差的定位都在「外面」——距離減掉精度仍大於 `nearHintMeters`——且首末相隔至少 5 秒；手機停止送定位時，5 秒後也會用最後一次定位再判斷一次）會回尋寶，取代答題那一層。從「直接答題」清單選的手動答題不會自動離開，要按「回尋寶」。
- 破關動畫（`finale`）和寶物卡一樣是暫時畫面：最後一個寶物收進背包後自動播放，只在收齊的那一次自動播；之後（包含重新整理）不會再自動播，要看就在故事畫面按「再看一次破關動畫」。從它到終章時取代自己那一層，在終章按返回鍵不會退回破關畫面。手機設定「減少動態效果」時直接顯示最後的靜止畫面，點畫面任何地方也能跳到最後。
- 重新整理後只剩出發前檢查一層；重新整理前留下的舊歷史紀錄還在，所以返回鍵可能要多按幾次才離開 App。

## 版權與授權

© 2026 dylankuo84137

除下面列出的例外，本專案的程式碼、文字（題目、提示、寶物卡、故事與說明文件）、現場照片與美術圖，都採用[創用 CC 姓名標示-非商業性-相同方式分享 4.0 國際](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hant)（CC BY-NC-SA 4.0）授權，全文見 `LICENSE`。

- **姓名標示**：轉載或改作時請註明「大地羅盤，dylankuo84137」，附上授權連結，並說明是否修改過。
- **非商業性**：不得用於商業目的。
- **相同方式分享**：改作後的作品要用相同授權釋出。

例外（不適用上面的授權）：

- **字型**：`fonts/display-subset.woff2` 是 [Chiron GoRound TC](https://github.com/chiron-fonts/chiron-go-round-tc) 的子集，依 SIL Open Font License 1.1 授權，聲明見 `fonts/OFL.txt`。
- **尋寶 4、8、16 的照片**：取自網路，著作權屬原作者。GitHub 公開版不收錄，以佔位圖代替（`images/stop-04.jpg`、`images/stop-08.jpg`、`images/stop-16.jpg`、`docs/mockups/game-ui/img/stop-04.jpg`）。想用公開版辦活動，請換成自己拍的照片。

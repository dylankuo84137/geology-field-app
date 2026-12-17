// 說明頁：離線地圖下載步驟、加到主畫面（iPhone／Android）。

const SECTIONS = [
  {
    title: '出發前先下載 Google 地圖離線地圖',
    intro: '山邊和海邊的訊號常常不穩，先把地圖存在手機裡，需要時才找得到路。請在有網路時（建議用 Wi-Fi）先做好。',
    steps: [
      '打開手機上的 Google 地圖 App，並登入 Google 帳號。',
      '點右上角的大頭貼，選「離線地圖」。',
      '點「選取自己的地圖」。',
      '用手指把方框移到北海岸到龍洞一帶，把這次要走的路線都框進去。',
      '點「下載」，等它顯示下載完成。',
      '可以先把手機切到飛航模式，再打開 Google 地圖確認看得到這一帶的地圖。',
    ],
  },
  {
    title: '怎麼加到主畫面',
    subsections: [
      {
        title: 'iPhone',
        steps: [
          '請用 Safari 打開這個頁面（不是 LINE 裡面的瀏覽器），先等到畫面出現「離線資料已存好」。',
          '點畫面下方的「分享」按鈕（方框加向上箭頭）。',
          '往下滑，點「加入主畫面」。',
          '點右上角的「加入」。',
          '加入之後，在有 Wi-Fi 的地方，從主畫面上的圖示打開一次，等到這裡也出現「離線資料已存好」，再看版本號是不是和老師的一樣。',
          '從這一刻起，一律用主畫面上的圖示打開，不要再用 Safari。iPhone 很可能把 Safari 和主畫面圖示的資料分開存，所以兩邊的進度不會互相帶過去；如果第一次打開圖示是在沒有網路的車上，很可能會是一片空白。',
        ],
      },
      {
        title: 'Android',
        steps: [
          '請用 Chrome 打開這個頁面（不是 LINE 裡面的瀏覽器）。',
          '點右上角的三個點選單。',
          '點「加到主畫面」或「安裝應用程式」。',
          '點「新增」或「安裝」。之後從主畫面上的圖示打開就可以了；第一次打開圖示時也請在有 Wi-Fi 的地方，確認看得到「離線資料已存好」。',
        ],
      },
    ],
  },
];

const el = (tag, attrs = {}, text) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};

const steps = (items) => {
  const ol = el('ol');
  for (const s of items) ol.append(el('li', {}, s));
  return ol;
};

export function mount(root, ctx) {
  const screen = el('main', { class: 'screen help' });
  const back = el('button', { type: 'button', class: 'btn secondary', 'data-role': 'back' }, '回出發前檢查');
  back.addEventListener('click', () => ctx.go('preflight'));
  screen.append(back, el('h1', {}, '使用說明'));

  for (const section of SECTIONS) {
    const panel = el('section', { class: 'panel' });
    panel.append(el('h2', {}, section.title));
    if (section.intro) panel.append(el('p', {}, section.intro));
    if (section.steps) panel.append(steps(section.steps));
    for (const sub of section.subsections || []) {
      panel.append(el('h3', {}, sub.title), steps(sub.steps));
    }
    screen.append(panel);
  }

  screen.append(back.cloneNode(true));
  screen.lastChild.addEventListener('click', () => ctx.go('preflight'));
  root.append(screen);
}

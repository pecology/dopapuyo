# index.html

ブラウザが最初に開くページ。画面の部品（盤面の canvas、上部の表示、メニューなどの各画面）をすべてここに並べておき、表示・非表示は `main.ts` が切り替える。
各部品に付けた `id` は `main.ts` の `$('id名')` で、`class` は `style.css` の見た目指定で使われる。

**L1–2**

```html
  1 | <!doctype html>
  2 | <html lang="ja">
```

- L1: 「HTML5 の文書です」という宣言。
- L2: ページ全体の始まり。`lang="ja"` で日本語のページだと伝える（読み上げや文字の表示に使われる）。

## head（ページの設定）

**L3–10**

```html
  3 |   <head>
  4 |     <meta charset="UTF-8" />
  5 |     <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no" />
  6 |     <title>どぱぷよ</title>
  7 |     <meta name="description" content="上級者向け連鎖スコアアタック（非公式ファンメイド作品）" />
  8 |     <meta name="theme-color" content="#0e0d1a" />
  9 |     <link rel="icon" href="./icons/icon-192.png" type="image/png" />
 10 |     <link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />
```

- L4: 文字コードを UTF-8 に。
- L5: スマホ向けの表示設定。画面幅に合わせ（`width=device-width`）、拡大縮小しない（`user-scalable=no`、ゲーム中のダブルタップで拡大されるのを防ぐ）。`viewport-fit=cover` はノッチのある iPhone でも画面いっぱいに使う設定。
- L6: タブに出るタイトル。
- L7: 検索結果などに出る説明文。
- L8: スマホのブラウザのアドレスバーの色。背景と同じ暗い色にする。
- L9: タブに出る小さなアイコン。
- L10: iPhone などでホーム画面に追加したときのアイコン。画像は `public/icons/` にあり、ビルドするとそのまま `dist/icons/` にコピーされる。
- アプリ名やアイコンを書いた**マニフェスト**（`manifest.webmanifest`）へのリンクは、ビルド時に vite-plugin-pwa が自動で書き足す。


**L11–17**

```html
 11 |     <link rel="preconnect" href="https://fonts.googleapis.com" />
 12 |     <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
 13 |     <link
 14 |       rel="stylesheet"
 15 |       href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500;600&family=Dela+Gothic+One&family=Zen+Kaku+Gothic+New:wght@400;500;700&display=swap"
 16 |     />
 17 |   </head>
```

Google Fonts からフォントを読み込む。
- L11–12: `preconnect` … フォントのサーバーに先に接続しておき、読み込みを速くする。
- L13–16: 使う3つの書体。Chakra Petch（数字・英字）、Dela Gothic One（ロゴや連鎖表示の太い文字）、Zen Kaku Gothic New（日本語の本文）。`wght@500;600` は使う太さ。`display=swap` は、読み込み中は代わりの書体で表示しておき、届いたら差し替える指定。

## プレイ画面

**L18–24**

```html
 18 |   <body>
 19 |     <div id="app">
 20 |       <main class="stage" id="stage">
 21 |         <canvas id="board" aria-label="ゲーム盤面"></canvas>
 22 |         <button type="button" class="undo-btn" id="undo" hidden>1手戻す<small>+5秒</small></button>
 23 |         <button type="button" class="undo-btn fast-btn" id="fast" aria-label="連鎖を早送り" hidden>▶▶<small>早送り</small></button>
 24 |       </main>
```

- L19: アプリ全体を包む箱。CSS でこの中を格子状（grid）に並べる。
- L20: 盤面のエリア。`main` は「ページの主な内容」を表す要素。
- L21: 盤面を描く canvas。`aria-label` は読み上げソフト用の名前。
- L22: 「1手戻す」ボタン。最初は `hidden`（非表示）で、プレイ中に `main.ts` が表示し、位置も合わせる。`type="button"` は、フォームの送信ボタンとして扱われないようにするための指定。
- L23: 連鎖中だけ出る「早送り」ボタン。

**L25–27**

```html
 25 | 
 26 |       <!-- ボタン方式のタッチ操作（置き方22パターン）。中身は input/pad.ts が作る -->
 27 |       <div class="pad" id="pad" hidden></div>
```

ボタン方式のタッチ操作で使う、置き方22パターンのボタンの置き場所。中身のボタンは `input/pad.ts` が作って入れる。最初は `hidden` で、オプションでボタン方式を選んだときだけ表示する。

**L28–49**

```html
 28 | 
 29 |       <aside class="hud" id="hud">
 30 |         <div class="hud-brand">どぱぷよ</div>
 31 |         <div class="hud-time">
 32 |           <span class="label">TIME</span>
 33 |           <span class="value" id="time">0:00.00</span>
 34 |           <span class="penalty" id="penalty" hidden></span>
 35 |         </div>
 36 |         <div class="hud-score">
 37 |           <span class="label">SCORE</span>
 38 |           <span class="value" id="score">0</span>
 39 |           <span class="target">/ <span id="target">100,000</span></span>
 40 |           <div class="bar"><div class="bar-fill" id="bar"></div></div>
 41 |         </div>
 42 |         <dl class="hud-meta">
 43 |           <div><dt>SEED</dt><dd id="seed">-</dd></div>
 44 |           <div><dt>MAX</dt><dd id="maxchain">0連鎖</dd></div>
 45 |           <div><dt>手数</dt><dd id="moves">0</dd></div>
 46 |         </dl>
 47 |         <div class="hud-keys" id="keyhelp"></div>
 48 |       </aside>
 49 | 
```

上部（PCでは右側）の情報表示。`aside` は「補足的な内容」を表す要素。
- L30: PCのときだけ出るロゴ。
- L31–35: タイム。`penalty` はペナルティ合計の表示で、1手戻すまでは隠しておく。
- L36–41: スコア。`/ 100,000` の目標点と、進み具合のバー（`bar` の中の `bar-fill` の幅を変えて伸ばす）。
- L42–46: シード・最大連鎖・手数。`dl`（説明リスト）は「見出し `dt` と内容 `dd` の組」を並べるための要素。
- L47: PCのときだけ出る操作説明。中身は `main.ts` が書き込む。

## メニュー画面

**L50–60**

```html
 50 |       <!-- メニュー -->
 51 |       <section class="overlay" id="menu">
 52 |         <div class="panel menu">
 53 |           <h1 class="logo">どぱぷよ</h1>
 54 |           <p class="tagline">上級者向け 連鎖スコアアタック</p>
 55 | 
 56 |           <div class="field-group">
 57 |             <div class="group-label">目標点</div>
 58 |             <div class="seg" id="targets" role="radiogroup" aria-label="目標点"></div>
 59 |           </div>
 60 | 
```

画面の上に重ねて表示する画面（オーバーレイ）。`section` はひとまとまりの区画。
- L53: ロゴ。`h1` はページの一番大きな見出し。
- L56–59: 目標点のボタンを入れる場所。ボタン自体は `main.ts` が作る。`role="radiogroup"` は「この中から1つを選ぶ」グループだと読み上げソフトに伝える。

**L61–71**

```html
 61 |           <div class="field-group">
 62 |             <div class="group-label">シード（配ぷよ）</div>
 63 |             <div class="seed-row">
 64 |               <div class="seg" role="radiogroup" aria-label="シードの選び方">
 65 |                 <button type="button" class="seg-btn" id="seed-random" aria-pressed="true">ランダム</button>
 66 |                 <button type="button" class="seg-btn" id="seed-fixed" aria-pressed="false">番号指定</button>
 67 |               </div>
 68 |               <input id="seed-input" type="number" inputmode="numeric" min="1" max="65536" placeholder="1〜65536" disabled />
 69 |             </div>
 70 |           </div>
 71 | 
```

シードの選び方。ランダム／番号指定のボタンと、番号の入力欄。
- `aria-pressed` … ボタンが押された（選ばれた）状態か。CSS がこれを見て見た目を変える。
- L68: 数字の入力欄。`inputmode="numeric"` でスマホでは数字キーボードが出る。最初は `disabled`（入力できない）。

**L72–82**

```html
 72 |           <button type="button" class="btn primary" id="start">スタート <kbd>Enter</kbd></button>
 73 |           <div class="row">
 74 |             <button type="button" class="btn" id="open-ranking">ランキング</button>
 75 |             <button type="button" class="btn" id="open-options">オプション</button>
 76 |           </div>
 77 | 
 78 |           <div class="howto" id="howto"></div>
 79 |           <p class="disclaimer">非公式のファンメイド作品です。株式会社セガとは関係ありません。</p>
 80 |         </div>
 81 |       </section>
 82 | 
```

- L72: スタートボタン。`<kbd>` はキーボードのキーを表す要素。
- L73–76: ランキングとオプションのボタン。
- L78: 遊び方の説明（`main.ts` が書き込む）。
- L79: 非公式であることの表示。

## オプション画面

**L83–139**

```html
 83 |       <!-- オプション -->
 84 |       <section class="overlay" id="options" hidden>
 85 |         <div class="panel">
 86 |           <h2>オプション</h2>
 87 |           <div class="field-group">
 88 |             <div class="group-label">キーボード操作</div>
 89 |             <div class="seg" id="opt-scheme">
 90 |               <button type="button" class="seg-btn" data-value="arrow">矢印キー</button>
 91 |               <button type="button" class="seg-btn" data-value="direct">直接指定</button>
 92 |             </div>
 93 |           </div>
 94 |           <div class="field-group">
 95 |             <div class="group-label">次のペアの列</div>
 96 |             <div class="seg" id="opt-spawn-col">
 97 |               <button type="button" class="seg-btn" data-value="reset">3列目に戻す</button>
 98 |               <button type="button" class="seg-btn" data-value="keep">直前の列を引き継ぐ</button>
 99 |             </div>
100 |           </div>
101 |           <div class="field-group">
102 |             <div class="group-label">次のペアの子ぷよの向き</div>
103 |             <div class="seg" id="opt-spawn-rot">
104 |               <button type="button" class="seg-btn" data-value="reset">上に戻す</button>
105 |               <button type="button" class="seg-btn" data-value="keep">直前の向きを引き継ぐ</button>
106 |             </div>
107 |           </div>
108 |           <div class="field-group">
109 |             <div class="group-label">タッチ操作</div>
110 |             <div class="seg" id="opt-touch">
111 |               <button type="button" class="seg-btn" data-value="single">片手（タップ＋フリック）</button>
112 |               <button type="button" class="seg-btn" data-value="twohand">両手（左で列・右で向き）</button>
113 |               <button type="button" class="seg-btn" data-value="buttons">ボタン（置き方を選ぶ）</button>
114 |               <button type="button" class="seg-btn" data-value="swipe">スワイプ（左右で列・上下で設置・タップで回転）</button>
115 |             </div>
116 |           </div>
117 |           <div class="field-group" id="opt-step-group">
118 |             <label class="group-label" for="opt-step">両手・スワイプで1列動かす距離 <output id="opt-step-out"></output></label>
119 |             <input id="opt-step" type="range" min="12" max="80" step="2" />
120 |           </div>
121 |           <div class="field-group">
122 |             <label class="group-label" for="opt-flick">フリック判定の距離 <output id="opt-flick-out"></output></label>
123 |             <input id="opt-flick" type="range" min="8" max="64" step="2" />
124 |           </div>
125 |           <div class="field-group">
126 |             <label class="group-label" for="opt-speed">連鎖の速さ（連鎖中はタイムが止まります） <output id="opt-speed-out"></output></label>
127 |             <input id="opt-speed" type="range" min="0.5" max="3" step="0.25" />
128 |           </div>
129 |           <div class="field-group">
130 |             <label class="group-label" for="opt-volume">効果音 <output id="opt-volume-out"></output></label>
131 |             <input id="opt-volume" type="range" min="0" max="1" step="0.05" />
132 |           </div>
133 |           <div class="row">
134 |             <button type="button" class="btn danger" id="clear-records">記録をすべて削除</button>
135 |             <button type="button" class="btn primary" id="close-options">閉じる</button>
136 |           </div>
137 |         </div>
138 |       </section>
139 | 
```

最初は `hidden`。
- L89–92, L96–99, L103–106, L110–115: 選択式のボタン（キーボード操作・次のペアの列・次のペアの子ぷよの向き・タッチ操作）。`data-value` 属性に設定値を書いておき、`main.ts` が `dataset.value` で読む。タッチ操作は片手・両手・ボタン・スワイプの4つ。
- L117–120: 両手モードとスワイプ方式で1列動かす距離のスライダー（`id="opt-step-group"` の囲みごと）。その2つの方式のときだけ表示する。
- L122–123: フリック判定の距離のスライダー（`type="range"`）。`label` の `for="opt-flick"` で、文字を押してもスライダーが操作対象になる。`output` は計算結果などを表示する要素で、今の値（`24px` など）を出す。
- L126–127: 連鎖の速さのスライダー。0.5〜3倍を0.25刻み。
- L130–131: 効果音の音量スライダー。0〜1 を 0.05 刻み。
- L133–136: 記録削除と閉じるボタン。

## ランキング画面

**L140–186**

```html
140 |       <!-- ランキング -->
141 |       <section class="overlay" id="ranking" hidden>
142 |         <div class="panel wide">
143 |           <h2>ランキング</h2>
144 |           <div class="seg" id="rank-tabs"></div>
145 |           <div class="seg" id="rank-view">
146 |             <button type="button" class="seg-btn" data-value="list">トップ10</button>
147 |             <button type="button" class="seg-btn" data-value="graph">グラフ</button>
148 |           </div>
149 |           <div class="seg" id="rank-rule" hidden>
150 |             <button type="button" class="seg-btn" data-value="now">今の測り方</button>
151 |             <button type="button" class="seg-btn" data-value="old">以前の記録（連鎖中もタイムが進む）</button>
152 |           </div>
153 |           <p class="note" id="rank-note" hidden>設定定数がデフォルトと違うため、別枠の記録を表示しています。</p>
154 |           <div class="table-wrap" id="rank-list">
155 |             <table class="rank-table">
156 |               <thead>
157 |                 <tr><th>#</th><th>タイム</th><th>シード</th><th>最大連鎖</th><th>手数</th><th>戻し</th><th>日付</th></tr>
158 |               </thead>
159 |               <tbody id="rank-body"></tbody>
160 |             </table>
161 |           </div>
162 |           <div class="graph" id="rank-graph" hidden>
163 |             <div class="seg" id="chart-days">
164 |               <button type="button" class="seg-btn" data-value="30">1か月</button>
165 |               <button type="button" class="seg-btn" data-value="365">1年</button>
166 |               <button type="button" class="seg-btn" data-value="all">全部</button>
167 |             </div>
168 |             <p class="chart-text" id="chart-summary"></p>
169 |             <div id="chart-body">
170 |               <p class="chart-text legend">
171 |                 <span class="key dot"></span>1回ごとのタイム <span class="key line"></span>自己ベスト（下ほど速い）
172 |               </p>
173 |               <canvas id="rank-chart" tabindex="0" role="img" aria-label="タイムの推移のグラフ。左右の矢印キーで1回ずつ選べます"></canvas>
174 |               <p class="chart-text" id="chart-detail" aria-live="polite"></p>
175 |             </div>
176 |           </div>
177 |           <div class="row">
178 |             <button type="button" class="btn" id="export-records">記録を書き出す</button>
179 |             <button type="button" class="btn" id="import-records">記録を読み込む</button>
180 |             <input type="file" id="import-file" accept=".json,application/json" hidden />
181 |           </div>
182 |           <p class="chart-text" id="rank-status" role="status"></p>
183 |           <button type="button" class="btn primary" id="close-ranking">閉じる</button>
184 |         </div>
185 |       </section>
186 | 
```

- L144: 目標点ごとのタブ（`main.ts` が作る）。
- その下に、一覧とグラフの切り替え、今の測り方と以前の記録の切り替え（以前の記録があるときだけ出る）。
- L153: 設定定数を変えているときの注意書き。
- `table-wrap` の中: 記録の表。`thead` が見出し行、`tbody` が中身（`main.ts` が行を作って入れる）。`table-wrap` で包むのは、スマホで表が横にはみ出したときにその部分だけ横スクロールさせるため。
- `rank-graph` … グラフ。期間の切り替え、回数と自己ベスト、凡例、グラフ本体の canvas、選んだ点の記録が入る。
- 記録の書き出しと読み込みのボタン。ファイルを選ぶ `input` は隠しておき、ボタンから開く。

## 結果画面

**L187–209**

```html
187 |       <!-- 結果 -->
188 |       <section class="overlay" id="result" hidden>
189 |         <div class="panel result">
190 |           <p class="result-kind" id="result-kind">CLEAR</p>
191 |           <p class="result-time" id="result-time">0:00.00</p>
192 |           <p class="result-delta" id="result-delta"></p>
193 |           <dl class="result-meta">
194 |             <div><dt>目標点</dt><dd id="result-target"></dd></div>
195 |             <div><dt>スコア</dt><dd id="result-score"></dd></div>
196 |             <div><dt>シード</dt><dd id="result-seed"></dd></div>
197 |             <div><dt>最大連鎖</dt><dd id="result-chain"></dd></div>
198 |             <div><dt>手数</dt><dd id="result-moves"></dd></div>
199 |             <div><dt>戻し</dt><dd id="result-undos"></dd></div>
200 |           </dl>
201 |           <div class="row">
202 |             <button type="button" class="btn primary" id="retry">リトライ <kbd>R</kbd></button>
203 |             <button type="button" class="btn" id="new-seed">新しいシード <kbd>N</kbd></button>
204 |           </div>
205 |           <button type="button" class="btn" id="result-undo" hidden>1手戻して続ける <kbd>Q</kbd></button>
206 |           <button type="button" class="btn ghost" id="to-menu">メニューへ <kbd>Esc</kbd></button>
207 |         </div>
208 |       </section>
209 |     </div>
```

- L190–192: 見出し（CLEAR / NEW RECORD / 窒息）、タイム、ベストとの差。
- L193–200: 詳細の数値。
- L201–206: リトライ、新しいシード、1手戻して続ける（窒息時だけ表示）、メニューへ。
- L209: アプリ全体の箱の終わり。

**L210–212**

```html
210 |     <script type="module" src="./src/main.ts"></script>
211 |   </body>
212 | </html>
```

- L210: プログラムを読み込む。`type="module"` は、`import` / `export` を使った書き方（ESモジュール）のファイルだという指定。開発中は Vite が `main.ts` をその場でブラウザが読める形に変換し、`npm run build` では全部を1つの JavaScript ファイルにまとめて、この行をそのファイルへの参照に書き換える。
- L211–212: ページの終わり。

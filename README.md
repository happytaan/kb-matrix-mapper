# KB Matrix Mapper

[![Build](https://github.com/happytaan/kb-matrix-mapper/actions/workflows/build.yml/badge.svg)](https://github.com/happytaan/kb-matrix-mapper/actions/workflows/build.yml)

QMK が入っていない MCU (Pro Micro / RP2040 など) で作った自作キーボードの配線を調べて、
**VIA 用 JSON・Vial 用 vial.json・QMK のキーボード定義一式**を作るアプリです。

1. MCU に配線を調べるためのファームウェア **KBProbe** を書き込む
2. アプリと PC を USB で接続し、スイッチを 1 つずつ押す → 行ピン・列ピン・ダイオードの向きを自動判定
3. マウスでキー配列を整える (位置・幅・高さ・回転・キーコード)
4. VIA / Vial の JSON と、QMK / Vial ファームウェアのビルドに必要なファイル一式 (ZIP) を書き出す

![画面](docs/screenshot.png)

## ダウンロード

| 種類 | 入手先 |
| --- | --- |
| **デスクトップ版** (Windows / macOS / Linux) | [Releases](https://github.com/happytaan/kb-matrix-mapper/releases/latest) |
| **ブラウザ版** (インストール不要、Chrome / Edge) | https://happytaan.github.io/kb-matrix-mapper/ |
| **KBProbe ファームウェア** (書き込み済みのバイナリ) | [Releases](https://github.com/happytaan/kb-matrix-mapper/releases/latest) の `.hex` / `.uf2` |

デスクトップ版とブラウザ版の機能は同じです。デスクトップ版はブラウザを選ばず、オフラインでも動きます。

| OS | ファイル |
| --- | --- |
| Windows | `…-win-x64-setup.exe` (インストーラー) / `…-win-x64-portable.exe` (インストール不要) |
| macOS | `…-mac-arm64.dmg` (Apple Silicon) / `…-mac-x64.dmg` (Intel) |
| Linux | `…-linux-x86_64.AppImage` / `…-linux-amd64.deb` |

> **初回起動時の警告について:** アプリにはコード署名をしていないため警告が出ます。
> * Windows:「Windows によって PC が保護されました」→「詳細情報」→「実行」
> * macOS: 「開発元を検証できません」と出たら、「システム設定」→「プライバシーとセキュリティ」の下の方にある「このまま開く」。
>   それでも開けない場合はターミナルで `xattr -dr com.apple.quarantine "/Applications/KB Matrix Mapper.app"`
> * Linux (AppImage): ファイルに実行権限を付けてから起動 (`chmod +x KB-Matrix-Mapper-*.AppImage`)

## なぜプローブ用ファームウェアが必要か

ファームウェアが入っていない MCU は、キーが押されたことを PC に伝えられません。
そこで、配線を調べるためだけの小さなファームウェア (KBProbe) を一時的に書き込みます。

KBProbe は全ピンをプルアップ入力にしておき、1 本ずつ LOW にして他のピンを読みます。
「ピン A を LOW にしたらピン B も LOW になった」なら A─B 間のスイッチが押されている、と分かります。
ダイオードがあれば片方向でしか導通しないので、**ダイオードの向き (COL2ROW / ROW2COL) も判定**できます。
どの行・列にどのピンを使ったかを事前に知っている必要はありません。

配線が分かったら、アプリが書き出した QMK / Vial のファームウェアを書き込み直します。

## 1. KBProbe を書き込む

### 書き込み済みのファイルを使う (かんたん)

[Releases](https://github.com/happytaan/kb-matrix-mapper/releases/latest) からボードに合ったファイルをダウンロードします。
デスクトップ版では、メニューの「ファイル」→「KBProbe ファームウェアのフォルダを開く」からも取り出せます。

| ボード | ファイル | 書き込み方 |
| --- | --- | --- |
| Pro Micro (ATmega32U4, 5V/16MHz) | `kbprobe-promicro-atmega32u4.hex` | [QMK Toolbox](https://github.com/qmk/qmk_toolbox) で開き、RST と GND を 2 回素早くショートしてブートローダーに入れて Flash |
| Raspberry Pi Pico | `kbprobe-rp2040-pico.uf2` | BOOTSEL ボタンを押しながら USB 接続し、出てきたドライブにコピー |
| その他の RP2040 ボード (Pro Micro RP2040, KB2040 など) | `kbprobe-rp2040-generic.uf2` | 同上 (BOOT ボタンを押しながら接続) |

### Arduino IDE でビルドする

`firmware/kbprobe/kbprobe.ino` (Releases の `kbprobe-arduino-sketch.zip` にも同梱) を Arduino IDE で開きます。
ピンの一覧を変えたいときや、3.3V/8MHz 版の Pro Micro を使うときはこちらを使ってください。

| ボード | Arduino IDE の設定 |
| --- | --- |
| Pro Micro (ATmega32U4) | ボード: **Arduino Leonardo** (または SparkFun の "Pro Micro") |
| Elite-C など追加ピンがあるもの | 上記に加えて、スケッチ内の `USE_EXTRA_32U4_PINS` を `1` にする |
| RP2040 (Pico / Pro Micro RP2040 / KB2040 など) | ボードマネージャで **Raspberry Pi Pico/RP2040 (Earle Philhower 版)** を追加し、使うボードを選ぶ |

> RP2040 ボードで、基板上の LED などにつながっているピンが誤検出される場合は、
> スケッチの `PINS[]` からそのピンを削除するか、アプリのピン一覧でチェックを外してください。

> KBProbe を書き込んだキーボードにアプリが接続している間は、Arduino IDE や QMK Toolbox から書き込めません。
> 書き込む前にアプリの「切断」を押してください。

## 2. アプリを開く

* **デスクトップ版:** インストールして起動します。
* **ブラウザ版:** **Chrome または Edge (PC 版)** で https://happytaan.github.io/kb-matrix-mapper/ を開きます
  (Web Serial を使うため。Firefox / Safari は非対応)。
* **ソースから:** `app/index.html` を Chrome で開くか、`app` フォルダでローカルサーバーを起動して http://localhost:8000 を開きます。

```bash
cd app && python3 -m http.server 8000
```

「接続」を押して、KBProbe を書き込んだキーボードを選びます。
一度選んだキーボードは、次回から USB を挿すだけで自動接続されます。

実機がなくても **「デモで試す」** で、4×12 の仮想キーボードを使って全機能を試せます。

## 3. 使い方

### スイッチを押して配列を作る (いちばん簡単な方法)

1. 「接続」→ キーボードのシリアルポートを選ぶ (一度許可すれば、次回からは USB を挿すだけで自動接続)
2. 左上から順にスイッチを押していく。押した順にキーが横に並びます
3. 1 行押し終えたら `Enter` (または「次の行へ」) で次の行へ。空いている場所をクリックすると、そこに次のキーが置かれます
4. キーをドラッグして位置を調整。ツールバーで幅 (1〜6.25u)・縦 2u・回転を設定
5. 「キーコード入力モード」を押し、キーを選んで PC のキーボードで同じキーを押すと、キーコードが順に設定されます

### 既存の配列 (KLE) を読み込んでから割り当てる方法

1. [Keyboard Layout Editor](http://www.keyboard-layout-editor.com/) の Raw data や JSON、または VIA の JSON を「KLE 読込」で読み込む
   (刻印からキーコードも自動推測されます)
2. 左上のキーが選ばれた状態になるので、実物の対応するスイッチを押す → 割り当てられて次のキーに進む
3. これを全キーくり返す

### 操作一覧

| 操作 | 内容 |
| --- | --- |
| クリック / Shift+クリック / 空白をドラッグ | 選択 / 追加選択 / 範囲選択 |
| ドラッグ | 移動 (0.25u 単位。Alt を押しながらで 0.05u 単位) |
| 矢印キー | 移動 (Shift: 1u、Alt: 0.05u) |
| Delete | 削除 |
| Ctrl+Z / Ctrl+Y | 元に戻す / やり直し |
| Ctrl+D | 複製 |
| Ctrl+A | すべて選択 |
| Enter | 次のキーの追加位置を次の行の左端へ |
| Ctrl+S | プロジェクトを保存 |

作業内容はブラウザに自動保存されます。「保存」でファイル (`.kbmm.json`) にも保存できます。

## 4. マトリクスの自動判定

* ピンを「行側」と「列側」の 2 グループに分けます (二部グラフの塗り分け)
* ダイオードで電流が流れる向きから **COL2ROW / ROW2COL** を判定します
* どちらのグループを「行」とするかは、キーの位置 (行は横一列、列は縦一列に並ぶはず) から判断します。
  逆になっていたら「行と列を入れ替える」にチェックしてください
* 行は上から、列は左から番号を振ります
* 以下も検出して警告します
  * ダイオードなし (ゴーストの可能性)
  * **逆向きに付いたダイオード** (該当キーを赤枠で表示)
  * GND 直結 (direct pin) のキーボード

## 5. 書き出し

| ボタン | 内容 |
| --- | --- |
| VIA 用 JSON | usevia.app の Design タブで読み込む定義ファイル |
| Vial 用 vial.json | vial-qmk の `keymaps/vial/` に置くファイル |
| QMK keyboard.json | ピン・ダイオード方向・配列を含む QMK の定義ファイル |
| keymap.c | キーマップ |
| KLE JSON | Keyboard Layout Editor で開ける配列データ |
| **QMK / Vial 一式 (ZIP)** | 上記すべて + `keymaps/default`, `keymaps/via`, `keymaps/vial` (rules.mk, config.h) + readme |

**VIA / Vial を使うには、JSON と一致する QMK / Vial ファームウェアを書き込む必要があります** (JSON だけでは動きません)。
ZIP を展開したフォルダを `qmk_firmware/keyboards/` (Vial の場合は `vial-qmk/keyboards/`) に置いてビルドしてください。

```bash
qmk compile -kb my_keyboard -km via
```

```bash
qmk compile -kb my_keyboard -km vial
```

書き込み後、VIA は usevia.app の Settings で「Show Design tab」を有効にして `via.json` を読み込みます。
Vial は JSON がファームウェアに内蔵されるので、Vial アプリを起動するだけで認識されます。

Vendor ID / Product ID は VIA の JSON とファームウェアで一致している必要があります (アプリが両方に同じ値を書き込みます)。

## 対応していないもの

* 分割キーボード (左右に MCU が 1 つずつ) — 片側ずつ別のプロジェクトとして調べることはできます
* デュプレックスマトリクスなど、行×列ではない配線
* ISO Enter のような変形キー、レイアウトオプション (VIA の切替レイアウト)
* ロータリーエンコーダー、LED、OLED などの設定 (書き出したファイルに手で追記してください)

## 開発

```
kb-matrix-mapper/
├── app/                  画面 (ブラウザ版・デスクトップ版共通。ビルド不要)
├── electron/             デスクトップ版 (Electron) のメインプロセス
├── firmware/kbprobe/     プローブ用ファームウェア (Arduino スケッチ)
├── tests/run-tests.js    ロジックのテスト
└── .github/workflows/    ビルド・リリース・GitHub Pages の自動化
```

Node.js 22 以降が必要です。

```bash
npm install
```

```bash
npm start
```

```bash
npm test
```

```bash
npm run dist
```

`npm run dist` で、今使っている OS 向けのインストーラーが `dist/` にできます。

### リリース

GitHub の **Actions → Build → Run workflow** で、リリースするバージョン (例: `0.2.0`) を入力して実行すると、
Windows / macOS / Linux 版と KBProbe の `.hex` / `.uf2` をビルドして Releases に公開します。
`v` で始まるタグを push しても同じです。`main` に push すると、ブラウザ版が GitHub Pages に公開されます。

GitHub Pages を使うには、リポジトリを公開 (Public) にしたうえで、Settings → Pages → Build and deployment の
Source を **GitHub Actions** にしてください (非公開リポジトリの間は Pages の公開処理はスキップされます)。


## ライセンス

[MIT](LICENSE)。書き出される `keymap.c` などのファイルは QMK に合わせて GPL-2.0-or-later としています。

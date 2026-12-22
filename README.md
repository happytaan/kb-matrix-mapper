# KB Matrix Mapper

[![Build](https://github.com/happytaan/kb-matrix-mapper/actions/workflows/build.yml/badge.svg)](https://github.com/happytaan/kb-matrix-mapper/actions/workflows/build.yml)

QMK が入っていない MCU (Pro Micro / RP2040 など) で作った自作キーボードの配線を調べて、
**VIA 用 JSON・Vial 用 vial.json・QMK のキーボード定義一式**を作るアプリです。

画面の上に並んだ 6 つの手順に沿って進めるだけで完成します。
説明は ⓘ にカーソルを合わせる (タッチ操作ならタップする) と表示されます。

1. **準備** — 配線を調べるためのファームウェア **KBProbe** を、アプリからマイコンに書き込む
2. **接続** — キーボードを USB で PC につなぐ (一度つなげば次からは自動接続)
3. **スイッチを押す** — 1 つずつ押すと、行ピン・列ピン・ダイオードの向きを自動判定
4. **配列を整える** — マウスでキーの位置・幅・高さ・回転を合わせる
5. **キーコード** — PC のキーボードで押したキーがそのまま設定される。種類別の一覧からも選べる
6. **完成** — VIA / Vial の JSON と QMK 一式を書き出し、QMK ファームウェアをビルドしてそのまま書き込む

![画面](docs/screenshot.png)

VIA 用の JSON しかないキーボードを Vial にするときは、専用の「**VIA → Vial 変換**」画面を使います
(KBProbe なしで、いま QMK が入っているキーボードをそのまま接続できます → [使い方](#via-の-json-から-vial-にして書き込む-via--vial-変換))。

![VIA → Vial 変換](docs/convert.png)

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

### アプリから書き込む (おすすめ)

STEP 1「準備」でマイコンの種類を選び、**「KBProbe を書き込む」** を押します。KBProbe はアプリに同梱されています。

| マイコン | 書き込み方 |
| --- | --- |
| Pro Micro (ATmega32U4 / Caterina) | デスクトップ版: 案内が出たらリセットを素早く 2 回押す (ボタンがなければ RST と GND を 2 回ショート)。ブートローダーを見つけると自動で書き込みます。<br>ブラウザ版: 「書き込み開始」でポートの一覧を開いてからリセットを 2 回押し、一覧に現れたポートをすぐに選ぶ |
| RP2040 (Pico / Pro Micro RP2040 / KB2040 など) | BOOT (BOOTSEL) を押しながら USB を挿す。デスクトップ版は「RPI-RP2」ドライブに自動で書き込みます (ブラウザ版はドライブを選ぶか、ダウンロードしてコピー) |
| Elite-C など (Atmel DFU) | アプリからは書き込めないため、[QMK Toolbox](https://github.com/qmk/qmk_toolbox) を使います |

KBProbe が入っているキーボードは、2 回目以降はリセットを押さなくても自動で書き込みモードに切り替わります。

#### Pro Micro に書き込めないとき

Pro Micro の書き込みモード (Caterina ブートローダー) は **起動から約 8 秒** で終わり、元のファームウェアに戻ります。

* ブラウザ版は「書き込み開始」を押すと、ポートの一覧が開くのと同時に書き込みモードに切り替わります。一覧に現れたポートをすぐに選んでください。間に合わなかったら、もう一度「書き込み開始」を押します。
* 一覧にポートが出ない互換ボードは、2 回目以降に表示される「すべてのポートから選ぶ」を使います。
* Windows で初めて書き込むときは、ドライバーの準備に時間がかかって間に合わないことがあります。そのままリセットをもう一度素早く 2 回押してください。
* Arduino IDE のシリアルモニタ、QMK Toolbox など、ポートを使う他のアプリは閉じてください。
* 充電専用の USB ケーブルでは書き込めません。
* それでも書き込めないときは、エラー画面の「ログをコピー」で詳しいログをコピーし、[Issues](https://github.com/happytaan/kb-matrix-mapper/issues) に貼り付けてください。

### ファイルを使って書き込む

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

STEP 2 の「接続」を押して、KBProbe を書き込んだキーボードを選びます。
一度選んだキーボードは、次回から USB を挿すだけで自動接続されます。

実機がなくても **「デモで試す」** で、4×12 の仮想キーボードを使って全部の手順を試せます。

## 3. 使い方

左のパネルに、いまの手順でやることが表示されます。上の手順バーをクリックすると、どの手順にも移動できます。

### スイッチを押して配列を作る (いちばん簡単な方法)

1. **STEP 3:** 左上から順にスイッチを押していく。押した順にキーが横に並びます
2. 1 行押し終えたら `Enter` (または「次の行へ」) で次の行へ。空いている場所をクリックすると、そこに次のキーが置かれます
3. **STEP 4:** キーをドラッグして位置を調整。下のツールバーで幅 (1〜7u)・縦 2u・回転を設定
4. **STEP 5:** 「PC のキーボードで入力する」がオンになるので、キーを選んで PC のキーボードで同じキーを押すと、キーコードが順に設定されます。
   PC のキーボードで押せないキー (音量・マウス・レイヤー・QK_BOOT・日本語配列など) は、左の「キーコード一覧」で種類を選んでクリックします。
   右のパネルの「キーコード」を押すと、種類別の一覧と検索 (例: 「音量」「enter」) が開きます。一覧にないものは `LCTL(KC_C)` のように直接入力できます
5. **STEP 6:** キーボード名などを入れて書き出す / 書き込む

### 既存の配列 (KLE) を読み込んでから割り当てる方法

1. [Keyboard Layout Editor](http://www.keyboard-layout-editor.com/) の Raw data や JSON、または VIA の JSON を「ファイル」→「配列を読み込む」で読み込む
   (刻印からキーコードも自動推測されます)
2. 左上のキーが選ばれた状態になるので、実物の対応するスイッチを押す → 割り当てられて次のキーに進む
3. これを全キーくり返す

### VIA の JSON から Vial にして書き込む (VIA → Vial 変換)

VIA 用の JSON (`via.json` など) しかないキーボードを、Vial で使えるようにする専用の画面です。
上の切り替えで「**VIA → Vial 変換**」を選びます (STEP 1 の「VIA の JSON から Vial にする」、「ファイル」→「VIA の JSON から Vial を作る…」でも開きます)。
この画面にはスイッチを押してピンを調べる機能はなく、変換と書き込みだけを行います。

1. **VIA の JSON** — キーの配置・行と列の番号・キーボード名・VID / PID は JSON のまま使います
2. **キーボードを接続 (任意)**
   * **QMK のキーボード**: いま QMK (VIA / Vial 対応) が入っているキーボードを、KBProbe なしでそのまま USB で接続できます。
     キーボード名・USB ID・ファームウェアの種類を確かめ、**今のキーマップ (全レイヤー)** を読み込んで Vial に引き継ぎます。
     QK_BOOT キーがどこにあるかも表示します (書き込みモードに入るのに使えます)
   * **KBProbe のボード**: 書き込むときに自動でリセットできます
3. **ピン (配線)** — 次のどれかから決めます
   * **前に作ったとき**: このアプリで作ったキーボード (同じ VID / PID) の配線
   * **QMK の定義**: 次の場所から、USB ID (VID / PID) が同じキーボードを自動で探します
     * **内蔵の一覧**: QMK にある、このアプリで変換できるキーボード約 1,800 種類の配線 (ブラウザ版でも使えます)
     * デスクトップ版は、この PC の `qmk_firmware` / `vial-qmk` (このアプリで前にビルドしたものも)

     USB ID で見つからなければ、**名前で探す**欄にキーボードの名前や QMK のフォルダ名 (例: `reviung41`) を入れて探せます。
     `keyboard.json` / `info.json` (古いものは `config.h` + `rules.mk`) を読み込むこともできます。`keymap.c` / `keymap.json` も一緒に選ぶとキーマップも使えます
   * **手で入力**: マイコン、行のピン・列のピン (例: `D3, D2, D1, D0`)、ダイオードの向き
   * ピンが分からないときは「ピンが分からないときは KBProbe で調べる」で、「キーボードを作る」の画面に移って調べられます。
     読み込んだキーマップ (接続したキーボードから読んだものなど) は引き継ぎます
4. **キーマップ** — 接続したキーボード / QMK の定義 / 前に作ったとき / 空 から選びます (書き込んだあとは Vial アプリで変えられます)
5. **Vial に変換して書き込む** — デスクトップ版はビルドから書き込みまで自動。ブラウザ版は Vial 用ファイル一式 (ZIP) と vial.json を書き出し、ビルドしたファイルを書き込めます

* 書き込みモードへの切り替えは、リセットボタン (Pro Micro は素早く 2 回、RP2040 は BOOT を押しながら挿し直す) か QK_BOOT キーで行います。
  QMK のキーボードをアプリから書き込みモードにすることはできません (QMK の VIA は対応しておらず、Vial はロック解除が必要なため)
* QMK のキーボードの接続は Chrome / Edge (WebHID) かデスクトップ版で使えます
* **キーボードの USB ID が VIA の JSON と違うとき** (別のリビジョンや、別の人が作ったファームウェアが入っているとき) も変換できます。
  ピンは、キーボードと JSON の両方の USB ID で探します。今のキーマップは「キーマップを読む」で読み込めます (キーボードの行と列の数が JSON と同じとき)。
  Vial は配列をファームウェアに入れるので、USB ID が違っても使えます (書き込むファームウェアは JSON の USB ID になります)
* 対応しているのは Pro Micro / Elite-C (ATmega32U4) と RP2040 の、行×列のマトリクスのキーボードです (分割キーボード、STM32 などは非対応)
* 選択式のレイアウト (VIA の切替レイアウト) は最初の選択肢だけ、エンコーダーと飾りのキーは使いません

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
| ダブルクリック | そのキーのキーコードを選ぶ |
| Ctrl / ⌘ + ホイール、下のツールバーの − / + | 拡大・縮小 (倍率の表示を押すと、キーボード全体が収まる大きさに戻る) |
| Ctrl+S | プロジェクトを保存 |

配列の画面は、キーの数や並びに合わせて自動で拡大・縮小し、キーボードが中央に来るように表示します。

右のパネルは 2 つのタブに分かれています。

| タブ | 上 | 下 |
| --- | --- | --- |
| キー・マトリクス | 選んだキーのキーコード・位置・配線 | 行ピン・列ピン・ダイオードの向きとマトリクスの表 |
| ピン・ログ | 使うピンの一覧 (使わないピンを外せます) | マイコンとの通信ログ |

### 保存と、開いたとき・閉じるとき

* アプリは**開くたびに STEP 1 (準備) から**、新しい作業として始まります
* 前回の作業内容は自動で取っておかれ、STEP 1 の「**前回の作業の続きから**」または「ファイル」→「**前回の作業を開く**」で戻せます
* 「ファイル」→「プロジェクトを保存」(`Ctrl+S`) でファイル (`.kbmm.json`) に保存します。保存していない変更があると、「ファイル」ボタンに印が付きます
* 保存していない変更があるまま閉じようとすると、警告が出ます。デスクトップ版では「保存する / 保存せずに閉じる / キャンセル」から選べます

## 4. マトリクスの自動判定

* ピンを「行側」と「列側」の 2 グループに分けます (二部グラフの塗り分け)
* ダイオードで電流が流れる向きから **COL2ROW / ROW2COL** を判定します
* **ピンの数が少ない方のグループを「行」** にします (同じ数のときは、ダイオードの向きと最初に反応したピンから判断)。
  逆になっていたら右のパネルのマトリクスで「行と列を入れ替える」をオンにしてください
* 行・列の番号は、**ピンが最初に反応した順** に 0, 1, 2… と付けます。キーを画面上で動かしても番号は変わりません。
  右のパネルのマトリクスで「キーの位置順」「マイコンのピンの並び順」「手動で並べる」に変えられます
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

### デスクトップ版: ビルドから書き込みまで自動

[QMK CLI](https://docs.qmk.fm/newbs_getting_started) が入っていれば、STEP 6 の **「ビルドして書き込む」** で
ファームウェアのビルドからキーボードへの書き込みまで行います (キーマップは VIA / Vial / 標準から選択)。

* Windows: [QMK MSYS](https://msys.qmk.fm) をインストールして `qmk setup`
* macOS: `brew install qmk/qmk/qmk` → `qmk setup`
* Linux: `python3 -m pip install --user qmk` → `qmk setup`
生成したキーボードは `qmk_firmware/keyboards/kbmm/<キーボード名>/` に置かれます。

#### Vial で書き込む (Pro Micro でも使えます)

キーマップで **Vial** を選ぶだけです。Vial のビルドには Vial 用の QMK ([vial-qmk](https://github.com/vial-kb/vial-qmk)) が必要なので、

* qmk_firmware の隣かホームフォルダに `vial-qmk` があれば、それを使います (`qmk setup` で vial-qmk を設定済みなら、そのまま使います)
* 無ければ、初回のビルドのときに `ホームフォルダ/vial-qmk` へ自動でダウンロードします (履歴を省くので、ディスクの使用は Pro Micro 用で約 300 MB、RP2040 用で約 750 MB。数分かかります)
* 部品 (サブモジュール) は、マイコンに必要なものだけを取得します (Pro Micro なら `lib/lufa` と `lib/printf`)

`qmk config user.qmk_home` は変えないので、VIA / 標準のビルドはこれまでどおり qmk_firmware で行います。
Pro Micro (ATmega32U4) は容量が小さいため、Vial のキーマップではタップダンス・コンボ・キーオーバーライド・QMK Settings を無効にしてあります
(Vial アプリでのキー変更・レイヤー・マクロは使えます)。

qmk_firmware に足りない部品 (`lib/lufa` などのサブモジュール) があるときは、ビルドの前に自動でダウンロードします (初回だけ数分かかります)。
まず `qmk git-submodule` を実行し、それでもフォルダが空のままなら (部品の中身だけが消えていると、git は「取得済み」と判断して何もしません)、
部品のファイルを取り出し直し (`git submodule update --init --force`)、最後の手段としてその部品のダウンロード済みのデータ (`.git/modules/lib/<部品>`) を消して取り直します。

#### ビルドに失敗するとき

* エラー画面に QMK が出したエラーの行が表示されます。「ログをコピー」で全体をコピーできます。
* `lib/lufa/LUFA/makefile: No such file or directory` のように `lib/...` が見つからないときや、部品のダウンロードに失敗したときは、
  ターミナル (Windows は QMK MSYS) で次を実行してから、もう一度ビルドしてください (Vial なら vial-qmk のフォルダで)。

  ```bash
  cd "$(qmk env QMK_HOME)"
  ```

  ```bash
  git submodule update --init --force --recursive
  ```

  `fatal:` で始まるエラーが出る場合は、インターネットの接続 (会社のネットワークのプロキシなど) を確認してください。
* qmk_firmware を ZIP でダウンロードした場合は部品を取得できないため、`qmk setup` で取得し直してください。

### 自分でビルドする

ZIP を展開したフォルダを `qmk_firmware/keyboards/` (Vial の場合は `vial-qmk/keyboards/`) に置いてビルドしてください。
できた `.hex` / `.uf2` は、STEP 6 の「ファイル (.hex / .uf2) を選んで書き込む」でキーボードに書き込めます。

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

### 内蔵の QMK キーボード一覧

`app/js/qmkboards.js` は、[QMK Firmware](https://github.com/qmk/qmk_firmware) と [vial-qmk](https://github.com/vial-kb/vial-qmk) の
`keyboards` から作った、このアプリで変換できるキーボードの配線 (USB ID・マイコン・行と列のピン・ダイオードの向き) の一覧です。
QMK を更新したときは、次のコマンドで作り直します。

```bash
node tools/gen-qmkboards.js ~/qmk_firmware ~/vial-qmk > app/js/qmkboards.js
```

### リリース

GitHub の **Actions → Build → Run workflow** で、リリースするバージョン (例: `0.2.0`) を入力して実行すると、
Windows / macOS / Linux 版と KBProbe の `.hex` / `.uf2` をビルドして Releases に公開します。
`v` で始まるタグを push しても同じです。`main` に push すると、ブラウザ版が GitHub Pages に公開されます。

GitHub Pages を使うには、リポジトリを公開 (Public) にしたうえで、Settings → Pages → Build and deployment の
Source を **GitHub Actions** にしてください (非公開リポジトリの間は Pages の公開処理はスキップされます)。


## ライセンス

[MIT](LICENSE)。書き出される `keymap.c` などのファイルは QMK に合わせて GPL-2.0-or-later としています。
内蔵の QMK キーボード一覧 (`app/js/qmkboards.js`) は、QMK Firmware / vial-qmk (GPL-2.0-or-later) のキーボード定義から作ったデータです。

## ダウンロード

| OS | ファイル |
| --- | --- |
| Windows | `…-win-x64-setup.exe` (インストーラー) / `…-win-x64-portable.exe` (インストール不要) |
| macOS (Apple Silicon) | `…-mac-arm64.dmg` |
| macOS (Intel) | `…-mac-x64.dmg` |
| Linux | `…-linux-x86_64.AppImage` / `…-linux-amd64.deb` |

### KBProbe ファームウェア (キーボードの MCU に最初に書き込む)

アプリの **STEP 1「準備」→「KBProbe を書き込む」** から書き込めます (アプリに同梱済み)。手動で書き込む場合は次のファイルを使います。

| ボード | ファイル | 書き込み方 |
| --- | --- | --- |
| Pro Micro (ATmega32U4, 5V/16MHz) | `kbprobe-promicro-atmega32u4.hex` | [QMK Toolbox](https://github.com/qmk/qmk_toolbox) で書き込み (リセットを 2 回押してブートローダーに入れる) |
| Raspberry Pi Pico | `kbprobe-rp2040-pico.uf2` | BOOTSEL を押しながら接続し、出てきたドライブにコピー |
| その他の RP2040 ボード | `kbprobe-rp2040-generic.uf2` | 同上 |
| 自分でビルドする場合 | `kbprobe-arduino-sketch.zip` | Arduino IDE で開いて書き込み |

> アプリは署名されていないため、初回起動時に警告が出ます。
> Windows:「詳細情報」→「実行」。macOS: 開けない場合は「システム設定」→「プライバシーとセキュリティ」→「このまま開く」。

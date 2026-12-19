/*
 * KBProbe - 自作キーボードの配線（ピン配列）を調べるためのプローブ用ファームウェア
 *
 * 対応ボード:
 *   - Pro Micro / Arduino Leonardo 互換 (ATmega32U4)
 *     Arduino IDE のボード設定: "Arduino Leonardo" または "SparkFun Pro Micro"
 *   - RP2040 ボード (Raspberry Pi Pico, Pro Micro RP2040, KB2040 など)
 *     Arduino IDE のボード設定: Earle Philhower 版 "Raspberry Pi Pico/RP2040" コア
 *
 * 動作:
 *   全ピンを INPUT_PULLUP にしておき、1 本ずつ LOW に駆動して他のピンを読む。
 *   ピン A を LOW にしたときにピン B が LOW になれば、A-B 間のスイッチが押されている。
 *   ダイオードがあれば片方向だけ、なければ両方向で検出される。
 *   どのピンも駆動していないのに LOW になるピンは「GND 直結のスイッチ」(direct pin)。
 *
 * シリアル出力 (115200bps, 1 行 1 メッセージ):
 *   HELLO KBPROBE 1 <MCU>      起動時 / '?' 受信時
 *   PIN <idx> <QMKピン名> <シルク表記>
 *   IGNORED <idx>              起動時から LOW のままのピン (除外)
 *   READY
 *   D <駆動ピンidx|G> <読取ピンidx>   スイッチが押された
 *   U <駆動ピンidx|G> <読取ピンidx>   スイッチが離された
 *
 * スイッチの判定が終わったら、このファームウェアは不要です。
 * アプリで生成した QMK / Vial のファームウェアを書き込んでください。
 */

#include <Arduino.h>

struct ProbePin {
  uint8_t pin;        // Arduino のピン番号
  const char *qmk;    // QMK でのピン名
  const char *label;  // 基板のシルク表記
};

#if defined(ARDUINO_ARCH_RP2040)
  #define MCU_NAME "RP2040"
  #define GP(n) { n, "GP" #n, "GP" #n }
  // 使わないピンや基板上で別用途に使われているピンは行ごと削除してください。
  static const ProbePin PINS[] = {
    GP(0),  GP(1),  GP(2),  GP(3),  GP(4),  GP(5),  GP(6),  GP(7),
    GP(8),  GP(9),  GP(10), GP(11), GP(12), GP(13), GP(14), GP(15),
    GP(16), GP(17), GP(18), GP(19), GP(20), GP(21), GP(22),
  #if !defined(ARDUINO_RASPBERRY_PI_PICO) && !defined(ARDUINO_RASPBERRY_PI_PICO_W)
    // Raspberry Pi Pico では GP23(電源制御) GP24(VBUS検出) GP25(LED) GP29(VSYS検出) は内部で使用
    GP(23), GP(24), GP(25),
  #endif
    GP(26), GP(27), GP(28),
  #if !defined(ARDUINO_RASPBERRY_PI_PICO) && !defined(ARDUINO_RASPBERRY_PI_PICO_W)
    GP(29),
  #endif
  };
#elif defined(__AVR_ATmega32U4__)
  #define MCU_NAME "ATMEGA32U4"
  // Pro Micro の外に出ているピン (Arduino Leonardo のピン番号)
  static const ProbePin PINS[] = {
    { 1, "D3", "TX"},  { 0, "D2", "RX"},  { 2, "D1", "2"},   { 3, "D0", "3"},
    { 4, "D4", "4"},   { 5, "C6", "5"},   { 6, "D7", "6"},   { 7, "E6", "7"},
    { 8, "B4", "8"},   { 9, "B5", "9"},   {10, "B6", "10"},  {16, "B2", "16"},
    {14, "B3", "14"},  {15, "B1", "15"},  {18, "F7", "A0"},  {19, "F6", "A1"},
    {20, "F5", "A2"},  {21, "F4", "A3"},
  // Elite-C など、追加ピンが出ている互換ボードの場合は 1 にする
  #define USE_EXTRA_32U4_PINS 0
  #if USE_EXTRA_32U4_PINS
    {11, "B7", "B7"},  {30, "D5", "D5"},  {13, "C7", "C7"},  {22, "F1", "F1"},
    {23, "F0", "F0"},
  #endif
  };
#else
  #error "このボードには対応していません (ATmega32U4 または RP2040 を選択してください)"
#endif

static const uint8_t N = sizeof(PINS) / sizeof(PINS[0]);
static_assert(sizeof(PINS) / sizeof(PINS[0]) <= 32, "ピンは 32 本まで");

static const uint8_t SETTLE_US = 30;   // 駆動・解放後に信号が落ち着くまでの待ち時間
static const uint8_t DEBOUNCE  = 5;    // 同じ結果が何回続いたら確定するか

// 添字 0..N-1: そのピンを LOW に駆動したときに LOW になった他ピンのビットマスク
// 添字 N     : どのピンも駆動していないときに LOW のピン (GND 直結スイッチ)
static uint32_t stableState[N + 1];
static uint32_t lastRaw[N + 1];
static uint8_t  stableCount[N + 1];
static uint32_t ignoreMask = 0;

static void allInputs() {
  for (uint8_t i = 0; i < N; i++) pinMode(PINS[i].pin, INPUT_PULLUP);
}

static uint32_t readLowMask(int8_t driven) {
  uint32_t m = 0;
  for (uint8_t i = 0; i < N; i++) {
    if (i == driven) continue;
    if (digitalRead(PINS[i].pin) == LOW) m |= (1UL << i);
  }
  return m & ~ignoreMask;
}

static void scanRaw(uint32_t *raw) {
  raw[N] = readLowMask(-1);
  const uint32_t directLow = raw[N];
  for (uint8_t d = 0; d < N; d++) {
    if (ignoreMask & (1UL << d)) { raw[d] = 0; continue; }
    pinMode(PINS[d].pin, OUTPUT);
    digitalWrite(PINS[d].pin, LOW);
    delayMicroseconds(SETTLE_US);
    raw[d] = readLowMask(d) & ~directLow;
    pinMode(PINS[d].pin, INPUT_PULLUP);
    delayMicroseconds(SETTLE_US);
  }
}

static void report(char type, uint8_t driven, uint8_t input) {
  Serial.print(type);
  Serial.print(' ');
  if (driven == N) Serial.print('G'); else Serial.print(driven);
  Serial.print(' ');
  Serial.println(input);
}

static void printInfo() {
  Serial.println(F("HELLO KBPROBE 1 " MCU_NAME));
  for (uint8_t i = 0; i < N; i++) {
    Serial.print(F("PIN "));
    Serial.print(i);
    Serial.print(' ');
    Serial.print(PINS[i].qmk);
    Serial.print(' ');
    Serial.println(PINS[i].label);
  }
  for (uint8_t i = 0; i < N; i++) {
    if (ignoreMask & (1UL << i)) { Serial.print(F("IGNORED ")); Serial.println(i); }
  }
  Serial.println(F("READY"));
  // 押しっぱなしのスイッチがあれば再送
  for (uint8_t d = 0; d <= N; d++)
    for (uint8_t i = 0; i < N; i++)
      if (stableState[d] & (1UL << i)) report('D', d, i);
}

static void handleSerial() {
  while (Serial.available() > 0) {
    int c = Serial.read();
    if (c == '?') printInfo();
  }
}

void setup() {
  Serial.begin(115200);
  allInputs();
  delay(50);
  ignoreMask = readLowMask(-1);   // 起動時から LOW のピンは GND 短絡などとみなして除外
  for (uint8_t i = 0; i <= N; i++) { stableState[i] = 0; lastRaw[i] = 0; stableCount[i] = DEBOUNCE; }
  printInfo();
}

void loop() {
  handleSerial();
  uint32_t raw[N + 1];
  scanRaw(raw);
  for (uint8_t d = 0; d <= N; d++) {
    if (raw[d] != lastRaw[d]) { lastRaw[d] = raw[d]; stableCount[d] = 0; continue; }
    if (stableCount[d] < DEBOUNCE) { stableCount[d]++; continue; }
    const uint32_t changed = raw[d] ^ stableState[d];
    if (!changed) continue;
    for (uint8_t i = 0; i < N; i++) {
      if (!(changed & (1UL << i))) continue;
      report((raw[d] & (1UL << i)) ? 'D' : 'U', d, i);
    }
    stableState[d] = raw[d];
  }
}

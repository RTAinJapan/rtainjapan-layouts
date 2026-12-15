// Rちゃんのライト (RP2040 + WS2812B)
//
// 卓の PC の中継 (tools/rchan/relay) から USB シリアルで 1 行ずつ届く状態を表示する。
//   ON      : その卓の音が配信に乗っている → ON_COLOR で点灯
//   OFF     : 乗っていない                → OFF_COLOR (うっすら) で点灯
//   UNKNOWN : 判定できない                → UNKNOWN_COLOR で点滅
//   ?       : 「RCHAN 1」と答える (中継が Rちゃんかどうかを見分けるため)
// TIMEOUT_MS の間なにも届かなければ、中継や PC が止まったとみなして点滅する。
// 「本当は配信に乗っているのに消えている」状態を作らないため、
// 届かないときは消灯ではなく点滅にしている。OFF をうっすら光らせるのも、
// 電源が入っていない (真っ暗) と区別するため。
//
// ボード: Raspberry Pi Pico / RP2040 系 (Arduino-Pico: earlephilhower/arduino-pico)
// ライブラリ: Adafruit NeoPixel
// 既定は Seeed XIAO RP2040 の基板上の LED。外付けのテープ LED を使うときは
// LED_PIN / LED_COUNT を変え、LED_POWER_PIN を -1 にする。

#include <Adafruit_NeoPixel.h>

// ---- 設定 ----------------------------------------------------------
const int LED_PIN = 12;        // XIAO RP2040 の基板上の LED。外付けなら例えば D10
const int LED_POWER_PIN = 11;  // XIAO RP2040 の基板上の LED の電源。外付けなら -1
const int LED_COUNT = 1;       // LED の数
const uint8_t BRIGHTNESS = 255;

// 色 (R, G, B)
const uint8_t ON_COLOR[3] = {255, 0, 0};         // 配信中: 赤
const uint8_t OFF_COLOR[3] = {4, 4, 6};          // 配信に出ていない: うっすら白。{0, 0, 0} で消灯
const uint8_t UNKNOWN_COLOR[3] = {255, 120, 0};  // 不明: 橙で点滅

const unsigned long TIMEOUT_MS = 2000;  // これだけ届かなければ不明
const unsigned long BLINK_MS = 500;     // 点滅の半周期
// ------------------------------------------------------------------

enum State { STATE_ON, STATE_OFF, STATE_UNKNOWN };

Adafruit_NeoPixel pixels(LED_COUNT, LED_PIN, NEO_GRB + NEO_KHZ800);

State state = STATE_UNKNOWN;
unsigned long lastReceivedAt = 0;
bool everReceived = false;
char line[32];
size_t lineLen = 0;

void fill(const uint8_t color[3], bool lit) {
  uint32_t c = lit ? pixels.Color(color[0], color[1], color[2]) : 0;
  for (int i = 0; i < LED_COUNT; i++) pixels.setPixelColor(i, c);
  pixels.show();
}

void handleLine(const char *cmd) {
  if (strcmp(cmd, "?") == 0) {
    Serial.println("RCHAN 1");
    return;
  }
  if (strcmp(cmd, "ON") == 0) state = STATE_ON;
  else if (strcmp(cmd, "OFF") == 0) state = STATE_OFF;
  else if (strcmp(cmd, "UNKNOWN") == 0) state = STATE_UNKNOWN;
  else return;  // 知らない行は無視する
  lastReceivedAt = millis();
  everReceived = true;
}

void readSerial() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      line[lineLen] = '\0';
      if (lineLen > 0) handleLine(line);
      lineLen = 0;
    } else if (lineLen < sizeof(line) - 1) {
      line[lineLen++] = c;
    } else {
      lineLen = 0;  // 長すぎる行は捨てる
    }
  }
}

void setup() {
  if (LED_POWER_PIN >= 0) {
    pinMode(LED_POWER_PIN, OUTPUT);
    digitalWrite(LED_POWER_PIN, HIGH);
  }
  pixels.begin();
  pixels.setBrightness(BRIGHTNESS);
  fill(UNKNOWN_COLOR, true);
  Serial.begin(115200);
}

void loop() {
  readSerial();

  unsigned long now = millis();
  State shown = state;
  if (!everReceived || now - lastReceivedAt > TIMEOUT_MS) shown = STATE_UNKNOWN;

  switch (shown) {
    case STATE_ON:
      fill(ON_COLOR, true);
      break;
    case STATE_OFF:
      fill(OFF_COLOR, true);
      break;
    case STATE_UNKNOWN:
      fill(UNKNOWN_COLOR, (now / BLINK_MS) % 2 == 0);
      break;
  }
  delay(10);
}

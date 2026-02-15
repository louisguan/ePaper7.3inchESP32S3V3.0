// Defined using AXP2102
#define XPOWERS_CHIP_AXP2101

#include <Wire.h>
//#include <Arduino.h>
#include <XPowersLib.h> // 引用電源管理庫

// 定義 I2C 引腳 (請參考您的 ESP32-S3 Pinout，通常是 SDA:48, SCL:47 或類似)
#define I2C_SDA 47
#define I2C_SCL 48

XPowersPMU PMU; // 建立 PMU 物件




#include <WiFi.h>
#include <ESPAsyncWebServer.h>
#include <AsyncTCP.h>
#include "SPIFFS.h"
#include "esp32-hal-psram.h"

// 引入您現有的驅動程式
#include "EPD_7in3e.h"
#include "GUI_Paint.h"

// --- WiFi 憑證 ---
const char* ssid = "louisguan";
const char* password = "0989839679";

// --- 電子紙尺寸常數 ---
const int EPD_WIDTH = 800;
const int EPD_HEIGHT = 480;
const int EPD_BUFFER_SIZE = (EPD_WIDTH * EPD_HEIGHT) / 2;

// --- 全域變數 ---
AsyncWebServer server(80);
UBYTE *gImage_Buffer = NULL;
volatile bool shouldUpdateDisplay = false;
volatile bool shouldClearDisplay = false; // <<< 新增：清屏狀態旗標

// --- Web Server 上傳處理程序 (無變更) ---
void onUploadBody(AsyncWebServerRequest *request, uint8_t *data, size_t len, size_t index, size_t total) {
  if (index == 0) {
    Serial.printf("Upload Start. Total size: %u bytes.\n", total);
    if (total != EPD_BUFFER_SIZE) {
      request->send(400, "text/plain", "File size mismatch");
      return;
    }
    if (gImage_Buffer == NULL) {
      request->send(500, "text/plain", "Server error: buffer not ready");
      return;
    }
  }
  memcpy(gImage_Buffer + index, data, len);
  if (index + len == total) {
    Serial.println("Upload complete. Display update flag set.");
    shouldUpdateDisplay = true;
    request->send(200, "text/plain", "Upload OK.");
  }
}

void setup() {
  Serial.begin(115220);
  Serial.println("\nBooting 7.3inch e-Paper Web Server...");

  Wire.begin(I2C_SDA, I2C_SCL);

  // 初始化 AXP2101
  if (!PMU.begin(Wire, AXP2101_SLAVE_ADDRESS, I2C_SDA, I2C_SCL)) {
    Serial.println("PMU 初始化失敗!");
    while (1);
  }
  Serial.println("PMU 初始化成功");

  // --- 開啟電子紙電源 (對應 axp_cmd_init) ---

  // 1. 設定電壓為 3.3V (3300mV)
  PMU.setALDO4Voltage(3300);

  // 2. 啟用電源輸出 (開始供電)
  PMU.enableALDO4();
  Serial.println("電子紙電源已開啟 (ALDO4 = 3.3V)");

  // 在此處執行電子紙刷新程式...
  //  delay(5000); // 模擬刷新時間

  // --- 關閉電子紙電源 (對應 axp_basic_sleep_start) ---

  // 1. 關閉電源輸出 (耗電降為 0)
  //  PMU.disableALDO4();
  //  Serial.println("電子紙電源已切斷");

  // 2. (選擇性) 進入深度睡眠
  // esp_deep_sleep_start();






  // --- 1. 初始化 PSRAM (無變更) ---
  if (!psramInit()) {
    Serial.println("PSRAM initialization failed!");
    while (1);
  }
  gImage_Buffer = (UBYTE *)ps_malloc(EPD_BUFFER_SIZE);
  if (gImage_Buffer == NULL) {
    Serial.println("Failed to allocate memory in PSRAM!");
    while (1);
  }
  memset(gImage_Buffer, 0xFF, EPD_BUFFER_SIZE);

  // --- 2. 初始化硬體 (無變更) ---
  if (DEV_Module_Init() != 0) {
    Serial.println("DEV_Module_Init error");
    while (1);
  }

  // --- 3. 初始化 SPIFFS (無變更) ---
  if (!SPIFFS.begin(true)) {
    Serial.println("SPIFFS Mount Failed!");
    return;
  }

  // --- 4. 連接 WiFi (無變更) ---
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.println("\nWiFi Connected!");
  Serial.print("IP Address: http://");
  Serial.println(WiFi.localIP());

  // --- 5. 設置 Web Server 路由 ---
  server.on("/", HTTP_GET, [](AsyncWebServerRequest * request) {
    request->send(SPIFFS, "/index.html", "text/html");
  });
  server.on("/style.css", HTTP_GET, [](AsyncWebServerRequest * request) {
    request->send(SPIFFS, "/style.css", "text/css");
  });
  server.on("/script.js", HTTP_GET, [](AsyncWebServerRequest * request) {
    request->send(SPIFFS, "/script.js", "application/javascript");
  });
  server.on("/upload", HTTP_POST, [](AsyncWebServerRequest * request) {}, NULL, onUploadBody);

  // <<< 新增：處理清屏請求的路由 >>>
  server.on("/clear", HTTP_GET, [](AsyncWebServerRequest * request) {
    Serial.println("Clear command received.");
    shouldClearDisplay = true; // 設置清屏旗標
    request->send(200, "text/plain", "Clear command received.");
  });

  server.onNotFound([](AsyncWebServerRequest * request) {
    request->send(404, "text/plain", "Not found");
  });
  server.begin();
  Serial.println("HTTP server started.");

  // --- 6. 初始清除電子紙 (無變更) ---
  EPD_7IN3E_Init();
  EPD_7IN3E_Clear(EPD_7IN3E_WHITE);
  DEV_Delay_ms(500);
  Serial.println("e-Paper is ready.");
}

void loop() {
  // <<< 修改：主迴圈現在會檢查兩個旗標 >>>
  if (shouldUpdateDisplay) {
    shouldUpdateDisplay = false;
    Serial.println("============================");
    Serial.println("Update sequence started...");
    EPD_7IN3E_Display(gImage_Buffer);
    Serial.println("Display update command sent.");
    Serial.println("============================");
  } else if (shouldClearDisplay) {
    shouldClearDisplay = false;
    Serial.println("============================");
    Serial.println("Clear sequence started...");
    EPD_7IN3E_Clear(EPD_7IN3E_WHITE);
    Serial.println("Clear command sent.");
    Serial.println("============================");
  }
  delay(100);
}

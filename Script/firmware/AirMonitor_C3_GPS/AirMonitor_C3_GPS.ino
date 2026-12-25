#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <DHT.h>
#include <TinyGPS++.h>
#include <time.h>
#include <esp_timer.h>

// =====================================================
// ПИНЫ ESP32-C3 SUPERMINI
// =====================================================

#define DHT_PIN   3
#define MQ135_PIN 0
#define GPS_RX 20  // Module TX -> ESP RX
#define GPS_TX 21  // Module RX -> ESP TX
#define GPS_BAUD 9600

// Сохранён тип из твоего старого рабочего кода.
#define DHT_TYPE DHT22

// Встроенный синий LED распространённой ESP32-C3 SuperMini.
// LOW — включён, HIGH — выключен.
#define LED_PIN 8

// =====================================================
// ИНДИКАЦИЯ
// =====================================================

#define LED_DISCONNECTED_INTERVAL 1000
#define LED_CONNECTED_INTERVAL    500
#define LED_TRANSMIT_TIME         100

unsigned long lastLedChange = 0;
unsigned long transmitLedOffTime = 0;

bool ledState = false;
bool transmitting = false;

// =====================================================
// ДАТЧИК
// =====================================================

DHT dht(DHT_PIN, DHT_TYPE);

// Empty = stable unique ID derived from this ESP32 chip.
// To preserve the first sensor history only, override its ID with "ESP32-001".
// Never use the same override on two different boards.
const char DEVICE_ID_OVERRIDE[] = "ESP32-001";
String deviceId;

String makeDeviceId() {
  if (strlen(DEVICE_ID_OVERRIDE) > 0) return String(DEVICE_ID_OVERRIDE);
  const uint64_t chip = ESP.getEfuseMac();
  char id[24];
  snprintf(id, sizeof(id), "ESP32-%04X%08X",
           (unsigned int)((chip >> 32) & 0xFFFF),
           (unsigned int)(chip & 0xFFFFFFFF));
  return String(id);
}


// =====================================================
// BLUETOOTH — КАК В СТАРОМ КОДЕ
// =====================================================

#define SERVICE_UUID \
  "4fafc201-1fb5-459e-8fcc-c5c9c331914b"

#define CHARACTERISTIC_UUID \
  "beb5483e-36e1-4688-b7f5-ea07361b26a8"

BLECharacteristic *pCharacteristic = nullptr;
BLEServer *bleServer = nullptr;

bool deviceConnected = false;

// GPS is serviced on every loop pass, even while there is no BLE client.
TinyGPSPlus gps;
HardwareSerial gpsSerial(1);
TinyGPSCustom gpRmcStatus(gps, "GPRMC", 2);
TinyGPSCustom gnRmcStatus(gps, "GNRMC", 2);
TinyGPSCustom gpGgaQuality(gps, "GPGGA", 6);
TinyGPSCustom gnGgaQuality(gps, "GNGGA", 6);
bool gpsCurrentFix = false;
uint32_t lastGpsSentence = 0;
uint32_t lastMeasurement = 0;
bool firstMeasurement = true;

// UTC belongs to the station. After one GPS sync it advances without GPS or phone.
// RAM anchors are intentionally invalid after power loss: do not fabricate an epoch.
bool stationClockReady = false;
int64_t stationUtcAnchorMs = 0;
int64_t stationMonoAnchorMs = 0;
int64_t stationLastSyncMs = 0;

int64_t monotonicMs() { return esp_timer_get_time() / 1000; }

void syncStationClock() {
  if (!gps.date.isValid() || !gps.time.isValid() || gps.date.age() >= 1500 || gps.time.age() >= 1500 ||
      gps.date.year() < 2020 || gps.date.year() > 2099 || gps.time.second() >= 60) return;
  struct tm utc = {};
  utc.tm_year = gps.date.year() - 1900;
  utc.tm_mon = gps.date.month() - 1;
  utc.tm_mday = gps.date.day();
  utc.tm_hour = gps.time.hour();
  utc.tm_min = gps.time.minute();
  utc.tm_sec = gps.time.second();
  const time_t seconds = mktime(&utc);  // setup() explicitly sets UTC0, independent of local timezone.
  if (seconds < 1577836800LL || seconds > 4102444799LL) return;
  const int64_t now = monotonicMs();
  stationUtcAnchorMs = (int64_t)seconds * 1000 + gps.time.centisecond() * 10 + gps.time.age();
  stationMonoAnchorMs = now;
  stationLastSyncMs = now;
  if (!stationClockReady) Serial.println("STATION UTC CLOCK SYNCHRONIZED WITH GPS");
  stationClockReady = true;
}

String stationTimeJson() {
  if (!stationClockReady) return "null";
  const int64_t utcMs = stationUtcAnchorMs + (monotonicMs() - stationMonoAnchorMs);
  const time_t seconds = (time_t)(utcMs / 1000);
  struct tm utc = {};
  if (!gmtime_r(&seconds, &utc)) return "null";
  char stamp[32];
  snprintf(stamp, sizeof(stamp), "\"%04d-%02d-%02dT%02d:%02d:%02d.%03dZ\"",
           utc.tm_year + 1900, utc.tm_mon + 1, utc.tm_mday, utc.tm_hour, utc.tm_min, utc.tm_sec, (int)(utcMs % 1000));
  return String(stamp);
}

void updateGPS() {
  while (gpsSerial.available()) {
    if (!gps.encode((char)gpsSerial.read())) continue;
    if (gpRmcStatus.isUpdated()) { gpsCurrentFix = gpRmcStatus.value()[0] == 'A'; lastGpsSentence = millis(); if (gpsCurrentFix) syncStationClock(); }
    if (gnRmcStatus.isUpdated()) { gpsCurrentFix = gnRmcStatus.value()[0] == 'A'; lastGpsSentence = millis(); if (gpsCurrentFix) syncStationClock(); }
    if (gpGgaQuality.isUpdated()) { gpsCurrentFix = atoi(gpGgaQuality.value()) > 0; lastGpsSentence = millis(); }
    if (gnGgaQuality.isUpdated()) { gpsCurrentFix = atoi(gnGgaQuality.value()) > 0; lastGpsSentence = millis(); }
  }
}

bool gpsHasFix() {
  return gpsCurrentFix && gps.location.isValid() && gps.location.age() < 5000 &&
         (uint32_t)(millis() - lastGpsSentence) < 5000;
}

String gpsJson() {
  const bool live = gpsHasFix();
  String data = ",\"gps\":{\"status\":\"";
  data += live ? "LIVE" : "SEARCHING";
  data += "\",\"latitude\":";
  data += live ? String(gps.location.lat(), 6) : "null";
  data += ",\"longitude\":";
  data += live ? String(gps.location.lng(), 6) : "null";
  data += ",\"age_ms\":";
  data += live ? String(gps.location.age()) : "null";
  data += ",\"altitude_m\":";
  data += live && gps.altitude.isValid() && gps.altitude.age() < 5000 ? String(gps.altitude.meters(), 1) : "null";
  data += ",\"satellites\":";
  data += gps.satellites.isValid() && gps.satellites.age() < 5000 ? String(gps.satellites.value()) : "null";
  data += ",\"utc\":";
  if (live && gps.date.isValid() && gps.time.isValid() && gps.date.age() < 5000 && gps.time.age() < 5000 &&
      gps.date.year() >= 2020 && gps.date.year() <= 2099 && gps.time.second() < 60) {
    char utc[32];
    snprintf(utc, sizeof(utc), "\"%04d-%02d-%02dT%02d:%02d:%02d.%03dZ\"",
             gps.date.year(), gps.date.month(), gps.date.day(), gps.time.hour(), gps.time.minute(),
             gps.time.second(), gps.time.centisecond() * 10);
    data += utc;
  } else data += "null";
  // HDOP is not metre accuracy. Do not invent gps_accuracy_m from it.
  return data + "}";
}

// =====================================================
// СВЕТОДИОД
// =====================================================

void ledOn() {
  digitalWrite(LED_PIN, LOW);
  ledState = true;
}

void ledOff() {
  digitalWrite(LED_PIN, HIGH);
  ledState = false;
}

void updateLed() {
  unsigned long now = millis();

  // Короткая вспышка при отправке.
  if (transmitting) {
    if (now >= transmitLedOffTime) {
      transmitting = false;
      ledOff();
    }

    return;
  }

  // Без подключения — медленное мигание.
  if (!deviceConnected) {
    if (now - lastLedChange >= LED_DISCONNECTED_INTERVAL) {
      lastLedChange = now;

      if (ledState) {
        ledOff();
      } else {
        ledOn();
      }
    }

    return;
  }

  // С подключением — быстрое мигание.
  if (now - lastLedChange >= LED_CONNECTED_INTERVAL) {
    lastLedChange = now;

    if (ledState) {
      ledOff();
    } else {
      ledOn();
    }
  }
}

void showTransmission() {
  ledOn();

  transmitting = true;
  transmitLedOffTime = millis() + LED_TRANSMIT_TIME;
}

// =====================================================
// СОБЫТИЯ BLUETOOTH
// =====================================================

class MyServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *pServer) override {
    deviceConnected = true;

    Serial.println();
    Serial.println("================================");
    Serial.println("BLE CLIENT CONNECTED");
    Serial.println("================================");

    ledOff();
    lastLedChange = millis();
  }

  void onDisconnect(BLEServer *pServer) override {
    deviceConnected = false;

    Serial.println();
    Serial.println("BLE CLIENT DISCONNECTED");

    ledOff();

    delay(100);
    BLEDevice::startAdvertising();

    Serial.println("BLE advertising restarted");
  }
};

// =====================================================
// ЗАПУСК
// =====================================================

void setup() {
  setenv("TZ", "UTC0", 1);
  tzset();
  Serial.begin(115200);
  deviceId = makeDeviceId();
  delay(1000);
  Serial.print("Device ID: ");
  Serial.println(deviceId);

  // Светодиод.
  pinMode(LED_PIN, OUTPUT);
  ledOff();

  Serial.println();
  Serial.println("================================");
  Serial.println("AIR QUALITY ESP32-C3");
  Serial.println("================================");

  // Температура и влажность.
  gpsSerial.setRxBufferSize(1024);
  gpsSerial.begin(GPS_BAUD, SERIAL_8N1, GPS_RX, GPS_TX);
  Serial.println("GPS UART ready: RX20 TX21, 9600 baud");
  dht.begin();
  Serial.println("DHT sensor initialized");

  // Аналоговый вход MQ-135.
  analogReadResolution(12);
  analogSetPinAttenuation(MQ135_PIN, ADC_11db);

  Serial.println("MQ-135 initialized");

  // Bluetooth.
  BLEDevice::init("ESP32-AIR-QUALITY");

  BLEDevice::setMTU(256);
  BLEServer *pServer = BLEDevice::createServer();
  bleServer = pServer;
  pServer->setCallbacks(new MyServerCallbacks());

  BLEService *pService =
    pServer->createService(SERVICE_UUID);

  pCharacteristic = pService->createCharacteristic(
    CHARACTERISTIC_UUID,
    BLECharacteristic::PROPERTY_READ |
    BLECharacteristic::PROPERTY_NOTIFY
  );

  pCharacteristic->addDescriptor(new BLE2902());

  pService->start();

  BLEAdvertising *pAdvertising =
    BLEDevice::getAdvertising();

  pAdvertising->addServiceUUID(SERVICE_UUID);
  pAdvertising->setScanResponse(true);
  pAdvertising->setMinPreferred(0x06);
  pAdvertising->setMinPreferred(0x12);

  BLEDevice::startAdvertising();

  Serial.println();
  Serial.println("BLE ready");
  Serial.println("Device name: ESP32-AIR-QUALITY");
  Serial.println("Waiting for Android...");

  lastLedChange = millis();
}

// =====================================================
// ОСНОВНОЙ ЦИКЛ
// =====================================================

void loop() {
  updateLed();
  updateGPS();
  if (!firstMeasurement && (uint32_t)(millis() - lastMeasurement) < 2000) {
    delay(1);
    return;
  }
  firstMeasurement = false;
  lastMeasurement = millis();

  float temperature = dht.readTemperature();
  float humidity = dht.readHumidity();

  int mq135Raw = analogRead(MQ135_PIN);
  const String sampleUtc = stationTimeJson();

  Serial.println();
  Serial.println("--------------------------------");

  if (isnan(temperature) || isnan(humidity)) {
    Serial.println("DHT: ERROR");
  } else {
    Serial.print("Temperature: ");
    Serial.print(temperature, 1);
    Serial.println(" C");

    Serial.print("Humidity: ");
    Serial.print(humidity, 1);
    Serial.println(" %");
  }

  Serial.print("MQ-135 RAW: ");
  Serial.println(mq135Raw);

  // Формат JSON сохранён из старого кода.
  String json = "{";

  json += "\"device_id\":\"";
  json += deviceId;
  json += "\",";

  if (isnan(temperature)) {
    json += "\"temperature\":null,";
  } else {
    json += "\"temperature\":";
    json += String(temperature, 1);
    json += ",";
  }

  if (isnan(humidity)) {
    json += "\"humidity\":null,";
  } else {
    json += "\"humidity\":";
    json += String(humidity, 1);
    json += ",";
  }

  json += "\"mq135_raw\":";
  json += String(mq135Raw);
  json += ",\"measured_at\":";
  json += sampleUtc;
  json += ",\"clock_source\":\"";
  json += !stationClockReady ? "UNSYNCED" : (monotonicMs() - stationLastSyncMs < 5000 ? "GPS_SYNCED" : "GPS_HOLDOVER");
  json += "\"";
  json += gpsJson();
  json += "}";

  Serial.print("JSON: ");
  Serial.println(json);

  // Отправка одним уведомлением, как в старом коде.
  if (deviceConnected) {
    // Newline framing plus MTU-sized chunks prevents truncating expanded GPS JSON.
    String framed = json + "\n";
    uint16_t mtu = bleServer->getPeerMTU(bleServer->getConnId());
    size_t chunkSize = mtu >= 23 ? (size_t)(mtu - 3) : 20;
    chunkSize = min(chunkSize, (size_t)180);
    for (size_t offset = 0; offset < framed.length() && deviceConnected; offset += chunkSize) {
      size_t length = min(chunkSize, framed.length() - offset);
      pCharacteristic->setValue((uint8_t*)framed.c_str() + offset, length);
      pCharacteristic->notify();
      uint32_t waitStart = millis();
      while ((uint32_t)(millis() - waitStart) < 12) { updateGPS(); updateLed(); delay(1); }
    }
    // A READ still returns the full JSON, rather than only the final fragment.
    pCharacteristic->setValue(json.c_str());

    Serial.println("BLE: DATA SENT");
    showTransmission();
  } else {
    Serial.println("BLE: waiting for Android");
  }

  updateGPS();
}

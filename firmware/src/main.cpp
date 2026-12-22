#include <Arduino.h>
#include <WebServer.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <Preferences.h>
#include <esp_task_wdt.h>
#include <esp_log.h>
#include <esp_system.h>
#include <mbedtls/sha256.h>
#include "NetworkUtils.h"
#include "RequestGuard.h"
#include "SetupFlow.h"
#include "ServoControl.h"
#include "RemoteApi.h"
#include "MqttWakeClient.h"
#include "CommandPolicy.h"

namespace {
uint8_t targetMacBytes[6]{};
constexpr uint16_t kWakePort = 9;
constexpr uint32_t kWakeCooldownMs = 15000;
constexpr uint8_t kServoPin = 13;
constexpr uint8_t kServoChannel = 0;
constexpr uint32_t kServoFrequencyHz = 50;
constexpr uint8_t kServoResolutionBits = 16;
constexpr uint32_t kServoSettleMs = 300;
constexpr uint32_t kServoPressHoldMs = 500;
uint32_t servoPressHoldMs = kServoPressHoldMs;
constexpr uint32_t kServoStepMs = 20;
constexpr uint32_t kServoRequestCooldownMs = 1000;
WebServer server(80);
WiFiUDP udp;
Preferences prefs;
remote_pc::RemoteApi remoteApi(prefs);
remote_pc::MqttWakeClient mqttWakeClient(prefs);
remote_pc::RequestGuard wakeGuard(kWakeCooldownMs);
remote_pc::RequestGuard servoGuard(kServoRequestCooldownMs);
String setupCsrfToken, sessionId, csrfToken;
String history[8];
uint8_t historyCount = 0;
uint32_t lastReconnect = 0, authBlockedUntil = 0;
uint8_t failedLogins = 0;
bool connectionWasUp = false;
uint32_t observedMqttDisconnectCount = 0;
bool configurationReady = false, setupAccessEnabled = false;
bool serverStarted = false;
uint32_t setupExpiresAt = 0, setupButtonPressedAt = 0;
bool setupButtonPressActive = false;
enum class ServoStage : uint8_t { Idle, MoveSweep, MoveSettle, PressSweep, PressHold, ReturnSweep, ReturnSettle };
bool servoAttached = false;
String activeRemoteCommand;
bool activeRemoteServo = false;
ServoStage servoStage = ServoStage::Idle;
uint8_t servoRestAngle = 0, servoPressAngle = 30;
uint8_t servoCurrentAngle = 0, servoSweepTarget = 0;
uint32_t servoDeadline = 0;
remote_pc::SetupRecord savedConfig;

class PreferencesStore {
 public:
  explicit PreferencesStore(Preferences& value) : prefs_(value) {}
  bool putBool(const char* key, bool value) { return prefs_.putBool(key, value) == 1; }
  bool putString(const char* key, const std::string& value) {
    if (value.empty() && prefs_.isKey(key) && !prefs_.remove(key)) return false;
    const size_t written = prefs_.putString(key, value.c_str());
    return value.empty() ? (written == 0 && prefs_.isKey(key)) : written == value.size();
  }
  bool isKey(const char* key) const { return prefs_.isKey(key); }
  bool getBool(const char* key) const { return prefs_.getBool(key, false); }
  std::string getString(const char* key) const {
    const String value = prefs_.getString(key, "");
    return std::string(value.c_str(), value.length());
  }
 private:
  Preferences& prefs_;
};

String randomHex(size_t bytes) {
  static const char digits[] = "0123456789abcdef";
  String out; out.reserve(bytes * 2);
  for (size_t i = 0; i < bytes; ++i) {
    const uint8_t value = uint8_t(esp_random());
    out += digits[value >> 4]; out += digits[value & 0x0F];
  }
  return out;
}
String digestPassword(const String& password, const String& salt) {
  const std::string input = remote_pc::passwordMaterial(
      std::string(salt.c_str(), salt.length()),
      std::string(password.c_str(), password.length()));
  uint8_t hash[32]; char encoded[65];
  mbedtls_sha256(reinterpret_cast<const uint8_t*>(input.data()), input.size(), hash, 0);
  for (size_t i = 0; i < sizeof(hash); ++i) sprintf(encoded + i * 2, "%02x", hash[i]);
  encoded[64] = '\0'; return String(encoded);
}
String targetIpText() { return String(savedConfig.targetIp.c_str()); }
bool configured() { return configurationReady; }
bool setupAccessAllowed() {
  return remote_pc::setupWindowOpen(configured(), setupAccessEnabled, millis(), setupExpiresAt);
}
void addHistory(const String& entry) {
  for (int i = 7; i > 0; --i) history[i] = history[i - 1];
  history[0] = entry; if (historyCount < 8) ++historyCount;
}
void servoWriteAngle(uint8_t angle) {
  if (!servoAttached) {
    ledcSetup(kServoChannel, kServoFrequencyHz, kServoResolutionBits);
    ledcAttachPin(kServoPin, kServoChannel);
    servoAttached = true;
  }
  const uint32_t duty = (uint32_t(remote_pc::servoPulseUs(angle)) *
      ((1UL << kServoResolutionBits) - 1)) / 20000UL;
  ledcWrite(kServoChannel, duty);
}
void servoDetach() {
  if (!servoAttached) return;
  ledcWrite(kServoChannel, 0);
  ledcDetachPin(kServoPin);
  servoAttached = false;
}
void servoStartMove(uint8_t angle) {
  servoSweepTarget = angle;
  servoStage = ServoStage::MoveSweep;
  servoDeadline = millis();
}
void servoStartPress() {
  servoSweepTarget = servoPressAngle;
  servoStage = ServoStage::PressSweep;
  servoDeadline = millis();
}
void advanceServoSweep(ServoStage settledStage) {
  servoCurrentAngle = remote_pc::nextServoAngle(servoCurrentAngle, servoSweepTarget);
  servoWriteAngle(servoCurrentAngle);
  if (servoCurrentAngle == servoSweepTarget) {
    servoStage = settledStage;
    servoDeadline = millis() + (settledStage == ServoStage::PressHold ? servoPressHoldMs : kServoSettleMs);
  } else {
    servoDeadline = millis() + kServoStepMs;
  }
}
void updateServo() {
  if (servoStage == ServoStage::Idle || int32_t(millis() - servoDeadline) < 0) return;
  switch (servoStage) {
    case ServoStage::MoveSettle:
      servoDetach(); servoStage = ServoStage::Idle; break;
    case ServoStage::MoveSweep:
      advanceServoSweep(ServoStage::MoveSettle);
      break;
    case ServoStage::PressSweep:
      advanceServoSweep(ServoStage::PressHold);
      break;
    case ServoStage::PressHold:
      servoSweepTarget = servoRestAngle;
      servoStage = ServoStage::ReturnSweep;
      servoDeadline = millis();
      break;
    case ServoStage::ReturnSweep:
      advanceServoSweep(ServoStage::ReturnSettle);
      break;
    case ServoStage::ReturnSettle:
      servoDetach(); servoStage = ServoStage::Idle;
      if (activeRemoteServo && !activeRemoteCommand.isEmpty()) {
        const String id = activeRemoteCommand;
        activeRemoteServo = false;
        if (remoteApi.acknowledge(id, "Completed", "Pulsacion breve completada; la PC no esta verificada.")) remoteApi.persistFinished(id);
        addHistory(String(millis() / 1000) + " s - Pulsacion remota completada; PC sin verificar");
        activeRemoteCommand = "";
        servoPressHoldMs = kServoPressHoldMs;
      }
      break;
    case ServoStage::Idle: break;
  }
}
void jsonError(int status, const char* message) {
  String escaped = message; escaped.replace("\\", "\\\\"); escaped.replace("\"", "\\\"");
  server.send(status, "application/json", "{\"error\":\"" + escaped + "\"}");
}
bool originIsLocal() {
  const String origin = server.header("Origin");
  return remote_pc::isAllowedLocalOrigin(
      std::string(origin.c_str(), origin.length()),
      WiFi.localIP().toString().c_str(), WiFi.softAPIP().toString().c_str());
}
String cookieValue() {
  const String cookie = server.header("Cookie");
  const String marker = "rpc_session=";
  int start = cookie.indexOf(marker); if (start < 0) return "";
  start += marker.length(); int end = cookie.indexOf(';', start);
  return cookie.substring(start, end < 0 ? cookie.length() : end);
}
bool authenticated() {
  if (sessionId.isEmpty() || cookieValue() != sessionId) return false;
  return server.header("X-CSRF-Token") == csrfToken && !csrfToken.isEmpty();
}
String htmlPage() {
  return R"HTML(<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#f5f5f7"><title>Remote PC</title><style>
:root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1d1d1f;background:#f5f5f7;font-synthesis:none}*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at top,#fff 0,#f5f5f7 55%);padding:28px 16px 48px}.wrap{max-width:720px;margin:auto}.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:26px}.brand{font-size:19px;font-weight:650;letter-spacing:-.4px}.sub{font-size:13px;color:#86868b;margin-top:4px}.theme{border:0;background:#e8e8ed;border-radius:99px;padding:10px 14px;font-size:16px;cursor:pointer}.card{background:rgba(255,255,255,.82);border:1px solid rgba(0,0,0,.055);border-radius:24px;padding:23px;margin:14px 0;box-shadow:0 8px 32px #00000008;backdrop-filter:blur(16px)}h1{font-size:27px;letter-spacing:-.8px;margin:0 0 7px}.muted{color:#77777d;font-size:14px;line-height:1.5}.row{display:flex;align-items:center;justify-content:space-between;gap:12px}.pill{font-size:12px;border-radius:30px;padding:7px 10px;background:#f0f0f3;color:#68686e;white-space:nowrap}.dot{display:inline-block;width:8px;height:8px;background:#30b566;border-radius:50%;margin-right:6px}.wake{border:0;border-radius:17px;width:100%;padding:19px;margin-top:20px;background:#087cff;color:white;font-size:17px;font-weight:650;cursor:pointer;box-shadow:0 8px 18px #087cff35}.wake:disabled{opacity:.55}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.item{padding:14px;background:#f6f6f8;border-radius:15px;min-width:0}.label{font-size:12px;color:#85858a}.value{font-size:14px;font-weight:550;margin-top:6px;overflow-wrap:anywhere}.history{padding:12px 0;border-bottom:1px solid #eee;font-size:13px}.history:last-child{border:0}h2{font-size:16px;margin:0 0 14px}.login{display:none}.login input{width:100%;padding:14px;border:1px solid #ddd;border-radius:12px;margin:8px 0;font:inherit}.hint{font-size:12px;color:#818188;margin-top:10px}.servo-row{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.servo-btn{border:0;border-radius:12px;padding:12px 14px;background:#e9e9ee;color:inherit;font:inherit;cursor:pointer}.servo-primary{background:#087cff;color:#fff}.servo-range{width:100%;margin:16px 0}body.dark{color:#f5f5f7;background:radial-gradient(ellipse at top,#262629 0,#111113 70%)}.dark .card{background:#202023;border-color:#ffffff12;box-shadow:none}.dark .sub,.dark .muted,.dark .label,.dark .hint{color:#a1a1a6}.dark .theme,.dark .pill,.dark .item{background:#303034;color:#ddd}.dark .history{border-color:#38383b}.dark input{background:#29292d;color:white;border-color:#555}@media(max-width:480px){body{padding:20px 13px}.card{padding:19px;border-radius:21px}.grid{gap:8px}.item{padding:12px}}
</style></head><body><main class="wrap"><div class="top"><div><div class="brand">◉ Remote PC</div><div class="sub">Control local de encendido</div></div><button class="theme" id="theme" aria-label="Cambiar tema">◐</button></div>
<section class="card" id="login"><h1>Iniciar sesión</h1><p class="muted">Ingresa la contraseña administrativa configurada durante la instalación local.</p><input id="password" type="password" autocomplete="current-password" placeholder="Contraseña"><button class="wake" id="loginBtn">Continuar</button><div class="hint" id="loginMsg"></div></section>
<section id="app" style="display:none"><div class="card"><div class="row"><div><h1>Despierta tu PC</h1><div class="muted">Envía una solicitud segura a tu red local.</div></div><span class="pill"><i class="dot"></i>ESP32 conectada</span></div><button class="wake" id="wake">Encender computadora</button><div id="result" class="hint" role="status"></div></div>
<div class="card"><h2>Prueba del servo (sin carga)</h2><p class="muted">GPIO13, 50 Hz, pulsos limitados a 1000-2000 us. El PWM se desactiva al terminar cada movimiento.</p><label for="servoAngle">Angulo manual: <strong id="servoAngleLabel">0 grados</strong></label><input class="servo-range" id="servoAngle" type="range" min="0" max="90" value="0"><div class="servo-row"><button class="servo-btn" data-angle="0">0&#176;</button><button class="servo-btn" data-angle="30">30&#176;</button><button class="servo-btn" data-angle="60">60&#176;</button><button class="servo-btn" data-angle="90">90&#176;</button><button class="servo-btn servo-primary" id="servoMove">Mover</button></div><div class="servo-row"><button class="servo-btn" id="servoSetRest">Guardar reposo: <span id="servoRest">0</span></button><button class="servo-btn" id="servoSetPress">Guardar pulsacion: <span id="servoPress">30</span></button></div><button class="wake" id="servoTest">Probar pulsacion (500 ms)</button><div class="hint" id="servoMsg" role="status"></div></div>
<div class="card"><h2>Diagnóstico de red</h2><div class="grid" id="diag"></div><p class="hint">El envío del paquete no confirma que Windows esté disponible. Disponibilidad: sin verificar.</p></div><div class="card"><h2>Solicitudes recientes</h2><div id="history" class="muted">Aún no hay solicitudes.</div></div><div class="card"><h2>Enlace remoto HTTPS y MQTT/TLS</h2><p class="muted">API: https://remote-pc.example.invalid. Las credenciales MQTT son independientes de HMAC y se guardan localmente en NVS, que esta placa no cifra por hardware. Al dejar campos vacíos se conservan valores actuales.</p><input id="apiBase" autocomplete="url" value="https://remote-pc.example.invalid" placeholder="https://remote-pc.example.invalid"><input id="deviceId" autocomplete="off" placeholder="ID (vacío conserva el actual)"><input id="deviceSecret" type="password" autocomplete="new-password" placeholder="Secreto HMAC (vacío conserva el actual)"><input id="mqttHost" autocomplete="url" placeholder="Host EMQX (sin esquema)"><input id="mqttUser" autocomplete="username" placeholder="Usuario MQTT del dispositivo"><input id="mqttPass" type="password" autocomplete="new-password" placeholder="Contraseña MQTT (vacío conserva la actual)"><button class="servo-btn" id="remoteSave">Guardar enlace remoto</button><div class="hint" id="remoteMsg" role="status"></div></div></section></main>
<script>
const $=s=>document.querySelector(s);let csrf='';$('#theme').onclick=()=>{document.body.classList.toggle('dark');localStorage.setItem('rpc-theme',document.body.classList.contains('dark')?'dark':'light')};if(localStorage.getItem('rpc-theme')==='dark')document.body.classList.add('dark');
async function api(path,opts={}){const h=opts.headers||{};if(csrf)h['X-CSRF-Token']=csrf;opts.headers=h;return fetch(path,opts)}
async function refresh(){try{const r=await api('/api/status');if(r.status===401){$('#login').style.display='block';$('#app').style.display='none';return}const d=await r.json();$('#login').style.display='none';$('#app').style.display='block';csrf=d.csrf;$('#servoRest').textContent=d.servo.rest;$('#servoPress').textContent=d.servo.press;$('#diag').innerHTML=Object.entries(d.network).map(([k,v])=>`<div class="item"><div class="label">${k}</div><div class="value">${v}</div></div>`).join('');$('#history').innerHTML=d.history.length?d.history.map(x=>`<div class="history">${x}</div>`).join(''):'Aún no hay solicitudes.'}catch(e){$('#result').textContent='Sin conexión con la ESP32.'}}
$('#loginBtn').onclick=async()=>{const f=new URLSearchParams({password:$('#password').value});const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:f});if(r.ok){const d=await r.json();csrf=d.csrf;refresh()}else $('#loginMsg').textContent='No se pudo iniciar sesión. Verifica la contraseña e inténtalo después.'};
$('#wake').onclick=async()=>{const b=$('#wake');b.disabled=true;try{const r=await api('/api/wake',{method:'POST'});const d=await r.json();$('#result').textContent=d.sent?'Magic Packet enviado; PC sin verificar.':(d.error||'No se pudo enviar.');refresh()}catch(e){$('#result').textContent='Error de red. Revisa el diagnóstico.'}finally{setTimeout(()=>b.disabled=false,15000)}};
$('#remoteSave').onclick=async()=>{const msg=$('#remoteMsg');msg.textContent='Guardando...';try{const r=await api('/api/remote-config',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({base:$('#apiBase').value.trim(),deviceId:$('#deviceId').value.trim(),secret:$('#deviceSecret').value.trim(),mqttHost:$('#mqttHost').value.trim(),mqttUser:$('#mqttUser').value.trim(),mqttPass:$('#mqttPass').value})});const d=await r.json();msg.textContent=r.ok?'Configuracion guardada.':(d.error||'No se pudo guardar.');if(r.ok){$('#deviceSecret').value='';$('#mqttPass').value='';refresh()}}catch(e){msg.textContent='Error al guardar el enlace.'}};
const servoAngle=document.querySelector('#servoAngle');servoAngle.oninput=()=>document.querySelector('#servoAngleLabel').textContent=servoAngle.value+'\u00b0';async function servoRequest(data){const r=await api('/api/servo',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(data)});const d=await r.json();document.querySelector('#servoMsg').textContent=r.ok?d.message:(d.error||'No se pudo controlar el servo.');if(r.ok)refresh()}document.querySelectorAll('[data-angle]').forEach(b=>b.onclick=()=>{servoAngle.value=b.dataset.angle;servoAngle.dispatchEvent(new Event('input'));servoRequest({mode:'move',angle:servoAngle.value})});document.querySelector('#servoMove').onclick=()=>servoRequest({mode:'move',angle:servoAngle.value});document.querySelector('#servoSetRest').onclick=()=>servoRequest({mode:'config',rest:servoAngle.value,press:document.querySelector('#servoPress').textContent});document.querySelector('#servoSetPress').onclick=()=>servoRequest({mode:'config',rest:document.querySelector('#servoRest').textContent,press:servoAngle.value});document.querySelector('#servoTest').onclick=()=>servoRequest({mode:'press'});refresh();setInterval(refresh,10000);
</script></body></html>)HTML";
}
void handleLogin() {
  if (!remote_pc::loginAllowed(configured())) return jsonError(409, "Completa primero la configuración local");
  if (!originIsLocal()) return jsonError(403, "Origen no permitido");
  if (int32_t(millis() - authBlockedUntil) < 0) return jsonError(429, "Espera antes de volver a intentar");
  const String supplied = server.arg("password");
  const String expected(savedConfig.passhash.c_str());
  const String salt(savedConfig.salt.c_str());
  const String actual = digestPassword(supplied, salt);
  if (supplied.length() < 16 || expected.isEmpty() || actual != expected) {
    if (++failedLogins >= 5) { authBlockedUntil = millis() + 60000; failedLogins = 0; }
    return jsonError(401, "Credenciales inválidas");
  }
  failedLogins = 0; sessionId = randomHex(24); csrfToken = randomHex(24);
  server.sendHeader("Set-Cookie", "rpc_session=" + sessionId + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600");
  server.send(200, "application/json", "{\"csrf\":\"" + csrfToken + "\"}");
}
void handleSetup() {
  if (!setupAccessAllowed()) return jsonError(403, "Mantén BOOT durante 2 segundos para habilitar la configuración local");
  String page = R"HTML(<!doctype html><html lang="es"><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>Configurar Remote PC</title><body style="font:16px system-ui;max-width:460px;margin:40px auto;padding:0 18px"><h1>Configurar Remote PC</h1><p>El portal local está habilitado por presencia física durante cinco minutos. La contraseña administrativa se crea aquí; todavía no existe una cuenta.</p><form method="post" action="/api/setup"><input type="hidden" name="csrf" value="__SETUP_CSRF__"><p><label>Nombre Wi-Fi (SSID)<br><input name="ssid" maxlength="32" autocomplete="off" required></label></p><p><label>Contraseña Wi-Fi (vacía para red abierta)<br><input name="wifi" type="password" maxlength="63" autocomplete="new-password"></label></p><p><label>IP actual de la PC<br><input name="target" placeholder="192.0.2.1" inputmode="decimal" required></label></p><p><label>MAC Wi-Fi de la computadora<br><input name="targetMac" placeholder="02:00:00:00:00:01" maxlength="17" required></label></p><p><label>Nueva contraseña administrativa (mínimo 16 caracteres)<br><input name="admin" type="password" minlength="16" autocomplete="new-password" required></label></p><button>Guardar y reiniciar</button></form></body></html>)HTML";
  page.replace("__SETUP_CSRF__", setupCsrfToken);
  server.send(200, "text/html; charset=utf-8", page);
}
void handleSaveSetup() {
  if (!setupAccessAllowed()) return jsonError(403, "El acceso físico al portal expiró; vuelve a mantener BOOT durante 2 segundos");
  if (!originIsLocal()) return jsonError(403, "Origen no permitido");
  if (server.arg("csrf") != setupCsrfToken || setupCsrfToken.isEmpty()) return jsonError(403, "Token CSRF inválido");
  const String ssid = server.arg("ssid"), wifi = server.arg("wifi"), admin = server.arg("admin"), target = server.arg("target"), targetMac = server.arg("targetMac");
  const std::string ssidBytes(ssid.c_str(), ssid.length());
  const std::string wifiBytes(wifi.c_str(), wifi.length());
  const std::string targetBytes(target.c_str(), target.length());
  const std::string targetMacString(targetMac.c_str(), targetMac.length());
  const std::string adminBytes(admin.c_str(), admin.length());
  if (!remote_pc::validSetupInput(ssidBytes, wifiBytes, targetBytes, targetMacString, adminBytes)) return jsonError(400, "Configuración inválida: revisa SSID, Wi-Fi, IP, MAC y contraseña administrativa");

  const String salt = randomHex(16);
  const String passhash = digestPassword(admin, salt);
  remote_pc::SetupRecord candidate{ssidBytes, wifiBytes, targetBytes, targetMacString,
      std::string(salt.c_str(), salt.length()), std::string(passhash.c_str(), passhash.length())};
  PreferencesStore store(prefs);
  if (!remote_pc::persistSetupRecord(store, candidate)) {
    configurationReady = false;
    Serial.println("No se pudo completar el guardado de configuración NVS; credenciales omitidas. Reintenta el portal local.");
    return jsonError(500, "No se pudo guardar la configuración. No se borró la memoria; inténtalo otra vez.");
  }
  savedConfig = candidate;
  for (size_t i = 0; i < 6; ++i) targetMacBytes[i] = uint8_t(strtoul(targetMac.substring(i * 3, i * 3 + 2).c_str(), nullptr, 16));
  configurationReady = true;
  setupAccessEnabled = false;
  setupCsrfToken = "";
  server.send(200, "text/plain; charset=utf-8", "Configuración guardada. Desconéctate del punto RemotePC-Setup y espera que el dispositivo reinicie.");
  delay(900); ESP.restart();
}
bool parseFour(const IPAddress& source, uint8_t out[4]) { for (int i=0;i<4;i++) out[i]=source[i]; return true; }
void handleStatus() {
  if (!authenticated()) return jsonError(401, "Inicia sesión");
  uint8_t ip[4], mask[4], broadcast[4]{}; parseFour(WiFi.localIP(), ip); parseFour(WiFi.subnetMask(), mask);
  const bool hasBroadcast = remote_pc::calculateBroadcast(ip, mask, broadcast);
  String bcast = hasBroadcast ? IPAddress(broadcast).toString() : "Máscara no válida";
  String entries = "["; for (uint8_t i=0;i<historyCount;i++) { if(i) entries += ','; entries += "\"" + history[i] + "\""; } entries += ']';
  const String body = "{\"csrf\":\"" + csrfToken + "\",\"network\":{\"ESP32\":\"Conectada\",\"IP local\":\"" + WiFi.localIP().toString() + "\",\"Gateway\":\"" + WiFi.gatewayIP().toString() + "\",\"Máscara\":\"" + WiFi.subnetMask().toString() + "\",\"Broadcast\":\"" + bcast + "\",\"Señal Wi-Fi\":\"" + String(WiFi.RSSI()) + " dBm\",\"IP objetivo\":\"" + targetIpText() + "\",\"MQTT/TLS\":\"" + String(mqttWakeClient.connected() ? "Conectado" : (mqttWakeClient.configured() ? "Sin conexion" : "No configurado")) + "\",\"MQTT backoff ms\":\"" + String(mqttWakeClient.reconnectDelayMs()) + "\",\"PC\":\"Sin verificar\"},\"servo\":{\"rest\":" + String(servoRestAngle) + ",\"press\":" + String(servoPressAngle) + ",\"busy\":" + String(servoStage != ServoStage::Idle ? "true" : "false") + "},\"history\":" + entries + "}";
  server.send(200, "application/json", body);
}
void handleWake() {
  if (!originIsLocal()) return jsonError(403, "Origen no permitido");
  if (!authenticated()) return jsonError(401, "Autenticación o token CSRF inválido");
  const uint32_t now = millis();
  if (!remote_pc::validWakeRequest("POST", true, true, now, wakeGuard)) return jsonError(429, "Espera 15 segundos entre solicitudes");
  IPAddress target; if (!target.fromString(targetIpText())) return jsonError(400, "IP objetivo inválida");
  uint8_t ip[4], mask[4], bytes[4], packet[remote_pc::kMagicPacketSize];
  parseFour(WiFi.localIP(), ip); parseFour(WiFi.subnetMask(), mask);
  if (!remote_pc::calculateBroadcast(ip, mask, bytes) || !remote_pc::buildMagicPacket(targetMacBytes, packet)) return jsonError(500, "No se pudo calcular la difusión");
  const IPAddress broadcast(bytes); udp.begin(0);
  const bool sent = udp.beginPacket(broadcast, kWakePort) == 1 && udp.write(packet, sizeof(packet)) == sizeof(packet) && udp.endPacket() == 1;
  udp.stop();
  const String stamp = String(millis() / 1000) + " s — " + (sent ? "Magic Packet enviado; PC sin verificar" : "Error enviando Magic Packet");
  addHistory(stamp);
  if (!sent) return jsonError(502, "El envío UDP no fue confirmado");
  server.send(200, "application/json", "{\"sent\":true,\"verified\":false,\"target\":\"" + target.toString() + "\"}");
}
bool sendMagicPacketRemote() {
  uint8_t ip[4], mask[4], bytes[4], packet[remote_pc::kMagicPacketSize];
  parseFour(WiFi.localIP(), ip); parseFour(WiFi.subnetMask(), mask);
  if (!remote_pc::calculateBroadcast(ip, mask, bytes) || !remote_pc::buildMagicPacket(targetMacBytes, packet)) return false;
  const IPAddress broadcast(bytes); udp.begin(0);
  const bool sent = udp.beginPacket(broadcast, kWakePort) == 1 && udp.write(packet, sizeof(packet)) == sizeof(packet) && udp.endPacket() == 1;
  udp.stop(); return sent;
}
void handleRemoteConfig() {
  if (!originIsLocal()) return jsonError(403, "Origen no permitido");
  if (!authenticated()) return jsonError(401, "Autenticacion o token CSRF invalido");
  const String base = server.arg("base");
  const String oldBase = prefs.isKey("apiBase") ? prefs.getString("apiBase", "") : String();
  const String oldId = prefs.isKey("deviceId") ? prefs.getString("deviceId", "") : String();
  const String oldSecret = prefs.isKey("devSecret") ? prefs.getString("devSecret", "") : String();
  const String oldMqttHost = prefs.isKey("mqHost") ? prefs.getString("mqHost", "") : String();
  const String oldMqttUser = prefs.isKey("mqUser") ? prefs.getString("mqUser", "") : String();
  const String oldMqttPass = prefs.isKey("mqPass") ? prefs.getString("mqPass", "") : String();
  const String submittedId = server.arg("deviceId"), submittedSecret = server.arg("secret");
  const String deviceId = submittedId.isEmpty() ? oldId : submittedId;
  const String secret = submittedSecret.isEmpty() ? oldSecret : submittedSecret;
  const String submittedMqttHost = server.arg("mqttHost"), submittedMqttUser = server.arg("mqttUser"), submittedMqttPass = server.arg("mqttPass");
  const bool mqttSubmitted = !submittedMqttHost.isEmpty() || !submittedMqttUser.isEmpty() || !submittedMqttPass.isEmpty();
  const String mqttHost = submittedMqttHost.isEmpty() ? oldMqttHost : submittedMqttHost;
  const String mqttUser = submittedMqttUser.isEmpty() ? oldMqttUser : submittedMqttUser;
  const String mqttPass = submittedMqttPass.isEmpty() ? oldMqttPass : submittedMqttPass;
  const int pathAt = base.indexOf('/', 8);
  const String host = pathAt < 0 ? base.substring(8) : base.substring(8, pathAt);
  const bool allowedHost = remote_pc::isAllowedRemoteHost(std::string(host.c_str()));
  if (!base.startsWith("https://") || base.length() > 180 || base.indexOf('@') >= 0 || base.indexOf(' ') >= 0 || base.indexOf('?') >= 0 || base.indexOf('#') >= 0 ||
      !allowedHost || host.length() > 63 || (pathAt >= 0 && base.substring(pathAt) != "/") || deviceId.length() < 8 || deviceId.length() > 48 || secret.length() != 64) return jsonError(400, "Configuracion remota invalida");
  for (size_t i = 0; i < deviceId.length(); ++i) if (!isAlphaNumeric(deviceId[i]) && deviceId[i] != '-' && deviceId[i] != '_') return jsonError(400, "ID invalido");
  for (size_t i = 0; i < secret.length(); ++i) if (!isHexadecimalDigit(secret[i])) return jsonError(400, "Clave invalida");
  if (mqttSubmitted && (mqttHost.isEmpty() || mqttHost.length() > 253 || mqttUser.isEmpty() || mqttUser.length() > 64 || mqttPass.isEmpty() || mqttPass.length() > 128)) return jsonError(400, "Configuracion MQTT incompleta");
  for (size_t i = 0; i < mqttHost.length(); ++i) {
    const char c = mqttHost[i];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '-')) return jsonError(400, "Host MQTT invalido");
  }
  if (prefs.putString("apiBase", base) != base.length() || prefs.putString("deviceId", deviceId) != deviceId.length() || prefs.putString("devSecret", secret) != secret.length() ||
      (mqttSubmitted && (prefs.putString("mqHost", mqttHost) != mqttHost.length() || prefs.putString("mqUser", mqttUser) != mqttUser.length() || prefs.putString("mqPass", mqttPass) != mqttPass.length()))) {
    prefs.putString("apiBase", oldBase); prefs.putString("deviceId", oldId); prefs.putString("devSecret", oldSecret);
    prefs.putString("mqHost", oldMqttHost); prefs.putString("mqUser", oldMqttUser); prefs.putString("mqPass", oldMqttPass);
    return jsonError(500, "No se pudo guardar la configuracion local");
  }
  remoteApi.begin();
  mqttWakeClient.begin();
  server.send(200, "application/json", "{\"configured\":true}");
}
bool requestAngle(const String& key, uint8_t& angle) {
  const String raw = server.arg(key);
  if (raw.isEmpty() || raw.length() > 2) return false;
  for (size_t i = 0; i < raw.length(); ++i) if (raw[i] < '0' || raw[i] > '9') return false;
  const int value = raw.toInt();
  if (!remote_pc::validServoAngle(value)) return false;
  angle = static_cast<uint8_t>(value);
  return true;
}
void handleServo() {
  if (!originIsLocal()) return jsonError(403, "Origen no permitido");
  if (!authenticated()) return jsonError(401, "Autenticación o token CSRF inválido");
  if (!servoGuard.allow(millis())) return jsonError(429, "Espera un segundo entre comandos del servo");
  if (servoStage != ServoStage::Idle) return jsonError(409, "El servo aún está terminando el movimiento anterior");
  const String mode = server.arg("mode");
  if (mode == "move") {
    uint8_t angle;
    if (!requestAngle("angle", angle)) return jsonError(400, "Ángulo fuera de 0 a 90 grados");
    servoStartMove(angle);
    server.send(200, "application/json", "{\"message\":\"Movimiento iniciado; PWM se desactivará al asentarse.\"}");
    return;
  }
  if (mode == "config") {
    uint8_t rest, press;
    if (!requestAngle("rest", rest) || !requestAngle("press", press)) return jsonError(400, "Posiciones fuera de 0 a 90 grados");
    const uint8_t oldRest = servoRestAngle, oldPress = servoPressAngle;
    if (prefs.putUChar("servoRest", rest) != 1 || prefs.putUChar("servoPress", press) != 1) {
      prefs.putUChar("servoRest", oldRest); prefs.putUChar("servoPress", oldPress);
      return jsonError(500, "No se pudieron guardar las posiciones");
    }
    servoRestAngle = rest; servoPressAngle = press;
    server.send(200, "application/json", "{\"message\":\"Posiciones de reposo y pulsación guardadas en la ESP32.\"}");
    return;
  }
  if (mode == "press") {
    servoStartPress();
    server.send(200, "application/json", "{\"message\":\"Prueba iniciada: 500 ms en pulsación y retorno automático a reposo.\"}");
    return;
  }
  jsonError(400, "Modo de servo no válido");
}
void setupRoutes() {
  const char* headers[] = {"Origin", "Cookie", "X-CSRF-Token"}; server.collectHeaders(headers, 3);
  auto rootHandler = [] {
    if (configured()) server.send(200, "text/html; charset=utf-8", htmlPage());
    else handleSetup();
  };
  server.on("/", HTTP_GET, rootHandler);
  server.on("/setup", HTTP_GET, handleSetup);
  server.on("/favicon.ico", HTTP_GET, [] { server.send(204, "image/x-icon", ""); });
  server.on("/generate_204", HTTP_GET, rootHandler);
  server.on("/hotspot-detect.html", HTTP_GET, rootHandler);
  server.on("/connecttest.txt", HTTP_GET, rootHandler);
  server.on("/ncsi.txt", HTTP_GET, rootHandler);
  server.on("/api/login", HTTP_POST, handleLogin);
  server.on("/api/setup", HTTP_GET, handleSetup); server.on("/api/setup", HTTP_POST, handleSaveSetup);
  server.on("/api/status", HTTP_GET, handleStatus); server.on("/api/wake", HTTP_POST, handleWake);
  server.on("/api/servo", HTTP_POST, handleServo);
  server.on("/api/remote-config", HTTP_POST, handleRemoteConfig);
  server.onNotFound([] { jsonError(404, "No encontrado"); });
}
void beginServerIfNeeded() {
  if (serverStarted) return;
  server.begin();
  serverStarted = true;
}
void startSetupAccessPoint() {
  WiFi.mode(WIFI_AP);
  if (!WiFi.softAP("RemotePC-Setup")) {
    Serial.println("No se pudo iniciar el portal local; reinicia y vuelve a mantener BOOT.");
    return;
  }
  setupAccessEnabled = true;
  setupExpiresAt = millis() + 300000;
  setupCsrfToken = randomHex(24);
  beginServerIfNeeded();
  Serial.println("Portal local habilitado durante cinco minutos por presencia física.");
  Serial.print("Wi-Fi: RemotePC-Setup | Abre http://"); Serial.println(WiFi.softAPIP());
}
void updateSetupButton() {
  if (configured() || setupAccessEnabled) return;
  if (digitalRead(0) == LOW) {
    if (!setupButtonPressActive) {
      setupButtonPressedAt = millis();
      setupButtonPressActive = true;
    } else if (uint32_t(millis() - setupButtonPressedAt) >= 2000) {
      setupButtonPressActive = false;
      startSetupAccessPoint();
    }
  } else {
    setupButtonPressActive = false;
  }
}
void expireSetupAccessIfNeeded() {
  if (!setupAccessEnabled || int32_t(millis() - setupExpiresAt) < 0) return;
  setupAccessEnabled = false;
  setupCsrfToken = "";
  if (serverStarted) {
    server.stop();
    serverStarted = false;
  }
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_OFF);
  Serial.println("Ventana física del portal cerrada; no se modificó la configuración guardada.");
}
}

void setup() {
  Serial.begin(115200); delay(200);
  const esp_reset_reason_t resetReason = esp_reset_reason();
  Serial.printf("Motivo de reinicio ESP32: %d\n", static_cast<int>(resetReason));
  if (resetReason == ESP_RST_BROWNOUT) Serial.println("Aviso: reinicio por brownout; revisar caida de voltaje al mover el servo.");
  esp_log_level_set("*", ESP_LOG_ERROR);
  pinMode(0, INPUT_PULLUP);
  prefs.begin("remote-pc", false);
  if (prefs.isKey("servoRest")) {
    const uint8_t value = prefs.getUChar("servoRest", 0);
    if (remote_pc::validServoAngle(value)) servoRestAngle = value;
  }
  if (prefs.isKey("servoPress")) {
    const uint8_t value = prefs.getUChar("servoPress", 30);
    if (remote_pc::validServoAngle(value)) servoPressAngle = value;
  }
  servoCurrentAngle = servoRestAngle;
  esp_task_wdt_init(20, true); esp_task_wdt_add(nullptr);
  WiFi.setHostname("remote-pc"); WiFi.setAutoReconnect(true);
  PreferencesStore store(prefs);
  configurationReady = remote_pc::loadSetupRecord(store, savedConfig);
  if (configurationReady) for (size_t i = 0; i < 6; ++i) targetMacBytes[i] = uint8_t(strtoul(savedConfig.targetMac.substr(i * 3, 2).c_str(), nullptr, 16));
  remoteApi.setCommandHandler([](const remote_pc::RemoteCommand& command) {
    const String previousCommandId = prefs.isKey("cmdId") ? prefs.getString("cmdId", "") : String();
    const auto decision = remote_pc::decideRemoteCommand(std::string(command.action.c_str()),
        std::string(command.id.c_str()), std::string(previousCommandId.c_str()),
        servoStage != ServoStage::Idle, uint64_t(time(nullptr)) * 1000, command.expiresAt);
    if (decision == remote_pc::CommandDecision::Expired) { remoteApi.acknowledge(command.id, "Expired", "Comando vencido antes de ejecutar."); return; }
    if (decision == remote_pc::CommandDecision::Unsupported || decision == remote_pc::CommandDecision::Duplicate || decision == remote_pc::CommandDecision::Busy) {
      remoteApi.acknowledge(command.id, decision == remote_pc::CommandDecision::Duplicate ? "Unknown" : "Failed", "Solicitud rechazada; no se acciono el dispositivo."); return;
    }
    if (!remoteApi.acknowledge(command.id, "Executing", "Dispositivo listo para ejecutar la solicitud.")) return;
    if (!remoteApi.persistExecuting(command.id)) {
      remoteApi.acknowledge(command.id, "Unknown", "No se pudo registrar el identificador antes de la accion.");
      return;
    }
    if (command.action == "power_press") {
      servoPressHoldMs = command.durationMs;
      activeRemoteCommand = command.id; activeRemoteServo = true; servoStartPress();
      addHistory(String(millis() / 1000) + " s - Pulsacion remota iniciada");
      return;
    }
    const bool sent = sendMagicPacketRemote();
    if (sent) {
      if (remoteApi.acknowledge(command.id, "Completed", "Magic Packet enviado; disponibilidad de la PC sin verificar.")) remoteApi.persistFinished(command.id);
      addHistory(String(millis() / 1000) + " s - Magic Packet remoto enviado; PC sin verificar");
    } else {
      if (remoteApi.acknowledge(command.id, "Failed", "No se confirmo el envio UDP.")) remoteApi.persistFinished(command.id);
    }
  });
  remoteApi.begin();
  mqttWakeClient.begin();
  if (!configured()) {
    WiFi.mode(WIFI_OFF);
    Serial.println("Sin una configuración NVS válida. Mantén presionado BOOT durante 2 segundos para habilitar el portal local.");
  }
  else {
    WiFi.mode(WIFI_STA); WiFi.begin(prefs.getString("ssid").c_str(), prefs.getString("wifi").c_str());
    beginServerIfNeeded();
    Serial.println("Conectando a Wi-Fi guardado; credenciales omitidas.");
  }
  setupRoutes();
  Serial.println("Servo GPIO13 inicializado sin mover ni activar PWM.");
}

void loop() {
  updateSetupButton();
  expireSetupAccessIfNeeded();
  if (serverStarted) server.handleClient();
  updateServo();
  const bool connected = configured() && WiFi.status() == WL_CONNECTED;
  if (connected && !connectionWasUp) {
    Serial.print("Wi-Fi conectado. IP de Remote PC: "); Serial.println(WiFi.localIP());
  } else if (!connected && connectionWasUp) {
    Serial.println("Wi-Fi desconectado; reintentando conexión automáticamente.");
  }
  if (!connected && connectionWasUp) remoteApi.connectionInterrupted();
  connectionWasUp = connected;
  if (configured() && WiFi.status() != WL_CONNECTED && uint32_t(millis() - lastReconnect) >= 15000) {
    lastReconnect = millis(); WiFi.disconnect(); WiFi.begin(prefs.getString("ssid").c_str(), prefs.getString("wifi").c_str());
  }
  mqttWakeClient.loop(connected, [](const String& commandId, uint64_t publishedAt, uint64_t receivedAt) {
    remoteApi.requestImmediatePoll(commandId, publishedAt, receivedAt);
  });
  if (mqttWakeClient.disconnectCount() != observedMqttDisconnectCount) {
    observedMqttDisconnectCount = mqttWakeClient.disconnectCount();
    remoteApi.connectionInterrupted();
  }
  remoteApi.setMqttStatus(mqttWakeClient.connected(), mqttWakeClient.reconnectDelayMs());
  remoteApi.loop(connected, servoStage != ServoStage::Idle, String(static_cast<int>(esp_reset_reason())));
  esp_task_wdt_reset(); delay(2);
}

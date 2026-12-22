"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { RemoteCommand } from "@/lib/schemas";

type DashboardState = {
  deviceOnline: boolean;
  lastSeen: number | null;
  heartbeat: { firmware?: string; uptimeSeconds?: number; rssi?: number; ip?: string; resetReason?: string; mqtt?: { connected?: boolean; reconnectDelayMs?: number; wakeCommandId?: string; wakeReceivedAt?: number } } | null;
  computerState: "Encendida confirmada" | "Esperando arranque" | "Sin respuesta" | "Apagado solicitado" | "Desconocido";
  windows: { lastSeen?: number; uptimeSeconds?: number; batteryPercent?: number | null; onAcPower?: boolean | null } | null;
  windowsOnline: boolean;
  commands: (RemoteCommand & { events: { status: string; at: number; key: string; message?: string }[]; totalDurationMs: number; finalResult: string })[];
};

type Props = { email: string; displayName: string; signOutAction: () => Promise<void> };

export function Dashboard({ email, displayName, signOutAction }: Props) {
  const [state, setState] = useState<DashboardState | null>(null);
  const [csrf, setCsrf] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [durationMs, setDurationMs] = useState(1500);
  const [customDuration, setCustomDuration] = useState(false);
  const isOnline = useSyncExternalStore(subscribeOnline, getOnline, () => true);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const retryKey = useRef("");

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let waitMs = 120_000;
    let inFlight = false;
    const refresh = async () => {
      if (stopped || inFlight || document.visibilityState !== "visible") return schedule(300_000);
      inFlight = true;
      try {
        let token = csrf;
        if (!token) {
          const csrfResponse = await fetch("/api/security/csrf", { cache: "no-store" });
          if (!csrfResponse.ok) throw new Error("No se pudo validar la sesión.");
          token = (await csrfResponse.json() as { token: string }).token;
          if (!stopped) setCsrf(token);
        }
        const response = await fetch("/api/status", { cache: "no-store" });
        if (!response.ok) throw new Error(response.status === 401 ? "La sesión expiró." : "El servicio no está disponible.");
        const value = await response.json() as DashboardState;
        if (!stopped) { setState(value); setError(""); }
        waitMs = 120_000;
        schedule(waitMs * (0.85 + Math.random() * 0.3));
      } catch (reason) {
        if (!stopped) setError(reason instanceof Error ? reason.message : "Error de conexión.");
        waitMs = Math.min(Math.max(waitMs * 2, 120_000), 300_000);
        schedule(waitMs * (0.85 + Math.random() * 0.3));
      } finally { inFlight = false; }
    };
    const schedule = (delay: number) => { if (!stopped) timer = setTimeout(refresh, delay); };
    const visibility = () => { if (document.visibilityState === "visible") { clearTimeout(timer); void refresh(); } };
    document.addEventListener("visibilitychange", visibility);
    void refresh();
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", visibility); };
  }, [csrf]);

  const submitCommand = useCallback(async (action: "power_press" | "wol") => {
    if (action === "power_press" && (!Number.isInteger(durationMs) || durationMs < 500 || durationMs > 3000)) { setError("La duracion debe estar entre 500 y 3000 ms."); return; }
    if (!window.confirm(action === "power_press"
      ? ((!state || state.computerState === "Desconocido" || state.computerState === "Sin respuesta") ? `Estado de Windows: ${state?.computerState ?? "Desconocido"}. La ausencia de heartbeat no confirma que esté apagada. Si ya está encendida, pulsar puede suspenderla o cambiar su estado. Se permite una pulsación cada 10 minutos. ¿Continuar con ${durationMs} ms?` : `Confirmar pulsación física de ${durationMs} ms. Se permite una cada 10 minutos.`)
      : "¿Enviar ahora una solicitud Wake-on-LAN? El envío no confirma que Windows despierte.")) return;
    if (!csrf) { setError("La protección de sesión todavía se está preparando."); return; }
    if (!retryKey.current) retryKey.current = crypto.randomUUID();
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/commands", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ action, idempotencyKey: retryKey.current, ...(action === "power_press" ? { durationMs } : {}) }),
      });
      const result = await response.json() as { error?: string; wakeTransport?: "mqtt" | "https_polling" };
      if (response.status === 409 && result.error === "idempotency_uncertain") retryKey.current = "";
      if (!response.ok) throw new Error(commandError(result.error));
      retryKey.current = "";
      setError(result.wakeTransport === "mqtt" ? "Aviso MQTT enviado; la orden se reclamará por HTTPS autenticado. Aún no confirma la ejecución." : "Comando aceptado; espera al siguiente sondeo HTTPS. Aún no confirma la ejecución.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo enviar el comando.");
    } finally { setBusy(false); }
  }, [csrf, durationMs, state]);

  const cancelCommand = async (command: RemoteCommand) => {
    if (!csrf) return;
    try {
      const response = await fetch(`/api/commands/${command.id}/cancel`, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: "{}",
      });
      if (!response.ok) throw new Error("El comando ya no está pendiente o no se pudo cancelar.");
      setError("Comando pendiente cancelado.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No se pudo cancelar."); }
  };

  return (
    <main className={`app-shell ${theme}`}>
      <header className="app-header">
        <Link className="wordmark" href="/" aria-label="Remote PC inicio"><span className="wordmark-icon"><PowerIcon /></span><span>Remote PC</span></Link>
        <div className="header-actions">
          <button className="icon-button" aria-label="Cambiar tema" onClick={() => setTheme(theme === "light" ? "dark" : "light")}><ThemeIcon dark={theme === "dark"} /></button>
          <form action={signOutAction}><button className="profile-button" type="submit" title={email}><span>{initials(displayName || email)}</span></button></form>
        </div>
      </header>
      {!isOnline && <div className="offline-banner" role="status">Sin Internet. Las acciones remotas no están disponibles; no se guardan para ejecutarse después.</div>}
      <section className="welcome-row">
        <div><p className="eyebrow">PANEL PERSONAL</p><h1>Hola{displayName ? `, ${displayName.split(" ")[0]}` : ""}.</h1><p className="muted">El estado físico se confirma con respuestas del dispositivo.</p></div>
        <div className={`device-chip ${state?.deviceOnline ? "is-online" : ""}`}><span className="status-dot" />{state?.deviceOnline ? "ESP32 conectada" : "ESP32 sin comunicación"}</div>
      </section>

      <section className="hero-grid" aria-label="Equipo">
        <article className="glass-card pc-card">
          <div className="card-kicker">COMPUTADORA</div>
          <div className="pc-layout"><div className="pc-icon"><LaptopIcon /></div><div><h2>Windows PC</h2><p className="muted">Windows</p></div></div>
          <div className="pc-state"><span className="state-orb" /><div><strong>{state?.computerState ?? "Desconocido"}</strong><p>Heartbeats autenticados confirman actividad. La ausencia de heartbeat nunca confirma apagado.</p></div></div>
          <div className="action-stack">
            <label className="duration-picker">Duracion de pulsacion<select aria-label="Duracion de pulsacion" value={customDuration ? "custom" : durationMs} onChange={(event) => { if (event.target.value === "custom") setCustomDuration(true); else { setCustomDuration(false); setDurationMs(Number(event.target.value)); } }}>{[500, 1000, 1500, 2000].map((value) => <option key={value} value={value}>{value} ms</option>)}<option value="custom">Personalizado</option></select>{customDuration && <input aria-label="Duracion personalizada en milisegundos" type="number" inputMode="numeric" min={500} max={3000} step={1} value={durationMs} onChange={(event) => setDurationMs(Number(event.target.value))} />}</label>
            <button className="button button-primary" disabled={!state?.deviceOnline || busy || !isOnline || state?.windowsOnline || state?.computerState === "Encendida confirmada"} onClick={() => submitCommand("power_press")}><PowerIcon /> Encendido fisico <span className="button-caption">SG90 · {durationMs} ms tras llegar a pulsacion</span></button>
            <button className="button button-secondary" disabled={!state?.deviceOnline || busy || !isOnline} onClick={() => submitCommand("wol")}><SignalIcon /> Wake-on-LAN <span className="button-caption">Alternativa · PC sin verificar</span></button>
          </div>
          {error && <p className="inline-message" role="status">{error}</p>}
          <div className="card-footnote">Los comandos caducan rápidamente y requieren confirmación. No se repiten automáticamente.</div>
        </article>

        <div className="side-stack">
          <article className="glass-card status-card">
            <div className="card-title-row"><div><div className="card-kicker">DISPOSITIVO</div><h2>ESP32 DevKit V1</h2></div><span className={`mini-status ${state?.deviceOnline ? "good" : ""}`}>{state?.deviceOnline ? "En línea" : "Desconectada"}</span></div>
            <div className="metric-list">
              <Metric label="Último heartbeat" value={state?.lastSeen ? relativeTime(state.lastSeen) : "Sin datos"} />
              <Metric label="Wi-Fi RSSI" value={state?.heartbeat?.rssi != null ? `${state.heartbeat.rssi} dBm` : "Sin datos"} />
              <Metric label="Firmware" value={state?.heartbeat?.firmware ?? "Sin datos"} />
              <Metric label="MQTT/TLS" value={state?.heartbeat?.mqtt?.connected ? "Conectado" : "Desconectado o sin configurar"} />
              <Metric label="MQTT próximo intento" value={state?.heartbeat?.mqtt?.reconnectDelayMs != null ? `${state.heartbeat.mqtt.reconnectDelayMs} ms` : "Sin datos"} />
              <Metric label="Último aviso MQTT" value={state?.heartbeat?.mqtt?.wakeReceivedAt ? formatTimestamp(state.heartbeat.mqtt.wakeReceivedAt) : "Sin datos"} />
              <Metric label="Windows heartbeat" value={state?.windows?.lastSeen ? formatTimestamp(state.windows.lastSeen) : "Sin datos"} />
              <Metric label="Windows uptime" value={state?.windows?.uptimeSeconds != null ? duration(state.windows.uptimeSeconds) : "Sin datos"} />
              <Metric label="Bateria / cargador" value={state?.windows?.batteryPercent != null ? `${state.windows.batteryPercent}% / ${state.windows.onAcPower ? "CA" : "bateria"}` : "Sin datos"} />
            </div>
            <div className="card-footnote">Voltaje y corriente no se miden: esta placa no tiene sensor dedicado.</div>
          </article>
          <article className="glass-card shortcut-card">
            <div className="card-kicker">ACCESOS</div>
            <a className="shortcut" href="https://remotedesktop.google.com/access" target="_blank" rel="noreferrer"><span className="shortcut-icon"><ScreenIcon /></span><span><strong>Chrome Remote Desktop</strong><small>Administrar Windows después del encendido</small></span><ArrowIcon /></a>
            <a className="shortcut" href="https://home.google.com/" target="_blank" rel="noreferrer"><span className="shortcut-icon"><HomeIcon /></span><span><strong>Google Home</strong><small>Acceso a la aplicación del enchufe</small></span><ArrowIcon /></a>
          </article>
        </div>
      </section>

      <section className="lower-grid">
        <article className="glass-card calibration-card">
          <div className="card-title-row"><div><div className="card-kicker">CALIBRACIÓN</div><h2>Prueba local del SG90</h2></div><span className="local-only">Solo LAN</span></div>
          <p className="muted">La calibración y el movimiento manual siguen limitados al dashboard local de la ESP32. La API remota rechaza comandos de calibración.</p>
          <div className="calibration-summary"><div className="servo-visual"><ServoIcon /></div><div><strong>GPIO13 · 50 Hz</strong><small>0–90° · PWM liberado al terminar</small></div></div>
          <div className="notice subtle">Abre la IP local mostrada en el monitor serial cuando el celular esté conectado al Wi-Fi de casa. No uses calibración remota.</div>
        </article>
        <article className="glass-card history-card">
          <div className="card-title-row"><div><div className="card-kicker">ACTIVIDAD</div><h2>Comandos recientes</h2></div><span className="history-count">{state?.commands.length ?? 0} / 200</span></div>
          {!state ? <p className="muted">Cargando estado...</p> : state.commands.length === 0 ? <p className="muted">No hay comandos registrados.</p> : <ul className="command-list">{state.commands.map((command) => <li key={command.id} className="command-item"><details className="task-details"><summary><div className="command-mark"><CommandIcon action={command.action} /></div><div className="command-info"><strong>{actionName(command.action)}</strong><small>{formatTimestamp(command.createdAt)} / {formatDuration(command.totalDurationMs)}</small></div><span className={`command-state state-${command.status.toLowerCase()}`}>{command.status}</span></summary><div className="task-result">Resultado: {command.finalResult}</div>{command.mqttReceiveLatencyMs != null && <div className="task-result">MQTT recibido en {command.mqttReceiveLatencyMs} ms; sondeo HTTPS {command.receivedAt && command.mqttReceivedAt ? `${Math.max(0, command.receivedAt - command.mqttReceivedAt)} ms después` : "pendiente"}. {command.mqttDispatchLatencyMs != null ? `Despacho hasta Executing: ${command.mqttDispatchLatencyMs} ms.` : "Ejecución aún no confirmada."}</div>}<ol className="task-timeline">{command.events.map((event) => <li key={event.key}><time dateTime={new Date(event.at).toISOString()}>{formatTimestamp(event.at)}</time><strong>{event.status}</strong>{event.message && <span>{event.message}</span>}</li>)}</ol>{command.status === "Pending" && <button className="text-button" onClick={() => cancelCommand(command)}>Cancelar</button>}</details></li>)}</ul>}
        </article>
      </section>
      <footer className="app-footer"><span>Sesión autorizada para {email}</span><span>Remote PC · Windows: {state?.computerState ?? "Desconocido"}</span></footer>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) { return <div className="metric"><span>{label}</span><strong>{value}</strong></div>; }
function subscribeOnline(callback: () => void) { window.addEventListener("online", callback); window.addEventListener("offline", callback); return () => { window.removeEventListener("online", callback); window.removeEventListener("offline", callback); }; }
function getOnline() { return navigator.onLine; }
function initials(value: string) { return value.split(/[ @.]/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join(""); }
function relativeTime(value: number) { const seconds = Math.max(0, Math.floor((Date.now() - value) / 1000)); return seconds < 10 ? "Ahora" : seconds < 60 ? `Hace ${seconds} s` : `Hace ${Math.floor(seconds / 60)} min`; }
function formatTimestamp(value: number) { return new Date(value).toLocaleString(undefined, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }); }
function formatDuration(value: number) { return value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(1)} s`; }
function duration(value: number) { const hours = Math.floor(value / 3600); const minutes = Math.floor(value % 3600 / 60); return hours ? `${hours} h ${minutes} min` : `${minutes} min`; }
function actionName(action: RemoteCommand["action"]) { return action === "power_press" ? "Encendido físico" : "Wake-on-LAN"; }
function commandError(error?: string) { return ({ device_offline: "La ESP32 no está conectada; no se encoló el comando.", power_press_active: "Hay una solicitud física reciente o incierta. El servidor bloquea nuevas pulsaciones durante un máximo de 10 minutos.", computer_online: "Windows reportó actividad reciente; la pulsación se bloqueó.", rate_limited: "Se alcanzó el límite de solicitudes. Espera un minuto.", unauthorized: "La sesión expiró.", idempotency_uncertain: "Una solicitud anterior quedó en estado incierto y no se repitió. Revisa el historial antes de confirmar una nueva acción.", service_unavailable: "No se pudo confirmar la respuesta del servicio; la orden podría haberse guardado. Revisa el historial antes de volver a intentarlo." } as Record<string, string>)[error ?? ""] ?? "No se aceptó el comando."; }

function PowerIcon() { return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="M12 3v9m-6.36-5.36a9 9 0 1 0 12.72 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>; }
function ThemeIcon({ dark }: { dark: boolean }) { return dark ? <svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.7"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg> : <svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="M20.2 15.4A8.6 8.6 0 0 1 8.6 3.8 8.8 8.8 0 1 0 20.2 15.4Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>; }
function LaptopIcon() { return <svg aria-hidden="true" viewBox="0 0 48 48" fill="none"><rect x="8" y="8" width="32" height="24" rx="3" stroke="currentColor" strokeWidth="2"/><path d="M4 37h40l-3 4H7l-3-4Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="M18 37h12" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>; }
function SignalIcon() { return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="M3 9a13 13 0 0 1 18 0M6 12a9 9 0 0 1 12 0m-9 3a4.5 4.5 0 0 1 6 0M12 19h.01" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>; }
function ScreenIcon() { return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="13" rx="2" stroke="currentColor" strokeWidth="1.7"/><path d="M8 21h8m-4-4v4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>; }
function HomeIcon() { return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1V10Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>; }
function ArrowIcon() { return <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><path d="M6 14 14 6M6 6h8v8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
function ServoIcon() { return <svg aria-hidden="true" viewBox="0 0 48 48" fill="none"><path d="M16 13h16l5 5v19H11V18l5-5Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/><path d="M18 13V8h12v5M24 8V4m0 0-8 4m8-4 8 4M18 23h12m-6-5v10m-8 0h16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/><circle cx="24" cy="30" r="4" stroke="currentColor" strokeWidth="1.7"/></svg>; }
function CommandIcon({ action }: { action: RemoteCommand["action"] }) { return action === "power_press" ? <PowerIcon /> : <SignalIcon />; }

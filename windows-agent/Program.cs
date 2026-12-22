using System.Management;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Hosting;

if (args is ["--self-test"]) return SelfTest();
var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options => options.ServiceName = "Remote PC Windows Agent");
builder.Services.AddHostedService<HeartbeatWorker>();
await builder.Build().RunAsync();
return 0;

static int SelfTest()
{
    var message = "device-001\n1790000000\n00112233445566778899aabbccddeeff\n{}";
    var signature = Convert.ToHexString(HMACSHA256.HashData(Convert.FromHexString(new string('1', 64)), Encoding.UTF8.GetBytes(message))).ToLowerInvariant();
    if (signature != "e39e2466b9d8d40f4b22597da5982577024ebb797a6ff83e5c8a75b88a848fde" ||
        !HeartbeatEndpoint.IsAllowed("https://example.vercel.app/api/windows/heartbeat") ||
        HeartbeatEndpoint.IsAllowed("http://example.vercel.app/api/windows/heartbeat") ||
        HeartbeatEndpoint.IsAllowed("https://example.vercel.app/api/other") ||
        HeartbeatEndpoint.IsAllowed("https://user:pass@example.vercel.app/api/windows/heartbeat")) return 1;
    Console.WriteLine("Windows agent self-test passed (HMAC encoding and HTTPS endpoint validation)."); return 0;
}

record AgentConfig(string DeviceId, string EncryptedSecret, int SecretFormatVersion, string HeartbeatUrl);
record Heartbeat(string Kind, string AgentVersion, string BootId, long UptimeSeconds, int? BatteryPercent, bool? OnAcPower);

static class HeartbeatEndpoint
{
    public static bool IsAllowed(string? value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri) &&
        uri.Scheme == Uri.UriSchemeHttps &&
        uri.UserInfo.Length == 0 && uri.Query.Length == 0 && uri.Fragment.Length == 0 &&
        uri.AbsolutePath == "/api/windows/heartbeat";
}

sealed class HeartbeatWorker(ILogger<HeartbeatWorker> logger) : BackgroundService
{
    private static readonly HttpClient Client = new() { Timeout = TimeSpan.FromSeconds(12) };
    private readonly string _bootId = GetBootId();
    private AgentConfig? _config;
    private byte[]? _secret;
    private ManagementEventWatcher? _shutdownWatcher;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            var encryptedConfig = JsonSerializer.Deserialize<AgentConfig>(await File.ReadAllTextAsync(@"C:\ProgramData\RemotePC\agent.json", stoppingToken));
            if (encryptedConfig is null) throw new InvalidDataException("Windows agent local configuration is invalid.");
            if (encryptedConfig.SecretFormatVersion != 1) throw new InvalidDataException("Windows agent credential format is outdated; re-provision using the existing Vercel secret.");
            if (!HeartbeatEndpoint.IsAllowed(encryptedConfig.HeartbeatUrl))
                throw new InvalidDataException("Windows agent heartbeat URL must be an HTTPS /api/windows/heartbeat endpoint.");
            _config = encryptedConfig;
            _secret = ProtectedData.Unprotect(Convert.FromBase64String(encryptedConfig.EncryptedSecret), null, DataProtectionScope.LocalMachine);
            try
            {
                _shutdownWatcher = new ManagementEventWatcher(new WqlEventQuery("SELECT * FROM Win32_ComputerShutdownEvent"));
                _shutdownWatcher.EventArrived += async (_, _) =>
                {
                    try { await SendAsync("shutdown", stoppingToken); }
                    catch (Exception error) { logger.LogDebug("Shutdown notification missed ({ErrorType}).", error.GetType().Name); }
                };
                _shutdownWatcher.Start();
            }
            catch (Exception error) { logger.LogWarning("Shutdown event watcher unavailable ({ErrorType}); heartbeat reporting continues.", error.GetType().Name); }
            var delaySeconds = 30;
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await SendAsync("heartbeat", stoppingToken);
                    delaySeconds = 30;
                }
                catch (Exception) when (!stoppingToken.IsCancellationRequested)
                {
                    delaySeconds = delaySeconds == 30 ? 5 : Math.Min(delaySeconds * 2, 120);
                    logger.LogWarning("Windows heartbeat unavailable; retrying with bounded backoff after {DelaySeconds} seconds.", delaySeconds);
                }
                await Task.Delay(TimeSpan.FromSeconds(delaySeconds), stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        catch (Exception error)
        {
            logger.LogError("Windows agent stopped: {ErrorType}", error.GetType().Name);
            Environment.ExitCode = 1;
            throw;
        }
    }

    private async Task SendAsync(string kind, CancellationToken token)
    {
        if (_config is null || _secret is null) return;
        var status = new PowerStatus(); int? battery = null; bool? ac = null;
        if (GetSystemPowerStatus(out status)) { ac = status.ACLineStatus switch { 0 => false, 1 => true, _ => null }; battery = status.BatteryLifePercent is <= 100 ? status.BatteryLifePercent : null; }
        var payload = new Heartbeat(kind, "1.0.0", _bootId, Environment.TickCount64 / 1000, battery, ac);
        var body = JsonSerializer.Serialize(payload, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        var timestamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(); var nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        var canonical = $"{_config.DeviceId}\n{timestamp}\n{nonce}\n{body}";
        var signature = Convert.ToHexString(HMACSHA256.HashData(_secret, Encoding.UTF8.GetBytes(canonical))).ToLowerInvariant();
        using var request = new HttpRequestMessage(HttpMethod.Post, _config.HeartbeatUrl) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        request.Headers.Add("X-Windows-Device-Id", _config.DeviceId); request.Headers.Add("X-Windows-Timestamp", timestamp);
        request.Headers.Add("X-Windows-Nonce", nonce); request.Headers.Add("X-Windows-Signature", signature);
        using var response = await Client.SendAsync(request, token); response.EnsureSuccessStatusCode();
    }

    public override void Dispose() { _shutdownWatcher?.Stop(); _shutdownWatcher?.Dispose(); if (_secret is not null) CryptographicOperations.ZeroMemory(_secret); base.Dispose(); }
    private static string GetBootId()
    {
        using var searcher = new ManagementObjectSearcher("SELECT LastBootUpTime FROM Win32_OperatingSystem");
        var raw = searcher.Get().Cast<ManagementObject>().First()["LastBootUpTime"]?.ToString() ?? throw new InvalidOperationException("Boot time unavailable");
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw))).ToLowerInvariant()[..32];
    }
    [StructLayout(LayoutKind.Sequential)] private struct PowerStatus { public byte ACLineStatus; public byte BatteryFlag; public byte BatteryLifePercent; public byte SystemStatusFlag; public uint BatteryLifeTime; public uint BatteryFullLifeTime; }
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetSystemPowerStatus(out PowerStatus status);
}

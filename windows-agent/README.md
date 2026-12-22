# Optional Windows heartbeat agent (experimental)

The .NET worker reports authenticated heartbeat telemetry over HTTPS only: agent version, boot identifier, uptime and best-effort battery/AC fields. It does not accept remote commands, read personal files, capture screen/audio/video or control the servo. Missing heartbeats mean unknown/not responding, not confirmed shutdown.

## Important Windows policy limitation

Smart App Control or an organization-managed Windows Application Control policy can block unsigned/private executables. Do not disable or bypass those controls and do not switch to PowerShell/Task Scheduler to evade them. Microsoft does not guarantee an individual allow decision for every submitted file. Obtain an authorized execution path before installing this optional service.

## Build and test only

```powershell
dotnet build windows-agent/RemotePcWindowsAgent.csproj -c Release
dotnet run --project windows-agent/RemotePcWindowsAgent.csproj -c Release --no-build -- --self-test
powershell -NoProfile -File windows-agent/test-provision-secret.ps1
powershell -NoProfile -File windows-agent/test-install-acl.ps1
```

These commands do not install or start a service. The installer uses `NT AUTHORITY\LocalService`, sets a protected Program Files path with LocalService read/execute access and configures service recovery. It leaves the service stopped. Review its script and ACL on your own Windows system before use.

## Provision and install

Configure your own `REMOTE_PC_WINDOWS_DEVICE_ID` and `REMOTE_PC_WINDOWS_DEVICE_SECRET` in your own private Vercel environment. Generate a separate 32-byte HMAC secret. Configure your own endpoint in the local provisioner as `https://<your-project>.vercel.app/api/windows/heartbeat`.

The provisioner asks for device ID and endpoint visibly, then requests the secret using hidden input. It decodes the 64 hex characters to 32 raw key bytes and protects them with machine-scope DPAPI under `C:\ProgramData\RemotePC\agent.json`. SYSTEM/Administrators have full control; LocalService has read-only access. Machine-scope DPAPI is not per-user isolation; filesystem ACLs restrict access to ciphertext.

After confirming policy authorization, run the installer from elevated PowerShell with a Release executable. It creates an Automatic LocalService service but deliberately does not start it. Verify the binary signature/hash, install path, ACL and service registration first. Start it only by an explicit local operator action and verify heartbeat/telemetry in your own deployment. Uninstallation is available via `uninstall-service.ps1`; review the script first. No production account or device has been provisioned by this repository.

The service runs before user sign-in. Battery/charger fields may be null when the system API cannot provide them. Shutdown notification is best-effort and is not proof that shutdown completed.

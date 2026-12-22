# Providers, quotas and costs

This project can be self-hosted with Vercel, Upstash Redis and EMQX Serverless. Provider plan limits, pricing, eligibility, regions and free allowances change; check the provider console and current official terms before deployment. A free allowance is not unlimited or an SLA, and quota exhaustion can pause requests or devices.

Checked against the providers' public pages on 2026-12-21; these are advertised allowances, not an inspection of any deployment account:

| Provider | Publicly advertised free allowance | Important boundary |
|---|---:|---|
| Vercel Hobby | 1,000,000 function invocations/month; 360 GB-hours provisioned memory; 4 active CPU-hours | Exceeding Hobby allowances can pause functions/usage until the quota resets. |
| Upstash Redis Free | 500,000 commands/month; 250 MB; 10 GB bandwidth | Redis calls inside scripts are separately counted according to Upstash billing documentation. |
| EMQX Serverless | 1,000,000 session-minutes/month; 1 GB traffic; 1,000,000 rule actions | Usage beyond the free allowance can be billed unless spend controls stop the deployment. Keep `$0` spend limit if no paid usage is allowed. |

Official links: [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Upstash Redis pricing](https://upstash.com/pricing/redis), [Upstash billing](https://upstash.com/docs/redis/overall/billing), [EMQX pricing](https://www.emqx.com/en/pricing), [EMQX spend limit](https://docs.emqx.com/en/cloud/latest/deployments/spend_limit.html).

## Static example

For an always-connected ESP32 using 290–310 s HTTPS fallback, a Windows agent heartbeat every 30 s and one visible dashboard tab reading every 120 s, the implementation's 30-day estimate is about 116,640 Vercel function requests and 401,760 Upstash commands before user actions. Reproduce it with:

```powershell
node scripts/usage-estimate.mjs 300 120 30
```

This is arithmetic from assumed intervals, not observed account usage. User actions, retries, extra browser tabs, command-triggered polls and provider accounting can change totals. A continuously connected ESP32 is about 43,200 session-minutes per 30-day month before publisher connections. Check real usage in each provider console. MQTT is a wake hint; Vercel does not keep a server function continuously open for the device.

Do not enable billing or enter payment details if your requirement is zero spend. If a provider pauses at quota, prefer graceful unavailability and local fallback over an automatic paid upgrade.

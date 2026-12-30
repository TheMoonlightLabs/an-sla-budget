# SLA & Error Budget Calculator (`sla-budget`)

A lightweight Cloudflare Worker utility for SREs and backend engineers to compute availability budgets, request failure allowances, multi-window burn-rate alerts, and composite serial/parallel SLOs.

## Endpoints

- `GET /` — Responsive dark/light interactive calculator UI.
- `GET /health` — Health check returning `{"ok":true}`.
- `POST /api/calculate` — Computes error budget, downtime periods, burn-rate thresholds, and composite availability.

### Example API Request

```bash
curl -X POST https://<worker-url>/api/calculate \
  -H 'Content-Type: application/json' \
  -d '{"slo":99.95,"windowDays":30,"rps":250,"serialDeps":3,"parallelReplicas":2}'
```
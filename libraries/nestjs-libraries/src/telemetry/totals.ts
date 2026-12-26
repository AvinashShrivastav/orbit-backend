import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace-base';
import { SpanKind } from '@opentelemetry/api';

// Hourly totals of requests, agent tool calls and background jobs, kept in Redis for a week.
// Traces are sampled and searched in Grafana; these totals count everything and feed Orbit's own screen.
const KEEP_SECONDS = 8 * 24 * 3600;
const LIMITS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 600000];
const SEP = '\u0001';
export type TotalKind = 'request' | 'tool' | 'job';
const hourKey = (at: number) => `orbit:totals:${new Date(at).toISOString().slice(0, 13)}`;

// loaded late: importing Redis before tracing starts would leave Redis calls untraced
// (a relative path, because the build does not rewrite the short name here)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const redis = async () => require('../redis/redis.service').ioRedis as any;

const describe = (span: ReadableSpan): { kind: TotalKind; name: string; failed: boolean } | null => {
  const a = span.attributes;
  if (span.name.startsWith('orbit.tool.')) {
    return { kind: 'tool', name: String(a['orbit.tool'] ?? span.name.slice(11)), failed: span.status.code === 2 || (!!a['orbit.status'] && a['orbit.status'] !== 'ok') };
  }
  if (span.name.startsWith('orbit.activity.')) {
    return { kind: 'job', name: String(a['orbit.activity'] ?? span.name.slice(15)), failed: span.status.code === 2 };
  }
  // only matched routes: raw addresses could hold ids or tokens
  if (span.kind === SpanKind.SERVER && a['http.route']) {
    return { kind: 'request', name: `${a['http.request.method'] ?? a['http.method'] ?? ''} ${a['http.route']}`.trim(), failed: Number(a['http.response.status_code'] ?? a['http.status_code'] ?? 0) >= 500 };
  }
  return null;
};

export class TotalsProcessor implements SpanProcessor {
  private _pending = new Map<string, number>();

  constructor() {
    setInterval(() => this.forceFlush().catch(() => {}), 15000).unref();
  }

  onStart() {}

  onEnd(span: ReadableSpan) {
    try {
      const d = describe(span);
      if (!d) return;
      const ms = span.duration[0] * 1000 + span.duration[1] / 1e6;
      const bucket = LIMITS.findIndex((l) => ms <= l);
      const base = `${hourKey(Date.now())}${SEP}${d.kind}${SEP}${d.name}${SEP}`;
      this._add(`${base}${bucket < 0 ? LIMITS.length - 1 : bucket}`);
      if (d.failed) this._add(`${base}f`);
    } catch {
      /* never let telemetry break the app */
    }
  }

  private _add(id: string) {
    // a safety cap while Redis is away
    if (this._pending.size < 5000 || this._pending.has(id)) {
      this._pending.set(id, (this._pending.get(id) || 0) + 1);
    }
  }

  async forceFlush() {
    if (!this._pending.size) return;
    const batch = this._pending;
    this._pending = new Map();
    try {
      const pipe = (await redis()).pipeline();
      const keys = new Set<string>();
      for (const [id, n] of batch) {
        const cut = id.indexOf(SEP);
        const key = id.slice(0, cut);
        keys.add(key);
        pipe.hincrby(key, id.slice(cut + 1), n);
      }
      keys.forEach((key) => pipe.expire(key, KEEP_SECONDS));
      await pipe.exec();
    } catch (err) {
      console.log('telemetry totals could not be saved', (err as Error)?.message);
    }
  }

  shutdown() {
    return this.forceFlush();
  }
}

type Row = { kind: TotalKind; name: string; count: number; failed: number; p95: number };

export const readTotals = async (hours: number) => {
  const now = Date.now();
  const times = Array.from({ length: hours }, (_, i) => now - (hours - 1 - i) * 3600e3);
  const client = await redis();
  const pipe = client.pipeline();
  times.forEach((t) => pipe.hgetall(hourKey(t)));
  const hashes: Record<string, string>[] = ((await pipe.exec()) || []).map((r: any) => r[1] || {});

  const rows = new Map<string, Row & { buckets: number[] }>();
  const series = times.map((t) => ({ at: new Date(t).toISOString().slice(0, 13) + ':00:00Z', request: 0, tool: 0, job: 0, failed: 0 }));
  hashes.forEach((hash, i) => {
    for (const [field, raw] of Object.entries(hash)) {
      const [kind, name, what] = field.split(SEP) as [TotalKind, string, string];
      const n = Number(raw);
      const id = kind + SEP + name;
      const row = rows.get(id) || { kind, name, count: 0, failed: 0, p95: 0, buckets: LIMITS.map(() => 0) };
      if (what === 'f') {
        row.failed += n;
        series[i].failed += n;
      } else {
        row.count += n;
        row.buckets[Number(what)] += n;
        series[i][kind] += n;
      }
      rows.set(id, row);
    }
  });
  return {
    series,
    rows: [...rows.values()]
      .map(({ buckets, ...row }) => {
        let seen = 0;
        const at = buckets.findIndex((n) => (seen += n) >= row.count * 0.95);
        // an upper bound: 95% of calls finished within this many milliseconds
        return { ...row, p95: LIMITS[Math.max(0, at)] };
      })
      .sort((a, b) => b.count - a.count),
  };
};

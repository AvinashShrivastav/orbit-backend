import { SpanKind, context, trace } from '@opentelemetry/api';
import type { Attributes, Context } from '@opentelemetry/api';
import { NodeSDK } from '@opentelemetry/sdk-node';
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  SamplingDecision,
  TraceIdRatioBasedSampler,
} from '@opentelemetry/sdk-trace-base';
import type {
  ReadableSpan,
  Sampler,
  SamplingResult,
  SpanExporter,
} from '@opentelemetry/sdk-trace-base';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import {
  ExpressInstrumentation,
  ExpressLayerType,
} from '@opentelemetry/instrumentation-express';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { PrismaInstrumentation } from '@prisma/instrumentation';
import { WorkflowClient } from '@temporalio/client';
import { TotalsProcessor } from '@gitroom/nestjs-libraries/telemetry/totals';
import { scrubSecrets } from '@gitroom/nestjs-libraries/sentry/initialize.sentry';

// Traces go to any OTLP endpoint (Grafana Cloud, Tempo, Jaeger...). Off unless
// OTEL_EXPORTER_OTLP_ENDPOINT is set; OTEL_SDK_DISABLED=true also turns it off.
// The exporter reads OTEL_EXPORTER_OTLP_ENDPOINT and OTEL_EXPORTER_OTLP_HEADERS itself.
export const telemetryEnabled = () =>
  !!process.env.OTEL_EXPORTER_OTLP_ENDPOINT &&
  process.env.OTEL_SDK_DISABLED !== 'true';

const sampleRatio = () => {
  const ratio = Number(process.env.OTEL_TRACES_SAMPLE_RATIO);
  return Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : 0.1;
};

// agent tool calls (POST /mcp) are always kept, health checks and the idle
// MCP stream never, and everything else follows a ratio so the free tier lasts
class OrbitSampler implements Sampler {
  private _fallback = new ParentBasedSampler({
    root: new TraceIdRatioBasedSampler(sampleRatio()),
  });

  shouldSample(
    ctx: Context,
    traceId: string,
    spanName: string,
    spanKind: SpanKind,
    attributes: Attributes,
    links: any[]
  ): SamplingResult {
    if (spanName.startsWith('orbit.')) {
      return { decision: SamplingDecision.RECORD_AND_SAMPLED };
    }
    // database, Redis and outgoing HTTP calls are only worth keeping inside a
    // request, tool call or activity; on their own (timers, polling) they are noise
    if (
      !trace.getSpanContext(ctx) &&
      spanKind !== SpanKind.SERVER &&
      spanKind !== SpanKind.CONSUMER
    ) {
      return { decision: SamplingDecision.NOT_RECORD };
    }
    if (spanKind === SpanKind.SERVER) {
      const path = String(
        attributes['url.path'] ?? attributes['http.target'] ?? ''
      );
      const method = String(
        attributes['http.request.method'] ?? attributes['http.method'] ?? ''
      );
      if (/^\/(health|healthz|metrics)?$/.test(path) || path === '/health') {
        return { decision: SamplingDecision.NOT_RECORD };
      }
      if (/^\/mcp(\/|-oauth|\?|$)/.test(path)) {
        return {
          decision:
            method === 'GET'
              ? SamplingDecision.NOT_RECORD
              : SamplingDecision.RECORD_AND_SAMPLED,
        };
      }
    }
    const result = this._fallback.shouldSample(
      ctx,
      traceId,
      spanName,
      spanKind,
      attributes,
      links as any
    );
    // requests that are not exported are still measured for the hourly totals;
    // what happens inside them is not
    return spanKind === SpanKind.SERVER &&
      result.decision === SamplingDecision.NOT_RECORD
      ? { ...result, decision: SamplingDecision.RECORD }
      : result;
  }

  toString() {
    return 'OrbitSampler';
  }
}

// no token leaves through a recorded url or attribute
class ScrubbingExporter implements SpanExporter {
  constructor(private _inner: SpanExporter) {}

  export(spans: ReadableSpan[], done: (result: any) => void) {
    for (const span of spans) {
      try {
        const attributes = span.attributes as Record<string, any>;
        for (const key of Object.keys(attributes)) {
          if (typeof attributes[key] === 'string') {
            attributes[key] = scrubSecrets(attributes[key]);
          }
        }
      } catch {
        /* never let telemetry break the app */
      }
    }
    this._inner.export(spans, done);
  }

  shutdown() {
    return this._inner.shutdown();
  }

  forceFlush() {
    return this._inner.forceFlush?.() ?? Promise.resolve();
  }
}

// Every workflow the app starts becomes a span (type, id and queue), so a post
// can be followed from the request to its workflow. Wrapped here once instead
// of at each of the call sites.
let clientPatched = false;
const patchTemporalClient = () => {
  if (clientPatched) {
    return;
  }
  clientPatched = true;
  for (const method of ['start', 'signalWithStart'] as const) {
    try {
      const original = (WorkflowClient.prototype as any)[method];
      if (typeof original !== 'function') {
        continue;
      }
      (WorkflowClient.prototype as any)[method] = function (
        this: any,
        type: any,
        options: any,
        ...rest: any[]
      ) {
        const name = typeof type === 'string' ? type : type?.name || 'unknown';
        return withSpan(
          `workflow.${method}`,
          {
            'orbit.workflow_type': name,
            'orbit.workflow_id': String(options?.workflowId ?? ''),
            'orbit.task_queue': String(options?.taskQueue ?? ''),
          },
          () => original.call(this, type, options, ...rest)
        );
      };
    } catch {
      /* never let telemetry break the app */
    }
  }
};

// One span per activity run (retries show as separate spans with their attempt).
// An activity interceptor is worker configuration, not a workflow file.
export const activityTracing = (ctx: any) => ({
  inbound: {
    execute: (input: any, next: (input: any) => Promise<unknown>) => {
      const info = ctx?.info || {};
      return withSpan(
        `activity.${info.activityType ?? 'unknown'}`,
        {
          'orbit.activity': String(info.activityType ?? 'unknown'),
          'orbit.workflow_id': String(info.workflowExecution?.workflowId ?? ''),
          'orbit.workflow_type': String(info.workflowType ?? ''),
          'orbit.task_queue': String(info.taskQueue ?? ''),
          'orbit.attempt': Number(info.attempt ?? 1),
        },
        () => next(input)
      );
    },
  },
});

export const tracedWorkerOptions = () =>
  telemetryEnabled() ? { interceptors: { activity: [activityTracing] } } : {};

export const initializeTelemetry = (appName: string) => {
  if (!telemetryEnabled()) {
    return null;
  }
  // Sentry runs its own OpenTelemetry setup when it has a DSN; two providers would clash
  if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
    console.log('telemetry: Sentry owns tracing here, OTLP export is not started');
    return null;
  }

  try {
    const sdk = new NodeSDK({
      serviceName: `orbit-${appName}`,
      sampler: new OrbitSampler(),
      spanProcessors: [
        new TotalsProcessor(),
        new BatchSpanProcessor(new ScrubbingExporter(new OTLPTraceExporter())),
      ],
      instrumentations: [
        new HttpInstrumentation({
          ignoreIncomingRequestHook: (req) =>
            (req.url || '').startsWith('/health'),
        }),
        // body parsers and cors would add six empty spans to every request
        new ExpressInstrumentation({
          ignoreLayersType: [ExpressLayerType.MIDDLEWARE],
        }),
        new NestInstrumentation(),
        new IORedisInstrumentation(),
        // keep the query and its database time; drop the per-query bookkeeping spans
        new PrismaInstrumentation({
          ignoreSpanTypes: [
            'prisma:client:serialize',
            'prisma:client:connect',
            'prisma:client:connection',
            'prisma:engine:connection',
            'prisma:engine:serialize',
            'prisma:engine:response_json_serialization',
          ],
        } as any),
      ],
    });
    sdk.start();
    patchTemporalClient();
    // no signal handlers here: they would stop the app from exiting on SIGTERM.
    // Spans still queued at shutdown (a few seconds) are dropped.
    return sdk;
  } catch (err) {
    console.log('telemetry could not start', err);
    return null;
  }
};

// one span for a unit of work we want to find later (an agent tool call).
// The name must start with "orbit." so the sampler keeps it.
export const withSpan = async <T>(
  name: string,
  attributes: Attributes,
  run: (traceId: string | undefined) => Promise<T>
): Promise<T> => {
  if (!telemetryEnabled()) {
    return run(undefined);
  }
  const tracer = trace.getTracer('orbit');
  return tracer.startActiveSpan(`orbit.${name}`, { attributes }, async (span): Promise<T> => {
    try {
      return await run(
        trace.isSpanContextValid(span.spanContext())
          ? span.spanContext().traceId
          : undefined
      );
    } catch (err) {
      span.recordException(err as Error);
      span.setStatus({ code: 2, message: String((err as Error)?.message || err) });
      throw err;
    } finally {
      span.end();
    }
  });
};

export const currentTraceId = () => {
  const ctx = trace.getSpan(context.active())?.spanContext();
  return ctx && trace.isSpanContextValid(ctx) ? ctx.traceId : undefined;
};

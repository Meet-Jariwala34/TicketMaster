import { AsyncLocalStorage } from 'node:async_hooks';
import { ROOT_CONTEXT, trace, SpanKind, SpanStatusCode, isSpanContextValid } from '@opentelemetry/api';
import { TracerProvider, BatchSpanProcessor, TraceIdRatioBasedSampler, ParentBasedSampler } from '@opentelemetry/sdk-trace';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';

const storage=new AsyncLocalStorage();

export function serviceUrl(raw) {
  let url;
  try { url=new URL(raw); } catch { throw Error('Invalid monitoring endpoint'); }
  if (url.username || url.password || url.hash ||
      !(url.protocol==='https:' || (url.protocol==='http:' && ['127.0.0.1','[::1]','localhost'].includes(url.hostname))))
    throw Error('Monitoring requires HTTPS or HTTP loopback without embedded credentials');
  return url;
}

export function tracing(env={},name='ticketing-api',processor) {
  const ratio=Number(env.OTEL_SAMPLE_RATE || '0.1');
  if (!Number.isFinite(ratio) || ratio<0 || ratio>1) throw Error('OTEL_SAMPLE_RATE must be 0 to 1');
  if (env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    const url=serviceUrl(env.OTEL_EXPORTER_OTLP_ENDPOINT);
    url.pathname=url.pathname.replace(/\/$/,'')+'/v1/traces';
    processor=new BatchSpanProcessor({
      exporter:new OTLPTraceExporter({url:url.href,timeoutMillis:2500}),
      maxQueueSize:1024,maxExportBatchSize:128,scheduledDelayMillis:2000,exportTimeoutMillis:3000
    });
  }
  const provider=new TracerProvider({
    resource:resourceFromAttributes({'service.name':name}),
    sampler:new ParentBasedSampler({root:new TraceIdRatioBasedSampler(processor?ratio:0)}),
    spanProcessors:processor?[processor]:[]
  });
  return {tracer:provider.getTracer('ticketing'),shutdown:()=>provider.shutdown(),exporting:!!processor};
}

export function traceParent() {
  const ctx=storage.getStore()?.span.spanContext();
  return ctx?'00-'+ctx.traceId+'-'+ctx.spanId+'-'+(ctx.traceFlags&1?'01':'00'):null;
}

export function inRequest(tracer,span,work,timings) {
  return storage.run({tracer,span,timings},work);
}

export async function child(name,work) {
  const state=storage.getStore();
  if (!state) return work();
  const span=state.tracer.startSpan(name,{kind:SpanKind.CLIENT},trace.setSpan(ROOT_CONTEXT,state.span));
  const start=state.timings && performance.now();
  try { return await inRequest(state.tracer,span,work,state.timings); }
  catch (e) { span.setStatus({code:SpanStatusCode.ERROR}); throw e; }
  finally {
    if (state.timings) state.timings.set(name,(state.timings.get(name) || 0)+performance.now()-start);
    span.end();
  }
}

export async function consume(tracer,parent,work) {
  if (!tracer) return work();
  const [,traceId,spanId,flags]=parent?.split('-') || [];
  const ctx={traceId,spanId,traceFlags:Number(flags),isRemote:true};
  const root=parent && isSpanContextValid(ctx)?trace.setSpanContext(ROOT_CONTEXT,ctx):ROOT_CONTEXT;
  const span=tracer.startSpan('payment.settle',{kind:SpanKind.CONSUMER},root);
  try { return await inRequest(tracer,span,work); }
  catch (e) { span.setStatus({code:SpanStatusCode.ERROR}); throw e; }
  finally { span.end(); }
}

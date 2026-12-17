// Roteador principal do edge-runtime local: /functions/v1/<nome> -> /home/deno/functions/<nome>.
interface EdgeRuntimeApi {
  userWorkers: {
    create(options: Record<string, unknown>): Promise<{ fetch(req: Request): Promise<Response> }>;
  };
}

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

Deno.serve(async (req: Request) => {
  const segments = new URL(req.url).pathname.split('/').filter(Boolean);
  const name = segments[0] ?? '';
  if (!/^[a-z0-9-]+$/.test(name)) {
    return new Response(JSON.stringify({ error: 'função inválida' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const edge = (globalThis as unknown as { EdgeRuntime: EdgeRuntimeApi }).EdgeRuntime;
  try {
    const worker = await edge.userWorkers.create({
      servicePath: `/home/deno/functions/${name}`,
      memoryLimitMb: 256,
      workerTimeoutMs: 120_000,
      noModuleCache: false,
      envVars: Object.entries(Deno.env.toObject()),
    });
    return await worker.fetch(req);
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});

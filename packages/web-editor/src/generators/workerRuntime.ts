/**
 * The main-thread side of a generator's engine, whatever the engine: a Web
 * Worker started on demand and shared by every asset of that generator on the
 * page (see `runtimeFor` in `./index.ts`).
 *
 * Renders are serialized — one in flight, the newest waiting request wins, the
 * rest resolve to it — because an author typing produces more requests than an
 * engine answers, and only the last one matters.
 */
import type {
  DiagramFile,
  DocinfoInputs,
  GeneratorRuntime,
  GeneratorRuntimeStatus,
  RenderOptions,
  RenderResult,
} from "./types";
import type { GeneratorWorkerResponse } from "./workerProtocol";
import { createRenderQueue } from "./renderQueue";

/** A render the engine refused, with its transcript when it keeps one. */
export class GeneratorRenderError extends Error {
  readonly log: string | undefined;
  constructor(message: string, log?: string) {
    super(message);
    this.name = "GeneratorRenderError";
    this.log = log;
  }
}

/** The part of `Worker` this module uses, so a test can stand one in. */
export interface GeneratorWorkerLike<Request> {
  postMessage(message: Request): void;
  addEventListener(type: "message", listener: (event: { data: GeneratorWorkerResponse }) => void): void;
  addEventListener(type: "error", listener: (event: { message?: string }) => void): void;
  terminate(): void;
}

/** `Omit<…, "token">` over each member of the request union, not over the union. */
export type WithoutToken<T> = T extends { token: number } ? Omit<T, "token"> : never;

export interface WorkerRuntimeConfig<Request> {
  /** The engine's name in status and error messages: "PreFigure". */
  label: string;
  createWorker: () => GeneratorWorkerLike<Request>;
  /** The worker's `load` message. Throwing fails the load before any worker starts. */
  loadRequest: () => WithoutToken<Request>;
  renderRequest: (
    source: string,
    docinfo: DocinfoInputs,
    options: { tactile: boolean; files: readonly DiagramFile[] },
  ) => WithoutToken<Request>;
  /** Applied to each picture here on the main thread, where there is a DOM. A throw fails the render. */
  finishSvg?: (svg: string) => string;
  /**
   * How long a render may go on, for an engine that can hang on its input: it is
   * stopped after `stallMs` with no message from the worker, and after `limitMs`
   * in any case. A stopped worker cannot be asked to stop, so it is terminated;
   * the next render starts a new one.
   */
  watchdog?: { stallMs: number; limitMs: number };
}

type Pending = {
  resolve: (value: GeneratorWorkerResponse) => void;
  reject: (error: Error) => void;
  onProgress?: (message: string) => void;
};

export function createWorkerRuntime<Request>(config: WorkerRuntimeConfig<Request>): GeneratorRuntime {
  const { label, watchdog } = config;

  let worker: GeneratorWorkerLike<Request> | null = null;
  let status: GeneratorRuntimeStatus = "idle";
  let error: string | undefined;
  let progress: string | undefined;
  let loadPromise: Promise<void> | null = null;
  let nextToken = 1;
  // Restarts the stall timer while a render is on the worker.
  let heartbeat: (() => void) | null = null;
  const pending = new Map<number, Pending>();
  const listeners = new Set<() => void>();

  const notify = () => listeners.forEach((listener) => listener());
  const setStatus = (next: GeneratorRuntimeStatus, message?: string) => {
    status = next;
    error = next === "failed" ? message : undefined;
    progress = next === "loading" ? (message ?? progress) : undefined;
    notify();
  };

  const failAll = (message: string) => {
    for (const { reject } of pending.values()) reject(new Error(message));
    pending.clear();
  };

  const send = (
    request: WithoutToken<Request>,
    onProgress?: (message: string) => void,
  ): Promise<GeneratorWorkerResponse> =>
    new Promise((resolve, reject) => {
      if (!worker) {
        reject(new Error(`The ${label} engine is not running`));
        return;
      }
      const token = nextToken++;
      pending.set(token, { resolve, reject, onProgress });
      worker.postMessage({ ...request, token } as Request);
    });

  const handleMessage = ({ data }: { data: GeneratorWorkerResponse }) => {
    // Any message counts as life, even one that answers nothing here: the TeX
    // library posts its own while it fetches files in the middle of a run.
    heartbeat?.();
    const entry = pending.get(data.token);
    if (!entry) return;
    if (data.type === "progress") {
      entry.onProgress?.(data.message);
      return;
    }
    pending.delete(data.token);
    if (data.type === "failed") entry.reject(new GeneratorRenderError(data.message, data.log));
    else entry.resolve(data);
  };

  const stopWorker = (message: string) => {
    worker?.terminate();
    worker = null;
    loadPromise = null;
    failAll(message);
  };

  const dispose = () => {
    stopWorker(`The ${label} engine was shut down`);
    setStatus("idle");
  };

  /**
   * Start a worker, loudly or quietly. Loud is the pane's load: the status goes
   * through `loading` to `ready`. Quiet is a restart after the watchdog stopped
   * the worker while the status stayed `ready`: it stays `ready` throughout,
   * because a status change makes the pane render again, and the source it
   * would render is the one that just hung. A failure is reported either way.
   */
  const start = (quiet: boolean): Promise<void> => {
    if (loadPromise) return loadPromise;
    if (!quiet) setStatus("loading", `Starting the ${label} engine…`);
    let loadRequest: WithoutToken<Request>;
    let started: GeneratorWorkerLike<Request>;
    try {
      loadRequest = config.loadRequest();
      started = config.createWorker();
    } catch (cause) {
      setStatus("failed", cause instanceof Error ? cause.message : String(cause));
      return Promise.reject(new Error(error));
    }
    worker = started;
    // A worker that has been replaced (stopped by the watchdog, failed, or
    // disposed) has nothing to say about the one running now.
    worker.addEventListener("message", (event) => {
      if (worker === started) handleMessage(event);
    });
    worker.addEventListener("error", (event) => {
      if (worker !== started) return;
      const message = event.message || `The ${label} worker failed to start`;
      // The worker is in no state to go on with: stop it rather than leave it
      // running beside the one the next load starts.
      stopWorker(message);
      setStatus("failed", message);
    });
    const onProgress = quiet ? undefined : (message: string) => setStatus("loading", message);
    loadPromise = send(loadRequest, onProgress).then(
      () => {
        if (!quiet) setStatus("ready");
      },
      (cause: Error) => {
        setStatus("failed", cause.message);
        loadPromise = null;
        throw cause;
      },
    );
    return loadPromise;
  };

  const load = (): Promise<void> => start(false);

  /** The worker for a render: the running one, or a quiet restart of a stopped one. */
  const ensureWorker = (): Promise<void> => start(status === "ready");

  /** Watch a render on the worker. Returns the call that stops watching. */
  const watchRender = (): (() => void) => {
    if (!watchdog) return () => {};
    // The status stays as it is, here and through the restart (`ensureWorker`).
    // A change would make the pane render again, and the same source would hang
    // the same way; the next edit restarts the worker.
    const stop = (reason: string) =>
      stopWorker(`${reason}. Does the source loop forever? The next edit tries again.`);
    let stall: ReturnType<typeof setTimeout>;
    heartbeat = () => {
      clearTimeout(stall);
      stall = setTimeout(
        () => stop(`The ${label} engine stopped responding after ${watchdog.stallMs / 1000} seconds`),
        watchdog.stallMs,
      );
    };
    heartbeat();
    const limit = setTimeout(
      () => stop(`The ${label} engine was still running after ${watchdog.limitMs / 1000} seconds`),
      watchdog.limitMs,
    );
    return () => {
      clearTimeout(stall);
      clearTimeout(limit);
      heartbeat = null;
    };
  };

  // At most one render on the worker, at most one waiting (see renderQueue.ts).
  type Job = {
    source: string;
    docinfo: DocinfoInputs;
    files: readonly DiagramFile[];
    tactile: boolean;
    onProgress?: (message: string) => void;
  };
  const enqueue = createRenderQueue(async ({ source, docinfo, files, tactile, onProgress }: Job) => {
    // The watchdog may have stopped the worker since this job was queued.
    await ensureWorker();
    const unwatch = watchRender();
    try {
      const response = await send(config.renderRequest(source, docinfo, { tactile, files }), onProgress);
      if (response.type !== "rendered") throw new Error("Unexpected worker response");
      const svg = config.finishSvg ? config.finishSvg(response.svg) : response.svg;
      return { svg, annotations: response.annotations, source, notes: response.notes };
    } finally {
      unwatch();
    }
  }, (job) => (job.tactile ? "tactile" : "visual"));

  const render = async (source: string, renderOptions: RenderOptions = {}): Promise<RenderResult> => {
    await ensureWorker();
    return enqueue({
      source,
      docinfo: renderOptions.docinfo ?? {},
      files: renderOptions.files ?? [],
      tactile: !!renderOptions.tactile,
      onProgress: renderOptions.onProgress,
    });
  };

  return {
    get status() {
      return status;
    },
    get error() {
      return error;
    },
    get progress() {
      return progress;
    },
    load,
    render,
    dispose,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

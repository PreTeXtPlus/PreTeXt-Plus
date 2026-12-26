/**
 * The preview pane for a generated asset: what it says about the stored
 * picture, that the engine starts on its own, and that a finished render
 * reaches the host with the digest of the source it rendered.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import GeneratedAssetPreview from "../components/GeneratedAssetPreview";
import {
  GeneratorRenderError,
  renderInputFor,
  sha256Hex,
  generators,
  type GeneratorRuntime,
  type RenderResult,
} from "../generators";
import type { Asset } from "../types/editor";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';

/** A runtime whose status the test drives and whose renders it scripts. */
function fakeRuntime(initial: GeneratorRuntime["status"] = "idle") {
  let status = initial;
  const listeners = new Set<() => void>();
  const rendered: string[] = [];
  const runtime: GeneratorRuntime & { set(status: GeneratorRuntime["status"]): void; rendered: string[] } = {
    get status() {
      return status;
    },
    error: undefined,
    progress: undefined,
    load: vi.fn(async () => {
      runtime.set("ready");
    }),
    render: vi.fn(async (source: string): Promise<RenderResult> => {
      rendered.push(source);
      return { svg: SVG, annotations: null, source };
    }),
    dispose: vi.fn(),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      status = next;
      listeners.forEach((l) => l());
    },
    rendered,
  };
  return runtime;
}

const asset: Asset = {
  id: "a1",
  ref: "graph",
  title: "Graph",
  sourceFormat: "prefigure",
  source: "<diagram/>",
  shortDescription: "A graph",
};

// Real timers throughout: the digest resolves on a Web Crypto callback that
// fake timers would hold, so the render debounce is shortened by prop instead.
describe("GeneratedAssetPreview", () => {
  beforeEach(() => {
    globalThis.URL.createObjectURL ??= vi.fn(() => "blob:fake");
    globalThis.URL.revokeObjectURL ??= vi.fn();
  });

  it("with no engine configured, shows the stored picture and says so", () => {
    render(<GeneratedAssetPreview asset={{ ...asset, url: "/graph.svg" }} docinfo="" runtime={undefined} />);
    expect(screen.getByRole("img")).toHaveAttribute("src", "/graph.svg");
    expect(screen.getByTestId("asset-preview")).toHaveTextContent("Live previews aren't available here");
  });

  describe("downloading the picture", () => {
    const link = () => screen.queryByTestId("download-generated-asset");

    it("offers nothing until there is a picture", () => {
      render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={undefined} />);
      expect(link()).not.toBeInTheDocument();
    });

    it("saves the stored picture as the asset's ref, from where the host says", () => {
      render(
        <GeneratedAssetPreview
          asset={{ ...asset, url: "/graph.svg" }}
          docinfo=""
          runtime={undefined}
          downloadUrlFor={(a) => `${a.url}?download=1`}
        />,
      );
      expect(link()).toHaveAttribute("href", "/graph.svg?download=1");
      expect(link()).toHaveAttribute("download", "graph.svg");
    });

    it("falls back to the picture's own URL when the host says nothing", () => {
      render(<GeneratedAssetPreview asset={{ ...asset, url: "/graph.svg" }} docinfo="" runtime={undefined} />);
      expect(link()).toHaveAttribute("href", "/graph.svg");
    });

    it("saves a fresh render rather than the stored picture it replaced", async () => {
      const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fresh");
      render(
        <GeneratedAssetPreview
          asset={{ ...asset, url: "/graph.svg" }}
          docinfo=""
          runtime={fakeRuntime("ready")}
          downloadUrlFor={(a) => `${a.url}?download=1`}
          debounceMs={0}
        />,
      );
      await waitFor(() => expect(link()).toHaveAttribute("href", "blob:fresh"));
      expect(link()).toHaveAttribute("download", "graph.svg");
      createObjectURL.mockRestore();
    });

    it("offers nothing when the picture on screen would not load", () => {
      render(<GeneratedAssetPreview asset={{ ...asset, url: "/graph.svg" }} docinfo="" runtime={undefined} />);
      fireEvent.error(screen.getByRole("img"));
      expect(link()).not.toBeInTheDocument();
    });
  });

  it("reports whether the stored picture matches the current source", async () => {
    const docinfo = "<docinfo/>";
    const current = await sha256Hex(renderInputFor(generators.prefigure, "<diagram/>", docinfo));
    const { rerender } = render(
      <GeneratedAssetPreview
        asset={{ ...asset, url: "/graph.svg", previewInputDigest: current }}
        docinfo={docinfo}
        runtime={fakeRuntime()}
      />,
    );
    expect(await screen.findByText(/Up to date/)).toBeInTheDocument();

    rerender(
      <GeneratedAssetPreview
        asset={{ ...asset, url: "/graph.svg", previewInputDigest: current, source: "<diagram>edited</diagram>" }}
        docinfo={docinfo}
        runtime={fakeRuntime()}
      />,
    );
    expect(await screen.findByText(/source has changed since this preview/)).toBeInTheDocument();
  });

  it("starts the engine on its own, but not for a read-only view", async () => {
    const runtime = fakeRuntime();
    render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={runtime} />);
    expect(screen.getByTestId("generated-asset-status")).toHaveTextContent("No preview yet");
    await waitFor(() => expect(runtime.load).toHaveBeenCalledTimes(1));

    const idle = fakeRuntime();
    render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={idle} readOnly />);
    await new Promise((r) => setTimeout(r, 10));
    expect(idle.load).not.toHaveBeenCalled();
  });

  it("says when the engine could not be loaded and offers a retry", async () => {
    const runtime = fakeRuntime("failed");
    render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={runtime} />);
    expect(screen.getByTestId("generated-asset-load-error")).toHaveTextContent("preview couldn't start");
    fireEvent.click(screen.getByTestId("retry-generator-engine"));
    expect(runtime.load).toHaveBeenCalledTimes(1);
  });

  it("renders a second after the source settles, with the docinfo macros, and hands the host the picture with its digest", async () => {
    const runtime = fakeRuntime("ready");
    const onOutput = vi.fn();
    const docinfo = "<docinfo><macros>\\newcommand{\\R}{\\mathbb{R}}</macros></docinfo>";
    render(
      <GeneratedAssetPreview asset={asset} docinfo={docinfo} runtime={runtime} onOutput={onOutput} debounceMs={0} />,
    );

    await waitFor(() => expect(onOutput).toHaveBeenCalledTimes(1));
    expect(runtime.render).toHaveBeenCalledWith(
      "<diagram/>",
      expect.objectContaining({ docinfo: { macros: "\\newcommand{\\R}{\\mathbb{R}}", "prefigure-preamble": "" } }),
    );
    const [, output] = onOutput.mock.calls[0];
    expect(output.svg).toBe(SVG);
    expect(output.previewInputDigest).toBe(
      await sha256Hex(renderInputFor(generators.prefigure, "<diagram/>", docinfo)),
    );
    await waitFor(() =>
      expect(screen.getByTestId("generated-asset-status")).toHaveTextContent("Up to date"),
    );
  });

  describe("a diagram that reads a data file", () => {
    const plot: Asset = { ...asset, source: '<diagram><read filename="iris.csv" name="iris"/></diagram>' };
    const iris = { name: "iris.csv", text: "a\n1\n" };
    const other = { name: "other.csv", text: "b\n1\n" };
    const digestWith = (text: string) =>
      sha256Hex(renderInputFor(generators.prefigure, plot.source!, "", [{ name: "iris.csv", text }]));

    it("gives the engine that file, and renders and stores it again when the file changes", async () => {
      const runtime = fakeRuntime("ready");
      const onOutput = vi.fn();
      const pane = (files: { name: string; text: string }[]) => (
        <GeneratedAssetPreview asset={plot} docinfo="" files={files} runtime={runtime} onOutput={onOutput} debounceMs={0} />
      );
      const { rerender } = render(pane([iris, other]));
      await waitFor(() => expect(onOutput).toHaveBeenCalledTimes(1));
      expect(runtime.render).toHaveBeenCalledWith(plot.source, expect.objectContaining({ files: [iris] }));
      expect(onOutput.mock.calls[0][1].previewInputDigest).toBe(await digestWith("a\n1\n"));

      // One it does not read is nothing to it.
      rerender(pane([iris, { ...other, text: "b\n2\n" }]));
      await new Promise((r) => setTimeout(r, 30));
      expect(runtime.render).toHaveBeenCalledTimes(1);

      rerender(pane([{ ...iris, text: "a\n2\n" }, other]));
      await waitFor(() => expect(onOutput).toHaveBeenCalledTimes(2));
      expect(onOutput.mock.calls[1][1].previewInputDigest).toBe(await digestWith("a\n2\n"));

      // Changed back, it is stored again: the host has the other picture now.
      rerender(pane([iris, other]));
      await waitFor(() => expect(onOutput).toHaveBeenCalledTimes(3));
      expect(onOutput.mock.calls[2][1].previewInputDigest).toBe(await digestWith("a\n1\n"));
    });

    it("says that a stored picture is of older data", async () => {
      const stored = { ...plot, url: "/graph.svg", previewInputDigest: await digestWith("a\n1\n") };
      const { rerender } = render(<GeneratedAssetPreview asset={stored} docinfo="" files={[iris]} runtime={undefined} />);
      expect(await screen.findByText(/Up to date/)).toBeInTheDocument();
      rerender(<GeneratedAssetPreview asset={stored} docinfo="" files={[{ ...iris, text: "" }]} runtime={undefined} />);
      expect(await screen.findByText(/changed since this preview/)).toBeInTheDocument();
    });

    it("shows what the engine says about the data, until a render has nothing to say", async () => {
      const runtime = fakeRuntime("ready");
      const plain = runtime.render;
      runtime.render = vi.fn(async (source, options) => ({
        ...(await plain(source, options)),
        notes: options?.files?.[0]?.text === "a\n\n" ? ["Line 2 is blank."] : undefined,
      }));
      const pane = (text: string) => (
        <GeneratedAssetPreview asset={plot} docinfo="" files={[{ ...iris, text }]} runtime={runtime} debounceMs={0} />
      );
      const { rerender } = render(pane("a\n\n"));
      expect(await screen.findByText("Line 2 is blank.")).toBeInTheDocument();
      rerender(pane("a\n1\n"));
      await waitFor(() => expect(screen.queryByTestId("generated-asset-notes")).toBeNull());
    });
  });

  it("gives a render each docinfo element its generator reads", async () => {
    const runtime = fakeRuntime("ready");
    const docinfo =
      "<docinfo><macros>\\def\\a{1}</macros><latex-image-preamble>\\usepackage{tikz-cd}</latex-image-preamble></docinfo>";
    const tikz: Asset = { ...asset, sourceFormat: "tikz", source: "\\tikz\\draw (0,0);" };
    render(<GeneratedAssetPreview asset={tikz} docinfo={docinfo} runtime={runtime} debounceMs={0} />);

    await waitFor(() => expect(runtime.render).toHaveBeenCalledTimes(1));
    expect(runtime.render).toHaveBeenCalledWith(
      "\\tikz\\draw (0,0);",
      expect.objectContaining({ docinfo: { macros: "\\def\\a{1}", "latex-image-preamble": "\\usepackage{tikz-cd}" } }),
    );
  });

  it("shows the excerpt of a failed render, with the whole transcript folded under it", async () => {
    const runtime = fakeRuntime("ready");
    vi.mocked(runtime.render).mockRejectedValue(
      new GeneratorRenderError("! Undefined control sequence.", "This is pdfTeX\n! Undefined control sequence."),
    );
    render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={runtime} debounceMs={0} />);

    await waitFor(() =>
      expect(screen.getByTestId("generated-asset-error")).toHaveTextContent("! Undefined control sequence."),
    );
    expect(screen.getByTestId("generated-asset-log")).toHaveTextContent("This is pdfTeX");
    expect(screen.getByTestId("generated-asset-log")).not.toHaveAttribute("open");
  });

  it("has no transcript to show for an engine that keeps none", async () => {
    const runtime = fakeRuntime("ready");
    vi.mocked(runtime.render).mockRejectedValue(new Error("no <diagram>"));
    render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={runtime} debounceMs={0} />);

    await waitFor(() => expect(screen.getByTestId("generated-asset-error")).toHaveTextContent("no <diagram>"));
    expect(screen.queryByTestId("generated-asset-log")).toBeNull();
  });

  it("does not hand the host a render that typing overtook, but does the next one", async () => {
    const runtime = fakeRuntime("ready");
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    (runtime.render as ReturnType<typeof vi.fn>).mockImplementationOnce(async (source: string) => {
      await held;
      return { svg: SVG, annotations: null, source };
    });
    const onOutput = vi.fn();
    const { rerender } = render(
      <GeneratedAssetPreview asset={asset} docinfo="" runtime={runtime} onOutput={onOutput} debounceMs={0} />,
    );
    await waitFor(() => expect(runtime.render).toHaveBeenCalledTimes(1));

    const typed = { ...asset, source: "<diagram>typed</diagram>" };
    rerender(<GeneratedAssetPreview asset={typed} docinfo="" runtime={runtime} onOutput={onOutput} debounceMs={0} />);
    release();

    await waitFor(() => expect(onOutput).toHaveBeenCalledTimes(1));
    const [sent, output] = onOutput.mock.calls[0];
    expect(sent.source).toBe("<diagram>typed</diagram>");
    expect(output.previewInputDigest).toBe(await sha256Hex(renderInputFor(generators.prefigure, typed.source!, "")));
  });

  it("says when the host could not store the picture, and stores it on a retry", async () => {
    const runtime = fakeRuntime("ready");
    const onOutput = vi.fn().mockRejectedValueOnce(new Error("Upload failed: 500")).mockResolvedValueOnce(undefined);
    render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={runtime} onOutput={onOutput} debounceMs={0} />);

    expect(await screen.findByTestId("generated-asset-save-error")).toHaveTextContent("Upload failed: 500");
    fireEvent.click(screen.getByTestId("retry-generated-asset-save"));

    await waitFor(() => expect(onOutput).toHaveBeenCalledTimes(2));
    expect(onOutput.mock.calls[1][1]).toEqual(onOutput.mock.calls[0][1]);
    await waitFor(() => expect(screen.queryByTestId("generated-asset-save-error")).not.toBeInTheDocument());
  });

  it("shows the engine's error and keeps going", async () => {
    const runtime = fakeRuntime("ready");
    (runtime.render as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("ValueError: not well-formed"));
    render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={runtime} debounceMs={0} />);
    expect(await screen.findByTestId("generated-asset-error")).toHaveTextContent("not well-formed");
  });

  // A generator rendered on the build server: each render is a job on a shared
  // queue, so nothing but the author asks for one.
  describe("a generator rendered on request", () => {
    const sage: Asset = { ...asset, ref: "sine", sourceFormat: "sageplot", source: "plot(sin(x), (x, 0, 1))" };

    it("never renders on its own, and says what the button does", async () => {
      const runtime = fakeRuntime("ready");
      render(<GeneratedAssetPreview asset={sage} docinfo="" runtime={runtime} debounceMs={0} />);
      expect(screen.getByTestId("generated-asset-status")).toHaveTextContent("Click Preview to see the image");
      expect(screen.getByTestId("render-generated-asset")).toHaveTextContent("Preview");
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(runtime.render).not.toHaveBeenCalled();
      expect(screen.getByTestId("render-generated-asset")).toBeEnabled();
    });

    it("renders on Render, with the asset's ref, and hands the host the picture with its digest", async () => {
      const runtime = fakeRuntime("ready");
      const onOutput = vi.fn();
      render(<GeneratedAssetPreview asset={sage} docinfo="" runtime={runtime} onOutput={onOutput} debounceMs={0} />);

      fireEvent.click(screen.getByTestId("render-generated-asset"));

      await waitFor(() => expect(onOutput).toHaveBeenCalledTimes(1));
      expect(runtime.render).toHaveBeenCalledWith(sage.source, expect.objectContaining({ ref: "sine", docinfo: {} }));
      expect(onOutput.mock.calls[0][1].previewInputDigest).toBe(
        await sha256Hex(renderInputFor(generators.sageplot, sage.source!, "")),
      );
      expect(screen.getByTestId("generated-asset-status")).toHaveTextContent("Up to date");
      expect(screen.getByTestId("render-generated-asset")).toHaveTextContent("Refresh");
    });

    it("shows the server's progress while a render is under way, and disables the button", async () => {
      const runtime = fakeRuntime("ready");
      let release!: () => void;
      (runtime.render as ReturnType<typeof vi.fn>).mockImplementationOnce(
        (source: string, options: { onProgress?: (m: string) => void }) =>
          new Promise<RenderResult>((resolve) => {
            options.onProgress?.("Queued on the build server…");
            release = () => resolve({ svg: SVG, annotations: null, source });
          }),
      );
      render(<GeneratedAssetPreview asset={sage} docinfo="" runtime={runtime} debounceMs={0} />);

      fireEvent.click(screen.getByTestId("render-generated-asset"));
      await waitFor(() => expect(screen.getByTestId("generated-asset-status")).toHaveTextContent("Queued on the build server"));
      expect(screen.getByTestId("render-generated-asset")).toBeDisabled();

      release();
      await waitFor(() => expect(screen.getByTestId("render-generated-asset")).toBeEnabled());
    });

    it("does not render a read-only view, and says when the server isn't available", () => {
      const { rerender } = render(<GeneratedAssetPreview asset={sage} docinfo="" runtime={fakeRuntime("ready")} readOnly />);
      expect(screen.getByTestId("render-generated-asset")).toBeDisabled();
      rerender(<GeneratedAssetPreview asset={sage} docinfo="" runtime={undefined} />);
      expect(screen.queryByTestId("render-generated-asset")).not.toBeInTheDocument();
      expect(screen.getByTestId("asset-preview")).toHaveTextContent("Previews aren't available here");
    });

    it("shows a failed render's message with the server's log folded under it", async () => {
      const runtime = fakeRuntime("ready");
      (runtime.render as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        new GeneratorRenderError("The build server could not make the picture.", "Failed to generate sageplot sine.sage"),
      );
      render(<GeneratedAssetPreview asset={sage} docinfo="" runtime={runtime} debounceMs={0} />);
      fireEvent.click(screen.getByTestId("render-generated-asset"));
      expect(await screen.findByTestId("generated-asset-error")).toHaveTextContent("could not make the picture");
      expect(screen.getByTestId("generated-asset-log")).toHaveTextContent("sine.sage");
    });
  });

  describe("the tactile diagram", () => {
    const tactileRuntime = () => {
      const runtime = fakeRuntime("ready");
      const asked: boolean[] = [];
      runtime.render = vi.fn(async (source: string, options): Promise<RenderResult> => {
        asked.push(!!options?.tactile);
        return { svg: options?.tactile ? "<svg>tactile</svg>" : SVG, annotations: null, source };
      });
      return Object.assign(runtime, { asked });
    };

    it("is offered for a generator that has one", () => {
      render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={fakeRuntime("ready")} debounceMs={0} />);
      expect(screen.getByTestId("generated-asset-view-tactile")).toHaveAttribute("aria-pressed", "false");
    });

    it("is not offered for one that has none, or to a reader", () => {
      const tikz = { ...asset, sourceFormat: "tikz" as const };
      const { unmount } = render(<GeneratedAssetPreview asset={tikz} docinfo="" runtime={fakeRuntime("ready")} />);
      expect(screen.queryByTestId("generated-asset-view")).not.toBeInTheDocument();
      unmount();
      render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={fakeRuntime("ready")} readOnly />);
      expect(screen.queryByTestId("generated-asset-view")).not.toBeInTheDocument();
    });

    it("renders when chosen, downloads as <ref>-tactile.svg, and is never stored", async () => {
      const createObjectURL = vi
        .spyOn(URL, "createObjectURL")
        .mockImplementation((blob) => ((blob as Blob).size === SVG.length ? "blob:visual" : "blob:tactile"));
      const runtime = tactileRuntime();
      const onOutput = vi.fn();
      render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={runtime} onOutput={onOutput} debounceMs={0} />);
      await waitFor(() => expect(onOutput).toHaveBeenCalledTimes(1));
      expect(runtime.asked).toEqual([false]);

      fireEvent.click(screen.getByTestId("generated-asset-view-tactile"));
      await waitFor(() => expect(screen.getByRole("img")).toHaveAttribute("src", "blob:tactile"));
      expect(runtime.asked).toEqual([false, true]);
      expect(screen.getByTestId("generated-asset-status")).toHaveTextContent("Tactile version, up to date.");
      const link = screen.getByTestId("download-generated-asset");
      expect(link).toHaveAttribute("href", "blob:tactile");
      expect(link).toHaveAttribute("download", "graph-tactile.svg");
      expect(link).toHaveTextContent("Download tactile SVG");
      expect(onOutput).toHaveBeenCalledTimes(1);

      // Back to the visual picture, already current: shown without another render.
      fireEvent.click(screen.getByTestId("generated-asset-view-visual"));
      expect(screen.getByRole("img")).toHaveAttribute("src", "blob:visual");
      expect(screen.getByTestId("download-generated-asset")).toHaveAttribute("download", "graph.svg");
      await new Promise((r) => setTimeout(r, 20));
      expect(runtime.asked).toEqual([false, true]);
      createObjectURL.mockRestore();
    });

    it("shows a tactile failure only in the tactile view", async () => {
      const runtime = fakeRuntime("ready");
      runtime.render = vi.fn(async (source: string, options): Promise<RenderResult> => {
        if (options?.tactile) throw new GeneratorRenderError("Tactile diagrams aren't available here.");
        return { svg: SVG, annotations: null, source };
      });
      render(<GeneratedAssetPreview asset={asset} docinfo="" runtime={runtime} debounceMs={0} />);
      fireEvent.click(screen.getByTestId("generated-asset-view-tactile"));
      await waitFor(() =>
        expect(screen.getByTestId("generated-asset-error")).toHaveTextContent("Tactile diagrams aren't available here."),
      );
      fireEvent.click(screen.getByTestId("generated-asset-view-visual"));
      expect(screen.queryByTestId("generated-asset-error")).not.toBeInTheDocument();
    });
  });
});

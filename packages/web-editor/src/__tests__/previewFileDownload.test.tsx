/**
 * @vitest-environment jsdom
 *
 * A link to a data file downloads it from the live preview — as the file is in
 * the editor now, not as it was when the page was rendered.
 */
import { describe, it, expect, vi } from "vitest";
import { act, render } from "@testing-library/react";
import LivePreview from "../components/LivePreview";
import { downloadProjectFile } from "../components/downloadFile";
import type { ProjectFile } from "../types/editor";

vi.mock("../components/downloadFile", () => ({ downloadProjectFile: vi.fn() }));
vi.mock("../components/wasmPreview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/wasmPreview")>()),
  isLocalPreviewAvailable: () => true,
  renderPreviewHtml: vi.fn(async () => ({
    html: '<!doctype html><html><head></head><body><p><a class="external" aria-disabled="true" data-ptx-division="external/data/iris.csv">Iris</a></p></body></html>',
    sourceMap: [],
    target: "html",
    printouts: [],
    iframePages: {},
  })),
}));

const iris = (source: string): ProjectFile => ({ ref: "iris", path: "data/iris.csv", source });

describe("a data file's link in the preview", () => {
  it("downloads the file as it is when clicked", async () => {
    const preview = (file: ProjectFile) => <LivePreview content="<p/>" divisionId="d" fragment projectFiles={[file]} />;
    const { container, rerender } = render(preview(iris("a\n")));
    await act(async () => {});

    // jsdom reports the frame loaded but reads no srcdoc: write the page in.
    const iframe = container.querySelector("iframe")!;
    iframe.contentDocument!.body.innerHTML = iframe.getAttribute("srcdoc")!;
    rerender(preview(iris("a\n1\n")));

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    iframe.contentDocument!.querySelector("a")!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(downloadProjectFile).toHaveBeenCalledExactlyOnceWith(iris("a\n1\n"));
  });
});

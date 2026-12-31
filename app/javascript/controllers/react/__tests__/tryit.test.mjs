import { afterEach, describe, it, expect, vi } from "vitest";
import { generators } from "@pretextbook/web-editor";
import {
  LOCKED_FEATURES,
  PANDOC_LOCKED,
  PROJECT_PAGE_LOCKED,
  SERVER_RENDER_LOCKED,
} from "../accountRequired.js";
import { browserRuntimes } from "../generatorRuntimes.js";
import { buildHelpMenu } from "../helpEntries.js";
import { buildImportEngines } from "../importEngines.js";
import {
  createAuthoredAsset,
  createExercise,
  createFile,
  createGeneratedAsset,
  createSnippet,
  keepAssetOutput,
} from "../localRecords.js";

/**
 * The anonymous editor (`../tryit.jsx`) has no server behind it. What a visitor
 * makes has to come back as a record the web-editor can hold, and what they
 * can't do has to say that an account would.
 */

describe("records made in the page", () => {
  it("each have an id of their own, and the ref the author chose", async () => {
    const made = await Promise.all([
      createAuthoredAsset("Table", "table"),
      createGeneratedAsset("tikz", "Plot", "plot"),
      createSnippet("greeting", "latex", "Greeting"),
      createExercise({ ref: "quiz", title: "Quiz", kind: "exercise" }),
      createFile({ ref: "iris", path: "data/iris.csv", source: "a,b" }),
    ]);
    expect(made.map((record) => record.ref)).toEqual(["table", "plot", "greeting", "quiz", "iris"]);
    expect(new Set(made.map((record) => record.id)).size).toBe(5);
    expect(made.every((record) => record.id)).toBe(true);
  });

  it("open a generated image on its generator's starter source", async () => {
    for (const id of Object.keys(generators)) {
      const asset = await createGeneratedAsset(id, "Plot", "plot");
      expect(asset).toMatchObject({ sourceFormat: id, source: generators[id].starterSource, isFile: false });
      expect(asset.source).not.toBe("");
    }
  });

  it("keep what the author gave them", async () => {
    expect(await createSnippet("greeting", "latex", "Greeting")).toMatchObject({
      sourceFormat: "latex",
      title: "Greeting",
    });
    expect(await createFile({ ref: "iris", path: "data/iris.csv", source: "a,b" })).toMatchObject({
      path: "data/iris.csv",
      source: "a,b",
    });
  });
});

describe("the picture drawn of an image", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("is kept as a blob, with the digest of the source it was drawn from", async () => {
    const asset = await createGeneratedAsset("prefigure", "Plot", "plot");
    const kept = await keepAssetOutput(asset, { svg: "<svg/>", previewInputDigest: "abc" });

    expect(kept).toMatchObject({ id: asset.id, ref: "plot", extension: "svg", previewInputDigest: "abc" });
    expect(kept.url).toMatch(/^blob:/);
    expect(kept.thumbnailUrl).toBe(kept.url);
    const blob = await (await fetch(kept.url)).blob();
    expect(blob.type).toBe("image/svg+xml");
    expect(await blob.text()).toBe("<svg/>");
  });

  it("is let go some time after the next one replaces it, not at once", async () => {
    vi.useFakeTimers();
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const first = await keepAssetOutput({ id: "1" }, { svg: "<svg/>", previewInputDigest: "a" });
    const second = await keepAssetOutput(first, { svg: "<svg></svg>", previewInputDigest: "b" });

    expect(second.url).not.toBe(first.url);
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke.mock.calls).toEqual([[first.url]]);
  });
});

describe("what needs an account", () => {
  it("says so in each message, and where to get one", () => {
    const messages = [...Object.values(LOCKED_FEATURES), PROJECT_PAGE_LOCKED, SERVER_RENDER_LOCKED, PANDOC_LOCKED];
    for (const message of messages) {
      expect(message).toMatch(/requires an account\. You can create one or log in from the Account menu\.$/);
    }
  });

  it("lists pandoc for the editor to gray out, even with no proxy to reach it by", () => {
    const [builtin, pandoc, ...rest] = buildImportEngines({ pandocLockedReason: "No account." });
    expect(rest).toEqual([]);
    expect(builtin.lockedReason).toBeUndefined();
    expect(pandoc.lockedReason).toBe("No account.");
    expect(pandoc.acceptExtensions).toContain(".docx");
  });

  it("grays out the feedback form in Help, and leaves the support email", () => {
    const { entries } = buildHelpMenu({ feedbackLockedReason: "No account." });
    const labels = entries.map((entry) => entry.label);
    expect(entries.find((entry) => entry.label === "Support / Feedback").lockedReason).toBe("No account.");
    expect(labels.at(-1)).toBe("Email Support");
    expect(entries.at(-1).lockedReason).toBeUndefined();
  });

  it("leaves a signed-in author's Help menu alone", () => {
    const { entries } = buildHelpMenu({ onGiveFeedback: () => {} });
    expect(entries.filter((entry) => entry.lockedReason)).toEqual([]);
    expect(entries.filter((entry) => entry.label === "Support / Feedback")).toHaveLength(1);
  });
});

describe("browserRuntimes", () => {
  it("offers only the engines the page has the files for", () => {
    expect(browserRuntimes({})).toEqual({});
    expect(browserRuntimes({ prefigureWorkerUrl: "/w.js", prefigureAssetUrls: {} })).toEqual({});
    expect(browserRuntimes({ tikzWorkerUrl: "/t.js" })).toEqual({});
    expect(
      browserRuntimes({
        prefigureWorkerUrl: "/w.js",
        prefigureAssetUrls: { "a.wasm": "/a.wasm" },
        tikzWorkerUrl: "/t.js",
        tikzEngineUrl: "/tikz/",
      }),
    ).toEqual({
      prefigure: { workerUrl: "/w.js", assetUrls: { "a.wasm": "/a.wasm" } },
      tikz: { workerUrl: "/t.js", baseUrl: "/tikz/" },
    });
  });
});

/**
 * An import's pictures, placed as assets (`importAssets.ts`).
 *
 * The round trip is the point of most of these: a placeholder the import
 * writes, resolved against the assets it asks for, has to assemble back into
 * the picture the document started with.
 */
import { describe, expect, it } from "vitest";
import { latexToPretext } from "@pretextbook/latex-pretext";
import { markdownToPretext } from "@pretextbook/remark-pretext";
import { placeImportedAssets } from "../importAssets";
import type { ImportDivisionSource, ImportFileAsset } from "../importAssets";
import { resolveAssetRef } from "../assetTransforms";
import { parseAssetRefs } from "../sectionUtils";
import type { Asset } from "../types/editor";

const ptx = (source: string, ref = "sec-one"): ImportDivisionSource => ({ ref, source, sourceFormat: "pretext" });
const file = (fileName: string, ref = fileName.replace(/\.[^.]+$/, "")): ImportFileAsset => ({ ref, fileName });

describe("an image naming an uploaded file", () => {
  it("becomes a placeholder for that file's asset", () => {
    const placed = placeImportedAssets(
      [ptx('<p>Look.</p>\n<image source="images/plot.png" width="60%"/>')],
      [file("plot.png")],
    );
    expect(placed.sources[0]).toBe('<p>Look.</p>\n<plus:image ref="plot" width="60%"/>');
    expect(placed.fileAssets).toEqual([{ ref: "plot" }]);
    expect(placed.skippedFileRefs).toEqual([]);
  });

  it("moves its descriptions to the asset", () => {
    const placed = placeImportedAssets(
      [
        ptx(`<figure xml:id="fig-plot">
  <caption>A plot</caption>
  <image source="plot.png" width="60%" xml:id="img-plot">
    <shortdescription>A rising curve &amp; its  tangent.</shortdescription>
    <description>
      <p>The curve rises.</p>
    </description>
  </image>
</figure>`),
      ],
      [file("plot.png")],
    );
    expect(placed.sources[0]).toBe(`<figure xml:id="fig-plot">
  <caption>A plot</caption>
  <plus:image ref="plot" width="60%" xml:id="img-plot"/>
</figure>`);
    expect(placed.fileAssets).toEqual([
      {
        ref: "plot",
        shortDescription: "A rising curve & its tangent.",
        source: "<description>\n  <p>The curve rises.</p>\n</description>",
      },
    ]);
  });

  it("assembles back to the image it was", () => {
    const placed = placeImportedAssets(
      [ptx('<image source="plot.png"><shortdescription>A curve.</shortdescription><description><p>Long.</p></description></image>')],
      [file("plot.png")],
    );
    const [kept] = placed.fileAssets;
    const asset: Asset = {
      id: "1",
      ref: kept.ref,
      title: "plot.png",
      isFile: true,
      fileRef: "plot.png",
      shortDescription: kept.shortDescription,
      source: kept.source,
    };
    expect(parseAssetRefs(placed.sources[0], "pretext")).toEqual([{ ref: "plot" }]);
    expect(resolveAssetRef("plot", [asset])).toBe(
      '<image source="plot.png">\n<shortdescription>A curve.</shortdescription>\n<description><p>Long.</p></description>\n</image>',
    );
  });

  it("keeps the first description of a file placed twice", () => {
    const placed = placeImportedAssets(
      [
        ptx('<image source="plot.png"/>', "sec-one"),
        ptx('<image source="plot.png"><shortdescription>First said.</shortdescription></image>', "sec-two"),
        ptx('<image source="plot.png"><shortdescription>Said later.</shortdescription></image>', "sec-three"),
      ],
      [file("plot.png")],
    );
    expect(placed.sources).toEqual([
      '<plus:image ref="plot"/>',
      '<plus:image ref="plot"/>',
      '<plus:image ref="plot"/>',
    ]);
    expect(placed.fileAssets).toEqual([{ ref: "plot", shortDescription: "First said." }]);
  });

  it("is matched by file name, whatever directory the document gives", () => {
    const placed = placeImportedAssets(
      [ptx('<image source="../assets/figs/My%20Plot.png"/><image source="other/diagram"/>')],
      [file("My Plot.png", "My-Plot"), file("diagram.pdf", "diagram-2"), file("diagram.svg", "diagram")],
    );
    expect(placed.sources[0]).toBe('<plus:image ref="My-Plot"/><plus:image ref="diagram"/>');
  });

  it("is left as written when the upload has no such file, or it is a URL", () => {
    const source =
      '<image source="missing.png"><shortdescription>Gone.</shortdescription></image>' +
      '<image source="https://example.org/plot.png"/><image pg-name="$graph"/>';
    const placed = placeImportedAssets([ptx(source)], [file("plot.png")]);
    expect(placed.sources[0]).toBe(source);
    // The uploaded file is imported all the same, as it was before.
    expect(placed.fileAssets).toEqual([{ ref: "plot" }]);
  });

  it("is left alone inside a comment or a code sample", () => {
    const source = '<!-- <image source="plot.png"/> -->\n<pre>&lt;image/&gt; <image source="plot.png"/></pre>';
    expect(placeImportedAssets([ptx(source)], [file("plot.png")]).sources[0]).toBe(source);
  });
});

describe("a drawn picture", () => {
  it("becomes a TikZ asset, with its text as an author types it", () => {
    const placed = placeImportedAssets(
      [
        ptx(`<image width="50%">
  <shortdescription>Two axes.</shortdescription>
  <latex-image label="axes">
    \\begin{tikzpicture}
      \\draw[-&gt;] (0,0) -- (1,0) node {$a &lt; b$ &amp; more};
    \\end{tikzpicture}
  </latex-image>
</image>`),
      ],
      [],
    );
    expect(placed.sources[0]).toBe('<plus:image ref="axes" width="50%"/>');
    expect(placed.generatedAssets).toEqual([
      {
        ref: "axes",
        sourceFormat: "tikz",
        shortDescription: "Two axes.",
        source: "\\begin{tikzpicture}\n  \\draw[->] (0,0) -- (1,0) node {$a < b$ & more};\n\\end{tikzpicture}",
      },
    ]);
  });

  it("assembles back to the picture it was", () => {
    const placed = placeImportedAssets(
      [ptx("<image><latex-image><![CDATA[\\draw (0,0) -- (1,1); % a < b]]></latex-image></image>")],
      [],
    );
    const [made] = placed.generatedAssets;
    expect(made).toEqual({ ref: "sec-one-image", sourceFormat: "tikz", source: "\\draw (0,0) -- (1,1); % a < b" });
    const asset: Asset = { id: "1", ref: made.ref, title: made.ref, sourceFormat: made.sourceFormat, source: made.source };
    expect(resolveAssetRef(made.ref, [asset])).toBe(
      '<image>\n<latex-image label="sec-one-image">\n\\draw (0,0) -- (1,1); % a &lt; b\n</latex-image>\n</image>',
    );
  });

  it("becomes a PreFigure asset holding the diagram", () => {
    const placed = placeImportedAssets(
      [
        ptx(`<image xml:id="fig-graph">
  <prefigure xmlns="https://prefigure.org" label="graph">
    <diagram dimensions="(300,300)">
      <label>a &lt; b</label>
    </diagram>
  </prefigure>
</image>`),
      ],
      [file("graph.png")],
    );
    expect(placed.sources[0]).toBe('<plus:image ref="graph-2" xml:id="fig-graph"/>');
    expect(placed.generatedAssets).toEqual([
      {
        ref: "graph-2",
        sourceFormat: "prefigure",
        source: '<diagram dimensions="(300,300)">\n  <label>a &lt; b</label>\n</diagram>',
      },
    ]);
  });

  it("is named for its image's id, then its division, when it has no label", () => {
    const placed = placeImportedAssets(
      [
        ptx(
          '<image xml:id="img-a"><asymptote>draw(unitcircle);</asymptote></image>' +
            "<image><sageplot>plot(x^2)</sageplot></image><image><sageplot>plot(x^3)</sageplot></image>",
        ),
      ],
      [],
    );
    expect(placed.generatedAssets.map((a) => [a.ref, a.sourceFormat])).toEqual([
      ["img-a", "asymptote"],
      ["sec-one-image", "sageplot"],
      ["sec-one-image-2", "sageplot"],
    ]);
  });

  it("stays inline when an asset could not hold all of it", () => {
    const described =
      "<image><description><p>Long.</p></description><latex-image>\\draw (0,0);</latex-image></image>";
    const configured = '<image><sageplot variant="3d">plot3d(x*y)</sageplot></image>';
    const marked = "<image><latex-image>\\draw <xref ref=\"x\"/>;</latex-image></image>";
    const source = described + configured + marked;
    const placed = placeImportedAssets([ptx(source)], []);
    expect(placed.sources[0]).toBe(source);
    expect(placed.generatedAssets).toEqual([]);
  });
});

describe("the asset limit", () => {
  it("still places a skipped file, and leaves a drawn picture inline", () => {
    const placed = placeImportedAssets(
      [
        ptx(
          '<image source="a.png"><shortdescription>A.</shortdescription></image>' +
            '<image source="b.png"/><image><latex-image>\\draw (0,0);</latex-image></image><image source="a.png"/>',
        ),
      ],
      [file("unused.png"), file("b.png"), file("a.png")],
      { assetLimit: 1 },
    );
    expect(placed.sources[0]).toBe(
      '<plus:image ref="a"/><plus:image ref="b"/><image><latex-image>\\draw (0,0);</latex-image></image><plus:image ref="a"/>',
    );
    expect(placed.fileAssets).toEqual([{ ref: "a", shortDescription: "A." }]);
    expect(placed.skippedFileRefs).toEqual(["unused", "b"]);
    expect(placed.generatedAssets).toEqual([]);
    expect(placed.inlineGenerated).toBe(1);
  });

  it("gives room to the pictures a document uses before the files it does not", () => {
    const placed = placeImportedAssets(
      [ptx('<image source="b.png"/><image><latex-image>\\draw (0,0);</latex-image></image>')],
      [file("unused.png"), file("b.png")],
      { assetLimit: 2 },
    );
    expect(placed.fileAssets).toEqual([{ ref: "b" }]);
    expect(placed.generatedAssets.map((a) => a.ref)).toEqual(["sec-one-image"]);
    expect(placed.skippedFileRefs).toEqual(["unused"]);
  });

  it("is no limit at all when absent", () => {
    const placed = placeImportedAssets([ptx("")], [file("a.png"), file("b.png")], { assetLimit: null });
    expect(placed.fileAssets).toEqual([{ ref: "a" }, { ref: "b" }]);
  });
});

describe("a LaTeX division", () => {
  const tex = (source: string): ImportDivisionSource => ({ ref: "sec-tex", source, sourceFormat: "latex" });

  it("places \\includegraphics, carrying a share of the text width", () => {
    const placed = placeImportedAssets(
      [
        tex(
          "\\begin{figure}\n\\includegraphics[width=0.5\\textwidth]{figs/plot}\n\\caption{A plot}\n\\end{figure}\n" +
            "\\includegraphics[scale=2]{other.pdf}\n% \\includegraphics{plot}\n\\includegraphics{missing}",
        ),
      ],
      [file("plot.png"), file("other.pdf")],
    );
    expect(placed.sources[0]).toBe(
      "\\begin{figure}\n\\plus[width=50\\%]{image}{plot}\n\\caption{A plot}\n\\end{figure}\n" +
        "\\plus{image}{other}\n% \\includegraphics{plot}\n\\includegraphics{missing}",
    );
    const converted = String(latexToPretext(placed.sources[0]));
    expect(converted).toContain('<plus:image ref="plot" width="50%"');
    expect(converted).toContain('<plus:image ref="other"');
  });

  it("lifts a tikzpicture into a TikZ asset", () => {
    const picture = "\\begin{tikzpicture}[scale=2]\n  \\draw (0,0) -- (1,1); % up\n\\end{tikzpicture}";
    const placed = placeImportedAssets([tex(`Before.\n\n${picture}\n\nAfter.`)], []);
    expect(placed.sources[0]).toBe("Before.\n\n\\plus{image}{sec-tex-image}\n\nAfter.");
    expect(placed.generatedAssets).toEqual([{ ref: "sec-tex-image", sourceFormat: "tikz", source: picture }]);
  });

  it("leaves a tikzpicture inline when there is no room for it", () => {
    const source = "\\begin{tikzpicture}\\draw (0,0);\\end{tikzpicture}";
    const placed = placeImportedAssets([tex(source)], [], { assetLimit: 0 });
    expect(placed.sources[0]).toBe(source);
    expect(placed.inlineGenerated).toBe(1);
  });
});

describe("a Markdown division", () => {
  const md = (source: string): ImportDivisionSource => ({ ref: "sec-md", source, sourceFormat: "markdown" });

  it("places an image on a line of its own, keeping its alt text", () => {
    const placed = placeImportedAssets(
      [md('Some text.\n\n![A rising curve](images/plot.png "Plot"){width=40%}\n\nMore.\n![Tight](plot.png)\nAfter.')],
      [file("plot.png")],
    );
    expect(placed.sources[0]).toBe(
      'Some text.\n\n::image{ref="plot" width="40%"}\n\nMore.\n\n::image{ref="plot"}\n\nAfter.',
    );
    expect(placed.fileAssets).toEqual([{ ref: "plot", shortDescription: "A rising curve" }]);
    expect(String(markdownToPretext(placed.sources[0]))).toContain('<plus:image ref="plot" width="40%"/>');
  });

  it("leaves an image inside a sentence, a code block, or with no file", () => {
    const source = "See ![inline](plot.png) here.\n\n```\n![code](plot.png)\n```\n\n![gone](missing.png)";
    expect(placeImportedAssets([md(source)], [file("plot.png")]).sources[0]).toBe(source);
  });
});

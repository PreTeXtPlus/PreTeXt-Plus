/**
 * Data files in PreFigure diagrams: how a source names them, what a preview's engine
 * is given in place of a `<read>`, and the note that makes a build draw again.
 */
import { describe, it, expect } from "vitest";
import { generators, renderInputFor, fileInputsFor, type DiagramFile } from "../generators";
import { readFileNames, tableName } from "../generators/prefigure/dataFiles";
import { writeInDataFiles } from "../generators/prefigure/worker/readData";
import {
  addFileToAsset,
  assetsUsingFile,
  diagramFiles,
  filesUsedInPretext,
  renameFileInAsset,
  renameFileInPretext,
} from "../diagramFiles";
import { buildDataFileView } from "../dataFiles";
import { assembleFullProjectSource, assembleProjectFiles } from "../sectionUtils";
import type { Asset, ProjectFile } from "../types/editor";
import type { Division } from "../types/sections";

const { code, used } = generators.prefigure.dataFiles!;

describe("the files a diagram names", () => {
  it("are what it reads, and the pictures it draws, but not in a comment or another element", () => {
    const source = `<diagram>
      <!-- <read filename="old.csv" name="old"/> -->
      <read filename="iris.csv" name="iris" string-columns="['a>b']"/><read name='x' filename = 'sub/x.csv'></read>
      <read filename="iris.csv" name="again"/><read name="none"/><reading filename="no.csv"/>
      <image source="photo.png" dimensions="(1,1)"/>
      <label p="(0,0)"><![CDATA[<read filename="shown.csv"/>]]></label>
    </diagram>`;
    expect(used(source)).toEqual(["iris.csv", "sub/x.csv", "photo.png"]);
    expect(readFileNames(source.replace(/<label.*<\/label>/, ""))).toEqual(["iris.csv", "sub/x.csv"]);
  });

  it("are found in a source that is half typed", () => {
    expect(readFileNames('<diagram><read filename="iris.csv" name="iris"/><coordinates bbox="(0')).toEqual(["iris.csv"]);
    expect(readFileNames('<diagram><read filename="iris')).toEqual([]);
  });
});

describe("a <read> written for the author", () => {
  it("says how the file is written, where that is not how PreFigure expects", () => {
    expect(code("iris.csv", "a,b\n1,2\n")).toBe('<read filename="iris.csv" name="iris"/>');
    expect(code("iris.tsv", "a\tb\n1\t2\n")).toBe('<read filename="iris.tsv" name="iris" delimiter="&#9;"/>');
    expect(code("e.csv", 'a;"b, c"\n1;2')).toBe(`<read filename="e.csv" name="e_data" delimiter=";" quotechar='"'/>`);
    expect(code("s.csv", 'a;b\n1;"x"')).toBe(`<read filename="s.csv" name="s" delimiter=";" quotechar='"'/>`);
    expect(code("empty.csv")).toBe('<read filename="empty.csv" name="empty"/>');
  });

  it("gives the data a name an expression can say, and that breaks nothing of PreFigure's", () => {
    expect(["my-data.v2.csv", "2024.csv", "math.csv", "sub/heights.csv", "class.csv", "--.csv"].map(tableName)).toEqual([
      "my_data_v2", "data_2024", "math_data", "heights", "class_data", "data",
    ]);
  });

  const add = (source: string, name = "iris.csv") =>
    addFileToAsset({ sourceFormat: "prefigure", source }, { path: `data/${name}`, source: "a,b\n" });

  it("goes first in the diagram, or after the last one there", () => {
    expect(add('<diagram dimensions="(3,3)">\n    <grid/>\n</diagram>')).toBe(
      '<diagram dimensions="(3,3)">\n    <read filename="iris.csv" name="iris"/>\n    <grid/>\n</diagram>',
    );
    expect(add("<!-- <diagram> -->\n<diagram><grid/></diagram>")).toBe(
      '<!-- <diagram> -->\n<diagram>\n  <read filename="iris.csv" name="iris"/>\n  <grid/></diagram>',
    );
    expect(add('<diagram>\n  <read filename="a.csv" name="iris"/> <grid/>\n</diagram>')).toBe(
      '<diagram>\n  <read filename="a.csv" name="iris"/>\n  <read filename="iris.csv" name="iris_2"/>\n  <grid/>\n</diagram>',
    );
    expect(add("<diagram>\n</diagram>")).toBe('<diagram>\n  <read filename="iris.csv" name="iris"/>\n</diagram>');
  });

  it("has nowhere to go without a diagram", () => {
    expect(add("")).toBeUndefined();
    expect(add("<diagram/>")).toBeUndefined();
    expect(addFileToAsset({ sourceFormat: "tikz", source: "<diagram></diagram>" }, { path: "data/a.csv", source: "" })).toBeUndefined();
  });
});

describe("a renamed file", () => {
  it("is followed in the elements that name it, and nowhere else", () => {
    const source =
      `<diagram><!-- <read filename="a.csv"/> --><read name="a.csv" filename='a.csv'/><read filename="ba.csv"/>` +
      `<image source="a.csv"/><label>a.csv</label></diagram>`;
    expect(renameFileInAsset({ sourceFormat: "prefigure", source }, "a.csv", "b.csv")).toBe(
      `<diagram><!-- <read filename="b.csv"/> --><read name="a.csv" filename="b.csv"/><read filename="ba.csv"/>` +
        `<image source="b.csv"/><label>a.csv</label></diagram>`,
    );
  });

  it("is followed in a figure written out in the document, but PreTeXt's own <image source> is not one", () => {
    const pretext = (name: string) =>
      `<image source="a.png"/><image><prefigure label="x"><diagram><read filename="${name}" name="a"/></diagram></prefigure></image>`;
    expect(renameFileInPretext(pretext("a.csv"), "a.csv", "b.csv")).toBe(pretext("b.csv"));
    expect(renameFileInPretext(pretext("a.csv"), "a.png", "b.png")).toBe(pretext("a.csv"));
    expect(filesUsedInPretext(pretext("a.csv"))).toEqual(["a.csv"]);
    expect(filesUsedInPretext(`<!-- ${pretext("a.csv")} -->`)).toEqual([]);
  });
});

/** The definition a `<read>` of `text` becomes, unescaped, and the notes made. */
const reading = (text: string, attributes = "") => {
  const { source, notes } = writeInDataFiles(`<diagram><read filename="t.csv" name="t" ${attributes}/></diagram>`, [
    { name: "t.csv", text },
  ]);
  const definition = /^<diagram><definition substitution="no">t = \{(.*)\}<\/definition><\/diagram>$/s.exec(source)?.[1];
  return { table: definition?.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), notes };
};

// Every expectation here is what PreFigure 0.8.1's Python, the engine of a real
// build, does with the same file.
describe("the data a preview's engine is given", () => {
  it("is a table of the columns, numbers as numbers and the rest as text", () => {
    expect(reading("a,b c,d\n0,1.50,x\n-2,1e3,it's\n")).toEqual({
      table: "'a': [0, -2], 'b c': [1.5, 1000], 'd': ['x', 'it\\'s']",
      notes: [],
    });
    expect(reading("a,b\n 1_0 ,+.5\n-inf,NaN").table).toBe("'a': [10, -inf], 'b': [0.5, inf-inf]");
  });

  it("keeps the columns named as text as they are", () => {
    expect(reading("id,n\n007,1\n8,2\n", `string-columns="['id']"`).table).toBe("'id': ['007', '8'], 'n': [1, 2]");
  });

  it("reads the separator and quotation mark the <read> names", () => {
    expect(reading('a\t"b\tc"\n1\t"say ""hi"""\n', `delimiter="&#9;" quotechar='"'`).table).toBe(
      "'a': [1], 'b\\tc': ['say \"hi\"']",
    );
    expect(reading("a,b\n1,'x,\ny'\n").table).toBe("'a': [1], 'b': ['x,\\ny']");
  });

  it("carries what an expression could trip on", () => {
    expect(reading("a,b\nx^2,c\\d\n<&>,p=q\n").table).toBe("'a': ['x^2', '<&>'], 'b': ['c\\\\d', 'p＝q']");
  });

  it("makes a column with one odd value text, as a build does, and says so when it is mostly numbers", () => {
    expect(reading("a,b\n0,1\n1,\n2,0\n")).toEqual({
      table: "'a': [0, 1, 2], 'b': ['1.0', '', '0.0']",
      notes: ["The “b” column of t.csv is read as text, not numbers, because of line 3, where it is blank."],
    });
    expect(reading("a\n1\n2\nNA\n").notes[0]).toContain("line 4, where it says “NA”");
    expect(reading("a\nx\ny\n3\n")).toEqual({ table: "'a': ['x', 'y', '3.0']", notes: [] });
    expect(reading("a\n1e20\n0.00001\nx\n").table).toBe("'a': ['1e+20', '1e-05', 'x']");
  });

  it("points out a space in a column's name", () => {
    expect(reading("a, b\n1, 2\n")).toEqual({
      table: "'a': [1], ' b': [2]",
      notes: ["There is a space at the start of the column name “ b” in t.csv, and it is part of the name."],
    });
  });

  it("ignores values past the last column", () => {
    expect(reading("a,b\n0,1,7\n").table).toBe("'a': [0], 'b': [1]");
  });

  it.each([
    ["a blank line", "a,b\n0,1\n\n2,0\n", "Line 3 of t.csv is blank"],
    ["a blank line at the end", "a,b\n0,1\n\n", "Line 3 of t.csv is blank"],
    ["a short line", "a,b\n0,1\n1\n", "Line 3 of t.csv has 1 value, but the first line names 2 columns"],
    ["the right line after one with a break in it", "a,b\n'x\ny',1\n1\n", "Line 4 of t.csv has 1 value"],
    ["an empty file", "", "t.csv is empty"],
    ["nothing but names", "a,b\n", "t.csv has only one line"],
    ["a quotation mark left open", "a,b\n0,'tis\n1,2\n", "opens a value on line 2 of t.csv and is never closed"],
  ])("stops, as a build would, at %s", (_, text, message) => {
    expect(() => reading(text)).toThrow(message);
  });

  it("stops at a <read> that can't work", () => {
    const read = (tag: string, files: DiagramFile[] = [{ name: "t.csv", text: "a\n1\n" }]) => () =>
      writeInDataFiles(tag, files);
    expect(read('<read name="t"/>')).toThrow("which file to read");
    expect(read('<read filename="t.csv"/>')).toThrow('needs a name for the data');
    expect(read('<read filename="t.csv" name="my-t"/>')).toThrow("needs a name for the data");
    expect(read('<read filename="t.csv" name="t" type="json"/>')).toThrow("as a csv file");
    expect(read('<read filename="t.csv" name="t" delimiter="\\t"/>')).toThrow('delimiter="&#9;"');
    expect(read('<read filename="gone.csv" name="t"/>')).toThrow("the project has no data file with that name");
    expect(read('<read filename="t.csv" name="t"/>', [{ name: "t.csv" }])).toThrow("kept as an upload");
  });

  it("leaves everything else, and the line numbers, as they were", () => {
    const source = '<diagram>\n<!-- <read filename="x"/> -->\n<read\n filename="t.csv"\n name="t">\n</read>\n<grid/>\n</diagram>';
    const { source: written } = writeInDataFiles(source, [{ name: "t.csv", text: "a\n1\n" }]);
    expect(written).toBe(
      '<diagram>\n<!-- <read filename="x"/> -->\n' +
        `<definition substitution="no">t = {'a': [1]}</definition>\n\n\n\n<grid/>\n</diagram>`,
    );
    expect(writeInDataFiles("<diagram/>", [])).toEqual({ source: "<diagram/>", notes: [] });
  });

  it("leaves out a picture the engine has no way to fetch, which would stop it, and says so", () => {
    const { source, notes } = writeInDataFiles('<diagram><image source="photo.png"/><grid/></diagram>', []);
    expect(source).toBe("<diagram><grid/></diagram>");
    expect(notes).toEqual(["photo.png is left out of this preview. It will be in the diagram when you build."]);
  });
});

const iris: ProjectFile = { id: "f1", ref: "iris", path: "data/iris.csv", source: "a,b\n1,2\n" };
const plot: Asset = {
  id: "a1", ref: "plot", title: "Plot", sourceFormat: "prefigure",
  source: '<diagram><read filename="iris.csv" name="iris"/></diagram>',
};

describe("a picture's render input", () => {
  const files = diagramFiles([iris, { ...iris, path: "data/x.xlsx", source: "", binary: true }, { ...iris, path: "dots/iris.csv" }]);

  it("has the files its source reads, and those alone go to the engine", () => {
    expect(files).toEqual([{ name: "iris.csv", text: "a,b\n1,2\n" }, { name: "x.xlsx" }]);
    expect(fileInputsFor(generators.prefigure, plot.source!, files)).toEqual([files[0]]);
    expect(renderInputFor(generators.prefigure, plot.source!, "", files)).toContain("iris.csv\na,b\n1,2\n");
    expect(renderInputFor(generators.prefigure, plot.source!, "", [])).toMatch(/iris\.csv\n$/);
  });

  it("is what it always was for a source that reads none", () => {
    expect(renderInputFor(generators.prefigure, "<diagram/>", "", files)).toBe("<diagram/>\n\0\n\n\0\n");
    expect(renderInputFor(generators.tikz, plot.source!, "", files)).not.toContain("a,b");
  });
});

describe("where a data file is used", () => {
  it("includes the images that read it, and figures written out in the document", () => {
    const divisions = [
      { xmlId: "d", type: "article", title: "D", sourceFormat: "pretext", source: "<p/>" } as Division,
    ];
    const inline = [
      { ...divisions[0], source: `<image><prefigure><diagram><read filename="iris.csv" name="i"/></diagram></prefigure></image>` },
    ];
    expect(assetsUsingFile([plot, { ...plot, ref: "other", source: "<diagram/>" }], iris).map((a) => a.ref)).toEqual(["plot"]);
    expect(buildDataFileView({ divisions, assets: [plot] }, [iris])).toEqual([
      { ref: "iris", file: iris, inDocument: true, usedAs: ["diagram"], usedByAssets: [plot], status: "linked" },
    ]);
    expect(buildDataFileView({ divisions: inline }, [iris])[0]).toMatchObject({ usedAs: ["diagram"], status: "linked" });
    expect(buildDataFileView({ divisions }, [iris])[0]).toMatchObject({ usedAs: [], status: "unused" });
  });
});

describe("the note a build sees a changed file by", () => {
  const inline = '<image><prefigure label="in"><diagram><read filename="iris.csv" name="i"/></diagram></prefigure></image>';
  const sample = '<pre><![CDATA[<prefigure><read filename="iris.csv"/></prefigure>]]></pre>';
  const divisions: Division[] = [
    { xmlId: "doc", type: "article", title: "D", sourceFormat: "pretext", source: `<plus:image ref="plot"/>\n${inline}\n${sample}` },
  ];
  const noted = { ...iris, digest: "md5 abc" };
  const NOTE = /<!-- iris\.csv: md5 abc\.[^>]*--><read filename="iris.csv"/g;

  it("is inside each diagram that reads it, and changes with the file", () => {
    const single = assembleFullProjectSource(divisions, "doc", "", [plot], undefined, [], [], [noted]);
    expect(single.match(NOTE)).toHaveLength(2);
    expect(single).toContain(sample);
    expect(assembleFullProjectSource(divisions, "doc", "", [plot], undefined, [], [], [{ ...noted, digest: "md5 d" }])).not.toBe(single);
  });

  it("is in the diagram's own file in a multi-file project", () => {
    const files = assembleProjectFiles(divisions, "doc", "", [plot], undefined, [], [], [noted]);
    expect(files.find((f) => f.path === "prefigure/plot.xml")?.content.match(NOTE)).toHaveLength(1);
    expect(files.find((f) => f.path === "main.ptx")?.content.match(NOTE)).toHaveLength(1);
  });

  it("is not written where nothing says what is in the file, or for one with no such name", () => {
    expect(assembleFullProjectSource(divisions, "doc", "", [plot], undefined, [], [], [iris])).not.toContain("<!-- iris");
    const other = { ...noted, path: "data/a--b.csv" };
    expect(assembleFullProjectSource(divisions, "doc", "", [plot], undefined, [], [], [other])).not.toContain("md5");
    const dashes = { ...plot, source: '<diagram><read filename="a--b.csv" name="i"/></diagram>' };
    expect(assembleFullProjectSource(divisions, "doc", "", [dashes], undefined, [], [], [other])).toContain("<!-- a- -b.csv: md5");
  });
});

# Data files

Plan for letting an author use a data file in a document: a spreadsheet readers
download, a csv a program reads, a dataset a PreFigure diagram plots. PreTeXt allows each
to be a file beside the source or text typed into it, and this covers both.

**Status:** All three stages are built, 2026-12-26: files, their panel and download links
(1), data for programs (2), and data for PreFigure diagrams (3). What stage 3 does in place
of a change to PreFigure is under [When PreFigure can ask](#when-prefigure-can-ask).

## The model

A data file is a **project file kept in the folder `data/`**. There is no new kind of
record. `project_file` already holds what an interactive loads, as text in `source` or as
one upload, at a `path` in the external directory. A data file adds two things to that:

- its `ref` is an ID the author chooses, because the document names it, and
- it has a `title`.

An interactive's file still has an opaque `file_…` ref and no title.

**The author never chooses between "external" and "inline".** A text file (`csv`, `tsv`,
`json`, `txt`, …) is kept as text and edited here; anything else is an upload. Where
PreTeXt wants the text in the source, assembly puts it there. Where it wants a file, the
archive ships one. Both come from the one record.

A placeholder says what the document does with the file, as an exercise's does:

| Use | Author writes | Assembly makes | Stage |
| --- | --- | --- | --- |
| Link readers download | `<plus:dataurl ref="budget"/>` | `<dataurl source="data/budget.xlsx">Budget</dataurl>` | 1 |
| Data a program reads | `<plus:datafile ref="iris"/>`, and `add-files="iris"` on the program | `<datafile xml:id="iris" label="iris" filename="iris.csv"><pre>…</pre></datafile>` | 2 |
| Data a diagram plots | `<read filename="iris.csv" name="iris"/>` in the PreFigure source | the same, with the file in the data directory | 3 |

One file can be used all three ways. PreTeXt typed by hand (`<dataurl source="data/…">`)
works too, since the file is where it says.

### Why not snippets

The panel is shared with snippets; the record is not. A snippet has no file name, which a
program and a diagram both name the data by, and it cannot hold an upload, so a
spreadsheet could not be one. A `raw` snippet inside a hand-written `<datafile><pre>` does
work today and will keep working.

### Why not part of the PreFigure image

A dataset is often used more than once: plotted, read by a program, and offered for
download. Kept inside an image it could be used by nothing else, and an image record holds
one attachment, its stored picture. Instead, a PreFigure image's drawer lists the files its
source reads and offers to add one, so the author does not have to leave the image to do
it.

## What core does (checked 2026-12-24, pretext `a856a96`)

PreTeXt has **two** directories, both declared in docinfo:
`<directories external="…" data="…"/>`. `@data` is new (2026-07-30).

| Element | Reads from |
| --- | --- |
| `<dataurl source>` | external |
| `<datafile>` with `<pre source>`, `<program database>` | external |
| PreFigure `<read filename>`, TikZ | data |
| Asymptote, Sage plots | neither |

So the archive keeps one copy, `assets/data/iris.csv`, and declares the data directory
*inside* the external one: `<directories external="../assets" data="../assets/data"/>`.
Checked with a real `pretext build web` (CLI 2.60.0, prefig 0.8.1): the link, both forms
of `<datafile>` and the diagram all found their file.

- **A declared data directory that is missing is fatal** to a build. It is declared only
  when the project has data files, and one already in the author's docinfo is replaced or
  dropped, since no archive ships the directory it names.
- **Everything in both directories is published.** A built website holds each data file
  twice, at `external/data/` and `data/`. The form says that data files are published.
- **PreFigure caches by the diagram's source alone.** With the csv changed from 3 rows to
  5 and the cache kept, the figure still showed 3 points. Writing the file's digest into
  the diagram as an XML comment fixed it, which is what Stage 3 does.
- **A PDF links to the website.** `<dataurl source>` becomes the publication file's base
  URL followed by the path, so with no base URL set the link in a PDF goes nowhere.

How a program finds its data (checked 2026-12-26 with CLI 2.60.0, running activecode
Python in a browser):

- **On an ordinary website a program finds a file only on its own page**, by file name, and
  with or without `add-files`. When it is not there, the page asks Runestone's server for
  it, which is how a book hosted there finds one from another page. (The request was seen;
  it has not been tried on Runestone.)
- **An `add-files` ID that nothing in the document has stops the build.**
- **`<pre source>` goes stale.** The CLI reads the file once and keeps what it read until
  the *source* changes, so a csv edited in a downloaded project was ignored by the next
  build. The live preview draws the element empty.
- **Text in the document is tidied**: PreTeXt takes off blank lines at either end and any
  indentation every line shares. A csv is unaffected. 20,000 rows built without trouble.
- **A PDF shows the first 20 rows and 60 columns**, `hide` or not (`rows` and `cols` change
  that). Read from the stylesheet, not checked in a PDF.

### Where the guide is out of date

Worth reporting upstream; none of it changes this plan.

- The docinfo section says the data directory is for "images and programs". Programs use
  the external directory.
- The section on managed directories does not mention the data directory.
- PreFigure's `<read>` is not covered.
- `add-files` is "(Server based code only)" in the section on programs, and recommended
  for every program in the section on data files.
- The data file section's pointer to `<dataurl>` links to itself (`topic-datafile`, where
  `topic-dataurl` is meant).
- In core, the deprecation check for `program/@datafile` tests `//datafile[@datafile]`,
  so it never fires.

## Decisions

1. **2026-12-26: project files count toward the account's asset limit** (100 free, 200
   student, none for a paid account). Every project file counts, an interactive's scripts
   included, not only data files. This can be relaxed later. As with images, an account
   already over its limit keeps what it has, and backups never count.
2. **2026-12-26: data files are listed in the Snippets panel**, as a group of their own.
   They will not be used often enough to earn an icon on the rail.
3. **The folder is `data/`**, so a file's path is `data/<file name>` and its file name is
   unique in the project. An interactive's files are in a folder named for its ref, so no
   *new* interactive can have the ID `data`. One that already does keeps it. The editor
   enforces this, not the server, which would otherwise refuse to copy or back up a
   project holding such an interactive.
4. **A text file that is not UTF-8, or is over 1 MB, is stored as an upload.** Reading it
   as text would corrupt the first and be refused for the second. It can still be linked,
   but not edited here, nor used by a program.
5. **2026-12-26: a program's data is written into the document**, not named with
   `<pre source>`, for the reasons above. A downloaded project includes it from the one
   copy in `assets/data/` with `xi:include`, so editing that file changes the link, the
   program and the diagram together (the diagram once its note is edited too, see Stage 3).
6. **2026-12-26: the editor gives PreFigure's browser engine the data itself**, by writing
   each file into the source it renders, rather than waiting for a change to PreFigure. The
   change is still wanted, and would let that code go.
7. **The preview reads a csv as a build does, not as the browser's engine would.** The two
   differ, and a picture that looks right here and comes out blank in a build is worse than
   an error.

## Stage 1: files, panel, download links

**Records.** A data file's ref and title are saved, projected from the collaborative
document, copied and backed up like its path. The asset limit counts it.

**Panel.** The Snippets panel gains a "Data files" group with its own [+]. A row shows the
title, file name and ID, and whether the document uses the file. A placeholder naming a
file that does not exist is listed as missing, and opens the creation form.

**Creating.** Upload a file, or start a text file by name. The title, ID and file name are
suggested from the upload until edited.

**The open file.** A text file opens in the code editor. An upload opens too, with a note
in place of the editor, because its drawer is where its embed code is. The drawer has the
title, ID, file name, embed code, Download and Delete.

**The link.** `<plus:dataurl ref/>` works in all three formats, is renamed and removed with
the file, and opens it on Ctrl/Cmd+click. Its text is the file's title, or its file name
if it has none; `title="…"` on the placeholder says something else for that link.

- A link belongs in a sentence, unlike everything else placed so far. Where only blocks
  may go, assembly gives it a paragraph of its own.
- Neither converter leaves a placeholder in a sentence. `@pretextbook/remark-pretext`
  reads a directive only on a line of its own, and leaves `:dataurl{ref="budget"}` in a
  sentence as text; `@pretextbook/latex-pretext` takes `\plus` for a block and ends the
  paragraph there. Until they do, the editor carries these links around the conversion
  itself.

**Preview.** The renderer takes a link to `external/…` for a link to another division and
disables it. The editor makes it a download again, of the file as it is in the editor.

**Builds.** The assembler is given the project's files, and archives declare the data
directory as above.

## Stage 2: data for programs

**The placeholder.** `<plus:datafile ref/>` works in all three formats, as a block. Where
the author wants the file used but not shown, that is PreTeXt's own `@hide`, which passes
through from the placeholder like any attribute, as do `@rows` and `@cols`. A `<datafile>`
has an `xml:id`, so one placed twice needs an `instance` name, as an image does, and
programs on two pages need the file placed on both. The program itself can only be written
in PreTeXt, since neither converter can write its attributes: a LaTeX or Markdown author
puts it in a PreTeXt snippet.

**The drawer.** "Use as" switches the embed code between a link and data for a program,
which can be hidden, and says what to add to the program. For an upload it says why a
program cannot read it: PreTeXt can hold an image in a `<datafile>`, but not a spreadsheet.

**`add-files` is kept right.** Renaming a data file's ID, or deleting it, changes the
`add-files` of every program that names it, under each instance. The code editor marks an
ID that the document does not have as an error, since a build would stop there, and says
what to write instead. Where it cannot be sure, it says nothing.

**Preview.** Programs run in the live preview, and read the file as it is in the editor. An
857 KB csv made a render take 1.4 seconds, off the main thread.

**Builds.** The assembler is sent the text of data files. Both forms of the archive were
built and their programs run.

## Stage 3: data for diagrams

An image's source reads a file with PreFigure's own `<read filename="iris.csv"
name="iris"/>`. There is no placeholder: the file is named by its path inside `data/`, as
PreFigure names it.

**The image's drawer** has a "Data" section: the files its source reads, each opening on a
click, any the project lacks, and "Add data…", which picks a file or creates one and writes
the `<read>`. It looks at the file for its separator, and says so in the `<read>` when it is
not a comma. It also names `"` as the quote mark, which PreFigure otherwise takes to be `'`.

**The open file.** The preview pane shows a diagram that reads it, redrawn as the file is
edited and stored as from the image's own pane. A file read by several has a choice of
them. "Use as" offers the `<read>` to copy, and deleting the file says which images read it.

**Renaming.** A diagram names the file, not its ID, so a new *file name* is written into
every `<read>` of the old one, in images and in figures written out in the document.

**The preview.** Each `<read>` is replaced by the `<definition>` it amounts to before the
engine sees it. The three iris examples and `read_scatter` in PreFigure draw what
its own snapshots show. 5,000 rows took 89 ms and 50,000 rows (833 KB) took 727 ms.

What PreFigure 0.8.1's Python does with an awkward csv, found by running it on 13 of them,
and what the preview does:

| In the file | In a build | In the preview |
| --- | --- | --- |
| A blank line, even the last; a row with too few values; nothing, or only a header | The diagram is not drawn | An error saying so, with the line |
| One value in a column that is not a number | The whole column is text, and points are lost or misplaced | Drawn the same way, with a note naming the line |
| A space beside a column name | It is part of the name | The same, with a note |
| Too many values in a row | They are ignored | The same |

**The stored picture's digest** includes the name and text of each file the source reads, in
`renderInput.ts` and `Content#render_input` alike. For a diagram that reads none it is what
it was, so no stored picture went stale.

**Builds.** Assembly writes a note inside each `<diagram>` that reads a file, with the
file's MD5, so a changed file is drawn again. Checked with a real build in both forms of the
archive. In a downloaded project the author edits the csv themselves, and has to edit the
note as well, which is what it tells them.

### When PreFigure can ask

PreFigure's browser engine does not report a file it cannot find: it draws an empty plot.
It already asks the page for typeset labels, and could ask for a file's contents the same
way, which would help PreFigure's own playground as much as this editor. Then:

- `generators/prefigure/worker/readData.ts` goes, and the worker answers the engine from the
  files it is sent with each render, which nothing else would have to change for.
- Its checks are worth keeping in some form for as long as the engine's two builds read a
  csv differently, either here or as a fix in PreFigure to one of them.
- An `<image source>` in a diagram, which the preview leaves out and says so, could be drawn.

## Not done

- Renaming a file does not rewrite a path typed by hand (`source="data/old.csv"`), nor the
  name a program opens (`open("old.csv")`). A placeholder names the ID, so it is unaffected,
  and a diagram's `<read>` is rewritten.
- **Redrawing every diagram that reads a changed file.** Only the one on show is drawn. The
  others keep their old picture in the document preview until they are opened. Builds are
  right.
- An uploaded csv (over 1 MB, or not UTF-8) in a diagram's preview, which has only the text
  of text files. A build reads it.
- **Data for TikZ.** Core gives it the data directory, and the browser engine takes files
  (`latex()` has a `files` option in mp-tikz-wasm 0.5.0), so it could be added as a
  `GeneratorDataFiles`. Read from the engine's code, not tried. Core gives Asymptote and Sage
  plots neither directory.
- Telling an author that a program and its data are on different pages. Which divisions
  share a page is an output's setting, so the drawer only says to keep them together.
- Checking `add-files` in an exercise made in the exercise designer.
- Duplicating a data file.
- Replacing an upload in place. Delete it, and create the new one under the same ID.
- A table view of a csv.
- `<program database="…">`: an upload in `data/` is where it would look, but nothing
  helps an author write it.

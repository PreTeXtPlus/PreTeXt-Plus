# Document settings

File → Document Settings, in the editor, is where an author sets what holds for the whole
document: its `<docinfo>` element, and its language.

It is to the source what [publication settings](publication-settings.md) are to a build. The
docinfo says what the document *is* (its macros, what it calls an activity), so it is part of
the source, edited in the editor and shared live with collaborators. The publication file says
how one build of it looks.

## What is offered

| Tab | Settings | In the docinfo |
| --- | --- | --- |
| General | Language | `@xml:lang` on `<pretext>`, not in the docinfo |
| | Description, short title, document ID, edition, Runestone shelf | `blurb`, `initialism`, `document-id`, `blurb/@shelf` |
| | Author biographies (books), slide alignment (slideshows) | `author-biographies/@length`, `defaults/slides/@valign` |
| Math | Macros, packages, number every displayed equation | `macros`, `math-package`, `numbering/@equations` |
| Images | Default width and margins | `defaults/images` |
| | LaTeX, Asymptote and PreFigure preambles | `latex-image-preamble`, `asymptote-preamble`, `prefigure-preamble` |
| Names & references | Cross-reference style, renamed elements | `defaults/xrefs/@text`, `rename` |
| Code | Default language, download, time limit, compiler arguments, Parsons language | `defaults/programs`, `defaults/parsons` |

Anything else is typed in the XML view of the same dialog.

Three things are left out on purpose:

- **Default line numbers for programs.** The Guide documents `defaults/programs/@line-numbers`, but
  the pinned PreTeXt draws the same page with it as without.
- **`directories`.** The app writes it when it assembles a document.
- **What PreTeXt has moved to the publication file** (`brandlogo` and the like). An author who
  types one in the XML view is told where it went.

`numbering/@equations` is the other way about: it is missing from the schema, but the Guide
documents it and PreTeXt honors it. `programs/@timeout` in the schema is read as `@timelimit`.

## The starting description

Every project's docinfo starts from `app/default_docs/docinfo.xml`, whose `<blurb>` says only
that the document was made here. The dialog shows that text (`default_blurb` in the project's
JSON) as a placeholder and offers the project's own description in its place. An untouched
blurb is left as it is.

## Shared macros and preamble

An account has a `common_docinfo`, and a project can use it in place of its own
(`use_common_docinfo`). Nothing saves an edit to it: the old dialog kept one until the page was
reloaded. The dialog therefore shows the shared settings read-only and offers to copy them in.
It mentions them only when they hold more than what every account starts with, or when the
project already uses them.

## Not done yet

- A page for the account's own document settings, so that shared ones can be edited.
- For each setting, *import mine* and *save to mine*, with a copy in the project rather than a
  link to the account.
- Then retiring `use_common_docinfo`, copying the shared docinfo into each project that has it on.

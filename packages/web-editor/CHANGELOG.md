# Changelog

## Unreleased

- **File → Document Settings replaces Edit Macros / Edit Preamble.** One dialog for the
  whole `<docinfo>` — description, macros, packages, image defaults and preambles,
  cross-reference style, renamed elements, program defaults — with the XML behind them,
  and for the document's language, which has left the top bar. It fixes the old dialog
  saving an `&` or `<` in a macro unescaped, which left the docinfo malformed and showed
  an empty box the next time it was opened; a docinfo saved that way is repaired when the
  dialog opens. Breaking for hosts: `DocinfoEditor` and its types are now
  `DocumentSettingsDialog`, `DocumentSettingsDialogProps` and `DocumentSettingsValue`,
  and `Editors` no longer takes `onCommonDocinfoChange`, since the shared docinfo is not
  edited there. New optional `Editors` props: `projectDescription`, `defaultBlurb`.

## 0.8.0

- **Separate an asset's build `source` value from its thumbnail URL.** Added an optional
  `Asset.fileRef` field — the exact string emitted as the `source` attribute of a
  file-backed `<image>` element (a bare external-asset filename like
  `"euler-painting.png"`, which the PreTeXt build server resolves under `external/`).
  `Asset.url` is now documented as the asset-manager thumbnail only (`<img src={url}>`).
  All `<image source>` emit sites now use `fileRef ?? url`, so the previous behavior is
  preserved for hosts that only set `url`.

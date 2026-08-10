# OpenEdge Project Editor

A Visual Studio Code custom editor for `openedge-project.json`, the project descriptor used by
Progress OpenEdge / ABL tooling. It replaces the raw JSON view with a form, while leaving the
file itself — comments, key order and formatting included — intact.

## Features

- **Form editing** for every key in the schema: build paths, database connections, startup
  procedures, preprocessor settings and project metadata.
- **Comment- and format-preserving writes.** Editing a field rewrites only that value. Hand
  written comments, blank lines and indentation survive.
- **Profiles** are edited as a scope: pick a profile from the header and the form edits that
  profile's overrides, showing inherited project values as placeholders.
- **Ordered build paths** — `buildPath` order is PROPATH order, so entries can be moved up and
  down.
- **Path checking** with a folder/file picker; paths inside the workspace are stored relative
  and forward-slashed so the file stays portable.
- **Schema validation** in the plain text editor too, via a `jsonValidation` contribution.

Open any `openedge-project.json` and the editor is used automatically. To get the raw file back,
use *Reopen Editor With…* → *Text Editor*, or the built-in **JSON** view in the header.

## Development

```powershell
npm install
npm run compile     # or: npm run watch
npm test
```

Press <kbd>F5</kbd> to launch an Extension Development Host on the `examples/` folder.

## Schema

The form is generated from `resources/openedge-project.schema.json`, vendored from
[vscode-abl](https://github.com/vscode-abl/vscode-abl) (`resources/openedge.schema.json`). Because
the form is schema-driven rather than hand-maintained, refreshing that file is how you pick up new
configuration keys.

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A VS Code extension contributing a single **custom text editor** (`viewType: openedge.project.editor`) that replaces the default JSON editor for any file named `openedge-project.json` — the project descriptor used by Progress OpenEdge / ABL tooling. It renders a form over the JSON and writes edits back to the underlying `TextDocument` without reformatting it.

## Commands

```powershell
npm install
npm run compile        # tsc -p ./   → src/*.ts to out/*.js (CommonJS)
npm run watch
npm test               # compiles, then node --test over test/**/*.test.js
node --test test/form.test.js     # a single file
```

<kbd>F5</kbd> launches an Extension Development Host on `examples/` (see [.vscode/launch.json](.vscode/launch.json)).

`media/*` is **not** compiled — `tsconfig.json` sets `rootDir: src`, so [media/main.js](media/main.js) is plain IIFE JavaScript shipped as-is. Editing it needs no build step; editing `src/` does. There is no linter.

## The schema is the source of truth

The form is **generated from** [resources/openedge-project.schema.json](resources/openedge-project.schema.json), vendored from [vscode-abl](https://github.com/vscode-abl/vscode-abl)'s `resources/openedge.schema.json` (as of commit `f3a7568`). Enums become dropdowns, booleans become checkboxes, `description` becomes help text, `required` becomes a badge.

This matters because the previous hand-maintained field list had silently diverged from the real schema and was writing configuration the ABL extension could not read. **Do not hand-add fields.** To pick up new keys, re-vendor the schema file; only add code when a key needs a control the generic renderer doesn't produce.

Consequences worth knowing:
- `profiles[]` entries are `{ name, inherits?, value: { … } }`. Config keys live **inside `value`**, never flat on the profile. Profiles are narrower than the root in two ways: fewer keys, *and* a narrower shape per key — profile `buildPath` entries have 7 properties to the root's 11 and no `speedscript` type. So every schema lookup in `main.js` goes through `scopeProps()`, which returns `ROOT_PROPS` or `PROFILE_PROPS`; reaching for `ROOT_PROPS` directly inside a renderer is the bug that offers profile fields the schema rejects.
- Some list properties (`mainFileExtensions`, `includeFileExtensions`, `buildPath[].deployment`) declare `items` but **omit `"type": "array"`**. `isArrayProp()` keys off `items`, not `type`, so they render as lists; testing `type` alone silently wrote `".p, .w"` where the ABL extension expects `[".p", ".w"]`.
- There is no `dependencies` key in the schema, and `procedures[]` entries are `{ name, mode }` — not `{ path, mode }`. Both were wrong before; tests pin them.
- Project identity is an `anyOf` (`artifactId` **or** `name`), not a `required` entry, so the per-field badge cannot express it. `renderAnyOfNotice()` reads `SCHEMA.anyOf` and warns when no branch is satisfied. `name` is deprecated in favour of `artifactId` — detected by matching /deprecated/ against the schema `description`, not a hardcoded list — so General leads with `artifactId`, `name` sits under Advanced, and a file identified only by `name` gets a nudge rather than a warning.

The schema is also registered via `contributes.jsonValidation`, so the plain text editor validates the same file.

## Architecture

Two processes, one message channel.

**Extension host** — [src/extension.ts](src/extension.ts) registers [src/OpenEdgeProjectEditorProvider.ts](src/OpenEdgeProjectEditorProvider.ts), which owns the `TextDocument`, builds the webview HTML (CSP with a per-load nonce, schema embedded as a JSON `<script>`), and performs what the webview cannot: filesystem checks and native pickers. [src/jsonDiff.ts](src/jsonDiff.ts) holds the document-rewriting logic as pure functions with no `vscode` import, so it is testable under plain Node.

**Webview** — [media/main.js](media/main.js) holds the parsed config in a module-level `state`, renders the form from the schema, and posts state back.

There is **no UI component library**. `@vscode/webview-ui-toolkit` was removed after Microsoft deprecated it; everything is plain HTML styled with VS Code theme variables in [media/style.css](media/style.css). The only runtime dependency is `jsonc-parser`. Keep it that way unless there's a strong reason — it also means `localResourceRoots` covers `media/` alone.

### Message protocol

| Direction | Type | Purpose |
|---|---|---|
| ext → web | `update` | full document text + workspace root path |
| ext → web | `pathCheckResult` / `pathSelectionResult` | replies keyed by `requestId` |
| web → ext | `applyChanges` | the form's state object, diffed against the document |
| web → ext | `updateDocument` | raw replacement text, from the JSON view only |
| web → ext | `checkPath` / `selectPath` | async requests carrying a `requestId` |

One `pendingRequests` map correlates replies. **`selectPath` always replies, even on cancel** — the webview holds a callback per request and would otherwise leak it.

### Writing back to the document

Form edits do **not** re-serialize the file. `save()` posts the whole state object; the host runs `applyStateToText()`, which parses with `jsonc-parser`, walks both trees for the shallowest differing nodes, and applies one `modify()` per change. Comments, key order, blank lines and indentation outside the edited values survive. Two deliberate rules in `collectChanges`:

- **Arrays are descended into only when lengths match.** A length change means items moved, so the array is replaced wholesale.
- **Additions of empty arrays/objects are dropped**, so rendering a section never injects `"procedures": []` into a file that had no such key. An array going from non-empty to empty is a change, not an addition, so it still writes `[]`.

`replaceDocumentText` then trims the common prefix/suffix and issues a single `WorkspaceEdit` over just the differing span. Unknown keys survive throughout, because `state` is the parsed object mutated in place rather than a rebuilt projection.

### The echo loop (most important invariant)

Any write fires `onDidChangeTextDocument`, which pushes an `update` back to the webview. Without a guard this rebuilds the DOM and destroys input focus on every keystroke.

The guard is in `updateContent()`: it returns early when `JSON.stringify(canonical(state)) === JSON.stringify(canonical(parsed))`. `canonical()` sorts keys and strips empty containers, **mirroring the host's diff rules** — state legitimately carries containers the document does not. Change one side and you must change the other; [test/echoGuard.test.js](test/echoGuard.test.js) exists to catch exactly that, driving the real save path and extracting the real `canonical()` out of `main.js`.

### Form rendering

`render()` rebuilds the page from `state` each time. Scope is a single variable: `activeProfile === null` edits the document root, otherwise `target()` returns `state.profiles[i].value`. Sections come from the `SECTIONS` table, filtered by what the schema allows in the current scope, so profile mode hides project-only sections automatically.

`setValue()` deletes a key when its value is cleared, rather than writing `""` — the file stays free of empty noise.

## Testing

[test/helpers/fakeDom.js](test/helpers/fakeDom.js) boots `media/main.js` in a `vm` context against a minimal DOM stub, so the webview is testable without launching VS Code. It collapses `setTimeout` so debounced path checks resolve synchronously, and exposes `click`/`navTo`/`savedState` for driving the form. Assert on **the shapes written to `savedState()`** — that is what the ABL extension has to read back.

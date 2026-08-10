import { applyEdits, modify, parse as parseJsonc, FormattingOptions } from 'jsonc-parser';

/** A single difference between the document on disk and the state held by the webview. */
export interface JsonChange {
    /** Property path to the shallowest node that differs. */
    path: (string | number)[];
    /** New value, or undefined to delete the property. */
    value: unknown;
}

/**
 * Rewrites oldText so it holds newState, editing only the values that actually changed.
 * Everything the form did not touch — comments, key order, blank lines, hand-rolled
 * indentation — survives untouched. Returns oldText when there is nothing to change.
 */
export function applyStateToText(oldText: string, newState: unknown, formattingOptions: FormattingOptions): string {
    // Nothing to preserve in an empty file, and jsonc-parser has no root to edit.
    if (oldText.trim() === '') {
        return stringify(newState, formattingOptions);
    }

    const oldState = parseJsonc(oldText);
    const changes: JsonChange[] = [];
    collectChanges(oldState, newState, [], changes);

    if (changes.length === 0) {
        return oldText;
    }

    // A change at the root (e.g. the file held an array or a scalar) can't be expressed as a
    // property edit, so fall back to a full rewrite.
    if (changes.some(change => change.path.length === 0)) {
        return stringify(newState, formattingOptions);
    }

    // Re-apply against the running text so each modify() sees valid offsets.
    let newText = oldText;
    for (const change of changes) {
        newText = applyEdits(newText, modify(newText, change.path, change.value, { formattingOptions }));
    }
    return newText;
}

/**
 * Walks two parsed values in parallel and records the shallowest nodes that differ.
 * Descends into objects always, and into arrays only when the lengths match — a length
 * change means items moved, so replacing the array wholesale is the honest edit.
 */
export function collectChanges(oldValue: unknown, newValue: unknown, currentPath: (string | number)[], out: JsonChange[]) {
    if (deepEqual(oldValue, newValue)) {
        return;
    }

    if (isPlainObject(oldValue) && isPlainObject(newValue)) {
        for (const key of Object.keys(newValue)) {
            if (!(key in oldValue)) {
                // The form pre-creates empty containers (buildPath, procedures, ...) for every
                // config it renders. Writing those into a file that never had them is noise.
                if (!isEmptyContainer(newValue[key])) {
                    out.push({ path: [...currentPath, key], value: newValue[key] });
                }
            } else {
                collectChanges(oldValue[key], newValue[key], [...currentPath, key], out);
            }
        }
        for (const key of Object.keys(oldValue)) {
            if (!(key in newValue)) {
                out.push({ path: [...currentPath, key], value: undefined });
            }
        }
        return;
    }

    if (Array.isArray(oldValue) && Array.isArray(newValue) && oldValue.length === newValue.length) {
        for (let i = 0; i < newValue.length; i++) {
            collectChanges(oldValue[i], newValue[i], [...currentPath, i], out);
        }
        return;
    }

    out.push({ path: currentPath, value: newValue });
}

function stringify(value: unknown, formattingOptions: FormattingOptions): string {
    return JSON.stringify(value, null, formattingOptions.insertSpaces ? formattingOptions.tabSize : '\t');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEmptyContainer(value: unknown): boolean {
    return (Array.isArray(value) && value.length === 0)
        || (isPlainObject(value) && Object.keys(value).length === 0);
}

function deepEqual(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

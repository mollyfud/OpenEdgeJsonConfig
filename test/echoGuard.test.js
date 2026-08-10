// The webview short-circuits redundant updates by comparing canonical(state) with the
// re-parsed document. If that comparison ever stops matching, every keystroke rebuilds the
// DOM and input focus is lost - so it is tested against the real save path, end to end.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { applyStateToText } = require('../out/jsonDiff.js');
const { parse } = require('jsonc-parser');

const FMT = { insertSpaces: true, tabSize: 2, eol: '\n' };

/** Pulls the real canonical() out of the shipped webview script. */
function loadCanonical() {
    const source = fs.readFileSync(path.join(__dirname, '..', 'media', 'main.js'), 'utf8');
    const start = source.indexOf('function canonical(value) {');
    assert.ok(start > -1, 'canonical() not found in media/main.js');
    const end = source.indexOf('\n    }', source.indexOf('return value;', start)) + '\n    }'.length;
    return eval('(' + source.slice(start, end) + ')');
}

const canonical = loadCanonical();

/** True when the document echoed back after a save is recognised as "no change". */
function survivesEcho(docText, mutate) {
    const state = parse(docText);
    mutate(state);
    const echoed = parse(applyStateToText(docText, state, FMT));
    return JSON.stringify(canonical(state)) === JSON.stringify(canonical(echoed));
}

const DOC = '{\n  // hand written\n  "name": "Molly Tools",\n  "version": "1.0"\n}';

test('typing into a field does not trigger a re-render', () => {
    assert.ok(survivesEcho(DOC, s => { s.name = 'Molly Tools 2'; }));
});

test('a save with no change does not trigger a re-render', () => {
    assert.ok(survivesEcho(DOC, () => {}));
});

test('containers the form invents do not trigger a re-render', () => {
    assert.ok(survivesEcho(DOC, s => {
        s.buildPath = [];
        s.procedures = [];
        s.preprocessor = {};
        s.profiles = [];
    }));
});

test('adding a build path does not trigger a re-render', () => {
    assert.ok(survivesEcho(DOC, s => { s.buildPath = [{ type: 'source', path: 'x' }]; }));
});

test('adding a profile in schema shape does not trigger a re-render', () => {
    assert.ok(survivesEcho(DOC, s => { s.profiles = [{ name: 'p1', value: {} }]; }));
});

test('editing a nested field does not trigger a re-render', () => {
    assert.ok(survivesEcho(
        '{\n  "buildPath": [{ "type": "source", "path": "a" }]\n}',
        s => { s.buildPath[0].path = 'b'; }
    ));
});

test('emptying an array does not trigger a re-render', () => {
    assert.ok(survivesEcho(
        '{\n  "buildPath": [{ "type": "source", "path": "a" }]\n}',
        s => { s.buildPath = []; }
    ));
});

test('a genuine external edit still triggers a re-render', () => {
    const state = parse(DOC);
    const external = parse('{ "name": "Changed Elsewhere", "version": "1.0" }');
    assert.notEqual(JSON.stringify(canonical(state)), JSON.stringify(canonical(external)));
});

test('key order alone does not trigger a re-render', () => {
    assert.equal(
        JSON.stringify(canonical({ a: 1, b: 2 })),
        JSON.stringify(canonical({ b: 2, a: 1 }))
    );
});

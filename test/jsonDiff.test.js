const test = require('node:test');
const assert = require('node:assert');
const { applyStateToText } = require('../out/jsonDiff.js');
const { parse } = require('jsonc-parser');

const FMT = { insertSpaces: true, tabSize: 2, eol: '\n' };

const ORIGINAL = `{
  // The display name shown in the OpenEdge panel
  "name": "Molly Tools",
  "version": "1.0",

  /* Runtime settings, tuned by hand - do not reformat */
  "oeversion": "13.0",
  "numThreads": 1,
  "buildPath": [
    {
      "type": "source",       // main source root
      "path": "c:/AI_Projects/MollyTools"
    }
  ],
  "dbConnections": []
}`;

test('editing one scalar preserves comments, blank lines and layout', () => {
    const state = parse(ORIGINAL);
    state.name = 'Renamed Tools';
    // the form pre-creates these containers on render
    state.procedures = [];
    state.preprocessor = {};

    const out = applyStateToText(ORIGINAL, state, FMT);

    assert.ok(out.includes('/* Runtime settings, tuned by hand - do not reformat */'), 'block comment');
    assert.ok(out.includes('// The display name shown in the OpenEdge panel'), 'line comment');
    assert.ok(out.includes('// main source root'), 'trailing comment');
    assert.ok(out.includes('"version": "1.0",\n\n'), 'blank line');
    assert.equal(parse(out).name, 'Renamed Tools');
    assert.ok(out.includes('"dbConnections": []'), 'existing empty array untouched');

    const changedLines = ORIGINAL.split('\n').filter((line, i) => line !== out.split('\n')[i]);
    assert.equal(changedLines.length, 1, 'exactly one line should differ');
});

test('empty containers the form invents are not written into the file', () => {
    const state = parse(ORIGINAL);
    state.name = 'X';
    state.procedures = [];
    state.profiles = [];
    const out = applyStateToText(ORIGINAL, state, FMT);
    assert.ok(!out.includes('procedures'), 'procedures should not appear');
    assert.ok(!out.includes('profiles'), 'profiles should not appear');
});

test('nested edit inside an array item keeps sibling comments', () => {
    const state = parse(ORIGINAL);
    state.buildPath[0].path = 'c:/NewPath';
    const out = applyStateToText(ORIGINAL, state, FMT);
    assert.ok(out.includes('// main source root'));
    assert.equal(parse(out).buildPath[0].path, 'c:/NewPath');
    assert.equal(parse(out).buildPath[0].type, 'source');
});

test('adding an array item keeps the rest of the file and the indent style', () => {
    const state = parse(ORIGINAL);
    state.buildPath.push({ type: 'propath', path: 'c:/Other' });
    const out = applyStateToText(ORIGINAL, state, FMT);
    assert.ok(out.includes('/* Runtime settings, tuned by hand - do not reformat */'));
    assert.equal(parse(out).buildPath.length, 2);
    assert.match(out, /\n {4}\{/, 'nested objects indented with 4 spaces');
});

test('deleting a key leaves the others and their comments intact', () => {
    const state = parse(ORIGINAL);
    delete state.version;
    const out = applyStateToText(ORIGINAL, state, FMT);
    assert.equal(parse(out).version, undefined);
    assert.equal(parse(out).name, 'Molly Tools');
    assert.ok(out.includes('// The display name shown in the OpenEdge panel'));
});

test('emptying an existing array does write []', () => {
    const state = parse(ORIGINAL);
    state.buildPath = [];
    const out = applyStateToText(ORIGINAL, state, FMT);
    assert.deepEqual(parse(out).buildPath, []);
});

test('an unchanged state returns the text byte for byte', () => {
    assert.equal(applyStateToText(ORIGINAL, parse(ORIGINAL), FMT), ORIGINAL);
});

test('an empty document falls back to a full write', () => {
    assert.equal(applyStateToText('   ', { name: 'X' }, FMT), '{\n  "name": "X"\n}');
});

test('a tab indented file keeps tabs for newly inserted blocks', () => {
    const tabbed = '{\n\t"name": "T",\n\t"buildPath": []\n}';
    const state = parse(tabbed);
    state.buildPath.push({ type: 'source', path: 'x' });
    const out = applyStateToText(tabbed, state, { insertSpaces: false, tabSize: 1, eol: '\n' });
    assert.ok(out.includes('\n\t\t{'), 'new block indented with tabs');
});

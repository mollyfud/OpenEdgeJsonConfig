// Drives media/main.js against a DOM stub. The point of these tests is the data shapes the
// form writes: they are what the ABL extension has to read back.
const test = require('node:test');
const assert = require('node:assert');
const { mountForm, readExample } = require('./helpers/fakeDom');

const EXAMPLE = readExample();

function mounted() {
    const form = mountForm();
    form.send({ type: 'update', text: EXAMPLE, workspacePath: 'c:/project' });
    return form;
}

test('renders the example project without throwing', () => {
    const form = mounted();
    assert.ok(form.navLabels().length > 0, 'navigation rendered');
    assert.ok(form.find(n => n.tag === 'h2'), 'a section heading rendered');
    assert.ok(!form.find(n => n.className === 'parse-error'), 'no parse error');
});

test('schema enums become dropdowns', () => {
    const form = mounted();
    const selects = form.findAll(n => n.tag === 'select');
    assert.ok(
        selects.some(s => (s.children || []).some(o => o.value === '12.8')),
        'oeversion should offer the schema enum values'
    );
});

test('a new profile uses the schema shape { name, value }', () => {
    const form = mounted();
    form.click('Add profile');
    const profile = form.savedState().profiles[0];

    assert.equal(typeof profile.name, 'string');
    assert.ok(profile.name.length > 0);
    assert.ok(profile.value && typeof profile.value === 'object', 'value object present');
    assert.ok(!('oeversion' in profile), 'config keys must not be flat on the profile');
    assert.ok(!('buildPath' in profile), 'config keys must not be flat on the profile');
});

test('profile scope only offers keys the schema allows inside value', () => {
    const form = mounted();
    form.click('Add profile');
    const labels = form.navLabels();

    assert.ok(labels.some(l => l.startsWith('General')), 'General remains');
    assert.ok(!labels.some(l => l.startsWith('Advanced')), 'Advanced is project-only');
    assert.ok(!labels.some(l => l.startsWith('Startup')), 'procedures are project-only');
});

test('startup procedures are written as { name, mode }', () => {
    const form = mounted();
    form.navTo('Startup Procedures');
    form.click('+ Add procedure');
    const procedure = form.savedState().procedures[0];

    assert.ok('name' in procedure, 'schema requires name');
    assert.ok('mode' in procedure, 'schema requires mode');
    assert.ok(!('path' in procedure), 'path is not part of the schema');
    assert.ok(['init', 'once', 'persistent', 'super'].includes(procedure.mode));
});

test('adding a build path preserves existing entries and unknown keys', () => {
    const form = mounted();
    form.navTo('Build Path');
    form.click('+ Add build path');
    const buildPath = form.savedState().buildPath;

    assert.equal(buildPath.length, 3);
    assert.ok('type' in buildPath[2] && 'path' in buildPath[2]);
    assert.equal(buildPath[1].documentation, 'openedge.json', 'unlisted keys survive');
});

test('build paths can be reordered, because PROPATH order is significant', () => {
    const form = mounted();
    form.navTo('Build Path');

    const down = form.findAll(n => n.title === 'Move down');
    assert.ok(down.length > 0, 'reorder controls rendered');
    down[0].fire('click');

    const after = form.savedState().buildPath.map(b => b.type);
    assert.deepEqual(after, ['propath', 'source'], 'first entry moved down');
});

test('there is no Dependencies section, since the schema has no such key', () => {
    const form = mounted();
    assert.ok(!form.navLabels().some(l => /dependencies/i.test(l)));
});

test('preprocessor is a typed field list, not free-form key/value pairs', () => {
    const form = mounted();
    form.navTo('Preprocessor');

    const selects = form.findAll(n => n.tag === 'select');
    assert.ok(selects.some(s => (s.children || []).some(o => o.value === 'windows')), 'opsys enum');
    assert.ok(form.findAll(n => n.type === 'checkbox').length > 0, 'batchMode checkbox');
    assert.ok(!form.find(n => n.tag === 'button' && /add preprocessor/i.test(n.textContent)));
});

test('every label is associated with a real input', () => {
    const form = mounted();
    const labels = form.findAll(n => n.tag === 'label' && n.htmlFor);
    const ids = new Set(form.findAll(n => (n.tag === 'input' || n.tag === 'select') && n.id).map(n => n.id));

    assert.ok(labels.length > 0);
    labels.forEach(label => assert.ok(ids.has(label.htmlFor), 'orphan label: ' + label.textContent));
});

test('malformed JSON surfaces an error instead of throwing', () => {
    const form = mountForm();
    form.send({ type: 'update', text: '{ "name": ', workspacePath: 'c:/x' });
    const error = form.find(n => n.className === 'parse-error');
    assert.ok(error, 'error panel rendered');
    assert.ok(error.textContent.length > 0);
});

test('comments parse, and // inside a string is not stripped', () => {
    const form = mountForm();
    form.send({ type: 'update', text: '{\n // hi\n "name": "X", "version": "1.0"\n}', workspacePath: 'c:/x' });
    assert.ok(!form.find(n => n.className === 'parse-error'), 'comment tolerated');

    form.send({ type: 'update', text: '{"name":"http://example.com/x","version":"1"}', workspacePath: 'c:/x' });
    assert.ok(!form.find(n => n.className === 'parse-error'), 'url in a string survived comment stripping');
});

// The schema declares these with `items` but no `"type": "array"`. Writing a comma-joined
// string instead of a list is exactly the kind of drift the ABL extension cannot read back.
test('list properties are written as arrays even when the schema omits "type"', () => {
    const form = mounted();
    form.navTo('Advanced');
    form.typeInto('Main File Extensions', '.p, .w, .cls');

    assert.deepEqual(form.savedState().mainFileExtensions, ['.p', '.w', '.cls']);
});

test('buildPath deployment is a list of directories, not a string', () => {
    const form = mounted();
    form.navTo('Build Path');
    form.typeInto('Deployment', 'out/one, out/two');

    assert.deepEqual(form.savedState().buildPath[0].deployment, ['out/one', 'out/two']);
});

// Profiles narrow buildPath: seven keys, and no 'speedscript'. Offering the root's wider
// shape let the form write entries that fail validation against our own schema.
test('profile buildPath offers only the narrower shape the schema allows there', () => {
    const form = mounted();
    form.click('Add profile');
    form.navTo('Build Path');
    form.click('+ Add build path');

    const types = form.findAll(n => n.tag === 'select')
        .find(s => (s.children || []).some(o => o.value === 'source'));
    assert.ok(types, 'type dropdown rendered');
    assert.ok(
        !types.children.some(o => o.value === 'speedscript'),
        'speedscript is project-only and invalid inside a profile'
    );

    const labels = form.findAll(n => n.tag === 'label').map(l => l.textContent);
    ['Includes File', 'Excludes File', 'Gen', 'Deployment'].forEach(absent => {
        assert.ok(!labels.some(l => l.startsWith(absent)), absent + ' is not a profile key');
    });
    assert.ok(labels.some(l => l.startsWith('Includes')), 'keys the profile does allow remain');
});

test('project scope still offers the full buildPath shape', () => {
    const form = mounted();
    form.navTo('Build Path');

    const types = form.findAll(n => n.tag === 'select')
        .find(s => (s.children || []).some(o => o.value === 'source'));
    assert.ok(types.children.some(o => o.value === 'speedscript'), 'speedscript is a project type');

    const labels = form.findAll(n => n.tag === 'label').map(l => l.textContent);
    assert.ok(labels.some(l => l.startsWith('Gen')), 'project-only keys are still rendered');
});

test('cleared fields drop the key rather than writing an empty string', () => {
    const form = mounted();
    form.navTo('Advanced');
    const input = form.find(n => n.tag === 'input' && n.type === 'text' && n.value === 'Molly Tools');
    assert.ok(input, 'name field found');
    input.value = '';
    input.fire('input');
    assert.ok(!('name' in form.savedState()), 'name key removed when cleared');
});

// The schema deprecates `name` in favour of `artifactId`, so General must lead with the
// replacement and the old key must not be the one a new project reaches for first.
test('General offers artifactId; the deprecated name key is under Advanced', () => {
    const form = mounted();
    const general = form.findAll(n => n.tag === 'label').map(l => l.textContent);
    assert.ok(general.some(l => l.startsWith('Artifact Id')), 'artifactId is a General field');
    assert.ok(!general.some(l => l.startsWith('Name')), 'name is not in General');

    form.navTo('Advanced');
    const advanced = form.findAll(n => n.tag === 'label').map(l => l.textContent);
    assert.ok(advanced.some(l => l.startsWith('Name')), 'name remains editable under Advanced');
});

// The identity rule lives in `anyOf`, not `required`, so no field badge can express it.
test('a project satisfying no anyOf branch is warned about its missing identity', () => {
    const form = mountForm();
    form.send({ type: 'update', text: '{"version":"1","charset":"utf-8"}', workspacePath: 'c:/x' });

    const notice = form.find(n => String(n.className || '').startsWith('notice'));
    assert.ok(notice, 'notice rendered when neither artifactId nor name is set');
    assert.match(notice.className, /warn/);
    assert.match(notice.textContent, /Artifact Id or Name/);
});

test('a project identified only by the deprecated key is nudged, not warned', () => {
    const form = mounted();   // the example uses `name`, not `artifactId`
    const notice = form.find(n => String(n.className || '').startsWith('notice'));

    assert.ok(notice, 'notice rendered');
    assert.doesNotMatch(notice.className, /warn/, 'a valid document is not an error');
    assert.match(notice.textContent, /deprecates/);
});

test('a project using artifactId gets no identity notice at all', () => {
    const form = mountForm();
    form.send({ type: 'update', text: '{"artifactId":"tools","version":"1","charset":"utf-8"}', workspacePath: 'c:/x' });

    assert.ok(!form.find(n => String(n.className || '').startsWith('notice')), 'nothing to say');
});

test('numeric bounds come from the schema, not a hardcoded minimum', () => {
    const form = mounted();
    const group = form.findAll(n => String(n.className) === 'field')
        .find(g => g.children[0] && g.children[0].textContent.startsWith('Num Threads'));
    assert.ok(group, 'numThreads field rendered');

    const input = group.children[1];
    assert.equal(input.min, '1', 'schema minimum');
    assert.equal(input.max, '32', 'schema maximum, previously unexpressed');
});

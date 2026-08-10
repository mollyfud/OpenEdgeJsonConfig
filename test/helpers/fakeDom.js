// A DOM stub just rich enough to run media/main.js outside VS Code. It is deliberately
// minimal: it exists so the form's behaviour and the shapes it writes can be asserted,
// not to emulate a browser.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');

function makeElement(tag) {
    const node = { tag, children: [], listeners: {} };
    let text = '';
    Object.defineProperty(node, 'textContent', {
        get: () => text || node.children.map(child => child.textContent).join(''),
        set: value => { text = value; node.children.length = 0; },
        configurable: true,
        enumerable: true
    });
    node.appendChild = child => { node.children.push(child); return child; };
    node.addEventListener = (event, fn) => { (node.listeners[event] = node.listeners[event] || []).push(fn); };
    node.fire = event => (node.listeners[event] || []).forEach(fn => fn({ target: node }));
    return node;
}

function walk(node, fn) {
    if (!node) { return; }
    fn(node);
    (node.children || []).forEach(child => walk(child, fn));
}

/** Boots media/main.js and returns handles for driving and inspecting it. */
function mountForm() {
    const schemaText = fs.readFileSync(path.join(ROOT, 'resources', 'openedge-project.schema.json'), 'utf8');
    const source = fs.readFileSync(path.join(ROOT, 'media', 'main.js'), 'utf8');

    const app = makeElement('div');
    const posted = [];
    const sandbox = {
        console,
        setTimeout: fn => fn(),   // collapse debounces so path checks resolve synchronously
        clearTimeout: () => {},
        acquireVsCodeApi: () => ({ postMessage: message => posted.push(message) }),
        document: {
            activeElement: null,
            getElementById: id => (id === 'oe-schema' ? { textContent: schemaText } : app),
            createElement: makeElement
        },
        window: { addEventListener: (event, fn) => { sandbox.__onmessage = fn; } }
    };
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox, { filename: 'main.js' });

    const findAll = predicate => {
        const hits = [];
        walk(app, node => { if (predicate(node)) { hits.push(node); } });
        return hits;
    };
    const find = predicate => findAll(predicate)[0] || null;

    return {
        app,
        posted,
        find,
        findAll,
        send: message => sandbox.__onmessage({ data: message }),
        /** The state from the most recent save, i.e. what would be written to disk. */
        savedState: () => {
            for (let i = posted.length - 1; i >= 0; i--) {
                if (posted[i].type === 'applyChanges') { return posted[i].state; }
            }
            return null;
        },
        navLabels: () => findAll(node => String(node.className || '').startsWith('nav-item')).map(n => n.textContent),
        click: label => {
            const button = find(node => node.tag === 'button' && node.textContent === label);
            if (!button) { throw new Error('no button labelled "' + label + '"'); }
            button.fire('click');
        },
        navTo: label => {
            const item = find(node => String(node.className || '').startsWith('nav-item') && node.textContent.startsWith(label));
            if (!item) { throw new Error('no nav item "' + label + '"'); }
            item.fire('click');
        },
        /** Types into the field carrying the given label, as a user would. */
        typeInto: (label, value) => {
            const group = find(node => String(node.className) === 'field'
                && node.children[0] && node.children[0].textContent.startsWith(label));
            if (!group) { throw new Error('no field labelled "' + label + '"'); }
            const input = group.children[1];
            input.value = value;
            input.fire('input');
        }
    };
}

function readExample() {
    return fs.readFileSync(path.join(ROOT, 'examples', 'openedge-project.json'), 'utf8');
}

module.exports = { mountForm, readExample, makeElement };

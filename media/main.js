(function () {
    const vscode = acquireVsCodeApi();

    /** The vendored openedge-project schema, embedded in the page by the extension host. */
    const SCHEMA = JSON.parse(document.getElementById('oe-schema').textContent);
    const ROOT_PROPS = SCHEMA.properties;
    const ROOT_REQUIRED = SCHEMA.required || [];
    /** What the schema permits inside a profile's `value` object — a narrower set than the
     *  root, and narrower per property too: profile buildPath entries have fewer keys and
     *  no 'speedscript' type. Every schema lookup must go through scopeProps(). */
    const PROFILE_PROPS = SCHEMA.properties.profiles.items.properties.value.properties;

    // Sections are ordered by how often they get edited, not by schema order.
    // `artifactId` leads General and `name` sits in Advanced because the schema marks name
    // deprecated in favour of artifactId — the form should not steer people to the old key.
    const SECTIONS = [
        { id: 'general', label: 'General', keys: ['artifactId', 'version', 'oeversion', 'charset', 'graphicalMode', 'numThreads', 'extraParameters', 'buildDirectory'] },
        { id: 'buildPath', label: 'Build Path', array: 'buildPath', primary: ['type', 'path'] },
        { id: 'dbConnections', label: 'Databases', array: 'dbConnections', primary: ['name', 'connect', 'schemaFile', 'aliases'] },
        { id: 'procedures', label: 'Startup Procedures', array: 'procedures', primary: ['name', 'mode'] },
        { id: 'preprocessor', label: 'Preprocessor', object: 'preprocessor' },
        { id: 'advanced', label: 'Advanced', keys: ['groupId', 'name', 'defaultProfileDisplayName', 'noExtensionBehavior', 'commentStyle', 'mainFileExtensions', 'includeFileExtensions'] }
    ];

    /**
     * The schema states its identity rule as `anyOf: [{required:[artifactId]}, {required:[name]}]`
     * rather than in `required`, so no per-field badge can express it — it is a choice between
     * fields, and one of the choices is deprecated. Both facts are read back out of the schema.
     */
    const ANY_OF_GROUPS = (SCHEMA.anyOf || []).map(branch => branch.required || []).filter(keys => keys.length > 0);
    const ANY_OF_KEYS = ANY_OF_GROUPS.reduce((all, keys) => all.concat(keys), []);

    function isDeprecated(key) {
        const prop = ROOT_PROPS[key];
        return !!prop && /deprecated/i.test(prop.description || '');
    }

    /** The section that hosts the notice: the one holding a non-deprecated alternative. */
    const ANY_OF_SECTION = (SECTIONS.find(section =>
        (section.keys || []).some(key => ANY_OF_KEYS.indexOf(key) !== -1 && !isDeprecated(key))
    ) || {}).id;

    /** Keys that get a folder/file picker next to the text box. */
    const FOLDER_FIELDS = new Set(['path', 'build', 'xref', 'gen', 'buildDirectory']);
    const FILE_FIELDS = new Set(['schemaFile', 'includesFile', 'excludesFile', 'documentation']);

    let state = {};
    let rawText = '';
    let workspacePath = '';
    let activeSection = 'general';
    /** null edits the project defaults; a number indexes state.profiles. */
    let activeProfile = null;
    let activeView = 'form';

    const pendingRequests = new Map();
    let requestSeq = 0;

    let root;
    let sourceTextArea;

    // ---------------------------------------------------------------- messaging

    window.addEventListener('message', event => {
        const message = event.data;
        if (message.type === 'update') {
            rawText = message.text;
            workspacePath = message.workspacePath;
            updateContent();
            return;
        }
        const pending = pendingRequests.get(message.requestId);
        if (pending) {
            pendingRequests.delete(message.requestId);
            pending(message);
        }
    });

    function request(type, payload, callback) {
        const requestId = 'r' + (++requestSeq);
        pendingRequests.set(requestId, callback);
        vscode.postMessage(Object.assign({ type, requestId, workspacePath }, payload));
    }

    function save() {
        vscode.postMessage({ type: 'applyChanges', state: state });
    }

    // ---------------------------------------------------------------- state sync

    function updateContent() {
        if (sourceTextArea && document.activeElement !== sourceTextArea) {
            sourceTextArea.value = rawText;
        }

        let parsed;
        try {
            parsed = rawText.trim() === '' ? {} : JSON.parse(stripComments(rawText));
        } catch (err) {
            renderParseError(err);
            return;
        }

        // Mirrors the extension host's diff rules (see canonical) so that the document echoed
        // back after our own save is recognised as unchanged. Without this every keystroke
        // would rebuild the DOM and steal focus.
        if (JSON.stringify(canonical(state)) === JSON.stringify(canonical(parsed))) {
            return;
        }

        state = parsed;
        if (activeProfile !== null && !(state.profiles || [])[activeProfile]) {
            activeProfile = null;
        }
        render();
    }

    function stripComments(text) {
        return text.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/.*/g, m => m[0] === '"' ? m : '');
    }

    // Mirrors the extension host's diff rule: a missing key and an empty container mean the
    // same thing. Keys are sorted so ordering differences don't count as changes either.
    function canonical(value) {
        if (Array.isArray(value)) {
            return value.map(canonical);
        }
        if (value && typeof value === 'object') {
            const result = {};
            Object.keys(value).sort().forEach(key => {
                const child = value[key];
                const isEmpty = (Array.isArray(child) && child.length === 0)
                    || (child && typeof child === 'object' && !Array.isArray(child) && Object.keys(child).length === 0);
                if (!isEmpty) {
                    result[key] = canonical(child);
                }
            });
            return result;
        }
        return value;
    }

    /** The object the form is currently editing: the document root, or a profile's value. */
    function target() {
        if (activeProfile === null) {
            return state;
        }
        const profile = state.profiles[activeProfile];
        if (!profile.value) {
            profile.value = {};
        }
        return profile.value;
    }

    /** Writes a value, removing the key entirely when cleared so the file stays tidy. */
    function setValue(obj, key, value) {
        if (value === '' || value === undefined || value === null) {
            delete obj[key];
        } else {
            obj[key] = value;
        }
        save();
    }

    // ---------------------------------------------------------------- dom helpers

    function el(tag, props, children) {
        const node = document.createElement(tag);
        Object.assign(node, props || {});
        (children || []).forEach(child => node.appendChild(child));
        return node;
    }

    function debounce(fn, ms) {
        let timer;
        return function (...args) {
            clearTimeout(timer);
            timer = setTimeout(() => fn.apply(null, args), ms);
        };
    }

    let fieldSeq = 0;
    function nextFieldId() {
        return 'f' + (++fieldSeq);
    }

    // ---------------------------------------------------------------- shell

    function render() {
        if (!root) {
            root = document.getElementById('app');
        }
        root.textContent = '';
        root.appendChild(renderHeader());

        if (activeView === 'source') {
            root.appendChild(renderSourceView());
            return;
        }

        const layout = el('div', { className: 'layout' });
        layout.appendChild(renderNav());
        const content = el('div', { className: 'content', id: 'content' });
        renderSection(content);
        layout.appendChild(content);
        root.appendChild(layout);
    }

    function renderHeader() {
        const header = el('div', { className: 'header' });

        const scopeLabel = el('label', { className: 'scope-label', htmlFor: 'scope-select', textContent: 'Editing' });
        const scope = el('select', { className: 'scope-select', id: 'scope-select' });
        scope.appendChild(el('option', { value: '', textContent: 'Project defaults' }));
        (state.profiles || []).forEach((profile, index) => {
            scope.appendChild(el('option', { value: String(index), textContent: 'Profile: ' + (profile.name || 'unnamed') }));
        });
        scope.value = activeProfile === null ? '' : String(activeProfile);
        scope.addEventListener('change', () => {
            activeProfile = scope.value === '' ? null : Number(scope.value);
            if (activeProfile !== null && !SECTION_ALLOWED(activeSection)) {
                activeSection = 'general';
            }
            render();
        });

        const addProfile = el('button', { className: 'btn', textContent: 'Add profile' });
        addProfile.addEventListener('click', () => {
            if (!state.profiles) {
                state.profiles = [];
            }
            state.profiles.push({ name: uniqueProfileName(), value: {} });
            activeProfile = state.profiles.length - 1;
            save();
            render();
        });

        header.appendChild(el('div', { className: 'header-left' }, [scopeLabel, scope, addProfile]));

        const viewToggle = el('div', { className: 'segmented' });
        [['form', 'Form'], ['source', 'JSON']].forEach(([id, label]) => {
            const button = el('button', {
                className: 'segment' + (activeView === id ? ' active' : ''),
                textContent: label
            });
            button.addEventListener('click', () => {
                activeView = id;
                render();
            });
            viewToggle.appendChild(button);
        });
        header.appendChild(viewToggle);

        return header;
    }

    function uniqueProfileName() {
        const taken = new Set((state.profiles || []).map(p => p.name));
        let n = 1;
        while (taken.has('profile' + n)) {
            n++;
        }
        return 'profile' + n;
    }

    function SECTION_ALLOWED(sectionId) {
        const section = SECTIONS.find(s => s.id === sectionId);
        return sectionKeys(section).length > 0;
    }

    /** The property schemas that apply to whatever scope the form is currently editing. */
    function scopeProps() {
        return activeProfile === null ? ROOT_PROPS : PROFILE_PROPS;
    }

    /** Keys of a section that are editable in the current scope. */
    function sectionKeys(section) {
        const keys = section.keys || [section.array || section.object];
        return keys.filter(key => scopeProps()[key]);
    }

    function renderNav() {
        const nav = el('nav', { className: 'nav' });
        SECTIONS.forEach(section => {
            if (sectionKeys(section).length === 0) {
                return;
            }
            const count = section.array ? (target()[section.array] || []).length : 0;
            const item = el('button', {
                className: 'nav-item' + (activeSection === section.id ? ' active' : ''),
                textContent: section.label
            });
            if (section.array && count > 0) {
                item.appendChild(el('span', { className: 'nav-count', textContent: String(count) }));
            }
            item.addEventListener('click', () => {
                activeSection = section.id;
                render();
            });
            nav.appendChild(item);
        });

        if (activeProfile !== null) {
            const remove = el('button', { className: 'btn danger nav-remove', textContent: 'Delete this profile' });
            remove.addEventListener('click', () => {
                state.profiles.splice(activeProfile, 1);
                if (state.profiles.length === 0) {
                    delete state.profiles;
                }
                activeProfile = null;
                save();
                render();
            });
            nav.appendChild(remove);
        }
        return nav;
    }

    // ---------------------------------------------------------------- sections

    function renderSection(content) {
        const section = SECTIONS.find(s => s.id === activeSection) || SECTIONS[0];
        content.appendChild(el('h2', { textContent: section.label }));

        if (activeProfile !== null) {
            content.appendChild(renderProfileIdentity());
        }

        const notice = section.id === ANY_OF_SECTION ? renderAnyOfNotice() : null;
        if (notice) {
            content.appendChild(notice);
        }

        if (section.array) {
            renderArraySection(content, section);
        } else if (section.object) {
            renderObjectSection(content, section);
        } else {
            const data = target();
            const props = scopeProps();
            sectionKeys(section).forEach(key => {
                content.appendChild(scalarField(data, key, props[key], ROOT_REQUIRED.indexOf(key) !== -1));
            });
        }
    }

    /**
     * Warns when the document satisfies no `anyOf` branch, and nudges when it satisfies one
     * only through a deprecated key. Profiles have no identity rule, so this is root-only.
     */
    function renderAnyOfNotice() {
        if (activeProfile !== null || ANY_OF_GROUPS.length === 0) {
            return null;
        }
        const satisfied = ANY_OF_GROUPS.filter(keys => keys.every(key => isSet(state, key)));
        const preferred = ANY_OF_KEYS.filter(key => !isDeprecated(key)).map(humanize);

        if (satisfied.length === 0) {
            return el('p', {
                className: 'notice warn',
                textContent: 'This project has no identity yet. The schema requires '
                    + ANY_OF_KEYS.map(humanize).join(' or ') + '.'
            });
        }
        if (preferred.length > 0 && satisfied.every(keys => keys.some(isDeprecated))) {
            return el('p', {
                className: 'notice',
                textContent: 'This project is identified by '
                    + satisfied[0].map(humanize).join(' and ')
                    + ', which the schema deprecates. ' + preferred.join(' or ')
                    + ' is the replacement — the old key is under Advanced.'
            });
        }
        return null;
    }

    function isSet(obj, key) {
        return obj[key] !== undefined && obj[key] !== null && obj[key] !== '';
    }

    /** Name and inheritance live on the profile itself, not inside its value object. */
    function renderProfileIdentity() {
        const profile = state.profiles[activeProfile];
        const box = el('div', { className: 'profile-identity' });

        const nameProp = SCHEMA.properties.profiles.items.properties.name;
        box.appendChild(scalarField(profile, 'name', nameProp, true, () => render()));

        const inheritsProp = SCHEMA.properties.profiles.items.properties.inherits;
        const options = ['', 'default'].concat(
            (state.profiles || []).filter((_, i) => i !== activeProfile).map(p => p.name).filter(Boolean)
        );
        box.appendChild(selectField(profile, 'inherits', inheritsProp, options, false));
        return box;
    }

    function renderArraySection(content, section) {
        const data = target();
        const items = data[section.array] || [];
        const itemSchema = scopeProps()[section.array].items;

        if (items.length === 0) {
            content.appendChild(el('p', { className: 'empty', textContent: emptyMessage(section.id) }));
        }

        items.forEach((item, index) => {
            content.appendChild(renderArrayItem(section, itemSchema, data, items, item, index));
        });

        const add = el('button', { className: 'btn primary', textContent: '+ Add ' + singular(section.label) });
        add.addEventListener('click', () => {
            if (!data[section.array]) {
                data[section.array] = [];
            }
            data[section.array].push(defaultItem(itemSchema));
            save();
            render();
        });
        content.appendChild(add);
    }

    function renderArrayItem(section, itemSchema, data, items, item, index) {
        const card = el('div', { className: 'card' });

        const head = el('div', { className: 'card-head' });
        head.appendChild(el('span', { className: 'card-index', textContent: '#' + (index + 1) }));
        const controls = el('div', { className: 'card-controls' });

        // buildPath order is PROPATH order, so reordering is a real editing operation.
        const up = el('button', { className: 'icon-btn', textContent: '↑', title: 'Move up', disabled: index === 0 });
        up.addEventListener('click', () => moveItem(items, index, -1));
        const down = el('button', { className: 'icon-btn', textContent: '↓', title: 'Move down', disabled: index === items.length - 1 });
        down.addEventListener('click', () => moveItem(items, index, 1));
        const remove = el('button', { className: 'icon-btn danger', textContent: '✕', title: 'Remove' });
        remove.addEventListener('click', () => {
            items.splice(index, 1);
            if (items.length === 0) {
                delete data[section.array];
            }
            save();
            render();
        });
        [up, down, remove].forEach(button => controls.appendChild(button));
        head.appendChild(controls);
        card.appendChild(head);

        const required = itemSchema.required || [];
        const primary = section.primary || Object.keys(itemSchema.properties);
        primary.forEach(key => {
            if (itemSchema.properties[key]) {
                card.appendChild(scalarField(item, key, itemSchema.properties[key], required.indexOf(key) !== -1));
            }
        });

        // The schema allows many optional per-entry keys; showing all of them inline would
        // bury the two that matter, so they live behind a disclosure.
        const extras = Object.keys(itemSchema.properties).filter(key => primary.indexOf(key) === -1);
        if (extras.length > 0) {
            const details = el('details', { className: 'extras' });
            const setCount = extras.filter(key => item[key] !== undefined).length;
            details.open = setCount > 0;
            details.appendChild(el('summary', {
                textContent: 'More options' + (setCount > 0 ? ' (' + setCount + ' set)' : '')
            }));
            extras.forEach(key => {
                details.appendChild(scalarField(item, key, itemSchema.properties[key], required.indexOf(key) !== -1));
            });
            card.appendChild(details);
        }
        return card;
    }

    function moveItem(items, index, delta) {
        const [moved] = items.splice(index, 1);
        items.splice(index + delta, 0, moved);
        save();
        render();
    }

    function defaultItem(itemSchema) {
        const item = {};
        (itemSchema.required || []).forEach(key => {
            const prop = itemSchema.properties[key];
            if (!prop) {
                return;
            }
            if (prop.enum) {
                item[key] = prop.enum[0];
            } else if (prop.type === 'array') {
                item[key] = [];
            } else {
                item[key] = '';
            }
        });
        return item;
    }

    function emptyMessage(id) {
        return {
            buildPath: 'No build paths yet. Add source and PROPATH entries — their order is the PROPATH order.',
            dbConnections: 'No database connections yet.',
            procedures: 'No startup procedures yet. These run after DB connections and PROPATH are set up.'
        }[id] || 'Nothing configured yet.';
    }

    function singular(label) {
        return { 'Build Path': 'build path', 'Databases': 'connection', 'Startup Procedures': 'procedure' }[label] || label.toLowerCase();
    }

    /**
     * The preprocessor node is a fixed set of typed properties, not a free-form map, so it
     * renders as a normal field list rather than editable key/value pairs.
     */
    function renderObjectSection(content, section) {
        const data = target();
        const objectSchema = scopeProps()[section.object];
        if (!data[section.object]) {
            data[section.object] = {};
        }
        const node = data[section.object];
        content.appendChild(el('p', { className: 'section-help', textContent: objectSchema.description || '' }));
        Object.keys(objectSchema.properties).forEach(key => {
            content.appendChild(scalarField(node, key, objectSchema.properties[key], false));
        });
    }

    // ---------------------------------------------------------------- fields

    /**
     * Several list properties in the schema declare `items` but omit `"type": "array"` —
     * mainFileExtensions, includeFileExtensions and buildPath[].deployment. Keying off
     * `type` alone rendered those as plain text boxes, writing ".p, .w" where the ABL
     * extension expects [".p", ".w"]. `items` is the reliable signal.
     */
    function isArrayProp(prop) {
        return prop.type === 'array' || prop.items !== undefined;
    }

    function scalarField(obj, key, prop, required, onChange) {
        if (prop.enum) {
            return selectField(obj, key, prop, [''].concat(prop.enum.map(String)), required, onChange);
        }
        if (prop.type === 'boolean') {
            return booleanField(obj, key, prop, onChange);
        }
        if (isArrayProp(prop)) {
            return listField(obj, key, prop, required, onChange);
        }
        if (prop.type === 'integer' || prop.type === 'number') {
            return numberField(obj, key, prop, required, onChange);
        }
        if (FOLDER_FIELDS.has(key) || FILE_FIELDS.has(key)) {
            return pathField(obj, key, prop, required, onChange);
        }
        return textField(obj, key, prop, required, onChange);
    }

    function fieldShell(key, prop, required, control, id) {
        const group = el('div', { className: 'field' });
        const label = el('label', { htmlFor: id, textContent: humanize(key) });
        if (required) {
            label.appendChild(el('span', { className: 'required', textContent: 'required', title: 'Required by the schema' }));
        }
        group.appendChild(label);
        group.appendChild(control);
        if (prop.description) {
            group.appendChild(el('p', { className: 'help', textContent: prop.description }));
        }
        return group;
    }

    function humanize(key) {
        return key
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .replace(/^./, c => c.toUpperCase());
    }

    /** In a profile, unset fields show the inherited project value as placeholder text. */
    function inheritedHint(obj, key) {
        if (activeProfile === null || obj !== target()) {
            return '';
        }
        const inherited = state[key];
        if (inherited === undefined || inherited === null || typeof inherited === 'object') {
            return '';
        }
        return 'Inherited: ' + inherited;
    }

    function textField(obj, key, prop, required, onChange) {
        const id = nextFieldId();
        const input = el('input', {
            type: 'text',
            id: id,
            value: obj[key] === undefined ? '' : String(obj[key]),
            placeholder: inheritedHint(obj, key)
        });
        input.addEventListener('input', () => {
            setValue(obj, key, input.value);
            if (onChange) {
                onChange();
            }
        });
        return fieldShell(key, prop, required, input, id);
    }

    function numberField(obj, key, prop, required, onChange) {
        const id = nextFieldId();
        const input = el('input', {
            type: 'number',
            id: id,
            value: obj[key] === undefined ? '' : String(obj[key]),
            placeholder: inheritedHint(obj, key)
        });
        // Bounds come from the schema (numThreads is 1..32); a hardcoded min silently
        // disagreed with it and expressed no maximum at all.
        if (prop.minimum !== undefined) {
            input.min = String(prop.minimum);
        }
        if (prop.maximum !== undefined) {
            input.max = String(prop.maximum);
        }
        input.addEventListener('input', () => {
            // An empty box means "unset", not 1 — snapping to a default made the field
            // impossible to retype.
            if (input.value.trim() === '') {
                setValue(obj, key, undefined);
            } else {
                const parsed = parseInt(input.value, 10);
                if (!isNaN(parsed)) {
                    setValue(obj, key, parsed);
                }
            }
            if (onChange) {
                onChange();
            }
        });
        return fieldShell(key, prop, required, input, id);
    }

    function booleanField(obj, key, prop, onChange) {
        const id = nextFieldId();
        const group = el('div', { className: 'field field-inline' });
        const input = el('input', { type: 'checkbox', id: id, checked: obj[key] === true });
        input.addEventListener('change', () => {
            obj[key] = input.checked;
            save();
            if (onChange) {
                onChange();
            }
        });
        group.appendChild(input);
        const label = el('label', { htmlFor: id, textContent: humanize(key) });
        group.appendChild(label);
        if (prop.description) {
            group.appendChild(el('p', { className: 'help', textContent: prop.description }));
        }
        return group;
    }

    function selectField(obj, key, prop, options, required, onChange) {
        const id = nextFieldId();
        const select = el('select', { id: id });
        options.forEach(option => {
            select.appendChild(el('option', {
                value: String(option),
                textContent: option === '' ? '(not set)' : String(option)
            }));
        });
        select.value = obj[key] === undefined ? '' : String(obj[key]);
        select.addEventListener('change', () => {
            let value = select.value;
            if (value !== '' && prop.type === 'integer') {
                value = parseInt(value, 10);
            }
            setValue(obj, key, value);
            if (onChange) {
                onChange();
            }
        });
        return fieldShell(key, prop, required, select, id);
    }

    /** Arrays of plain strings (aliases, file extensions, deployment dirs). */
    function listField(obj, key, prop, required, onChange) {
        const id = nextFieldId();
        const input = el('input', {
            type: 'text',
            id: id,
            value: (obj[key] || []).join(', '),
            placeholder: 'comma separated'
        });
        input.addEventListener('input', () => {
            const parts = input.value.split(',').map(s => s.trim()).filter(Boolean);
            if (parts.length === 0) {
                delete obj[key];
                save();
            } else {
                obj[key] = parts;
                save();
            }
            if (onChange) {
                onChange();
            }
        });
        return fieldShell(key, prop, required, input, id);
    }

    function pathField(obj, key, prop, required, onChange) {
        const id = nextFieldId();
        const wants = FILE_FIELDS.has(key) ? 'file' : 'folder';

        const input = el('input', {
            type: 'text',
            id: id,
            value: obj[key] === undefined ? '' : String(obj[key]),
            placeholder: inheritedHint(obj, key)
        });
        const status = el('p', { className: 'path-status' });

        // Validation hits the filesystem, so it trails typing rather than firing per keystroke.
        const validate = debounce(value => {
            if (!value || value.trim() === '') {
                status.textContent = '';
                status.className = 'path-status';
                return;
            }
            request('checkPath', { path: value }, reply => {
                if (input.value !== value) {
                    return; // a newer keystroke superseded this check
                }
                status.textContent = reply.exists ? '' : 'This ' + wants + ' does not exist yet.';
                status.className = 'path-status' + (reply.exists ? '' : ' warn');
            });
        }, 300);

        validate(input.value);
        input.addEventListener('input', () => {
            setValue(obj, key, input.value);
            validate(input.value);
            if (onChange) {
                onChange();
            }
        });

        const browse = el('button', { className: 'btn', textContent: 'Browse…' });
        browse.addEventListener('click', () => {
            request('selectPath', { wants }, reply => {
                if (!reply.path) {
                    return; // dialog cancelled
                }
                input.value = reply.path;
                setValue(obj, key, reply.path);
                validate(reply.path);
                if (onChange) {
                    onChange();
                }
            });
        });

        const row = el('div', { className: 'path-row' }, [input, browse]);
        const group = fieldShell(key, prop, required, row, id);
        group.appendChild(status);
        return group;
    }

    // ---------------------------------------------------------------- source view

    function renderSourceView() {
        const wrap = el('div', { className: 'source-wrap' });
        sourceTextArea = el('textarea', { className: 'source', spellcheck: false, value: rawText });
        sourceTextArea.addEventListener('input', () => {
            rawText = sourceTextArea.value;
            vscode.postMessage({ type: 'updateDocument', text: rawText });
        });
        wrap.appendChild(sourceTextArea);
        return wrap;
    }

    function renderParseError(err) {
        if (!root) {
            root = document.getElementById('app');
        }
        root.textContent = '';
        root.appendChild(renderHeader());
        const box = el('div', { className: 'content' });
        box.appendChild(el('h2', { textContent: 'Cannot parse this file' }));
        box.appendChild(el('p', { className: 'parse-error', textContent: String(err && err.message || err) }));
        box.appendChild(el('p', { className: 'help', textContent: 'Switch to the JSON view to fix it.' }));
        root.appendChild(box);
    }

    render();
})();

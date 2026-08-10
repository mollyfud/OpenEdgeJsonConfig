(function () {
    const vscode = acquireVsCodeApi();

    let state = {};
    let rawText = '';
    let lastSavedText = '';
    let workspacePath = '';
    let activeProfileIndex = -1;

    const pendingChecks = new Map();
    const pendingSelections = new Map();

    // DOM Elements
    let appDiv;
    let sourceTextArea;
    let formContainer;

    window.addEventListener('message', event => {
        const message = event.data;
        switch (message.type) {
            case 'update':
                rawText = message.text;
                workspacePath = message.workspacePath;
                updateContent();
                break;
            case 'pathCheckResult':
                const checkCb = pendingChecks.get(message.requestId);
                if (checkCb) {
                    checkCb(message.exists);
                    pendingChecks.delete(message.requestId);
                }
                break;
            case 'pathSelectionResult':
                const selectCb = pendingSelections.get(message.requestId);
                if (selectCb) {
                    selectCb(message.path);
                    pendingSelections.delete(message.requestId);
                }
                break;
        }
    });

    window.onload = () => {
        initUI();
    };

    function initUI() {
        const root = document.getElementById('app');
        root.innerHTML = '';

        // Header
        const header = document.createElement('div');
        header.className = 'header-container';
        const title = document.createElement('h1');
        title.textContent = 'OpenEdge Project Editor';
        const revertBtn = document.createElement('vscode-button');
        revertBtn.textContent = 'Revert to Last Saved';
        revertBtn.appearance = 'secondary';
        revertBtn.addEventListener('click', () => {
            vscode.postMessage({ type: 'revertDocument' });
        });
        header.appendChild(title);
        header.appendChild(revertBtn);
        root.appendChild(header);

        // Panels
        const panels = document.createElement('vscode-panels');
        
        // Form Tab
        const tab1 = document.createElement('vscode-panel-tab');
        tab1.id = 'tab-1';
        tab1.textContent = 'Graphical View';
        panels.appendChild(tab1);

        // Source Tab
        const tab2 = document.createElement('vscode-panel-tab');
        tab2.id = 'tab-2';
        tab2.textContent = 'Source View';
        panels.appendChild(tab2);

        // Form View
        const view1 = document.createElement('vscode-panel-view');
        view1.id = 'view-1';
        formContainer = document.createElement('div');
        formContainer.style.width = '100%';
        view1.appendChild(formContainer);
        panels.appendChild(view1);

        // Source View
        const view2 = document.createElement('vscode-panel-view');
        view2.id = 'view-2';
        sourceTextArea = document.createElement('textarea');
        sourceTextArea.id = 'source-textarea';
        sourceTextArea.addEventListener('input', (e) => {
            rawText = e.target.value;
            lastSavedText = rawText;
            vscode.postMessage({ type: 'updateDocument', text: rawText });
        });
        view2.appendChild(sourceTextArea);
        panels.appendChild(view2);

        root.appendChild(panels);
    }

    function updateContent() {
        if (sourceTextArea && document.activeElement !== sourceTextArea) {
            sourceTextArea.value = rawText;
        }

        let newParsedState = null;
        try {
            if (rawText.trim() === '') {
                newParsedState = {};
            } else {
                const textWithoutComments = rawText.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
                newParsedState = JSON.parse(textWithoutComments);
            }
        } catch (err) {
            if (formContainer) {
                formContainer.innerHTML = `<p style="color: var(--vscode-errorForeground)">Error parsing JSON: ${err.message}. Please fix it in the Source View.</p>`;
            }
            return;
        }

        // Compare parsed states to completely ignore formatting differences (spaces/newlines)
        if (JSON.stringify(state) === JSON.stringify(newParsedState)) {
            return; // Ignore echoed updates to preserve input focus
        }

        state = newParsedState;
        lastSavedText = rawText;
        renderForm();
    }

    function saveState() {
        lastSavedText = JSON.stringify(state, null, 2);
        vscode.postMessage({
            type: 'updateDocument',
            text: lastSavedText
        });
    }

    function generateId() {
        return Math.random().toString(36).substring(2, 9);
    }

    function checkPath(path, callback) {
        const id = generateId();
        pendingChecks.set(id, callback);
        vscode.postMessage({ type: 'checkPath', requestId: id, path, workspacePath });
    }

    function selectPath(callback) {
        const id = generateId();
        pendingSelections.set(id, callback);
        vscode.postMessage({ type: 'selectPath', requestId: id, workspacePath });
    }

    function renderForm() {
        if (!formContainer) return;
        
        // Preserve scroll position
        const scrollTop = formContainer.parentElement.scrollTop;
        
        formContainer.innerHTML = ''; 
        renderFormContent(formContainer, state, () => saveState());

        // Render Profiles Section
        const profilesTitle = document.createElement('h2');
        profilesTitle.textContent = 'Profiles';
        formContainer.appendChild(profilesTitle);

        if (!state.profiles) state.profiles = [];

        const profilesLayout = document.createElement('div');
        profilesLayout.className = 'profiles-layout';

        const sidebar = document.createElement('div');
        sidebar.className = 'profiles-sidebar';

        const content = document.createElement('div');
        content.className = 'profiles-content';

        const renderProfilesSidebar = () => {
            sidebar.innerHTML = '';
            state.profiles.forEach((prof, idx) => {
                const item = document.createElement('div');
                item.className = 'profile-item' + (activeProfileIndex === idx ? ' active' : '');
                
                const nameSpan = document.createElement('span');
                nameSpan.textContent = prof.name || `Profile ${idx + 1}`;
                item.appendChild(nameSpan);

                const delBtn = document.createElement('vscode-button');
                delBtn.appearance = 'icon';
                delBtn.innerHTML = '<span class="codicon codicon-trash"></span> x';
                delBtn.style.height = '20px';
                delBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    state.profiles.splice(idx, 1);
                    if (activeProfileIndex === idx) activeProfileIndex = -1;
                    else if (activeProfileIndex > idx) activeProfileIndex--;
                    saveState();
                    renderForm();
                });
                item.appendChild(delBtn);

                item.addEventListener('click', () => {
                    activeProfileIndex = idx;
                    renderForm();
                });
                sidebar.appendChild(item);
            });

            const addProfBtn = document.createElement('vscode-button');
            addProfBtn.textContent = 'Add Profile';
            addProfBtn.style.marginTop = '10px';
            addProfBtn.style.width = '100%';
            addProfBtn.addEventListener('click', () => {
                state.profiles.push({ name: 'NewProfile' });
                activeProfileIndex = state.profiles.length - 1;
                saveState();
                renderForm();
            });
            sidebar.appendChild(addProfBtn);
        };

        const renderProfileContent = () => {
            content.innerHTML = '';
            if (activeProfileIndex >= 0 && activeProfileIndex < state.profiles.length) {
                const prof = state.profiles[activeProfileIndex];
                content.appendChild(createTextField('Profile Name', prof.name || '', val => { prof.name = val; saveState(); renderProfilesSidebar(); }));
                
                const sep = document.createElement('hr');
                sep.style.borderColor = 'var(--vscode-panel-border)';
                content.appendChild(sep);

                renderFormContent(content, prof, () => saveState());
            } else {
                content.innerHTML = '<p style="color: var(--vscode-descriptionForeground)">Select a profile to edit its specific overrides.</p>';
            }
        };

        renderProfilesSidebar();
        renderProfileContent();

        profilesLayout.appendChild(sidebar);
        profilesLayout.appendChild(content);
        formContainer.appendChild(profilesLayout);

        // Restore scroll position
        requestAnimationFrame(() => {
            formContainer.parentElement.scrollTop = scrollTop;
        });
    }

    function renderFormContent(container, dataObj, onChangeCallback) {
        
        const generalTitle = document.createElement('h3');
        generalTitle.textContent = 'General';
        container.appendChild(generalTitle);

        container.appendChild(createTextField('Name', dataObj.name || '', val => { dataObj.name = val; onChangeCallback(); }));
        container.appendChild(createTextField('Version', dataObj.version || '', val => { dataObj.version = val; onChangeCallback(); }));
        container.appendChild(createTextField('OE Version', dataObj.oeversion || '', val => { dataObj.oeversion = val; onChangeCallback(); }));
        container.appendChild(createCheckbox('Graphical Mode', dataObj.graphicalMode === true, val => { dataObj.graphicalMode = val; onChangeCallback(); }));
        container.appendChild(createTextField('Charset', dataObj.charset || '', val => { dataObj.charset = val; onChangeCallback(); }));
        container.appendChild(createTextField('Extra Parameters', dataObj.extraParameters || '', val => { dataObj.extraParameters = val; onChangeCallback(); }));
        container.appendChild(createTextField('Number of Threads', dataObj.numThreads || 1, val => { dataObj.numThreads = parseInt(val, 10) || 1; onChangeCallback(); }, 'number'));

        // Build Paths
        const buildPathsTitle = document.createElement('h3');
        buildPathsTitle.textContent = 'Build Paths';
        container.appendChild(buildPathsTitle);
        
        const buildPathContainer = document.createElement('div');
        buildPathContainer.className = 'array-container';
        if (!dataObj.buildPath) dataObj.buildPath = [];

        dataObj.buildPath.forEach((item, index) => {
            buildPathContainer.appendChild(createBuildPathItem(item, () => {
                dataObj.buildPath.splice(index, 1);
                onChangeCallback();
                renderForm();
            }, onChangeCallback));
        });

        const addBuildPathBtn = document.createElement('vscode-button');
        addBuildPathBtn.textContent = 'Add Build Path';
        addBuildPathBtn.addEventListener('click', () => {
            dataObj.buildPath.push({ type: 'source', path: '' });
            onChangeCallback();
            renderForm();
        });
        buildPathContainer.appendChild(addBuildPathBtn);
        container.appendChild(buildPathContainer);

        // DB Connections
        const dbConnsTitle = document.createElement('h3');
        dbConnsTitle.textContent = 'Database Connections';
        container.appendChild(dbConnsTitle);
        
        const dbContainer = document.createElement('div');
        dbContainer.className = 'array-container';
        if (!dataObj.dbConnections) dataObj.dbConnections = [];

        dataObj.dbConnections.forEach((item, index) => {
            dbContainer.appendChild(createDbConnItem(item, () => {
                dataObj.dbConnections.splice(index, 1);
                onChangeCallback();
                renderForm();
            }, onChangeCallback));
        });

        const addDbBtn = document.createElement('vscode-button');
        addDbBtn.textContent = 'Add Connection';
        addDbBtn.addEventListener('click', () => {
            dataObj.dbConnections.push({ name: '', connect: '', schemaFile: '', aliases: [] });
            onChangeCallback();
            renderForm();
        });
        dbContainer.appendChild(addDbBtn);
        container.appendChild(dbContainer);

        // Dependencies
        const depTitle = document.createElement('h3');
        depTitle.textContent = 'Dependencies';
        container.appendChild(depTitle);

        const depContainer = document.createElement('div');
        depContainer.className = 'array-container';
        if (!dataObj.dependencies) dataObj.dependencies = [];

        dataObj.dependencies.forEach((item, index) => {
            depContainer.appendChild(createDepItem(item, () => {
                dataObj.dependencies.splice(index, 1);
                onChangeCallback();
                renderForm();
            }, onChangeCallback));
        });

        const addDepBtn = document.createElement('vscode-button');
        addDepBtn.textContent = 'Add Dependency';
        addDepBtn.addEventListener('click', () => {
            dataObj.dependencies.push({ groupId: '', artifactId: '', version: '', extension: '' });
            onChangeCallback();
            renderForm();
        });
        depContainer.appendChild(addDepBtn);
        container.appendChild(depContainer);

        // Procedures
        const procTitle = document.createElement('h3');
        procTitle.textContent = 'Procedures';
        container.appendChild(procTitle);

        const procContainer = document.createElement('div');
        procContainer.className = 'array-container';
        if (!dataObj.procedures) dataObj.procedures = [];

        dataObj.procedures.forEach((item, index) => {
            procContainer.appendChild(createProcItem(item, () => {
                dataObj.procedures.splice(index, 1);
                onChangeCallback();
                renderForm();
            }, onChangeCallback));
        });

        const addProcBtn = document.createElement('vscode-button');
        addProcBtn.textContent = 'Add Procedure';
        addProcBtn.addEventListener('click', () => {
            dataObj.procedures.push({ mode: 'init', path: '' });
            onChangeCallback();
            renderForm();
        });
        procContainer.appendChild(addProcBtn);
        container.appendChild(procContainer);

        // Preprocessor
        const prepTitle = document.createElement('h3');
        prepTitle.textContent = 'Preprocessor';
        container.appendChild(prepTitle);

        if (!dataObj.preprocessor) dataObj.preprocessor = {};
        const prepContainer = document.createElement('div');
        prepContainer.className = 'array-container';

        Object.keys(dataObj.preprocessor).forEach(key => {
            prepContainer.appendChild(createPrepItem(key, dataObj.preprocessor[key], 
                (oldKey, newKey, newVal) => {
                    if (oldKey !== newKey) {
                        delete dataObj.preprocessor[oldKey];
                    }
                    dataObj.preprocessor[newKey] = newVal;
                    onChangeCallback();
                },
                (currentKeyToRemove) => {
                    delete dataObj.preprocessor[currentKeyToRemove];
                    onChangeCallback();
                    renderForm();
                }
            ));
        });

        const addPrepBtn = document.createElement('vscode-button');
        addPrepBtn.textContent = 'Add Preprocessor';
        addPrepBtn.addEventListener('click', () => {
            dataObj.preprocessor['NEW_KEY'] = 'value';
            onChangeCallback();
            renderForm();
        });
        prepContainer.appendChild(addPrepBtn);
        container.appendChild(prepContainer);
    }

    // --- Control Generators ---

    function createTextField(label, value, onChange, type = 'text') {
        const group = document.createElement('div');
        group.className = 'form-group';
        const lbl = document.createElement('label');
        lbl.textContent = label;
        group.appendChild(lbl);
        const input = document.createElement('vscode-text-field');
        input.value = value;
        input.type = type;
        input.addEventListener('input', (e) => onChange(e.target.value));
        group.appendChild(input);
        return group;
    }

    function createCheckbox(label, checked, onChange) {
        const group = document.createElement('div');
        group.className = 'form-group';
        const checkbox = document.createElement('vscode-checkbox');
        checkbox.textContent = label;
        checkbox.checked = checked;
        checkbox.addEventListener('change', (e) => onChange(e.target.checked));
        group.appendChild(checkbox);
        return group;
    }

    function createDropdown(label, options, value, onChange) {
        const group = document.createElement('div');
        group.className = 'field-group';
        group.innerHTML = `<label>${label}</label>`;
        const dropdown = document.createElement('vscode-dropdown');
        options.forEach(opt => {
            const el = document.createElement('vscode-option');
            el.textContent = opt.label;
            el.value = opt.value;
            dropdown.appendChild(el);
        });
        dropdown.value = value;
        dropdown.addEventListener('change', (e) => onChange(e.target.value));
        group.appendChild(dropdown);
        return group;
    }

    function createPathField(label, value, onChange) {
        const group = document.createElement('div');
        group.className = 'field-group';
        group.innerHTML = `<label>${label}</label>`;
        
        const inputGroup = document.createElement('div');
        inputGroup.className = 'path-input-group';
        
        const input = document.createElement('vscode-text-field');
        input.value = value || '';
        
        const errorText = document.createElement('div');
        errorText.className = 'error-text';
        
        const validatePath = (val) => {
            if (val.trim() === '') {
                errorText.textContent = '';
                return;
            }
            checkPath(val, (exists) => {
                errorText.textContent = !exists ? 'Warning: Path does not exist.' : '';
            });
        };
        
        validatePath(input.value);

        input.addEventListener('input', (e) => {
            onChange(e.target.value);
            validatePath(e.target.value);
        });

        const selectBtn = document.createElement('vscode-button');
        selectBtn.textContent = 'Select...';
        selectBtn.appearance = 'secondary';
        selectBtn.addEventListener('click', () => {
            selectPath((newPath) => {
                input.value = newPath;
                onChange(newPath);
                validatePath(newPath);
            });
        });

        inputGroup.appendChild(input);
        inputGroup.appendChild(selectBtn);
        group.appendChild(inputGroup);
        group.appendChild(errorText);
        return group;
    }

    function createSimpleField(label, value, onChange) {
        const group = document.createElement('div');
        group.className = 'field-group';
        group.innerHTML = `<label>${label}</label>`;
        const input = document.createElement('vscode-text-field');
        input.value = value || '';
        input.addEventListener('input', (e) => onChange(e.target.value));
        group.appendChild(input);
        return group;
    }

    function createRemoveBtn(onRemove) {
        const grp = document.createElement('div');
        grp.style.marginTop = '18px';
        const btn = document.createElement('vscode-button');
        btn.textContent = 'Remove';
        btn.appearance = 'secondary';
        btn.addEventListener('click', onRemove);
        grp.appendChild(btn);
        return grp;
    }

    // --- Array Item Generators ---

    function createBuildPathItem(item, onRemove, onChange) {
        const wrapper = document.createElement('div');
        wrapper.className = 'array-item';
        
        wrapper.appendChild(createDropdown('Type', [{label:'Source', value:'source'}, {label:'Propath', value:'propath'}], item.type || 'source', val => { item.type = val; onChange(); }));
        wrapper.appendChild(createPathField('Path', item.path, val => { item.path = val; onChange(); }));
        wrapper.appendChild(createRemoveBtn(onRemove));
        
        return wrapper;
    }

    function createDbConnItem(item, onRemove, onChange) {
        const wrapper = document.createElement('div');
        wrapper.className = 'array-item db-conn-item';
        
        wrapper.appendChild(createSimpleField('Name', item.name, val => { item.name = val; onChange(); }));
        wrapper.appendChild(createSimpleField('Connect', item.connect, val => { item.connect = val; onChange(); }));
        wrapper.appendChild(createPathField('Schema File', item.schemaFile, val => { item.schemaFile = val; onChange(); }));
        wrapper.appendChild(createSimpleField('Aliases (comma separated)', (item.aliases || []).join(', '), val => { 
            item.aliases = val.split(',').map(s => s.trim()).filter(s => s.length > 0); 
            onChange(); 
        }));
        wrapper.appendChild(createRemoveBtn(onRemove));
        
        return wrapper;
    }

    function createDepItem(item, onRemove, onChange) {
        const wrapper = document.createElement('div');
        wrapper.className = 'array-item';
        
        wrapper.appendChild(createSimpleField('Group ID', item.groupId, val => { item.groupId = val; onChange(); }));
        wrapper.appendChild(createSimpleField('Artifact ID', item.artifactId, val => { item.artifactId = val; onChange(); }));
        wrapper.appendChild(createSimpleField('Version', item.version, val => { item.version = val; onChange(); }));
        wrapper.appendChild(createSimpleField('Extension', item.extension, val => { item.extension = val; onChange(); }));
        wrapper.appendChild(createRemoveBtn(onRemove));
        
        return wrapper;
    }

    function createProcItem(item, onRemove, onChange) {
        const wrapper = document.createElement('div');
        wrapper.className = 'array-item';
        
        wrapper.appendChild(createDropdown('Mode', [
            {label:'Init', value:'init'}, 
            {label:'Once', value:'once'},
            {label:'Persistent', value:'persistent'},
            {label:'Super', value:'super'}
        ], item.mode || 'init', val => { item.mode = val; onChange(); }));
        wrapper.appendChild(createPathField('Path', item.path, val => { item.path = val; onChange(); }));
        wrapper.appendChild(createRemoveBtn(onRemove));
        
        return wrapper;
    }

    function createPrepItem(initialKey, initialValue, onUpdate, onRemove) {
        const wrapper = document.createElement('div');
        wrapper.className = 'array-item';
        
        let currentKey = initialKey;
        let currentValue = initialValue;

        wrapper.appendChild(createSimpleField('Key', currentKey, val => { 
            const oldKey = currentKey;
            currentKey = val; 
            onUpdate(oldKey, currentKey, currentValue); 
        }));
        wrapper.appendChild(createSimpleField('Value', currentValue, val => { 
            currentValue = val; 
            onUpdate(currentKey, currentKey, currentValue); 
        }));
        wrapper.appendChild(createRemoveBtn(() => onRemove(currentKey)));
        
        return wrapper;
    }

})();

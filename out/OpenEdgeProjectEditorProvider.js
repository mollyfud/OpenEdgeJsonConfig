"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenEdgeProjectEditorProvider = void 0;
const vscode = __importStar(require("vscode"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
class OpenEdgeProjectEditorProvider {
    context;
    static register(context) {
        const provider = new OpenEdgeProjectEditorProvider(context);
        const providerRegistration = vscode.window.registerCustomEditorProvider(OpenEdgeProjectEditorProvider.viewType, provider, {
            webviewOptions: {
                retainContextWhenHidden: true,
            }
        });
        return providerRegistration;
    }
    static viewType = 'openedge.project.editor';
    constructor(context) {
        this.context = context;
    }
    async resolveCustomTextEditor(document, webviewPanel, _token) {
        webviewPanel.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.context.extensionUri, 'media'),
                vscode.Uri.joinPath(this.context.extensionUri, 'node_modules', '@vscode', 'webview-ui-toolkit', 'dist')
            ]
        };
        webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);
        function updateWebview() {
            let workspacePath = '';
            if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0) {
                workspacePath = vscode.workspace.workspaceFolders[0].uri.fsPath;
            }
            webviewPanel.webview.postMessage({
                type: 'update',
                text: document.getText(),
                workspacePath: workspacePath
            });
        }
        const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument(e => {
            if (e.document.uri.toString() === document.uri.toString()) {
                updateWebview();
            }
        });
        webviewPanel.onDidDispose(() => {
            changeDocumentSubscription.dispose();
        });
        webviewPanel.webview.onDidReceiveMessage(async (e) => {
            switch (e.type) {
                case 'updateDocument':
                    this.updateTextDocument(document, e.text);
                    return;
                case 'checkPath':
                    this.checkPathExists(webviewPanel.webview, e.requestId, e.path, e.workspacePath);
                    return;
                case 'selectPath':
                    this.promptPathSelection(webviewPanel.webview, e.requestId, e.workspacePath);
                    return;
                case 'revertDocument':
                    vscode.commands.executeCommand('workbench.action.files.revert', document.uri);
                    return;
            }
        });
        updateWebview();
    }
    getHtmlForWebview(webview) {
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'main.js'));
        const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'style.css'));
        const toolkitUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'node_modules', '@vscode', 'webview-ui-toolkit', 'dist', 'toolkit.js'));
        // use nonce for security
        const nonce = getNonce();
        return `
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
                <link href="${styleUri}" rel="stylesheet" />
                <script type="module" nonce="${nonce}" src="${toolkitUri}"></script>
                <title>OpenEdge Project Editor</title>
            </head>
            <body>
                <div id="app"></div>
                <script nonce="${nonce}" src="${scriptUri}"></script>
            </body>
            </html>
        `;
    }
    updateTextDocument(document, jsonString) {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), jsonString);
        return vscode.workspace.applyEdit(edit);
    }
    checkPathExists(webview, requestId, targetPath, workspacePath) {
        let absolutePath = targetPath;
        if (!path.isAbsolute(targetPath) && workspacePath) {
            absolutePath = path.join(workspacePath, targetPath);
        }
        let exists = false;
        try {
            exists = fs.existsSync(absolutePath);
        }
        catch (err) {
            exists = false;
        }
        webview.postMessage({
            type: 'pathCheckResult',
            requestId: requestId,
            exists: exists
        });
    }
    async promptPathSelection(webview, requestId, workspacePath) {
        const defaultUri = workspacePath ? vscode.Uri.file(workspacePath) : undefined;
        const uri = await vscode.window.showOpenDialog({
            canSelectFiles: false,
            canSelectFolders: true,
            canSelectMany: false,
            defaultUri: defaultUri,
            openLabel: 'Select Folder'
        });
        if (uri && uri[0]) {
            let selectedPath = uri[0].fsPath;
            if (workspacePath && selectedPath.startsWith(workspacePath)) {
                // Try relative path handling. Be careful with slashes on Windows.
                let relPath = path.relative(workspacePath, selectedPath);
                if (relPath) {
                    // standardize to forward slashes for cross-platform
                    relPath = relPath.replace(/\\/g, '/');
                    selectedPath = relPath;
                }
            }
            else {
                selectedPath = selectedPath.replace(/\\/g, '/');
            }
            webview.postMessage({
                type: 'pathSelectionResult',
                requestId: requestId,
                path: selectedPath
            });
        }
    }
}
exports.OpenEdgeProjectEditorProvider = OpenEdgeProjectEditorProvider;
function getNonce() {
    let text = '';
    const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) {
        text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
}
//# sourceMappingURL=OpenEdgeProjectEditorProvider.js.map
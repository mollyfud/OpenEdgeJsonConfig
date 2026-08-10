import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class OpenEdgeProjectEditorProvider implements vscode.CustomTextEditorProvider {

    public static register(context: vscode.ExtensionContext): vscode.Disposable {
        const provider = new OpenEdgeProjectEditorProvider(context);
        const providerRegistration = vscode.window.registerCustomEditorProvider(
            OpenEdgeProjectEditorProvider.viewType,
            provider,
            {
                webviewOptions: {
                    retainContextWhenHidden: true,
                }
            }
        );
        return providerRegistration;
    }

    private static readonly viewType = 'openedge.project.editor';

    constructor(
        private readonly context: vscode.ExtensionContext
    ) { }

    public async resolveCustomTextEditor(
        document: vscode.TextDocument,
        webviewPanel: vscode.WebviewPanel,
        _token: vscode.CancellationToken
    ): Promise<void> {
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

        webviewPanel.webview.onDidReceiveMessage(async e => {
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

    private getHtmlForWebview(webview: vscode.Webview): string {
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

    private updateTextDocument(document: vscode.TextDocument, jsonString: string) {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(
            document.uri,
            new vscode.Range(0, 0, document.lineCount, 0),
            jsonString
        );
        return vscode.workspace.applyEdit(edit);
    }

    private checkPathExists(webview: vscode.Webview, requestId: string, targetPath: string, workspacePath?: string) {
        let absolutePath = targetPath;
        if (!path.isAbsolute(targetPath) && workspacePath) {
             absolutePath = path.join(workspacePath, targetPath);
        }
        
        let exists = false;
        try {
             exists = fs.existsSync(absolutePath);
        } catch(err) {
             exists = false;
        }

        webview.postMessage({
            type: 'pathCheckResult',
            requestId: requestId,
            exists: exists
        });
    }

    private async promptPathSelection(webview: vscode.Webview, requestId: string, workspacePath?: string) {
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
             } else {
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

function getNonce() {
    let text = '';
    const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) {
        text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
}

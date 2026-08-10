import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as path from 'path';
import { FormattingOptions } from 'jsonc-parser';
import { applyStateToText } from './jsonDiff';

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
            localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'media')]
        };

        webviewPanel.webview.html = await this.getHtmlForWebview(webviewPanel.webview);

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
                    this.replaceDocumentText(document, e.text);
                    return;
                case 'applyChanges':
                    this.applyStateToDocument(document, e.state);
                    return;
                case 'checkPath':
                    this.checkPathExists(webviewPanel.webview, e.requestId, e.path, e.workspacePath);
                    return;
                case 'selectPath':
                    this.promptPathSelection(webviewPanel.webview, e.requestId, e.wants, e.workspacePath);
                    return;
            }
        });

        updateWebview();
    }

    private async getHtmlForWebview(webview: vscode.Webview): Promise<string> {
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'main.js'));
        const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'style.css'));
        const nonce = getNonce();

        // The form is generated from the schema rather than a hand-maintained field list, so
        // the schema travels with the page. Escaping "<" keeps it from closing the script tag.
        const schema = await this.loadSchema();
        const schemaJson = JSON.stringify(schema).replace(/</g, '\\u003c');

        return `
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
                <link href="${styleUri}" rel="stylesheet" />
                <title>OpenEdge Project Editor</title>
            </head>
            <body>
                <div id="app"></div>
                <script type="application/json" id="oe-schema" nonce="${nonce}">${schemaJson}</script>
                <script nonce="${nonce}" src="${scriptUri}"></script>
            </body>
            </html>
        `;
    }

    private async loadSchema(): Promise<unknown> {
        const uri = vscode.Uri.joinPath(this.context.extensionUri, 'resources', 'openedge-project.schema.json');
        const bytes = await vscode.workspace.fs.readFile(uri);
        return JSON.parse(Buffer.from(bytes).toString('utf8'));
    }

    /** Writes the webview's state back into the document, preserving comments and formatting. */
    private applyStateToDocument(document: vscode.TextDocument, newState: unknown) {
        const newText = applyStateToText(document.getText(), newState, this.getFormattingOptions(document));
        return this.replaceDocumentText(document, newText);
    }

    /**
     * Applies newText as a single edit spanning only the region that differs, so undo stays
     * granular and cursors outside the edited range keep their position.
     */
    private replaceDocumentText(document: vscode.TextDocument, newText: string) {
        const oldText = document.getText();
        if (oldText === newText) {
            return;
        }

        let start = 0;
        const shortest = Math.min(oldText.length, newText.length);
        while (start < shortest && oldText[start] === newText[start]) {
            start++;
        }

        let endOld = oldText.length;
        let endNew = newText.length;
        while (endOld > start && endNew > start && oldText[endOld - 1] === newText[endNew - 1]) {
            endOld--;
            endNew--;
        }

        const edit = new vscode.WorkspaceEdit();
        edit.replace(
            document.uri,
            new vscode.Range(document.positionAt(start), document.positionAt(endOld)),
            newText.slice(start, endNew)
        );
        return vscode.workspace.applyEdit(edit);
    }

    /** Indentation for newly inserted blocks, taken from the file itself where possible. */
    private getFormattingOptions(document: vscode.TextDocument): FormattingOptions {
        const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';

        const indent = /^([ \t]+)\S/m.exec(document.getText().replace(/^.*\n/, ''));
        if (indent) {
            const insertSpaces = !indent[1].startsWith('\t');
            return { insertSpaces, tabSize: insertSpaces ? indent[1].length : 1, eol };
        }

        const config = vscode.workspace.getConfiguration('editor', document.uri);
        return {
            insertSpaces: config.get<boolean>('insertSpaces', true),
            tabSize: config.get<number>('tabSize', 2),
            eol
        };
    }

    private async checkPathExists(webview: vscode.Webview, requestId: string, targetPath: string, workspacePath?: string) {
        let absolutePath = targetPath;
        if (!path.isAbsolute(targetPath) && workspacePath) {
             absolutePath = path.join(workspacePath, targetPath);
        }


        // vscode.workspace.fs keeps this off the synchronous Node path, so a slow or
        // disconnected remote filesystem cannot stall the extension host.
        let exists = false;
        try {
            await vscode.workspace.fs.stat(vscode.Uri.file(absolutePath));
            exists = true;
        } catch (err) {
            exists = false;
        }

        webview.postMessage({ type: 'pathCheckResult', requestId, exists });
    }

    private async promptPathSelection(webview: vscode.Webview, requestId: string, wants: string, workspacePath?: string) {
        const selectFiles = wants === 'file';
        const uri = await vscode.window.showOpenDialog({
            canSelectFiles: selectFiles,
            canSelectFolders: !selectFiles,
            canSelectMany: false,
            defaultUri: workspacePath ? vscode.Uri.file(workspacePath) : undefined,
            openLabel: selectFiles ? 'Select File' : 'Select Folder'
        });

        // Always answer, including on cancel: the webview holds a pending callback per
        // request and would otherwise leak it.
        webview.postMessage({
            type: 'pathSelectionResult',
            requestId,
            path: uri && uri[0] ? this.toProjectPath(uri[0].fsPath, workspacePath) : undefined
        });
    }

    /** Workspace-relative where possible, and always forward-slashed so the JSON ports. */
    private toProjectPath(selectedPath: string, workspacePath?: string): string {
        if (workspacePath) {
            const relative = path.relative(workspacePath, selectedPath);
            if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
                return relative.replace(/\\/g, '/');
            }
        }
        return selectedPath.replace(/\\/g, '/');
    }
}

function getNonce() {
    return crypto.randomBytes(16).toString('base64');
}

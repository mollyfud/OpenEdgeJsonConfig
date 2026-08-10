import * as vscode from 'vscode';
import { OpenEdgeProjectEditorProvider } from './OpenEdgeProjectEditorProvider';

export function activate(context: vscode.ExtensionContext) {
    context.subscriptions.push(OpenEdgeProjectEditorProvider.register(context));
}

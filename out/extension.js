"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
const OpenEdgeProjectEditorProvider_1 = require("./OpenEdgeProjectEditorProvider");
function activate(context) {
    context.subscriptions.push(OpenEdgeProjectEditorProvider_1.OpenEdgeProjectEditorProvider.register(context));
}
//# sourceMappingURL=extension.js.map
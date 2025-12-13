import * as vscode from "vscode";
import * as path from "path";
import * as crypto from "crypto";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  codeBlocks?: CodeBlock[];
  attachedFiles?: { path: string; name: string }[];
  status: "sending" | "delivered" | "error";
  reactions?: Record<string, number>;
}

export interface CodeBlock {
  language: string;
  code: string;
  fileName?: string;
  startLine?: number;
  endLine?: number;
  collapsed?: boolean;
  checksum?: string;
  lineNumbers?: boolean;
}

export class ChatPanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "qwen3-coder.chatView";
  private _view?: vscode.WebviewView;
  private _messages: ChatMessage[] = [];
  private _disposables: vscode.Disposable[] = [];
  private _workspaceKey: string = "";
  private _isProcessing = false;
  private _lastVisibleState: boolean = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly onMessageCallback: (
      message: string,
      attachedFiles?: { path: string; name: string }[]
    ) => Promise<string>
  ) {
    this.updateWorkspaceKey();
    this.setupEventListeners();
  }

  private setupEventListeners() {
    // Workspace change handler
    this._disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() =>
        this.updateWorkspaceKey()
      )
    );

    // Visibility change handler - CRITICAL FOR PERSISTENCE
    this._disposables.push(
      vscode.window.onDidChangeActiveColorTheme(() => {
        if (this._view?.visible) {
          this.updateWebview();
        }
      })
    );
  }

  private updateWorkspaceKey() {
    const newKey = this.getWorkspaceKey();
    if (newKey === this._workspaceKey) {
      return;
    }

    this._workspaceKey = newKey;
    console.log(`Workspace key updated to: ${this._workspaceKey}`);
    this.loadConversationHistory();
    this.updateWebview();
  }

  private getWorkspaceKey(): string {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders?.length) {
      return "global-workspace";
    }

    const hash = crypto.createHash("sha256");
    hash.update(folders[0].uri.fsPath);
    return `ws-${hash.digest("hex").substring(0, 12)}`;
  }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this._view = webviewView;
    this._lastVisibleState = webviewView.visible;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.context.extensionUri],
      enableCommandUris: false,
    };

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);

    // Handle visibility changes - CRITICAL FOR PERSISTENCE
    this._disposables.push(
      webviewView.onDidChangeVisibility(() => {
        if (webviewView.visible && !this._lastVisibleState) {
          console.log("Chat panel became visible - restoring state");
          this.updateWorkspaceKey(); // Re-check workspace
          this.loadConversationHistory(); // Reload history
          this.updateWebview(); // Refresh UI
        }
        this._lastVisibleState = webviewView.visible;
      })
    );

    // Handle messages from webview
    webviewView.webview.onDidReceiveMessage(
      this.handleWebviewMessage.bind(this),
      undefined,
      this._disposables
    );
  }

  private async handleWebviewMessage(message: any) {
    console.log("Webview message received:", message.type);

    switch (message.type) {
      case "initialized":
        console.log("Webview initialized - sending full state");
        this.loadConversationHistory();
        this.updateWebview();
        break;
      case "sendMessage":
        if (this._isProcessing) {
          console.log("Ignoring send message - already processing");
          return;
        }
        await this.handleUserMessage(
          message.message,
          message.attachedFiles,
          message.id
        );
        break;
      case "clearHistory":
        await this.clearHistory();
        break;
      case "applyCode":
        await this.applyCode(message.code, message.fileName, message.language);
        break;
      case "copyCode":
        await vscode.env.clipboard.writeText(message.code);
        vscode.window.showInformationMessage("Copied to clipboard");
        break;
      case "attachFile":
        await this.attachCurrentFile();
        break;
      case "regenerate":
        await this.regenerateLastResponse();
        break;
      case "removeFile":
        // Handle file removal if needed
        break;
    }
  }

  private async handleUserMessage(
    content: string,
    attachedFiles: { path: string; name: string }[] = [],
    id?: string
  ) {
    if (!content.trim()) {
      return;
    }

    this._isProcessing = true;
    const userMessage: ChatMessage = {
      id: id || crypto.randomUUID(),
      role: "user",
      content: content.trim(),
      timestamp: Date.now(),
      attachedFiles,
      status: "sending",
    };

    this._messages.push(userMessage);
    this.saveConversationHistory();
    this.sendToWebview({ type: "messageAdded", message: userMessage });
    console.log("User message added:", userMessage.id);

    try {
      this.sendToWebview({ type: "typing", isTyping: true });

      const response = await this.onMessageCallback(
        userMessage.content,
        userMessage.attachedFiles
      );

      const assistantMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: response,
        timestamp: Date.now(),
        codeBlocks: this.extractCodeBlocks(response),
        status: "delivered",
      };

      this._messages.push(assistantMessage);
      this.saveConversationHistory();
      this.sendToWebview({ type: "messageAdded", message: assistantMessage });
      console.log("Assistant message added:", assistantMessage.id);
    } catch (error) {
      const errorMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: `⚠️ Error: ${
          error instanceof Error ? error.message : "Unknown error"
        }`,
        timestamp: Date.now(),
        status: "error",
      };
      this._messages.push(errorMessage);
      this.sendToWebview({ type: "messageAdded", message: errorMessage });
      console.error("Error handling message:", error);
    } finally {
      this._isProcessing = false;
      this.sendToWebview({ type: "typing", isTyping: false });
    }
  }

  private extractCodeBlocks(content: string): CodeBlock[] {
    const codeBlockRegex = /```(\w+)?\\n([\\s\\S]+?)```/g;
    const blocks: CodeBlock[] = [];
    let match;
    let lastIndex = 0;
    let extractedBlocks = [];

    while ((match = codeBlockRegex.exec(content)) !== null) {
      // Add text before code block
      if (match.index > lastIndex) {
        // This is just text, not a code block
      }

      // Extract language and code
      const language = match[1]?.trim() || "plaintext";
      const code = match[2].trim();

      // Create code block object
      const block: CodeBlock = {
        language: language,
        code: code,
        // Do not assign null to fileName - either omit or set to undefined
        startLine: 1,
        endLine: code.split("\n").length,
        collapsed: code.split("\n").length > 15, // Auto-collapse large code blocks
        checksum: crypto.createHash("md5").update(code).digest("hex"),
        lineNumbers: code.split("\n").length > 5, // Show line numbers for larger blocks
      };

      blocks.push(block);
      extractedBlocks.push(block);

      lastIndex = match.index + match[0].length;
    }

    return extractedBlocks;
  }

  private async applyCode(code: string, fileName?: string, language?: string) {
    try {
      if (fileName) {
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders?.length) {
          throw new Error("No workspace open");
        }

        const uri = vscode.Uri.joinPath(workspaceFolders[0].uri, fileName);
        const encoder = new TextEncoder();
        await vscode.workspace.fs.writeFile(uri, encoder.encode(code));

        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc);
        vscode.window.showInformationMessage(`Created ${fileName}`);
        return;
      }

      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        throw new Error("No active editor");
      }

      await editor.edit((editBuilder) => {
        editBuilder.insert(editor.selection.active, code);
      });
      vscode.window.showInformationMessage("Code inserted at cursor");
    } catch (error) {
      vscode.window.showErrorMessage(
        `Failed to apply code: ${
          error instanceof Error ? error.message : "Unknown error"
        }`
      );
    }
  }

  private async attachCurrentFile() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showWarningMessage("No active file to attach");
      return;
    }

    const doc = editor.document;
    if (doc.isUntitled) {
      vscode.window.showWarningMessage("Cannot attach unsaved files");
      return;
    }

    this.sendToWebview({
      type: "fileAttached",
      filePath: doc.uri.fsPath,
      fileName: path.basename(doc.uri.fsPath),
    });
  }

  private async regenerateLastResponse() {
    if (this._isProcessing) {
      return;
    }

    const userMessages = this._messages.filter((m) => m.role === "user");
    if (userMessages.length === 0) {
      return;
    }

    const lastUserMessage = userMessages[userMessages.length - 1];
    this._messages = this._messages.slice(
      0,
      this._messages.findIndex((m) => m.id === lastUserMessage.id) + 1
    );

    this.saveConversationHistory();
    this.updateWebview();
    await this.handleUserMessage(
      lastUserMessage.content,
      lastUserMessage.attachedFiles
    );
  }

  private async clearHistory() {
    this._messages = [];
    await this.context.globalState.update(
      `qwen3-history-${this._workspaceKey}`,
      []
    );
    this.sendToWebview({ type: "clearHistory" });
    vscode.window.showInformationMessage(
      "Chat history cleared for this workspace"
    );
  }

  private loadConversationHistory() {
    const storageKey = `qwen3-history-${this._workspaceKey}`;
    const history = this.context.globalState.get<ChatMessage[]>(storageKey, []);
    this._messages = history.slice(-100); // Keep last 100 messages
    console.log(
      `Loaded ${this._messages.length} messages for workspace: ${this._workspaceKey}`
    );
  }

  private saveConversationHistory() {
    const storageKey = `qwen3-history-${this._workspaceKey}`;
    this.context.globalState.update(storageKey, this._messages.slice(-100));
    console.log(
      `Saved ${this._messages.length} messages for workspace: ${this._workspaceKey}`
    );
  }

  private updateWebview() {
    if (!this._view?.webview) {
      return;
    }

    console.log("Sending full state update to webview");
    this.sendToWebview({
      type: "fullStateUpdate",
      messages: this._messages,
      workspace: this._workspaceKey,
      isProcessing: this._isProcessing,
    });
  }

  private sendToWebview(message: any) {
    if (this._view?.webview) {
      this._view.webview.postMessage(message);
    }
  }

  public dispose() {
    this._disposables.forEach((d) => d.dispose());
    console.log("ChatPanelProvider disposed");
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString("hex");
    const cspSource = webview.cspSource;

    return `
    <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta 
          http-equiv="Content-Security-Policy" 
          content="default-src 'none'; 
          script-src 'nonce-${nonce}'; 
          style-src 'nonce-${nonce}' 'unsafe-inline'; 
          img-src ${cspSource} https: ; 
          font-src ${cspSource};"
        >
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/vs2015.min.css">
        <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/github-markdown-css/5.2.0/github-markdown.min.css">
        <script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
        <script src="https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js"></script>
        <title>Qwen3 Chat</title>
        <style nonce="${nonce}">
          :root {
            --spacing-xs: 4px;
            --spacing-sm: 8px;
            --spacing-md: 16px;
            --spacing-lg: 24px;
            --input-padding: 10px 12px;
            --input-border-radius: 6px;
            --border-radius: 6px;
            --shadow-sm: 0 1px 3px rgba(0,0,0,0.1);
            --shadow-md: 0 2px 8px rgba(0,0,0,0.12);
          }
          
          * { margin: 0; padding: 0; box-sizing: border-box; }
          body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            height: 100vh;
            display: flex;
            flex-direction: column;
            overflow: hidden;
          }
          
          .header {
            padding: var(--spacing-sm) var(--spacing-md);
            border-bottom: 1px solid var(--vscode-panel-border);
            display: flex;
            justify-content: space-between;
            align-items: center;
            background-color: var(--vscode-sideBar-background);
            flex-shrink: 0;
          }
          
          .messages-container {
            flex: 1;
            overflow-y: auto;
            padding: var(--spacing-md);
            display: flex;
            flex-direction: column;
            gap: var(--spacing-md);
            scrollbar-width: thin;
            scrollbar-color: var(--vscode-scrollbarSlider-background) transparent;
          }
          
          .message {
            display: flex;
            gap: var(--spacing-sm);
            animation: fadeIn 0.2s ease-out;
          }
          
          @keyframes fadeIn {
            from { opacity: 0; transform: translateY(5px); }
            to { opacity: 1; transform: translateY(0); }
          }
          
          .avatar {
            width: 28px;
            height: 28px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-weight: bold;
            flex-shrink: 0;
          }
          
          .user .avatar { 
            background-color: var(--vscode-button-background); 
            color: var(--vscode-button-foreground);
          }
          
          .assistant .avatar { 
            background-color: var(--vscode-textLink-foreground); 
            color: white;
          }
          
          .message-content {
            flex: 1;
            padding: var(--spacing-sm) var(--spacing-md);
            border-radius: var(--border-radius);
            line-height: 1.5;
            position: relative;
          }
          
          .user .message-content {
            background-color: var(--vscode-input-background);
            border: 1px solid var(--vscode-input-border);
            margin-left: 40px;
          }
          
          .assistant .message-content {
            background-color: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            margin-right: 40px;
          }
          
          .message-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 4px;
            font-size: 0.85em;
            color: var(--vscode-descriptionForeground);
          }
          
          .code-block-container {
            margin: var(--spacing-sm) 0;
            border-radius: var(--border-radius);
            overflow: hidden;
            box-shadow: 0 2px 4px rgba(0,0,0,0.05);
            border: 1px solid var(--vscode-panel-border);
          }
          
          .code-header {
            background: var(--vscode-editorGroupHeader-tabsBackground);
            padding: 6px 12px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1px solid var(--vscode-panel-border);
            font-size: 0.85em;
          }
          
          .code-language {
            font-weight: 500;
            color: var(--vscode-editor-foreground);
            display: flex;
            align-items: center;
            gap: 8px;
          }
          
          .code-language::before {
            content: "";
            display: inline-block;
            width: 10px;
            height: 10px;
            border-radius: 2px;
            background: var(--vscode-gitDecoration-modifiedResourceForeground);
          }
          
          .language-javascript .code-language::before { background: #f1e05a; }
          .language-typescript .code-language::before { background: #2b7489; }
          .language-python .code-language::before { background: #3572A5; }
          .language-java .code-language::before { background: #b07219; }
          .language-cpp .code-language::before { background: #f34b7d; }
          .language-c .code-language::before { background: #555555; }
          .language-csharp .code-language::before { background: #178600; }
          .language-php .code-language::before { background: #4F5D95; }
          .language-ruby .code-language::before { background: #701516; }
          .language-go .code-language::before { background: #375eab; }
          .language-rust .code-language::before { background: #dea584; }
          .language-html .code-language::before { background: #e34c26; }
          .language-css .code-language::before { background: #563d7c; }
          .language-json .code-language::before { background: #292929; }
          .language-markdown .code-language::before { background: #083fa1; }
          .language-sh .code-language::before { background: #4e9a06; }
          .language-dockerfile .code-language::before { background: #384d54; }
          
          .code-actions {
            display: flex;
            gap: 6px;
          }
          
          .code-button {
            background: none;
            border: 1px solid var(--vscode-button-border);
            border-radius: 3px;
            color: var(--vscode-foreground);
            padding: 2px 8px;
            cursor: pointer;
            font-size: 0.8em;
            display: flex;
            align-items: center;
            gap: 4px;
            transition: all 0.2s;
          }
          
          .code-button:hover {
            background-color: var(--vscode-button-secondaryHoverBackground);
            border-color: var(--vscode-button-hoverBackground);
          }
          
          .code-content {
            padding: 16px;
            font-family: var(--vscode-editor-font-family, monospace);
            font-size: 0.9em;
            line-height: 1.5;
            overflow-x: auto;
            background: var(--vscode-editor-background);
            position: relative;
          }
          
          .code-content pre {
            margin: 0;
            white-space: pre;
          }
          
          .code-content code {
            font-family: inherit;
            font-size: inherit;
            color: var(--vscode-editor-foreground);
          }
          
          /* Line numbers styling */
          .line-numbers {
            position: absolute;
            left: 0;
            top: 0;
            width: 40px;
            padding: 16px 0;
            text-align: right;
            color: var(--vscode-editorLineNumber-foreground);
            user-select: none;
            font-size: 0.85em;
            border-right: 1px solid var(--vscode-editorLineNumber-activeForeground);
          }
          
          .code-with-line-numbers {
            padding-left: 50px;
          }
          
          .code-line {
            display: block;
            min-height: 1.5em;
          }
          
          /* Collapsible code blocks */
          .collapse-toggle {
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 4px;
            color: var(--vscode-textLink-foreground);
            font-size: 0.8em;
            padding: 4px 8px;
            border-radius: 3px;
          }
          
          .collapse-toggle:hover {
            background: var(--vscode-list-hoverBackground);
          }
          
          .collapsed-content {
            max-height: 120px;
            overflow: hidden;
            position: relative;
          }
          
          .collapsed-content::after {
            content: "";
            position: absolute;
            bottom: 0;
            left: 0;
            right: 0;
            height: 40px;
            background: linear-gradient(to top, var(--vscode-editor-background), transparent);
          }
          
          .typing-indicator {
            display: flex;
            gap: var(--spacing-xs);
            padding: var(--spacing-sm) var(--spacing-md);
            margin-left: 40px;
            margin-bottom: var(--spacing-md);
            opacity: 0;
            transition: opacity 0.3s;
          }
          
          .typing-indicator.active { opacity: 1; }
          
          .typing-dot {
            width: 8px;
            height: 8px;
            background: var(--vscode-textLink-foreground);
            border-radius: 50%;
            animation: pulse 1.5s infinite;
          }
          
          .typing-dot:nth-child(2) { animation-delay: 0.2s; }
          .typing-dot:nth-child(3) { animation-delay: 0.4s; }
          
          @keyframes pulse {
            0%, 100% { transform: scale(0.8); opacity: 0.6; }
            50% { transform: scale(1); opacity: 1; }
          }
          
          .input-container {
            padding: var(--spacing-md);
            flex-shrink: 0;
          }
          
          .input-box {
            display: flex;
            flex-direction: column;
            gap: 6px;
            position: relative;
            background: var(--vscode-input-background);
            border-radius: 8px;
            box-shadow: 0 1px 4px rgba(0,0,0,0.04);
            padding: 12px;
          }
          
          #messageInput {
            width: 100%;
            min-height: 40px;
            max-height: 160px;
            resize: none;
            overflow: hidden;
            padding: 10px 12px;
            font-size: var(--vscode-font-size);
            font-family: inherit;
            background: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            scrollbar-width: none;
            -ms-overflow-style: none;
          }
        
          .action-row {
            display: flex;
            justify-content: flex-end;
          }
          
          .attach-btn, .send-btn {
            border: none;
            border-radius: 6px;
            font-weight: 500;
            cursor: pointer;
            transition: all 0.2s;
          }
          
          .attach-btn {
            padding: 2px;
            background: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
            border: 1px solid var(--vscode-input-border);
          }
          
          .attach-btn:hover {
            background: var(--vscode-button-secondaryHoverBackground);
          }

          .attached-files-container {
            display: flex;
            flex-direction: row;
            align-items: center;
            gap: 4px;
          }
          
          .send-btn {
            padding: 6px 10px;
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            min-width: 80px;
          }
          
          .send-btn:hover {
            background: var(--vscode-button-hoverBackground);
          }
          
          .send-btn:disabled {
            opacity: 0.5;
            cursor: not-allowed;
          }
          
          /* ✅ MINIMALIST UPDATE: Restructured attached files styling */
          .attached-files {
            display: flex;
            flex-wrap: wrap;
            gap: var(--spacing-xs);
            min-height: 20px; /* Prevents layout shift when empty */
            padding: 2px 0;
          }
          
          .attached-file {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 4px 10px;
            color: var(--vscode-badge-foreground);
            border: 1px dashed var(--vscode-badge-background);
            border-radius: 4px; /* Pill shape */
            font-size: 0.85em;
            max-width: 100%;
          }
          
          .attached-file::before {
            content: "📎"; /* File icon */
            flex-shrink: 0;
          }
          
          .remove-attached-file {
            cursor: pointer;
            margin-left: 6px;
            opacity: 0.7;
            font-weight: bold;
          }
          
          .remove-attached-file:hover {
            opacity: 1;
            color: var(--vscode-editor-foreground);
          }
          /* ✅ END MINIMALIST UPDATE */
          
          .error {
            color: var(--vscode-errorForeground);
            padding: var(--spacing-sm);
            border-radius: var(--border-radius);
            background: rgba(255, 0, 0, 0.1);
            margin: var(--spacing-sm) 0;
          }
          
          .empty-state {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            height: 100%;
            text-align: center;
            color: var(--vscode-descriptionForeground);
            padding: var(--spacing-lg);
          }
          
          .suggestions {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
            gap: var(--spacing-md);
            margin-top: var(--spacing-lg);
            max-width: 600px;
          }
          
          .suggestion-card {
            background: var(--vscode-input-background);
            border: 1px solid var(--vscode-input-border);
            border-radius: var(--border-radius);
            padding: var(--spacing-sm);
            cursor: pointer;
            transition: all 0.2s;
            text-align: left;
          }
          
          .suggestion-card:hover {
            border-color: var(--vscode-focusBorder);
            background: var(--vscode-list-hoverBackground);
          }
          
          .action-button {
            background:none;
            border:none;
            cursor:pointer;
            color:var(--vscode-foreground);
            cursor:pointer;
            font-size:1.2em;
            line-height:1;
            padding:0;
            margin-left:8px;
          }

          .markdown-body {
            background-color: transparent !important;
            padding: 0 !important;
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
          }

          .markdown-body h1, 
          .markdown-body h2, 
          .markdown-body h3 {
            border-bottom-color: var(--vscode-panel-border) !important;
            color: var(--vscode-foreground) !important;
          }

          .markdown-body a {
            color: var(--vscode-textLink-foreground) !important;
          }

          .markdown-body code:not(.hljs) {
            background-color: var(--vscode-textCodeBlock-background);
            padding: 2px 4px;
            border-radius: 4px;
          }

          .markdown-body pre:not(.hljs) {
            background-color: var(--vscode-textCodeBlock-background) !important;
            border: 1px solid var(--vscode-panel-border);
            padding: 12px;
            border-radius: 4px;
          }
        
          @media (max-width: 600px) {
            .header h2 { font-size: 1.1em; }
            .suggestions { grid-template-columns: 1fr; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <h2>🧠 Qwen3 Coder</h2>
          <button class="action-button" id="clearHistoryBtn" title="Clear current workspace history">🗑️ Clear</button>
        </div>
        
        <div class="messages-container" id="messagesContainer">
          <div class="empty-state" id="emptyState">
            <div style="font-size: 3em; margin-bottom: 1rem;">💬</div>
            <h3>Ask me anything about your code</h3>
            <p style="margin: 0.5rem 0; max-width: 500px;">
              Get explanations, generate code, find bugs, or optimize your existing code
            </p>
            <div class="suggestions">
              <div class="suggestion-card" data-suggestion="Explain selected code in detail">📖 Explain Code</div>
              <div class="suggestion-card" data-suggestion="Find potential bugs in this code">🐛 Find Bugs</div>
              <div class="suggestion-card" data-suggestion="Optimize this function for performance">⚡ Optimize</div>
              <div class="suggestion-card" data-suggestion="Generate unit tests for this module">✅ Write Tests</div>
            </div>
          </div>
        </div>
        
        <div class="typing-indicator" id="typingIndicator">
          <div class="typing-dot"></div>
          <div class="typing-dot"></div>
          <div class="typing-dot"></div>
        </div>
        
        <div class="input-container">
          <div class="input-box">
            <div class="attached-files-container">
              <button class="attach-btn" id="attachFileBtn" aria-label="Attach file">📁</button>
              <div id="attachedFilesContainer" class="attached-files"></div>
            </div>
            
            <textarea id="messageInput" placeholder="Type your message... (Shift+Enter for new line)" aria-label="Chat message input" role="textbox" aria-multiline="true"></textarea>
            
            
            <div class="action-row">
              <div style="flex: 1;"></div>
              <button class="send-btn" id="sendButton" aria-label="Send message">Send</button>
            </div>
          </div>
        </div>

        <script nonce="${nonce}">
          (function() {
            const vscode = acquireVsCodeApi();
            const state = {
              messages: [],
              attachedFiles: [],
              isProcessing: false,
              workspaceKey: "",
              lastMessageId: null
            };
            
            const elements = {
              messagesContainer: document.getElementById('messagesContainer'),
              emptyState: document.getElementById('emptyState'),
              messageInput: document.getElementById('messageInput'),
              sendButton: document.getElementById('sendButton'),
              attachFileBtn: document.getElementById('attachFileBtn'),
              clearHistoryBtn: document.getElementById('clearHistoryBtn'),
              typingIndicator: document.getElementById('typingIndicator'),
              attachedFilesContainer: document.getElementById('attachedFilesContainer')
            };
            
            // Get file icon based on extension
            function getFileIcon(fileName) {
              const ext = fileName.split('.').pop()?.toLowerCase() || '';
              const icons = {
                js: '', ts: '', jsx: '', tsx: '',
                json: '', py: '', java: '', cpp: '',
                c: '', cs: '', html: '', css: '',
                md: '', xml: '', yaml: '', yml: '',
                sh: '', dockerfile: '', docker: '', 
                go: '', rs: '', rb: '', php: ''
              };
              return icons[ext] || '📄';
            }
            
            function init() {
              console.log('Webview initialized');
              initEventListeners();
              
              // Ensure hljs is loaded before using it
              if (typeof hljs !== 'undefined') {
                setTimeout(() => {
                  hljs.highlightAll();
                }, 100);
              } else {
                console.warn('Highlight.js not loaded, using fallback formatting');
              }
              
              // Request initial state from extension
              vscode.postMessage({ type: 'initialized' });
              
              // Auto-focus input
              setTimeout(() => {
                elements.messageInput.focus();
              }, 300);
            }
            
            function initEventListeners() {
              elements.sendButton.addEventListener('click', sendMessage);
              elements.attachFileBtn.addEventListener('click', attachCurrentFile);
              elements.clearHistoryBtn.addEventListener('click', clearHistory);
              elements.messageInput.addEventListener('keydown', handleKeydown);
              elements.messageInput.addEventListener('input', autoResizeTextarea);
              // Initial resize in case of pre-filled content
              autoResizeTextarea.call(elements.messageInput);
              
              // Suggestion cards
              document.querySelectorAll('.suggestion-card').forEach(card => {
                card.addEventListener('click', () => {
                  const suggestion = card.dataset.suggestion;
                  elements.messageInput.value = suggestion;
                  elements.messageInput.focus();
                  autoResizeTextarea.call(elements.messageInput);
                });
              });
              
              // Delegate events for dynamic content
              elements.messagesContainer.addEventListener('click', (e) => {
                const target = e.target;
                if (target.classList.contains('code-button')) {
                  handleCodeAction(target);
                }
                if (target.closest('[data-action="regenerate"]')) {
                  regenerateResponse();
                }
                // Handle toggle collapse
                if (target.closest('[data-action="toggle"]')) {
                  const button = target.closest('[data-action="toggle"]');
                  const codeBlock = button.closest('.code-block-container');
                  if (!codeBlock) return;
                  
                  const content = codeBlock.querySelector('.code-content');
                  if (!content) return;
                  
                  content.classList.toggle('collapsed-content');
                  const isCollapsed = content.classList.contains('collapsed-content');
                  button.innerHTML = \`<span>\${isCollapsed ? '▶' : '▼'}</span> \${isCollapsed ? 'Expand' : 'Collapse'}\`;
                  return;
                }
              });
            }
            
            function handleCodeAction(button) {
              const codeBlock = button.closest('.code-block-container');
              if (!codeBlock) return;
              
              const codeContent = codeBlock.querySelector('.code-content code');
              if (!codeContent) return;
              
              const code = codeContent.textContent;
              const action = button.dataset.action;
              
              if (action === 'copy') {
                vscode.postMessage({ type: 'copyCode', code });
                // Visual feedback
                button.innerHTML = '<span>✓</span> Copied';
                setTimeout(() => {
                  button.innerHTML = '<span>⎘</span> Copy';
                }, 2000);
              } else if (action === 'apply') {
                const languageElement = codeBlock.querySelector('.code-language');
                const language = languageElement ? languageElement.textContent.trim() : 'plaintext';
                const fileName = button.dataset.fileName || null;
                
                vscode.postMessage({ 
                  type: 'applyCode', 
                  code, 
                  language,
                  fileName
                });
              }
            }
            
            function handleKeydown(e) {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
              }
            }
            
            function autoResizeTextarea() {
              const textarea = this || elements.messageInput;
              if (!textarea) return;
              
              // Reset height to recalculate scrollHeight
              textarea.style.height = 'auto';
              // Set new height based on content
              textarea.style.height = Math.min(textarea.scrollHeight, 200) + 'px';
            }
            
            async function sendMessage() {
              const content = elements.messageInput.value.trim();
              if (!content || state.isProcessing) return;
              
              // Generate unique ID to prevent duplicates
              const messageId = Date.now().toString() + '-' + Math.random().toString(36).substr(2, 5);
              
              // Optimistic UI update
              addMessage({
                id: messageId,
                role: 'user',
                content,
                timestamp: Date.now(),
                attachedFiles: [...state.attachedFiles]
              });
              
              // Clear input
              elements.messageInput.value = '';
              elements.messageInput.style.height = 'auto';
              clearAttachedFiles();
              
              // Disable UI during processing
              state.isProcessing = true;
              elements.sendButton.disabled = true;
              elements.attachFileBtn.disabled = true;
              state.lastMessageId = messageId;
              
              // Send to extension, include messageId
              vscode.postMessage({
                type: 'sendMessage',
                message: content,
                attachedFiles: state.attachedFiles,
                id: messageId
              });
            }
            
            function attachCurrentFile() {
              vscode.postMessage({ type: 'attachFile' });
            }
            
            function clearHistory() {
              // VS Code webviews are sandboxed and do not allow confirm().
              // Clear history immediately when Clear is clicked.
              vscode.postMessage({ type: 'clearHistory' });
            }
            
            function addMessage(message) {
              // Hide empty-state
              if (elements.emptyState.style.display !== 'none') {
                elements.emptyState.style.display = 'none';
              }
              
              // Prevent duplicate messages (by ID)
              if (state.messages.some(m => m.id === message.id)) {
                // If it's a user message, ignore it (optimistic UI already added it)
                if (message.role === 'user') {
                  console.log('Duplicate user message ignored:', message.id);
                  return;
                }
                // For assistant or error messages, allow update (could be retry, etc.)
              }
              
              const messageElement = createMessageElement(message);
              elements.messagesContainer.appendChild(messageElement);
              state.messages.push(message);
              scrollToBottom();
            }
            
            function createMessageElement(message) {
              const messageDiv = document.createElement('div');
              messageDiv.className = \`message \${message.role}\`;
              messageDiv.dataset.messageId = message.id;
              
              const time = new Date(message.timestamp).toLocaleTimeString([], { 
                hour: '2-digit', 
                minute: '2-digit' 
              });
              
              const headerActions = message.role === 'assistant'
                ? \`<button class="action-button" data-action="regenerate" title="Regenerate response">🔄</button>\`
                : '';
              
              messageDiv.innerHTML = \`
                <div class="message-content">
                  <div class="message-header">
                    <span>\${message.role === 'user' ? 'You' : 'Assistant'} • \${time}</span>
                    \${headerActions}
                  </div>
                  \${renderMessageContent(message)}
                </div>
              \`;
              
              return messageDiv;
            }
            
            function renderMessageContent(message) {
              if (message.content.startsWith('⚠️ Error:')) {
                return \`<div class="error">\${escapeHtml(message.content)}</div>\`;
              }
              
              if (message.role === 'user' && message.attachedFiles?.length) {
                return \`
                  <div>\${escapeHtml(message.content)}</div>
                  <div class="attached-files">
                    \${message.attachedFiles.map(file => 
                      \`<span class="attached-file">\${getFileIcon(file.name)} \${escapeHtml(file.name)}</span>\`
                    ).join('')}
                  </div>
                \`;
              }
              
              // For assistant messages with code blocks
              if (message.codeBlocks?.length) {
                return renderWithCodeBlocks(message.content, message.codeBlocks);
              }
              
              // Render assistant messages as Markdown
              if (message.role === 'assistant') {
                try {
                  const rendered = marked.parse(message.content, {
                    breaks: true,
                    highlight: (code, lang) => {
                      if (typeof hljs !== 'undefined' && lang) {
                        try {
                          return hljs.highlight(code, { language: lang }).value;
                        } catch (e) {
                          return hljs.highlightAuto(code).value;
                        }
                      }
                      return code;
                    }
                  });
                  return \`<div class="markdown-body">\${rendered}</div>\`;
                } catch (e) {
                  return \`<div>\${escapeHtml(message.content).replace(/\\n/g, '<br>')}</div>\`;
                }
              }
              
              return \`<div>\${escapeHtml(message.content).replace(/\\n/g, '<br>')}</div>\`;
            }
            
            function renderWithCodeBlocks(content, codeBlocks) {
              // Split content by code blocks
              const parts = [];
              let lastIndex = 0;
              let blockIndex = 0;
              
              const codeBlockRegex = /\\\`\`\`(\w+)?\\\\n([\\\\s\\\\S]+?)\\\`\`\`/g;
              let match;
              
              while ((match = codeBlockRegex.exec(content)) !== null) {
                // Add text before code block
                if (match.index > lastIndex) {
                  parts.push({
                    type: 'text',
                    content: content.substring(lastIndex, match.index)
                  });
                }
                
                // Add code block
                if (codeBlocks[blockIndex]) {
                  parts.push({
                    type: 'code',
                    block: codeBlocks[blockIndex]
                  });
                  blockIndex++;
                }
                
                lastIndex = match.index + match[0].length;
              }
              
              // Add remaining text
              if (lastIndex < content.length) {
                parts.push({
                  type: 'text',
                  content: content.substring(lastIndex)
                });
              }
              
              // Render all parts
              return parts.map(part => {
                if (part.type === 'text') {
                  return \`<div>\${escapeHtml(part.content).replace(/\\\\n/g, '<br>')}</div>\`;
                } else if (part.type === 'code' && part.block) {
                  return renderCodeBlock(part.block);
                }
                return '';
              }).join('');
            }
            
            function renderCodeBlock(block) {
              // Determine if we should show line numbers based on code length
              const showLineNumbers = block.lineNumbers || block.code.split('\\\\n').length > 5;
              const languageClass = \`language-\${block.language.toLowerCase()}\`;
              
              // Generate line numbers if needed
              let lineNumbersHtml = '';
              if (showLineNumbers) {
                const lineCount = block.code.split('\\\\n').length;
                const startLine = block.startLine || 1;
                lineNumbersHtml = \`<div class="line-numbers">\${Array.from(
                  { length: lineCount }, 
                  (_, i) => \`<div>\${startLine + i}</div>\`
                ).join('')}</div>\`;
              }
              
              // Apply syntax highlighting with fallback
              let highlightedCode = escapeHtml(block.code);
              if (typeof hljs !== 'undefined') {
                try {
                  const result = hljs.highlight(block.code, { 
                    language: block.language,
                    ignoreIllegals: true
                  });
                  highlightedCode = result.value;
                } catch (error) {
                  console.warn('Syntax highlighting failed, using plain text:', error);
                }
              }
              
              // Add line wrapping for better readability
              const lines = highlightedCode.split('\\\\n').map(line => 
                \`<span class="code-line">\${line || '&nbsp;'}</span>\`
              ).join('');
              
              return \`
                <div class="code-block-container \${languageClass}">
                  <div class="code-header">
                    <div class="code-language">\${block.language || 'plaintext'}</div>
                    <div class="code-actions">
                      <button class="code-button" data-action="copy" title="Copy to clipboard">
                        <span>⎘</span> Copy
                      </button>
                      <button class="code-button" data-action="apply" 
                        data-file-name="\${block.fileName || ''}" 
                        title="Apply to current file">
                        <span>→</span> Apply
                      </button>
                      \${block.code.split('\\\\n').length > 10 ? \`
                      <button class="code-button collapse-toggle" data-action="toggle">
                        <span>\${block.collapsed ? '▶' : '▼'}</span> \${block.collapsed ? 'Expand' : 'Collapse'}
                      </button>\` : ''}
                    </div>
                  </div>
                  <div class="code-content\${showLineNumbers ? ' code-with-line-numbers' : ''}\${block.collapsed ? ' collapsed-content' : ''}">
                    \${lineNumbersHtml}
                    <pre><code>\${lines}</code></pre>
                  </div>
                </div>
              \`;
            }
            
            function clearMessages() {
              elements.messagesContainer.innerHTML = '';
              elements.emptyState.style.display = 'flex';
              state.messages = [];
            }
            
            function clearAttachedFiles() {
              state.attachedFiles = [];
              elements.attachedFilesContainer.innerHTML = '';
            }
            
            function scrollToBottom() {
              elements.messagesContainer.scrollTop = elements.messagesContainer.scrollHeight;
            }
            
            function showTypingIndicator(show) {
              elements.typingIndicator.classList.toggle('active', show);
              if (show) scrollToBottom();
            }
            
            function regenerateResponse() {
              // Clear messages after last user message
              const lastUserIndex = state.messages
                .map((m, i) => ({ m, i }))
                .reverse()
                .find(item => item.m.role === 'user')?.i;
                
              if (lastUserIndex !== undefined) {
                state.messages = state.messages.slice(0, lastUserIndex + 1);
                clearMessages();
                state.messages.forEach(msg => addMessage(msg));
                vscode.postMessage({ type: 'regenerate' });
              }
            }
            
            // Security: Escape HTML to prevent XSS
            function escapeHtml(str) {
              if (typeof str !== 'string') return '';
              return str.replace(/[&<>"']/g, m => 
                ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m] || m)
              );
            }
            
            function formatTime(timestamp) {
              const date = new Date(timestamp);
              return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            }
            
            // Handle messages from extension
            window.addEventListener('message', event => {
              const message = event.data;
              
              console.log('Received message from extension:', message.type);
              
              switch (message.type) {
                case 'fullStateUpdate':
                  state.workspaceKey = message.workspace;
                  state.isProcessing = message.isProcessing || false;
                  clearMessages();
                  message.messages.forEach(msg => {
                    if (!state.messages.some(m => m.id === msg.id)) {
                      addMessage(msg);
                      state.messages.push(msg);
                    }
                  });
                  break;
                  
                case 'messageAdded':
                  if (!state.messages.some(m => m.id === message.message.id)) {
                    addMessage(message.message);
                    state.messages.push(message.message);
                  }
                  break;
                  
                case 'clearHistory':
                  clearMessages();
                  clearAttachedFiles();
                  break;
                  
                case 'typing':
                  showTypingIndicator(message.isTyping);
                  break;
                  
                case 'fileAttached':
                  if (!state.attachedFiles.some(f => f.path === message.filePath)) {
                    state.attachedFiles.push({
                      path: message.filePath,
                      name: message.fileName
                    });
                    updateAttachedFilesUI();
                  }
                  break;
                  
                case 'error':
                  addMessage({
                    id: Date.now().toString(),
                    role: 'assistant',
                    content: \`⚠️ \${message.text}\`,
                    timestamp: Date.now()
                  });
                  break;
              }
              
              // Re-enable UI after processing
              if (['messageAdded', 'error', 'clearHistory'].includes(message.type)) {
                state.isProcessing = false;
                elements.sendButton.disabled = false;
                elements.attachFileBtn.disabled = false;
                setTimeout(() => {
                  scrollToBottom();
                  if (typeof hljs !== 'undefined') {
                    hljs.highlightAll();
                  }
                }, 50);
              }
            });
            
            function updateAttachedFilesUI() {
              elements.attachedFilesContainer.innerHTML = state.attachedFiles.map(file => 
                \`<span class="attached-file">\${getFileIcon(file.name)} \${escapeHtml(file.name)}
                  <span class="remove-attached-file" data-path="\${escapeHtml(file.path)}">⨯</span>
                </span>\`
              ).join('');
              
              // Add event listeners for remove buttons
              Array.from(elements.attachedFilesContainer.querySelectorAll('.remove-attached-file')).forEach(el => {
                el.addEventListener('click', function(e) {
                  e.stopPropagation(); // Prevent parent click handlers
                  const path = this.getAttribute('data-path');
                  state.attachedFiles = state.attachedFiles.filter(f => f.path !== path);
                  updateAttachedFilesUI();
                });
              });
            }
            // Initialize
            init();
          })();
        </script>
      </body>
      </html>
    `;
  }
}

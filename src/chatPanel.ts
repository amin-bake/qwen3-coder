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
}

export interface CodeBlock {
  language: string;
  code: string;
  fileName?: string;
  startLine?: number;
  endLine?: number;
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
    const codeBlockRegex = /```(\w+)?\n([\s\S]+?)```/g;
    const blocks: CodeBlock[] = [];
    let match;

    while ((match = codeBlockRegex.exec(content)) !== null) {
      blocks.push({
        language: match[1]?.trim() || "plaintext",
        code: match[2].trim(),
      });
    }
    return blocks;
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
        <meta http-equiv="Content-Security-Policy" 
              content="default-src 'none'; 
                      script-src 'nonce-${nonce}'; 
                      style-src 'nonce-${nonce}' 'unsafe-inline'; 
                      img-src ${cspSource} https: data:; 
                      font-src ${cspSource};">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Qwen3 Chat</title>
        <style nonce="${nonce}">
          :root {
            --spacing-xs: 4px;
            --spacing-sm: 8px;
            --spacing-md: 16px;
            --spacing-lg: 24px;
            --border-radius: 6px;
            --shadow-sm: 0 1px 3px rgba(0,0,0,0.1);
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
          
          .code-block {
            margin: var(--spacing-sm) 0;
            border-radius: var(--border-radius);
            overflow: hidden;
            border: 1px solid var(--vscode-panel-border);
          }
          
          .code-header {
            background-color: var(--vscode-editorGroupHeader-tabsBackground);
            padding: var(--spacing-xs) var(--spacing-sm);
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 0.85em;
            border-bottom: 1px solid var(--vscode-panel-border);
          }
          
          .code-actions {
            display: flex;
            gap: var(--spacing-xs);
          }
          
          .code-button {
            background: none;
            border: 1px solid var(--vscode-button-border);
            color: var(--vscode-foreground);
            padding: 2px 6px;
            border-radius: 3px;
            cursor: pointer;
            font-size: 0.8em;
            transition: all 0.2s;
          }
          
          .code-button:hover {
            background-color: var(--vscode-button-secondaryHoverBackground);
          }
          
          .code-content {
            padding: var(--spacing-sm);
            font-family: var(--vscode-editor-font-family);
            font-size: 0.9em;
            overflow-x: auto;
            white-space: pre;
            background-color: var(--vscode-editor-background);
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
            border-top: 1px solid var(--vscode-panel-border);
            background-color: var(--vscode-sideBar-background);
            flex-shrink: 0;
          }
          
          .input-box {
            display: flex;
            gap: var(--spacing-sm);
            align-items: flex-end;
          }
          
          #messageInput {
            flex: 1;
            min-height: 40px;
            max-height: 200px;
            padding: 8px 12px;
            border: 1px solid var(--vscode-input-border);
            background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border-radius: var(--border-radius);
            resize: vertical;
            font-family: inherit;
            font-size: inherit;
            outline: none;
            transition: border-color 0.2s;
          }
          
          #messageInput:focus {
            border-color: var(--vscode-focusBorder);
            box-shadow: 0 0 0 1px var(--vscode-focusBorder);
          }
          
          .action-buttons {
            display: flex;
            gap: var(--spacing-sm);
            margin-top: var(--spacing-xs);
          }
          
          .attach-btn, .send-btn {
            border: none;
            border-radius: var(--border-radius);
            padding: 6px 12px;
            font-weight: 500;
            cursor: pointer;
            transition: all 0.2s;
          }
          
          .attach-btn {
            background: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
          }
          
          .attach-btn:hover {
            background: var(--vscode-button-secondaryHoverBackground);
          }
          
          .send-btn {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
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
            background: var(--vscode-badge-background);
            color: var(--vscode-badge-foreground);
            border-radius: 20px; /* Pill shape */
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
        
        <!-- ✅ MINIMALIST UPDATE: Restructured input box layout -->
        <div class="input-box" style="display: flex; flex-direction: column; gap: 6px; position: relative; background: var(--vscode-input-background); border-radius: 8px; box-shadow: 0 1px 4px rgba(0,0,0,0.04); padding: 12px;">
          <!-- Textarea first -->
          <textarea id="messageInput" placeholder="Type your message... (Shift+Enter for new line)" style="width: 100%; min-height: 40px; max-height: 160px; resize: none; overflow: hidden; border-radius: 6px; border: 1px solid var(--vscode-input-border); padding: 10px 12px; font-size: var(--vscode-font-size); font-family: inherit; background: var(--vscode-input-background); color: var(--vscode-input-foreground); scrollbar-width: none; -ms-overflow-style: none;"></textarea>
          
          <!-- Attached files container BELOW textarea -->
          <div id="attachedFilesContainer" class="attached-files" style="min-height: 20px;"></div>
          
          <!-- Action buttons last -->
          <div style="display: flex; align-items: center; gap: 8px; margin-top: 4px;">
            <button class="attach-btn" id="attachFileBtn" style="flex: 0 0 auto; padding: 6px 10px; border-radius: 6px; background: var(--vscode-button-secondaryBackground); border: 1px solid var(--vscode-input-border);">📁</button>
            <div style="flex: 1;"></div>
            <button class="send-btn" id="sendButton" aria-label="Send message" style="flex: 0 0 auto; min-width: 80px; padding: 6px 12px; border-radius: 6px; background: var(--vscode-button-background); border: none;">Send</button>
          </div>
        </div>
        <!-- ✅ END MINIMALIST UPDATE -->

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
            
            function init() {
              console.log('Webview initialized');
              initEventListeners();
              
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
              });
            }
            
            function handleCodeAction(button) {
              const codeBlock = button.closest('.code-block');
              if (!codeBlock) return;
              
              const codeContent = codeBlock.querySelector('.code-content');
              if (!codeContent) return;
              
              const code = codeContent.textContent;
              const action = button.dataset.action;
              
              if (action === 'copy') {
                vscode.postMessage({ type: 'copyCode', code });
              } else if (action === 'apply') {
                const languageElement = codeBlock.querySelector('.code-language');
                const language = languageElement ? languageElement.textContent : 'plaintext';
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
              const textarea = typeof this === 'object' ? this : elements.messageInput;
              if (!textarea) return;
              textarea.style.height = 'auto';
              textarea.style.height = textarea.scrollHeight + 'px';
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
                ? \`<button class="action-button" data-action="regenerate" title="Regenerate response" style="background:none;border:none;color:var(--vscode-textLink-foreground);cursor:pointer;font-size:1.2em;line-height:1;padding:0;margin-left:8px">🔄</button>\`
                : '';
              
              messageDiv.innerHTML = \`
                <div class="message-content">
                  <div class="message-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;font-size:0.85em;color:var(--vscode-descriptionForeground);">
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
                  <div class="attached-files" style="margin-top:8px">
                    \${message.attachedFiles.map(file => 
                      \`<span class="attached-file">📄 \${escapeHtml(file.name)}</span>\`
                    ).join('')}
                  </div>
                \`;
              }
              
              // For assistant messages with code blocks
              return message.codeBlocks?.length 
                ? renderWithCodeBlocks(message.content, message.codeBlocks)
                : \`<div>\${escapeHtml(message.content).replace(/\\n/g, '<br>')}</div>\`;
            }
            
            function renderWithCodeBlocks(content, codeBlocks) {
              // Split content by code blocks properly
              const parts = [];
              let lastIndex = 0;
              let blockIndex = 0;
              
              // Use proper regex for code blocks
              const codeBlockRegex = /(\w+)?\\n([\\s\\S]+?)/g;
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
                
                lastIndex = codeBlockRegex.lastIndex;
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
                  return \`<div>\${escapeHtml(part.content).replace(/\\n/g, '<br>')}</div>\`;
                } else if (part.type === 'code' && part.block) {
                  return renderCodeBlock(part.block);
                }
                return '';
              }).join('');
            }
            
            function renderCodeBlock(block) {
              return \`
                <div class="code-block">
                  <div class="code-header">
                    <span class="code-language">\${escapeHtml(block.language)}</span>
                    <div class="code-actions">
                      <button class="code-button" data-action="copy" title="Copy to clipboard">Copy</button>
                      <button class="code-button" data-action="apply" 
                        data-file-name="\${block.fileName || ''}" 
                        title="Apply to current file">Apply</button>
                    </div>
                  </div>
                  <div class="code-content">\${escapeHtml(block.code)}</div>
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
                    // Prevent duplicates during initial load
                    if (!state.messages.some(m => m.id === msg.id)) {
                      addMessage(msg);
                      state.messages.push(msg);
                    }
                  });
                  break;
                  
                case 'messageAdded':
                  // Prevent duplicate messages from extension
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
                  // Prevent duplicate file attachments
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
              }
            });
            
            function updateAttachedFilesUI() {
              elements.attachedFilesContainer.innerHTML = state.attachedFiles.map(file => 
                \`<span class="attached-file">📄 \${escapeHtml(file.name)} 
                  <span class="remove-attached-file" data-path="\${escapeHtml(file.path)}" style="cursor:pointer;color:var(--vscode-textLink-foreground);margin-left:4px">⨯</span>
                </span>\`
              ).join('');
              // Add event listeners for remove buttons (CSP-safe)
              Array.from(elements.attachedFilesContainer.querySelectorAll('.remove-attached-file')).forEach(el => {
                el.addEventListener('click', function(e) {
                  e.stopPropagation(); // Prevent parent click handlers
                  const path = this.getAttribute('data-path');
                  window.removeAttachedFile(path);
                });
              });
            }
            
            window.removeAttachedFile = function(path) {
              console.log('Remove attached file called with:', path);
              state.attachedFiles = state.attachedFiles.filter(f => f.path !== path);
              updateAttachedFilesUI();
            };
            
            // Initialize
            init();
          })();
        </script>
      </body>
    </html>
    `;
  }
}

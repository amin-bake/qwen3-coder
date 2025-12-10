import * as vscode from "vscode";
import * as path from "path";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: number;
  codeBlocks?: CodeBlock[];
  attachedFiles?: string[];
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
  private _extensionUri: vscode.Uri;
  private _disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly onMessageCallback: (
      message: string,
      attachedFiles?: string[]
    ) => Promise<string>
  ) {
    this._extensionUri = context.extensionUri;
    this.loadConversationHistory();
  }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);

    // Handle messages from the webview
    webviewView.webview.onDidReceiveMessage(
      async (data) => {
        switch (data.type) {
          case "sendMessage":
            await this.handleUserMessage(
              data.message,
              data.attachedFiles || []
            );
            break;
          case "clearHistory":
            await this.clearHistory();
            break;
          case "applyCode":
            await this.applyCode(data.code, data.fileName, data.language);
            break;
          case "copyCode":
            await vscode.env.clipboard.writeText(data.code);
            vscode.window.showInformationMessage("Code copied to clipboard");
            break;
          case "attachFile":
            await this.attachCurrentFile();
            break;
          case "regenerate":
            await this.regenerateLastResponse();
            break;
        }
      },
      undefined,
      this._disposables
    );

    // Send initial messages
    this.updateWebview();
  }

  private async handleUserMessage(
    message: string,
    attachedFiles: string[] = []
  ) {
    const userMessage: ChatMessage = {
      id: this.generateId(),
      role: "user",
      content: message,
      timestamp: Date.now(),
      attachedFiles,
    };

    this._messages.push(userMessage);
    this.updateWebview();
    this.saveConversationHistory();

    // Show typing indicator
    this.sendToWebview({
      type: "typing",
      isTyping: true,
    });

    try {
      // Get response from AI
      const response = await this.onMessageCallback(message, attachedFiles);

      // Parse code blocks from response
      const codeBlocks = this.extractCodeBlocks(response);

      const assistantMessage: ChatMessage = {
        id: this.generateId(),
        role: "assistant",
        content: response,
        timestamp: Date.now(),
        codeBlocks,
      };

      this._messages.push(assistantMessage);
      this.updateWebview();
      this.saveConversationHistory();
    } catch (error) {
      const errorMessage: ChatMessage = {
        id: this.generateId(),
        role: "assistant",
        content: `Error: ${
          error instanceof Error ? error.message : "Unknown error occurred"
        }`,
        timestamp: Date.now(),
      };
      this._messages.push(errorMessage);
      this.updateWebview();
    } finally {
      this.sendToWebview({
        type: "typing",
        isTyping: false,
      });
    }
  }

  private extractCodeBlocks(content: string): CodeBlock[] {
    const codeBlockRegex = /```(\w+)?\n([\s\S]*?)```/g;
    const blocks: CodeBlock[] = [];
    let match;

    while ((match = codeBlockRegex.exec(content)) !== null) {
      blocks.push({
        language: match[1] || "plaintext",
        code: match[2].trim(),
      });
    }

    return blocks;
  }

  private async applyCode(code: string, fileName?: string, language?: string) {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
      // Create new file
      const doc = await vscode.workspace.openTextDocument({
        content: code,
        language: language || "plaintext",
      });
      await vscode.window.showTextDocument(doc);
      vscode.window.showInformationMessage("Code applied to new file");
    } else {
      // Insert at cursor position
      const position = editor.selection.active;
      await editor.edit((editBuilder) => {
        editBuilder.insert(position, code);
      });
      vscode.window.showInformationMessage("Code inserted at cursor");
    }
  }

  private async attachCurrentFile() {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      const filePath = editor.document.uri.fsPath;
      this.sendToWebview({
        type: "fileAttached",
        filePath: filePath,
        fileName: path.basename(filePath),
      });
    }
  }

  private async regenerateLastResponse() {
    // Find last user message
    const lastUserMessageIndex = this._messages
      .map((m, i) => ({ m, i }))
      .reverse()
      .find((item) => item.m.role === "user")?.i;

    if (lastUserMessageIndex !== undefined) {
      // Remove messages after last user message
      this._messages = this._messages.slice(0, lastUserMessageIndex + 1);
      const lastMessage = this._messages[lastUserMessageIndex];
      this._messages.pop(); // Remove the user message temporarily

      // Re-add and process
      await this.handleUserMessage(
        lastMessage.content,
        lastMessage.attachedFiles
      );
    }
  }

  private async clearHistory() {
    this._messages = [];
    await this.context.globalState.update("qwen3.chatHistory", []);
    this.updateWebview();
    vscode.window.showInformationMessage("Chat history cleared");
  }

  private updateWebview() {
    if (this._view) {
      this.sendToWebview({
        type: "updateMessages",
        messages: this._messages,
      });
    }
  }

  private sendToWebview(data: any) {
    if (this._view) {
      this._view.webview.postMessage(data);
    }
  }

  private loadConversationHistory() {
    const history = this.context.globalState.get<ChatMessage[]>(
      "qwen3.chatHistory",
      []
    );
    this._messages = history;
  }

  private saveConversationHistory() {
    // Keep only last 50 messages to avoid storage bloat
    const messagesToSave = this._messages.slice(-50);
    this.context.globalState.update("qwen3.chatHistory", messagesToSave);
  }

  private generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  public addMessage(message: ChatMessage) {
    this._messages.push(message);
    this.updateWebview();
    this.saveConversationHistory();
  }

  public dispose() {
    while (this._disposables.length) {
      const disposable = this._disposables.pop();
      if (disposable) {
        disposable.dispose();
      }
    }
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Qwen3 Chat</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }

        body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            height: 100vh;
            display: flex;
            flex-direction: column;
        }

        .header {
            padding: 12px 16px;
            border-bottom: 1px solid var(--vscode-panel-border);
            display: flex;
            justify-content: space-between;
            align-items: center;
            background-color: var(--vscode-sideBar-background);
        }

        .header h2 {
            font-size: 14px;
            font-weight: 600;
            display: flex;
            align-items: center;
            gap: 8px;
        }

        .header-actions {
            display: flex;
            gap: 8px;
        }

        .icon-button {
            background: none;
            border: none;
            color: var(--vscode-foreground);
            cursor: pointer;
            padding: 4px 8px;
            border-radius: 4px;
            font-size: 12px;
            opacity: 0.8;
            transition: all 0.2s;
        }

        .icon-button:hover {
            background-color: var(--vscode-toolbar-hoverBackground);
            opacity: 1;
        }

        .messages-container {
            flex: 1;
            overflow-y: auto;
            padding: 16px;
            display: flex;
            flex-direction: column;
            gap: 16px;
        }

        .message {
            display: flex;
            flex-direction: column;
            gap: 8px;
            animation: fadeIn 0.3s ease-in;
        }

        @keyframes fadeIn {
            from { opacity: 0; transform: translateY(10px); }
            to { opacity: 1; transform: translateY(0); }
        }

        .message-header {
            display: flex;
            align-items: center;
            gap: 8px;
            font-weight: 600;
            font-size: 13px;
        }

        .message-avatar {
            width: 24px;
            height: 24px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 12px;
            font-weight: bold;
        }

        .user-avatar {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
        }

        .assistant-avatar {
            background-color: var(--vscode-textLink-foreground);
            color: white;
        }

        .message-content {
            padding: 12px;
            border-radius: 8px;
            line-height: 1.6;
            white-space: pre-wrap;
            word-wrap: break-word;
        }

        .user-message .message-content {
            background-color: var(--vscode-input-background);
            border: 1px solid var(--vscode-input-border);
            margin-left: 32px;
        }

        .assistant-message .message-content {
            background-color: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            margin-left: 32px;
        }

        .code-block {
            margin: 12px 0;
            border-radius: 6px;
            overflow: hidden;
            border: 1px solid var(--vscode-panel-border);
        }

        .code-header {
            background-color: var(--vscode-editorGroupHeader-tabsBackground);
            padding: 8px 12px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 12px;
            border-bottom: 1px solid var(--vscode-panel-border);
        }

        .code-language {
            color: var(--vscode-textLink-foreground);
            font-weight: 600;
        }

        .code-actions {
            display: flex;
            gap: 8px;
        }

        .code-button {
            background: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            padding: 4px 12px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 11px;
            transition: background-color 0.2s;
        }

        .code-button:hover {
            background: var(--vscode-button-hoverBackground);
        }

        .code-content {
            background-color: var(--vscode-editor-background);
            padding: 12px;
            overflow-x: auto;
            font-family: var(--vscode-editor-font-family);
            font-size: 13px;
            line-height: 1.5;
        }

        .attached-files {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin-top: 8px;
            margin-left: 32px;
        }

        .attached-file {
            background-color: var(--vscode-badge-background);
            color: var(--vscode-badge-foreground);
            padding: 4px 8px;
            border-radius: 4px;
            font-size: 11px;
            display: flex;
            align-items: center;
            gap: 4px;
        }

        .typing-indicator {
            display: none;
            padding: 12px;
            margin-left: 32px;
        }

        .typing-indicator.active {
            display: block;
        }

        .typing-dots {
            display: flex;
            gap: 4px;
        }

        .typing-dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            background-color: var(--vscode-textLink-foreground);
            animation: typing 1.4s infinite;
        }

        .typing-dot:nth-child(2) {
            animation-delay: 0.2s;
        }

        .typing-dot:nth-child(3) {
            animation-delay: 0.4s;
        }

        @keyframes typing {
            0%, 60%, 100% { opacity: 0.3; transform: translateY(0); }
            30% { opacity: 1; transform: translateY(-4px); }
        }

        .input-container {
            padding: 16px;
            border-top: 1px solid var(--vscode-panel-border);
            background-color: var(--vscode-sideBar-background);
        }

        .input-wrapper {
            display: flex;
            gap: 8px;
            align-items: flex-end;
        }

        .input-area {
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }

        #messageInput {
            width: 100%;
            min-height: 40px;
            max-height: 120px;
            padding: 10px 12px;
            border: 1px solid var(--vscode-input-border);
            background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border-radius: 6px;
            resize: vertical;
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            outline: none;
        }

        #messageInput:focus {
            border-color: var(--vscode-focusBorder);
        }

        .input-actions {
            display: flex;
            gap: 8px;
            justify-content: space-between;
            align-items: center;
        }

        .attach-button {
            background: none;
            border: 1px solid var(--vscode-button-border);
            color: var(--vscode-foreground);
            padding: 6px 12px;
            border-radius: 4px;
            cursor: pointer;
            font-size: 12px;
            display: flex;
            align-items: center;
            gap: 6px;
            transition: all 0.2s;
        }

        .attach-button:hover {
            background-color: var(--vscode-button-secondaryHoverBackground);
        }

        #sendButton {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            padding: 10px 20px;
            border-radius: 6px;
            cursor: pointer;
            font-weight: 600;
            transition: background-color 0.2s;
            min-width: 80px;
        }

        #sendButton:hover {
            background-color: var(--vscode-button-hoverBackground);
        }

        #sendButton:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }

        .empty-state {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            height: 100%;
            text-align: center;
            padding: 32px;
            color: var(--vscode-descriptionForeground);
        }

        .empty-state-icon {
            font-size: 48px;
            margin-bottom: 16px;
            opacity: 0.5;
        }

        .empty-state h3 {
            font-size: 16px;
            margin-bottom: 8px;
            color: var(--vscode-foreground);
        }

        .empty-state p {
            font-size: 13px;
            line-height: 1.6;
        }

        .suggestions {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 12px;
            margin-top: 24px;
            width: 100%;
            max-width: 600px;
        }

        .suggestion-card {
            background-color: var(--vscode-input-background);
            border: 1px solid var(--vscode-input-border);
            padding: 12px;
            border-radius: 8px;
            cursor: pointer;
            transition: all 0.2s;
            text-align: left;
        }

        .suggestion-card:hover {
            background-color: var(--vscode-list-hoverBackground);
            border-color: var(--vscode-focusBorder);
        }

        .suggestion-title {
            font-weight: 600;
            font-size: 13px;
            margin-bottom: 4px;
        }

        .suggestion-desc {
            font-size: 11px;
            color: var(--vscode-descriptionForeground);
        }

        ::-webkit-scrollbar {
            width: 10px;
        }

        ::-webkit-scrollbar-track {
            background: var(--vscode-editor-background);
        }

        ::-webkit-scrollbar-thumb {
            background: var(--vscode-scrollbarSlider-background);
            border-radius: 5px;
        }

        ::-webkit-scrollbar-thumb:hover {
            background: var(--vscode-scrollbarSlider-hoverBackground);
        }
    </style>
</head>
<body>
    <div class="header">
        <h2>
            <span>🤖</span>
            <span>Qwen3 Assistant</span>
        </h2>
        <div class="header-actions">
            <button class="icon-button" onclick="clearHistory()" title="Clear History">
                🗑️ Clear
            </button>
        </div>
    </div>

    <div class="messages-container" id="messagesContainer">
        <div class="empty-state" id="emptyState">
            <div class="empty-state-icon">💬</div>
            <h3>Start a conversation</h3>
            <p>Ask me anything about your code, get explanations, generate code, or get help with debugging.</p>
            
            <div class="suggestions">
                <div class="suggestion-card" onclick="useSuggestion('Explain the selected code')">
                    <div class="suggestion-title">📖 Explain Code</div>
                    <div class="suggestion-desc">Get detailed explanations</div>
                </div>
                <div class="suggestion-card" onclick="useSuggestion('Find bugs in my code')">
                    <div class="suggestion-title">🐛 Find Bugs</div>
                    <div class="suggestion-desc">Identify issues</div>
                </div>
                <div class="suggestion-card" onclick="useSuggestion('Optimize this function for better performance')">
                    <div class="suggestion-title">⚡ Optimize</div>
                    <div class="suggestion-desc">Improve performance</div>
                </div>
                <div class="suggestion-card" onclick="useSuggestion('Generate unit tests')">
                    <div class="suggestion-title">✅ Write Tests</div>
                    <div class="suggestion-desc">Create test cases</div>
                </div>
            </div>
        </div>
    </div>

    <div class="typing-indicator" id="typingIndicator">
        <div class="typing-dots">
            <div class="typing-dot"></div>
            <div class="typing-dot"></div>
            <div class="typing-dot"></div>
        </div>
    </div>

    <div class="input-container">
        <div class="input-wrapper">
            <div class="input-area">
                <textarea 
                    id="messageInput" 
                    placeholder="Ask Qwen3 anything... (Shift+Enter for new line)"
                    rows="1"
                ></textarea>
                <div class="input-actions">
                    <button class="attach-button" onclick="attachFile()">
                        📎 Attach File
                    </button>
                    <button id="sendButton" onclick="sendMessage()">
                        Send ↑
                    </button>
                </div>
            </div>
        </div>
    </div>

    <script>
        const vscode = acquireVsCodeApi();
        let messages = [];
        let attachedFiles = [];

        // Handle messages from extension
        window.addEventListener('message', event => {
            const message = event.data;
            switch (message.type) {
                case 'updateMessages':
                    messages = message.messages;
                    renderMessages();
                    break;
                case 'typing':
                    document.getElementById('typingIndicator').classList.toggle('active', message.isTyping);
                    if (message.isTyping) {
                        scrollToBottom();
                    }
                    break;
                case 'fileAttached':
                    attachedFiles.push({path: message.filePath, name: message.fileName});
                    updateAttachedFiles();
                    break;
            }
        });

        function renderMessages() {
            const container = document.getElementById('messagesContainer');
            const emptyState = document.getElementById('emptyState');
            
            if (messages.length === 0) {
                emptyState.style.display = 'flex';
                return;
            }
            
            emptyState.style.display = 'none';
            
            container.innerHTML = messages.map(msg => {
                const isUser = msg.role === 'user';
                const avatar = isUser ? 'U' : 'Q';
                const avatarClass = isUser ? 'user-avatar' : 'assistant-avatar';
                const messageClass = isUser ? 'user-message' : 'assistant-message';
                
                let attachedFilesHtml = '';
                if (msg.attachedFiles && msg.attachedFiles.length > 0) {
                    attachedFilesHtml = '<div class="attached-files">' +
                        msg.attachedFiles.map(file => 
                            \`<div class="attached-file">📄 \${file.split(/[\\\\/]/).pop()}</div>\`
                        ).join('') +
                        '</div>';
                }

                let codeBlocksHtml = '';
                if (msg.codeBlocks && msg.codeBlocks.length > 0) {
                    codeBlocksHtml = msg.codeBlocks.map((block, idx) => \`
                        <div class="code-block">
                            <div class="code-header">
                                <span class="code-language">\${block.language}</span>
                                <div class="code-actions">
                                    <button class="code-button" onclick='copyCode(\${JSON.stringify(block.code)})'>
                                        Copy
                                    </button>
                                    <button class="code-button" onclick='applyCode(\${JSON.stringify(block.code)}, "", "\${block.language}")'>
                                        Apply
                                    </button>
                                </div>
                            </div>
                            <pre class="code-content"><code>\${escapeHtml(block.code)}</code></pre>
                        </div>
                    \`).join('');
                }

                // Remove code blocks from content for display
                let displayContent = msg.content.replace(/\`\`\`[\s\S]*?\`\`\`/g, '');

                return \`
                    <div class="message \${messageClass}">
                        <div class="message-header">
                            <div class="message-avatar \${avatarClass}">\${avatar}</div>
                            <span>\${isUser ? 'You' : 'Qwen3'}</span>
                        </div>
                        <div class="message-content">\${escapeHtml(displayContent)}\${codeBlocksHtml}</div>
                        \${attachedFilesHtml}
                    </div>
                \`;
            }).join('');
            
            scrollToBottom();
        }

        function escapeHtml(text) {
            const div = document.createElement('div');
            div.textContent = text;
            return div.innerHTML;
        }

        function sendMessage() {
            const input = document.getElementById('messageInput');
            const message = input.value.trim();
            
            if (!message) return;
            
            vscode.postMessage({
                type: 'sendMessage',
                message: message,
                attachedFiles: attachedFiles.map(f => f.path)
            });
            
            input.value = '';
            attachedFiles = [];
            updateAttachedFiles();
            input.style.height = 'auto';
        }

        function clearHistory() {
            if (confirm('Are you sure you want to clear the chat history?')) {
                vscode.postMessage({ type: 'clearHistory' });
            }
        }

        function applyCode(code, fileName, language) {
            vscode.postMessage({
                type: 'applyCode',
                code: code,
                fileName: fileName,
                language: language
            });
        }

        function copyCode(code) {
            vscode.postMessage({
                type: 'copyCode',
                code: code
            });
        }

        function attachFile() {
            vscode.postMessage({ type: 'attachFile' });
        }

        function useSuggestion(text) {
            document.getElementById('messageInput').value = text;
            document.getElementById('messageInput').focus();
        }

        function scrollToBottom() {
            setTimeout(() => {
                const container = document.getElementById('messagesContainer');
                container.scrollTop = container.scrollHeight;
            }, 100);
        }

        function updateAttachedFiles() {
            // Could add UI for showing attached files in input area
        }

        // Handle Enter key
        document.getElementById('messageInput').addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
            }
        });

        // Auto-resize textarea
        document.getElementById('messageInput').addEventListener('input', (e) => {
            e.target.style.height = 'auto';
            e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px';
        });
    </script>
</body>
</html>`;
  }
}

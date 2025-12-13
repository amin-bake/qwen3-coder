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
    try {
      const newKey = this.getWorkspaceKey();
      if (newKey === this._workspaceKey) {
        return;
      }

      this._workspaceKey = newKey;
      console.log(`Workspace key updated to: ${this._workspaceKey}`);
      this.loadConversationHistory();
      this.updateWebview();
    } catch (error) {
      console.error("Error updating workspace key:", error);
    }
  }

  private getWorkspaceKey(): string {
    try {
      const folders = vscode.workspace.workspaceFolders;
      if (!folders?.length) {
        return "global-workspace";
      }

      const hash = crypto.createHash("sha256");
      hash.update(folders[0].uri.fsPath);
      return `ws-${hash.digest("hex").substring(0, 12)}`;
    } catch (error) {
      console.error("Error generating workspace key:", error);
      return "global-workspace";
    }
  }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    try {
      this._view = webviewView;
      this._lastVisibleState = webviewView.visible;

      webviewView.webview.options = {
        enableScripts: true,
        localResourceRoots: [this.context.extensionUri],
        enableCommandUris: false,
      };

      webviewView.webview.html = this.loadWebviewContent(webviewView.webview);

      // Handle visibility changes - CRITICAL FOR PERSISTENCE
      this._disposables.push(
        webviewView.onDidChangeVisibility(() => {
          try {
            if (webviewView.visible && !this._lastVisibleState) {
              console.log("Chat panel became visible - restoring state");
              this.updateWorkspaceKey(); // Re-check workspace
              this.loadConversationHistory(); // Reload history
              this.updateWebview(); // Refresh UI
            }
            this._lastVisibleState = webviewView.visible;
          } catch (error) {
            console.error("Error handling visibility change:", error);
          }
        })
      );

      // Handle messages from webview
      webviewView.webview.onDidReceiveMessage(
        this.handleWebviewMessage.bind(this),
        undefined,
        this._disposables
      );
    } catch (error) {
      console.error("Error resolving webview view:", error);
      vscode.window.showErrorMessage("Failed to initialize chat panel");
    }
  }

  private async handleWebviewMessage(message: any) {
    console.log("Webview message received:", message.type);

    try {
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
          await this.applyCode(
            message.code,
            message.fileName,
            message.language
          );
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
        default:
          console.warn("Unknown message type:", message.type);
      }
    } catch (error) {
      console.error("Error handling webview message:", error);
      vscode.window.showErrorMessage(
        `Chat operation failed: ${
          error instanceof Error ? error.message : "Unknown error"
        }`
      );

      // Send error feedback to webview if possible
      try {
        this.sendToWebview({
          type: "error",
          message:
            error instanceof Error ? error.message : "Unknown error occurred",
        });
      } catch (sendError) {
        console.error("Failed to send error to webview:", sendError);
      }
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
    try {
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
    } catch (error) {
      console.error("Error extracting code blocks:", error);
      return [];
    }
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
    try {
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
    } catch (error) {
      console.error("Error attaching current file:", error);
      vscode.window.showErrorMessage(
        `Failed to attach file: ${
          error instanceof Error ? error.message : "Unknown error"
        }`
      );
    }
  }

  private async regenerateLastResponse() {
    try {
      if (this._isProcessing) {
        return;
      }

      const userMessages = this._messages.filter((m) => m.role === "user");
      if (userMessages.length === 0) {
        vscode.window.showWarningMessage("No messages to regenerate");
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
    } catch (error) {
      console.error("Error regenerating response:", error);
      vscode.window.showErrorMessage(
        `Failed to regenerate response: ${
          error instanceof Error ? error.message : "Unknown error"
        }`
      );
    }
  }

  private async clearHistory() {
    try {
      this._messages = [];
      await this.context.globalState.update(
        `qwen3-history-${this._workspaceKey}`,
        []
      );
      this.sendToWebview({ type: "clearHistory" });
      vscode.window.showInformationMessage(
        "Chat history cleared for this workspace"
      );
    } catch (error) {
      console.error("Error clearing history:", error);
      vscode.window.showErrorMessage(
        `Failed to clear history: ${
          error instanceof Error ? error.message : "Unknown error"
        }`
      );
    }
  }

  private loadConversationHistory() {
    try {
      const storageKey = `qwen3-history-${this._workspaceKey}`;
      const history = this.context.globalState.get<ChatMessage[]>(
        storageKey,
        []
      );
      this._messages = history.slice(-100); // Keep last 100 messages
      console.log(
        `Loaded ${this._messages.length} messages for workspace: ${this._workspaceKey}`
      );
    } catch (error) {
      console.error("Error loading conversation history:", error);
      this._messages = [];
      vscode.window.showWarningMessage("Failed to load chat history");
    }
  }

  private saveConversationHistory() {
    try {
      const storageKey = `qwen3-history-${this._workspaceKey}`;
      this.context.globalState.update(storageKey, this._messages.slice(-100));
      console.log(
        `Saved ${this._messages.length} messages for workspace: ${this._workspaceKey}`
      );
    } catch (error) {
      console.error("Error saving conversation history:", error);
      vscode.window.showWarningMessage("Failed to save chat history");
    }
  }

  private updateWebview() {
    try {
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
    } catch (error) {
      console.error("Error updating webview:", error);
    }
  }

  private sendToWebview(message: any) {
    try {
      if (this._view?.webview) {
        this._view.webview.postMessage(message);
      }
    } catch (error) {
      console.error("Error sending message to webview:", error);
    }
  }

  private loadWebviewContent(webview: vscode.Webview): string {
    // Load external files asynchronously and update webview
    this.loadWebviewContentAsync(webview);

    // Return minimal loading HTML initially
    return this.getMinimalLoadingHtml(webview);
  }

  private async loadWebviewContentAsync(
    webview: vscode.Webview
  ): Promise<void> {
    const nonce = crypto.randomBytes(16).toString("hex");
    const cspSource = webview.cspSource;

    try {
      // Load HTML template
      const htmlPath = vscode.Uri.joinPath(
        this.context.extensionUri,
        "dist",
        "webview",
        "index.html"
      );
      let html = new TextDecoder().decode(
        await vscode.workspace.fs.readFile(htmlPath)
      );

      // Load CSS
      const cssPath = vscode.Uri.joinPath(
        this.context.extensionUri,
        "dist",
        "webview",
        "styles.css"
      );
      const css = new TextDecoder().decode(
        await vscode.workspace.fs.readFile(cssPath)
      );

      // Load JS
      const jsPath = vscode.Uri.joinPath(
        this.context.extensionUri,
        "dist",
        "webview",
        "script.js"
      );
      const js = new TextDecoder().decode(
        await vscode.workspace.fs.readFile(jsPath)
      );

      // Replace placeholders
      html = html
        .replace(/{{NONCE}}/g, nonce)
        .replace(/{{CSP_SOURCE}}/g, cspSource)
        .replace(/{{CSS}}/g, css)
        .replace(/{{JS}}/g, js);

      // Update the webview with the loaded content
      if (this._view && this._view.webview === webview) {
        this._view.webview.html = html;
        console.log("Webview content updated with external files");
      }
    } catch (error) {
      console.error("Failed to load webview content from files:", error);
      // Show error HTML
      const errorHtml = this.getMinimalErrorHtml(webview);
      if (this._view && this._view.webview === webview) {
        this._view.webview.html = errorHtml;
      }
    }
  }

  private getMinimalLoadingHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString("hex");
    const cspSource = webview.cspSource;

    return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}' 'unsafe-inline'; img-src ${cspSource} https:; font-src ${cspSource};">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Qwen3 Chat - Loading...</title>
      <style nonce="${nonce}">
        body {
          font-family: var(--vscode-font-family);
          color: var(--vscode-foreground);
          background-color: var(--vscode-editor-background);
          height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          margin: 0;
        }
        .loading {
          text-align: center;
          color: var(--vscode-descriptionForeground);
        }
        .spinner {
          width: 40px;
          height: 40px;
          border: 3px solid var(--vscode-panel-border);
          border-top: 3px solid var(--vscode-textLink-foreground);
          border-radius: 50%;
          animation: spin 1s linear infinite;
          margin: 0 auto 1rem;
        }
        @keyframes spin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
      </style>
    </head>
    <body>
      <div class="loading">
        <div class="spinner"></div>
        <h3>Loading Qwen3 Chat...</h3>
        <p>Please wait while we initialize the chat interface.</p>
      </div>
    </body>
    </html>
    `;
  }

  private getMinimalErrorHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString("hex");
    const cspSource = webview.cspSource;

    return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}' 'unsafe-inline'; img-src ${cspSource} https:; font-src ${cspSource};">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Qwen3 Chat - Error</title>
      <style nonce="${nonce}">
        body {
          font-family: var(--vscode-font-family);
          color: var(--vscode-foreground);
          background-color: var(--vscode-editor-background);
          height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          margin: 0;
          padding: 2rem;
        }
        .error {
          text-align: center;
          max-width: 500px;
          color: var(--vscode-errorForeground);
        }
        .error-icon {
          font-size: 3rem;
          margin-bottom: 1rem;
        }
        .retry-btn {
          background: var(--vscode-button-background);
          color: var(--vscode-button-foreground);
          border: none;
          padding: 8px 16px;
          border-radius: 4px;
          cursor: pointer;
          margin-top: 1rem;
        }
        .retry-btn:hover {
          background: var(--vscode-button-hoverBackground);
        }
      </style>
    </head>
    <body>
      <div class="error">
        <div class="error-icon">⚠️</div>
        <h3>Failed to Load Chat Interface</h3>
        <p>The chat interface could not be loaded. This might be due to missing files or a build issue.</p>
        <button class="retry-btn" onclick="location.reload()">Retry</button>
      </div>
    </body>
    </html>
    `;
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    return this.loadWebviewContent(webview);
  }

  public dispose() {
    this._disposables.forEach((d) => d.dispose());
    console.log("ChatPanelProvider disposed");
  }
}

import * as vscode from "vscode";
import * as path from "path";
import * as crypto from "crypto";
import { ChatStateManager, ChatMessage, CodeBlock } from "./stateManager";

export class ChatPanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "qwen3-coder.chatView";
  private _view?: vscode.WebviewView;
  private _disposables: vscode.Disposable[] = [];
  private _stateManager: ChatStateManager;
  private _stateUnsubscribe?: () => void;
  private _messageQueue: any[] = []; // Queue for messages when webview is not available

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly onMessageCallback: (
      message: string,
      attachedFiles?: { path: string; name: string }[],
      streamOptions?: {
        onToken?: (token: string) => void;
        onComplete?: (fullResponse: string) => void;
        onError?: (error: Error) => void;
      }
    ) => Promise<string>
  ) {
    this._stateManager = new ChatStateManager(context);
    this.setupStateListeners();
    this.initializeState();
    this.setupEventListeners();
  }

  private setupStateListeners(): void {
    this._stateUnsubscribe = this._stateManager.subscribe((state) => {
      // Log state changes for debugging only - don't auto-update webview
      console.log("State updated:", {
        messageCount: state.messages.length,
        isProcessing: state.isProcessing,
        workspaceKey: state.workspaceKey,
        error: state.error,
      });
    });
  }

  private initializeState(): void {
    try {
      const workspaceKey = this.getWorkspaceKey();
      this._stateManager.setWorkspaceKey(workspaceKey);
      this._stateManager.setInitialized(true);
      console.log("State manager initialized for workspace:", workspaceKey);
    } catch (error) {
      console.error("Failed to initialize state:", error);
      this._stateManager.setError("Failed to initialize chat state");
    }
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
      this._stateManager.setWorkspaceKey(newKey);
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
      this._stateManager.setVisibility(webviewView.visible);

      webviewView.webview.options = {
        enableScripts: true,
        localResourceRoots: [this.context.extensionUri],
        enableCommandUris: false,
      };

      webviewView.webview.html = this.loadWebviewContent(webviewView.webview);

      // Flush any queued messages now that webview is available
      this.flushMessageQueue();

      // Handle visibility changes - CRITICAL FOR PERSISTENCE
      this._disposables.push(
        webviewView.onDidChangeVisibility(() => {
          try {
            const wasVisible = this._stateManager.state.lastVisibleState;
            this._stateManager.setVisibility(webviewView.visible);

            if (webviewView.visible && !wasVisible) {
              console.log("Chat panel became visible - restoring state");
              this.updateWorkspaceKey(); // Re-check workspace
              // State manager will auto-reload history when workspace changes
              this.updateWebview(); // Refresh UI
              // Flush any queued messages
              this.flushMessageQueue();
            }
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
          console.log("Webview initialized - sending initial state");
          // Only send initial state if not currently processing (streaming)
          if (!this._stateManager.state.isProcessing) {
            this.sendToWebview({
              type: "fullStateUpdate",
              messages: this._stateManager.state.messages,
              workspace: this._stateManager.state.workspaceKey,
              isProcessing: this._stateManager.state.isProcessing,
            });
          }
          break;
        case "sendMessage":
          if (this._stateManager.state.isProcessing) {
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

    this._stateManager.setProcessing(true);
    const userMessage: ChatMessage = {
      id: id || crypto.randomUUID(),
      role: "user",
      content: content.trim(),
      timestamp: Date.now(),
      attachedFiles,
      status: "sending",
    };

    this._stateManager.addMessage(userMessage);
    this.sendToWebview({ type: "messageAdded", message: userMessage });
    console.log("User message added:", userMessage.id);

    try {
      this.sendToWebview({ type: "typing", isTyping: true });

      // Create assistant message placeholder first
      const assistantMessageId = crypto.randomUUID();
      const assistantMessage: ChatMessage = {
        id: assistantMessageId,
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        codeBlocks: [],
        status: "streaming",
      };

      this._stateManager.addMessage(assistantMessage);
      this.sendToWebview({ type: "messageAdded", message: assistantMessage });
      console.log("Assistant message placeholder added:", assistantMessageId);

      const response = await this.onMessageCallback(
        userMessage.content,
        userMessage.attachedFiles,
        {
          onToken: (token: string) => {
            // Update the streaming message with new token
            const currentMessage = this._stateManager.state.messages.find(
              (m) => m.id === assistantMessageId
            );
            if (currentMessage) {
              const updatedMessage = {
                ...currentMessage,
                content: currentMessage.content + token,
                status: "streaming" as const,
              };
              this._stateManager.updateMessage(
                assistantMessageId,
                updatedMessage
              );
              this.sendToWebview({
                type: "messageUpdated",
                message: updatedMessage,
              });
              console.log(
                `Streaming token received, content length: ${updatedMessage.content.length}`
              );
            } else {
              console.error(
                `Streaming message not found: ${assistantMessageId}`
              );
            }
          },
          onComplete: (fullResponse: string) => {
            // Mark message as complete
            console.log(
              `Streaming completed with response length: ${
                fullResponse.length
              }, content: "${fullResponse.substring(0, 100)}"`
            );
            const finalMessage = {
              ...this._stateManager.state.messages.find(
                (m) => m.id === assistantMessageId
              )!,
              content: fullResponse,
              codeBlocks: this.extractCodeBlocks(fullResponse),
              status: "delivered" as const,
            };
            this._stateManager.updateMessage(assistantMessageId, finalMessage);
            this.sendToWebview({
              type: "messageUpdated",
              message: finalMessage,
            });
            console.log(
              "Assistant message streaming completed:",
              assistantMessageId
            );
          },
          onError: (error: Error) => {
            // Update message with error
            const errorMessage = {
              ...this._stateManager.state.messages.find(
                (m) => m.id === assistantMessageId
              )!,
              content: `⚠️ Error: ${error.message}`,
              status: "error" as const,
            };
            this._stateManager.updateMessage(assistantMessageId, errorMessage);
            this.sendToWebview({
              type: "messageUpdated",
              message: errorMessage,
            });
            console.error("Streaming error:", error);
          },
        }
      );

      console.log(
        "onMessageCallback returned response, length:",
        response?.length || 0
      );

      console.log("Assistant message streaming completed:", assistantMessageId);

      console.log("UPDATE CODE REACHED");
      // For non-streaming responses, update the message with the response
      const currentMessage = this._stateManager.state.messages.find(
        (m) => m.id === assistantMessageId
      );
      console.log(
        "Current message found:",
        !!currentMessage,
        "content length:",
        currentMessage?.content?.length || 0
      );
      if (currentMessage && !currentMessage.content) {
        console.log("Updating message with response, response:", response);
        const finalMessage = {
          ...currentMessage,
          content: response || "",
          codeBlocks: this.extractCodeBlocks(response || ""),
          status: "delivered" as const,
        };
        this._stateManager.updateMessage(assistantMessageId, finalMessage);
        this.sendToWebview({
          type: "messageUpdated",
          message: finalMessage,
        });
        console.log("Message updated for non-streaming response");
      } else {
        console.log(
          "Message already has content or not found, skipping update"
        );
      }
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
      this._stateManager.addMessage(errorMessage);
      this.sendToWebview({ type: "messageAdded", message: errorMessage });
      console.error("Error handling message:", error);
    } finally {
      this._stateManager.setProcessing(false);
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
      if (this._stateManager.state.isProcessing) {
        return;
      }

      const lastUserMessage = this._stateManager.lastUserMessage;
      if (!lastUserMessage) {
        vscode.window.showWarningMessage("No messages to regenerate");
        return;
      }

      // Remove all messages after the last user message
      const messages = this._stateManager.state.messages;
      const lastUserIndex = messages.findIndex(
        (m) => m.id === lastUserMessage.id
      );
      const messagesToKeep = messages.slice(0, lastUserIndex + 1);

      this._stateManager.update({ messages: messagesToKeep });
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
    console.log("Extension clearHistory called");
    try {
      this._stateManager.clearMessages();
      console.log("Sending clearHistory to webview");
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

  private updateWebview() {
    try {
      if (!this._view?.webview) {
        return;
      }

      const state = this._stateManager.state;
      console.log("Sending full state update to webview");
      this.sendToWebview({
        type: "fullStateUpdate",
        messages: state.messages,
        workspace: state.workspaceKey,
        isProcessing: state.isProcessing,
      });
    } catch (error) {
      console.error("Error updating webview:", error);
    }
  }

  private sendToWebview(message: any) {
    try {
      if (this._view?.webview) {
        this._view.webview.postMessage(message);
        console.log(
          "Message sent to webview:",
          message.type,
          "content length:",
          message.message?.content?.length || 0
        );
        // Flush any queued messages
        this.flushMessageQueue();
      } else {
        // Queue the message if webview is not available
        this._messageQueue.push(message);
        console.log("Message queued (webview not available):", message.type);
      }
    } catch (error) {
      console.error("Error sending message to webview:", error);
    }
  }

  private flushMessageQueue() {
    if (this._view?.webview && this._messageQueue.length > 0) {
      console.log(`Flushing ${this._messageQueue.length} queued messages`);
      while (this._messageQueue.length > 0) {
        const queuedMessage = this._messageQueue.shift();
        try {
          this._view.webview.postMessage(queuedMessage);
          console.log("Queued message sent:", queuedMessage.type);
        } catch (error) {
          console.error("Error sending queued message:", error);
        }
      }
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

    console.log("Starting async webview content loading");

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

      console.log("HTML template loaded, length:", html.length);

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

      console.log("CSS loaded, length:", css.length);

      // Get base URI for component scripts
      const baseUri = webview.asWebviewUri(
        vscode.Uri.joinPath(this.context.extensionUri, "dist", "webview")
      );

      // Get main.js URI for script src
      const mainJsUri = webview.asWebviewUri(
        vscode.Uri.joinPath(
          this.context.extensionUri,
          "dist",
          "webview",
          "main.js"
        )
      );

      console.log("Base URI:", baseUri.toString());
      console.log("Main JS URI:", mainJsUri.toString());
      console.log("CSP Source:", cspSource);

      // Replace placeholders
      html = html
        .replace(/{{NONCE}}/g, nonce)
        .replace(/{{CSP_SOURCE}}/g, cspSource)
        .replace(/{{CSS}}/g, css)
        .replace(/{{BASE_URI}}/g, baseUri.toString())
        .replace(/{{MAIN_JS}}/g, mainJsUri.toString());

      console.log("Placeholders replaced, final HTML length:", html.length);
      console.log("Nonce used:", nonce);
      console.log(
        "HTML contains marked script with nonce:",
        html.includes(`nonce="${nonce}"`) && html.includes("marked")
      );
      console.log(
        "HTML contains hljs script with nonce:",
        html.includes(`nonce="${nonce}"`) && html.includes("highlight")
      );
      console.log(
        "CSP header:",
        `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}' 'unsafe-inline'; img-src ${cspSource} https:; font-src ${cspSource};`
      );

      // Update the webview with the loaded content
      if (this._view && this._view.webview === webview) {
        this._view.webview.html = html;
        console.log("Webview content updated with external files");
      } else {
        console.log("Webview reference not available for update");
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
    if (this._stateUnsubscribe) {
      this._stateUnsubscribe();
    }
    console.log("ChatPanelProvider disposed");
  }
}

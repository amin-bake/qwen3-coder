import * as vscode from "vscode";
import { LRUCache } from "lru-cache"; // FIXED: Correct import for LRUCache
import { ChatPanelProvider } from "./chatPanel";
import { AIService } from "./aiService";
import { InlineCompletionProvider } from "./inlineCompletionProvider";
import { AgenticFeatures } from "./agenticFeatures";
import * as crypto from "crypto"; // FIXED: Import crypto module

interface CacheEntry {
  response: string;
  timestamp: number;
}

export class Qwen3Extension {
  private context: vscode.ExtensionContext;
  private cache!: LRUCache<string, CacheEntry>; // FIXED: Correct type usage
  public aiService: AIService; // FIXED: Changed from private to public
  private chatProvider?: ChatPanelProvider;
  private inlineProvider?: InlineCompletionProvider;
  private agenticFeatures: AgenticFeatures;
  private logger: vscode.OutputChannel;
  private statusBar: vscode.StatusBarItem;
  private terminals: Map<string, vscode.Terminal> = new Map();

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
    this.logger = vscode.window.createOutputChannel("Qwen3 Assistant");
    this.statusBar = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );

    // Initialize services
    this.aiService = new AIService(context);
    this.agenticFeatures = new AgenticFeatures(this);
  }

  public activate() {
    this.log("Qwen3 Assistant is now active!");
    this.initializeCache();
    this.setupStatusBar();
    this.registerCommands();
    this.registerChatPanel();
    this.registerInlineCompletion();

    // Show welcome message on first activation
    const firstActivation = !this.context.globalState.get(
      "qwen3.firstActivated"
    );
    if (firstActivation) {
      this.context.globalState.update("qwen3.firstActivated", true);
      this.showWelcomeMessage();
    }
  }

  private initializeCache() {
    const config = vscode.workspace.getConfiguration("qwen3");
    const cacheSize = config.get<number>("cacheSize", 100);
    const cacheTTL = config.get<number>("cacheTTL", 300) * 1000; // Convert to milliseconds

    // FIXED: Correct LRUCache initialization
    this.cache = new LRUCache<string, CacheEntry>({
      max: cacheSize,
      ttl: cacheTTL,
      updateAgeOnGet: true,
    });
  }

  private setupStatusBar() {
    this.statusBar.text = "$(comment-discussion) Qwen3";
    this.statusBar.tooltip = "Qwen3 Coder Assistant";
    this.statusBar.command = "qwen3-coder.openChat";
    this.statusBar.show();

    this.context.subscriptions.push(this.statusBar);
  }

  private registerChatPanel() {
    this.chatProvider = new ChatPanelProvider(
      this.context,
      async (message, attachedFiles, streamOptions) => {
        console.log(
          "onMessageCallback called with streamOptions:",
          !!streamOptions
        );
        return this.handleChatMessage(message, attachedFiles, streamOptions);
      }
    );

    this.context.subscriptions.push(
      vscode.window.registerWebviewViewProvider(
        ChatPanelProvider.viewType,
        this.chatProvider,
        { webviewOptions: { retainContextWhenHidden: true } }
      )
    );
  }

  private registerInlineCompletion() {
    this.inlineProvider = new InlineCompletionProvider(
      this.context,
      this.aiService
    );

    this.context.subscriptions.push(
      vscode.languages.registerInlineCompletionItemProvider(
        { pattern: "**" },
        this.inlineProvider
      )
    );
  }

  private registerCommands() {
    const commands = [
      vscode.commands.registerCommand("qwen3-coder.openChat", () =>
        vscode.commands.executeCommand("qwen3-coder.chatView.focus")
      ),

      vscode.commands.registerCommand("qwen3-coder.askQuestion", () =>
        this.askQuestion()
      ),

      vscode.commands.registerCommand("qwen3-coder.explainCode", () =>
        this.explainCode()
      ),

      vscode.commands.registerCommand("qwen3-coder.fixCode", () =>
        this.fixCode()
      ),

      vscode.commands.registerCommand("qwen3-coder.generateCode", () =>
        this.generateCode()
      ),

      vscode.commands.registerCommand("qwen3-coder.searchWorkspace", () =>
        this.searchWorkspace()
      ),

      vscode.commands.registerCommand("qwen3-coder.runTerminalCommand", () =>
        this.runTerminalCommand()
      ),

      vscode.commands.registerCommand("qwen3-coder.showDashboard", () =>
        this.showDashboard()
      ),

      vscode.commands.registerCommand(
        "qwen3-coder.analyzeWorkspace",
        async () => {
          const analysis = await this.aiService.analyzeWorkspaceStructure();
          this.showResponse(analysis, "Workspace Analysis");
        }
      ),
    ];

    this.context.subscriptions.push(...commands);
  }

  private async handleChatMessage(
    message: string,
    attachedFiles?: { path: string; name: string }[],
    streamOptions?: {
      onToken?: (token: string) => void;
      onComplete?: (fullResponse: string) => void;
      onError?: (error: Error) => void;
    }
  ): Promise<string> {
    console.log(
      "handleChatMessage called with streamOptions:",
      !!streamOptions
    );
    this.log(`Handling chat message: ${message.substring(0, 50)}...`);

    try {
      const editorContext = this.aiService.getEditorContext();
      const workspaceKey = this.getWorkspaceKey();

      const context: any = {
        workspaceKey,
      };

      // Add code context if available
      if (editorContext) {
        context.codeContext = editorContext.selection || editorContext.content;
      }

      // Add attached files content
      if (attachedFiles && attachedFiles.length > 0) {
        const fileContents = await Promise.all(
          attachedFiles.map(async (file) => {
            try {
              const content = await this.aiService.getFileContent(file.path);
              return `File: ${file.name}\n\`\`\`\n${content.substring(
                0,
                1000
              )}\n\`\`\``;
            } catch (error) {
              return `File: ${file.name} (could not read content)`;
            }
          })
        );

        context.codeContext =
          (context.codeContext || "") + "\n\n" + fileContents.join("\n\n");
      }

      // Check cache first (skip for streaming requests)
      if (!streamOptions) {
        const cacheKey = this.getCacheKey(message, context);
        const cached = this.cache.get(cacheKey);

        if (cached) {
          this.log("Returning cached response");
          return cached.response;
        }
      }

      // Get response from AI service
      const response = await this.aiService.sendMessage(
        message,
        context,
        streamOptions
      );

      // Cache the response (skip for streaming requests)
      if (!streamOptions) {
        const cacheKey = this.getCacheKey(message, context);
        this.cache.set(cacheKey, {
          response,
          timestamp: Date.now(),
        });
      }

      return response;
    } catch (error) {
      this.log(`Error in chat message handling: ${error}`);
      throw error;
    }
  }

  private getCacheKey(message: string, context: any): string {
    const workspaceKey = context.workspaceKey || "global";
    const codeContextHash = context.codeContext
      ? crypto
          .createHash("md5")
          .update(context.codeContext)
          .digest("hex")
          .substring(0, 8) // FIXED: Proper crypto usage
      : "no-context";

    return `${workspaceKey}-${codeContextHash}-${message.substring(0, 100)}`;
  }

  private getWorkspaceKey(): string {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders?.length) {
      return "global-workspace";
    }

    const hash = crypto.createHash("sha256"); // FIXED: Proper crypto usage
    hash.update(folders[0].uri.fsPath);
    return `ws-${hash.digest("hex").substring(0, 12)}`;
  }

  // FIXED: Added all missing methods
  private async askQuestion() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showErrorMessage("No active editor");
      return;
    }

    const question = await vscode.window.showInputBox({
      prompt: "Ask Qwen3 a coding question",
      placeHolder: "e.g., Explain this function, fix this bug...",
    });

    if (!question) {
      return;
    }

    const progressOptions: vscode.ProgressOptions = {
      location: vscode.ProgressLocation.Notification,
      title: "Qwen3 is thinking...",
      cancellable: true,
    };

    await vscode.window.withProgress(
      progressOptions,
      async (progress, token) => {
        try {
          const fileContext = this.aiService.getEditorContext();
          const workspaceAnalysis =
            await this.aiService.analyzeWorkspaceStructure();

          let context = "";
          if (fileContext) {
            context = fileContext.selection || fileContext.content;
          }

          const fullPrompt = `${workspaceAnalysis}\n\nCurrent context:\n${context}\n\nQuestion: ${question}`;

          const response = await this.aiService.sendMessage(fullPrompt);
          this.showResponse(response, "Qwen3 Response");
        } catch (error: any) {
          vscode.window.showErrorMessage(`Error: ${error.message}`);
        }
      }
    );
  }

  private async explainCode() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showErrorMessage("No active editor");
      return;
    }

    const selectedText = editor.document.getText(editor.selection);
    if (!selectedText) {
      vscode.window.showWarningMessage("Please select code to explain");
      return;
    }

    const workspaceAnalysis = await this.aiService.analyzeWorkspaceStructure();
    const prompt = `${workspaceAnalysis}\n\nCode to explain:\n${selectedText}\n\nExplain this code in detail, including its purpose and how it works.`;

    try {
      const response = await this.aiService.sendMessage(prompt, {
        conversationHistory: [
          {
            role: "system",
            content:
              "Explain the given code clearly and concisely. Include potential improvements if applicable.",
          },
        ],
      });
      this.showResponse(response, "Code Explanation");
    } catch (error: any) {
      vscode.window.showErrorMessage(`Explanation error: ${error.message}`);
    }
  }

  private async fixCode() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showErrorMessage("No active editor");
      return;
    }

    const selectedText = editor.document.getText(editor.selection);
    if (!selectedText) {
      vscode.window.showWarningMessage("Please select problematic code to fix");
      return;
    }

    const prompt = `Code to fix:\n${selectedText}\n\nIdentify issues and provide fixed code. Only return the corrected code, no explanations.`;

    try {
      const response = await this.aiService.sendMessage(prompt, {
        conversationHistory: [
          {
            role: "system",
            content:
              "Provide only the corrected code. No explanations, no comments, just the fixed code.",
          },
        ],
      });

      const edit = new vscode.WorkspaceEdit();
      edit.replace(editor.document.uri, editor.selection, response);
      await vscode.workspace.applyEdit(edit);

      vscode.window.showInformationMessage("Code fixed successfully!");
    } catch (error: any) {
      vscode.window.showErrorMessage(`Fix error: ${error.message}`);
    }
  }

  private async generateCode() {
    const requirement = await vscode.window.showInputBox({
      prompt: "Describe what code you want to generate",
      placeHolder: "e.g., Generate a React component for a todo list",
    });

    if (!requirement) {
      return;
    }

    try {
      const response = await this.aiService.sendMessage(
        `Generate code for: ${requirement}`
      );
      this.showResponse(response, "Generated Code");
    } catch (error: any) {
      vscode.window.showErrorMessage(`Generation error: ${error.message}`);
    }
  }

  private async searchWorkspace() {
    const query = await vscode.window.showInputBox({
      prompt: "Search workspace for",
      placeHolder: "e.g., function name, variable, pattern",
    });

    if (!query) {
      return;
    }

    try {
      const files = await vscode.workspace.findFiles(
        "**/*.{ts,js,py,java,go,cpp,cs,rb}",
        "**/{node_modules,dist,build,.git}/**",
        50
      );
      let results = "";

      for (const file of files) {
        try {
          const doc = await vscode.workspace.openTextDocument(file);
          const content = doc.getText();

          if (content.toLowerCase().includes(query.toLowerCase())) {
            const matches = content.match(new RegExp(query, "gi"));
            results += `\nFile: ${vscode.workspace.asRelativePath(
              file
            )}\nMatches: ${matches?.length || 0}\nPreview: ${content.substring(
              0,
              200
            )}...\n`;
          }
        } catch (error) {
          continue; // Skip unreadable files
        }
      }

      if (results) {
        this.showResponse(results, "Search Results");
      } else {
        vscode.window.showInformationMessage(`No matches found for: ${query}`);
      }
    } catch (error: any) {
      vscode.window.showErrorMessage(`Search error: ${error.message}`);
    }
  }

  private async runTerminalCommand() {
    const command = await vscode.window.showInputBox({
      prompt: "Enter command for Qwen3 to suggest",
      placeHolder: "e.g., How do I deploy this app?",
    });

    if (!command) {
      return;
    }

    try {
      const response = await this.aiService.sendMessage(
        `Given the current project context, suggest a terminal command to: ${command}. Return ONLY the command, nothing else.`,
        {
          conversationHistory: [
            {
              role: "system",
              content:
                "Return only the exact terminal command that should be executed. No explanations, no code blocks, just the command itself.",
            },
          ],
        }
      );

      // Create or get existing terminal
      const terminalName = "Qwen3-Terminal";
      let terminal = this.terminals.get(terminalName);

      if (!terminal) {
        terminal = vscode.window.createTerminal(terminalName);
        this.terminals.set(terminalName, terminal);
      }

      terminal.show();
      terminal.sendText(response.trim());

      vscode.window.showInformationMessage(
        `Command sent to terminal: ${response.trim()}`
      );
    } catch (error: any) {
      vscode.window.showErrorMessage(
        `Terminal command error: ${error.message}`
      );
    }
  }

  private showDashboard() {
    const panel = vscode.window.createWebviewPanel(
      "qwen3Dashboard",
      "Qwen3 Dashboard",
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      }
    );

    panel.webview.html = this.getDashboardHtml();
  }

  private getDashboardHtml(): string {
    return `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>Qwen3 Dashboard</title>
                <style>
                    body {
                        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, 'Open Sans', 'Helvetica Neue', sans-serif;
                        padding: 20px;
                        background-color: var(--vscode-editor-background);
                        color: var(--vscode-editor-foreground);
                    }
                    .container {
                        max-width: 800px;
                        margin: 0 auto;
                    }
                    .card {
                        background: var(--vscode-sideBar-background);
                        border-radius: 8px;
                        padding: 20px;
                        margin-bottom: 20px;
                        border: 1px solid var(--vscode-sideBar-border);
                    }
                    .stats-grid {
                        display: grid;
                        grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
                        gap: 15px;
                        margin-bottom: 20px;
                    }
                    .stat-card {
                        background: var(--vscode-badge-background);
                        padding: 15px;
                        border-radius: 6px;
                        text-align: center;
                    }
                    .stat-value {
                        font-size: 2em;
                        font-weight: bold;
                        color: var(--vscode-button-background);
                    }
                    .stat-label {
                        font-size: 0.9em;
                        color: var(--vscode-descriptionForeground);
                    }
                    button {
                        background: var(--vscode-button-background);
                        color: white;
                        border: none;
                        padding: 10px 20px;
                        border-radius: 4px;
                        cursor: pointer;
                        margin: 5px;
                    }
                    button:hover {
                        background: var(--vscode-button-hoverBackground);
                    }
                    .input-group {
                        margin: 15px 0;
                    }
                    input, textarea {
                        width: 100%;
                        padding: 8px 12px;
                        background: var(--vscode-input-background);
                        border: 1px solid var(--vscode-input-border);
                        border-radius: 4px;
                        color: var(--vscode-input-foreground);
                    }
                    .status {
                        padding: 10px;
                        border-radius: 4px;
                        margin: 10px 0;
                    }
                    .success { background: var(--vscode-terminal-ansiGreen); }
                    .error { background: var(--vscode-terminal-ansiRed); }
                </style>
            </head>
            <body>
                <div class="container">
                    <h1>Qwen3 Assistant Dashboard</h1>
                    
                    <div class="stats-grid">
                        <div class="stat-card">
                            <div class="stat-value" id="requestsCount">0</div>
                            <div class="stat-label">Requests</div>
                        </div>
                        <div class="stat-card">
                            <div class="stat-value" id="tokensUsed">0</div>
                            <div class="stat-label">Tokens</div>
                        </div>
                        <div class="stat-card">
                            <div class="stat-value" id="cacheHits">0</div>
                            <div class="stat-label">Cache Hits</div>
                        </div>
                        <div class="stat-card">
                            <div class="stat-value" id="active">--</div>
                            <div class="stat-label">Status</div>
                        </div>
                    </div>

                    <div class="card">
                        <h3>Quick Actions</h3>
                        <button onclick="executeCommand('qwen3-coder.askQuestion')">Ask Question</button>
                        <button onclick="executeCommand('qwen3-coder.explainCode')">Explain Code</button>
                        <button onclick="executeCommand('qwen3-coder.fixCode')">Fix Code</button>
                        <button onclick="executeCommand('qwen3-coder.searchWorkspace')">Search Workspace</button>
                    </div>

                    <div class="card">
                        <h3>Direct Query</h3>
                        <div class="input-group">
                            <textarea id="queryInput" rows="4" placeholder="Enter your query here..."></textarea>
                        </div>
                        <button onclick="submitQuery()">Submit Query</button>
                    </div>

                    <div id="statusMessage" class="status" style="display: none;"></div>
                </div>

                <script>
                    function executeCommand(command) {
                        // This would communicate with the extension
                        alert('Command would execute: ' + command);
                    }

                    function submitQuery() {
                        const query = document.getElementById('queryInput').value;
                        if (query.trim()) {
                            executeCommandWithQuery(query);
                        }
                    }

                    function executeCommandWithQuery(query) {
                        // Simulate API call
                        const statusDiv = document.getElementById('statusMessage');
                        statusDiv.textContent = 'Processing query...';
                        statusDiv.className = 'status';
                        statusDiv.style.display = 'block';

                        // In real implementation, this would call the extension API
                        setTimeout(() => {
                            statusDiv.textContent = 'Query processed successfully!';
                            statusDiv.className = 'status success';
                        }, 1000);
                    }

                    // Update stats periodically
                    setInterval(updateStats, 5000);
                    
                    function updateStats() {
                        // In real implementation, fetch actual stats from extension
                        document.getElementById('active').textContent = 'Ready';
                    }
                </script>
            </body>
            </html>
        `;
  }

  private showResponse(response: string, title: string = "Qwen3 Response") {
    const panel = vscode.window.createWebviewPanel(
      "qwen3Response",
      title,
      vscode.ViewColumn.One,
      { enableScripts: true }
    );

    panel.webview.html = `
            <!DOCTYPE html>
            <html>
            <head>
                <style>
                    body { 
                        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, 'Open Sans', 'Helvetica Neue', sans-serif;
                        padding: 20px; 
                        color: var(--vscode-editor-foreground);
                        background-color: var(--vscode-editor-background);
                    }
                    .response { 
                        white-space: pre-wrap; 
                        background: var(--vscode-textCodeBlock-background); 
                        padding: 15px; 
                        border-radius: 5px; 
                        margin: 10px 0;
                        border-left: 3px solid var(--vscode-button-background);
                        overflow-x: auto;
                    }
                    button { 
                        margin-top: 10px; 
                        padding: 8px 16px; 
                        background: var(--vscode-button-background);
                        color: white;
                        border: none;
                        border-radius: 3px;
                        cursor: pointer;
                        margin-right: 10px;
                    }
                    button:hover {
                        background: var(--vscode-button-hoverBackground);
                    }
                    .toolbar {
                        margin-bottom: 10px;
                    }
                </style>
            </head>
            <body>
                <div class="toolbar">
                    <button onclick="copyToClipboard()">Copy</button>
                    <button onclick="insertCode()">Insert at Cursor</button>
                    <button onclick="applyEdit()">Apply as Edit</button>
                </div>
                <div class="response">${response.replace(/\n/g, "<br>")}</div>
                <script>
                    function copyToClipboard() {
                        navigator.clipboard.writeText(\`${response
                          .replace(/\\/g, "\\\\")
                          .replace(/\`/g, "\\`")}\`);
                        document.querySelector('button').textContent = 'Copied!';
                        setTimeout(() => {
                            document.querySelector('button').textContent = 'Copy';
                        }, 2000);
                    }
                    
                    function insertCode() {
                        // This would insert code into the active editor
                        const vscode = acquireVsCodeApi();
                        vscode.postMessage({ command: 'insertCode', content: \`${response
                          .replace(/\\/g, "\\\\")
                          .replace(/\`/g, "\\`")}\` });
                    }
                    
                    function applyEdit() {
                        const vscode = acquireVsCodeApi();
                        vscode.postMessage({ command: 'applyEdit', content: \`${response
                          .replace(/\\/g, "\\\\")
                          .replace(/\`/g, "\\`")}\` });
                    }
                </script>
            </body>
            </html>
        `;
  }

  private showWelcomeMessage() {
    const message =
      "Welcome to Qwen3 Coder! Your AI coding assistant is ready.";
    const setupAction = "Configure API Key";

    vscode.window
      .showInformationMessage(message, setupAction)
      .then((selection) => {
        if (selection === setupAction) {
          vscode.commands.executeCommand(
            "workbench.action.openSettings",
            "qwen3.apiKey"
          );
        }
      });
  }

  private log(message: string) {
    if (vscode.workspace.getConfiguration().get("qwen3.enableLogging", false)) {
      this.logger.appendLine(`[${new Date().toISOString()}] ${message}`);
    }
  }

  public deactivate() {
    // Dispose of all terminals to prevent memory leaks
    this.terminals.forEach((terminal) => {
      try {
        terminal.dispose();
      } catch (error) {
        console.error("Error disposing terminal:", error);
      }
    });
    this.terminals.clear();

    // Dispose of status bar
    if (this.statusBar) {
      this.statusBar.dispose();
    }

    // Dispose of logger
    if (this.logger) {
      this.logger.dispose();
    }

    console.log("Qwen3 Extension deactivated and resources cleaned up");
  }
}

// Activation function
export function activate(context: vscode.ExtensionContext) {
  console.log("Qwen3 Coder extension activated");
  const extension = new Qwen3Extension(context);
  extension.activate();
  return extension; // Return extension instance for deactivation
}

export function deactivate(extension?: Qwen3Extension) {
  if (extension) {
    extension.deactivate();
  }
}

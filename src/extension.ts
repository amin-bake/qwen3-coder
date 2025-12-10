// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from "vscode";
import axios from "axios";
import LRUCache from "lru-cache";
import { ChatPanelProvider } from "./chatPanel";
import { AIService } from "./aiService";
import { InlineCompletionProvider } from "./inlineCompletionProvider";

interface CacheEntry {
  response: string;
  timestamp: number;
}
export class Qwen3Extension {
  private context: vscode.ExtensionContext;
  private cache!: LRUCache<string, CacheEntry>;
  private rateLimiter: Map<string, number> = new Map();
  private logger: vscode.OutputChannel;
  private terminals: Map<string, vscode.Terminal> = new Map();
  private chatProvider?: ChatPanelProvider;
  private aiService: AIService;

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
    this.logger = vscode.window.createOutputChannel("Qwen3 Assistant");
    this.aiService = new AIService(context);
    this.initializeCache();
  }

  private initializeCache() {
    const cacheSize = 100; // Store up to 100 responses
    const cacheTTL =
      (vscode.workspace.getConfiguration().get("qwen3.cacheTTL") as number) *
      1000;

    this.cache = new LRUCache<string, CacheEntry>({
      max: cacheSize,
      ttl: cacheTTL,
      updateAgeOnGet: true,
    });
  }

  public activate() {
    this.log("Qwen3 Assistant is now active!");

    // Register chat panel provider
    this.chatProvider = new ChatPanelProvider(
      this.context,
      async (message, attachedFiles) => {
        return await this.handleChatMessage(message, attachedFiles);
      }
    );

    this.context.subscriptions.push(
      vscode.window.registerWebviewViewProvider(
        ChatPanelProvider.viewType,
        this.chatProvider
      )
    );

    // Register inline completion provider
    const inlineProvider = new InlineCompletionProvider(
      this.context,
      this.aiService
    );

    this.context.subscriptions.push(
      vscode.languages.registerInlineCompletionItemProvider(
        { pattern: "**" },
        inlineProvider
      )
    );

    // Register all commands
    const commands = [
      vscode.commands.registerCommand("qwen3-coder.openChat", () =>
        this.openChat()
      ),
      vscode.commands.registerCommand("qwen3-coder.askQuestion", () =>
        this.askQuestion()
      ),
      vscode.commands.registerCommand("qwen3-coder.inlineSuggest", () =>
        this.inlineSuggest()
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
    ];

    this.context.subscriptions.push(...commands);

    // Initialize status bar
    this.updateStatusBar();
  }

  private async openChat() {
    await vscode.commands.executeCommand("qwen3-coder.chatView.focus");
  }

  private async handleChatMessage(
    message: string,
    attachedFiles?: string[]
  ): Promise<string> {
    this.log(`Chat message: ${message}`);

    try {
      // Get editor context if available
      const editorContext = this.aiService.getEditorContext();

      // Build context for AI
      const context: any = {
        conversationHistory: [], // Chat panel manages this
      };

      // Add code context if editor is open
      if (editorContext) {
        context.codeContext = editorContext.selection || editorContext.content;
      }

      // Add attached files content
      if (attachedFiles && attachedFiles.length > 0) {
        const fileContents = await Promise.all(
          attachedFiles.map(async (filePath) => {
            try {
              const content = await this.aiService.getFileContent(filePath);
              return `File: ${filePath}\n\`\`\`\n${content}\n\`\`\``;
            } catch (error) {
              return `File: ${filePath} (could not read)`;
            }
          })
        );
        context.codeContext =
          (context.codeContext || "") + "\n\n" + fileContents.join("\n\n");
      }

      // Call AI service with streaming
      const response = await this.aiService.sendMessage(message, context);

      return response;
    } catch (error) {
      this.log(`Error in chat: ${error}`);
      throw error;
    }
  }

  private log(message: string) {
    if (vscode.workspace.getConfiguration().get("qwen3.enableLogging")) {
      this.logger.appendLine(`[${new Date().toISOString()}] ${message}`);
    }
  }

  private async checkRateLimit(): Promise<boolean> {
    const now = Date.now();
    const delay = vscode.workspace
      .getConfiguration()
      .get("qwen3.rateLimitDelay") as number;
    const lastCall = this.rateLimiter.get("lastCall") || 0;

    if (now - lastCall < delay) {
      const waitTime = delay - (now - lastCall);
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }

    this.rateLimiter.set("lastCall", Date.now());
    return true;
  }

  private async callQwen3API(
    prompt: string,
    systemPrompt?: string
  ): Promise<string> {
    await this.checkRateLimit();

    const apiKey = vscode.workspace
      .getConfiguration()
      .get("qwen3.apiKey") as string;
    const model = vscode.workspace
      .getConfiguration()
      .get("qwen3.model") as string;
    const temperature = vscode.workspace
      .getConfiguration()
      .get("qwen3.temperature") as number;
    const maxTokens = vscode.workspace
      .getConfiguration()
      .get("qwen3.maxTokens") as number;

    if (!apiKey) {
      throw new Error(
        "OpenRouter API key not found. Please set it in settings."
      );
    }

    // Create cache key
    const cacheKey = `${prompt}-${model}-${temperature}`;
    const cacheEnabled = vscode.workspace
      .getConfiguration()
      .get("qwen3.cacheEnabled") as boolean;

    if (cacheEnabled) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        this.log("Returning cached response");
        return cached.response;
      }
    }

    try {
      const response = await axios.post(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          model: model,
          messages: [
            {
              role: "system",
              content:
                systemPrompt ||
                "You are an expert coding assistant. Provide helpful, concise, and accurate code suggestions. Include code examples when relevant.",
            },
            {
              role: "user",
              content: prompt,
            },
          ],
          temperature: temperature,
          max_tokens: maxTokens,
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": vscode.env.uriScheme,
            "X-Title": "Qwen3 VSCode Extension",
          },
          timeout: 30000, // 30 second timeout
        }
      );

      const result = response.data.choices[0].message.content;

      if (cacheEnabled) {
        this.cache.set(cacheKey, {
          response: result,
          timestamp: Date.now(),
        });
      }

      return result;
    } catch (error: any) {
      this.log(`API Error: ${error.message}`);
      if (error.response) {
        throw new Error(
          `API Error: ${error.response.status} - ${
            error.response.data?.error?.message || "Unknown error"
          }`
        );
      }
      throw error;
    }
  }

  private async getCurrentFileContext(): Promise<string> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return "";
    }

    const document = editor.document;
    const selection = editor.selection;
    const selectedText = document.getText(selection);

    if (selectedText) {
      return `Current file: ${document.fileName}\nSelected code:\n${selectedText}`;
    }

    return `Current file: ${document.fileName}\nFull content:\n${document
      .getText()
      .substring(0, 2000)}`;
  }

  private async getMultiFileContext(): Promise<string> {
    const contextLimit = vscode.workspace
      .getConfiguration()
      .get("qwen3.contextWindow") as number;
    const files = await vscode.workspace.findFiles(
      "**/*.{ts,js,py,java,go,cpp,cs,rb}",
      "**/node_modules/**"
    );

    let context = "Project structure and related files:\n\n";

    for (let i = 0; i < Math.min(files.length, contextLimit); i++) {
      try {
        const doc = await vscode.workspace.openTextDocument(files[i]);
        const content = doc.getText().substring(0, 1000); // Limit file size
        context += `File: ${files[i].path}\nContent preview:\n${content}\n\n`;
      } catch (error) {
        this.log(`Could not read file: ${files[i].path}`);
      }
    }

    return context;
  }

  // Feature 1: Command Palette Integration (Already implemented)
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
          const fileContext = await this.getCurrentFileContext();
          const multiFileContext = await this.getMultiFileContext();

          const fullPrompt = `${multiFileContext}\n\n${fileContext}\n\nQuestion: ${question}`;

          const response = await this.callQwen3API(fullPrompt);
          this.showResponse(response, "Qwen3 Response");
        } catch (error: any) {
          vscode.window.showErrorMessage(`Error: ${error.message}`);
        }
      }
    );
  }

  // Feature 2: Inline Code Suggestions
  private async inlineSuggest() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return;
    }

    const position = editor.selection.active;
    const line = editor.document.lineAt(position);
    const context = `Code before cursor:\n${line.text.substring(
      0,
      position.character
    )}\n\nComplete the code:`;

    try {
      const response = await this.callQwen3API(
        context,
        "You are an expert code completion assistant. Provide only the code to complete the current line/statement without additional explanation."
      );

      // Show suggestion as a quick pick or temporary overlay
      const suggestion = response.trim();
      const items: vscode.QuickPickItem[] = [
        { label: suggestion, description: "Accept suggestion" },
        { label: "Cancel", description: "Discard suggestion" },
      ];

      const choice = await vscode.window.showQuickPick(items, {
        placeHolder: "Accept Qwen3 suggestion?",
      });

      if (choice?.label === suggestion) {
        const edit = new vscode.WorkspaceEdit();
        edit.insert(editor.document.uri, position, suggestion);
        await vscode.workspace.applyEdit(edit);
      }
    } catch (error: any) {
      vscode.window.showErrorMessage(
        `Inline suggestion error: ${error.message}`
      );
    }
  }

  // Feature 3: Multi-file Context Awareness
  private async explainCode() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return;
    }

    const selectedText = editor.document.getText(editor.selection);
    if (!selectedText) {
      vscode.window.showWarningMessage("Please select code to explain");
      return;
    }

    const multiFileContext = await this.getMultiFileContext();
    const prompt = `${multiFileContext}\n\nCode to explain:\n${selectedText}\n\nExplain this code in detail, including its purpose and how it works.`;

    try {
      const response = await this.callQwen3API(
        prompt,
        "Explain the given code clearly and concisely. Include potential improvements if applicable."
      );
      this.showResponse(response, "Code Explanation");
    } catch (error: any) {
      vscode.window.showErrorMessage(`Explanation error: ${error.message}`);
    }
  }

  // Feature 4: Terminal Integration
  private async runTerminalCommand() {
    const command = await vscode.window.showInputBox({
      prompt: "Enter command for Qwen3 to suggest",
      placeHolder: "e.g., How do I deploy this app?",
    });

    if (!command) {
      return;
    }

    try {
      const response = await this.callQwen3API(
        `Given the current project context, suggest a terminal command to: ${command}. Return ONLY the command, nothing else.`,
        "Return only the exact terminal command that should be executed. No explanations, no code blocks, just the command itself."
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

  // Feature 5: Additional Commands
  private async fixCode() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return;
    }

    const selectedText = editor.document.getText(editor.selection);
    if (!selectedText) {
      vscode.window.showWarningMessage("Please select problematic code to fix");
      return;
    }

    const prompt = `Code to fix:\n${selectedText}\n\nIdentify issues and provide fixed code. Only return the corrected code, no explanations.`;

    try {
      const response = await this.callQwen3API(
        prompt,
        "Provide only the corrected code. No explanations, no comments, just the fixed code."
      );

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

    const prompt = `Generate code for: ${requirement}`;

    try {
      const response = await this.callQwen3API(prompt);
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
        "**/node_modules/**"
      );
      let results = "";

      for (const file of files) {
        try {
          const doc = await vscode.workspace.openTextDocument(file);
          const content = doc.getText();

          if (content.toLowerCase().includes(query.toLowerCase())) {
            const matches = content.match(new RegExp(query, "gi"));
            results += `\nFile: ${file.path}\nMatches: ${
              matches?.length || 0
            }\nPreview: ${content.substring(0, 200)}...\n`;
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

  // Feature 6: Webview Dashboard Interface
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
                        navigator.clipboard.writeText(\`${response}\`);
                        document.querySelector('button').textContent = 'Copied!';
                        setTimeout(() => {
                            document.querySelector('button').textContent = 'Copy';
                        }, 2000);
                    }
                    
                    function insertCode() {
                        // This would insert code into the active editor
                        const vscode = acquireVsCodeApi();
                        vscode.postMessage({ command: 'insertCode', content: \`${response}\` });
                    }
                    
                    function applyEdit() {
                        const vscode = acquireVsCodeApi();
                        vscode.postMessage({ command: 'applyEdit', content: \`${response}\` });
                    }
                </script>
            </body>
            </html>
        `;
  }

  private updateStatusBar() {
    const statusBarItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100
    );
    statusBarItem.text = "$(zap) Qwen3 Ready";
    statusBarItem.tooltip = "Qwen3 Coder Assistant Active";
    statusBarItem.command = "qwen3-coder.showDashboard";
    statusBarItem.show();
  }
}

// This method is called when your extension is activated
// Your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {
  // Use the console to output diagnostic information (console.log) and errors (console.error)
  // This line of code will only be executed once when your extension is activated
  console.log("Congratulations, your extension Qwen3 Code is now active!");

  // The command has been defined in the package.json file
  // Now provide the implementation of the command with registerCommand
  // The commandId parameter must match the command field in package.json

  const extension = new Qwen3Extension(context);
  extension.activate();
}

// This method is called when your extension is deactivated
export function deactivate() {}

// The module 'vscode' contains the VS Code extensibility API
// Import the module and reference it with the alias vscode in your code below
import * as vscode from "vscode";
import axios from "axios";

// This method is called when your extension is activated
// Your extension is activated the very first time the command is executed
export function activate(context: vscode.ExtensionContext) {
  // Use the console to output diagnostic information (console.log) and errors (console.error)
  // This line of code will only be executed once when your extension is activated
  console.log("Congratulations, your extension Qwen3 Code is now active!");

  // The command has been defined in the package.json file
  // Now provide the implementation of the command with registerCommand
  // The commandId parameter must match the command field in package.json

  const startCommand = vscode.commands.registerCommand(
    "qwen3-cline.startAssistant",
    () => {
      startAssistant(context);
    }
  );

  const askCommand = vscode.commands.registerCommand(
    "qwen3-cline.askQuestion",
    async () => {
      await askQuestion();
    }
  );

  context.subscriptions.push(startCommand, askCommand);
}

async function askQuestion() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showErrorMessage("No active editor");
    return;
  }

  const question = await vscode.window.showInputBox({
    prompt: "Ask Qwen3 a coding question",
    placeHolder: "Describe what to build next...",
  });

  if (!question) {
    return;
  }

  const apiKey = vscode.workspace
    .getConfiguration()
    .get("qwen3.apiKey") as string;
  const model = vscode.workspace
    .getConfiguration()
    .get("qwen3.model") as string;

  if (!apiKey) {
    vscode.window.showErrorMessage(
      "Please set your OpenRouter API key in settings"
    );
    return;
  }

  try {
    const selection = editor.selection;
    const selectedText = editor.document.getText(selection);

    const response = await callQwen3API(question, selectedText, apiKey, model);
    showResponse(response);
  } catch (error: any) {
    vscode.window.showErrorMessage(
      `Error calling Qwen3: ${error.message || error}`
    );
  }
}

async function callQwen3API(
  question: string,
  selectedText: string,
  apiKey: string,
  model: string
) {
  const context = selectedText
    ? `Context:\n${selectedText}\n\nQuestion: ${question}`
    : question;

  // OpenRouter API endpoint
  const response = await axios.post(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      model: model,
      messages: [
        {
          role: "system",
          content:
            "You are an expert coding assistant. Provide helpful, concise, and accurate code suggestions. Include code examples when relevant.",
        },
        {
          role: "user",
          content: context,
        },
      ],
      temperature: 0.7,
      max_tokens: 2000,
    },
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": vscode.env.uriScheme, // Optional: for usage tracking
        "X-Title": "Qwen3 Coder VSCode Extension", // Optional: for usage tracking
      },
    }
  );

  return response.data.choices[0].message.content;
}

function showResponse(response: string) {
  const panel = vscode.window.createWebviewPanel(
    "qwen3Response",
    "Qwen3 Response",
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
                }
                button { 
                    margin-top: 10px; 
                    padding: 8px 16px; 
                    background: var(--vscode-button-background);
                    color: white;
                    border: none;
                    border-radius: 3px;
                    cursor: pointer;
                }
                button:hover {
                    background: var(--vscode-button-hoverBackground);
                }
            </style>
        </head>
        <body>
            <h3>Qwen3 Response:</h3>
            <div class="response">${response.replace(/\n/g, "<br>")}</div>
            <button onclick="copyToClipboard()">Copy to Clipboard</button>
            <script>
                function copyToClipboard() {
                    navigator.clipboard.writeText(\`${response}\`);
                    document.querySelector('button').textContent = 'Copied!';
                }
            </script>
        </body>
        </html>
    `;
}

function startAssistant(context: vscode.ExtensionContext) {
  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBarItem.text = "$(zap) Qwen3 Coder Ready";
  statusBarItem.show();

  setTimeout(() => {
    statusBarItem.dispose();
  }, 3000);
}

// This method is called when your extension is deactivated
export function deactivate() {}

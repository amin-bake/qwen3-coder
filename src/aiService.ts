import * as vscode from "vscode";
import axios, { AxiosError } from "axios";

export interface StreamOptions {
  onToken?: (token: string) => void;
  onComplete?: (fullResponse: string) => void;
  onError?: (error: Error) => void;
  signal?: AbortSignal;
}

export class AIService {
  private apiKey: string = "";
  private baseURL: string = "https://openrouter.ai/api/v1";
  private model: string = "qwen/qwen3-coder:free";

  constructor(private context: vscode.ExtensionContext) {
    this.loadConfig();
  }

  private loadConfig() {
    const config = vscode.workspace.getConfiguration("qwen3");
    this.apiKey = config.get("apiKey", "");
    this.model = config.get("model", "qwen/qwen3-coder:free");
  }

  public async sendMessage(
    message: string,
    context?: {
      conversationHistory?: Array<{ role: string; content: string }>;
      codeContext?: string;
      attachedFiles?: string[];
    },
    streamOptions?: StreamOptions
  ): Promise<string> {
    this.loadConfig();

    if (!this.apiKey) {
      throw new Error(
        "API key not configured. Please set qwen3.apiKey in settings."
      );
    }

    const messages = this.buildMessages(message, context);
    const config = vscode.workspace.getConfiguration("qwen3");

    const requestBody = {
      model: this.model,
      messages: messages,
      temperature: config.get("temperature", 0.7),
      max_tokens: config.get("maxTokens", 2000),
      stream: !!streamOptions,
    };

    try {
      if (streamOptions) {
        return await this.streamResponse(requestBody, streamOptions);
      } else {
        return await this.standardResponse(requestBody);
      }
    } catch (error) {
      return this.handleError(error);
    }
  }

  private buildMessages(
    message: string,
    context?: {
      conversationHistory?: Array<{ role: string; content: string }>;
      codeContext?: string;
      attachedFiles?: string[];
    }
  ): Array<{ role: string; content: string }> {
    const messages: Array<{ role: string; content: string }> = [
      {
        role: "system",
        content: this.getSystemPrompt(),
      },
    ];

    // Add conversation history
    if (context?.conversationHistory) {
      messages.push(...context.conversationHistory);
    }

    // Build user message with context
    let userMessage = message;

    if (context?.codeContext) {
      userMessage = `Context from current file:\n\`\`\`\n${context.codeContext}\n\`\`\`\n\n${message}`;
    }

    if (context?.attachedFiles && context.attachedFiles.length > 0) {
      userMessage += "\n\nAttached files: " + context.attachedFiles.join(", ");
    }

    messages.push({
      role: "user",
      content: userMessage,
    });

    return messages;
  }

  private getSystemPrompt(): string {
    return `You are Qwen3, an expert AI coding assistant integrated into VS Code. 

Your capabilities:
- Explain code clearly and concisely
- Generate high-quality, production-ready code
- Debug and fix issues
- Suggest optimizations and best practices
- Write comprehensive tests
- Refactor code for better maintainability

Guidelines:
- Always provide working, tested code
- Include helpful comments for complex logic
- Follow language-specific best practices and conventions
- Consider edge cases and error handling
- Be concise but thorough
- Format code properly with syntax highlighting using code blocks
- When suggesting changes, explain why

When providing code:
- Use proper markdown code blocks with language identifiers
- Include file names when relevant
- Show complete, runnable examples when possible`;
  }

  private async standardResponse(requestBody: any): Promise<string> {
    const response = await axios.post(
      `${this.baseURL}/chat/completions`,
      requestBody,
      {
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://github.com/amin-bake/qwen3-coder",
          "X-Title": "Qwen3 Coder Extension",
        },
        timeout: 60000,
      }
    );

    if (
      response.data?.choices &&
      response.data.choices.length > 0 &&
      response.data.choices[0].message
    ) {
      return response.data.choices[0].message.content;
    }

    throw new Error("Invalid response format from API");
  }

  private async streamResponse(
    requestBody: any,
    streamOptions: StreamOptions
  ): Promise<string> {
    return new Promise(async (resolve, reject) => {
      let fullResponse = "";

      try {
        const response = await axios.post(
          `${this.baseURL}/chat/completions`,
          requestBody,
          {
            headers: {
              Authorization: `Bearer ${this.apiKey}`,
              "Content-Type": "application/json",
              "HTTP-Referer": "https://github.com/amin-bake/qwen3-coder",
              "X-Title": "Qwen3 Coder Extension",
            },
            responseType: "stream",
            timeout: 120000,
            signal: streamOptions.signal,
          }
        );

        response.data.on("data", (chunk: Buffer) => {
          const lines = chunk
            .toString()
            .split("\n")
            .filter((line) => line.trim() !== "");

          for (const line of lines) {
            if (line.startsWith("data: ")) {
              const data = line.slice(6);

              if (data === "[DONE]") {
                streamOptions.onComplete?.(fullResponse);
                resolve(fullResponse);
                return;
              }

              try {
                const parsed = JSON.parse(data);
                const content = parsed.choices?.[0]?.delta?.content;

                if (content) {
                  fullResponse += content;
                  streamOptions.onToken?.(content);
                }
              } catch (e) {
                // Skip invalid JSON
              }
            }
          }
        });

        response.data.on("end", () => {
          if (fullResponse) {
            streamOptions.onComplete?.(fullResponse);
            resolve(fullResponse);
          }
        });

        response.data.on("error", (error: Error) => {
          streamOptions.onError?.(error);
          reject(error);
        });
      } catch (error) {
        const errorMessage = this.handleError(error);
        streamOptions.onError?.(new Error(errorMessage));
        reject(new Error(errorMessage));
      }
    });
  }

  private handleError(error: unknown): string {
    if (axios.isAxiosError(error)) {
      const axiosError = error as AxiosError;

      if (axiosError.response) {
        const status = axiosError.response.status;
        const data = axiosError.response.data as any;

        switch (status) {
          case 401:
            return "Authentication failed. Please check your API key in settings.";
          case 429:
            return "Rate limit exceeded. Please try again in a moment.";
          case 500:
          case 502:
          case 503:
            return "AI service is temporarily unavailable. Please try again later.";
          default:
            return `API Error: ${data?.error?.message || axiosError.message}`;
        }
      } else if (axiosError.request) {
        return "Network error. Please check your internet connection.";
      }
    }

    if (error instanceof Error) {
      return error.message;
    }

    return "An unexpected error occurred. Please try again.";
  }

  public async analyzeWorkspace(): Promise<string> {
    const workspaceFolders = vscode.workspace.workspaceFolders;

    if (!workspaceFolders || workspaceFolders.length === 0) {
      return "No workspace folder open";
    }

    const files = await vscode.workspace.findFiles(
      "**/*.{ts,js,tsx,jsx,py,java,cpp,c,cs,go,rs,rb,php}",
      "**/node_modules/**",
      100
    );

    const fileList = files
      .map((file) => vscode.workspace.asRelativePath(file))
      .join("\n");

    return `Workspace contains ${files.length} code files:\n${fileList}`;
  }

  public async getFileContent(filePath: string): Promise<string> {
    try {
      const uri = vscode.Uri.file(filePath);
      const document = await vscode.workspace.openTextDocument(uri);
      return document.getText();
    } catch (error) {
      throw new Error(`Could not read file: ${filePath}`);
    }
  }

  public getEditorContext(): {
    content: string;
    language: string;
    selection?: string;
    filePath?: string;
  } | null {
    const editor = vscode.window.activeTextEditor;

    if (!editor) {
      return null;
    }

    const document = editor.document;
    const selection = editor.selection;
    const selectedText = selection.isEmpty
      ? undefined
      : document.getText(selection);

    return {
      content: document.getText(),
      language: document.languageId,
      selection: selectedText,
      filePath: document.uri.fsPath,
    };
  }
}

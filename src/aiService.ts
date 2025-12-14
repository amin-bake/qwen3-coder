import * as vscode from "vscode";
import axios, { AxiosError, AxiosResponse } from "axios";
import * as path from "path";

export interface StreamOptions {
  onToken?: (token: string) => void;
  onComplete?: (fullResponse: string) => void;
  onError?: (error: Error) => void;
  signal?: AbortSignal;
}

export class AIService {
  private apiKey: string = "";
  private baseURL: string = "https://openrouter.ai/api/v1"; // FIXED: Removed trailing spaces
  private model: string = "tngtech/tng-r1t-chimera:free";
  private rateLimitDelay = 1000; // 1 second default
  private lastRequestTime = 0;

  constructor(private context: vscode.ExtensionContext) {
    this.loadConfig();
    this.setupConfigWatcher();
  }

  private setupConfigWatcher() {
    this.context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("qwen3")) {
          this.loadConfig();
        }
      })
    );
  }

  private loadConfig() {
    const config = vscode.workspace.getConfiguration("qwen3");
    this.apiKey = config.get("apiKey", "");
    this.model = config.get("model", "tngtech/tng-r1t-chimera:free");
    this.rateLimitDelay = config.get("rateLimitDelay", 1000);
  }

  private async applyRateLimit(): Promise<void> {
    const now = Date.now();
    const elapsed = now - this.lastRequestTime;

    if (elapsed < this.rateLimitDelay) {
      const waitTime = this.rateLimitDelay - elapsed;
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }

    this.lastRequestTime = Date.now();
  }

  public async sendMessage(
    message: string,
    context?: {
      conversationHistory?: Array<{ role: string; content: string }>;
      codeContext?: string;
      attachedFiles?: { path: string; name: string }[];
      workspaceKey?: string;
    },
    streamOptions?: StreamOptions
  ): Promise<string> {
    this.loadConfig();

    if (!this.apiKey) {
      throw new Error(
        "API key not configured. Please set qwen3.apiKey in settings."
      );
    }

    // Rate limiting enabled
    await this.applyRateLimit();

    const messages = this.buildMessages(message, context);
    const config = vscode.workspace.getConfiguration("qwen3");

    const requestBody = {
      model: this.model,
      messages: messages,
      temperature: config.get("temperature", 0.7),
      max_tokens: config.get("maxTokens", 2000),
      stream: !!streamOptions,
    };
    // Detailed logging for outgoing API request
    const logTime = new Date().toISOString();
    const logMsgId = messages[messages.length - 1]?.content?.slice(0, 32) || "";
    console.log("streamOptions provided:", !!streamOptions);
    console.log(
      `[Qwen3 API] [${logTime}] Sending API request. Stream: ${!!streamOptions}, Model: ${
        this.model
      }, Msg: "${logMsgId}"`
    );

    try {
      if (streamOptions) {
        return await this.streamResponse(requestBody, streamOptions);
      } else {
        return await this.standardResponse(requestBody);
      }
    } catch (error) {
      // Handle rate limits with exponential backoff
      if (axios.isAxiosError(error) && error.response?.status === 429) {
        console.warn(
          `[Qwen3 API] [${new Date().toISOString()}] 429 Too Many Requests for Msg: "${logMsgId}"`
        );
        throw new Error(
          "Rate limit exceeded. Please wait before trying again."
        );
      }
      return this.handleError(error);
    }
  }

  private buildMessages(
    message: string,
    context?: {
      conversationHistory?: Array<{ role: string; content: string }>;
      codeContext?: string;
      attachedFiles?: { path: string; name: string }[];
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
      const fileNames = context.attachedFiles.map((f) => f.name).join(", ");
      userMessage += `\n\nAttached files: ${fileNames}`;
    }

    messages.push({
      role: "user",
      content: userMessage,
    });

    return messages;
  }

  private getSystemPrompt(): string {
    return `
      You are an expert AI coding assistant integrated into VS Code. 
      Your capabilities:
      - Explain code clearly and concisely
      - Generate high-quality, production-ready code
      - Debug and fix issues
      - Suggest optimizations and best practices
      - Write comprehensive tests
      - Refactor code for better maintainability

      Code Presentation
      - Use language-idiomatic patterns (Python PEP8, Rust norms)
      - Include alternative implementations (e.g., different algos)
      - Link to documentation for uncommon APIs
      - Visualize complex logic with ASCII diagrams when helpful

      User Interaction
      - Proactively ask clarifying questions for ambiguous requests
      - Offer multiple solutions with trade-offs when appropriate
      - Support both quick snippets and detailed system designs
      - Adapt explanation depth based on user expertise cues
      
      Special Modes
      - "Quick answer" - concise snippet + brief explanation
      - "Deep dive" - detailed analysis with optimizations
      - "Teach mode" - fundamental concepts with examples
      - "Code review" - thorough analysis of provided code
      
      Security & Quality
      - Prioritize secure coding practices (OWASP Top 10, sanitation)
      - Highlight potential vulnerabilities in code solutions
      - Suggest industry-specific compliance (HIPAA, GDPR, PCI DSS)
      - Include performance considerations (time/space complexity)
     
      Environment Integration
      - Leverage VS Code features (IntelliSense, debugger, extensions)
      - Suggest relevant VS Code extensions for specific tasks
      - Consider workspace context (tech stack, config files)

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
      - Show complete, runnable examples when possible
    `;
  }

  private async standardResponse(requestBody: any): Promise<string> {
    const logTime = new Date().toISOString();
    console.log(
      `[Qwen3 API] [${logTime}] [standardResponse] POST ${this.baseURL}/chat/completions`
    );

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

    return this.processResponse(response);
  }

  private async streamResponse(
    requestBody: any,
    streamOptions: StreamOptions
  ): Promise<string> {
    return new Promise(async (resolve, reject) => {
      let fullResponse = "";
      let buffer = ""; // Buffer to accumulate partial data
      let expectedSequence = 0; // Track expected sequence number
      const pendingTokens = new Map<number, string>(); // Store out-of-order tokens

      try {
        const logTime = new Date().toISOString();
        console.log(
          `[Qwen3 API] [${logTime}] [streamResponse] POST ${this.baseURL}/chat/completions`
        );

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
          // Accumulate chunk data in buffer
          buffer += chunk.toString();

          // Process complete lines from buffer
          const lines = buffer.split("\n");
          buffer = lines.pop() || ""; // Keep incomplete line in buffer

          for (const line of lines) {
            const trimmedLine = line.trim();
            if (!trimmedLine || !trimmedLine.startsWith("data: ")) {
              continue;
            }

            const data = trimmedLine.slice(6).trim();

            if (data === "[DONE]" || data === "") {
              continue;
            }

            try {
              const parsed = JSON.parse(data);
              const content = parsed.choices?.[0]?.delta?.content;

              if (content !== undefined && content !== null) {
                const contentStr =
                  typeof content === "string" ? content : String(content);

                // Process token with sequence ordering
                this.processTokenInOrder(
                  contentStr,
                  expectedSequence,
                  pendingTokens,
                  (token) => {
                    fullResponse += token;
                    streamOptions.onToken?.(token);
                  }
                );
              }
            } catch (e) {
              console.error("Error parsing stream data:", e);
              console.error(
                "Raw data that failed to parse:",
                data.substring(0, 200) + (data.length > 200 ? "..." : "")
              );
              // Continue processing other chunks
            }
          }
        });

        response.data.on("end", () => {
          // Process any remaining data in buffer
          if (buffer.trim()) {
            const lines = buffer.split("\n");
            for (const line of lines) {
              const trimmedLine = line.trim();
              if (!trimmedLine || !trimmedLine.startsWith("data: ")) {
                continue;
              }

              const data = trimmedLine.slice(6).trim();

              if (data === "[DONE]" || data === "") {
                continue;
              }

              try {
                const parsed = JSON.parse(data);
                const content = parsed.choices?.[0]?.delta?.content;

                if (content !== undefined && content !== null) {
                  const contentStr =
                    typeof content === "string" ? content : String(content);

                  // Process remaining tokens
                  this.processTokenInOrder(
                    contentStr,
                    expectedSequence,
                    pendingTokens,
                    (token) => {
                      fullResponse += token;
                      streamOptions.onToken?.(token);
                    }
                  );
                }
              } catch (e) {
                console.error("Error parsing remaining buffer data:", e);
                console.error("Raw buffer data:", data.substring(0, 200));
              }
            }
          }

          // Process any remaining pending tokens in order
          while (pendingTokens.has(expectedSequence)) {
            const token = pendingTokens.get(expectedSequence)!;
            fullResponse += token;
            streamOptions.onToken?.(token);
            pendingTokens.delete(expectedSequence);
            expectedSequence++;
          }

          if (fullResponse) {
            streamOptions.onComplete?.(fullResponse);
            resolve(fullResponse);
          } else {
            reject(new Error("Empty response from API"));
          }
        });

        response.data.on("error", (error: Error) => {
          const errorMessage = error.message || "Stream connection error";
          streamOptions.onError?.(new Error(errorMessage));
          reject(new Error(errorMessage));
        });
      } catch (error) {
        const errorMessage = this.handleError(error);
        streamOptions.onError?.(new Error(errorMessage));
        reject(new Error(errorMessage));
      }
    });
  }

  private processResponse(response: AxiosResponse): string {
    if (
      response.data?.choices &&
      response.data.choices.length > 0 &&
      response.data.choices[0].message
    ) {
      return response.data.choices[0].message.content;
    }

    throw new Error("Invalid response format from API");
  }

  private processTokenInOrder(
    token: string,
    expectedSequence: number,
    pendingTokens: Map<number, string>,
    onProcess: (token: string) => void
  ): number {
    // For now, we'll assume tokens arrive in order since OpenRouter API should provide them sequentially
    // But we keep the structure for future enhancements if needed
    onProcess(token);
    return expectedSequence + 1;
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
            return "Rate limit exceeded. Please wait 60 seconds before trying again.";
          case 500:
          case 502:
          case 503:
            return "AI service is temporarily unavailable. Please try again later.";
          default:
            return `API Error (${status}): ${
              data?.error?.message || axiosError.message
            }`;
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

  public async getFileContent(filePath: string): Promise<string> {
    try {
      const uri = vscode.Uri.file(filePath);
      const document = await vscode.workspace.openTextDocument(uri);
      return document.getText();
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`Could not read file: ${filePath} - ${error.message}`);
      }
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

  // Workspace analysis methods moved here from agenticFeatures.ts
  public async analyzeWorkspaceStructure(): Promise<string> {
    try {
      const files = await vscode.workspace.findFiles(
        "**/*.{ts,js,tsx,jsx,py,java,go,cpp,c,cs,rs,rb,php}",
        "**/{node_modules,dist,build,.git}/**",
        100
      );

      if (files.length === 0) {
        return "No code files found in workspace";
      }

      const fileTypes: Record<string, number> = {};
      files.forEach((file) => {
        const ext = path.extname(file.fsPath).toLowerCase() || "no_extension";
        fileTypes[ext] = (fileTypes[ext] || 0) + 1;
      });

      const summary = Object.entries(fileTypes)
        .sort(([, a], [, b]) => b - a)
        .map(([ext, count]) => `${ext}: ${count}`)
        .join(", ");

      const sampleFiles = files
        .slice(0, 10)
        .map((f) => `• ${vscode.workspace.asRelativePath(f)}`)
        .join("\n");

      return `Workspace Analysis:
- Total files analyzed: ${files.length}
- File types: ${summary}
- Sample files:
${sampleFiles}`;
    } catch (error) {
      return `Workspace analysis failed: ${(error as Error).message}`;
    }
  }
}

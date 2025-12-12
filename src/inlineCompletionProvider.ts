import * as vscode from "vscode";
import { AIService } from "./aiService";

export class InlineCompletionProvider
  implements vscode.InlineCompletionItemProvider
{
  private lastCompletionTime = 0;
  private minTimeBetweenCompletions = 2000; // 2 seconds

  constructor(
    private context: vscode.ExtensionContext,
    private aiService: AIService
  ) {}

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[] | undefined> {
    // Check rate limiting
    const now = Date.now();
    if (now - this.lastCompletionTime < this.minTimeBetweenCompletions) {
      return undefined;
    }

    // Check if enabled in settings
    const config = vscode.workspace.getConfiguration("qwen3");
    if (!config.get("enableInlineCompletions", false)) {
      return undefined;
    }

    // Skip in certain contexts
    if (context.selectedCompletionInfo) {
      return undefined; // Don't override existing selections
    }

    const line = document.lineAt(position.line);
    const textBeforeCursor = line.text.substring(0, position.character).trim();

    // Skip for very short prefixes
    if (textBeforeCursor.length < 2) {
      return undefined;
    }

    try {
      this.lastCompletionTime = now;

      const precedingText = this.getPrecedingText(document, position, 10);
      const followingText = this.getFollowingText(document, position, 2);

      const prompt = this.buildCompletionPrompt(
        document.languageId,
        precedingText,
        followingText
      );

      // Get completion with shorter timeout for inline suggestions
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);

      try {
        const completion = await this.aiService.sendMessage(
          prompt,
          {
            conversationHistory: [
              {
                role: "system",
                content:
                  "You are a code completion assistant. Provide ONLY the completion text without explanations, markdown, or additional text. Be concise and contextual.",
              },
            ],
          },
          {
            signal: controller.signal,
            onToken: () => {}, // No streaming for inline completions
            onComplete: () => {},
            onError: (error) =>
              console.error("Inline completion error:", error),
          }
        );

        if (token.isCancellationRequested || !completion) {
          return undefined;
        }

        const cleanedCompletion = this.cleanCompletion(
          completion,
          textBeforeCursor
        );
        if (
          !cleanedCompletion ||
          cleanedCompletion.trim() === textBeforeCursor
        ) {
          return undefined;
        }

        return [
          new vscode.InlineCompletionItem(
            cleanedCompletion,
            new vscode.Range(position, position)
          ),
        ];
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        console.error("Inline completion failed:", error);
      }
      return undefined;
    }
  }

  private getPrecedingText(
    document: vscode.TextDocument,
    position: vscode.Position,
    maxLines: number
  ): string {
    const startLine = Math.max(0, position.line - maxLines);
    const range = new vscode.Range(
      startLine,
      0,
      position.line,
      position.character
    );
    return document.getText(range);
  }

  private getFollowingText(
    document: vscode.TextDocument,
    position: vscode.Position,
    maxLines: number
  ): string {
    const endLine = Math.min(document.lineCount - 1, position.line + maxLines);
    const range = new vscode.Range(
      position.line,
      position.character,
      endLine,
      document.lineAt(endLine).text.length
    );
    return document.getText(range);
  }

  private buildCompletionPrompt(
    languageId: string,
    precedingText: string,
    followingText: string
  ): string {
    return `Complete the following ${languageId} code. Return ONLY the completion text that should come after the cursor.

Code context:
\`\`\`${languageId}
${precedingText}
${followingText ? "[cursor]" + followingText : ""}
\`\`\`

Completion text (ONLY the text to insert after cursor, nothing else):`;
  }

  private cleanCompletion(completion: string, prefix: string): string {
    // Remove any markdown formatting
    let cleaned = completion
      .replace(/```[\s\S]*?```/g, "") // Remove code blocks
      .replace(/^[\s\S]*?```[\s\S]*?\n/, "") // Remove starting code block markers
      .replace(/```.*$/g, "") // Remove ending code block markers
      .replace(/^.*?```[\s\S]*?\n/, "") // Remove any remaining code block markers
      .trim();

    // Remove common prefixes that might be duplicated
    const commonPrefixes = [
      "```",
      "python",
      "javascript",
      "typescript",
      "java",
      "go",
      "cpp",
      "csharp",
      "ruby",
      "php",
      "function",
      "const",
      "let",
      "var",
      "class",
      "def",
      "import",
      "require",
      "{",
      "(",
      "[",
      ":",
      ";",
    ];

    for (const prefix of commonPrefixes) {
      if (cleaned.startsWith(prefix)) {
        cleaned = cleaned.substring(prefix.length).trim();
      }
    }

    // Remove any explanations or additional text
    const explanationPatterns = [
      /Here's the completion:/i,
      /The completion is:/i,
      /I would complete this as:/i,
      /Completion:/i,
      /^Sure[\s\S]*?\n/,
      /^Certainly[\s\S]*?\n/,
      /^The code should be:/i,
      /^You can complete it as:/i,
    ];

    for (const pattern of explanationPatterns) {
      cleaned = cleaned.replace(pattern, "").trim();
    }

    // Remove any text after newlines (only want the immediate completion)
    const firstLine = cleaned.split("\n")[0].trim();

    // If the completion starts with the same text as our prefix, remove the duplicate
    if (firstLine.startsWith(prefix) && prefix.length > 0) {
      return firstLine.substring(prefix.length).trim();
    }

    return firstLine;
  }
}

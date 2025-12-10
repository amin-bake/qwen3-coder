import * as vscode from "vscode";
import { AIService } from "./aiService";

export class InlineCompletionProvider
  implements vscode.InlineCompletionItemProvider
{
  private debounceTimer?: NodeJS.Timeout;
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
    // Check if we should throttle
    const now = Date.now();
    if (now - this.lastCompletionTime < this.minTimeBetweenCompletions) {
      return undefined;
    }

    // Check if inline completions are enabled
    const config = vscode.workspace.getConfiguration("qwen3");
    if (!config.get("enableInlineCompletions", false)) {
      return undefined;
    }

    // Don't provide completions in certain contexts
    if (context.triggerKind === vscode.InlineCompletionTriggerKind.Automatic) {
      const line = document.lineAt(position.line);
      const textBeforeCursor = line.text.substring(0, position.character);

      // Skip if line is very short or just whitespace
      if (textBeforeCursor.trim().length < 3) {
        return undefined;
      }
    }

    try {
      this.lastCompletionTime = now;

      // Get context
      const precedingText = this.getPrecedingText(document, position);
      const followingText = this.getFollowingText(document, position);

      // Build prompt
      const prompt = this.buildCompletionPrompt(
        document,
        precedingText,
        followingText
      );

      // Get completion from AI
      const completion = await this.aiService.sendMessage(prompt, {
        conversationHistory: [
          {
            role: "system",
            content:
              "You are a code completion assistant. Provide only the completion text without explanations or markdown. Be concise and contextual.",
          },
        ],
      });

      if (!completion || token.isCancellationRequested) {
        return undefined;
      }

      // Clean up the completion
      const cleanedCompletion = this.cleanCompletion(completion);

      if (!cleanedCompletion) {
        return undefined;
      }

      return [
        new vscode.InlineCompletionItem(
          cleanedCompletion,
          new vscode.Range(position, position)
        ),
      ];
    } catch (error) {
      console.error("Inline completion error:", error);
      return undefined;
    }
  }

  private getPrecedingText(
    document: vscode.TextDocument,
    position: vscode.Position,
    maxLines: number = 20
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
    maxLines: number = 5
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
    document: vscode.TextDocument,
    precedingText: string,
    followingText: string
  ): string {
    return `Complete the following ${document.languageId} code. Provide only the completion text that should come after the cursor position.

Preceding code:
\`\`\`${document.languageId}
${precedingText}
\`\`\`

Following code:
\`\`\`${document.languageId}
${followingText}
\`\`\`

Provide only the completion text, no explanations:`;
  }

  private cleanCompletion(completion: string): string {
    // Remove markdown code blocks
    let cleaned = completion.replace(/```[\s\S]*?```/g, "");

    // Remove leading/trailing whitespace
    cleaned = cleaned.trim();

    // If it starts with code markers, try to extract
    if (cleaned.includes("```")) {
      const match = cleaned.match(/```(?:\w+)?\n([\s\S]*?)```/);
      if (match) {
        cleaned = match[1].trim();
      }
    }

    // Limit to reasonable length
    const maxLength = 500;
    if (cleaned.length > maxLength) {
      // Try to cut at a newline
      const cutPoint = cleaned.lastIndexOf("\n", maxLength);
      if (cutPoint > 0) {
        cleaned = cleaned.substring(0, cutPoint);
      } else {
        cleaned = cleaned.substring(0, maxLength);
      }
    }

    return cleaned;
  }
}

import * as vscode from "vscode";
import { Qwen3Extension } from "./extension";
import * as path from "path";

export class AgenticFeatures {
  private extension: Qwen3Extension;

  constructor(extension: Qwen3Extension) {
    this.extension = extension;
  }

  // Tool 1: Workspace Analysis - Now uses aiService
  async analyzeWorkspace(): Promise<string> {
    return this.extension.aiService.analyzeWorkspaceStructure();
  }

  // Tool 2: Git Integration
  async gitStatus(): Promise<string> {
    try {
      const terminal = vscode.window.createTerminal("Qwen3-Git");
      terminal.sendText("git status");
      terminal.show();
      return "Git status command sent to terminal";
    } catch (error) {
      return `Git status failed: ${(error as Error).message}`;
    }
  }

  // Tool 3: File Operations - Now uses proper error handling
  async createFile(filePath: string, content: string): Promise<string> {
    try {
      const uri = vscode.Uri.file(filePath);
      const encoder = new TextEncoder();
      await vscode.workspace.fs.writeFile(uri, encoder.encode(content));

      // Open the file if it's in the current workspace
      try {
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc);
      } catch (openError) {
        console.log("Could not open file automatically:", openError);
      }

      return `File created successfully: ${filePath}`;
    } catch (error) {
      return `File creation failed: ${
        error instanceof Error ? error.message : String(error)
      }`;
    }
  }

  // Tool 4: Search and Replace - Now with proper error handling
  async findAndReplace(
    searchTerm: string,
    replaceTerm: string,
    filePattern: string = "**/*.{ts,js,py,java,go,cpp,cs,rb}"
  ): Promise<string> {
    try {
      const files = await vscode.workspace.findFiles(
        filePattern,
        "**/{node_modules,dist,build,.git}/**",
        50 // Limit to 50 files to prevent performance issues
      );

      let changes = 0;
      const errors: string[] = [];

      for (const file of files) {
        try {
          const doc = await vscode.workspace.openTextDocument(file);
          const content = doc.getText();

          if (content.includes(searchTerm)) {
            const newContent = content.replace(
              new RegExp(searchTerm, "g"),
              replaceTerm
            );

            const edit = new vscode.WorkspaceEdit();
            edit.replace(
              file,
              new vscode.Range(
                doc.positionAt(0),
                doc.positionAt(content.length)
              ),
              newContent
            );

            await vscode.workspace.applyEdit(edit);
            changes++;
          }
        } catch (error) {
          errors.push(`Failed to process ${file.fsPath}: ${error}`);
          continue;
        }
      }

      let result = `Replaced "${searchTerm}" with "${replaceTerm}" in ${changes} files.`;
      if (errors.length > 0) {
        result += `\n\nWarnings (${errors.length} files failed):\n${errors
          .slice(0, 3)
          .join("\n")}`;
        if (errors.length > 3) {
          result += `\n... and ${errors.length - 3} more`;
        }
      }

      return result;
    } catch (error) {
      return `Find and replace failed: ${
        error instanceof Error ? error.message : String(error)
      }`;
    }
  }
}

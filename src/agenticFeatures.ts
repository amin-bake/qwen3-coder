import * as vscode from "vscode";
import { Qwen3Extension } from "./extension";

export class AgenticFeatures {
  private extension: Qwen3Extension;

  constructor(extension: Qwen3Extension) {
    this.extension = extension;
  }

  // Tool 1: Workspace Analysis
  async analyzeWorkspace(): Promise<string> {
    try {
      const files = await vscode.workspace.findFiles(
        "**/*.{ts,js,py,java,go,cpp,cs,rb}",
        "**/node_modules/**"
      );

      let analysis = {
        totalFiles: files.length,
        languages: {} as Record<string, number>,
        structure: [] as string[],
        potentialEntryPoint: "" as string,
      };

      for (const file of files) {
        const ext = file.path.split(".").pop()?.toLowerCase() || "";
        analysis.languages[ext] = (analysis.languages[ext] || 0) + 1;

        if (
          file.path.includes("index") ||
          file.path.includes("main") ||
          file.path.includes("app")
        ) {
          analysis.potentialEntryPoint = file.path;
        }
      }

      return `Workspace Analysis:
- Total files: ${analysis.totalFiles}
- Languages: ${JSON.stringify(analysis.languages)}
- Entry point: ${analysis.potentialEntryPoint}
- File structure preview: ${files
        .slice(0, 10)
        .map((f) => f.path.split("/").pop())
        .join(", ")}`;
    } catch (error) {
      return `Analysis failed: ${(error as Error).message}`;
    }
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

  // Tool 3: File Operations
  async createFile(filePath: string, content: string): Promise<string> {
    try {
      const uri = vscode.Uri.file(filePath);
      const buffer = Buffer.from(content, "utf-8");
      await vscode.workspace.fs.writeFile(uri, buffer);
      return `File created: ${filePath}`;
    } catch (error) {
      return `File creation failed: ${(error as Error).message}`;
    }
  }

  // Tool 4: Search and Replace
  async findAndReplace(
    searchTerm: string,
    replaceTerm: string
  ): Promise<string> {
    try {
      const files = await vscode.workspace.findFiles(
        "**/*.{ts,js,py,java,go,cpp,cs,rb}",
        "**/node_modules/**"
      );
      let changes = 0;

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
              doc.uri,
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
          continue;
        }
      }

      return `Replaced ${searchTerm} with ${replaceTerm} in ${changes} files`;
    } catch (error) {
      return `Find and replace failed: ${(error as Error).message}`;
    }
  }
}

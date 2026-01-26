// FileComponent.js - Handles file attachment management and UI
console.log("FileComponent.js script loaded");
class FileComponent {
  constructor(stateManager, accessibility) {
    this.stateManager = stateManager;
    this.accessibility = accessibility;
    this.attachedFilesContainer = null;
  }

  // Initialize with DOM elements
  init(elements) {
    this.attachedFilesContainer = elements.attachedFilesContainer;
  }

  // Add a file to the attached files
  addFile(file) {
    if (!this.attachedFilesContainer) return;

    // Check for duplicates
    if (
      this.stateManager
        .getState()
        .attachedFiles.some((f) => f.path === file.path)
    ) {
      return;
    }

    this.stateManager.addFile(file);
    this.updateUI();
    this.accessibility.announce(`File attached: ${file.name}`, "polite");
  }

  // Remove a file from attached files
  removeFile(filePath) {
    this.stateManager.removeFile(filePath);
    this.updateUI();
  }

  // Clear all attached files
  clearFiles() {
    this.stateManager.clearFiles();
    this.updateUI();
  }

  // Update the UI to reflect current attached files
  updateUI() {
    if (!this.attachedFilesContainer) return;

    const attachedFiles = this.stateManager.getState().attachedFiles;

    this.attachedFilesContainer.innerHTML = attachedFiles
      .map(
        (file) => `
        <span class="attached-file">
          ${this.getFileIcon(file.name)} ${this.escapeHtml(file.name)}
          <span class="remove-attached-file" data-path="${this.escapeHtml(
            file.path
          )}">⨯</span>
        </span>
      `
      )
      .join("");

    // Add event listeners for remove buttons
    const removeButtons = this.attachedFilesContainer.querySelectorAll(
      ".remove-attached-file"
    );
    removeButtons.forEach((button) => {
      button.addEventListener("click", (e) => {
        e.stopPropagation();
        const path = button.getAttribute("data-path");
        this.removeFile(path);
      });
    });
  }

  // Get file icon based on extension
  getFileIcon(fileName) {
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    const icons = {
      js: "",
      ts: "",
      jsx: "",
      tsx: "",
      json: "",
      py: "",
      java: "",
      cpp: "",
      c: "",
      cs: "",
      html: "",
      css: "",
      md: "",
      xml: "",
      yaml: "",
      yml: "",
      sh: "",
      dockerfile: "",
      docker: "",
      go: "",
      rs: "",
      rb: "",
      php: "",
    };
    return icons[ext] || "📄";
  }

  // Security: Escape HTML
  escapeHtml(str) {
    if (typeof str !== "string") return "";
    return str.replace(
      /[&<>"']/g,
      (m) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        }[m] || m)
    );
  }
}

// Export for use in other components
// Export for use in other components
console.log("FileComponent loaded and assigned to window");
window.FileComponent = FileComponent;

// InputComponent.js - Handles input field, send button, and input-related functionality
console.log("InputComponent.js script loaded");
class InputComponent {
  constructor(stateManager, accessibility, messageComponent, vscode) {
    this.stateManager = stateManager;
    this.accessibility = accessibility;
    this.messageComponent = messageComponent;
    this.vscode = vscode;
    this.messageInput = null;
    this.sendButton = null;
    this.attachFileBtn = null;
    this.clearHistoryBtn = null;
  }

  // Initialize with DOM elements
  init(elements) {
    this.messageInput = elements.messageInput;
    this.sendButton = elements.sendButton;
    this.attachFileBtn = elements.attachFileBtn;
    this.clearHistoryBtn = elements.clearHistoryBtn;
  }

  // Set up event listeners
  setupEventListeners() {
    if (
      !this.messageInput ||
      !this.sendButton ||
      !this.attachFileBtn ||
      !this.clearHistoryBtn
    ) {
      console.error("InputComponent: Required elements not found");
      return;
    }

    console.log("InputComponent: Setting up event listeners");

    // Send button click
    this.sendButton.addEventListener("click", () => {
      console.log("Send button clicked");
      this.sendMessage();
    });

    // Attach file button click
    this.attachFileBtn.addEventListener("click", () => {
      console.log("Attach file button clicked");
      this.attachCurrentFile();
    });

    // Clear history button click
    this.clearHistoryBtn.addEventListener("click", () => {
      console.log("Clear history button clicked");
      this.clearHistory();
    });

    // Input field events
    this.messageInput.addEventListener("keydown", (e) => this.handleKeydown(e));
    this.messageInput.addEventListener("input", () => this.handleInputChange());
    this.messageInput.addEventListener("input", () =>
      this.autoResizeTextarea()
    );

    console.log("InputComponent: Event listeners setup complete");

    // Initial setup
    this.autoResizeTextarea();
    this.handleInputChange();
  }

  // Send message
  async sendMessage() {
    if (!this.messageInput || !this.sendButton) {
      return;
    }
    const content = this.messageInput.value.trim();
    if (!content || this.stateManager.getState().isProcessing) {
      if (this.stateManager.getState().isProcessing) {
        this.accessibility.announce(
          "Please wait for the current message to complete.",
          "assertive"
        );
      }
      return;
    }

    // Accessibility: Announce message sending
    this.accessibility.announce(
      "Sending message to AI assistant.",
      "assertive"
    );

    // Generate unique ID
    const messageId = crypto.randomUUID();

    // Create user message
    const userMessage = {
      id: messageId,
      role: "user",
      content: content,
      timestamp: Date.now(),
      attachedFiles: [...this.stateManager.getState().attachedFiles],
      status: "sending",
    };

    // Clear input (do this before sending to avoid UI issues)
    this.messageInput.value = "";
    this.messageInput.style.height = "auto";
    this.clearAttachedFiles();

    // Update state
    this.stateManager.setProcessing(true);
    this.stateManager.setLastMessageId(messageId);
    this.handleInputChange();

    // Send to extension
    this.vscode.postMessage({
      type: "sendMessage",
      message: content,
      attachedFiles: userMessage.attachedFiles,
      id: messageId,
    });
  }

  // Handle keyboard events
  handleKeydown(event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!this.sendButton.disabled) {
        this.sendMessage();
      }
    }
  }

  // Handle input changes
  handleInputChange() {
    if (!this.messageInput || !this.sendButton) {
      return false;
    }

    const hasContent = this.messageInput.value.trim().length > 0;
    const shouldDisable =
      !hasContent || this.stateManager.getState().isProcessing;

    this.sendButton.disabled = shouldDisable;
    this.sendButton.setAttribute("aria-describedby", "send-button-status");

    const statusText = shouldDisable
      ? this.stateManager.getState().isProcessing
        ? "Sending message..."
        : "Enter a message to send"
      : "Ready to send message";

    document.getElementById("send-button-status").textContent = statusText;

    return shouldDisable;
  }

  // Auto-resize textarea
  autoResizeTextarea() {
    if (!this.messageInput) {
      return;
    }
    this.messageInput.style.height = "auto";
    this.messageInput.style.height =
      Math.min(this.messageInput.scrollHeight, 200) + "px";
  }

  // Attach current file
  attachCurrentFile() {
    this.vscode.postMessage({ type: "attachFile" });
  }

  // Clear history
  clearHistory() {
    console.log("Clear history button clicked");
    this.vscode.postMessage({ type: "clearHistory" });
  }

  // Clear attached files
  clearAttachedFiles() {
    this.stateManager.clearFiles();
    // Update UI will be handled by the file component
  }

  // Handle suggestion card clicks
  handleSuggestionClick(suggestion) {
    if (!this.messageInput) {
      return;
    }

    this.messageInput.value = suggestion;
    this.messageInput.focus();
    this.autoResizeTextarea();
    this.handleInputChange();
    this.accessibility.announce(`Selected suggestion: ${suggestion}`);
  }
}

// Export for use in other components
console.log("InputComponent loaded and assigned to window");
window.InputComponent = InputComponent;

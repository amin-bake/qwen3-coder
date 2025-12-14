// StateManager.js - Centralized state management for the chat interface
console.log("StateManager.js script loaded");
class StateManager {
  constructor() {
    this.state = {
      messages: [],
      attachedFiles: [],
      isProcessing: false,
      workspaceKey: "",
      lastMessageId: null,
    };
    this.listeners = [];
  }

  // Get current state
  getState() {
    return { ...this.state };
  }

  // Update state and notify listeners
  setState(updates) {
    const prevState = { ...this.state };
    this.state = { ...this.state, ...updates };

    // Notify listeners of changes
    this.listeners.forEach((listener) => {
      listener(this.state, prevState);
    });
  }

  // Subscribe to state changes
  subscribe(listener) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  // Message management
  addMessage(message) {
    this.setState({
      messages: [...this.state.messages, message],
    });
  }

  updateMessage(messageId, updatedMessage) {
    this.setState({
      messages: this.state.messages.map((msg) =>
        msg.id === messageId ? { ...msg, ...updatedMessage } : msg
      ),
    });
  }

  clearMessages() {
    this.setState({ messages: [] });
  }

  // File management
  addFile(file) {
    this.setState({
      attachedFiles: [...this.state.attachedFiles, file],
    });
  }

  removeFile(filePath) {
    this.setState({
      attachedFiles: this.state.attachedFiles.filter(
        (f) => f.path !== filePath
      ),
    });
  }

  clearFiles() {
    this.setState({ attachedFiles: [] });
  }

  // Processing state
  setProcessing(isProcessing) {
    this.setState({ isProcessing });
  }

  // Workspace management
  setWorkspaceKey(key) {
    this.setState({ workspaceKey: key });
  }

  // Message ID tracking
  setLastMessageId(id) {
    this.setState({ lastMessageId: id });
  }
}

// Export for use in other components
console.log("StateManager loaded and assigned to window");
window.StateManager = StateManager;

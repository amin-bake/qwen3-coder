import * as vscode from "vscode";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  codeBlocks?: CodeBlock[];
  attachedFiles?: { path: string; name: string }[];
  status: "sending" | "streaming" | "delivered" | "error";
  reactions?: Record<string, number>;
}

export interface CodeBlock {
  language: string;
  code: string;
  fileName?: string;
  startLine?: number;
  endLine?: number;
  collapsed?: boolean;
  checksum?: string;
  lineNumbers?: boolean;
}

export interface ChatState {
  messages: ChatMessage[];
  workspaceKey: string;
  isProcessing: boolean;
  lastVisibleState: boolean;
  error?: string;
  initialized: boolean;
}

export type StateUpdate<T = any> = Partial<T> | ((prevState: T) => Partial<T>);

export class ChatStateManager {
  private _state: ChatState;
  private _listeners: Set<(state: ChatState) => void> = new Set();
  private _context: vscode.ExtensionContext;

  constructor(context: vscode.ExtensionContext) {
    this._context = context;
    this._state = this.getInitialState();
  }

  private getInitialState(): ChatState {
    return {
      messages: [],
      workspaceKey: "",
      isProcessing: false,
      lastVisibleState: false,
      initialized: false,
    };
  }

  public get state(): ChatState {
    return { ...this._state };
  }

  public subscribe(listener: (state: ChatState) => void): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  public update(update: StateUpdate<ChatState>): void {
    const prevState = this._state;
    let newState: Partial<ChatState>;

    if (typeof update === "function") {
      newState = update(prevState);
    } else {
      newState = update;
    }

    // Validate state transitions
    this.validateStateTransition(prevState, newState);

    // Create immutable update
    this._state = { ...prevState, ...newState };

    // Notify listeners
    this.notifyListeners();

    // Auto-persist critical state
    this.persistState();
  }

  private validateStateTransition(
    prevState: ChatState,
    newState: Partial<ChatState>
  ): void {
    // Prevent invalid state transitions
    if (newState.isProcessing === false && prevState.isProcessing === false) {
      console.warn(
        "Attempting to set isProcessing to false when already false"
      );
    }

    if (newState.messages && !Array.isArray(newState.messages)) {
      throw new Error("Messages must be an array");
    }

    if (newState.workspaceKey && typeof newState.workspaceKey !== "string") {
      throw new Error("Workspace key must be a string");
    }
  }

  private notifyListeners(): void {
    this._listeners.forEach((listener) => {
      try {
        listener(this.state);
      } catch (error) {
        console.error("Error in state listener:", error);
      }
    });
  }

  private persistState(): void {
    try {
      // Persist messages and workspace key
      if (this._state.workspaceKey) {
        const storageKey = `qwen3-history-${this._state.workspaceKey}`;
        this._context.globalState.update(
          storageKey,
          this._state.messages.slice(-100)
        );
      }

      // Persist other state in extension context
      this._context.globalState.update(
        "qwen3-last-workspace",
        this._state.workspaceKey
      );
      this._context.globalState.update(
        "qwen3-initialized",
        this._state.initialized
      );
    } catch (error) {
      console.error("Failed to persist state:", error);
    }
  }

  public loadPersistedState(workspaceKey: string): void {
    try {
      const storageKey = `qwen3-history-${workspaceKey}`;
      const messages = this._context.globalState.get<ChatMessage[]>(
        storageKey,
        []
      );
      const initialized = this._context.globalState.get<boolean>(
        "qwen3-initialized",
        false
      );

      this.update({
        messages: messages.slice(-100),
        workspaceKey,
        initialized,
      });

      console.log(
        `Loaded ${messages.length} messages for workspace: ${workspaceKey}`
      );
    } catch (error) {
      console.error("Failed to load persisted state:", error);
      this.update({
        messages: [],
        workspaceKey,
        initialized: false,
      });
    }
  }

  // Convenience methods for common state operations
  public addMessage(message: ChatMessage): void {
    this.update((prevState) => ({
      messages: [...prevState.messages, message],
    }));
  }

  public updateMessage(id: string, updates: Partial<ChatMessage>): void {
    this.update((prevState) => ({
      messages: prevState.messages.map((msg) =>
        msg.id === id ? { ...msg, ...updates } : msg
      ),
    }));
  }

  public removeMessage(id: string): void {
    this.update((prevState) => ({
      messages: prevState.messages.filter((msg) => msg.id !== id),
    }));
  }

  public clearMessages(): void {
    this.update({ messages: [] });
  }

  public setProcessing(processing: boolean): void {
    this.update({ isProcessing: processing });
  }

  public setWorkspaceKey(key: string): void {
    if (key !== this._state.workspaceKey) {
      // Load persisted state for new workspace
      this.loadPersistedState(key);
      this.update({ workspaceKey: key });
    }
  }

  public setVisibility(visible: boolean): void {
    this.update({ lastVisibleState: visible });
  }

  public setError(error: string | undefined): void {
    this.update({ error });
  }

  public setInitialized(initialized: boolean): void {
    this.update({ initialized });
  }

  // Computed properties
  public get hasMessages(): boolean {
    return this._state.messages.length > 0;
  }

  public get lastUserMessage(): ChatMessage | undefined {
    return [...this._state.messages]
      .reverse()
      .find((msg) => msg.role === "user");
  }

  public get messageCount(): number {
    return this._state.messages.length;
  }

  public get isReady(): boolean {
    return this._state.initialized && !this._state.error;
  }

  // State validation
  public validate(): { isValid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!Array.isArray(this._state.messages)) {
      errors.push("Messages must be an array");
    }

    if (typeof this._state.workspaceKey !== "string") {
      errors.push("Workspace key must be a string");
    }

    if (typeof this._state.isProcessing !== "boolean") {
      errors.push("isProcessing must be a boolean");
    }

    if (typeof this._state.initialized !== "boolean") {
      errors.push("initialized must be a boolean");
    }

    return {
      isValid: errors.length === 0,
      errors,
    };
  }

  // Reset state (useful for testing or recovery)
  public reset(): void {
    this._state = this.getInitialState();
    this.notifyListeners();
  }
}

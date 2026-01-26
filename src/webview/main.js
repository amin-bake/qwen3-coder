// main.js - Main orchestrator for the chat interface components
(function () {
  "use strict";

  const vscode = acquireVsCodeApi();

  let elements = {}; // Will be populated after DOM ready

  // Global variables to be set after initialization
  let stateManager,
    accessibility,
    messageComponent,
    fileComponent,
    inputComponent;

  // Wait for all components to be loaded, then initialize
  function waitForComponents() {
    const requiredComponents = [
      "StateManager",
      "AccessibilityComponent",
      "MessageComponent",
      "FileComponent",
      "InputComponent",
    ];

    let checkCount = 0;
    const maxChecks = 500; // Prevent infinite loop

    const checkComponents = () => {
      checkCount++;
      if (checkCount > maxChecks) {
        console.error(
          "Max component checks reached, stopping. Components may have failed to load."
        );
        return;
      }
      const componentStatus = {};
      requiredComponents.forEach((comp) => {
        componentStatus[comp] = {
          exists: !!window[comp],
          type: typeof window[comp],
          value: window[comp] ? "defined" : "undefined",
        };
      });

      console.log("Detailed component status:", componentStatus);

      const loadedComponents = requiredComponents.filter(
        (comp) => window[comp]
      );
      const missingComponents = requiredComponents.filter(
        (comp) => !window[comp]
      );

      console.log("Component loading status:", {
        loaded: loadedComponents,
        missing: missingComponents,
        allLoaded: loadedComponents.length === requiredComponents.length,
      });

      // DEBUG: Check library availability
      console.log("Library availability at component check:", {
        marked: typeof marked !== "undefined",
        hljs: typeof hljs !== "undefined",
        markedVersion:
          typeof marked !== "undefined" ? marked.version || "unknown" : "N/A",
        hljsVersion:
          typeof hljs !== "undefined" ? hljs.version || "unknown" : "N/A",
      });

      if (loadedComponents.length === requiredComponents.length) {
        initializeApplication();
      } else {
        if (checkCount % 100 === 0) {
          // Log every 100 checks to reduce spam
          console.log(`Still waiting for components... (check ${checkCount})`);
        }
        // Add a timeout to prevent infinite waiting
        setTimeout(checkComponents, 10);
      }
    };

    // Start checking immediately
    checkComponents();

    // Also add a fallback timeout in case components never load
    setTimeout(() => {
      console.log("Fallback timeout reached, checking components again");
      const loadedComponents = requiredComponents.filter(
        (comp) => window[comp]
      );
      const missingComponents = requiredComponents.filter(
        (comp) => !window[comp]
      );
      console.log("Final component status:", {
        loaded: loadedComponents,
        missing: missingComponents,
      });
      if (loadedComponents.length === requiredComponents.length) {
        initializeApplication();
      } else {
        console.error("Components failed to load:", missingComponents);
      }
    }, 5000);
  }

  // Initialize the application once all components are loaded
  function initializeApplication() {
    console.log("=== INITIALIZE APPLICATION START ===");
    console.log("All components loaded, initializing application");

    // Check if components are available on window
    console.log("Available components on window:", {
      StateManager: !!window.StateManager,
      AccessibilityComponent: !!window.AccessibilityComponent,
      MessageComponent: !!window.MessageComponent,
      FileComponent: !!window.FileComponent,
      InputComponent: !!window.InputComponent,
    });

    // DEBUG: Check library availability at app initialization
    console.log("Library availability at app initialization:", {
      marked: typeof marked !== "undefined",
      hljs: typeof hljs !== "undefined",
      markedVersion:
        typeof marked !== "undefined" ? marked.version || "unknown" : "N/A",
      hljsVersion:
        typeof hljs !== "undefined" ? hljs.version || "unknown" : "N/A",
    });

    // Initialize components
    console.log("Creating component instances...");
    stateManager = new window.StateManager();
    accessibility = new window.AccessibilityComponent();
    messageComponent = new window.MessageComponent(stateManager, accessibility);
    fileComponent = new window.FileComponent(stateManager, accessibility);
    inputComponent = new window.InputComponent(
      stateManager,
      accessibility,
      messageComponent,
      vscode
    );

    console.log("Component instances created successfully");
    console.log("=== INITIALIZE APPLICATION END ===");

    // Initialize the application
    init(
      stateManager,
      accessibility,
      messageComponent,
      fileComponent,
      inputComponent
    );
  }

  // Initialize the application
  function init(
    stateManager,
    accessibility,
    messageComponent,
    fileComponent,
    inputComponent
  ) {
    console.log("Webview initialized");

    // Ensure DOM is ready
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => {
        initializeComponents(
          stateManager,
          accessibility,
          messageComponent,
          fileComponent,
          inputComponent
        );
      });
    } else {
      initializeComponents(
        stateManager,
        accessibility,
        messageComponent,
        fileComponent,
        inputComponent
      );
    }

    // Request initial state from extension
    vscode.postMessage({ type: "initialized" });

    // Auto-focus input with delay for better UX
    setTimeout(() => {
      if (elements.messageInput) {
        elements.messageInput.focus();
        accessibility.announce(
          "Message input focused. Type your message or use Tab to navigate suggestions.",
          "polite"
        );
      }
    }, 500);
  }

  // Initialize all components after DOM is ready
  function initializeComponents(
    stateManager,
    accessibility,
    messageComponent,
    fileComponent,
    inputComponent
  ) {
    // Populate elements after DOM is ready
    elements = {
      messagesContainer: document.getElementById("main-content"),
      emptyState: document.getElementById("emptyState"),
      messageInput: document.getElementById("messageInput"),
      sendButton: document.getElementById("sendButton"),
      attachFileBtn: document.getElementById("attachFileBtn"),
      clearHistoryBtn: document.getElementById("clearHistoryBtn"),
      typingIndicator: document.getElementById("typingIndicator"),
      attachedFilesContainer: document.getElementById("attachedFilesContainer"),
      srAnnouncements: document.getElementById("sr-announcements"),
    };

    console.log("DOM elements found:", {
      messagesContainer: !!elements.messagesContainer,
      emptyState: !!elements.emptyState,
      messageInput: !!elements.messageInput,
      sendButton: !!elements.sendButton,
      attachFileBtn: !!elements.attachFileBtn,
      clearHistoryBtn: !!elements.clearHistoryBtn,
      typingIndicator: !!elements.typingIndicator,
      attachedFilesContainer: !!elements.attachedFilesContainer,
      srAnnouncements: !!elements.srAnnouncements,
    });

    // Initialize components with DOM elements
    accessibility.init(elements);
    messageComponent.init(elements);
    fileComponent.init(elements);
    inputComponent.init(elements);

    // Set up event listeners
    setupEventListeners(
      stateManager,
      accessibility,
      messageComponent,
      inputComponent
    );

    // Initialize button states
    inputComponent.handleInputChange();

    // Ensure hljs is loaded before using it
    if (typeof hljs !== "undefined") {
      setTimeout(() => {
        hljs.highlightAll();
      }, 100);
    } else {
      console.warn("Highlight.js not loaded, using fallback formatting");
    }
  }

  // Set up event listeners
  function setupEventListeners(
    stateManager,
    accessibility,
    messageComponent,
    inputComponent
  ) {
    // Check if all required elements exist
    if (
      !elements.sendButton ||
      !elements.attachFileBtn ||
      !elements.clearHistoryBtn ||
      !elements.messageInput ||
      !elements.messagesContainer
    ) {
      console.error("Required DOM elements not found:", {
        sendButton: !!elements.sendButton,
        attachFileBtn: !!elements.attachFileBtn,
        clearHistoryBtn: !!elements.clearHistoryBtn,
        messageInput: !!elements.messageInput,
        messagesContainer: !!elements.messagesContainer,
      });
      return;
    }

    console.log("Setting up event listeners for buttons");

    // Set up input component event listeners
    inputComponent.setupEventListeners();

    console.log("Event listeners setup complete");

    // Accessibility: Keyboard navigation for suggestion cards
    document.querySelectorAll(".suggestion-card").forEach((card) => {
      card.addEventListener("click", () => {
        const suggestion = card.dataset.suggestion;
        inputComponent.handleSuggestionClick(suggestion);
      });

      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          card.click();
        }
      });
    });

    // Delegate events for dynamic content (messages, code blocks)
    elements.messagesContainer.addEventListener("click", (e) => {
      const target = e.target;

      // Handle code actions
      if (target.classList.contains("code-button")) {
        handleCodeAction(target);
      }

      // Handle regenerate button
      if (target.closest('[data-action="regenerate"]')) {
        regenerateResponse(stateManager, messageComponent, accessibility);
      }

      // Handle code block collapse/expand
      if (target.closest('[data-action="toggle"]')) {
        const button = target.closest('[data-action="toggle"]');
        const codeBlock = button.closest(".code-block-container");
        if (!codeBlock) return;

        const content = codeBlock.querySelector(".code-content");
        if (!content) return;

        content.classList.toggle("collapsed-content");
        const isCollapsed = content.classList.contains("collapsed-content");
        button.innerHTML = `<span>${isCollapsed ? "▶" : "▼"}</span> ${
          isCollapsed ? "Expand" : "Collapse"
        }`;
      }
    });
  }

  // Handle code actions (copy, apply)
  function handleCodeAction(button) {
    const codeBlock = button.closest(".code-block-container");
    if (!codeBlock) return;

    const codeContent = codeBlock.querySelector(".code-content code");
    if (!codeContent) return;

    const code = codeContent.textContent;
    const action = button.dataset.action;

    if (action === "copy") {
      vscode.postMessage({ type: "copyCode", code });
      // Visual feedback
      button.innerHTML = "<span>✓</span> Copied";
      setTimeout(() => {
        button.innerHTML = "<span>⎘</span> Copy";
      }, 2000);
    } else if (action === "apply") {
      const fileName = button.dataset.fileName;
      vscode.postMessage({
        type: "applyCode",
        code,
        fileName,
        language:
          codeBlock.className.match(/language-(\w+)/)?.[1] || "plaintext",
      });
    }
  }

  // Regenerate last response
  function regenerateResponse(stateManager, messageComponent, accessibility) {
    if (stateManager.getState().isProcessing) return;

    const messages = stateManager.getState().messages;
    const lastUserMessage = [...messages]
      .reverse()
      .find((m) => m.role === "user");

    if (!lastUserMessage) {
      accessibility.announce("No messages to regenerate", "polite");
      return;
    }

    // Remove all messages after the last user message
    const lastUserIndex = messages.findIndex(
      (m) => m.id === lastUserMessage.id
    );
    const messagesToKeep = messages.slice(0, lastUserIndex + 1);

    stateManager.setState({ messages: messagesToKeep });
    messageComponent.clearMessages();
    messagesToKeep.forEach((msg) => messageComponent.addMessage(msg));

    vscode.postMessage({ type: "regenerate" });
  }

  // Show typing indicator
  function showTypingIndicator(show) {
    if (elements.typingIndicator) {
      elements.typingIndicator.classList.toggle("active", show);
      if (show) {
        messageComponent.scrollToBottom();
      }
    }
  }

  // Handle messages from extension
  window.addEventListener("message", (event) => {
    const message = event.data;
    console.log(
      "📨 MAIN.JS received message:",
      message.type,
      message.message?.id || "no id"
    );

    switch (message.type) {
      case "fullStateUpdate":
        // Ensure elements are initialized before processing state update
        if (!elements.messagesContainer) {
          console.log("Elements not ready, deferring state update");
          // Retry after a short delay
          setTimeout(() => {
            window.postMessage(message, "*");
          }, 100);
          break;
        }

        stateManager.setState({
          workspaceKey: message.workspace,
          isProcessing: message.isProcessing || false,
        });

        messageComponent.clearMessages();
        message.messages.forEach((msg) => {
          // Only add messages that don't already exist in the UI
          if (!stateManager.getState().messages.some((m) => m.id === msg.id)) {
            messageComponent.addMessage(msg);
            stateManager.addMessage(msg);
          }
        });
        console.log("State updated with", message.messages.length, "messages");
        break;

      case "messageAdded":
        if (
          !stateManager
            .getState()
            .messages.some((m) => m.id === message.message.id)
        ) {
          messageComponent.addMessage(message.message);
          stateManager.addMessage(message.message);
        }
        break;

      case "messageUpdated":
        // Update existing message (for streaming)
        console.log(
          "Received messageUpdated for message:",
          message.message.id,
          "content length:",
          message.message.content?.length || 0
        );
        const existingMessage = stateManager
          .getState()
          .messages.find((m) => m.id === message.message.id);
        if (existingMessage) {
          console.log("Updating existing message");
          messageComponent.updateMessage(message.message);
          stateManager.updateMessage(message.message.id, message.message);
        } else {
          console.log("Message not found for update");
        }
        break;

      case "messageUpdatedIncremental":
        // Update existing message incrementally (for streaming performance)
        console.log(
          "Received messageUpdatedIncremental for message:",
          message.message.id,
          "new content length:",
          message.newContent?.length || 0
        );
        const incrementalMessage = stateManager
          .getState()
          .messages.find((m) => m.id === message.message.id);
        if (incrementalMessage) {
          console.log("Updating existing message incrementally");
          messageComponent.updateMessage(
            message.message,
            true,
            message.newContent
          );
          stateManager.updateMessage(message.message.id, message.message);
        } else {
          console.log("Message not found for incremental update");
        }
        break;

      case "clearHistory":
        console.log("Webview received clearHistory message");
        // Ensure elements are initialized before clearing
        if (!elements.messagesContainer || !elements.emptyState) {
          console.log("Elements not ready for clearHistory, deferring");
          setTimeout(() => {
            window.postMessage(message, "*");
          }, 100);
          break;
        }
        console.log("Calling clearMessages() and clearFiles()");
        messageComponent.clearMessages();
        fileComponent.clearFiles();
        console.log("History cleared successfully");
        accessibility.announce("Chat history cleared", "assertive");
        break;

      case "typing":
        showTypingIndicator(message.isTyping);
        if (message.isTyping) {
          accessibility.announce("AI is typing a response", "polite");
        }
        break;

      case "fileAttached":
        if (
          !stateManager
            .getState()
            .attachedFiles.some((f) => f.path === message.filePath)
        ) {
          fileComponent.addFile({
            path: message.filePath,
            name: message.fileName,
          });
        }
        break;

      case "error":
        messageComponent.addMessage({
          id: crypto.randomUUID(),
          role: "assistant",
          content: `⚠️ ${message.message}`,
          timestamp: Date.now(),
        });
        accessibility.announce(`Error: ${message.message}`, "assertive");
        break;
    }

    // Re-enable UI after processing
    if (["messageAdded", "error", "clearHistory"].includes(message.type)) {
      stateManager.setState({ isProcessing: false });
      inputComponent.handleInputChange();

      setTimeout(() => {
        messageComponent.scrollToBottom();
        if (typeof hljs !== "undefined") {
          hljs.highlightAll();
        }
      }, 50);
    }
  });

  // Start the application
  waitForComponents();

  // Check if required libraries are loaded
  window.addEventListener("load", function () {
    console.log("Libraries loaded check:");
    console.log("- marked:", typeof marked);
    console.log("- hljs:", typeof hljs);
    // Test marked
    if (typeof marked !== "undefined") {
      try {
        const testMarkdown =
          "# Test Heading\n\n**Bold text** and *italic text*";
        const result = marked.parse(testMarkdown);
        console.log("Marked test result:", result);
      } catch (error) {
        console.error("Marked test failed:", error);
      }
    }
  });
})();

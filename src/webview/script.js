(function () {
  // Check if new component system is loaded - if so, don't run old script
  if (window.MessageComponent || window.StateManager) {
    console.log("New component system detected, skipping old script.js");
    return;
  }

  const vscode = acquireVsCodeApi();
  const state = {
    messages: [],
    attachedFiles: [],
    isProcessing: false,
    workspaceKey: "",
    lastMessageId: null,
  };

  let elements = {}; // Will be populated after DOM ready

  // Accessibility utilities
  const a11y = {
    announce: (message, priority = "polite") => {
      if (elements.srAnnouncements) {
        elements.srAnnouncements.setAttribute("aria-live", priority);
        elements.srAnnouncements.textContent = message;
        // Clear after announcement
        setTimeout(() => {
          elements.srAnnouncements.textContent = "";
        }, 1000);
      }
    },

    focusElement: (element, delay = 0) => {
      if (delay > 0) {
        setTimeout(() => element.focus(), delay);
      } else {
        element.focus();
      }
    },

    trapFocus: (container, event) => {
      const focusableElements = container.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (event.key === "Tab") {
        if (event.shiftKey) {
          if (document.activeElement === firstElement) {
            event.preventDefault();
            lastElement.focus();
          }
        } else {
          if (document.activeElement === lastElement) {
            event.preventDefault();
            firstElement.focus();
          }
        }
      }
    },
  };

  // Get file icon based on extension
  function getFileIcon(fileName) {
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

  function init() {
    console.log("Webview initialized");

    // Ensure DOM is ready
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => {
        initEventListeners();
      });
    } else {
      initEventListeners();
    }

    // Initialize button states after elements are ready
    handleInputChange();

    // Ensure hljs is loaded before using it
    if (typeof hljs !== "undefined") {
      setTimeout(() => {
        hljs.highlightAll();
      }, 100);
    } else {
      console.warn("Highlight.js not loaded, using fallback formatting");
    }

    // Request initial state from extension
    vscode.postMessage({ type: "initialized" });

    // Initialize accessibility features
    // handleInputChange(); // Moved to after initEventListeners

    // Accessibility: Announce initialization and focus management
    a11y.announce(
      "Qwen3 chat interface loaded. Use Tab to navigate, Enter to send messages.",
      "assertive"
    );

    // Auto-focus input with delay for better UX
    setTimeout(() => {
      if (elements.messageInput) {
        elements.messageInput.focus();
        a11y.announce(
          "Message input focused. Type your message or use Tab to navigate suggestions.",
          "polite"
        );
      }
    }, 500);
  }

  function initEventListeners() {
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

    elements.sendButton.addEventListener("click", sendMessage);
    elements.attachFileBtn.addEventListener("click", attachCurrentFile);
    elements.clearHistoryBtn.addEventListener("click", clearHistory);
    elements.messageInput.addEventListener("keydown", handleKeydown);
    elements.messageInput.addEventListener("input", handleInputChange);
    elements.messageInput.addEventListener("input", autoResizeTextarea);
    // Initial resize in case of pre-filled content
    autoResizeTextarea.call(elements.messageInput);

    // Accessibility: Keyboard navigation for suggestion cards
    document.querySelectorAll(".suggestion-card").forEach((card, index) => {
      card.addEventListener("click", () => {
        console.log("Suggestion card clicked:", card.dataset.suggestion);
        const suggestion = card.dataset.suggestion;
        elements.messageInput.value = suggestion;
        elements.messageInput.focus();
        autoResizeTextarea.call(elements.messageInput);
        handleInputChange(); // Update send button state
        a11y.announce(`Selected suggestion: ${suggestion}`);
      });

      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          card.click();
        }
      });
    });

    // Delegate events for dynamic content
    elements.messagesContainer.addEventListener("click", (e) => {
      const target = e.target;
      if (target.classList.contains("code-button")) {
        handleCodeAction(target);
      }
      if (target.closest('[data-action="regenerate"]')) {
        regenerateResponse();
      }
      // Handle toggle collapse
      if (target.closest('[data-action="toggle"]')) {
        const button = target.closest('[data-action="toggle"]');
        const codeBlock = button.closest(".code-block-container");
        if (!codeBlock) {
          return;
        }

        const content = codeBlock.querySelector(".code-content");
        if (!content) {
          return;
        }

        content.classList.toggle("collapsed-content");
        const isCollapsed = content.classList.contains("collapsed-content");
        button.innerHTML = `<span>${isCollapsed ? "▶" : "▼"}</span> ${
          isCollapsed ? "Expand" : "Collapse"
        }`;
        return;
      }
    });
  }

  function handleCodeAction(button) {
    const codeBlock = button.closest(".code-block-container");
    if (!codeBlock) {
      return;
    }

    const codeContent = codeBlock.querySelector(".code-content code");
    if (!codeContent) {
      return;
    }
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
      const languageElement = codeBlock.querySelector(".code-language");
      const language = languageElement
        ? languageElement.textContent.trim()
        : "plaintext";
      const fileName = button.dataset.fileName || null;

      vscode.postMessage({
        type: "applyCode",
        code,
        language,
        fileName,
      });
    }
  }

  function handleKeydown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  function handleInputChange() {
    const hasContent = elements.messageInput.value.trim().length > 0;
    elements.sendButton.disabled = !hasContent || state.isProcessing;

    // Update accessibility attributes
    if (hasContent) {
      elements.sendButton.removeAttribute("aria-describedby");
    } else {
      elements.sendButton.setAttribute(
        "aria-describedby",
        "send-button-status"
      );
      document.getElementById("send-button-status").textContent =
        "Button is disabled when message input is empty";
    }
  }

  function autoResizeTextarea() {
    const textarea = this || elements.messageInput;
    if (!textarea) {
      return;
    }

    // Reset height to recalculate scrollHeight
    textarea.style.height = "auto";
    // Set new height based on content
    textarea.style.height = Math.min(textarea.scrollHeight, 200) + "px";
  }

  async function sendMessage() {
    console.log("sendMessage called");
    const content = elements.messageInput.value.trim();
    if (!content || state.isProcessing) {
      if (state.isProcessing) {
        a11y.announce(
          "Please wait for the current message to complete.",
          "assertive"
        );
      }
      return;
    }

    // Accessibility: Announce message sending
    a11y.announce("Sending message to AI assistant.", "assertive");

    // Generate unique ID to prevent duplicates
    const messageId =
      Date.now().toString() + "-" + Math.random().toString(36).substr(2, 5);

    // Optimistic UI update
    addMessage({
      id: messageId,
      role: "user",
      content,
      timestamp: Date.now(),
      attachedFiles: [...state.attachedFiles],
    });

    // Clear input
    elements.messageInput.value = "";
    elements.messageInput.style.height = "auto";
    clearAttachedFiles();

    // Disable UI during processing with accessibility updates
    state.isProcessing = true;
    elements.sendButton.disabled = true;
    elements.attachFileBtn.disabled = true;
    elements.sendButton.setAttribute("aria-describedby", "send-button-status");
    document.getElementById("send-button-status").textContent =
      "Sending message...";
    state.lastMessageId = messageId;

    // Send to extension, include messageId
    vscode.postMessage({
      type: "sendMessage",
      message: content,
      attachedFiles: state.attachedFiles,
      id: messageId,
    });
  }

  function attachCurrentFile() {
    console.log("attachCurrentFile called");
    vscode.postMessage({ type: "attachFile" });
  }

  function clearHistory() {
    console.log("clearHistory called - sending to extension");
    // VS Code webviews are sandboxed and do not allow confirm().
    // Clear history immediately when Clear is clicked.
    vscode.postMessage({ type: "clearHistory" });
  }

  function addMessage(message) {
    console.log(
      "🚨 SCRIPT.JS ADDMESSAGE CALLED - This should NOT happen if MessageComponent is working!"
    );
    console.log(
      "Message details:",
      message.id,
      message.role,
      message.content?.substring(0, 50)
    );
    // Hide empty-state
    if (elements.emptyState.style.display !== "none") {
      elements.emptyState.style.display = "none";
    }

    // Prevent duplicate messages (by ID)
    if (state.messages.some((m) => m.id === message.id)) {
      // If it's a user message, ignore it (optimistic UI already added it)
      if (message.role === "user") {
        console.log("Duplicate user message ignored:", message.id);
        return;
      }
      // For assistant or error messages, allow update (could be retry, etc.)
    }

    const messageElement = createMessageElement(message);
    elements.messagesContainer.appendChild(messageElement);
    state.messages.push(message);
    scrollToBottom();
  }

  function createMessageElement(message) {
    const messageDiv = document.createElement("div");
    messageDiv.className = `message ${message.role}`;
    messageDiv.dataset.messageId = message.id;

    const time = new Date(message.timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    const headerActions =
      message.role === "assistant"
        ? `<button class="action-button" data-action="regenerate" title="Regenerate response">🔄</button>`
        : "";

    messageDiv.innerHTML = `
      <div class="message-content">
        <div class="message-header">
          <span>${
            message.role === "user" ? "You" : "Assistant"
          } • ${time}</span>
          ${headerActions}
        </div>
        ${renderMessageContent(message)}
      </div>
    `;

    return messageDiv;
  }

  function renderMessageContent(message) {
    if (message.content.startsWith("⚠️ Error:")) {
      return `<div class="error">${escapeHtml(message.content)}</div>`;
    }

    if (message.role === "user" && message.attachedFiles?.length) {
      return `
        <div>${escapeHtml(message.content)}</div>
        <div class="attached-files">
          ${message.attachedFiles
            .map(
              (file) =>
                `<span class="attached-file">${getFileIcon(
                  file.name
                )} ${escapeHtml(file.name)}</span>`
            )
            .join("")}
        </div>
      `;
    }

    // For assistant messages with code blocks
    if (message.codeBlocks?.length) {
      return renderWithCodeBlocks(message.content, message.codeBlocks);
    }

    // Render assistant messages as Markdown
    if (message.role === "assistant") {
      try {
        const rendered = marked.parse(message.content, {
          breaks: true,
          highlight: (code, lang) => {
            if (typeof hljs !== "undefined" && lang) {
              try {
                return hljs.highlight(code, { language: lang }).value;
              } catch (e) {
                return hljs.highlightAuto(code).value;
              }
            }
            return code;
          },
        });
        return `<div class="markdown-body">${rendered}</div>`;
      } catch (e) {
        return `<div>${escapeHtml(message.content).replace(
          /\n/g,
          "<br>"
        )}</div>`;
      }
    }

    return `<div>${escapeHtml(message.content).replace(/\n/g, "<br>")}</div>`;
  }

  function renderWithCodeBlocks(content, codeBlocks) {
    // Split content by code blocks
    const parts = [];
    let lastIndex = 0;
    let blockIndex = 0;

    const codeBlockRegex = /```(\w+)?\n([\s\S]+?)```/g;
    let match;

    while ((match = codeBlockRegex.exec(content)) !== null) {
      // Add text before code block
      if (match.index > lastIndex) {
        parts.push({
          type: "text",
          content: content.substring(lastIndex, match.index),
        });
      }

      // Add code block
      if (codeBlocks[blockIndex]) {
        parts.push({
          type: "code",
          block: codeBlocks[blockIndex],
        });
        blockIndex++;
      }

      lastIndex = match.index + match[0].length;
    }

    // Add remaining text
    if (lastIndex < content.length) {
      parts.push({
        type: "text",
        content: content.substring(lastIndex),
      });
    }

    // Render all parts
    return parts
      .map((part) => {
        if (part.type === "text") {
          return `<div>${escapeHtml(part.content).replace(
            /\n/g,
            "<br>"
          )}</div>`;
        } else if (part.type === "code" && part.block) {
          return renderCodeBlock(part.block);
        }
        return "";
      })
      .join("");
  }

  function renderCodeBlock(block) {
    // Determine if we should show line numbers based on code length
    const showLineNumbers =
      block.lineNumbers || block.code.split("\n").length > 5;
    const languageClass = `language-${block.language.toLowerCase()}`;

    // Generate line numbers if needed
    let lineNumbersHtml = "";
    if (showLineNumbers) {
      const lineCount = block.code.split("\n").length;
      const startLine = block.startLine || 1;
      lineNumbersHtml = `<div class="line-numbers">${Array.from(
        { length: lineCount },
        (_, i) => `<div>${startLine + i}</div>`
      ).join("")}</div>`;
    }

    // Apply syntax highlighting with fallback
    let highlightedCode = escapeHtml(block.code);
    if (typeof hljs !== "undefined") {
      // Skip highlighting for diagram languages that aren't supported
      const skipHighlighting = [
        "mermaid",
        "plantuml",
        "graphviz",
        "ditaa",
        "nomnoml",
        "erd",
        "dot",
      ].includes(block.language.toLowerCase());

      if (!skipHighlighting) {
        try {
          const result = hljs.highlight(block.code, {
            language: block.language,
            ignoreIllegals: true,
          });
          highlightedCode = result.value;
        } catch (error) {
          console.warn(
            `Syntax highlighting failed for ${block.language}, using plain text:`,
            error
          );
        }
      } else {
        console.log(
          `Skipping syntax highlighting for diagram language: ${block.language}`
        );
      }
    }

    // Add line wrapping for better readability
    const lines = highlightedCode
      .split("\n")
      .map((line) => `<span class="code-line">${line || "&nbsp;"}</span>`)
      .join("");

    return `
      <div class="code-block-container ${languageClass}">
        <div class="code-header">
          <div class="code-language">${block.language || "plaintext"}</div>
          <div class="code-actions">
            <button class="code-button" data-action="copy" title="Copy to clipboard">
              <span>⎘</span> Copy
            </button>
            <button class="code-button" data-action="apply"
              data-file-name="${block.fileName || ""}"
              title="Apply to current file">
              <span>→</span> Apply
            </button>
            ${
              block.code.split("\n").length > 10
                ? `
            <button class="code-button collapse-toggle" data-action="toggle">
              <span>${block.collapsed ? "▶" : "▼"}</span> ${
                    block.collapsed ? "Expand" : "Collapse"
                  }
            </button>`
                : ""
            }
          </div>
        </div>
        <div class="code-content${
          showLineNumbers ? " code-with-line-numbers" : ""
        }${block.collapsed ? " collapsed-content" : ""}">
          ${lineNumbersHtml}
          <pre><code>${lines}</code></pre>
        </div>
      </div>
    `;
  }

  function clearMessages() {
    console.log(
      "clearMessages called - clearing messages and showing empty state"
    );
    console.log("elements.emptyState exists:", !!elements.emptyState);
    if (elements.emptyState) {
      // Remove all message elements but keep the empty state
      const messageElements =
        elements.messagesContainer.querySelectorAll(".message");
      messageElements.forEach((el) => el.remove());

      // Show the empty state
      elements.emptyState.style.display = "flex";
      state.messages = [];
      console.log("Messages cleared, empty state shown");
    } else {
      console.error("elements.emptyState is null!");
    }
  }

  function clearAttachedFiles() {
    state.attachedFiles = [];
    elements.attachedFilesContainer.innerHTML = "";
  }

  function scrollToBottom() {
    elements.messagesContainer.scrollTop =
      elements.messagesContainer.scrollHeight;
  }

  function showTypingIndicator(show) {
    elements.typingIndicator.classList.toggle("active", show);
    if (show) {
      scrollToBottom();
    }
  }

  function regenerateResponse() {
    // Clear messages after last user message
    const lastUserIndex = state.messages
      .map((m, i) => ({ m, i }))
      .reverse()
      .find((item) => item.m.role === "user")?.i;

    if (lastUserIndex !== undefined) {
      state.messages = state.messages.slice(0, lastUserIndex + 1);
      clearMessages();
      state.messages.forEach((msg) => addMessage(msg));
      vscode.postMessage({ type: "regenerate" });
    }
  }

  // Security: Escape HTML to prevent XSS
  function escapeHtml(str) {
    if (typeof str !== "string") {
      return "";
    }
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

  function formatTime(timestamp) {
    const date = new Date(timestamp);
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  // Handle messages from extension
  window.addEventListener("message", (event) => {
    const message = event.data;

    console.log("Received message from extension:", message.type, message);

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

        state.workspaceKey = message.workspace;
        state.isProcessing = message.isProcessing || false;
        clearMessages();
        message.messages.forEach((msg) => {
          if (!state.messages.some((m) => m.id === msg.id)) {
            addMessage(msg);
            state.messages.push(msg);
          }
        });
        console.log("State updated with", message.messages.length, "messages");
        break;

      case "messageAdded":
        if (!state.messages.some((m) => m.id === message.message.id)) {
          addMessage(message.message);
          state.messages.push(message.message);

          // Accessibility: Announce new messages
          const isUserMessage = message.message.role === "user";
          const announcement = isUserMessage
            ? "Your message sent"
            : `AI responded: ${message.message.content.substring(0, 100)}${
                message.message.content.length > 100 ? "..." : ""
              }`;
          a11y.announce(announcement, isUserMessage ? "polite" : "assertive");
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
        console.log("Calling clearMessages()");
        clearMessages();
        clearAttachedFiles();
        a11y.announce("Chat history cleared", "assertive");
        break;

      case "typing":
        showTypingIndicator(message.isTyping);
        if (message.isTyping) {
          a11y.announce("AI is typing a response", "polite");
        }
        break;

      case "fileAttached":
        if (!state.attachedFiles.some((f) => f.path === message.filePath)) {
          state.attachedFiles.push({
            path: message.filePath,
            name: message.fileName,
          });
          updateAttachedFilesUI();
          a11y.announce(`File attached: ${message.fileName}`, "polite");
        }
        break;

      case "error":
        addMessage({
          id: Date.now().toString(),
          role: "assistant",
          content: `⚠️ ${message.message}`,
          timestamp: Date.now(),
        });
        a11y.announce(`Error: ${message.message}`, "assertive");
        break;
    }

    // Re-enable UI after processing with accessibility updates
    if (["messageAdded", "error", "clearHistory"].includes(message.type)) {
      state.isProcessing = false;
      elements.sendButton.disabled = handleInputChange(); // This will set the correct disabled state
      elements.attachFileBtn.disabled = false;
      elements.sendButton.setAttribute(
        "aria-describedby",
        "send-button-status"
      );
      document.getElementById("send-button-status").textContent =
        "Ready to send message";

      setTimeout(() => {
        scrollToBottom();
        if (typeof hljs !== "undefined") {
          hljs.highlightAll();
        }
      }, 50);
    }
  });

  function updateAttachedFilesUI() {
    elements.attachedFilesContainer.innerHTML = state.attachedFiles
      .map(
        (file) =>
          `<span class="attached-file">${getFileIcon(file.name)} ${escapeHtml(
            file.name
          )}
        <span class="remove-attached-file" data-path="${escapeHtml(
          file.path
        )}">⨯</span>
      </span>`
      )
      .join("");

    // Add event listeners for remove buttons
    Array.from(
      elements.attachedFilesContainer.querySelectorAll(".remove-attached-file")
    ).forEach((el) => {
      el.addEventListener("click", function (e) {
        e.stopPropagation(); // Prevent parent click handlers
        const path = this.getAttribute("data-path");
        state.attachedFiles = state.attachedFiles.filter(
          (f) => f.path !== path
        );
        updateAttachedFilesUI();
      });
    });
  }

  function handleInputChange() {
    console.log("handleInputChange called");
    if (!elements.messageInput || !elements.sendButton) {
      console.log(
        "Elements not available:",
        !!elements.messageInput,
        !!elements.sendButton
      );
      return false;
    }

    const hasContent = elements.messageInput.value.trim().length > 0;
    const shouldDisable = !hasContent || state.isProcessing;

    console.log(
      "Input change - hasContent:",
      hasContent,
      "isProcessing:",
      state.isProcessing,
      "shouldDisable:",
      shouldDisable
    );

    elements.sendButton.disabled = shouldDisable;
    elements.sendButton.setAttribute("aria-describedby", "send-button-status");
    document.getElementById("send-button-status").textContent = shouldDisable
      ? state.isProcessing
        ? "Sending message..."
        : "Enter a message to send"
      : "Ready to send message";

    return shouldDisable;
  }

  function handleKeydown(event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!elements.sendButton.disabled) {
        sendMessage();
      }
    }
  }

  function autoResizeTextarea() {
    if (!this) return;
    this.style.height = "auto";
    this.style.height = Math.min(this.scrollHeight, 200) + "px";
  }

  // Initialize
  init();
})();

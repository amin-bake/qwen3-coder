(function () {
  const vscode = acquireVsCodeApi();
  const state = {
    messages: [],
    attachedFiles: [],
    isProcessing: false,
    workspaceKey: "",
    lastMessageId: null,
  };

  const elements = {
    messagesContainer: document.getElementById("messagesContainer"),
    emptyState: document.getElementById("emptyState"),
    messageInput: document.getElementById("messageInput"),
    sendButton: document.getElementById("sendButton"),
    attachFileBtn: document.getElementById("attachFileBtn"),
    clearHistoryBtn: document.getElementById("clearHistoryBtn"),
    typingIndicator: document.getElementById("typingIndicator"),
    attachedFilesContainer: document.getElementById("attachedFilesContainer"),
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
    initEventListeners();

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

    // Auto-focus input
    setTimeout(() => {
      elements.messageInput.focus();
    }, 300);
  }

  function initEventListeners() {
    elements.sendButton.addEventListener("click", sendMessage);
    elements.attachFileBtn.addEventListener("click", attachCurrentFile);
    elements.clearHistoryBtn.addEventListener("click", clearHistory);
    elements.messageInput.addEventListener("keydown", handleKeydown);
    elements.messageInput.addEventListener("input", autoResizeTextarea);
    // Initial resize in case of pre-filled content
    autoResizeTextarea.call(elements.messageInput);

    // Suggestion cards
    document.querySelectorAll(".suggestion-card").forEach((card) => {
      card.addEventListener("click", () => {
        const suggestion = card.dataset.suggestion;
        elements.messageInput.value = suggestion;
        elements.messageInput.focus();
        autoResizeTextarea.call(elements.messageInput);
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
    const content = elements.messageInput.value.trim();
    if (!content || state.isProcessing) {
        return;
    }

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

    // Disable UI during processing
    state.isProcessing = true;
    elements.sendButton.disabled = true;
    elements.attachFileBtn.disabled = true;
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
    vscode.postMessage({ type: "attachFile" });
  }

  function clearHistory() {
    // VS Code webviews are sandboxed and do not allow confirm().
    // Clear history immediately when Clear is clicked.
    vscode.postMessage({ type: "clearHistory" });
  }

  function addMessage(message) {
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
      try {
        const result = hljs.highlight(block.code, {
          language: block.language,
          ignoreIllegals: true,
        });
        highlightedCode = result.value;
      } catch (error) {
        console.warn("Syntax highlighting failed, using plain text:", error);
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
    elements.messagesContainer.innerHTML = "";
    elements.emptyState.style.display = "flex";
    state.messages = [];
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

    console.log("Received message from extension:", message.type);

    switch (message.type) {
      case "fullStateUpdate":
        state.workspaceKey = message.workspace;
        state.isProcessing = message.isProcessing || false;
        clearMessages();
        message.messages.forEach((msg) => {
          if (!state.messages.some((m) => m.id === msg.id)) {
            addMessage(msg);
            state.messages.push(msg);
          }
        });
        break;

      case "messageAdded":
        if (!state.messages.some((m) => m.id === message.message.id)) {
          addMessage(message.message);
          state.messages.push(message.message);
        }
        break;

      case "clearHistory":
        clearMessages();
        clearAttachedFiles();
        break;

      case "typing":
        showTypingIndicator(message.isTyping);
        break;

      case "fileAttached":
        if (!state.attachedFiles.some((f) => f.path === message.filePath)) {
          state.attachedFiles.push({
            path: message.filePath,
            name: message.fileName,
          });
          updateAttachedFilesUI();
        }
        break;

      case "error":
        addMessage({
          id: Date.now().toString(),
          role: "assistant",
          content: `⚠️ ${message.text}`,
          timestamp: Date.now(),
        });
        break;
    }

    // Re-enable UI after processing
    if (["messageAdded", "error", "clearHistory"].includes(message.type)) {
      state.isProcessing = false;
      elements.sendButton.disabled = false;
      elements.attachFileBtn.disabled = false;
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
  // Initialize
  init();
})();

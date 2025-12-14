// MessageComponent.js - Handles message rendering, creation, and management
class MessageComponent {
  constructor(stateManager, accessibility) {
    this.stateManager = stateManager;
    this.accessibility = accessibility;
    this.messagesContainer = null;
    this.emptyState = null;
  }

  // Initialize with DOM elements
  init(elements) {
    this.messagesContainer = elements.messagesContainer;
    this.emptyState = elements.emptyState;
  }

  // Add a new message to the UI
  addMessage(message) {
    if (!this.messagesContainer || !this.emptyState) return;

    // Hide empty-state when adding first message
    if (this.emptyState.style.display !== "none") {
      this.emptyState.style.display = "none";
    }

    // Prevent duplicate messages
    if (
      this.stateManager.getState().messages.some((m) => m.id === message.id)
    ) {
      if (message.role === "user") {
        console.log("Duplicate user message ignored:", message.id);
        return;
      }
    }

    const messageElement = this.createMessageElement(message);
    this.messagesContainer.appendChild(messageElement);
    this.stateManager.addMessage(message);
    this.scrollToBottom();

    // Accessibility: Announce new messages
    const isUserMessage = message.role === "user";
    const announcement = isUserMessage
      ? "Your message sent"
      : `AI responded: ${message.content.substring(0, 100)}${
          message.content.length > 100 ? "..." : ""
        }`;
    this.accessibility.announce(
      announcement,
      isUserMessage ? "polite" : "assertive"
    );
  }

  // Create message element
  createMessageElement(message) {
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
        ${this.renderMessageContent(message)}
      </div>
    `;

    return messageDiv;
  }

  // Render message content with support for code blocks
  renderMessageContent(message) {
    if (!message.content) return "";

    // Split content by code blocks and render appropriately
    const parts = this.parseMessageContent(message.content);
    return parts
      .map((part) => {
        if (part.type === "text") {
          return `<div>${this.escapeHtml(part.content).replace(
            /\n/g,
            "<br>"
          )}</div>`;
        } else if (part.type === "code" && part.block) {
          return this.renderCodeBlock(part.block);
        }
        return "";
      })
      .join("");
  }

  // Parse message content for code blocks
  parseMessageContent(content) {
    const parts = [];
    const codeBlockRegex = /```(\w+)?\n([\s\S]+?)```/g;
    let lastIndex = 0;
    let match;

    while ((match = codeBlockRegex.exec(content)) !== null) {
      // Add text before code block
      if (match.index > lastIndex) {
        parts.push({
          type: "text",
          content: content.slice(lastIndex, match.index),
        });
      }

      // Add code block
      const language = match[1]?.trim() || "plaintext";
      const code = match[2].trim();

      parts.push({
        type: "code",
        block: {
          language: language,
          code: code,
          startLine: 1,
          endLine: code.split("\n").length,
          collapsed: code.split("\n").length > 15,
          lineNumbers: code.split("\n").length > 5,
        },
      });

      lastIndex = match.index + match[0].length;
    }

    // Add remaining text
    if (lastIndex < content.length) {
      parts.push({
        type: "text",
        content: content.slice(lastIndex),
      });
    }

    return parts;
  }

  // Render code block
  renderCodeBlock(block) {
    const showLineNumbers =
      block.lineNumbers || block.code.split("\n").length > 5;
    const languageClass = `language-${block.language.toLowerCase()}`;

    let lineNumbersHtml = "";
    if (showLineNumbers) {
      const lineCount = block.code.split("\n").length;
      const startLine = block.startLine || 1;
      lineNumbersHtml = `<div class="line-numbers">${Array.from(
        { length: lineCount },
        (_, i) => `<div>${startLine + i}</div>`
      ).join("")}</div>`;
    }

    // Apply syntax highlighting
    let highlightedCode = this.escapeHtml(block.code);
    if (typeof hljs !== "undefined") {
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

  // Clear all messages and show empty state
  clearMessages() {
    if (!this.messagesContainer || !this.emptyState) return;

    // Remove all message elements but keep empty-state
    const messageElements = this.messagesContainer.querySelectorAll(".message");
    messageElements.forEach((el) => el.remove());

    // Show the empty state
    this.emptyState.style.display = "flex";
    this.stateManager.clearMessages();
  }

  // Scroll to bottom of messages
  scrollToBottom() {
    if (this.messagesContainer) {
      this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
    }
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
window.MessageComponent = MessageComponent;

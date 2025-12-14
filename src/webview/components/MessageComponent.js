// MessageComponent.js - Handles message rendering, creation, and management
console.log("MessageComponent.js script loaded");
class MessageComponent {
  constructor(stateManager, accessibility) {
    this.stateManager = stateManager;
    this.accessibility = accessibility;
    this.messagesContainer = null;
    this.emptyState = null;

    // Throttling for markdown rendering during streaming
    this.renderThrottleMap = new Map(); // messageId -> { buffer, timeoutId, lastRender }
    this.RENDER_THROTTLE_MS = 150; // Render markdown every 150ms during streaming

    // DEBUG: Check library availability at construction time
    console.log("MessageComponent constructor - Library availability:");
    console.log("- marked available:", typeof marked !== "undefined");
    console.log("- hljs available:", typeof hljs !== "undefined");
    if (typeof marked !== "undefined") {
      console.log("- marked version:", marked.version || "unknown");
    }
    if (typeof hljs !== "undefined") {
      console.log("- hljs version:", hljs.version || "unknown");
    }
  }

  // Initialize with DOM elements
  init(elements) {
    this.messagesContainer = elements.messagesContainer;
    this.emptyState = elements.emptyState;

    // DEBUG: Check library availability at init time
    console.log("MessageComponent init - Library availability:");
    console.log("- marked available:", typeof marked !== "undefined");
    console.log("- hljs available:", typeof hljs !== "undefined");
    console.log(
      "- DOM elements ready:",
      !!this.messagesContainer && !!this.emptyState
    );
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
    console.log("=== CREATE MESSAGE ELEMENT START ===");
    console.log(
      "Creating element for message:",
      message.id,
      "role:",
      message.role
    );

    const messageDiv = document.createElement("div");
    messageDiv.className = `message ${message.role} ${message.status}`;
    messageDiv.dataset.messageId = message.id;

    const time = new Date(message.timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    const headerActions =
      message.role === "assistant"
        ? `<button class="action-button" data-action="regenerate" title="Regenerate response">🔄</button>`
        : "";

    const renderedContent = this.renderMessageContent(message);
    console.log("Rendered content HTML:", renderedContent);

    const fullHtml = `
      <div class="message-content">
        <div class="message-header">
          <span>${
            message.role === "user" ? "You" : "Assistant"
          } • ${time}</span>
          ${headerActions}
        </div>
        ${renderedContent}
      </div>
    `;

    console.log("Full message HTML to set:", fullHtml);
    messageDiv.innerHTML = fullHtml;

    // Verify the HTML was set correctly
    console.log("Element innerHTML after setting:", messageDiv.innerHTML);
    console.log(
      "Element contains rendered content:",
      messageDiv.innerHTML.includes(renderedContent)
    );

    console.log("=== CREATE MESSAGE ELEMENT END ===");
    return messageDiv;
  }

  // Render message content with support for code blocks
  renderMessageContent(message) {
    console.log("=== RENDER MESSAGE CONTENT START ===");
    console.log("Message object:", {
      id: message.id,
      role: message.role,
      contentLength: message.content ? message.content.length : 0,
      hasContent: !!message.content,
    });

    if (!message.content) {
      console.log("No content to render, returning empty string");
      return "";
    }

    console.log(
      "Raw message content (first 200 chars):",
      message.content.substring(0, 200)
    );
    console.log(
      "Content contains markdown-like syntax:",
      message.content.includes("**") ||
        message.content.includes("*") ||
        message.content.includes("#") ||
        message.content.includes("-") ||
        message.content.includes("`")
    );

    // Check library availability before rendering
    console.log("Library availability at render time:");
    console.log("- marked available:", typeof marked !== "undefined");
    console.log("- hljs available:", typeof hljs !== "undefined");

    // Log full content for debugging
    console.log("Full message content length:", message.content.length);
    console.log(
      "Full message content (first 500 chars):",
      message.content.substring(0, 500)
    );
    console.log(
      "Full message content (last 500 chars):",
      message.content.substring(Math.max(0, message.content.length - 500))
    );

    // Use marked to render the entire content, which handles code blocks automatically
    const renderedHtml = this.renderMarkdown(message.content);
    console.log("Rendered HTML length:", renderedHtml.length);
    console.log(
      "Rendered HTML preview (first 300 chars):",
      renderedHtml.substring(0, 300)
    );

    const finalHtml = `<div>${renderedHtml}</div>`;
    console.log("Final HTML to insert:", finalHtml);
    console.log("=== RENDER MESSAGE CONTENT END ===");
    return finalHtml;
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

  // Update an existing message (for streaming)
  updateMessage(updatedMessage, isIncremental = false, newContent = null) {
    console.log("=== UPDATE MESSAGE START ===");
    console.log(
      "Updating message:",
      updatedMessage.id,
      "status:",
      updatedMessage.status
    );
    console.log(
      "isIncremental:",
      isIncremental,
      "newContent length:",
      newContent?.length || 0
    );
    console.log("Message content length:", updatedMessage.content?.length || 0);
    console.log(
      "Message content preview:",
      JSON.stringify(updatedMessage.content?.substring(0, 100))
    );

    if (!this.messagesContainer) {
      console.log("No messagesContainer - returning early");
      return;
    }

    // Find the existing message element
    const existingElement = this.messagesContainer.querySelector(
      `[data-message-id="${updatedMessage.id}"]`
    );

    if (!existingElement) {
      console.warn("Message element not found for update:", updatedMessage.id);
      console.log("=== UPDATE MESSAGE END (NOT FOUND) ===");
      return;
    }

    console.log("Found existing message element, updating classes");
    // Update the element classes to reflect new status
    existingElement.className = `message ${updatedMessage.role} ${updatedMessage.status}`;

    // Update the message content
    const contentDiv = existingElement.querySelector(".message-content");
    if (contentDiv) {
      // Find the message body (the part with the actual content)
      const messageBody = contentDiv.querySelector("div:last-child");
      if (messageBody) {
        console.log("Found message body, processing content update");
        if (
          isIncremental &&
          newContent &&
          updatedMessage.status === "streaming"
        ) {
          // Incremental update for streaming - append new content
          console.log("Calling appendIncrementalContent for streaming message");
          this.appendIncrementalContent(
            messageBody,
            newContent,
            updatedMessage.id
          );
        } else {
          // Final render for non-streaming updates or completion
          console.log("Processing non-incremental update");
          if (updatedMessage.status !== "streaming") {
            // Finalize any pending streaming render
            console.log("Finalizing streaming render for completed message");
            this.finalizeStreamingRender(updatedMessage.id);
          }
          // Full re-render for non-streaming updates
          console.log("Performing full re-render");
          const renderedContent = this.renderMessageContent(updatedMessage);
          messageBody.innerHTML = renderedContent;
        }

        // Scroll to bottom for streaming messages
        if (updatedMessage.status === "streaming") {
          console.log("Scrolling to bottom for streaming message");
          this.scrollToBottom();
        }

        console.log("Message content updated successfully");
      } else {
        console.warn("Message body not found in content div");
      }
    } else {
      console.warn("Message content div not found");
    }

    console.log("=== UPDATE MESSAGE END ===");
  }

  // Append incremental content during streaming for better performance
  appendIncrementalContent(messageBody, newContent, messageId) {
    console.log("=== APPEND INCREMENTAL CONTENT START ===");
    console.log(
      "New content to append:",
      JSON.stringify(newContent),
      "for message:",
      messageId
    );
    console.log(
      "Current messageBody textContent length:",
      messageBody.textContent?.length || 0
    );
    console.log(
      "Current messageBody innerHTML length:",
      messageBody.innerHTML?.length || 0
    );

    // Get or create throttle entry for this message
    let throttleEntry = this.renderThrottleMap.get(messageId);
    if (!throttleEntry) {
      throttleEntry = {
        buffer: "",
        fullText: "",
        timeoutId: null,
        lastRender: Date.now(),
      };
      this.renderThrottleMap.set(messageId, throttleEntry);
      console.log("Created new throttle entry for message:", messageId);
    } else {
      console.log(
        "Using existing throttle entry for message:",
        messageId,
        "buffer length:",
        throttleEntry.buffer.length
      );
    }

    // Add new content to buffer and full text
    throttleEntry.buffer += newContent;
    throttleEntry.fullText += newContent;
    console.log(
      "Buffer after adding content:",
      throttleEntry.buffer.length,
      "chars, fullText:",
      throttleEntry.fullText.length,
      "chars"
    );

    // Clear any existing timeout
    if (throttleEntry.timeoutId) {
      console.log("Clearing existing timeout for message:", messageId);
      clearTimeout(throttleEntry.timeoutId);
    }

    // Schedule throttled markdown rendering
    const timeSinceLastRender = Date.now() - throttleEntry.lastRender;
    const delay = Math.max(0, this.RENDER_THROTTLE_MS - timeSinceLastRender);
    console.log(
      "Scheduling throttled render - time since last:",
      timeSinceLastRender,
      "ms, delay:",
      delay,
      "ms"
    );

    throttleEntry.timeoutId = setTimeout(() => {
      console.log(
        "Timeout fired for message:",
        messageId,
        "- calling performThrottledRender"
      );
      this.performThrottledRender(messageBody, messageId);
    }, delay);

    console.log("Incremental content buffered, markdown render scheduled");
    console.log("=== APPEND INCREMENTAL CONTENT END ===");
  }

  // Perform throttled markdown rendering
  performThrottledRender(messageBody, messageId) {
    const throttleEntry = this.renderThrottleMap.get(messageId);
    if (!throttleEntry || !throttleEntry.buffer) {
      console.log("=== PERFORM THROTTLED RENDER SKIPPED ===");
      console.log("No throttle entry or empty buffer for message:", messageId);
      return;
    }

    console.log("=== PERFORM THROTTLED RENDER START ===");
    console.log("Rendering markdown for message:", messageId);
    console.log("Buffer length:", throttleEntry.buffer.length, "chars");
    console.log(
      "Buffer content preview:",
      JSON.stringify(throttleEntry.buffer.substring(0, 100))
    );

    // Get current content and render markdown
    const currentText = throttleEntry.fullText;
    console.log("Current fullText length:", currentText.length, "chars");
    console.log(
      "Current innerHTML length:",
      messageBody.innerHTML?.length || 0,
      "chars"
    );

    console.log("Calling renderMarkdown with text length:", currentText.length);
    const renderedHtml = this.renderMarkdown(currentText);
    console.log("renderMarkdown returned HTML length:", renderedHtml.length);

    // Update DOM with rendered markdown
    console.log("Setting innerHTML with rendered markdown");
    messageBody.innerHTML = renderedHtml;
    console.log("innerHTML set successfully");

    // Update throttle tracking
    throttleEntry.lastRender = Date.now();
    throttleEntry.buffer = ""; // Clear buffer after rendering
    throttleEntry.timeoutId = null;

    console.log(
      "Throttled markdown render completed - buffer cleared, timeout cleared"
    );
    console.log("=== PERFORM THROTTLED RENDER END ===");
  }

  // Finalize streaming render - render any remaining buffered content immediately
  finalizeStreamingRender(messageId) {
    console.log("=== FINALIZE STREAMING RENDER START ===");
    console.log("Finalizing render for message:", messageId);

    // Find the message element
    const messageElement = this.messagesContainer?.querySelector(
      `[data-message-id="${messageId}"]`
    );
    if (!messageElement) {
      console.warn("Message element not found for finalization:", messageId);
      return;
    }

    const messageBody = messageElement.querySelector(
      ".message-content div:last-child"
    );
    if (!messageBody) {
      console.warn("Message body not found for finalization:", messageId);
      return;
    }

    // Clear any pending throttled render
    const throttleEntry = this.renderThrottleMap.get(messageId);
    if (throttleEntry?.timeoutId) {
      clearTimeout(throttleEntry.timeoutId);
    }

    // Perform immediate final render
    const currentText = throttleEntry
      ? throttleEntry.fullText
      : messageBody.textContent || "";
    const renderedHtml = this.renderMarkdown(currentText);
    messageBody.innerHTML = renderedHtml;

    // Clean up throttle entry
    this.renderThrottleMap.delete(messageId);

    console.log("Streaming render finalized");
    console.log("=== FINALIZE STREAMING RENDER END ===");
  }

  // Scroll to bottom of messages
  scrollToBottom() {
    if (this.messagesContainer) {
      this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
    }
  }

  // Clear all messages and show empty state
  clearMessages() {
    if (!this.messagesContainer || !this.emptyState) return;

    // Clear any pending throttled renders
    this.clearAllThrottledRenders();

    // Remove all message elements but keep empty-state
    const messageElements = this.messagesContainer.querySelectorAll(".message");
    messageElements.forEach((el) => el.remove());

    // Show the empty state
    this.emptyState.style.display = "flex";
    this.stateManager.clearMessages();
  }

  // Clear all pending throttled renders to prevent memory leaks
  clearAllThrottledRenders() {
    console.log("=== CLEAR ALL THROTTLED RENDERS START ===");
    for (const [messageId, throttleEntry] of this.renderThrottleMap) {
      if (throttleEntry.timeoutId) {
        clearTimeout(throttleEntry.timeoutId);
        console.log("Cleared timeout for message:", messageId);
      }
    }
    this.renderThrottleMap.clear();
    console.log("All throttled renders cleared");
    console.log("=== CLEAR ALL THROTTLED RENDERS END ===");
  }

  // Render markdown content to HTML
  renderMarkdown(content) {
    console.log("=== RENDER MARKDOWN START ===");
    console.log("Input content length:", content.length);
    console.log(
      "Input content preview:",
      content.substring(0, 100) + (content.length > 100 ? "..." : "")
    );

    if (typeof marked === "undefined") {
      console.warn("❌ Marked library not loaded, falling back to plain text");
      console.log(
        "Available global variables:",
        Object.keys(window)
          .filter((key) => key.includes("mark") || key.includes("hljs"))
          .join(", ")
      );
      const fallback = this.escapeHtml(content).replace(/\n/g, "<br>");
      console.log("Fallback HTML:", fallback.substring(0, 200) + "...");
      console.log("=== RENDER MARKDOWN END (FALLBACK) ===");
      return fallback;
    }

    if (typeof hljs === "undefined") {
      console.warn(
        "❌ Highlight.js library not loaded, falling back to plain text"
      );
      console.log(
        "Available global variables:",
        Object.keys(window)
          .filter((key) => key.includes("mark") || key.includes("hljs"))
          .join(", ")
      );
      const fallback = this.escapeHtml(content).replace(/\n/g, "<br>");
      console.log("Fallback HTML:", fallback.substring(0, 200) + "...");
      console.log("=== RENDER MARKDOWN END (FALLBACK) ===");
      return fallback;
    }

    console.log(
      "✅ Both libraries available, proceeding with markdown rendering"
    );

    try {
      // Configure marked with sanitization for security
      console.log("Configuring marked options...");

      // Helper function for HTML escaping
      const escapeHtml = (str) => {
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
      };

      const renderer = new marked.Renderer();
      console.log("Created custom renderer");

      // Custom renderer for code blocks to ensure proper highlighting
      renderer.code = function (token) {
        // Handle both old and new Marked.js API
        let code, language;
        if (typeof token === "object" && token !== null) {
          // New API: token is an object
          code = token.text || "";
          language = token.lang || "";
        } else {
          // Old API: parameters passed directly
          code = arguments[0] || "";
          language = arguments[1] || "";
        }

        console.log(
          `Rendering code block: lang=${language}, code type=${typeof code}, length=${
            code?.length || "N/A"
          }`
        );

        // Ensure code is a string
        const codeStr = typeof code === "string" ? code : String(code || "");
        const validLang =
          language && hljs.getLanguage(language) ? language : "plaintext";
        console.log(`Using language: ${validLang}`);

        try {
          const highlighted = hljs.highlight(codeStr, {
            language: validLang,
            ignoreUnescapedHTML: true, // Suppress security warnings for controlled content
          }).value;
          const result = `<pre><code class="hljs language-${validLang}">${highlighted}</code></pre>`;
          console.log("Code block rendered successfully");
          return result;
        } catch (error) {
          console.error("Highlight.js error:", error);
          // Fallback to plain text
          const escaped = escapeHtml(codeStr);
          return `<pre><code class="hljs language-${validLang}">${escaped}</code></pre>`;
        }
      };

      // Configure marked options
      console.log("Setting marked options...");
      const options = {
        renderer: renderer,
        highlight: (code, lang) => {
          console.log(
            `Highlight function called: lang=${lang}, code type=${typeof code}, length=${
              code?.length || "N/A"
            }`
          );
          const codeStr = typeof code === "string" ? code : String(code || "");
          const validLang = lang && hljs.getLanguage(lang) ? lang : "plaintext";
          console.log(`Highlighting with language: ${validLang}`);
          try {
            return hljs.highlight(codeStr, {
              language: validLang,
              ignoreUnescapedHTML: true, // Suppress security warnings for controlled content
            }).value;
          } catch (error) {
            console.error("Highlight.js error in highlight function:", error);
            return escapeHtml(codeStr);
          }
        },
        langPrefix: "hljs language-",
        pedantic: false,
        gfm: true,
        breaks: true,
        sanitize: true, // Enable HTML sanitization
        smartLists: true,
        smartypants: false,
        xhtml: false,
      };
      console.log("Marked options configured successfully");

      console.log("Calling marked.parse()...");
      const result = marked.parse(content, options);
      console.log("Marked completed successfully");
      console.log("Output length:", result.length);
      console.log(
        "Output preview:",
        result.substring(0, 200) + (result.length > 200 ? "..." : "")
      );

      // Check if the output contains expected HTML tags
      const hasHtmlTags = /<[^>]*>/.test(result);
      const hasBoldTags = /<strong>|<b>/.test(result);
      const hasEmTags = /<em>|<i>/.test(result);
      const hasHeadingTags = /<h[1-6]>/.test(result);
      console.log("HTML analysis:", {
        hasHtmlTags,
        hasBoldTags,
        hasEmTags,
        hasHeadingTags,
        containsPlainMarkdown:
          result.includes("**") || result.includes("*") || result.includes("#"),
      });

      console.log("=== RENDER MARKDOWN END (SUCCESS) ===");
      return result;
    } catch (error) {
      console.error("❌ Markdown rendering failed:", error);
      console.error("Error stack:", error.stack);
      const fallback = this.escapeHtml(content).replace(/\n/g, "<br>");
      console.log("Using fallback HTML:", fallback.substring(0, 200) + "...");
      console.log("=== RENDER MARKDOWN END (ERROR) ===");
      return fallback;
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
// Export for use in other components
console.log("MessageComponent loaded and assigned to window");
window.MessageComponent = MessageComponent;

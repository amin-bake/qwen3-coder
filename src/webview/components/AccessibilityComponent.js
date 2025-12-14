// AccessibilityComponent.js - Accessibility utilities and screen reader support
console.log("AccessibilityComponent.js script loaded");
class AccessibilityComponent {
  constructor() {
    this.srAnnouncementsElement = null;
  }

  // Initialize with DOM elements
  init(elements) {
    this.srAnnouncementsElement = elements.srAnnouncements;
  }

  // Announce messages to screen readers
  announce(message, priority = "polite") {
    if (this.srAnnouncementsElement) {
      this.srAnnouncementsElement.setAttribute("aria-live", priority);
      this.srAnnouncementsElement.textContent = message;
      // Clear after announcement
      setTimeout(() => {
        if (this.srAnnouncementsElement) {
          this.srAnnouncementsElement.textContent = "";
        }
      }, 1000);
    }
  }

  // Focus management
  focusElement(element, delay = 0) {
    if (delay > 0) {
      setTimeout(() => element.focus(), delay);
    } else {
      element.focus();
    }
  }

  // Focus trapping for modals/dialogs
  trapFocus(container, event) {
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
  }

  // Generate unique IDs for ARIA relationships
  generateId(prefix = "id") {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  // Set up ARIA relationships
  setAriaRelationship(element, relationship, targetId) {
    element.setAttribute(`aria-${relationship}`, targetId);
  }

  // Update live region content
  updateLiveRegion(element, content, priority = "polite") {
    element.setAttribute("aria-live", priority);
    element.textContent = content;
  }
}

// Export for use in other components
// Export for use in other components
console.log("AccessibilityComponent loaded and assigned to window");
window.AccessibilityComponent = AccessibilityComponent;

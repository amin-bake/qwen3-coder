# Qwen3 Coder - Production Features Guide

## Overview

This extension provides production-grade AI coding assistance with a modern chat interface, similar to GitHub Copilot's agentic mode. It includes advanced features for professional development workflows.

## Core Features

### 1. Interactive Chat Panel

**Access**: Click the Qwen3 icon in Activity Bar or press `Ctrl+Shift+Q`

The chat panel provides a Copilot-style interface with:

- **Real-time conversations** with the AI assistant
- **Automatic context awareness** - includes code from your active editor
- **File attachments** - attach multiple files for comprehensive analysis
- **Code block actions** - copy or apply code snippets with one click
- **Persistent history** - conversations saved across VS Code sessions
- **Quick suggestions** - pre-built prompts for common tasks

**Best Practices**:

- Start with quick suggestions for common tasks
- Attach relevant files when asking about cross-file dependencies
- Use "Explain Code" for understanding complex logic
- Use "Find Bugs" to identify potential issues

### 2. Context-Aware Assistance

The AI automatically includes:

- Current file content and language
- Selected code (if any)
- Attached file contents
- Workspace structure (when relevant)

**Example Usage**:

```
User: "Optimize this function"
AI: [Analyzes selected function + surrounding code + file context]
```

### 3. Code Actions

#### Apply Code

- Inserts AI-generated code at your cursor position
- Creates new file if no editor is open
- Preserves formatting and indentation

#### Copy Code

- Copies code to clipboard
- Includes syntax highlighting information

### 4. Inline Completions (Experimental)

**Enable**: Set `qwen3.enableInlineCompletions` to `true`

Features:

- Real-time code suggestions as you type
- Context-aware based on surrounding code
- Throttled to prevent excessive API calls
- Language-specific completions

**Note**: This feature is experimental and may impact performance. API usage will increase.

### 5. Command Palette Actions

All available commands:

- `Qwen3: Open Chat` - Open the chat panel
- `Qwen3: Ask Qwen3 a Question` - Quick question dialog
- `Qwen3: Get Inline Suggestion` - Get suggestion at cursor
- `Qwen3: Explain Selected Code` - Explain selection
- `Qwen3: Fix Selected Code` - Fix bugs in selection
- `Qwen3: Generate Code` - Generate from description
- `Qwen3: Search Workspace` - Natural language workspace search
- `Qwen3: Run Terminal Command` - AI-assisted terminal commands

### 6. Context Menu Integration

Right-click on code to access:

- Explain Selected Code
- Fix Selected Code
- Get Inline Suggestion

Available for: JavaScript, TypeScript, Python, Java, C++, Go

## Configuration

### Essential Settings

```json
{
  "qwen3.apiKey": "your-api-key-here",
  "qwen3.model": "qwen/qwen3-coder:free",
  "qwen3.temperature": 0.7,
  "qwen3.maxTokens": 2000
}
```

### Performance Settings

```json
{
  "qwen3.cacheEnabled": true,
  "qwen3.cacheTTL": 300,
  "qwen3.rateLimitDelay": 1000,
  "qwen3.contextWindow": 5
}
```

### Feature Toggles

```json
{
  "qwen3.enableLogging": true,
  "qwen3.enableInlineCompletions": false
}
```

## Advanced Usage

### Multi-File Analysis

1. Open chat panel
2. Type your question
3. Click "📎 Attach File" button
4. Repeat for multiple files
5. Send message

The AI will analyze all attached files together.

### Code Generation Workflow

1. Describe what you need: "Create a React component for a user profile card"
2. Review the generated code in chat
3. Click "Apply" to insert into your editor
4. Make adjustments as needed
5. Ask follow-up questions for refinements

### Debugging Workflow

1. Select problematic code
2. Right-click → "Fix Selected Code"
3. Review suggested fixes in chat
4. Apply fixes or ask for alternatives
5. Use "Explain Code" to understand the issue

### Code Review Workflow

1. Select code for review
2. Ask in chat: "Review this code for best practices and potential issues"
3. Get comprehensive feedback
4. Apply suggested improvements

## Performance Optimization

### Caching

- Responses are cached for repeated queries
- Default TTL: 5 minutes
- Reduces API calls and improves response time

### Rate Limiting

- Default delay: 1 second between calls
- Prevents API rate limit errors
- Configurable per your API plan

### Context Window

- Limits number of files in context
- Reduces token usage
- Improves response relevance

## Best Practices

### 1. Be Specific

❌ "Fix this"
✅ "Fix the null pointer exception in the getUserData function"

### 2. Provide Context

❌ "How do I do authentication?"
✅ "How do I implement JWT authentication in this Express.js API?" [attach relevant files]

### 3. Iterate

- Start with a general question
- Refine based on responses
- Use follow-up questions

### 4. Use Commands Appropriately

- Use chat for conversations and complex questions
- Use quick commands for immediate actions
- Use inline completions for rapid coding

### 5. Review AI Suggestions

- Always review generated code
- Test thoroughly
- Understand the logic before applying

## Troubleshooting

### Chat Not Opening

- Check if extension is activated
- Reload VS Code window
- Check output panel for errors

### No Responses

- Verify API key is set correctly
- Check internet connection
- Review rate limit settings
- Check API service status

### Slow Responses

- Reduce context window size
- Enable caching
- Increase rate limit delay
- Consider upgrading API plan

### Inline Completions Not Working

- Ensure `enableInlineCompletions` is true
- Check that you're in a supported file type
- Wait 2 seconds between completions
- Disable if impacting performance

## API Usage Guidelines

### Token Management

- Average query: 500-1500 tokens
- With file attachments: 2000-4000 tokens
- Inline completions: 200-500 tokens each

### Cost Optimization

- Enable caching
- Use selective file attachments
- Disable inline completions if not needed
- Use quick commands for simple tasks

## Security & Privacy

### Data Handling

- Code is sent to OpenRouter/Qwen3 API
- Conversations stored locally in VS Code
- No telemetry collected by extension
- Review OpenRouter's privacy policy

### Best Practices

- Don't include sensitive keys/passwords in prompts
- Review code before applying
- Use in compliance with your organization's policies
- Consider using environment variables for sensitive data

## Keyboard Shortcuts Reference

| Action         | Windows/Linux  | macOS         |
| -------------- | -------------- | ------------- |
| Open Chat      | `Ctrl+Shift+Q` | `Cmd+Shift+Q` |
| Ask Question   | `Ctrl+Shift+A` | `Cmd+Shift+A` |
| Inline Suggest | `Ctrl+Shift+I` | `Cmd+Shift+I` |
| Explain Code   | `Ctrl+Shift+E` | `Cmd+Shift+E` |

## Getting Help

1. Check this guide first
2. Review README.md
3. Check output panel for errors
4. Open an issue on GitHub
5. Check OpenRouter documentation

## Upcoming Features

- Streaming responses in chat
- Code diff preview
- Multi-language support in chat
- Custom prompts/templates
- Team collaboration features
- Integration with version control

## Contributing

This is an open-source project. Contributions welcome!

- Report bugs
- Suggest features
- Submit pull requests
- Improve documentation

---

**Version**: 0.1.0  
**Last Updated**: December 2025  
**License**: MIT

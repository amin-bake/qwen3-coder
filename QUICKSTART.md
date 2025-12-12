# 🚀 Quick Start Guide - Qwen3 Coder Extension

## Installation

### Install Locally (For Testing)

```bash
code --install-extension qwen3-coder-0.1.0.vsix
```

### Install from Marketplace (After Publishing)

1. Open VS Code
2. Press `Ctrl+Shift+X` to open Extensions
3. Search for "Qwen3 Coder Assistant"
4. Click Install

## Setup (5 minutes)

### Step 1: Get API Key

1. Go to [OpenRouter.ai](https://openrouter.ai/)
2. Sign up for a free account
3. Navigate to Keys section
4. Create a new API key
5. Copy the key

### Step 2: Configure Extension

1. Open VS Code Settings: `Ctrl+,`
2. Search for "qwen3"
3. Paste your API key in `Qwen3: Api Key`
4. (Optional) Adjust other settings to your preference

### Step 3: Open Chat

1. Click the 🤖 Qwen3 icon in the Activity Bar (left sidebar)
   - Or press `Ctrl+Shift+Q`
2. You'll see the chat panel open

## First Use - Try These!

### 1. Ask a Question

Type in chat:

```
What are the best practices for error handling in TypeScript?
```

### 2. Explain Code

1. Open any code file
2. Select some code
3. Right-click → "Explain Selected Code"
4. View explanation in chat

### 3. Generate Code

Type in chat:

```
Create a React component for a login form with email and password fields
```

Click "Apply" on the generated code!

### 4. Fix Code

1. Select buggy code
2. Right-click → "Fix Selected Code"
3. Review and apply the fix

### 5. Attach Files for Context

1. Open a file you want to discuss
2. Click "📎 Attach File" in chat
3. Ask questions about that file

## Keyboard Shortcuts

| Action         | Shortcut       |
| -------------- | -------------- |
| Open Chat      | `Ctrl+Shift+Q` |
| Ask Question   | `Ctrl+Shift+A` |
| Inline Suggest | `Ctrl+Shift+I` |
| Explain Code   | `Ctrl+Shift+E` |

## Common Use Cases

### Debugging

```
1. Select problematic code
2. Press Ctrl+Shift+E
3. Ask: "Why is this code not working?"
4. Get detailed explanation + fix
```

### Learning

```
1. Select unfamiliar code
2. Press Ctrl+Shift+E
3. Get line-by-line explanation
```

### Code Review

```
1. Attach files in chat
2. Ask: "Review this code for best practices"
3. Get comprehensive feedback
```

### Refactoring

```
1. Select code to improve
2. Ask in chat: "Refactor this to be more maintainable"
3. Apply suggested improvements
```

## Tips for Best Results

### ✅ Do

- Be specific in your questions
- Attach relevant files for context
- Use follow-up questions to clarify
- Review generated code before applying
- Test code after applying

### ❌ Don't

- Ask overly broad questions
- Apply code without reviewing
- Include sensitive data in prompts
- Exceed your API rate limits
- Forget to save your work

## Troubleshooting

### Chat Panel Not Opening?

- Reload VS Code: `Ctrl+Shift+P` → "Reload Window"
- Check if extension is enabled
- Look for errors in Output panel

### Not Getting Responses?

1. Check API key is set correctly
2. Verify internet connection
3. Check OpenRouter service status
4. Review rate limit settings

### Slow Responses?

1. Reduce `Context Window` in settings
2. Enable caching: `qwen3.cacheEnabled: true`
3. Check your internet speed
4. Consider upgrading API plan

## Advanced Features

### Enable Inline Completions (Experimental)

```json
{
  "qwen3.enableInlineCompletions": true
}
```

Get real-time code suggestions as you type!

### Adjust Creativity

```json
{
  "qwen3.temperature": 0.3  // More focused
  "qwen3.temperature": 1.0  // More creative
}
```

### Increase Response Length

```json
{
  "qwen3.maxTokens": 4000 // Longer responses
}
```

## Getting Help

1. **Documentation**: Check `FEATURES.md` for detailed guide
2. **Issues**: Report bugs on GitHub
3. **Chat**: Ask the AI itself! "How do I use file attachments?"

## What's Next?

### Try These Commands

- `Qwen3: Generate Code` - Generate from description
- `Qwen3: Search Workspace` - Natural language search
- `Qwen3: Run Terminal Command` - AI terminal help

### Explore Settings

- Open Settings → Search "qwen3"
- Customize temperature, tokens, caching
- Enable/disable features

### Join Community

- Star the GitHub repo
- Report issues and suggestions
- Share your experience

## Ready to Publish?

See `PUBLISHING.md` for complete publishing guide.

---

**Enjoy coding with AI assistance!** 🎉

Need help? Open the chat and ask: "How can you help me code better?"

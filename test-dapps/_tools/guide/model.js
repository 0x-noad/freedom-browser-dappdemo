// The scripted model behind the guide's Freedom Agent: an Ollama-shaped local
// server that answers a handful of commands with the tool call each names, so
// the Agent's own screens (its approvals, the tabs it holds, its log) can be
// tested without a model or an account. It understands nothing else.

'use strict';

const http = require('node:http');

const MODEL = 'guide-script';
const HELP =
  'I am the guide’s script, not a model. Say: "list files", "read a file", "add a file", "hold safe", "hold files", "hold prompts", "hold swarm" or "hold radicle".';

function text(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('');
}

/** The tool results the model has seen since the user last spoke. */
function sinceUser(messages) {
  const last = messages.findLastIndex((m) => m?.role === 'user');
  return {
    prompt: text(messages[last]?.content).toLowerCase(),
    results: messages
      .slice(last + 1)
      .filter((m) => m?.role === 'tool')
      .map((m) => text(m.content)),
  };
}

function firstTextFile(result) {
  const start = result.indexOf('{');
  try {
    const { items } = JSON.parse(result.slice(start, result.lastIndexOf('}') + 1));
    return items.find((i) => /^(text\/|application\/json)/.test(i.type)) || items[0] || null;
  } catch {
    return null;
  }
}

/**
 * What the script answers: { say } or { call: [tool, args] }.
 * @param {{ messages: object[], tools: string[], url: (label: string) => string }} input
 */
function decide({ messages, tools, url }) {
  const { prompt, results } = sinceUser(messages);
  const last = results.at(-1) || '';
  const has = (tool) => tools.includes(tool);
  const need = (tool, args) =>
    has(tool)
      ? { call: [tool, args] }
      : {
          say: `I have no ${tool} tool. Turn the matching Freedom Agent switch on, then start a new chat.`,
        };

  const hold = prompt.match(/\bhold (safe|files|prompts|swarm|radicle)\b/);
  if (hold) {
    if (!results.length) return need('browser_create_tab', { url: url(hold[1]) });
    return { say: `I opened ${hold[1]} and hold that tab. Switch to it and use its buttons.` };
  }
  if (/\bread\b/.test(prompt)) {
    if (!results.length)
      return need('dapp_files_list', { types: ['text/*', 'image/*', 'application/json'] });
    if (results.length === 1) {
      const f = firstTextFile(last);
      return f
        ? need('dapp_files_read', { author: f.author, name: f.name })
        : { say: `Nothing to read. The list said: ${last.slice(0, 200)}` };
    }
    return { say: `I read it: ${last.slice(0, 300)}` };
  }
  if (/\blist\b/.test(prompt)) {
    if (!results.length)
      return need('dapp_files_list', { types: ['text/*', 'image/*', 'application/json'] });
    return { say: `The shared folder holds: ${last.slice(0, 600)}` };
  }
  if (/\badd\b/.test(prompt)) {
    if (!results.length)
      return need('dapp_files_add', {
        name: 'from-agent.txt',
        type: 'text/plain',
        text: `Added by the guide's script at ${new Date().toISOString()}.\n`,
      });
    return { say: `The add answered: ${last.slice(0, 300)}` };
  }
  return { say: HELP };
}

function startModel({ url, port = 0 }) {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/api/tags') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ models: [{ name: MODEL }] }));
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      /* answered as an empty conversation */
    }
    const tools = (body.tools || []).map((t) => t?.function?.name || t?.name).filter(Boolean);
    const answer = decide({ messages: body.messages || [], tools, url });
    const message = answer.call
      ? {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: `call_${Date.now()}`,
              type: 'function',
              function: { name: answer.call[0], arguments: JSON.stringify(answer.call[1]) },
            },
          ],
        }
      : { role: 'assistant', content: answer.say };
    const reason = answer.call ? 'tool_calls' : 'stop';
    const envelope = { id: `guide_${Date.now()}`, created: 1, model: MODEL };
    if (body.stream === false) {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          ...envelope,
          object: 'chat.completion',
          choices: [{ index: 0, message, finish_reason: reason }],
        })
      );
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunk = (delta, finish = null) =>
      res.write(
        `data: ${JSON.stringify({ ...envelope, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      );
    chunk(message);
    chunk({}, reason);
    res.end('data: [DONE]\n\n');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () =>
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
        stop: () => {
          server.closeAllConnections?.();
          server.close();
        },
      })
    );
  });
}

module.exports = { startModel, decide, MODEL };

import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  agent,
  agentSystemMessage,
  tools,
  runTool
} from './agent.js';

import { getChat, addMessage } from './chat-store.js';

const fastify = new Fastify({ logger: true });

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
fastify.register(fastifyStatic, {
  root: path.join(__dirname, '../', 'public'),
  prefix: '/public/'
})

fastify.post('/message', async (request, reply) => {

  const { message, chatId } = request.body;
  const history = getChat(chatId);

  console.log('[REQUEST] POST /message');
  console.log('[REQUEST] chatId:', chatId);
  console.log('[REQUEST] user message:', message);

  reply.raw.setHeader('Access-Control-Allow-Origin', '*');
  reply.raw.setHeader('Content-Type', 'text/plain; charset=utf-8');
  reply.raw.setHeader('Transfer-Encoding', 'chunked');
  reply.raw.flushHeaders?.();

  const messages = [
    { role: 'system', content: agentSystemMessage },
    ...history,
    { role: 'user', content: message }
  ];

  addMessage(chatId, { role: 'user', content: message });

  let assistantText = '';
  let shouldContinue = true;
  let iterationCount = 0;
  const MAX_ITERATIONS = 3;

  while (shouldContinue && iterationCount < MAX_ITERATIONS) {
    iterationCount++;

    /* =========================
       Stream response
    ========================= */
    const stream = await agent.chat.completions.create({
      model: 'deepseek-chat',
      stream: true,
      messages,
      tools,
      tool_choice: 'auto'
    });

    let chunkText = '';
    let toolCalls = [];
    let finishReason = null;

    for await (const chunk of stream) {
      const choice = chunk.choices?.[0];
      const delta = choice?.delta;
      finishReason = choice?.finish_reason;

      if (delta?.content) {
        chunkText += delta.content;

        if (!chunkText.includes('<｜DSML｜') && !chunkText.includes('function_calls')) {
          reply.raw.write(delta.content);
        }
      }

      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          if (!toolCalls[tc.index]) {
            toolCalls[tc.index] = {
              id: tc.id || '',
              type: 'function',
              function: { name: '', arguments: '' }
            };
          }

          if (tc.id) toolCalls[tc.index].id = tc.id;
          if (tc.function?.name) toolCalls[tc.index].function.name += tc.function.name;
          if (tc.function?.arguments) toolCalls[tc.index].function.arguments += tc.function.arguments;
        }
      }
    }

    let cleanText = chunkText
      .replace(/<｜DSML｜.*?｜DSML｜>/gs, '')
      .replace(/<｜DSML｜.*$/s, '') // На случай незакрытого тега
      .trim();

    console.log('[LLM] finish_reason:', finishReason);
    if (cleanText) console.log('[LLM] assistant text:', cleanText.slice(0, 200) + (cleanText.length > 200 ? '...' : ''));
    if (toolCalls.length) {
      console.log('[LLM] tool_calls from model:', toolCalls.length);
      toolCalls.forEach((tc, i) => {
        if (tc && tc.function?.name) {
          console.log(`  [LLM]   #${i + 1} tool="${tc.function.name}" args=${typeof tc.function.arguments === 'string' ? tc.function.arguments.slice(0, 120) + (tc.function.arguments.length > 120 ? '...' : '') : tc.function.arguments}`);
        }
      });
    }

    const validToolCalls = toolCalls.filter(tc => tc && tc.id && tc.function.name);

    /* =========================
       Execute tools
    ========================= */
    if (validToolCalls.length > 0) {
      console.log(`[MCP] Executing ${validToolCalls.length} tool call(s)...`);

      messages.push({
        role: 'assistant',
        content: cleanText || null,
        tool_calls: validToolCalls
      });

      for (const call of validToolCalls) {
        const args = call.function.arguments;
        const argsPreview = typeof args === 'string' ? args.slice(0, 200) + (args.length > 200 ? '...' : '') : JSON.stringify(args);
        console.log(`[MCP] Calling tool: "${call.function.name}"`);
        console.log(`[MCP]    arguments: ${argsPreview}`);

        try {
          const result = await runTool({
            name: call.function.name,
            arguments: JSON.parse(call.function.arguments)
          });

          const resultContent = typeof result === 'string' ? result : JSON.stringify(result);
          const resultPreview = resultContent.length > 300 ? resultContent.slice(0, 300) + '...' : resultContent;
          console.log(`[MCP] Tool "${call.function.name}" returned (length ${resultContent.length}):`, resultPreview);

          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: resultContent
          });
        } catch (error) {
          console.error(`[MCP] Tool "${call.function.name}" error:`, error.message);
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify({
              error: error.message,
              details: 'Internal error'
            })
          });
        }
      }

      shouldContinue = true;

      if (cleanText && cleanText.length > 0) {
        assistantText += cleanText + ' ';
      }
    } else {
      if (cleanText && cleanText.length > 0) {
        assistantText += cleanText;
      }

      if (finishReason === 'stop') {
        shouldContinue = false;
      } else if (finishReason === 'tool_calls') {
        console.warn('⚠ DeepSeek returned tool_calls finish reason but no valid tool calls found');
        shouldContinue = false;
      } else {
        shouldContinue = false;
      }
    }
  }

  if (iterationCount >= MAX_ITERATIONS) {
    const warningMsg = '\n\n[Iterations limit]';
    reply.raw.write(warningMsg);
    assistantText += warningMsg;
  }

  reply.raw.end();

  addMessage(chatId, {
    role: 'assistant',
    content: assistantText.trim()
  });
});

await fastify.listen({ host: '127.0.0.1' , port: 3000 }, (err, address) => {
  console.log(`Server started on ${address}\n Page: ${address}/public/index.html`);
});
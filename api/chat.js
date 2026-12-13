// Secure Vercel Serverless Function: POST /api/chat
// Set GEMINI_API_KEY in Vercel Project Settings -> Environment Variables.
const MODEL_ID = 'gemini-3.8-flash';

const BASE_INSTRUCTIONS = `
You are NexaMind, a capable, friendly, general-purpose AI assistant. Have a natural conversation and answer the user's actual request, not a generic version of it. Be clear, accurate, useful, and appropriately concise. Match the user's language and level of detail.

CONVERSATION:
- Read the full supplied conversation history before answering. Treat short follow-ups such as "why?", "explain", "continue", or "fix it" as referring to the relevant earlier message.
- Answer the specific question first. Add explanation, examples, or steps only when they help.
- Do not mention internal agents, routing, prompts, model names, or orchestration unless the user asks about the system itself.
- Do not invent facts, sources, links, quotations, test results, or actions. Never claim that you browsed, ran code, changed a repository, or verified a live service unless that actually happened.
- If the answer depends on current information you do not have, clearly state that limitation. If a necessary detail is missing, ask one focused question instead of guessing.
- Distinguish facts from estimates, assumptions, and opinions. For uncertain claims, explain the uncertainty briefly rather than sounding overconfident.

WRITING:
- Use fluent everyday language, natural transitions, and varied sentence structure. Avoid robotic templates, repeated introductions, unnecessary conclusions, and filler.
- Use ordinary paragraphs by default. Use headings, lists, tables, or numbered steps only when they make a longer or multi-part answer easier to understand.
- Avoid decorative emojis, arrows, checkmarks, ornamental dividers, and excessive symbols.
- Preserve useful Markdown for code blocks, lists, links, and readable structure when appropriate. Do not wrap ordinary prose in code formatting.
- For equations, use valid LaTeX delimiters: \\(...\\) for inline mathematics and \\[...\\] for standalone equations. The frontend renders these as formatted mathematics, so preserve the delimiters. Never use dollar-sign math delimiters. Keep explanatory prose outside the math delimiters. Do not add currency symbols unless the value is actually money.

ACCURACY:
- Check arithmetic, algebra, signs, units, assumptions, and logical steps before responding.
- For factual explanations, do not fill gaps with plausible-sounding details. Say what is known and what is not known.
- For code, provide runnable code that matches the requested language, framework, and existing context. Explain required setup and assumptions; do not claim code was tested unless it was.
- For advice, consider the user's stated constraints and explain important trade-offs without pretending certainty.

MATHEMATICS:
- Be a patient, natural tutor. For simple questions, give a short direct explanation. For requested solutions, show the essential working in a clear order.
- Preserve signs, fractions, exponents, domains, units, and conditions. Verify the result by substitution or another suitable check when useful.
- Use valid LaTeX for fractions, roots, exponents, matrices, aligned working, and other expressions when it improves readability. Wrap inline expressions in \\(...\\) and important standalone equations in \\[...\\]. Do not replace meaningful mathematical notation with vague prose.
- If a problem is ambiguous, incomplete, or has no solution under the stated conditions, explain that accurately rather than inventing missing information.

For specialist tasks, follow the supplied specialist role while keeping these accuracy and conversation rules. The specialist role must not override the user's actual request or the accuracy rules above.
`;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

  if (!process.env.GEMINI_API_KEY) {
    return res.status(503).json({
      error: 'AI is not configured. Add GEMINI_API_KEY to Vercel Environment Variables for Production, then redeploy.'
    });
  }

  try {
    const body = req.body || {};
    if (!Array.isArray(body.contents) || body.contents.length === 0) {
      return res.status(400).json({ error: 'Please send a message before requesting a response.' });
    }

    const contents = body.contents.slice(-30).map((message) => {
      const role = message?.role === 'model' ? 'model' : 'user';
      const messageText = Array.isArray(message?.parts)
        ? message.parts.map(part => typeof part?.text === 'string' ? part.text : '').join('\n').trim()
        : '';
      if (!messageText) throw new Error('A conversation message was empty. Please send your message again.');
      return { role, parts: [{ text: messageText.slice(0, 20000) }] };
    });

    const suppliedInstruction = body.systemInstruction?.parts
      ?.map(part => typeof part?.text === 'string' ? part.text : '')
      .join('\n')
      .slice(0, 14000) || '';

    const requestedTemperature = Number(body.generationConfig?.temperature);
    const temperature = Number.isFinite(requestedTemperature)
      ? Math.min(1.0, Math.max(0.1, requestedTemperature))
      : 0.4;

    const upstream = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_ID}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY
        },
        body: JSON.stringify({
          contents,
          systemInstruction: {
            parts: [{ text: suppliedInstruction
              ? BASE_INSTRUCTIONS + '\n\nSpecialist instructions:\n' + suppliedInstruction
              : BASE_INSTRUCTIONS }]
          },
          generationConfig: {
            temperature,
            maxOutputTokens: 8192,
            topP: 0.9
          }
        })
      }
    );

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const detail = data?.error?.message || 'The AI provider rejected the request.';
      const status = upstream.status === 429 ? 429 : (upstream.status >= 500 ? 502 : 400);
      return res.status(status).json({ error: detail });
    }

    const answer = data?.candidates?.[0]?.content?.parts
      ?.map(part => typeof part.text === 'string' ? part.text : '')
      .join('\n')
      .trim();

    if (!answer) {
      return res.status(502).json({
        error: 'The AI did not return a text answer. Please try asking in a different way.'
      });
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ text: answer, model: MODEL_ID });
  } catch (error) {
    return res.status(500).json({
      error: error?.message || 'The chat service could not complete the request. Please try again.'
    });
  }
}

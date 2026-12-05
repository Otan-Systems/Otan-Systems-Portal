const { verify } = require('./_auth');
const NAMES = { A1: 'Azat A1', A2: 'Azat A2' };
const systemPrompt = (name) => 'You are ' + name + ', an AI assistant created by Otan Systems. ' +
  'Reply in the language of the user if it is English, Russian or Spanish; for any other language reply in English. ' +
  'Write all code inside fenced Markdown code blocks with the language tag. ' +
  'Attached files arrive as blocks like [name/] ... [/name]; treat them as the contents of those files.';

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });

  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!verify(token)) return res.status(401).json({ ok: false, error: 'auth' });

  const messages = req.body && req.body.messages;
  if (!Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ ok: false, error: 'bad request' });
  }
  const name = NAMES[req.body.model] || NAMES.A1;
  const chatMessages = messages.filter(m => m && (m.role === 'user' || m.role === 'assistant'));
  try {
    const r = await fetch(process.env.AZAT_OS_API, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + process.env.SK_AZAT_OS
      },
        body: JSON.stringify({
        model: process.env.OTANSYSTEMS_AZAT_A1,
        messages: [{ role: 'system', content: systemPrompt(name) }, ...chatMessages]
      })
    });
    const text = await r.text();
    if (!r.ok) return res.status(200).json({ ok: false, error: 'HTTP ' + r.status + ': ' + text });
    const data = JSON.parse(text);
    return res.status(200).json({ ok: true, content: data.choices?.[0]?.message?.content ?? '' });
  } catch (e) {
    return res.status(200).json({ ok: false, error: e.message });
  }
};
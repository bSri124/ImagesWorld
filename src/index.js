export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/api/generate') {
      try {
        const { prompt, provider = 'gemini' } = await request.json();
        if (!prompt) {
          return Response.json({ error: 'Prompt is required' }, { status: 400 });
        }

        let imageDataUrl;

        if (provider === 'gemini') {
          if (!env.GEMINI_API_KEY) {
            throw new Error('GEMINI_API_KEY is missing in Worker Settings > Variables and Secrets.');
          }
          const geminiUrl = 'https://googleapis.com' + env.GEMINI_API_KEY;
          const res = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              instances: [{ prompt }],
              parameters: { sampleCount: 1, outputOptions: { mimeType: 'image/jpeg' } },
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error?.message || 'Gemini API error');
          const b64 = data.predictions[0].bytesBase64Encoded;
          imageDataUrl = `data:image/jpeg;base64,${b64}`;
        } 
        else if (provider === 'pollinations') {
          const encoded = encodeURIComponent(prompt);
          const seed = Math.floor(Math.random() * 1000000);
          const pollUrl = 'https://pollinations.ai' + encoded + '?nologo=true&seed=' + seed;
          const imgRes = await fetch(pollUrl);
          if (!imgRes.ok) throw new Error('Pollinations service busy. Try again.');
          const buf = await imgRes.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = '';
          for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          imageDataUrl = `data:image/jpeg;base64,${btoa(binary)}`;
        } 
        else if (provider === 'openai') {
          if (!env.OPENAI_API_KEY) {
            throw new Error('OPENAI_API_KEY is missing in Worker Settings.');
          }
          const res = await fetch('https://openai.com', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.OPENAI_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ model: 'gpt-image-1', prompt, size: '1024x1024' }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error?.message || 'OpenAI API error');
          imageDataUrl = `data:image/png;base64,${data.data[0].b64_json}`;
        } 
        else if (provider === 'stability') {
          if (!env.STABILITY_API_KEY) {
            throw new Error('STABILITY_API_KEY is missing in Worker Settings.');
          }
          const formData = new FormData();
          formData.append('prompt', prompt);
          formData.append('output_format', 'jpeg');

          const res = await fetch('https://stability.ai', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.STABILITY_API_KEY}`,
              Accept: 'application/json',
            },
            body: formData,
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.errors?.[0] || 'Stability API error');
          imageDataUrl = `data:image/jpeg;base64,${data.image}`;
        }

        return Response.json({ image: imageDataUrl });
      } catch (err) {
        return Response.json({ error: err.message || 'Generation failed' }, { status: 500 });
      }
    }

    // Serve static files from public/ (requires assets binding in wrangler.jsonc)
    return env.ASSETS.fetch(request);
  },
};

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/api/generate') {
      try {
        const { prompt, provider = 'gemini', imageBase64, mimeType, strength = 0.4 } = await request.json();
        if (!prompt) {
          return Response.json({ error: 'Prompt is required' }, { status: 400 });
        }

        let imageDataUrl;

        // 1. CLOUDFLARE WORKERS AI (FLUX.2 Klein 4B - Free Tier Text & Photo Editing)
        if (provider === 'cloudflare') {
          if (!env.AI) {
            throw new Error('Cloudflare AI binding missing. Add "ai": { "binding": "AI" } to wrangler.jsonc.');
          }

          const form = new FormData();
          form.append('steps', '4');

          if (!imageBase64) {
            form.append('prompt', prompt);
          } else {
            // Convert base64 upload into a File/Blob for FLUX.2 Klein image editing
            const binStr = atob(imageBase64);
            const bytes = new Uint8Array(binStr.length);
            for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
            const imageBlob = new Blob([bytes], { type: mimeType || 'image/jpeg' });

            form.append(
              'prompt',
              `Edit this exact image while strictly preserving the person's exact facial features, identity, and key details: ${prompt}`
            );
            form.append('input_image_0', imageBlob, 'input.jpg');
          }

          // Serialize FormData into a Request so Workers AI receives proper multipart headers
          const formReq = new Request('http://localhost', { method: 'POST', body: form });
          const cfRes = await env.AI.run('@cf/black-forest-labs/flux-2-klein-4b', {
            multipart: {
              body: formReq.body,
              contentType: formReq.headers.get('content-type'),
            },
          });

          if (!cfRes || !cfRes.image) {
            throw new Error('Cloudflare FLUX.2 did not return an image. Try again.');
          }
          imageDataUrl = `data:image/jpeg;base64,${cfRes.image}`;
        }


        // 2. HUGGING FACE INFERENCE ROUTER (Free Monthly Credits via HF_TOKEN)
        else if (provider === 'huggingface') {
          if (!env.HF_TOKEN) {
            throw new Error('HF_TOKEN is missing in Cloudflare Worker Settings > Variables and Secrets.');
          }

          const modelId = imageBase64
            ? 'black-forest-labs/FLUX.1-Kontext-dev'
            : 'black-forest-labs/FLUX.1-schnell';

          const hfUrl = new URL('https://huggingface.co');
          hfUrl.pathname = `/hf-inference/models/${modelId}`;

          const hfBody = imageBase64
            ? {
                inputs: imageBase64,
                parameters: {
                  prompt: `Edit this photo while strictly preserving the person's exact face, identity, and key details: ${prompt}`,
                },
              }
            : { inputs: prompt };

          const hfRes = await fetch(hfUrl.toString(), {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.HF_TOKEN}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(hfBody),
          });

          if (!hfRes.ok) {
            const errText = await hfRes.text();
            throw new Error(`Hugging Face error (${hfRes.status}): ${errText.slice(0, 140)}`);
          }

          const resBuf = await hfRes.arrayBuffer();
          const outMime = hfRes.headers.get('content-type') || 'image/jpeg';
          imageDataUrl = `data:${outMime};base64,${bytesToBase64(new Uint8Array(resBuf))}`;
        }

        // 3. GEMINI 2.5 FLASH IMAGE (Free Tier via Google AI Studio Key)
        else if (provider === 'gemini') {
          if (!env.GEMINI_API_KEY) {
            throw new Error('GEMINI_API_KEY is missing in Cloudflare Worker Settings > Variables and Secrets.');
          }

          const geminiUrl = new URL('https://googleapis.com');
          geminiUrl.pathname = '/v1beta/models/gemini-2.5-flash-image:generateContent';
          geminiUrl.searchParams.set('key', env.GEMINI_API_KEY);

          const parts = [];
          if (imageBase64) {
            parts.push({
              inlineData: {
                mimeType: mimeType || 'image/jpeg',
                data: imageBase64,
              },
            });
            parts.push({
              text: `Edit this exact image according to the following instruction while strictly preserving the person's exact facial features, identity, skin tone, hair structure, and key subject details: ${prompt}`,
            });
          } else {
            parts.push({ text: prompt });
          }

          const res = await fetch(geminiUrl.toString(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: { responseModalities: ['IMAGE'] },
            }),
          });

          const data = await res.json();
          if (!res.ok) throw new Error(data.error?.message || 'Gemini API error');

          const candidateParts = data.candidates?.[0]?.content?.parts || [];
          const imagePart = candidateParts.find((p) => p.inlineData);
          if (!imagePart) throw new Error('Gemini did not return an image. Try rephrasing your prompt.');

          const outMime = imagePart.inlineData.mimeType || 'image/jpeg';
          imageDataUrl = `data:${outMime};base64,${imagePart.inlineData.data}`;
        }

        // 4. POLLINATIONS (Free Text-to-Image Only)
        else if (provider === 'pollinations') {
          if (imageBase64) {
            throw new Error('Pollinations only supports text-to-image. Switch to Cloudflare AI, Hugging Face, or Gemini to edit an uploaded photo.');
          }
          const pollUrl = new URL('https://pollinations.ai');
          pollUrl.pathname = '/prompt/' + encodeURIComponent(prompt);
          pollUrl.searchParams.set('nologo', 'true');
          pollUrl.searchParams.set('seed', Math.floor(Math.random() * 1000000).toString());

          const imgRes = await fetch(pollUrl.toString());
          if (!imgRes.ok) throw new Error('Pollinations service busy. Please try again.');
          const buf = await imgRes.arrayBuffer();
          imageDataUrl = `data:image/jpeg;base64,${bytesToBase64(new Uint8Array(buf))}`;
        }

        return Response.json({ image: imageDataUrl });
      } catch (err) {
        return Response.json({ error: err.message || 'Generation failed' }, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  },
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/api/generate') {
      try {
        const { prompt, provider = 'gemini', imageBase64, mimeType } = await request.json();
        if (!prompt) {
          return Response.json({ error: 'Prompt is required' }, { status: 400 });
        }

        let imageDataUrl;

        if (provider === 'gemini') {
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
              generationConfig: {
                responseModalities: ['IMAGE'],
              },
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
        else if (provider === 'openai') {
          if (!env.OPENAI_API_KEY) {
            throw new Error('OPENAI_API_KEY is missing in Worker Settings.');
          }

          if (imageBase64) {
            // Convert base64 to Blob for OpenAI /v1/images/edits endpoint
            const binStr = atob(imageBase64);
            const len = binStr.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) bytes[i] = binStr.charCodeAt(i);
            const blob = new Blob([bytes], { type: mimeType || 'image/jpeg' });

            const formData = new FormData();
            formData.append('model', 'gpt-image-1');
            formData.append('image', blob, 'upload.jpg');
            formData.append(
              'prompt',
              `Modify this photo while strictly preserving the exact face, identity, and key details: ${prompt}`
            );

            const editUrl = new URL('https://openai.com');
            editUrl.pathname = '/v1/images/edits';

            const res = await fetch(editUrl.toString(), {
              method: 'POST',
              headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}` },
              body: formData,
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error?.message || 'OpenAI Edit API error');
            imageDataUrl = `data:image/png;base64,${data.data[0].b64_json}`;
          } else {
            const genUrl = new URL('https://openai.com');
            genUrl.pathname = '/v1/images/generations';

            const res = await fetch(genUrl.toString(), {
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
        } 
        else if (provider === 'pollinations') {
          if (imageBase64) {
            throw new Error('Pollinations does not support uploaded photos. Please switch the dropdown to Gemini 2.5 Flash or OpenAI.');
          }
          const pollUrl = new URL('https://pollinations.ai');
          pollUrl.pathname = '/prompt/' + encodeURIComponent(prompt);
          pollUrl.searchParams.set('nologo', 'true');
          pollUrl.searchParams.set('seed', Math.floor(Math.random() * 1000000).toString());

          const imgRes = await fetch(pollUrl.toString());
          if (!imgRes.ok) throw new Error('Pollinations service busy. Please try again.');
          const buf = await imgRes.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = '';
          for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          imageDataUrl = `data:image/jpeg;base64,${btoa(binary)}`;
        }

        return Response.json({ image: imageDataUrl });
      } catch (err) {
        return Response.json({ error: err.message || 'Generation failed' }, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  },
};
